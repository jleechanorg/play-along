import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('empty-state title exposes header accessibility role', () => {
  assert.match(
    source,
    /<Text accessibilityRole="header"[^>]*style=\{\[styles\.emptyTitle[^\]]*\]\}>PlayAlong<\/Text>/,
  );
});
