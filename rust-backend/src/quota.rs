//! Shared quota store (Firestore) — see docs design 2026-12-19.
//! Pure decision logic is shared by memory + Firestore paths and unit-tested;
//! Firestore access is REST transactions, fail-closed.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub const SERVICE_LIMIT: usize = 120;
pub const DISTINCT_LIMIT: usize = 400;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum QuotaError { DistinctCapacity, ServiceCapacity, Duplicate, PrincipalLimit, Unavailable }
impl QuotaError {
    pub fn status(self) -> u16 { match self { Self::Duplicate => 409, Self::Unavailable => 503, _ => 429 } }
    pub fn detail(self) -> &'static str { match self {
        Self::DistinctCapacity => "Demo is at capacity today.",
        Self::ServiceCapacity => "Live coach is at capacity; try the suggested game.",
        Self::Duplicate => "That message has already been sent.",
        Self::PrincipalLimit => "Daily AI demo limit reached.",
        Self::Unavailable => "Live coach unavailable; games still work.",
    } }
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct ReserveOutcome { pub service_used: usize, pub distinct_principals: usize, pub turn_ids: Vec<String> }

/// Pure reserve decision mirroring in-memory semantics exactly.
pub fn decide_reserve(service_used: usize, distinct: usize, existing: Option<&[String]>, limit: usize, turn_id: &str) -> Result<ReserveOutcome, QuotaError> {
    if existing.is_none() && distinct >= DISTINCT_LIMIT { return Err(QuotaError::DistinctCapacity); }
    if service_used >= SERVICE_LIMIT { return Err(QuotaError::ServiceCapacity); }
    let mut ids: Vec<String> = existing.unwrap_or(&[]).to_vec();
    if ids.iter().any(|x| x == turn_id) { return Err(QuotaError::Duplicate); }
    if ids.len() >= limit { return Err(QuotaError::PrincipalLimit); }
    ids.push(turn_id.to_owned());
    Ok(ReserveOutcome { service_used: service_used + 1,
        distinct_principals: distinct + usize::from(existing.is_none()), turn_ids: ids })
}

/// Idempotent refund: only decrements when the turn id is present.
pub fn decide_refund(service_used: usize, existing: &[String], turn_id: &str) -> (usize, Vec<String>) {
    if existing.iter().any(|x| x == turn_id) {
        (service_used.saturating_sub(1), existing.iter().filter(|x| *x != turn_id).cloned().collect())
    } else { (service_used, existing.to_vec()) }
}

pub fn status_json(used: usize, limit: usize, guest: bool, service_used: usize) -> Value {
    json!({"used":used,"limit":limit,"remaining":limit.saturating_sub(used),
        "scope":if guest {"browser"} else {"account"},
        "service_remaining":SERVICE_LIMIT.saturating_sub(service_used)})
}

pub fn hash_uid(uid: &str) -> String {
    Sha256::digest(uid.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}
pub fn service_doc(project: &str, day: u64) -> String {
    format!("projects/{project}/databases/(default)/documents/quotaDays/{day}")
}
pub fn principal_doc(project: &str, day: u64, uid: &str) -> String {
    format!("{}/principals/{}", service_doc(project, day), hash_uid(uid))
}
fn int_field(doc: Option<&Value>, name: &str) -> usize {
    doc.and_then(|d| d.pointer(&format!("/fields/{name}/integerValue")))
        .and_then(|v| v.as_str()).and_then(|s| s.parse().ok()).unwrap_or(0)
}
fn turn_ids(doc: Option<&Value>) -> Option<Vec<String>> {
    let d = doc?;
    Some(d.pointer("/fields/turn_ids/arrayValue/values")
        .and_then(|v| v.as_array()).map(|a| a.iter()
            .filter_map(|x| x.get("stringValue").and_then(|s| s.as_str()).map(str::to_owned)).collect())
        .unwrap_or_default())
}
fn fields(service_used: usize, distinct: usize, expire: &str) -> Value {
    json!({"service_used":{"integerValue":service_used.to_string()},
        "distinct_principals":{"integerValue":distinct.to_string()},
        "expire_at":{"timestampValue":expire}})
}
fn principal_fields(kind: &str, ids: &[String], expire: &str) -> Value {
    json!({"kind":{"stringValue":kind},
        "turn_ids":{"arrayValue":{"values":ids.iter().map(|i| json!({"stringValue":i})).collect::<Vec<_>>()}},
        "expire_at":{"timestampValue":expire}})
}
/// RFC3339 for day+2 (UTC) without a date dep: civil-from-days algorithm.
pub fn expire_rfc3339(day: u64) -> String {
    let z = day as i64 + 719_468 + 2;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe/1460 + doe/36524 - doe/146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365*yoe + yoe/4 - yoe/100);
    let mp = (5*doy + 2)/153;
    let d = doy - (153*mp+2)/5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T00:00:00Z")
}

