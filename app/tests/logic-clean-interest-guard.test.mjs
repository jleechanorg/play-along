import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const logicSource = readFileSync(new URL('../src/logic.ts', import.meta.url), 'utf8');

function extractCleanInterest() {
  const start = logicSource.indexOf('const INTEREST_STOP=');
  const end = logicSource.indexOf('\nexport function interestItems(', start);
  assert.ok(start >= 0 && end > start, 'cleanInterest() must exist in logic.ts');

  const fnJs = logicSource.slice(start, end)
    .replace('export function cleanInterest(raw?: string | null): string | null{', 'function cleanInterest(raw){');

  return new Function(`${fnJs}\nreturn cleanInterest;`)();
}

test('cleanInterest returns null for null, undefined, and non-string inputs', () => {
  const cleanInterest = extractCleanInterest();
  for (const bad of [null, undefined, 0, 123, true, false, {}, [], Symbol('x')]) {
    assert.equal(cleanInterest(bad), null, `expected null for ${String(bad)}`);
  }
});

test('cleanInterest strips stop words, constraints, and deduplicates up to 3 items', () => {
  const cleanInterest = extractCleanInterest();
  assert.equal(cleanInterest(''), null);
  assert.equal(cleanInterest('skip'), null);
  assert.equal(cleanInterest('She loves dinosaurs, trains, and trucks, no toys please.'), 'dinosaurs, trains, trucks');
  assert.equal(cleanInterest('trains, trains, bubbles, blocks, cars'), 'trains, bubbles, blocks');
});
