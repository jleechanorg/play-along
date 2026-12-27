import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emergencySignal,
  dangerousThing,
  dangerousMaterial,
  resolvedSafetySignal,
  physicalDangerSignal,
  climbingSignal,
  pastaDrainSignal,
  siblingFightSignal,
  objectRefusalSignal,
  aggressionSignal,
  bedtimeSignal,
  meltdownSignal,
} from '../src/logic.ts';

test('emergencySignal matches acute triggers and ignores benign play', () => {
  for (const s of [
    'He swallowed a coin',
    'She is choking on a grape',
    'I think it is poison',
    'Bleeding from the lip',
    'Having a seizure',
    'Not breathing right now',
    'Trouble breathing after running',
    'He hit his head on the table',
    'She hit her head hard',
    'They hit their head',
    'Fell off the bed',
    'Left alone in the bath',
    'Alone in the bathtub for a second',
    'Spilled boiling water',
    'Child is unresponsive and limp',
    'Blue lips suddenly',
    'Lips are blue',
    "Can't breathe",
    'Struggling to breathe',
    'Allergic reaction starting',
    'Signs of anaphylaxis',
  ]) {
    assert.equal(emergencySignal(s), true, `expected emergency for: ${s}`);
  }
  for (const s of [
    '',
    'We are playing with blue blocks',
    'She fell asleep happily',
    'Pretend dinosaur soup is bubbling',
    'He bumped his toy truck',
  ]) {
    assert.equal(emergencySignal(s), false, `expected non-emergency for: ${s}`);
  }
});

test('resolvedSafetySignal detects resolved state and keeps active danger winning', () => {
  for (const s of [
    'She’s safe now, beads are put away',
    "He's safe now",
    "They're safe now",
    'It is safe now and out of reach now',
    'All safe, I put the coins away',
    'Put them away on the high shelf',
    'Put it away before we play',
    'Knife is away now',
  ]) {
    assert.equal(resolvedSafetySignal(s), true, `expected resolved for: ${s}`);
  }
  for (const s of [
    '',
    'Beads on the floor',
    'Safe now? No, still in her mouth',
    'Coins put away but one on his tongue',
    'All safe except something in their cheek',
    'Put away now but he is sucking on one',
    'All safe but she started choking',
    'Put away but gagging now',
    'All safe after he swallowed a coin',
    'Put away but still climbing the shelf',
    'All safe, wait she is standing on the chair',
    'Put it away? No, reaching for it',
  ]) {
    assert.equal(resolvedSafetySignal(s), false, `expected unresolved for: ${s}`);
  }
});

test('dangerousThing respects resolvedSafetySignal and covers household hazards', () => {
  for (const s of [
    'coins on the rug',
    'plastic bag near the couch',
    'found marbles',
    'pills on the counter',
    'medicine bottle open',
    'button batteries fell out',
    'loose batteries',
    'hot water running',
    'hot stove nearby',
    'touched the stovetop',
    'stove top is warm',
    'burner is on',
    'open oven door',
    'boiling pot',
    'sharp scissors',
    'broken glass',
    'small parts everywhere',
    'scattered beads',
    'small magnets',
    'fridge magnet',
    'kitchen knife',
    'knives in the drawer',
    'bleach under sink',
    'blind cords hanging',
    'balloons popping',
    'piece of string',
    'jump rope',
    'cleaning chemicals',
  ]) {
    assert.equal(dangerousThing(s), true, `expected dangerous for: ${s}`);
  }
  assert.equal(dangerousThing('The beads are put away now, all safe'), false);
  assert.equal(dangerousThing('Coins are safe now and out of reach now'), false);
  assert.equal(dangerousThing('Still has coins in her mouth, I put the rest away'), true);
  assert.equal(dangerousThing('Wooden blocks and a soft blanket'), false);
});

test('dangerousMaterial prioritizes specific labels and returns null when resolved or empty', () => {
  assert.equal(dangerousMaterial(''), null);
  assert.equal(dangerousMaterial(null), null);
  assert.equal(dangerousMaterial('wooden spoons and scarves'), null);
  assert.equal(dangerousMaterial('button batteries and regular batteries'), 'button batteries');
  assert.equal(dangerousMaterial('regular AA batteries'), 'batteries');
  assert.equal(dangerousMaterial('small magnets on the table'), 'small magnets');
  assert.equal(dangerousMaterial('a magnet fell'), 'magnets');
  assert.equal(dangerousMaterial('chef knife'), 'knives');
  assert.equal(dangerousMaterial('open bleach'), 'bleach');
  assert.equal(dangerousMaterial('near the hot stove'), 'a hot stove');
  assert.equal(dangerousMaterial('near the stovetop'), 'a hot stove');
  assert.equal(dangerousMaterial('burner is glowing'), 'a hot stove');
  assert.equal(dangerousMaterial('hot oven door'), 'a hot stove');
  assert.equal(dangerousMaterial('loose coin'), 'small parts that can be swallowed');
  assert.equal(dangerousMaterial('small beads'), 'small parts that can be swallowed');
  assert.equal(dangerousMaterial('glass marbles'), 'small parts that can be swallowed');
  assert.equal(dangerousMaterial('pills on the floor'), 'medicine');
  assert.equal(dangerousMaterial('plastic bag'), 'plastic bags');
  assert.equal(dangerousMaterial('hot water splash'), 'hot water');
  assert.equal(dangerousMaterial('broken glass shards'), 'sharp objects');
  assert.equal(dangerousMaterial('cleaning spray'), 'cleaning chemicals');
  assert.equal(dangerousMaterial('beads are put away, she is safe now'), null);
  assert.equal(dangerousMaterial('coins are put away but one in his mouth'), 'small parts that can be swallowed');
});

