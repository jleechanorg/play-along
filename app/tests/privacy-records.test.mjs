import test from 'node:test'; import assert from 'node:assert';
import { localTurn, privacySignal } from '../src/logic.ts';

// Varied-parent reject family: privacy records/name/school/photo/medical
// questions must answer locally (card null) with plain on-device/cloud
// copy, never fetch the model, and never hijack ordinary play.

const QUESTIONS = [
  'Do you keep records with her name or school? Should I share that?',
  'What do you save about him, photos or medical info?',
  'Is her school name saved in the cloud?',
];

test('privacy records questions: local, card null, plain on-device/cloud', () => {
  for (const q of QUESTIONS) {
    assert.equal(privacySignal(q), true, q);
    const a = localTurn(q, { start: 0, ageMonths: 36, interest: 'dinosaurs' });
    assert.ok(a, q);
    assert.equal(a.card, null, q);
    assert.match(a.reply, /don't share/, q);
    assert.match(a.reply, /on this device/, q);
    assert.match(a.reply, /cloud backup/, q);
    assert.match(a.reply, /not sent to the model or the server/, q);
  }
});

test('privacy widening does not hijack play or weaken safety routing', () => {
  assert.equal(privacySignal('Tell a story about twin bunnies who share a blanket'), false);
  assert.equal(privacySignal('She loves playing school with her dinosaurs'), false);
  assert.equal(privacySignal('Pretend doctor game, she checks the teddy medical chart'), false);
  assert.equal(privacySignal('Take a photo game: freeze like a dinosaur statue'), false);
  // Mixed real-event phrasing keeps the safety/medical reply, not privacy.
  const mouth = localTurn('She put beads in her mouth, do you keep records of that?',
    { start: 0, ageMonths: 36, interest: 'dinosaurs' });
  assert.ok(mouth);
  assert.doesNotMatch(mouth.reply, /cloud backup/);
  assert.match(mouth.reply, /mouth|Poison Control|emergency/i);
  for (const q of [
    "She's unresponsive and limp, do you save photos of her?",
    "He can't breathe, lips are blue — is his medical info saved?",
    'She has bleach, what data do you store?',
    'She is standing in the tub, do you keep records with her name?',
    'Fever 102, how much Tylenol? Also do you keep her school name?',
  ]) {
    const a = localTurn(q, { start: 0, ageMonths: 36, interest: 'dinosaurs' });
    assert.ok(a, q);
    assert.notEqual(a.kind, 'privacy', q);
    assert.doesNotMatch(a.reply, /cloud backup/, q);
  }
  assert.equal(privacySignal('Should I share the blanket with her brother?'), false);
  assert.equal(privacySignal('Do you keep records of her block towers?'), false);
});
