import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractChildTap() {
  const start = stateSource.indexOf('export function childTap(');
  const end = stateSource.indexOf('\nexport function exitChildMode(', start);
  assert.ok(start >= 0 && end > start, 'childTap must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function childTap(c: ChildState, prompt: string, interest?: string): ChildState {', 'function childTap(c, prompt, interest) {');
  return new Function('storyText', `${js}\nreturn childTap;`);
}

test('childTap returns nullish, non-object, and inactive states unchanged without throwing', () => {
  const childTap = extractChildTap()(() => 'story');
  assert.equal(childTap(null, 'again'), null);
  assert.equal(childTap(undefined, 'story'), undefined);
  assert.equal(childTap('bad', 'again'), 'bad');
  const off = { on: false, story: 'kept', storyVariant: 0, againVariant: 0 };
  assert.equal(childTap(off, 'story'), off);
});

test('childTap normalizes missing, NaN, and negative variant counters', () => {
  const childTap = extractChildTap()(({ intake }, v) => `${intake?.interest ?? 'play'}:${v}`);
  const missingAgain = childTap({ on: true, story: '' }, 'again');
  assert.equal(missingAgain.againVariant, 1);
  assert.equal(typeof missingAgain.story, 'string');
  assert.ok(missingAgain.story.startsWith('Again!'));

  const nanAgain = childTap({ on: true, story: '', againVariant: Number.NaN, storyVariant: 0 }, 'again');
  assert.equal(nanAgain.againVariant, 1);
  assert.ok(nanAgain.story.startsWith('Again!'));

  const negStory = childTap({ on: true, story: '', storyVariant: -3, againVariant: 0 }, 'Story please', 'trains');
  assert.equal(negStory.storyVariant, 1);
  assert.equal(negStory.story, 'trains:1');
});

test('childTap handles non-string prompts safely and preserves valid flows', () => {
  const childTap = extractChildTap()(({ intake }, v) => `${intake?.interest ?? 'play'}:${v}`);
  const nonStr = childTap({ on: true, story: '', storyVariant: 0, againVariant: 0 }, 42);
  assert.equal(nonStr.againVariant, 1);
  assert.ok(nonStr.story.startsWith('Again!'));

  const done = childTap({ on: true, story: 'hi', storyVariant: 1, againVariant: 2 }, 'All done.');
  assert.equal(done.story, 'All done. Bye-bye! 👋');
});
