import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSync, filterSyncRows } from '../src/cloudSync.ts';
import { encodePayload } from '../src/cloudRecord.ts';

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
function harness(backend, store = memStore()) {
  const applied = []; const statuses = [];
  const sync = createCloudSync({
    backend, store, getLocal: local,
    applyRemote: c => applied.push(c),
    onStatus: s => statuses.push(s),
    debounceMs: 0, setTimer: fn => { fn(); return 1; }, clearTimer: () => {},
  });
  return { sync, applied, statuses, store };
}

test('guest flow untouched while signed out; capture is a no-op', async () => {
  const b = fakeBackend(); const { sync, statuses } = harness(b);
  sync.start(); await tick();
  sync.capture(local()); await sync.flush();
  assert.equal(b.doc, null);
  assert.equal(sync.status(), 'signed-out');
  assert.deepEqual(statuses, ['signed-out']);
});

test('first sign-in imports local guest session to cloud revision 1', async () => {
  const b = fakeBackend(); const { sync, applied } = harness(b);
  sync.start(); await sync.signIn(); await tick(); await tick();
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
  const { sync } = harness(b);
  sync.start(); await sync.signIn(); await tick(); await tick();
  const next = { session: { ...session, rung: 4 }, conversation: rows };
  sync.capture(next); await tick(); await tick();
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
  const { sync, store } = harness(b);
  sync.start(); await sync.signIn(); await tick(); await tick();
  b.failNext = new Error('unavailable');
  sync.capture({ session: { ...session, rung: 5 }, conversation: rows });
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
