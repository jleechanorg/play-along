import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractVoiceButton() {
  const fnIdx = source.indexOf('function VoiceButton(');
  assert.ok(fnIdx >= 0, 'VoiceButton component must exist');
  const start = source.indexOf('<Pressable', fnIdx);
  const end = source.indexOf('</Pressable>', start);
  assert.ok(start >= 0 && end > start, 'VoiceButton Pressable must be balanced');
  return source.slice(start, end);
}

test('VoiceButton exposes button role, listening-aware accessibilityLabel, disabled prop, and accessibilityState', () => {
  const control = extractVoiceButton();
  assert.match(control, /accessibilityRole="button"/, 'VoiceButton must have button role');

  const label = control.match(/accessibilityLabel=\{([^{}]+)\}/);
  assert.ok(label, 'VoiceButton must expose a dynamic accessibilityLabel');
  const getLabel = new Function('listening', `return (${label[1]});`);
  assert.equal(getLabel(false), 'Dictate with voice');
  assert.equal(getLabel(true), 'Listening for voice input');

  const disabled = control.match(/\bdisabled=\{([^{}]+)\}/);
  assert.ok(disabled, 'VoiceButton must expose a disabled prop while listening');
  const isDisabled = new Function('listening', `return (${disabled[1]});`);
  assert.equal(isDisabled(false), false);
  assert.equal(isDisabled(true), true);

  const state = control.match(/accessibilityState=\{\s*(\{[^{}]+\})\s*\}/);
  assert.ok(state, 'VoiceButton must expose explicit accessibilityState');
  const getState = new Function('listening', `return (${state[1]});`);
  assert.deepEqual(getState(false), { busy: false, disabled: false });
  assert.deepEqual(getState(true), { busy: true, disabled: true });
});
