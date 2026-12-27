import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abandonMarkerKey } from '../../dist/erasure.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLOUD_MODULE_PATH = path.resolve(__dirname, '../../dist/cloud.mjs');
const CLOUD_MODULE_URL = pathToFileURL(CLOUD_MODULE_PATH).href;

const FIREBASE_APP = 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
const FIREBASE_AUTH = 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
const FIREBASE_FS = 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === FIREBASE_APP || specifier === FIREBASE_AUTH || specifier === FIREBASE_FS) {
      return { url: `stub:${specifier}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === `stub:${FIREBASE_APP}`) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export function initializeApp(cfg) { return { cfg }; }`,
      };
    }
    if (url === `stub:${FIREBASE_AUTH}`) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          export class GoogleAuthProvider {}
          export function getAuth() { return globalThis.__paTest.auth; }
          export function onAuthStateChanged(auth, cb) { globalThis.__paTest.authCb = cb; return () => {}; }
          export function signInWithPopup() { return globalThis.__paTest.signInWithPopup(); }
          export function signOut() { return globalThis.__paTest.signOut(); }
        `,
      };
    }
    if (url === `stub:${FIREBASE_FS}`) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          export function getFirestore() { return globalThis.__paTest.db; }
          export function doc(_db, col, id) { return { col, id }; }
          export function getDocFromServer(ref) { return globalThis.__paTest.getDocFromServer(ref); }
          export function runTransaction(db, fn) { return globalThis.__paTest.runTransaction(db, fn); }
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const ELEMENT_IDS = [
  'cloud-status',
  'game-area',
  'cloud-load',
  'cloud-retry',
  'cloud-keep-local',
  'google-in',
  'google-out',
  'cloud-delete',
  'cloud-erase',
  'guest-erase',
  'erase-abandon',
];

let importSeq = 0;

function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    throwOnGet: null,
    getItem(k) {
      if (this.throwOnGet && this.throwOnGet(k)) throw new Error('storage read failed');
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
  };
}

async function flushMicrotasks(count = 8) {
  for (let i = 0; i < count; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function loadCloudHarness(options = {}) {
  const elements = new Map(
    ELEMENT_IDS.map((id) => [
      id,
      {
        id,
        textContent: '',
        hidden: false,
        disabled: true,
        inert: false,
        onclick: null,
      },
    ]),
  );

  const storage = createStorage(options.storage || {});
  const windowListeners = new Map();
  const docListeners = new Map();
  const calls = {
    switchCopy: [],
    quarantineHistorical: [],
    showEraseScope: [],
    pauseEraseScope: [],
    clearResolvedRecovery: [],
    clearCopy: [],
    preserveActiveRecovery: [],
    refreshEraseScope: 0,
    transactions: 0,
    getDocs: 0,
  };

  let guestCopy = options.guestCopy ?? null;
  let guestRecovery = options.guestRecovery ?? false;
  let guestReadFailure = options.guestReadFailure ?? false;
  let quarantineBlocked = options.quarantineBlocked ?? false;
  let validGuestCopyFn = options.validGuestCopy ?? ((c) => !!c && typeof c === 'object' && !Array.isArray(c));
  let inspectHistoricalFn = options.inspectHistoricalCopy ?? (() => ({ changed: false }));
  let quarantineResult = options.quarantineResult ?? true;
  let switchCopyResult = options.switchCopyResult ?? { blocked: false, changed: false };
  let confirmResult = options.confirmResult ?? true;

  const ui = {
    localKey: 'play-trails-fictional-v1:guest',
    switchCopy(key, content, raw, blocked) {
      calls.switchCopy.push({ key, content, raw, blocked });
      if (key && content !== null && content !== undefined) {
        storage.setItem(key, JSON.stringify(content));
      }
      return typeof switchCopyResult === 'function'
        ? switchCopyResult(key, content, raw, blocked)
        : switchCopyResult;
    },
    quarantineHistorical(key, raw) {
      calls.quarantineHistorical.push({ key, raw });
      return typeof quarantineResult === 'function' ? quarantineResult(key, raw) : quarantineResult;
    },
    validGuestCopy: validGuestCopyFn,
    inspectHistoricalCopy: inspectHistoricalFn,
    showEraseScope(key, active) {
      calls.showEraseScope.push({ key, active });
    },
    pauseEraseScope(key, paused) {
      calls.pauseEraseScope.push({ key, paused });
    },
    clearResolvedRecovery(key, payload, revision) {
      calls.clearResolvedRecovery.push({ key, payload, revision });
    },
    clearCopy(key) {
      calls.clearCopy.push(key);
    },
    preserveActiveRecovery(key) {
      calls.preserveActiveRecovery.push(key);
    },
    browserCopy() {
      return guestCopy;
    },
    hasGuestRecovery() {
      return guestRecovery;
    },
    hasGuestReadFailure() {
      return guestReadFailure;
    },
    hasQuarantineBlocked() {
      return quarantineBlocked;
    },
    copyScopeLive() {
      return true;
    },
    refreshEraseScope() {
      calls.refreshEraseScope += 1;
    },
  };

  let remoteDoc = options.remoteDoc ?? null;
  const auth = { currentUser: null };
  const testState = {
    auth,
    db: {},
    authCb: null,
    signInWithPopup: options.signInWithPopup ?? (async () => {}),
    signOut: options.signOut ?? (async () => {}),
    async getDocFromServer() {
      calls.getDocs += 1;
      if (options.getDocFromServer) return options.getDocFromServer();
      return {
        exists: () => remoteDoc !== null,
        data: () => remoteDoc,
      };
    },
    async runTransaction(_db, fn) {
      calls.transactions += 1;
      if (options.runTransaction) return options.runTransaction(fn);
      const tx = {
        async get() {
          return {
            exists: () => remoteDoc !== null,
            data: () => remoteDoc,
          };
        },
        set(_ref, record) {
          remoteDoc = record;
        },
      };
      return fn(tx);
    },
  };

  const win = {
    playTrails: ui,
    confirm: () => confirmResult,
    addEventListener(type, fn) {
      windowListeners.set(type, fn);
    },
  };
  const doc = {
    getElementById(id) {
      const el = elements.get(id);
      if (!el) throw new Error(`missing element ${id}`);
      return el;
    },
    addEventListener(type, fn) {
      docListeners.set(type, fn);
    },
  };

  globalThis.__paTest = testState;
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = storage;

  importSeq += 1;
  await import(`${CLOUD_MODULE_URL}?case=${importSeq}`);

  const emitAuth = async (user) => {
    auth.currentUser = user;
    testState.authCb(user);
    await flushMicrotasks();
  };

  return {
    elements,
    storage,
    calls,
    window: win,
    document: doc,
    windowListeners,
    docListeners,
    auth,
    ui,
    emitAuth,
    getRemoteDoc: () => remoteDoc,
    setRemoteDoc: (d) => { remoteDoc = d; },
    setQuarantineBlocked: (v) => { quarantineBlocked = v; },
    setGuestCopy: (v) => { guestCopy = v; },
  };
}

const makeUser = (uid = 'u-1', token = 'tok-123') => ({
  uid,
  async getIdToken() {
    return typeof token === 'function' ? token() : token;
  },
});

const scopeKey = (uid = 'u-1') => `play-trails-fictional-v1:google:${uid}`;

test('bootstrap enables sign-in and wires storage and visibilitychange listeners', async () => {
  const h = await loadCloudHarness();
  assert.equal(h.elements.get('google-in').disabled, false);
  assert.equal(typeof h.windowListeners.get('storage'), 'function');
  assert.equal(typeof h.docListeners.get('visibilitychange'), 'function');

  h.windowListeners.get('storage')();
  h.docListeners.get('visibilitychange')();
  assert.equal(h.calls.refreshEraseScope, 2);
});

test('signed-out state handles clean storage, recovery flags, pending erase, keep pending, and read failure', async () => {
  const clean = await loadCloudHarness();
  await clean.emitAuth(null);
  assert.equal(clean.elements.get('google-in').hidden, false);
  assert.equal(clean.elements.get('google-out').hidden, true);
  assert.equal(clean.elements.get('guest-erase').hidden, false);
  assert.equal(clean.elements.get('game-area').inert, false);
  assert.match(clean.elements.get('cloud-status').textContent, /Saved in this browser/);

  const recovery = await loadCloudHarness({ guestRecovery: true });
  await recovery.emitAuth(null);
  assert.match(recovery.elements.get('cloud-status').textContent, /kept for recovery/);

  const readFail = await loadCloudHarness({ guestReadFailure: true });
  await readFail.emitAuth(null);
  assert.match(readFail.elements.get('cloud-status').textContent, /could not be read/);

  const guestKey = 'play-trails-fictional-v1:guest';
  const pendingErase = await loadCloudHarness({ storage: { [`${guestKey}:erase`]: '{}' } });
  await pendingErase.emitAuth(null);
  assert.equal(pendingErase.elements.get('game-area').inert, true);
  assert.equal(pendingErase.elements.get('erase-abandon').hidden, false);
  assert.match(pendingErase.elements.get('cloud-status').textContent, /Guest erasure is not confirmed/);

  const keepPending = await loadCloudHarness({
    storage: { [abandonMarkerKey(`${guestKey}:erase`)]: '{}' },
  });
  await keepPending.emitAuth(null);
  assert.equal(keepPending.elements.get('game-area').inert, true);
  assert.match(keepPending.elements.get('cloud-status').textContent, /Keeping recovery was not confirmed/);

  const storageThrow = await loadCloudHarness();
  storageThrow.storage.throwOnGet = () => true;
  await storageThrow.emitAuth(null);
  assert.equal(storageThrow.elements.get('game-area').inert, true);
  assert.match(storageThrow.elements.get('cloud-status').textContent, /could not be checked/);
});

test('first sign-in imports valid guest copy, backs up via transaction, and clears pending marker', async () => {
  const guest = { progress: 3, theme: 'trains' };
  const h = await loadCloudHarness({ guestCopy: guest, remoteDoc: null });

  await h.emitAuth(makeUser('u-1'));
  await flushMicrotasks();

  assert.equal(h.calls.transactions, 1);
  assert.deepEqual(h.getRemoteDoc(), {
    revision: 1,
    payload: JSON.stringify(guest),
    deleted: false,
  });
  assert.equal(h.storage.getItem(`${scopeKey('u-1')}:pending`), null);
  assert.equal(h.elements.get('cloud-status').textContent, 'Saved to Firestore.');
  assert.equal(h.elements.get('game-area').inert, false);
});

test('sign-in with deleted cloud doc quarantines stale diverged pending and local copies', async () => {
  const uid = 'u-del';
  const key = scopeKey(uid);
  const olderPending = JSON.stringify({ step: 1 });
  const newerLocal = JSON.stringify({ step: 2 });
  const pendingRaw = JSON.stringify({ payload: olderPending, base: 1 });

  const h = await loadCloudHarness({
    storage: {
      [key]: newerLocal,
      [`${key}:pending`]: pendingRaw,
    },
    remoteDoc: { revision: 2, payload: '', deleted: true },
  });

  await h.emitAuth(makeUser(uid));
  await flushMicrotasks();

  assert.equal(h.storage.getItem(`${key}:pending`), null);
  assert.ok(h.calls.quarantineHistorical.some((c) => c.raw === newerLocal));
  assert.ok(h.calls.quarantineHistorical.some((c) => c.raw === pendingRaw));
  assert.match(h.elements.get('cloud-status').textContent, /kept only in this browser/);
});

test('sign-in with diverged pending intent blocks auto-replay and offers keep-local or load-cloud', async () => {
  const uid = 'u-div';
  const key = scopeKey(uid);
  const queued = JSON.stringify({ step: 1 });
  const localNewer = JSON.stringify({ step: 2 });
  const pendingRaw = JSON.stringify({ payload: queued, base: 1 });

  const h = await loadCloudHarness({
    storage: {
      [key]: localNewer,
      [`${key}:pending`]: pendingRaw,
    },
    remoteDoc: { revision: 1, payload: JSON.stringify({ step: 0 }), deleted: false },
  });

  await h.emitAuth(makeUser(uid));
  await flushMicrotasks();

  assert.equal(h.calls.transactions, 0);
  assert.equal(h.storage.getItem(`${key}:pending`), null);
  assert.equal(h.elements.get('cloud-load').hidden, false);
  assert.equal(h.elements.get('cloud-keep-local').hidden, false);
  assert.match(h.elements.get('cloud-status').textContent, /older queued save/);
});

test('sign-in handles Firestore read error and storage epoch read failure cleanly', async () => {
  const fsFail = await loadCloudHarness({
    getDocFromServer: async () => {
      throw new Error('network down');
    },
  });
  await fsFail.emitAuth(makeUser('u-net'));
  assert.equal(fsFail.elements.get('cloud-load').hidden, false);
  assert.match(fsFail.elements.get('cloud-status').textContent, /Could not read Firestore/);

  const epochFail = await loadCloudHarness();
  epochFail.storage.throwOnGet = () => true;
  await epochFail.emitAuth(makeUser('u-ep'));
  assert.equal(epochFail.elements.get('cloud-retry').textContent, 'Retry storage check');
  assert.equal(epochFail.elements.get('game-area').inert, true);
});

test('playCloudChange guards oversized payloads, no-op matching saves, and progress conflicts', async () => {
  const saved = { round: 1 };
  const savedRaw = JSON.stringify(saved);
  let conflictNext = false;

  const h = await loadCloudHarness({
    remoteDoc: { revision: 2, payload: savedRaw, deleted: false },
    runTransaction: async (fn) => {
      if (conflictNext) {
        const err = new Error('conflict');
        err.code = 'progress-conflict';
        throw err;
      }
      const tx = {
        async get() {
          return { exists: () => true, data: () => ({ revision: 2, payload: savedRaw, deleted: false }) };
        },
        set() {},
      };
      return fn(tx);
    },
  });

  await h.emitAuth(makeUser('u-cap'));
  const txBefore = h.calls.transactions;

  // Matching save clears pending without calling runTransaction
  h.window.playCloudChange(saved);
  await flushMicrotasks();
  assert.equal(h.calls.transactions, txBefore);

  // Oversized payload triggers quarantine and blocks pending intent
  h.window.playCloudChange({ blob: 'x'.repeat(80010) });
  await flushMicrotasks();
  assert.equal(h.calls.quarantineHistorical.length, 1);
  assert.equal(h.elements.get('cloud-retry').hidden, true);
  assert.equal(h.elements.get('cloud-load').hidden, false);
  assert.match(h.elements.get('cloud-status').textContent, /could not be queued/);

  // Progress conflict surfaces cloud-load and hides cloud-retry
  conflictNext = true;
  h.window.playCloudChange({ round: 2 });
  await flushMicrotasks();
  assert.equal(h.calls.transactions, txBefore + 1);
  assert.equal(h.elements.get('cloud-retry').hidden, true);
  assert.equal(h.elements.get('cloud-load').hidden, false);
  assert.match(h.elements.get('cloud-status').textContent, /Another device changed/);
});

test('playCloudToken, playCloudResolvedRecovery, and popup-blocked sign-in error', async () => {
  let resolveToken;
  const h = await loadCloudHarness({
    remoteDoc: { revision: 1, payload: JSON.stringify({ ok: true }), deleted: false },
    signInWithPopup: async () => {
      const e = new Error('blocked');
      e.code = 'auth/popup-blocked';
      throw e;
    },
  });

  assert.equal(await h.window.playCloudToken(), null);

  await h.elements.get('google-in').onclick();
  assert.match(h.elements.get('cloud-status').textContent, /Allow pop-ups/);

  const user = makeUser('u-tok', 'jwt-abc');
  await h.emitAuth(user);
  assert.equal(await h.window.playCloudToken(), 'jwt-abc');

  h.window.playCloudResolvedRecovery(scopeKey('u-tok'));
  assert.equal(h.calls.clearResolvedRecovery.length, 1);

  // Sign out clears resolved recovery for the previous idle scope
  await h.emitAuth(null);
  assert.equal(h.calls.clearResolvedRecovery.length, 2);

  // Token invalidated if user signs out while getIdToken() is in flight
  const slowUser = makeUser('u-slow', () => new Promise((res) => { resolveToken = res; }));
  await h.emitAuth(slowUser);
  const pendingTok = h.window.playCloudToken();
  await h.emitAuth(null);
  resolveToken('late-token');
  assert.equal(await pendingTok, null);
});
