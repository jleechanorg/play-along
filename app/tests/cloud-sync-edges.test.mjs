import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_STATUS_TEXT,
  VERIFIED_GUEST_KEY,
  createCloudSync,
  filterSyncRows,
} from '../src/cloudSync.ts';
import { encodePayload } from '../src/cloudRecord.ts';
import { DEFAULT_SESSION } from '../src/state.ts';

const baseSession = { ageMonths: 30, track: 'social_pretend', rung: 3, interest: 'blocks' };
const baseRows = [
  { role: 'user', text: 'My child enjoys stacking blocks' },
  { role: 'assistant', text: 'Try a gentle tower countdown.', gameTitle: 'Tower Countdown' },
];
const makeCopy = (label = 'blocks') => ({
  session: { ...baseSession, interest: label },
  conversation: [
    { role: 'user', text: `My child likes ${label}` },
    { role: 'assistant', text: `Try a simple ${label} game.`, gameTitle: `Play ${label}` },
  ],
});
const makeRecord = (copy, revision = 1) => ({
  revision,
  payload: encodePayload(copy.session, copy.conversation),
  deleted: false,
});
const blankCopy = () => ({ session: DEFAULT_SESSION, conversation: [] });
const pendingKey = (uid) => `playalong:cloud-pending:${uid}`;
const eraseKey = (uid) => `playalong:cloud-erase:${uid}`;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { await tick(); await tick(); };

function memStore() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
    map,
  };
}

function fakeBackend(initial = {}, initialUid = null) {
  const docs = new Map(Object.entries(initial));
  const backend = {
    docs,
    uid: initialUid,
    cb: null,
    attempts: [],
    signInError: null,
    signOutError: null,
    transactError: null,
    onAuth(cb) {
      backend.cb = cb;
      cb(backend.uid);
      return () => { backend.cb = null; };
    },
    async signIn() {
      if (backend.signInError) throw backend.signInError;
      backend.emit('u1');
    },
    async signOut() {
      if (backend.signOutError) throw backend.signOutError;
      backend.emit(null);
    },
    emit(uid) {
      backend.uid = uid;
      backend.cb?.(uid);
    },
    async load(uid) {
      return docs.get(uid) ?? null;
    },
    async transact(uid, fn) {
      backend.attempts.push(uid);
      if (backend.transactError) {
        const err = backend.transactError;
        backend.transactError = null;
        throw err;
      }
      const out = fn(docs.get(uid) ?? null);
      if (out.changed) docs.set(uid, out.record);
      return out.record;
    },
  };
  return backend;
}

function manualTimers() {
  let nextId = 0;
  const jobs = new Map();
  const cleared = [];
  return {
    jobs,
    cleared,
    setTimer(fn) {
      const id = ++nextId;
      jobs.set(id, fn);
      return id;
    },
    clearTimer(id) {
      cleared.push(id);
      jobs.delete(id);
    },
    fire() {
      for (const [id, fn] of [...jobs]) {
        jobs.delete(id);
        fn();
      }
    },
  };
}

function harness(backend, store = memStore(), timers = {}) {
  const applied = [];
  const statuses = [];
  const sync = createCloudSync({
    backend,
    store,
    applyRemote: (copy, generation, guest) => applied.push({ copy, generation, guest }),
    onStatus: (status) => statuses.push(status),
    debounceMs: 0,
    setTimer: (fn) => { fn(); return 1; },
    clearTimer: () => {},
    ...timers,
  });
  return { sync, applied, statuses, store };
}

