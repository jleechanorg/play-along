import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMonths,
  parseAgeMonths,
  fixPronounGrammar,
  repairTruncatedPlay,
  playIsTruncated,
  cleanInterest,
  interestItems,
  cleanInterestCandidate,
  interestUpdate,
  heroEmoji,
  explicitCountTarget,
  countWords,
  statedPronoun,
  contextAckParts,
  contextAck,
  mirrorPronouns,
  knownInterest,
  seatedNoToyContext,
} from '../src/logic.ts';

test('parseMonths handles word numbers, half-years, compounds, and rejects non-integers', () => {
  assert.equal(parseMonths('a year and a half'), 18);
  assert.equal(parseMonths('a year'), 12);
  assert.equal(parseMonths('My baby is fourteen months old'), 14);
  // Trailing period precedes "old$" strip, so "old." does not match.
  assert.equal(parseMonths('My baby is fourteen months old.'), null);
  assert.equal(parseMonths("they’re two and a half years"), 30);
  assert.equal(parseMonths('just turned 3'), 36);
  assert.equal(parseMonths('1.5'), 18);
  assert.equal(parseMonths('2y 4m'), 28);
  assert.equal(parseMonths('1.5 years 3 months'), 21);
  // 1.2 years = 14.4 months -> not an integer
  assert.equal(parseMonths('1.2 years'), null);
  assert.equal(parseMonths('18mos'), 18);
  assert.equal(parseMonths('banana'), null);
  assert.equal(parseMonths(''), null);
});

test('parseAgeMonths handles natural sentences, curly quotes, bounds, and minute guards', () => {
  assert.equal(parseAgeMonths('a year and three months old'), 15);
  assert.equal(parseAgeMonths('1.2 years 1 month'), null);
  assert.equal(parseAgeMonths('she’s 2y3m and loves blocks'), 27);
  assert.equal(parseAgeMonths('18-months-old wants bubbles'), 18);
  // Bare "72 months old" bypasses the 1..60 regex guards and falls back to parseMonths.
  assert.equal(parseAgeMonths('72 months old'), 72);
  assert.equal(parseAgeMonths('my child is 72 months old with blocks'), null);
  assert.equal(parseAgeMonths('2.5 yo'), 30);
  assert.equal(parseAgeMonths('age 3'), 36);
  assert.equal(parseAgeMonths('turned two last week'), 24);
  assert.equal(parseAgeMonths('first birthday tomorrow'), 12);
  assert.equal(parseAgeMonths('third birthday party'), 36);
  // Bare digit followed by "min"/"minute" must not be misread as age
  assert.equal(parseAgeMonths('he is 5 minutes from nap'), null);
  assert.equal(parseAgeMonths('twins are three'), 36);
  assert.equal(parseAgeMonths('no age mentioned here'), null);
});

test('fixPronounGrammar only rewrites possessive-noun and own patterns', () => {
  assert.equal(fixPronounGrammar('Let them own it'), 'Let their own it');
  assert.equal(fixPronounGrammar('Watch them hands and them feet'), 'Watch their hands and their feet');
  assert.equal(fixPronounGrammar('They own turn'), 'their own turn');
  assert.equal(fixPronounGrammar('Give them space'), 'Give them space');
  assert.equal(fixPronounGrammar(''), '');
});

test('playIsTruncated and repairTruncatedPlay strip dangling tails and capitalize', () => {
  assert.equal(playIsTruncated(''), true);
  assert.equal(playIsTruncated('   '), true);
  assert.equal(playIsTruncated('roll the ball and'), true);
  assert.equal(playIsTruncated('roll the ball and Say: "Go!"'), true);
  assert.equal(playIsTruncated('Roll the ball slowly.'), false);

  assert.equal(
    repairTruncatedPlay('clap them hands and Say: "Yay!"'),
    'Clap their hands Say: "Yay!"',
  );
  // Only a single dangling token before Say: is removed.
  assert.equal(
    repairTruncatedPlay('clap them hands and to the Say: "Yay!"'),
    'Clap their hands and to Say: "Yay!"',
  );
  assert.equal(
    repairTruncatedPlay('stack two blocks and with the'),
    'Stack two blocks.',
  );
  // Leading-space regex leaves a lone dangling word intact.
  assert.equal(repairTruncatedPlay('and or but'), 'And.');
  // Preserves closing quote without appending a redundant period
  assert.equal(repairTruncatedPlay('say "all done"'), 'Say "all done"');
  // Capitalizes subsequent sentence starts
  assert.equal(repairTruncatedPlay('tap twice. then pause'), 'Tap twice. Then pause.');
});

test('cleanInterest, interestItems, and knownInterest deduplicate, cap at 3, and drop stop words', () => {
  assert.equal(cleanInterest('She loves dinosaurs, blocks, and trains, no blocks please'), 'dinosaurs, blocks, trains');
  assert.equal(cleanInterest('blocks, blocks, cars, trains, bubbles'), 'blocks, cars, trains');
  assert.equal(cleanInterest('making soup and playing with trucks'), 'soup, trucks');
  assert.equal(cleanInterest('skip'), null);
  assert.equal(cleanInterest(null), null);

  assert.deepEqual(interestItems(''), ['a favorite toy']);
  assert.deepEqual(interestItems('no materials'), ['a favorite toy']);
  assert.deepEqual(interestItems('dinosaurs, bubbles'), ['dinosaurs', 'bubbles']);

  assert.equal(knownInterest({ start: 0, intake: { interest: 'playing together' } }), null);
  assert.equal(knownInterest({ start: 0, flex: { interest: 'trains' } }), 'trains');
  assert.equal(knownInterest({ start: 0, flex: { materials: 'socks' } }), 'socks');
});

