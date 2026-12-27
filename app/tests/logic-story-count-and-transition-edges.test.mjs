import test from 'node:test';
import assert from 'node:assert/strict';
import {
  heroEmoji,
  explicitCountTarget,
  countWords,
  storyRequestSignal,
  storyText,
  hideCueSignal,
  bedtimeSignal,
  guiltSignal,
  carSeatSignal,
  tantrumTransitionSignal,
} from '../src/logic.ts';

test('heroEmoji maps every keyword group, respects precedence, and falls back to rainbow', () => {
  const cases = [
    ['toy dinosaur', '🦕'],
    ['DINO stomps', '🦕'],
    ['wooden blocks', '🧱'],
    ['build a tower', '🧱'],
    ['pretend soup', '🍲'],
    ['kitchen spoons', '🍲'],
    ['toy cars', '🚗'],
    ['red truck', '🚗'],
    ['choo choo train', '🚗'],
    ['bubbles', '🫧'],
    ['water play', '🫧'],
    ['puddle splash', '🫧'],
    ['little cat', '🐱'],
    ['kitten paws', '🐱'],
    ['silly song', '🎵'],
    ['dance party', '🎵'],
    ['picture book', '📖'],
    ['bedtime story', '📖'],
    ['bouncy ball', '⚽'],
    ['happy dog', '🐶'],
    ['puppy chase', '🐶'],
    ['blue bird', '🐦'],
    ['tiny fish', '🐠'],
    ['shark fin', '🐠'],
    ['whale tail', '🐠'],
    ['paper plane', '🚀'],
    ['rocket ship', '🚀'],
    ['outer space', '🚀'],
    ['lost sock', '🧦'],
    ['shoe parade', '🧦'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(heroEmoji(input), expected, `heroEmoji(${JSON.stringify(input)})`);
  }

  // First matching branch wins when multiple keywords appear
  assert.equal(heroEmoji('dino riding a train with blocks'), '🦕');
  assert.equal(heroEmoji('building a car track'), '🧱');

  // Empty, null, undefined, and unknown inputs fall back to rainbow
  assert.equal(heroEmoji(''), '🌈');
  assert.equal(heroEmoji(null), '🌈');
  assert.equal(heroEmoji(undefined), '🌈');
  assert.equal(heroEmoji('paper hat'), '🌈');
  // Note: substring regex matches 'car' inside 'cardboard'
  assert.equal(heroEmoji('cardboard hat'), '🚗');
});

test('explicitCountTarget parses digits, word numbers, compounds, and rejects out-of-range targets', () => {
  assert.equal(explicitCountTarget('count to 5'), 5);
  assert.equal(explicitCountTarget('counting 12'), 12);
  assert.equal(explicitCountTarget('count to twenty-one'), 21);
  assert.equal(explicitCountTarget('count to twenty one'), 21);
  assert.equal(explicitCountTarget('count to thirty'), 30);
  assert.equal(explicitCountTarget('three taps please'), 3);
  assert.equal(explicitCountTarget('8 claps in a row'), 8);
  assert.equal(explicitCountTarget('do 10 stomps'), 10);
  assert.equal(explicitCountTarget('five pushes on the truck'), 5);
  assert.equal(explicitCountTarget('two counts'), 2);
  assert.equal(explicitCountTarget('four times'), 4);
  assert.equal(explicitCountTarget('pats the pillow slowly to seven'), 7);
  assert.equal(explicitCountTarget('taps on the drum up to 15'), 15);

  // Out-of-range and unsupported compound numbers must return null instead of prefix-matching
  assert.equal(explicitCountTarget('count to 0'), null);
  assert.equal(explicitCountTarget('count to 1'), null);
  assert.equal(explicitCountTarget('count to one'), null);
  assert.equal(explicitCountTarget('count to 31'), null);
  assert.equal(explicitCountTarget('count to thirty-one'), null);
  assert.equal(explicitCountTarget('count to thirty one'), null);
  assert.equal(explicitCountTarget('count to twenty-nine'), 29);

  // Non-counting text
  assert.equal(explicitCountTarget(''), null);
  assert.equal(explicitCountTarget('let us play a quiet game'), null);
  assert.equal(explicitCountTarget('I have five apples'), null);
});

test('countWords clamps to [1, 30] and formats hyphenated compounds', () => {
  assert.equal(countWords(0), 'one');
  assert.equal(countWords(-5), 'one');
  assert.equal(countWords(1), 'one');
  assert.equal(countWords(3), 'one, two, three');

  const twenty = countWords(20).split(', ');
  assert.equal(twenty.length, 20);
  assert.equal(twenty[18], 'nineteen');
  assert.equal(twenty[19], 'twenty');

  const thirty = countWords(30).split(', ');
  assert.equal(thirty.length, 30);
  assert.equal(thirty[20], 'twenty-one');
  assert.equal(thirty[29], 'thirty');

  // Values above 30 clamp to 30
  assert.equal(countWords(99), countWords(30));
});

test('storyRequestSignal handles fresh requests, bare leads, and again-suppression rules', () => {
  assert.equal(storyRequestSignal('story'), true);
  assert.equal(storyRequestSignal('  a quiet story please'), true);
  assert.equal(storyRequestSignal('tell a short story about dinosaurs'), true);
  assert.equal(storyRequestSignal('bedtime story'), true);
  assert.equal(storyRequestSignal('calm stories before bath'), true);
  assert.equal(storyRequestSignal('no blocks, just a story'), true);

  // "again" suppresses unless paired with different/another/new
  assert.equal(storyRequestSignal('tell that story again'), false);
  assert.equal(storyRequestSignal('story again please'), false);
  assert.equal(storyRequestSignal('tell another story again'), true);
  assert.equal(storyRequestSignal('different story please again'), true);
  assert.equal(storyRequestSignal('new short story again'), true);
  assert.equal(storyRequestSignal('another story again'), false);

  // Non-story or contextless mentions
  assert.equal(storyRequestSignal(''), false);
  assert.equal(storyRequestSignal('the story ended'), false);
  assert.equal(storyRequestSignal('play with blocks'), false);
});

test('storyText cycles variants, normalizes interests, and falls back to friend', () => {
  const dinoState = { intake: { interest: 'pretend dinos' } };
  const v0 = storyText(dinoState, 0);
  const v1 = storyText(dinoState, 1);
  const v2 = storyText(dinoState, 2);

  assert.match(v0, /little dinosaur\./);
  assert.match(v1, /little dinosaur went pat, pat, pat/);
  assert.match(v2, /little dinosaur heard a tiny sound/);
  assert.equal(storyText(dinoState, 3), v0);
  assert.equal(storyText(dinoState, -1), v1);
  assert.equal(storyText({ intake: { interest: 'making trains' } }, 0).includes('little train.'), true);
  assert.equal(storyText({ intake: { interest: 'bunnies' } }, 0).includes('little bunny.'), true);

  // Empty/generic interest falls back to "friend"
  assert.match(storyText({}, 0), /little friend\./);
  assert.match(storyText({ intake: { interest: 'no blocks' } }, 0), /little friend\./);

  // Defaults to state.storyVariant when variant argument is omitted
  assert.equal(storyText({ intake: { interest: 'cars' }, storyVariant: 2 }), storyText({ intake: { interest: 'cars' } }, 2));
});

test('hideCueSignal matches hide/peekaboo cues with word boundaries', () => {
  for (const text of [
    'hide the ball',
    'she is hiding behind the chair',
    'hidden under a cup',
    'let us play peekaboo',
    'hide and seek',
    'HIDE-AND-SEEK',
    'peek out slowly',
    'peeking out of the blanket',
  ]) {
    assert.equal(hideCueSignal(text), true, text);
  }

  for (const text of ['', 'stacking blocks', 'rolling a car', 'quiet breathing']) {
    assert.equal(hideCueSignal(text), false, text);
  }
});

test('bedtimeSignal matches wind-down and sleep-resistance cues', () => {
  for (const text of [
    'bedtime routine',
    'calm game before bed',
    'something quiet before sleep',
    "he won't settle down",
    'she wont settle tonight',
    'help us wind down',
  ]) {
    assert.equal(bedtimeSignal(text), true, text);
  }

  for (const text of ['', 'morning park trip', 'snack time', 'car ride']) {
    assert.equal(bedtimeSignal(text), false, text);
  }
});

test('guiltSignal handles straight and curly apostrophes and ignores neutral statements', () => {
  for (const text of [
    "I feel like I'm failing",
    'I feel like I’m failing at this',
    'I am failing as a parent',
    'feeling so guilty today',
    "I'm a terrible mom",
    'bad dad moment',
    'not doing enough for her',
    'not playing enough',
    'letting them down',
    'worst parent ever',
  ]) {
    assert.equal(guiltSignal(text), true, text);
  }

  for (const text of ['', 'we had fun with blocks', 'what game should we play next?', 'she smiled today']) {
    assert.equal(guiltSignal(text), false, text);
  }
});

test('carSeatSignal matches calm driving contexts and suppresses active distress', () => {
  assert.equal(carSeatSignal('game for the car seat'), true);
  assert.equal(carSeatSignal('stuck in carseat for 20 minutes'), true);
  assert.equal(carSeatSignal("while I'm driving"), true);
  assert.equal(carSeatSignal('while I drive to preschool'), true);
  assert.equal(carSeatSignal('singing in the car'), true);

  // Suppressed when paired with tantrum/screaming/meltdown/leaving the park
  assert.equal(carSeatSignal('car seat tantrum'), false);
  assert.equal(carSeatSignal('screaming in the car seat'), false);
  assert.equal(carSeatSignal('meltdown while I drive'), false);
  assert.equal(carSeatSignal('in the car after leave the park'), false);
  assert.equal(carSeatSignal('playing on the living room rug'), false);
});

test('tantrumTransitionSignal distinguishes transitions, calm car seat learning, and bedtime', () => {
  assert.equal(tantrumTransitionSignal('tantrum when leaving the park'), true);
  assert.equal(tantrumTransitionSignal('meltdown over putting shoes on'), true);
  assert.equal(tantrumTransitionSignal('screaming in the car seat'), true);
  assert.equal(tantrumTransitionSignal('refusing the car seat'), true);
  assert.equal(tantrumTransitionSignal('leave the park, what exact words should I say?'), true);
  assert.equal(tantrumTransitionSignal('leave home screaming'), true);
  assert.equal(tantrumTransitionSignal('melting down at bath transition'), true);

  // Calm car seat learning prompt is suppressed
  assert.equal(tantrumTransitionSignal('what skill can I teach in the car seat while driving?'), false);

  // Bedtime without park/car seat is suppressed from tantrumTransitionSignal
  assert.equal(tantrumTransitionSignal('meltdown at bedtime'), false);
  assert.equal(tantrumTransitionSignal('tantrum before sleep'), false);
  // Bedtime WITH park/car seat still matches
  assert.equal(tantrumTransitionSignal('tantrum at bedtime after the park'), true);

  // Unrelated calm input
  assert.equal(tantrumTransitionSignal(''), false);
  assert.equal(tantrumTransitionSignal('happy park play with bubbles'), false);
});
