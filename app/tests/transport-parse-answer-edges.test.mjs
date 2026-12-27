import test from 'node:test';
import assert from 'node:assert/strict';
import {
  capitalizeTitle,
  cleanSayDuplication,
  guestHeaders,
  msgParts,
  msgText,
  outcomeOf,
  parseAnswer,
  previousCards,
  QUICK_REPLIES,
  validOutcomeReceiptId,
} from '../src/transport.ts';

test('cleanSayDuplication collapses duplicated Say prefixes and extra whitespace', () => {
  assert.equal(cleanSayDuplication('Roll the ball and say, Say: "Go!"'), 'Roll the ball Say: "Go!"');
  assert.equal(cleanSayDuplication('Tap gently say: Say: "Tap tap!"'), 'Tap gently Say: "Tap tap!"');
  assert.equal(cleanSayDuplication('  Stack blocks   Say: Say: "Up!"  '), 'Stack blocks Say: "Up!"');
  assert.equal(cleanSayDuplication('Clap twice together.'), 'Clap twice together.');
});

test('capitalizeTitle uppercases first ASCII letter after leading emoji or punctuation', () => {
  assert.equal(capitalizeTitle('  dino stomp'), 'Dino stomp');
  assert.equal(capitalizeTitle('🦕 dino stomp'), '🦕 Dino stomp');
  assert.equal(capitalizeTitle('...tap game'), '...Tap game');
  assert.equal(capitalizeTitle('Peekaboo Cup'), 'Peekaboo Cup');
  assert.equal(capitalizeTitle('🌈✨'), '🌈✨');
  assert.equal(capitalizeTitle('   '), '');
});

test('validOutcomeReceiptId enforces 1..64 URL-safe ASCII characters', () => {
  assert.equal(validOutcomeReceiptId('a'), true);
  assert.equal(validOutcomeReceiptId('A1_-'.repeat(16)), true);
  assert.equal(validOutcomeReceiptId(''), false);
  assert.equal(validOutcomeReceiptId('a'.repeat(65)), false);
  assert.equal(validOutcomeReceiptId('bad id'), false);
  assert.equal(validOutcomeReceiptId('bad/id'), false);
  assert.equal(validOutcomeReceiptId(null), false);
  assert.equal(validOutcomeReceiptId(123), false);
});

test('guestHeaders returns demo mode headers with verbatim guest ID', () => {
  assert.deepEqual(guestHeaders('guest_abc-123'), {
    'Content-Type': 'application/json',
    'X-PlayAlong-Mode': 'demo',
    'X-PlayAlong-Guest-Id': 'guest_abc-123',
  });
});

test('msgParts and msgText handle missing, string, array content precedence, and malformed parts', () => {
  assert.deepEqual(msgParts(undefined), []);
  assert.equal(msgText(undefined), '');
  assert.equal(msgText({ role: 'user', content: 'plain string' }), 'plain string');

  const both = {
    role: 'assistant',
    content: [{ type: 'text', text: 'from content' }],
    parts: [{ type: 'text', text: 'from parts' }],
  };
  assert.deepEqual(msgParts(both), [{ type: 'text', text: 'from content' }]);
  assert.equal(msgText(both), 'from content');

  const mixed = {
    role: 'assistant',
    parts: [
      { type: 'text', text: 'Hello ' },
      { type: 'tool-call', toolName: 'game_card', args: { title: 'Cup Hide' } },
      { type: 'text', text: 42 },
      { type: 'text', text: 'world' },
      null,
    ],
  };
  assert.equal(msgText(mixed), 'Hello world');
});

test('previousCards keeps last 6 trimmed game_card titles and ignores invalid entries', () => {
  assert.deepEqual(previousCards(undefined), []);
  const msgs = Array.from({ length: 8 }, (_, i) => ({
    role: 'assistant',
    parts: [
      { type: 'tool-call', toolName: 'other_tool', args: { title: `Ignore ${i}` } },
      { type: 'tool-call', toolName: 'game_card', args: { title: `  Card ${i}  ` } },
    ],
  }));
  msgs.push({
    role: 'assistant',
    parts: [
      { type: 'tool-call', toolName: 'game_card', args: { title: '   ' } },
      { type: 'tool-call', toolName: 'game_card', args: { title: 999 } },
    ],
  });
  assert.deepEqual(previousCards(msgs), ['Card 2', 'Card 3', 'Card 4', 'Card 5', 'Card 6', 'Card 7']);
});

