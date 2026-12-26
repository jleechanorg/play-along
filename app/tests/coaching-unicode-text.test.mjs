import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanInterest, interestItems, repairTruncatedPlay, fixPronounGrammar, heroEmoji } from '../src/logic.ts';

test('interest display preserves ordinary accents, emoji and combining marks', () => {
  for (const [message, expected] of [
    ['Loves café, 🐱 cats and café', 'café, 🐱 cats'],
    ['She loves 🦕 dinosaurs, 🐱 cats, 🎵 songs, no toys', '🦕 dinosaurs, 🐱 cats, 🎵 songs'],
    ['He likes cafe\u0301', 'cafe\u0301'],
    ['Likes こんにちは 🌸', 'こんにちは 🌸'],
    ['Loves 👨‍👩‍👧‍👦 family stories', '👨‍👩‍👧‍👦 family stories'],
  ]) {
    assert.equal(cleanInterest(message), expected, message);
  }
  assert.deepEqual(interestItems('Loves 🧦 socks and 🦕 dinosaurs'), ['🧦 socks', '🦕 dinosaurs']);
  assert.deepEqual(interestItems('👋🏽 waves'), ['👋🏽 waves']);
});

test('play instruction cleanup keeps complete Unicode text and quoted script', () => {
  for (const [message, expected] of [
    ['tap 🥁 and', 'Tap 🥁.'],
    ['wave 👋🏽  and', 'Wave 👋🏽.'],
    ['say: “Café ☕”', 'Say: “Café ☕”'],
    ['say: “こんにちは 🌸”', 'Say: “こんにちは 🌸”'],
    ['tap cafe\u0301 and', 'Tap cafe\u0301.'],
    ['say: “👨‍👩‍👧‍👦 together”', 'Say: “👨‍👩‍👧‍👦 together”'],
  ]) {
    assert.equal(repairTruncatedPlay(message), expected, message);
  }
  assert.equal(fixPronounGrammar('Use them own 🥁.'), 'Use their own 🥁.');
});

test('interest icons are stable with mixed emoji and ordinary words', () => {
  for (const [message, expected] of [
    ['🦕 DINOSAURS', '🦕'], ['🐱 cat', '🐱'], ['🎵 songs', '🎵'],
    ['🧦 socks', '🧦'], ['✨', '🌈'],
  ]) {
    assert.equal(heroEmoji(message), expected, message);
  }
});
