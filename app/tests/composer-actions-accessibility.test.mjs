import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractPrimitive(tag) {
  const openTag = `<${tag}`;
  const closeTag = `</${tag}>`;
  const start = source.indexOf(openTag);
  assert.ok(start >= 0, `${tag} must exist in App.tsx`);
  const end = source.indexOf(closeTag, start);
  assert.ok(end > start, `${tag} must be balanced`);
  return source.slice(start, end);
}

test('ComposerPrimitive.Cancel exposes button role, label, and running-aware accessibilityState without overriding hook disabled', () => {
  const control = extractPrimitive('ComposerPrimitive.Cancel');
  assert.match(control, /accessibilityRole="button"/, 'Cancel must have button role');
  assert.match(control, /accessibilityLabel="Stop response"/, 'Cancel must have a descriptive accessibilityLabel');
  assert.doesNotMatch(control, /\bdisabled=/, 'Cancel must preserve hook-managed disabled state');

  const state = control.match(/accessibilityState=\{\s*(\{[^{}]+\})\s*\}/);
  assert.ok(state, 'Cancel must expose explicit accessibilityState');
  const getState = new Function('isRunning', `return (${state[1]});`);
  assert.deepEqual(getState(true), { busy: true, disabled: false });
  assert.deepEqual(getState(false), { busy: false, disabled: true });
});

test('ComposerPrimitive.Send exposes button role, label, and running-aware accessibilityState without overriding hook disabled', () => {
  const control = extractPrimitive('ComposerPrimitive.Send');
  assert.match(control, /accessibilityRole="button"/, 'Send must have button role');
  assert.match(control, /accessibilityLabel="Send message"/, 'Send must have a descriptive accessibilityLabel');
  assert.doesNotMatch(control, /\bdisabled=/, 'Send must preserve hook-managed disabled state');

  const state = control.match(/accessibilityState=\{\s*(\{[^{}]+\})\s*\}/);
  assert.ok(state, 'Send must expose explicit accessibilityState');
  const getState = new Function('isRunning', `return (${state[1]});`);
  assert.deepEqual(getState(false), { disabled: false });
  assert.deepEqual(getState(true), { disabled: true });
});
