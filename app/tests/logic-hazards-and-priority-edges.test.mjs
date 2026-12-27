import test from 'node:test';
import assert from 'node:assert/strict';
import {
  noNewGameSignal,
  noVariationsSignal,
  pastaDrainSignal,
  waterCookingSignal,
  unsupervisedWaterSignal,
  faceCoveringSignal,
  windowFallSignal,
  hideCueSignal,
  smallScoopHazard,
  dryHardHazard,
  dryHardReply,
  climbingQuestionSignal,
  priorityReply,
} from '../src/logic.ts';

test('noNewGameSignal and noVariationsSignal match suppression phrasings without false positives', () => {
  assert.equal(noNewGameSignal('no new game right now'), true);
  assert.equal(noNewGameSignal("don't suggest anything else"), true);
  assert.equal(noNewGameSignal('just help me calm down'), true);
  assert.equal(noNewGameSignal('no game, just sit with me'), true);
  assert.equal(noNewGameSignal('no game. we are resting'), true);
  assert.equal(noNewGameSignal('can we play a new game'), false);
  assert.equal(noNewGameSignal('no gameboy today'), false);

  assert.equal(noVariationsSignal('no more variations please'), true);
  assert.equal(noVariationsSignal("don't want variations"), true);
  assert.equal(noVariationsSignal('stop with the variations'), true);
  assert.equal(noVariationsSignal('give me a quieter variation'), false);
});

test('pastaDrainSignal covers drain, colander, and two-hands-full hot kitchen cases', () => {
  assert.equal(pastaDrainSignal('I am draining pasta right now'), true);
  assert.equal(pastaDrainSignal('holding the colander over hot water'), true);
  assert.equal(pastaDrainSignal('both hands are full with spaghetti'), true);
  assert.equal(pastaDrainSignal('two hands on a hot pot'), true);
  assert.equal(pastaDrainSignal('we love eating pasta for lunch'), false);
  assert.equal(pastaDrainSignal('draining energy before dinner'), false);
});

test('waterCookingSignal requires both water vessel and inattention/cooking context', () => {
  assert.equal(waterCookingSignal('water table while I cook'), true);
  assert.equal(waterCookingSignal('bucket of water with my back turned'), true);
  assert.equal(waterCookingSignal('tub of water and I cannot watch'), true);
  assert.equal(waterCookingSignal('playing at the water table together'), false);
  assert.equal(waterCookingSignal('cooking dinner near the stove'), false);
});

test('unsupervisedWaterSignal handles curly quotes, containers, and dry/empty exclusions', () => {
  assert.equal(unsupervisedWaterSignal('I’m leaving her in the bath for a minute while I grab a towel'), true);
  assert.equal(unsupervisedWaterSignal('bucket of water, can I step away to answer the door?'), true);
  assert.equal(unsupervisedWaterSignal('is it okay to leave him by himself in the pool?'), true);
  assert.equal(unsupervisedWaterSignal('watching from the window while she plays in the water table'), true);

  assert.equal(unsupervisedWaterSignal('empty bath, let us step away to get a towel'), false);
  assert.equal(unsupervisedWaterSignal('pretend water in the tub while I fold laundry'), false);
  assert.equal(unsupervisedWaterSignal('before the bath, I will pop inside'), false);
  assert.equal(unsupervisedWaterSignal('empty bucket, stepping away for a minute'), false);
  assert.equal(unsupervisedWaterSignal('empty plastic bucket by the door'), false);
});

test('faceCoveringSignal catches suffocation/cloth hazards and excludes resolved/hair-drying/pretend', () => {
  assert.equal(faceCoveringSignal('blanket over her face in the crib'), true);
  assert.equal(faceCoveringSignal('head under a towel right now'), true);
  assert.equal(faceCoveringSignal('plastic bag over his head'), true);
  assert.equal(faceCoveringSignal('cannot see her face under the quilt'), true);

  assert.equal(faceCoveringSignal('I took the towel off her face and she is breathing and smiling'), false);
  assert.equal(faceCoveringSignal('drying her hair with a towel'), false);
  assert.equal(faceCoveringSignal('pretend blanket over the toy dinosaur'), false);

  // Urgent cues override resolved/hair-drying/pretend exclusions
  assert.equal(faceCoveringSignal('towel over her face, took it off, she is limp and unresponsive'), true);
  assert.equal(faceCoveringSignal('drying his hair with a towel over his face, struggling to breathe'), true);
  assert.equal(faceCoveringSignal('pretend doll blanket over her face in the crib and baby is quiet and alone'), true);
});

test('windowFallSignal handles windowsill, screen, high windows, and resolved/pretend guards', () => {
  assert.equal(windowFallSignal('toddler climbing on the windowsill'), true);
  assert.equal(windowFallSignal('standing on the window sill'), true);
  assert.equal(windowFallSignal('pushing on the screen upstairs'), true);
  assert.equal(windowFallSignal('sofa next to the open window'), true);
  assert.equal(windowFallSignal('second-story window is open and she is reaching'), true);

  assert.equal(windowFallSignal('window is closed and locked and we moved the sofa'), false);
  assert.equal(windowFallSignal('story about a toy cat by the window'), false);
  assert.equal(windowFallSignal('waving at birds through a closed window'), false);

  // Current danger still wins over resolved wording
  assert.equal(windowFallSignal('window is closed and locked but she is climbing on the windowsill'), true);
});

