import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractApplyContextGate() {
  const start = adapterSource.indexOf('export function applyContextGate(');
  const end = adapterSource.indexOf('\n\n/** Title claim phrases removed in place', start);
  assert.ok(start >= 0 && end > start, 'applyContextGate must exist in assistantAdapter.ts');

  const fnJs = adapterSource.slice(start, end)
    .replace(
      'export function applyContextGate(answer: Answer, opts?: DedupeOpts): Answer {',
      'function applyContextGate(answer, opts) {'
    )
    .replace('let out: Answer =', 'let out =');

  const calls = { stripContext: [], stripTitle: [], ackParts: [] };
  const stripInventedContext = (text, note, constraints, scope) => {
    calls.stripContext.push({ text, note, constraints, scope });
    return typeof text === 'string' ? text.trim() : '';
  };
  const stripInventedTitle = (title, note, constraints) => {
    calls.stripTitle.push({ title, note, constraints });
    return typeof title === 'string' && title.trim() ? title.trim() : 'Play together';
  };
  const firstSentence = (t) => String(t || '').split('. ')[0];
  const contextAckParts = (note) => {
    calls.ackParts.push(note);
    return note.includes('hands full') ? ['Since your hands are full'] : [];
  };
  const cleanReply = (t) => String(t || '').replace(/\.\./g, '.').replace(/\s{2,}/g, ' ').trim();

  const fn = new Function(
    'stripInventedContext', 'stripInventedTitle', 'firstSentence', 'contextAckParts', 'cleanReply',
    `${fnJs}\nreturn { applyContextGate };`
  )(stripInventedContext, stripInventedTitle, firstSentence, contextAckParts, cleanReply);

  return { applyContextGate: fn.applyContextGate, calls };
}

test('applyContextGate guards against nullish and non-object answer without throwing', () => {
  const { applyContextGate } = extractApplyContextGate();
  assert.equal(applyContextGate(null), null);
  assert.equal(applyContextGate(undefined), undefined);
  assert.equal(applyContextGate('bad'), 'bad');
  assert.equal(applyContextGate(42), 42);
});

test('applyContextGate normalizes non-object card to null', () => {
  const { applyContextGate } = extractApplyContextGate();
  for (const badCard of [null, undefined, 'Soup Stir', 42, false]) {
    const out = applyContextGate({ reply: 'Try something gentle.', card: badCard });
    assert.equal(out.reply, 'Try something gentle.');
    assert.equal(out.card, null);
  }
});

test('applyContextGate normalizes non-string opts.note and opts.constraints', () => {
  const { applyContextGate, calls } = extractApplyContextGate();
  const answer = {
    reply: '',
    card: { title: 'Whisper Hello', play: 'Say hi softly.', watch_for: 'A smile.', script: 'Hi!' },
  };
  const out = applyContextGate(answer, { note: 12345, constraints: { bad: true } });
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

test('applyContextGate preserves context ack behavior for valid inputs', () => {
  const { applyContextGate } = extractApplyContextGate();
  const out = applyContextGate(
    {
      reply: 'Play together slowly.',
      card: { title: 'Soft Echo', play: '', watch_for: '', script: 'Hello!' },
    },
    { note: 'my hands full right now', constraints: 'quiet' }
  );
  assert.equal(out.reply, 'Since your hands are full. Play together slowly.');
  assert.equal(out.card.play, 'Show the first small move yourself, then wait and copy what they offer.');
  assert.equal(out.card.watch_for, 'Notice a look, gesture, sound, or choice to stop.');
});
