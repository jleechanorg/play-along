import test from 'node:test';
import assert from 'node:assert/strict';
import { flexibleGame, storyText } from '../src/logic.ts';

test('flexibleGame handles all four transition shortcuts and clamps r to [0, 5]', () => {
  const cases = [
    { note: 'she refuses to wash hands', title: 'Soap-bubble hand wash', start: -3, expectedR: 0 },
    { note: 'brushing his teeth is a battle', title: 'Brush-the-teeth train', start: 9, expectedR: 5 },
    { note: 'refuses to clean up toys', title: 'One-thing-away race', start: 2, expectedR: 2 },
    { note: 'put her shoes on now', title: 'Shoe-on choice wiggle', start: 4, expectedR: 4 },
  ];
  for (const c of cases) {
    const g = flexibleGame({ start: c.start, intake: { interest: 'dinosaurs' } }, c.note, 3);
    assert.equal(g.title, c.title);
    assert.equal(g.track, 2);
    assert.equal(g.variant, 0);
    assert.equal(g.cycle, 3);
    assert.equal(g.r, c.expectedR);
    assert.ok(g.prompt.length > 0 && g.script.length > 0 && g.watch.length > 0);
    assert.equal(g.flex.interest, 'dinosaurs');
  }
});

test('flexibleGame hide-cue branch respects blocks, prevTitles dedupe, and story bypass', () => {
  const first = flexibleGame(
    { start: 1, intake: { interest: 'dinosaurs' } },
    'he wants to hide the dino behind the blocks',
    0,
  );
  assert.equal(first.title, 'Dino hides behind the blocks');
  assert.match(first.prompt, /low block wall/i);
  assert.match(first.script, /dinosaur/i);

  const deduped = flexibleGame(
    { start: 1, intake: { interest: 'dinosaurs' }, prevTitles: ['Dino hides behind the blocks'] },
    'hide behind blocks again',
    1,
  );
  assert.equal(deduped.title, 'Dino peek and roar blocks');
  assert.equal(deduped.variant, 1);

  const noBlocks = flexibleGame(
    { start: 2, intake: { interest: 'cars' } },
    'she wants to play hide and seek',
    2,
  );
  assert.equal(noBlocks.title, 'Dino hides and peeks');
  assert.match(noBlocks.prompt, /behind your hands or a cushion/i);
  assert.equal(noBlocks.variant, 0);

  const bypassed = flexibleGame(
    { start: 2, intake: { interest: 'dinosaurs' } },
    'tell a hide and seek story',
    0,
  );
  assert.notEqual(bypassed.title, 'Dino hides and peeks');
});

test('flexibleGame sanitizes dangerous interest items to a favorite toy', () => {
  for (const unsafe of ['coins', 'marbles', 'beads', 'plastic bags']) {
    const g = flexibleGame({ start: 2, intake: { interest: unsafe } }, '', 0);
    assert.equal(g.flex.interest, 'a favorite toy');
    assert.ok(!new RegExp(unsafe, 'i').test(g.title + ' ' + g.prompt + ' ' + g.script));
  }
});

test('flexibleGame materials branch cycles all 4 games, wraps negative cycles, and applies calm/minutes', () => {
  const titles = [];
  for (let c = 0; c < 4; c++) {
    const g = flexibleGame(
      { start: 2, intake: { interest: 'cars' }, flex: { materials: 'cups', minutes: 5, energy: 'calm' } },
      '',
      c,
    );
    titles.push(g.title);
    assert.match(g.prompt, /cups/i);
    assert.equal(g.variant, Math.abs(c) % 2);
  }
  assert.equal(new Set(titles).size, 4);
  assert.match(titles[0], /Quiet/i);
  assert.match(flexibleGame({ start: 2, intake: { interest: 'cars' }, flex: { materials: 'cups', minutes: 5, energy: 'calm' } }, '', 0).prompt, /5 minutes/i);

  const neg = flexibleGame({ start: 2, intake: { interest: 'cars' }, flex: { materials: 'cups', energy: 'calm' } }, '', -1);
  assert.equal(neg.title, titles[1]);
  assert.equal(neg.variant, 1);
});

test('flexibleGame no-toy and calm modes suppress interest tack-on and tailor peekaboo by age', () => {
  const state = { start: 1, ageMonths: 24, intake: { interest: 'trucks' }, flex: { noMaterials: true } };
  const titles = [0, 1, 2, 3].map(c => flexibleGame(state, '', c).title);
  assert.deepEqual(titles, [
    'No-toy whisper hello',
    'No-toy story hands',
    'No-toy copy-cat moves',
    'No-toy peekaboo faces',
  ]);
  for (const t of titles) assert.ok(!/trucks/i.test(t));

  const youngPeek = flexibleGame({ start: 1, ageMonths: 14, flex: { noMaterials: true } }, '', 3);
  assert.match(youngPeek.prompt, /slow and predictable, same words every time/i);

  const calmPeek = flexibleGame({ start: 1, ageMonths: 24, flex: { energy: 'calm' } }, '', 3);
  assert.equal(calmPeek.title, 'Quiet no-toy peekaboo faces');
  assert.match(calmPeek.prompt, /sleepy face/i);
});

