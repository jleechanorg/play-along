//! Shared quota store (Firestore) — see docs design 2026-12-19.
//! Pure decision logic is shared by memory + Firestore paths and unit-tested;
//! Firestore access is REST transactions, fail-closed.
//!
//! 2026-12-19 live failure RCA (see REPORT): Firestore Native (Standard)
//! uses pessimistic concurrency — a read-write transaction locks every
//! document it reads until commit/rollback/timeout. The old code abandoned
//! the transaction on every decide-error (duplicate 409, limits 429) and on
//! transport errors, so the duplicate-replay proof left a read lock on the
//! single global service doc; later commits queued behind it, hit the
//! shared client's 14s timeout, retried in lockstep with no backoff, and
//! each retry abandoned another lock-holding transaction (self-perpetuating
//! convoy: 42-53s 503s). A commit that landed server-side after the client
//! timed out then made the retry see its own turn_id and report Duplicate.
//! Fixes here: (1) always :rollback any transaction we do not commit,
//! (2) per-request timeout + hard operation budget + jittered backoff so a
//! turn fails fast, (3) commit-outcome classification — ABORTED is a known
//! non-commit (safe retry), timeout/5xx is unknown, and a retry that finds
//! its own turn_id after an unknown commit is success, not Duplicate,
//! (4) metadata token cached instead of fetched per operation.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const SERVICE_LIMIT: usize = 120;
pub const DISTINCT_LIMIT: usize = 400;
/// Per-request cap for every Firestore/metadata call. The shared HTTP
/// client allows 14s (sized for model calls); quota calls must not inherit
/// that, or three retry attempts stack to 42s+ before failing closed.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(3);
/// Hard wall-clock budget for one reserve/refund across all attempts,
/// backoff included. A turn fails closed within this bound (+ at most one
/// 1s rollback) instead of pinning a concurrency permit for ~a minute.
pub const OPERATION_BUDGET: Duration = Duration::from_secs(8);
const MAX_ATTEMPTS: usize = 3;
const ROLLBACK_TIMEOUT: Duration = Duration::from_secs(1);
const DEFAULT_TOKEN_URL: &str =
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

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

/// What a reserve transaction should do after reading current state.
#[derive(Debug, PartialEq, Eq)]
pub enum ReservePlan {
    Commit(ReserveOutcome),
    /// Our own earlier attempt in this same operation committed but its
    /// response was lost (timeout/5xx). The turn is already recorded
    /// exactly once; report success with the observed counts, never
    /// Duplicate and never a second increment.
    AlreadyCommitted { used: usize, service_used: usize },
}

pub fn plan_reserve(service_used: usize, distinct: usize, existing: Option<&[String]>,
                    limit: usize, turn_id: &str, may_have_committed: bool)
    -> Result<ReservePlan, QuotaError> {
    // Checked before capacity limits: if our unknown-outcome commit was
    // the one that filled the service/principal limit, it still succeeded.
    if may_have_committed {
        if let Some(ids) = existing {
            if ids.iter().any(|x| x == turn_id) {
                return Ok(ReservePlan::AlreadyCommitted { used: ids.len(), service_used });
            }
        }
    }
    decide_reserve(service_used, distinct, existing, limit, turn_id).map(ReservePlan::Commit)
}

/// What a refund transaction should do after reading current state.
#[derive(Debug, PartialEq, Eq)]
pub enum RefundPlan {
    Commit { service_used: usize, turn_ids: Vec<String> },
    /// Turn id absent (never reserved, or already refunded): commit
    /// nothing. Writing an empty principal doc here would also suppress
    /// the distinct-principal increment on a later reserve.
    Noop { used: usize, service_used: usize },
}

pub fn plan_refund(service_used: usize, existing: &[String], turn_id: &str) -> RefundPlan {
    if existing.iter().any(|x| x == turn_id) {
        let (s, ids) = decide_refund(service_used, existing, turn_id);
        RefundPlan::Commit { service_used: s, turn_ids: ids }
    } else {
        RefundPlan::Noop { used: existing.len(), service_used }
    }
}

/// Classification of a Firestore REST response for retry purposes.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum HttpClass {
    Ok,
    /// Definitively not applied (e.g. commit ABORTED on contention):
    /// retrying the whole transaction is safe and cannot self-duplicate.
    RetryKnown,
    /// Outcome unknown (timeout, transport error, 5xx on commit): the
    /// write may have landed. Retry must treat finding its own turn_id
    /// as success (see ReservePlan::AlreadyCommitted).
    RetryUnknown,
    /// Non-retryable (auth, bad request): fail closed immediately
    /// instead of stacking three attempts of latency.
    Fatal,
}

pub fn firestore_error_status(body: &Value) -> Option<&str> {
    body.pointer("/error/status").and_then(|s| s.as_str())
}

/// Classify a :commit response. ABORTED means Firestore rolled the
/// transaction back; nothing was written.
pub fn classify_commit(code: u16, body: &Value) -> HttpClass {
    if code == 200 { return HttpClass::Ok; }
    match firestore_error_status(body) {
        Some("ABORTED") => HttpClass::RetryKnown,
        Some("UNAVAILABLE") | Some("DEADLINE_EXCEEDED") | Some("INTERNAL")
        | Some("RESOURCE_EXHAUSTED") => HttpClass::RetryUnknown,
        _ if code >= 500 || code == 429 => HttpClass::RetryUnknown,
        _ => HttpClass::Fatal,
    }
}

/// Classify a pre-commit response (:beginTransaction / :batchGet). No
/// writes have been sent yet, so any retryable failure is known-safe;
/// the open transaction (if any) still needs an explicit rollback to
/// release its read locks promptly.
pub fn classify_pre_commit(code: u16, body: &Value) -> HttpClass {
    if code == 200 { return HttpClass::Ok; }
    match firestore_error_status(body) {
        Some("ABORTED") | Some("UNAVAILABLE") | Some("DEADLINE_EXCEEDED")
        | Some("INTERNAL") | Some("RESOURCE_EXHAUSTED") => HttpClass::RetryKnown,
        _ if code >= 500 || code == 429 => HttpClass::RetryKnown,
        _ => HttpClass::Fatal,
    }
}