test('filterSyncRows handles empty, trailing user signal, consecutive users, and sensitive assistant reply', () => {
  assert.deepEqual(filterSyncRows([]), []);

  // Trailing user row with localTurnSignal (no assistant reply after it)
  assert.deepEqual(
    filterSyncRows([
      ...baseRows,
      { role: 'user', text: 'He put a marble in his mouth' },
    ]),
    baseRows,
  );

  // User row with localTurnSignal followed immediately by another user row
  // drops only the first row and preserves the following user turn.
  const consecutive = [
    { role: 'user', text: 'My child has a fever' },
    { role: 'user', text: 'We played with wooden trains later' },
    { role: 'assistant', text: 'Try a train bridge game.' },
  ];
  assert.deepEqual(
    filterSyncRows(consecutive).map((row) => row.text),
    ['We played with wooden trains later', 'Try a train bridge game.'],
  );

  // Benign user row paired with sensitiveReplySignal assistant row drops both.
  assert.deepEqual(
    filterSyncRows([
      { role: 'user', text: 'Quick question about earlier' },
      { role: 'assistant', text: 'Call Poison Control at 1-800-222-1222 right away.' },
      { role: 'user', text: 'Let us try sorting colors' },
    ]).map((row) => row.text),
    ['Let us try sorting colors'],
  );

  // Standalone assistant row without a preceding user row is preserved.
  const standalone = [{ role: 'assistant', text: 'Welcome back to play.' }];
  assert.deepEqual(filterSyncRows(standalone), standalone);
});

test('CLOUD_STATUS_TEXT covers every documented status with non-empty copy', () => {
  const expectedStatuses = [
    'signed-out', 'checking', 'ready', 'saved', 'saving', 'conflict',
    'failed', 'deleted', 'quarantined', 'erasing', 'erase-pending',
    'erase-local-pending', 'erase-failed', 'erase-refresh',
    'guest-erase-pending', 'erase-keep-pending', 'pending-review',
  ];
  assert.equal(VERIFIED_GUEST_KEY, 'playalong:verified-guest:v1');
  for (const status of expectedStatuses) {
    assert.equal(typeof CLOUD_STATUS_TEXT[status], 'string', `missing copy for ${status}`);
    assert.ok(CLOUD_STATUS_TEXT[status].trim().length > 0, `empty copy for ${status}`);
  }
});

test('signIn rejection sets failed when signed out; retry restores signed-out guest view', async () => {
  const b = fakeBackend();
  const h = harness(b);
  h.sync.start();
  await settle();
  b.signInError = new Error('popup-closed');
  await h.sync.signIn();
  assert.equal(h.sync.status(), 'failed');
  assert.equal(h.sync.signedIn(), false);

  await h.sync.retry();
  assert.equal(h.sync.status(), 'signed-out');
});

test('signIn rejection after auth switch does not clobber active account status', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('trains'), 2) });
  b.signIn = async () => {
    b.emit('u1');
    throw new Error('late-rejection');
  };
  const h = harness(b);
  h.sync.start();
  await settle();
  await h.sync.signIn();
  await settle();
  assert.equal(h.sync.signedIn(), true);
  assert.equal(h.sync.status(), 'saved');
});

test('signOut rejection is swallowed without throwing', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('trains'), 1) }, 'u1');
  b.signOutError = new Error('network-error');
  const h = harness(b);
  h.sync.start();
  await settle();
  await assert.doesNotReject(() => h.sync.signOut());
  assert.equal(h.sync.signedIn(), true);
});

test('flush maps progress-conflict error code to conflict status', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('blocks'), 1) }, 'u1');
  const h = harness(b);
  h.sync.start();
  await settle();
  b.transactError = Object.assign(new Error('revision mismatch'), { code: 'progress-conflict' });
  h.sync.capture(makeCopy('cars'), h.sync.generation());
  await settle();
  assert.equal(h.sync.status(), 'conflict');
  assert.ok(h.store.getItem(pendingKey('u1')));
});

test('deleteProgress maps progress-conflict error code to conflict status', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('blocks'), 1) }, 'u1');
  const h = harness(b);
  h.sync.start();
  await settle();
  b.transactError = Object.assign(new Error('revision mismatch'), { code: 'progress-conflict' });
  await h.sync.deleteProgress();
  assert.equal(h.sync.status(), 'conflict');
});

