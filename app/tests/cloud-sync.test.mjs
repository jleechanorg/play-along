import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSync, filterSyncRows } from '../src/cloudSync.ts';
import { createAssistantChatModel } from '../src/assistantAdapter.ts';
import { encodePayload } from '../src/cloudRecord.ts';
import { DEFAULT_SESSION, SESSION_KEY, CONVERSATION_KEY, shareMessage } from '../src/state.ts';
import { buildAsk } from '../src/transport.ts';
const guestKey = 'playalong:verified-guest:v1';

const session = { ageMonths: 30, track: 'social_pretend', rung: 3, interest: 'trains' };
const rows = [
  { role: 'user', text: 'My child loves trains' },
  { role: 'assistant', text: 'Try a train tunnel game.', gameTitle: 'Train Tunnel' },
];
const local = () => ({ session, conversation: rows });

function fakeBackend(initial = null) {
  const b = {
    doc: initial, uid: null, cb: null, failNext: null,
    onAuth(cb) { b.cb = cb; cb(b.uid); return () => { b.cb = null; }; },
    async signIn() { b.uid = 'u1'; b.cb?.('u1'); },
    async signOut() { b.uid = null; b.cb?.(null); },
    async load() { return b.doc; },
    async transact(uid, fn) {
      if (b.failNext) { const e = b.failNext; b.failNext = null; throw e; }
      const out = fn(b.doc);
      if (out.changed) b.doc = out.record;
      return out.record;
    },
    emit(uid) { b.uid = uid; b.cb?.(uid); },
  };
  return b;
}
function memStore() {
  const m = new Map();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), map: m };
}
const tick = () => new Promise(r => setTimeout(r, 0));
function harness(backend, store = memStore(), initial = local(), timers = {}) {
  const applied = []; const statuses = [];
  let visible = initial;
  const sync = createCloudSync({
    backend, store, getLocal: () => visible,
    applyRemote: c => { visible = c; applied.push(c); },
    onStatus: s => statuses.push(s),
    debounceMs: 0, setTimer: fn => { fn(); return 1; }, clearTimer: () => {}, ...timers,
  });
  const generation = () => sync.generation?.() ?? 0;
  const capture = (copy, token = generation()) => { visible = copy; sync.capture(copy, token); };
  return { sync, applied, statuses, store, generation, capture, visible: () => visible };
}

test('guest flow signed out; capture never transacts but preserves verified guest', async () => {
  const b = fakeBackend(); const { sync, statuses, capture, store } = harness(b);
  sync.start(); await tick();
  capture(local()); await sync.flush();
  assert.equal(b.doc, null);
  assert.equal(sync.status(), 'signed-out');
  assert.deepEqual(statuses, ['signed-out']);
  assert.ok(store.getItem(guestKey), 'verified guest copy persists');
});

test('first sign-in imports local guest session to cloud revision 1', async () => {
  const b = fakeBackend(); const { sync, applied, capture } = harness(b);
  sync.start(); capture(local()); await sync.signIn(); await tick(); await tick();
  assert.equal(b.doc.revision, 1);
  assert.equal(b.doc.payload, encodePayload(session, rows));
  assert.equal(sync.status(), 'saved');
  assert.equal(applied.at(-1).session.interest, 'trains');
});

test('later sign-in restores cloud copy over local', async () => {
  const cloudSession = { ...session, interest: 'dinosaurs', ageMonths: 36 };
  const b = fakeBackend({ revision: 3, payload: encodePayload(cloudSession, rows), deleted: false });
  const { sync, applied } = harness(b);
  sync.start(); await sync.signIn(); await tick(); await tick();
  assert.equal(applied.at(-1).session.interest, 'dinosaurs');
  assert.equal(sync.status(), 'saved');
  assert.equal(b.doc.revision, 3); // restore does not rewrite
});

test('capture debounces into a transaction save at revision+1', async () => {
  const b = fakeBackend({ revision: 1, payload: encodePayload(session, rows), deleted: false });
  const { sync, capture } = harness(b);
  sync.start(); await sync.signIn(); await tick(); await tick();
  const next = { session: { ...session, rung: 4 }, conversation: rows };
  capture(next); await tick(); await tick();
  assert.equal(b.doc.revision, 2);
  assert.equal(b.doc.payload, encodePayload(next.session, rows));
  assert.equal(sync.status(), 'saved');
});

test('pending copy against moved cloud revision conflicts; keep-mine rebases', async () => {
  const store = memStore();
  const mine = encodePayload({ ...session, interest: 'mine' }, rows);
  store.setItem('playalong:cloud-pending:u1', JSON.stringify({ payload: mine, base: 1 }));
  const b = fakeBackend({ revision: 2, payload: encodePayload({ ...session, interest: 'theirs' }, rows), deleted: false });
  const { sync, applied } = harness(b, store);
  sync.start(); await sync.signIn(); await tick(); await tick();
  assert.equal(sync.status(), 'conflict');
  assert.equal(applied.at(-1).session.interest, 'mine'); // mine stays visible
  assert.equal(b.doc.revision, 2); // nothing overwritten
  await sync.keepMine();
  assert.equal(b.doc.revision, 3);
  assert.equal(b.doc.payload, mine);
  assert.equal(sync.status(), 'saved');
});

test('conflict load-cloud discards pending and restores cloud', async () => {
  const store = memStore();
  store.setItem('playalong:cloud-pending:u1',
    JSON.stringify({ payload: encodePayload({ ...session, interest: 'mine' }, rows), base: 1 }));
  const b = fakeBackend({ revision: 2, payload: encodePayload({ ...session, interest: 'theirs' }, rows), deleted: false });
  const { sync, applied } = harness(b, store);
  sync.start(); await sync.signIn(); await tick(); await tick();
  assert.equal(sync.status(), 'conflict');
  await sync.loadCloud();
  assert.equal(applied.at(-1).session.interest, 'theirs');
  assert.equal(sync.status(), 'saved');
  assert.equal(store.getItem('playalong:cloud-pending:u1'), null);
});

test('delete writes tombstone and applies fresh start', async () => {
  const b = fakeBackend({ revision: 2, payload: encodePayload(session, rows), deleted: false });
  const { sync, applied } = harness(b);
  sync.start(); await sync.signIn(); await tick(); await tick();
  await sync.deleteProgress();
  assert.deepEqual(b.doc, { revision: 3, payload: '', deleted: true });
  assert.equal(applied.at(-1), null);
  assert.equal(sync.status(), 'deleted');
});

test('failed save stays local with pending copy; retry flush succeeds', async () => {
  const b = fakeBackend({ revision: 1, payload: encodePayload(session, rows), deleted: false });
  const { sync, store, capture } = harness(b);
  sync.start(); await sync.signIn(); await tick(); await tick();
  b.failNext = new Error('unavailable');
  capture({ session: { ...session, rung: 5 }, conversation: rows });
  await tick(); await tick();
  assert.equal(sync.status(), 'failed');
  assert.ok(store.getItem('playalong:cloud-pending:u1'));
  await sync.flush();
  assert.equal(b.doc.revision, 2);
  assert.equal(sync.status(), 'saved');
});

test('local-only safety turns never enter the sync payload', () => {
  const withSafety = [
    ...rows,
    { role: 'user', text: 'He put a handful of small beads in his mouth and is chewing' },
    { role: 'assistant', text: 'Call Poison Control now.' },
    { role: 'user', text: 'They love the train game' },
  ];
  const filtered = filterSyncRows(withSafety);
  assert.deepEqual(filtered.map(r => r.text), [
    'My child loves trains', 'Try a train tunnel game.', 'They love the train game',
  ]);
  assert.ok(!encodePayload(session, filtered).includes('beads'));
});

const copyWith = label => ({
  session: { ...session, interest: label },
  conversation: [{ role: 'user', text: label + ' play' }, { role: 'assistant', text: label + ' game' }],
});
const record = (copy, revision = 1) => ({ revision, payload: encodePayload(copy.session, copy.conversation), deleted: false });
const blank = { session: DEFAULT_SESSION, conversation: [] };
const pendingKey = uid => 'playalong:cloud-pending:' + uid;
const accountA = copyWith('Account A sentinel');
const accountB = copyWith('Account B sentinel');
const actualGuest = copyWith('Guest trains');
const settle = async () => { await tick(); await tick(); };
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
function multiBackend(initial = {}, initialUid = null) {
  const docs = new Map(Object.entries(initial));
  const b = {
    docs, uid: initialUid, cb: null, writes: [], attempts: [], loadHook: null, transactionHook: null,
    onAuth(cb) { b.cb = cb; cb(b.uid); return () => { b.cb = null; }; },
    async signIn() { b.emit('B'); },
    async signOut() { b.emit(null); },
    emit(uid) { b.uid = uid; b.cb?.(uid); },
    async load(uid) {
      if (b.loadHook) await b.loadHook(uid);
      return docs.get(uid) ?? null;
    },
    async transact(uid, fn) {
      b.attempts.push(uid);
      if (b.transactionHook) await b.transactionHook(uid);
      const out = fn(docs.get(uid) ?? null);
      if (out.changed) { docs.set(uid, out.record); b.writes.push({ uid, ...out.record }); }
      return out.record;
    },
  };
  return b;
}

