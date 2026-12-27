import test from 'node:test';
import assert from 'node:assert/strict';
import {
  explicitMechanicMaterialSignal,
  fixPronounGrammar,
  repairTruncatedPlay,
  playIsTruncated,
  statedPronoun,
  contextAckParts,
  contextAck,
  mirrorPronouns,
} from '../src/logic.ts';

test('playIsTruncated detects empty, dangling tails, and dangling Say: transitions', () => {
  assert.equal(playIsTruncated(''), true);
  assert.equal(playIsTruncated('   \n\t  '), true);
  assert.equal(playIsTruncated('Tap the cushion and'), true);
  assert.equal(playIsTruncated('Tap the cushion with...'), true);
  assert.equal(playIsTruncated('Point at the blue block because;'), true);
  assert.equal(playIsTruncated('Say hello to the”'), true);
  assert.equal(playIsTruncated('Hold the spoon and Say: "Tap tap."'), true);
  assert.equal(playIsTruncated('Wait for the Say: "Ready?"'), true);

  assert.equal(playIsTruncated('Tap the cushion twice.'), false);
  assert.equal(playIsTruncated('Roll the ball. Say: "Your turn!"'), false);
  assert.equal(playIsTruncated('Smile and wait quietly'), false);
  assert.equal(playIsTruncated(null), true);
  assert.equal(playIsTruncated(undefined), true);
});

test('repairTruncatedPlay strips stacked tails, Say: lead-ins, and repairs casing', () => {
  assert.equal(repairTruncatedPlay(''), '');
  assert.equal(repairTruncatedPlay('   '), '');
  // Single-word dangling tokens have no preceding whitespace to strip.
  assert.equal(repairTruncatedPlay('and'), 'And.');
  assert.equal(repairTruncatedPlay('and or but with the a'), 'And.');

  assert.equal(
    repairTruncatedPlay('tap the cushion and with the'),
    'Tap the cushion.',
  );
  assert.equal(
    repairTruncatedPlay('roll it slowly and Say: "Your turn!"'),
    'Roll it slowly Say: "Your turn!"',
  );
  assert.equal(
    repairTruncatedPlay('first wait. then tap! now pause? smile'),
    'First wait. Then tap! Now pause? Smile.',
  );
  assert.equal(
    repairTruncatedPlay('  sit on them own lap   and  '),
    'Sit on their own lap.',
  );
  assert.equal(
    repairTruncatedPlay('whisper "peekaboo"'),
    'Whisper "peekaboo"',
  );
});

test('fixPronounGrammar fixes possessive positions without altering object uses', () => {
  assert.equal(fixPronounGrammar(''), '');
  assert.equal(fixPronounGrammar(null), '');
  assert.equal(
    fixPronounGrammar('Them own spot, they own pace, them fingers and them laps.'),
    'their own spot, their own pace, their fingers and their laps.',
  );
  assert.equal(
    fixPronounGrammar('Give them a turn and watch them play with them blocks.'),
    'Give them a turn and watch them play with them blocks.',
  );
});

test('statedPronoun handles singular, mixed, absent, and smart-apostrophe inputs', () => {
  assert.equal(statedPronoun('He loves trucks and his hat'), 'he');
  assert.equal(statedPronoun('He’s smiling at me'), 'he');
  assert.equal(statedPronoun('She grabbed her cup'), 'she');
  assert.equal(statedPronoun('She’s ready for a song'), 'she');
  assert.equal(statedPronoun('He and she are playing together'), 'they');
  assert.equal(statedPronoun('The hero pushed there on the shell'), 'they');
  assert.equal(statedPronoun(''), 'they');
  assert.equal(statedPronoun(null), 'they');
});

test('contextAckParts and contextAck handle negations, child tiredness, and pronouns', () => {
  assert.deepEqual(contextAckParts(''), []);
  assert.equal(contextAck(''), '');

  // Child-tired and hands-full-of-objects substitutions should not trigger parent acks.
  assert.deepEqual(contextAckParts("She's exhausted and has her hands full of blocks"), []);
  assert.deepEqual(contextAckParts('He is tired after the park'), []);
  assert.deepEqual(contextAckParts('They are wiped out'), []);

  // Explicit negations suppress hands-full and exhausted acknowledgements.
  assert.deepEqual(contextAckParts('My hands are not full and I am not tired anymore'), []);
  assert.deepEqual(contextAckParts('No longer hands full, no longer exhausted'), []);

  const heParts = contextAckParts("I'm beat and he loves tapping");
  assert.equal(heParts.length, 1);
  assert.match(heParts[0], /let him do the moving/);

  const sheParts = contextAckParts("I’m running on fumes while she watches");
  assert.equal(sheParts.length, 1);
  assert.match(sheParts[0], /let her do the moving/);

  const combo = contextAckParts("Not sure this works, one-handed, and I'm exhausted");
  assert.equal(combo.length, 3);
  assert.equal(contextAck("Not sure this works, one-handed, and I'm exhausted"), combo.join('. ') + '. ');
  assert.match(combo[2], /let them do the moving/);
});

test('mirrorPronouns preserves authority/item phrases and mirrors contractions and beats', () => {
  assert.equal(mirrorPronouns("They're ready to play.", 'they'), "They're ready to play.");
  assert.equal(
    mirrorPronouns("They're calm when they aren't rushed, and theirs is waiting.", 'she'),
    "She's calm when she isn't rushed, and her is waiting.",
  );
  assert.equal(
    mirrorPronouns('Call the emergency number and follow their instructions.', 'he'),
    "Call the emergency number and follow the dispatcher's instructions.",
  );
  assert.equal(
    mirrorPronouns('Ask the dispatcher and follow their instructions.', 'she'),
    "Ask the dispatcher and follow the dispatcher's instructions.",
  );
  assert.equal(
    mirrorPronouns('Keep them away, tip them back, and skip them if they giggle.', 'he'),
    'Keep them away, tip them back, and skip them if he giggles.',
  );
  assert.equal(
    mirrorPronouns('They laughed together. “Ready?” they asked.', 'she'),
    'She laughed with a friend. “Ready?” She asked.',
  );
  assert.equal(mirrorPronouns('', 'he'), '');
});

test('explicitMechanicMaterialSignal requires mechanic, material, and play cue', () => {
  assert.equal(explicitMechanicMaterialSignal(''), false);
  assert.equal(explicitMechanicMaterialSignal(null), false);
  assert.equal(explicitMechanicMaterialSignal('peekaboo game with a scarf'), true);
  assert.equal(explicitMechanicMaterialSignal('counting blocks using exact words'), true);
  assert.equal(explicitMechanicMaterialSignal('freeze game with cushions please'), true);

  // Missing one required dimension
  assert.equal(explicitMechanicMaterialSignal('peekaboo scarf'), false);
  assert.equal(explicitMechanicMaterialSignal('game with a scarf'), false);
  assert.equal(explicitMechanicMaterialSignal('peekaboo game outside'), false);
});
