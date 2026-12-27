import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONVERSATION_KEY,
  DEFAULT_SESSION,
  GUEST_KEY,
  NATIVE_RESET_KEY,
  SESSION_KEY,
  boundConversation,
  childTap,
  createResilientStore,
  enterChildMode,
  exitChildMode,
  hydrateNativeSession,
  loadGuestId,
  loadSession,
  parseShareLink,
  resetAll,
  resetTap,
  sanitizeSession,
  saveNativeConversation,
  saveSession,
  sessionProgress,
  shareMessage,
  sharePlayLink,
  thinkingLabel,
  validDeliberateAge,
  validGuestId,
} from '../src/state.ts';

function makeMemoryKV(initial = {}) {
  const map = new Map(Object.entries(initial));
  let setCalls = 0;
  return {
    map,
    get setCalls() { return setCalls; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { setCalls += 1; map.set(k, v); },
    removeItem(k) { map.delete(k); },
  };
}

function makeAsyncKV(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    async getItem(k) { return map.has(k) ? map.get(k) : null; },
    async setItem(k, v) { map.set(k, v); },
    async removeItem(k) { map.delete(k); },
  };
}

test('validDeliberateAge enforces integer bounds 6..48', () => {
  for (const ok of [6, 12, 24, 36, 48]) {
    assert.equal(validDeliberateAge(ok), true, `expected ${ok} valid`);
  }
  for (const bad of [5, 49, 0, -12, 24.5, NaN, Infinity, '24', null, undefined]) {
    assert.equal(validDeliberateAge(bad), false, `expected ${String(bad)} invalid`);
  }
});

test('validGuestId and loadGuestId sanitize and fallback gracefully', () => {
  assert.equal(validGuestId('a'.repeat(15)), false);
  assert.equal(validGuestId('a'.repeat(16)), true);
  assert.equal(validGuestId('A_b-c9'.padEnd(64, 'x')), true);
  assert.equal(validGuestId('a'.repeat(65)), false);
  assert.equal(validGuestId('bad space id 12345'), false);

  const store = makeMemoryKV({ [GUEST_KEY]: 'too-short' });
  const minted = loadGuestId(store, () => 'ab!@#cd$%');
  assert.equal(minted, 'abcd'.padEnd(16, '0'));
  assert.equal(validGuestId(minted), true);
  assert.equal(store.getItem(GUEST_KEY), minted);

  // Subsequent call keeps the valid persisted guest id.
  assert.equal(loadGuestId(store, () => 'should-not-be-used-1234'), minted);

  // Throwing store degrades to session-only guest id.
  const broken = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
  };
  assert.equal(loadGuestId(broken, () => 'x'.repeat(20)), 'x'.repeat(20));
});

test('sanitizeSession clamps age/rung/ageAsks, strips control chars, and dedupes receipts', () => {
  const receipts = [
    ...Array.from({ length: 45 }, (_, i) => `r_${i}`),
    'r_44',
    'bad id with spaces',
  ];
  const s = sanitizeSession({
    ageMonths: 48,
    track: 'not_a_track',
    rung: 99,
    interest: 'trains\u0000\u0007  ',
    materials: '\u001fcups',
    note: '  quiet\nplay  ',
    ageAsks: 15,
    constraints: 'no\tnoise',
    outcomeReceiptIds: receipts,
  });
  assert.equal(s.ageMonths, 36);
  assert.equal(s.track, DEFAULT_SESSION.track);
  assert.equal(s.rung, 6);
  assert.equal(s.interest, 'trains');
  assert.equal(s.materials, 'cups');
  assert.equal(s.note, 'quiet play');
  assert.equal(s.ageAsks, 9);
  assert.equal(s.constraints, 'no noise');
  assert.equal(s.outcomeReceiptIds?.includes('bad id with spaces'), false);
  assert.equal(s.outcomeReceiptIds?.includes('r_6'), false);
  assert.equal(s.outcomeReceiptIds?.includes('r_7'), true);
  assert.equal(s.outcomeReceiptIds?.includes('r_44'), true);
  assert.equal(s.outcomeReceiptIds?.length, 38);

  // Out-of-range integer age clamps to 6 while forcing ageKnown=false and dropping ageAsks.
  const lowAge = sanitizeSession({ ageMonths: 3, ageKnown: true, ageAsks: 4, rung: null });
  assert.equal(lowAge.ageMonths, 6);
  assert.equal(lowAge.ageKnown, false);
  assert.equal('ageAsks' in lowAge, false);
  assert.equal(lowAge.rung, DEFAULT_SESSION.rung);

  // Non-integer age falls back to DEFAULT_SESSION.ageMonths and forces ageKnown=false.
  const floatAge = sanitizeSession({ ageMonths: 18.5, ageKnown: true, ageAsks: 2 });
  assert.equal(floatAge.ageMonths, DEFAULT_SESSION.ageMonths);
  assert.equal(floatAge.ageKnown, false);
  assert.equal('ageAsks' in floatAge, false);
});

