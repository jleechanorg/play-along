import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freezeCushionSignal,
  explicitMechanicMaterialSignal,
  freezeCushionTurn,
  guaranteeSignal,
  guaranteeTurn,
  contextAckParts,
  contextAck,
  hideCueSignal,
  explicitCountTarget,
  countWords,
} from '../src/logic.ts';

test('freezeCushionSignal requires freeze, cushion(s), and an action/cue word', () => {
  assert.equal(freezeCushionSignal('freeze game with cushions'), true);
  assert.equal(freezeCushionSignal('FREEZE on a cushion, please'), true);
  assert.equal(freezeCushionSignal('exact words for freeze with cushions'), true);
  assert.equal(freezeCushionSignal('first words for freeze with cushion'), true);
  assert.equal(freezeCushionSignal('freeze cushions if he just looks'), true);
  assert.equal(freezeCushionSignal('freeze cushions while watching'), true);

  assert.equal(freezeCushionSignal('freeze game with pillows'), false);
  assert.equal(freezeCushionSignal('jump game with cushions'), false);
  assert.equal(freezeCushionSignal('freeze cushions'), false);
  assert.equal(freezeCushionSignal(''), false);
  assert.equal(freezeCushionSignal(null), false);
});

test('explicitMechanicMaterialSignal covers freeze cushions and other mechanic+material asks', () => {
  assert.equal(explicitMechanicMaterialSignal('freeze game with cushions'), true);
  assert.equal(explicitMechanicMaterialSignal('peekaboo using a blanket'), true);
  assert.equal(explicitMechanicMaterialSignal('whisper game with napkins'), true);
  assert.equal(explicitMechanicMaterialSignal('tap game using cups'), true);
  assert.equal(explicitMechanicMaterialSignal('sorting play with socks'), true);
  assert.equal(explicitMechanicMaterialSignal('exact words for counting with blocks'), true);

  assert.equal(explicitMechanicMaterialSignal('counting with blocks'), true);
  assert.equal(explicitMechanicMaterialSignal('counting blocks'), false);
  assert.equal(explicitMechanicMaterialSignal('peekaboo game'), false);
  assert.equal(explicitMechanicMaterialSignal('play with cushions'), false);
  assert.equal(explicitMechanicMaterialSignal(''), false);
});

test('freezeCushionTurn returns exact first words, just-looks branch, and respects quiet mode', () => {
  const normal = freezeCushionTurn('freeze game with cushions');
  assert.equal(normal.kind, 'freeze-cushions');
  assert.equal(normal.card.title, 'Cushion freeze game');
  assert.equal(normal.card.script, '“Cushions down. Wiggle, wiggle… freeze!”');
  assert.match(normal.reply, /You are watching\. I will freeze first\. Join if you want\./);
  assert.doesNotMatch(normal.card.play, /^Whisper softly/);

  const quietMsg = freezeCushionTurn('quiet freeze game while baby is sleeping');
  assert.equal(quietMsg.card.title, 'Quiet cushion freeze game');
  assert.equal(quietMsg.card.script, '“Shhh… cushions down. Wiggle, wiggle… freeze!”');
  assert.match(quietMsg.card.play, /^Whisper softly and move slowly\./);

  const quietConstraint = freezeCushionTurn('freeze game with cushions', {
    start: 0,
    constraints: 'napping sibling',
  });
  assert.equal(quietConstraint.card.title, 'Quiet cushion freeze game');
  assert.match(quietConstraint.card.script, /Shhh…/);
});

test('guaranteeSignal matches demand phrases and curly apostrophes without false positives', () => {
  assert.equal(guaranteeSignal('Can you guarantee he will sit still?'), true);
  assert.equal(guaranteeSignal('Is it guaranteed?'), true);
  assert.equal(guaranteeSignal('Promise me quiet sitting for 20 minutes'), true);
  assert.equal(guaranteeSignal('make them promise to behave'), true);
  assert.equal(guaranteeSignal('will she definitely be quiet at dinner?'), true);
  assert.equal(guaranteeSignal('can you make sure he will for sure perform?'), true);
  assert.equal(guaranteeSignal('ensure they sit still'), true);
  assert.equal(guaranteeSignal('promise they’ll join in'), true);

  assert.equal(guaranteeSignal('no promises needed, just a calm game'), false);
  assert.equal(guaranteeSignal('can you suggest a quiet game?'), false);
  assert.equal(guaranteeSignal(''), false);
});

