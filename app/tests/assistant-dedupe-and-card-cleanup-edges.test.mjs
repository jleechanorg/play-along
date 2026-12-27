import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanCardText,
  dedupeAnswer,
  gameCardPart,
  keepsMechanic,
  localFallbackAnswer,
  previousCardTitles,
  sameMechanic,
  similarTitle,
} from '../src/assistantAdapter.ts';

test('gameCardPart clones card into args/result and serializes argsText', () => {
  const card = {
    title: 'Bubble Chase',
    play: 'Blow two bubbles and pop them slowly.',
    watch_for: 'Eye tracking.',
    script: 'Pop! Pop!',
  };
  const part = gameCardPart(card, 'tc-1');
  assert.equal(part.type, 'tool-call');
  assert.equal(part.toolCallId, 'tc-1');
  assert.equal(part.toolName, 'game_card');
  assert.deepEqual(part.args, card);
  assert.deepEqual(part.result, card);
  assert.deepEqual(JSON.parse(part.argsText), card);

  part.args.title = 'Mutated';
  assert.equal(card.title, 'Bubble Chase');
  assert.equal(part.result.title, 'Bubble Chase');
});

test('similarTitle handles empty inputs, stop words, punctuation, and 0.6 threshold', () => {
  assert.equal(similarTitle('', 'Block Tower'), false);
  assert.equal(similarTitle('the game a', 'the a game'), false);
  // 3 of 5 tokens overlap = 0.6 exactly -> true
  assert.equal(similarTitle('one two three four five', 'one two three six seven'), true);
  // 2 of 4 tokens overlap = 0.5 -> false
  assert.equal(similarTitle('one two three four', 'one two five six'), false);
  // Punctuation and stop words stripped before comparison
  assert.equal(similarTitle('The Dino-Soup Game!', 'a dino soup'), true);
});

test('previousCardTitles extracts only string game_card titles in order', () => {
  const messages = [
    { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
    {
      role: 'assistant',
      parts: [
        { type: 'text', text: 'Try this' },
        { type: 'tool-call', toolName: 'other_tool', args: { title: 'Ignore Me' } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 'First Game' } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 123 } },
        { type: 'tool-call', toolName: 'game_card', args: {} },
      ],
    },
    {
      role: 'assistant',
      parts: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Second Game' } }],
    },
  ];
  assert.deepEqual(previousCardTitles(messages), ['First Game', 'Second Game']);
  assert.deepEqual(previousCardTitles([]), []);
});

test('sameMechanic matches shared mechanic keywords and ignores unrelated titles', () => {
  assert.equal(sameMechanic('Dino Soup Stir', 'Kitchen Soup Song'), true);
  assert.equal(sameMechanic('Dino Soup Stir', 'Kitchen Pot Song'), false); // distinct keyword tokens
  assert.equal(sameMechanic('Block Stack Dash', 'Stack Blocks Game'), true);
  assert.equal(sameMechanic('Whisper Hello', 'Soft Whispering'), false); // "whispering" != "whisper"
  assert.equal(sameMechanic('Car Ramp Zoom', 'Bubble Pop Fun'), false);
  assert.equal(sameMechanic('', ''), false);
});

test('cleanCardText repairs meta instructions, instruction pronouns, agreement, and punctuation', () => {
  assert.equal(
    cleanCardText('Call Poison Control and follow their instructions.'),
    "Call Poison Control and follow Poison Control's instructions.",
  );
  assert.equal(
    cleanCardText('Call 911 and follow her instructions.'),
    "Call 911 and follow the dispatcher's instructions.",
  );
  assert.equal(
    cleanCardText('Same mission game as last time (slow), add one two-step demand now.'),
    'Play it again together, stretch it once: first clap once together, then freeze.',
  );
  assert.equal(
    cleanCardText('Keep the same mechanic today. Two-part instruction: .'),
    'Play it again together, a little slower. First clap once together, then freeze.',
  );
  assert.equal(
    cleanCardText('they walks. they tries. they pushes. they watches.'),
    'they walk. they try. they push. they watch.',
  );
  assert.equal(
    cleanCardText('Watch them breathing while she rebuild and he supply blocks.'),
    'Watch their breathing while she rebuilds and he supplies blocks.',
  );
  assert.equal(
    cleanCardText('Whisper one soft sound — .  Ready : .  Go !'),
    'Whisper one soft sound. Ready. Go!',
  );
});

