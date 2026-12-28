import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const transportSource = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractHelpers() {
  const tStart = transportSource.indexOf('export function msgParts(');
  const tEnd = transportSource.indexOf('\nexport function msgText(');
  assert.ok(tStart >= 0 && tEnd > tStart, 'msgParts helper must exist in transport.ts');
  const msgPartsJs = transportSource.slice(tStart, tEnd)
    .replace('export function msgParts(m?: Msg): readonly MsgPart[]', 'function msgParts(m)');

  const aStart = adapterSource.indexOf('export function previousCardTitles(');
  const aEnd = adapterSource.indexOf('\nconst MECHANIC_GROUPS:');
  assert.ok(aStart >= 0 && aEnd > aStart, 'previousCardTitles helper must exist in assistantAdapter.ts');
  const prevJs = adapterSource.slice(aStart, aEnd)
    .replace('export function previousCardTitles(messages?: readonly Msg[]): string[]', 'function previousCardTitles(messages)')
    .replace('const out: string[] = [];', 'const out = [];')
    .replace('(p.args as Partial<GameCardData> | undefined)', 'p.args');

  return new Function(`${msgPartsJs}\n${prevJs}\nreturn { previousCardTitles };`)();
}

test('previousCardTitles guards against non-array messages and malformed parts', () => {
  const { previousCardTitles } = extractHelpers();

  assert.deepEqual(previousCardTitles(undefined), []);
  assert.deepEqual(previousCardTitles(null), []);
  assert.deepEqual(previousCardTitles('bad'), []);

  assert.deepEqual(
    previousCardTitles([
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
          { type: 'tool-call', toolName: 'game_card', args: { title: null } },
          { type: 'tool-call', toolName: 'game_card', args: { title: { nested: true } } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'First Card' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Second Card' } },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Third Card' } },
        ],
      },
      {
        role: 'assistant',
        parts: [
          null,
          undefined,
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Fourth Card' } },
        ],
      },
    ]),
    ['First Card', 'Second Card', 'Third Card', 'Fourth Card'],
  );
});
