import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseConstraints,
  mergeConstraints,
  parseFlex,
  explicitCountTarget,
  countWords,
  storyText,
  heroEmoji,
  seatedNoToyContext,
} from '../src/logic.ts';

test('parseConstraints handles empty, quiet, loud, and restriction overrides', () => {
  assert.equal(parseConstraints(''), '');
  assert.equal(parseConstraints('   '), '');
  assert.equal(parseConstraints('baby is napping so whisper'), 'quieter');
  assert.equal(parseConstraints('no loud roaring today'), 'quieter');
  assert.equal(parseConstraints('loud dinosaurs crashing around'), '');
  assert.equal(parseConstraints('no blocks and no mess'), 'no blocks; no mess');
  assert.equal(parseConstraints('shy and wild'), 'shy; wild energy');
});

test('parseConstraints guards hands-full, one-hand, twins, car context, and minutes clamp', () => {
  assert.match(parseConstraints('my hands are full right now'), /\bhands full\b/);
  assert.doesNotMatch(parseConstraints('not hands full anymore'), /\bhands full\b/);
  assert.doesNotMatch(parseConstraints('hands full of blocks'), /\bhands full\b/);
  assert.doesNotMatch(parseConstraints("she's holding the baby doll"), /\bhands full\b/);
  assert.match(parseConstraints('I am holding the baby'), /\bhands full\b/);

  assert.match(parseConstraints('one hand only'), /\bone hand\b/);
  assert.doesNotMatch(parseConstraints('I have one hand free'), /\bone hand\b/);

  const twinsWithPronoun = parseConstraints('twins, he loves trains');
  assert.match(twinsWithPronoun, /\btwins\b/);
  assert.doesNotMatch(twinsWithPronoun, /pronoun:/);

  const singleWithPronoun = parseConstraints('he is shy');
  assert.match(singleWithPronoun, /pronoun: he/);

  const car = parseConstraints("car seat while I'm driving in the car strapped in");
  assert.match(car, /car seat/);
  assert.match(car, /driving/);
  assert.match(car, /in the car/);
  assert.match(car, /strapped in/);

  assert.match(parseConstraints('0 min left'), /\b1 minutes\b/);
  assert.match(parseConstraints('45 minutes to play'), /\b30 minutes\b/);
  assert.match(parseConstraints('5 min break'), /\b5 minutes\b/);

  assert.match(parseConstraints('seated at a restaurant'), /seated at a restaurant/);
  assert.doesNotMatch(parseConstraints('seated at a restaurant'), /; seated(;|$)/);
  assert.equal(parseConstraints('seated'), 'seated');

  const comm = parseConstraints('parallel play and no full sentences, count to 5');
  assert.match(comm, /both at the same time; no turn-taking/);
  assert.match(comm, /no full-sentence demands/);
  assert.match(comm, /counts to 5/);
});

test('mergeConstraints clears car context, twins pronoun, and quiet on loud energy', () => {
  const parked = mergeConstraints('car seat; driving; in the car; strapped in; quieter', 'we are parked at home now');
  assert.equal(parked, 'quieter');

  const twins = mergeConstraints('pronoun: she; shy', 'actually twins');
  assert.equal(twins, 'shy; twins');

  const louder = mergeConstraints('quieter; no mess', 'big energy stomping around');
  assert.equal(louder, 'no mess');

  const keepQuiet = mergeConstraints('quieter', 'avoid loud roaring');
  assert.equal(keepQuiet, 'quieter');
});

test('mergeConstraints replaces singleton keys and enforces hands tier exclusivity', () => {
  const replaced = mergeConstraints(
    '5 minutes; pronoun: she; counts to 3; no mess',
    '10 minutes, he wants to count to 8'
  );
  assert.match(replaced, /10 minutes/);
  assert.doesNotMatch(replaced, /5 minutes/);
  assert.match(replaced, /pronoun: he/);
  assert.doesNotMatch(replaced, /pronoun: she/);
  assert.match(replaced, /counts to 8/);
  assert.doesNotMatch(replaced, /counts to 3/);

  const downgradeToOneHand = mergeConstraints('hands full; no mess', 'I have one hand free now');
  assert.match(downgradeToOneHand, /\bone hand\b/);
  assert.doesNotMatch(downgradeToOneHand, /hands full/);

  const voicesDowngrade = mergeConstraints('voices only', 'one hand free now');
  assert.equal(voicesDowngrade, 'one hand');

  const tier = mergeConstraints('one hand; hands full', 'voices only');
  assert.equal(tier, 'voices only');

  const cleared = mergeConstraints('voices only; hands full; one hand', 'both hands are free now');
  assert.equal(cleared, undefined);
});

test('mergeConstraints handles materials precedence, driving persistence, and 160-char cap', () => {
  const blocksOverride = mergeConstraints('no materials; no blocks', 'we have wooden blocks');
  assert.doesNotMatch(blocksOverride ?? '', /no materials/);
  assert.doesNotMatch(blocksOverride ?? '', /no blocks/);

  const driveSuppresses = mergeConstraints('car seat; driving; voices only', 'we have socks');
  assert.doesNotMatch(driveSuppresses ?? '', /materials:/);
  assert.match(driveSuppresses ?? '', /voices only/);

  const voicesDropsBlocksKeepsBlanket = mergeConstraints('voices only', 'we have blocks and a blanket');
  assert.match(voicesDropsBlocksKeepsBlanket ?? '', /voices only/);
  assert.doesNotMatch(voicesDropsBlocksKeepsBlanket ?? '', /\bblocks\b/);
  assert.match(voicesDropsBlocksKeepsBlanket ?? '', /blanket/);

  const noMatsDropsMats = mergeConstraints('materials: socks', 'no materials');
  assert.doesNotMatch(noMatsDropsMats ?? '', /materials:/);
  assert.match(noMatsDropsMats ?? '', /no materials/);

  const longPrev = [
    'wild energy',
    'shy',
    'seated at a restaurant',
    'no full-sentence demands',
    'both at the same time',
    'no turn-taking',
    'car seat',
    'driving',
    'strapped in',
    'in the car',
    'no mess',
    'no blocks',
    'counts to 12',
    '15 minutes',
  ].join('; ');
  const capped = mergeConstraints(longPrev, 'quiet');
  assert.ok(capped && capped.length <= 160, `expected <= 160 chars, got ${capped?.length}: ${capped}`);
  for (const part of capped.split(';').map((s) => s.trim())) {
    assert.ok(part.length > 0);
  }
});

