import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractRevealChunks() {
  const fnStart = adapterSource.indexOf('export function revealChunks(');
  const fnEnd = adapterSource.indexOf('\nexport function gameCardPart(', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'revealChunks must exist in assistantAdapter.ts');

  const fnJs = adapterSource.slice(fnStart, fnEnd)
    .replace(
      'export function revealChunks(text: string, maxChunks = 12): string[] {',
      'function revealChunks(text, maxChunks = 12) {'
    )
    .replace('const out: string[] = [];', 'const out = [];');

  return new Function(`${fnJs}\nreturn revealChunks;`)();
}

test('revealChunks returns [] for non-string text inputs', () => {
  const revealChunks = extractRevealChunks();
  for (const bad of [null, undefined, 42, {}, [], true]) {
    assert.deepEqual(revealChunks(bad), []);
  }
});

test('revealChunks falls back to 12 chunks for zero, negative, or non-finite maxChunks', () => {
  const revealChunks = extractRevealChunks();
  const text = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen';
  const expected = revealChunks(text);
  assert.ok(expected.length > 1 && expected.length <= 13);
  for (const badMax of [0, -1, -12, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 'bad']) {
    assert.deepEqual(revealChunks(text, badMax), expected);
  }
});

test('revealChunks preserves valid cumulative bounded behavior', () => {
  const revealChunks = extractRevealChunks();
  assert.deepEqual(revealChunks(''), ['']);
  assert.deepEqual(revealChunks('hello'), ['hello']);
  assert.deepEqual(revealChunks('one two three four five six', 1), ['one two three four five six']);
  const c = revealChunks('one two three four five six', 3);
  assert.deepEqual(c, ['one two', 'one two three four', 'one two three four five six']);
});
