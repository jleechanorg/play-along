import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_STATUS_TEXT,
  VERIFIED_GUEST_KEY,
  createCloudSync,
  filterSyncRows,
} from '../src/cloudSync.ts';
import { encodePayload } from '../src/cloudRecord.ts';
import { DEFAULT_SESSION } from '../src/state.ts';

const GUEST_ERASE_KEY = `${VERIFIED_GUEST_KEY}:erase`;
const GUEST_RECOVERY_KEY = `${VERIFIED_GUEST_KEY}:recovery`;
const accountEraseKey = uid => `playalong:cloud-erase:${uid}`;
const accountPendingKey = uid => `playalong:cloud-pending:${uid}`;
const abandonKey = marker => `${marker}:abandon`;

function makeStore(initial = {}, overrides = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) {
      if (overrides.getItem) return overrides.getItem(k, map);
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (overrides.setItem) return overrides.setItem(k, v, map);
      map.set(k, String(v));
    },
    removeItem(k) {
      if (overrides.removeItem) return overrides.removeItem(k, map);
      map.delete(k);
    },
  };
}

function makeHarness({
  initialStore = {},
  storeOverrides = {},
  loadImpl = async () => null,
  transactImpl = async () => { throw new Error('unexpected transact'); },
  signInImpl = async () => {},
  signOutImpl = async () => {},
  debounceMs = 50,
} = {}) {
  let authCb = null;
  let stopCalled = 0;
  const statuses = [];
  const applied = [];
  const timers = [];
  let nextTimerId = 1;
  const store = makeStore(initialStore, storeOverrides);

  const backend = {
    onAuth(cb) {
      authCb = cb;
      return () => { stopCalled += 1; authCb = null; };
    },
    signIn: signInImpl,
    signOut: signOutImpl,
    load: loadImpl,
    transact: transactImpl,
  };

  const sync = createCloudSync({
    backend,
    store,
    debounceMs,
    onStatus: s => statuses.push(s),
    applyRemote: (copy, generation, guest) => applied.push({ copy, generation, guest }),
    setTimer(fn, ms) {
      const entry = { id: nextTimerId++, fn, ms, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimer(entry) {
      if (entry) entry.cleared = true;
    },
  });

  return {
    sync,
    store,
    statuses,
    applied,
    timers,
    get stopCalled() { return stopCalled; },
    emitAuth(uid) {
      assert.ok(authCb, 'auth listener must be active');
      authCb(uid);
    },
    async flushMicrotasks(n = 6) {
      for (let i = 0; i < n; i++) await Promise.resolve();
    },
  };
}

function makeCopy(interest = 'blocks', text = 'Lets stack blocks') {
  return {
    session: { ...DEFAULT_SESSION, ageMonths: 24, track: 'problem_solving', rung: 2, interest },
    conversation: [
      { id: 'u1', role: 'user', text },
      { id: 'a1', role: 'assistant', text: 'Try making a two-block tower together.' },
    ],
  };
}

test('CLOUD_STATUS_TEXT defines non-empty distinct copy for every CloudStatus value', () => {
  const expectedKeys = [
    'signed-out', 'checking', 'ready', 'saved', 'saving', 'conflict', 'failed',
    'deleted', 'quarantined', 'erasing', 'erase-pending', 'erase-local-pending',
    'erase-failed', 'erase-refresh', 'guest-erase-pending', 'erase-keep-pending',
    'pending-review',
  ];
  assert.deepEqual(Object.keys(CLOUD_STATUS_TEXT).sort(), expectedKeys.sort());
  for (const key of expectedKeys) {
    assert.equal(typeof CLOUD_STATUS_TEXT[key], 'string');
    assert.ok(CLOUD_STATUS_TEXT[key].trim().length > 10, `empty text for ${key}`);
  }
  assert.equal(new Set(Object.values(CLOUD_STATUS_TEXT)).size, expectedKeys.length);
});

test('filterSyncRows handles trailing local user turn, consecutive user turns, and orphan sensitive assistant row', () => {
  const trailingLocal = [
    { id: '1', role: 'user', text: 'We played with wooden blocks' },
    { id: '2', role: 'assistant', text: 'Fun tower game!' },
    { id: '3', role: 'user', text: 'He has a fever and rash tonight' },
  ];
  assert.deepEqual(
    filterSyncRows(trailingLocal).map(r => r.id),
    ['1', '2'],
  );

  const consecutiveUsers = [
    { id: '1', role: 'user', text: 'Call 911 he is choking' },
    { id: '2', role: 'user', text: 'We like playing peekaboo with scarves' },
    { id: '3', role: 'assistant', text: 'Wave the scarf slowly and smile.' },
  ];
  assert.deepEqual(
    filterSyncRows(consecutiveUsers).map(r => r.id),
    ['2', '3'],
  );

  const sensitivePair = [
    { id: '1', role: 'user', text: 'Normal question about play' },
    { id: '2', role: 'assistant', text: 'Please call Poison Control at 1-800-222-1222 right away.' },
    { id: '3', role: 'user', text: 'Ready for a clapping game' },
  ];
  assert.deepEqual(
    filterSyncRows(sensitivePair).map(r => r.id),
    ['3'],
  );
});

test('readGuest rejects wrong provenance, non-string payload, and corrupt JSON while normalizing empty canonical guest', () => {
  const wrongProv = makeHarness({
    initialStore: {
      [VERIFIED_GUEST_KEY]: JSON.stringify({ provenance: 'account', payload: encodePayload(makeCopy().session, makeCopy().conversation) }),
    },
  });
  wrongProv.sync.start();
  wrongProv.emitAuth(null);
  assert.equal(wrongProv.sync.viewReady(wrongProv.sync.generation()), false);
  assert.equal(wrongProv.sync.status(), 'failed');

  const nonString = makeHarness({
    initialStore: {
      [VERIFIED_GUEST_KEY]: JSON.stringify({ provenance: 'guest', payload: 123 }),
    },
  });
  nonString.sync.start();
  nonString.emitAuth(null);
  assert.equal(nonString.sync.viewReady(nonString.sync.generation()), false);
  assert.equal(nonString.sync.status(), 'failed');

  const badJson = makeHarness({
    initialStore: { [VERIFIED_GUEST_KEY]: '{not-json' },
  });
  badJson.sync.start();
  badJson.emitAuth(null);
  assert.equal(badJson.sync.viewReady(badJson.sync.generation()), false);
  assert.equal(badJson.sync.status(), 'failed');

  const emptyPayload = encodePayload(DEFAULT_SESSION, []);
  const normalizedEmpty = makeHarness({
    initialStore: {
      [VERIFIED_GUEST_KEY]: JSON.stringify({ provenance: 'guest', payload: emptyPayload }),
    },
  });
  normalizedEmpty.sync.start();
  normalizedEmpty.emitAuth(null);
  assert.equal(normalizedEmpty.sync.status(), 'signed-out');
  assert.equal(normalizedEmpty.sync.viewReady(normalizedEmpty.sync.generation()), true);
  assert.equal(normalizedEmpty.applied.at(-1)?.copy, null);
});

test('eraseIntentToken and abandonEraseIntent enforce generation, token match, and marker presence', async () => {
  const h = makeHarness();
  h.sync.start();
  h.emitAuth(null);
  assert.equal(h.sync.eraseIntentToken(), null);

  // Clean store: abandonEraseIntent is a no-op
  await h.sync.abandonEraseIntent(h.sync.generation(), '{"raw":"x","keep":null,"epoch":0}');
  assert.equal(h.sync.status(), 'signed-out');

  // Seed a malformed guest erase marker
  h.store.setItem(GUEST_ERASE_KEY, '{"broken":true}');
  h.sync.refreshEraseScope();
  assert.equal(h.sync.status(), 'guest-erase-pending');
  const token = h.sync.eraseIntentToken();
  assert.ok(token);
  assert.deepEqual(JSON.parse(token), { raw: '{"broken":true}', keep: null, epoch: 0 });

  // Wrong generation is ignored
  await h.sync.abandonEraseIntent(h.sync.generation() + 99, token);
  assert.equal(h.store.getItem(GUEST_ERASE_KEY), '{"broken":true}');

  // Null or stale token is ignored
  await h.sync.abandonEraseIntent(h.sync.generation(), null);
  await h.sync.abandonEraseIntent(h.sync.generation(), JSON.stringify({ raw: 'other', keep: null, epoch: 0 }));
  assert.equal(h.store.getItem(GUEST_ERASE_KEY), '{"broken":true}');

  // Matching token abandons marker and preserves malformed bytes into guest recovery
  await h.sync.abandonEraseIntent(h.sync.generation(), token);
  assert.equal(h.store.getItem(GUEST_ERASE_KEY), null);
  assert.equal(h.store.getItem(abandonKey(GUEST_ERASE_KEY)), null);
  const recovery = JSON.parse(h.store.getItem(GUEST_RECOVERY_KEY));
  assert.ok(recovery.includes('{"broken":true}'));
  assert.equal(h.sync.status(), 'signed-out');
});

test('eraseIntentToken returns null when storage throws', () => {
  const h = makeHarness({
    storeOverrides: {
      getItem() { throw new Error('storage denied'); },
    },
  });
  h.sync.start();
  assert.equal(h.sync.eraseIntentToken(), null);
});

test('canEraseProgress and refreshEraseScope reflect signed-out, active account, and corrupt epoch', async () => {
  const guest = makeHarness();
  guest.sync.start();
  guest.emitAuth(null);
  assert.equal(guest.sync.canEraseProgress(), false);

  const account = makeHarness({
    loadImpl: async () => null,
  });
  account.sync.start();
  account.emitAuth('u-1');
  await account.flushMicrotasks();
  assert.equal(account.sync.status(), 'ready');
  assert.equal(account.sync.canEraseProgress(), true);

  // Corrupt account erase epoch pauses for erase and disables canEraseProgress
  account.store.setItem(`${accountEraseKey('u-1')}:epoch`, 'not-an-int');
  account.sync.refreshEraseScope();
  assert.equal(account.sync.canEraseProgress(), false);
  assert.equal(account.sync.status(), 'erase-refresh');

  // Corrupt guest erase epoch while signed out also fails closed
  guest.store.setItem(`${GUEST_ERASE_KEY}:epoch`, '0');
  guest.sync.refreshEraseScope();
  assert.equal(guest.sync.canEraseProgress(), false);
  assert.equal(guest.sync.status(), 'erase-refresh');
});

test('signIn rejection sets failed only within same signed-out epoch; signOut rejection is swallowed', async () => {
  let rejectSignIn;
  const h = makeHarness({
    signInImpl: () => new Promise((_, rej) => { rejectSignIn = rej; }),
    signOutImpl: async () => { throw new Error('network down'); },
  });
  h.sync.start();
  h.emitAuth(null);

  const p = h.sync.signIn();
  rejectSignIn(new Error('popup closed'));
  await p;
  assert.equal(h.sync.status(), 'failed');

  // signOut never rejects
  await assert.doesNotReject(() => h.sync.signOut());

  // Rejection arriving after auth transitions to signed-in must not overwrite 'ready'
  let lateReject;
  const h2 = makeHarness({
    signInImpl: () => new Promise((_, rej) => { lateReject = rej; }),
    loadImpl: async () => null,
  });
  h2.sync.start();
  h2.emitAuth(null);
  const p2 = h2.sync.signIn();
  h2.emitAuth('u-late');
  await h2.flushMicrotasks();
  assert.equal(h2.sync.status(), 'ready');
  lateReject(new Error('stale failure'));
  await p2;
  assert.equal(h2.sync.status(), 'ready');
});

test('deleteProgress surfaces conflict on progress-conflict code and failed on generic errors', async () => {
  const conflict = makeHarness({
    loadImpl: async () => ({
      revision: 1,
      payload: encodePayload(makeCopy().session, makeCopy().conversation),
      deleted: false,
    }),
    transactImpl: async () => {
      const err = new Error('stale revision');
      err.code = 'progress-conflict';
      throw err;
    },
  });
  conflict.sync.start();
  conflict.emitAuth('u-conflict');
  await conflict.flushMicrotasks();
  assert.equal(conflict.sync.status(), 'saved');

  await conflict.sync.deleteProgress();
  assert.equal(conflict.sync.status(), 'conflict');

  const generic = makeHarness({
    loadImpl: async () => ({
      revision: 1,
      payload: encodePayload(makeCopy().session, makeCopy().conversation),
      deleted: false,
    }),
    transactImpl: async () => { throw new Error('offline'); },
  });
  generic.sync.start();
  generic.emitAuth('u-generic');
  await generic.flushMicrotasks();
  await generic.sync.deleteProgress();
  assert.equal(generic.sync.status(), 'failed');
});

test('capture removes VERIFIED_GUEST_KEY when empty, ignores stale generation, and unsubscribe cancels debounce timer', async () => {
  let transactCount = 0;
  const h = makeHarness({
    loadImpl: async () => null,
    transactImpl: async () => {
      transactCount += 1;
      throw new Error('should not fire after stop');
    },
  });
  const stop = h.sync.start();
  h.emitAuth(null);

  // Stale generation capture is ignored
  h.sync.capture(makeCopy('cars'), h.sync.generation() + 5);
  assert.equal(h.store.getItem(VERIFIED_GUEST_KEY), null);

  // Valid guest save writes then empty save removes
  h.sync.capture(makeCopy('cars'), h.sync.generation());
  assert.ok(h.store.getItem(VERIFIED_GUEST_KEY));
  h.sync.capture({ session: DEFAULT_SESSION, conversation: [] }, h.sync.generation());
  assert.equal(h.store.getItem(VERIFIED_GUEST_KEY), null);

  // Account capture schedules debounce timer; stop() cancels it and unsubscribes
  h.emitAuth('u-stop');
  await h.flushMicrotasks();
  h.sync.capture(makeCopy('trains'), h.sync.generation());
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].cleared, false);
  assert.equal(h.sync.signedIn(), true);

  stop();
  assert.equal(h.stopCalled, 1);
  assert.equal(h.timers[0].cleared, true);
  assert.equal(h.sync.signedIn(), false);

  // Even if timer callback is invoked manually, it must not transact
  h.timers[0].fn();
  await h.flushMicrotasks();
  assert.equal(transactCount, 0);
});

