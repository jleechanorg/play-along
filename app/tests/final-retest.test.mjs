import test from 'node:test';
import assert from 'node:assert/strict';
import { flexibleGame, localTurn, mergeConstraints } from '../src/logic.ts';
import { coherentAnswer, dedupeAnswer } from '../src/assistantAdapter.ts';

const state = (extra = {}) => ({ start: 2, intake: { interest: 'dinosaurs' }, ageMonths: 36, ...extra });

test('final retest: stale quieter clears on roaring re-engage', () => {
  assert.doesNotMatch(mergeConstraints('quieter', 'he is roaring, the dinosaur ate the tower') || '', /quieter/);
  assert.match(mergeConstraints('quieter', 'still quieter please'), /quieter/);
});

test('final retest: one blanket twins, object-push refusal, advanced sizing', () => {
  const blanket = flexibleGame(state({ ageMonths: 30, constraints: 'twins' }),
    'my twins are winding down and we only have one blanket', 0);
  assert.match(blanket.prompt, /both laps|own edge/);
  assert.match(blanket.prompt, /sway/i);
  assert.doesNotMatch(blanket.prompt, /their own blanket/);

  const refusal = flexibleGame(state({ ageMonths: 30, constraints: 'twins' }),
    'twins fighting, one pushed the pillow away and refuses, other wants to play', 0);
  assert.doesNotMatch(refusal.prompt + refusal.script, /won.t let you push/i);
  assert.match(refusal.prompt, /willing twin|rest/);

  const advanced = flexibleGame(state({ ageMonths: 30, constraints: 'twins' }),
    'my twins are advanced, they count to 20 and speak in full sentences, we only have pillows, make it harder', 0);
  assert.match(advanced.prompt + advanced.script, /20/);
  assert.match(advanced.prompt, /full sentence/);
  assert.doesNotMatch(advanced.prompt, /one, two, three — then freeze/);
});

test('final retest: calm lap protected, car-seat dino counting not moo', () => {
  const lap = localTurn('she finally settled calm in my lap, I am exhausted, what now?',
    state({ ageMonths: 18, prevTitles: ['Whisper hello together'] }));
  assert.ok(lap);
  assert.match(lap.reply, /lap/);
  assert.match(lap.reply, /exhaust/);
  assert.doesNotMatch(lap.reply + lap.card.title, /whisper hello/i);

  const car = localTurn('what can we play in the car seat while driving? he loves dinosaurs', state());
  assert.ok(car);
  assert.match(car.card.play + car.card.script, /dinosaur/);
  assert.match(car.card.play + car.card.script, /roar/);
  assert.doesNotMatch(car.card.play + car.card.script, /moo/i);
});

test('final retest: coherence swap receives previous titles, no meta dedupe line', () => {
  const prev = ['Whisper hello together', 'Slow wave together'];
  const answer = {
    reply: 'Here is a game. Try the whisper hello below.',
    card: { title: 'Whisper hello together', play: 'Whisper hello, wait, and copy their sound. Say: "Hello, I see you."',
      watch_for: 'Notice a look back.', script: '“Hello, I see you.”' },
  };
  const out = dedupeAnswer(answer, prev, 'dinosaurs',
    { ageMonths: 36, note: 'different game please, no repeats' });
  assert.ok(!prev.includes(out.card.title), out.card.title);
  assert.doesNotMatch(out.reply, /switch it up|same game again/i);
  assert.doesNotMatch(out.card.title, /variation/i);

  const coherent = coherentAnswer(answer, 'dinosaurs',
    { ageMonths: 36, note: 'quieter please', prevTitles: prev });
  assert.ok(!prev.includes(coherent.card.title) || /whisper/i.test(coherent.card.title),
    coherent.card.title);
});
