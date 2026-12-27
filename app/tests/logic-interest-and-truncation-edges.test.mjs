import test from 'node:test';
import assert from 'node:assert/strict';
import {
  repairTruncatedPlay,
  playIsTruncated,
  knownInterest,
  seatedNoToyContext,
  cleanInterest,
  interestItems,
  cleanInterestCandidate,
  interestUpdate,
  heroEmoji,
} from '../src/logic.ts';

test('repairTruncatedPlay handles empty, whitespace, and non-string inputs', () => {
  assert.equal(repairTruncatedPlay(''), '');
  assert.equal(repairTruncatedPlay('   \n\t  '), '');
  assert.equal(repairTruncatedPlay(undefined), '');
  assert.equal(repairTruncatedPlay(null), '');
});

test('repairTruncatedPlay strips dangling tails, preserves quotes, and caps iterations at 6', () => {
  assert.equal(repairTruncatedPlay('tap the drum and'), 'Tap the drum.');
  assert.equal(repairTruncatedPlay('wave at the window, with:'), 'Wave at the window.');
  assert.equal(repairTruncatedPlay('hop to the rug and then into the'), 'Hop to the rug.');
  assert.equal(repairTruncatedPlay('sing softly. then clap and'), 'Sing softly. Then clap.');
  assert.equal(repairTruncatedPlay('roll the ball and Say: "Go!"'), 'Roll the ball Say: "Go!"');
  assert.equal(repairTruncatedPlay('say "hello there"'), 'Say "hello there"');
  assert.equal(repairTruncatedPlay('wave hi!”'), 'Wave hi!”');
  assert.equal(repairTruncatedPlay('clap! jump?'), 'Clap! Jump?');
  assert.equal(repairTruncatedPlay('and or but with to for the'), 'And.');
  assert.equal(repairTruncatedPlay('pat them knees and watch them eyes and'), 'Pat their knees and watch their eyes.');
  assert.equal(repairTruncatedPlay('a'), 'A.');
});

test('playIsTruncated detects empty, dangling tails, and Say: boundaries without false positives', () => {
  assert.equal(playIsTruncated(''), true);
  assert.equal(playIsTruncated('   '), true);
  assert.equal(playIsTruncated('tap the drum and'), true);
  assert.equal(playIsTruncated('wave to the...'), true);
  assert.equal(playIsTruncated('put it in!'), true);
  assert.equal(playIsTruncated('give it to Say: "Mine!"'), true);
  assert.equal(playIsTruncated('stand on the mat.'), false);
  assert.equal(playIsTruncated('land gently and butter the toast.'), false);
  assert.equal(playIsTruncated('Roll the car and stop!'), false);
});

test('cleanInterest strips prefixes, trailing constraints, deduplicates, and caps at 3 items', () => {
  assert.equal(cleanInterest(null), null);
  assert.equal(cleanInterest(undefined), null);
  assert.equal(cleanInterest('   '), null);
  assert.equal(cleanInterest('skip'), null);
  assert.equal(cleanInterest('playing together'), null);
  assert.equal(cleanInterest('a story'), null);
  assert.equal(
    cleanInterest('she loves making pretend soup, blocks, and blocks, no toys please'),
    'pretend soup, blocks'
  );
  assert.equal(
    cleanInterest('he is into trains, cars, boats, and rockets before bed'),
    'trains, cars, boats'
  );
  assert.equal(cleanInterest('loves dinosaurs!'), 'dinosaurs');
});

test('interestItems falls back to a favorite toy and removes trailing modifiers', () => {
  assert.deepEqual(interestItems(null), ['a favorite toy']);
  assert.deepEqual(interestItems('skip'), ['a favorite toy']);
  assert.deepEqual(interestItems('no materials'), ['a favorite toy']);
  assert.deepEqual(
    interestItems('duplo trains again, blocks this time, duplo trains again, balls'),
    ['duplo trains', 'blocks', 'balls']
  );
  assert.deepEqual(
    interestItems('duplo trains again please, blocks this time, balls'),
    ['duplo trains']
  );
  assert.deepEqual(
    interestItems('duplo trains, blocks quieter, balls'),
    ['duplo trains', 'blocks']
  );
});

