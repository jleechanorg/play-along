import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAsk,
  parseAnswer,
  updateSession,
  cleanSayDuplication,
  capitalizeTitle,
  validOutcomeReceiptId,
  guestHeaders,
} from '../src/transport.ts';

test('buildAsk rejects non-integer ageMonths values', () => {
  for (const bad of [18.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => buildAsk([{ role: 'user', content: 'hi' }], { ageMonths: bad, track: 'communication', rung: 2 }, 't1'),
      /whole number of months/,
    );
  }
});

test('buildAsk scrubs control chars, drops blank history, and normalizes unknown roles to user', () => {
  const ask = buildAsk(
    [
      { role: 'system', content: 'setup\u0000note\u001fhere\u007f!' },
      { role: 'assistant', content: '\n\t\r  ' },
      { role: 'assistant', content: 'Try a gentle peekaboo.' },
      { role: 'user', content: 'next game' },
    ],
    { ageMonths: 20, track: 'communication', rung: 2 },
    't-ctrl',
  );
  assert.deepEqual(ask.history, [
    { role: 'user', text: 'setup note here !' },
    { role: 'assistant', text: 'Try a gentle peekaboo.' },
  ]);
  assert.equal('interest' in ask, false);
  assert.equal('note' in ask, false);
  assert.equal('constraints' in ask, false);
  assert.equal('outcome' in ask, false);
});

test('buildAsk enforces 280-char per-message cap and 1100-char total history budget across newest 6 entries', () => {
  const long = (ch) => ch.repeat(320);
  const messages = [
    { role: 'user', content: long('a') },
    { role: 'assistant', content: long('b') },
    { role: 'user', content: long('c') },
    { role: 'assistant', content: long('d') },
    { role: 'user', content: long('e') },
    { role: 'assistant', content: long('f') },
    { role: 'user', content: 'latest' },
  ];
  const ask = buildAsk(messages, { ageMonths: 24, track: 'memory', rung: 3 }, 't-budget');
  assert.ok(ask.history.length <= 6);
  const total = ask.history.reduce((sum, entry) => sum + entry.text.length, 0);
  assert.ok(total <= 1100, `expected total <= 1100, got ${total}`);
  for (const entry of ask.history) {
    assert.ok(entry.text.length <= 280, `expected entry <= 280, got ${entry.text.length}`);
  }
  assert.equal(ask.history[ask.history.length - 1].text, 'f'.repeat(280));
});

test('buildAsk joins constraints with materials and strips sensitive assistant-reply pairs', () => {
  const ask = buildAsk(
    [
      { role: 'user', content: 'Safe start' },
      {
        role: 'assistant',
        content: 'Here is one game.',
        parts: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Cup Tower' } }],
      },
      { role: 'user', content: 'ordinary wording' },
      {
        role: 'assistant',
        content: "I can't give you a medicine dose — please contact your pediatrician.",
        parts: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Private Card' } }],
      },
      { role: 'user', content: 'Back to blocks' },
    ],
    {
      ageMonths: 24,
      track: 'problem_solving',
      rung: 2,
      constraints: 'quiet room',
      materials: 'wooden cups',
      interest: 'trains',
      note: 'loves stacking',
    },
    't-privacy',
  );
  assert.equal(ask.constraints, 'quiet room; only have wooden cups');
  assert.equal(ask.interest, 'trains');
  assert.equal(ask.note, 'loves stacking');
  assert.deepEqual(ask.previous_cards, ['Cup Tower']);
  assert.deepEqual(ask.history, [
    { role: 'user', text: 'Safe start' },
    { role: 'assistant', text: 'Here is one game.' },
  ]);
});

test('buildAsk omits empty constraints and clips long combined constraints to 160 units', () => {
  const ask = buildAsk(
    [{ role: 'user', content: 'play' }],
    {
      ageMonths: 18,
      track: 'social_pretend',
      rung: 1,
      constraints: 'seated '.repeat(30),
      materials: 'soft scarves',
    },
    't-clip',
  );
  assert.ok(ask.constraints && ask.constraints.length <= 160);
});

test('cleanSayDuplication collapses duplicated say prefixes and extra whitespace', () => {
  assert.equal(cleanSayDuplication('Wave and say, Say: "Hi!"'), 'Wave Say: "Hi!"');
  assert.equal(cleanSayDuplication('Clap Say: Say: "Yay!"'), 'Clap Say: "Yay!"');
  assert.equal(cleanSayDuplication('  Tap   twice  '), 'Tap twice');
});

test('capitalizeTitle uppercases first ASCII letter even after emoji or spaces', () => {
  assert.equal(capitalizeTitle('  🦕 dino stomp'), '🦕 Dino stomp');
  assert.equal(capitalizeTitle('cup peek'), 'Cup peek');
  assert.equal(capitalizeTitle('123 blocks'), '123 Blocks');
});

