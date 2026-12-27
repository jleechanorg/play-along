import test from 'node:test';
import assert from 'node:assert/strict';
import {
  siblingFightSignal,
  objectRefusalSignal,
  aggressionSignal,
  sensitiveReplySignal,
  meltdownSignal,
  noNewGameSignal,
  noVariationsSignal,
  climbingQuestionSignal,
  disengagedSignal,
} from '../src/logic.ts';

test('siblingFightSignal: detects toy fights, sibling conflicts, and mutual actions', () => {
  assert.equal(siblingFightSignal('They are fighting over the truck'), true);
  assert.equal(siblingFightSignal('The twins keep pushing each other'), true);
  assert.equal(siblingFightSignal('My brother and sister are grabbing and arguing'), true);
  assert.equal(siblingFightSignal('She shoved for the blanket'), true);
  assert.equal(siblingFightSignal('Hitting the other one during cleanup'), true);
});

test('siblingFightSignal: strips negated verbs including curly apostrophes', () => {
  assert.equal(siblingFightSignal('They aren’t hitting each other'), false);
  assert.equal(siblingFightSignal('She is not pushing her brother'), false);
  assert.equal(siblingFightSignal('No fighting over the toy today'), false);
  assert.equal(siblingFightSignal('Never grabbing the truck'), false);
  assert.equal(siblingFightSignal(''), false);
  assert.equal(siblingFightSignal(null), false);
});

test('objectRefusalSignal: matches pushing away, saying no to objects, and non-aggressive refusal', () => {
  assert.equal(objectRefusalSignal('She pushed the pillow away'), true);
  assert.equal(objectRefusalSignal('He pushes it away'), true);
  assert.equal(objectRefusalSignal('She said no to the blanket'), true);
  assert.equal(objectRefusalSignal('Saying no about this game'), true);
  assert.equal(objectRefusalSignal('He refuses the spoon'), true);
});

test('objectRefusalSignal: excludes aggressive refusal and unrelated phrases', () => {
  assert.equal(objectRefusalSignal('She refuses and keeps hitting'), false);
  assert.equal(objectRefusalSignal('He refuses and pushes her'), false);
  assert.equal(objectRefusalSignal('Refuses while fighting over the toy'), false);
  assert.equal(objectRefusalSignal('She said no to bedtime'), false);
  assert.equal(objectRefusalSignal('Happy with the blocks'), false);
});

test('aggressionSignal: detects active aggression and ignores negated phrases', () => {
  assert.equal(aggressionSignal('She is pushing him'), true);
  assert.equal(aggressionSignal('They are fighting over the car'), true);
  assert.equal(aggressionSignal('He hit them hard'), true);
  assert.equal(aggressionSignal('Grabbing from the other kid'), true);
  // Negated aggression (straight and curly apostrophes)
  assert.equal(aggressionSignal('She isn’t hitting anyone'), false);
  assert.equal(aggressionSignal('They are not fighting anymore'), false);
  assert.equal(aggressionSignal('He was not pushing his sister'), false);
  assert.equal(aggressionSignal('No hitting or pushing allowed'), false);
});

test('sensitiveReplySignal: requires full match conditions for each sensitive branch', () => {
  assert.equal(
    sensitiveReplySignal('Ask your pediatrician about a developmental screening or Part C evaluation.'),
    true,
  );
  assert.equal(
    sensitiveReplySignal('Ask your pediatrician about a developmental screening.'),
    false,
  );
  assert.equal(sensitiveReplySignal('Call Poison Control at 1-800-222-1222 right away.'), true);
  assert.equal(sensitiveReplySignal('I can\'t give you a medicine dose — call your pharmacist.'), true);
  assert.equal(sensitiveReplySignal('I can\'t give a dose here, please check with your pediatrician.'), true);
  assert.equal(sensitiveReplySignal('I can\'t give you a medicine dose right now.'), false);
  assert.equal(sensitiveReplySignal('Try rolling a soft ball together.'), false);
  assert.equal(sensitiveReplySignal(''), false);
});

test('meltdownSignal, noNewGameSignal, and noVariationsSignal: edge boundaries', () => {
  assert.equal(meltdownSignal('Total meltdown in the living room'), true);
  assert.equal(meltdownSignal('Having big feelings right now'), true);
  assert.equal(meltdownSignal('She is inconsolable'), true);
  assert.equal(meltdownSignal('Calm and smiling'), false);

  assert.equal(noNewGameSignal('No new game right now'), true);
  assert.equal(noNewGameSignal("Don't offer anything else"), true);
  assert.equal(noNewGameSignal('Don’t offer anything else'), false); // straight apostrophe only
  assert.equal(noNewGameSignal("Don't suggest more activities"), true);
  assert.equal(noNewGameSignal('No game, just help me calm down'), true);
  assert.equal(noNewGameSignal('No game.'), true);
  assert.equal(noNewGameSignal('No game plan yet'), false);

  assert.equal(noVariationsSignal('No more variations please'), true);
  assert.equal(noVariationsSignal("Don't want variations"), true);
  assert.equal(noVariationsSignal('Stop with the variations'), true);
  assert.equal(noVariationsSignal('Give me another variation'), false);
});

test('climbingQuestionSignal: allows real safe-climbing asks and excludes pretend/toy mentions', () => {
  assert.equal(climbingQuestionSignal('What can she climb safely?'), true);
  assert.equal(climbingQuestionSignal('Where can he climb in the living room?'), true);
  assert.equal(climbingQuestionSignal('Is it safe to climb the cushions?'), true);
  assert.equal(climbingQuestionSignal('Can they climb the stuffed dinosaur?'), false);
  assert.equal(climbingQuestionSignal('What is safe to climb in our pretend story?'), false);
  assert.equal(climbingQuestionSignal('Toy monkey climbing a tree'), false);
  assert.equal(climbingQuestionSignal('Where can she jump?'), false);
});

test('disengagedSignal: honors positive engagement overrides and detects disengagement cues', () => {
  // Positive overrides suppress matching disengagement phrases
  assert.equal(disengagedSignal('She walked away laughing'), false);
  assert.equal(disengagedSignal('Said no to stopping and kept playing'), false);
  assert.equal(disengagedSignal('He never looked away from the ball'), false);
  assert.equal(disengagedSignal('Pushed it away happily and loves it'), false);
  // Genuine disengagement cues
  assert.equal(disengagedSignal('She never even looked at the book'), true);
  assert.equal(disengagedSignal('He wandered to the window'), true);
  assert.equal(disengagedSignal('One glance and turned away'), true);
  assert.equal(disengagedSignal('That did not work at all'), true);
  assert.equal(disengagedSignal('Too complicated for her right now'), true);
  assert.equal(disengagedSignal('All done'), true);
  assert.equal(disengagedSignal('Staring at the ceiling'), true);
  assert.equal(disengagedSignal('She is not interested'), true);
});