test('A restored then sign-out then B revision zero: no A visible, pending or writes', async () => {
  const b = multiBackend({ A: record(accountA, 3) }, 'A');
  const h = harness(b);
  h.sync.start(); await settle();
  assert.equal(h.visible().session.interest, accountA.session.interest);
  const oldToken = h.generation();
  await h.sync.signOut();
  assert.equal(h.visible(), null, 'sign-out clears account, no verified guest exists');
  h.sync.capture(accountA, oldToken); // stale callback cannot become a guest
  b.emit('B');
  assert.equal(h.visible(), null, 'B checking must clear visible old scope');
  await settle();
  assert.equal(h.visible(), null);
  assert.equal(h.sync.status(), 'ready');
  h.sync.capture(accountA, oldToken); // stale callback cannot become B pending
  h.sync.capture(blank, h.generation()); // mounting a blank view is not a write
  await settle();
  assert.equal(h.store.getItem(guestKey), null);
  assert.equal(h.store.getItem(pendingKey('B')), null);
  assert.equal(b.docs.has('B'), false);
  assert.deepEqual(b.attempts, []);
});

test('direct A to empty B: no B document or transaction even before UI assertions', async () => {
  const b = multiBackend({ A: record(accountA, 3) }, 'A');
  const h = harness(b);
  h.sync.start(); await settle();
  b.emit('B'); await settle();
  assert.equal(b.docs.has('B'), false, 'A sentinel must not become B revision 1');
  assert.deepEqual(b.attempts, []);
  assert.equal(h.visible(), null);
});
test('unknown startup legacy session/rows cannot import into restored empty account', async () => {
  const store = memStore();
  store.setItem(SESSION_KEY, JSON.stringify(accountA.session));
  store.setItem(CONVERSATION_KEY, JSON.stringify(accountA.conversation));
  const b = multiBackend({}, 'B');
  const h = harness(b, store, accountA);
  h.sync.start(); await settle();
  assert.equal(h.visible(), null);
  assert.equal(h.sync.status(), 'ready');
  assert.equal(store.getItem(pendingKey('B')), null);
  assert.deepEqual(b.writes, []);
});

test('verified guest captured before sign-in, imported once, restored on sign-out', async () => {
  const b = multiBackend();
  const h = harness(b);
  h.sync.start();
  h.capture(actualGuest);
  const rawGuest = h.store.getItem(guestKey);
  assert.equal(JSON.parse(rawGuest).provenance, 'guest');
  await h.sync.signIn(); await settle();
  assert.equal(h.visible().session.interest, actualGuest.session.interest);
  assert.deepEqual(b.writes.map(w => [w.uid, w.revision]), [['B', 1]]);
  h.capture(accountB); await settle();
  assert.equal(h.store.getItem(guestKey), rawGuest, 'account changes never overwrite guest');
  await h.sync.signOut();
  assert.equal(h.visible().session.interest, actualGuest.session.interest);
  await h.sync.signIn(); await settle();
  assert.equal(h.visible().session.interest, accountB.session.interest);
  assert.deepEqual(b.writes.map(w => [w.uid, w.revision]), [['B', 1], ['B', 2]]);
});

test('persisted verified guest is restored only after observed signed-out auth', async () => {
  const store = memStore();
  const first = harness(multiBackend(), store);
  first.sync.start(); first.capture(actualGuest);
  const restoredAccount = multiBackend({}, 'B');
  const h = harness(restoredAccount, store, accountA);
  h.sync.start(); await settle();
  assert.equal(h.visible(), null, 'auto-restored UID must not import guest');
  assert.deepEqual(restoredAccount.writes, []);
  await h.sync.signOut();
  assert.equal(h.visible().session.interest, actualGuest.session.interest);
  await h.sync.signIn(); await settle();
  assert.deepEqual(restoredAccount.writes.map(w => w.uid), ['B']);
});

test('same UID pending revision zero recovers; foreign pending stays isolated', async () => {
  const store = memStore();
  store.setItem(pendingKey('A'), JSON.stringify({ payload: record(accountA).payload, base: 0 }));
  store.setItem(pendingKey('B'), JSON.stringify({ payload: record(accountB).payload, base: 0 }));
  const b = multiBackend({}, 'B');
  const h = harness(b, store, accountA);
  h.sync.start(); await settle();
  assert.equal(h.visible().session.interest, accountB.session.interest);
  assert.deepEqual(b.writes.map(w => [w.uid, w.payload]), [['B', record(accountB).payload]]);
  assert.ok(store.getItem(pendingKey('A')));
  assert.equal(store.getItem(pendingKey('B')), null);
});

test('failed B initial load cannot capture or upload stale A state', async () => {
  const b = multiBackend({ A: record(accountA) }, 'A');
  const h = harness(b);
  h.sync.start(); await settle();
  const old = h.generation();
  b.loadHook = async uid => { if (uid === 'B') throw new Error('offline'); };
  b.emit('B'); await settle();
  assert.equal(h.visible(), null);
  assert.equal(h.sync.status(), 'failed');
  h.sync.capture(accountA, old);
  h.sync.capture(accountB, h.generation());
  await h.sync.flush();
  assert.equal(h.store.getItem(pendingKey('B')), null);
  assert.deepEqual(b.attempts, []);
});

test('late A load cannot replace B confirmed view', async () => {
  const b = multiBackend({ A: record(accountA), B: record(accountB) }, 'A');
  const gate = deferred();
  b.loadHook = uid => uid === 'A' ? gate.promise : undefined;
  const h = harness(b);
  h.sync.start();
  b.emit('B'); await settle();
  assert.equal(h.visible().session.interest, accountB.session.interest);
  gate.resolve(); await settle();
  assert.equal(h.visible().session.interest, accountB.session.interest);
  assert.deepEqual(b.attempts, []);
});

test('stale transaction callback is fenced; old finally cannot unblock new account save', async () => {
  const b = multiBackend({ A: record(accountA), B: record(accountB) }, 'A');
  const ga = deferred(), gb = deferred();
  b.transactionHook = uid => uid === 'A' ? ga.promise : gb.promise;
  const h = harness(b);
  h.sync.start(); await settle();
  h.capture(copyWith('A changed'));
  b.emit('B'); await settle();
  h.capture(copyWith('B changed'));
  ga.resolve(); await settle();
  h.capture(copyWith('B newer'));
  assert.deepEqual(b.attempts, ['A', 'B'], 'old finally must not release B transaction lock');
  gb.resolve(); await settle();
  assert.deepEqual(b.writes.map(w => [w.uid, w.revision]), [['B', 2], ['B', 3]]);
  assert.equal(b.docs.get('A').payload, record(accountA).payload);
  assert.equal(b.docs.get('B').payload, record(copyWith('B newer')).payload);
  assert.ok(h.store.getItem(pendingKey('A')), 'old A pending remains for same account recovery');
});

test('late keep-mine rebase and delete cannot cross an auth epoch', async () => {
  const store = memStore();
  store.setItem(pendingKey('A'), JSON.stringify({ payload: record(copyWith('A pending')).payload, base: 1 }));
  const b = multiBackend({ A: record(accountA, 2), B: record(accountB) }, 'A');
  const h = harness(b, store);
  h.sync.start(); await settle();
  assert.equal(h.sync.status(), 'conflict');
  const loadGate = deferred();
  b.loadHook = uid => uid === 'A' ? loadGate.promise : undefined;
  const keep = h.sync.keepMine();
  b.emit('B'); await settle();
  loadGate.resolve(); await keep;
  assert.deepEqual(b.attempts, []);
  assert.equal(h.visible().session.interest, accountB.session.interest);
  const deleteGate = deferred();
  b.transactionHook = uid => uid === 'B' ? deleteGate.promise : undefined;
  const deleting = h.sync.deleteProgress();
  b.emit('A'); await settle();
  deleteGate.resolve(); await deleting;
  assert.deepEqual(b.writes, []);
  assert.equal(h.sync.status(), 'conflict');
  assert.equal(h.visible().session.interest, 'A pending');
});

test('newer deletion wins over stale pending and clean mount never resurrects', async () => {
  const store = memStore();
  store.setItem(pendingKey('B'), JSON.stringify({ payload: record(accountB).payload, base: 1 }));
  const tombstone = { revision: 2, payload: '', deleted: true };
  const b = multiBackend({ B: tombstone }, 'B');
  const h = harness(b, store);
  h.sync.start(); await settle();
  assert.equal(h.visible(), null);
  assert.equal(h.sync.status(), 'deleted');
  h.sync.capture(blank, h.generation()); await settle();
  assert.deepEqual(b.docs.get('B'), tombstone);
  assert.equal(store.getItem(pendingKey('B')), null);
  assert.deepEqual(b.attempts, []);
});

function manualTimers() {
  let next = 0;
  const jobs = new Map();
  return {
    setTimer(fn) { jobs.set(++next, fn); return next; },
    clearTimer(id) { jobs.delete(id); },
    fire() { for (const [id, fn] of [...jobs]) { jobs.delete(id); fn(); } },
  };
}
test('start over cancels unsent initial progress for absent and deleted cloud records', async () => {
  for (const old of [null, { revision: 2, payload: '', deleted: true }]) {
    const b = multiBackend(old ? { B: old } : {}, 'B');
    const timers = manualTimers();
    const h = harness(b, memStore(), local(), timers);
    h.sync.start(); await settle();
    h.capture(accountB);
    assert.ok(h.store.getItem(pendingKey('B')), 'first progress queued');
    h.capture(blank);
    assert.equal(h.store.getItem(pendingKey('B')), null, 'start over cancels pending progress');
    timers.fire(); await settle();
    assert.deepEqual(b.attempts, []);
    assert.deepEqual(b.docs.get('B') ?? null, old);
  }
});

test('start over while first save in-flight queues blank correction at new revision', async () => {
  for (const old of [null, { revision: 2, payload: '', deleted: true }]) {
    const b = multiBackend(old ? { B: old } : {}, 'B');
    const gate = deferred();
    b.transactionHook = () => gate.promise;
    const h = harness(b);
    h.sync.start(); await settle();
    h.capture(accountB);
    assert.deepEqual(b.attempts, ['B']);
    h.capture(blank);
    assert.equal(JSON.parse(h.store.getItem(pendingKey('B'))).payload, encodePayload(blank.session, []));
    gate.resolve(); await settle();
    const base = old?.revision ?? 0;
    assert.deepEqual(b.writes.map(w => [w.uid, w.revision]), [['B', base + 1], ['B', base + 2]]);
    assert.equal(b.docs.get('B').payload, encodePayload(blank.session, []));
    assert.equal(h.store.getItem(pendingKey('B')), null);
  }
});

