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

test('native and web fallback/recovery Pressables expose accessibilityRole and accessibilityLabel', () => {
  const nativeRetry = extractPressableBySnippet('setResult(undefined); setAttempt(n => n + 1)');
  assert.match(nativeRetry, /accessibilityRole="button"/);
  assert.match(nativeRetry, /accessibilityLabel="Retry"/);

  const webRetry = extractPressableBySnippet('if (current()) void cloudRef.current?.retry()');
  assert.match(webRetry, /accessibilityRole="button"/);
  assert.match(webRetry, /accessibilityLabel="Retry"/);

  const keepRecovery = extractPressableBySnippet('void cloudRef.current?.abandonEraseIntent(view.generation,token)');
  assert.match(keepRecovery, /accessibilityRole="button"/);
  assert.match(keepRecovery, /accessibilityLabel="Keep recovery and reload"/);

  const eraseProgress = extractPressableBySnippet('void cloudRef.current?.eraseProgress(view.generation)');
  assert.match(eraseProgress, /accessibilityRole="button"/);
  assert.match(eraseProgress, /accessibilityLabel="Erase saved play and local recovery"/);

  const eraseGuest = extractPressableBySnippet('void cloudRef.current?.eraseGuestProgress(view.generation)');
  assert.match(eraseGuest, /accessibilityRole="button"/);
  assert.match(eraseGuest, /accessibilityLabel="Erase guest saved play"/);

  const signOut = extractPressableBySnippet('if (current()) void cloudRef.current?.signOut()');
  assert.match(signOut, /accessibilityRole="button"/);
  assert.match(signOut, /accessibilityLabel="Sign out"/);
});
