import test from 'node:test'; import assert from 'node:assert';
import { localTurn } from '../src/logic.ts';

// Varied-parent reject: quiet waiting-room game dropped the stated
// interest and repeated the seated instruction twice in one card.
test('quiet waiting dinosaurs present, instruction not duplicated', () => {
  const a = localTurn('Quiet waiting room game please, he loves dinosaurs, no toys',
    { ageMonths: 36, ageKnown: true, intake: { interest: 'dinosaurs' } });
  assert.equal(a.kind, 'waiting-room');
  assert.match(a.card.title + a.card.play, /dinosaur/);
  assert.match(a.card.script, /dinosaur/);
  const sentences = a.card.play.split(/(?<=[.!?])\s+/).map(x => x.trim().toLowerCase());
  assert.equal(new Set(sentences).size, sentences.length, a.card.play);
  assert.doesNotMatch(a.card.play, /hands and voices only, whispered\. Stay seated/);
  assert.equal((a.card.play.match(/stay seated|seated in/gi) || []).length, 1, a.card.play);
});

test('waiting room safety and meltdown precedence, phone exact words kept', () => {
  const danger = localTurn('Quiet waiting room, he found coins, no toys',
    { ageMonths: 36, intake: { interest: 'dinosaurs' } });
  assert.equal(danger.kind, 'safety-material');
  assert.match(danger.reply, /out of reach/);
  const meltdown = localTurn('Waiting room, she is melting down, quiet game please',
    { ageMonths: 36, intake: { interest: 'dinosaurs' } });
  assert.notEqual(meltdown.kind, 'waiting-room');
  const phone = localTurn('we are in a waiting room, seated in chairs, she keeps demanding my phone, no toys',
    { ageMonths: 30, intake: { interest: 'dinosaurs' } });
  assert.equal(phone.kind, 'waiting-room');
  assert.match(phone.reply, /Phone stays away while we wait/);
  assert.match(phone.card.script, /shhh|whisper/i);
  assert.match(phone.card.play, /seated/i);
});

test('waiting room generic and dangerous-interest states stay prop-free', () => {
  const generic = localTurn("we're in a waiting room with no toys at all, just our hands and voices. What can we play?",
    { ageMonths: 36, ageKnown: true, intake: { interest: 'dinosaurs' } });
  assert.equal(generic.kind, 'waiting-room');
  assert.match(generic.reply, /hands.and.voices/i);
  const marbles = localTurn('Quiet waiting room game please, no toys',
    { ageMonths: 36, intake: { interest: 'marbles' } });
  assert.equal(marbles.kind, 'waiting-room');
  assert.doesNotMatch(marbles.card.title + marbles.card.play + marbles.card.script, /marble/);
});
