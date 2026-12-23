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
import { localTurnSignal, sensitiveReplySignal } from './logic.ts';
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
  | 'signed-out' | 'checking' | 'ready' | 'saved' | 'saving' | 'conflict' | 'failed' | 'deleted';

export const CLOUD_STATUS_TEXT: Record<CloudStatus, string> = {
  'signed-out': 'Saved in this browser. Sign in with Google to back up your progress.',
  checking: 'Checking your saved progress…',
  ready: 'Signed in — new progress will be backed up.',
  saved: 'Saved — backed up to your Google account.',
  saving: 'Saving your backup…',
  conflict: 'Another device changed your progress. Your unsynced copy is still in this browser.',
  failed: 'Cloud save failed. Your progress is still in this browser.',
  deleted: 'Deleted your saved progress.',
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
  let latest: string | null = null;
  let running = false;
  let uncertain = false; // an attempted save may have committed without acknowledgement
  let restoreIntent: { discardPending: boolean; guestImport: string | null } | null = null;
  let deleting = false;
  let resolving = false;
  let timer: unknown = null;

  const setStatus = (s: CloudStatus) => { status = s; opts.onStatus?.(s); };
  const current = (e: number, u: string) => epoch === e && uid === u;
  const ready = (g: number) => authKnown && generation === g && (uid === null || accountReady);
  const readPending = (u: string): { payload: string; base: number } | null => {
    try {
      const raw = JSON.parse(opts.store.getItem(pendingKey(u)) ?? 'null') as { payload?: unknown; base?: unknown } | null;
      return raw && typeof raw.payload === 'string' && Number.isSafeInteger(raw.base)
        ? { payload: raw.payload, base: raw.base as number } : null;
    } catch { return null; }
  };
  const writePending = (u: string, payload: string, base: number) => {
    try { opts.store.setItem(pendingKey(u), JSON.stringify({ payload, base })); } catch { /* best-effort */ }
  };
  const clearPending = (u: string) => { try { opts.store.removeItem(pendingKey(u)); } catch { /* noop */ } };
  const encode = (copy: LocalCopy) => encodePayload(copy.session, filterSyncRows(copy.conversation));
  const empty = encode({ session: DEFAULT_SESSION, conversation: [] });
  const decode = (payload: string) => decodePayload({ revision: 0, payload, deleted: false });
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
    if (!u || !accountReady || running || deleting || resolving || status === 'conflict' || !latest) return;
    running = true;
    try {
      while (current(e, u) && !deleting && latest && (latest !== saved || uncertain)) {
        const value = latest; const base = revision;
        uncertain = true;
        setStatus('saving');
        const out = await opts.backend.transact(u, old => {
          requireCurrent(e, u);
          return applyRecord(old, { revision: base, payload: value, deleteProgress: false });
        });
        if (!current(e, u)) return;
        revision = out.revision; saved = out.payload;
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
      let pending = discardPending ? null : readPending(u);
      // A newer deletion is authoritative over older pending content.
      if (cloud.deleted && pending && pending.base < cloud.revision) pending = null;
      if (!pending || pending.payload === cloud.payload || discardPending) clearPending(u);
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
      if (cloud.revision === 0 && guestImport && !discardPending) {
        // Only an observed guest -> account transition can import this
        // previously captured guest payload; startup/account A -> B cannot.
        replaceView(decode(guestImport), false);
        accountReady = true;
        latest = guestImport;
        writePending(u, latest, 0);
        await flush();
        return;
      }
      replaceView(decodePayload(cloud), false);
      accountReady = true;
      setStatus(cloud.deleted ? 'deleted' : cloud.revision === 0 ? 'ready' : 'saved');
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
      if (!u || status !== 'failed' || running || deleting || resolving) return;
      if (!accountReady && restoreIntent) {
        const { discardPending, guestImport } = restoreIntent;
        await load(u, e, discardPending, guestImport);
      } else if (accountReady) await flush();
    },
    start() {
      const stop = opts.backend.onAuth(next => {
        if (authKnown && next === uid) return;
        const guestImport = authKnown && uid === null ? guestPayload : null;
        authKnown = true;
        epoch++; uid = next; revision = 0; saved = ''; latest = null;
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
      const matchesSaved = payload === saved || (payload === empty && saved === '');
      if (matchesSaved && !running && !uncertain) {
        // A proven-unsent edit reverted to the confirmed cloud: cancel
        // its pending copy and debounce, not merely the last capture.
        latest = null;
        clearPending(u);
        if (timer != null) { clearTimer(timer); timer = null; }
        return;
      }
      // Inflight or uncertain saves need an ordered correction rather
      // than discarding the user's revert. The revision fence still applies.
      latest = payload;
      writePending(u, payload, revision);
      if (timer != null) clearTimer(timer);
      timer = setTimer(() => {
        if (!current(e, u) || viewGeneration !== generation) return;
        timer = null; void flush();
      }, debounceMs);
    },
    flush,
    async loadCloud() {
      const u = uid; if (!u || running || deleting || resolving || status === 'checking') return;
      clearPending(u); latest = null;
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
        revision = cloud.revision; saved = cloud.payload;
        uncertain = false;
        writePending(u, latest, revision);
        resolving = false;
        setStatus('saving');
        await flush();
      } catch { if (current(e, u)) setStatus('failed'); }
      finally { if (current(e, u)) resolving = false; }
    },
    async deleteProgress() {
      const u = uid; const e = epoch;
      if (!u || !accountReady || running || deleting || resolving || status === 'conflict' || status === 'checking') return;
      deleting = true;
      const base = revision;
      try {
        const out = await opts.backend.transact(u, old => {
          requireCurrent(e, u);
          return applyRecord(old, { revision: base, payload: '', deleteProgress: true });
        });
        if (!current(e, u)) return;
        revision = out.revision; saved = ''; latest = null; uncertain = false;
        clearPending(u);
        replaceView(null, false);
        setStatus('deleted');
      } catch (err) {
        if (current(e, u)) {
          setStatus((err as { code?: string })?.code === 'progress-conflict' ? 'conflict' : 'failed');
        }
      } finally { if (current(e, u)) deleting = false; }
    },
  };
}
