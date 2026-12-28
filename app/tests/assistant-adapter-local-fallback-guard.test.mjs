import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractLocalFallbackAnswer() {
  const start = adapterSource.indexOf('export function localFallbackAnswer(');
  const end = adapterSource.indexOf('\n\nexport function createAssistantChatModel(', start);
  assert.ok(start >= 0 && end > start, 'localFallbackAnswer must exist in assistantAdapter.ts');

  const fnJs = adapterSource.slice(start, end)
    .replace(
      /export function localFallbackAnswer\([\s\S]*?\): Answer \{/,
      'function localFallbackAnswer(session, text, busy = false, prevCountOrOpts = 0) {'
    )
    .replace('({} as Session)', '({})');

  const calls = { localTurn: [], flexibleGame: [], contextAck: [] };
  let localTurnReturn = null;
  const localTurn = (text, opts) => {
    calls.localTurn.push({ text, opts });
    return localTurnReturn;
  };
  const flexibleGame = (opts, text, prevCount) => {
    calls.flexibleGame.push({ opts, text, prevCount });
    return {
      title: 'Soft Echo',
      prompt: 'Echo one gentle sound together.',
      watch: 'Notice a smile or look.',
      script: 'Hello!',
    };
  };
  const contextAck = (text) => {
    calls.contextAck.push(text);
    return text.includes('quiet') ? 'Keeping it quiet. ' : '';
  };

  const fn = new Function(
    'localTurn', 'flexibleGame', 'contextAck',
    `${fnJs}\nreturn { localFallbackAnswer };`
  )(localTurn, flexibleGame, contextAck);

  return {
    localFallbackAnswer: fn.localFallbackAnswer,
    calls,
    setLocalTurnReturn: (v) => { localTurnReturn = v; },
  };
}

test('localFallbackAnswer guards against null and non-object prevCountOrOpts without throwing', () => {
  const { localFallbackAnswer, calls } = extractLocalFallbackAnswer();
  const out = localFallbackAnswer({ interest: 'blocks' }, 'need a game', false, null);
  assert.equal(out.card.title, 'Soft Echo');
  assert.equal(calls.localTurn[0].opts.outcome, undefined);
  assert.equal(calls.localTurn[0].opts.prevTitles, undefined);
  assert.equal(calls.flexibleGame[0].prevCount, 0);
});

test('localFallbackAnswer guards against nullish and non-object session and non-string text', () => {
  const { localFallbackAnswer, calls } = extractLocalFallbackAnswer();
  for (const badSession of [null, undefined, 'bad', 42]) {
    const out = localFallbackAnswer(badSession, { bad: true }, true, 2);
    assert.ok(out.reply.includes('Soft Echo'));
    assert.ok(out.reply.includes('Lots of families are playing right now'));
  }
  assert.equal(calls.localTurn.length, 0);
  for (const ack of calls.contextAck) {
    assert.equal(ack, '');
  }
  for (const call of calls.flexibleGame) {
    assert.equal(call.text, '');
    assert.equal(call.prevCount, 2);
  }
});

test('localFallbackAnswer normalizes non-array prevTitles and invalid numeric counts', () => {
  const { localFallbackAnswer, calls } = extractLocalFallbackAnswer();
  localFallbackAnswer({ interest: 'music' }, 'play something', false, { prevTitles: 'not-an-array', outcome: 'help' });
  assert.equal(calls.localTurn[0].opts.prevTitles, undefined);
  assert.equal(calls.localTurn[0].opts.outcome, 'help');
  assert.equal(calls.flexibleGame[0].prevCount, 0);

  localFallbackAnswer({}, 'play', false, -3);
  assert.equal(calls.flexibleGame[1].prevCount, 0);

  localFallbackAnswer({}, 'play', false, Number.NaN);
  assert.equal(calls.flexibleGame[2].prevCount, 0);

  localFallbackAnswer({}, 'play', false, 2.9);
  assert.equal(calls.flexibleGame[3].prevCount, 2);
});

test('localFallbackAnswer preserves localTurn answer and valid options', () => {
  const { localFallbackAnswer, calls, setLocalTurnReturn } = extractLocalFallbackAnswer();
  setLocalTurnReturn({ reply: 'Safety first.', card: null });
  const out = localFallbackAnswer(
    { interest: 'trains', materials: 'none', ageMonths: 24, constraints: 'quiet' },
    'quiet safety question',
    true,
    { prevTitles: ['Train Hop', 'Soft Clap'], outcome: 'alone' }
  );
  assert.deepEqual(out, { reply: 'Safety first.', card: null });
  assert.deepEqual(calls.localTurn[0].opts.prevTitles, ['Train Hop', 'Soft Clap']);
  assert.equal(calls.localTurn[0].opts.outcome, 'alone');
  assert.equal(calls.flexibleGame.length, 0);
});
