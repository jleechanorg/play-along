import test from 'node:test';
import assert from 'node:assert/strict';
import {
  abandonErase,
  abandonMarkerKey,
  eraseAcknowledged,
  finishErase,
  prepareErase,
  readEraseEpoch,
  readEraseReceipt,
} from '../../dist/erasure.mjs';

function makeStore(initial = {}, overrides = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(k) {
      if (overrides.getItem) return overrides.getItem(k, data);
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      if (overrides.setItem) return overrides.setItem(k, v, data);
      data.set(k, String(v));
    },
    removeItem(k) {
      if (overrides.removeItem) return overrides.removeItem(k, data);
      data.delete(k);
    },
  };
}

const noop = () => {};
const MARKER = 'pa:erase';
const QUARANTINE = 'pa:quarantine';
const KEYS = ['pa:active', 'pa:pending'];

test('abandonMarkerKey appends :abandon suffix', () => {
  assert.equal(abandonMarkerKey('m'), 'm:abandon');
  assert.equal(abandonMarkerKey(''), ':abandon');
});

test('readEraseEpoch handles absent, valid, and malformed values', () => {
  assert.equal(readEraseEpoch(makeStore(), MARKER), 0);
  assert.equal(readEraseEpoch(makeStore({ [MARKER + ':epoch']: '1' }), MARKER), 1);
  assert.equal(
    readEraseEpoch(makeStore({ [MARKER + ':epoch']: String(Number.MAX_SAFE_INTEGER) }), MARKER),
    Number.MAX_SAFE_INTEGER,
  );
  for (const bad of ['0', '-1', '01', '1.0', '1e2', 'NaN', '', ' 1', String(Number.MAX_SAFE_INTEGER + 1)]) {
    assert.throws(
      () => readEraseEpoch(makeStore({ [MARKER + ':epoch']: bad }), MARKER),
      /Invalid erase epoch/,
      `expected reject for epoch ${JSON.stringify(bad)}`,
    );
  }
});

test('readEraseReceipt validates canonical JSON, uid, revision, epoch, and fingerprints', () => {
  const validHash = 'a'.repeat(64);
  const canonical = JSON.stringify({
    uid: 'u1',
    revision: 0,
    deleted: false,
    epoch: 0,
    fingerprints: [validHash, null],
  });
  const receipt = readEraseReceipt(canonical, 'u1', 2);
  assert.equal(receipt.raw, canonical);
  assert.deepEqual(receipt.intent.fingerprints, [validHash, null]);

  // Wrong uid or key count
  assert.throws(() => readEraseReceipt(canonical, 'u2', 2), /Invalid local erase intent/);
  assert.throws(() => readEraseReceipt(canonical, 'u1', 1), /Invalid local erase intent/);

  // Non-canonical key order / extra field
  const reordered = JSON.stringify({
    revision: 0,
    uid: 'u1',
    deleted: false,
    epoch: 0,
    fingerprints: [validHash, null],
  });
  assert.throws(() => readEraseReceipt(reordered, 'u1', 2), /Invalid local erase intent/);

  const extra = JSON.stringify({
    uid: 'u1',
    revision: 0,
    deleted: false,
    epoch: 0,
    fingerprints: [validHash, null],
    extra: 1,
  });
  assert.throws(() => readEraseReceipt(extra, 'u1', 2), /Invalid local erase intent/);

  // Deleted requires revision > 0; non-deleted rejects MAX_SAFE_INTEGER
  const deletedZero = JSON.stringify({ uid: 'u1', revision: 0, deleted: true, epoch: 0, fingerprints: [] });
  assert.throws(() => readEraseReceipt(deletedZero, 'u1', 0), /Invalid local erase intent/);

  const maxRevLive = JSON.stringify({
    uid: 'u1',
    revision: Number.MAX_SAFE_INTEGER,
    deleted: false,
    epoch: 0,
    fingerprints: [],
  });
  assert.throws(() => readEraseReceipt(maxRevLive, 'u1', 0), /Invalid local erase intent/);

  // Epoch MAX_SAFE_INTEGER rejected; uppercase/short hash rejected
  const maxEpoch = JSON.stringify({
    uid: 'u1',
    revision: 1,
    deleted: true,
    epoch: Number.MAX_SAFE_INTEGER,
    fingerprints: [],
  });
  assert.throws(() => readEraseReceipt(maxEpoch, 'u1', 0), /Invalid local erase intent/);

  const upperHash = JSON.stringify({
    uid: 'u1',
    revision: 1,
    deleted: false,
    epoch: 0,
    fingerprints: ['A'.repeat(64)],
  });
  assert.throws(() => readEraseReceipt(upperHash, 'u1', 1), /Invalid local erase intent/);
});

