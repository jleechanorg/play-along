import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const unicodeSource = readFileSync(new URL('../src/unicode.ts', import.meta.url), 'utf8');
const transportSource = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');

function extractHelpers() {
  const uniStart = unicodeSource.indexOf('export function clipUnicodeUnits(');
  assert.ok(uniStart >= 0, 'clipUnicodeUnits helper must exist in unicode.ts');
  const uniJs = unicodeSource.slice(uniStart)
    .replace('export function clipUnicodeUnits(text: string, maxUnits: number): string', 'function clipUnicodeUnits(text, maxUnits)')
    .replace('scalar.codePointAt(0)!', 'scalar.codePointAt(0)');

  const start = transportSource.indexOf('export function msgParts(');
  const end = transportSource.indexOf('\nexport function outcomeOf(');
  assert.ok(start >= 0 && end > start, 'msgParts/previousCards helpers must exist in transport.ts');
  const js = transportSource.slice(start, end)
    .replace(/export function /g, 'function ')
    .replace(/m\?: Msg\): readonly MsgPart\[\]/g, 'm)')
    .replace(/m\?: Msg\): string/g, 'm)')
    .replace(/messages\?: readonly Msg\[\]\): string\[\]/g, 'messages)')
    .replace(/const out: string\[\] = \[\];/g, 'const out = [];')
    .replace(/\(part\.args as Partial<GameCardData> \| undefined\)/g, 'part.args');

  return new Function(`${uniJs}\n${js}\nreturn { previousCards };`)();
}

test('previousCards guards against non-array messages and malformed parts', () => {
  const { previousCards } = extractHelpers();

  assert.deepEqual(previousCards(undefined), []);
  assert.deepEqual(previousCards(null), []);
  assert.deepEqual(previousCards('bad'), []);

  const longTitle = 'A'.repeat(95);
  assert.deepEqual(
    previousCards([
      null,
      undefined,
      {
        role: 'assistant',
        content: [
          null,
          undefined,
          { type: 'tool-call', toolName: 'other_tool', args: { title: 'Ignored' } },
          { type: 'tool-call', toolName: 'game_card' },
          { type: 'tool-call', toolName: 'game_card', args: { title: 42 } },
          { type: 'tool-call', toolName: 'game_card', args: { title: '   ' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: '  Card 1  ' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Card 2' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Card 3' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Card 4' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Card 5' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Card 6' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: longTitle } },
        ],
      },
    ]),
    ['Card 2', 'Card 3', 'Card 4', 'Card 5', 'Card 6', 'A'.repeat(85)],
  );
});
