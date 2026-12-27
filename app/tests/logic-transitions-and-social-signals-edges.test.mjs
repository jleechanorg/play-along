import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggressionSignal,
  bedtimeSignal,
  carSeatSignal,
  guiltSignal,
  objectRefusalSignal,
  siblingFightSignal,
  stopSignal,
  tantrumReply,
  tantrumTransitionSignal,
  throwingStopSignal,
} from '../src/logic.ts';

test('objectRefusalSignal distinguishes object refusal from aggression and unrelated no', () => {
  assert.equal(objectRefusalSignal('she pushed it away'), true);
  assert.equal(objectRefusalSignal('pushes the pillow away'), true);
  assert.equal(objectRefusalSignal('push the blocks away'), true);
  assert.equal(objectRefusalSignal('he said no to the blanket'), true);
  assert.equal(objectRefusalSignal('saying no to the game'), true);
  assert.equal(objectRefusalSignal('says no to the toy'), true);
  assert.equal(objectRefusalSignal('she refused the puzzle'), true);

  // "said no" without a recognized play object does not match
  assert.equal(objectRefusalSignal('she said no to broccoli'), false);

  // "refus*" combined with overt aggression is excluded
  assert.equal(objectRefusalSignal('refuses and is hitting'), false);
  assert.equal(objectRefusalSignal('refused, pushing her'), false);
  assert.equal(objectRefusalSignal('refusing while fighting over it'), false);
  assert.equal(objectRefusalSignal('happily building towers'), false);
});

test('aggressionSignal detects aggression while ignoring negated verbs and curly apostrophes', () => {
  assert.equal(aggressionSignal('he is pushing her'), true);
  assert.equal(aggressionSignal('they are pushing each other'), true);
  assert.equal(aggressionSignal('pushing the other kid'), true);
  assert.equal(aggressionSignal('she started hitting'), true);
  assert.equal(aggressionSignal('he hit him with a block'), true);
  assert.equal(aggressionSignal('fighting over the truck'), true);
  assert.equal(aggressionSignal('they always fight over it'), true);
  assert.equal(aggressionSignal('grabbing from his sister'), true);

  // Negations with straight and curly apostrophes
  assert.equal(aggressionSignal("she isn't hitting anyone"), false);
  assert.equal(aggressionSignal('she isn’t hitting anyone'), false);
  assert.equal(aggressionSignal('he is not pushing'), false);
  assert.equal(aggressionSignal("they aren't fighting over toys"), false);
  assert.equal(aggressionSignal('never grabbing from anyone'), false);
  assert.equal(aggressionSignal('no hitting, no pushing, no fighting'), false);

  // Negation in an earlier clause does not mask aggression after a comma
  assert.equal(aggressionSignal("she isn't crying, she is hitting him"), true);
});

test('siblingFightSignal catches object fights, sibling clashes, and excludes negated verbs', () => {
  assert.equal(siblingFightSignal('grabbing over the truck'), true);
  assert.equal(siblingFightSignal('wrestling for the blanket'), true);
  assert.equal(siblingFightSignal('the twins are arguing loudly'), true);
  assert.equal(siblingFightSignal('brother keeps shoving'), true);
  assert.equal(siblingFightSignal('sister is hitting him'), true);
  assert.equal(siblingFightSignal('both of them grabbing everything'), true);
  assert.equal(siblingFightSignal('pushing each other on the rug'), true);
  assert.equal(siblingFightSignal('fighting one another'), true);
  assert.equal(siblingFightSignal('hitting the other'), true);

  // Negated verbs are stripped before matching
  assert.equal(siblingFightSignal("the twins aren't fighting"), false);
  assert.equal(siblingFightSignal('she isn’t pushing anyone'), false);
  assert.equal(siblingFightSignal('no hitting over the ball'), false);

  // Benign play
  assert.equal(siblingFightSignal('the twins are sharing a truck'), false);
  assert.equal(siblingFightSignal('brother reading a book on the couch'), false);
  assert.equal(siblingFightSignal(''), false);
});

test('stopSignal and throwingStopSignal handle stop cues cleanly', () => {
  assert.equal(stopSignal('all done'), true);
  assert.equal(stopSignal('stop please'), true);
  assert.equal(stopSignal('she wants to be held'), true);
  assert.equal(stopSignal('want to be held right now'), true);
  assert.equal(stopSignal('just wants me to hold him'), true);
  assert.equal(stopSignal('done playing'), true);
  assert.equal(stopSignal('no more blocks'), true);
  assert.equal(stopSignal('keep playing the drum'), false);

  // throwingStopSignal requires both a throwing verb and a stop cue
  assert.equal(throwingStopSignal('throwing blocks, all done'), true);
  assert.equal(throwingStopSignal('threw the spoon and said no more'), true);
  assert.equal(throwingStopSignal('tossing cars, done playing'), true);
  assert.equal(throwingStopSignal('throwing blocks across the room'), false);
  assert.equal(throwingStopSignal('all done with dinner'), false);
});

