import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('child mode story text exposes polite accessibilityLiveRegion for tap updates', () => {
  assert.match(
    source,
    /<Text\s+accessibilityLiveRegion="polite"[^>]*>\{child\.story\}<\/Text>/,
  );
});
