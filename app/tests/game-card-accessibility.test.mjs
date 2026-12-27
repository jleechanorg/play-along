import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: no RN renderer is installed in this Node suite.
const source = readFileSync(new URL('../src/GameCard.tsx', import.meta.url), 'utf8');

test('game card exposes a heading only when there is a real title', () => {
  assert.match(source, /\{card\.title\?\.trim\(\) \? <Text accessibilityRole="header"[^>]*>\{card\.title\}<\/Text> : null\}/);
});

test('partial cards omit empty Say this scripts and trim real scripts', () => {
  const expression = source.match(/^  const script = (.*);$/m);
  assert.ok(expression, 'script must be trimmed before rendering');
  assert.match(source, /\{script \? <Text[^>]*>Say this: \{script\}<\/Text> : null\}/);
  // The actual component expression, not a second implementation.
  const script = new Function('card', 'return ' + expression[1]);
  for (const card of [{}, {script: undefined}, {script: ''}, {script: '   \n\t  '}]) {
    assert.equal(script(card), '');
  }
  assert.equal(script({script: '  Your turn!  '}), 'Your turn!');
  assert.equal(script({script: 'Peek-a-boo!'}), 'Peek-a-boo!');
});

test('partial cards omit empty Notice and preserve real watch cues', () => {
  const expression = source.match(/^  const notice = (.*);$/m);
  assert.ok(expression, 'notice must be normalized before rendering');
  assert.match(source, /\{notice \? <Text[^>]*>Notice: \{notice\}<\/Text> : null\}/);
  // The actual component expression, not a second implementation.
  const notice = new Function('card', 'return ' + expression[1]);
  for (const card of [{}, {watch_for: '  '}, {watch_for: 'Notice:'}, {watch_for: 'Notice '}]) {
    assert.equal(notice(card), '');
  }
  assert.equal(notice({watch_for: 'Notice a look back.'}), 'a look back.');
  assert.equal(notice({watch_for: 'Notice: a look back.'}), 'a look back.');
  assert.equal(notice({watch_for: 'A soft sound.'}), 'A soft sound.');
});
