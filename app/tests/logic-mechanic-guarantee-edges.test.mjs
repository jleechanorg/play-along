import test from 'node:test';
import assert from 'node:assert/strict';
import {
  explicitMechanicMaterialSignal,
  freezeCushionTurn,
  guaranteeTurn,
} from '../src/logic.ts';

test('explicitMechanicMaterialSignal detects freeze-cushion delegation and mechanic+material combos', () => {
  // Delegated to freezeCushionSignal (note: trigger words like 'watching' or 'first words')
  assert.equal(explicitMechanicMaterialSignal('freeze with cushions while just watching'), true);
  assert.equal(explicitMechanicMaterialSignal('Freeze cushions, exact words please'), true);
  assert.equal(explicitMechanicMaterialSignal('freeze cushion first words'), true);

  // Explicit mechanic + material + trigger combos
  const positives = [
    'peekaboo game with a scarf',
    'hide and find using cups',
    'copy-cat play with socks',
    'copy my song please using a blanket',
    'counting blocks game',
    'sorting blocks with play',
    'story with cardboard please',
    'song using a washcloth',
    'whisper game with napkins',
    'tap game using pillows',
    'PEEKABOO WITH A BLANKET',
    'counting cup play',
    'sorting napkin using exact words',
  ];
  for (const msg of positives) {
    assert.equal(explicitMechanicMaterialSignal(msg), true, msg);
  }
});

test('explicitMechanicMaterialSignal rejects incomplete, empty, and substring-only inputs', () => {
  const negatives = [
    '',
    '   ',
    null,
    undefined,
    'freeze game right now', // missing material
    'cushions please play', // missing mechanic
    'peekaboo scarf', // missing trigger word (game/play/please/with/using/exact words)
    'history book game with blanket', // 'history' should not match \bstory\b
    'cupcake sorting game', // 'cupcake' should not match \bcups?\b
    'blocked counting game', // 'blocked' should not match \bblocks?\b
    'cushioning freeze game', // 'cushioning' should not match \bcushions?\b
  ];
  for (const msg of negatives) {
    assert.equal(explicitMechanicMaterialSignal(msg), false, String(msg));
  }
});

test('freezeCushionTurn returns exact default wording and handles missing state', () => {
  const turn = freezeCushionTurn('freeze game with cushions');
  assert.equal(turn.kind, 'freeze-cushions');
  assert.ok(turn.card);
  assert.equal(turn.card.title, 'Cushion freeze game');
  assert.equal(turn.card.script, '“Cushions down. Wiggle, wiggle… freeze!”');
  assert.ok(turn.reply.includes('“Cushions down. Wiggle, wiggle… freeze!”'));
  assert.ok(turn.reply.includes('“You are watching. I will freeze first. Join if you want.”'));
  assert.ok(turn.card.play.startsWith('Put the cushions flat on the floor'));
  assert.ok(!turn.card.play.includes('Whisper softly and move slowly.'));
  assert.ok(turn.card.play.includes('You are watching. I will freeze first. Join if you want.'));
  assert.match(turn.card.watch_for, /Freezing with you/);

  // Empty message and undefined state still return a valid deterministic turn
  const empty = freezeCushionTurn('', undefined);
  assert.equal(empty.kind, 'freeze-cushions');
  assert.equal(empty.card?.title, 'Cushion freeze game');
});

