import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const start = source.indexOf('SUGGESTIONS.map');
const end = source.indexOf('</ThreadPrimitive.Suggestion>', start);
const chip = start >= 0 && end > start ? source.slice(start, end) : '';

test('starter suggestion chips expose button role, label, and disabled state matching their control', () => {
  assert.ok(chip, 'starter suggestion chip must exist');
  assert.match(chip, /accessibilityRole="button"/);
  assert.match(chip, /accessibilityLabel=\{s\}/);
  const state = chip.match(/accessibilityState=\{(\{[^{}]+\})\}/);
  const enabled = chip.match(/disabled=\{([^{}]+)\}/);
  assert.ok(state && enabled, 'accessible state and disabled prop must be explicit');
  const args = ['props', 'pendingReview'];
  const accessibleState = new Function(...args, 'return (' + state[1] + ')');
  const disabledProp = new Function(...args, 'return (' + enabled[1] + ')');
  for (const nativeReset of ['idle', 'working', 'failed']) {
    for (const pendingReview of [false, true]) {
      const inputs = [{ nativeReset }, pendingReview];
      assert.deepEqual(accessibleState(...inputs), {
        disabled: disabledProp(...inputs),
      });
    }
  }
  assert.match(chip, /<Text[^>]*>\{s\}<\/Text>/);
});
