import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SESSION,
  GUEST_KEY,
  SESSION_KEY,
  CONVERSATION_KEY,
  LIVE_BASE_URL,
  validDeliberateAge,
  validGuestId,
  loadGuestId,
  sanitizeSession,
  loadSession,
  saveSession,
  clearSession,
  resetAll,
  resetTap,
  parseShareLink,
  sharePlayLink,
  boundConversation,
  enterChildMode,
  childTap,
  exitChildMode,
  sessionProgress,
  retainConversationTitles,
  saveNativeConversation,
  shareBaseUrl,
  shareMessage,
  thinkingLabel,
} from '../src/state.ts';

function memoryKV(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    writes: [],
    removes: [],
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, v);
      return undefined;
    },
    removeItem: (k) => {
      map.delete(k);
      return undefined;
    },
    snapshot: () => Object.fromEntries(map.entries()),
  };
}

function throwingKV() {
  return {
    getItem: () => { throw new Error('storage read failed'); },
    setItem: () => { throw new Error('storage write failed'); },
    removeItem: () => { throw new Error('storage remove failed'); },
  };
}

test('validDeliberateAge accepts integers 6..48 and rejects everything else', () => {
  assert.equal(validDeliberateAge(6), true);
  assert.equal(validDeliberateAge(24), true);
  assert.equal(validDeliberateAge(36), true);
  assert.equal(validDeliberateAge(48), true);

  assert.equal(validDeliberateAge(5), false);
  assert.equal(validDeliberateAge(49), false);
  assert.equal(validDeliberateAge(0), false);
  assert.equal(validDeliberateAge(-12), false);
  assert.equal(validDeliberateAge(24.5), false);
  assert.equal(validDeliberateAge(NaN), false);
  assert.equal(validDeliberateAge(Infinity), false);
  assert.equal(validDeliberateAge(-Infinity), false);
  assert.equal(validDeliberateAge('24'), false);
  assert.equal(validDeliberateAge(null), false);
  assert.equal(validDeliberateAge(undefined), false);
  assert.equal(validDeliberateAge(true), false);
});

test('validGuestId and loadGuestId enforce character/length bounds and handle throwing KV', () => {
  assert.equal(validGuestId('a'.repeat(15)), false);
  assert.equal(validGuestId('a'.repeat(16)), true);
  assert.equal(validGuestId('A_z-09'.repeat(10) + '1234'), true); // 64 chars
  assert.equal(validGuestId('a'.repeat(65)), false);
  assert.equal(validGuestId('abc def_12345678'), false);
  assert.equal(validGuestId('abc.def_12345678'), false);
  assert.equal(validGuestId(null), false);

  // Short makeId with disallowed chars is stripped and padded with '0' to 16 chars
  const kv = memoryKV({ [GUEST_KEY]: 'too-short' });
  const minted = loadGuestId(kv, () => 'ab!@#cd');
  assert.equal(minted, 'abcd000000000000');
  assert.equal(kv.getItem(GUEST_KEY), minted);

  // Oversized makeId is sliced to 64 chars
  const kvLong = memoryKV();
  const longId = loadGuestId(kvLong, () => 'Z'.repeat(80));
  assert.equal(longId.length, 64);
  assert.equal(longId, 'Z'.repeat(64));

  // Throwing KV still returns a valid session-only guest id
  const fallback = loadGuestId(throwingKV(), () => 'guest_id_12345678');
  assert.equal(fallback, 'guest_id_12345678');
});

test('sanitizeSession clamps numeric bounds, strips control chars, and preserves validDeliberateAge 37..48 quirk', () => {
  assert.deepEqual(sanitizeSession(null), { ...DEFAULT_SESSION, note: undefined, constraints: undefined });
  assert.deepEqual(sanitizeSession('bad'), { ...DEFAULT_SESSION, note: undefined, constraints: undefined });

  const s = sanitizeSession({
    ageMonths: 40, // validDeliberateAge (<=48) so ageKnown is not forced false, yet clamped to 36
    track: 'not_a_track',
    rung: 99,
    interest: '  trains\u0000\u0007\nfast  ',
    materials: '\u001f   ',
    note: 'note\u007fhere',
    ageAsks: 25,
    constraints: 'quiet',
    outcomeReceiptIds: ['bad id!', 'rcpt_valid_0001', 'rcpt_valid_0001'],
  });
  assert.equal(s.ageMonths, 36);
  assert.equal(s.track, DEFAULT_SESSION.track);
  assert.equal(s.rung, 6);
  assert.equal(s.interest, 'trains   fast');
  assert.equal('materials' in s, false);
  assert.equal(s.note, 'note here');
  assert.equal('ageKnown' in s, false);
  assert.equal(s.ageAsks, 9);
  assert.equal(s.constraints, 'quiet');
  assert.deepEqual(s.outcomeReceiptIds, ['rcpt_valid_0001']);

  const low = sanitizeSession({ ageMonths: 2, rung: 0, ageAsks: -3, ageKnown: true });
  assert.equal(low.ageMonths, 6);
  assert.equal(low.rung, 1);
  assert.equal(low.ageKnown, false);
  assert.equal('ageAsks' in low, false);
});

