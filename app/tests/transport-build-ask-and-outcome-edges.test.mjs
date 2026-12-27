import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUICK_REPLIES,
  OUTCOME_RECEIPT_LIMIT,
  validOutcomeReceiptId,
  outcomeOf,
  buildAsk,
  guestHeaders,
  cleanSayDuplication,
  capitalizeTitle,
} from '../src/transport.ts';

const baseSession = (overrides = {}) => ({
  ageMonths: 24,
  track: 'communication',
  rung: 2,
  ...overrides,
});

test('validOutcomeReceiptId accepts 1..64 safe chars and rejects invalid values', () => {
  assert.equal(OUTCOME_RECEIPT_LIMIT, 40);
  assert.equal(validOutcomeReceiptId('a'), true);
  assert.equal(validOutcomeReceiptId('rcpt_123-XYZ'), true);
  assert.equal(validOutcomeReceiptId('x'.repeat(64)), true);

  for (const bad of ['', 'x'.repeat(65), 'has space', 'bad/id', 'bad.id', 'id$1', null, undefined, 123, {}]) {
    assert.equal(validOutcomeReceiptId(bad), false, `expected invalid for ${String(bad)}`);
  }
});

test('outcomeOf maps all QUICK_REPLIES labels and enforces role, id, and label integrity', () => {
  const expected = {
    alone: 'alone',
    help: 'help',
    tried: 'notyet',
    unknown: 'notyet',
  };

  for (const reply of QUICK_REPLIES) {
    assert.equal(
      outcomeOf({
        id: `rcpt_${reply.id}`,
        role: 'user',
        content: reply.label,
        metadata: { custom: { playAlongOutcome: reply.id } },
      }),
      expected[reply.id],
    );
  }

  // Works when text is stored in content[] or parts[]
  assert.equal(
    outcomeOf({
      id: 'rcpt_parts',
      role: 'user',
      parts: [{ type: 'text', text: 'Did it alone' }],
      metadata: { custom: { playAlongOutcome: 'alone' } },
    }),
    'alone',
  );
  assert.equal(
    outcomeOf({
      id: 'rcpt_array',
      role: 'user',
      content: [{ type: 'text', text: 'With ' }, { type: 'text', text: 'help' }],
      metadata: { custom: { playAlongOutcome: 'help' } },
    }),
    'help',
  );

  // Rejects mismatched label, wrong role, bad/missing id, or unknown outcome
  assert.equal(outcomeOf(undefined), undefined);
  assert.equal(
    outcomeOf({ id: 'rcpt_1', role: 'assistant', content: 'Did it alone', metadata: { custom: { playAlongOutcome: 'alone' } } }),
    undefined,
  );
  assert.equal(
    outcomeOf({ id: 'bad id!', role: 'user', content: 'Did it alone', metadata: { custom: { playAlongOutcome: 'alone' } } }),
    undefined,
  );
  assert.equal(
    outcomeOf({ id: 'rcpt_2', role: 'user', content: 'Wrong text', metadata: { custom: { playAlongOutcome: 'alone' } } }),
    undefined,
  );
  assert.equal(
    outcomeOf({ id: 'rcpt_3', role: 'user', content: 'Did it alone', metadata: { custom: { playAlongOutcome: 'other' } } }),
    undefined,
  );
  assert.equal(
    outcomeOf({ id: 'rcpt_4', role: 'user', content: 'Did it alone' }),
    undefined,
  );
});

test('buildAsk rejects non-integer ageMonths and clamps age_months and rung', () => {
  for (const ageMonths of [18.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => buildAsk([{ role: 'user', content: 'hi' }], baseSession({ ageMonths }), 't_bad'),
      /whole number of months/i,
    );
  }

  const low = buildAsk([{ role: 'user', content: 'hi' }], baseSession({ ageMonths: 1, rung: -3 }), 't_low');
  assert.equal(low.age_months, 6);
  assert.equal(low.rung, 1);

  const high = buildAsk([{ role: 'user', content: 'hi' }], baseSession({ ageMonths: 99, rung: 12 }), 't_high');
  assert.equal(high.age_months, 36);
  assert.equal(high.rung, 6);
});

test('buildAsk clips message by UTF-8 bytes without splitting scalars and replaces lone surrogates', () => {
  // 4-byte emoji: 300 emojis = 1200 bytes exactly; 301st must be dropped.
  const emoji = '🦕';
  assert.equal(Buffer.byteLength(emoji, 'utf8'), 4);
  const emojiMsg = emoji.repeat(305);
  const askEmoji = buildAsk([{ role: 'user', content: emojiMsg }], baseSession(), 't_emoji');
  assert.equal(Buffer.byteLength(askEmoji.message, 'utf8'), 1200);
  assert.equal(askEmoji.message, emoji.repeat(300));

  // 3-byte CJK: 400 chars = 1200 bytes exactly; 401st must be dropped.
  const cjk = '玩';
  assert.equal(Buffer.byteLength(cjk, 'utf8'), 3);
  const askCjk = buildAsk([{ role: 'user', content: cjk.repeat(405) }], baseSession(), 't_cjk');
  assert.equal(Buffer.byteLength(askCjk.message, 'utf8'), 1200);
  assert.equal(askCjk.message, cjk.repeat(400));

  // 2-byte accented char: 600 chars = 1200 bytes; lone high surrogate -> U+FFFD
  const askSurrogate = buildAsk([{ role: 'user', content: 'hi \uD800 there' }], baseSession(), 't_sur');
  assert.equal(askSurrogate.message, 'hi \uFFFD there');
});

