import test from 'node:test'; import assert from 'node:assert';
import { coherentAnswer, stripInventedContext } from '../src/assistantAdapter.ts';
import { contextAck } from '../src/logic.ts';

const card = { title: 'Dinosaur stomp', play: 'Stomp like a dinosaur together, then freeze.', watch_for: 'Notice stomping.', script: '“Stomp, roar!”' };
const whisper = { title: 'Seated whisper echo', play: 'Stay seated together, voices only. Whisper one soft sound and copy her sound back softer.', watch_for: 'Notice a soft sound back.', script: '“Shhh, hello.”' };

test('turn1 invented hands-full/no-walking stripped; stated exhaustion acknowledged', () => {
  const invented = coherentAnswer({
    reply: 'With your hands full, no walking needed. Try the dinosaur game below.',
    card,
  }, 'dinosaurs', { note: 'She loves dinosaurs, what can we play?', ageMonths: 36 });
  assert.doesNotMatch(invented.reply, /hands full|no walking/);
  assert.match(invented.reply, /dinosaur game below/);
  const stated = coherentAnswer({
    reply: 'Here is a tiny seated game. Copy her softest sound back.',
    card: whisper,
  }, 'dinosaurs', { note: 'I am wiped out, she loves dinosaurs', ageMonths: 36 });
  assert.match(stated.reply, /You sound exhausted/);
  assert.equal(stated.reply.match(/You sound exhausted/g).length, 1);
});

test('invented exhaustion stripped; stated variants acked; negations not stated', () => {
  const invented = coherentAnswer({
    reply: 'You sound exhausted. Try the dinosaur game below.',
    card,
  }, 'dinosaurs', { note: 'She loves dinosaurs', ageMonths: 36 });
  assert.doesNotMatch(invented.reply, /exhausted/);
  for (const note of ["I'm beat, she loves dinosaurs", 'dead on my feet, dinosaurs please', "I'm tired, dinosaur game"]) {
    assert.match(contextAck(note), /You sound exhausted/, note);
  }
  assert.doesNotMatch(contextAck('not tired anymore, dinosaurs please'), /exhausted/);
  assert.equal(stripInventedContext('With your hands full, try it below. Stomp together.',
    'my hands are not full, we can walk around'), 'Stomp together.');
});

test('stated hands/mobility context is kept, incl constraint labels and cast', () => {
  for (const opts of [
    { note: 'holding baby, dinosaur game' },
    { note: 'one-handed today, dinosaur game' },
    { note: 'dinosaur game', constraints: 'voices only; car seat' },
    { note: 'dinosaur game', constraints: 'hands full' },
  ]) {
    const a = coherentAnswer({ reply: 'With your hands full, no walking needed. Try the dinosaur game below.', card },
      'dinosaurs', { ageMonths: 36, ...opts });
    assert.match(a.reply, /hands full/, JSON.stringify(opts));
  }
  const cast = coherentAnswer({ reply: 'No walking needed. Try the dinosaur game below.', card },
    'dinosaurs', { note: 'she is in a leg cast, dinosaur game', ageMonths: 36 });
  assert.match(cast.reply, /No walking needed/);
});

test('compound safety sentence and empty-after-strip reply are protected', () => {
  const safety = coherentAnswer({
    reply: 'With your hands full, keep the beads out of reach and call Poison Control if she mouths one. Try the dinosaur game below.',
    card,
  }, 'dinosaurs', { note: 'She loves dinosaurs', ageMonths: 36 });
  assert.match(safety.reply, /Poison Control/);
  assert.match(safety.reply, /out of reach/);
  const empty = coherentAnswer({
    reply: 'With your hands full, no walking needed.',
    card,
  }, 'dinosaurs', { note: 'She loves dinosaurs', ageMonths: 36 });
  assert.match(empty.reply, /Dinosaur stomp below/);
  assert.doesNotMatch(empty.reply, /hands full|no walking/);
});

test('mixed stated/unstated compound drops invented part; ack re-adds stated part once', () => {
  const a = coherentAnswer({
    reply: 'You sound exhausted and your hands are full, so no walking needed. Copy her softest sound back.',
    card: whisper,
  }, 'dinosaurs', { note: 'I am wiped out, she loves dinosaurs', ageMonths: 36 });
  assert.match(a.reply, /You sound exhausted/);
  assert.equal(a.reply.match(/You sound exhausted/g).length, 1);
  assert.doesNotMatch(a.reply, /hands are full/);
});