test('A → queued B → A cancels proven-unsent edit and timer', async () => {
  const b = multiBackend({ B: record(accountA) }, 'B');
  const timers = manualTimers();
  const h = harness(b, memStore(), local(), timers);
  h.sync.start(); await settle();
  h.capture(accountB);
  assert.ok(h.store.getItem(pendingKey('B')));
  h.capture(accountA);
  assert.equal(h.store.getItem(pendingKey('B')), null);
  timers.fire(); await settle();
  assert.deepEqual(b.attempts, []);
  assert.deepEqual(b.docs.get('B'), record(accountA));
});

test('A → inflight B → A saves ordered correction and clears pending', async () => {
  const b = multiBackend({ B: record(accountA) }, 'B');
  const gate = deferred();
  b.transactionHook = () => gate.promise;
  const h = harness(b);
  h.sync.start(); await settle();
  h.capture(accountB);
  assert.deepEqual(b.attempts, ['B']);
  h.capture(accountA);
  assert.equal(JSON.parse(h.store.getItem(pendingKey('B'))).payload, record(accountA).payload);
  gate.resolve(); await settle();
  assert.deepEqual(b.writes.map(w => [w.revision, w.payload]), [[2, record(accountB).payload], [3, record(accountA).payload]]);
  assert.equal(h.store.getItem(pendingKey('B')), null);
});

test('attempted B with unknown receipt cannot be treated as unsent on revert', async () => {
  for (const committed of [false, true]) {
    const b = multiBackend({ B: record(accountA) }, 'B');
    const timers = manualTimers();
    const h = harness(b, memStore(), local(), timers);
    h.sync.start(); await settle();
    b.transactionHook = () => {
      if (committed) b.docs.set('B', record(accountB, 2));
      throw new Error('unknown receipt');
    };
    h.capture(accountB); timers.fire(); await settle();
    assert.equal(h.sync.status(), 'failed');
    h.capture(accountA);
    assert.equal(JSON.parse(h.store.getItem(pendingKey('B'))).payload, record(accountA).payload);
    b.transactionHook = null;
    timers.fire(); await settle();
    assert.equal(b.attempts.length, 2);
    assert.equal(h.sync.status(), committed ? 'conflict' : 'saved');
    assert.deepEqual(b.docs.get('B'), committed ? record(accountB, 2) : record(accountA));
    if (committed) assert.ok(h.store.getItem(pendingKey('B')));
    else assert.equal(h.store.getItem(pendingKey('B')), null);
    assert.deepEqual(b.writes, []);
  }
});

test('failed initial restore Retry reloads the same UID, retains pending, rejects concurrent retry', async () => {
  const s = memStore();
  const pending = JSON.stringify({ payload: record(accountB).payload, base: 1 });
  s.setItem(pendingKey('B'), pending);
  const b = multiBackend({ B: record(accountA) }, 'B');
  const h = harness(b, s);
  const loads = [];
  b.loadHook = async uid => { loads.push(uid); throw new Error('offline'); };
  h.sync.start(); await settle();
  assert.equal(h.sync.status(), 'failed');
  assert.equal(h.visible(), null);
  assert.equal(h.sync.ready(h.generation()), false);
  assert.equal(s.getItem(pendingKey('B')), pending);
  const gate = deferred();
  b.loadHook = uid => { loads.push(uid); return gate.promise; };
  const p = h.sync.retry();
  await h.sync.retry();
  assert.equal(h.sync.status(), 'checking');
  assert.equal(s.getItem(pendingKey('B')), pending);
  assert.deepEqual(loads, ['B', 'B']);
  gate.resolve(); await p; await settle();
  assert.equal(h.sync.status(), 'saved');
  assert.equal(h.sync.ready(h.generation()), true);
  assert.equal(h.visible().session.interest, accountB.session.interest);
  assert.deepEqual(b.writes.map(w => [w.uid, w.revision]), [['B', 2]]);
});

test('failed guest import restore retains original verified import intent on Retry', async () => {
  const b = multiBackend();
  const h = harness(b);
  h.sync.start(); h.capture(actualGuest);
  b.loadHook = () => { throw new Error('offline'); };
  await h.sync.signIn(); await settle();
  assert.equal(h.sync.status(), 'failed');
  assert.equal(h.sync.ready(h.generation()), false);
  b.loadHook = null;
  await h.sync.retry(); await settle();
  assert.equal(h.visible().session.interest, actualGuest.session.interest);
  assert.deepEqual(b.writes.map(w => [w.uid, w.revision]), [['B', 1]]);
  await h.sync.retry();
  assert.equal(b.writes.length, 1);
});

test('stale retry cannot replace B after account switch; only verified current runtime may run', async () => {
  const b = multiBackend({ A: record(accountA), B: record(accountB) }, 'A');
  b.loadHook = () => { throw new Error('offline'); };
  const h = harness(b);
  assert.equal(h.sync.ready(h.generation()), false);
  h.sync.start(); await settle();
  const oldGeneration = h.generation();
  const gate = deferred();
  b.loadHook = uid => uid === 'A' ? gate.promise : undefined;
  const p = h.sync.retry();
  const calls = [];
  function makeModel(generation) {
    return createAssistantChatModel({
      apiBase:'',guestId:'scope-fixture-12345678',
      canRun: () => h.sync.ready(generation),
      getSession: () => { calls.push('session'); return accountB.session; },
      onSession: () => calls.push('save'), onCard: () => calls.push('card'),
      fetchFn: async () => {
        calls.push('POST');
        return new Response(JSON.stringify({reply:'Try a quiet game.',card:{title:'Quiet Dino Nest',play:'Build a nest.',watch_for:'Placing a block.'}}),{status:200});
      }, sleepFn: async () => {},
    });
  }
  async function run(model, text) {
    const out = [];
    for await (const item of model.run({messages:[{id:'scope-message',role:'user',content:[{type:'text',text}]}],abortSignal:new AbortController().signal,runConfig:{},context:{}})) out.push(item);
    return out;
  }
  const oldModel = makeModel(oldGeneration);
  assert.deepEqual(await run(oldModel,'My child loves blocks'), []);
  assert.deepEqual(await run(oldModel,'My toddler put a bead in their mouth'), []);
  assert.deepEqual(calls, []);
  b.emit('B');
  const checkingModel = makeModel(h.generation());
  assert.deepEqual(await run(checkingModel,'My child loves blocks'), []);
  assert.deepEqual(calls, []);
  await settle();
  gate.resolve(); await p;
  assert.equal(h.visible().session.interest, accountB.session.interest);
  assert.equal(h.sync.ready(oldGeneration), false);
  assert.deepEqual(await run(oldModel,'My child loves blocks'), []);
  assert.deepEqual(await run(checkingModel,'My child loves blocks'), []);
  assert.deepEqual(calls, []);
  const fresh = makeModel(h.generation());
  assert.ok((await run(fresh,'My child loves blocks')).length);
  assert.ok(calls.includes('save'));
  assert.equal(calls.filter(x => x === 'POST').length, 1);
  assert.deepEqual(b.writes, []);
});


