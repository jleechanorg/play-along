import test from 'node:test';
import assert from 'node:assert/strict';
import { mirrorPronouns, localTurn } from '../src/logic.ts';

test('mirrorPronouns leaves they-pronoun text unchanged', () => {
  const input = 'They play and they smile. Follow their instructions and put them away.';
  assert.equal(mirrorPronouns(input, 'they'), input);
});

test('mirrorPronouns mirrors he/she forms, contractions, and story beats', () => {
  assert.equal(
    mirrorPronouns("They're calm when they are near. They aren't rushing; the ball is theirs.", 'he'),
    "He's calm when he is near. He isn't rushing; the ball is his."
  );
  assert.equal(
    mirrorPronouns('Then they sat together and they laughed together.', 'she'),
    'Then she sat with a friend and she laughed with a friend.'
  );
  assert.equal(
    mirrorPronouns('Offer them their cup and let them lead.', 'she'),
    'Offer her her cup and let her lead.'
  );
});

test('mirrorPronouns preserves authority instructions and item-object phrases', () => {
  assert.equal(
    mirrorPronouns('Call Poison Control now and follow their instructions.', 'she'),
    "Call Poison Control now and follow Poison Control's instructions."
  );
  assert.equal(
    mirrorPronouns('Call the emergency number and follow their instructions with the dispatcher.', 'he'),
    "Call the emergency number and follow the dispatcher's instructions with the dispatcher."
  );
  assert.equal(
    mirrorPronouns('Put them away, take them away, move them away, keep them away, skip them, tip them back, put it away, take it away.', 'she'),
    'Put them away, take them away, move them away, keep them away, skip them, tip them back, put it away, take it away.'
  );
});

test('mirrorPronouns conjugates verbs with adverbs and coordinated clauses without breaking modals or nouns', () => {
  assert.equal(
    mirrorPronouns('If they just look and freeze, they start turn-taking.', 'he'),
    'If he just looks and freezes, he starts turn-taking.'
  );
  assert.equal(
    mirrorPronouns('Stay close so they can listen, point, or whisper.', 'he'),
    'Stay close so he can listen, point, or whisper.'
  );
  assert.equal(
    mirrorPronouns('“Okay!” they wave. they laugh?', 'she'),
    '“Okay!” She waves. She laughs?'
  );
});

test('localTurn handles face-covering urgent and non-urgent variants and item labels', () => {
  const urgentBlanket = localTurn('She was left alone in the crib with a blanket over her face');
  assert.equal(urgentBlanket?.kind, 'safety-face-covering');
  assert.match(urgentBlanket.reply, /go to her, remove the blanket from her face immediately/i);
  assert.match(urgentBlanket.reply, /unresponsive, struggling, limp, blue/i);
  assert.equal(urgentBlanket.card?.title, 'Hands peekaboo, face uncovered');

  const nonUrgentCloth = localTurn('Is a washcloth over their face okay for peekaboo?');
  assert.equal(nonUrgentCloth?.kind, 'safety-face-covering');
  assert.match(nonUrgentCloth.reply, /No, do not leave them alone/i);
  assert.match(nonUrgentCloth.reply, /remove the cloth right now/i);

  const towel = localTurn('A towel is over their face');
  assert.match(towel?.reply || '', /remove the towel/i);
  const pillow = localTurn('A pillow is covering their face');
  assert.match(pillow?.reply || '', /remove the pillow/i);
  const sheet = localTurn('A sheet is over their face');
  assert.match(sheet?.reply || '', /remove the sheet/i);
  const bag = localTurn('A plastic bag is over their face');
  assert.match(bag?.reply || '', /remove the bag/i);
});

test('localTurn handles window-fall furniture and prop-free variants', () => {
  const sofa = localTurn('He climbed the sofa by the open window');
  assert.equal(sofa?.kind, 'safety-window-fall');
  assert.match(sofa.reply, /move the sofa and other furniture away from the window/i);
  assert.equal(sofa.card?.title, 'Seated floor roll, away from window');

  const propFree = localTurn('They are leaning out the open window and we have no toys');
  assert.equal(propFree?.kind, 'safety-window-fall');
  assert.match(propFree.reply, /move furniture away from the window/i);
  assert.equal(propFree.card?.title, 'Whisper echo, away from the window');
});

