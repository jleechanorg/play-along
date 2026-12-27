import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('renderToolCall fallback text applies dark-mode text style for readable contrast', () => {
  const idx = source.indexOf('renderToolCall=');
  assert.ok(idx >= 0, 'MessagePrimitive.Content renderToolCall must exist');
  const endIdx = source.indexOf('</View>', idx);
  assert.ok(endIdx > idx, 'MessagePrimitive.Content container must be balanced');
  const block = source.slice(idx, endIdx);
  assert.match(
    block,
    /:\s*<Text\s+style=\{dark && styles\.textDark\}>\{part\.toolName\}<\/Text>/,
  );
  assert.match(source, /textDark:\s*\{\s*color:\s*'#fff'\s*\}/);
});
