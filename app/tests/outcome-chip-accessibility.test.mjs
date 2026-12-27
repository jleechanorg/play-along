import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const start = source.indexOf('QUICK_REPLIES.map');
const end = source.indexOf('</ThreadPrimitive.Suggestion>', start);
const chip = start >= 0 && end > start ? source.slice(start, end) : '';

test('outcome chips expose selected and disabled states matching their visible controls', () => {
  assert.ok(chip, 'outcome chip must exist');
  assert.match(chip, /accessibilityRole="button"/);
  assert.match(chip, /accessibilityLabel=\{label\}/);
  const state = chip.match(/accessibilityState=\{(\{[^{}]+\})\}/);
  const enabled = chip.match(/disabled=\{([^{}]+)\}/);
  assert.ok(state && enabled, 'accessible state and disabled prop must be explicit');
  const args = ['isRunning', 'props', 'pendingReview', 'picked', 'label'];
  const accessibleState = new Function(...args, 'return (' + state[1] + ')');
  const disabledProp = new Function(...args, 'return (' + enabled[1] + ')');
  const label = 'With help';
  for (const isRunning of [false, true]) {
    for (const nativeReset of ['idle', 'working']) {
      for (const pendingReview of [false, true]) {
        for (const picked of [null, label, 'Not yet']) {
          const inputs = [isRunning, {nativeReset}, pendingReview, picked, label];
          assert.deepEqual(accessibleState(...inputs), {
            selected: picked === label,
            disabled: disabledProp(...inputs),
          });
        }
      }
    }
  }
  assert.match(chip, /picked === label \? `✓ \$\{label\}` : label/);
});