test('local-only derived facts never update durable account or next provider turn; explicit play still saves', async () => {
  const original = { session: { ageMonths:12, ageKnown:true, track:'social_pretend', rung:3, interest:'blocks' }, conversation:[] };
  const b = multiBackend({ B: record(original) }, 'B');
  const timers = manualTimers();
  const h = harness(b, memStore(), original, timers);
  h.sync.start(); await settle();
  let current = h.visible().session;
  const restored = {...current};
  const token = h.generation();
  const messages = [], requests = [], saves = [];
  const model = createAssistantChatModel({
    apiBase:'', guestId:'privacy-fixture-12345',
    getSession: () => current,
    onSession: next => {
      current = next; saves.push({...next});
      h.sync.capture({session:current,conversation:[]}, token);
    },
    sleepFn:async()=>{},
    fetchFn:async(url,init)=>{
      requests.push({url,body:JSON.parse(init.body)});
      return new Response(JSON.stringify({reply:'Try a quiet game.',card:{title:'Quiet block nest',play:'Build a nest.',watch_for:'Placing a block.'}}),{status:200});
    },
  });
  async function run(id, text, action) {
    messages.push({id,role:'user',content:[{type:'text',text}],...(action ? {metadata:{custom:{playAlongOutcome:action}}} : {})});
    let final;
    for await (const item of model.run({messages,abortSignal:new AbortController().signal,runConfig:{},context:{}})) final = item;
    assert.ok(final?.content[0]?.text);
    if (id === 'no-variations') assert.ok(!final.content.some(p => p.type === 'tool-call'));
    messages.push({id:'reply-'+id,role:'assistant',content:final.content});
    // Mirror settled-row capture; the existing privacy filter must reject
    // the raw local row as well as the derived session facts above.
    h.sync.capture({session:current,conversation:messages.map(m=>({role:m.role,text:m.content[0].text}))},token);
    return final.content[0].text;
  }
  const excluded = [
    ['fever','My 36-month-old has a fever.',/pediatrician/i],
    ['allergy','My toddler is allergic to Fictional Allergen.',/pediatrician/i],
    ['name','My child’s name is Fictional Sentinel.',/name|privacy/i],
    ['birth','My toddler was born on May 17, 2024.',/name|privacy/i],
    ['safety','My 36-month-old put beads in her mouth.',/Poison Control/i],
    ['privacy','My 36-month-old: should I tell you her full name?',/name|privacy/i],
    ['concern',"My 36-month-old is not talking yet.",/developmental screening/i],
    ['disengaged','My 36-month-old walked away.',/stop|done/i],
    ['no-variations','My 36-month-old: no variations.',/^Okay, no variations\.$/],
    ['bedtime','My 36-month-old has bedtime wiggles.',/bedtime|sleep/i],
  ];
  for(const [id,text,reply] of excluded){
    assert.match(await run(id,text),reply);
    assert.deepEqual(current, restored, id + ' cannot change age, pronouns, materials, constraints or rung');
    assert.deepEqual(saves, [], id + ' cannot invoke durable session callback');
    assert.deepEqual(requests, [], id + ' cannot send a model request');
    assert.equal(h.store.getItem(pendingKey('B')), null, id + ' cannot create pending cloud write');
    timers.fire(); await settle();
    assert.deepEqual(b.attempts, []);
    assert.deepEqual(b.docs.get('B'), record(original));
  }
  assert.ok(messages.some(m => m.role === 'assistant' && m.content.some(p => p.type === 'tool-call')), 'local-only cards actually exist');
  await run('ordinary','Could you suggest a quick game?');
  assert.equal(requests[0].url,'/api/chat');
  assert.equal(requests[0].body.age_months,12);
  assert.deepEqual(requests[0].body.previous_cards, [], 'excluded local-only card titles cannot become provider context');
  assert.doesNotMatch(JSON.stringify(requests[0].body),/36.month.old|fever|beads|full name|not talking|walked away|no variations|fictional allergen|fictional sentinel|may 17/i);
  assert.equal(current.ageMonths,12);
  await run('age','My 24-month-old loves blocks.');
  assert.equal(current.ageMonths,24);
  assert.equal(requests.at(-1).body.age_months,24);
  assert.deepEqual(requests.at(-1).body.previous_cards, ['Quiet block nest'], 'allowed prior game remains in provider history');
  await run('explicit','Not interested / unsure','unknown');
  assert.equal(current.rung,2);
  assert.deepEqual(current.outcomeReceiptIds,['explicit']);
  const savedCount=saves.length;
  await run('explicit','Not interested / unsure','unknown');
  assert.equal(saves.length,savedCount,'explicit receipt dedupe preserved');
  timers.fire(); await settle();
  assert.ok(b.docs.get('B').payload.includes('"ageMonths":24'));
  assert.ok(!b.docs.get('B').payload.includes('fever'));
});

test('unsafe or noncanonical same-UID pending is quarantined byte-for-byte, never replayed or rendered', async () => {
  for (const variant of ['history','profile','malformed','uncertain']) {
    const store=memStore(), cloud=record(accountB,2);
    const parsed=JSON.parse(record(accountA).payload);
    parsed.conversation.push({role:'user',text:'My toddler has a fever. Her full name is Fictional Sentinel.'},{role:'assistant',text:'Sensitive response Fictional Sentinel'});
    if (variant==='profile') { parsed.conversation=rows; parsed.session.interest='Her full name is Fictional Sentinel'; }
    if (variant==='uncertain') { parsed.conversation=rows; parsed.extra='unrecognized field'; }
    const payload=variant==='malformed'?'not-json':JSON.stringify(parsed);
    const original=JSON.stringify({payload,base:2});
    store.setItem(pendingKey('B'),original);
    const foreign=JSON.stringify({payload:record(accountA).payload,base:1});
    store.setItem(pendingKey('A'),foreign);
    const b=multiBackend({ B:cloud },'B'),h=harness(b,store);
    h.sync.start();await settle();
    assert.deepEqual(b.attempts,[],'unsafe pending must never transact');
    assert.deepEqual(b.docs.get('B'),cloud);
    assert.equal(h.sync.status(),'quarantined');
    assert.equal(h.visible().session.interest,accountB.session.interest);
    assert.doesNotMatch(JSON.stringify(h.visible()),/fictional sentinel|fever/i);
    assert.doesNotMatch(JSON.stringify(shareMessage(h.visible().session,'https://example.test/')),/fictional sentinel|fever/i);
    const messages=h.visible().conversation.map(row=>({role:row.role,content:row.text}));
    messages.push({role:'user',content:'We smiled and clapped.'});
    assert.doesNotMatch(JSON.stringify(buildAsk(messages,h.visible().session,'fixture-turn')),/fictional sentinel|fever/i);
    assert.equal(store.getItem(pendingKey('B')),null);
    assert.deepEqual(JSON.parse(store.getItem('playalong:cloud-quarantine:B')),[original]);
    assert.equal(store.getItem(pendingKey('A')),foreign);
    assert.equal(store.getItem('playalong:cloud-quarantine:A'),null);
    await h.sync.keepMine();await h.sync.flush();
    assert.deepEqual(b.attempts,[]);
  }
});

test('quarantine storage failure leaves original pending and blocks upload', async () => {
  const store=memStore(), original=JSON.stringify({payload:'not-json',base:1});
  store.setItem(pendingKey('B'),original);
  const set=store.setItem;
  store.setItem=(key,value)=>{ if(key==='playalong:cloud-quarantine:B')throw new Error('quota');set(key,value); };
  const b=multiBackend({ B:record(accountB) },'B'),h=harness(b,store);
  h.sync.start();await settle();
  assert.equal(h.sync.status(),'failed');assert.equal(h.visible(),null);
  assert.equal(store.getItem(pendingKey('B')),original);assert.deepEqual(b.attempts,[]);
});

test('Keep mine rechecks current pending eligibility and newer deletion wins', async () => {
  for (const tombstone of [false,true]) {
    const store=memStore(),b=multiBackend({B:record(accountB,2)},'B');
    store.setItem(pendingKey('B'),JSON.stringify({payload:record(accountA).payload,base:1}));
    const h=harness(b,store);h.sync.start();await settle();assert.equal(h.sync.status(),'conflict');
    if(tombstone)b.docs.set('B',{revision:3,payload:'',deleted:true});
    else {
      const parsed=JSON.parse(record(accountA).payload);parsed.session.note='My toddler has a fever. Her full name is Fictional Sentinel.';
      store.setItem(pendingKey('B'),JSON.stringify({payload:JSON.stringify(parsed),base:1}));
    }
    const original=store.getItem(pendingKey('B'));
    await h.sync.keepMine();await settle();
    assert.deepEqual(b.attempts,[]);
    if(tombstone){assert.equal(h.sync.status(),'deleted');assert.equal(h.visible(),null);assert.equal(b.docs.get('B').deleted,true);}
    else {assert.equal(h.sync.status(),'quarantined');assert.doesNotMatch(JSON.stringify(h.visible()),/fictional sentinel|fever/i);assert.deepEqual(JSON.parse(store.getItem('playalong:cloud-quarantine:B')),[original]);}
  }
});

test('authoritative cloud repeating an already quarantined pending copy stays private across restart', async () => {
 const store=memStore(), parsed=JSON.parse(record(accountA).payload);
 parsed.session.interest='Fictional Sentinel';parsed.session.note='Her full name is Fictional Sentinel.';
 parsed.conversation.push({role:'user',text:'Her full name is Fictional Sentinel and she has a fever.'},{role:'assistant',text:'Fictional Sentinel has a fever.'});
 const unsafe=JSON.stringify(parsed),original=JSON.stringify({payload:unsafe,base:3});
 store.setItem(pendingKey('B'),original);
 const b=multiBackend({B:{revision:3,payload:unsafe,deleted:false}},'B');
 for(let restart=0;restart<2;restart++){
   const h=harness(b,store);const stop=h.sync.start();await settle();
   assert.equal(h.sync.status(),'quarantined');
   assert.doesNotMatch(JSON.stringify(h.visible()),/fictional sentinel|fever/i);
   assert.equal(h.visible().session.ageMonths,session.ageMonths);assert.equal(h.visible().session.rung,session.rung);
   assert.doesNotMatch(JSON.stringify(shareMessage(h.visible().session,'https://example.test/')),/fictional sentinel|fever/i);
   h.capture(h.visible());await h.sync.flush();await settle();
   assert.deepEqual(b.attempts,[],'sanitized view mount must not overwrite authoritative cloud');
   assert.equal(b.docs.get('B').payload,unsafe);
   assert.deepEqual(JSON.parse(store.getItem('playalong:cloud-quarantine:B')),[original]);
   stop();
 }
});

for(const [kind,text] of [
 ['allergy','My toddler is allergic to Fictional Allergen.'],['allergy','She\u2019s allergic to Fictional Allergen.'],
 ['allergy','Her allergy is to Fictional Allergen.'],['allergy','My toddler has a Fictional allergy.'],
 ['name','My child\u2019s name is Fictional Sentinel.'],
 ['birth','My toddler was born on May 17, 2024.'],['birth','She was born on 2024-05-17.'],
])test('private relation '+kind+': '+text, () => {
 assert.deepEqual(filterSyncRows([{role:'user',text},{role:'assistant',text:'Local reply'}]),[],text);
});
test('ordinary pretend and preferences remain eligible', () => {
 const benign=['My toddler likes toy dinosaurs.','We are playing with a pretend dinosaur that is allergic to sunshine.',
   'The toy dinosaur was born on May 17.','My 24-month-old loves blocks.','She likes peanut-butter toys.'];
 for(const text of benign){const pair=[{role:'user',text},{role:'assistant',text:'Try pretend play'}];assert.deepEqual(filterSyncRows(pair),pair,text);}
});

