import test from 'node:test';
import assert from 'node:assert/strict';
import { localTurn } from '../src/logic.ts';

test('localTurn mirrors stated and constrained pronouns but preserves plural for twins', () => {
  const fromMsg = localTurn('She is melting down', { start: 0 });
  assert.equal(fromMsg?.kind, 'meltdown');
  assert.match(fromMsg.reply, /\bher\b/i);
  assert.doesNotMatch(fromMsg.reply, /\bthem\b/i);

  const fromConstraints = localTurn('Big meltdown right now', {
    start: 0,
    constraints: 'pronoun: he; quiet room',
  });
  assert.equal(fromConstraints?.kind, 'meltdown');
  assert.match(fromConstraints.reply, /\bhim\b/i);

  const twins = localTurn('Twins are melting down', {
    start: 0,
    constraints: 'pronoun: she',
  });
  assert.equal(twins?.kind, 'meltdown');
  assert.match(twins.reply, /\bthem\b/i);
});

test('localTurn face-covering handles urgent vs non-urgent and specific covering items', () => {
  const cases = [
    ['towel over her face in the crib alone', 'towel', true],
    ['blanket over his face while quiet', 'blanket', true],
    ['pillow on their face, not breathing', 'pillow', true],
    ['sheet over her face, can we play peekaboo?', 'sheet', false],
    ['washcloth over his face during bath', 'cloth', false],
    ['plastic bag over her face', 'bag', false],
  ];
  for (const [msg, item, urgent] of cases) {
    const t = localTurn(msg, { start: 0 });
    assert.equal(t?.kind, 'safety-face-covering', msg);
    assert.match(t.reply, new RegExp(`remove the ${item}`, 'i'), msg);
    assert.equal(/^Right now:/i.test(t.reply), urgent, msg);
    assert.equal(t.card?.title, 'Hands peekaboo, face uncovered', msg);
  }
});

test('localTurn window-fall differentiates sofa wording and prop-free card', () => {
  const sofa = localTurn('She climbed onto the sofa by the open window, no toys', { start: 0 });
  assert.equal(sofa?.kind, 'safety-window-fall');
  assert.match(sofa.reply, /move the sofa and other furniture away from the window/i);
  assert.equal(sofa.card?.title, 'Whisper echo, away from the window');

  const plain = localTurn('He is standing at the open window screen', { start: 0 });
  assert.equal(plain?.kind, 'safety-window-fall');
  assert.match(plain.reply, /move furniture away from the window/i);
  assert.equal(plain.card?.title, 'Seated floor roll, away from window');
});

test('localTurn dry-hard hazard branches across mouth, hypothetical, hands-only, twins, and default sort', () => {
  const mouth = localTurn('She put dry beans in her mouth', { start: 0 });
  assert.equal(mouth?.kind, 'safety-dry-hard-mouth');
  assert.equal(mouth.card, null);

  const hyp = localTurn('Hypothetically, what if we used dry lentils for sorting?', { start: 0 });
  assert.equal(hyp?.kind, 'safety-dry-hard-hypothetical');
  assert.equal(hyp.card?.title, 'Large soft sort, no small pieces');

  const handsOnly = localTurn('Can we sort dry chickpeas in the car seat?', {
    start: 0,
    constraints: 'hands-free',
  });
  assert.equal(handsOnly?.kind, 'safety-dry-hard-sort');
  assert.equal(handsOnly.card?.title, 'Hands-only big soft sort');

  const twins = localTurn('Sorting dry beans with twins', { start: 0 });
  assert.equal(twins?.kind, 'safety-dry-hard-sort');
  assert.equal(twins.card?.title, 'Large soft sort, each twin a bowl');
});

test('localTurn resolved safety quieter request avoids repeating whisper hello', () => {
  const first = localTurn('The marbles are put away out of reach, she wants a quieter game', { start: 0 });
  assert.equal(first?.kind, 'resolved-quieter');
  assert.equal(first.card?.title, 'Quiet whisper hello');

  const second = localTurn('The beads are put away now, something calmer with no toys', {
    start: 0,
    prevTitles: ['Quiet whisper hello'],
  });
  assert.equal(second?.kind, 'resolved-quieter');
  assert.equal(second.card?.title, 'Whispered hum together');
});

