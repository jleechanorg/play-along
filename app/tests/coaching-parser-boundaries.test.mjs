import test from 'node:test';
import assert from 'node:assert/strict';
import { countWords, explicitCountTarget, freezeCushionSignal, storyRequestSignal } from '../src/logic.ts';

// Independent spoken-count oracle, not generated from the production vocabulary.
const spoken = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
  'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen',
  'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'twenty-one',
  'twenty-two', 'twenty-three', 'twenty-four', 'twenty-five', 'twenty-six',
  'twenty-seven', 'twenty-eight', 'twenty-nine', 'thirty'];

test('every supported count target has the expected ordered spoken sequence', () => {
  for (let n = 2; n <= 30; n++) {
    assert.equal(explicitCountTarget('COUNT TO ' + n), n);
    assert.equal(explicitCountTarget('Count to ' + spoken[n - 1]), n);
    assert.equal(countWords(n), spoken.slice(0, n).join(', '));
    if (n > 20 && n < 30) {
      assert.equal(explicitCountTarget('count to ' + spoken[n - 1].replace('-', ' ')), n);
    }
  }
});

test('blank, incomplete and unsupported counts are not explicit count requests', () => {
  for (const message of ['', '  \t\n', 'Count to', 'Count to 0', 'Count to 1',
    'Count to 99', 'Count to 100', 'Count to 001', 'Count to forty',
    'We have 2 cushions', 'Thirty days', 'Countdown game']) {
    assert.equal(explicitCountTarget(message), null, message);
  }
});

test('blank input and partial word cues do not trigger local story or freeze requests', () => {
  for (const message of ['', '   ', 'Tell me the history', 'Storytelling is fun']) {
    assert.equal(storyRequestSignal(message), false, message);
  }
  for (const message of ['', ' \t', 'Freezer game with cushions',
    'Freeze game with cushioning', 'Cushion game', 'Freeze on cushions']) {
    assert.equal(freezeCushionSignal(message), false, message);
  }
  assert.equal(freezeCushionSignal('  FREEZE GAME with cushion  '), true);
});
