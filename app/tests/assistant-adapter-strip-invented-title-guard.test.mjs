import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractTitleStripper() {
  const ctxStart = adapterSource.indexOf('export function stripInventedContext(');
  const ctxEnd = adapterSource.indexOf('\n\n\n/** Strip invented context', ctxStart);
  assert.ok(ctxStart >= 0 && ctxEnd > ctxStart, 'stripInventedContext must exist in assistantAdapter.ts');

  const titleStart = adapterSource.indexOf('export function stripInventedTitle(');
  const titleEnd = adapterSource.indexOf('\n\n/** Final coherence gate', titleStart);
  assert.ok(titleStart >= 0 && titleEnd > titleStart, 'stripInventedTitle must exist in assistantAdapter.ts');

  const ctxJs = adapterSource.slice(ctxStart, ctxEnd)
    .replace(
      "export function stripInventedContext(reply: string, note: string, constraints?: string, scope: 'reply' | 'card' = 'reply'): string {",
      "function stripInventedContext(reply, note, constraints, scope = 'reply') {"
    );
  const titleJs = adapterSource.slice(titleStart, titleEnd)
    .replace(
      'export function stripInventedTitle(title: string, note: string, constraints?: string): string {',
      'function stripInventedTitle(title, note, constraints) {'
    );

  return new Function(`${ctxJs}\n${titleJs}\nreturn { stripInventedTitle };`)();
}

test('stripInventedTitle guards against non-string title inputs without throwing', () => {
  const { stripInventedTitle } = extractTitleStripper();
  for (const bad of [null, undefined, 42, {}, [], true]) {
    assert.equal(stripInventedTitle(bad, 'toddler loves trucks'), 'Play together');
  }
});

test('stripInventedTitle preserves valid string behavior and empty fallback', () => {
  const { stripInventedTitle } = extractTitleStripper();
  assert.equal(stripInventedTitle('Quiet Soup Stir', 'baby is sleeping'), 'Quiet Soup Stir');
  assert.equal(stripInventedTitle('Tap Game — hands full', 'toddler loves trucks'), 'Tap Game');
  assert.equal(stripInventedTitle('No walking needed', 'toddler loves trucks'), 'Play together');
  assert.equal(stripInventedTitle('   ', ''), 'Play together');
  assert.equal(stripInventedTitle('Tap Game — hands full', 'my hands are full'), 'Tap Game — hands full');
});