test('eraseAcknowledged distinguishes deleted vs live base revision', () => {
  const liveReceipt = { raw: '', intent: { uid: 'u1', revision: 4, deleted: false, epoch: 0, fingerprints: [] } };
  assert.equal(eraseAcknowledged(liveReceipt, { deleted: true, revision: 5 }), true);
  assert.equal(eraseAcknowledged(liveReceipt, { deleted: true, revision: 4 }), false);
  assert.equal(eraseAcknowledged(liveReceipt, { deleted: false, revision: 5 }), false);

  const deletedReceipt = { raw: '', intent: { uid: 'u1', revision: 4, deleted: true, epoch: 0, fingerprints: [] } };
  assert.equal(eraseAcknowledged(deletedReceipt, { deleted: true, revision: 4 }), true);
  assert.equal(eraseAcknowledged(deletedReceipt, { deleted: true, revision: 5 }), false);
});

test('prepareErase distinguishes lone UTF-16 surrogates from U+FFFD replacement char', async () => {
  const s1 = makeStore({ 'pa:active': '\ud800' });
  const s2 = makeStore({ 'pa:active': '\ufffd' });
  const r1 = await prepareErase(s1, MARKER, KEYS, 'u1', 1, false, noop);
  const r2 = await prepareErase(s2, MARKER, KEYS, 'u1', 1, false, noop);
  assert.notEqual(r1.intent.fingerprints[0], r2.intent.fingerprints[0]);
  assert.equal(r1.intent.fingerprints[1], null);
});

test('prepareErase rejects pending abandon, exhausted epoch, unconfirmed write, and changed expectation', async () => {
  await assert.rejects(
    () => prepareErase(makeStore({ [abandonMarkerKey(MARKER)]: '{}' }), MARKER, KEYS, 'u1', 0, false, noop),
    /Keep recovery is pending/,
  );

  await assert.rejects(
    () => prepareErase(makeStore({ [MARKER + ':epoch']: String(Number.MAX_SAFE_INTEGER) }), MARKER, KEYS, 'u1', 0, false, noop),
    /Erase epoch exhausted/,
  );

  await assert.rejects(
    () => prepareErase(makeStore(), MARKER, KEYS, 'u1', 0, false, noop, { epoch: 1, marker: null }),
    /Erase confirmation changed/,
  );

  const droppedWrite = makeStore({}, { setItem: () => {} });
  await assert.rejects(
    () => prepareErase(droppedWrite, MARKER, KEYS, 'u1', 0, false, noop),
    /Local erase intent unconfirmed/,
  );
});

test('prepareErase reuses existing valid receipt and rejects scope jump', async () => {
  const store = makeStore({ 'pa:active': 'abc' });
  const first = await prepareErase(store, MARKER, KEYS, 'u1', 2, false, noop);
  const second = await prepareErase(store, MARKER, KEYS, 'u1', 99, true, noop);
  assert.equal(second.raw, first.raw);

  // Epoch +1 is allowed when reusing existing marker
  store.setItem(MARKER + ':epoch', '1');
  const third = await prepareErase(store, MARKER, KEYS, 'u1', 2, false, noop);
  assert.equal(third.raw, first.raw);

  // Epoch +2 is rejected
  store.setItem(MARKER + ':epoch', '2');
  await assert.rejects(
    () => prepareErase(store, MARKER, KEYS, 'u1', 2, false, noop),
    /Erase scope changed/,
  );
});

