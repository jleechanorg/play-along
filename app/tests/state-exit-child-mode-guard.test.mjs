import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractExitChildMode() {
  const start = stateSource.indexOf('export function exitChildMode(');
  const end = stateSource.indexOf('\nexport function sessionProgress(', start);
  assert.ok(start >= 0 && end > start, 'exitChildMode must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function exitChildMode(c: ChildState): ChildState {', 'function exitChildMode(c) {');
  return new Function(`${js}\nreturn exitChildMode;`)();
}

test('exitChildMode returns clean default state for nullish, primitive, and array inputs', () => {
  const exitChildMode = extractExitChildMode();
  for (const bad of [null, undefined, 'abc', 42, true, ['x', 'y']]) {
    assert.deepEqual(exitChildMode(bad), { on: false, story: '', storyVariant: 0, againVariant: 0 });
  }
});

test('exitChildMode preserves variant counters and clears on/story for valid state', () => {
  const exitChildMode = extractExitChildMode();
  const state = { on: true, story: 'Once upon a time', storyVariant: 3, againVariant: 2 };
  const out = exitChildMode(state);
  assert.deepEqual(out, { on: false, story: '', storyVariant: 3, againVariant: 2 });
  assert.notEqual(out, state);
});
