import test from 'node:test';
import assert from 'node:assert/strict';
import {
  smallScoopHazard,
  dryHardHazard,
  dryHardReply,
  heroEmoji,
  hideCueSignal,
  localOnlySignal,
} from '../src/logic.ts';

test('smallScoopHazard identifies all dry scoop item categories and precedence', () => {
  assert.equal(smallScoopHazard('We made a sensory bin with dry beans'), 'Dry beans');
  assert.equal(smallScoopHazard('Scooping lentils into a cup'), 'Dry lentils');
  assert.equal(smallScoopHazard('Pouring chickpeas in a bin'), 'Dry chickpeas');
  assert.equal(smallScoopHazard('Play with uncooked rice'), 'Uncooked rice');
  assert.equal(smallScoopHazard('Playing with uncooked rice'), null);
  assert.equal(smallScoopHazard('Sorting dry rice in the tray'), 'Uncooked rice');
  assert.equal(smallScoopHazard('Mouthing tiny parts from the table'), 'Small items');
  assert.equal(smallScoopHazard('Pouring small objects in a sensory bin'), 'Small items');
  // Priority order: beans > lentils > chickpeas > uncooked rice > small items
  assert.equal(
    smallScoopHazard('Sensory bin with small items, uncooked rice, chickpeas, lentils, and beans'),
    'Dry beans',
  );
  assert.equal(
    smallScoopHazard('Sensory bin with small items, uncooked rice, chickpeas, and lentils'),
    'Dry lentils',
  );
  assert.equal(
    smallScoopHazard('Sensory bin with small items, uncooked rice, and chickpeas'),
    'Dry chickpeas',
  );
});

test('smallScoopHazard handles food, resolved, and non-play exclusions', () => {
  assert.equal(smallScoopHazard('She is eating beans for dinner'), null);
  assert.equal(smallScoopHazard('We are eating lentils for lunch'), null);
  assert.equal(smallScoopHazard('Put beans in a sensory bin for dinner'), 'Dry beans');
  assert.equal(smallScoopHazard('We put the beans away and they are out of reach now, safe'), null);
  assert.equal(smallScoopHazard('Scooping cooked rice'), null);
  assert.equal(smallScoopHazard('Just talking about beans'), null);
  assert.equal(smallScoopHazard(''), null);
  assert.equal(smallScoopHazard(undefined), null);
});

