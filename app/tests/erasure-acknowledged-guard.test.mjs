import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const erasureSource = readFileSync(new URL('../src/erasure.ts', import.meta.url), 'utf8');

function extractEraseAcknowledged() {
  const start = erasureSource.indexOf('export function eraseAcknowledged(');
  const end = erasureSource.indexOf('\nexport async function finishErase(', start);
  assert.ok(start >= 0 && end > start, 'eraseAcknowledged() must exist in erasure.ts');

  const fnJs = erasureSource.slice(start, end)
    .replace(
      'export function eraseAcknowledged(receipt: EraseReceipt, cloud: {revision:number;deleted:boolean}): boolean {',
      'function eraseAcknowledged(receipt, cloud) {'
    );

  return new Function(`${fnJs}\nreturn eraseAcknowledged;`)();
}

test('eraseAcknowledged returns false for null, non-object, or malformed receipt/cloud', () => {
  const eraseAcknowledged = extractEraseAcknowledged();
  const validReceipt = { raw: '{}', intent: { uid: 'u1', revision: 2, deleted: false, epoch: 0, fingerprints: [] } };
  const validCloud = { revision: 3, deleted: true };

  for (const bad of [null, undefined, 'x', 42, true, false, {}, { intent: null }, { intent: 'bad' }]) {
    assert.equal(eraseAcknowledged(bad, validCloud), false);
  }
  for (const bad of [null, undefined, 'x', 42, true, false, {}, { revision: 3 }, { deleted: true }]) {
    assert.equal(eraseAcknowledged(validReceipt, bad), false);
  }
  for (const badRev of ['3', 3.5, NaN, Infinity, -Infinity, null, undefined]) {
    assert.equal(eraseAcknowledged(validReceipt, { revision: badRev, deleted: true }), false);
    assert.equal(eraseAcknowledged({ raw: '{}', intent: { uid: 'u1', revision: badRev, deleted: false, epoch: 0, fingerprints: [] } }, validCloud), false);
  }
  assert.equal(eraseAcknowledged({ raw: '{}', intent: { uid: 'u1', revision: 2, deleted: 'false', epoch: 0, fingerprints: [] } }, { revision: 3, deleted: true }), false);
  assert.equal(eraseAcknowledged(validReceipt, { revision: 3, deleted: 1 }), false);
});

test('eraseAcknowledged preserves valid delete acknowledgement semantics', () => {
  const eraseAcknowledged = extractEraseAcknowledged();

  // Base record was not yet deleted: cloud must be deleted at revision + 1
  const liveReceipt = { raw: '{}', intent: { uid: 'u1', revision: 2, deleted: false, epoch: 0, fingerprints: [] } };
  assert.equal(eraseAcknowledged(liveReceipt, { revision: 3, deleted: true }), true);
  assert.equal(eraseAcknowledged(liveReceipt, { revision: 2, deleted: true }), false);
  assert.equal(eraseAcknowledged(liveReceipt, { revision: 3, deleted: false }), false);
  assert.equal(eraseAcknowledged(liveReceipt, { revision: 4, deleted: true }), false);

  // Base record was already deleted: cloud must be deleted at same revision
  const tombstoneReceipt = { raw: '{}', intent: { uid: 'u1', revision: 5, deleted: true, epoch: 0, fingerprints: [] } };
  assert.equal(eraseAcknowledged(tombstoneReceipt, { revision: 5, deleted: true }), true);
  assert.equal(eraseAcknowledged(tombstoneReceipt, { revision: 6, deleted: true }), false);
  assert.equal(eraseAcknowledged(tombstoneReceipt, { revision: 5, deleted: false }), false);
});
