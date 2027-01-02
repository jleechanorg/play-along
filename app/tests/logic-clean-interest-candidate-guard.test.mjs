import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const logicSource = readFileSync(new URL('../src/logic.ts', import.meta.url), 'utf8');

function extractCleanInterestCandidate() {
  const start = logicSource.indexOf('export function cleanInterestCandidate(');
  const end = logicSource.indexOf('\n\nexport function interestUpdate(', start);
  assert.ok(start >= 0 && end > start, 'cleanInterestCandidate() must exist in logic.ts');

  const fnJs = logicSource.slice(start, end)
    .replace('export function cleanInterestCandidate(raw: string): string | null {', 'function cleanInterestCandidate(raw) {');

  const clipUnicodeUnits = (text, max) => text.slice(0, max);
  return new Function('clipUnicodeUnits', `${fnJs}\nreturn cleanInterestCandidate;`)(clipUnicodeUnits);
}

test('cleanInterestCandidate returns null for null, undefined, and non-string inputs', () => {
  const cleanInterestCandidate = extractCleanInterestCandidate();
  for (const bad of [null, undefined, 0, 123, true, false, {}, [], Symbol('x')]) {
    assert.equal(cleanInterestCandidate(bad), null, `expected null for ${String(bad)}`);
  }
});

test('cleanInterestCandidate preserves trimming, stop-phrase filtering, and clipping', () => {
  const cleanInterestCandidate = extractCleanInterestCandidate();
  assert.equal(cleanInterestCandidate(''), null);
  assert.equal(cleanInterestCandidate('a'), null);
  assert.equal(cleanInterestCandidate('playing with dinosaurs please'), 'dinosaurs');
  assert.equal(cleanInterestCandidate('a little story this time'), null);
  assert.equal(cleanInterestCandidate('i am failing'), null);
  assert.equal(cleanInterestCandidate('trains'.repeat(30)).length, 120);
});