test('parseFlex parses durations, energy, materials, zeroPrep, months bounds, and interests', () => {
  assert.equal(parseFlex('five minutes before lunch').minutes, 5);
  assert.equal(parseFlex('0 min game').minutes, 1);
  assert.equal(parseFlex('45 min game').minutes, 30);
  assert.equal(parseFlex('in 5 minutes we leave').minutes, undefined);

  assert.equal(parseFlex('baby is sleeping, whisper game').energy, 'calm');
  assert.equal(parseFlex('super wired and bouncy').energy, 'big');

  const melt = parseFlex('total meltdown right now with socks');
  assert.equal(melt.mode, 'no-toy');
  assert.equal(melt.energy, 'calm');

  const zero = parseFlex('zero prep with blocks');
  assert.equal(zero.zeroPrep, true);
  assert.equal(zero.mode, 'no-toy');
  assert.equal(zero.noMaterials, true);
  assert.equal(zero.materials, undefined);

  assert.equal(parseFlex('only have socks and scarf').materials, 'socks and scarf');
  assert.equal(parseFlex('only socks').materials, 'socks');
  assert.equal(parseFlex('only have coins').materials, undefined);

  const override = parseFlex('no toys earlier but now have wooden blocks');
  assert.equal(override.noMaterials, undefined);

  assert.equal(parseFlex('5 months old').months, undefined);
  assert.equal(parseFlex('40 months old').months, 36);
  assert.equal(parseFlex('49 months old').months, undefined);

  assert.equal(parseFlex('loves trains').interest, 'trains');
  assert.equal(parseFlex('loves marbles').interest, undefined);
  assert.equal(parseFlex('tell me a dinosaur story').interest, 'dinosaur');
});

test('explicitCountTarget and countWords handle compounds, ranges, and clamping', () => {
  assert.equal(explicitCountTarget('count to twenty-five'), 25);
  assert.equal(explicitCountTarget('count to twenty five'), 25);
  assert.equal(explicitCountTarget('count to thirty-one'), null);
  assert.equal(explicitCountTarget('count to 1'), null);
  assert.equal(explicitCountTarget('count to 31'), null);
  assert.equal(explicitCountTarget('count to 0'), null);
  assert.equal(explicitCountTarget('five taps please'), 5);
  assert.equal(explicitCountTarget('claps all the way to 12'), 12);

  assert.equal(countWords(0), 'one');
  assert.equal(countWords(1), 'one');
  assert.equal(countWords(3), 'one, two, three');
  const thirty = countWords(99).split(', ');
  assert.equal(thirty.length, 30);
  assert.equal(thirty[29], 'thirty');
});

test('storyText, heroEmoji, and seatedNoToyContext handle edge inputs', () => {
  const s0 = storyText({ start: 0, intake: { interest: 'dinos' } }, 0);
  const s1 = storyText({ start: 0, intake: { interest: 'dinos' } }, 1);
  const s2 = storyText({ start: 0, intake: { interest: 'dinos' } }, 2);
  const sNeg = storyText({ start: 0, intake: { interest: 'dinos' } }, -1);
  assert.match(s0, /little dinosaur/);
  assert.notEqual(s0, s1);
  assert.notEqual(s1, s2);
  assert.equal(sNeg, s1);

  assert.match(storyText({ start: 0, intake: { interest: 'pretend cats' } }, 0), /little cat/);
  assert.match(storyText({ start: 0, intake: { interest: 'none' } }, 0), /little friend/);

  assert.equal(heroEmoji('dinosaurs'), '🦕');
  assert.equal(heroEmoji('wooden blocks'), '🧱');
  assert.equal(heroEmoji('kitchen soup'), '🍲');
  assert.equal(heroEmoji('fire truck'), '🚗');
  assert.equal(heroEmoji('bubbles'), '🫧');
  assert.equal(heroEmoji('kittens'), '🐱');
  assert.equal(heroEmoji('music'), '🎵');
  assert.equal(heroEmoji('storybook'), '📖');
  assert.equal(heroEmoji('soccer ball'), '⚽');
  assert.equal(heroEmoji('puppy'), '🐶');
  assert.equal(heroEmoji('bird'), '🐦');
  assert.equal(heroEmoji('whale'), '🐠');
  assert.equal(heroEmoji('rocket'), '🚀');
  assert.equal(heroEmoji('socks'), '🧦');
  assert.equal(heroEmoji('unknown thing'), '🌈');

  assert.equal(seatedNoToyContext(''), false);
  assert.equal(seatedNoToyContext('seated at home with blocks'), false);
  assert.equal(seatedNoToyContext('waiting at a restaurant'), true);
  assert.equal(seatedNoToyContext('seated and quiet'), true);
  assert.equal(seatedNoToyContext('no toys while seated'), true);
});
