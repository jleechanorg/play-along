import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  abandonErase,
  abandonMarkerKey,
  eraseAcknowledged,
  finishErase,
  prepareErase,
  readEraseEpoch,
  readEraseReceipt,
} from '../src/erasure.ts';

function memStore(initial = {}, opts = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      opts.onSet?.(k, v, map);
      if (opts.dropSet?.(k, v)) return;
      map.set(k, String(v));
    },
    removeItem(k) {
      opts.onRemove?.(k, map);
      if (opts.dropRemove?.(k)) return;
      map.delete(k);
    },
  };
}

const MARKER = 'erase:marker';
const QUARANTINE = 'erase:quarantine';
const KEYS = ['k:active', 'k:pending'];
const UID = 'uid-test-1';
const noop = () => {};

test('readEraseEpoch returns 0 when absent and accepts canonical positive safe integers', () => {
  const store = memStore();
  assert.equal(readEraseEpoch(store, MARKER), 0);
  store.setItem(`${MARKER}:epoch`, '1');
  assert.equal(readEraseEpoch(store, MARKER), 1);
  store.setItem(`${MARKER}:epoch`, String(Number.MAX_SAFE_INTEGER));
  assert.equal(readEraseEpoch(store, MARKER), Number.MAX_SAFE_INTEGER);
});

test('readEraseEpoch rejects non-canonical, zero, negative, fractional, and unsafe values', () => {
  for (const bad of ['0', '-1', '01', '1.5', ' 1', '1 ', 'NaN', 'Infinity', 'abc', '9007199254740992']) {
    const store = memStore({ [`${MARKER}:epoch`]: bad });
    assert.throws(() => readEraseEpoch(store, MARKER), /Invalid erase epoch/, `bad=${JSON.stringify(bad)}`);
  }
});

test('readEraseReceipt validates structure, canonical JSON, uid, count, revision, epoch, and fingerprints', () => {
  const fp = 'a'.repeat(64);
  const valid = JSON.stringify({
    uid: UID,
    revision: 2,
    deleted: false,
    epoch: 0,
    fingerprints: [fp, null],
  });
  const receipt = readEraseReceipt(valid, UID, 2);
  assert.equal(receipt.raw, valid);
  assert.equal(receipt.intent.revision, 2);

  // Wrong uid / count
  assert.throws(() => readEraseReceipt(valid, 'other-uid', 2), /Invalid local erase intent/);
  assert.throws(() => readEraseReceipt(valid, UID, 1), /Invalid local erase intent/);

  // Non-canonical key order / extra field
  const reordered = JSON.stringify({
    revision: 2,
    uid: UID,
    deleted: false,
    epoch: 0,
    fingerprints: [fp, null],
  });
  assert.throws(() => readEraseReceipt(reordered, UID, 2), /Invalid local erase intent/);
  const extra = JSON.stringify({
    uid: UID,
    revision: 2,
    deleted: false,
    epoch: 0,
    fingerprints: [fp, null],
    extra: true,
  });
  assert.throws(() => readEraseReceipt(extra, UID, 2), /Invalid local erase intent/);

  // Uppercase or short hex fingerprint
  const upperFp = JSON.stringify({
    uid: UID,
    revision: 2,
    deleted: false,
    epoch: 0,
    fingerprints: ['A'.repeat(64), null],
  });
  assert.throws(() => readEraseReceipt(upperFp, UID, 2), /Invalid local erase intent/);

  // Invalid revision/deleted pairs and exhausted epoch
  const delRev0 = JSON.stringify({
    uid: UID,
    revision: 0,
    deleted: true,
    epoch: 0,
    fingerprints: [null, null],
  });
  assert.throws(() => readEraseReceipt(delRev0, UID, 2), /Invalid local erase intent/);

  const liveRevMax = JSON.stringify({
    uid: UID,
    revision: Number.MAX_SAFE_INTEGER,
    deleted: false,
    epoch: 0,
    fingerprints: [null, null],
  });
  assert.throws(() => readEraseReceipt(liveRevMax, UID, 2), /Invalid local erase intent/);

  const maxEpoch = JSON.stringify({
    uid: UID,
    revision: 1,
    deleted: false,
    epoch: Number.MAX_SAFE_INTEGER,
    fingerprints: [null, null],
  });
  assert.throws(() => readEraseReceipt(maxEpoch, UID, 2), /Invalid local erase intent/);
});