test('deleteProgress is a no-op when signed out or already in conflict', async () => {
  const signedOutBackend = fakeBackend();
  const hOut = harness(signedOutBackend);
  hOut.sync.start();
  await settle();
  await hOut.sync.deleteProgress();
  assert.deepEqual(signedOutBackend.attempts, []);

  const store = memStore();
  store.setItem(pendingKey('u1'), JSON.stringify({
    payload: encodePayload({ ...baseSession, interest: 'mine' }, baseRows),
    base: 1,
  }));
  const conflictBackend = fakeBackend({ u1: makeRecord(makeCopy('theirs'), 2) }, 'u1');
  const hConflict = harness(conflictBackend, store);
  hConflict.sync.start();
  await settle();
  assert.equal(hConflict.sync.status(), 'conflict');
  await hConflict.sync.deleteProgress();
  assert.deepEqual(conflictBackend.attempts, []);
  assert.equal(conflictBackend.docs.get('u1').deleted, false);
});

test('capture when signed out with blank copy removes VERIFIED_GUEST_KEY', async () => {
  const b = fakeBackend();
  const h = harness(b);
  h.sync.start();
  await settle();
  h.sync.capture(makeCopy('boats'), h.sync.generation());
  assert.ok(h.store.getItem(VERIFIED_GUEST_KEY));
  h.sync.capture(blankCopy(), h.sync.generation());
  assert.equal(h.store.getItem(VERIFIED_GUEST_KEY), null);
});

test('capture ignores mismatched generation and conflict status', async () => {
  const store = memStore();
  const mine = encodePayload({ ...baseSession, interest: 'mine' }, baseRows);
  store.setItem(pendingKey('u1'), JSON.stringify({ payload: mine, base: 1 }));
  const b = fakeBackend({ u1: makeRecord(makeCopy('theirs'), 2) }, 'u1');
  const h = harness(b, store);
  h.sync.start();
  await settle();
  assert.equal(h.sync.status(), 'conflict');
  h.sync.capture(makeCopy('ignored'), h.sync.generation());
  assert.equal(JSON.parse(store.getItem(pendingKey('u1'))).payload, mine);

  h.sync.capture(makeCopy('stale'), h.sync.generation() + 99);
  assert.equal(JSON.parse(store.getItem(pendingKey('u1'))).payload, mine);
  assert.deepEqual(b.attempts, []);
});

test('stop unsubscribe clears pending timer and invalidates prior generation', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('blocks'), 1) }, 'u1');
  const timers = manualTimers();
  const h = harness(b, memStore(), timers);
  const stop = h.sync.start();
  await settle();
  const gen = h.sync.generation();
  assert.equal(h.sync.ready(gen), true);

  h.sync.capture(makeCopy('puzzles'), gen);
  assert.equal(timers.jobs.size, 1);

  stop();
  assert.equal(timers.jobs.size, 0);
  assert.equal(timers.cleared.length, 1);
  assert.equal(h.sync.signedIn(), false);
  assert.equal(h.sync.ready(gen), false);
  assert.equal(h.sync.viewReady(gen), false);
});

test('eraseIntentToken returns null when clean and abandonEraseIntent ignores mismatched token', async () => {
  const store = memStore();
  const b = fakeBackend({ u1: makeRecord(makeCopy('blocks'), 1) }, 'u1');
  const h = harness(b, store);
  h.sync.start();
  await settle();
  assert.equal(h.sync.eraseIntentToken(), null);

  store.setItem(eraseKey('u1'), 'simulated-erase-marker');
  const token = h.sync.eraseIntentToken();
  assert.ok(token);

  await h.sync.abandonEraseIntent(h.sync.generation(), null);
  assert.equal(store.getItem(eraseKey('u1')), 'simulated-erase-marker');

  await h.sync.abandonEraseIntent(h.sync.generation(), '{"raw":"wrong","keep":null,"epoch":0}');
  assert.equal(store.getItem(eraseKey('u1')), 'simulated-erase-marker');
});
