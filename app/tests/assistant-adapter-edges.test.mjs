import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSY_RETRY_MS,
  ChatHttpError,
  applyContextGate,
  cleanCardText,
  coherentAnswer,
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

const baseCard = (overrides = {}) => ({
  title: 'Whisper Dino Parade',
  play: 'Walk two toy dinosaurs slowly across the rug and copy each tiny pause together.',
  watch_for: 'A look, sound, or step toward you.',
  script: '“Your turn, tiny dino.”',
  ...overrides,
});

test('ChatHttpError and isBusyError classify busy 429 failures strictly', () => {
  const busy = new ChatHttpError(429, 'AI chat is BUSY right now.');
  assert.equal(busy.name, 'ChatHttpError');
  assert.equal(busy.status, 429);
  assert.equal(isBusyError(busy), true);

  assert.equal(isBusyError(new ChatHttpError(429, 'Quota exhausted')), false);
  assert.equal(isBusyError(new ChatHttpError(503, 'Server busy')), false);
  assert.equal(isBusyError(new Error('429 busy')), false);
  assert.equal(isBusyError(null), false);
  assert.equal(isBusyError(undefined), false);
  assert.deepEqual(BUSY_RETRY_MS, [700, 1600]);
});

test('revealChunks handles empty, single-token, whitespace, and custom maxChunks', () => {
  assert.deepEqual(revealChunks(''), ['']);
  assert.deepEqual(revealChunks('   '), ['   ']);
  assert.deepEqual(revealChunks('hello'), ['hello']);
  assert.deepEqual(revealChunks('  hello  '), ['  hello  ']);

  const text = 'one two three four five six';
  const single = revealChunks(text, 1);
  assert.deepEqual(single, [text]);

  const three = revealChunks(text, 3);
  assert.ok(three.length >= 2 && three.length <= 4);
  assert.equal(three.at(-1), text);
  for (let i = 1; i < three.length; i++) {
    assert.ok(three[i].startsWith(three[i - 1]));
  }
});

test('gameCardPart clones card args and result independently', () => {
  const card = baseCard();
  const part = gameCardPart(card, 'tc-1');
  assert.equal(part.type, 'tool-call');
  assert.equal(part.toolCallId, 'tc-1');
  assert.equal(part.toolName, 'game_card');
  assert.deepEqual(part.args, card);
  assert.deepEqual(part.result, card);
  assert.deepEqual(JSON.parse(part.argsText), card);

  card.title = 'Mutated';
  assert.equal(part.args.title, 'Whisper Dino Parade');
  assert.equal(part.result.title, 'Whisper Dino Parade');
});

test('similarTitle, sameMechanic, and previousCardTitles handle boundary inputs', () => {
  assert.equal(similarTitle('', 'Dino Nest'), false);
  assert.equal(similarTitle('!!!', '???'), false);
  assert.equal(similarTitle('the a game', 'the game'), false);
  assert.equal(similarTitle('Quiet Dino Nest', 'The Quiet Dino Nest Game'), true);
  assert.equal(similarTitle('Red Truck Roll', 'Blue Truck Jump Roll'), false);

  assert.equal(sameMechanic('Dino Soup Kitchen', 'Alphabet Soup'), true);
  assert.equal(sameMechanic('Sock Peekaboo', 'Block Tower'), false);
  assert.equal(sameMechanic('Quiet Parade', 'Gentle Parade'), false);

  const messages = [
    { role: 'user', parts: [{ type: 'text', text: 'hi' }] },
    {
      role: 'assistant',
      parts: [
        { type: 'tool-call', toolName: 'other_tool', args: { title: 'Ignore Me' } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 123 } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 'First Game' } },
      ],
    },
    {
      role: 'assistant',
      content: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Second Game' } }],
    },
  ];
  assert.deepEqual(previousCardTitles(messages), ['First Game', 'Second Game']);
});

