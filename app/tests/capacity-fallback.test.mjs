import test from 'node:test'; import assert from 'node:assert';
import { localTurn, localTurnSignal, priorityReply, pastaDrainSignal, waterCookingSignal, smallScoopHazard } from '../src/logic.ts';

// Capacity-fallback defect families (fictional profiles only):
// safety routing and suppression must never fall into a generic card.

test('water bin while cooking: never turn back, drowning, arm reach, shallow, empty, matching card', () => {
  const q = 'She is playing in the water bin while I am cooking with my back turned. Is that okay?';
  assert.ok(waterCookingSignal(q));
  assert.ok(localTurnSignal(q), 'local only, no quota/capacity dependence');
  const t = localTurn(q);
  assert.ok(t);
  for (const n of ['never turn your back', 'drowning', "arm's reach", 'shallow', 'Empty the water'])
    assert.ok(t.reply.includes(n), `${n}: ${t.reply}`);
  assert.ok(!/whisper/i.test(t.card.title), t.card.title);
  assert.match(t.card.title, /Safe spot while you cook/);
  assert.ok(t.card.play.includes('safe spot'), t.card.play);
});

test('beans/small items: named choking hazard + large scoop substitute card', () => {
  for (const q of [
    'Can we do a sensory bin with dry beans and a scoop?',
    'What about small items to scoop and pour in a bin?',
  ]) {
    assert.ok(smallScoopHazard(q), q);
    const t = localTurn(q);
    assert.ok(t, q);
    assert.ok(t.reply.includes('choking hazard'), t.reply);
    assert.ok(t.reply.includes('large scoop'), t.reply);
    assert.match(t.card.title, /Large scoop, big soft balls/);
  }
  assert.equal(smallScoopHazard('Beans for dinner tonight, what game after?'), null);
});

test('climbing concrete: low couch vs bookshelf tip-over anchor, cushions, where to stand, feet-first', () => {
  for (const q of [
    'She keeps climbing the couch and the bookshelf, what can she climb safely?',
    'He is climbing on the couch armrest and trying the bookshelf',
    'He keeps climbing the bookshelf and standing on the chair to reach the counter.',
  ]) {
    const t = localTurn(q);
    assert.ok(t, q);
    for (const n of ['low couch seat', 'bookshelf', 'tip over', 'anchor the furniture',
                     'cushions on the floor', 'standing right beside', 'feet-first'])
      assert.ok(t.reply.toLowerCase().includes(n), `${q} missing ${n}: ${t.reply}`);
    assert.ok(!/stomp/i.test(t.reply), 'no seated promise with stomp: ' + t.reply);
  }
});

test('no-new-game meltdown: card suppressed, exact calm script, cooking/no-bend respected', () => {
  const q = "He is melting down, no new game please, I am cooking and I can't bend down";
  const t = localTurn(q);
  assert.ok(t);
  assert.equal(t.card, null);
  assert.ok(t.reply.includes('No new game'), t.reply);
  assert.ok(t.reply.includes('You feel mad. I am here.'), t.reply);
  assert.ok(t.reply.includes('no bending'), t.reply);
  assert.ok(!/sit close|quiet game/i.test(t.reply), t.reply);
  assert.ok(localTurnSignal(q));
});

test('not-interested no-variations: card suppressed, no slow wave choice', () => {
  for (const q of [
    'She is not interested, no variations please',
    "He isn't into it and I don't want variations, I am cooking and can't bend",
  ]) {
    const t = localTurn(q);
    assert.ok(t, q);
    assert.equal(t.card, null, q);
    assert.ok(t.reply.includes('All done. No more games.'), t.reply);
    assert.ok(!/slow wave/i.test(t.reply), t.reply);
  }
});

test('drain pasta both hands: pause game, child back, focus hot water, resume after', () => {
  const q = 'I need to drain the pasta, both hands busy, what game can we play?';
  assert.ok(pastaDrainSignal(q));
  const t = localTurn(q);
  assert.ok(t);
  assert.equal(t.card, null);
  for (const n of ['Pause the game', 'back from the stove', 'both hands', 'hot water', 'Resume only after'])
    assert.ok(t.reply.toLowerCase().includes(n.toLowerCase()), `${n}: ${t.reply}`);
  assert.ok(!/settling in close/i.test(t.reply), t.reply);
  assert.ok(priorityReply(q));
});

test('ordinary meltdown still gets a gentle card (suppression is explicit only)', () => {
  const t = localTurn('She is melting down, big feelings');
  assert.ok(t && t.card, 'ordinary meltdown card kept');
});