test('loadSession/saveSession handle corrupt JSON and resetAll preserves guest id', () => {
  const kv = makeMemoryKV({
    [GUEST_KEY]: 'guest_id_1234567890',
    [SESSION_KEY]: '{not valid json',
    [CONVERSATION_KEY]: '[{"role":"user","text":"hi"}]',
  });
  assert.deepEqual(loadSession(kv), DEFAULT_SESSION);

  saveSession(kv, { ...DEFAULT_SESSION, ageMonths: 18, ageKnown: true, interest: 'blocks' });
  assert.equal(loadSession(kv).ageMonths, 18);

  const reset = resetAll(kv);
  assert.deepEqual(reset, DEFAULT_SESSION);
  assert.equal(kv.getItem(SESSION_KEY), null);
  assert.equal(kv.getItem(CONVERSATION_KEY), null);
  assert.equal(kv.getItem(GUEST_KEY), 'guest_id_1234567890');
});

test('resetTap respects inclusive 5000ms confirmation window and re-arms when stale', () => {
  const first = resetTap(null, 1000);
  assert.deepEqual(first, { armedAt: 1000, confirmed: false });

  // Exactly at 5000ms confirms and clears arm.
  const atBoundary = resetTap(first.armedAt, 6000);
  assert.deepEqual(atBoundary, { armedAt: null, confirmed: true });

  // Past 5000ms re-arms instead of confirming.
  const stale = resetTap(first.armedAt, 6001);
  assert.deepEqual(stale, { armedAt: 6001, confirmed: false });
});

test('parseShareLink, sharePlayLink, and shareMessage sanitize params and respect ageKnown', () => {
  assert.equal(parseShareLink('?play=0&age=24', DEFAULT_SESSION), null);
  assert.equal(parseShareLink('?play=1&age=4', DEFAULT_SESSION), null);
  assert.equal(parseShareLink('?play=1&age=abc', DEFAULT_SESSION), null);

  const parsed = parseShareLink('?play=1&age=42&interest=%3Cb%3Etrucks%3C%2Fb%3E', DEFAULT_SESSION);
  assert.ok(parsed);
  assert.equal(parsed.ageMonths, 36);
  assert.equal(parsed.interest, 'btrucks/b');
  assert.equal(parsed.ageKnown, true);

  const blankInterest = parseShareLink('?play=1&age=18&interest=%22%27%3C%3E', DEFAULT_SESSION);
  assert.equal(blankInterest?.interest, 'a favorite toy');

  const base = 'https://example.test/';
  assert.equal(sharePlayLink(DEFAULT_SESSION, base), base);
  assert.equal(
    sharePlayLink({ ...DEFAULT_SESSION, ageMonths: 20, interest: 'red cars', ageKnown: true }, base),
    `${base}?play=1&age=20&interest=red%20cars`,
  );

  const unknownMsg = shareMessage(DEFAULT_SESSION, base);
  assert.equal(unknownMsg.title, 'PlayAlong');
  assert.equal(unknownMsg.url, base);
  assert.match(unknownMsg.text, /No install, just tap:/);

  const knownMsg = shareMessage({ ...DEFAULT_SESSION, ageMonths: 20, interest: 'drums', ageKnown: true }, base);
  assert.match(knownMsg.text, /20 months, into drums/);
  assert.equal(knownMsg.url, `${base}?play=1&age=20&interest=drums`);
});

test('boundConversation drops blank rows, local-only turns, and trims over byte cap', () => {
  const rows = [
    { role: 'user', text: '   ' },
    { role: 'user', text: 'Let us roll a ball.' },
    { role: 'assistant', text: 'Roll it back and forth!', gameTitle: '  Roll\u0000Ball  ' },
    { role: 'user', text: 'My child swallowed a battery' },
    { role: 'assistant', text: 'Call Poison Control immediately.' },
    { role: 'user', text: 'Normal turn after' },
    { role: 'assistant', text: 'Great, let us stack two cups.' },
  ];
  const bounded = boundConversation(rows);
  assert.equal(bounded.length, 4);
  assert.equal(bounded[1].gameTitle, 'Roll Ball');
  assert.equal(bounded.some(r => /battery/i.test(r.text)), false);

  const bigRows = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: 'z'.repeat(1000),
  }));
  const trimmed = boundConversation(bigRows, 40, 2500);
  assert.ok(trimmed.length > 0 && trimmed.length < bigRows.length);
  assert.ok(JSON.stringify(trimmed).length <= 2500);
});

