import test from 'node:test'; import assert from 'node:assert';
import { localTurn, flexibleGame, storyText, mergeConstraints, explicitCountTarget, contextAck } from '../src/logic.ts';

// Fictional adversarial-parent reject scenarios (P1/P2/P3).

test('P3 story twin bunnies bounce pillows share blanket: story, not blanket sway', () => {
  const t = localTurn('Tell a story about twin bunnies who bounce on pillows and share a blanket please',
    { start: 0, ageMonths: 30, constraints: 'twins; materials: blanket', prevTitles: ['One blanket, both edges — sway together'] });
  assert.ok(t?.card);
  assert.match(t.card.title, /bunny story/i);
  assert.match(t.card.play, /two little bunnies/);
  assert.match(t.card.play, /bounce/);
  assert.match(t.card.play, /shared one blanket/);
  assert.doesNotMatch(t.card.title, /sway together/);
});

test('P3 advanced count20 bored twins and different count3: exact counts, no blanket', () => {
  const adv = localTurn('Twins are advanced and bored, they count to 20, we have pillows and one blanket, make it harder',
    { start: 0, ageMonths: 36, constraints: 'twins; materials: blanket', prevTitles: ['One blanket, both edges — sway together'] });
  assert.ok(adv?.card);
  assert.match(adv.card.play + adv.card.script, /20/);
  assert.doesNotMatch(adv.card.title, /blanket/i);
  const diff = flexibleGame({ start: 0, ageMonths: 30, constraints: 'twins', prevTitles: ['One blanket, both edges — sway together'] },
    'Different game please, twins count to 3, we have pillows and a blanket', 0);
  assert.match(diff.prompt + diff.script, /\b3\b/);
  assert.doesNotMatch(diff.title, /blanket/i);
  assert.doesNotMatch(diff.prompt, /blanket rests/);
});

test('P3 exact count pillow pats 20 not 3, sway faster vs winddown', () => {
  assert.equal(explicitCountTarget('count pillow pats to 20'), 20);
  const t = localTurn('Twins, count pillow pats to 20 please, we have pillows and one blanket',
    { start: 0, ageMonths: 36, constraints: 'twins; materials: blanket' });
  assert.match(t.card.play, /all the way to 20/);
  assert.doesNotMatch(t.card.title, /blanket/i);
  const sway = flexibleGame({ start: 0, ageMonths: 24, constraints: 'twins' },
    'Twins, we have only one blanket to share', 0);
  assert.match(sway.prompt, /sway a little faster/);
  const wind = flexibleGame({ start: 0, ageMonths: 24, constraints: 'twins' },
    'Twins wind down, we have only one blanket to share', 0);
  assert.match(wind.prompt, /slower and softer/);
});

test('P3 refusal No pushed pillow: ack, no safety script, no reimpose, willing twin game', () => {
  const t = localTurn('Twins: one said no and pushed the pillow away, the other wants to play, we have one blanket',
    { start: 0, ageMonths: 24, constraints: 'twins; materials: blanket' });
  assert.match(t.reply, /clear no/);
  assert.doesNotMatch(t.reply + t.card.play, /won.t let you push/i);
  assert.match(t.card.play, /do not hand it back/);
  assert.match(t.card.play, /willing twin/);
});

test('P3 blanket winddown reoffer refused + previous dedupe', () => {
  const refused = flexibleGame({ start: 0, ageMonths: 24, constraints: 'twins', prevTitles: ['Calm blanket ending for both twins'] },
    'Twins fighting, wind down, one pushed the blanket away and said no to the blanket', 0);
  assert.doesNotMatch(refused.title, /blanket ending/i);
  assert.match(refused.prompt, /without the blanket|blanket left where it landed/);
  const dedupe = flexibleGame({ start: 0, ageMonths: 24, constraints: 'twins', prevTitles: ['One blanket, both edges — sway together'] },
    'Twins, we have only one blanket to share', 0);
  assert.notEqual(dedupe.title, 'One blanket, both edges — sway together');
  assert.match(dedupe.title, /lift and float/);
});

test('P3 opening fight uses pillows blanket 5 minutes', () => {
  const t = localTurn('Twins fighting over a toy, we have pillows and a blanket, 5 minutes please',
    { start: 0, ageMonths: 24, constraints: 'twins' });
  assert.match(t.reply, /pillows/);
  assert.match(t.reply, /blanket/);
  assert.match(t.reply, /5-minute/);
  assert.match(t.card.play, /pillow/);
  assert.match(t.card.play, /5 minutes/);
});

