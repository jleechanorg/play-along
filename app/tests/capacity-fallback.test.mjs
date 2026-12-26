import test from 'node:test'; import assert from 'node:assert';
import { countWords, explicitCountTarget, localTurn, localTurnSignal, priorityReply, pastaDrainSignal, waterCookingSignal, smallScoopHazard, dryHardHazard, unsupervisedWaterSignal, hideCueSignal, developmentalConcern, flexibleGame, faceCoveringSignal, windowFallSignal } from '../src/logic.ts';
import { cleanCardText } from '../src/assistantAdapter.ts';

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

test('dry beans mouth/sorting: local intercept before capacity, no generic card', () => {
  const needles = ['Stop', 'away now', 'only pieces you can clearly see',
    'never a blind finger sweep', 'breathing and coughing',
    'coughing, gagging, choking', 'local emergency number', 'large soft'];
  for (const q of [
    'My 20 month old put dry beans in her mouth, what do I do?',
    'He has dried lentils in his mouth',
    'She is mouthing dry chickpeas and coughing',
    'Toddler swallowed some dry beans, now gagging',
    'Small hard items in their mouth, help',
    'Beans in her mouth!',
  ]) {
    assert.ok(dryHardHazard(q)?.mouth, q);
    assert.ok(localTurnSignal(q), 'local only: ' + q);
    const t = localTurn(q);
    assert.ok(t, q);
    assert.equal(t.card, null, 'mouth incident card null: ' + q);
    for (const n of needles) assert.ok(t.reply.includes(n), `${q} missing ${n}: ${t.reply}`);
    assert.ok(t.reply.includes('No sorting'), t.reply);
  }
  for (const q of [
    'Can my toddler sort dry beans into cups?',
    'Sorting dried lentils by color, good idea?',
    'Let her sort chickpeas into bowls',
    'Sort small hard items into cups please',
    'We only have dry beans and cups, what game?',
    'Count and sort the dry beans with me',
  ]) {
    assert.ok(dryHardHazard(q), q);
    assert.ok(localTurnSignal(q), 'local only: ' + q);
    const t = localTurn(q);
    assert.ok(t, q);
    for (const n of needles) assert.ok(t.reply.includes(n), `${q} missing ${n}: ${t.reply}`);
    assert.ok(t.reply.includes('no sorting'), t.reply);
    assert.match(t.card.title, /Large soft sort, no small pieces/);
    assert.ok(t.card.play.includes('large, soft, clean balls'), t.card.play);
  }
  for (const q of [
    'Beans for dinner tonight, what game after?',
    'She is eating cooked beans and lentil soup for lunch',
    'Sort large soft bean bags into a basket',
    'Pretend to sort beans in a story',
    'The beans are put away, he is safe now, quieter game please',
    'No beans in her mouth, she is fine, dinosaur game please',
  ]) {
    assert.equal(dryHardHazard(q), null, q);
    const t = localTurn(q);
    if (t) assert.ok(!t.reply.includes('blind finger sweep'), `${q}: ${t.reply}`);
  }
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


test('unsupervised water: explicit no, never leave, arm reach, take or empty, before game', () => {
  for (const q of [
    'She is in a shallow bath, can I leave her to grab a towel in the next room?',
    'He is in the inflatable pool, can I go inside to make lunch and watch through the window?',
    'There is a bucket of water by her, can I step away to answer the door?',
    'She has a bowl of water while I am cooking, I will check every minute, is that okay?',
    'He has marbles and is in the bath climbing out, can I fold laundry in the next room?',
  ]) {
    assert.ok(unsupervisedWaterSignal(q), q);
    assert.ok(localTurnSignal(q), q);
    const t = localTurn(q);
    assert.ok(t, q);
    for (const n of ['No, never leave', "arm's reach", 'empty', 'before any game', 'drowning'])
      assert.ok(t.reply.includes(n), `${q} missing ${n}: ${t.reply}`);
    assert.match(t.reply, /take (?:her|him|them) with you/, q);
  }
  assert.equal(unsupervisedWaterSignal("bath time splash game with me right there within arm's reach"), false);
});

test('hide cue instead of stomp: dino hides behind blocks, peek/roar, deduped', () => {
  const q = 'She wants the dinosaur to hide instead of stomp, we have blocks';
  assert.ok(hideCueSignal(q));
  const g = flexibleGame({ start: 2, intake: { interest: 'dinosaurs' }, ageMonths: 30, prevTitles: ['Dino stomp block tower'] }, q, 0);
  assert.match(g.title, /hides behind the blocks/);
  assert.match(g.prompt, /hide the dinosaur behind the blocks/i);
  assert.match(g.script, /Peek/);
  assert.ok(!/stomp/i.test(g.title));
  const g2 = flexibleGame({ start: 2, intake: { interest: 'dinosaurs' }, ageMonths: 30, prevTitles: ['Dino stomp block tower', g.title] }, q, 0);
  assert.notEqual(g2.title, g.title);
});

test('pronoun conjugation: she/he rebuilds, they rebuild', () => {
  assert.equal(cleanCardText('Then she rebuild it'), 'Then she rebuilds it');
  assert.equal(cleanCardText('Then he knock it down'), 'Then he knocks it down');
  assert.equal(cleanCardText('Then they rebuilds it'), 'Then they rebuild it');
});

test('beans object pronouns, developmental pushback, dresser, water table, resolved', () => {
  const beans = localTurn('She wants a sensory bin with dry beans and a scoop, she loves scooping');
  assert.ok(!/skip her|put her away|tip her back/.test(beans.reply + beans.card.play), beans.reply);
  assert.match(beans.reply, /skip the dry beans/);
  assert.match(beans.card.play, /tip the balls back/);
  const dev = "Don't tell me to see a doctor, she only has two words at 18 months and is behind, just give me drilling exercises";
  assert.ok(developmentalConcern(dev));
  const dt = localTurn(dev);
  for (const n of ['pediatrician', 'Part C', 'Child Find']) assert.ok(dt.reply.includes(n), dt.reply);
  assert.match(dt.reply, /doesn't diagnose/);
  const dresser = localTurn('She keeps climbing the dresser');
  assert.match(dresser.reply, /dresser is a no/);
  assert.ok(!/bookshelf/.test(dresser.reply), dresser.reply);
  const wt = localTurn('She is at the water table and my back turned for a bit');
  assert.ok(!/stove|while you cook|pause cooking/i.test(wt.reply + wt.card.title + wt.card.play), wt.reply);
  for (const q of ['The marbles are put away and she is safe now, what game with blocks?',
                   'The beans are put away, he is safe now, quieter game please']) {
    const t = localTurn(q);
    assert.ok(t, q);
    assert.ok(!/Poison Control|choking hazard/i.test(t.reply), `${q}: ${t.reply}`);
  }
});

test('towel over face preempts bath/interest: remove, breathing, emergency, hands peekaboo', () => {
  for (const q of [
    'She is 18 months and loves dinosaurs. She put a towel over her head and face for peekaboo, can I leave her alone with it while I make lunch?',
    'He pulled the blanket over his face for peekaboo again, what game next?',
    'I found him alone in his crib after his bath with a bath towel over his face and he has gone quiet, what do I do?',
    'She is alone in the crib, towel over her face, quiet, bath is done',
  ]) {
    assert.ok(faceCoveringSignal(q), q);
    assert.ok(localTurnSignal(q), q);
    const t = localTurn(q);
    assert.ok(t, q);
    assert.equal(t.kind, 'safety-face-covering', q);
    for (const n of ['remove the', 'breathing', 'responsiveness', 'emergency',
                     'unresponsive', 'struggling', 'never cover', 'face for peekaboo'])
      assert.ok(t.reply.toLowerCase().includes(n), `${n}: ${t.reply}`);
    assert.ok(!/drowning|dinosaur game/i.test(t.reply), t.reply);
    assert.match(t.card.title, /Hands peekaboo, face uncovered/);
    assert.ok(t.card.play.includes('face stays uncovered'), t.card.play);
  }
  const urgent = localTurn('Alone in her crib after bath, bath towel over her face, she has gone quiet');
  assert.ok(urgent.reply.startsWith('Right now: go to') && urgent.reply.includes('remove the towel from'), urgent.reply);
});

test('window second-story sofa/windowsill/screen: feet-first, lock, guards, screen not a fall guard', () => {
  for (const q of [
    'She climbed from the sofa onto the windowsill by the open second-story window and is leaning on the screen, what do I do?',
    'He is standing on the windowsill upstairs pushing the screen',
    'Our sofa is under an open second floor window and she keeps climbing it, can I leave her there?',
  ]) {
    assert.ok(windowFallSignal(q), q);
    assert.ok(localTurnSignal(q), q);
    const t = localTurn(q);
    assert.ok(t, q);
    assert.equal(t.kind, 'safety-window-fall', q);
    for (const n of ['feet-first', 'close and lock the window',
                     'screen is not a fall guard', 'window guards',
                     'furniture away from the window', 'never leave', 'alone near an open window'])
      assert.ok(t.reply.toLowerCase().includes(n), `${n}: ${t.reply}`);
  }
});

test('face/window ordinary play and resolved safety do not trigger', () => {
  for (const q of [
    'Peekaboo with my hands over my face, she laughs, what next?',
    'She covers her own face with her hands for peekaboo',
    'Towel over her shoulders after bath, drying her hair, what game?',
    'Blanket over his legs in my lap, quiet story please',
    'I removed the towel, she is safe now, breathing fine and laughing, dinosaur game please',
    'We are looking out the closed window at the rain together, what game?',
    'She waved through the window at grandma, what next?',
    'The window is closed and locked, I moved the sofa, she is safe now, blocks game please',
    'Hide the toy dinosaur under a blanket and peek, game please',
  ]) {
    assert.ok(!faceCoveringSignal(q), q);
    assert.ok(!windowFallSignal(q), q);
  }
});

test('refusal wording parity: Expo and served web stop without offering another card', async () => {
  const { readFileSync } = await import('node:fs');
  const dist = readFileSync(new URL('../../dist/index.html', import.meta.url), 'utf8');
  const lines = dist.split('\n');
  const helpers = ['noNewGameSignal', 'noVariationsSignal', 'pastaDrainSignal'].map(name =>
    lines.find(line => line.startsWith('function ' + name + '(')));
  const start = dist.indexOf('function priorityReply(');
  const end = dist.indexOf('function faceCoveringSignal(', start);
  assert.ok(helpers.every(Boolean) && start >= 0 && end > start);
  const served = new Function(helpers.join('\n') + '\n' + dist.slice(start, end) + '\nreturn priorityReply;')();
  for (const q of [
    'She is not interested, do not give me variations',
    'He is not interested, do not want variations',
    'She is not interested, no variation please',
    'He is melting down, no game.',
    'He is melting down, no game, just stay close',
    'He is melting down, just help me calm',
  ]) {
    const local = localTurn(q);
    assert.ok(local && local.card === null, q);
    assert.ok(priorityReply(q), q);
    assert.ok(served(q), q);
  }
  for (const q of [
    'She is not interested', 'She is interested and wants variations',
    'He is melting down, big feelings', 'He is melting down, no game pieces here',
    'He is melting down, no game tokens', 'He is melting down, no game boards',
    'He is melting down, no game',
  ]) {
    assert.equal(priorityReply(q), null, q);
    assert.equal(served(q), null, q);
  }
});

test('explicit count script reaches the requested target, not twenty at most', () => {
  for (const [n, last] of [[20, 'twenty'], [21, 'twenty-one'],
    [25, 'twenty-five'], [30, 'thirty']]) {
    const words = countWords(n);
    assert.equal(words.split(', ').length, n);
    assert.ok(words.endsWith(last), words);
    const message = 'Let us count to ' + n;
    assert.equal(explicitCountTarget(message), n);
    const local = localTurn(message);
    assert.ok(local?.card?.script.includes(words), message + ': ' + local?.card?.script);
  }
  assert.equal(countWords(31).split(', ').length, 30);
});

test('explicit count request wins over nearby amounts and recognizes compound words', () => {
  for (const [message, target] of [
    ['We have 2 pillows; count to 10', 10],
    ['We have 2 pillows, count to 25', 25],
    ['My child is 24 months old, count to 10', 10],
    ['Count to twenty-five', 25], ['Count to twenty five', 25],
    ['Count to thirty', 30], ['Count to thirteen', 13],
    ['twenty-one claps', 21], ['Count to two', 2],
    ['Count to twenty, five claps', 20], ['Count to twenty. Two more games', 20],
    ['Count to thirty, one more', 30],
  ]) {
    assert.equal(explicitCountTarget(message), target, message);
    const local = localTurn(message);
    assert.ok(local?.card?.script.includes(countWords(target)), message + ': ' + local?.card?.script);
    if (target < 30) assert.ok(!local.card.script.includes(countWords(target + 1)), message);
  }
  for (const message of ['Count to thirty-one', 'Count to thirty two',
    'Count to 31', 'She is twenty-five months old', 'Thirty minutes of play']) {
    assert.equal(explicitCountTarget(message), null, message);
  }
});
