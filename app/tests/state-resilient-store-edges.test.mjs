import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONVERSATION_KEY,
  DEFAULT_SESSION,
  GUEST_KEY,
  NATIVE_RESET_KEY,
  SESSION_KEY,
  createResilientStore,
  hydrateNativeSession,
  retainConversationTitles,
  saveNativeConversation,
} from '../src/state.ts';

function memoryBackend(initial = {}) {
  const disk = new Map(Object.entries(initial));
  const ops = [];
  return {
    disk,
    ops,
    async getItem(k) {
      return disk.has(k) ? disk.get(k) : null;
    },
    async setItem(k, v) {
      ops.push(['set', k, v]);
      disk.set(k, v);
    },
    async removeItem(k) {
      ops.push(['remove', k]);
      disk.delete(k);
    },
  };
}

const VALID_GUEST = 'expo-guest_0123456789';
const OTHER_GUEST = 'expo-other_9876543210';
const resetMarkerFor = (guestId) => JSON.stringify({ guestId });

test('hydrate rejects non-string backend reads without partial cache commit', async () => {
  const backend = {
    async getItem(k) {
      if (k === GUEST_KEY) return VALID_GUEST;
      if (k === SESSION_KEY) return 42;
      return null;
    },
    async setItem() {},
    async removeItem() {},
  };
  const store = createResilientStore(backend);
  assert.equal(await store.hydrate(), 'memory');
  assert.equal(store.kind(), 'memory');
  assert.equal(store.getItem(GUEST_KEY), null);
  assert.equal(store.getItem(SESSION_KEY), null);
});

test('hydrate accepts custom keys subset and updates only those entries', async () => {
  const backend = memoryBackend({ [GUEST_KEY]: VALID_GUEST, [SESSION_KEY]: '{"ageMonths":30}' });
  const store = createResilientStore(backend);
  assert.equal(await store.hydrate([GUEST_KEY]), 'backend');
  assert.equal(store.kind(), 'backend');
  assert.equal(store.getItem(GUEST_KEY), VALID_GUEST);
  assert.equal(store.getItem(SESSION_KEY), null);
});

test('ensureGuest refuses null backend, unhydrated store, and invalid existing guestId', async () => {
  let minted = 0;
  const makeId = () => {
    minted++;
    return VALID_GUEST;
  };

  assert.equal(await createResilientStore(null).ensureGuest(makeId), null);

  const backend = memoryBackend({ [GUEST_KEY]: 'too-short' });
  const store = createResilientStore(backend);
  assert.equal(await store.ensureGuest(makeId), null);
  assert.equal(minted, 0);

  assert.equal(await store.hydrate(), 'backend');
  assert.equal(await store.ensureGuest(makeId), null);
  assert.equal(minted, 0);
  assert.equal(backend.disk.get(GUEST_KEY), 'too-short');
});

test('ensureGuest degrades to memory when initial guest write fails', async () => {
  const backend = memoryBackend();
  backend.setItem = async () => {
    throw new Error('quota exceeded');
  };
  const store = createResilientStore(backend);
  assert.equal(await store.hydrate(), 'backend');
  assert.equal(await store.ensureGuest(() => VALID_GUEST), null);
  assert.equal(store.kind(), 'memory');
  assert.equal(store.getItem(GUEST_KEY), null);
});

test('resetProgress returns false for null backend, unhydrated store, or invalid guest', async () => {
  assert.equal(await createResilientStore(null).resetProgress(), false);

  const unhydrated = createResilientStore(memoryBackend({ [GUEST_KEY]: VALID_GUEST }));
  assert.equal(await unhydrated.resetProgress(), false);

  const badGuest = createResilientStore(memoryBackend({ [GUEST_KEY]: 'bad' }));
  assert.equal(await badGuest.hydrate(), 'backend');
  assert.equal(await badGuest.resetProgress(), false);
});

test('resetProgress refuses mismatched reset marker or concurrently changed guest', async () => {
  const mismatch = memoryBackend({
    [GUEST_KEY]: VALID_GUEST,
    [NATIVE_RESET_KEY]: resetMarkerFor(OTHER_GUEST),
    [SESSION_KEY]: JSON.stringify({ ageMonths: 24, track: 'memory', rung: 2 }),
  });
  const s1 = createResilientStore(mismatch);
  assert.equal(await s1.hydrate(), 'backend');
  assert.equal(s1.kind(), 'memory');
  assert.equal(await s1.resetProgress(), false);
  assert.equal(mismatch.disk.get(SESSION_KEY) !== undefined, true);

  const changed = memoryBackend({
    [GUEST_KEY]: VALID_GUEST,
    [SESSION_KEY]: JSON.stringify({ ageMonths: 24, track: 'memory', rung: 2 }),
  });
  const s2 = createResilientStore(changed);
  assert.equal(await s2.hydrate(), 'backend');
  changed.disk.set(GUEST_KEY, OTHER_GUEST);
  assert.equal(await s2.resetProgress(), false);
  assert.equal(changed.disk.has(NATIVE_RESET_KEY), false);
});

