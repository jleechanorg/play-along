// Firestore sign-in sync controller (Lane C slice 2), pure and injected:
// cloud.ts supplies the real Firebase backend on web; tests supply a fake.
// Semantics mirror the legacy dist/cloud.mjs client, adapted to the
// assistant-ui app: verified signed-out guest snapshots are separate;
// only guest -> account transitions import when no cloud doc exists, cloud
// wins on later sign-ins, an unsynced pending copy that no longer matches
// the cloud revision surfaces a conflict (Load cloud / Keep mine) instead
// of silently overwriting either side, saves are debounced transactions
// through applyRecord, and delete is a tombstone. Local-only safety /
// concern / disengaged turns never enter the payload.
import { applyRecord, decodePayload, encodePayload, readRecord, type ApplyResult, type CloudRecord } from './cloudRecord.ts';
import { localTurnSignal, sensitiveReplySignal, medicalSignal, developmentalConcern, privacySignal, emergencySignal, dangerousMaterial, physicalDangerSignal, safetyMouthSignal, faceCoveringSignal, windowFallSignal } from './logic.ts';
import { DEFAULT_SESSION, type KV, type Row } from './state.ts';
import type { Session } from './transport.ts';

export interface CloudBackend {
  onAuth(cb: (uid: string | null) => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  load(uid: string): Promise<unknown>; // raw doc data, null when absent
  transact(uid: string, fn: (old: unknown) => ApplyResult): Promise<CloudRecord>;
}

export type CloudStatus =
  | 'signed-out' | 'checking' | 'ready' | 'saved' | 'saving' | 'conflict' | 'failed' | 'deleted' | 'quarantined';

export const CLOUD_STATUS_TEXT: Record<CloudStatus, string> = {
  'signed-out': 'Saved in this browser. Sign in with Google to back up your progress.',
  checking: 'Checking your saved progress…',
  ready: 'Signed in — new progress will be backed up.',
  saved: 'Saved — backed up to your Google account.',
  saving: 'Saving your backup…',
  conflict: 'Another device changed your progress. Your unsynced copy is still in this browser.',
  failed: 'Cloud save failed. Your progress is still in this browser.',
  deleted: 'Deleted your saved progress.',
  quarantined: 'An old copy contains details that cannot safely be backed up. Its original has been preserved locally; the restored view omits those details.',
};

export interface LocalCopy { session: Session; conversation: Row[] }

// Drop local-only turns (safety/concern/dangerous/disengaged): the user row
// that triggered local routing plus the assistant reply that follows it.
// Those turns were never sent to the model and must not be backed up.
export function filterSyncRows(rows: readonly Row[]): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.role === 'user' && (localTurnSignal(r.text)
        || (rows[i + 1]?.role === 'assistant' && sensitiveReplySignal(rows[i + 1].text)))) {
      if (rows[i + 1]?.role === 'assistant') i++; // skip its local reply too
      continue;
    }
    out.push(r);
  }
  return out;
}

const pendingKey = (uid: string) => `playalong:cloud-pending:${uid}`;
const quarantineKey = (uid: string) => `playalong:cloud-quarantine:${uid}`;
// Never interpret the old generic session/conversation keys as guest data:
// previous Expo versions also wrote cloud restores there.
export const VERIFIED_GUEST_KEY = 'playalong:verified-guest:v1';

export interface CloudSync {
  start(): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  capture(copy: LocalCopy, generation: number): void;
  readonly generation: () => number;
  flush(): Promise<void>;
  retry(): Promise<void>;
  readonly ready: (generation: number) => boolean;
  loadCloud(): Promise<void>; // conflict resolution: discard pending, take cloud
  keepMine(): Promise<void>; // conflict resolution: rebase pending onto cloud
  deleteProgress(): Promise<void>;
  resetRecovery(generation: number): void; // only redundant verified recovery in the active account
  readonly status: () => CloudStatus;
  readonly signedIn: () => boolean;
}

