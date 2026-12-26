import test from 'node:test';
import assert from 'node:assert/strict';
import { clipUnicodeUnits } from '../src/unicode.ts';

test('empty string and non-positive maxUnits return empty string', () => {
  assert.equal(clipUnicodeUnits('', 10), '');
  assert.equal(clipUnicodeUnits('', 0), '');
  assert.equal(clipUnicodeUnits('abc', 0), '');
  assert.equal(clipUnicodeUnits('abc', -5), '');
  assert.equal(clipUnicodeUnits('🦕', 0), '');
});

test('ASCII strings under, at, and over budget', () => {
  assert.equal(clipUnicodeUnits('dinosaur', 20), 'dinosaur');
  assert.equal(clipUnicodeUnits('dinosaur', 8), 'dinosaur');
  assert.equal(clipUnicodeUnits('dinosaur', 4), 'dino');
});

test('never splits a surrogate pair across the UTF-16 budget', () => {
  // '🦕' is U+1F995 (2 UTF-16 code units).
  assert.equal('🦕'.length, 2);
  assert.equal(clipUnicodeUnits('🦕', 1), '');
  assert.equal(clipUnicodeUnits('🦕', 2), '🦕');
  assert.equal(clipUnicodeUnits('🦕🦕', 3), '🦕');
  assert.equal(clipUnicodeUnits('🦕🦕', 4), '🦕🦕');
  // ASCII prefix + emoji landing mid-pair
  assert.equal(clipUnicodeUnits('a🦕b', 2), 'a');
  assert.equal(clipUnicodeUnits('a🦕b', 3), 'a🦕');
  assert.equal(clipUnicodeUnits('a🦕b', 4), 'a🦕b');
  // CJK Extension B character (2 UTF-16 code units)
  assert.equal('𠮷'.length, 2);
  assert.equal(clipUnicodeUnits('𠮷a', 1), '');
  assert.equal(clipUnicodeUnits('𠮷a', 2), '𠮷');
});

test('normalizes lone high and low surrogates to U+FFFD', () => {
  assert.equal(clipUnicodeUnits('\uD800', 1), '\uFFFD');
  assert.equal(clipUnicodeUnits('\uDBFF', 1), '\uFFFD');
  assert.equal(clipUnicodeUnits('\uDC00', 1), '\uFFFD');
  assert.equal(clipUnicodeUnits('\uDFFF', 1), '\uFFFD');
  assert.equal(clipUnicodeUnits('a\uD800b', 5), 'a\uFFFDb');
  assert.equal(clipUnicodeUnits('\uDC00\uD800', 2), '\uFFFD\uFFFD');
  // Lone high surrogate followed by valid emoji
  assert.equal(clipUnicodeUnits('\uD83E🦕', 2), '\uFFFD');
  assert.equal(clipUnicodeUnits('\uD83E🦕', 3), '\uFFFD🦕');
  // Result is always URI-encodable without URIError
  assert.doesNotThrow(() => encodeURIComponent(clipUnicodeUnits('hi\uD800🦕\uDFFF', 10)));
});

test('preserves BMP boundary code points outside surrogate range', () => {
  assert.equal(clipUnicodeUnits('\uD7FF\uE000', 2), '\uD7FF\uE000');
  assert.equal(clipUnicodeUnits('\uD7FF\uE000', 1), '\uD7FF');
});

test('normalizes unpaired surrogate at exact budget boundary', () => {
  assert.equal(clipUnicodeUnits('ab\uD800c', 3), 'ab\uFFFD');
  assert.equal(clipUnicodeUnits('ab\uDC00c', 2), 'ab');
});
