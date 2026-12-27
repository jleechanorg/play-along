import test from 'node:test';
import assert from 'node:assert/strict';
import {
  abandonErase,
  abandonMarkerKey,
  finishErase,
  prepareErase,
  readEraseEpoch,
  readEraseReceipt,
} from '../src/erasure.ts';

function makeStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  const ops = [];
  const store = {
    ops,
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      ops.push(['set', k, v]);
      map.set(k, String(v));
    },
    removeItem(k) {
      ops.push(['remove', k]);
      map.delete(k);
    },
  };
  return store;
}

const HASH_A = 'a'.repeat(64);
const MARKER = 'playalong:cloud-erase:u1';
const QUARANTINE = 'playalong:quarantine:u1';
const KEYS = ['k:session', 'k:pending'];
const noop = () => {};

test('abandonMarkerKey appends :abandon suffix', () => {
  assert.equal(abandonMarkerKey(MARKER), `${MARKER}:abandon`);
  assert.equal(abandonMarkerKey('m'), 'm:abandon');
});

test('readEraseEpoch handles absent, valid, and malformed epoch values', () => {
  const store = makeStore();
  assert.equal(readEraseEpoch(store, MARKER), 0);

  for (const [raw, expected] of [
    ['1', 1],
    ['42', 42],
    [String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
  ]) {
    store.setItem(`${MARKER}:epoch`, raw);
    assert.equal(readEraseEpoch(store, MARKER), expected);
  }

  for (const bad of ['0', '-1', '1.5', '01', ' 1', '1 ', '1e2', '', 'abc', '9007199254740992']) {
    store.setItem(`${MARKER}:epoch`, bad);
    assert.throws(() => readEraseEpoch(store, MARKER), /Invalid erase epoch/, `expected reject for ${JSON.stringify(bad)}`);
  }
});

test('readEraseReceipt enforces canonical JSON and strict field invariants', () => {
  const canonical = JSON.stringify({
    uid: 'u1',
    revision: 0,
    deleted: false,
    epoch: 0,
    fingerprints: [null, HASH_A],
  });
  const parsed = readEraseReceipt(canonical, 'u1', 2);
  assert.equal(parsed.raw, canonical);
  assert.deepEqual(parsed.intent.fingerprints, [null, HASH_A]);

  const tombstone = JSON.stringify({
    uid: 'u1',
    revision: 1,
    deleted: true,
    epoch: 3,
    fingerprints: [HASH_A],
  });
  assert.equal(readEraseReceipt(tombstone, 'u1', 1).intent.deleted, true);

  // Wrong uid, count, types, bounds, uppercase hex, non-canonical key order / whitespace
  const invalidCases = [
    [canonical, 'u2', 2],
    [canonical, 'u1', 1],
    [JSON.stringify({ uid: 'u1', revision: 0, deleted: true, epoch: 0, fingerprints: [] }), 'u1', 0],
    [JSON.stringify({ uid: 'u1', revision: Number.MAX_SAFE_INTEGER, deleted: false, epoch: 0, fingerprints: [] }), 'u1', 0],
    [JSON.stringify({ uid: 'u1', revision: -1, deleted: false, epoch: 0, fingerprints: [] }), 'u1', 0],
    [JSON.stringify({ uid: 'u1', revision: 1.5, deleted: false, epoch: 0, fingerprints: [] }), 'u1', 0],
    [JSON.stringify({ uid: 'u1', revision: 1, deleted: 'true', epoch: 0, fingerprints: [] }), 'u1', 0],
    [JSON.stringify({ uid: 'u1', revision: 1, deleted: false, epoch: -1, fingerprints: [] }), 'u1', 0],
    [JSON.stringify({ uid: 'u1', revision: 1, deleted: false, epoch: Number.MAX_SAFE_INTEGER, fingerprints: [] }), 'u1', 0],
    [JSON.stringify({ uid: 'u1', revision: 1, deleted: false, epoch: 0, fingerprints: ['A'.repeat(64)] }), 'u1', 1],
    [JSON.stringify({ uid: 'u1', revision: 1, deleted: false, epoch: 0, fingerprints: ['a'.repeat(63)] }), 'u1', 1],
    [JSON.stringify({ uid: 'u1', revision: 1, deleted: false, epoch: 0, fingerprints: [123] }), 'u1', 1],
    [JSON.stringify({ deleted: false, uid: 'u1', revision: 0, epoch: 0, fingerprints: [] }), 'u1', 0],
    [` ${canonical}`, 'u1', 2],
  ];
  for (const [raw, uid, count] of invalidCases) {
    assert.throws(() => readEraseReceipt(raw, uid, count), /Invalid local erase intent/, raw);
  }
});

test('prepareErase distinguishes lone UTF-16 surrogates via JSON-escaped SHA-256', async () => {
  const s1 = makeStore({ 'k:session': '\uD800', 'k:pending': null });
  const s2 = makeStore({ 'k:session': '\uD801' });
  const r1 = await prepareErase(s1, MARKER, KEYS, 'u1', 0, false, noop);
  const r2 = await prepareErase(s2, MARKER, KEYS, 'u1', 0, false, noop);
  assert.match(r1.intent.fingerprints[0], /^[a-f0-9]{64}$/);
  assert.match(r2.intent.fingerprints[0], /^[a-f0-9]{64}$/);
  assert.notEqual(r1.intent.fingerprints[0], r2.intent.fingerprints[0]);
  assert.equal(r1.intent.fingerprints[1], null);
  assert.equal(r2.intent.fingerprints[1], null);
});

test('prepareErase enforces abandon fence, expected confirmation, epoch bounds, and idempotency', async () => {
  // Abandon marker blocks new prepare
  const abandoning = makeStore({ [abandonMarkerKey(MARKER)]: '{}' });
  await assert.rejects(() => prepareErase(abandoning, MARKER, KEYS, 'u1', 0, false, noop), /Keep recovery is pending/);

  // Invalid revision
  await assert.rejects(() => prepareErase(makeStore(), MARKER, KEYS, 'u1', 0, true, noop), /Invalid erase revision/);
  await assert.rejects(() => prepareErase(makeStore(), MARKER, KEYS, 'u1', Number.MAX_SAFE_INTEGER, false, noop), /Invalid erase revision/);

  // Exhausted epoch
  const maxEpoch = makeStore({ [`${MARKER}:epoch`]: String(Number.MAX_SAFE_INTEGER) });
  await assert.rejects(() => prepareErase(maxEpoch, MARKER, KEYS, 'u1', 0, false, noop), /Erase epoch exhausted/);

  // Expected mismatch
  await assert.rejects(
    () => prepareErase(makeStore(), MARKER, KEYS, 'u1', 0, false, noop, { epoch: 1, marker: null }),
    /Erase confirmation changed/
  );
  await assert.rejects(
    () => prepareErase(makeStore(), MARKER, KEYS, 'u1', 0, false, noop, { epoch: 0, marker: 'other' }),
    /Erase confirmation changed/
  );

  // Idempotent return of existing receipt; allows epoch + 1 without expected
  const store = makeStore({ 'k:session': 'hello' });
  const first = await prepareErase(store, MARKER, KEYS, 'u1', 2, false, noop);
  const again = await prepareErase(store, MARKER, KEYS, 'u1', 99, true, noop, { epoch: 0, marker: first.raw });
  assert.equal(again.raw, first.raw);
  store.setItem(`${MARKER}:epoch`, '1');
  const advanced = await prepareErase(store, MARKER, KEYS, 'u1', 2, false, noop);
  assert.equal(advanced.raw, first.raw);
  await assert.rejects(
    () => prepareErase(store, MARKER, KEYS, 'u1', 2, false, noop, { epoch: 0, marker: first.raw }),
    /Erase confirmation changed/
  );
  store.setItem(`${MARKER}:epoch`, '2');
  await assert.rejects(() => prepareErase(store, MARKER, KEYS, 'u1', 2, false, noop), /Erase scope changed/);
});

test('prepareErase rejects concurrent local mutation and unconfirmed marker write', async () => {
  let reads = 0;
  const mutating = makeStore({ 'k:session': 'v1' });
  const origGet = mutating.getItem.bind(mutating);
  mutating.getItem = (k) => {
    if (k === 'k:session' && ++reads >= 2) return 'v2';
    return origGet(k);
  };
  await assert.rejects(() => prepareErase(mutating, MARKER, KEYS, 'u1', 0, false, noop), /Local original changed before erase/);

  const silentDrop = makeStore({ 'k:session': 'v1' });
  silentDrop.setItem = () => {};
  await assert.rejects(() => prepareErase(silentDrop, MARKER, KEYS, 'u1', 0, false, noop), /Local erase intent unconfirmed/);
});

test('finishErase advances epoch, skips null keys, removes marker, and supports epoch+1 retry', async () => {
  const store = makeStore({ 'k:session': 'data' });
  const receipt = await prepareErase(store, MARKER, KEYS, 'u1', 1, false, noop);
  store.ops.length = 0;

  await finishErase(store, MARKER, KEYS, receipt, noop);
  assert.equal(store.getItem(`${MARKER}:epoch`), '1');
  assert.equal(store.getItem('k:session'), null);
  assert.equal(store.getItem('k:pending'), null);
  assert.equal(store.getItem(MARKER), null);
  assert.ok(!store.ops.some(([op, k]) => op === 'remove' && k === 'k:pending'));

  // Retry scenario: epoch already advanced to prior+1, marker still present
  const retryStore = makeStore({ 'k:session': 'data', [MARKER]: receipt.raw, [`${MARKER}:epoch`]: '1' });
  await finishErase(retryStore, MARKER, KEYS, receipt, noop);
  assert.equal(retryStore.getItem(MARKER), null);
  assert.equal(retryStore.getItem('k:session'), null);
});

test('finishErase rejects tampered marker, abandon fence, post-prepare edit, and failed writes/removes', async () => {
  const store = makeStore({ 'k:session': 'data' });
  const receipt = await prepareErase(store, MARKER, KEYS, 'u1', 1, false, noop);

  const tampered = makeStore({ [MARKER]: 'other' });
  await assert.rejects(() => finishErase(tampered, MARKER, KEYS, receipt, noop), /Local erase intent changed/);

  const abandoning = makeStore({ [MARKER]: receipt.raw, [abandonMarkerKey(MARKER)]: '{}' });
  await assert.rejects(() => finishErase(abandoning, MARKER, KEYS, receipt, noop), /Keep recovery is pending/);

  const changedData = makeStore({ [MARKER]: receipt.raw, 'k:session': 'different' });
  await assert.rejects(() => finishErase(changedData, MARKER, KEYS, receipt, noop), /Local original changed after erase request/);

  const noEpochWrite = makeStore({ [MARKER]: receipt.raw, 'k:session': 'data' });
  noEpochWrite.setItem = () => {};
  await assert.rejects(() => finishErase(noEpochWrite, MARKER, KEYS, receipt, noop), /Erase scope fence unconfirmed/);

  const stuckKey = makeStore({ [MARKER]: receipt.raw, 'k:session': 'data' });
  const remove1 = stuckKey.removeItem.bind(stuckKey);
  stuckKey.removeItem = (k) => { if (k !== 'k:session') remove1(k); };
  await assert.rejects(() => finishErase(stuckKey, MARKER, KEYS, receipt, noop), /Local erase unconfirmed/);

  const stuckMarker = makeStore({ [MARKER]: receipt.raw, 'k:session': 'data' });
  const remove2 = stuckMarker.removeItem.bind(stuckMarker);
  stuckMarker.removeItem = (k) => { if (k !== MARKER) remove2(k); };
  await assert.rejects(() => finishErase(stuckMarker, MARKER, KEYS, receipt, noop), /Local erase marker remains/);
});

test('abandonErase quarantines anomalous marker and active values without duplicating, then clears state', () => {
  const store = makeStore({
    [MARKER]: 'corrupt-marker-bytes',
    'k:session': 'saved-session',
    'k:pending': 'saved-session',
    [QUARANTINE]: 'not-json-quarantine',
  });
  abandonErase(store, MARKER, KEYS, QUARANTINE, 'u1', noop);

  const quarantined = JSON.parse(store.getItem(QUARANTINE));
  assert.deepEqual(quarantined, ['not-json-quarantine', 'corrupt-marker-bytes', 'saved-session']);
  assert.equal(store.getItem('k:session'), null);
  assert.equal(store.getItem('k:pending'), null);
  assert.equal(store.getItem(MARKER), null);
  assert.equal(store.getItem(abandonMarkerKey(MARKER)), null);
  assert.equal(store.getItem(`${MARKER}:epoch`), '1');
});

test('abandonErase omits valid receipt marker from quarantine and handles resume/error paths', async () => {
  // Valid receipt with activeKeys.length + 1 fingerprints is not quarantined
  const activeKeys = ['k:a'];
  const validStore = makeStore({ 'k:a': 'active-val', 'k:extra': 'extra-val' });
  const receipt = await prepareErase(validStore, MARKER, [...activeKeys, 'k:extra'], 'u1', 1, false, noop);
  abandonErase(validStore, MARKER, activeKeys, QUARANTINE, 'u1', noop);
  assert.deepEqual(JSON.parse(validStore.getItem(QUARANTINE)), ['active-val']);
  assert.equal(receipt.intent.fingerprints.length, activeKeys.length + 1);

  // No marker and no phase
  assert.throws(() => abandonErase(makeStore(), MARKER, activeKeys, QUARANTINE, 'u1', noop), /No erase intent to abandon/);

  // Resume with marker already removed, epoch advanced, active keys cleared
  const phase = JSON.stringify({ uid: 'u1', epoch: 2 });
  const resumable = makeStore({ [abandonMarkerKey(MARKER)]: phase, [`${MARKER}:epoch`]: '3' });
  abandonErase(resumable, MARKER, activeKeys, QUARANTINE, 'u1', noop);
  assert.equal(resumable.getItem(abandonMarkerKey(MARKER)), null);

  // Incomplete resume: epoch not advanced or active key still present
  const incompleteEpoch = makeStore({ [abandonMarkerKey(MARKER)]: phase, [`${MARKER}:epoch`]: '2' });
  assert.throws(() => abandonErase(incompleteEpoch, MARKER, activeKeys, QUARANTINE, 'u1', noop), /Keep recovery incomplete/);
  const incompleteKey = makeStore({ [abandonMarkerKey(MARKER)]: phase, [`${MARKER}:epoch`]: '3', 'k:a': 'left' });
  assert.throws(() => abandonErase(incompleteKey, MARKER, activeKeys, QUARANTINE, 'u1', noop), /Keep recovery incomplete/);

  // Wrong uid in abandon phase
  const wrongUid = makeStore({ [abandonMarkerKey(MARKER)]: JSON.stringify({ uid: 'u2', epoch: 0 }) });
  assert.throws(() => abandonErase(wrongUid, MARKER, activeKeys, QUARANTINE, 'u1', noop), /Invalid keep recovery intent/);
});
