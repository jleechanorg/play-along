import test from 'node:test';
import assert from 'node:assert/strict';
import {
  playIsTruncated,
  repairTruncatedPlay,
  hideCueSignal,
  heroEmoji,
  knownInterest,
  seatedNoToyContext,
} from '../src/logic.ts';

test('playIsTruncated detects empty, dangling tails, and dangling Say: boundaries', () => {
  assert.equal(playIsTruncated(''), true);
  assert.equal(playIsTruncated('   \t\n  '), true);
  assert.equal(playIsTruncated(null), true);
  assert.equal(playIsTruncated(undefined), true);

  assert.equal(playIsTruncated('Roll the ball slowly and'), true);
  assert.equal(playIsTruncated('Put the block in the.'), true);
  assert.equal(playIsTruncated('Hold it tight, with...'), true);
  assert.equal(playIsTruncated('Wait for "to"!'), true);
  assert.equal(playIsTruncated('Tap the cup under?'), true);
  assert.equal(playIsTruncated('Clap once then”'), true);
  assert.equal(playIsTruncated('Wave hello before Say: "Bye!"'), true);
  assert.equal(playIsTruncated('Sit close WHILE Say: hi'), true);
  assert.equal(playIsTruncated('Keep going because'), true);
  assert.equal(playIsTruncated('Pick one than;'), true);

  assert.equal(playIsTruncated('Roll the ball slowly.'), false);
  assert.equal(playIsTruncated('Clap your hand.'), false);
  assert.equal(playIsTruncated('Dig in the sand!'), false);
  assert.equal(playIsTruncated('Sit by the sofa.'), false);
  assert.equal(playIsTruncated('Stay within reach.'), false);
  assert.equal(playIsTruncated('Say: "Ready?"'), false);
  assert.equal(playIsTruncated('Wave hello. Say: "Bye!"'), false);
});

test('repairTruncatedPlay strips dangling tails, repairs pronouns, and normalizes punctuation', () => {
  assert.equal(repairTruncatedPlay(''), '');
  assert.equal(repairTruncatedPlay('   '), '');
  assert.equal(repairTruncatedPlay(null), '');

  // Collapses multi-spaces, strips dangling tail before Say:, capitalizes sentences.
  assert.equal(
    repairTruncatedPlay('roll  the   ball   with   Say: "go!"'),
    'Roll the ball Say: "go!"'
  );
  // Removes trailing dangling chain and trailing punctuation/ellipsis.
  assert.equal(
    repairTruncatedPlay('clap twice and then for the...'),
    'Clap twice.'
  );
  // Mixed punctuation before ellipsis stops DANGLING match on the remaining colon.
  assert.equal(
    repairTruncatedPlay('clap twice and then for the , ; : ...'),
    'Clap twice and then for the , ; :.'
  );
  assert.equal(
    repairTruncatedPlay('pat the mat .   next!   tap gently?   smile'),
    'Pat the mat. Next! Tap gently? Smile.'
  );
  // Preserves closing straight and curly quotes without adding a trailing period.
  assert.equal(repairTruncatedPlay('say "hello"'), 'Say "hello"');
  assert.equal(repairTruncatedPlay('say “all done”'), 'Say “all done”');
  // Applies pronoun grammar repair before finalizing.
  assert.equal(
    repairTruncatedPlay('they own hands clap in them own lap and'),
    'Their own hands clap in their own lap.'
  );
  // Loop strips up to 6 trailing dangling words cleanly.
  assert.equal(
    repairTruncatedPlay('wave hello and or but with to for'),
    'Wave hello.'
  );
  // Single remaining dangling word lacks leading whitespace so stays capitalized.
  assert.equal(repairTruncatedPlay('and or but'), 'And.');
  // Beyond the 6-iteration cap, remaining leading dangling word stops stripping.
  assert.equal(
    repairTruncatedPlay('and or but with to for the'),
    'And.'
  );
});

test('hideCueSignal matches hide/peekaboo cues and rejects partial-word false positives', () => {
  const positives = [
    'let us hide the spoon',
    'she is hiding behind the chair',
    'find the hidden block',
    'play peekaboo now',
    'hide and seek in the hall',
    'HIDE-AND-SEEK time',
    'let the bear peek out',
    'bunny is peeking out',
  ];
  for (const input of positives) {
    assert.equal(hideCueSignal(input), true, `expected true for: ${input}`);
  }

  const negatives = [
    '',
    null,
    undefined,
    'keep the toys inside the bin',
    'a wide smile',
    'she peeked at the clock',
    'seeking a quiet corner',
    'toss the soft ball',
  ];
  for (const input of negatives) {
    assert.equal(hideCueSignal(input), false, `expected false for: ${String(input)}`);
  }
});

