import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractTitleMatchers() {
  const start = adapterSource.indexOf('const normTitle =');
  const end = adapterSource.indexOf('\nexport function previousCardTitles(', start);
  assert.ok(start >= 0 && end > start, 'normTitle and similarTitle must exist in assistantAdapter.ts');

  const mechStart = adapterSource.indexOf('const mechanicWords =');
  const mechEnd = adapterSource.indexOf('\nfunction mechanicGroups(', mechStart);
  assert.ok(mechStart >= 0 && mechEnd > mechStart, 'mechanicWords and sameMechanic must exist in assistantAdapter.ts');

  const titleJs = adapterSource.slice(start, end)
    .replace('const normTitle = (t: string) =>', 'const normTitle = (t) =>')
    .replace('export function similarTitle(a: string, b: string): boolean {', 'function similarTitle(a, b) {');

  const mechJs = adapterSource.slice(mechStart, mechEnd)
    .replace('const mechanicWords = (t: string) =>', 'const mechanicWords = (t) =>')
    .replace('export function sameMechanic(a: string, b: string): boolean {', 'function sameMechanic(a, b) {');

  return new Function(`${titleJs}\n${mechJs}\nreturn { normTitle, similarTitle, sameMechanic };`)();
}

test('normTitle, similarTitle, and sameMechanic handle non-string inputs without throwing', () => {
  const { normTitle, similarTitle, sameMechanic } = extractTitleMatchers();
  for (const bad of [null, undefined, 42, {}, [], true]) {
    assert.deepEqual(normTitle(bad), []);
    assert.equal(similarTitle(bad, 'Soup Pot'), false);
    assert.equal(similarTitle('Soup Pot', bad), false);
    assert.equal(similarTitle(bad, bad), false);
    assert.equal(sameMechanic(bad, 'Soup Pot'), false);
    assert.equal(sameMechanic('Soup Pot', bad), false);
    assert.equal(sameMechanic(bad, bad), false);
  }
});

test('similarTitle and sameMechanic preserve valid string matching behavior', () => {
  const { similarTitle, sameMechanic } = extractTitleMatchers();
  assert.equal(similarTitle('The Soup Game', 'soup'), true);
  assert.equal(similarTitle('Soup Pot', 'Block Tower'), false);
  assert.equal(similarTitle('', ''), false);
  assert.equal(sameMechanic('Silly Soup Pot', 'Quiet Soup Stir'), true);
  assert.equal(sameMechanic('Block Tower', 'Hide and Peekaboo'), false);
});