test('cloud-only historical private relations are quarantined and projected without a pending match', async () => {
 for(const [privateText,detail] of [
   ['My toddler is allergic to Fictional Allergen.',/fictional allergen/i],
   ['My child\u2019s name is Fictional Sentinel.',/fictional sentinel/i],
   ['My toddler was born on May 17, 2024.',/may 17|2024/i],
 ]) {
   const store=memStore(),parsed=JSON.parse(record(accountB).payload);
   parsed.conversation.push({role:'user',text:privateText},{role:'assistant',text:privateText,gameTitle:'Private derived card'});
   const raw=JSON.stringify(parsed,null,detail.source.includes('may')?2:0),cloud={revision:3,payload:raw,deleted:false};
   const b=multiBackend({B:cloud},'B');
   for(let restart=0;restart<2;restart++){
     const h=harness(b,store),stop=h.sync.start();await settle();
     assert.equal(h.sync.status(),'quarantined','cloud-only historical private payload must not restore raw');
     assert.doesNotMatch(JSON.stringify(h.visible()),detail);
     assert.equal(h.visible().session.interest,accountB.session.interest);
     assert.equal(h.visible().session.ageMonths,accountB.session.ageMonths);
     assert.equal(h.visible().session.rung,accountB.session.rung);
     assert.equal(h.visible().conversation.length,accountB.conversation.length);
     assert.doesNotMatch(JSON.stringify(shareMessage(h.visible().session,'https://example.test/')),detail);
     const messages=h.visible().conversation.map(row=>({role:row.role,content:row.text}));
     messages.push({role:'user',content:'We smiled and clapped.'});
     assert.doesNotMatch(JSON.stringify(buildAsk(messages,h.visible().session,'fixture-turn')),detail);
     h.capture(h.visible());await h.sync.flush();await settle();
     assert.deepEqual(b.attempts,[],'no historical migration on mount');
     assert.deepEqual(b.docs.get('B'),cloud);
     assert.deepEqual(JSON.parse(store.getItem('playalong:cloud-quarantine:B')),[JSON.stringify({payload:raw,base:3})]);
     assert.equal(store.getItem(pendingKey('B')),null);stop();
   }
 }
});

test('cloud-only quarantine storage failure never exposes private view or writes', async () => {
 const store=memStore(),parsed=JSON.parse(record(accountB).payload);
 parsed.session.note='My child\u2019s name is Fictional Sentinel.';
 const cloud={revision:3,payload:JSON.stringify(parsed),deleted:false};
 const set=store.setItem;store.setItem=(k,v)=>{if(k==='playalong:cloud-quarantine:B')throw new Error('quota');set(k,v);};
 const b=multiBackend({B:cloud},'B'),h=harness(b,store);h.sync.start();await settle();
 assert.equal(h.sync.status(),'failed');assert.equal(h.visible(),null);
 assert.deepEqual(b.attempts,[]);assert.deepEqual(b.docs.get('B'),cloud);
});

test('cloud-only restore drops derived interest and note from a private row without changing practice', async () => {
 const store=memStore(),parsed=JSON.parse(record(accountB).payload);
 parsed.session.interest='Fictional Sentinel';parsed.session.note='Fictional Sentinel';
 parsed.conversation.push({role:'user',text:'My child\u2019s name is Fictional Sentinel.'},{role:'assistant',text:'An old reply.'});
 const cloud={revision:4,payload:JSON.stringify(parsed),deleted:false};
 const b=multiBackend({B:cloud},'B'),h=harness(b,store);h.sync.start();await settle();
 assert.equal(h.sync.status(),'quarantined');
 assert.doesNotMatch(JSON.stringify(h.visible()),/fictional sentinel/i);
 assert.equal(h.visible().session.rung,accountB.session.rung);
 assert.equal(h.visible().session.ageMonths,accountB.session.ageMonths);
 assert.deepEqual(b.attempts,[]);assert.deepEqual(b.docs.get('B'),cloud);
});

for(const action of ['replace','revert','delete'])for(const fail of [false,true])
test('late pending recovery '+action+' quarantine '+(fail?'failure':'success'),async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();
 const raw=' { "payload": "unrecognized old copy", "base": 3 } ',foreign='foreign pending';
 store.setItem(pendingKey('B'),raw);store.setItem(pendingKey('A'),foreign);
 if(fail){const set=store.setItem;store.setItem=(k,v)=>{if(k==='playalong:cloud-quarantine:B')throw new Error('quota');set(k,v);};}
 if(action==='delete')await h.sync.deleteProgress();
 else h.capture(action==='replace'?copyWith('New ordinary play'):accountB);
 await h.sync.flush();await settle();
 assert.equal(store.getItem(pendingKey('A')),foreign);
 if(fail){
  assert.equal(store.getItem(pendingKey('B')),raw,'failed preservation retains exact pending');
  assert.deepEqual(b.attempts,[],'failed recovery preservation cannot transact');
  assert.deepEqual(b.docs.get('B'),cloud);assert.equal(h.sync.status(),'failed');
 }else{
  assert.deepEqual(JSON.parse(store.getItem('playalong:cloud-quarantine:B')),[raw],'exact late recovery survives active mutation');
  assert.equal(store.getItem(pendingKey('B')),null);
  if(action==='revert'){assert.deepEqual(b.attempts,[]);assert.deepEqual(b.docs.get('B'),cloud);}
  else {assert.deepEqual(b.attempts,['B']);assert.equal(b.docs.get('B').revision,4);assert.equal(b.docs.get('B').deleted,action==='delete');}
 }
});

for(const fail of [false,true])test('late pending recovery during in-flight save acknowledgement '+(fail?'failure':'success'),async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();
 const gate=deferred();b.transactionHook=()=>gate.promise;
 h.capture(copyWith('New ordinary play'));
 await settle();assert.deepEqual(b.attempts,['B']);
 const raw=' { "payload": "new unrecognized old recovery", "base": 3 } ';
 store.setItem(pendingKey('B'),raw);
 if(fail){const set=store.setItem;store.setItem=(k,v)=>{if(k==='playalong:cloud-quarantine:B')throw new Error('quota');set(k,v);};}
 gate.resolve();await settle();await h.sync.flush();
 assert.deepEqual(b.attempts,['B'],'no second transaction during recovery');
 assert.equal(b.docs.get('B').revision,4,'already dispatched safe transaction may commit');
 if(fail){assert.equal(store.getItem(pendingKey('B')),raw);assert.equal(h.sync.status(),'failed');}
 else {assert.deepEqual(JSON.parse(store.getItem('playalong:cloud-quarantine:B')),[raw]);assert.equal(store.getItem(pendingKey('B')),null);}
});

test('late pending recovery unreadable slot blocks capture and delete without mutation',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();
 const key=pendingKey('B'),raw='unreadable recovery';store.setItem(key,raw);
 const get=store.getItem;store.getItem=k=>{if(k===key)throw new Error('read denied');return get(k);};
 h.capture(copyWith('New ordinary play'));await h.sync.flush();await h.sync.deleteProgress();await settle();
 assert.equal(store.map.get(key),raw);assert.deepEqual(b.attempts,[]);assert.deepEqual(b.docs.get('B'),cloud);assert.equal(h.sync.status(),'failed');
});

for(const action of ['revert','replace'])test('late pending recovery failed queued '+action+' cannot resend superseded payload',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),timers=manualTimers(),h=harness(b,store,accountB,timers);
 h.sync.start();await settle();
 h.capture(copyWith('Old queued ordinary play'));
 const key=pendingKey('B'),original=store.getItem(key),set=store.setItem,remove=store.removeItem;
 assert.ok(original);assert.deepEqual(b.attempts,[]);
 if(action==='revert')store.removeItem=k=>{if(k===key)throw new Error('denied');remove(k);};
 else store.setItem=(k,v)=>{if(k===key)throw new Error('denied');set(k,v);};
 const intended=action==='revert'?accountB:copyWith('New ordinary play');
 h.capture(intended);
 timers.fire();await h.sync.retry();await h.sync.flush();await settle();
 assert.equal(store.getItem(key),original,'failed transition retains exact old pending');
 assert.deepEqual(b.attempts,[],'failed newer user intent must not resend superseded queued value');
 assert.deepEqual(b.docs.get('B'),cloud);assert.equal(h.sync.status(),'failed');
 store.setItem=set;store.removeItem=remove;h.capture(intended);
 timers.fire();await h.sync.flush();await settle();
 assert.equal(store.getItem(key),null);
 if(action==='revert')assert.deepEqual(b.attempts,[]);
 else {assert.deepEqual(b.attempts,['B']);assert.equal(b.docs.get('B').payload,record(intended).payload);}
});

test('late pending recovery after confirmed delete blocks stale visible capture on quarantine failure',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();const gate=deferred();b.transactionHook=()=>gate.promise;
 const deleting=h.sync.deleteProgress();await settle();assert.deepEqual(b.attempts,['B']);
 const key=pendingKey('B'),raw='late recovery during delete';store.setItem(key,raw);
 const set=store.setItem;store.setItem=(k,v)=>{if(k==='playalong:cloud-quarantine:B')throw new Error('quota');set(k,v);};
 gate.resolve();await deleting;await settle();
 assert.equal(b.docs.get('B').deleted,true);assert.equal(store.getItem(key),raw);
 h.capture(copyWith('Stale visible change'));await h.sync.flush();await settle();
 assert.deepEqual(b.attempts,['B']);assert.equal(b.docs.get('B').deleted,true);assert.equal(store.getItem(key),raw);
});