test('parseAnswer rejects invalid JSON and malformed reply or card shapes', () => {
  assert.throws(() => parseAnswer('{not json'));
  for (const bad of [
    null,
    {},
    { reply: '   ' },
    { reply: 123 },
    { reply: 'Ok', card: { title: '  ', play: 'P', watch_for: 'W' } },
    { reply: 'Ok', card: { title: 'T', play: '', watch_for: 'W' } },
    { reply: 'Ok', card: { title: 'T', play: 'P', watch_for: '   ' } },
  ]) {
    assert.throws(() => parseAnswer(JSON.stringify(bad)), /bad answer shape/);
  }
});

test('parseAnswer returns null card when omitted or null', () => {
  assert.deepEqual(parseAnswer(JSON.stringify({ reply: 'All set.' })), {
    reply: 'All set.',
    card: null,
  });
  assert.deepEqual(parseAnswer(JSON.stringify({ reply: 'Calm pause.', card: null })), {
    reply: 'Calm pause.',
    card: null,
  });
});

test('parseAnswer lifts Say script out of play and restores punctuation', () => {
  const straight = parseAnswer(JSON.stringify({
    reply: 'Try rolling.',
    card: {
      title: '🚗 car roll',
      play: 'Roll the car back and forth and say, Say: "Beep beep!"',
      watch_for: 'Looks for the car to return.',
    },
  }));
  assert.equal(straight.card.title, '🚗 Car roll');
  assert.equal(straight.card.play, 'Roll the car back and forth.');
  assert.equal(straight.card.script, '“Beep beep!”');

  const curly = parseAnswer(JSON.stringify({
    reply: 'Try tapping.',
    card: {
      title: 'drum tap',
      play: 'Tap the box Say: “Boom boom” then pause.',
      watch_for: 'Waits for your tap.',
    },
  }));
  assert.equal(curly.card.title, 'Drum tap');
  assert.equal(curly.card.play, 'Tap the box then pause.');
  assert.equal(curly.card.script, '“Boom boom”');
});

test('parseAnswer preserves explicit script and supplies default play when Say-only play is stripped', () => {
  const explicit = parseAnswer(JSON.stringify({
    reply: 'Try waving.',
    card: {
      title: 'wave hello',
      play: 'Wave slowly Say: Say: "Hi there!"',
      script: '“Hello friend!”',
      watch_for: 'Copies your wave.',
    },
  }));
  assert.equal(explicit.card.play, 'Wave slowly.');
  assert.equal(explicit.card.script, '“Hello friend!”');

  const sayOnly = parseAnswer(JSON.stringify({
    reply: 'Try peekaboo.',
    card: {
      title: 'peekaboo',
      play: 'Say: "Boo!"',
      watch_for: 'Smiles when you appear.',
    },
  }));
  assert.equal(sayOnly.card.play, 'Play it together, one turn each, and copy what they offer.');
  assert.equal(sayOnly.card.script, '“Boo!”');
});

test('outcomeOf validates role, receipt ID, action id, and exact visible label', () => {
  const alone = QUICK_REPLIES.find(r => r.id === 'alone');
  const tried = QUICK_REPLIES.find(r => r.id === 'tried');
  const unknown = QUICK_REPLIES.find(r => r.id === 'unknown');

  assert.equal(outcomeOf({
    id: 'ok-1',
    role: 'assistant',
    content: alone.label,
    metadata: { custom: { playAlongOutcome: 'alone' } },
  }), undefined);
  assert.equal(outcomeOf({
    id: 'bad id!',
    role: 'user',
    content: alone.label,
    metadata: { custom: { playAlongOutcome: 'alone' } },
  }), undefined);
  assert.equal(outcomeOf({
    id: 'ok-2',
    role: 'user',
    content: alone.label,
    metadata: { custom: { playAlongOutcome: 'bogus' } },
  }), undefined);
  assert.equal(outcomeOf({
    id: 'ok-3',
    role: 'user',
    content: 'Did it alone!',
    metadata: { custom: { playAlongOutcome: 'alone' } },
  }), undefined);
  assert.equal(outcomeOf({
    id: 'ok-4',
    role: 'user',
    content: tried.label,
    metadata: { custom: { playAlongOutcome: 'tried' } },
  }), 'notyet');
  assert.equal(outcomeOf({
    id: 'ok-5',
    role: 'user',
    content: unknown.label,
    metadata: { custom: { playAlongOutcome: 'unknown' } },
  }), 'notyet');
});
