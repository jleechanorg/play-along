import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const unicodeSource = readFileSync(new URL('../src/unicode.ts', import.meta.url), 'utf8');
const transportSource = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');

function extractBuildAsk() {
  const uniStart = unicodeSource.indexOf('export function clipUnicodeUnits(');
  assert.ok(uniStart >= 0, 'clipUnicodeUnits helper must exist in unicode.ts');
  const uniJs = unicodeSource.slice(uniStart)
    .replace('export function clipUnicodeUnits(text: string, maxUnits: number): string', 'function clipUnicodeUnits(text, maxUnits)')
    .replace('scalar.codePointAt(0)!', 'scalar.codePointAt(0)');

  const start = transportSource.indexOf('export const QUICK_REPLIES =');
  const end = transportSource.indexOf('\nexport interface Answer');
  assert.ok(start >= 0 && end > start, 'buildAsk helpers must exist in transport.ts');
  const js = transportSource.slice(start, end)
    .replace(/export const /g, 'const ')
    .replace(/export type [^;]+;/g, '')
    .replace(/export function /g, 'function ')
    .replace(/\] as const;/g, '];')
    .replace(/id: unknown\): id is string/g, 'id)')
    .replace(/m\?: Msg\): readonly MsgPart\[\]/g, 'm)')
    .replace(/m\?: Msg\): string/g, 'm)')
    .replace(/messages\?: readonly Msg\[\]\): string\[\]/g, 'messages)')
    .replace(/message: Msg \| undefined\): Outcome \| undefined/g, 'message)')
    .replace(/text: string\): string/g, 'text)')
    .replace(/messages: readonly Msg\[\], s: Session, turnId: string\)/g, 'messages, s, turnId)')
    .replace(/const out: string\[\] = \[\];/g, 'const out = [];')
    .replace(/\(part\.args as Partial<GameCardData> \| undefined\)/g, 'part.args')
    .replace(/scalar\.codePointAt\(0\)!/g, 'scalar.codePointAt(0)')
    .replace(/let budget = 1100; const history: \{ role: string; text: string \}\[\] = \[\];/g, 'let budget = 1100; const history = [];')
    .replace(/const kept: Msg\[\] = \[\];/g, 'const kept = [];');

  const stubs = `
    const localTurnSignal = (t) => t.includes('[LOCAL]');
    const sensitiveReplySignal = (t) => t.includes('[SENSITIVE]');
  `;
  return new Function(`${uniJs}\n${stubs}\n${js}\nreturn { buildAsk };`)();
}

test('buildAsk guards against non-array messages and null/undefined entries', () => {
  const { buildAsk } = extractBuildAsk();
  const session = { ageMonths: 24, track: 'memory', rung: 2 };

  for (const bad of [undefined, null, 'bad', {}]) {
    const ask = buildAsk(bad, session, 't1');
    assert.equal(ask.turn_id, 't1');
    assert.equal(ask.message, '');
    assert.deepEqual(ask.history, []);
    assert.deepEqual(ask.previous_cards, []);
  }

  const ask = buildAsk(
    [
      null,
      undefined,
      { role: 'user', content: '[LOCAL] private note' },
      { role: 'assistant', content: '[SENSITIVE] private reply' },
      null,
      { role: 'user', content: 'Let us play!' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Try this game.' },
          { type: 'tool-call', toolName: 'game_card', args: { title: 'Peekaboo Cup' } },
        ],
      },
      undefined,
      { role: 'user', content: 'Another game?' },
    ],
    session,
    't2',
  );

  assert.equal(ask.message, 'Another game?');
  assert.deepEqual(ask.history, [
    { role: 'user', text: 'Let us play!' },
    { role: 'assistant', text: 'Try this game.' },
  ]);
  assert.deepEqual(ask.previous_cards, ['Peekaboo Cup']);
});