test('eraseProgress and eraseGuestProgress guard wrong generation and auth mode', async () => {
  const h = makeHarness({ loadImpl: async () => null });
  h.sync.start();
  h.emitAuth(null);

  assert.equal(await h.sync.eraseGuestProgress(h.sync.generation() + 1), false);

  h.emitAuth('u-erase');
  await h.flushMicrotasks();
  // Signed in: eraseGuestProgress returns false
  assert.equal(await h.sync.eraseGuestProgress(h.sync.generation()), false);
  // Wrong generation: eraseProgress is a no-op
  await h.sync.eraseProgress(h.sync.generation() + 1);
  assert.equal(h.sync.status(), 'ready');
  assert.equal(h.store.getItem(accountEraseKey('u-erase')), null);
});

test('loadCloud pauses for erase when an erase marker appears after load', async () => {
  const h = makeHarness({ loadImpl: async () => null });
  h.sync.start();
  h.emitAuth('u-lc');
  await h.flushMicrotasks();
  assert.equal(h.sync.status(), 'ready');

  h.store.setItem(accountEraseKey('u-lc'), '{"pending":true}');
  await h.sync.loadCloud();
  assert.equal(h.sync.status(), 'erase-pending');
  assert.equal(h.sync.ready(h.sync.generation()), false);
  assert.equal(h.store.getItem(accountPendingKey('u-lc')), null);
});
