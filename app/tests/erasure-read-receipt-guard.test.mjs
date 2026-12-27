import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const erasureSource = readFileSync(new URL('../src/erasure.ts', import.meta.url), 'utf8');

function extractReadEraseReceipt() {
  const validStart = erasureSource.indexOf('const validBase =');
  const validEnd = erasureSource.indexOf('\nexport function readEraseReceipt(', validStart);
  const fnStart = validEnd + 1;
  const fnEnd = erasureSource.indexOf('\nexport async function prepareErase(', fnStart);
  assert.ok(validStart >= 0 && validEnd > validStart && fnEnd > fnStart, 'validBase and readEraseReceipt must exist in erasure.ts');

  const validJs = erasureSource.slice(validStart, validEnd)
    .replace('(rev: number, deleted: boolean)', '(rev, deleted)');
  const fnJs = erasureSource.slice(fnStart, fnEnd)
    .replace(
      'export function readEraseReceipt(raw: string, uid: string, count: number): EraseReceipt {',
      'function readEraseReceipt(raw, uid, count) {'
    )
    .replace('let i: Intent;', 'let i;')
    .replace('i = JSON.parse(raw) as Intent;', 'i = JSON.parse(raw);');

  return new Function(`${validJs}\n${fnJs}\nreturn readEraseReceipt;`)();
}

test('readEraseReceipt throws normalized domain error for non-string, malformed JSON, or invalid args', () => {
  const readEraseReceipt = extractReadEraseReceipt();
  const validRaw = JSON.stringify({ uid: 'u1', revision: 2, deleted: false, epoch: 0, fingerprints: [] });

  for (const badRaw of [null, undefined, 42, true, false, {}, [], '{bad json', '', 'null', '123', '"str"', '[]']) {
    assert.throws(
      () => readEraseReceipt(badRaw, 'u1', 0),
      { name: 'Error', message: 'Invalid local erase intent' }
    );
  }
  for (const badUid of [null, undefined, 42, {}, 'u2']) {
    assert.throws(
      () => readEraseReceipt(validRaw, badUid, 0),
      { name: 'Error', message: 'Invalid local erase intent' }
    );
  }
  for (const badCount of [-1, 0.5, NaN, Infinity, '0', null, undefined, 1]) {
    assert.throws(
      () => readEraseReceipt(validRaw, 'u1', badCount),
      { name: 'Error', message: 'Invalid local erase intent' }
    );
  }
});

test('readEraseReceipt accepts canonical valid receipts and rejects non-canonical JSON', () => {
  const readEraseReceipt = extractReadEraseReceipt();
  const hash = 'a'.repeat(64);
  const intent = { uid: 'u1', revision: 3, deleted: true, epoch: 1, fingerprints: [null, hash] };
  const raw = JSON.stringify(intent);

  const parsed = readEraseReceipt(raw, 'u1', 2);
  assert.equal(parsed.raw, raw);
  assert.deepEqual(parsed.intent, intent);

  // Non-canonical whitespace or key order must still be rejected
  assert.throws(
    () => readEraseReceipt(` ${raw}`, 'u1', 2),
    { name: 'Error', message: 'Invalid local erase intent' }
  );
  const reordered = JSON.stringify({ revision: 3, uid: 'u1', deleted: true, epoch: 1, fingerprints: [null, hash] });
  assert.throws(
    () => readEraseReceipt(reordered, 'u1', 2),
    { name: 'Error', message: 'Invalid local erase intent' }
  );
});
