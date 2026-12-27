import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: no RN renderer is installed in this Node suite.
const source = readFileSync(new URL('../src/GameCard.tsx', import.meta.url), 'utf8');

function extractFieldExpr(name) {
  const match = source.match(new RegExp(`^  const ${name} = (.*);$`, 'm'));
  assert.ok(match, `${name} must be declared on a single line in GameCard.tsx`);
  return new Function('card', `return ${match[1]};`);
}

test('GameCard guards play, script, and watch_for against non-string runtime values', () => {
  const play = extractFieldExpr('play');
  const script = extractFieldExpr('script');
  const notice = extractFieldExpr('notice');

  const malformedValues = [undefined, null, 0, 42, true, false, {}, []];

  for (const value of malformedValues) {
    assert.equal(play({ play: value }), '');
    assert.equal(script({ script: value }), '');
    assert.equal(notice({ watch_for: value }), '');
  }

  assert.equal(play({ play: '  Roll the ball.  ' }), 'Roll the ball.');
  assert.equal(script({ script: '  Your turn!  ' }), 'Your turn!');
  assert.equal(notice({ watch_for: '  Notice: A smile.  ' }), 'A smile.');
  assert.equal(notice({ watch_for: '  Notice  ' }), '');
});
