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

const baseSession = { ageMonths: 30, track: 'social_pretend', rung: 3, interest: 'trains' };
const baseRows = [
  { role: 'user', text: 'My child loves trains' },
  { role: 'assistant', text: 'Try a train tunnel game.', gameTitle: 'Train Tunnel' },
];
const makeCopy = (label = 'trains') => ({
  session: { ...baseSession, interest: label },
  conversation: [
    { role: 'user', text: `My child loves ${label}` },
    { role: 'assistant', text: `Try a ${label} game.`, gameTitle: `${label} Game` },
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
const guestEraseKey = `${VERIFIED_GUEST_KEY}:erase`;

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { await tick(); await tick(); };

function memStore() {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
    map: m,
  };
}

function fakeBackend(initial = {}, initialUid = null) {
  const docs = new Map(Object.entries(initial));
  const b = {
    docs,
    uid: initialUid,
    cb: null,
    loads: 0,
    attempts: [],
    signInError: null,
    signOutError: null,
    transactError: null,
    onAuth(cb) {
      b.cb = cb;
      cb(b.uid);
      return () => { b.cb = null; };
    },
    async signIn() {
      if (b.signInError) throw b.signInError;
      b.uid = 'u1';
      b.cb?.('u1');
    },
    async signOut() {
      if (b.signOutError) throw b.signOutError;
      b.uid = null;
      b.cb?.(null);
    },
    emit(uid) {
      b.uid = uid;
      b.cb?.(uid);
    },
    async load(uid) {
      b.loads += 1;
      return docs.get(uid) ?? null;
    },
    async transact(uid, fn) {
      b.attempts.push(uid);
      if (b.transactError) {
        const err = b.transactError;
        b.transactError = null;
        throw err;
      }
      const out = fn(docs.get(uid) ?? null);
      if (out.changed) docs.set(uid, out.record);
      return out.record;
    },
  };
  return b;
}

function manualTimers() {
  let next = 0;
  const jobs = new Map();
  return {
    setTimer(fn) { jobs.set(++next, fn); return next; },
    clearTimer(id) { jobs.delete(id); },
    count: () => jobs.size,
    fire() {
      for (const [id, fn] of [...jobs]) {
        jobs.delete(id);
        fn();
      }
    },
  };
}

function harness(backend, store = memStore(), timers = manualTimers()) {
  const applied = [];
  const statuses = [];
  let visible = null;
  const sync = createCloudSync({
    backend,
    store,
    applyRemote: (copy, _gen, guest) => {
      visible = copy;
      applied.push({ copy, guest });
    },
    onStatus: (s) => statuses.push(s),
    debounceMs: 50,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const capture = (copy, gen = sync.generation()) => {
    visible = copy;
    sync.capture(copy, gen);
  };
  return { sync, store, timers, applied, statuses, capture, visible: () => visible };
}

test('CLOUD_STATUS_TEXT covers all documented statuses with non-empty strings', () => {
  const expected = [
    'signed-out', 'checking', 'ready', 'saved', 'saving', 'conflict', 'failed',
    'deleted', 'quarantined', 'erasing', 'erase-pending', 'erase-local-pending',
    'erase-failed', 'erase-refresh', 'guest-erase-pending', 'erase-keep-pending',
    'pending-review',
  ];
  assert.deepEqual(Object.keys(CLOUD_STATUS_TEXT).sort(), expected.sort());
  for (const key of expected) {
    assert.equal(typeof CLOUD_STATUS_TEXT[key], 'string');
    assert.ok(CLOUD_STATUS_TEXT[key].trim().length > 0, `empty text for ${key}`);
  }
});

test('filterSyncRows handles empty list, trailing local user turn, and sensitive assistant reply', () => {
  assert.deepEqual(filterSyncRows([]), []);

  const trailingLocal = [
    ...baseRows,
    { role: 'user', text: 'He put small beads in his mouth' },
  ];
  assert.deepEqual(filterSyncRows(trailingLocal), baseRows);

  const sensitiveReplyPair = [
    { role: 'user', text: 'Quick check please' },
    { role: 'assistant', text: 'Please call Poison Control at 1-800-222-1222 right away.' },
    { role: 'user', text: 'We switched to blocks' },
    { role: 'assistant', text: 'Stack two blocks together.' },
  ];
  assert.deepEqual(filterSyncRows(sensitiveReplyPair).map((r) => r.text), [
    'We switched to blocks',
    'Stack two blocks together.',
  ]);
});

test('filterSyncRows does not drop a following user row when a local turn lacks an assistant reply', () => {
  const rows = [
    { role: 'user', text: 'My toddler swallowed a coin' },
    { role: 'user', text: 'Later we rolled a soft ball' },
    { role: 'assistant', text: 'Roll the ball back and forth.' },
  ];
  assert.deepEqual(filterSyncRows(rows).map((r) => r.text), [
    'Later we rolled a soft ball',
    'Roll the ball back and forth.',
  ]);
});

test('filterSyncRows drops consecutive safety turns while preserving surrounding ordinary rows', () => {
  const rows = [
    baseRows[0],
    baseRows[1],
    { role: 'user', text: 'She has a fever today' },
    { role: 'assistant', text: 'Contact your pediatrician.' },
    { role: 'user', text: 'My toddler is not talking yet' },
    { role: 'assistant', text: 'Consider a developmental screening.' },
    { role: 'user', text: 'She likes stacking cups' },
  ];
  assert.deepEqual(filterSyncRows(rows).map((r) => r.text), [
    'My child loves trains',
    'Try a train tunnel game.',
    'She likes stacking cups',
  ]);
});

test('start cleanup unsubscribes auth, advances generation, clears timers, and resets signedIn', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('trains'), 1) }, 'u1');
  const timers = manualTimers();
  const h = harness(b, memStore(), timers);
  const stop = h.sync.start();
  await settle();
  assert.equal(h.sync.signedIn(), true);
  h.capture(makeCopy('boats'));
  assert.equal(timers.count(), 1);
  const genBefore = h.sync.generation();

  stop();
  assert.equal(h.sync.signedIn(), false);
  assert.equal(timers.count(), 0);
  assert.ok(h.sync.generation() > genBefore);

  b.emit('u1');
  await settle();
  assert.equal(b.loads, 1);
  assert.equal(b.attempts.length, 0);
});

