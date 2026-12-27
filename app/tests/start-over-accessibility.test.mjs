import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const start = source.indexOf('{turns > 0 || props.nativeReset !== \'idle\' ? (');
const end = source.indexOf('</Pressable>', start);
const control = start >= 0 && end > start ? source.slice(start, end) : '';

test('Start over button exposes dynamic accessibility label and disabled state matching its visible control', () => {
  assert.ok(control, 'Start over button must exist');
  assert.match(control, /accessibilityRole="button"/);
  const labelExpr = source.match(/^  const startOverLabel = (.*);$/m);
  assert.ok(labelExpr, 'startOverLabel must be derived once and reused for accessibilityLabel and visible text');
  assert.match(control, /accessibilityLabel=\{startOverLabel\}/);
  assert.match(control, /<Text[^>]*>\{startOverLabel\}<\/Text>/);

  const labelFn = new Function('props', 'return (' + labelExpr[1] + ')');
  assert.equal(labelFn({ nativeReset: 'idle', resetArmedAt: null }), 'Start over');
  assert.equal(labelFn({ nativeReset: 'idle', resetArmedAt: 12345 }), 'Tap again to start over — clears age, interests, and this chat');
  assert.equal(labelFn({ nativeReset: 'working', resetArmedAt: null }), 'Clearing saved play…');
  assert.equal(labelFn({ nativeReset: 'failed', resetArmedAt: null }), 'Retry start over');

  const state = control.match(/accessibilityState=\{(\{[^{}]+\})\}/);
  const enabled = control.match(/disabled=\{([^{}]+)\}/);
  assert.ok(state && enabled, 'accessible state and disabled prop must be explicit');
  const args = ['isRunning', 'props', 'pendingReview'];
  const accessibleState = new Function(...args, 'return (' + state[1] + ')');
  const disabledProp = new Function(...args, 'return (' + enabled[1] + ')');
  for (const isRunning of [false, true]) {
    for (const nativeReset of ['idle', 'working', 'failed']) {
      for (const pendingReview of [false, true]) {
        const inputs = [isRunning, { nativeReset }, pendingReview];
        assert.deepEqual(accessibleState(...inputs), {
          disabled: disabledProp(...inputs),
        });
      }
    }
  }
});