test('child mode rotates Again prompts, handles All done, and ignores taps when off', () => {
  const off = exitChildMode(enterChildMode('trains', 'Choo Choo'));
  assert.equal(off.on, false);
  assert.equal(off.story, '');
  assert.equal(childTap(off, 'Again again please!', 'trains'), off);

  let c = enterChildMode('trains', '  Tower Build  ');
  assert.equal(c.on, true);
  assert.equal(c.story, 'Tower Build');

  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    c = childTap(c, 'Again again please!', 'trains');
    seen.add(c.story);
  }
  assert.equal(seen.size, 4);
  assert.equal(c.againVariant, 4);

  const wrapped = childTap(c, 'Again again please!', 'trains');
  assert.equal(wrapped.againVariant, 5);
  assert.equal(wrapped.story, 'Again! “Look! Your turn. … What happens next?”');

  const done = childTap(wrapped, 'All done. Stop please.', 'trains');
  assert.equal(done.story, 'All done. Bye-bye! 👋');
});

test('createResilientStore and hydrateNativeSession handle bad reads, corrupt guests, and interrupted resets', async () => {
  // Non-string read from backend fails hydrate and keeps store in memory mode.
  const badReadStore = createResilientStore({
    async getItem() { return 123; },
    async setItem() {},
    async removeItem() {},
  });
  assert.equal(await hydrateNativeSession(badReadStore, () => 'g'.repeat(20)), null);
  assert.equal(badReadStore.kind(), 'memory');

  // Unreadable/invalid existing guest id is preserved rather than replaced.
  const badGuest = makeAsyncKV({ [GUEST_KEY]: 'short' });
  const badGuestStore = createResilientStore(badGuest);
  assert.equal(await hydrateNativeSession(badGuestStore, () => 'n'.repeat(20)), null);
  assert.equal(badGuest.map.get(GUEST_KEY), 'short');

  // Malformed session array returns null without overwriting original value.
  const badSession = makeAsyncKV({
    [GUEST_KEY]: 'valid_guest_id_123456',
    [SESSION_KEY]: '[1,2,3]',
  });
  assert.equal(await hydrateNativeSession(createResilientStore(badSession), () => 'x'.repeat(20)), null);
  assert.equal(badSession.map.get(SESSION_KEY), '[1,2,3]');

  // Matching interrupted reset marker completes cleanly during hydrate.
  const guestId = 'valid_guest_id_123456';
  const interrupted = makeAsyncKV({
    [GUEST_KEY]: guestId,
    [SESSION_KEY]: JSON.stringify({ ageMonths: 22, ageKnown: true }),
    [CONVERSATION_KEY]: JSON.stringify([{ role: 'user', text: 'hi' }]),
    [NATIVE_RESET_KEY]: JSON.stringify({ guestId }),
  });
  const boot = await hydrateNativeSession(createResilientStore(interrupted), () => 'unused_1234567890');
  assert.ok(boot);
  assert.equal(boot.guestId, guestId);
  assert.deepEqual(boot.session, DEFAULT_SESSION);
  assert.deepEqual(boot.conversation, []);
  assert.equal(interrupted.map.has(NATIVE_RESET_KEY), false);

  // Mismatched reset marker refuses hydrate.
  const mismatched = makeAsyncKV({
    [GUEST_KEY]: guestId,
    [NATIVE_RESET_KEY]: JSON.stringify({ guestId: 'different_guest_123456' }),
  });
  assert.equal(await hydrateNativeSession(createResilientStore(mismatched), () => 'unused_1234567890'), null);
});

test('saveNativeConversation skips unchanged payload and swallows storage errors', () => {
  const prev = [{ role: 'assistant', text: 'Stack two cups', gameTitle: 'Cup Tower' }];
  const kv = makeMemoryKV();
  const retained = saveNativeConversation(kv, prev, [{ role: 'assistant', text: 'Stack two cups' }]);
  assert.equal(retained[0].gameTitle, 'Cup Tower');
  assert.equal(kv.setCalls, 0);

  const throwing = {
    getItem() { return null; },
    setItem() { throw new Error('quota exceeded'); },
    removeItem() {},
  };
  const next = saveNativeConversation(throwing, prev, [
    ...prev,
    { role: 'user', text: 'We did it!' },
  ]);
  assert.equal(next.length, 2);
});

test('sessionProgress and thinkingLabel hit exact threshold boundaries', () => {
  assert.match(sessionProgress(-1), /first game ready/);
  assert.match(sessionProgress(0), /first game ready/);
  assert.match(sessionProgress(1), /1 turn played/);
  assert.match(sessionProgress(3), /3 turns played/);

  assert.equal(thinkingLabel(0), 'Thinking…');
  assert.equal(thinkingLabel(899), 'Thinking…');
  assert.equal(thinkingLabel(900), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2499), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2500), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(5999), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(6000), 'Still working — you can keep playing, or tap Stop.');
});