for(const action of ['reset','switch','delete','load'])test('explicit '+action+' removes only redundant verified recovery in the active account',async()=>{
 const store=memStore(), cloud=record(accountB,3), b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();
 const key='playalong:cloud-quarantine:B',foreign='playalong:cloud-quarantine:A';
 const duplicate=JSON.stringify({payload:cloud.payload,base:2});
 const future=JSON.stringify({payload:cloud.payload,base:4});
 const unresolved='  malformed original  ';
 const noncanonical='{"payload":"private fictional original","payload":'+JSON.stringify(cloud.payload)+',"base":999,"base":2}';
 const different=JSON.stringify({payload:record(copyWith('Different ordinary original')).payload,base:2});
 store.setItem(key,JSON.stringify([duplicate,unresolved,future,different,noncanonical]));
 store.setItem(foreign,JSON.stringify([duplicate]));
 const token=h.generation();
 if(action==='reset')h.sync.resetRecovery(token);
 else if(action==='switch'){b.emit('A');await settle();}
 else if(action==='delete')await h.sync.deleteProgress();
 else await h.sync.loadCloud();
 assert.deepEqual(JSON.parse(store.getItem(key)),[unresolved,future,different,noncanonical]);
 assert.deepEqual(JSON.parse(store.getItem(foreign)),[duplicate]);
 if(action==='switch')h.sync.resetRecovery(token);
 assert.deepEqual(JSON.parse(store.getItem(foreign)),[duplicate],'stale scope cannot prune another account');
});
test('resetRecovery cannot erase unknown/private original or a changed quarantine snapshot',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();
 const key='playalong:cloud-quarantine:B',duplicate=JSON.stringify({payload:cloud.payload,base:2}),unresolved='raw original';
 const before=JSON.stringify([duplicate]),after=JSON.stringify([duplicate,unresolved]);
 store.setItem(key,before);
 const read=store.getItem;let reads=0;
 store.getItem=k=>{if(k===key&&++reads===2)store.setItem(key,after);return read(k);};
 h.sync.resetRecovery(h.generation());
 assert.equal(read(key),after,'changed snapshot cannot be cleared');
});

const erasureKey=uid=>'playalong:cloud-erase:'+uid;
const quarantineKey=uid=>'playalong:cloud-quarantine:'+uid;
const seedErase=(store)=>{
 store.setItem(pendingKey('B'),'malformed pending');
 store.setItem(quarantineKey('B'),'malformed recovery');
 store.setItem(pendingKey('A'),'foreign original');
 store.setItem(quarantineKey('A'),'foreign recovery');
 store.setItem(guestKey,JSON.stringify({provenance:'guest',payload:encodePayload(accountB.session,accountB.conversation)}));
};
const waitUntil=async(predicate,label)=>{
 for(let i=0;i<1000;i++){if(predicate())return;await new Promise(r=>setTimeout(r,1));}
 assert.fail('Timed out: '+label);
};
test('explicit scoped account erase removes malformed pending and recovery only after confirmed tombstone',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);
 const guest=store.getItem(guestKey),oldToken=h.generation();
 await (typeof h.sync.eraseProgress==='function'?h.sync.eraseProgress(h.generation()):h.sync.deleteProgress());
 assert.equal(b.docs.get('B').deleted,true,'explicit erase must establish tombstone despite malformed recovery');assert.deepEqual(b.attempts,['B']);
 assert.equal(store.getItem(pendingKey('B')),null);assert.equal(store.getItem(quarantineKey('B')),null);
 assert.equal(store.getItem(erasureKey('B')),null);assert.equal(store.getItem(guestKey),guest);
 assert.equal(store.getItem(pendingKey('A')),'foreign original');assert.equal(store.getItem(quarantineKey('A')),'foreign recovery');
 assert.equal(h.sync.status(),'deleted');assert.equal(h.visible(),null);
 h.sync.capture(accountB,oldToken);await h.sync.flush();assert.deepEqual(b.attempts,['B'],'old view cannot recreate erased account');
});
test('explicit erase lost acknowledgement keeps scoped marker and reload completes only exact tombstone',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 const stop=h.sync.start();await settle();seedErase(store);
 const gate=Promise.withResolvers(),transact=b.transact;
 b.transact=async(...args)=>{const out=await transact(...args);await gate.promise;return out;};
 const erase=h.sync.eraseProgress(h.generation());
 await waitUntil(()=>b.docs.get('B').deleted===true,'tombstone commit');
 gate.reject(Error('lost acknowledgement'));await erase;
 assert.equal(h.sync.status(),'erase-pending');assert.ok(store.getItem(erasureKey('B')));
 assert.equal(store.getItem(pendingKey('B')),'malformed pending');
 stop();const restarted=harness(b,store);restarted.sync.start();
 await waitUntil(()=>restarted.sync.status()==='deleted','reload confirmed local erase');
 assert.equal(store.getItem(erasureKey('B')),null);assert.equal(store.getItem(pendingKey('B')),null);
 assert.equal(store.getItem(quarantineKey('B')),null);assert.deepEqual(b.attempts,['B']);
});
test('explicit erase partial cleanup failure is distinct and retries the same acknowledged revision',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);
 const remove=store.removeItem;store.removeItem=k=>{if(k!==quarantineKey('B'))remove(k);};
 await h.sync.eraseProgress(h.generation());
 assert.equal(b.docs.get('B').deleted,true);assert.equal(h.sync.status(),'erase-local-pending');
 assert.equal(store.getItem(quarantineKey('B')),'malformed recovery');
 assert.ok(store.getItem(erasureKey('B')));assert.equal(h.sync.ready(h.generation()),false);
 store.removeItem=remove;await h.sync.retry();
 assert.equal(h.sync.status(),'deleted');assert.deepEqual(b.attempts,['B']);
 assert.equal(store.getItem(quarantineKey('B')),null);assert.equal(store.getItem(erasureKey('B')),null);
});
test('explicit erase refuses changed local bytes after cloud acknowledgement',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);
 const gate=Promise.withResolvers(),transact=b.transact;
 b.transact=async(...args)=>{const out=await transact(...args);await gate.promise;return out;};
 const erase=h.sync.eraseProgress(h.generation());await waitUntil(()=>b.docs.get('B').deleted===true,'tombstone commit');
 store.setItem(pendingKey('B'),'new unreviewed local original');gate.resolve();await erase;
 assert.equal(store.getItem(pendingKey('B')),'new unreviewed local original');
 assert.equal(store.getItem(quarantineKey('B')),'malformed recovery');
 assert.equal(h.sync.status(),'erase-local-pending');assert.ok(store.getItem(erasureKey('B')));
});
test('explicit erase refuses changed cloud revision and a new account scope',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud,A:record(accountA,4)},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);
 b.docs.set('B',record(accountB,5));await h.sync.eraseProgress(h.generation());
 assert.deepEqual(b.attempts,[]);assert.equal(store.getItem(pendingKey('B')),'malformed pending');
 assert.equal(h.sync.status(),'erase-pending');
 const mark=store.getItem(erasureKey('B'));b.emit('A');await settle();
 h.sync.capture(accountA);await h.sync.flush();await settle();
 assert.equal(store.getItem(erasureKey('B')),mark);assert.equal(store.getItem(pendingKey('B')),'malformed pending');
 assert.equal(b.docs.get('B').deleted,false);
});
test('explicit guest erase clears only dedicated guest play and keeps unrelated legacy and account data',async()=>{
 const store=memStore(),b=multiBackend({},null),h=harness(b,store);h.sync.start();await settle();
 h.capture(local());store.setItem(SESSION_KEY,'unknown legacy bytes');store.setItem(CONVERSATION_KEY,'unknown history');store.setItem(quarantineKey('A'),'other original');
 const before=h.generation();
 assert.equal(await h.sync.eraseGuestProgress(before),true);assert.equal(store.getItem(guestKey),null);
 assert.equal(store.getItem(SESSION_KEY),'unknown legacy bytes');assert.equal(store.getItem(CONVERSATION_KEY),'unknown history');
 assert.equal(store.getItem(quarantineKey('A')),'other original');assert.deepEqual(b.attempts,[]);
 h.sync.capture(local(),before);assert.equal(store.getItem(guestKey),null,'stale guest runtime cannot recreate erased progress');
});

test('scope switch during explicit erase before transaction applies cannot delete either account',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud,A:record(accountA,4)},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);
 const gate=deferred();b.transactionHook=()=>gate.promise;
 const erase=h.sync.eraseProgress(h.generation());await waitUntil(()=>b.attempts.length===1,'erase transaction begins');
 b.emit('A');await settle();gate.resolve();await erase;
 assert.deepEqual(b.docs.get('B'),cloud);assert.equal(b.docs.get('A').deleted,false);
 assert.equal(store.getItem(pendingKey('B')),'malformed pending');
 assert.equal(store.getItem(quarantineKey('B')),'malformed recovery');assert.ok(store.getItem(erasureKey('B')));
});