test('clearSession, saveSession, loadSession, and resetAll handle normal and throwing KV safely', () => {
  const kv = memoryKV({ [GUEST_KEY]: 'valid_guest_123456' });
  saveSession(kv, { ...DEFAULT_SESSION, ageMonths: 30, interest: 'blocks', ageKnown: true });
  assert.equal(loadSession(kv).ageMonths, 30);

  clearSession(kv);
  assert.equal(kv.getItem(SESSION_KEY), null);
  assert.deepEqual(loadSession(kv), { ...DEFAULT_SESSION, note: undefined, constraints: undefined });

  // Corrupted JSON falls back cleanly
  kv.setItem(SESSION_KEY, '{not-json');
  assert.deepEqual(loadSession(kv), DEFAULT_SESSION);

  // resetAll clears session and conversation while retaining guest id
  kv.setItem(CONVERSATION_KEY, '[{"role":"user","text":"hi"}]');
  const reset = resetAll(kv);
  assert.deepEqual(reset, DEFAULT_SESSION);
  assert.notEqual(reset, DEFAULT_SESSION);
  assert.equal(kv.getItem(SESSION_KEY), null);
  assert.equal(kv.getItem(CONVERSATION_KEY), null);
  assert.equal(kv.getItem(GUEST_KEY), 'valid_guest_123456');

  // Best-effort no-throw on failing storage
  assert.doesNotThrow(() => saveSession(throwingKV(), DEFAULT_SESSION));
  assert.doesNotThrow(() => clearSession(throwingKV()));
  assert.doesNotThrow(() => resetAll(throwingKV()));
  assert.deepEqual(loadSession(throwingKV()), DEFAULT_SESSION);
});

test('resetTap confirms at exact 5000ms boundary and re-arms at 5001ms', () => {
  assert.deepEqual(resetTap(null, 1000), { armedAt: 1000, confirmed: false });
  assert.deepEqual(resetTap(1000, 6000), { armedAt: null, confirmed: true });
  assert.deepEqual(resetTap(1000, 6001), { armedAt: 6001, confirmed: false });
});

test('parseShareLink and sharePlayLink handle query edge cases and encoding', () => {
  const base = { ...DEFAULT_SESSION, track: 'memory' };
  assert.equal(parseShareLink('?play=0&age=24', base), null);
  assert.equal(parseShareLink('?play=1&age=5', base), null);
  assert.equal(parseShareLink('?play=1&age=49', base), null);
  assert.equal(parseShareLink('?play=1&age=18.5', base), null);
  assert.equal(parseShareLink('?play=1&age=24&interest=%3Cscript%3E%22%27', base)?.interest, 'script');
  assert.equal(parseShareLink('?play=1&age=42&interest=%20%20', base)?.ageMonths, 36);
  assert.equal(parseShareLink('?play=1&age=42&interest=%20%20', base)?.interest, 'a favorite toy');

  assert.equal(sharePlayLink({ ...DEFAULT_SESSION, ageKnown: false }, LIVE_BASE_URL), LIVE_BASE_URL);
  assert.equal(
    sharePlayLink({ ...DEFAULT_SESSION, ageMonths: 28, interest: 'red trucks & buses', ageKnown: true }, LIVE_BASE_URL),
    `${LIVE_BASE_URL}?play=1&age=28&interest=red%20trucks%20%26%20buses`,
  );
});