test('finishErase advances epoch fence, removes keys, and rejects tampered values', async () => {
  const store = makeStore({ 'pa:active': 'v1', 'pa:pending': 'v2' });
  const receipt = await prepareErase(store, MARKER, KEYS, 'u1', 1, false, noop);
  await finishErase(store, MARKER, KEYS, receipt, noop);
  assert.equal(store.getItem('pa:active'), null);
  assert.equal(store.getItem('pa:pending'), null);
  assert.equal(store.getItem(MARKER), null);
  assert.equal(readEraseEpoch(store, MARKER), 1);

  // Tampered key value after prepareErase must abort
  const tampered = makeStore({ 'pa:active': 'v1' });
  const r2 = await prepareErase(tampered, MARKER, KEYS, 'u1', 1, false, noop);
  tampered.setItem('pa:active', 'mutated');
  await assert.rejects(
    () => finishErase(tampered, MARKER, KEYS, r2, noop),
    /Local original changed after erase request/,
  );
  // Scope fence remains advanced even on abort
  assert.equal(readEraseEpoch(tampered, MARKER), 1);
});

test('finishErase rejects unconfirmed marker removal and missing scope fence write', async () => {
  const noFence = makeStore({ 'pa:active': 'v1' });
  const r1 = await prepareErase(noFence, MARKER, KEYS, 'u1', 1, false, noop);
  noFence.setItem = () => {};
  await assert.rejects(
    () => finishErase(noFence, MARKER, KEYS, r1, noop),
    /Erase scope fence unconfirmed/,
  );

  const stickyMarker = makeStore({ 'pa:active': 'v1' });
  const r2 = await prepareErase(stickyMarker, MARKER, KEYS, 'u1', 1, false, noop);
  const origRemove = stickyMarker.removeItem.bind(stickyMarker);
  stickyMarker.removeItem = (k) => { if (k !== MARKER) origRemove(k); };
  await assert.rejects(
    () => finishErase(stickyMarker, MARKER, KEYS, r2, noop),
    /Local erase marker remains/,
  );
});

test('abandonErase quarantines anomalous marker and malformed quarantine bytes before clearing active keys', () => {
  const store = makeStore({
    [MARKER]: '{corrupt-marker',
    [QUARANTINE]: '{bad-json',
    'pa:active': 'keep-me',
  });
  abandonErase(store, MARKER, KEYS, QUARANTINE, 'u1', noop);

  assert.equal(store.getItem(MARKER), null);
  assert.equal(store.getItem(abandonMarkerKey(MARKER)), null);
  assert.equal(store.getItem('pa:active'), null);
  assert.equal(readEraseEpoch(store, MARKER), 1);
  assert.deepEqual(JSON.parse(store.getItem(QUARANTINE)), [
    '{bad-json',
    '{corrupt-marker',
    'keep-me',
  ]);
});

test('abandonErase finishes interrupted keep recovery when marker is already cleared', () => {
  const phaseKey = abandonMarkerKey(MARKER);
  const store = makeStore({
    [phaseKey]: JSON.stringify({ uid: 'u1', epoch: 0 }),
    [MARKER + ':epoch']: '1',
  });
  abandonErase(store, MARKER, KEYS, QUARANTINE, 'u1', noop);
  assert.equal(store.getItem(phaseKey), null);

  // Incomplete if active key still present
  const incomplete = makeStore({
    [phaseKey]: JSON.stringify({ uid: 'u1', epoch: 0 }),
    [MARKER + ':epoch']: '1',
    'pa:active': 'leftover',
  });
  assert.throws(
    () => abandonErase(incomplete, MARKER, KEYS, QUARANTINE, 'u1', noop),
    /Keep recovery incomplete/,
  );

  // No marker and no phase
  assert.throws(
    () => abandonErase(makeStore(), MARKER, KEYS, QUARANTINE, 'u1', noop),
    /No erase intent to abandon/,
  );
});
