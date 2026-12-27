import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHILD_TAPS,
  CONVERSATION_KEY,
  DEFAULT_SESSION,
  GUEST_KEY,
  SESSION_KEY,
  boundConversation,
  childTap,
  enterChildMode,
  exitChildMode,
  resetAll,
  resetTap,
  sessionProgress,
  thinkingLabel,
} from '../src/state.ts';

function makeStore(initial = {}, throwOnRemove = false) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      if (throwOnRemove) throw new Error('storage locked');
      map.delete(k);
    },
  };
}

test('enterChildMode prefers trimmed currentGame and falls back to storyText', () => {
  const withGame = enterChildMode('dinosaurs', '  Quiet Dino Nest  ');
  assert.equal(withGame.on, true);
  assert.equal(withGame.storyVariant, 0);
  assert.equal(withGame.againVariant, 0);
  assert.equal(withGame.story, 'Quiet Dino Nest');

  const blankGame = enterChildMode('trains', '   \n\t  ');
  assert.equal(blankGame.on, true);
  assert.match(blankGame.story, /train/i);

  const noArgs = enterChildMode();
  assert.equal(noArgs.on, true);
  assert.ok(noArgs.story.length > 20);
});

test('childTap is a no-op when child mode is off', () => {
  const off = exitChildMode(enterChildMode('cats', 'Purr Patrol'));
  assert.equal(off.on, false);
  assert.equal(off.story, '');
  assert.strictEqual(childTap(off, 'Tell me a story please!', 'cats'), off);
  assert.strictEqual(childTap(off, 'Again again please!', 'cats'), off);
  assert.strictEqual(childTap(off, 'All done.', 'cats'), off);
});

test('childTap rotates story variants, handles all done case-insensitively, and cycles all again lines', () => {
  let state = enterChildMode('dinosaurs', 'Start Game');

  // Story rotation wraps across 3 distinct templates.
  const stories = [];
  for (let i = 0; i < 4; i++) {
    state = childTap(state, 'STORY time', 'dinosaurs');
    stories.push(state.story);
  }
  assert.equal(state.storyVariant, 4);
  assert.notEqual(stories[0], stories[1]);
  assert.notEqual(stories[1], stories[2]);
  assert.equal(stories[0], stories[3]);

  // All done sets goodbye copy without wiping counters.
  const done = childTap(state, 'All Done, please', 'dinosaurs');
  assert.equal(done.story, 'All done. Bye-bye! 👋');
  assert.equal(done.storyVariant, 4);
  assert.equal(done.againVariant, 0);

  // Again cycles through all 4 prompts and wraps on the 5th tap.
  let againState = done;
  const againLines = [];
  for (let i = 0; i < 5; i++) {
    againState = childTap(againState, 'one more', 'dinosaurs');
    againLines.push(againState.story);
  }
  assert.equal(againState.againVariant, 5);
  assert.equal(new Set(againLines.slice(0, 4)).size, 4);
  assert.equal(againLines[0], againLines[4]);
});

test('CHILD_TAPS prompts route to the expected childTap branches', () => {
  assert.equal(CHILD_TAPS.length, 3);
  const start = enterChildMode('blocks', 'Block Tower');
  const again = childTap(start, CHILD_TAPS[0].prompt, 'blocks');
  assert.equal(again.againVariant, 1);
  const story = childTap(start, CHILD_TAPS[1].prompt, 'blocks');
  assert.equal(story.storyVariant, 1);
  const done = childTap(start, CHILD_TAPS[2].prompt, 'blocks');
  assert.equal(done.story, 'All done. Bye-bye! 👋');
});

test('exitChildMode turns mode off and clears story while preserving counters', () => {
  let state = enterChildMode('ducks', 'Duck Walk');
  state = childTap(state, 'story', 'ducks');
  state = childTap(state, 'again', 'ducks');
  const exited = exitChildMode(state);
  assert.equal(exited.on, false);
  assert.equal(exited.story, '');
  assert.equal(exited.storyVariant, 1);
  assert.equal(exited.againVariant, 1);
});

