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

function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

const MARKER = 'playalong:cloud-erase:u1';
const KEYS = ['playalong:active', 'playalong:pending'];
const QUARANTINE = 'playalong:quarantine';
const noop = () => {};

test('abandonMarkerKey appends :abandon suffix', () => {
  assert.equal(abandonMarkerKey(MARKER), `${MARKER}:abandon`);
});

test('readEraseEpoch returns 0 when absent, parses canonical positive integers, and rejects malformed values', () => {
  const store = memoryStore();
  assert.equal(readEraseEpoch(store, MARKER), 0);

  store.setItem(`${MARKER}:epoch`, '1');
  assert.equal(readEraseEpoch(store, MARKER), 1);

  store.setItem(`${MARKER}:epoch`, String(Number.MAX_SAFE_INTEGER));
  assert.equal(readEraseEpoch(store, MARKER), Number.MAX_SAFE_INTEGER);

  for (const bad of ['0', '-1', '01', '1.5', '1e2', 'abc', '', String(Number.MAX_SAFE_INTEGER + 1)]) {
    store.setItem(`${MARKER}:epoch`, bad);
    assert.throws(() => readEraseEpoch(store, MARKER), /Invalid erase epoch/, `expected reject for ${JSON.stringify(bad)}`);
  }
});

test('readEraseReceipt validates canonical structure, uid, revision, epoch, and fingerprints', () => {
  const hash = 'a'.repeat(64);
  const valid = JSON.stringify({
    uid: 'u1',
    revision: 2,
    deleted: false,
    epoch: 0,
    fingerprints: [hash, null],
  });
  const parsed = readEraseReceipt(valid, 'u1', 2);
  assert.equal(parsed.raw, valid);
  assert.equal(parsed.intent.uid, 'u1');
  assert.equal(parsed.intent.revision, 2);

  assert.throws(() => readEraseReceipt(valid, 'u2', 2), /Invalid local erase intent/);
  assert.throws(() => readEraseReceipt(valid, 'u1', 1), /Invalid local erase intent/);

  const nonCanonical = JSON.stringify({
    fingerprints: [hash, null],
    epoch: 0,
    deleted: false,
    revision: 2,
    uid: 'u1',
  });
  assert.throws(() => readEraseReceipt(nonCanonical, 'u1', 2), /Invalid local erase intent/);

  const zeroDeleted = JSON.stringify({ uid: 'u1', revision: 0, deleted: true, epoch: 0, fingerprints: [null] });
  assert.throws(() => readEraseReceipt(zeroDeleted, 'u1', 1), /Invalid local erase intent/);

  const maxNonDeleted = JSON.stringify({
    uid: 'u1',
    revision: Number.MAX_SAFE_INTEGER,
    deleted: false,
    epoch: 0,
    fingerprints: [null],
  });
  assert.throws(() => readEraseReceipt(maxNonDeleted, 'u1', 1), /Invalid local erase intent/);

  const upperHash = JSON.stringify({
    uid: 'u1',
    revision: 1,
    deleted: false,
    epoch: 0,
    fingerprints: ['A'.repeat(64)],
  });
  assert.throws(() => readEraseReceipt(upperHash, 'u1', 1), /Invalid local erase intent/);

  const shortHash = JSON.stringify({
    uid: 'u1',
    revision: 1,
    deleted: false,
    epoch: 0,
    fingerprints: ['a'.repeat(63)],
  });
  assert.throws(() => readEraseReceipt(shortHash, 'u1', 1), /Invalid local erase intent/);
});

test('eraseAcknowledged checks revision increment for non-deleted vs already-deleted receipts', () => {
  const activeReceipt = {
    raw: '{}',
    intent: { uid: 'u1', revision: 3, deleted: false, epoch: 0, fingerprints: [null] },
  };
  assert.equal(eraseAcknowledged(activeReceipt, { revision: 4, deleted: true }), true);
  assert.equal(eraseAcknowledged(activeReceipt, { revision: 3, deleted: true }), false);
  assert.equal(eraseAcknowledged(activeReceipt, { revision: 4, deleted: false }), false);

  const deletedReceipt = {
    raw: '{}',
    intent: { uid: 'u1', revision: 3, deleted: true, epoch: 0, fingerprints: [null] },
  };
  assert.equal(eraseAcknowledged(deletedReceipt, { revision: 3, deleted: true }), true);
  assert.equal(eraseAcknowledged(deletedReceipt, { revision: 4, deleted: true }), false);
});