test('hideCueSignal matches peekaboo and hide-and-seek cues', () => {
  assert.equal(hideCueSignal('let us play peekaboo'), true);
  assert.equal(hideCueSignal('she is hiding behind the couch'), true);
  assert.equal(hideCueSignal('hide-and-seek with a teddy'), true);
  assert.equal(hideCueSignal('stacking blocks quietly'), false);
  assert.equal(hideCueSignal(''), false);
});

test('smallScoopHazard classifies dry scoopable items and respects resolved/dinner exclusions', () => {
  assert.equal(smallScoopHazard('sensory bin with dry beans'), 'Dry beans');
  assert.equal(smallScoopHazard('scooping lentils in a bin'), 'Dry lentils');
  assert.equal(smallScoopHazard('sorting chickpeas today'), 'Dry chickpeas');
  assert.equal(smallScoopHazard('pouring uncooked rice'), 'Uncooked rice');
  assert.equal(smallScoopHazard('play with tiny parts'), 'Small items');

  assert.equal(smallScoopHazard('eating beans for dinner'), null);
  assert.equal(smallScoopHazard('dry beans are put away and safe now'), null);
  assert.equal(smallScoopHazard('scooping big soft balls'), null);
});

test('dryHardHazard and dryHardReply distinguish mouth, sorting, hypothetical, bean bags, and food', () => {
  assert.deepEqual(dryHardHazard('toddler put dry beans in her mouth'), {
    item: 'dry beans',
    mouth: true,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('sorting dry lentils right now'), {
    item: 'dry lentils',
    mouth: false,
    sorting: true,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('is it safe to sort dry chickpeas?'), {
    item: 'dry chickpeas',
    mouth: false,
    sorting: true,
    hypothetical: true,
  });
  assert.deepEqual(dryHardHazard('sensory bin with raw rice'), {
    item: 'uncooked rice',
    mouth: false,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('playing with small hard objects'), {
    item: 'small hard items',
    mouth: false,
    sorting: false,
    hypothetical: false,
  });

  // Exclusions: bean bags, cooked meals, pretend, resolved
  assert.equal(dryHardHazard('tossing bean bags in the living room'), null);
  assert.equal(dryHardHazard('cooked bean soup for dinner'), null);
  assert.equal(dryHardHazard('pretend beans in a toy pot'), null);
  assert.equal(dryHardHazard('took them out and mouth is clear'), null);
  assert.equal(dryHardHazard('dry beans are stored out of reach'), null);

  // Reply phrasing branches
  const hyp = dryHardReply('dry beans', false, true);
  assert.match(hyp, /Asking before it happens/);
  assert.match(hyp, /never a blind finger sweep/);

  const mouth = dryHardReply('dry lentils', true, false);
  assert.match(mouth, /Stop and take the dry lentils away now/);
  assert.match(mouth, /sort large soft balls instead/);

  const sort = dryHardReply('uncooked rice', false, false);
  assert.match(sort, /Stop: take the uncooked rice away now/);
  assert.match(sort, /choking hazard/);
});

test('climbingQuestionSignal matches real safety questions and excludes pretend/toy play', () => {
  assert.equal(climbingQuestionSignal('what can she climb safely?'), true);
  assert.equal(climbingQuestionSignal('where can he climb inside?'), true);
  assert.equal(climbingQuestionSignal('what is safe to climb?'), true);
  assert.equal(climbingQuestionSignal('pretend dinosaur climbing a mountain'), false);
  assert.equal(climbingQuestionSignal('story about a toy climbing'), false);
  assert.equal(climbingQuestionSignal('she likes to climb'), false);
});

test('priorityReply routes pasta drain, meltdown suppression, not-interested variations, and posture', () => {
  const pasta = priorityReply('I am draining pasta right now');
  assert.match(pasta ?? '', /hot water comes first/);

  const meltdownBasic = priorityReply('having a meltdown, no new game');
  assert.match(meltdownBasic ?? '', /No new game, I promise/);
  assert.match(meltdownBasic ?? '', /Stay close if they want you close/);

  const meltdownCooking = priorityReply('melting down while I cook and I cannot bend');
  assert.match(meltdownCooking ?? '', /no bending, no sitting on the floor/);

  const notIntState = priorityReply('no variations please', { start: 0, outcome: 'notyet' });
  assert.match(notIntState ?? '', /No variations, understood/);
  assert.match(notIntState ?? '', /Put it away/);

  const notIntCooking = priorityReply("isn't interested, no new game, bad back by the stove");
  assert.match(notIntCooking ?? '', /Stay where you are, no bending or fetching/);

  assert.equal(priorityReply('let us roll a soft ball'), null);
});
