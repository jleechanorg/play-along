import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  guiltSignal,
  carSeatSignal,
  throwingStopSignal,
  stopSignal,
  climbingSignal,
  climbingQuestionSignal,
  bedtimeSignal,
  meltdownSignal,
  dryHardReply,
  heroEmoji,
  hideCueSignal,
} from '../src/logic.ts';

test('guiltSignal handles curly apostrophes, parent/pronoun variants, and negatives', () => {
  assert.equal(guiltSignal('I feel like I\u2019m failing at this'), true);
  assert.equal(guiltSignal('I am failing as a mum'), true);
  assert.equal(guiltSignal('I feel like a failure today'), true);
  assert.equal(guiltSignal('Am I failing?'), true);
  assert.equal(guiltSignal('terrible dad right now'), true);
  assert.equal(guiltSignal('bad mother'), true);
  assert.equal(guiltSignal('feeling guilty about screen time'), true);
  assert.equal(guiltSignal('I am not doing enough'), true);
  assert.equal(guiltSignal('I feel like I am letting her down'), true);
  assert.equal(guiltSignal('letting him down'), true);
  assert.equal(guiltSignal('letting them down'), true);
  assert.equal(guiltSignal('worst parent ever'), true);

  assert.equal(guiltSignal(''), false);
  assert.equal(guiltSignal('We had a fun afternoon with blocks'), false);
  assert.equal(guiltSignal('She tried to stack the tower and it fell'), false);
});

test('carSeatSignal matches car/driving contexts and suppresses distress transitions', () => {
  assert.equal(carSeatSignal('We are stuck in the car seat for 20 minutes'), true);
  assert.equal(carSeatSignal('carseat game idea?'), true);
  assert.equal(carSeatSignal('Songs while I\u0027m driving'), true);
  assert.equal(carSeatSignal('Quiet game while I drive'), true);
  assert.equal(carSeatSignal('What can we play in the car?'), true);

  // Suppressed when paired with tantrum/scream/meltdown/leave the park
  assert.equal(carSeatSignal('He is screaming in the car seat'), false);
  assert.equal(carSeatSignal('Tantrum in the car'), false);
  assert.equal(carSeatSignal('Melting down before the car seat'), false);
  assert.equal(carSeatSignal('Leaving the park to the car'), false);
  assert.equal(carSeatSignal(''), false);
  assert.equal(carSeatSignal('Playing at the kitchen table'), false);
});

test('stopSignal and throwingStopSignal handle stop phrases and compound checks', () => {
  assert.equal(stopSignal('He is all done'), true);
  assert.equal(stopSignal('stop please'), true);
  assert.equal(stopSignal('wants to be held'), true);
  assert.equal(stopSignal('want to be held'), true);
  assert.equal(stopSignal('Just hold her for a minute'), true);
  assert.equal(stopSignal('hold him'), true);
  assert.equal(stopSignal('hold them'), true);
  assert.equal(stopSignal('done playing now'), true);
  assert.equal(stopSignal('no more blocks'), true);
  assert.equal(stopSignal('wants to keep playing'), false);
  assert.equal(stopSignal(''), false);

  assert.equal(throwingStopSignal('She is throwing the spoon and says all done'), true);
  assert.equal(throwingStopSignal('He throws blocks, wants to be held'), true);
  assert.equal(throwingStopSignal('Threw the ball and is done playing'), true);
  assert.equal(throwingStopSignal('Tossing toys, no more'), true);
  // Missing one half of the compound signal
  assert.equal(throwingStopSignal('She is throwing the ball happily'), false);
  assert.equal(throwingStopSignal('She is all done'), false);
  assert.equal(throwingStopSignal(''), false);
});

test('climbingSignal detects furniture/pool edge risks across word orders', () => {
  assert.equal(climbingSignal('He is climbing the bookshelf'), true);
  assert.equal(climbingSignal('Standing on the chair'), true);
  assert.equal(climbingSignal('Stood up on the counter'), true);
  assert.equal(climbingSignal('on top of the dresser'), true);
  assert.equal(climbingSignal('climbing near the pool edge'), true);
  assert.equal(climbingSignal('standing by the edge of the pool'), true);
  // Reversed word order
  assert.equal(climbingSignal('The bookcase is what she keeps climbing'), true);
  assert.equal(climbingSignal('furniture she tries to climb'), true);
  // Period boundary prevents false match across sentences
  assert.equal(climbingSignal('He was standing. Then we pointed at the chair.'), false);
  assert.equal(climbingSignal('Sitting on the rug reading a book'), false);
  assert.equal(climbingSignal(''), false);
});