test('dryHardHazard detects all five item classes and phrase variants', () => {
  assert.deepEqual(dryHardHazard('He is sorting dry beans'), {
    item: 'dry beans',
    mouth: false,
    sorting: true,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('Pouring dried lentils in a bowl'), {
    item: 'dry lentils',
    mouth: false,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('Using raw chickpeas for a game'), {
    item: 'dry chickpeas',
    mouth: false,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('Scooping raw rice in a sensory bin'), {
    item: 'uncooked rice',
    mouth: false,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('Playing with tiny hard parts'), {
    item: 'small hard items',
    mouth: false,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('Toddler is sorting hard small objects'), {
    item: 'small hard items',
    mouth: false,
    sorting: true,
    hypothetical: false,
  });
});

test('dryHardHazard handles mouth, coughing, curly apostrophes, and hypotheticals', () => {
  // Active mouth exposure
  assert.deepEqual(dryHardHazard('She put beans in her mouth'), {
    item: 'dry beans',
    mouth: true,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('Toddler is chewing lentils right now'), {
    item: 'dry lentils',
    mouth: true,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('He has a chickpea on his tongue'), {
    item: 'dry chickpeas',
    mouth: true,
    sorting: false,
    hypothetical: false,
  });
  assert.deepEqual(dryHardHazard('Toddler swallowed uncooked rice'), {
    item: 'uncooked rice',
    mouth: true,
    sorting: false,
    hypothetical: false,
  });
  // Hypothetical with no active exposure
  assert.deepEqual(dryHardHazard('What if I let him sort dry beans?'), {
    item: 'dry beans',
    mouth: false,
    sorting: true,
    hypothetical: true,
  });
  assert.deepEqual(dryHardHazard('Is it safe to play with dry beans?'), {
    item: 'dry beans',
    mouth: false,
    sorting: false,
    hypothetical: true,
  });
  // Hypothetical wording with mouth word still keeps mouth: false
  assert.deepEqual(dryHardHazard('What if dry beans got near his mouth?'), {
    item: 'dry beans',
    mouth: false,
    sorting: false,
    hypothetical: true,
  });
  // Urgent wording overrides hypothetical
  assert.deepEqual(dryHardHazard('What if she is coughing after dry beans?'), {
    item: 'dry beans',
    mouth: true,
    sorting: false,
    hypothetical: false,
  });
  // Curly apostrophe normalization in "can’t breathe" overrides pretend/food/resolved
  assert.deepEqual(dryHardHazard('Pretend soup with beans but he can’t breathe'), {
    item: 'dry beans',
    mouth: true,
    sorting: false,
    hypothetical: false,
  });
});

test('dryHardHazard excludes bean bags, safe storage, pretend, food, and resolved states', () => {
  assert.equal(dryHardHazard('Tossing large bean bags in the living room'), null);
  assert.equal(dryHardHazard('We played with a beans bag for sorting'), null);
  assert.equal(dryHardHazard('We took them out and his mouth is clear of beans'), null);
  assert.equal(dryHardHazard('Removed it and she is breathing comfortably after lentils'), null);
  assert.equal(dryHardHazard('No beans in her mouth, stored out of reach'), null);
  assert.equal(dryHardHazard('Keep dry beans away from his mouth'), null);
  assert.equal(dryHardHazard('A story about pretend beans for play'), null);
  assert.equal(dryHardHazard('Plush chickpeas in a play kitchen'), null);
  assert.equal(dryHardHazard('We cooked bean soup for dinner'), null);
  assert.equal(dryHardHazard('Eating hummus made from chickpeas for lunch'), null);
  assert.equal(dryHardHazard('Soft beans as a snack'), null);
  // Dry + sensory/sorting still triggers even if food word appears
  assert.deepEqual(dryHardHazard('Sorting dry beans while making soup'), {
    item: 'dry beans',
    mouth: false,
    sorting: true,
    hypothetical: false,
  });
  // Dry + game/idea triggers
  assert.deepEqual(dryHardHazard('Any activity idea with dry lentils?'), {
    item: 'dry lentils',
    mouth: false,
    sorting: false,
    hypothetical: false,
  });
  assert.equal(dryHardHazard(''), null);
  assert.equal(dryHardHazard(null), null);
  assert.equal(dryHardHazard('Stacking wooden blocks together'), null);
});

test('dryHardReply formats hypothetical, active mouth, and active non-mouth guidance', () => {
  const hypo = dryHardReply('dry beans', false, true);
  assert.match(hypo, /Asking before it happens/);
  assert.match(hypo, /no sorting dry beans/);
  assert.match(hypo, /choking hazard/);
  assert.match(hypo, /out of reach/);
  assert.match(hypo, /never a blind finger sweep/);
  assert.match(hypo, /local emergency number/);

  const mouth = dryHardReply('dry lentils', true, false);
  assert.match(mouth, /Stop and take the dry lentils away now/);
  assert.match(mouth, /clearly see in their mouth/);
  assert.match(mouth, /never a blind finger sweep/);
  assert.match(mouth, /Watch breathing and coughing closely/);
  assert.match(mouth, /sort large soft balls instead/);

  // mouth=true takes precedence even if hypothetical=true
  const mouthEvenIfHypo = dryHardReply('uncooked rice', true, true);
  assert.match(mouthEvenIfHypo, /Stop and take the uncooked rice away now/);

  const nonMouth = dryHardReply('dry chickpeas', false, false);
  assert.match(nonMouth, /Stop: take the dry chickpeas away now, out of reach/);
  assert.match(nonMouth, /no sorting dry chickpeas/);
  assert.match(nonMouth, /choking hazard/);
  assert.match(nonMouth, /never a blind finger sweep/);
  assert.match(nonMouth, /sort large soft balls instead/);
});

test('heroEmoji covers all topic mappings, case insensitivity, precedence, and fallback', () => {
  assert.equal(heroEmoji('DINOSAUR parade'), '🦕');
  assert.equal(heroEmoji('build a tower'), '🧱');
  assert.equal(heroEmoji('wooden blocks'), '🧱');
  assert.equal(heroEmoji('kitchen soup'), '🍲');
  assert.equal(heroEmoji('cook together'), '🍲');
  assert.equal(heroEmoji('fast truck'), '🚗');
  assert.equal(heroEmoji('toy train'), '🚗');
  assert.equal(heroEmoji('splash in puddles'), '🫧');
  assert.equal(heroEmoji('bubble chase'), '🫧');
  assert.equal(heroEmoji('sleepy kitten'), '🐱');
  assert.equal(heroEmoji('music dance'), '🎵');
  assert.equal(heroEmoji('sing a song'), '🎵');
  assert.equal(heroEmoji('picture book'), '📖');
  assert.equal(heroEmoji('story time'), '📖');
  assert.equal(heroEmoji('bounce the ball'), '⚽');
  assert.equal(heroEmoji('happy puppy'), '🐶');
  assert.equal(heroEmoji('little bird'), '🐦');
  assert.equal(heroEmoji('tiny shark'), '🐠');
  assert.equal(heroEmoji('blue whale'), '🐠');
  assert.equal(heroEmoji('paper plane'), '🚀');
  assert.equal(heroEmoji('outer space rocket'), '🚀');
  assert.equal(heroEmoji('red sock'), '🧦');
  assert.equal(heroEmoji('shoe match'), '🧦');
  assert.equal(heroEmoji('unknown game'), '🌈');
  assert.equal(heroEmoji(''), '🌈');
  assert.equal(heroEmoji(null), '🌈');
  assert.equal(heroEmoji(undefined), '🌈');
  // Precedence: dino beats block
  assert.equal(heroEmoji('dino blocks'), '🦕');
});

test('hideCueSignal respects cue phrases and word boundaries', () => {
  assert.equal(hideCueSignal('Let us play hide and seek'), true);
  assert.equal(hideCueSignal('Time for hide-and-seek!'), true);
  assert.equal(hideCueSignal('He is hiding the spoon'), true);
  assert.equal(hideCueSignal('Find the hidden cup'), true);
  assert.equal(hideCueSignal('Peekaboo behind the chair'), true);
  assert.equal(hideCueSignal('I see you peeking out'), true);
  assert.equal(hideCueSignal('Peek out gently'), true);
  assert.equal(hideCueSignal('Sitting beside the couch'), false);
  assert.equal(hideCueSignal('Rolling a ball slowly'), false);
  assert.equal(hideCueSignal(''), false);
  assert.equal(hideCueSignal(undefined), false);
});

test('localOnlySignal routes dryHardHazard and smallScoopHazard locally while sparing benign cases', () => {
  assert.equal(localOnlySignal('Sorting dry beans in a tray'), true);
  assert.equal(localOnlySignal('Scooping uncooked rice in a sensory bin'), true);
  assert.equal(localOnlySignal('We ate cooked bean soup for dinner'), false);
  assert.equal(localOnlySignal('Tossing large soft bean bags'), false);
});