test('parseAnswer handles null/missing card, lifts Say segment into script, and applies fallbacks', () => {
  assert.deepEqual(parseAnswer(JSON.stringify({ reply: 'All set.', card: null })), {
    reply: 'All set.',
    card: null,
  });
  assert.deepEqual(parseAnswer(JSON.stringify({ reply: 'Just chat.' })), {
    reply: 'Just chat.',
    card: null,
  });

  const lifted = parseAnswer(JSON.stringify({
    reply: 'Try this together.',
    card: {
      title: '🚗 car roll',
      play: 'Roll one car and say, Say: "Ready, go"',
      watch_for: 'Tracks the rolling car.',
    },
  }));
  assert.equal(lifted.card?.title, '🚗 Car roll');
  assert.equal(lifted.card?.play, 'Roll one car.');
  assert.equal(lifted.card?.script, '“Ready, go”');

  const explicitScript = parseAnswer(JSON.stringify({
    reply: 'Keep it light.',
    card: {
      title: 'peek cup',
      play: 'Hide the cup. Say: “Where?”',
      watch_for: 'Points at the cup.',
      script: '“Where did it go?”',
    },
  }));
  assert.equal(explicitScript.card?.play, 'Hide the cup.');
  assert.equal(explicitScript.card?.script, '“Where did it go?”');

  const defaults = parseAnswer(JSON.stringify({
    reply: 'One more try.',
    card: {
      title: 'turn taking',
      play: 'Say: "Your turn"',
      watch_for: 'Waits briefly.',
    },
  }));
  assert.equal(defaults.card?.play, 'Play it together, one turn each, and copy what they offer.');
  assert.equal(defaults.card?.script, '“Your turn”');

  const noScriptNoSay = parseAnswer(JSON.stringify({
    reply: 'Great.',
    card: {
      title: 'tap drum',
      play: 'Tap twice together.',
      watch_for: 'Copies the rhythm.',
      script: '   ',
    },
  }));
  assert.equal(noScriptNoSay.card?.script, '“Your turn — what happens next?”');
});

test('parseAnswer rejects blank reply or missing required card fields', () => {
  assert.throws(() => parseAnswer(JSON.stringify({ reply: '   ', card: null })), /bad answer shape/);
  assert.throws(() => parseAnswer(JSON.stringify({ reply: 42, card: null })), /bad answer shape/);
  assert.throws(
    () => parseAnswer(JSON.stringify({ reply: 'ok', card: { title: ' ', play: 'p', watch_for: 'w' } })),
    /bad answer shape/,
  );
  assert.throws(
    () => parseAnswer(JSON.stringify({ reply: 'ok', card: { title: 'T', play: '', watch_for: 'w' } })),
    /bad answer shape/,
  );
  assert.throws(
    () => parseAnswer(JSON.stringify({ reply: 'ok', card: { title: 'T', play: 'p', watch_for: '  ' } })),
    /bad answer shape/,
  );
});

test('updateSession adjusts rung bounds, clears invalid interest, clamps age 6..48 to 36, and clears materials', () => {
  const s = updateSession(
    { ageMonths: 18, track: 'communication', rung: 6, interest: '...', materials: 'blocks' },
    'He is 42 months old and we have no toys right now',
    'alone',
  );
  assert.equal(s.rung, 6);
  assert.equal(s.ageMonths, 36);
  assert.equal(s.ageKnown, true);
  assert.equal(s.interest, undefined);
  assert.equal(s.materials, undefined);

  const down = updateSession(
    { ageMonths: 20, track: 'memory', rung: 1, interest: 'dinosaurs' },
    'Tried again',
    'notyet',
  );
  assert.equal(down.rung, 1);

  const unchanged = updateSession(
    { ageMonths: 20, track: 'memory', rung: 3, interest: 'dinosaurs' },
    'We only have soft cushions',
    'help',
  );
  assert.equal(unchanged.rung, 3);
  assert.equal(unchanged.materials, 'soft cushions');
});

test('updateSession does not persist interest or materials on sensitive turns', () => {
  const medical = updateSession(
    { ageMonths: 24, track: 'communication', rung: 2, interest: 'trucks', materials: 'cups' },
    'She has a fever and loves dinosaurs with scarves',
  );
  assert.equal(medical.interest, 'trucks');
  assert.equal(medical.materials, 'cups');

  const privacy = updateSession(
    { ageMonths: 24, track: 'communication', rung: 2, interest: 'trucks', materials: 'cups' },
    'What data do you store? He loves trains with spoons',
  );
  assert.equal(privacy.interest, 'trucks');
  assert.equal(privacy.materials, 'cups');
});

test('validOutcomeReceiptId and guestHeaders enforce contract', () => {
  assert.equal(validOutcomeReceiptId('msg_1-A'), true);
  assert.equal(validOutcomeReceiptId('a'.repeat(64)), true);
  assert.equal(validOutcomeReceiptId('a'.repeat(65)), false);
  assert.equal(validOutcomeReceiptId(''), false);
  assert.equal(validOutcomeReceiptId('bad id!'), false);
  assert.equal(validOutcomeReceiptId(123), false);

  assert.deepEqual(guestHeaders('guest_1234567890'), {
    'Content-Type': 'application/json',
    'X-PlayAlong-Mode': 'demo',
    'X-PlayAlong-Guest-Id': 'guest_1234567890',
  });
});
