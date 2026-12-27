import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractButton(handler) {
  const marker = `onPress={${handler}}`;
  const idx = source.indexOf(marker);
  assert.ok(idx >= 0, `control with ${marker} must exist`);
  const start = source.lastIndexOf('<Pressable', idx);
  const end = source.indexOf('</Pressable>', idx);
  assert.ok(start >= 0 && end > start, `Pressable for ${handler} must be balanced`);
  return source.slice(start, end);
}

function assertDisabledMatchesA11y(control, name) {
  assert.match(control, /accessibilityRole="button"/, `${name} must have button role`);
  const state = control.match(/accessibilityState=\{\s*(\{[^{}]+\})\s*\}/);
  const disabled = control.match(/disabled=\{([^{}]+)\}/);
  assert.ok(state && disabled, `${name} must expose explicit accessibilityState and disabled prop`);
  const accessibleState = new Function('pendingReview', 'props', `return (${state[1]});`);
  const disabledProp = new Function('pendingReview', 'props', `return (${disabled[1]});`);
  for (const pendingReview of [false, true]) {
    for (const nativeReset of ['idle', 'working', 'failed']) {
      const inputs = [pendingReview, { nativeReset }];
      assert.deepEqual(
        accessibleState(...inputs),
        { disabled: disabledProp(...inputs) },
        `${name} accessibilityState.disabled must match disabled for pendingReview=${pendingReview}, nativeReset=${nativeReset}`,
      );
    }
  }
}

test('Share button exposes accessibility label and disabled state matching its visible control', () => {
  const control = extractButton('props.onShare');
  assert.match(control, /accessibilityLabel="Share this round"/);
  assertDisabledMatchesA11y(control, 'Share');
});

test('Child mode button exposes accessibility label and disabled state matching its visible control', () => {
  const control = extractButton('props.onChild');
  assert.match(control, /accessibilityLabel="Child mode"/);
  assertDisabledMatchesA11y(control, 'Child mode');
});
