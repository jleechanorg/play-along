import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const source = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');

function extractHelpers() {
  const start = source.indexOf('export function msgParts(');
  const end = source.indexOf('\nexport function previousCards(');
  assert.ok(start >= 0 && end > start, 'msgParts/msgText helpers must exist in transport.ts');
  const js = source.slice(start, end)
    .replace(/export function /g, 'function ')
    .replace(/m\?: Msg\): readonly MsgPart\[\]/g, 'm)')
    .replace(/m\?: Msg\): string/g, 'm)');
  return new Function(`${js}\nreturn { msgParts, msgText };`)();
}

test('msgParts and msgText guard against undefined messages and malformed parts', () => {
  const { msgParts, msgText } = extractHelpers();

  assert.deepEqual(msgParts(undefined), []);
  assert.deepEqual(msgParts(null), []);
  assert.deepEqual(msgParts({ role: 'user', parts: 'bad' }), []);
  assert.deepEqual(msgParts({ role: 'user', content: [{ type: 'text', text: 'hi' }] }), [
    { type: 'text', text: 'hi' },
  ]);

  assert.equal(msgText(undefined), '');
  assert.equal(msgText(null), '');
  assert.equal(msgText({ role: 'user', content: 'hello' }), 'hello');
  assert.equal(
    msgText({
      role: 'user',
      content: [
        null,
        { type: 'tool-call', toolName: 'game_card' },
        { type: 'text', text: 42 },
        { type: 'text', text: 'ready' },
      ],
    }),
    'ready',
  );
});