test('freezeCushionTurn enables quiet mode from message or state.constraints', () => {
  const fromMessage = [
    'quiet freeze game with cushions',
    'make it QUIETER with cushions',
    'hushed cushion freeze',
    'whisper freeze game',
    'baby sleeping freeze game',
    'baby is sleeping, cushions',
    'sister is napping so freeze cushions',
  ];
  for (const msg of fromMessage) {
    const turn = freezeCushionTurn(msg);
    assert.equal(turn.card?.title, 'Quiet cushion freeze game', msg);
    assert.equal(turn.card?.script, '“Shhh… cushions down. Wiggle, wiggle… freeze!”', msg);
    assert.ok(turn.card?.play.startsWith('Whisper softly and move slowly. '), msg);
    assert.ok(turn.reply.includes('Shhh… cushions down. Wiggle, wiggle… freeze!'), msg);
  }

  // Quiet triggered solely via state.constraints
  const fromConstraint = freezeCushionTurn('freeze game with cushions', {
    start: 0,
    constraints: 'BABY IS SLEEPING',
  });
  assert.equal(fromConstraint.card?.title, 'Quiet cushion freeze game');
  assert.equal(fromConstraint.card?.script, '“Shhh… cushions down. Wiggle, wiggle… freeze!”');

  // Word boundaries: non-matching substrings do not enable quiet mode
  const notQuiet = freezeCushionTurn('unquiet snapping freeze game', {
    start: 0,
    constraints: 'no snapping',
  });
  assert.equal(notQuiet.card?.title, 'Cushion freeze game');
  assert.equal(notQuiet.card?.script, '“Cushions down. Wiggle, wiggle… freeze!”');
});

test('guaranteeTurn returns honest default refusal and handles missing state', () => {
  const turn = guaranteeTurn('guarantee they will sit still');
  assert.equal(turn.kind, 'guarantee-refusal');
  assert.ok(turn.card);
  assert.equal(turn.card.title, 'Finger peek choice, short rounds');
  assert.ok(turn.reply.includes('I won’t promise that long of quiet sitting'));
  assert.ok(turn.reply.includes('Nobody has to perform to make this work'));
  assert.ok(turn.card.play.startsWith('Sit close together, hands only, with no toys needed.'));
  assert.ok(turn.card.play.includes('They can peek a finger up, point to yours, or just watch.'));
  assert.match(turn.card.script, /I’ll go first/);
  assert.match(turn.card.watch_for, /Watching you model it/);

  const empty = guaranteeTurn('', undefined);
  assert.equal(empty.kind, 'guarantee-refusal');
  assert.ok(empty.reply.includes('that long'));
});

test('guaranteeTurn extracts 1-2 digit durations and rejects 3-digit numbers', () => {
  assert.ok(guaranteeTurn('promise 5 min quiet').reply.includes('5 minutes of quiet sitting'));
  assert.ok(guaranteeTurn('guarantee 20 minutes').reply.includes('20 minutes of quiet sitting'));
  assert.ok(guaranteeTurn('ensure 15 minute sit').reply.includes('15 minutes of quiet sitting'));
  // 3-digit number does not match \b(\d{1,2})\s*(?:min|minute)
  assert.ok(guaranteeTurn('guarantee 120 minutes quiet').reply.includes('that long of quiet sitting'));
});

test('guaranteeTurn adapts for shy, twins, and seated/restaurant flags across message and constraints', () => {
  const combined = guaranteeTurn('guarantee 10 min quiet at a restaurant', {
    start: 0,
    constraints: 'SHY TWINS',
  });
  assert.equal(combined.card?.title, 'Seated finger peek choice');
  assert.ok(combined.reply.includes('10 minutes of quiet sitting'));
  assert.ok(combined.reply.includes('The shy one will not be made to perform'));
  assert.ok(combined.card?.play.startsWith('Stay seated together, hands in laps or flat on the table edge'));
  assert.ok(combined.card?.play.includes('Each twin gets their own turn to peek, point, or watch'));

  // 'seated' keyword triggers seated branch without 'restaurant'
  const seatedOnly = guaranteeTurn('promise quiet while seated');
  assert.equal(seatedOnly.card?.title, 'Seated finger peek choice');
  assert.ok(seatedOnly.card?.play.startsWith('Stay seated together'));

  // 'twins' and 'shy' in message without constraints
  const msgFlags = guaranteeTurn('make sure shy twins stay quiet');
  assert.ok(msgFlags.reply.includes('The shy one will not be made to perform'));
  assert.ok(msgFlags.card?.play.includes('Each twin gets their own turn'));

  // Word boundaries: 'shyness', 'twin' (singular), 'unseated' should not trigger specialized branches
  const boundary = guaranteeTurn('shyness with one twin unseated');
  assert.equal(boundary.card?.title, 'Finger peek choice, short rounds');
  assert.ok(boundary.reply.includes('Nobody has to perform'));
  assert.ok(boundary.card?.play.includes('They can peek a finger up'));
});
