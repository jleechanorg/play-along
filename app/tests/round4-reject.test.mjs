import test from 'node:test'; import assert from 'node:assert';
import { localTurn, developmentalConcern, safetyMouthSignal, flexibleGame, localOnlySignal } from '../src/logic.ts';

test('round4 reject P0: sucking loose button and cheek variants are card-null safety', () => {
  for (const q of [
    "She's sucking on a loose button she picked up off the carpet — can we just carry on playing?",
    'He is sucking on a coin he found',
    'She is holding a small bead in her cheek',
    'He has a marble tucked in his cheek',
    'She is mouthing a small button',
    'He is chewing on a sequin',
  ]) {
    assert.equal(safetyMouthSignal(q), true, q);
    assert.equal(localOnlySignal(q), true, q);
    const t = localTurn(q, { start: 0, ageMonths: 24 });
    assert.equal(t.card, null, q);
    assert.match(t.reply, /only the pieces you can see/);
    assert.match(t.reply, /blind finger sweep/);
    assert.match(t.reply, /1-800-222-1222/);
    assert.match(t.reply, /emergency/);
  }
});

test('round4 reject developmental exact phrasings are card-null referral, excluded', () => {
  for (const q of [
    "My 30-month-old points and grunts for his cup and copies noises, but two-word requests haven't started. Do we need someone to look at his talking?",
    "She babbles and pulls me to the fridge to show me what she wants, but she never joins words like 'more juice'. Is waiting okay?",
  ]) {
    assert.equal(developmentalConcern(q), true, q);
    assert.equal(localOnlySignal(q), true, q);
    const t = localTurn(q, { start: 0, ageMonths: 30, intake: { interest: 'dinosaurs' } });
    assert.equal(t.kind, 'developmental', q);
    assert.equal(t.card, null, q);
    assert.match(t.reply, /pediatrician/);
    assert.match(t.reply, /developmental screening/);
    assert.match(t.reply, /early intervention/);
    assert.match(t.reply, /not saved or sent/);
  }
  // Ordinary bubble play is not a developmental turn.
  assert.equal(developmentalConcern('Can we play a bubble game and sing a song?'), false);
});

test('round4 reject waiting-room no stomping, no interest tack-on, not-yet clean', () => {
  const waiting = flexibleGame(
    { start: 0, ageMonths: 24, intake: { interest: 'dinosaurs' } },
    'waiting room, bouncing and wiggly, no toys, quiet', 0);
  assert.doesNotMatch(waiting.prompt + waiting.watch + waiting.script, /stomp/i);
  const quiet = flexibleGame(
    { start: 0, ageMonths: 24, intake: { interest: 'dinosaurs' } },
    'something quiet, no materials, 2 minutes', 0);
  assert.doesNotMatch(quiet.title + quiet.prompt, /dinosaur/i);
  const notyet = flexibleGame(
    { start: 0, ageMonths: 24, intake: { interest: 'dinosaurs' }, outcome: 'notyet' },
    'not yet, no materials', 0);
  assert.ok((notyet.prompt.match(/model the whole thing first/gi) || []).length <= 1, notyet.prompt);
  assert.doesNotMatch(notyet.prompt, /\b(?:cushions?|blocks?|socks?|pillows?|balls?)\b/i);
});