test('buildAsk sanitizes control chars, enforces 6-message and 1100-char history budgets, and skips blanks', () => {
  const messages = [
    { role: 'user', content: 'old 1' },
    { role: 'assistant', content: 'old 2' },
    { role: 'user', content: '   \n\t  ' },
    { role: 'user', content: 'a'.repeat(300) },
    { role: 'assistant', content: 'b'.repeat(300) },
    { role: 'user', content: 'c'.repeat(300) },
    { role: 'assistant', content: 'd'.repeat(300) },
    { role: 'user', content: 'e\x00f\x1fg\x7fh' },
    { role: 'user', content: 'current' },
  ];

  const ask = buildAsk(messages, baseSession(), 't_hist');
  assert.equal(ask.message, 'current');
  assert.ok(ask.history.length <= 6);
  const totalLen = ask.history.reduce((sum, item) => sum + item.text.length, 0);
  assert.ok(totalLen <= 1100, `expected totalLen <= 1100, got ${totalLen}`);
  for (const item of ask.history) {
    assert.ok(item.text.length <= 280);
    assert.ok(!/[\u0000-\u001f\u007f]/.test(item.text));
  }
  assert.deepEqual(ask.history[ask.history.length - 1], { role: 'user', text: 'e f g h' });
});

test('buildAsk excludes local-only safety turns and sensitive replies from history and previous_cards', () => {
  const messages = [
    { role: 'user', content: 'We love blocks' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Let us stack blocks.' },
        { type: 'tool-call', toolName: 'game_card', args: { title: 'Block Tower' } },
      ],
    },
    { role: 'user', content: 'He swallowed a coin!' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Call your local emergency number right away.' },
        { type: 'tool-call', toolName: 'game_card', args: { title: 'Should Never Leak' } },
      ],
    },
    { role: 'user', content: 'Another safe game please' },
  ];

  const ask = buildAsk(messages, baseSession(), 't_priv');
  assert.equal(ask.message, 'Another safe game please');
  assert.deepEqual(ask.history, [
    { role: 'user', text: 'We love blocks' },
    { role: 'assistant', text: 'Let us stack blocks.' },
  ]);
  assert.deepEqual(ask.previous_cards, ['Block Tower']);
});

test('buildAsk populates optional session fields, clips them, and includes valid outcome only', () => {
  const bare = buildAsk([{ role: 'user', content: 'hi' }], baseSession(), 't_bare');
  assert.equal('interest' in bare, false);
  assert.equal('note' in bare, false);
  assert.equal('constraints' in bare, false);
  assert.equal('outcome' in bare, false);

  const full = buildAsk(
    [
      {
        id: 'rcpt_ok_1',
        role: 'user',
        content: 'Tried, not yet',
        metadata: { custom: { playAlongOutcome: 'tried' } },
      },
    ],
    baseSession({
      interest: 'd'.repeat(150),
      note: 'n'.repeat(280),
      constraints: 'quiet',
      materials: 'wooden spoons',
    }),
    't_full',
  );
  assert.equal(full.interest.length, 120);
  assert.equal(full.note.length, 240);
  assert.equal(full.constraints, 'quiet; only have wooden spoons');
  assert.equal(full.outcome, 'notyet');

  const clippedConstraints = buildAsk(
    [{ role: 'user', content: 'hi' }],
    baseSession({ constraints: 'c'.repeat(170), materials: 'cups' }),
    't_clip_c',
  );
  assert.equal(clippedConstraints.constraints.length, 160);
});

test('guestHeaders, cleanSayDuplication, and capitalizeTitle normalize wire and card values', () => {
  assert.deepEqual(guestHeaders('guest_abc123456789'), {
    'Content-Type': 'application/json',
    'X-PlayAlong-Mode': 'demo',
    'X-PlayAlong-Guest-Id': 'guest_abc123456789',
  });

  assert.equal(
    cleanSayDuplication('Roll the ball and say, Say: "Go!"'),
    'Roll the ball Say: "Go!"',
  );
  assert.equal(
    cleanSayDuplication('Smile, Say: Say: "Hi!"'),
    'Smile, Say: "Hi!"',
  );

  assert.equal(capitalizeTitle('  peekaboo cup'), 'Peekaboo cup');
  assert.equal(capitalizeTitle('🦕 dino stomp'), '🦕 Dino stomp');
  assert.equal(capitalizeTitle('123 blocks'), '123 Blocks');
});
