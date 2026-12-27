import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractSelfClosingPrimitive(tag) {
  const openTag = `<${tag}`;
  const start = source.indexOf(openTag);
  assert.ok(start >= 0, `${tag} must exist in App.tsx`);
  const end = source.indexOf('/>', start);
  assert.ok(end > start, `${tag} must be self-closing`);
  return source.slice(start, end + 2);
}

test('ComposerPrimitive.Input exposes accessibilityLabel and accessibilityHint matching submitMode', () => {
  const input = extractSelfClosingPrimitive('ComposerPrimitive.Input');
  assert.match(input, /accessibilityLabel="Message"/, 'Input must have a descriptive accessibilityLabel');
  assert.match(
    input,
    /accessibilityHint="Type a message and press Enter to send"/,
    'Input must expose an accessibilityHint describing Enter-to-send submission',
  );
  assert.match(input, /submitMode="enter"/, 'Input must keep submitMode="enter" consistent with its hint');
  assert.match(input, /placeholder="Type anything…"/, 'Input must preserve its existing placeholder');
});