test('completed account erase epoch fences an idle same-storage controller after marker removal',async()=>{
 const store=memStore(),b=multiBackend({B:record(accountB,3)},'B'),old=harness(b,store);
 old.sync.start();await settle();const stale=old.generation();
 const fresh=harness(b,store);fresh.sync.start();await settle();await fresh.sync.eraseProgress(fresh.generation());
 assert.equal(store.getItem(erasureKey('B')),null);assert.equal(store.getItem(erasureKey('B')+':epoch'),'1');
 old.sync.capture(copyWith('Stale controller edit'),stale);await old.sync.flush();
 assert.equal(store.getItem(pendingKey('B')),null);assert.deepEqual(b.attempts,['B']);
 assert.equal(old.sync.ready(stale),false);assert.equal(b.docs.get('B').deleted,true);
});
test('completed guest erase epoch fences an old signed-out controller and stale guest import',async()=>{
 const store=memStore(),b=multiBackend({},null),old=harness(b,store),fresh=harness(b,store);
 old.sync.start();old.capture(actualGuest);const stale=old.generation();
 fresh.sync.start();assert.equal(await fresh.sync.eraseGuestProgress(fresh.generation()),true);
 assert.equal(store.getItem(guestKey+':erase:epoch'),'1');
 old.sync.capture(actualGuest,stale);assert.equal(store.getItem(guestKey),null);
 assert.equal(old.sync.ready(stale),false);
 // The current controller sees no erased guest to import.
 await fresh.sync.signIn();await settle();assert.deepEqual(b.attempts,[]);
});
test('abandon changed local erase preserves all exact originals, then explicit reconfirm can finish',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);
 const gate=Promise.withResolvers(),transact=b.transact;
 b.transact=async(...args)=>{const out=await transact(...args);await gate.promise;return out;};
 const erase=h.sync.eraseProgress(h.generation());await waitUntil(()=>b.docs.get('B').deleted===true,'tombstone commit');
 store.setItem(pendingKey('B'),'new exact original');gate.resolve();await erase;
 assert.equal(h.sync.status(),'erase-local-pending');assert.ok(store.getItem(erasureKey('B')));
 await h.sync.abandonEraseIntent(h.generation());
 assert.equal(store.getItem(erasureKey('B')),null);
 assert.deepEqual(JSON.parse(store.getItem(quarantineKey('B'))),['malformed recovery','new exact original']);
 assert.equal(store.getItem(pendingKey('B')),null);assert.deepEqual(b.attempts,['B']);
 assert.equal(h.sync.canEraseProgress(),true);await h.sync.eraseProgress(h.generation());
 assert.equal(store.getItem(quarantineKey('B')),null);assert.equal(h.sync.status(),'deleted');
});
test('abandon cloud revision conflict does not erase newer data; a new explicit confirmation can',async()=>{
 const store=memStore(),b=multiBackend({B:record(accountB,3)},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);b.docs.set('B',record(copyWith('New cloud play'),4));
 await h.sync.eraseProgress(h.generation());assert.equal(h.sync.status(),'erase-pending');assert.deepEqual(b.attempts,[]);
 await h.sync.abandonEraseIntent(h.generation());
 assert.equal(b.docs.get('B').revision,4);assert.equal(b.docs.get('B').deleted,false);
 assert.ok(JSON.parse(store.getItem(quarantineKey('B'))).includes('malformed pending'));
 assert.equal(h.sync.canEraseProgress(),true);await h.sync.eraseProgress(h.generation());
 assert.equal(b.docs.get('B').revision,5);assert.equal(b.docs.get('B').deleted,true);
});
test('account erase confirmation is ineligible while a save is running',async()=>{
 const b=multiBackend({B:record(accountB,3)},'B'),h=harness(b);h.sync.start();await settle();
 const gate=deferred();b.transactionHook=()=>gate.promise;
 h.capture(copyWith('Saving now'));await settle();
 assert.equal(h.sync.canEraseProgress(),false);gate.resolve();await settle();
 assert.equal(h.sync.canEraseProgress(),true);
});

test('corrupt completed erase epoch fails closed without replay or scoped erase',async()=>{
 const store=memStore(),b=multiBackend({B:record(accountB,3)},'B'),h=harness(b,store);
 store.setItem(erasureKey('B')+':epoch','unknown');store.setItem(pendingKey('B'),JSON.stringify({payload:record(accountB).payload,base:3}));
 h.sync.start();await settle();assert.equal(h.sync.ready(h.generation()),false);assert.equal(h.sync.canEraseProgress(),false);
 await h.sync.eraseProgress(h.generation());await h.sync.flush();assert.deepEqual(b.attempts,[]);assert.ok(store.getItem(pendingKey('B')));
});

for(const changed of ['marker','epoch'])test('erase refuses '+changed+' changed during transaction read before tombstone',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);const gate=deferred();b.transactionHook=()=>gate.promise;
 const erase=h.sync.eraseProgress(h.generation());await waitUntil(()=>b.attempts.length===1,'erase awaits read');
 store.setItem(erasureKey('B')+(changed==='epoch'?':epoch':''),changed==='epoch'?'1':'changed marker');
 gate.resolve();await erase;
 assert.deepEqual(b.docs.get('B'),cloud);assert.equal(store.getItem(pendingKey('B')),'malformed pending');
 assert.equal(store.getItem(quarantineKey('B')),'malformed recovery');
});
test('partially failed abandonment advances epoch but retry cannot authorize uncommitted cloud deletion',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 h.sync.start();await settle();seedErase(store);
 const transact=b.transact;b.transact=async()=>{b.attempts.push('B');throw Error('not committed');};
 await h.sync.eraseProgress(h.generation());assert.equal(h.sync.status(),'erase-pending');
 b.transact=transact;const remove=store.removeItem;store.removeItem=k=>{if(k!==pendingKey('B'))remove(k);};
 await h.sync.abandonEraseIntent(h.generation());
 assert.equal(store.getItem(erasureKey('B')+':epoch'),'1');
 assert.ok(store.getItem(erasureKey('B')));assert.equal(store.getItem(pendingKey('B')),'malformed pending');
 await h.sync.retry();assert.deepEqual(b.docs.get('B'),cloud);assert.deepEqual(b.attempts,['B']);
 store.removeItem=remove;await h.sync.abandonEraseIntent(h.generation());
 assert.equal(store.getItem(erasureKey('B')),null);assert.equal(store.getItem(pendingKey('B')),null);
 assert.ok(JSON.parse(store.getItem(quarantineKey('B'))).includes('malformed pending'));
});

test('guest recovery erasure failure is local-only and explicit retry uses the same marker',async()=>{
 const store=memStore(),b=multiBackend({},null),h=harness(b,store);h.sync.start();h.capture(actualGuest);
 const recovery=guestKey+':recovery';store.setItem(recovery,'malformed guest recovery');const remove=store.removeItem;
 store.removeItem=k=>{if(k!==recovery)remove(k);};
 assert.equal(await h.sync.eraseGuestProgress(h.generation()),false);
 assert.equal(h.sync.status(),'guest-erase-pending');assert.ok(store.getItem(guestKey+':erase'));
 assert.equal(store.getItem(recovery),'malformed guest recovery');assert.deepEqual(b.attempts,[]);
 store.removeItem=remove;await h.sync.retry();
 assert.equal(store.getItem(recovery),null);assert.equal(store.getItem(guestKey+':erase'),null);
 assert.equal(h.sync.status(),'signed-out');assert.deepEqual(b.attempts,[]);
});

test('lost erase ACK then failed keep-marker removal cannot erase canonical quarantine on restart',async()=>{
 const store=memStore(),cloud=record(accountB,3),b=multiBackend({B:cloud},'B'),h=harness(b,store);
 const stop=h.sync.start();await settle();
 const original=JSON.stringify(['exact canonical recovery']);store.setItem(quarantineKey('B'),original);
 const gate=Promise.withResolvers(),transact=b.transact;
 b.transact=async(...args)=>{const out=await transact(...args);await gate.promise;return out;};
 const erasing=h.sync.eraseProgress(h.generation());await waitUntil(()=>b.docs.get('B').deleted===true,'erase committed');
 gate.reject(Error('lost ACK'));await erasing;
 const remove=store.removeItem;store.removeItem=k=>{if(k!==erasureKey('B'))remove(k);};
 await h.sync.abandonEraseIntent(h.generation(),h.sync.eraseIntentToken());
 assert.equal(store.getItem(quarantineKey('B')),original);
 assert.ok(store.getItem(erasureKey('B')+':abandon'));assert.equal(h.sync.status(),'erase-keep-pending');
 stop();const restarted=harness(b,store);restarted.sync.start();await settle();
 assert.equal(restarted.sync.status(),'erase-keep-pending');assert.equal(store.getItem(quarantineKey('B')),original);
 assert.deepEqual(b.attempts,['B']);
 store.removeItem=remove;await restarted.sync.abandonEraseIntent(restarted.generation(),restarted.sync.eraseIntentToken());
 assert.equal(store.getItem(erasureKey('B')),null);assert.equal(store.getItem(erasureKey('B')+':abandon'),null);
 assert.equal(store.getItem(quarantineKey('B')),original);assert.deepEqual(b.attempts,['B']);
});
test('ordinary delete delayed ACK cannot clear a new epoch pending copy after explicit erase',async()=>{
 const store=memStore(),b=multiBackend({B:record(accountB,3)},'B'),old=harness(b,store);
 old.sync.start();await settle();const gate=Promise.withResolvers(),transact=b.transact;
 let first=true;b.transact=async(...args)=>{const out=await transact(...args);if(first){first=false;await gate.promise;}return out;};
 const deleting=old.sync.deleteProgress();await waitUntil(()=>b.docs.get('B').deleted===true,'ordinary tombstone committed');
 const timers=manualTimers(),fresh=harness(b,store,accountB,timers);fresh.sync.start();await settle();
 await fresh.sync.eraseProgress(fresh.generation());fresh.capture(copyWith('New play after explicit erase'));
 const raw=store.getItem(pendingKey('B'));assert.ok(raw);
 gate.resolve();await deleting;await settle();
 assert.equal(store.getItem(pendingKey('B')),raw,'stale ACK cannot clear newer pending');
 assert.deepEqual(b.attempts,['B']);
 timers.fire();await fresh.sync.flush();await settle();assert.match(b.docs.get('B').payload,/New play after explicit erase/);
});
test('Keep mine delayed load cannot rebase or erase newer epoch local intent',async()=>{
 const store=memStore(),b=multiBackend({B:record(accountB,3)},'B'),old=harness(b,store);
 store.setItem(pendingKey('B'),JSON.stringify({payload:record(copyWith('Old conflict')).payload,base:2}));
 old.sync.start();await settle();assert.equal(old.sync.status(),'conflict');
 const gate=deferred();let first=true;b.loadHook=()=>{if(first){first=false;return gate.promise;}};
 const keeping=old.sync.keepMine();await settle();
 const timers=manualTimers(),fresh=harness(b,store,accountB,timers);fresh.sync.start();await settle();
 await fresh.sync.eraseProgress(fresh.generation());fresh.capture(copyWith('New epoch play'));const raw=store.getItem(pendingKey('B'));assert.ok(raw);
 gate.resolve();await keeping;await settle();
 assert.equal(store.getItem(pendingKey('B')),raw);assert.deepEqual(b.attempts,['B']);
});
test('interrupted Expo pending transition never auto-replays older valid pending on reload',async()=>{
 const store=memStore(),b=multiBackend({B:record(accountB,3)},'B'),timers=manualTimers(),h=harness(b,store,accountB,timers);
 const stop=h.sync.start();await settle();h.capture(copyWith('Older queued play'));
 const pending=pendingKey('B'),older=store.getItem(pending),fence='playalong:cloud-pending-transition:B',set=store.setItem;
 store.setItem=(k,v)=>{if(k===pending)throw Error('quota');set(k,v);};
 h.capture(copyWith('Newer edit that cannot be stored'));
 assert.equal(store.getItem(pending),older);assert.ok(store.getItem(fence));assert.deepEqual(b.attempts,[]);
 store.setItem=set;stop();const restarted=harness(b,store);restarted.sync.start();await settle();
 assert.equal(restarted.sync.status(),'pending-review');assert.deepEqual(b.attempts,[]);
 const generation=restarted.generation();assert.equal(restarted.sync.viewReady(generation),true);assert.equal(restarted.sync.ready(generation),false);
 const sessionCalls=[],fetchCalls=[];
 const adapter=createAssistantChatModel({apiBase:'',guestId:'expo-fictional-1234567890',getSession:()=>restarted.visible().session,
   canRun:()=>restarted.sync.ready(generation),onSession:v=>sessionCalls.push(v),sleepFn:async()=>{},fetchFn:async(...args)=>{fetchCalls.push(args);throw Error('must not dispatch');}});
 for await(const _ of adapter.run({messages:[{id:'blocked',role:'user',content:'Another game please'}],abortSignal:new AbortController().signal,runConfig:{},context:{}})){}
 restarted.sync.capture(copyWith('Unconfirmed new turn'),generation);await restarted.sync.flush();
 assert.deepEqual(fetchCalls,[]);assert.deepEqual(sessionCalls,[]);assert.deepEqual(b.attempts,[]);assert.equal(store.getItem(pending),older);
 await restarted.sync.keepMine();await settle();
 assert.equal(store.getItem(fence),null);assert.deepEqual(b.attempts,['B']);assert.match(b.docs.get('B').payload,/Older queued play/);
});
test('explicit complete erase is available even if malformed local recovery blocks startup',async()=>{
 const store=memStore(),b=multiBackend({B:record(accountB,3)},'B'),h=harness(b,store);
 seedErase(store);h.sync.start();await settle();
 assert.equal(h.sync.status(),'failed');assert.equal(h.sync.ready(h.generation()),false);
 assert.equal(h.sync.canEraseProgress(),true);await h.sync.eraseProgress(h.generation());
 assert.equal(b.docs.get('B').deleted,true);assert.equal(store.getItem(quarantineKey('B')),null);
});