test('eraseAcknowledged requires deleted cloud record at exact expected revision', () => {
  const fp = 'b'.repeat(64);
  const liveReceipt = readEraseReceipt(
    JSON.stringify({ uid: UID, revision: 4, deleted: false, epoch: 0, fingerprints: [fp, null] }),
    UID,
    2,
  );
  assert.equal(eraseAcknowledged(liveReceipt, { revision: 4, deleted: true }), false);
  assert.equal(eraseAcknowledged(liveReceipt, { revision: 5, deleted: false }), false);
  assert.equal(eraseAcknowledged(liveReceipt, { revision: 5, deleted: true }), true);

  const deletedReceipt = readEraseReceipt(
    JSON.stringify({ uid: UID, revision: 4, deleted: true, epoch: 0, fingerprints: [null, null] }),
    UID,
    2,
  );
  assert.equal(eraseAcknowledged(deletedReceipt, { revision: 4, deleted: true }), true);
  assert.equal(eraseAcknowledged(deletedReceipt, { revision: 5, deleted: true }), false);
});

test('prepareErase hashes exact strings without storing raw values and distinguishes lone surrogates', async () => {
  const secretA = 'raw-secret-\uD800-tail';
  const secretB = 'raw-secret-\uD801-tail';
  const storeA = memStore({ 'k:active': secretA });
  const storeB = memStore({ 'k:active': secretB });

  const receiptA = await prepareErase(storeA, MARKER, KEYS, UID, 0, false, noop);
  const receiptB = await prepareErase(storeB, MARKER, KEYS, UID, 0, false, noop);

  assert.equal(receiptA.raw.includes('raw-secret'), false);
  assert.equal(receiptA.intent.fingerprints[1], null);
  assert.equal(typeof receiptA.intent.fingerprints[0], 'string');
  assert.match(receiptA.intent.fingerprints[0], /^[a-f0-9]{64}$/);
  assert.notEqual(
    receiptA.intent.fingerprints[0],
    receiptB.intent.fingerprints[0],
    'distinct lone UTF-16 surrogates must not collapse to the same fingerprint',
  );
});

test('prepareErase reuses existing intent idempotently and enforces expected, abandon, and epoch guards', async () => {
  const store = memStore({ 'k:active': 'hello' });
  const first = await prepareErase(store, MARKER, KEYS, UID, 1, false, noop);

  // Re-preparing with same marker and epoch returns same receipt.
  const second = await prepareErase(store, MARKER, KEYS, UID, 99, true, noop, {
    epoch: 0,
    marker: first.raw,
  });
  assert.equal(second.raw, first.raw);

  // Also permitted without expected when epoch has advanced by 1.
  store.setItem(`${MARKER}:epoch`, '1');
  const third = await prepareErase(store, MARKER, KEYS, UID, 1, false, noop);
  assert.equal(third.raw, first.raw);

  // Mismatched expected epoch or marker rejects.
  await assert.rejects(
    () => prepareErase(store, MARKER, KEYS, UID, 1, false, noop, { epoch: 0, marker: first.raw }),
    /Erase confirmation changed/,
  );
  await assert.rejects(
    () => prepareErase(store, MARKER, KEYS, UID, 1, false, noop, { epoch: 1, marker: null }),
    /Erase confirmation changed/,
  );

  // Pending abandon marker blocks prepareErase.
  store.setItem(abandonMarkerKey(MARKER), JSON.stringify({ uid: UID, epoch: 1 }));
  await assert.rejects(
    () => prepareErase(store, MARKER, KEYS, UID, 1, false, noop),
    /Keep recovery is pending/,
  );

  // Exhausted epoch blocks new prepareErase.
  const exhausted = memStore({ [`${MARKER}:epoch`]: String(Number.MAX_SAFE_INTEGER) });
  await assert.rejects(
    () => prepareErase(exhausted, MARKER, KEYS, UID, 0, false, noop),
    /Erase epoch exhausted/,
  );

  // Unconfirmed marker write rejects.
  const unconfirmed = memStore({ 'k:active': 'x' }, { dropSet: k => k === MARKER });
  await assert.rejects(
    () => prepareErase(unconfirmed, MARKER, KEYS, UID, 0, false, noop),
    /Local erase intent unconfirmed/,
  );
});

test('prepareErase rejects when local data mutates across the async boundary', async () => {
  const store = memStore({ 'k:active': 'before' });
  let calls = 0;
  await assert.rejects(
    () =>
      prepareErase(store, MARKER, KEYS, UID, 0, false, () => {
        calls++;
        if (calls === 2) store.setItem('k:active', 'after');
      }),
    /Local original changed before erase/,
  );
  assert.equal(store.getItem(MARKER), null);
});

