import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractDedupeAnswer() {
  const start = adapterSource.indexOf('export function dedupeAnswer(');
  const end = adapterSource.indexOf('\n\n/** Context is acknowledged only when stated', start);
  assert.ok(start >= 0 && end > start, 'dedupeAnswer must exist in assistantAdapter.ts');

  const fnJs = adapterSource.slice(start, end)
    .replace(
      'export function dedupeAnswer(answer: Answer, prevTitles: readonly string[], interest?: string,\n  opts?: DedupeOpts): Answer {',
      'function dedupeAnswer(answer, prevTitles, interest, opts) {'
    )
    .replace('const clash = (title: string) =>', 'const clash = (title) =>');

  const calls = { coherent: [], replacement: [] };
  const cleanReply = (t) => String(t || '').trim();
  const cleanCardText = (t) => String(t || '').trim();
  const firstSentence = (t) => String(t || '').split('. ')[0];
  const applyContextGate = (a) => a;
  const localTurnSignal = () => false;
  const disengagedSignal = () => false;
  const keepsMechanic = (opts) => Boolean(opts?.keep);
  const similarTitle = (a, b) => a === b;
  const sameMechanic = () => false;
  const coherentAnswer = (answer, _interest, opts) => {
    calls.coherent.push(opts?.prevTitles);
    return answer;
  };
  const replacementCard = (prevTitles, _clash, _interest, _opts) => {
    calls.replacement.push(prevTitles);
    return { title: 'Fresh Game', play: 'Tap softly together.', watch_for: 'A smile.', script: 'Your turn.' };
  };

  const fn = new Function(
    'cleanReply', 'cleanCardText', 'firstSentence', 'applyContextGate',
    'localTurnSignal', 'disengagedSignal', 'keepsMechanic',
    'similarTitle', 'sameMechanic', 'coherentAnswer', 'replacementCard',
    `${fnJs}\nreturn { dedupeAnswer };`
  )(
    cleanReply, cleanCardText, firstSentence, applyContextGate,
    localTurnSignal, disengagedSignal, keepsMechanic,
    similarTitle, sameMechanic, coherentAnswer, replacementCard
  );

  return { dedupeAnswer: fn.dedupeAnswer, calls };
}

test('dedupeAnswer guards against nullish answer without throwing', () => {
  const { dedupeAnswer } = extractDedupeAnswer();
  assert.equal(dedupeAnswer(null, []), null);
  assert.equal(dedupeAnswer(undefined, []), undefined);
  const noCard = { reply: 'Okay, pausing here.', card: null };
  assert.equal(dedupeAnswer(noCard, []), noCard);
});

test('dedupeAnswer normalizes non-array prevTitles to empty array instead of throwing', () => {
  const { dedupeAnswer, calls } = extractDedupeAnswer();
  const answer = {
    reply: 'Try Soup Stir.',
    card: { title: 'Soup Stir', play: 'Stir together.', watch_for: 'A smile.', script: 'Stir!' },
  };
  for (const bad of [null, undefined, 'Soup Stir', 42, {}]) {
    const out = dedupeAnswer(answer, bad);
    assert.deepEqual(out, answer);
  }
  assert.equal(calls.coherent.length, 5);
  for (const passed of calls.coherent) {
    assert.deepEqual(passed, []);
  }
});

test('dedupeAnswer preserves repeat-swap behavior for valid prevTitles array', () => {
  const { dedupeAnswer, calls } = extractDedupeAnswer();
  const answer = {
    reply: 'Try Soup Stir.',
    card: { title: 'Soup Stir', play: 'Stir together.', watch_for: 'A smile.', script: 'Stir!' },
  };
  const out = dedupeAnswer(answer, ['Soup Stir']);
  assert.equal(out.card.title, 'Fresh Game');
  assert.deepEqual(calls.replacement, [['Soup Stir']]);
});