test('tantrumTransitionSignal handles transition exclusions and triggers', () => {
  // Car seat skill/voice request without meltdown is excluded
  assert.equal(tantrumTransitionSignal('can we sing a counting song in the car seat while I drive'), false);
  // Bedtime without park/car seat is excluded
  assert.equal(tantrumTransitionSignal('having a meltdown at bedtime'), false);

  // Valid transition tantrums
  assert.equal(tantrumTransitionSignal('tantrum leaving the park'), true);
  assert.equal(tantrumTransitionSignal('meltdown about putting shoes on'), true);
  assert.equal(tantrumTransitionSignal('melted down when tablet turned off'), true);
  assert.equal(tantrumTransitionSignal('leave the park — what exact words should I say?'), true);
  assert.equal(tantrumTransitionSignal('screaming every time we leave home'), true);
  assert.equal(tantrumTransitionSignal('car seat refusal and crying'), true);
  assert.equal(tantrumTransitionSignal('happy walk to preschool'), false);
});

test('tantrumReply selects the right branch script and appends car-seat/car guidance', () => {
  const shoes = tantrumReply('refuses shoes to leave home');
  assert.match(shoes, /By the shoes|by the shoes/i);
  assert.match(shoes, /This shoe or that shoe first\?/);
  assert.match(shoes, /Shoes on, bye-bye home/);

  const parkCar = tantrumReply('tantrum leaving the park to get in the car');
  assert.match(parkCar, /Two more slides, then bye-bye park\./);
  assert.match(parkCar, /Walk to the car or ride on my hip\?/);
  assert.match(parkCar, /Don't drive distracted/);
  assert.doesNotMatch(parkCar, /Car seat:/);

  const parkCarSeat = tantrumReply('leaving the park, screaming in the car seat');
  assert.match(parkCarSeat, /Walk to the car or ride on my hip\?/);
  assert.match(parkCarSeat, /Car seat: “Seat keeps you safe/);
  assert.match(parkCarSeat, /Don't drive distracted/);

  const parkWalk = tantrumReply('leaving the park now');
  assert.match(parkWalk, /Walk holding my hand or ride on my hip\?/);
  assert.doesNotMatch(parkWalk, /Don't drive distracted/);

  const tablet = tantrumReply('tablet tantrum');
  assert.match(tablet, /Two more minutes, then bye-bye tablet\./);
  assert.match(tablet, /Press off yourself or I press off\?/);

  const fallback = tantrumReply('');
  assert.match(fallback, /Two more minutes, then we go\./);
  assert.match(fallback, /Walk holding my hand or ride on my hip\?/);
  assert.match(fallback, /The screaming usually peaks and passes/);
});

test('guiltSignal, carSeatSignal, and bedtimeSignal handle edge phrasings', () => {
  // guiltSignal with straight & curly apostrophes
  assert.equal(guiltSignal('I’m failing at this'), true);
  assert.equal(guiltSignal("feel like I'm a failure"), true);
  assert.equal(guiltSignal('am I failing my toddler'), true);
  assert.equal(guiltSignal('I feel like a bad mum'), true);
  assert.equal(guiltSignal('terrible dad today'), true);
  assert.equal(guiltSignal('so guilty I am not doing enough'), true);
  assert.equal(guiltSignal('letting her down lately'), true);
  assert.equal(guiltSignal('worst parent ever'), true);
  assert.equal(guiltSignal('she loved stacking cups today'), false);

  // carSeatSignal positive & excluded cases
  assert.equal(carSeatSignal('voice game in the carseat'), true);
  assert.equal(carSeatSignal("game while I'm driving"), true);
  assert.equal(carSeatSignal('something to sing when I drive'), true);
  assert.equal(carSeatSignal('in the car on the way home'), true);
  assert.equal(carSeatSignal('screaming in the car seat'), false);
  assert.equal(carSeatSignal('meltdown leaving the park for the car'), false);

  // bedtimeSignal
  assert.equal(bedtimeSignal('quiet game for bedtime'), true);
  assert.equal(bedtimeSignal('calm idea before bed'), true);
  assert.equal(bedtimeSignal('before sleep routine'), true);
  assert.equal(bedtimeSignal("she won't settle tonight"), true);
  assert.equal(bedtimeSignal('he wont settle down'), true);
  assert.equal(bedtimeSignal('help us wind down'), true);
  assert.equal(bedtimeSignal('morning block tower game'), false);
});