test('finishErase advances epoch fence, removes targeted keys, and clears marker', async () => {
  const store = memStore({ 'k:active': 'val-1', 'k:pending': 'val-2' });
  const receipt = await prepareErase(store, MARKER, KEYS, UID, 3, false, noop);
  await finishErase(store, MARKER, KEYS, receipt, noop);

  assert.equal(store.getItem('k:active'), null);
  assert.equal(store.getItem('k:pending'), null);
  assert.equal(store.getItem(MARKER), null);
  assert.equal(readEraseEpoch(store, MARKER), 1);
});

test('finishErase rejects on fingerprint mismatch, missing marker, pending abandon, or unconfirmed marker removal', async () => {
  const store = memStore({ 'k:active': 'original' });
  const receipt = await prepareErase(store, MARKER, KEYS, UID, 0, false, noop);

  // Changed local content after prepare.
  store.setItem('k:active', 'tampered');
  await assert.rejects(
    () => finishErase(store, MARKER, KEYS, receipt, noop),
    /Local original changed after erase request/,
  );
  assert.equal(readEraseEpoch(store, MARKER), 1);

  // Restore original and verify unconfirmed marker removal throws.
  const store2 = memStore({ 'k:active': 'original' }, { dropRemove: k => k === MARKER });
  const receipt2 = await prepareErase(store2, MARKER, KEYS, UID, 0, false, noop);
  await assert.rejects(
    () => finishErase(store2, MARKER, KEYS, receipt2, noop),
    /Local erase marker remains/,
  );
  assert.equal(store2.getItem('k:active'), null);
  assert.equal(store2.getItem(MARKER), receipt2.raw);

  // Pending abandon blocks finishErase.
  store2.setItem(abandonMarkerKey(MARKER), JSON.stringify({ uid: UID, epoch: 1 }));
  await assert.rejects(
    () => finishErase(store2, MARKER, KEYS, receipt2, noop),
    /Keep recovery is pending/,
  );
});

test('abandonErase preserves malformed quarantine, anomalous marker bytes, and deduplicates active values', () => {
  const malformedQuarantine = '{not-json';
  const anomalousMarker = '{"corrupt":true}';
  const store = memStore({
    [MARKER]: anomalousMarker,
    [QUARANTINE]: malformedQuarantine,
    'k:active': 'keep-me',
    'k:pending': 'keep-me',
  });

  abandonErase(store, MARKER, KEYS, QUARANTINE, UID, noop);

  assert.equal(store.getItem(MARKER), null);
  assert.equal(store.getItem(abandonMarkerKey(MARKER)), null);
  assert.equal(store.getItem('k:active'), null);
  assert.equal(store.getItem('k:pending'), null);
  assert.equal(readEraseEpoch(store, MARKER), 1);
  assert.deepEqual(JSON.parse(store.getItem(QUARANTINE)), [
    malformedQuarantine,
    anomalousMarker,
    'keep-me',
  ]);
});

test('abandonErase completes interrupted keep recovery and rejects invalid or incomplete recovery states', () => {
  // No marker and no abandon phase.
  assert.throws(() => abandonErase(memStore(), MARKER, KEYS, QUARANTINE, UID, noop), /No erase intent to abandon/);

  // Interrupted keep recovery after marker removal with epoch already advanced.
  const resumed = memStore({
    [abandonMarkerKey(MARKER)]: JSON.stringify({ uid: UID, epoch: 0 }),
    [`${MARKER}:epoch`]: '1',
  });
  abandonErase(resumed, MARKER, KEYS, QUARANTINE, UID, noop);
  assert.equal(resumed.getItem(abandonMarkerKey(MARKER)), null);

  // Incomplete keep recovery (active key still present).
  const incomplete = memStore({
    [abandonMarkerKey(MARKER)]: JSON.stringify({ uid: UID, epoch: 0 }),
    [`${MARKER}:epoch`]: '1',
    'k:active': 'still-here',
  });
  assert.throws(
    () => abandonErase(incomplete, MARKER, KEYS, QUARANTINE, UID, noop),
    /Keep recovery incomplete/,
  );

  // Invalid abandon phase payload (wrong uid).
  const badPhase = memStore({
    [abandonMarkerKey(MARKER)]: JSON.stringify({ uid: 'wrong-uid', epoch: 0 }),
  });
  assert.throws(
    () => abandonErase(badPhase, MARKER, KEYS, QUARANTINE, UID, noop),
    /Invalid keep recovery intent/,
  );
});