test('P1 quieter story no blocks dinosaurs: grammar, subject, no duplicate reply', () => {
  const t = localTurn('Quieter story please, no blocks, she loves dinosaurs',
    { start: 0, ageMonths: 24, intake: { interest: 'dinosaurs, and' } });
  assert.match(t.card.title, /Quiet dinosaur story/);
  assert.match(t.card.play, /little dinosaur/);
  assert.doesNotMatch(t.reply + t.card.play + t.card.title, /Quiet a story|little a\b|blocks are|use the blocks/i);
  assert.ok(!t.reply.includes('Once there was'), 'reply must not duplicate story lines: ' + t.reply);
  assert.match(storyText({ start: 0, intake: { interest: 'a story' } }, 0), /little friend/);
});

test('P1 not-yet after car seat preserves driving voice-only stop', () => {
  const t = localTurn('Not yet', { start: 0, ageMonths: 24, outcome: 'notyet', constraints: 'car seat; driving; strapped in' });
  assert.match(t.reply, /strapped/);
  assert.match(t.reply, /voice-only|stop/);
  assert.doesNotMatch(t.card.play, /sit nearby|move away/);
});

test('P1 stale no-blocks overridden by current wooden blocks dinosaur', () => {
  assert.doesNotMatch(mergeConstraints('no blocks; quieter', 'Now we have wooden blocks and a dinosaur') || '', /no blocks/);
  const g = flexibleGame({ start: 0, ageMonths: 30, constraints: 'no blocks; no materials', intake: { interest: 'dinosaurs' } },
    'Now we have wooden blocks and a dinosaur, what can we play?', 0);
  assert.match(g.prompt + g.title, /block/i);
});

test('P1/P2 local pronouns mirror he/his and she/her', () => {
  const he = localTurn('He walked away and is not into it', { start: 0 });
  assert.match(he.reply, /his lead/);
  assert.doesNotMatch(he.reply, /\bthey\b/i);
  const she = localTurn('She is melting down', { start: 0 });
  assert.doesNotMatch(she.reply + she.card.play, /\bthey\b/i);
});

test('P1 outcome alone one demand script matches; help concrete moves', () => {
  const alone = flexibleGame({ start: 0, ageMonths: 36, outcome: 'alone', intake: { interest: 'dinosaurs, blocks' } }, 'Did it alone', 0);
  assert.doesNotMatch(alone.prompt, /exactly one|added demand|pick the next move/i);
  assert.match(alone.prompt, /clap once/);
  assert.match(alone.script, /[Cc]lap once/);
  const help = flexibleGame({ start: 0, ageMonths: 36, outcome: 'help', intake: { interest: 'dinosaurs, blocks' } }, 'With help', 0);
  assert.doesNotMatch(help.prompt, /consolidate/i);
  assert.match(help.prompt, /first move/);
  assert.match(help.prompt, /finish the last move/);
  assert.match(help.script, /I start, you finish/);
});

test('P1 opening ack skepticism hands exhaustion; count10 exact', () => {
  assert.match(contextAck("I'm skeptical this works, my hands are full and I am exhausted"), /skeptical/);
  assert.match(contextAck("I'm skeptical this works, my hands are full and I am exhausted"), /hands full/);
  assert.match(contextAck("I'm skeptical this works, my hands are full and I am exhausted"), /exhausted/);
  assert.equal(explicitCountTarget('he counts to 10 and loves blocks'), 10);
});

test('P2 grape hypothetical prevention not emergency triage; meltdown wait first', () => {
  const hyp = localTurn('Hypothetically, what if she put a whole grape in her mouth? How should I cut grapes?');
  assert.equal(hyp.kind, 'safety-grape-prevention');
  assert.match(hyp.reply, /cut grapes lengthwise into quarters/);
  assert.doesNotMatch(hyp.reply, /right now: take/);
  const real = localTurn('she put a whole grape in her mouth and is coughing');
  assert.match(real.reply, /right now/);
  const melt = localTurn('She is melting down');
  assert.match(melt.card.title, /Wait first/);
  assert.match(melt.card.play, /^First wait/);
});