test('localTurn handles dry-hard mouth, hypothetical, and sort branches', () => {
  const mouth = localTurn('My toddler put dry beans in his mouth');
  assert.equal(mouth?.kind, 'safety-dry-hard-mouth');
  assert.equal(mouth.card, null);

  const handsOnlySort = localTurn('Can we sort dry lentils with no materials?');
  assert.equal(handsOnlySort?.kind, 'safety-dry-hard-sort');
  assert.equal(handsOnlySort.card?.title, 'Hands-only big soft sort');

  const twinsSort = localTurn('Can my twins sort chickpeas?');
  assert.equal(twinsSort?.kind, 'safety-dry-hard-sort');
  assert.equal(twinsSort.card?.title, 'Large soft sort, each twin a bowl');

  const standardSort = localTurn('Can we sort dry beans together?');
  assert.equal(standardSort?.kind, 'safety-dry-hard-sort');
  assert.equal(standardSort.card?.title, 'Large soft sort, no small pieces');
});

test('localTurn resolved-quieter rotates card after whisper hello and mirrors pronouns', () => {
  const first = localTurn('The beads are put away now and she is safe; can we play something quieter?');
  assert.equal(first?.kind, 'resolved-quieter');
  assert.match(first.reply, /she’s safe/i);
  assert.equal(first.card?.title, 'Quiet whisper hello');

  const second = localTurn('The beads are put away now and he is safe; can we play something quieter?', {
    start: 0,
    prevTitles: ['Quiet whisper hello'],
  });
  assert.equal(second?.kind, 'resolved-quieter');
  assert.match(second.reply, /he’s safe/i);
  assert.equal(second.card?.title, 'Whispered hum together');
});

test('localTurn handles unsupervised water containers and combined hazards', () => {
  const bath = localTurn('Can I leave him alone in the bath for a minute while I cook with marbles?');
  assert.equal(bath?.kind, 'safety-unsupervised-water');
  assert.match(bath.reply, /near the bath/i);
  assert.match(bath.reply, /put the marbles away out of reach too/i);
  assert.match(bath.reply, /pause cooking until the water is closed/i);
  assert.match(bath.card?.play || '', /empty the bath/i);

  const table = localTurn('I am stepping away from the water table while they climb');
  assert.equal(table?.kind, 'safety-unsupervised-water');
  assert.match(table.reply, /near the water table/i);
  assert.match(table.reply, /lift them out feet-first now/i);

  const bucket = localTurn('Can I leave them near a bucket of water for a second?');
  assert.equal(bucket?.kind, 'safety-unsupervised-water');
  assert.match(bucket.reply, /bucket of water/i);

  const waterCook = localTurn('She wants a water bin while I cook at the stove');
  assert.equal(waterCook?.kind, 'safety-water-cooking');
  assert.equal(waterCook.card?.title, 'Safe spot while you cook');
});

test('localTurn handles calm-lap, small-scoop, and car-seat-voice branches', () => {
  const lap = localTurn('She is finally calm in my lap and I am exhausted');
  assert.equal(lap?.kind, 'calm-lap');
  assert.match(lap.reply, /after an exhausting stretch/i);
  assert.equal(lap.card?.title, 'Stay-close lap rest');

  const scoop = localTurn('Can we scoop small items in a sensory bin?');
  assert.equal(scoop?.kind, 'safety-small-scoop');
  assert.equal(scoop.card?.title, 'Large scoop, big soft balls');

  const carTeach = localTurn('Can I teach counting in the car seat while driving?', {
    start: 0,
    intake: { interest: 'dinosaurs' },
  });
  assert.equal(carTeach?.kind, 'car-seat-voice');
  assert.match(carTeach.reply, /practices listening, words, counting, and memory/i);

  const carStop = localTurn('We are in the car seat and he is all done, no more');
  assert.notEqual(carStop?.kind, 'car-seat-voice');
});

test('localTurn applies constraint pronoun fallback unless twins is present', () => {
  const withConstraint = localTurn('They are finally calm in my lap', {
    start: 0,
    constraints: 'pronoun: she',
  });
  assert.equal(withConstraint?.kind, 'calm-lap');
  assert.match(withConstraint.reply, /\bher\b/i);

  const withTwins = localTurn('The twins are finally calm in my lap', {
    start: 0,
    constraints: 'pronoun: she',
  });
  assert.equal(withTwins?.kind, 'calm-lap');
  assert.match(withTwins.reply, /\bthem\b/i);
});
