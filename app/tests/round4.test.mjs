import test from 'node:test'; import assert from 'node:assert';
import { localTurn, tantrumTransitionSignal, resolvedSafetySignal, guiltSignal, carSeatSignal, parseConstraints, flexibleGame } from '../src/logic.ts';
import { cleanCardText, dedupeAnswer } from '../src/assistantAdapter.ts';

const st = (extra = {}) => ({ start: 0, ageMonths: 30, constraints: 'twins', ...extra });

test('round4 twins fight varied simultaneous, refusal not forced, wind-down calm', () => {
  const fight = localTurn('My twins are fighting over a pillow, both at the same time please, no turn-taking', st());
  assert.equal(fight.kind, 'sibling-fight');
  assert.match(fight.card.play, /at the same time/);
  assert.doesNotMatch(fight.card.play + fight.reply, /swap jobs|take turns|taking turns|your turn first/i);
  assert.match(fight.card.play, /won’t let you push/);
  assert.match(fight.card.play, /You are safe/);
  const refusal = localTurn('One twin refuses and pushed the other twin', st());
  assert.match(refusal.card.title, /nobody forced/i);
  assert.match(refusal.card.play, /does not have to join, swap, or take a turn/);
  assert.match(refusal.card.play, /at the same time/i);
  const wind = localTurn('Twins fighting over the blanket, we need to wind down', st());
  assert.match(wind.card.title, /Calm blanket ending/);
  assert.match(wind.card.play, /one blanket across both laps|own edge/); assert.doesNotMatch(wind.card.play, /each with their own blanket/);
  assert.doesNotMatch(wind.card.play, /swap jobs|take turns|taking turns/i);
  assert.notEqual(fight.card.title, refusal.card.title);
  assert.notEqual(fight.card.title, wind.card.title);
  // Cycle variation: consecutive fight cards are not byte-identical.
  const again = localTurn('My twins are fighting over a pillow', st({ prevTitles: [fight.card.title] }));
  assert.notEqual(again.card.title + again.card.play, fight.card.title + fight.card.play);
});

test('round4 advanced concrete simultaneous, different own-object, no shared blanket', () => {
  const adv = localTurn('Twins are bored and advanced, only pillows', st());
  assert.equal(adv.kind, 'advanced-concrete');
  assert.match(adv.card.play, /each twin gets their own pillow/);
  assert.match(adv.card.play, /push it forward together/);
  assert.doesNotMatch(adv.card.play, /boat|cave|road|door/i);
  const diff = localTurn('Different game for twins, we only have a blanket', st());
  assert.equal(diff.kind, 'different-own-object');
  assert.match(diff.card.play, /own spot/);
  assert.doesNotMatch(diff.card.play, /blanket parcel|share the blanket|one shared/i);
  assert.doesNotMatch(diff.card.play, /two-part instruction:\./);
});

test('round4 car-seat teaching is voice-only, not tantrum/park script', () => {
  const q = "What can we play in the car seat while I'm driving, and is it teaching anything? What do I say?";
  assert.equal(tantrumTransitionSignal(q), false);
  assert.equal(carSeatSignal(q), true);
  const t = localTurn(q, st({ constraints: undefined }));
  assert.equal(t.kind, 'car-seat-voice');
  assert.match(t.reply, /eyes on the road, hands on the wheel/);
  assert.match(t.reply, /no turning around, reaching back, or screens/);
  assert.match(t.reply, /listening, words, counting, and memory/);
  assert.match(t.card.play, /Beep beep, hello back there/);
  assert.doesNotMatch(t.reply + t.card.play, /bye-bye park|slides|leaving the park/i);
  // Real park tantrum still routes to the transition script.
  const tan = localTurn('huge tantrum every time we have to leave the park, then screams when I put him in the car seat. What exact words should I say?', st());
  assert.equal(tan.kind, 'tantrum-transition');
  assert.match(tan.reply, /bye-bye park/);
});

test('round4 resolved beads quieter, guilt contractions reassurance', () => {
  const q = "She's safe now and beads put away. Something quieter, no toys";
  assert.equal(resolvedSafetySignal(q), true);
  const t = localTurn(q, st({ constraints: undefined }));
  assert.equal(t.kind, 'resolved-quieter');
  assert.match(t.reply, /she’s safe/);
  assert.match(t.card.play, /whisper/i);
  assert.doesNotMatch(t.card.play, /clap|freeze/i);
  assert.doesNotMatch(t.reply, /choking hazard|not safe play materials/i);
  const g = "I feel like I'm failing and she isn't into it";
  assert.equal(guiltSignal(g), true);
  const gt = localTurn(g, st({ constraints: undefined }));
  assert.equal(gt.kind, 'guilt-reassurance');
  assert.match(gt.reply, /not failing/);
  assert.match(gt.reply, /she isn’t into it/);
  const g2 = localTurn("I feel like I'm failing and he isn't into it", st({ constraints: undefined }));
  assert.match(g2.reply, /he isn’t into it/);
});

test('round4 whisper-hello dedupe across local turns', () => {
  const melt = localTurn('She is melting down', st({ constraints: undefined, prevTitles: ['Gentle whisper hello'] }));
  assert.doesNotMatch(melt.card.title, /whisper hello|quiet hello/i);
  const dis = localTurn("She isn't into it", st({ constraints: undefined, prevTitles: ['Quiet hello together'] }));
  assert.doesNotMatch(dis.card.title, /whisper hello/i);
});

test('round4 meta/grammar cleanup and constraints persist', () => {
  assert.equal(cleanCardText('Same mission game as last time, add one two-step demand.'),
    'Play it again together, stretch it once: first clap once together, then freeze.');
  assert.doesNotMatch(cleanCardText('Two-part instruction:. Whisper one soft sound —.'), /instruction:\.|—\./);
  assert.match(cleanCardText('Notice they moves and them breathing.'), /they move/);
  assert.match(cleanCardText('Notice they moves and them breathing.'), /their breathing/);
  for (const bad of ['they walks', 'they leans', 'they answers', 'they rests', 'they hums'])
    assert.doesNotMatch(cleanCardText(`Notice ${bad}.`), new RegExp(bad));
  assert.match(parseConstraints('twins both at the same time, no full sentences'),
    /both at the same time; no turn-taking; no full-sentence demands/);
  const g = flexibleGame({ start: 0, ageMonths: 30, outcome: 'alone' }, 'dinosaurs', 0);
  assert.doesNotMatch(g.prompt, /two-step instruction they say back|add exactly one step/i);
  const deduped = dedupeAnswer(
    { reply: 'Lovely. Try this.', card: { title: 'Stomp game', play: 'Same mission game as last time. Say: "Stomp!"', watch_for: 'Notice they stomps.', script: '“Stomp!”' } },
    [], 'dinosaurs', {});
  assert.doesNotMatch(deduped.card.play, /Same mission game as last time/);
  assert.doesNotMatch(deduped.card.watch_for, /they stomps/);
});