/// Jittered backoff between transaction attempts. Deterministic jitter
/// from the turn_id (no rand dep) so concurrent turns do not retry in
/// lockstep onto the same hot service document.
pub fn retry_delay(attempt: usize, turn_id: &str) -> Duration {
    let base_ms = 120u64 << attempt.min(3);
    let jitter_ms = u64::from(Sha256::digest(turn_id.as_bytes())[0] % 120);
    Duration::from_millis(base_ms + jitter_ms)
}

/// When a cached metadata token stops being usable: refresh two minutes
/// before nominal expiry, never cache absurd lifetimes.
pub fn token_deadline(now: Instant, expires_in_secs: u64) -> Instant {
    let usable = expires_in_secs.saturating_sub(120).clamp(30, 3600);
    now + Duration::from_secs(usable)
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

/// Observe exact results by document name, never by response order.
/// Missing/duplicate/malformed results do not establish absence.
fn exact_batch_result<'a>(got: &'a Value, name: &str) -> Option<Option<&'a Value>> {
    let mut result = None;
    for entry in got.as_array()? {
        let found = entry.get("found").filter(|doc|
            doc.get("name").and_then(Value::as_str) == Some(name));
        let missing = entry.get("missing").and_then(Value::as_str) == Some(name);
        if found.is_some() || missing {
            if result.is_some()
                || (found.is_some() && entry.get("missing").is_some())
                || (missing && entry.get("found").is_some()) {
                return None;
            }
            result = Some(found);
        }
    }
    result
}

fn exact_field_value<'a>(value: &'a Value, tag: &str) -> Option<&'a Value> {
    let obj = value.as_object()?;
    if obj.len() != 1 { return None; }
    obj.get(tag)
}

fn verified_quota_state(got: &Value, svc_name: &str, prin_name: &str)
    -> Option<(usize, usize, Option<Vec<String>>)> {
    // Exactly one observation per requested document; extra/unknown rows
    // cannot be silently ignored as valid empty state.
    if got.as_array()?.len() != 2 { return None; }
    let service = exact_batch_result(got, svc_name)?;
    let principal = exact_batch_result(got, prin_name)?;
    let (used, distinct) = match service {
        Some(doc) => (
            exact_field_value(doc.pointer("/fields/service_used")?, "integerValue")?.as_str()?.parse::<usize>().ok()?,
            exact_field_value(doc.pointer("/fields/distinct_principals")?, "integerValue")?.as_str()?.parse::<usize>().ok()?,
        ),
        None => (0, 0),
    };
    let ids = match principal {
        Some(doc) => {
            // Protobuf JSON may omit values for an empty array, but the
            // arrayValue field itself must exist and be well-formed.
            let array = exact_field_value(doc.pointer("/fields/turn_ids")?, "arrayValue")?.as_object()?;
            if array.keys().any(|k| k != "values") { return None; }
            match array.get("values") {
                None => Vec::new(),
                Some(values) => values.as_array()?.iter().map(|value|
                    exact_field_value(value, "stringValue")?.as_str().filter(|s| !s.is_empty()).map(str::to_owned))
                    .collect::<Option<Vec<_>>>()?,
            }
        }
        None => Vec::new(),
    };
    if used < ids.len() || (principal.is_some() && (service.is_none() || distinct == 0))
        || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len() {
        return None;
    }
    Some((used, distinct, principal.map(|_| ids)))
}

struct CachedToken { url: String, deadline: Instant, token: String }
fn token_cache() -> &'static Mutex<Option<CachedToken>> {
    static CACHE: OnceLock<Mutex<Option<CachedToken>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

enum TxnOutcome {
    Done(Value),
    Retry { commit_unknown: bool },
    Fatal(QuotaError),
}

