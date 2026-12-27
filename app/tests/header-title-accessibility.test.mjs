import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

test('ChatScreen header progress title exposes header accessibility role', () => {
  const headerIdx = source.indexOf('<View style={styles.header}>');
  assert.ok(headerIdx >= 0, 'ChatScreen header view must exist');
  const endIdx = source.indexOf('</View>', headerIdx);
  assert.ok(endIdx > headerIdx, 'ChatScreen header view must be balanced');
  const header = source.slice(headerIdx, endIdx);
  assert.match(
    header,
    /<Text\s+[^>]*accessibilityRole="header"[^>]*style=\{\[styles\.progress[^\]]*\]\}/,
  );
});