test('boundConversation drops lone trailing local-only user row and enforces maxBytes in pairs', () => {
  const rows = [
    { role: 'user', text: 'likes trains' },
    { role: 'assistant', text: 'Let us push trains together.' },
    { role: 'user', text: 'she swallowed a coin' },
  ];
  assert.deepEqual(boundConversation(rows), [
    { role: 'user', text: 'likes trains' },
    { role: 'assistant', text: 'Let us push trains together.' },
  ]);

  const capped = boundConversation([
    { role: 'user', text: 'a'.repeat(40) },
    { role: 'assistant', text: 'b'.repeat(40) },
    { role: 'user', text: 'c'.repeat(20) },
    { role: 'assistant', text: 'd'.repeat(20) },
  ], 40, 120);
  assert.equal(capped.length, 2);
  assert.equal(capped[0].text, 'c'.repeat(20));
});

test('child mode helpers, sessionProgress, share helpers, and thinkingLabel cover exact branches', () => {
  const fromGame = enterChildMode('dinosaurs', '  Roll the ball  ');
  assert.equal(fromGame.on, true);
  assert.equal(fromGame.story, 'Roll the ball');

  const off = exitChildMode(fromGame);
  assert.deepEqual(off, { ...fromGame, on: false, story: '' });
  assert.equal(childTap(off, 'Again please!', 'dinosaurs'), off);

  let c = enterChildMode('dinosaurs');
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    c = childTap(c, 'Again!', 'dinosaurs');
    seen.add(c.story);
  }
  assert.equal(seen.size, 4);
  const fifth = childTap(c, 'Again!', 'dinosaurs');
  assert.equal(fifth.againVariant, 5);
  assert.equal(fifth.story, 'Again! “Look! Your turn. … What happens next?”');

  const done = childTap(fifth, 'All done.', 'dinosaurs');
  assert.equal(done.story, 'All done. Bye-bye! 👋');

  assert.equal(sessionProgress(-1), 'Session: first game ready. Play, then tap what happened — or type anything.');
  assert.equal(sessionProgress(0), 'Session: first game ready. Play, then tap what happened — or type anything.');
  assert.equal(sessionProgress(1), 'Session: 1 turn played · next game is ready below.');
  assert.equal(sessionProgress(3), 'Session: 3 turns played · next game is ready below.');

  assert.equal(shareBaseUrl('web', 'https://preview.example.com'), 'https://preview.example.com/');
  assert.equal(shareBaseUrl('web', 'https://preview.example.com/'), 'https://preview.example.com/');
  assert.equal(shareBaseUrl('web', ''), LIVE_BASE_URL);
  assert.equal(shareBaseUrl('ios', 'https://preview.example.com'), LIVE_BASE_URL);

  const msgUnknown = shareMessage({ ...DEFAULT_SESSION, ageKnown: false }, LIVE_BASE_URL);
  assert.equal(msgUnknown.text, 'Play a quick game together. No install, just tap:');
  assert.equal(msgUnknown.url, LIVE_BASE_URL);

  assert.equal(thinkingLabel(899), 'Thinking…');
  assert.equal(thinkingLabel(900), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2499), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2500), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(5999), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(6000), 'Still working — you can keep playing, or tap Stop.');
});

test('retainConversationTitles and saveNativeConversation preserve matching titles and skip redundant writes', () => {
  const prev = [
    { role: 'user', text: 'trains' },
    { role: 'assistant', text: 'Roll a train back and forth.', gameTitle: 'Train Roll' },
  ];
  const incoming = [
    { role: 'user', text: 'trains' },
    { role: 'assistant', text: 'Roll a train back and forth.' },
    { role: 'assistant', text: 'Different text' },
  ];
  const retained = retainConversationTitles(prev, incoming);
  assert.equal(retained[1].gameTitle, 'Train Roll');
  assert.equal('gameTitle' in retained[2], false);

  // Explicit new gameTitle is not overwritten
  const override = retainConversationTitles(prev, [
    { role: 'user', text: 'trains' },
    { role: 'assistant', text: 'Roll a train back and forth.', gameTitle: 'New Title' },
  ]);
  assert.equal(override[1].gameTitle, 'New Title');

  // Redundant write skipped when serialized bounded payload is unchanged
  let writeCount = 0;
  const kv = {
    getItem: () => null,
    setItem: () => { writeCount++; },
    removeItem: () => {},
  };
  const next = saveNativeConversation(kv, prev, prev.map(({ role, text }) => ({ role, text })));
  assert.equal(next[1].gameTitle, 'Train Roll');
  assert.equal(writeCount, 0);

  // Throwing setItem does not crash saveNativeConversation
  assert.doesNotThrow(() => saveNativeConversation(throwingKV(), prev, [
    ...prev,
    { role: 'user', text: 'more' },
  ]));
});