pub struct FirestoreQuota {
    pub http: reqwest::Client,
    pub project: String,
    base_url: String,
    token_url: String,
    request_timeout: Duration,
    budget: Duration,
}
impl FirestoreQuota {
    pub fn new(http: reqwest::Client, project: String) -> Self {
        let base_url = format!(
            "https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/documents");
        Self { http, project, base_url, token_url: DEFAULT_TOKEN_URL.to_owned(),
               request_timeout: REQUEST_TIMEOUT, budget: OPERATION_BUDGET }
    }
    fn remaining(&self, deadline: Instant) -> Duration {
        deadline.saturating_duration_since(Instant::now())
    }
    fn call_timeout(&self, deadline: Instant) -> Duration {
        self.request_timeout.min(self.remaining(deadline))
    }
    async fn token(&self, deadline: Instant) -> Result<String, QuotaError> {
        // Cloud Run metadata server; no key files. Cached across
        // operations (reserve/status/refund previously fetched one token
        // each, three metadata round-trips per turn).
        if let Ok(cache) = token_cache().lock() {
            if let Some(c) = cache.as_ref() {
                if c.url == self.token_url && c.deadline > Instant::now() {
                    return Ok(c.token.clone());
                }
            }
        }
        let timeout = self.call_timeout(deadline);
        if timeout.is_zero() { return Err(QuotaError::Unavailable); }
        let r = self.http.get(&self.token_url)
            .header("Metadata-Flavor", "Google").timeout(timeout)
            .send().await.map_err(|_| QuotaError::Unavailable)?;
        if !r.status().is_success() { return Err(QuotaError::Unavailable); }
        let v: Value = r.json().await.map_err(|_| QuotaError::Unavailable)?;
        let token = v.get("access_token").and_then(|t| t.as_str())
            .map(str::to_owned).ok_or(QuotaError::Unavailable)?;
        let expires_in = v.get("expires_in").and_then(|e| e.as_u64()).unwrap_or(300);
        if let Ok(mut cache) = token_cache().lock() {
            *cache = Some(CachedToken { url: self.token_url.clone(),
                deadline: token_deadline(Instant::now(), expires_in), token: token.clone() });
        }
        Ok(token)
    }
    /// POST to a Firestore documents method. Err(()) is a transport
    /// failure/timeout: no HTTP response was received.
    async fn post(&self, token: &str, path: &str, body: Value, timeout: Duration)
        -> Result<(u16, Value), ()> {
        if timeout.is_zero() { return Err(()); }
        let r = self.http.post(format!("{}{path}", self.base_url))
            .bearer_auth(token).json(&body).timeout(timeout)
            .send().await.map_err(|_| ())?;
        let code = r.status().as_u16();
        let v: Value = r.json().await.unwrap_or(json!({}));
        Ok((code, v))
    }
    /// Best-effort explicit rollback. This is load-bearing, not cosmetic:
    /// under pessimistic concurrency an abandoned read-write transaction
    /// keeps read locks on the global service doc until idle expiry
    /// (~60s), queueing every later commit behind it. Attempted on every
    /// non-commit exit; result ignored (already-committed/aborted
    /// transactions error harmlessly). Bounded separately so it cannot
    /// eat the operation budget, but always attempted even past it.
    async fn rollback(&self, token: &str, txn: &str) {
        let _ = self.post(token, ":rollback", json!({"transaction": txn}),
                          ROLLBACK_TIMEOUT).await;
    }
    fn log_failure(&self, stage: &str, attempt: usize, refund: bool,
                   code: Option<u16>, body: Option<&Value>) {
        // Category-only logging (no uid/turn_id): the Dec 19 failure was
        // undiagnosable from logs because every error was swallowed.
        eprintln!("playalong_quota stage={stage} attempt={attempt} refund={refund} \
                   code={} status={}",
                  code.map_or_else(|| "transport".to_owned(), |c| c.to_string()),
                  body.and_then(firestore_error_status).unwrap_or("-"));
    }
    /// One transaction attempt. Every exit either commits, or rolls the
    /// transaction back, or (commit ABORTED) knows Firestore already did.
    async fn txn(&self, token: &str, day: u64, uid: &str, limit: usize, turn_id: &str,
                 refund: bool, may_have_committed: bool, deadline: Instant, attempt: usize)
        -> TxnOutcome {
        let guest = uid.starts_with("guest:");
        let (code, begin) = match self.post(token, ":beginTransaction",
            json!({"options":{"readWrite":{}}}), self.call_timeout(deadline)).await {
            Ok(v) => v,
            Err(()) => { self.log_failure("begin", attempt, refund, None, None);
                         return TxnOutcome::Retry { commit_unknown: false }; }
        };
        if code != 200 {
            self.log_failure("begin", attempt, refund, Some(code), Some(&begin));
            return match classify_pre_commit(code, &begin) {
                HttpClass::RetryKnown | HttpClass::RetryUnknown =>
                    TxnOutcome::Retry { commit_unknown: false },
                _ => TxnOutcome::Fatal(QuotaError::Unavailable),
            };
        }
        let txn = match begin.get("transaction").and_then(|t| t.as_str()) {
            Some(t) => t.to_owned(),
            None => return TxnOutcome::Fatal(QuotaError::Unavailable),
        };
        let svc = service_doc(&self.project, day);
        let prin = principal_doc(&self.project, day, uid);
        let (code, got) = match self.post(token, ":batchGet",
            json!({"documents":[&svc, &prin], "transaction": txn}),
            self.call_timeout(deadline)).await {
            Ok(v) => v,
            Err(()) => { self.log_failure("batchGet", attempt, refund, None, None);
                         self.rollback(token, &txn).await;
                         return TxnOutcome::Retry { commit_unknown: false }; }
        };
        if code != 200 {
            self.log_failure("batchGet", attempt, refund, Some(code), Some(&got));
            self.rollback(token, &txn).await;
            return match classify_pre_commit(code, &got) {
                HttpClass::RetryKnown | HttpClass::RetryUnknown =>
                    TxnOutcome::Retry { commit_unknown: false },
                _ => TxnOutcome::Fatal(QuotaError::Unavailable),
            };
        }
        let (service_used, distinct, observed_ids) = match verified_quota_state(&got, &svc, &prin) {
            Some(observed) => observed,
            None => {
                self.log_failure(if refund { "refund_readback" } else { "reserve_readback" },
                                 attempt, refund, Some(code), None);
                self.rollback(token, &txn).await;
                return TxnOutcome::Fatal(QuotaError::Unavailable);
            }
        };
        let expire = expire_rfc3339(day);
        let kind = if guest { "guest" } else { "parent" };
        let (new_service, new_distinct, ids) = if refund {
            match plan_refund(service_used, observed_ids.as_deref().unwrap_or(&[]), turn_id) {
                RefundPlan::Commit { service_used: s, turn_ids: ids } => (s, distinct, ids),
                RefundPlan::Noop { used, service_used: s } => {
                    self.rollback(token, &txn).await;
                    return TxnOutcome::Done(status_json(used, limit, guest, s));
                }
            }
        } else {
            match plan_reserve(service_used, distinct, observed_ids.as_deref(),
                               limit, turn_id, may_have_committed) {
                Ok(ReservePlan::Commit(o)) => (o.service_used, o.distinct_principals, o.turn_ids),
                Ok(ReservePlan::AlreadyCommitted { used, service_used: s }) => {
                    self.rollback(token, &txn).await;
                    return TxnOutcome::Done(status_json(used, limit, guest, s));
                }
                Err(e) => {
                    // Duplicate/limit: release the read locks NOW. Leaving
                    // this transaction open is what poisoned the service
                    // doc for every following turn on Dec 19.
                    self.rollback(token, &txn).await;
                    return TxnOutcome::Fatal(e);
                }
            }
        };
        let writes = json!([
            {"update":{"name":service_doc(&self.project, day),"fields":fields(new_service, new_distinct, &expire)}},
            {"update":{"name":principal_doc(&self.project, day, uid),"fields":principal_fields(kind, &ids, &expire)}}]);
        match self.post(token, ":commit", json!({"transaction":txn,"writes":writes}),
                        self.call_timeout(deadline)).await {
            Ok((200, _)) => TxnOutcome::Done(status_json(ids.len(), limit, guest, new_service)),
            Ok((code, body)) => {
                self.log_failure("commit", attempt, refund, Some(code), Some(&body));
                match classify_commit(code, &body) {
                    // ABORTED: Firestore already rolled back; retry is
                    // known-safe and cannot find its own turn_id.
                    HttpClass::RetryKnown => TxnOutcome::Retry { commit_unknown: false },
                    HttpClass::RetryUnknown => {
                        self.rollback(token, &txn).await;
                        TxnOutcome::Retry { commit_unknown: true }
                    }
                    _ => { self.rollback(token, &txn).await;
                           TxnOutcome::Fatal(QuotaError::Unavailable) }
                }
            }
            Err(()) => {
                // Timeout/transport on commit: the write may have landed
                // (or may land when a lock queue drains). Rollback is
                // attempted in case it has not; the retry reconciles via
                // may_have_committed instead of reporting Duplicate.
                self.log_failure("commit", attempt, refund, None, None);
                self.rollback(token, &txn).await;
                TxnOutcome::Retry { commit_unknown: true }
            }
        }
    }
    async fn run(&self, day: u64, uid: &str, limit: usize, turn_id: &str, refund: bool) -> Result<Value, QuotaError> {
        let deadline = Instant::now() + self.budget;
        let token = self.token(deadline).await?;
        let mut may_have_committed = false;
        for attempt in 0..MAX_ATTEMPTS {
            if Instant::now() >= deadline { break; }
            match self.txn(&token, day, uid, limit, turn_id, refund,
                           may_have_committed, deadline, attempt).await {
                TxnOutcome::Done(v) => return Ok(v),
                TxnOutcome::Fatal(e) => return Err(e),
                TxnOutcome::Retry { commit_unknown } => {
                    may_have_committed |= commit_unknown;
                    if attempt + 1 < MAX_ATTEMPTS {
                        let delay = retry_delay(attempt, turn_id);
                        if Instant::now() + delay >= deadline { break; }
                        tokio::time::sleep(delay).await;
                    }
                }
            }
        }
        Err(QuotaError::Unavailable)
    }
    pub async fn reserve(&self, day: u64, uid: &str, limit: usize, turn_id: &str) -> Result<Value, QuotaError> {
        self.run(day, uid, limit, turn_id, false).await
    }
    pub async fn refund(&self, day: u64, uid: &str, limit: usize, turn_id: &str) -> Result<Value, QuotaError> {
        self.run(day, uid, limit, turn_id, true).await
    }
    pub async fn status(&self, day: u64, uid: &str, limit: usize) -> Result<Value, QuotaError> {
        // Non-transactional read: takes no locks, single attempt, bounded
        // so capabilities fails closed fast instead of hanging.
        let deadline = Instant::now() + self.budget.min(self.request_timeout * 2);
        let token = self.token(deadline).await?;
        let svc = service_doc(&self.project, day);
        let prin = principal_doc(&self.project, day, uid);
        let (code, got) = self.post(&token, ":batchGet",
            json!({"documents":[&svc, &prin]}), self.call_timeout(deadline)).await
            .map_err(|_| QuotaError::Unavailable)?;
        if code != 200 { return Err(QuotaError::Unavailable); }
        let (service_used, _, observed_ids) =
            verified_quota_state(&got, &svc, &prin).ok_or(QuotaError::Unavailable)?;
        let used = observed_ids.as_ref().map_or(0, Vec::len);
        Ok(status_json(used, limit, uid.starts_with("guest:"), service_used))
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
        // Reversed order must yield the same observed counts.
        for got in [json!([prin_found.clone(), svc_found.clone()]),
                    json!([svc_found.clone(), prin_found.clone()])] {
            assert_eq!(verified_quota_state(&got, &svc, &prin),
                Some((117, 3, Some(vec!["t1".to_owned(), "t2".to_owned()]))));
        }
        assert_eq!(verified_quota_state(&json!([{"missing":prin}, svc_found]), &svc, &prin),
            Some((117, 3, None)));
        // A principal without its day document is inconsistent.
        assert_eq!(verified_quota_state(&json!([prin_found, {"missing":svc}]), &svc, &prin), None);
        assert_eq!(verified_quota_state(&json!([{"missing":svc},{"missing":prin}]), &svc, &prin),
            Some((0, 0, None)));
        let got = json!([{"found":{"name":"projects/p/databases/(default)/documents/other/1","fields":{}}}]);
        assert_eq!(verified_quota_state(&got, &svc, &prin), None);
        assert_eq!(verified_quota_state(&json!({}), &svc, &prin), None);
    }
    #[test] fn status_shape() {
        let s = status_json(3, 10, true, 119);
        assert_eq!(s["remaining"], 7); assert_eq!(s["service_remaining"], 1);
        assert_eq!(s["scope"], "browser");
    }
    #[test] fn plan_reserve_unknown_commit_retry_is_not_self_duplicate() {
        // Dec 19 failure mode: attempt 1 commit landed but response was
        // lost; attempt 2 reads its own turn_id. Must be success with no
        // second increment, even if that commit filled a limit.
        let ids = vec!["turn-1".to_string()];
        assert_eq!(plan_reserve(1, 1, Some(&ids), 10, "turn-1", true),
            Ok(ReservePlan::AlreadyCommitted { used: 1, service_used: 1 }));
        assert_eq!(plan_reserve(120, 1, Some(&ids), 10, "turn-1", true),
            Ok(ReservePlan::AlreadyCommitted { used: 1, service_used: 120 }));
        // Genuine replay (no unknown commit in this operation): Duplicate.
        assert_eq!(plan_reserve(1, 1, Some(&ids), 10, "turn-1", false),
            Err(QuotaError::Duplicate));
        // Unknown commit that did NOT land: retry reserves normally.
        match plan_reserve(0, 0, None, 10, "turn-1", true) {
            Ok(ReservePlan::Commit(o)) => assert_eq!((o.service_used, o.turn_ids.len()), (1, 1)),
            other => panic!("expected Commit, got {other:?}"),
        }
        // ABORTED-then-retry (known non-commit): state has no turn_id,
        // reserve proceeds exactly once.
        match plan_reserve(5, 2, Some(&["other".to_string()]), 10, "turn-1", false) {
            Ok(ReservePlan::Commit(o)) => assert_eq!(o.service_used, 6),
            other => panic!("expected Commit, got {other:?}"),
        }
    }
    #[test] fn plan_refund_absent_is_noop() {
        assert_eq!(plan_refund(5, &["b".into()], "a"),
            RefundPlan::Noop { used: 1, service_used: 5 });
        assert_eq!(plan_refund(0, &[], "a"),
            RefundPlan::Noop { used: 0, service_used: 0 });
        assert_eq!(plan_refund(5, &["a".into(), "b".into()], "a"),
            RefundPlan::Commit { service_used: 4, turn_ids: vec!["b".to_string()] });
    }
    #[test] fn commit_classification() {
        let aborted = json!({"error":{"code":409,"status":"ABORTED",
            "message":"Too much contention on these documents."}});
        assert_eq!(classify_commit(409, &aborted), HttpClass::RetryKnown);
        assert_eq!(classify_commit(200, &json!({})), HttpClass::Ok);
        let internal = json!({"error":{"code":500,"status":"INTERNAL"}});
        assert_eq!(classify_commit(500, &internal), HttpClass::RetryUnknown);
        assert_eq!(classify_commit(503, &json!({})), HttpClass::RetryUnknown);
        let denied = json!({"error":{"code":403,"status":"PERMISSION_DENIED"}});
        assert_eq!(classify_commit(403, &denied), HttpClass::Fatal);
        assert_eq!(classify_commit(400, &json!({})), HttpClass::Fatal);
        // Pre-commit: retryable statuses are known-safe, auth is fatal.
        assert_eq!(classify_pre_commit(409, &aborted), HttpClass::RetryKnown);
        assert_eq!(classify_pre_commit(403, &denied), HttpClass::Fatal);
    }
    #[test] fn retry_and_budget_bounds_fail_fast() {
        // Backoff grows, stays sub-second, jitter differs by turn.
        for attempt in 0..MAX_ATTEMPTS {
            let d = retry_delay(attempt, "turn-abc");
            assert!(d >= Duration::from_millis(120) && d < Duration::from_millis(1100),
                "attempt {attempt} delay {d:?}");
        }
        assert!(retry_delay(1, "turn-abc") > retry_delay(0, "turn-abc"));
        // Hard bounds: one operation can never stack 3x14s client
        // timeouts again (Dec 19: 42.6s/48.4s/53.3s 503s).
        assert!(REQUEST_TIMEOUT <= Duration::from_secs(3));
        assert!(OPERATION_BUDGET <= Duration::from_secs(8));
        assert_eq!(MAX_ATTEMPTS, 3);
    }
    #[test] fn token_deadline_refresh_margin() {
        let now = Instant::now();
        let d = token_deadline(now, 3600);
        assert!(d > now + Duration::from_secs(3300) && d <= now + Duration::from_secs(3600));
        // Tiny/absurd lifetimes are clamped, never already-expired.
        assert!(token_deadline(now, 0) > now);
        assert!(token_deadline(now, u64::MAX) <= now + Duration::from_secs(3600));
    }

    // ---- Fake Firestore REST stub (loopback, fictional data only) ----
    use std::collections::VecDeque;
    use std::io::{Read, Write};
    use std::sync::Arc;

    #[derive(Clone, PartialEq, Debug)]
    enum CommitBehavior { Apply, Abort, ApplyAfterDelayMs(u64), Fail500 }

    #[derive(Clone, Copy)]
    enum BatchReadFault { Partial, Duplicate, WrongDocument, MalformedField }

    #[derive(Default)]
    struct Fake {
        service_used: usize, distinct: usize, turn_ids: Vec<String>,
        service_exists: bool, principal_exists: bool,
        begins: usize, batch_gets: usize, commits: usize, rollbacks: usize,
        token_fetches: usize, commit_script: VecDeque<CommitBehavior>,
        begin_delay_ms: u64,
        malformed_batch_get: bool,
        batch_read_fault: Option<BatchReadFault>,
    }

    fn spawn_fake(fake: Fake) -> (String, Arc<Mutex<Fake>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let state = Arc::new(Mutex::new(fake));
        let shared = state.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let state = shared.clone();
                std::thread::spawn(move || handle_fake(&mut stream, &state));
            }
        });
        (format!("http://{addr}"), state)
    }

    fn handle_fake(stream: &mut std::net::TcpStream, state: &Arc<Mutex<Fake>>) {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        let header_end = loop {
            match stream.read(&mut chunk) {
                Ok(0) | Err(_) => return,
                Ok(n) => { buf.extend_from_slice(&chunk[..n]);
                    if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        break p + 4;
                    } }
            }
        };
        let head = String::from_utf8_lossy(&buf[..header_end]).into_owned();
        let path = head.split_whitespace().nth(1).unwrap_or("").to_owned();
        let content_len: usize = head.lines()
            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:")
                .and_then(|v| v.trim().parse().ok())).unwrap_or(0);
        while buf.len() < header_end + content_len {
            match stream.read(&mut chunk) {
                Ok(0) | Err(_) => return,
                Ok(n) => buf.extend_from_slice(&chunk[..n]),
            }
        }
        let body: Value = serde_json::from_slice(&buf[header_end..header_end + content_len])
            .unwrap_or(json!({}));
        let (code, reply) = fake_reply(&path, &body, state);
        let text = reply.to_string();
        let _ = write!(stream, "HTTP/1.1 {code} X\r\ncontent-type: application/json\r\n\
                                content-length: {}\r\nconnection: close\r\n\r\n{text}",
                       text.len());
    }

    fn fake_reply(path: &str, body: &Value, state: &Arc<Mutex<Fake>>) -> (u16, Value) {
        let mut f = state.lock().unwrap();
        if path == "/token" {
            f.token_fetches += 1;
            return (200, json!({"access_token":"fake-token","expires_in":3600}));
        }
        if path.ends_with(":beginTransaction") {
            f.begins += 1;
            let delay = f.begin_delay_ms;
            let n = f.begins;
            drop(f);
            if delay > 0 { std::thread::sleep(Duration::from_millis(delay)); }
            return (200, json!({"transaction": format!("txn-{n}")}));
        }
        if path.ends_with(":batchGet") {
            f.batch_gets += 1;
            if f.malformed_batch_get { return (200, json!([])); }
            let docs = body.get("documents").and_then(|d| d.as_array()).cloned().unwrap_or_default();
            let svc_name = docs.first().and_then(|d| d.as_str()).unwrap_or("svc").to_owned();
            let prin_name = docs.get(1).and_then(|d| d.as_str()).unwrap_or("prin").to_owned();
            let svc = if f.service_exists {
                json!({"found":{"name":svc_name,"fields":{
                    "service_used":{"integerValue":f.service_used.to_string()},
                    "distinct_principals":{"integerValue":f.distinct.to_string()}}}})
            } else { json!({"missing":svc_name}) };
            let prin = if f.principal_exists {
                json!({"found":{"name":prin_name,"fields":{"turn_ids":{"arrayValue":
                    {"values":f.turn_ids.iter().map(|i| json!({"stringValue":i})).collect::<Vec<_>>()}}}}})
            } else { json!({"missing":prin_name}) };
            let reply = match f.batch_read_fault {
                Some(BatchReadFault::Partial) => json!([svc]),
                Some(BatchReadFault::Duplicate) => json!([svc.clone(), svc]),
                Some(BatchReadFault::WrongDocument) => json!([svc, {"missing":"other"}]),
                Some(BatchReadFault::MalformedField) =>
                    json!([{"found":{"name":svc_name,"fields":{"service_used":{"stringValue":"120"},
                        "distinct_principals":{"integerValue":"1"}}}}, prin]),
                None => json!([svc, prin]),
            };
            return (200, reply);
        }
        if path.ends_with(":rollback") {
            f.rollbacks += 1;
            return (200, json!({}));
        }
        if path.ends_with(":commit") {
            f.commits += 1;
            let behavior = f.commit_script.pop_front().unwrap_or(CommitBehavior::Apply);
            match behavior {
                CommitBehavior::Abort => (409, json!({"error":{"code":409,"status":"ABORTED",
                    "message":"Too much contention on these documents."}})),
                CommitBehavior::Fail500 => (500, json!({"error":{"code":500,"status":"INTERNAL"}})),
                CommitBehavior::Apply | CommitBehavior::ApplyAfterDelayMs(_) => {
                    let writes = body.get("writes").and_then(|w| w.as_array()).cloned().unwrap_or_default();
                    if let Some(w) = writes.first() {
                        f.service_used = w.pointer("/update/fields/service_used/integerValue")
                            .and_then(|v| v.as_str()).and_then(|s| s.parse().ok()).unwrap_or(0);
                        f.distinct = w.pointer("/update/fields/distinct_principals/integerValue")
                            .and_then(|v| v.as_str()).and_then(|s| s.parse().ok()).unwrap_or(0);
                        f.service_exists = true;
                    }
                    if let Some(w) = writes.get(1) {
                        f.turn_ids = w.pointer("/update/fields/turn_ids/arrayValue/values")
                            .and_then(|v| v.as_array()).map(|a| a.iter()
                                .filter_map(|x| x.get("stringValue").and_then(|s| s.as_str())
                                    .map(str::to_owned)).collect()).unwrap_or_default();
                        f.principal_exists = true;
                    }
                    if let CommitBehavior::ApplyAfterDelayMs(ms) = behavior {
                        drop(f);
                        std::thread::sleep(Duration::from_millis(ms));
                    }
                    (200, json!({}))
                }
            }
        } else {
            (404, json!({"error":{"code":404,"status":"NOT_FOUND"}}))
        }
    }

    fn fake_quota(base: &str) -> FirestoreQuota {
        let http = reqwest::Client::builder().no_proxy()
            .retry(reqwest::retry::never()).build().unwrap();
        let mut q = FirestoreQuota::new(http, "p".to_owned());
        q.base_url = format!("{base}/v1/projects/p/databases/(default)/documents");
        q.token_url = format!("{base}/token");
        q
    }

    #[tokio::test]
    async fn duplicate_decide_rolls_back_transaction() {
        // The Dec 19 poison: duplicate replay must release its read locks.
        let (base, state) = spawn_fake(Fake {
            service_used: 1, distinct: 1, turn_ids: vec!["turn-1".into()],
            service_exists: true, principal_exists: true, ..Default::default() });
        let q = fake_quota(&base);
        let r = q.reserve(19, "guest:fake-guest-0001", 10, "turn-1").await;
        assert_eq!(r, Err(QuotaError::Duplicate));
        let f = state.lock().unwrap();
        assert_eq!(f.commits, 0);
        assert_eq!(f.rollbacks, 1, "decide-error must roll back, not abandon locks");
    }

    #[tokio::test]
    async fn commit_timeout_then_retry_succeeds_not_duplicate() {
        // Commit applies server-side but the response arrives after the
        // client timeout (lock queue draining). Retry must reconcile as
        // success, count exactly once, and not report Duplicate.
        let (base, state) = spawn_fake(Fake {
            commit_script: VecDeque::from([CommitBehavior::ApplyAfterDelayMs(900)]),
            ..Default::default() });
        let mut q = fake_quota(&base);
        q.request_timeout = Duration::from_millis(250);
        q.budget = Duration::from_secs(5);
        let started = Instant::now();
        let r = q.reserve(19, "guest:fake-guest-0002", 10, "turn-2").await.unwrap();
        assert_eq!(r["used"], 1);
        assert_eq!(r["remaining"], 9);
        assert_eq!(r["service_remaining"], 119);
        assert!(started.elapsed() < Duration::from_secs(3), "{:?}", started.elapsed());
        let f = state.lock().unwrap();
        assert_eq!(f.service_used, 1, "exactly one increment");
        assert_eq!(f.turn_ids, vec!["turn-2".to_string()]);
        assert!(f.rollbacks >= 1);
    }

    #[tokio::test]
    async fn commit_aborted_then_retry_reserves_once() {
        let (base, state) = spawn_fake(Fake {
            commit_script: VecDeque::from([CommitBehavior::Abort, CommitBehavior::Apply]),
            ..Default::default() });
        let q = fake_quota(&base);
        let r = q.reserve(19, "guest:fake-guest-0003", 10, "turn-3").await.unwrap();
        assert_eq!(r["used"], 1);
        let f = state.lock().unwrap();
        assert_eq!(f.commits, 2);
        assert_eq!(f.service_used, 1);
    }

    #[tokio::test]
    async fn commit_500_unknown_then_retry_reserves_normally() {
        // Unknown-outcome commit that did NOT land: retry finds no
        // turn_id and reserves exactly once (no false AlreadyCommitted).
        let (base, state) = spawn_fake(Fake {
            commit_script: VecDeque::from([CommitBehavior::Fail500, CommitBehavior::Apply]),
            ..Default::default() });
        let q = fake_quota(&base);
        let r = q.reserve(19, "guest:fake-guest-0007", 10, "turn-7").await.unwrap();
        assert_eq!(r["used"], 1);
        let f = state.lock().unwrap();
        assert_eq!(f.service_used, 1);
        assert_eq!(f.turn_ids, vec!["turn-7".to_string()]);
    }

    #[tokio::test]
    async fn slow_firestore_fails_fast_within_budget() {
        // Every beginTransaction hangs: old code took 3x14s=42s+; the
        // budget must fail closed in ~1s at these test settings.
        let (base, _state) = spawn_fake(Fake { begin_delay_ms: 5000, ..Default::default() });
        let mut q = fake_quota(&base);
        q.request_timeout = Duration::from_millis(200);
        q.budget = Duration::from_millis(900);
        let started = Instant::now();
        let r = q.reserve(19, "guest:fake-guest-0004", 10, "turn-4").await;
        assert_eq!(r, Err(QuotaError::Unavailable));
        assert!(started.elapsed() < Duration::from_millis(1800),
            "fail-fast bound violated: {:?}", started.elapsed());
    }

    #[tokio::test]
    async fn refund_absent_commits_nothing_and_rolls_back() {
        let (base, state) = spawn_fake(Fake::default());
        let q = fake_quota(&base);
        let result = q.refund(19, "guest:fake-guest-0005", 10, "turn-5").await.unwrap();
        assert_eq!(result["used"], 0);
        let f = state.lock().unwrap();
        assert_eq!(f.commits, 0, "no empty principal doc write");
        assert_eq!(f.rollbacks, 1);
        assert!(!f.principal_exists);
    }

    #[tokio::test]
    async fn refund_present_decrements_once() {
        let (base, state) = spawn_fake(Fake {
            service_used: 3, distinct: 1, turn_ids: vec!["turn-6".into()],
            service_exists: true, principal_exists: true, ..Default::default() });
        let q = fake_quota(&base);
        let first = q.refund(19, "guest:fake-guest-0006", 10, "turn-6").await.unwrap();
        let again = q.refund(19, "guest:fake-guest-0006", 10, "turn-6").await.unwrap();
        assert_eq!(first["used"], 0);
        assert_eq!(first, again);
        let f = state.lock().unwrap();
        assert_eq!(f.service_used, 2, "second refund is a no-op");
        assert!(f.turn_ids.is_empty());
    }

    #[tokio::test]
    async fn refund_failed_commits_are_not_confirmed() {
        let (base, state) = spawn_fake(Fake {
            service_used: 3, distinct: 1, turn_ids: vec!["turn-8".into()],
            service_exists: true, principal_exists: true,
            commit_script: VecDeque::from([CommitBehavior::Fail500, CommitBehavior::Fail500, CommitBehavior::Fail500]),
            ..Default::default() });
        let q = fake_quota(&base);
        assert_eq!(q.refund(19, "guest:fake-guest-0008", 10, "turn-8").await, Err(QuotaError::Unavailable));
        let f = state.lock().unwrap();
        assert_eq!(f.commits, 3);
        assert_eq!(f.service_used, 3);
        assert_eq!(f.turn_ids, vec!["turn-8".to_string()]);
    }

    #[tokio::test]
    async fn refund_malformed_read_does_not_confirm_absence() {
        let (base, state) = spawn_fake(Fake {
            service_used: 3, distinct: 1, turn_ids: vec!["turn-9".into()],
            service_exists: true, principal_exists: true, malformed_batch_get: true,
            ..Default::default() });
        let q = fake_quota(&base);
        assert_eq!(q.refund(19, "guest:fake-guest-0009", 10, "turn-9").await, Err(QuotaError::Unavailable));
        let f = state.lock().unwrap();
        assert_eq!(f.commits, 0);
        assert_eq!(f.rollbacks, 1);
        assert_eq!(f.turn_ids, vec!["turn-9".to_string()]);
    }

    #[tokio::test]
    async fn refund_unknown_commit_reconciles_absence_once() {
        let (base, state) = spawn_fake(Fake {
            service_used: 3, distinct: 1, turn_ids: vec!["turn-10".into()],
            service_exists: true, principal_exists: true,
            commit_script: VecDeque::from([CommitBehavior::ApplyAfterDelayMs(900)]),
            ..Default::default() });
        let mut q = fake_quota(&base);
        q.request_timeout = Duration::from_millis(250);
        q.budget = Duration::from_secs(5);
        let result = q.refund(19, "guest:fake-guest-0010", 10, "turn-10").await.unwrap();
        assert_eq!(result["used"], 0);
        assert_eq!(result["service_remaining"], 118);
        let f = state.lock().unwrap();
        assert_eq!(f.commits, 1, "reconciled absence is not a second decrement");
        assert_eq!(f.service_used, 2);
        assert!(f.rollbacks >= 1);
    }

    #[test]
    fn quota_requires_exact_and_well_formed_documents() {
        let service = json!({"found":{"name":"svc","fields":{
            "service_used":{"integerValue":"3"},"distinct_principals":{"integerValue":"1"}}}});
        let principal = json!({"found":{"name":"prin","fields":{"turn_ids":{"arrayValue":{}}}}});
        assert_eq!(verified_quota_state(&json!([service, principal]), "svc", "prin"), Some((3, 1, Some(vec![]))));
        assert_eq!(verified_quota_state(&json!([{"missing":"svc"},{"missing":"prin"}]), "svc", "prin"), Some((0, 0, None)));
        for invalid in [
            json!([service]),
            json!([service, principal, {"missing":"prin"}]),
            json!([service, {"found":{"name":"prin","fields":{}}}]),
            json!([service, {"found":{"name":"prin","fields":{"turn_ids":{"arrayValue":{"values":[{"integerValue":"1"}]}}}}}]),
            json!([service, {"found":{"name":"prin","fields":{"turn_ids":{"arrayValue":{"bogus":true}}}}}]),
            json!([service, {"found":{"name":"prin","fields":{"turn_ids":{"arrayValue":{},"stringValue":"t1"}}}}]),
            json!([service, {"found":{"name":"prin","fields":{"turn_ids":{"arrayValue":{"values":[{"stringValue":"t1","integerValue":"1"}]}}}}}]),
            json!([{"found":{"name":"svc","fields":{"service_used":{"integerValue":"3","stringValue":"3"},"distinct_principals":{"integerValue":"1"}}}}, principal]),
            json!([{"found":{"name":"svc","fields":{"service_used":{"integerValue":"3"},"distinct_principals":{"integerValue":"1","nullValue":null}}}}, principal]),
            json!([{"missing":"svc"}, principal]),
        ] {
            assert_eq!(verified_quota_state(&invalid, "svc", "prin"), None, "{invalid}");
        }
    }

    #[tokio::test]
    async fn reserve_and_status_reject_unverified_reads_without_overwriting_counts() {
        for fault in [None, Some(BatchReadFault::Partial), Some(BatchReadFault::Duplicate),
                      Some(BatchReadFault::WrongDocument), Some(BatchReadFault::MalformedField)] {
            let (base, state) = spawn_fake(Fake {
                service_used: SERVICE_LIMIT, distinct: 1, turn_ids: vec!["old-turn".into()],
                service_exists: true, principal_exists: true,
                malformed_batch_get: fault.is_none(), batch_read_fault: fault,
                ..Default::default() });
            let q = fake_quota(&base);
            let uid = "guest:fake-guest-0011";
            assert_eq!(q.status(19, uid, 10).await, Err(QuotaError::Unavailable));
            assert_eq!(q.reserve(19, uid, 10, "new-turn").await, Err(QuotaError::Unavailable));
            let f = state.lock().unwrap();
            assert_eq!(f.commits, 0);
            assert_eq!(f.rollbacks, 1);
            assert_eq!(f.service_used, SERVICE_LIMIT);
            assert_eq!(f.distinct, 1);
            assert_eq!(f.turn_ids, vec!["old-turn".to_string()]);
        }
    }

    #[tokio::test]
    async fn reserve_and_status_preserve_explicit_missing_and_found_empty_principals() {
        for (service_exists, principal_exists, starting_distinct) in
            [(false, false, 0), (true, false, 2), (true, true, 2)] {
            let starting_used = if service_exists { 2 } else { 0 };
            let (base, state) = spawn_fake(Fake {
                service_exists, principal_exists, service_used: starting_used,
                distinct: starting_distinct, ..Default::default() });
            let q = fake_quota(&base);
            let uid = "guest:fake-guest-0012";
            let status = q.status(19, uid, 10).await.unwrap();
            assert_eq!(status["used"], 0);
            assert_eq!(status["service_remaining"], SERVICE_LIMIT - starting_used);
            let result = q.reserve(19, uid, 10, "new-turn").await.unwrap();
            assert_eq!(result["used"], 1);
            assert_eq!(result["service_remaining"], SERVICE_LIMIT - starting_used - 1);
            let f = state.lock().unwrap();
            assert_eq!(f.commits, 1);
            assert_eq!(f.distinct, starting_distinct + usize::from(!principal_exists));
        }
    }

    #[test]
    fn quota_error_status_and_detail_cover_all_variants() {
        assert_eq!(QuotaError::DistinctCapacity.status(), 429);
        assert_eq!(QuotaError::ServiceCapacity.status(), 429);
        assert_eq!(QuotaError::PrincipalLimit.status(), 429);
        assert_eq!(QuotaError::Duplicate.status(), 409);
        assert_eq!(QuotaError::Unavailable.status(), 503);
        for err in [
            QuotaError::DistinctCapacity,
            QuotaError::ServiceCapacity,
            QuotaError::Duplicate,
            QuotaError::PrincipalLimit,
            QuotaError::Unavailable,
        ] {
            assert!(!err.detail().is_empty());
        }
    }

    #[test]
    fn status_shape_account_and_saturation() {
        let s = status_json(12, 10, false, SERVICE_LIMIT + 5);
        assert_eq!(s["used"], 12);
        assert_eq!(s["limit"], 10);
        assert_eq!(s["remaining"], 0);
        assert_eq!(s["service_remaining"], 0);
        assert_eq!(s["scope"], "account");
    }

    #[test]
    fn classify_retryable_statuses_and_429_without_status() {
        for status in ["UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "RESOURCE_EXHAUSTED"] {
            let body = json!({"error":{"status":status}});
            assert_eq!(classify_commit(400, &body), HttpClass::RetryUnknown, "{status}");
            assert_eq!(classify_pre_commit(400, &body), HttpClass::RetryKnown, "{status}");
        }
        assert_eq!(classify_commit(429, &json!({})), HttpClass::RetryUnknown);
        assert_eq!(classify_pre_commit(429, &json!({})), HttpClass::RetryKnown);
        assert_eq!(classify_pre_commit(503, &json!({})), HttpClass::RetryKnown);
        assert_eq!(classify_pre_commit(200, &json!({})), HttpClass::Ok);
        assert_eq!(classify_pre_commit(400, &json!({})), HttpClass::Fatal);
    }

    #[test]
    fn expire_dates_leap_and_year_rollover() {
        assert_eq!(expire_rfc3339(19780), "2024-02-29T00:00:00Z"); // 2024-02-27 + 2
        assert_eq!(expire_rfc3339(19721), "2024-01-01T00:00:00Z"); // 2023-12-30 + 2
    }

    #[test]
    fn verified_quota_state_rejects_semantic_inconsistencies() {
        let svc = json!({"found":{"name":"svc","fields":{
            "service_used":{"integerValue":"1"},"distinct_principals":{"integerValue":"1"}}}});
        let svc_zero_distinct = json!({"found":{"name":"svc","fields":{
            "service_used":{"integerValue":"1"},"distinct_principals":{"integerValue":"0"}}}});
        let prin_two = json!({"found":{"name":"prin","fields":{
            "turn_ids":{"arrayValue":{"values":[{"stringValue":"t1"},{"stringValue":"t2"}]}}}}});
        let prin_dup = json!({"found":{"name":"prin","fields":{
            "turn_ids":{"arrayValue":{"values":[{"stringValue":"t1"},{"stringValue":"t1"}]}}}}});
        let prin_empty_id = json!({"found":{"name":"prin","fields":{
            "turn_ids":{"arrayValue":{"values":[{"stringValue":""}]}}}}});
        let prin_empty = json!({"found":{"name":"prin","fields":{"turn_ids":{"arrayValue":{}}}}});
        let prin_both = json!({"found":{"name":"prin","fields":{"turn_ids":{"arrayValue":{}}}}, "missing":"prin"});
        for invalid in [
            json!([svc, prin_two]),             // service_used (1) < turn_ids.len() (2)
            json!([svc_zero_distinct, prin_empty]), // principal exists with distinct == 0
            json!([svc, prin_dup]),             // duplicate turn_ids
            json!([svc, prin_empty_id]),        // empty string turn_id
            json!([svc, prin_both]),            // both found and missing for same doc
        ] {
            assert_eq!(verified_quota_state(&invalid, "svc", "prin"), None, "{invalid}");
        }
    }
}