test('cleanInterestCandidate rejects instructions, distress, short strings, and clips unicode safely', () => {
  assert.equal(cleanInterestCandidate(''), null);
  assert.equal(cleanInterestCandidate('a'), null);
  assert.equal(cleanInterestCandidate('a little story this time'), null);
  assert.equal(cleanInterestCandidate('not yet'), null);
  assert.equal(cleanInterestCandidate('did it alone'), null);
  assert.equal(cleanInterestCandidate("I'm failing at bedtime"), null);
  assert.equal(cleanInterestCandidate('melting down in the kitchen'), null);
  assert.equal(
    cleanInterestCandidate('playing with wooden trains what can we play?'),
    'wooden trains'
  );
  assert.equal(
    cleanInterestCandidate('blue dinosaurs in a waiting room with no toys'),
    'blue dinosaurs'
  );
  assert.equal(
    cleanInterestCandidate('stacking cups for 5 min please'),
    'stacking cups'
  );

  const longWithEmoji = `${'a'.repeat(119)}😀`;
  const clipped = cleanInterestCandidate(longWithEmoji);
  assert.equal(clipped.length, 119);
  assert.equal(clipped, 'a'.repeat(119));
});

test('interestUpdate handles explicit updates, negations, time tails, and dangerous items', () => {
  assert.equal(interestUpdate('just saying hi'), null);
  assert.equal(interestUpdate('she is not into blocks anymore'), null);
  assert.equal(interestUpdate("doesn't like trains"), null);
  assert.equal(interestUpdate('no longer loves dinosaurs'), null);
  assert.equal(interestUpdate('update her interest to wooden trains'), 'wooden trains');
  assert.equal(interestUpdate('set interest to bubbles for 5 min'), 'bubbles');
  assert.equal(interestUpdate('my 2-year-old really loves fire trucks, we only have 2 minutes'), 'fire trucks');
  assert.equal(interestUpdate('obsessed with frogs and 10 min left'), 'frogs');
  assert.equal(interestUpdate('she is into marbles'), null);
  assert.equal(interestUpdate('he loves coins and beads'), null);
  assert.equal(interestUpdate('my toddler loves batteries'), null);
});

test('knownInterest applies slot precedence and ignores generic defaults', () => {
  assert.equal(knownInterest(undefined), null);
  assert.equal(knownInterest({ start: 0, intake: { interest: 'playing together' } }), null);
  assert.equal(knownInterest({ start: 0, intake: { interest: 'a favorite toy' } }), null);
  assert.equal(
    knownInterest({
      start: 0,
      flex: { interest: 'rockets', materials: 'cups' },
      intake: { interest: 'dinosaurs' },
    }),
    'rockets'
  );
  assert.equal(
    knownInterest({
      start: 0,
      flex: { materials: 'wooden spoons' },
      intake: { interest: 'dinosaurs' },
    }),
    'dinosaurs'
  );
  assert.equal(
    knownInterest({ start: 0, flex: { materials: 'wooden spoons' } }),
    'wooden spoons'
  );
});

test('seatedNoToyContext matches restaurant and seated no-toy contexts only', () => {
  assert.equal(seatedNoToyContext(''), false);
  assert.equal(seatedNoToyContext('seated at the kitchen table'), false);
  assert.equal(seatedNoToyContext('Waiting at a restaurant booth'), true);
  assert.equal(seatedNoToyContext('she is seated and needs voices only'), true);
  assert.equal(seatedNoToyContext('no toys right now while seated'), true);
  assert.equal(seatedNoToyContext('seated quietly with no materials'), true);
});

test('heroEmoji maps all categories case-insensitively and falls back to rainbow', () => {
  const cases = [
    ['DINOSAUR', '🦕'],
    ['wooden blocks', '🧱'],
    ['build a tower', '🧱'],
    ['pretend soup', '🍲'],
    ['toy truck', '🚗'],
    ['puddle splash', '🫧'],
    ['little kitten', '🐱'],
    ['dance song', '🎵'],
    ['picture book', '📖'],
    ['bouncy ball', '⚽'],
    ['puppy dog', '🐶'],
    ['robin bird', '🐦'],
    ['shark bath', '🐠'],
    ['space rocket', '🚀'],
    ['silly sock', '🧦'],
    ['dinosaur truck', '🦕'],
    ['magnets', '🌈'],
    [null, '🌈'],
    [undefined, '🌈'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(heroEmoji(input), expected, `heroEmoji(${String(input)})`);
  }
});