test('cleanInterestCandidate and interestUpdate reject instructions, guilt, negations, and hazards', () => {
  assert.equal(cleanInterestCandidate('a little story this time'), null);
  assert.equal(cleanInterestCandidate('a'), null);
  assert.equal(cleanInterestCandidate('I am failing as a parent'), null);
  assert.equal(cleanInterestCandidate('dinosaurs quieter please'), 'dinosaurs');
  assert.equal(cleanInterestCandidate('trains for 5 min'), 'trains');

  assert.equal(interestUpdate("she's not into dinosaurs anymore"), null);
  assert.equal(interestUpdate('update interest to plastic bags'), null);
  assert.equal(interestUpdate('change her interest to bubbles and 5 minutes'), 'bubbles');
  assert.equal(interestUpdate('my toddler is obsessed with trains'), 'trains');
  assert.equal(interestUpdate('just saying hello'), null);
});

test('heroEmoji maps known themes case-insensitively and falls back to rainbow', () => {
  assert.equal(heroEmoji('DINOSAURS'), '🦕');
  assert.equal(heroEmoji('wooden blocks'), '🧱');
  assert.equal(heroEmoji('kitchen soup'), '🍲');
  assert.equal(heroEmoji('red train'), '🚗');
  assert.equal(heroEmoji('bubble bath'), '🫧');
  assert.equal(heroEmoji('outer space'), '🚀');
  assert.equal(heroEmoji('silly socks'), '🧦');
  assert.equal(heroEmoji('mystery feather'), '🌈');
  assert.equal(heroEmoji(null), '🌈');
});

test('seatedNoToyContext detects restaurant and seated no-toy framing only', () => {
  assert.equal(seatedNoToyContext('Waiting at a restaurant'), true);
  assert.equal(seatedNoToyContext('She is seated and needs a quiet game'), true);
  assert.equal(seatedNoToyContext('no toys, we are seated on the train'), true);
  assert.equal(seatedNoToyContext('Running around the park with a ball'), false);
});

test('explicitCountTarget and countWords handle compounds, bounds, and clamping', () => {
  assert.equal(explicitCountTarget('count to 5'), 5);
  assert.equal(explicitCountTarget('counting twenty-one'), 21);
  assert.equal(explicitCountTarget('three taps please'), 3);
  assert.equal(explicitCountTarget('claps up to twelve'), 12);
  // Unsupported values outside 2..30 must return null (including compound thirty-one)
  assert.equal(explicitCountTarget('count to thirty-one'), null);
  assert.equal(explicitCountTarget('count to 1'), null);
  assert.equal(explicitCountTarget('count to 31'), null);
  assert.equal(explicitCountTarget('no numbers here'), null);

  assert.equal(countWords(0), 'one');
  assert.equal(countWords(3), 'one, two, three');
  assert.equal(countWords(99).split(', ').length, 30);
  assert.equal(countWords(30).split(', ').at(-1), 'thirty');
});

test('statedPronoun, contextAckParts, and contextAck respect negations and subject scope', () => {
  assert.equal(statedPronoun('He’s happy'), 'he');
  assert.equal(statedPronoun('She loves bubbles'), 'she');
  // Mixed pronouns fall back to neutral "they"
  assert.equal(statedPronoun('She gave him the block'), 'they');
  assert.equal(statedPronoun('Just playing'), 'they');

  assert.deepEqual(contextAckParts('hands full of groceries'), []);
  assert.deepEqual(contextAckParts('she is exhausted'), []);
  assert.deepEqual(contextAckParts('not tired anymore and hands are free'), []);

  const combined = contextAck('Skeptical this works, my hands are full, and I am exhausted with her');
  assert.match(combined, /Fair to be skeptical/);
  assert.match(combined, /hands full/);
  assert.match(combined, /let her do the moving/);
  assert.ok(combined.endsWith('. '));
  assert.equal(contextAck('normal play note'), '');
});

test('mirrorPronouns preserves authority and item phrases while conjugating verbs', () => {
  assert.equal(mirrorPronouns('They play together', 'they'), 'They play together');
  assert.equal(
    mirrorPronouns('Call Poison Control and follow their instructions. Put them away.', 'she'),
    "Call Poison Control and follow Poison Control's instructions. Put them away.",
  );
  assert.equal(
    mirrorPronouns('Call emergency services and follow their instructions.', 'he'),
    "Call emergency services and follow the dispatcher's instructions.",
  );
  assert.equal(
    mirrorPronouns('They sat together. They just look and freeze.', 'he'),
    'He sat with a friend. He just looks and freezes.',
  );
  // Modal/infinitive prevents conjugating coordinated second verb
  assert.equal(
    mirrorPronouns('So they can listen, point, or whisper.', 'she'),
    'So she can listen, point, or whisper.',
  );
  // Hyphenated noun stays unconjugated
  assert.equal(
    mirrorPronouns('They turn-taking calmly.', 'he'),
    'He turn-taking calmly.',
  );
});