test('duplicate onAuth emission with the same uid is a no-op', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('trains'), 2) }, 'u1');
  const h = harness(b);
  h.sync.start();
  await settle();
  assert.equal(b.loads, 1);
  assert.equal(h.sync.status(), 'saved');

  b.emit('u1');
  await settle();
  assert.equal(b.loads, 1);
  assert.equal(h.sync.status(), 'saved');
});

test('signIn failure sets status to failed when signed out; signOut failure is swallowed', async () => {
  const b = fakeBackend();
  const h = harness(b);
  h.sync.start();
  await settle();

  b.signInError = new Error('popup-closed');
  await h.sync.signIn();
  assert.equal(h.sync.status(), 'failed');
  assert.equal(h.sync.signedIn(), false);

  b.signOutError = new Error('network');
  await assert.doesNotReject(() => h.sync.signOut());
});

test('signed-out capture with blank copy removes verified guest key instead of storing empty state', async () => {
  const b = fakeBackend();
  const h = harness(b);
  h.sync.start();
  await settle();

  h.capture(makeCopy('dinosaurs'));
  assert.ok(h.store.getItem(VERIFIED_GUEST_KEY));

  h.capture(blankCopy());
  assert.equal(h.store.getItem(VERIFIED_GUEST_KEY), null);
});

