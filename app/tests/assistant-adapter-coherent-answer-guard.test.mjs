import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractCoherentAnswer() {
  const start = adapterSource.indexOf('export function coherentAnswer(');
  const end = adapterSource.indexOf('\n\nfunction coherentAnswerInner(', start);
  assert.ok(start >= 0 && end > start, 'coherentAnswer must exist in assistantAdapter.ts');

  const fnJs = adapterSource.slice(start, end)
    .replace(
      'export function coherentAnswer(answer: Answer, interest?: string, opts?: DedupeOpts): Answer {',
      'function coherentAnswer(answer, interest, opts) {'
    )
    .replace('const stripped: Answer =', 'const stripped =');

  const calls = { stripContext: [], stripTitle: [], ackParts: [], inner: [] };
  const stripInventedContext = (text, note, constraints, scope) => {
    calls.stripContext.push({ text, note, constraints, scope });
    return typeof text === 'string' ? text.trim() : '';
  };
  const stripInventedTitle = (title, note, constraints) => {
    calls.stripTitle.push({ title, note, constraints });
    return typeof title === 'string' && title.trim() ? title.trim() : 'Play together';
  };
  const coherentAnswerInner = (answer, interest, opts) => {
    calls.inner.push({ answer, interest, opts });
    return answer;
  };
  const firstSentence = (t) => String(t || '').split('. ')[0];
  const contextAckParts = (note) => {
    calls.ackParts.push(note);
    return note.includes('hands full') ? ['Since your hands are full'] : [];
  };
  const cleanReply = (t) => String(t || '').replace(/\.\./g, '.').replace(/\s{2,}/g, ' ').trim();

  const fn = new Function(
    'stripInventedContext', 'stripInventedTitle', 'coherentAnswerInner', 'firstSentence', 'contextAckParts', 'cleanReply',
    `${fnJs}\nreturn { coherentAnswer };`
  )(stripInventedContext, stripInventedTitle, coherentAnswerInner, firstSentence, contextAckParts, cleanReply);

  return { coherentAnswer: fn.coherentAnswer, calls };
}

test('coherentAnswer guards against nullish and non-object answer without throwing', () => {
  const { coherentAnswer } = extractCoherentAnswer();
  assert.equal(coherentAnswer(null), null);
  assert.equal(coherentAnswer(undefined), undefined);
  assert.equal(coherentAnswer('bad'), 'bad');
  assert.equal(coherentAnswer(42), 42);
});

test('coherentAnswer normalizes non-object card to null', () => {
  const { coherentAnswer } = extractCoherentAnswer();
  for (const badCard of [null, undefined, 'Soup Stir', 42, false]) {
    const out = coherentAnswer({ reply: 'Try something gentle.', card: badCard });
    assert.equal(out.reply, 'Try something gentle.');
    assert.equal(out.card, null);
  }
});

test('coherentAnswer normalizes non-string opts.note and opts.constraints', () => {
  const { coherentAnswer, calls } = extractCoherentAnswer();
  const answer = {
    reply: '',
    card: { title: 'Whisper Hello', play: 'Say hi softly.', watch_for: 'A smile.', script: 'Hi!' },
  };
  const out = coherentAnswer(answer, 'blocks', { note: 12345, constraints: { bad: true } });
  assert.equal(out.reply, 'Try Whisper Hello below — Say hi softly..');
  assert.equal(out.card.title, 'Whisper Hello');
  assert.deepEqual(calls.ackParts, ['']);
  for (const c of calls.stripContext) {
    assert.equal(c.note, '');
    assert.equal(c.constraints, undefined);
  }
  for (const c of calls.stripTitle) {
    assert.equal(c.note, '');
    assert.equal(c.constraints, undefined);
  }
});

test('coherentAnswer preserves context ack and default watch_for for valid inputs', () => {
  const { coherentAnswer } = extractCoherentAnswer();
  const out = coherentAnswer(
    {
      reply: 'Play together slowly.',
      card: { title: 'Soft Echo', play: '', watch_for: '', script: 'Hello!' },
    },
    'music',
    { note: 'my hands full right now', constraints: 'quiet' }
  );
  assert.equal(out.reply, 'Since your hands are full. Play together slowly.');
  assert.equal(out.card.play, '');
  assert.equal(out.card.watch_for, 'Notice a look, gesture, sound, or choice to stop.');
});