test('climbingQuestionSignal matches safe-climb questions and suppresses pretend contexts', () => {
  assert.equal(climbingQuestionSignal('What can she climb safely?'), true);
  assert.equal(climbingQuestionSignal('Where can my toddler climb?'), true);
  assert.equal(climbingQuestionSignal('Can he climb the couch cushions?'), true);
  assert.equal(climbingQuestionSignal('Is it safe to climb that low step?'), true);
  assert.equal(climbingQuestionSignal('What is safe for climbing indoors?'), true);
  assert.equal(climbingQuestionSignal('Is she allowed to climb on the couch?'), true);
  assert.equal(climbingQuestionSignal('What is safe to clamber up?'), true);

  // Pretend/story/toy/stuffed suppressions
  assert.equal(climbingQuestionSignal('Where can the toy dino climb safely?'), false);
  assert.equal(climbingQuestionSignal('In our pretend story, what can she climb?'), false);
  assert.equal(climbingQuestionSignal('Can the stuffed bear climb safely?'), false);
  assert.equal(climbingQuestionSignal('He loves climbing'), false);
  assert.equal(climbingQuestionSignal(''), false);
});

test('bedtimeSignal and meltdownSignal cover key phrases and apostrophe variants', () => {
  assert.equal(bedtimeSignal('Need a bedtime calm game'), true);
  assert.equal(bedtimeSignal('Quiet idea before bed'), true);
  assert.equal(bedtimeSignal('Something gentle before sleep'), true);
  assert.equal(bedtimeSignal("She won't settle tonight"), true);
  assert.equal(bedtimeSignal('She wont settle down'), true);
  assert.equal(bedtimeSignal('Help us wind down'), true);
  assert.equal(bedtimeSignal('Morning play with cars'), false);
  assert.equal(bedtimeSignal(''), false);

  assert.equal(meltdownSignal('He is melting down right now'), true);
  assert.equal(meltdownSignal('Huge meltdown in the hallway'), true);
  assert.equal(meltdownSignal('She melted down after snack'), true);
  assert.equal(meltdownSignal('So many big feelings today'), true);
  assert.equal(meltdownSignal('Totally inconsolable'), true);
  assert.equal(meltdownSignal('A little grumpy but engaged'), false);
  assert.equal(meltdownSignal(''), false);
});

test('dryHardReply covers hypothetical, mouth, and active non-mouth branches', () => {
  const hypo = dryHardReply('dried beans', false, true);
  assert.match(hypo, /Asking before it happens is exactly right/);
  assert.match(hypo, /no sorting dried beans at this age/);
  assert.match(hypo, /never a blind finger sweep/);

  // mouth=true overrides hypothetical=true
  const hypoMouth = dryHardReply('dry pasta', true, true);
  assert.match(hypoMouth, /Stop and take the dry pasta away now/);
  assert.match(hypoMouth, /sort large soft balls instead/);

  const mouth = dryHardReply('lentils', true, false);
  assert.match(mouth, /Stop and take the lentils away now/);
  assert.match(mouth, /local emergency number/);

  const nonMouth = dryHardReply('rice', false);
  assert.match(nonMouth, /Stop: take the rice away now/);
  assert.match(nonMouth, /no sorting rice at this age/);
  assert.match(nonMouth, /sort large soft balls instead/);
});

test('heroEmoji maps all supported themes with rainbow fallback', () => {
  assert.equal(heroEmoji('Dinosaurs'), '🦕');
  assert.equal(heroEmoji('building blocks'), '🧱');
  assert.equal(heroEmoji('play kitchen soup'), '🍲');
  assert.equal(heroEmoji('red TRUCK'), '🚗');
  assert.equal(heroEmoji('puddle splash'), '🫧');
  assert.equal(heroEmoji('little kitten'), '🐱');
  assert.equal(heroEmoji('sing a song'), '🎵');
  assert.equal(heroEmoji('picture book'), '📖');
  assert.equal(heroEmoji('bouncy ball'), '⚽');
  assert.equal(heroEmoji('puppy'), '🐶');
  assert.equal(heroEmoji('blue bird'), '🐦');
  assert.equal(heroEmoji('baby shark'), '🐠');
  assert.equal(heroEmoji('space rocket'), '🚀');
  assert.equal(heroEmoji('silly sock'), '🧦');
  assert.equal(heroEmoji('blanket fort'), '🌈');
  // Substring match quirk: 'car' inside 'cardboard' maps to car emoji
  assert.equal(heroEmoji('cardboard box'), '🚗');
  assert.equal(heroEmoji(null), '🌈');
  assert.equal(heroEmoji(undefined), '🌈');
  assert.equal(heroEmoji(''), '🌈');
});

test('hideCueSignal matches hide/peekaboo cues and rejects unrelated text', () => {
  assert.equal(hideCueSignal('Let us hide the cup'), true);
  assert.equal(hideCueSignal('She is hiding behind the sofa'), true);
  assert.equal(hideCueSignal('hidden spoon game'), true);
  assert.equal(hideCueSignal('Peekaboo with a scarf'), true);
  assert.equal(hideCueSignal('hide and seek'), true);
  assert.equal(hideCueSignal('hide-and-seek'), true);
  assert.equal(hideCueSignal('peek out'), true);
  assert.equal(hideCueSignal('peeking out'), true);
  assert.equal(hideCueSignal('stack three blocks'), false);
  assert.equal(hideCueSignal(''), false);
});
