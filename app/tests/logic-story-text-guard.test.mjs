import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const logicSource = readFileSync(new URL('../src/logic.ts', import.meta.url), 'utf8');

function extractStoryText() {
  const start = logicSource.indexOf('export function storyText(');
  const end = logicSource.indexOf('\n\nexport function emergencySignal(', start);
  assert.ok(start >= 0 && end > start, 'storyText() must exist in logic.ts');

  const fnJs = logicSource.slice(start, end)
    .replace(
      'export function storyText(state: LogicState, variant: number = state?.storyVariant || 0): string{',
      'function storyText(state, variant = state?.storyVariant || 0){'
    );

  const interestItems = (interest) => [interest || 'friend'];
  const singularLead = (s) => s;
  return new Function('interestItems', 'singularLead', `${fnJs}\nreturn storyText;`)(
    interestItems,
    singularLead
  );
}

test('storyText handles null/undefined state without throwing', () => {
  const storyText = extractStoryText();
  for (const badState of [null, undefined, {}]) {
    const out = storyText(badState);
    assert.equal(typeof out, 'string');
    assert.match(out, /Once there was a little friend/);
  }
});

test('storyText falls back to variant 0 for NaN, Infinity, and non-numeric variants', () => {
  const storyText = extractStoryText();
  const base = storyText({ intake: { interest: 'dinos' } }, 0);
  for (const badVariant of [NaN, Infinity, -Infinity, '1', null, {}, []]) {
    assert.equal(storyText({ intake: { interest: 'dinos' } }, badVariant), base);
  }
});

test('storyText rotates deterministically for finite positive, negative, and fractional variants', () => {
  const storyText = extractStoryText();
  const s = { intake: { interest: 'dinosaurs' } };
  assert.match(storyText(s, 0), /^Once there was a little dinosaur/);
  assert.match(storyText(s, 1), /^One sunny morning/);
  assert.match(storyText(s, 2), /^Shhh/);
  assert.match(storyText(s, -1), /^One sunny morning/);
  assert.match(storyText(s, 1.9), /^One sunny morning/);
  assert.match(storyText(s, 3), /^Once there was a little dinosaur/);
});
