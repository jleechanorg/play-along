import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: no RN renderer is installed in this Node suite.
const source = readFileSync(new URL('../src/GameCard.tsx', import.meta.url), 'utf8');

test('partial cards omit empty or whitespace-only play instructions and trim real play text', () => {
  const expression = source.match(/^  const play = (.*);$/m);
  assert.ok(expression, 'play must be trimmed before rendering');
  assert.match(
    source,
    /\{play \? <Text style=\{\[styles\.body, dark && styles\.textDark\]\}>\{play\}<\/Text> : null\}/,
  );
  // Evaluate the actual component expression directly.
  const play = new Function('card', 'return ' + expression[1]);
  for (const card of [{}, { play: undefined }, { play: null }, { play: '' }, { play: '   \n\t  ' }]) {
    assert.equal(play(card), '');
  }
  assert.equal(play({ play: '  Roll the ball back and forth.  ' }), 'Roll the ball back and forth.');
  assert.equal(play({ play: 'Stack two blocks together.' }), 'Stack two blocks together.');
});
