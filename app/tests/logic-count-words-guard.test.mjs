import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const logicSource = readFileSync(new URL('../src/logic.ts', import.meta.url), 'utf8');

function extractCountWords() {
  const start = logicSource.indexOf('export function countWords(');
  const end = logicSource.indexOf('\nexport function objectRefusalSignal(', start);
  assert.ok(start >= 0 && end > start, 'countWords() must exist in logic.ts');

  const fnJs = logicSource.slice(start, end)
    .replace('export function countWords(n: number): string{', 'function countWords(n){');

  return new Function(`${fnJs}\nreturn countWords;`)();
}

test('countWords defaults non-numeric and NaN inputs to "one" instead of empty string', () => {
  const countWords = extractCountWords();
  for (const bad of [NaN, undefined, null, '3', 'abc', true, false, {}, []]) {
    assert.equal(countWords(bad), 'one', `expected 'one' for ${String(bad)}`);
  }
});

test('countWords preserves clamping bounds for numbers and infinities', () => {
  const countWords = extractCountWords();
  assert.equal(countWords(0), 'one');
  assert.equal(countWords(-5), 'one');
  assert.equal(countWords(-Infinity), 'one');
  assert.equal(countWords(1), 'one');
  assert.equal(countWords(3), 'one, two, three');
  assert.equal(countWords(3.9), 'one, two, three');
  assert.equal(countWords(30).split(', ').length, 30);
  assert.equal(countWords(99).split(', ').length, 30);
  assert.equal(countWords(Infinity).split(', ').length, 30);
});
