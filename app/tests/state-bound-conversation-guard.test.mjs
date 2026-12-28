import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractBoundConversation({
  localTurnSignal = () => false,
  sensitiveReplySignal = () => false,
} = {}) {
  const fnStart = stateSource.indexOf('export function boundConversation(');
  const fnEnd = stateSource.indexOf('\n// Child mode', fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart, 'boundConversation must exist in state.ts');

  const fnJs = stateSource.slice(fnStart, fnEnd)
    .replace(
      'export function boundConversation(rows: readonly Row[], maxRows = 40, maxBytes = 79000): Row[] {',
      'function boundConversation(rows, maxRows = 40, maxBytes = 79000) {'
    )
    .replace('const kept: Row[] = [];', 'const kept = [];');

  const clipUnicodeUnits = (text, max) => String(text).slice(0, max);
  const clean = (v, max) => (typeof v === 'string' ? clipUnicodeUnits(v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), max) || undefined : undefined);

  return new Function(
    'clipUnicodeUnits',
    'clean',
    'localTurnSignal',
    'sensitiveReplySignal',
    `${fnJs}\nreturn boundConversation;`
  )(clipUnicodeUnits, clean, localTurnSignal, sensitiveReplySignal);
}

test('boundConversation returns [] for zero, negative, and non-finite maxRows', () => {
  const boundConversation = extractBoundConversation();
  const rows = [
    { role: 'user', text: 'hello' },
    { role: 'assistant', text: 'hi there' },
    { role: 'user', text: 'let us play blocks' },
  ];
  for (const badMax of [0, -1, -40, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(boundConversation(rows, badMax), []);
  }
});

test('boundConversation floors positive finite maxRows and keeps latest valid rows', () => {
  const boundConversation = extractBoundConversation();
  const rows = [
    { role: 'user', text: 'one' },
    { role: 'assistant', text: 'two' },
    { role: 'user', text: 'three' },
    { role: 'assistant', text: 'four' },
  ];
  assert.deepEqual(boundConversation(rows, 2), [
    { role: 'user', text: 'three' },
    { role: 'assistant', text: 'four' },
  ]);
  assert.deepEqual(boundConversation(rows, 1.9), [
    { role: 'assistant', text: 'four' },
  ]);
});

test('boundConversation guards non-array rows and non-string assistant text on sensitive checks', () => {
  let calledWith;
  const boundConversation = extractBoundConversation({
    sensitiveReplySignal: (text) => {
      calledWith = text;
      return text.includes('sensitive');
    },
  });
  for (const badRows of [null, undefined, {}, 'hello', 42]) {
    assert.deepEqual(boundConversation(badRows), []);
  }
  const rows = [
    { role: 'user', text: 'hello' },
    { role: 'assistant', text: 123 },
    { role: 'user', text: 'normal turn' },
    { role: 'assistant', text: 'sensitive reply' },
    { role: 'user', text: 'final turn' },
    null,
    undefined,
  ];
  assert.deepEqual(boundConversation(rows), [
    { role: 'user', text: 'hello' },
    { role: 'user', text: 'final turn' },
  ]);
  assert.equal(calledWith, 'sensitive reply');
});