test('quiet early-return path strips invented claim and keeps exhaustion ack', () => {
  const a = coherentAnswer({
    reply: 'With your hands full, try Dinosaur stomp below.',
    card,
  }, 'dinosaurs', { note: 'quieter please, I am wiped out, she loves dinosaurs', ageMonths: 36 });
  assert.doesNotMatch(a.reply, /hands full/);
  assert.match(a.reply, /You sound exhausted/);
});

test('card play invented claim stripped, script untouched', () => {
  const a = coherentAnswer({
    reply: 'Try the dinosaur game below.',
    card: { ...card, play: 'With your hands full, no walking needed. Stomp like a dinosaur together, then freeze.' },
  }, 'dinosaurs', { note: 'She loves dinosaurs', ageMonths: 36 });
  assert.doesNotMatch(a.card.play, /hands full|no walking/);
  assert.match(a.card.play, /Stomp like a dinosaur/);
  assert.equal(a.card.script, card.script);
});

test('reviewer2: help path gated, wider claims, title, subject guards', async () => {
  const { dedupeAnswer } = await import('../src/assistantAdapter.ts');
  const help = dedupeAnswer({ reply: 'With your hands full, no walking needed. Hold the block steady for her.', card },
    [], 'dinosaurs', { outcome: 'help', note: 'With help', ageMonths: 36 });
  assert.doesNotMatch(help.reply, /hands full|no walking/);
  assert.match(help.reply, /Hold the block steady/);
  for (const reply of [
    'Sounds exhausting, so stay seated. Try the dinosaur game below.',
    "Since you're holding the baby, just whisper. Try the dinosaur game below.",
    "She's not yet walking, so no need to walk anywhere. Try the dinosaur game below.",
    'One-handed and voice-only, nothing to fetch. Try the dinosaur game below.',
  ]) {
    const a = coherentAnswer({ reply, card }, 'dinosaurs', { note: 'She loves dinosaurs', ageMonths: 36 });
    assert.doesNotMatch(a.reply, /exhausting|holding the baby|not yet walking|One-handed/, reply);
    assert.match(a.reply, /dinosaur game below/, reply);
  }
  const titled = coherentAnswer({ reply: 'Try it below.', card: { ...card, title: 'Hands full dinosaur stomp' } },
    'dinosaurs', { note: 'She loves dinosaurs', ageMonths: 36 });
  assert.doesNotMatch(titled.card.title, /hands full/i);
  assert.match(titled.card.title, /dinosaur stomp/i);
  assert.doesNotMatch(contextAck('hands full of blocks, dinosaur game'), /hands full/);
  assert.doesNotMatch(contextAck("she's exhausted, dinosaur game"), /You sound exhausted/);
  assert.match(contextAck('I’m tired, dinosaur game'), /You sound exhausted/);
});

test('fully stripped card fields never restore the unsupported context, including help', async () => {
  const { dedupeAnswer } = await import('../src/assistantAdapter.ts');
  const opts = { note: 'She loves dinosaurs, what can we play?', ageMonths: 36 };
  const invented = { reply: 'With your hands full, no walking needed.', card: {
    ...card,
    play: 'With your hands full, no walking needed.',
    watch_for: 'Notice her response with your hands full.',
  } };
  for (const result of [coherentAnswer(invented, 'dinosaurs', opts),
      dedupeAnswer(invented, [], 'dinosaurs', { ...opts, outcome: 'help' })]) {
    assert.ok(result.card?.play.trim());
    assert.ok(result.card?.watch_for.trim());
    assert.doesNotMatch([result.reply, result.card.play, result.card.watch_for].join(' '), /hands full|no walking/);
  }
  const helped = dedupeAnswer(invented, [], 'dinosaurs', { ...opts, outcome: 'help' });
  assert.equal(helped.card.title, card.title, 'help retains the game instead of swapping mechanics');
  const stated = dedupeAnswer(invented, [], 'dinosaurs', { ...opts, note: 'My hands are full', outcome: 'help' });
  assert.equal(stated.card.play, invented.card.play);
  assert.equal(stated.card.watch_for, invented.card.watch_for);
  const safety = { ...card, play: 'With your hands full, keep the beads out of reach.' };
  assert.match(coherentAnswer({ reply: 'Try it below.', card: safety }, 'dinosaurs', opts).card.play, /out of reach/);
  const watchOnly = coherentAnswer({ reply: 'Try the dinosaur game below.', card: { ...card, watch_for: invented.card.watch_for } }, 'dinosaurs', opts);
  assert.equal(watchOnly.card.play, card.play);
  assert.doesNotMatch(watchOnly.card.watch_for, /hands full/);
});
