import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OUTCOME_RECEIPT_LIMIT,
  validOutcomeReceiptId,
  msgParts,
  msgText,
  previousCards,
  cleanSayDuplication,
  capitalizeTitle,
  guestHeaders,
} from '../src/transport.ts';

test('OUTCOME_RECEIPT_LIMIT is fixed at 40', () => {
  assert.equal(OUTCOME_RECEIPT_LIMIT, 40);
});

test('validOutcomeReceiptId enforces type, charset, and 1..64 length bounds', () => {
  assert.equal(validOutcomeReceiptId('a'), true);
  assert.equal(validOutcomeReceiptId('abc_123-XYZ'), true);
  assert.equal(validOutcomeReceiptId('x'.repeat(64)), true);

  assert.equal(validOutcomeReceiptId(''), false);
  assert.equal(validOutcomeReceiptId('x'.repeat(65)), false);
  assert.equal(validOutcomeReceiptId('bad id'), false);
  assert.equal(validOutcomeReceiptId('bad/id'), false);
  assert.equal(validOutcomeReceiptId('bad.id'), false);
  assert.equal(validOutcomeReceiptId('bad:id'), false);
  assert.equal(validOutcomeReceiptId('emoji-🎯'), false);

  assert.equal(validOutcomeReceiptId(null), false);
  assert.equal(validOutcomeReceiptId(undefined), false);
  assert.equal(validOutcomeReceiptId(12345), false);
  assert.equal(validOutcomeReceiptId({}), false);
});

test('msgParts prefers array content, falls back to parts, then empty array', () => {
  const fromContent = [{ type: 'text', text: 'hello' }];
  const fromParts = [{ type: 'text', text: 'fallback' }];
  assert.deepEqual(msgParts({ role: 'user', content: fromContent, parts: fromParts }), fromContent);
  assert.deepEqual(msgParts({ role: 'user', content: 'plain string', parts: fromParts }), fromParts);
  assert.deepEqual(msgParts({ role: 'user', content: 'plain string' }), []);
  assert.deepEqual(msgParts({ role: 'user' }), []);
});

test('msgText extracts string content or concatenates text parts only', () => {
  assert.equal(msgText({ role: 'user', content: 'hello world' }), 'hello world');
  assert.equal(msgText({ role: 'user', content: '' }), '');
  assert.equal(
    msgText({
      role: 'assistant',
      content: [
        { type: 'text', text: 'Start ' },
        { type: 'tool-call', toolName: 'game_card', args: { title: 'Hidden' } },
        { type: 'text' },
        { type: 'text', text: 'end.' },
      ],
    }),
    'Start end.',
  );
  assert.equal(
    msgText({
      role: 'assistant',
      parts: [
        { type: 'tool-call', toolName: 'other', args: { x: 1 } },
        { type: 'text', text: 'from parts' },
      ],
    }),
    'from parts',
  );
  assert.equal(msgText({ role: 'user' }), '');
});

test('previousCards extracts trimmed game_card titles, ignores invalid, clips at 85 units, caps at last 6', () => {
  const longTitle = 'A'.repeat(100);
  const messages = [
    {
      role: 'assistant',
      content: [
        { type: 'tool-call', toolName: 'other_tool', args: { title: 'Ignore Me' } },
        { type: 'tool-call', toolName: 'game_card', args: { title: '   ' } },
        { type: 'tool-call', toolName: 'game_card', args: { title: 42 } },
        { type: 'tool-call', toolName: 'game_card', args: undefined },
        { type: 'tool-call', toolName: 'game_card', args: { title: ' Card 1 ' } },
      ],
    },
    { role: 'assistant', parts: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Card 2' } }] },
    { role: 'assistant', content: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Card 3' } }] },
    { role: 'assistant', content: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Card 4' } }] },
    { role: 'assistant', content: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Card 5' } }] },
    { role: 'assistant', content: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'Card 6' } }] },
    { role: 'assistant', content: [{ type: 'tool-call', toolName: 'game_card', args: { title: longTitle } }] },
  ];

  const cards = previousCards(messages);
  assert.equal(cards.length, 6);
  assert.deepEqual(cards.slice(0, 5), ['Card 2', 'Card 3', 'Card 4', 'Card 5', 'Card 6']);
  assert.equal(cards[5].length, 85);
  assert.equal(cards[5], 'A'.repeat(85));
});

test('previousCards returns empty array when no game cards exist', () => {
  assert.deepEqual(previousCards([]), []);
  assert.deepEqual(previousCards([{ role: 'user', content: 'hi' }]), []);
});

test('cleanSayDuplication collapses duplicated say prefixes and extra whitespace', () => {
  assert.equal(
    cleanSayDuplication('Roll the ball and say, Say: "Your turn!"'),
    'Roll the ball Say: "Your turn!"',
  );
  assert.equal(
    cleanSayDuplication('Wave hello say: Say: "Hi!"'),
    'Wave hello Say: "Hi!"',
  );
  assert.equal(
    cleanSayDuplication('  Tap the drum   Say: Say: "Boom!"  '),
    'Tap the drum Say: "Boom!"',
  );
  assert.equal(
    cleanSayDuplication('Stack two blocks and smile.'),
    'Stack two blocks and smile.',
  );
});

test('capitalizeTitle trims and uppercases the first ASCII letter even after emoji or punctuation', () => {
  assert.equal(capitalizeTitle('  dino stomp  '), 'Dino stomp');
  assert.equal(capitalizeTitle('🦕 dino stomp'), '🦕 Dino stomp');
  assert.equal(capitalizeTitle('...peekaboo game'), '...Peekaboo game');
  assert.equal(capitalizeTitle('Already Upper'), 'Already Upper');
  assert.equal(capitalizeTitle('123'), '123');
  assert.equal(capitalizeTitle('   '), '');
});

test('guestHeaders sets JSON content type, demo mode, and exact guest id header', () => {
  assert.deepEqual(guestHeaders('guest-abc_1234567890'), {
    'Content-Type': 'application/json',
    'X-PlayAlong-Mode': 'demo',
    'X-PlayAlong-Guest-Id': 'guest-abc_1234567890',
  });
});