export function createCloudSync(opts: {
  backend: CloudBackend;
  store: KV;
  applyRemote: (copy: LocalCopy | null, generation: number, guest: boolean) => void;
  onStatus?: (status: CloudStatus) => void;
  debounceMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}): CloudSync {
  const debounceMs = opts.debounceMs ?? 800;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? (t => clearTimeout(t as ReturnType<typeof setTimeout>));
  let status: CloudStatus = 'signed-out';
  let uid: string | null = null;
  let epoch = 0;
  let generation = 0;
  let authKnown = false;
  let accountReady = false;
  let revision = 0;
  let saved = '';
  let safeRestoreProjection: string | null = null; // a sanitized restore alone is never a write
  let latest: string | null = null;
  let pendingMutationBlocked = false; // failed local transition cannot resend an older queued value
  let running = false;
  let uncertain = false; // an attempted save may have committed without acknowledgement
  let restoreIntent: { discardPending: boolean; guestImport: string | null } | null = null;
  let deleting = false;
  let resolving = false;
  let timer: unknown = null;

  const setStatus = (s: CloudStatus) => { status = s; opts.onStatus?.(s); };
  const current = (e: number, u: string) => epoch === e && uid === u;
  const ready = (g: number) => authKnown && generation === g && (uid === null || accountReady);
  // A pending payload is replayable only if it is the exact current canonical
  // encoding, with no recognized private free-text in its saved fields.
  const privateText = (text: string, assistant = false): boolean => medicalSignal(text)
    || (developmentalConcern(text) && (!assistant || /\b(?:developmental|milestones?|speech|talking|walking|words?|diagnos\w*|autism|pediatrician)\b/i.test(text))) || privacySignal(text)
    || emergencySignal(text) || !!dangerousMaterial(text) || physicalDangerSignal(text)
    || safetyMouthSignal(text) || faceCoveringSignal(text) || windowFallSignal(text) || sensitiveReplySignal(text)
    || /\b(?:full name|home address|(?:his|her|their|my child(?:'s)?) name is|phone number|email address|date of birth)\b/i.test(text);
  const eligiblePayload = (payload: string): boolean => {
    try {
      const copy = decode(payload);
      if (!copy || encode(copy) !== payload) return false;
      const { interest, materials, note, constraints } = copy.session;
      return ![interest, materials, note, constraints].some(v => typeof v === 'string' && privateText(v))
        && !copy.conversation.some(row => privateText(row.text, row.role === 'assistant') || (row.gameTitle && privateText(row.gameTitle, true)));
    } catch { return false; }
  };
  // Preserve exact original bytes in a UID-bound local-only list, then
  // remove the active slot only after verified storage readback. Neither
  // a failed write nor a changed original can become a silent discard.
  const quarantineRaw = (u: string, raw: string) => {
    const key = quarantineKey(u);
    const existing = JSON.parse(opts.store.getItem(key) ?? '[]') as unknown;
    if (!Array.isArray(existing) || !existing.every(v => typeof v === 'string')) throw new Error('invalid quarantine storage');
    const next = JSON.stringify(existing.includes(raw) ? existing : [...existing, raw]);
    opts.store.setItem(key, next);
    if (opts.store.getItem(key) !== next) throw new Error('quarantine write unconfirmed');
    if (opts.store.getItem(pendingKey(u)) === raw) {
      opts.store.removeItem(pendingKey(u));
      if (opts.store.getItem(pendingKey(u)) !== null) throw new Error('pending changed during quarantine');
    }
  };
  // Recovery is not ordinary progress. No age/shape heuristic proves an
  // original obsolete: only an exact canonical safe payload acknowledged
  // by this account at a known revision is redundant. Unknown originals
  // (including malformed/private ones) remain recoverable byte-for-byte.
  const clearResolvedRecovery = (u: string, payload: string, rev: number) => {
    if (!payload || rev < 1 || !eligiblePayload(payload)) return;
    const key = quarantineKey(u);
    try {
      const raw = opts.store.getItem(key);
      if (raw === null) return;
      const rows = JSON.parse(raw) as unknown;
      if (!Array.isArray(rows) || !rows.every(row => typeof row === 'string')) return;
      const keep = rows.filter(row => {
        try {
          const prior = JSON.parse(row);
          return !(prior && Object.keys(prior).length === 2 && prior.payload === payload
            && JSON.stringify({ payload: prior.payload, base: prior.base }) === row
            && Number.isSafeInteger(prior.base) && prior.base >= 0 && prior.base <= rev);
        } catch { return true; }
      });
      if (keep.length === rows.length || opts.store.getItem(key) !== raw) return;
      if (keep.length) opts.store.setItem(key, JSON.stringify(keep));
      else opts.store.removeItem(key);
    } catch { /* failed cleanup isn't permission to discard anything else */ }
  };
  const quarantinedCloudMatch = (u: string, payload: string): boolean => {
    if (!payload) return false;
    try {
      const originals = JSON.parse(opts.store.getItem(quarantineKey(u)) ?? '[]');
      return Array.isArray(originals) && originals.some(raw => {
        try {
          const prior = JSON.parse(raw);
          return prior?.payload === payload;
        } catch { return false; }
      });
    } catch { return false; }
  };
  const readPending = (u: string): { pending: { payload: string; base: number } | null; quarantined: boolean } => {
    const raw = opts.store.getItem(pendingKey(u));
    if (raw === null) return { pending: null, quarantined: false };
    try {
      const value = JSON.parse(raw) as { payload?: unknown; base?: unknown } | null;
      if (value && Object.keys(value).length === 2 && typeof value.payload === 'string'
        && Number.isSafeInteger(value.base) && (value.base as number) >= 0 && eligiblePayload(value.payload))
        return { pending: { payload: value.payload, base: value.base as number }, quarantined: false };
    } catch { /* uncertain bytes stay local */ }
    quarantineRaw(u, raw);
    if (opts.store.getItem(pendingKey(u)) !== null) throw new Error('pending changed during quarantine');
    return { pending: null, quarantined: true };
  };
  // The pending slot can change after restore (another tab or storage
  // corruption). Quarantine uncertain bytes before any overwrite or clear.
  const writePending = (u: string, payload: string, base: number) => {
    readPending(u);
    const raw = JSON.stringify({ payload, base });
    opts.store.setItem(pendingKey(u), raw);
    if (opts.store.getItem(pendingKey(u)) !== raw) throw new Error('pending write unconfirmed');
  };
  const clearPending = (u: string) => {
    readPending(u);
    opts.store.removeItem(pendingKey(u));
    if (opts.store.getItem(pendingKey(u)) !== null) throw new Error('pending clear unconfirmed');
  };
  const encode = (copy: LocalCopy) => encodePayload(copy.session, filterSyncRows(copy.conversation));
  const empty = encode({ session: DEFAULT_SESSION, conversation: [] });
  const decode = (payload: string) => decodePayload({ revision: 0, payload, deleted: false });
  // Check every authoritative nonempty payload, not just a matching pending
  // copy. Preserve the exact original locally before presenting a safe view.
  // Cloud is not migrated by restore; only a subsequent explicit edit saves.
  const quarantineCloud = (u: string, cloud: CloudRecord): boolean => {
    if (cloud.deleted || !cloud.payload || eligiblePayload(cloud.payload)) return false;
    if (!quarantinedCloudMatch(u, cloud.payload))
      quarantineRaw(u, JSON.stringify({ payload: cloud.payload, base: cloud.revision }));
    return true;
  };
  const restoreView = (cloud: CloudRecord, quarantined: boolean): LocalCopy | null => {
    const copy = decodePayload(cloud);
    safeRestoreProjection = null;
    if (!copy || !quarantined || eligiblePayload(cloud.payload)) return copy;
    const raw = JSON.parse(cloud.payload) as { conversation?: Row[] };
    const rawRows = Array.isArray(raw.conversation) ? raw.conversation : [];
    const sources = rawRows.filter((r, i) => r?.role === 'user' && typeof r.text === 'string'
      && (localTurnSignal(r.text) || privateText(r.text)
        || (rawRows[i+1]?.role === 'assistant' && privateText(rawRows[i+1].text, true)))).map(r => r.text.toLowerCase());
    const unsafe = (text: string | undefined) => !!text && (privateText(text) || sources.some(source => source.includes(text.toLowerCase())));
    const session = { ...copy.session };
    if (unsafe(session.interest)) session.interest = DEFAULT_SESSION.interest;
    if (unsafe(session.materials)) delete session.materials;
    if (unsafe(session.note)) delete session.note;
    if (unsafe(session.constraints)) delete session.constraints;
    const rows: Row[] = [];
    for (let i = 0; i < copy.conversation.length; i++) {
      const row = copy.conversation[i];
      const next = copy.conversation[i + 1];
      const paired = row.role === 'user' && next?.role === 'assistant'
        && (privateText(next.text, true) || unsafe(next.gameTitle));
      if ((row.role === 'user' && localTurnSignal(row.text)) || privateText(row.text, row.role === 'assistant') || unsafe(row.gameTitle) || paired) {
        if (row.role === 'user' && copy.conversation[i + 1]?.role === 'assistant') i++;
        continue;
      }
      rows.push(row);
    }
    const visible = { session, conversation: rows };
    safeRestoreProjection = encode(visible);
    return visible;
  };
  const canonicalGuest = (payload: string): string | null => {
    try {
      const copy = decode(payload);
      if (!copy) return null;
      const value = encode(copy);
      return value === empty ? null : value;
    } catch { return null; }
  };
  let guestPayload: string | null = null;
  try {
    const raw = JSON.parse(opts.store.getItem(VERIFIED_GUEST_KEY) ?? 'null');
    if (raw?.provenance === 'guest' && typeof raw.payload === 'string')
      guestPayload = canonicalGuest(raw.payload);
  } catch { /* unknown legacy or unavailable storage is not guest provenance */ }
  const saveGuest = (copy: LocalCopy) => {
    guestPayload = canonicalGuest(encode(copy));
    try {
      if (guestPayload) opts.store.setItem(VERIFIED_GUEST_KEY, JSON.stringify({ provenance: 'guest', payload: guestPayload }));
      else opts.store.removeItem(VERIFIED_GUEST_KEY);
    } catch { /* verified current guest remains in memory */ }
  };
  const replaceView = (copy: LocalCopy | null, guest: boolean) => {
    opts.applyRemote(copy, ++generation, guest);
  };
  const requireCurrent = (e: number, u: string) => {
    if (!current(e, u)) throw new Error('stale account scope');
  };

  async function flush(): Promise<void> {
    const u = uid; const e = epoch;
    if (!u || !accountReady || running || deleting || resolving || pendingMutationBlocked || status === 'conflict' || !latest) return;
    running = true;
    try {
      while (current(e, u) && !deleting && latest && (latest !== saved || uncertain)) {
        const value = latest; const base = revision;
        const replay = readPending(u);
        if (replay.quarantined || !eligiblePayload(value)) {
          if (!replay.quarantined) quarantineRaw(u, JSON.stringify({ payload: value, base }));
          latest = null; uncertain = false;
          setStatus('quarantined'); return;
        }
        if (replay.pending && (replay.pending.payload !== value || replay.pending.base !== base))
          throw new Error('pending copy changed before flush');
        uncertain = true;
        setStatus('saving');
        const out = await opts.backend.transact(u, old => {
          requireCurrent(e, u);
          return applyRecord(old, { revision: base, payload: value, deleteProgress: false });
        });
        if (!current(e, u)) return;
        revision = out.revision; saved = out.payload; safeRestoreProjection = null;
        uncertain = false;
        if (latest === saved) { latest = null; clearPending(u); }
        else if (latest !== null) writePending(u, latest, revision);
        setStatus('saved');
      }
    } catch (err) {
      if (current(e, u)) {
        setStatus((err as { code?: string })?.code === 'progress-conflict' ? 'conflict' : 'failed');
      }
    } finally { if (current(e, u)) running = false; }
  }

  async function load(u: string, e: number, discardPending = false, guestImport: string | null = null): Promise<void> {
    accountReady = false;
    restoreIntent = { discardPending, guestImport };
    setStatus('checking');
    try {
      const cloud = readRecord(await opts.backend.load(u));
      if (!current(e, u)) return;
      revision = cloud.revision; saved = cloud.payload;
      uncertain = false;
      const restored = readPending(u);
      pendingMutationBlocked = false;
      let pending = discardPending ? null : restored.pending;
      // A newer deletion is authoritative over older pending content.
      if (cloud.deleted && pending && pending.base < cloud.revision) { clearPending(u); pending = null; }
      if (pending?.payload === cloud.payload || (discardPending && restored.pending)) clearPending(u);
      if (pending && pending.payload !== cloud.payload) {
        // Unsynced local copy: keep it visible, never silently overwrite.
        latest = pending.payload;
        replaceView(decodePayload({ revision: pending.base, payload: pending.payload, deleted: false }), false);
        accountReady = true;
        if (cloud.revision !== pending.base) { setStatus('conflict'); return; }
        setStatus('saving');
        await flush();
        return;
      }
      latest = null;
      if (cloud.revision === 0 && guestImport && !discardPending && !restored.quarantined) {
        // Only an observed guest -> account transition can import this
        // previously captured guest payload; startup/account A -> B cannot.
        replaceView(decode(guestImport), false);
        accountReady = true;
        latest = guestImport;
        writePending(u, latest, 0);
        await flush();
        return;
      }
      if (discardPending) clearResolvedRecovery(u, cloud.payload, cloud.revision);
      const cloudQuarantined = quarantineCloud(u, cloud);
      const quarantined = restored.quarantined || cloudQuarantined;
      replaceView(restoreView(cloud, quarantined), false);
      accountReady = true;
      setStatus(quarantined ? 'quarantined' : cloud.deleted ? 'deleted' : cloud.revision === 0 ? 'ready' : 'saved');
    } catch {
      if (current(e, u)) setStatus('failed');
    }
  }

  return {
    status: () => status,
    signedIn: () => uid != null,
    generation: () => generation,
    ready,
    async retry() {
      const u = uid; const e = epoch;
      if (!u || status !== 'failed' || running || deleting || resolving || pendingMutationBlocked) return;
      if (!accountReady && restoreIntent) {
        const { discardPending, guestImport } = restoreIntent;
        await load(u, e, discardPending, guestImport);
      } else if (accountReady) await flush();
    },
    start() {
      const stop = opts.backend.onAuth(next => {
        if (authKnown && next === uid) return;
        const guestImport = authKnown && uid === null ? guestPayload : null;
        if (uid && accountReady && !running && !uncertain && !deleting && !resolving)
          clearResolvedRecovery(uid, saved, revision);
        authKnown = true;
        epoch++; uid = next; revision = 0; saved = ''; latest = null; pendingMutationBlocked = false; safeRestoreProjection = null;
        running = false; uncertain = false; restoreIntent = null;
        deleting = false; resolving = false; accountReady = false;
        if (timer != null) { clearTimer(timer); timer = null; }
        if (!next) {
          replaceView(guestPayload ? decode(guestPayload) : null, true);
          setStatus('signed-out');
          return;
        }
        // Clear account/guest UI before waiting for the new account load.
        setStatus('checking');
        replaceView(null, false);
        void load(next, epoch, false, guestImport);
      });
      return () => {
        epoch++; generation++; uid = null; authKnown = false; accountReady = false;
        if (timer != null) { clearTimer(timer); timer = null; }
        stop();
      };
    },
    async signIn() {
      const e = epoch;
      try { await opts.backend.signIn(); }
      catch { if (epoch === e && !uid) setStatus('failed'); }
    },
    async signOut() {
      try { await opts.backend.signOut(); } catch { /* auth listener owns state */ }
    },
    capture(copy, viewGeneration) {
      if (!ready(viewGeneration)) return;
      const u = uid; const e = epoch;
      if (!u) {
        try { saveGuest(copy); } catch { /* invalid local state */ }
        return;
      }
      if (!accountReady || deleting || resolving || status === 'conflict' || status === 'checking') return;
      let payload: string;
      try { payload = encode(copy); } catch { return; }
      const matchesSaved = payload === saved || payload === safeRestoreProjection || (payload === empty && saved === '');
      if (matchesSaved && !running && !uncertain) {
        // A proven-unsent edit reverted to the confirmed cloud: cancel
        // its pending copy and debounce, not merely the last capture.
        try { clearPending(u); }
        catch { latest = null; pendingMutationBlocked = true; if (timer != null) { clearTimer(timer); timer = null; } setStatus('failed'); return; }
        latest = null;
        pendingMutationBlocked = false;
        if (timer != null) { clearTimer(timer); timer = null; }
        return;
      }
      // Inflight or uncertain saves need an ordered correction rather
      // than discarding the user's revert. The revision fence still applies.
      try { writePending(u, payload, revision); }
      catch { latest = null; pendingMutationBlocked = true; if (timer != null) { clearTimer(timer); timer = null; } setStatus('failed'); return; }
      pendingMutationBlocked = false;
      latest = payload;
      if (timer != null) clearTimer(timer);
      timer = setTimer(() => {
        if (!current(e, u) || viewGeneration !== generation) return;
        timer = null; void flush();
      }, debounceMs);
    },
    flush,
    async loadCloud() {
      const u = uid; if (!u || running || deleting || resolving || status === 'checking') return;
      try { readPending(u); clearPending(u); latest = null; }
      catch { setStatus('failed'); return; }
      await load(u, epoch, true);
    },
    async keepMine() {
      const u = uid; const e = epoch;
      if (!u || !accountReady || running || deleting || resolving || status !== 'conflict' || !latest) return;
      resolving = true;
      // Rebase: adopt the cloud revision as the new base, then save mine
      // as the next revision. The other device's copy is superseded only
      // by this explicit choice.
      try {
        const cloud = readRecord(await opts.backend.load(u));
        if (!current(e, u) || !latest) return;
        const restored = readPending(u);
        if (restored.quarantined || !eligiblePayload(latest)) {
          if (!restored.quarantined) quarantineRaw(u, JSON.stringify({ payload: latest, base: revision }));
          latest = null; uncertain = false; revision = cloud.revision; saved = cloud.payload;
          quarantineCloud(u, cloud);
          replaceView(restoreView(cloud, true), false); setStatus('quarantined'); return;
        }
        if (!restored.pending || restored.pending.payload !== latest) throw new Error('pending copy changed before rebase');
        if (cloud.deleted && cloud.revision > restored.pending.base) {
          revision = cloud.revision; saved = ''; latest = null; uncertain = false;
          clearPending(u); replaceView(null, false); setStatus('deleted'); return;
        }
        revision = cloud.revision; saved = cloud.payload;
        uncertain = false;
        writePending(u, latest, revision);
        resolving = false;
        setStatus('saving');
        await flush();
      } catch { if (current(e, u)) setStatus('failed'); }
      finally { if (current(e, u)) resolving = false; }
    },
    resetRecovery(g) {
      if (uid && ready(g) && !running && !uncertain && !deleting && !resolving)
        clearResolvedRecovery(uid, saved, revision);
    },
    async deleteProgress() {
      const u = uid; const e = epoch;
      if (!u || !accountReady || running || deleting || resolving || status === 'conflict' || status === 'checking') return;
      deleting = true;
      const base = revision, priorSaved = saved;
      let deletedConfirmed = false;
      try {
        readPending(u);
        const out = await opts.backend.transact(u, old => {
          requireCurrent(e, u);
          return applyRecord(old, { revision: base, payload: '', deleteProgress: true });
        });
        if (!current(e, u)) return;
        deletedConfirmed = true;
        revision = out.revision; saved = ''; latest = null; uncertain = false; safeRestoreProjection = null;
        clearPending(u);
        clearResolvedRecovery(u, priorSaved, base);
        pendingMutationBlocked = false;
        replaceView(null, false);
        setStatus('deleted');
      } catch (err) {
        if (current(e, u)) {
          // A confirmed tombstone followed by local recovery failure is not
          // permission to capture the stale visible view as new progress.
          if (deletedConfirmed) { accountReady = false; restoreIntent = { discardPending: false, guestImport: null }; }
          setStatus((err as { code?: string })?.code === 'progress-conflict' ? 'conflict' : 'failed');
        }
      } finally { if (current(e, u)) deleting = false; }
    },
  };
}
