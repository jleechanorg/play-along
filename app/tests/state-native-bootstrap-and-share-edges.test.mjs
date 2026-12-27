import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONVERSATION_KEY,
  DEFAULT_SESSION,
  GUEST_KEY,
  LIVE_BASE_URL,
  NATIVE_RESET_KEY,
  SESSION_KEY,
  childTap,
  createResilientStore,
  enterChildMode,
  exitChildMode,
  hydrateNativeSession,
  parseShareLink,
  retainConversationTitles,
  saveNativeConversation,
  sessionProgress,
  shareBaseUrl,
  shareMessage,
  sharePlayLink,
  thinkingLabel,
} from '../src/state.ts';

const asyncMem = (seed = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: async (k) => (map.has(k) ? map.get(k) : null),
    setItem: async (k, v) => { map.set(k, v); },
    removeItem: async (k) => { map.delete(k); },
  };
};

const syncMem = (seed = {}) => {
  const map = new Map(Object.entries(seed));
  const writes = [];
  return {
    map,
    writes,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { writes.push([k, v]); map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
};

const makeGuest = () => 'expo-guest-123456';

test('hydrateNativeSession returns null when store cannot hydrate from backend', async () => {
  const nullStore = createResilientStore(null);
  assert.equal(await hydrateNativeSession(nullStore, makeGuest), null);

  const failingBackend = {
    getItem: async () => { throw new Error('disk offline'); },
    setItem: async () => { throw new Error('disk offline'); },
    removeItem: async () => { throw new Error('disk offline'); },
  };
  assert.equal(await hydrateNativeSession(createResilientStore(failingBackend), makeGuest), null);
});

test('hydrateNativeSession boots defaults on empty backend and trims restored rows', async () => {
  const emptyBackend = asyncMem();
  const emptyRes = await hydrateNativeSession(createResilientStore(emptyBackend), makeGuest);
  assert.deepEqual(emptyRes, {
    guestId: makeGuest(),
    session: DEFAULT_SESSION,
    conversation: [],
  });

  const seededBackend = asyncMem({
    [GUEST_KEY]: 'valid-guest-000001',
    [SESSION_KEY]: JSON.stringify({ ageMonths: 28, track: 'memory', rung: 3, interest: 'trucks', ageKnown: true }),
    [CONVERSATION_KEY]: JSON.stringify([
      { role: 'user', text: '  hello there  ' },
      { role: 'assistant', text: '  try racing trucks  ', gameTitle: '  Truck Ramp  ' },
    ]),
  });
  const res = await hydrateNativeSession(createResilientStore(seededBackend), makeGuest);
  assert.equal(res.guestId, 'valid-guest-000001');
  assert.equal(res.session.ageMonths, 28);
  assert.equal(res.session.track, 'memory');
  assert.equal(res.session.rung, 3);
  assert.equal(res.session.interest, 'trucks');
  assert.equal(res.session.ageKnown, true);
  assert.deepEqual(res.conversation, [
    { role: 'user', text: 'hello there' },
    { role: 'assistant', text: 'try racing trucks', gameTitle: 'Truck Ramp' },
  ]);
});

test('hydrateNativeSession rejects malformed stored JSON without overwriting originals', async () => {
  const cases = [
    { [CONVERSATION_KEY]: '{not-json' },
    { [CONVERSATION_KEY]: JSON.stringify({ role: 'user', text: 'hi' }) },
    { [SESSION_KEY]: '{not-json' },
    { [SESSION_KEY]: '[]' },
    { [SESSION_KEY]: 'null' },
    { [SESSION_KEY]: '"str"' },
  ];
  for (const seed of cases) {
    const backend = asyncMem(seed);
    const snapshot = new Map(backend.map);
    const res = await hydrateNativeSession(createResilientStore(backend), makeGuest);
    assert.equal(res, null);
    assert.deepEqual(backend.map, snapshot);
  }
});

test('hydrateNativeSession enforces NATIVE_RESET_KEY marker validation and clears on valid reset', async () => {
  const guest = 'valid-guest-000002';
  const badGuest = asyncMem({
    [NATIVE_RESET_KEY]: JSON.stringify({ guestId: 'bad!' }),
    [GUEST_KEY]: 'bad!',
  });
  assert.equal(await hydrateNativeSession(createResilientStore(badGuest), makeGuest), null);

  const wrongMarker = asyncMem({
    [NATIVE_RESET_KEY]: JSON.stringify({ guestId: 'other-guest-000003' }),
    [GUEST_KEY]: guest,
  });
  assert.equal(await hydrateNativeSession(createResilientStore(wrongMarker), makeGuest), null);

  const validReset = asyncMem({
    [NATIVE_RESET_KEY]: JSON.stringify({ guestId: guest }),
    [GUEST_KEY]: guest,
    [SESSION_KEY]: JSON.stringify({ ageMonths: 30, track: 'memory', rung: 4, interest: 'blocks', ageKnown: true }),
    [CONVERSATION_KEY]: JSON.stringify([{ role: 'user', text: 'old turn' }]),
  });
  const res = await hydrateNativeSession(createResilientStore(validReset), makeGuest);
  assert.deepEqual(res, {
    guestId: guest,
    session: DEFAULT_SESSION,
    conversation: [],
  });
  assert.equal(validReset.map.get(NATIVE_RESET_KEY), undefined);
  assert.equal(validReset.map.get(SESSION_KEY), undefined);
  assert.equal(validReset.map.get(CONVERSATION_KEY), undefined);
});

test('hydrateNativeSession returns null when resetProgress or ensureGuest fails', async () => {
  const guest = 'valid-guest-000004';
  const resetFailStore = {
    hydrate: async () => 'backend',
    ensureGuest: async () => guest,
    resetProgress: async () => false,
    kind: () => 'backend',
    getItem: (k) => (k === NATIVE_RESET_KEY ? JSON.stringify({ guestId: guest }) : k === GUEST_KEY ? guest : null),
    setItem: () => {},
    removeItem: () => {},
  };
  assert.equal(await hydrateNativeSession(resetFailStore, makeGuest), null);

  const guestFailStore = {
    hydrate: async () => 'backend',
    ensureGuest: async () => null,
    resetProgress: async () => true,
    kind: () => 'backend',
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  assert.equal(await hydrateNativeSession(guestFailStore, makeGuest), null);
});

test('retainConversationTitles preserves title only for exact matching index, role, and text', () => {
  const prev = [
    { role: 'user', text: 'play blocks' },
    { role: 'assistant', text: 'stack them high', gameTitle: 'Block Tower' },
    { role: 'assistant', text: 'second reply', gameTitle: 'Old Title' },
  ];
  const next = [
    { role: 'user', text: 'play blocks' },
    { role: 'assistant', text: 'stack them high' },
    { role: 'assistant', text: 'different reply' },
    { role: 'assistant', text: 'kept title', gameTitle: 'New Title' },
  ];
  assert.deepEqual(retainConversationTitles(prev, next), [
    { role: 'user', text: 'play blocks' },
    { role: 'assistant', text: 'stack them high', gameTitle: 'Block Tower' },
    { role: 'assistant', text: 'different reply' },
    { role: 'assistant', text: 'kept title', gameTitle: 'New Title' },
  ]);
});

test('saveNativeConversation skips unchanged writes, persists changes, and swallows setItem errors', () => {
  const prev = [{ role: 'assistant', text: 'stack them high', gameTitle: 'Block Tower' }];
  const sameStore = syncMem();
  const kept = saveNativeConversation(sameStore, prev, [{ role: 'assistant', text: 'stack them high' }]);
  assert.deepEqual(kept, prev);
  assert.equal(sameStore.writes.length, 0);

  const changedStore = syncMem();
  const next = saveNativeConversation(changedStore, prev, [
    { role: 'assistant', text: 'stack them high' },
    { role: 'user', text: 'again!' },
  ]);
  assert.equal(changedStore.writes.length, 1);
  assert.equal(changedStore.writes[0][0], CONVERSATION_KEY);
  assert.deepEqual(JSON.parse(changedStore.writes[0][1]), next);

  const throwingStore = {
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded'); },
    removeItem: () => {},
  };
  assert.doesNotThrow(() => {
    saveNativeConversation(throwingStore, [], [{ role: 'user', text: 'hello' }]);
  });
});

test('shareBaseUrl, sharePlayLink, and shareMessage handle unknown age and platform origins', () => {
  assert.equal(shareBaseUrl('web', 'https://app.example.test'), 'https://app.example.test/');
  assert.equal(shareBaseUrl('web', 'https://app.example.test/'), 'https://app.example.test/');
  assert.equal(shareBaseUrl('web'), LIVE_BASE_URL);
  assert.equal(shareBaseUrl('ios', 'https://ignored.test'), LIVE_BASE_URL);

  const unknownAge = { ageMonths: 24, track: 'communication', rung: 2, interest: 'blocks', ageKnown: false };
  assert.equal(sharePlayLink(unknownAge, 'https://app.example.test/'), 'https://app.example.test/');
  assert.deepEqual(shareMessage(unknownAge, 'https://app.example.test/'), {
    title: 'PlayAlong',
    text: 'Play a quick game together. No install, just tap:',
    url: 'https://app.example.test/',
  });

  const knownAgeBlankInterest = { ageMonths: 20, track: 'memory', rung: 2, interest: '   ', ageKnown: true };
  assert.equal(
    sharePlayLink(knownAgeBlankInterest, 'https://app.example.test/'),
    'https://app.example.test/?play=1&age=20&interest=playing%20together'
  );
  assert.match(shareMessage(knownAgeBlankInterest, 'https://app.example.test/').text, /20 months, into playing together/);
});

test('parseShareLink clamps deliberate ages, rejects invalid queries, and sanitizes interest', () => {
  const base = { ageMonths: 24, track: 'communication', rung: 2, interest: 'blocks', ageKnown: false };
  assert.equal(parseShareLink('?play=0&age=24', base), null);
  assert.equal(parseShareLink('?play=1&age=5', base), null);
  assert.equal(parseShareLink('?play=1&age=49', base), null);
  assert.equal(parseShareLink('?play=1&age=24.5', base), null);

  const clamped = parseShareLink('?play=1&age=44&interest=%20%3Cb%3E%22trains%22%3C%2Fb%3E%20', base);
  assert.equal(clamped.ageMonths, 36);
  assert.equal(clamped.ageKnown, true);
  assert.equal(clamped.interest, 'btrains/b');

  const fallbackInterest = parseShareLink('?play=1&age=18&interest=%3C%3E%22%27', base);
  assert.equal(fallbackInterest.interest, 'a favorite toy');

  const longInterest = parseShareLink(`?play=1&age=18&interest=${'a'.repeat(150)}`, base);
  assert.equal(longInterest.interest.length, 120);
});

test('child mode transitions, sessionProgress, and thinkingLabel respect boundaries', () => {
  const fallbackStart = enterChildMode('blocks', '   ');
  assert.equal(fallbackStart.on, true);
  assert.ok(fallbackStart.story.length > 10);

  const off = exitChildMode(fallbackStart);
  assert.equal(off.on, false);
  assert.equal(off.story, '');
  assert.strictEqual(childTap(off, 'Again again please!', 'blocks'), off);

  let c = enterChildMode('blocks', 'Tower Time');
  assert.equal(c.story, 'Tower Time');
  const seenAgain = [];
  for (let i = 0; i < 5; i++) {
    c = childTap(c, 'Again again please!', 'blocks');
    seenAgain.push(c.story);
  }
  assert.equal(seenAgain.length, 5);
  assert.equal(new Set(seenAgain.slice(0, 4)).size, 4);
  assert.equal(seenAgain[4], seenAgain[0]);

  assert.match(sessionProgress(-1), /first game ready/);
  assert.match(sessionProgress(0), /first game ready/);
  assert.match(sessionProgress(1), /1 turn played/);
  assert.match(sessionProgress(3), /3 turns played/);

  assert.equal(thinkingLabel(899), 'Thinking…');
  assert.equal(thinkingLabel(900), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2499), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2500), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(5999), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(6000), 'Still working — you can keep playing, or tap Stop.');
});