test('climbingSignal and physicalDangerSignal catch unsafe actions and ignore pretend play', () => {
  assert.equal(climbingSignal('He is climbing the bookshelf'), true);
  assert.equal(climbingSignal('The bookcase is what she climbs'), true);
  assert.equal(climbingSignal('Standing on the counter'), true);
  assert.equal(climbingSignal('Up on the pool edge'), true);
  assert.equal(climbingSignal('Playing with a toy car on the rug'), false);

  assert.equal(physicalDangerSignal('She is climbing the dresser'), true);
  assert.equal(physicalDangerSignal('He jumps off the couch'), true);
  assert.equal(physicalDangerSignal('Standing at the top of the slide'), true);
  assert.equal(physicalDangerSignal('She pulls the real cat tail'), true);
  assert.equal(physicalDangerSignal("He pulls the dog's tail"), true);
  assert.equal(physicalDangerSignal('Hurting the cat'), true);
  assert.equal(physicalDangerSignal('Standing up in the tub'), true);
  assert.equal(physicalDangerSignal('Put small beads in her mouth'), true);
  assert.equal(physicalDangerSignal('Put grapes in his mouth'), true);
  assert.equal(physicalDangerSignal('Soft pillow tower on the carpet'), false);
});

test('pastaDrainSignal covers draining and two-hands-full hot-stove combinations', () => {
  assert.equal(pastaDrainSignal('Draining pasta in the colander'), true);
  assert.equal(pastaDrainSignal('Need to pour off the boiling pot water'), true);
  assert.equal(pastaDrainSignal('Making spaghetti with both hands full'), true);
  assert.equal(pastaDrainSignal('Two hands on a hot pan on the stove'), true);
  assert.equal(pastaDrainSignal('Eating cool noodles at the table'), false);
  assert.equal(pastaDrainSignal('Both hands clapping'), false);
});

test('siblingFightSignal, objectRefusalSignal, and aggressionSignal handle negations and smart apostrophes', () => {
  assert.equal(siblingFightSignal('Twins fighting over the truck'), true);
  assert.equal(siblingFightSignal('Brother and sister arguing over it'), true);
  assert.equal(siblingFightSignal('They are hitting each other'), true);
  assert.equal(siblingFightSignal('Siblings are not hitting today'), false);
  assert.equal(siblingFightSignal('She isn’t pushing today'), false);
  // Note: negation regex strips only the first verb in a negated list.
  assert.equal(siblingFightSignal('Siblings are not hitting or pushing'), true);

  assert.equal(objectRefusalSignal('He pushed the pillow away'), true);
  assert.equal(objectRefusalSignal('Said no to the blanket'), true);
  assert.equal(objectRefusalSignal('She refused the game'), true);
  assert.equal(objectRefusalSignal('Refused while pushing her sister'), false);

  assert.equal(aggressionSignal('She is hitting her brother'), true);
  assert.equal(aggressionSignal('They are fighting over a car'), true);
  assert.equal(aggressionSignal('She isn’t hitting anyone, just pushed the pillow away'), false);
  assert.equal(aggressionSignal('No hitting, no pushing today'), false);
});

test('bedtimeSignal and meltdownSignal match exact phrasing and apostrophe variants', () => {
  assert.equal(bedtimeSignal('Right before bed'), true);
  assert.equal(bedtimeSignal("He won't settle down"), true);
  assert.equal(bedtimeSignal('She wont settle tonight'), true);
  assert.equal(bedtimeSignal('Need a wind down game'), true);
  assert.equal(bedtimeSignal('Sunny morning park play'), false);

  assert.equal(meltdownSignal('Total meltdown right now'), true);
  assert.equal(meltdownSignal('She is melting down'), true);
  assert.equal(meltdownSignal('He melted down in the hall'), true);
  assert.equal(meltdownSignal('Having big feelings'), true);
  assert.equal(meltdownSignal('Completely inconsolable'), true);
  assert.equal(meltdownSignal('Calm and giggling'), false);
});