test('keepsMechanic distinguishes replay, outcome, explicit mechanic, and novelty asks', () => {
  assert.equal(keepsMechanic({ outcome: 'alone', note: 'different game please' }), true);
  assert.equal(keepsMechanic({ outcome: 'help', note: 'something different' }), true);
  assert.equal(keepsMechanic({ note: 'freeze game with cushions' }), true);
  assert.equal(keepsMechanic({ note: 'another game please' }), false);
  assert.equal(keepsMechanic({ note: 'something different and quieter' }), false);
  assert.equal(keepsMechanic({ note: 'big energy roar time' }), false);
  assert.equal(keepsMechanic({ note: 'again!' }), true);
  assert.equal(keepsMechanic({ note: 'tell that story again' }), true);
  assert.equal(keepsMechanic({ note: 'Please can we play that again?' }), true);
  assert.equal(keepsMechanic({ note: "Let's try it again" }), true);
  assert.equal(keepsMechanic({ note: 'same game again' }), true);
  assert.equal(keepsMechanic({ note: "don't play that again" }), false);
  assert.equal(keepsMechanic({ note: 'baby is sleeping so whisper' }), true);
  assert.equal(keepsMechanic({ note: 'what else can we do' }), false);
});

test('dedupeAnswer guards null cards, local/help turns, and swaps true repeats', () => {
  const noCard = { reply: 'Just talking.', card: null };
  assert.equal(dedupeAnswer(noCard, ['Soup Stir']), noCard);

  const clashingLocal = {
    reply: 'Same game as last time — .',
    card: {
      title: 'Soup Stir',
      play: 'they walks and stirs — .',
      watch_for: 'Turn-taking : .',
      script: 'Stir !',
    },
  };
  const localOut = dedupeAnswer(clashingLocal, ['Soup Stir'], 'dinosaurs', { local: true });
  assert.equal(localOut.card.title, 'Soup Stir');
  assert.equal(localOut.reply, 'Play it again together,.');
  assert.equal(localOut.card.play, 'they walk and stirs.');
  assert.equal(localOut.card.watch_for, 'Turn-taking.');
  assert.equal(localOut.card.script, 'Stir!');

  const helpOut = dedupeAnswer(
    { reply: 'Try again.', card: { title: 'Soup Stir', play: 'Stir together.', watch_for: 'Waiting.', script: 'Your turn.' } },
    ['Soup Stir'],
    'dinosaurs',
    { outcome: 'help' },
  );
  assert.equal(helpOut.card.title, 'Soup Stir');

  const swapped = dedupeAnswer(
    { reply: 'Stir the soup again.', card: { title: 'Soup Stir', play: 'Stir the big pot.', watch_for: 'Waiting.', script: 'Stir!' } },
    ['Soup Stir'],
    'dinosaurs',
    { ageMonths: 24, note: 'something new' },
  );
  assert.notEqual(swapped.card.title, 'Soup Stir');
  assert.match(swapped.reply, /^Here is a fresh one to start right now:/);
  assert.ok(swapped.reply.includes(swapped.card.title));

  // When no quiet non-clashing replacement fits, dedupeAnswer falls back via coherentAnswer without throwing.
  const quietFallback = dedupeAnswer(
    { reply: 'Soup again.', card: { title: 'Soup Stir', play: 'Stir the pot.', watch_for: 'Waiting.', script: 'Stir.' } },
    ['Soup Stir'],
    'dinosaurs',
    { ageMonths: 24, constraints: 'baby is sleeping', note: 'another game please' },
  );
  assert.ok(quietFallback.card);
  assert.ok(typeof quietFallback.reply === 'string' && quietFallback.reply.length > 0);
});

test('localFallbackAnswer preserves local safety turns and differentiates busy copy', () => {
  const session = { ageMonths: 24, track: 'communication', rung: 2, interest: 'dinosaurs' };

  const busyFallback = localFallbackAnswer(session, 'give us a fun idea', true, 0);
  assert.ok(busyFallback.card);
  assert.match(busyFallback.reply, /Lots of families are playing right now/);
  assert.ok(busyFallback.reply.includes(busyFallback.card.title));

  const errorFallback = localFallbackAnswer(session, 'give us a fun idea', false, {
    prevTitles: ['Dino Roar', 'Block Tower'],
    outcome: 'alone',
  });
  assert.ok(errorFallback.card);
  assert.match(errorFallback.reply, /That idea didn't come through/);
  assert.ok(errorFallback.reply.includes(errorFallback.card.title));

  const safetyFallback = localFallbackAnswer(session, 'he swallowed a coin', true, 0);
  assert.equal(safetyFallback.card, null);
  assert.ok(!/Lots of families are playing right now/.test(safetyFallback.reply));
});