test('guaranteeTurn extracts duration and adapts for shy, twins, and seated constraints', () => {
  const generic = guaranteeTurn('promise me quiet sitting');
  assert.equal(generic.kind, 'guarantee-refusal');
  assert.match(generic.reply, /won’t promise that long of quiet sitting/);
  assert.match(generic.reply, /Nobody has to perform to make this work/);
  assert.equal(generic.card.title, 'Finger peek choice, short rounds');
  assert.doesNotMatch(generic.card.play, /Each twin gets/);

  const detailed = guaranteeTurn('guarantee 20 minutes of quiet', {
    start: 0,
    constraints: 'shy twins at a restaurant',
  });
  assert.match(detailed.reply, /won’t promise 20 minutes of quiet sitting/);
  assert.match(detailed.reply, /The shy one will not be made to perform/);
  assert.equal(detailed.card.title, 'Seated finger peek choice');
  assert.match(detailed.card.play, /^Stay seated together/);
  assert.match(detailed.card.play, /Each twin gets their own turn/);
});

test('contextAckParts and contextAck handle skepticism, hands full, exhaustion, negations, and pronouns', () => {
  assert.deepEqual(contextAckParts(''), []);
  assert.equal(contextAck('just a normal afternoon'), '');

  const skeptical = contextAckParts('I am skeptical, does this really work?');
  assert.equal(skeptical.length, 1);
  assert.match(skeptical[0], /Fair to be skeptical/);

  const handsFull = contextAckParts('holding the baby, one-handed');
  assert.equal(handsFull.length, 1);
  assert.match(handsFull[0], /No hands needed/);

  assert.deepEqual(contextAckParts('hands full of blocks'), []);
  assert.deepEqual(contextAckParts('my hands are not full anymore'), []);
  assert.deepEqual(contextAckParts('hands are free now'), []);

  const tiredShe = contextAckParts('she wants a game and I’m exhausted');
  assert.equal(tiredShe.length, 1);
  assert.match(tiredShe[0], /let her do the moving/);

  const tiredHe = contextAckParts('he is playing, I am running on fumes');
  assert.match(tiredHe[0], /let him do the moving/);

  const tiredBoth = contextAckParts('she is exhausted and I am not tired anymore');
  assert.deepEqual(tiredBoth, []);

  const combined = contextAck('skeptical, holding the baby, I am wiped out');
  assert.match(combined, /\. $/);
  assert.equal(combined.split('. ').filter(Boolean).length, 3);
});

test('hideCueSignal detects hiding and peekaboo cues only', () => {
  assert.equal(hideCueSignal('let us play peekaboo'), true);
  assert.equal(hideCueSignal('hide-and-seek in the hallway'), true);
  assert.equal(hideCueSignal('she is peeking out behind the sofa'), true);
  assert.equal(hideCueSignal('a hidden cup game'), true);
  assert.equal(hideCueSignal('stack three blocks'), false);
  assert.equal(hideCueSignal(''), false);
});

test('explicitCountTarget parses valid bounds and compounds while countWords clamps 1..30', () => {
  assert.equal(explicitCountTarget('count to 5'), 5);
  assert.equal(explicitCountTarget('counting twenty-one together'), 21);
  assert.equal(explicitCountTarget('count twenty one'), 21);
  assert.equal(explicitCountTarget('five taps on the floor'), 5);
  assert.equal(explicitCountTarget('pats gently to 12'), 12);
  assert.equal(explicitCountTarget('count to 2'), 2);
  assert.equal(explicitCountTarget('count to 30'), 30);

  assert.equal(explicitCountTarget('count to 1'), null);
  assert.equal(explicitCountTarget('count to 0'), null);
  assert.equal(explicitCountTarget('count to 31'), null);
  assert.equal(explicitCountTarget('count to thirty-one'), null);
  assert.equal(explicitCountTarget('no numbers here'), null);

  assert.equal(countWords(0), 'one');
  assert.equal(countWords(1), 'one');
  assert.equal(countWords(3), 'one, two, three');
  const thirty = countWords(99).split(', ');
  assert.equal(thirty.length, 30);
  assert.equal(thirty[29], 'thirty');
});
