import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractEnterChildMode() {
  const start = stateSource.indexOf('export function enterChildMode(');
  const end = stateSource.indexOf('\nexport function childTap(');
  assert.ok(start >= 0 && end > start, 'enterChildMode() must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function enterChildMode(interest?: string, currentGame?: string): ChildState {', 'function enterChildMode(interest, currentGame) {');
  return new Function('storyText', `${js}\nreturn enterChildMode;`);
}

test('enterChildMode guards currentGame against non-string and blank values', () => {
  const makeEnterChildMode = extractEnterChildMode();
  const enterChildMode = makeEnterChildMode(({ intake }) => `Story about ${intake?.interest ?? 'play'}`);

  for (const bad of [undefined, null, '', '   ', 42, true, {}, []]) {
    const res = enterChildMode('dinosaurs', bad);
    assert.deepEqual(res, {
      on: true,
      storyVariant: 0,
      againVariant: 0,
      story: 'Story about dinosaurs',
    }, `expected story fallback for currentGame=${JSON.stringify(bad)}`);
  }

  assert.deepEqual(enterChildMode('dinosaurs', '  Quiet Dino Nest  '), {
    on: true,
    storyVariant: 0,
    againVariant: 0,
    story: 'Quiet Dino Nest',
  });
});