test('cleanCardText repairs meta prompts, pronoun grammar, and punctuation artifacts', () => {
  assert.equal(cleanCardText(''), '');
  assert.match(
    cleanCardText('Call Poison Control and follow her instructions right away.'),
    /follow Poison Control's instructions/,
  );
  assert.match(
    cleanCardText('Call 911 and follow their instructions.'),
    /follow the dispatcher's instructions/,
  );
  assert.equal(
    cleanCardText('Same mission game as last time, they walks slowly —.'),
    'Play it again together, they walk slowly.',
  );
  assert.equal(
    cleanCardText('Watch them breathing calmly.'),
    'Watch their breathing calmly.',
  );
  assert.equal(
    cleanCardText('She stomp and he carry a block.'),
    'She stomps and he carries a block.',
  );
  assert.equal(
    cleanCardText('Two-step instruction:.   Let them choose !'),
    'First clap once together, then freeze. Let them choose!',
  );
});

test('keepsMechanic respects outcomes, explicit replays, quiet asks, and negations', () => {
  assert.equal(keepsMechanic(), false);
  assert.equal(keepsMechanic({ outcome: 'alone' }), true);
  assert.equal(keepsMechanic({ outcome: 'help' }), true);
  assert.equal(keepsMechanic({ outcome: 'notyet' }), false);

  assert.equal(keepsMechanic({ note: 'Please try a different game' }), false);
  assert.equal(keepsMechanic({ note: 'Something different today' }), false);
  assert.equal(keepsMechanic({ note: 'He wants to roar loud again' }), false);

  assert.equal(keepsMechanic({ note: 'Again please' }), true);
  assert.equal(keepsMechanic({ note: 'Can we play that again?' }), true);
  assert.equal(keepsMechanic({ note: 'Please the same game again' }), true);
  assert.equal(keepsMechanic({ note: "Don't play that again" }), false);
  assert.equal(keepsMechanic({ note: 'Tell the story again' }), true);
  assert.equal(keepsMechanic({ note: 'The baby is sleeping so quieter please' }), true);
});

test('stripInventedContext and stripInventedTitle filter unstated claims but keep safety', () => {
  const unstatedReply =
    'Since your hands are full, try this. No walking needed here. You sound exhausted. Call Poison Control immediately if swallowed.';
  assert.equal(
    stripInventedContext(unstatedReply, 'We are in the living room'),
    'Call Poison Control immediately if swallowed.',
  );

  // Stated hands-full permits both hands-full and seated/no-walking adaptations.
  assert.equal(
    stripInventedContext('With hands are full, no walking needed.', 'My hands are full holding the baby'),
    'With hands are full, no walking needed.',
  );

  // Explicitly released hands-full or negated tired drops invented claims.
  assert.equal(
    stripInventedContext('Your hands are full. Try this seated game.', 'My hands are free now'),
    'Try this seated game.',
  );
  assert.equal(
    stripInventedContext('You sound exhausted. Wave together.', "I'm not tired anymore"),
    'Wave together.',
  );

  // Scope 'card' preserves phrases that only 'reply' strips when unstated.
  assert.equal(
    stripInventedContext('One-handed tap game.', 'Ordinary afternoon', undefined, 'card'),
    'One-handed tap game.',
  );
  assert.equal(
    stripInventedContext('One-handed tap game.', 'Ordinary afternoon', undefined, 'reply'),
    '',
  );

  assert.equal(stripInventedTitle('Dino Hop', 'Ordinary afternoon'), 'Dino Hop');
  assert.equal(stripInventedTitle('With your hands full —', 'Ordinary afternoon'), 'Play together');
  assert.equal(stripInventedTitle('No walking needed Dino Wave', 'Ordinary afternoon'), 'Dino Wave');
});

