import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractPressableByHandler(handler) {
  const marker = `onPress={${handler}}`;
  const idx = source.indexOf(marker);
  assert.ok(idx >= 0, `Pressable with ${marker} must exist in App.tsx`);
  const start = source.lastIndexOf('<Pressable', idx);
  assert.ok(start >= 0, `<Pressable start not found for ${handler}`);
  const end = source.indexOf('</Pressable>', idx);
  assert.ok(end > idx, `</Pressable> end not found for ${handler}`);
  return source.slice(start, end + '</Pressable>'.length);
}

const CLOUD_ACTIONS = [
  ['props.onCloudSignIn', 'Sign in to cloud backup'],
  ['props.onCloudLoad', 'Load saved play from cloud'],
  ['props.onCloudKeepMine', 'Keep local saved play'],
  ['props.onCloudRetry', 'Retry cloud sync'],
  ['props.onCloudDelete', 'Delete saved progress from cloud'],
  ['props.onCloudSignOut', 'Sign out of cloud backup'],
];

test('cloud row action Pressables expose accessibilityRole and descriptive accessibilityLabel', () => {
  for (const [handler, expectedLabel] of CLOUD_ACTIONS) {
    const pressable = extractPressableByHandler(handler);
    assert.match(pressable, /accessibilityRole="button"/, `${handler} must declare accessibilityRole="button"`);
    assert.match(
      pressable,
      new RegExp(`accessibilityLabel="${expectedLabel}"`),
      `${handler} must declare accessibilityLabel="${expectedLabel}"`,
    );
  }
});
