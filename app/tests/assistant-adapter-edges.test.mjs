import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSY_RETRY_MS,
  ChatHttpError,
  applyContextGate,
  cleanCardText,
  coherentAnswer,
  createAssistantChatModel,
  dedupeAnswer,
  gameCardPart,
  isBusyError,
  keepsMechanic,
  localFallbackAnswer,
  previousCardTitles,
  revealChunks,
  sameMechanic,
  similarTitle,
  stripInventedContext,
  stripInventedTitle,
} from '../src/assistantAdapter.ts';

const baseSession = () => ({
  ageMonths: 36,
  track: 'social_pretend',
  rung: 4,
  interest: 'dinosaurs, blocks',
});

test('ChatHttpError, isBusyError, and BUSY_RETRY_MS contracts', () => {
  const err = new ChatHttpError(429, 'AI chat is BUSY right now.');
  assert.ok(err instanceof Error);
  assert.ok(err instanceof ChatHttpError);
  assert.equal(err.name, 'ChatHttpError');
  assert.equal(err.status, 429);
  assert.equal(isBusyError(err), true);

  assert.equal(isBusyError(new ChatHttpError(429, 'Rate limit exceeded')), false);
  assert.equal(isBusyError(new ChatHttpError(503, 'Service busy')), false);
  assert.equal(isBusyError(new Error('429 busy')), false);
  assert.equal(isBusyError(null), false);
  assert.equal(isBusyError(undefined), false);

  assert.ok(Array.isArray(BUSY_RETRY_MS) && BUSY_RETRY_MS.length >= 2);
  for (let i = 0; i < BUSY_RETRY_MS.length; i++) {
    assert.ok(BUSY_RETRY_MS[i] > 0);
    if (i > 0) assert.ok(BUSY_RETRY_MS[i] > BUSY_RETRY_MS[i - 1]);
  }
});

test('revealChunks handles empty, whitespace, single-word, and custom maxChunks', () => {
  assert.deepEqual(revealChunks(''), ['']);
  assert.deepEqual(revealChunks('   '), ['   ']);
  assert.deepEqual(revealChunks('hello'), ['hello']);

  const text = 'one two three four five six seven eight nine ten';
  const chunks = revealChunks(text, 3);
  assert.ok(chunks.length >= 2 && chunks.length <= 4);
  assert.equal(chunks.at(-1), text);
  for (let i = 1; i < chunks.length; i++) {
    assert.ok(chunks[i].startsWith(chunks[i - 1]));
  }
});

test('gameCardPart clones card fields and serializes argsText', () => {
  const card = {
    title: 'Quiet Dino Nest',
    play: 'Stack two blocks together.',
    watch_for: 'Placing a block.',
    script: '“Your turn!”',
  };
  const part = gameCardPart(card, 'tc-42');
  assert.equal(part.type, 'tool-call');
  assert.equal(part.toolCallId, 'tc-42');
  assert.equal(part.toolName, 'game_card');
  assert.deepEqual(part.args, card);
  assert.deepEqual(part.result, card);
  assert.deepEqual(JSON.parse(part.argsText), card);

  part.args.title = 'Mutated';
  assert.equal(card.title, 'Quiet Dino Nest');
  assert.equal(part.result.title, 'Quiet Dino Nest');
});

test('similarTitle, sameMechanic, and previousCardTitles edge cases', () => {
  assert.equal(similarTitle('the a game', 'Quiet Dino Nest'), false);
  assert.equal(similarTitle('', ''), false);
  assert.equal(similarTitle('The Quiet Dino Nest!', 'quiet dino nest game'), true);
  assert.equal(similarTitle('Quiet Dino Nest', 'Loud Car Parade'), false);

  assert.equal(sameMechanic('Dino Soup Pot', 'Kitchen Soup Stir'), true);
  assert.equal(sameMechanic('Block Stack Tower', 'Tiny Boat Sail'), false);
  assert.equal(sameMechanic('', 'Soup'), false);

  const msgs = [
    { id: '1', role: 'user', content: [{ type: 'text', text: 'hi' }] },
    {
      id: '2',
      role: 'assistant',
      content: [
        { type: 'tool-call', toolName: 'other_tool', args: { title: 'Ignore Me' } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 123 } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 'First Game' } },
      ],
    },
    {
      id: '3',
      role: 'assistant',
      parts: [
        { type: 'tool-call', toolName: 'game_card', args: { title: 'Second Game' } },
      ],
    },
  ];
  assert.deepEqual(previousCardTitles(msgs), ['First Game', 'Second Game']);
});

