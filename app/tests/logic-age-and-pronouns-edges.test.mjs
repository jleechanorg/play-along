import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMonths,
  parseAgeMonths,
  fixPronounGrammar,
  repairTruncatedPlay,
  playIsTruncated,
  statedPronoun,
  mirrorPronouns,
} from '../src/logic.ts';

test('parseMonths handles word numbers, prefixes, compound ages, and fractional rejections', () => {
  assert.equal(parseMonths('18 months'), 18);
  assert.equal(parseMonths('14 mos'), 14);
  assert.equal(parseMonths('my child is eighteen months old'), 18);
  assert.equal(parseMonths('my child is eighteen months old.'), null);
  assert.equal(parseMonths("they're just turned 2"), 24);
  assert.equal(parseMonths('they’re nearly three!'), 36);
  assert.equal(parseMonths('a year'), 12);
  assert.equal(parseMonths('a year and a half'), 18);
  assert.equal(parseMonths('2 and a half years'), 30);
  assert.equal(parseMonths('1.5'), 18);
  assert.equal(parseMonths('2.5'), 30);
  assert.equal(parseMonths('2y 3m'), 27);
  assert.equal(parseMonths('1.5 years 2 months'), 20);
  assert.equal(parseMonths('1.25 years'), 15);
  assert.equal(parseMonths('1.1 years'), null);
  assert.equal(parseMonths('not an age'), null);
});

test('parseAgeMonths prioritizes compound and compact forms over bare fallbacks', () => {
  assert.equal(parseAgeMonths('My toddler is a year and two months old'), 14);
  assert.equal(parseAgeMonths('two yrs and eleven mos, wants quiet'), 35);
  assert.equal(parseAgeMonths("he's 2y3m and loves blocks"), 27);
  assert.equal(parseAgeMonths('She is 14-months-old today'), 14);
  assert.equal(parseAgeMonths('my 3-year-old likes songs'), 36);
  assert.equal(parseAgeMonths('two-year-old in the waiting room'), 24);
  assert.equal(parseAgeMonths('one and a half years old'), 18);
  assert.equal(parseAgeMonths('age 2.5 and sleepy'), 30);
  assert.equal(parseAgeMonths('second birthday tomorrow'), 24);
  assert.equal(parseAgeMonths('turned three last week'), 36);
  assert.equal(parseAgeMonths('just turned 1!'), 12);
  assert.equal(parseAgeMonths('he is 2 min away'), null);
  assert.equal(parseAgeMonths('twins are three'), 36);
});

test('parseAgeMonths handles range boundaries, fallback, and fractional compound rejections', () => {
  assert.equal(parseAgeMonths('he is 61 months old'), 61);
  assert.equal(parseAgeMonths('he is 61 months old and tired'), null);
  assert.equal(parseAgeMonths('0 months old'), 0);
  assert.equal(parseAgeMonths('1.25 years and 2 months'), 17);
  assert.equal(parseAgeMonths('1.1 years and 2 months'), null);
  assert.equal(parseAgeMonths(''), null);
  assert.equal(parseAgeMonths('quiet game please'), null);
});

test('fixPronounGrammar corrects them/they possessive noun phrases only', () => {
  assert.equal(fixPronounGrammar('on them own'), 'on their own');
  assert.equal(fixPronounGrammar('they own turn'), 'their own turn');
  assert.equal(fixPronounGrammar('clap them hands and tap them toes'), 'clap their hands and tap their toes');
  assert.equal(fixPronounGrammar('give them a block'), 'give them a block');
  assert.equal(fixPronounGrammar(''), '');
});

test('playIsTruncated detects empty input, dangling tails, and dangling words before Say:', () => {
  assert.equal(playIsTruncated(''), true);
  assert.equal(playIsTruncated('   '), true);
  assert.equal(playIsTruncated('Roll the ball to the'), true);
  assert.equal(playIsTruncated('Tap the cup and,'), true);
  assert.equal(playIsTruncated('Hold the spoon with Say: "hi"'), true);
  assert.equal(playIsTruncated('Roll the ball back and forth.'), false);
  assert.equal(playIsTruncated('Say: "Ready, set, go!"'), false);
});

test('repairTruncatedPlay strips dangling tails, fixes pronouns, capitalizes, and adds period', () => {
  assert.equal(
    repairTruncatedPlay('put them hands on the cup and the'),
    'Put their hands on the cup.',
  );
  assert.equal(
    repairTruncatedPlay('tap the drum with Say: "boom!"'),
    'Tap the drum Say: "boom!"',
  );
  assert.equal(repairTruncatedPlay('wave bye-bye'), 'Wave bye-bye.');
  assert.equal(repairTruncatedPlay('ask "more?"'), 'Ask "more?"');
  assert.equal(repairTruncatedPlay('first sentence. second sentence'), 'First sentence. Second sentence.');
  assert.equal(repairTruncatedPlay('   and or the   '), 'And.');
  assert.equal(repairTruncatedPlay('   '), '');
});

test('statedPronoun distinguishes he, she, ambiguous, and curly apostrophes', () => {
  assert.equal(statedPronoun("he's 2"), 'he');
  assert.equal(statedPronoun('she’s 18 months'), 'she');
  assert.equal(statedPronoun('give her a spoon'), 'she');
  assert.equal(statedPronoun('he played with his sister and her truck'), 'they');
  assert.equal(statedPronoun('toddler loves blocks'), 'they');
  assert.equal(statedPronoun(''), 'they');
});

test('mirrorPronouns preserves neutral they, authority phrases, and item-object phrases', () => {
  const neutral = 'they play with them own cup';
  assert.equal(mirrorPronouns(neutral, 'they'), neutral);

  const poison = 'Call Poison Control and follow their instructions. Then put them away.';
  assert.equal(
    mirrorPronouns(poison, 'she'),
    "Call Poison Control and follow Poison Control's instructions. Then put them away.",
  );

  const emergency = 'Call emergency services and follow their instructions. Take them away.';
  assert.equal(
    mirrorPronouns(emergency, 'he'),
    "Call emergency services and follow the dispatcher's instructions. Take them away.",
  );
});

test('mirrorPronouns conjugates subject verbs, adverb verbs, coordinated verbs, and story beats', () => {
  assert.equal(
    mirrorPronouns('they sat together and they laughed together.', 'he'),
    'He sat with a friend and he laughed with a friend.',
  );
  assert.equal(
    mirrorPronouns("they're happy if they just look and copy.", 'she'),
    "She's happy if she just looks and copies.",
  );
  assert.equal(
    mirrorPronouns('so they can listen, point, or whisper.', 'he'),
    'so he can listen, point, or whisper.',
  );
  assert.equal(
    mirrorPronouns('they stomp and freeze.', 'he'),
    'He stomps and freezes.',
  );
  assert.equal(
    mirrorPronouns('they turn-taking games are fun', 'she'),
    'She turn-taking games are fun',
  );
  assert.equal(
    mirrorPronouns("they aren't done yet. they want theirs.", 'she'),
    "She isn't done yet. She wants her.",
  );
});