test('sessionProgress handles negative, zero, singular, and plural turn counts', () => {
  assert.equal(
    sessionProgress(-3),
    'Session: first game ready. Play, then tap what happened — or type anything.'
  );
  assert.equal(
    sessionProgress(0),
    'Session: first game ready. Play, then tap what happened — or type anything.'
  );
  assert.equal(
    sessionProgress(1),
    'Session: 1 turn played · next game is ready below.'
  );
  assert.equal(
    sessionProgress(5),
    'Session: 5 turns played · next game is ready below.'
  );
});

test('thinkingLabel switches cleanly at exact elapsedMs boundaries', () => {
  assert.equal(thinkingLabel(-100), 'Thinking…');
  assert.equal(thinkingLabel(0), 'Thinking…');
  assert.equal(thinkingLabel(899), 'Thinking…');
  assert.equal(thinkingLabel(900), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2499), 'Thinking… picking one game for you.');
  assert.equal(thinkingLabel(2500), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(5999), 'Still thinking… almost there.');
  assert.equal(thinkingLabel(6000), 'Still working — you can keep playing, or tap Stop.');
  assert.equal(thinkingLabel(30000), 'Still working — you can keep playing, or tap Stop.');
});

test('resetTap arms on first tap, confirms on exact 5000ms boundary, and re-arms at 5001ms', () => {
  const armed = resetTap(null, 1000);
  assert.deepEqual(armed, { armedAt: 1000, confirmed: false });

  const atBoundary = resetTap(armed.armedAt, 6000);
  assert.deepEqual(atBoundary, { armedAt: null, confirmed: true });

  const expired = resetTap(armed.armedAt, 6001);
  assert.deepEqual(expired, { armedAt: 6001, confirmed: false });

  const secondConfirm = resetTap(expired.armedAt, 6500);
  assert.deepEqual(secondConfirm, { armedAt: null, confirmed: true });
});

test('resetAll removes session and conversation, preserves guest id, returns copy, and ignores storage errors', () => {
  const store = makeStore({
    [GUEST_KEY]: 'guest_1234567890abcdef',
    [SESSION_KEY]: JSON.stringify({ ageMonths: 30 }),
    [CONVERSATION_KEY]: JSON.stringify([{ role: 'user', text: 'hi' }]),
  });

  const result = resetAll(store);
  assert.deepEqual(result, DEFAULT_SESSION);
  assert.notStrictEqual(result, DEFAULT_SESSION);
  assert.equal(store.getItem(SESSION_KEY), null);
  assert.equal(store.getItem(CONVERSATION_KEY), null);
  assert.equal(store.getItem(GUEST_KEY), 'guest_1234567890abcdef');

  const failing = makeStore({ [SESSION_KEY]: '{}', [CONVERSATION_KEY]: '[]' }, true);
  assert.deepEqual(resetAll(failing), DEFAULT_SESSION);
});

test('boundConversation filters invalid rows, drops local-only turns, clips fields, and honors maxRows/maxBytes', () => {
  assert.deepEqual(boundConversation(null), []);

  const longTitle = 'A'.repeat(160);
  const rows = [
    { role: 'system', text: 'ignore me' },
    { role: 'user', text: '   ' },
    { role: 'user', text: 'My child swallowed a coin' },
    { role: 'assistant', text: 'Call emergency services now.' },
    { role: 'user', text: 'We love trains' },
    { role: 'assistant', text: 'Let us roll a train!', gameTitle: `  ${longTitle}  ` },
    { role: 'user', text: 'Another turn' },
    { role: 'assistant', text: 'Second game' },
  ];

  const filtered = boundConversation(rows);
  assert.equal(filtered.length, 4);
  assert.equal(filtered[0].text, 'We love trains');
  assert.equal(filtered[1].gameTitle.length, 120);
  assert.equal(filtered[3].text, 'Second game');

  // maxRows keeps only the tail.
  assert.equal(boundConversation(rows, 2).length, 2);
  assert.equal(boundConversation(rows, 2)[0].text, 'Another turn');

  // maxBytes drops pairs from the front until serialized size fits.
  const tight = boundConversation(rows, 40, 120);
  assert.ok(JSON.stringify(tight).length <= 120);
  assert.equal(tight.length, 2);
  assert.equal(tight[0].text, 'Another turn');
});