test('cleanCardText normalizes instructions, meta copy, grammar, and punctuation', () => {
  assert.match(
    cleanCardText('Call Poison Control and follow their instructions.'),
    /follow Poison Control's instructions/
  );
  assert.match(
    cleanCardText('Call 911 and follow her instructions.'),
    /follow the dispatcher's instructions/
  );

  const cleaned = cleanCardText(
    'Same mission game as last time, they moves slowly and she rebuild while he push. Keep the same mechanic. Whisper one soft sound —. Note:.'
  );
  assert.match(cleaned, /^Play it again together,/);
  assert.match(cleaned, /they move slowly/);
  assert.match(cleaned, /she rebuilds/);
  assert.match(cleaned, /he pushes/);
  assert.match(cleaned, /Play it again together, a little slower\./);
  assert.doesNotMatch(cleaned, /—\.|:\./);

  assert.equal(cleanCardText('Watch them breathing calmly.'), 'Watch their breathing calmly.');
  assert.equal(cleanCardText(''), '');
});

test('keepsMechanic distinguishes replay/quiet cues from fresh/loud/negated asks', () => {
  assert.equal(keepsMechanic({ outcome: 'alone' }), true);
  assert.equal(keepsMechanic({ outcome: 'help' }), true);
  assert.equal(keepsMechanic({ note: 'again please' }), true);
  assert.equal(keepsMechanic({ note: 'Can we play that again?' }), true);
  assert.equal(keepsMechanic({ note: 'Please let’s do it again' }), true);
  assert.equal(keepsMechanic({ note: 'same game again' }), true);
  assert.equal(keepsMechanic({ note: 'tell the story again' }), true);
  assert.equal(keepsMechanic({ note: 'quieter, baby is sleeping' }), true);

  assert.equal(keepsMechanic({ note: 'something different please' }), false);
  assert.equal(keepsMechanic({ note: 'try another game' }), false);
  assert.equal(keepsMechanic({ note: 'again, big energy roar!' }), false);
  assert.equal(keepsMechanic({ note: "don't play that again" }), false);
  assert.equal(keepsMechanic({}), false);
});

test('stripInventedContext and stripInventedTitle filter unstated claims and keep safety', () => {
  const unstated = stripInventedContext(
    'Since your hands are full, try this. No walking needed here. You sound exhausted today. Call Poison Control right away.',
    'She loves dinosaurs.'
  );
  assert.doesNotMatch(unstated, /hands are full|No walking needed|sound exhausted/i);
  assert.match(unstated, /Call Poison Control right away\./);

  // Negation / release cancels earlier state.
  const released = stripInventedContext(
    'Since your hands are full, try voices only. You sound tired.',
    'My hands are free now and I am not tired anymore.'
  );
  assert.equal(released, '');

  // In-car / hands-full allows seated "no walking needed" adaptation.
  const inCar = stripInventedContext(
    'No walking needed for this game.',
    'We are strapped in the car seat.'
  );
  assert.equal(inCar, 'No walking needed for this game.');

  // Card scope allows "one-handed" / "voices only" without stated hands-full.
  const cardScope = stripInventedContext('Try a voices only whisper game.', 'Rainy afternoon', undefined, 'card');
  assert.equal(cardScope, 'Try a voices only whisper game.');

  assert.equal(stripInventedTitle('Hands full — no walking', 'Blocks today'), 'Play together');
  assert.equal(stripInventedTitle('Dino Nest with your hands full', 'Blocks today'), 'Dino Nest');
  assert.equal(stripInventedTitle('Dino Nest', 'Blocks today'), 'Dino Nest');
});

test('applyContextGate fills blank fields and avoids duplicating stated acks', () => {
  const gated = applyContextGate(
    {
      reply: 'Since your hands are full, try this.',
      card: {
        title: 'No walking needed',
        play: 'No walking needed.',
        watch_for: 'You sound exhausted.',
        script: '“Hi!”',
      },
    },
    { note: 'Blocks on the rug.' }
  );
  assert.equal(gated.card.title, 'Play together');
  assert.match(gated.card.play, /Show the first small move yourself/);
  assert.match(gated.card.watch_for, /Notice a look, gesture, sound/);
  assert.match(gated.reply, /^Try Play together below/);

  const withAck = applyContextGate(
    {
      reply: 'My hands full check is already here.',
      card: {
        title: 'Whisper Game',
        play: 'Whisper a soft sound together.',
        watch_for: 'A smile.',
        script: '“Shhh.”',
      },
    },
    { note: 'My hands are full right now.' }
  );
  const handsFullMatches = withAck.reply.toLowerCase().match(/hands full/g) ?? [];
  assert.equal(handsFullMatches.length, 1);
});

