// Firestore sign-in sync controller (Lane C slice 2), pure and injected:
// cloud.ts supplies the real Firebase backend on web; tests supply a fake.
// Semantics mirror the legacy dist/cloud.mjs client, adapted to the
// assistant-ui app: guest flow is untouched while signed out, first
// sign-in imports the local guest session when no cloud doc exists, cloud
// wins on later sign-ins, an unsynced pending copy that no longer matches
// the cloud revision surfaces a conflict (Load cloud / Keep mine) instead
// of silently overwriting either side, saves are debounced transactions
// through applyRecord, and delete is a tombstone. Local-only safety /
// concern / disengaged turns never enter the payload.
import { applyRecord, decodePayload, encodePayload, readRecord, type ApplyResult, type CloudRecord } from './cloudRecord.ts';
import { localTurnSignal, sensitiveReplySignal } from './logic.ts';
import type { KV, Row } from './state.ts';
import type { Session } from './transport.ts';

export interface CloudBackend {
  onAuth(cb: (uid: string | null) => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  load(uid: string): Promise<unknown>; // raw doc data, null when absent
  transact(uid: string, fn: (old: unknown) => ApplyResult): Promise<CloudRecord>;
}

export type CloudStatus =
  | 'signed-out' | 'checking' | 'saved' | 'saving' | 'conflict' | 'failed' | 'deleted';

export const CLOUD_STATUS_TEXT: Record<CloudStatus, string> = {
  'signed-out': 'Saved in this browser. Sign in with Google to back up your progress.',
  checking: 'Checking your saved progress…',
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

export interface CloudSync {
  start(): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  capture(copy: LocalCopy): void;
  flush(): Promise<void>;
  loadCloud(): Promise<void>; // conflict resolution: discard pending, take cloud
  keepMine(): Promise<void>; // conflict resolution: rebase pending onto cloud
  deleteProgress(): Promise<void>;
  readonly status: () => CloudStatus;
  readonly signedIn: () => boolean;
}

export function createCloudSync(opts: {
  backend: CloudBackend;
  store: KV;
  getLocal: () => LocalCopy;
  applyRemote: (copy: LocalCopy | null) => void;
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
  let revision = 0;
  let saved = '';
  let latest: string | null = null;
  let running = false;
  let deleting = false;
  let timer: unknown = null;

  const setStatus = (s: CloudStatus) => { status = s; opts.onStatus?.(s); };
  const current = (e: number, u: string) => epoch === e && uid === u;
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

  async function flush(): Promise<void> {
    const u = uid; const e = epoch;
    if (!u || running || deleting || status === 'conflict' || !latest) return;
    running = true;
    try {
      while (current(e, u) && !deleting && latest && latest !== saved) {
        const value = latest; const base = revision;
        setStatus('saving');
        const out = await opts.backend.transact(u, old =>
          applyRecord(old, { revision: base, payload: value, deleteProgress: false }));
        if (!current(e, u)) return;
        revision = out.revision; saved = out.payload;
        if (latest === saved) clearPending(u); else writePending(u, latest, revision);
        setStatus('saved');
      }
    } catch (err) {
      if (current(e, u)) {
        setStatus((err as { code?: string })?.code === 'progress-conflict' ? 'conflict' : 'failed');
      }
    } finally { running = false; }
  }

  async function load(u: string, e: number, discardPending = false): Promise<void> {
    setStatus('checking');
    try {
      const cloud = readRecord(await opts.backend.load(u));
      if (!current(e, u)) return;
      revision = cloud.revision; saved = cloud.payload;
      const pending = discardPending ? null : readPending(u);
      if (!pending || pending.payload === cloud.payload || discardPending) clearPending(u);
      if (pending && pending.payload !== cloud.payload) {
        // Unsynced local copy: keep it visible, never silently overwrite.
        latest = pending.payload;
        opts.applyRemote(decodePayload({ revision: pending.base, payload: pending.payload, deleted: false }));
        if (cloud.revision !== pending.base) { setStatus('conflict'); return; }
        setStatus('saving');
        await flush();
        return;
      }
      latest = null;
      if (cloud.revision === 0) {
        // First sign-in: import the local guest session as the cloud copy.
        opts.applyRemote(opts.getLocal());
        latest = encode(opts.getLocal());
        writePending(u, latest, 0);
        await flush();
        return;
      }
      opts.applyRemote(decodePayload(cloud));
      setStatus(cloud.deleted ? 'deleted' : 'saved');
    } catch {
      if (current(e, u)) setStatus('failed');
    }
  }

  return {
    status: () => status,
    signedIn: () => uid != null,
    start() {
      return opts.backend.onAuth(next => {
        epoch++; uid = next; revision = 0; saved = ''; latest = null; deleting = false;
        if (timer != null) { clearTimer(timer); timer = null; }
        if (!next) { setStatus('signed-out'); return; }
        void load(next, epoch);
      });
    },
    async signIn() {
      try { await opts.backend.signIn(); }
      catch { if (!uid) setStatus('failed'); }
    },
    async signOut() {
      try { await opts.backend.signOut(); } catch { /* auth listener owns state */ }
    },
    capture(copy) {
      const u = uid;
      if (!u || deleting || status === 'conflict' || status === 'checking') return;
      let payload: string;
      try { payload = encode(copy); } catch { return; }
      if (payload === saved && !running) return;
      latest = payload;
      writePending(u, payload, revision);
      if (timer != null) clearTimer(timer);
      timer = setTimer(() => { timer = null; void flush(); }, debounceMs);
    },
    flush,
    async loadCloud() {
      const u = uid; if (!u || running) return;
      clearPending(u); latest = null;
      await load(u, epoch, true);
    },
    async keepMine() {
      const u = uid; if (!u || running || status !== 'conflict' || !latest) return;
      // Rebase: adopt the cloud revision as the new base, then save mine
      // as the next revision. The other device's copy is superseded only
      // by this explicit choice.
      try {
        const cloud = readRecord(await opts.backend.load(u));
        revision = cloud.revision; saved = cloud.payload;
        writePending(u, latest, revision);
        setStatus('saving');
        await flush();
      } catch { setStatus('failed'); }
    },
    async deleteProgress() {
      const u = uid; const e = epoch;
      if (!u || running || deleting || status === 'conflict') return;
      deleting = true;
      try {
        const out = await opts.backend.transact(u, old =>
          applyRecord(old, { revision, payload: '', deleteProgress: true }));
        if (!current(e, u)) return;
        revision = out.revision; saved = ''; latest = null;
        clearPending(u);
        opts.applyRemote(null);
        setStatus('deleted');
      } catch (err) {
        if (current(e, u)) {
          setStatus((err as { code?: string })?.code === 'progress-conflict' ? 'conflict' : 'failed');
        }
      } finally { deleting = false; }
    },
  };
}
