import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMonths,
  parseAgeMonths,
  cleanInterest,
  interestItems,
  knownInterest,
  cleanInterestCandidate,
  interestUpdate,
  heroEmoji,
} from '../src/logic.ts';

test('parseMonths handles word numbers, prefixes, suffixes, halves, and compounds', () => {
  assert.equal(parseMonths('14'), 14);
  assert.equal(parseMonths('14 months'), 14);
  assert.equal(parseMonths('14 mos'), 14);
  assert.equal(parseMonths('14m'), 14);
  assert.equal(parseMonths('1'), 12);
  assert.equal(parseMonths('2'), 24);
  assert.equal(parseMonths('3'), 36);
  assert.equal(parseMonths('1.5'), 18);
  assert.equal(parseMonths('2.5'), 30);
  assert.equal(parseMonths('3.5'), 42);
  assert.equal(parseMonths('a year'), 12);
  assert.equal(parseMonths('a year and a half'), 18);
  assert.equal(parseMonths('2 and a half'), 30);
  assert.equal(parseMonths('2 and a half years'), 30);
  assert.equal(parseMonths('two years and three months'), 27);
  assert.equal(parseMonths('1y6m'), 18);
  assert.equal(parseMonths('my child is eighteen months old'), 18);
  // Trailing punctuation prevents matching the end-anchored "old" suffix.
  assert.equal(parseMonths('my child is eighteen months old!'), null);
  assert.equal(parseMonths("they’re just turned two!"), 24);
  assert.equal(parseMonths("she is nearly three old"), 36);
  assert.equal(parseMonths("she's nearly three old"), null);
  assert.equal(parseMonths('he is almost 20 months?'), 20);
  assert.equal(parseMonths('1.5y'), 18);
  assert.equal(parseMonths('1.25y'), 15);
  assert.equal(parseMonths('1.1y'), null);
  assert.equal(parseMonths(''), null);
  assert.equal(parseMonths('not an age'), null);
});

test('parseAgeMonths resolves compound, compact, word, birthday, and bare-digit forms', () => {
  assert.equal(parseAgeMonths('She is a year and 4 months old'), 16);
  assert.equal(parseAgeMonths('He is 1.5 years and 2 months'), 20);
  assert.equal(parseAgeMonths('He is 1.1 years and 2 months'), null);
  assert.equal(parseAgeMonths('my daughter is 2y3m'), 27);
  assert.equal(parseAgeMonths('18-month-old who loves trucks'), 18);
  // Standalone out-of-range age falls through to parseMonths.
  assert.equal(parseAgeMonths('61 months old'), 61);
  // Out-of-range age inside a longer sentence is rejected by the 1..60 guard.
  assert.equal(parseAgeMonths('she is 61 months old and loves trucks'), null);
  assert.equal(parseAgeMonths('she is 61 months old'), 61);
  assert.equal(parseAgeMonths('0 months old and loves trucks'), null);
  assert.equal(parseAgeMonths('0 months old'), 0);
  assert.equal(parseAgeMonths('3-year-old'), 36);
  assert.equal(parseAgeMonths('four-year-old'), 48);
  assert.equal(parseAgeMonths('one and a half years old'), 18);
  assert.equal(parseAgeMonths('2.5 yo'), 30);
  assert.equal(parseAgeMonths('age 3 y/o'), 36);
  assert.equal(parseAgeMonths('just had his second birthday'), 24);
  assert.equal(parseAgeMonths('her third birthday is today'), 36);
  assert.equal(parseAgeMonths('first birthday tomorrow'), 12);
  assert.equal(parseAgeMonths("he's 2 minutes away"), null);
  assert.equal(parseAgeMonths("she's 3 and loves blocks"), 36);
  assert.equal(parseAgeMonths('twins are three'), 36);
  assert.equal(parseAgeMonths('16'), 16);
  assert.equal(parseAgeMonths(''), null);
});