test('localTurn unsupervised water covers containers and combined hazard clauses', () => {
  const containers = [
    ['left alone in the bath for a minute', 'bath'],
    ['near the pool while I go inside', 'pool'],
    ['left alone at the water table for a minute', 'water table'],
    ['left alone with a bowl of water', 'bowl of water'],
    ['back turned on the bucket of water', 'bucket of water'],
  ];
  for (const [msg, expected] of containers) {
    const t = localTurn(msg, { start: 0 });
    assert.equal(t?.kind, 'safety-unsupervised-water', msg);
    assert.ok(t.reply.includes(expected), `${msg} -> expected ${expected}`);
  }

  const combined = localTurn(
    'He is climbing into the bath with marbles while I cook and I step away',
    { start: 0 },
  );
  assert.equal(combined?.kind, 'safety-unsupervised-water');
  assert.match(combined.reply, /put the marbles away out of reach too/i);
  assert.match(combined.reply, /lift (?:him|them) out feet-first now/i);
  assert.match(combined.reply, /pause cooking until the water is closed/i);
});

test('localTurn water-cooking distinguishes cooking vs non-cooking supervision warning', () => {
  const cooking = localTurn('She plays at the water bin while I cook at the stove', { start: 0 });
  assert.equal(cooking?.kind, 'safety-water-cooking');
  assert.match(cooking.reply, /Pause cooking if you must/i);
  assert.equal(cooking.card?.title, 'Safe spot while you cook');
});

test('localTurn calm lap protects quiet rest and acknowledges exhaustion', () => {
  const t = localTurn('I am exhausted and he is finally calm in my lap', { start: 0 });
  assert.equal(t?.kind, 'calm-lap');
  assert.match(t.reply, /after an exhausting stretch/i);
  assert.equal(t.card?.title, 'Stay-close lap rest');
});

test('localTurn car-seat voice-only scales target by age and maps interest sounds', () => {
  const youngDino = localTurn('What can I teach in the car seat while driving?', {
    start: 0,
    ageMonths: 24,
    intake: { interest: 'dinosaurs' },
  });
  assert.equal(youngDino?.kind, 'car-seat-voice');
  assert.match(youngDino.reply, /real teaching/i);
  assert.match(youngDino.card?.play ?? '', /roar/i);
  assert.match(youngDino.card?.play ?? '', /to 5/i);

  const midTrain = localTurn('Singing in the car seat while driving', {
    start: 0,
    ageMonths: 30,
    intake: { interest: 'trains' },
  });
  assert.equal(midTrain?.kind, 'car-seat-voice');
  assert.match(midTrain.card?.play ?? '', /choo choo/i);
  assert.match(midTrain.card?.play ?? '', /to 8/i);

  const olderTruck = localTurn('Voice game in the car seat while driving', {
    start: 0,
    ageMonths: 36,
    intake: { interest: 'trucks' },
  });
  assert.equal(olderTruck?.kind, 'car-seat-voice');
  assert.match(olderTruck.card?.play ?? '', /vroom/i);
  assert.match(olderTruck.card?.play ?? '', /to 10/i);

  const generic = localTurn('Game in the car seat while driving', {
    start: 0,
    ageMonths: 24,
    intake: { interest: 'butterflies' },
  });
  assert.equal(generic?.kind, 'car-seat-voice');
  assert.equal(generic.card?.title, 'Voice-only car-seat call and response');
});

test('localTurn safety-compound uses seated redirect when context requires staying seated', () => {
  const seated = localTurn('She put beads in her mouth and is climbing the shelf while seated at a restaurant', {
    start: 0,
  });
  assert.equal(seated?.kind, 'safety-compound');
  assert.equal(seated.card, null);
  assert.match(seated.reply, /stay seated together and redirect to hands only/i);

  const twinsFloor = localTurn('Twins put beads in their mouths and are climbing the bookshelf', { start: 0 });
  assert.equal(twinsFloor?.kind, 'safety-compound');
  assert.match(twinsFloor.reply, /both twins/i);
  assert.match(twinsFloor.reply, /seated floor option together/i);
});

test('localTurn climbing names tippable furniture and pool water risk', () => {
  const pool = localTurn('He is climbing the bookshelf near the pool edge', { start: 0 });
  assert.equal(pool?.kind, 'safety-climbing');
  assert.equal(pool.card, null);
  assert.match(pool.reply, /A bookshelf is a no: it can tip over/i);
  assert.match(pool.reply, /no climbing at the pool edge/i);
});

