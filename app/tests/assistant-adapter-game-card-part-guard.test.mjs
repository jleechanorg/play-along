import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractGameCardPart() {
  const start = adapterSource.indexOf('export function gameCardPart(');
  const end = adapterSource.indexOf('\n\nconst normTitle =', start);
  assert.ok(start >= 0 && end > start, 'gameCardPart must exist in assistantAdapter.ts');
  const js = adapterSource.slice(start, end)
    .replace('export function gameCardPart(card: GameCardData, toolCallId: string): ThreadAssistantMessagePart {', 'function gameCardPart(card, toolCallId) {')
    .replace('({} as GameCardData)', '({})')
    .replace(' as ThreadAssistantMessagePart', '');
  return new Function(`${js}\nreturn gameCardPart;`)();
}

test('gameCardPart normalizes nullish, primitive, and array cards to empty object with consistent argsText', () => {
  const gameCardPart = extractGameCardPart();
  for (const bad of [null, undefined, 'abc', 42, true, ['x', 'y']]) {
    const part = gameCardPart(bad, 'tc-1');
    assert.equal(part.type, 'tool-call');
    assert.equal(part.toolName, 'game_card');
    assert.equal(part.toolCallId, 'tc-1');
    assert.deepEqual(part.args, {});
    assert.equal(part.argsText, '{}');
    assert.deepEqual(part.result, {});
  }
});

test('gameCardPart normalizes non-string toolCallId to empty string', () => {
  const gameCardPart = extractGameCardPart();
  for (const badId of [null, undefined, 42, {}, []]) {
    const part = gameCardPart({ title: 'Soft Echo', play: 'Echo.', watch_for: 'Smile.', script: 'Hi!' }, badId);
    assert.equal(part.toolCallId, '');
  }
});

test('gameCardPart preserves valid card fields and keeps args/result as separate copies', () => {
  const gameCardPart = extractGameCardPart();
  const card = { title: 'Soft Echo', play: 'Echo softly.', watch_for: 'A smile.', script: 'Hello!' };
  const part = gameCardPart(card, 'tc-42');
  assert.equal(part.toolCallId, 'tc-42');
  assert.deepEqual(part.args, card);
  assert.deepEqual(part.result, card);
  assert.deepEqual(JSON.parse(part.argsText), card);
  assert.notEqual(part.args, card);
  assert.notEqual(part.result, part.args);
});