test('prepareErase hashes distinct lone UTF-16 surrogates separately and reuses existing intent', async () => {
  const storeA = memoryStore({ [KEYS[0]]: '\ud800', [KEYS[1]]: null });
  const storeB = memoryStore({ [KEYS[0]]: '\ud801', [KEYS[1]]: null });

  const receiptA = await prepareErase(storeA, MARKER, KEYS, 'u1', 1, false, noop);
  const receiptB = await prepareErase(storeB, MARKER, KEYS, 'u1', 1, false, noop);

  assert.match(receiptA.intent.fingerprints[0], /^[a-f0-9]{64}$/);
  assert.equal(receiptA.intent.fingerprints[1], null);
  assert.notEqual(receiptA.intent.fingerprints[0], receiptB.intent.fingerprints[0]);

  const reused = await prepareErase(storeA, MARKER, KEYS, 'u1', 99, false, noop);
  assert.equal(reused.raw, receiptA.raw);
});

test('prepareErase enforces expected confirmation, pending abandon fence, valid revision, and write confirmation', async () => {
  const pendingAbandon = memoryStore({ [abandonMarkerKey(MARKER)]: JSON.stringify({ uid: 'u1', epoch: 0 }) });
  await assert.rejects(
    () => prepareErase(pendingAbandon, MARKER, KEYS, 'u1', 0, false, noop),
    /Keep recovery is pending/,
  );

  const mismatch = memoryStore({ [KEYS[0]]: 'x' });
  await assert.rejects(
    () => prepareErase(mismatch, MARKER, KEYS, 'u1', 0, false, noop, { epoch: 1, marker: null }),
    /Erase confirmation changed/,
  );

  const badRev = memoryStore();
  await assert.rejects(
    () => prepareErase(badRev, MARKER, KEYS, 'u1', 0, true, noop),
    /Invalid erase revision/,
  );

  const droppedWrite = memoryStore({ [KEYS[0]]: 'x' });
  droppedWrite.setItem = () => {};
  await assert.rejects(
    () => prepareErase(droppedWrite, MARKER, KEYS, 'u1', 0, false, noop),
    /Local erase intent unconfirmed/,
  );
});

test('finishErase advances epoch fence, removes local keys and marker, and rejects mutated originals', async () => {
  const store = memoryStore({ [KEYS[0]]: 'active-data', [KEYS[1]]: 'pending-data' });
  const receipt = await prepareErase(store, MARKER, KEYS, 'u1', 1, false, noop);

  await finishErase(store, MARKER, KEYS, receipt, noop);
  assert.equal(store.getItem(KEYS[0]), null);
  assert.equal(store.getItem(KEYS[1]), null);
  assert.equal(store.getItem(MARKER), null);
  assert.equal(readEraseEpoch(store, MARKER), 1);

  const mutatedStore = memoryStore({ [KEYS[0]]: 'original', [KEYS[1]]: null });
  const mutatedReceipt = await prepareErase(mutatedStore, MARKER, KEYS, 'u1', 1, false, noop);
  mutatedStore.setItem(KEYS[0], 'tampered');
  await assert.rejects(
    () => finishErase(mutatedStore, MARKER, KEYS, mutatedReceipt, noop),
    /Local original changed after erase request/,
  );
  assert.equal(mutatedStore.getItem(KEYS[0]), 'tampered');
  assert.equal(mutatedStore.getItem(MARKER), mutatedReceipt.raw);
});

test('abandonErase preserves active and malformed marker data into quarantine and completes resume cleanup', () => {
  const empty = memoryStore();
  assert.throws(
    () => abandonErase(empty, MARKER, KEYS, QUARANTINE, 'u1', noop),
    /No erase intent to abandon/,
  );

  const store = memoryStore({
    [MARKER]: 'corrupt-marker-bytes',
    [KEYS[0]]: 'active-raw',
    [KEYS[1]]: 'pending-raw',
    [QUARANTINE]: 'malformed-quarantine',
  });
  abandonErase(store, MARKER, KEYS, QUARANTINE, 'u1', noop);

  assert.equal(store.getItem(MARKER), null);
  assert.equal(store.getItem(abandonMarkerKey(MARKER)), null);
  assert.equal(store.getItem(KEYS[0]), null);
  assert.equal(store.getItem(KEYS[1]), null);
  assert.equal(readEraseEpoch(store, MARKER), 1);
  assert.deepEqual(
    JSON.parse(store.getItem(QUARANTINE)),
    ['malformed-quarantine', 'corrupt-marker-bytes', 'active-raw', 'pending-raw'],
  );

  // Resume when marker was already removed after preservation completes cleanly.
  const resumed = memoryStore({
    [`${MARKER}:epoch`]: '2',
    [abandonMarkerKey(MARKER)]: JSON.stringify({ uid: 'u1', epoch: 1 }),
  });
  abandonErase(resumed, MARKER, KEYS, QUARANTINE, 'u1', noop);
  assert.equal(resumed.getItem(abandonMarkerKey(MARKER)), null);

  // Invalid keep recovery marker fails loudly without clearing state.
  const badPhase = memoryStore({
    [abandonMarkerKey(MARKER)]: JSON.stringify({ uid: 'other-user', epoch: 0 }),
  });
  assert.throws(
    () => abandonErase(badPhase, MARKER, KEYS, QUARANTINE, 'u1', noop),
    /Invalid keep recovery intent/,
  );
});