test('flexibleGame selects age-bucketed games for older (>=30m), younger (<=18m), and default ages', () => {
  const olderTitles = [0, 1, 2, 3, 4, 5].map(c =>
    flexibleGame({ start: 3, ageMonths: 36, intake: { interest: 'dinosaurs' }, flex: { minutes: 10 } }, '', c).title
  );
  assert.equal(new Set(olderTitles).size, 6);
  assert.match(olderTitles[0], /10-minute Count and sort/i);
  assert.equal(
    flexibleGame({ start: 3, ageMonths: 36, intake: { interest: 'dinosaurs' }, flex: { minutes: 10 } }, '', 6).title,
    olderTitles[0],
  );

  const youngerTitles = [0, 1, 2, 3].map(c =>
    flexibleGame({ start: 1, ageMonths: 14, intake: { interest: 'balls' } }, '', c).title
  );
  assert.equal(new Set(youngerTitles).size, 4);
  assert.match(youngerTitles[0], /Large blocks bang and stack/i);
  assert.match(youngerTitles[1], /Peekaboo/i);

  const bigMid = flexibleGame({ start: 2, ageMonths: 24, intake: { interest: 'trains' }, flex: { energy: 'big' } }, '', 0);
  assert.match(bigMid.prompt, /big, bouncy/i);
  assert.match(bigMid.script, /Big move/i);
});

test('flexibleGame applies outcome demand and script overrides without duplicating model-first lead', () => {
  const aloneCalm = flexibleGame({ start: 2, ageMonths: 24, outcome: 'alone', flex: { energy: 'calm' } }, '', 0);
  assert.match(aloneCalm.prompt, /no escalation while it stays quiet/i);
  assert.match(aloneCalm.script, /Whisper with me/i);

  const aloneOlder = flexibleGame({ start: 2, ageMonths: 36, outcome: 'alone', intake: { interest: 'cars' } }, '', 0);
  assert.match(aloneOlder.prompt, /clap once together/i);
  assert.match(aloneOlder.script, /Clap once/i);

  const aloneYounger = flexibleGame({ start: 2, ageMonths: 12, outcome: 'alone', intake: { interest: 'cars' } }, '', 0);
  assert.match(aloneYounger.prompt, /two soft sounds together/i);
  assert.match(aloneYounger.script, /Two soft sounds/i);

  const aloneMid = flexibleGame({ start: 2, ageMonths: 24, outcome: 'alone', intake: { interest: 'cars' } }, '', 0);
  assert.match(aloneMid.prompt, /choose what happens next/i);

  const help = flexibleGame({ start: 2, ageMonths: 24, outcome: 'help', intake: { interest: 'cars' } }, '', 0);
  assert.match(help.prompt, /easier and slower/i);
  assert.equal(help.script, '“Together, slowly. I start, you finish. You did it.”');

  const notYet = flexibleGame({ start: 2, ageMonths: 24, outcome: 'notyet', intake: { interest: 'cars' } }, '', 0);
  const matches = notYet.prompt.match(/You model the whole thing first/g) ?? [];
  assert.equal(matches.length, 1);
  assert.match(notYet.script, /watching counts/i);
});

test('flexibleGame lets current-message materials override stale no-materials constraint', () => {
  const g = flexibleGame(
    { start: 2, ageMonths: 24, intake: { interest: 'cars' }, constraints: 'no toys, no materials', flex: { noMaterials: true, mode: 'no-toy' } },
    'we have cups and spoons now',
    0,
  );
  assert.match(g.title, /cups/i);
  assert.equal(g.flex.noMaterials, undefined);
  assert.equal(g.flex.mode, undefined);
});

test('storyText wraps variants, normalizes dino and pretend prefixes, and handles missing intake', () => {
  const s0 = storyText({ start: 0, intake: { interest: 'dinos' } }, 0);
  const s1 = storyText({ start: 0, intake: { interest: 'dinos' } }, 1);
  const s2 = storyText({ start: 0, intake: { interest: 'dinos' } }, 2);
  const s3 = storyText({ start: 0, intake: { interest: 'dinos' } }, 3);
  const sNeg = storyText({ start: 0, intake: { interest: 'dinos' } }, -1);
  assert.match(s0, /little dinosaur\./);
  assert.notEqual(s0, s1);
  assert.notEqual(s1, s2);
  assert.equal(s3, s0);
  assert.equal(sNeg, s1);

  const defaultVariant = storyText({ start: 0, storyVariant: 2, intake: { interest: 'pretend soup' } });
  assert.equal(defaultVariant, storyText({ start: 0, intake: { interest: 'soup' } }, 2));

  const missingIntake = storyText({ start: 0 }, 0);
  assert.ok(missingIntake.includes('Once there was a little'));
  assert.ok(missingIntake.endsWith('The end. Again?'));
});
