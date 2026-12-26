import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupeAnswer, keepsMechanic } from '../src/assistantAdapter.ts';

test('explicit replay phrases preserve the mechanic without claiming a new outcome', () => {
  for (const note of [
    'Can we play that again?', 'Could we do this again?',
    "Let's try it again", 'Let’s play the same game again',
    'Please play that again', 'Same game again please',
    'Again, tell it as a story', 'Again',
  ]) assert.equal(keepsMechanic({note}), true, note);
  for (const note of [
    'Please do not play that again', "I don't want to try it again",
    'Can we play a different game again?', 'Another game please',
    'Can we play that again with big energy?', 'She walked to the rug',
    'We are playing together today',
  ]) assert.equal(keepsMechanic({note}), false, note);
  assert.equal(keepsMechanic({outcome: 'help'}), true);
  assert.equal(keepsMechanic({outcome: 'alone'}), true);
});

test('replay keeps a matching playable card while explicit change replaces it', () => {
  const answer = {reply: 'Let us try Quiet Dino Nest Game together.', card: {
    title: 'Quiet Dino Nest Game',
    play: 'Make a small nest shape with your hands together. Say: “Dino is home.”',
    script: '“Dino is home.”', watch_for: 'Notice a look or a sound.',
  }};
  const previous = [answer.card.title];
  const replay = dedupeAnswer(answer, previous, 'dinosaurs', {note: 'Can we play that again?', ageMonths: 24});
  assert.equal(replay.card.title, answer.card.title);
  assert.match(replay.card.script, /Dino is home/);
  const changed = dedupeAnswer(answer, previous, 'dinosaurs', {note: 'A different game please', ageMonths: 24});
  assert.notEqual(changed.card.title, answer.card.title);
});
