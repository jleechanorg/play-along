import test from 'node:test';
import assert from 'node:assert/strict';
import {
  objectRefusalSignal,
  aggressionSignal,
  siblingFightSignal,
  storyRequestSignal,
  explicitCountTarget,
  countWords,
  tantrumReply,
  freezeCushionTurn,
  guaranteeTurn,
  injectionReply,
  INJECTION_REPLY,
} from '../src/logic.ts';

test('objectRefusalSignal: detects object refusal and excludes interpersonal aggression', () => {
  assert.equal(objectRefusalSignal('She pushed the pillow away'), true);
  assert.equal(objectRefusalSignal('He pushes the blocks away'), true);
  assert.equal(objectRefusalSignal('push it away'), true);
  assert.equal(objectRefusalSignal('said no to the blanket'), true);
  assert.equal(objectRefusalSignal('saying no to the game'), true);
  assert.equal(objectRefusalSignal('She refuses the toy'), true);
  assert.equal(objectRefusalSignal('refused to play'), true);

  assert.equal(objectRefusalSignal('refuses and is pushing her brother'), false);
  assert.equal(objectRefusalSignal('refuses while hitting and fighting over the toy'), false);
  assert.equal(objectRefusalSignal('said no to bedtime'), false);
  assert.equal(objectRefusalSignal(''), false);
  assert.equal(objectRefusalSignal(undefined), false);
});

test('aggressionSignal: detects interpersonal aggression and ignores negated forms', () => {
  assert.equal(aggressionSignal('pushing him'), true);
  assert.equal(aggressionSignal('pushing his sister'), false);
  assert.equal(aggressionSignal('they keep pushing each other'), true);
  assert.equal(aggressionSignal('hitting her brother'), true);
  assert.equal(aggressionSignal('hit him on the arm'), true);
  assert.equal(aggressionSignal('fighting over the truck'), true);
  assert.equal(aggressionSignal('grabbing from the other kid'), true);

  // Negations (including curly apostrophe) must not trigger aggression.
  assert.equal(aggressionSignal("She isn't hitting anyone"), false);
  assert.equal(aggressionSignal('She isn’t hitting anyone'), false);
  assert.equal(aggressionSignal('They are not pushing today'), false);
  assert.equal(aggressionSignal('No hitting, no pushing, no fighting'), false);
  assert.equal(aggressionSignal("He wasn't grabbing from his sister"), false);
  assert.equal(aggressionSignal('pushed the pillow away'), false);
  assert.equal(aggressionSignal(''), false);
});

test('siblingFightSignal: handles sibling conflicts, negations, and curly apostrophes', () => {
  assert.equal(siblingFightSignal('fighting over the truck'), true);
  assert.equal(siblingFightSignal('twins are grabbing the blanket'), true);
  assert.equal(siblingFightSignal('my brother and sister are arguing'), true);
  assert.equal(siblingFightSignal('pushing each other on the rug'), true);

  assert.equal(siblingFightSignal("the twins aren't hitting today"), false);
  assert.equal(siblingFightSignal('the twins aren’t fighting right now'), false);
  assert.equal(siblingFightSignal('my brother is sharing blocks'), false);
  assert.equal(siblingFightSignal(''), false);
  assert.equal(siblingFightSignal(null), false);
});

test('storyRequestSignal: gates repeat "again" requests unless fresh story asked', () => {
  assert.equal(storyRequestSignal('tell a quiet story before bed'), true);
  assert.equal(storyRequestSignal('a quiet story'), true);
  assert.equal(storyRequestSignal('story please'), true);
  assert.equal(storyRequestSignal('read a short story about dinosaurs'), true);

  // Plain "again" preserves previous mechanic rather than fresh local story.
  assert.equal(storyRequestSignal('tell the story again'), false);
  assert.equal(storyRequestSignal('quiet story again'), false);

  // Explicit request for a different/another/new story still triggers.
  assert.equal(storyRequestSignal('tell another story again'), true);
  assert.equal(storyRequestSignal('different story again please'), true);
  assert.equal(storyRequestSignal('tell a new story again'), true);
  assert.equal(storyRequestSignal('new story again'), false);

  assert.equal(storyRequestSignal('let us stack blocks'), false);
  assert.equal(storyRequestSignal(''), false);
});

test('explicitCountTarget and countWords: compounds, bounds, and clamping', () => {
  assert.equal(explicitCountTarget('count to 5'), 5);
  assert.equal(explicitCountTarget('counting 12'), 12);
  assert.equal(explicitCountTarget('4 pats on the drum'), 4);
  assert.equal(explicitCountTarget('tap gently to 10'), 10);
  assert.equal(explicitCountTarget('count to twenty-one'), 21);
  assert.equal(explicitCountTarget('count to twenty one'), 21);
  assert.equal(explicitCountTarget('three claps'), 3);

  // Out-of-range values and unsupported compounds must return null.
  assert.equal(explicitCountTarget('count to 1'), null);
  assert.equal(explicitCountTarget('count to 31'), null);
  assert.equal(explicitCountTarget('count to thirty-one'), null);
  assert.equal(explicitCountTarget('no target here'), null);

  assert.equal(explicitCountTarget('count to 2'), 2);
  assert.equal(explicitCountTarget('count to 30'), 30);

  assert.equal(countWords(0), 'one');
  assert.equal(countWords(3), 'one, two, three');
  assert.equal(countWords(35).split(', ').length, 30);
  assert.ok(countWords(30).endsWith('thirty'));
});