test('cleanInterest, interestItems, and knownInterest normalize, deduplicate, and cap at 3', () => {
  assert.equal(cleanInterest('She loves dinosaurs, trucks, and trains, quiet please'), 'dinosaurs, trucks, trains');
  assert.equal(cleanInterest('making soup and playing with blocks and blocks and cars and dolls'), 'soup, blocks, cars');
  assert.equal(cleanInterest('no toys, skip, please'), null);
  assert.equal(cleanInterest(null), null);
  assert.deepEqual(interestItems(''), ['a favorite toy']);
  assert.deepEqual(interestItems('cats again, dogs this time, birds, fish'), ['cats', 'dogs', 'birds']);
  // cleanInterest truncates at trailing constraint tokens like "please".
  assert.deepEqual(interestItems('cats again please, dogs quieter, birds this time, fish'), ['cats']);
  assert.deepEqual(interestItems('a little story'), ['a favorite toy']);
  assert.equal(knownInterest({ start: 0, flex: { interest: 'trucks' }, intake: { interest: 'cats' } }), 'trucks');
  assert.equal(knownInterest({ start: 0, flex: { materials: 'blanket' } }), 'blanket');
  assert.equal(knownInterest({ start: 0, intake: { interest: 'playing together' }, flex: { materials: 'blanket' } }), null);
  assert.equal(knownInterest({ start: 0, intake: { interest: 'a favorite toy' } }), null);
  assert.equal(knownInterest(undefined), null);
});

test('cleanInterestCandidate rejects instructions, self-blame, and clips at 120 UTF-16 units safely', () => {
  assert.equal(cleanInterestCandidate('trains, what can we play?'), 'trains');
  assert.equal(cleanInterestCandidate('playing with wooden cars for 5 minute'), 'wooden cars');
  assert.equal(cleanInterestCandidate('playing with wooden cars only have blocks'), 'wooden cars');
  assert.equal(cleanInterestCandidate('a'), null);
  assert.equal(cleanInterestCandidate('a little story about dogs'), null);
  assert.equal(cleanInterestCandidate('not yet'), null);
  assert.equal(cleanInterestCandidate('did it alone'), null);
  assert.equal(cleanInterestCandidate('with help'), null);
  assert.equal(cleanInterestCandidate('feeling like a terrible mom'), null);
  assert.equal(cleanInterestCandidate('melting down on my lap'), null);
  const longWithEmoji = 'a'.repeat(119) + '🦕';
  const clipped = cleanInterestCandidate(longWithEmoji);
  assert.ok(clipped !== null);
  assert.ok(clipped.length <= 120);
  assert.equal(clipped, 'a'.repeat(119));
});

test('interestUpdate honors negations, prefixes, material splits, and danger filtering', () => {
  assert.equal(interestUpdate('update her interest to trains'), 'trains');
  assert.equal(interestUpdate('change interest is bubbles'), 'bubbles');
  assert.equal(interestUpdate('my 2-year-old toddler now loves rockets, we only have 5 minutes'), 'rockets');
  assert.equal(interestUpdate("she's really into kitchen soup and 10 minutes"), 'kitchen soup');
  assert.equal(interestUpdate('obsessed with firetrucks'), 'firetrucks');
  assert.equal(interestUpdate('not really into dinosaurs anymore'), null);
  assert.equal(interestUpdate('no longer loves blocks'), null);
  assert.equal(interestUpdate('she loves coins'), null);
  assert.equal(interestUpdate('just saying hello'), null);
});

test('heroEmoji maps known interest keywords and falls back to rainbow', () => {
  const cases = [
    ['dinosaurs', '🦕'],
    ['wooden blocks', '🧱'],
    ['kitchen soup', '🍲'],
    ['blue train', '🚗'],
    ['bubble splash', '🫧'],
    ['sleepy kitten', '🐱'],
    ['dance song', '🎵'],
    ['bedtime book', '📖'],
    ['red ball', '⚽'],
    ['puppy dog', '🐶'],
    ['tiny bird', '🐦'],
    ['whale shark', '🐠'],
    ['space rocket', '🚀'],
    ['fuzzy sock', '🧦'],
    ['rainbows', '🌈'],
    ['', '🌈'],
    [null, '🌈'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(heroEmoji(input), expected, String(input));
  }
});
