import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const logicSource = readFileSync(new URL('../src/logic.ts', import.meta.url), 'utf8');

function extractParseConstraints() {
  const start = logicSource.indexOf('export function parseConstraints(');
  const end = logicSource.indexOf('\nexport function mergeConstraints(', start);
  assert.ok(start >= 0 && end > start, 'parseConstraints() must exist in logic.ts');

  const fnJs = logicSource.slice(start, end)
    .replace('export function parseConstraints(note: string): string {', 'function parseConstraints(note) {')
    .replace('const out: string[] = [];', 'const out = [];');

  return new Function(
    'quietRestriction',
    'voicesOnlySignal',
    'waitingRoomSignal',
    'statedPronoun',
    'explicitCountTarget',
    'positiveMaterials',
    `${fnJs}\nreturn parseConstraints;`
  )(
    () => false,
    () => false,
    () => false,
    () => 'they',
    () => null,
    () => []
  );
}

test('parseConstraints returns empty string for null, undefined, and non-string inputs', () => {
  const parseConstraints = extractParseConstraints();
  for (const bad of [null, undefined, 0, 123, true, false, {}, [], { toString: () => 'no toys' }]) {
    assert.equal(parseConstraints(bad), '', `expected '' for ${typeof bad}`);
  }
});

test('parseConstraints extracts expected constraints from valid strings', () => {
  const parseConstraints = extractParseConstraints();
  assert.equal(parseConstraints(''), '');
  const out = parseConstraints('twins, no blocks, my hands are full, quiet please');
  assert.match(out, /quieter/);
  assert.match(out, /no blocks/);
  assert.match(out, /hands full/);
  assert.match(out, /twins/);
});
