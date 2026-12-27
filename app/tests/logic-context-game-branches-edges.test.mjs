import test from 'node:test';
import assert from 'node:assert/strict';
import { flexibleGame } from '../src/logic.ts';

test('twins one-blanket, prevBlanket rotation, blanket refusal, and object-push refusal', () => {
  const base = { start: 2, intake: { interest: 'dinosaurs' }, constraints: 'twins' };

  const sway = flexibleGame(base, 'We have one blanket and want to play', 0);
  assert.equal(sway.title, 'One blanket, both edges — sway together');
  assert.match(sway.prompt, /sway a little faster, freeze/);

  const swayWind = flexibleGame(base, 'One blanket to calm down before bed', 0);
  assert.equal(swayWind.title, 'One blanket, both edges — sway together');
  assert.match(swayWind.prompt, /slower and softer each time/);

  const float = flexibleGame(
    { ...base, prevTitles: ['One blanket, both edges — sway together'] },
    'We only have one blanket',
    0,
  );
  assert.equal(float.title, 'One blanket, lift and float count');
  assert.match(float.prompt, /lift both edges together/);

  const refused = flexibleGame(
    base,
    'Twins fighting, wind down, she pushed the blanket away',
    0,
  );
  assert.equal(refused.title, 'One rests, one plays beside');
  assert.match(refused.prompt, /no safety script needed/);
  assert.match(refused.prompt, /blanket/);

  const refusedWindNoBlanket = flexibleGame(
    base,
    'Twins hitting each other, calm down, no blanket',
    0,
  );
  assert.equal(refusedWindNoBlanket.title, 'Calm knee-pat ending, no blanket');
  assert.match(refusedWindNoBlanket.prompt, /You said no to the blanket/);

  const pillowPush = flexibleGame(base, 'He pushed the pillow away', 0);
  assert.equal(pillowPush.title, 'One rests, one plays beside');
  assert.match(pillowPush.prompt, /Pushing the pillow away/);
});

test('explicit story request outranks carried sibling/blanket constraints and rotates endings', () => {
  const twinsState = {
    start: 2,
    intake: { interest: 'cars' },
    constraints: 'twins, one blanket, pushing',
  };

  const bunnies = flexibleGame(twinsState, 'Tell a story about twins and bunnies', 0);
  assert.equal(bunnies.title, 'Quiet bunny story');
  assert.match(bunnies.prompt, /two little bunnies/);
  assert.match(bunnies.prompt, /one blanket/);

  const bathEven = flexibleGame(
    { start: 2, intake: { interest: 'dinosaurs' }, constraints: 'before bath' },
    'Read a story',
    0,
  );
  assert.equal(bathEven.title, 'Quiet dinosaur story');
  assert.match(bathEven.prompt, /tiptoed through the quiet evening/);
  assert.match(bathEven.prompt, /bath time\. The end\./);

  const bedOdd = flexibleGame(
    { start: 2, intake: { interest: 'trains' }, constraints: 'before bed' },
    'Tell a story',
    1,
  );
  assert.match(bedOdd.prompt, /walked very slowly/);
  assert.match(bedOdd.prompt, /curled up small and sleepy\. The end\./);

  const calmDefault = flexibleGame({ start: 2, intake: { interest: 'trucks' } }, 'A story please', 0);
  assert.match(calmDefault.prompt, /rested, calm and cozy\. The end\./);
});

test('restaurant and seated-quiet branches handle single child vs twins and cycle parity', () => {
  const single0 = flexibleGame({ start: 2, intake: { interest: 'dogs' } }, 'At a restaurant right now', 0);
  assert.equal(single0.title, 'Seated quiet restaurant game');
  assert.match(single0.prompt, /let your child copy it quietly/);

  const single1 = flexibleGame({ start: 2, intake: { interest: 'dogs' } }, 'At a restaurant right now', 1);
  assert.equal(single1.title, 'Seated quiet restaurant whisper-count');
  assert.match(single1.prompt, /whisper or point to the next number/);

  const twins0 = flexibleGame({ start: 2, intake: { interest: 'dogs' }, constraints: 'twins' }, 'Seated and quiet', 0);
  assert.equal(twins0.title, 'Seated quiet restaurant game for twins');
  assert.match(twins0.prompt, /Each twin uses their own hands/);

  const twins1 = flexibleGame({ start: 2, intake: { interest: 'dogs' }, constraints: 'twins' }, 'Seated and quiet', 1);
  assert.equal(twins1.title, 'Seated quiet restaurant whisper-count for twins');
  assert.match(twins1.prompt, /Both twins whisper-count at the same time/);
});

