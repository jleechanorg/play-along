import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ChatHttpError,
  isBusyError,
  BUSY_RETRY_MS,
  gameCardPart,
  previousCardTitles,
  sameMechanic,
  similarTitle,
  localFallbackAnswer,
} from '../src/assistantAdapter.ts';

const baseSession = {
  ageMonths: 24,
  track: 'communication',
  rung: 2,
  interest: 'dinosaurs',
};

test('ChatHttpError preserves status, message, name, and prototype chain', () => {
  const err = new ChatHttpError(429, 'Server is busy right now');
  assert.ok(err instanceof Error);
  assert.ok(err instanceof ChatHttpError);
  assert.equal(err.name, 'ChatHttpError');
  assert.equal(err.status, 429);
  assert.equal(err.message, 'Server is busy right now');
});

test('isBusyError matches only ChatHttpError 429 with busy message', () => {
  assert.equal(isBusyError(new ChatHttpError(429, 'System BUSY')), true);
  assert.equal(isBusyError(new ChatHttpError(429, 'temporarily busy, retry')), true);
  assert.equal(isBusyError(new ChatHttpError(429, 'rate limit exceeded')), false);
  assert.equal(isBusyError(new ChatHttpError(503, 'server busy')), false);
  assert.equal(isBusyError(new Error('429 busy')), false);
  assert.equal(isBusyError({ status: 429, message: 'busy' }), false);
  assert.equal(isBusyError(null), false);
  assert.equal(isBusyError(undefined), false);
  assert.equal(isBusyError('busy'), false);
});

test('BUSY_RETRY_MS defines strictly increasing positive retry delays', () => {
  assert.ok(Array.isArray(BUSY_RETRY_MS));
  assert.deepEqual(BUSY_RETRY_MS, [700, 1600]);
  assert.ok(BUSY_RETRY_MS.every(ms => Number.isInteger(ms) && ms > 0));
  for (let i = 1; i < BUSY_RETRY_MS.length; i++) {
    assert.ok(BUSY_RETRY_MS[i] > BUSY_RETRY_MS[i - 1]);
  }
});

test('gameCardPart builds an isolated tool-call part with serialized argsText', () => {
  const card = {
    title: 'Dino Stomp',
    play: 'Stomp once, then freeze.',
    watch_for: 'Pauses with you.',
    script: '“Stomp… freeze!”',
  };
  const part = gameCardPart(card, 'call-42');
  assert.equal(part.type, 'tool-call');
  assert.equal(part.toolCallId, 'call-42');
  assert.equal(part.toolName, 'game_card');
  assert.deepEqual(part.args, card);
  assert.deepEqual(part.result, card);
  assert.deepEqual(JSON.parse(part.argsText), card);

  card.title = 'Mutated';
  assert.equal(part.args.title, 'Dino Stomp');
  assert.equal(part.result.title, 'Dino Stomp');
  assert.equal(JSON.parse(part.argsText).title, 'Dino Stomp');
});

test('previousCardTitles extracts only string game_card titles across content and parts', () => {
  const messages = [
    { role: 'user', content: 'Hi' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Try this:' },
        { type: 'tool-call', toolName: 'game_card', args: { title: 'Dino Nest' } },
        { type: 'tool-call', toolName: 'other_tool', args: { title: 'Ignored Tool' } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 123 } },
        { type: 'tool-call', toolName: 'game_card' },
      ],
    },
    {
      role: 'assistant',
      parts: [
        { type: 'tool-call', toolName: 'game_card', args: { title: 'Quiet Soup' } },
      ],
    },
  ];
  assert.deepEqual(previousCardTitles(messages), ['Dino Nest', 'Quiet Soup']);
});

test('sameMechanic matches shared mechanic keywords and rejects unrelated titles', () => {
  assert.equal(sameMechanic('Dino Soup', 'Pretend Soup Pot!'), true);
  assert.equal(sameMechanic('Quiet Nest', 'the nest game'), true);
  assert.equal(sameMechanic('Block Stack', 'Tower Stack Race'), true);
  assert.equal(sameMechanic('Quiet Soup', 'Car Parade'), false);
  assert.equal(sameMechanic('Rainbow Walk', 'Sunny Meadow'), false);
  assert.equal(sameMechanic('', 'Dino Soup'), false);
});

test('similarTitle handles empty, stop-word-only, punctuation, and threshold boundaries', () => {
  assert.equal(similarTitle('', ''), false);
  assert.equal(similarTitle('The a game', 'The game'), false);
  assert.equal(similarTitle('Dino, Stomp! Game', 'dino stomp'), true);
  // 3/5 shared tokens = 0.6 (matches)
  assert.equal(similarTitle('one two three four five', 'one two three'), true);
  // 2/4 shared tokens = 0.5 (below 0.6)
  assert.equal(similarTitle('one two three four', 'one two'), false);
});

test('localFallbackAnswer formats busy and non-busy fallback replies with a usable card', () => {
  const busyRes = localFallbackAnswer(baseSession, 'We have 5 minutes before lunch', true, 0);
  assert.ok(busyRes.card);
  assert.ok(busyRes.reply.includes('Lots of families are playing right now'));
  assert.ok(busyRes.reply.includes(busyRes.card.title));
  assert.ok(!/current game still works/i.test(busyRes.reply));
  assert.ok(busyRes.card.play.trim().length > 0);
  assert.ok(busyRes.card.watch_for.trim().length > 0);
  assert.ok(busyRes.card.script.trim().length > 0);

  const errRes = localFallbackAnswer(baseSession, 'We have 5 minutes before lunch', false, {
    prevTitles: [busyRes.card.title],
    outcome: 'help',
  });
  assert.ok(errRes.card);
  assert.ok(errRes.reply.includes("That idea didn't come through"));
  assert.ok(errRes.reply.includes(errRes.card.title));
  assert.ok(!/current game still works/i.test(errRes.reply));
});

test('localFallbackAnswer preserves local safety and privacy turns even when busy', () => {
  const privacy = localFallbackAnswer(baseSession, 'What data do you save about my child?', true);
  assert.equal(privacy.card, null);
  assert.match(privacy.reply, /saved in this browser|device only/i);

  const emergency = localFallbackAnswer(baseSession, 'She swallowed a button battery', true);
  assert.equal(emergency.card, null);
  assert.match(emergency.reply, /emergency|Poison Control|urgent/i);
});

test('localFallbackAnswer handles empty input text without throwing', () => {
  const res = localFallbackAnswer({ ageMonths: 18, track: 'memory', rung: 1 }, '', false);
  assert.ok(res.card);
  assert.ok(res.reply.includes(res.card.title));
  assert.ok(res.card.title.trim().length > 0);
  assert.ok(res.card.script.trim().length > 0);
});