test('capture with stale generation token is ignored in both signed-out and signed-in modes', async () => {
  const b = fakeBackend();
  const h = harness(b);
  h.sync.start();
  await settle();

  const stale = h.sync.generation() - 1;
  h.sync.capture(makeCopy('stale-guest'), stale);
  assert.equal(h.store.getItem(VERIFIED_GUEST_KEY), null);

  await h.sync.signIn();
  await settle();
  const oldSignedInGen = h.sync.generation() - 1;
  h.sync.capture(makeCopy('stale-account'), oldSignedInGen);
  assert.equal(h.store.getItem(pendingKey('u1')), null);
  assert.equal(h.timers.count(), 0);
});

test('flush and deleteProgress map progress-conflict errors to conflict status', async () => {
  const initial = makeRecord(makeCopy('trains'), 2);
  const b = fakeBackend({ u1: initial }, 'u1');
  const h = harness(b);
  h.sync.start();
  await settle();

  const conflictErr = Object.assign(new Error('conflict'), { code: 'progress-conflict' });
  b.transactError = conflictErr;
  h.capture(makeCopy('rockets'));
  await h.sync.flush();
  assert.equal(h.sync.status(), 'conflict');
  assert.ok(h.store.getItem(pendingKey('u1')));
  assert.deepEqual(b.docs.get('u1'), initial);

  await h.sync.loadCloud();
  await settle();
  assert.equal(h.sync.status(), 'saved');

  b.transactError = Object.assign(new Error('conflict'), { code: 'progress-conflict' });
  await h.sync.deleteProgress();
  assert.equal(h.sync.status(), 'conflict');
  assert.deepEqual(b.docs.get('u1'), initial);
});

test('retry and keepMine are safe no-ops outside their eligible states', async () => {
  const b = fakeBackend();
  const h = harness(b);
  h.sync.start();
  await settle();
  assert.equal(h.sync.status(), 'signed-out');
  assert.equal(h.sync.canEraseProgress(), false);

  await h.sync.retry();
  assert.equal(h.sync.status(), 'signed-out');
  assert.equal(b.loads, 0);

  await h.sync.signIn();
  await settle();
  assert.equal(h.sync.status(), 'ready');
  await h.sync.retry();
  await h.sync.keepMine();
  assert.equal(h.sync.status(), 'ready');
  assert.deepEqual(b.attempts, []);
});

test('eraseIntentToken and abandonEraseIntent enforce exact token match', async () => {
  const b = fakeBackend({ u1: makeRecord(makeCopy('trains'), 1) }, 'u1');
  const h = harness(b);
  h.sync.start();
  await settle();
  assert.equal(h.sync.eraseIntentToken(), null);

  h.store.setItem(eraseKey('u1'), '{"fake":"marker"}');
  const token = h.sync.eraseIntentToken();
  assert.ok(token);

  await h.sync.abandonEraseIntent(h.sync.generation(), '{"wrong":"token"}');
  assert.equal(h.store.getItem(eraseKey('u1')), '{"fake":"marker"}');
});

test('refreshEraseScope pauses active account and guest views when external erase markers appear', async () => {
  const b = fakeBackend();
  const h = harness(b);
  h.sync.start();
  await settle();
  assert.equal(h.sync.viewReady(h.sync.generation()), true);

  h.store.setItem(guestEraseKey, 'external-guest-erase');
  h.sync.refreshEraseScope();
  assert.equal(h.sync.status(), 'guest-erase-pending');
  assert.equal(h.sync.viewReady(h.sync.generation()), false);

  const b2 = fakeBackend({ u1: makeRecord(makeCopy('trains'), 1) }, 'u1');
  const h2 = harness(b2);
  h2.sync.start();
  await settle();
  assert.equal(h2.sync.ready(h2.sync.generation()), true);

  h2.store.setItem(eraseKey('u1'), 'external-account-erase');
  h2.sync.refreshEraseScope();
  assert.equal(h2.sync.status(), 'erase-pending');
  assert.equal(h2.sync.ready(h2.sync.generation()), false);
  assert.equal(h2.visible(), null);
});