test('waiting room keeps safe interest nouns, filters material/dangerous nouns, and adds big-energy taps', () => {
  const safeInterest = flexibleGame({ start: 2, intake: { interest: 'trains' } }, 'In a waiting room', 0);
  assert.equal(safeInterest.title, 'Waiting-room whisper train');
  assert.match(safeInterest.prompt, /Whisper a tiny train hello/);

  const safeBig = flexibleGame({ start: 2, intake: { interest: 'dinosaurs' } }, 'Waiting room and he is wired', 0);
  assert.equal(safeBig.title, 'Waiting-room whisper dinosaur');
  assert.match(safeBig.prompt, /Big energy goes into seated knee taps/);

  const materialFiltered = flexibleGame({ start: 2, intake: { interest: 'blocks' } }, 'In a waiting room', 0);
  assert.equal(materialFiltered.title, 'Waiting-room spot game');

  const dangerousFiltered = flexibleGame({ start: 2, intake: { interest: 'marbles' } }, 'In a waiting room', 0);
  assert.equal(dangerousFiltered.title, 'Waiting-room spot game');

  const genericBig = flexibleGame({ start: 2, intake: { interest: 'playing together' } }, 'Waiting room and wiggly', 0);
  assert.equal(genericBig.title, 'Waiting-room spot game');
  assert.match(genericBig.script, /Tap, tap — rest\. Shake, shake — rest!/);
});

test('throwing reset and explicit count branches cover twins and single-child targets', () => {
  const toss = flexibleGame({ start: 2, intake: { interest: 'blocks' } }, 'She is throwing blocks', 0);
  assert.equal(toss.title, 'Soft toss reset — hard things rest');
  assert.match(toss.script, /Blocks are not for throwing/);

  const twinCount = flexibleGame({ start: 2, constraints: 'twins' }, 'count to 5', 0);
  assert.equal(twinCount.title, 'Both count pillow pats to 5');
  assert.match(twinCount.prompt, /No shared pillow, no turns/);

  const singlePillowCount = flexibleGame({ start: 2, constraints: 'pillow' }, 'count to 4', 0);
  assert.equal(singlePillowCount.title, 'Count pats to 4');
  assert.match(singlePillowCount.prompt, /or the pillow/);

  const singleBareCount = flexibleGame({ start: 2 }, 'count to 3', 0);
  assert.equal(singleBareCount.title, 'Count pats to 3');
  assert.doesNotMatch(singleBareCount.prompt, /or the pillow/);
});

test('advanced/different branches scale count target and rotate twin mechanics across cycle mod 4', () => {
  const twinsPillows = { start: 2, constraints: 'twins, pillows, one blanket' };
  const titles = [0, 1, 2, 3].map((c) => flexibleGame(twinsPillows, 'Give us a different game', c).title);
  assert.deepEqual(titles, [
    'Both push, both count — own pillows',
    'Both march and count — own pillows',
    'Both pat and count — own pillows',
    'Both peek and count — own pillows',
  ]);
  // Wraparound matches cycle 0
  assert.equal(flexibleGame(twinsPillows, 'Give us a different game', 4).title, titles[0]);

  const twenty = flexibleGame({ start: 2, constraints: 'twins, socks' }, 'Too easy, count to twenty in full sentences', 0);
  assert.equal(twenty.title, 'Both push, both count — own socks');
  assert.match(twenty.prompt, /all the way to 20/);
  assert.match(twenty.prompt, /I can count all the way to 20/);

  const olderDefault = flexibleGame({ start: 2, ageMonths: 30 }, 'Something different', 0);
  assert.equal(olderDefault.title, 'March, count, freeze — step up');
  assert.match(olderDefault.prompt, /all the way to 8/);

  const youngerDefault = flexibleGame({ start: 2, ageMonths: 20 }, 'Something different', 0);
  assert.match(youngerDefault.prompt, /all the way to 5/);

  const carryMat = flexibleGame({ start: 2, constraints: 'blanket' }, 'Make it harder', 0);
  assert.equal(carryMat.title, 'Carry, count, freeze');
  assert.match(carryMat.prompt, /carry the blanket across the room/);
});

test('twins fallback combines shy, wild, and no-mess modifiers', () => {
  const both = flexibleGame({ start: 2, intake: { interest: 'cats' }, constraints: 'twins shy wild no mess' }, '', 0);
  assert.equal(both.title, 'Twins side by side: shy chooser + wild stomper');
  assert.match(both.prompt, /shy one chooses by pointing/);
  assert.match(both.prompt, /wild-energy one stomps big/);
  assert.match(both.prompt, /No mess: hands and voices only/);

  const shyOnly = flexibleGame({ start: 2, constraints: 'twins shy' }, '', 0);
  assert.equal(shyOnly.title, 'Twins side by side: shy chooser, softly');

  const wildOnly = flexibleGame({ start: 2, constraints: 'twins wild' }, '', 0);
  assert.equal(wildOnly.title, 'Twins side by side: wild-energy stomps and freeze');

  const plain = flexibleGame({ start: 2, intake: { interest: 'songs' }, constraints: 'twins' }, '', 0);
  assert.equal(plain.title, 'Twins side by side: songs together');
});