test('applyContextGate handles null card, empty stripped reply, and default fallbacks', () => {
  const noCard = applyContextGate({ reply: 'You sound exhausted. Take a breath.', card: null }, { note: 'hi' });
  assert.equal(noCard.card, null);
  assert.equal(noCard.reply, 'Take a breath.');

  const strippedAll = applyContextGate(
    {
      reply: 'Your hands are full.',
      card: baseCard({ play: 'No walking needed.', watch_for: 'No walking needed.' }),
    },
    { note: 'Playing in the den' },
  );
  assert.match(strippedAll.reply, /Try Whisper Dino Parade below/);
  assert.match(strippedAll.card.play, /Show the first small move/);
  assert.match(strippedAll.card.watch_for, /Notice a look, gesture, sound/);
});

test('dedupeAnswer honors local passthrough, help outcome, and null cards', () => {
  const nullCard = { reply: 'Safety message.', card: null };
  assert.equal(dedupeAnswer(nullCard, ['Anything']), nullCard);

  const local = dedupeAnswer(
    { reply: 'Authoritative  local reply.', card: baseCard({ title: 'Quiet Dino Nest', play: 'They walks gently.' }) },
    ['Quiet Dino Nest'],
    'dinosaurs',
    { local: true },
  );
  assert.equal(local.reply, 'Authoritative local reply.');
  assert.equal(local.card.title, 'Quiet Dino Nest');
  assert.equal(local.card.play, 'they walk gently.');

  const help = dedupeAnswer(
    { reply: 'Try again gently.', card: baseCard({ title: 'Quiet Dino Nest' }) },
    ['Quiet Dino Nest'],
    'dinosaurs',
    { outcome: 'help', note: 'With help' },
  );
  assert.equal(help.card.title, 'Quiet Dino Nest');
});

test('coherentAnswer softens loud cards on quiet keep-mechanic turns and mirrors pronouns', () => {
  const nullRes = coherentAnswer({ reply: 'They walks quietly.', card: null });
  assert.equal(nullRes.card, null);
  assert.equal(nullRes.reply, 'they walk quietly.');

  const softened = coherentAnswer(
    {
      reply: 'Let us try stomp and shout together.',
      card: baseCard({
        title: 'Stomp Dino',
        play: 'Stomp and bang loud while you shout together.',
        watch_for: 'A big stomp.',
        script: '“Roar loud!”',
      }),
    },
    'dinosaurs',
    { outcome: 'alone', note: 'quieter please, baby is sleeping' },
  );
  assert.match(softened.card.title, /Step softly/);
  assert.match(softened.card.play, /^Whisper softly together\./);
  assert.match(softened.card.script, /Shhh…/);
  assert.match(softened.reply, /Keeping it quiet:/);

  // Truncated play triggers replacement card.
  const replaced = coherentAnswer(
    { reply: 'Short card.', card: baseCard({ title: 'Tiny Card', play: 'Too short' }) },
    'dinosaurs',
    { prevTitles: ['Tiny Card'] },
  );
  assert.notEqual(replaced.card.title, 'Tiny Card');
  assert.ok(replaced.card.play.length >= 12);

  // Reply mentioning soup while card is blocks gets rewritten to match card.
  const mismatch = coherentAnswer(
    {
      reply: 'Great idea. Stir the pretend soup pot together.',
      card: baseCard({ title: 'Block Tower', play: 'Stack two blocks slowly and pause for their turn.' }),
    },
    'blocks',
  );
  assert.match(mismatch.reply, /Try Block Tower below/);
  assert.doesNotMatch(mismatch.reply, /soup/i);
});

test('localFallbackAnswer formats busy and non-busy fallbacks and preserves local safety turns', () => {
  const busy = localFallbackAnswer(baseSession(), '', true, 0);
  assert.match(busy.reply, /Lots of families are playing right now/);
  assert.ok(busy.reply.includes(busy.card.title));

  const nonBusy = localFallbackAnswer(baseSession(), '', false, { prevTitles: ['Previous One'], outcome: 'alone' });
  assert.match(nonBusy.reply, /That idea didn't come through/);
  assert.ok(nonBusy.reply.includes(nonBusy.card.title));

  const safety = localFallbackAnswer(baseSession(), 'my toddler put a bead in their mouth', true);
  assert.equal(safety.card, null);
  assert.match(safety.reply, /Poison Control/);
});