/// Map :batchGet results to (service, principal) by document name.
/// Firestore does NOT guarantee batchGet response order matches request order,
/// so positional parsing could silently swap/reset counts. Entries are
/// {"found":{"name":...}} or {"missing":"<name>"}; unmatched names ignored.
pub fn map_batch_get(got: &Value, svc_name: &str, prin_name: &str) -> (Option<Value>, Option<Value>) {
    let mut svc = None;
    let mut prin = None;
    if let Some(entries) = got.as_array() {
        for e in entries {
            if let Some(found) = e.get("found") {
                match found.get("name").and_then(|n| n.as_str()) {
                    Some(n) if n == svc_name => svc = Some(found.clone()),
                    Some(n) if n == prin_name => prin = Some(found.clone()),
                    _ => {}
                }
            }
            // "missing" entries carry the name and simply leave the slot None.
        }
    }
    (svc, prin)
}

pub struct FirestoreQuota { pub http: reqwest::Client, pub project: String }
impl FirestoreQuota {
    async fn token(&self) -> Result<String, QuotaError> {
        // Cloud Run metadata server; no key files.
        let r = self.http.get("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token")
            .header("Metadata-Flavor", "Google").send().await.map_err(|_| QuotaError::Unavailable)?;
        let v: Value = r.json().await.map_err(|_| QuotaError::Unavailable)?;
        v.get("access_token").and_then(|t| t.as_str()).map(str::to_owned).ok_or(QuotaError::Unavailable)
    }
    fn base(&self) -> String { format!("https://firestore.googleapis.com/v1/projects/{}/databases/(default)/documents", self.project) }
    async fn post(&self, token: &str, path: &str, body: Value) -> Result<(u16, Value), QuotaError> {
        let r = self.http.post(format!("{}{path}", self.base())).bearer_auth(token).json(&body)
            .send().await.map_err(|_| QuotaError::Unavailable)?;
        let code = r.status().as_u16();
        let v: Value = r.json().await.unwrap_or(json!({}));
        Ok((code, v))
    }
    /// One transaction attempt; Err(Unavailable) on ABORTED for caller retry.
    async fn txn(&self, token: &str, day: u64, uid: &str, limit: usize, turn_id: &str, refund: bool)
        -> Result<Value, QuotaError> {
        let (code, begin) = self.post(token, ":beginTransaction", json!({"options":{"readWrite":{}}})).await?;
        if code != 200 { return Err(QuotaError::Unavailable); }
        let txn = begin.get("transaction").and_then(|t| t.as_str()).ok_or(QuotaError::Unavailable)?.to_owned();
        let svc = service_doc(&self.project, day);
        let prin = principal_doc(&self.project, day, uid);
        let (code, got) = self.post(token, ":batchGet",
            json!({"documents":[&svc, &prin], "transaction": txn})).await?;
        if code != 200 { return Err(QuotaError::Unavailable); }
        let (svc_owned, prin_owned) = map_batch_get(&got, &svc, &prin);
        let svc_doc = svc_owned.as_ref();
        let prin_doc = prin_owned.as_ref();
        let service_used = int_field(svc_doc, "service_used");
        let distinct = int_field(svc_doc, "distinct_principals");
        let expire = expire_rfc3339(day);
        let kind = if uid.starts_with("guest:") { "guest" } else { "parent" };
        let (new_service, new_distinct, ids) = if refund {
            let cur = turn_ids(prin_doc).unwrap_or_default();
            let (s, ids) = decide_refund(service_used, &cur, turn_id);
            (s, distinct, ids)
        } else {
            let o = decide_reserve(service_used, distinct, turn_ids(prin_doc).as_deref(), limit, turn_id)?;
            (o.service_used, o.distinct_principals, o.turn_ids)
        };
        let writes = json!([
            {"update":{"name":service_doc(&self.project, day),"fields":fields(new_service, new_distinct, &expire)}},
            {"update":{"name":principal_doc(&self.project, day, uid),"fields":principal_fields(kind, &ids, &expire)}}]);
        let (code, _) = self.post(token, ":commit", json!({"transaction":txn,"writes":writes})).await?;
        if code != 200 { return Err(QuotaError::Unavailable); } // ABORTED -> retry
        Ok(status_json(ids.len(), limit, uid.starts_with("guest:"), new_service))
    }
    async fn run(&self, day: u64, uid: &str, limit: usize, turn_id: &str, refund: bool) -> Result<Value, QuotaError> {
        let token = self.token().await?;
        let mut last = QuotaError::Unavailable;
        for _ in 0..3 {
            match self.txn(&token, day, uid, limit, turn_id, refund).await {
                Ok(v) => return Ok(v),
                Err(QuotaError::Unavailable) => last = QuotaError::Unavailable,
                Err(e) => return Err(e),
            }
        }
        Err(last)
    }
    pub async fn reserve(&self, day: u64, uid: &str, limit: usize, turn_id: &str) -> Result<Value, QuotaError> {
        self.run(day, uid, limit, turn_id, false).await
    }
    pub async fn refund(&self, day: u64, uid: &str, limit: usize, turn_id: &str) {
        let _ = self.run(day, uid, limit, turn_id, true).await;
    }
    pub async fn status(&self, day: u64, uid: &str, limit: usize) -> Result<Value, QuotaError> {
        let token = self.token().await?;
        let svc = service_doc(&self.project, day);
        let prin = principal_doc(&self.project, day, uid);
        let (code, got) = self.post(&token, ":batchGet",
            json!({"documents":[&svc, &prin]})).await?;
        if code != 200 { return Err(QuotaError::Unavailable); }
        let (svc_doc, prin_doc) = map_batch_get(&got, &svc, &prin);
        let used = turn_ids(prin_doc.as_ref()).map_or(0, |v| v.len());
        Ok(status_json(used, limit, uid.starts_with("guest:"),
            int_field(svc_doc.as_ref(), "service_used")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn reserve_limits_dup_distinct_service() {
        assert_eq!(decide_reserve(0, 400, None, 10, "t1"), Err(QuotaError::DistinctCapacity));
        assert_eq!(decide_reserve(120, 1, Some(&[]), 10, "t1"), Err(QuotaError::ServiceCapacity));
        assert_eq!(decide_reserve(1, 1, Some(&["t1".into()]), 10, "t1"), Err(QuotaError::Duplicate));
        let full: Vec<String> = (0..10).map(|i| format!("t{i}")).collect();
        assert_eq!(decide_reserve(10, 1, Some(&full), 10, "new"), Err(QuotaError::PrincipalLimit));
        let o = decide_reserve(5, 3, None, 10, "t1").unwrap();
        assert_eq!((o.service_used, o.distinct_principals, o.turn_ids.len()), (6, 4, 1));
        let o = decide_reserve(6, 4, Some(&o.turn_ids), 10, "t2").unwrap();
        assert_eq!(o.distinct_principals, 4);
    }
    #[test] fn refund_idempotent() {
        assert_eq!(decide_refund(5, &["a".into(), "b".into()], "a"), (4, vec!["b".to_string()]));
        assert_eq!(decide_refund(5, &["b".into()], "a"), (5, vec!["b".to_string()]));
    }
    #[test] fn hash_and_docs_hide_uid() {
        assert_eq!(hash_uid("guest:abc").len(), 64);
        assert!(!principal_doc("p", 19, "guest:secret-id").contains("secret"));
        assert!(principal_doc("p", 19, "guest:x").contains("quotaDays/19/principals/"));
    }
    #[test] fn expire_dates() {
        assert_eq!(expire_rfc3339(0), "1970-01-03T00:00:00Z");
        assert_eq!(expire_rfc3339(20454), "2026-01-03T00:00:00Z"); // 2026-01-01 + 2
    }
    #[test] fn batch_get_mapped_by_name_not_position() {
        let svc = service_doc("p", 19);
        let prin = principal_doc("p", 19, "guest:x");
        let svc_found = json!({"found":{"name":svc,"fields":{
            "service_used":{"integerValue":"117"},"distinct_principals":{"integerValue":"3"}}}});
        let prin_found = json!({"found":{"name":prin,"fields":{
            "turn_ids":{"arrayValue":{"values":[{"stringValue":"t1"},{"stringValue":"t2"}]}}}}});
        // Reversed order (principal first): positional parsing would read
        // service_used=0 and reset the cap; name mapping must not.
        for got in [json!([prin_found.clone(), svc_found.clone()]),
                    json!([svc_found.clone(), prin_found.clone()])] {
            let (s, p) = map_batch_get(&got, &svc, &prin);
            assert_eq!(int_field(s.as_ref(), "service_used"), 117);
            assert_eq!(int_field(s.as_ref(), "distinct_principals"), 3);
            assert_eq!(turn_ids(p.as_ref()).unwrap().len(), 2);
        }
        // Missing principal + found service, and vice versa, either order.
        let got = json!([{"missing":prin}, svc_found.clone()]);
        let (s, p) = map_batch_get(&got, &svc, &prin);
        assert_eq!(int_field(s.as_ref(), "service_used"), 117);
        assert!(p.is_none());
        let got = json!([prin_found, {"missing":svc}]);
        let (s, p) = map_batch_get(&got, &svc, &prin);
        assert!(s.is_none());
        assert_eq!(turn_ids(p.as_ref()).unwrap().len(), 2);
        // Unknown names ignored; empty/garbage -> both None.
        let got = json!([{"found":{"name":"projects/p/databases/(default)/documents/other/1","fields":{}}}]);
        assert_eq!(map_batch_get(&got, &svc, &prin), (None, None));
        assert_eq!(map_batch_get(&json!({}), &svc, &prin), (None, None));
    }
    #[test] fn status_shape() {
        let s = status_json(3, 10, true, 119);
        assert_eq!(s["remaining"], 7); assert_eq!(s["service_remaining"], 1);
        assert_eq!(s["scope"], "browser");
    }
}
