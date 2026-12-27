import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const logicSource = readFileSync(new URL('../src/logic.ts', import.meta.url), 'utf8');

function extractParseMonths() {
  const fnStart = logicSource.indexOf('export function parseMonths(');
  const fnEnd = logicSource.indexOf('\n/** Age mentioned anywhere', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'parseMonths must exist in logic.ts');

  const fnJs = logicSource.slice(fnStart, fnEnd)
    .replace(
      'export function parseMonths(raw: string): number | null{',
      'function parseMonths(raw){'
    );

  return new Function(`${fnJs}\nreturn parseMonths;`)();
}

test('parseMonths returns null for non-string inputs instead of throwing', () => {
  const parseMonths = extractParseMonths();
  for (const bad of [null, undefined, 14, true, false, {}, []]) {
    assert.equal(parseMonths(bad), null);
  }
});

test('parseMonths preserves valid age parsing and rejects unsafe integers', () => {
  const parseMonths = extractParseMonths();
  assert.equal(parseMonths('14 months'), 14);
  assert.equal(parseMonths('my child is 2 years and 3 months'), 27);
  assert.equal(parseMonths('a year and a half'), 18);
  assert.equal(parseMonths('1.5'), 18);
  assert.equal(parseMonths('nearly 18 mos.'), 18);
  assert.equal(parseMonths('three years'), 36);
  assert.equal(parseMonths('2.5 years'), 30);
  assert.equal(parseMonths('2.1 years'), null);
  assert.equal(parseMonths('99999999999999999999'), null);
  assert.equal(parseMonths('99999999999999999999 years'), null);
  assert.equal(parseMonths(''), null);
  assert.equal(parseMonths('not an age'), null);
});