test('heroEmoji covers all mapped categories, priority order, and fallback', () => {
  const cases = [
    ['dinosaurs', '🦕'],
    ['DINO world', '🦕'],
    ['wooden blocks', '🧱'],
    ['build a tower', '🧱'],
    ['soup pot', '🍲'],
    ['play kitchen', '🍲'],
    ['red car', '🚗'],
    ['dump truck', '🚗'],
    ['toy train', '🚗'],
    ['soap bubble', '🫧'],
    ['water play', '🫧'],
    ['splash puddle', '🫧'],
    ['sleepy cat', '🐱'],
    ['little kitten', '🐱'],
    ['silly song', '🎵'],
    ['sing along', '🎵'],
    ['music box', '🎵'],
    ['dance party', '🎵'],
    ['board book', '📖'],
    ['short story', '📖'],
    ['bouncy ball', '⚽'],
    ['friendly dog', '🐶'],
    ['tiny puppy', '🐶'],
    ['blue bird', '🐦'],
    ['gold fish', '🐠'],
    ['baby shark', '🐠'],
    ['big whale', '🐠'],
    ['paper plane', '🚀'],
    ['moon rocket', '🚀'],
    ['outer space', '🚀'],
    ['lost sock', '🧦'],
    ['brown shoe', '🧦'],
    ['crayons', '🌈'],
    ['', '🌈'],
    [null, '🌈'],
    [undefined, '🌈'],
  ];
  for (const [label, expected] of cases) {
    assert.equal(heroEmoji(label), expected, `label=${String(label)}`);
  }
  // Priority order: dino wins over car when both appear.
  assert.equal(heroEmoji('dino car'), '🦕');
  // Priority order: blocks win over ball when both appear.
  assert.equal(heroEmoji('blocks and ball'), '🧱');
});

test('knownInterest respects slot precedence and filters generic placeholders', () => {
  assert.equal(knownInterest(undefined), null);
  assert.equal(knownInterest({ start: 0 }), null);
  assert.equal(
    knownInterest({
      start: 0,
      flex: { interest: 'trains' },
      intake: { interest: 'dinosaurs' },
    }),
    'trains'
  );
  assert.equal(
    knownInterest({
      start: 0,
      intake: { interest: 'blocks' },
      flex: { materials: 'spoons' },
    }),
    'blocks'
  );
  assert.equal(
    knownInterest({
      start: 0,
      flex: { materials: 'wooden spoons' },
    }),
    'wooden spoons'
  );
  // Generic placeholders should be ignored as unknown.
  assert.equal(
    knownInterest({
      start: 0,
      intake: { interest: 'playing together' },
    }),
    null
  );
  assert.equal(
    knownInterest({
      start: 0,
      intake: { interest: 'a favorite toy' },
    }),
    null
  );
});

test('seatedNoToyContext matches restaurant and seated/no-toy qualifiers', () => {
  assert.equal(seatedNoToyContext(''), false);
  assert.equal(seatedNoToyContext(undefined), false);
  assert.equal(seatedNoToyContext('At a restaurant waiting for food'), true);
  assert.equal(seatedNoToyContext('seated and quiet right now'), true);
  assert.equal(seatedNoToyContext('seated with no toys'), true);
  assert.equal(seatedNoToyContext('seated, no materials here'), true);
  assert.equal(seatedNoToyContext('seated, hands and voices only'), true);
  assert.equal(seatedNoToyContext('seated, voices only'), true);
  assert.equal(seatedNoToyContext('no toy while we stay seated'), true);
  // Document current regex behavior: global seated + no toys match across sentences.
  assert.equal(seatedNoToyContext('no toys at home. later we are seated'), true);
  // Negatives: seated without any quiet/no-toy qualifier, or no-toy without seated/restaurant.
  assert.equal(seatedNoToyContext('seated on the grass'), false);
  assert.equal(seatedNoToyContext('no toys at home on the floor'), false);
});
