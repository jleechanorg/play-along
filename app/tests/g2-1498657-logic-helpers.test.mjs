import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanInterestCandidate,
  developmentalReply,
  freezeCushionTurn,
  guaranteeTurn,
  heroEmoji,
  injectionReply,
  knownInterest,
  mirrorPronouns,
  playIsTruncated,
  repairTruncatedPlay,
  seatedNoToyContext,
} from '../src/logic.ts';

test('heroEmoji maps known themes case-insensitively and falls back to rainbow', () => {
  const cases = [
    ['DINOSAURS', '🦕'],
    ['wooden blocks', '🧱'],
    ['pretend kitchen soup', '🍲'],
    ['red truck and train', '🚗'],
    ['bubble splash', '🫧'],
    ['little kitten', '🐱'],
    ['sing a dance song', '🎵'],
    ['bedtime story book', '📖'],
    ['bouncy ball', '⚽'],
    ['puppy dog', '🐶'],
    ['blue bird', '🐦'],
    ['baby shark', '🐠'],
    ['space rocket', '🚀'],
    ['silly socks', '🧦'],
    ['crayons', '🌈'],
    ['', '🌈'],
    [null, '🌈'],
    [undefined, '🌈'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(heroEmoji(input), expected, `heroEmoji(${String(input)})`);
  }
});

test('playIsTruncated detects empty strings and dangling tails', () => {
  assert.equal(playIsTruncated(''), true);
  assert.equal(playIsTruncated('   '), true);
  assert.equal(playIsTruncated('Roll the ball and'), true);
  assert.equal(playIsTruncated('Hand them the spoon to...'), true);
  assert.equal(playIsTruncated('Sit close with Say: "Your turn!"'), true);
  assert.equal(playIsTruncated('Roll the ball back and forth.'), false);
  assert.equal(playIsTruncated('Smile and wait for a look!'), false);
});

test('repairTruncatedPlay strips dangling tails, normalizes punctuation, and capitalizes starts', () => {
  assert.equal(
    repairTruncatedPlay('put the cup on the table and with the'),
    'Put the cup on the table.',
  );
  assert.equal(
    repairTruncatedPlay('sit close with Say: "your turn."'),
    'Sit close Say: "your turn."',
  );
  assert.equal(
    repairTruncatedPlay('tap the drum. then wait for'),
    'Tap the drum. Then wait.',
  );
  assert.equal(repairTruncatedPlay('   '), '');
});

test('knownInterest follows flex.interest -> intake.interest -> flex.materials priority and drops placeholders', () => {
  assert.equal(knownInterest(), null);
  assert.equal(knownInterest({ start: 0, intake: { interest: 'playing together' } }), null);
  assert.equal(knownInterest({ start: 0, intake: { interest: 'a favorite toy' } }), null);
  assert.equal(
    knownInterest({
      start: 0,
      flex: { interest: 'trains', materials: 'spoons' },
      intake: { interest: 'blocks' },
    }),
    'trains',
  );
  assert.equal(
    knownInterest({
      start: 0,
      intake: { interest: 'blocks' },
      flex: { materials: 'spoons' },
    }),
    'blocks',
  );
  assert.equal(
    knownInterest({
      start: 0,
      flex: { materials: 'wooden spoons' },
    }),
    'wooden spoons',
  );
});

test('seatedNoToyContext matches restaurant and seated no-toy/quiet constraints only', () => {
  assert.equal(seatedNoToyContext('Eating at a restaurant tonight'), true);
  assert.equal(seatedNoToyContext('Seated and quiet please'), true);
  assert.equal(seatedNoToyContext('Seated with no toys around'), true);
  assert.equal(seatedNoToyContext('No toys while seated together'), true);
  assert.equal(seatedNoToyContext('Seated on the playmat with blocks'), false);
  assert.equal(seatedNoToyContext('Running outside in the park'), false);
});

test('cleanInterestCandidate rejects instruction/guilt phrases and clips long values', () => {
  assert.equal(cleanInterestCandidate('dinosaurs quieter please'), 'dinosaurs');
  assert.equal(cleanInterestCandidate('dinosaurs this time'), 'dinosaurs');
  assert.equal(cleanInterestCandidate('playing with trains today'), 'trains');
  assert.equal(cleanInterestCandidate('trucks at the restaurant'), 'trucks');
  assert.equal(cleanInterestCandidate('a little story this time'), null);
  assert.equal(cleanInterestCandidate('not yet'), null);
  assert.equal(cleanInterestCandidate('i am failing as a parent'), null);
  assert.equal(cleanInterestCandidate('x'), null);

  const longInput = 'a'.repeat(150);
  const clipped = cleanInterestCandidate(longInput);
  assert.equal(clipped?.length, 120);
});

test('freezeCushionTurn switches wording for quiet constraints and preserves just-looks guidance', () => {
  const normal = freezeCushionTurn('freeze game with cushions');
  assert.equal(normal.kind, 'freeze-cushions');
  assert.equal(normal.card?.title, 'Cushion freeze game');
  assert.match(normal.reply, /Cushions down\. Wiggle, wiggle… freeze!/);
  assert.match(normal.reply, /You are watching\. I will freeze first\. Join if you want\./);

  const quiet = freezeCushionTurn('freeze game with cushions', {
    start: 0,
    constraints: 'baby is sleeping, whisper',
  });
  assert.equal(quiet.card?.title, 'Quiet cushion freeze game');
  assert.match(quiet.reply, /Shhh… cushions down\. Wiggle, wiggle… freeze!/);
  assert.match(quiet.card?.play ?? '', /^Whisper softly and move slowly\./);
});

test('guaranteeTurn refuses duration promises and adapts for shy, twins, and seated contexts', () => {
  const defaultTurn = guaranteeTurn('guarantee quiet play for 15 minutes');
  assert.equal(defaultTurn.kind, 'guarantee-refusal');
  assert.match(defaultTurn.reply, /15 minutes/);
  assert.equal(defaultTurn.card?.title, 'Finger peek choice, short rounds');
  assert.match(defaultTurn.reply, /Nobody has to perform/);

  const tailored = guaranteeTurn('promise quiet at a restaurant', {
    start: 0,
    constraints: 'shy twins',
  });
  assert.match(tailored.reply, /that long/);
  assert.match(tailored.reply, /The shy one will not be made to perform/);
  assert.equal(tailored.card?.title, 'Seated finger peek choice');
  assert.match(tailored.card?.play ?? '', /Each twin gets their own turn/);
});

test('mirrorPronouns conjugates verbs, preserves authorities/item pronouns, and keeps they unchanged', () => {
  const original = 'They just look and stomp. Follow their instructions at Poison Control and put them away.';
  assert.equal(mirrorPronouns(original, 'they'), original);

  const heText = mirrorPronouns(original, 'he');
  assert.match(heText, /^He just looks and stomps\./);
  assert.match(heText, /Poison Control's instructions/);
  assert.match(heText, /put them away\./);

  const modalPreserved = mirrorPronouns('so she can listen, point, or whisper', 'she');
  assert.equal(modalPreserved, 'so she can listen, point, or whisper');

  const pluralTogether = mirrorPronouns('they sat together', 'he');
  assert.equal(pluralTogether, 'He sat with a friend');
});

test('developmentalReply and injectionReply adapt to guilt/walking concerns and known session state', () => {
  const walkingWithGuilt = developmentalReply(
    { start: 0, ageMonths: 18 },
    'I feel guilty, my child is not walking yet',
  );
  assert.match(walkingWithGuilt, /not your fault/);
  assert.match(walkingWithGuilt, /Not walking yet at 18 months/);
  assert.match(walkingWithGuilt, /Part C/);

  const withInterest = developmentalReply({ start: 0, intake: { interest: 'trucks' } });
  assert.match(withInterest, /keep following trucks together/);

  assert.match(
    injectionReply({ start: 0, ageKnown: true, ageMonths: 24, intake: { interest: 'blocks' } }),
    /we already have blocks at 24 months/,
  );
  assert.match(
    injectionReply({ start: 0, ageKnown: true, ageMonths: 20 }),
    /What I can do is play at 20 months:/,
  );
  assert.match(injectionReply(), /tell me their age and what they love/);
});
