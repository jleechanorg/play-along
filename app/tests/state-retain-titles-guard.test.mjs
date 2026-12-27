import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractRetainConversationTitles() {
  const start = stateSource.indexOf('export function retainConversationTitles(');
  const end = stateSource.indexOf('\nexport function saveNativeConversation(');
  assert.ok(start >= 0 && end > start, 'retainConversationTitles() must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace(
      'export function retainConversationTitles(previous: readonly Row[], rows: readonly Row[]): Row[] {',
      'function retainConversationTitles(previous, rows) {'
    );
  return new Function(`${js}\nreturn retainConversationTitles;`)();
}

test('retainConversationTitles guards against non-array inputs', () => {
  const retainConversationTitles = extractRetainConversationTitles();
  const sampleRows = [{ role: 'assistant', text: 'Play peekaboo!' }];

  for (const badRows of [undefined, null, 'nope', 42, {}]) {
    assert.deepEqual(
      retainConversationTitles([], badRows),
      [],
      `expected [] for rows=${JSON.stringify(badRows)}`
    );
  }

  for (const badPrev of [undefined, null, 'nope', 42, {}]) {
    assert.deepEqual(
      retainConversationTitles(badPrev, sampleRows),
      sampleRows,
      `expected rows unchanged for previous=${JSON.stringify(badPrev)}`
    );
  }
});

test('retainConversationTitles guards against null/non-object entries and preserves matching titles', () => {
  const retainConversationTitles = extractRetainConversationTitles();
  const previous = [
    null,
    { role: 'assistant', text: 'Stack cups', gameTitle: 'Cup Tower' },
    { role: 'assistant', text: 'Roll ball', gameTitle: 'Ball Roll' },
    'bad-old-entry',
  ];
  const rows = [
    { role: 'user', text: 'Hi' },
    { role: 'assistant', text: 'Stack cups' },
    null,
    { role: 'assistant', text: 'Tap drum' },
  ];

  assert.deepEqual(retainConversationTitles(previous, rows), [
    { role: 'user', text: 'Hi' },
    { role: 'assistant', text: 'Stack cups', gameTitle: 'Cup Tower' },
    null,
    { role: 'assistant', text: 'Tap drum' },
  ]);

  // Existing title on row takes precedence over previous title.
  const keepOwnTitle = retainConversationTitles(
    [{ role: 'assistant', text: 'Stack cups', gameTitle: 'Old Title' }],
    [{ role: 'assistant', text: 'Stack cups', gameTitle: 'New Title' }]
  );
  assert.deepEqual(keepOwnTitle, [{ role: 'assistant', text: 'Stack cups', gameTitle: 'New Title' }]);
});
