import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractPressableBySnippet(snippet) {
  const idx = source.indexOf(snippet);
  assert.ok(idx >= 0, `Pressable snippet "${snippet}" must exist in App.tsx`);
  const start = source.lastIndexOf('<Pressable', idx);
  assert.ok(start >= 0, `<Pressable start not found for "${snippet}"`);
  const end = source.indexOf('</Pressable>', idx);
  assert.ok(end > idx, `</Pressable> end not found for "${snippet}"`);
  return source.slice(start, end + '</Pressable>'.length);
}

test('child mode tap and Grown-up view Pressables expose accessibilityRole and accessibilityLabel', () => {
  const tapPressable = extractPressableBySnippet('setChild(c => childTap(c, t.prompt, session.current.interest))');
  assert.match(tapPressable, /accessibilityRole="button"/, 'CHILD_TAPS Pressable must declare accessibilityRole="button"');
  assert.match(tapPressable, /accessibilityLabel=\{t\.label\}/, 'CHILD_TAPS Pressable must declare accessibilityLabel={t.label}');

  const exitPressable = extractPressableBySnippet('setChild(exitChildMode)');
  assert.match(exitPressable, /accessibilityRole="button"/, 'Grown-up view Pressable must declare accessibilityRole="button"');
  assert.match(exitPressable, /accessibilityLabel="Grown-up view"/, 'Grown-up view Pressable must declare accessibilityLabel="Grown-up view"');
});
