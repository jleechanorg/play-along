import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractParseShareLink() {
  const start = stateSource.indexOf('export function parseShareLink(');
  const end = stateSource.indexOf('\nexport function sharePlayLink(', start);
  assert.ok(start >= 0 && end > start, 'parseShareLink must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function parseShareLink(search: string, base: Session): Session | null {', 'function parseShareLink(search, base) {')
    .replace('({} as Session)', '({})');
  const validDeliberateAge = (age) => typeof age === 'number' && Number.isInteger(age) && age >= 6 && age <= 48;
  const clipUnicodeUnits = (text, max) => String(text).slice(0, max);
  const sanitizeSession = (s) => s;
  return new Function(
    'validDeliberateAge', 'clipUnicodeUnits', 'sanitizeSession',
    `${js}\nreturn parseShareLink;`
  )(validDeliberateAge, clipUnicodeUnits, sanitizeSession);
}

test('parseShareLink rejects non-string, blank, array, and object search inputs', () => {
  const parseShareLink = extractParseShareLink();
  const base = { ageMonths: 24, track: 'communication', rung: 2 };
  for (const bad of [null, undefined, '', '   ', 42, true, { play: '1', age: '24' }, [['play', '1'], ['age', '24']]]) {
    assert.equal(parseShareLink(bad, base), null);
  }
});

test('parseShareLink handles non-object/array base without spreading keys and validates age', () => {
  const parseShareLink = extractParseShareLink();
  for (const badBase of [null, undefined, 'abc', 42, ['x']]) {
    const out = parseShareLink('?play=1&age=24&interest=trains', badBase);
    assert.deepEqual(out, { ageMonths: 24, interest: 'trains', ageKnown: true });
  }
  assert.equal(parseShareLink('?play=1&age=', {}), null);
  assert.equal(parseShareLink('?play=1&age=%20%20', {}), null);
  assert.equal(parseShareLink('?play=1&age=5', {}), null);
  assert.equal(parseShareLink('?play=1&age=49', {}), null);
  assert.equal(parseShareLink('?play=1&age=24.5', {}), null);
});

test('parseShareLink preserves valid parsing and strips angle brackets/quotes', () => {
  const parseShareLink = extractParseShareLink();
  const out = parseShareLink('?play=1&age=42&interest=%3Cb%3Edinos%22%3C%2Fb%3E', { track: 'memory', rung: 3 });
  assert.deepEqual(out, { track: 'memory', rung: 3, ageMonths: 36, interest: 'bdinos/b', ageKnown: true });
});