test('resetProgress fails closed if session removal is not reflected on read-back', async () => {
  const backend = memoryBackend({
    [GUEST_KEY]: VALID_GUEST,
    [SESSION_KEY]: JSON.stringify({ ageMonths: 20, track: 'communication', rung: 2 }),
    [CONVERSATION_KEY]: '[]',
  });
  const origRemove = backend.removeItem.bind(backend);
  backend.removeItem = async (k) => {
    if (k === SESSION_KEY) return; // simulate silently ignored remove
    await origRemove(k);
  };
  const store = createResilientStore(backend);
  assert.equal(await store.hydrate(), 'backend');
  assert.equal(await store.resetProgress(), false);
  assert.equal(store.kind(), 'memory');
  assert.equal(backend.disk.get(NATIVE_RESET_KEY), resetMarkerFor(VALID_GUEST));
  assert.equal(backend.disk.get(GUEST_KEY), VALID_GUEST);

  // Writes and removes are ignored while resetIncomplete remains true
  store.setItem(SESSION_KEY, '{"ageMonths":99}');
  store.removeItem(GUEST_KEY);
  assert.equal(store.getItem(GUEST_KEY), VALID_GUEST);
});

test('async setItem failure degrades store kind without throwing synchronously', async () => {
  const backend = memoryBackend({ [GUEST_KEY]: VALID_GUEST });
  backend.setItem = async () => {
    throw new Error('disk full');
  };
  const store = createResilientStore(backend);
  assert.equal(await store.hydrate(), 'backend');
  assert.equal(store.kind(), 'backend');

  assert.doesNotThrow(() => store.setItem(SESSION_KEY, '{"ageMonths":24}'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(store.kind(), 'memory');
  assert.equal(store.getItem(SESSION_KEY), '{"ageMonths":24}');
});

test('hydrateNativeSession returns DEFAULT_SESSION copy when session and conversation are absent', async () => {
  const backend = memoryBackend();
  const store = createResilientStore(backend);
  const boot = await hydrateNativeSession(store, () => VALID_GUEST);
  assert.ok(boot);
  assert.equal(boot.guestId, VALID_GUEST);
  assert.deepEqual(boot.session, DEFAULT_SESSION);
  assert.notEqual(boot.session, DEFAULT_SESSION);
  assert.deepEqual(boot.conversation, []);
});

test('hydrateNativeSession rejects non-array conversation, invalid session shapes, and mismatched reset markers', async () => {
  const nonArrayConv = createResilientStore(memoryBackend({
    [GUEST_KEY]: VALID_GUEST,
    [CONVERSATION_KEY]: '{"not":"an array"}',
  }));
  assert.equal(await hydrateNativeSession(nonArrayConv, () => VALID_GUEST), null);

  const arraySession = createResilientStore(memoryBackend({
    [GUEST_KEY]: VALID_GUEST,
    [SESSION_KEY]: '[]',
  }));
  assert.equal(await hydrateNativeSession(arraySession, () => VALID_GUEST), null);

  const malformedSession = createResilientStore(memoryBackend({
    [GUEST_KEY]: VALID_GUEST,
    [SESSION_KEY]: '{broken-json',
  }));
  assert.equal(await hydrateNativeSession(malformedSession, () => VALID_GUEST), null);

  const badMarker = createResilientStore(memoryBackend({
    [GUEST_KEY]: VALID_GUEST,
    [NATIVE_RESET_KEY]: resetMarkerFor(OTHER_GUEST),
  }));
  assert.equal(await hydrateNativeSession(badMarker, () => VALID_GUEST), null);
});

test('retainConversationTitles and saveNativeConversation preserve matching titles and skip no-op writes', async () => {
  const prev = [
    { role: 'user', text: 'We have blocks.' },
    { role: 'assistant', text: 'Try stacking two.', gameTitle: 'Block Tower' },
  ];
  const sameTextNoTitle = [
    { role: 'user', text: 'We have blocks.' },
    { role: 'assistant', text: 'Try stacking two.' },
  ];
  const changedTextNoTitle = [
    { role: 'user', text: 'We have blocks.' },
    { role: 'assistant', text: 'Different reply.' },
  ];

  assert.deepEqual(retainConversationTitles(prev, sameTextNoTitle), prev);
  assert.equal(retainConversationTitles(prev, changedTextNoTitle)[1].gameTitle, undefined);

  const backend = memoryBackend({ [GUEST_KEY]: VALID_GUEST });
  const store = createResilientStore(backend);
  await store.hydrate();

  const kept = saveNativeConversation(store, prev, sameTextNoTitle);
  assert.deepEqual(kept, prev);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(backend.ops, []);

  const swallowed = saveNativeConversation({
    getItem: () => null,
    removeItem: () => {},
    setItem: () => { throw new Error('storage disabled'); },
  }, prev, changedTextNoTitle);
  assert.deepEqual(swallowed, changedTextNoTitle);
});
