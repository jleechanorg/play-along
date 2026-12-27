import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractOnChildHandler() {
  const match = source.match(/onChild=\{\(\) => \{([\s\S]*?)\n          \}\}/);
  assert.ok(match, 'PlaySession onChild handler must exist in App.tsx');
  return new Function(
    'active',
    'lastCard',
    'session',
    'setChild',
    'enterChildMode',
    match[1],
  );
}

test('PlaySession onChild omits missing, whitespace, or non-string GameCard fields', () => {
  const invoke = extractOnChildHandler();
  const captured = [];
  const run = (card, isActive = true) => {
    invoke(
      () => isActive,
      { current: card },
      { current: { interest: 'dinosaurs' } },
      val => captured.push(val),
      (interest, currentGame) => ({ interest, currentGame }),
    );
  };

  // Inactive scope does nothing
  run({ title: 'Stomp', play: 'Roar', script: 'Go!' }, false);
  assert.deepEqual(captured, []);

  // Null / empty / malformed cards fall back to undefined so enterChildMode uses storyText
  for (const bad of [
    null,
    undefined,
    {},
    { title: undefined, play: null, script: '   ' },
    { title: 123, play: {}, script: false },
  ]) {
    run(bad);
    assert.deepEqual(captured.at(-1), { interest: 'dinosaurs', currentGame: undefined });
  }

  // Partial card omits missing fields and avoids literal "undefined" or empty "Say this:"
  run({ title: '  Dino Stomp  ', play: '   ', script: undefined });
  assert.deepEqual(captured.at(-1), { interest: 'dinosaurs', currentGame: 'Dino Stomp' });

  run({ title: null, play: 'Roll the ball.', script: '  Your turn!  ' });
  assert.deepEqual(captured.at(-1), {
    interest: 'dinosaurs',
    currentGame: 'Roll the ball.\nSay this: Your turn!',
  });

  // Complete card preserves the existing multi-line format
  run({ title: 'Dino Stomp', play: 'Stomp together.', script: 'Roar!' });
  assert.deepEqual(captured.at(-1), {
    interest: 'dinosaurs',
    currentGame: 'Dino Stomp\nStomp together.\nSay this: Roar!',
  });
});
