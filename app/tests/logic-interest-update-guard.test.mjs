import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const logicSource = readFileSync(new URL('../src/logic.ts', import.meta.url), 'utf8');

function extractInterestUpdate({
  cleanInterestCandidate = (s) => s.trim().toLowerCase() || null,
  dangerousThing = (s) => /\b(?:coins?|marbles?|bleach)\b/i.test(s),
} = {}) {
  const start = logicSource.indexOf('export function interestUpdate(');
  const end = logicSource.indexOf('\n\nexport function heroEmoji(', start);
  assert.ok(start >= 0 && end > start, 'interestUpdate() must exist in logic.ts');

  const fnJs = logicSource.slice(start, end)
    .replace('export function interestUpdate(note: string): string | null{', 'function interestUpdate(note) {');

  return new Function('cleanInterestCandidate', 'dangerousThing', `${fnJs}\nreturn interestUpdate;`)(
    cleanInterestCandidate,
    dangerousThing
  );
}

test('interestUpdate returns null for null, undefined, and non-string inputs', () => {
  const interestUpdate = extractInterestUpdate();
  for (const bad of [null, undefined, 0, 123, true, false, {}, [], Symbol('x')]) {
    assert.equal(interestUpdate(bad), null, `expected null for ${String(bad)}`);
  }
});

test('interestUpdate parses valid updates and rejects negations and dangerous items', () => {
  const interestUpdate = extractInterestUpdate();
  assert.equal(interestUpdate('She now loves trains, we only have 5 min'), 'trains');
  assert.equal(interestUpdate('update interest to dinosaurs'), 'dinosaurs');
  assert.equal(interestUpdate('He is not into trucks anymore'), null);
  assert.equal(interestUpdate('She loves marbles'), null);
});