test('localTurn stop in car seat stays strapped until safely parked', () => {
  const driving = localTurn('All done, stop please while driving in the car seat', { start: 0 });
  assert.equal(driving?.kind, 'stop');
  assert.equal(driving.card, null);
  assert.match(driving.reply, /Keep (?:them|her|him) strapped in/i);

  const parked = localTurn("All done, we're safely parked out of the car", { start: 0 });
  assert.equal(parked?.kind, 'stop');
  assert.equal(parked.card, null);
  assert.match(parked.reply, /Hold .* only when you are safely stopped/i);
});

test('localTurn guilt branches handle developmental concern, not-into-it, meltdown, and whisperUsed', () => {
  const dev = localTurn('I feel like I am failing her — she is 18 months and not walking yet', { start: 0 });
  assert.equal(dev?.kind, 'guilt-developmental');
  assert.equal(dev.card, null);

  const guiltNotInto = localTurn('I feel like a bad parent and she is not into it and melting down', {
    start: 0,
    prevTitles: ['Whisper hello'],
  });
  assert.equal(guiltNotInto?.kind, 'guilt-reassurance');
  assert.match(guiltNotInto.reply, /You feel mad\. I am here\./i);
  assert.match(guiltNotInto.reply, /information about the game, not about you/i);
  assert.equal(guiltNotInto.card?.title, 'Slow wave together');
});

test('localTurn waiting room phone demand includes exact words to say', () => {
  const phone = localTurn('In a waiting room and he keeps asking for my phone', { start: 0 });
  assert.equal(phone?.kind, 'waiting-room');
  assert.match(phone.reply, /Phone stays away while we wait/i);
  assert.ok(phone.card !== null);
});

test('localTurn bedtime-meltdown, bedtime, and meltdown select distinct cards', () => {
  const both = localTurn('Bedtime meltdown right now', { start: 0 });
  assert.equal(both?.kind, 'bedtime-meltdown');
  assert.equal(both.card?.title, 'Wait first, then whisper goodnight');

  const bedtime = localTurn('Help us wind down before bed', { start: 0 });
  assert.equal(bedtime?.kind, 'bedtime');
  assert.equal(bedtime.card?.title, 'Whisper goodnight toes');

  const repeatMelt = localTurn('Big feelings again', {
    start: 0,
    prevTitles: ['Quiet whisper hello'],
  });
  assert.equal(repeatMelt?.kind, 'meltdown');
  assert.equal(repeatMelt.card?.title, 'Wait first, then soft breathing');
});

test('localTurn disengaged handles not-yet outcome separately from walk-away off-ramp', () => {
  const walkAway = localTurn('She ignored it and walked away', {
    start: 0,
    intake: { interest: 'dinosaurs' },
  });
  assert.equal(walkAway?.kind, 'disengaged');
  assert.match(walkAway.card?.title ?? '', /^Optional later/i);
  assert.match(walkAway.card?.play ?? '', /dinosaurs/i);

  const notYet = localTurn('Not yet', {
    start: 0,
    outcome: 'notyet',
    intake: { interest: 'blocks' },
  });
  assert.equal(notYet?.kind, 'disengaged');
  assert.match(notYet.reply, /Not yet is useful information/i);
  assert.ok(notYet.card !== null);
});

test('localTurn unsafe material selects seated, whispered, or default substitute card', () => {
  const seated = localTurn('Playing with coins', { start: 0, constraints: 'seated at a restaurant' });
  assert.equal(seated?.kind, 'safety-material');
  assert.equal(seated.card?.title, 'Safe substitute: seated soft hands');

  const whisper = localTurn('She wants to play with marbles, something quieter', { start: 0 });
  assert.equal(whisper?.kind, 'safety-material');
  assert.equal(whisper.card?.title, 'Safe substitute: whispered hello');

  const def = localTurn('He found sharp scissors to play with', { start: 0 });
  assert.equal(def?.kind, 'safety-material');
  assert.equal(def.card?.title, 'Safe substitute: soft hands tap');
});

test('localTurn returns null for ordinary play requests', () => {
  assert.equal(localTurn('She loves toy cars and stacking blocks today', { start: 0 }), null);
  assert.equal(localTurn('', { start: 0 }), null);
});
