import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const unicodeSource = readFileSync(new URL('../src/unicode.ts', import.meta.url), 'utf8');

function extractClipUnicodeUnits() {
  const start = unicodeSource.indexOf('export function clipUnicodeUnits(');
  assert.ok(start >= 0, 'clipUnicodeUnits() must exist in unicode.ts');

  const fnJs = unicodeSource.slice(start)
    .replace(
      'export function clipUnicodeUnits(text: string, maxUnits: number): string {',
      'function clipUnicodeUnits(text, maxUnits) {'
    )
    .replace('scalar.codePointAt(0)!', 'scalar.codePointAt(0)');
  return new Function(`${fnJs}\nreturn clipUnicodeUnits;`)();
}

test('clipUnicodeUnits returns empty string for non-string text inputs', () => {
  const clipUnicodeUnits = extractClipUnicodeUnits();

  for (const badText of [undefined, null, 42, true, {}, ['a', 'b']]) {
    assert.equal(
      clipUnicodeUnits(badText, 10),
      '',
      `expected empty string for text=${String(badText)}`
    );
  }
});

test('clipUnicodeUnits returns empty string for invalid or non-positive maxUnits', () => {
  const clipUnicodeUnits = extractClipUnicodeUnits();

  for (const badMax of [undefined, null, '10', NaN, -Infinity, -1, 0]) {
    assert.equal(
      clipUnicodeUnits('hello', badMax),
      '',
      `expected empty string for maxUnits=${String(badMax)}`
    );
  }
});

test('clipUnicodeUnits preserves valid clipping, surrogate safety, and lone surrogate normalization', () => {
  const clipUnicodeUnits = extractClipUnicodeUnits();

  assert.equal(clipUnicodeUnits('hello world', 5), 'hello');
  assert.equal(clipUnicodeUnits('a😀b', 2), 'a');
  assert.equal(clipUnicodeUnits('a😀b', 3), 'a😀');
  assert.equal(clipUnicodeUnits('x\uD800y', 3), 'x\uFFFDy');
  assert.equal(clipUnicodeUnits('x\uD800y', Infinity), 'x\uFFFDy');
});
