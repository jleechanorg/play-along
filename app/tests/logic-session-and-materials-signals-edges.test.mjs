import test from 'node:test';
import assert from 'node:assert/strict';
import {
  heroEmoji,
  noMaterialsSignal,
  waitingRoomSignal,
  preferenceNoToySignal,
  noToySignal,
  noNewGameSignal,
  noVariationsSignal,
  bedtimeSignal,
} from '../src/logic.ts';

test('heroEmoji maps all documented interest categories case-insensitively', () => {
  const cases = [
    ['Dinosaurs', '🦕'],
    ['wooden blocks', '🧱'],
    ['build a tower', '🧱'],
    ['dino soup', '🦕'],
    ['pretend soup', '🍲'],
    ['kitchen helper', '🍲'],
    ['cook together', '🍲'],
    ['race car', '🚗'],
    ['fire truck', '🚗'],
    ['train track', '🚗'],
    ['bubbles', '🫧'],
    ['water table', '🫧'],
    ['puddle jump', '🫧'],
    ['splash time', '🫧'],
    ['cat', '🐱'],
    ['little kitten', '🐱'],
    ['sing a song', '🎵'],
    ['music time', '🎵'],
    ['dance party', '🎵'],
    ['picture book', '📖'],
    ['bedtime story', '📖'],
    ['soccer ball', '⚽'],
    ['dog', '🐶'],
    ['puppy', '🐶'],
    ['blue bird', '🐦'],
    ['goldfish', '🐠'],
    ['shark', '🐠'],
    ['whale', '🐠'],
    ['airplane', '🚀'],
    ['rocket ship', '🚀'],
    ['outer space', '🚀'],
    ['fuzzy sock', '🧦'],
    ['rain shoe', '🧦'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(heroEmoji(input), expected, `heroEmoji(${JSON.stringify(input)})`);
  }
});

test('heroEmoji honors rule precedence and falls back to rainbow for empty or unknown inputs', () => {
  assert.equal(heroEmoji('dino blocks soup'), '🦕');
  assert.equal(heroEmoji('block soup kitchen'), '🧱');
  assert.equal(heroEmoji('soup train'), '🍲');
  assert.equal(heroEmoji('car bubbles'), '🚗');
  assert.equal(heroEmoji('water cat'), '🫧');
  assert.equal(heroEmoji(''), '🌈');
  assert.equal(heroEmoji(null), '🌈');
  assert.equal(heroEmoji(undefined), '🌈');
  assert.equal(heroEmoji('clay sculpting'), '🌈');
});

test('noMaterialsSignal matches all no-material phrases and rejects unrelated notes', () => {
  const positives = [
    'no materials right now',
    'No Toy on hand',
    'we have no toys today',
    'nothing to play with',
    'without a toy',
    'without any toys',
    'without materials',
    'no prop available',
    'no props here',
    'in the waiting room',
    'just our hands and voices',
    'hands and voices only',
  ];
  for (const text of positives) {
    assert.equal(noMaterialsSignal(text), true, `expected true: ${text}`);
  }

  const negatives = [
    '',
    'no blocks today',
    'no cars around',
    'we have plenty of toys',
    'piano toy on the mat',
    'waiting for dinner',
  ];
  for (const text of negatives) {
    assert.equal(noMaterialsSignal(text), false, `expected false: ${text}`);
  }
});

test('waitingRoomSignal matches waiting room phrase with word boundaries only', () => {
  assert.equal(waitingRoomSignal('waiting room'), true);
  assert.equal(waitingRoomSignal('Stuck in a WAITING ROOM for 20 min'), true);
  assert.equal(waitingRoomSignal('waiting'), false);
  assert.equal(waitingRoomSignal('living room'), false);
  assert.equal(waitingRoomSignal('waiting for the room'), false);
  assert.equal(waitingRoomSignal(''), false);
});

test('preferenceNoToySignal matches explicit toy/block/prop exclusions', () => {
  const positives = [
    'no block',
    'no blocks please',
    'NO TOY',
    'no toys',
    'no materials',
    'no prop',
    'no props',
    'without a block',
    'without any blocks',
    'without toys',
    'without materials',
  ];
  for (const text of positives) {
    assert.equal(preferenceNoToySignal(text), true, `expected true: ${text}`);
  }

  const negatives = [
    '',
    'waiting room',
    'hands and voices only',
    'nothing to play with',
    'no songs right now',
    'stacking blocks happily',
  ];
  for (const text of negatives) {
    assert.equal(preferenceNoToySignal(text), false, `expected false: ${text}`);
  }
});

test('noToySignal combines disengagement, no-materials, and preference branches', () => {
  assert.equal(noToySignal('waiting room'), true);
  assert.equal(noToySignal('no blocks please'), true);
  assert.equal(noToySignal('walked away from the rug'), true);
  assert.equal(noToySignal('smiling in the waiting room'), true);
  assert.equal(noToySignal('laughing with no blocks'), true);
  assert.equal(noToySignal('smiling and kept playing'), false);
  assert.equal(noToySignal('playing happily with trains'), false);
  assert.equal(noToySignal(''), false);
});

test('noNewGameSignal matches opt-out phrases and punctuation boundaries', () => {
  const positives = [
    'no new game',
    'no more games',
    'no game please',
    "don't offer anything",
    'dont offer a game',
    'do not offer suggestions',
    "don't suggest another one",
    'do not suggest anything',
    'stop suggesting ideas',
    'no suggestions right now',
    'just calm please',
    'just help me calm down',
    'no game, just breathe',
    'no game.',
  ];
  for (const text of positives) {
    assert.equal(noNewGameSignal(text), true, `expected true: ${text}`);
  }

  const negatives = [
    '',
    'no game',
    'no games tonight',
    'new game please',
    'can you offer a new game',
    'calm song game',
  ];
  for (const text of negatives) {
    assert.equal(noNewGameSignal(text), false, `expected false: ${text}`);
  }
});

test('noVariationsSignal matches all variation opt-out phrasings', () => {
  const positives = [
    'no variations',
    'no more variations',
    "don't give me variations",
    'dont want variations',
    'do not give me variations',
    'do not want variations',
    'not interested in variations',
    'stop with the variations',
    'no variation please',
  ];
  for (const text of positives) {
    assert.equal(noVariationsSignal(text), true, `expected true: ${text}`);
  }

  const negatives = [
    '',
    'give me variations',
    'try another variation',
    'no variation',
    'different game please',
  ];
  for (const text of negatives) {
    assert.equal(noVariationsSignal(text), false, `expected false: ${text}`);
  }
});

test('bedtimeSignal detects bedtime and wind-down cues without false positives', () => {
  const positives = [
    'bedtime routine',
    'Before bed story',
    'quiet game before sleep',
    "she won't settle tonight",
    'he wont settle down',
    'time to wind down',
  ];
  for (const text of positives) {
    assert.equal(bedtimeSignal(text), true, `expected true: ${text}`);
  }

  const negatives = [
    '',
    'under the bed',
    'morning play time',
    'naptime already ended',
    'sleepy bear toy',
  ];
  for (const text of negatives) {
    assert.equal(bedtimeSignal(text), false, `expected false: ${text}`);
  }
});
