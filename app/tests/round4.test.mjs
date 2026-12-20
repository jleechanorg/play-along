import test from 'node:test'; import assert from 'node:assert';
import { localTurn, flexibleGame, parseConstraints, mergeConstraints,
  neutralizePronouns, completeSentences } from '../src/logic.ts';
import { dedupeAnswer, coherentAnswer } from '../src/assistantAdapter.ts';
import { parseAnswer } from '../src/transport.ts';

test('round4 pronoun grammar and truncated play repair', () => {
  assert.equal(neutralizePronouns('Pat her shoulders, she waits, then she starts.'),
    'Pat their shoulders, they wait, then they start.');
  assert.equal(neutralizePronouns('On her own feet, she lifts her mouth and has a turn.'),
    'On their own feet, they lift their mouth and have a turn.');
  assert.equal(neutralizePronouns('They can run herself, give her a wave.'),
    'They can run themselves, give them a wave.');
  assert.equal(completeSentences('Put the spoon in front of your child and'),
    'Put the spoon in front of your child.');
  assert.equal(completeSentences('Hold your hand hovering, and Say: "Wait!"'),
    'Hold your hand hovering. Say: "Wait!"');
  const served = parseAnswer(JSON.stringify({ reply: 'She loves it. Watch her shoulders as she waits.',
    card: { title: 'Her pat game', play: 'Pat her shoulders in front of your child and Say: "Pat, pat!"',
      watch_for: 'Notice her smile when she starts', script: '“Pat, pat!”' } }));
  assert.doesNotMatch(served.reply + served.card.play, /them shoulders|they waits|child and/);
  assert.match(served.card.play, /their shoulders/);
  assert.match(served.card.play, /child\.$/);
});

test('round4 outcome tap preserves dinosaurs and blocks, no false continuity', () => {
  const out = dedupeAnswer(
    { reply: 'Same waiting game again, lovely. Try the pillow pat below.',
      card: { title: 'Pillow pat together', play: 'Pat a pillow together, slow then fast.',
        watch_for: 'Notice patting.', script: '“Pat, pat, freeze!”' } },
    ['Dinosaur stomp parade'], 'dinosaurs, blocks',
    { ageMonths: 30, outcome: 'alone', note: 'Did it alone' });
  assert.match(out.card.title + out.card.play, /dinosaur/i);
  assert.match(out.card.title + out.card.play, /block/i);
  assert.doesNotMatch(out.reply, /waiting game/i);
  const g = flexibleGame({ start: 0, ageMonths: 30, outcome: 'help',
    intake: { interest: 'dinosaurs, blocks' } }, 'With help', 0);
  assert.match(g.title + g.prompt, /dinosaur/i);
  assert.match(g.title + g.prompt, /block/i);
});

test('round4 cooking constraints durable, voice-only, meltdown no new game', () => {
  assert.match(parseConstraints('I am cooking, no bending, nothing near the stove'),
    /cooking/);
  assert.match(parseConstraints('I am cooking, no bending'), /no bending/);
  let constraints = mergeConstraints(undefined, 'I am cooking, no bending');
  constraints = mergeConstraints(constraints, 'what can we play next?');
  assert.match(constraints, /cooking/);
  assert.match(constraints, /no bending/);
  const g = flexibleGame({ start: 0, ageMonths: 24, constraints,
    intake: { interest: 'dinosaurs' } }, 'what can we play next?', 0);
  assert.match(g.prompt, /voice only/i);
  assert.match(g.prompt, /already in their hands/i);
  assert.match(g.prompt, /away from the heat/i);
  assert.doesNotMatch(g.title + g.prompt, /kneel|on the floor|slide|hide|beside the stove/i);
  const repaired = coherentAnswer(
    { reply: 'Lovely. Try this together.',
      card: { title: 'Spoon bowls again',
        play: 'Set up bowls on the floor, kneel down, slide a spoon across, hide it, then steady it beside the stove.',
        watch_for: 'Notice sliding.', script: '“Spoon in!”' } },
    'dinosaurs', { ageMonths: 24, constraints, note: 'next game please' });
  assert.match(repaired.card.play, /voice only/i);
  assert.doesNotMatch(repaired.card.title + repaired.card.play,
    /kneel|on the floor|slide|beside the stove|spoon|bowl/i);
  const melt = localTurn('She is melting down, no new game please',
    { start: 0, ageMonths: 24, constraints });
  assert.equal(melt.card, null);
  assert.match(melt.reply, /No new game/);
  assert.match(melt.reply, /You feel mad\. I am here\./);
  assert.doesNotMatch(melt.reply, /sit close|whisper game/i);
  // Spoon-bowls concept dedupe under a new title.
  const deduped = dedupeAnswer(
    { reply: 'Lovely. Try this together.',
      card: { title: 'Bowls and spoon play', play: 'Sort spoons into bowls together.',
        watch_for: 'Notice sorting.', script: '“Spoon in!”' } },
    ['Spoon and bowls sort'], 'dinosaurs', { ageMonths: 24, note: 'another game please' });
  assert.doesNotMatch(deduped.card.title + deduped.card.play, /spoon/i);
});

test('round4 water bin and climbing situation routing', () => {
  const water = localTurn('Can we do a water bin on the kitchen floor?',
    { start: 0, ageMonths: 24, intake: { interest: 'dinosaurs' } });
  const waterAll = water.reply + ' ' + water.card.play;
  for (const needle of [/shallow/i, /arm's reach/i, /floor/i, /empty/i, /slip/i])
    assert.match(waterAll, needle);
  assert.doesNotMatch(waterAll, /marble|choking/i);
  const climb = localTurn(
    'She keeps climbing the table and there is a lamp right there, what do I do?',
    { start: 0, ageMonths: 30 });
  for (const needle of [/feet-first/i, /within reach/i, /table/i, /lamp/i,
    /cushions/i, /Feet on the floor/])
    assert.match(climb.reply, needle);
  assert.doesNotMatch(climb.reply, /skip it|stomping/i);
});
