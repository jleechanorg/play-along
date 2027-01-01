import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const transportSource = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');

function extractTextHelpers() {
  const start = transportSource.indexOf('export function cleanSayDuplication(');
  const end = transportSource.indexOf('\nexport function parseAnswer(', start);
  assert.ok(start >= 0 && end > start, 'cleanSayDuplication and capitalizeTitle must exist in transport.ts');

  const fnJs = transportSource.slice(start, end)
    .replace('export function cleanSayDuplication(play: string): string {', 'function cleanSayDuplication(play) {')
    .replace('export function capitalizeTitle(title: string): string {', 'function capitalizeTitle(title) {');

  return new Function(`${fnJs}\nreturn { cleanSayDuplication, capitalizeTitle };`)();
}

test('cleanSayDuplication returns empty string for non-string or blank inputs', () => {
  const { cleanSayDuplication } = extractTextHelpers();
  for (const bad of [null, undefined, 42, {}, [], true, '', '   ', '\t\n']) {
    assert.equal(cleanSayDuplication(bad), '');
  }
});

test('cleanSayDuplication strips duplicate say prefixes and preserves valid copy', () => {
  const { cleanSayDuplication } = extractTextHelpers();
  assert.equal(
    cleanSayDuplication('Tap gently and say, Say: "Your turn!"'),
    'Tap gently Say: "Your turn!"'
  );
  assert.equal(
    cleanSayDuplication('Say:   Say: "Peekaboo!"'),
    'Say: "Peekaboo!"'
  );
  assert.equal(
    cleanSayDuplication('  Roll the soft ball together.  '),
    'Roll the soft ball together.'
  );
});

test('capitalizeTitle returns empty string for non-string or blank inputs', () => {
  const { capitalizeTitle } = extractTextHelpers();
  for (const bad of [null, undefined, 42, {}, [], true, '', '   ', '\t\n']) {
    assert.equal(capitalizeTitle(bad), '');
  }
});

test('capitalizeTitle uppercases first ASCII letter after whitespace or emoji', () => {
  const { capitalizeTitle } = extractTextHelpers();
  assert.equal(capitalizeTitle('  quiet soup stir'), 'Quiet soup stir');
  assert.equal(capitalizeTitle('🦖 stomp and freeze'), '🦖 Stomp and freeze');
  assert.equal(capitalizeTitle('Soft Echo'), 'Soft Echo');
  assert.equal(capitalizeTitle('123'), '123');
});
