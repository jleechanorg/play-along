import test from 'node:test';
import assert from 'node:assert/strict';
import {
  heroEmoji,
  pastaDrainSignal,
  waterCookingSignal,
  meltdownSignal,
  bedtimeSignal,
  noNewGameSignal,
  noVariationsSignal,
  climbingSignal,
  physicalDangerSignal,
  climbingQuestionSignal,
  priorityReply,
  localOnlySignal,
} from '../src/logic.ts';

test('heroEmoji maps all 14 keyword groups case-insensitively and falls back to rainbow', () => {
  const cases = [
    ['dinosaur rampage', '🦕'],
    ['Dino', '🦕'],
    ['wooden blocks', '🧱'],
    ['BUILD a tower', '🧱'],
    ['pretend soup', '🍲'],
    ['kitchen helper', '🍲'],
    ['toy car', '🚗'],
    ['big truck', '🚗'],
    ['choo choo train', '🚗'],
    ['soap bubbles', '🫧'],
    ['water pour', '🫧'],
    ['mud puddle', '🫧'],
    ['splash time', '🫧'],
    ['pet cat', '🐱'],
    ['kitten nap', '🐱'],
    ['silly song', '🎵'],
    ['sing together', '🎵'],
    ['music box', '🎵'],
    ['dance party', '🎵'],
    ['board book', '📖'],
    ['bedtime story', '📖'],
    ['red ball', '⚽'],
    ['dog bark', '🐶'],
    ['sleepy puppy', '🐶'],
    ['blue bird', '🐦'],
    ['gold fish', '🐠'],
    ['baby shark', '🐠'],
    ['big whale', '🐠'],
    ['paper plane', '🚀'],
    ['rocket ship', '🚀'],
    ['outer space', '🚀'],
    ['funny sock', '🧦'],
    ['left shoe', '🧦'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(heroEmoji(input), expected, `heroEmoji(${JSON.stringify(input)})`);
  }
  assert.equal(heroEmoji(''), '🌈');
  assert.equal(heroEmoji(null), '🌈');
  assert.equal(heroEmoji(undefined), '🌈');
  assert.equal(heroEmoji('magnets and spoons'), '🌈');
  // Precedence: earlier branch wins when multiple keywords appear
  assert.equal(heroEmoji('dino reading a book'), '🦕');
  assert.equal(heroEmoji('block car'), '🧱');
});

test('pastaDrainSignal covers all three disjunctions and rejects partial matches', () => {
  // Branch 1: drain/colander/pour off + pasta/noodles/spaghetti/pot/water
  assert.equal(pastaDrainSignal('I need to drain the pasta right now'), true);
  assert.equal(pastaDrainSignal('draining noodles in the sink'), true);
  assert.equal(pastaDrainSignal('holding a colander of spaghetti'), true);
  assert.equal(pastaDrainSignal('pour off the hot water'), true);
  assert.equal(pastaDrainSignal('pouring off the pot'), true);

  // Branch 2: pasta/noodles/spaghetti + both/two hands or hands full
  assert.equal(pastaDrainSignal('pasta is ready and both hands are busy'), true);
  assert.equal(pastaDrainSignal('noodles need two hands'), true);
  assert.equal(pastaDrainSignal('spaghetti, my hands are full'), true);
  assert.equal(pastaDrainSignal('spaghetti, hands full right now'), true);

  // Branch 3: both/two hands + hot/stove/oven/pan/pot
  assert.equal(pastaDrainSignal('both hands on the hot pan'), true);
  assert.equal(pastaDrainSignal('two hands at the stove'), true);
  assert.equal(pastaDrainSignal('both hands pulling from the oven'), true);
  assert.equal(pastaDrainSignal('two hands lifting the pot'), true);

  // Negatives: only one side of each conjunction
  assert.equal(pastaDrainSignal('eating cold pasta with a spoon'), false);
  assert.equal(pastaDrainSignal('drain the sandbox toy'), false);
  assert.equal(pastaDrainSignal('both hands clapping a song'), false);
  assert.equal(pastaDrainSignal('my stove is off and clean'), false);
});

test('waterCookingSignal pairs water containers with distraction/cooking terms', () => {
  const containers = [
    'water bin',
    'bin of water',
    'water table',
    'bucket of water',
    'pail of water',
    'basin of water',
    'tub of water',
  ];
  const distractions = [
    'while cooking dinner',
    'at the stove',
    'with my back turned',
    'turned back for a second',
    'turn my back',
    'while I cook',
    "can't watch closely",
    'cannot watch',
    'not watching',
  ];
  for (let i = 0; i < containers.length; i++) {
    const c = containers[i];
    const d = distractions[i % distractions.length];
    assert.equal(waterCookingSignal(`He wants the ${c} ${d}`), true, `${c} + ${d}`);
  }
  assert.equal(waterCookingSignal('water bin while I sit right beside him'), false);
  assert.equal(waterCookingSignal('cooking dinner with a wooden spoon'), false);
  assert.equal(waterCookingSignal('empty toy bin while I cook'), false);
});

test('meltdownSignal, bedtimeSignal, noNewGameSignal, and noVariationsSignal boundaries', () => {
  assert.equal(meltdownSignal('She is melting down'), true);
  assert.equal(meltdownSignal('big meltdown after lunch'), true);
  assert.equal(meltdownSignal('melted down completely'), true);
  assert.equal(meltdownSignal('so many big feelings today'), true);
  assert.equal(meltdownSignal('inconsolable right now'), true);
  assert.equal(meltdownSignal('melting ice cubes on a tray'), false);

  assert.equal(bedtimeSignal('need something for bedtime'), true);
  assert.equal(bedtimeSignal('calm game before bed'), true);
  assert.equal(bedtimeSignal('quiet activity before sleep'), true);
  assert.equal(bedtimeSignal("he won't settle tonight"), true);
  assert.equal(bedtimeSignal('she wont settle down'), true);
  assert.equal(bedtimeSignal('help us wind down'), true);
  assert.equal(bedtimeSignal('sunny morning park game'), false);

  assert.equal(noNewGameSignal('no new game right now'), true);
  assert.equal(noNewGameSignal('no more games'), true);
  assert.equal(noNewGameSignal('no game please'), true);
  assert.equal(noNewGameSignal("don't offer ideas"), true);
  assert.equal(noNewGameSignal('do not suggest anything'), true);
  assert.equal(noNewGameSignal('stop suggesting things'), true);
  assert.equal(noNewGameSignal('no suggestions'), true);
  assert.equal(noNewGameSignal('just help me calm him'), true);
  assert.equal(noNewGameSignal('no game, just listen'), true);
  assert.equal(noNewGameSignal('no game. stop.'), true);
  assert.equal(noNewGameSignal('ready for a new game'), false);

  assert.equal(noVariationsSignal('no more variations'), true);
  assert.equal(noVariationsSignal("don't give me variations"), true);
  assert.equal(noVariationsSignal('do not want variations'), true);
  assert.equal(noVariationsSignal('not interested in variations'), true);
  assert.equal(noVariationsSignal('stop with the variations'), true);
  assert.equal(noVariationsSignal('no variation please'), true);
  assert.equal(noVariationsSignal('give me another variation'), false);
});

test('priorityReply branches for pasta drain, meltdown suppression, and not-interested suppression', () => {
  const pasta = priorityReply('I am draining pasta with both hands');
  assert.ok(pasta && /Pause the game for this minute/.test(pasta));
  assert.match(pasta, /Hot water\. Stand back/);

  const meltdownPlain = priorityReply('Big meltdown, no new game please');
  assert.ok(meltdownPlain && /No new game, I promise/.test(meltdownPlain));
  assert.match(meltdownPlain, /Stay close if they want you close/);

  const meltdownCookingNoBend = priorityReply("He is melting down while I'm cooking and I can't bend");
  assert.ok(meltdownCookingNoBend && /no bending, no sitting on the floor/.test(meltdownCookingNoBend));
  assert.match(meltdownCookingNoBend, /do not leave cooking unattended/);

  const notYetNoVar = priorityReply('no variations please', { start: 0, outcome: 'notyet' });
  assert.ok(notYetNoVar && /No variations, understood: we stop here/.test(notYetNoVar));
  assert.match(notYetNoVar, /Put it away and let them move on/);

  const notInterestedBadBack = priorityReply('not interested, no new game, bad back');
  assert.ok(notInterestedBadBack && /Stay where you are, no bending or fetching/.test(notInterestedBadBack));

  assert.equal(priorityReply('We have blocks and 5 minutes to play'), null);
});

test('climbingSignal, physicalDangerSignal, and climbingQuestionSignal edge cases', () => {
  assert.equal(climbingSignal('climbing the bookshelf'), true);
  assert.equal(climbingSignal('stood up on the dresser'), true);
  assert.equal(climbingSignal('on top of the counter'), true);
  assert.equal(climbingSignal('standing by the pool edge'), true);
  assert.equal(climbingSignal('the bookcase he loves to climb'), true);
  assert.equal(climbingSignal('climbing up on the cabinet'), true);
  assert.equal(climbingSignal('stacking blocks on the rug'), false);

  assert.equal(physicalDangerSignal('jumping off the couch arm'), true);
  assert.equal(physicalDangerSignal('at the top of the slide alone'), true);
  assert.equal(physicalDangerSignal("pulls the cat's tail"), true);
  assert.equal(physicalDangerSignal('hurting the dog'), true);
  assert.equal(physicalDangerSignal('standing up in the tub'), true);
  assert.equal(physicalDangerSignal('put beads in her mouth'), true);
  assert.equal(physicalDangerSignal('put coins in his mouth'), true);
  assert.equal(physicalDangerSignal('rolling a soft ball'), false);

  assert.equal(climbingQuestionSignal('where can she climb safely?'), true);
  assert.equal(climbingQuestionSignal('what is safe to climb inside?'), true);
  assert.equal(climbingQuestionSignal('is climbing allowed to climb on pillows?'), true);
  assert.equal(climbingQuestionSignal('where can a pretend toy climb?'), false);
  assert.equal(climbingQuestionSignal('what can the stuffed bear climb in our story?'), false);
  assert.equal(climbingQuestionSignal('he is climbing the stairs'), false);
});

test('localOnlySignal routes kitchen safety, bedtime, meltdown, and climbing queries locally', () => {
  assert.equal(localOnlySignal('draining spaghetti in a colander'), true);
  assert.equal(localOnlySignal('water table while I cook'), true);
  assert.equal(localOnlySignal('calm wind down before sleep'), true);
  assert.equal(localOnlySignal('inconsolable big feelings'), true);
  assert.equal(localOnlySignal('no more variations'), true);
  assert.equal(localOnlySignal('where can he climb safely?'), true);
  assert.equal(localOnlySignal('climbing the bookcase'), true);
  assert.equal(localOnlySignal('standing up in the bathtub'), true);
  assert.equal(localOnlySignal('We have 5 minutes and two soft pillows for a gentle game'), false);
});
