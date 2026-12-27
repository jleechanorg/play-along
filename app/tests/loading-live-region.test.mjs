import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('PlaySession loading text exposes polite accessibilityLiveRegion while hydrating', () => {
  assert.match(
    source,
    /if\s*\(!ready\)\s*return\s*\(<SafeAreaView[^>]*><Text\s+accessibilityLiveRegion="polite">PlayAlong…<\/Text><\/SafeAreaView>\);/,
  );
});