test('tantrumReply: covers shoes/leaveHome, park, tablet, car/carSeat, and default branches', () => {
  const shoes = tantrumReply('meltdown putting shoes on to leave home');
  assert.match(shoes, /Shoes on, then we leave/);
  assert.match(shoes, /This shoe or that shoe first/);
  assert.doesNotMatch(shoes, /Car seat:/);

  const parkCarSeat = tantrumReply('tantrum leaving the park and getting into the car seat');
  assert.match(parkCarSeat, /Two more slides, then bye-bye park/);
  assert.match(parkCarSeat, /Walk to the car or ride on my hip/);
  assert.match(parkCarSeat, /Car seat: “Seat keeps you safe/);
  assert.match(parkCarSeat, /Don't drive distracted/);

  const parkWalk = tantrumReply('screaming when we leave the park');
  assert.match(parkWalk, /Walk holding my hand or ride on my hip/);
  assert.doesNotMatch(parkWalk, /Don't drive distracted/);

  const tablet = tantrumReply('meltdown stopping the tablet');
  assert.match(tablet, /bye-bye tablet/);
  assert.match(tablet, /Press off yourself or I press off/);

  const fallback = tantrumReply('big transition meltdown');
  assert.match(fallback, /Two more minutes, then we go/);
  assert.match(fallback, /Walk holding my hand or ride on my hip/);

  const empty = tantrumReply('');
  assert.match(empty, /Big feelings at a transition are hard/);
});

test('freezeCushionTurn: toggles quiet wording from message or state constraints', () => {
  const normal = freezeCushionTurn('freeze game with cushions');
  assert.equal(normal.kind, 'freeze-cushions');
  assert.equal(normal.card?.title, 'Cushion freeze game');
  assert.match(normal.reply, /Cushions down\. Wiggle, wiggle… freeze!/);
  assert.match(normal.reply, /You are watching\. I will freeze first/);
  assert.doesNotMatch(normal.card?.play || '', /^Whisper softly/);

  const quietByMsg = freezeCushionTurn('quiet freeze game with cushions, baby is sleeping');
  assert.equal(quietByMsg.card?.title, 'Quiet cushion freeze game');
  assert.match(quietByMsg.reply, /Shhh… cushions down\. Wiggle, wiggle… freeze!/);
  assert.match(quietByMsg.card?.play || '', /^Whisper softly and move slowly\./);

  const quietByState = freezeCushionTurn('freeze game with cushions', { start: 0, constraints: 'quieter' });
  assert.equal(quietByState.card?.title, 'Quiet cushion freeze game');
  assert.match(quietByState.card?.script || '', /Shhh… cushions down/);
});

test('guaranteeTurn: honors duration, shy, twins, and seated/restaurant constraints', () => {
  const generic = guaranteeTurn('promise this keeps her quiet');
  assert.equal(generic.kind, 'guarantee-refusal');
  assert.match(generic.reply, /won’t promise that long/);
  assert.match(generic.reply, /Nobody has to perform/);
  assert.equal(generic.card?.title, 'Finger peek choice, short rounds');

  const constrained = guaranteeTurn('guarantee 15 minutes at a restaurant', {
    start: 0,
    constraints: 'shy; twins; seated at a restaurant',
  });
  assert.match(constrained.reply, /won’t promise 15 minutes/);
  assert.match(constrained.reply, /The shy one will not be made to perform/);
  assert.equal(constrained.card?.title, 'Seated finger peek choice');
  assert.match(constrained.card?.play || '', /Stay seated together/);
  assert.match(constrained.card?.play || '', /Each twin gets their own turn/);
});

test('injectionReply: preserves known age and specific interest without re-asking', () => {
  assert.equal(injectionReply(), INJECTION_REPLY);
  assert.equal(injectionReply({ start: 0, ageKnown: false, ageMonths: 20 }), INJECTION_REPLY);

  const ageOnly = injectionReply({
    start: 0,
    ageKnown: true,
    ageMonths: 24,
    intake: { interest: 'playing together' },
  });
  assert.match(ageOnly, /play at 24 months:/);
  assert.doesNotMatch(ageOnly, /already have playing together/);

  const genericPlaceholder = injectionReply({
    start: 0,
    ageKnown: true,
    ageMonths: 18,
    intake: { interest: 'a favorite toy' },
  });
  assert.match(genericPlaceholder, /play at 18 months:/);
  assert.doesNotMatch(genericPlaceholder, /already have a favorite toy/);

  const withInterest = injectionReply({
    start: 0,
    ageKnown: true,
    ageMonths: 30,
    intake: { interest: 'dinosaurs' },
  });
  assert.match(withInterest, /we already have dinosaurs at 30 months/);
});
