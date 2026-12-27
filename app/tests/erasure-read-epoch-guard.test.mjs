import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const erasureSource = readFileSync(new URL('../src/erasure.ts', import.meta.url), 'utf8');

function extractReadEraseEpoch() {
  const fnStart = erasureSource.indexOf('export function readEraseEpoch(');
  const fnEnd = erasureSource.indexOf('\nexport const abandonMarkerKey =', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'readEraseEpoch must exist in erasure.ts');

  const fnJs = erasureSource.slice(fnStart, fnEnd)
    .replace(
      'export function readEraseEpoch(store: KV, marker: string): number {',
      'function readEraseEpoch(store, marker) {'
    );

  return new Function(`${fnJs}\nreturn readEraseEpoch;`)();
}

test('readEraseEpoch throws normalized domain error for invalid store or marker', () => {
  const readEraseEpoch = extractReadEraseEpoch();
  const validStore = { getItem: () => null };

  for (const badStore of [null, undefined, 42, 'store', {}, { getItem: 'nope' }]) {
    assert.throws(
      () => readEraseEpoch(badStore, 'erase-marker'),
      { name: 'Error', message: 'Invalid erase epoch' }
    );
  }
  for (const badMarker of [null, undefined, '', 42, true, {}, []]) {
    assert.throws(
      () => readEraseEpoch(validStore, badMarker),
      { name: 'Error', message: 'Invalid erase epoch' }
    );
  }
});

test('readEraseEpoch accepts null and canonical positive safe integer strings and rejects invalid values', () => {
  const readEraseEpoch = extractReadEraseEpoch();
  const makeStore = (val) => ({
    getItem(key) {
      assert.equal(key, 'erase-marker:epoch');
      return val;
    },
  });

  assert.equal(readEraseEpoch(makeStore(null), 'erase-marker'), 0);
  assert.equal(readEraseEpoch(makeStore('1'), 'erase-marker'), 1);
  assert.equal(readEraseEpoch(makeStore(String(Number.MAX_SAFE_INTEGER)), 'erase-marker'), Number.MAX_SAFE_INTEGER);

  for (const badVal of [undefined, 1, true, {}, '', '0', '-1', '01', ' 1', '1 ', '1.0', '1e2', 'NaN', 'Infinity', String(Number.MAX_SAFE_INTEGER + 1)]) {
    assert.throws(
      () => readEraseEpoch(makeStore(badVal), 'erase-marker'),
      { name: 'Error', message: 'Invalid erase epoch' }
    );
  }
});