test('dedupeAnswer local mode cleans without swapping; coherentAnswer softens quiet keepsMechanic turns', () => {
  const localOut = dedupeAnswer(
    {
      reply: 'They moves gently —.',
      card: {
        title: 'Quiet Dino Nest',
        play: 'He stack blocks.',
        watch_for: 'Watch them breathing.',
        script: '“Soft!”',
      },
    },
    ['Quiet Dino Nest'],
    'dinosaurs',
    { local: true }
  );
  assert.equal(localOut.reply, 'they move gently.');
  assert.equal(localOut.card.title, 'Quiet Dino Nest');
  assert.equal(localOut.card.play, 'He stacks blocks.');
  assert.equal(localOut.card.watch_for, 'Watch their breathing.');

  const quietKept = coherentAnswer(
    {
      reply: 'Play the stomp game again.',
      card: {
        title: 'Loud Stomp',
        play: 'Stomp your feet and shout hello.',
        watch_for: 'A big grin.',
        script: '“Roar!”',
      },
    },
    'dinosaurs',
    { note: 'quieter please, baby is sleeping', outcome: 'alone' }
  );
  assert.doesNotMatch(quietKept.card.play, /\b(?:Stomp|shout)\b/i);
  assert.match(quietKept.card.play, /Whisper softly together\./);
  assert.match(quietKept.card.script, /^“Shhh… /);
});

test('coherentAnswer repairs truncated play and preserves twin plural pronouns', () => {
  const repaired = coherentAnswer(
    {
      reply: 'Try this.',
      card: {
        title: 'Tiny Game',
        play: 'Too short',
        watch_for: 'A smile.',
        script: '“Go!”',
      },
    },
    'dinosaurs',
    { note: 'Blocks on the floor', prevTitles: ['Tiny Game'] }
  );
  assert.ok(repaired.card.play.length >= 12);
  assert.notEqual(repaired.card.play, 'Too short');

  const twins = coherentAnswer(
    {
      reply: 'Watch them take turns.',
      card: {
        title: 'Tower Builders',
        play: 'Stack one block while they watch closely.',
        watch_for: 'They reach for a block.',
        script: '“Your turn!”',
      },
    },
    'blocks',
    { note: 'My twins love blocks and he grabbed the blue one.' }
  );
  assert.match(twins.reply, /\bthem\b/);
  assert.match(twins.card.play, /\bthey\b/);
});

test('localFallbackAnswer handles busy, non-busy, and safety turns', () => {
  const busy = localFallbackAnswer(baseSession(), 'dinosaurs on the rug', true, 0);
  assert.match(busy.reply, /Lots of families are playing right now/);
  assert.match(busy.reply, new RegExp(busy.card.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(busy.reply, /current game still works/i);

  const nonBusy = localFallbackAnswer(baseSession(), 'dinosaurs on the rug', false, 1);
  assert.match(nonBusy.reply, /didn't come through/);
  assert.ok(nonBusy.card && nonBusy.card.title);

  const safety = localFallbackAnswer(baseSession(), 'my toddler swallowed a coin', true, 0);
  assert.equal(safety.card, null);
  assert.match(safety.reply, /911|ER|doctor|Poison Control/i);
});

test('createAssistantChatModel exits immediately without fetching when canRun is false', async () => {
  let fetched = false;
  const model = createAssistantChatModel({
    apiBase: '',
    guestId: 'guest-1234567890',
    getSession: baseSession,
    canRun: () => false,
    sleepFn: async () => {},
    fetchFn: async () => {
      fetched = true;
      throw new Error('must not fetch');
    },
  });
  const out = [];
  for await (const item of model.run({
    messages: [{ id: 'u-1', role: 'user', content: [{ type: 'text', text: 'hello' }] }],
    abortSignal: new AbortController().signal,
    runConfig: {},
    context: {},
  })) {
    out.push(item);
  }
  assert.equal(fetched, false);
  assert.deepEqual(out, []);
});
