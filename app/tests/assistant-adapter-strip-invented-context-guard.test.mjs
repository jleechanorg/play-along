import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractStripInventedContext() {
  const start = adapterSource.indexOf('export function stripInventedContext(');
  const end = adapterSource.indexOf('\n\n\n/** Strip invented context', start);
  assert.ok(start >= 0 && end > start, 'stripInventedContext must exist in assistantAdapter.ts');

  const fnJs = adapterSource.slice(start, end)
    .replace(
      "export function stripInventedContext(reply: string, note: string, constraints?: string, scope: 'reply' | 'card' = 'reply'): string {",
      "function stripInventedContext(reply, note, constraints, scope = 'reply') {"
    )
;

  return new Function(`${fnJs}\nreturn { stripInventedContext };`)();
}

test('stripInventedContext returns empty string for non-string or blank reply inputs', () => {
  const { stripInventedContext } = extractStripInventedContext();
  for (const bad of [null, undefined, 42, {}, [], true, '', '   ']) {
    assert.equal(stripInventedContext(bad, 'baby is sleeping'), '');
  }
});

test('stripInventedContext normalizes non-string note/constraints and invalid scope', () => {
  const { stripInventedContext } = extractStripInventedContext();
  // Unstated claims must still be stripped when note/constraints are non-strings.
  assert.equal(
    stripInventedContext('Since your hands are full, try tapping. Tap softly together.', 12345, { bad: true }),
    'Tap softly together.'
  );
  // Invalid scope defaults safely to 'reply', which strips unstated 'one-handed' claims.
  assert.equal(
    stripInventedContext('Try a one-handed clap. Smile together.', '', undefined, 'invalid'),
    'Smile together.'
  );
  // Explicit 'card' scope keeps 'one-handed' phrasing when not in reply scope.
  assert.equal(
    stripInventedContext('Try a one-handed clap. Smile together.', '', undefined, 'card'),
    'Try a one-handed clap. Smile together.'
  );
});

test('stripInventedContext preserves valid context gating and safety sentences', () => {
  const { stripInventedContext } = extractStripInventedContext();
  assert.equal(
    stripInventedContext('No walking needed. Keep it soft.', 'my hands are full'),
    'No walking needed. Keep it soft.'
  );
  assert.equal(
    stripInventedContext('Hands are full? Call poison control right away. Smile together.', ''),
    'Call poison control right away. Smile together.'
  );
  assert.equal(
    stripInventedContext('You sound exhausted. Try a quick clap.', 'not tired anymore'),
    'Try a quick clap.'
  );
});