test('auth switch during guest erase fingerprint cannot import the reserved guest',async t=>{
 const store=memStore(),b=multiBackend({},null),h=harness(b,store);
 h.sync.start();h.capture(actualGuest);
 const original=store.getItem(guestKey);assert.ok(original);
 const entered=deferred(),gate=deferred();
 const digest=crypto.subtle.digest.bind(crypto.subtle);
 t.mock.method(crypto.subtle,'digest',async(...args)=>{entered.resolve();await gate.promise;return digest(...args);});
 const erasing=h.sync.eraseGuestProgress(h.generation());
 let result;
 try{
   await entered.promise;
   assert.equal(store.getItem(guestKey+':erase'),null,'digest is paused before durable marker');
   assert.equal(h.sync.status(),'erasing');
   b.emit('B');await settle();
 }finally{gate.resolve();result=await erasing;}
 assert.equal(result,false,'interrupted guest erase cannot claim success');
 assert.equal(store.getItem(guestKey),original,'interrupted erase preserves exact original');
 assert.equal(store.getItem(guestKey+':erase'),null);
 assert.deepEqual(b.attempts,[],'pre-marker erase must prevent any guest import transaction');
 assert.deepEqual(b.writes,[]);
 assert.equal(b.docs.has('B'),false);
 assert.equal(store.getItem(pendingKey('B')),null);
 assert.equal(h.visible(),null);
 assert.equal(h.sync.status(),'ready');
 // A later explicit return to guest can still recover the original, and a
 // newly confirmed successful erase eliminates any subsequent import.
 b.emit(null);await settle();assert.equal(h.visible().session.interest,actualGuest.session.interest);
 assert.equal(await h.sync.eraseGuestProgress(h.generation()),true);
 assert.equal(store.getItem(guestKey),null);
 await h.sync.signIn();await settle();assert.deepEqual(b.attempts,[]);
});

test('independent guest erase preparation fences another controller import before digest',async t=>{
 const store=memStore(),owner=harness(multiBackend({},null),store);owner.sync.start();owner.capture(actualGuest);
 const original=store.getItem(guestKey),b=multiBackend({},null),other=harness(b,store);other.sync.start();
 const entered=deferred(),gate=deferred(),digest=crypto.subtle.digest.bind(crypto.subtle);
 t.mock.method(crypto.subtle,'digest',async(...args)=>{entered.resolve();await gate.promise;return digest(...args);});
 const erasing=owner.sync.eraseGuestProgress(owner.generation());
 let result;
 try{
   await entered.promise;assert.equal(store.getItem(guestKey+':erase'),null);
   b.emit('B');await settle();
   assert.deepEqual(b.attempts,[],'other controller cannot import reserved guest');
   assert.deepEqual(b.writes,[]);assert.equal(store.getItem(pendingKey('B')),null);
   assert.equal(store.getItem(guestKey),original);
 }finally{gate.resolve();result=await erasing;}
 assert.equal(result,true);assert.equal(store.getItem(guestKey),null);
 assert.equal(store.getItem(guestKey+':erase:prepare'),null);
 assert.equal(other.visible(),null);
});
test('interrupted guest prepare requires explicit Keep and preserves exact guest bytes',async()=>{
 const store=memStore(),owner=harness(multiBackend({},null),store);owner.sync.start();owner.capture(actualGuest);
 const original=store.getItem(guestKey),prepare=guestKey+':erase:prepare';
 store.setItem(prepare,JSON.stringify({epoch:0,id:'synthetic-crashed-owner'}));
 const b=multiBackend({},null),fresh=harness(b,store);fresh.sync.start();
 assert.equal(fresh.sync.status(),'guest-erase-reserved');assert.equal(fresh.sync.ready(fresh.generation()),false);
 await fresh.sync.retry();assert.ok(store.getItem(prepare));assert.equal(store.getItem(guestKey),original);
 await fresh.sync.abandonEraseIntent(fresh.generation(),fresh.sync.eraseIntentToken());
 assert.equal(store.getItem(prepare),null);assert.equal(store.getItem(guestKey),original);
 assert.equal(fresh.visible().session.interest,actualGuest.session.interest);
 assert.equal(fresh.sync.status(),'signed-out');assert.deepEqual(b.attempts,[]);
});
test('guest import transaction read cannot replay after another controller reserves erase',async()=>{
 const store=memStore(),owner=harness(multiBackend({},null),store);owner.sync.start();owner.capture(actualGuest);
 const b=multiBackend({},null),other=harness(b,store);other.sync.start();
 const gate=deferred();b.transactionHook=()=>gate.promise;
 b.emit('B');await waitUntil(()=>b.attempts.length===1,'guest import tx read');
 assert.equal(store.getItem(pendingKey('B')),null,'guest import is not a replayable pending copy');
 await owner.sync.eraseGuestProgress(owner.generation());
 gate.resolve();await settle();
 assert.deepEqual(b.writes,[]);assert.equal(store.getItem(guestKey),null);
 assert.equal(store.getItem(pendingKey('B')),null);
 await other.sync.retry();await settle();assert.equal(other.visible(),null);assert.deepEqual(b.writes,[]);
});

test('same-payload forged guest wrapper cannot be imported on auth transition',async()=>{
 const store=memStore(),b=multiBackend({},null),h=harness(b,store);h.sync.start();h.capture(actualGuest);
 const original=JSON.parse(store.getItem(guestKey));
 store.setItem(guestKey,JSON.stringify({provenance:'account',payload:original.payload}));
 b.emit('B');await settle();assert.deepEqual(b.attempts,[]);assert.equal(h.visible(),null);
 assert.equal(store.getItem(pendingKey('B')),null);
});
test('guest import ACK pending blocks explicit account erase without replaying imported data',async()=>{
 const store=memStore(),b=multiBackend({},null),h=harness(b,store);h.sync.start();h.capture(actualGuest);
 const gate=deferred(),transact=b.transact;
 b.transact=async(...args)=>{const out=await transact(...args);await gate.promise;return out;};
 b.emit('B');await waitUntil(()=>b.writes.length===1,'guest import committed');
 assert.equal(h.sync.canEraseProgress(),false);
 await h.sync.eraseProgress(h.generation());assert.deepEqual(b.attempts,['B']);
 gate.resolve();await settle();assert.equal(h.sync.canEraseProgress(),true);
 assert.equal(b.docs.get('B').deleted,false);assert.equal(h.visible().session.interest,actualGuest.session.interest);
 assert.equal(store.getItem(pendingKey('B')),null);
});
