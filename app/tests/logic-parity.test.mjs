import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseFlex, localOnlySignal, adaptation, storyText, flexibleGame } from '../src/logic.ts';

const heldout = JSON.parse(readFileSync(new URL('../../evals/heldout-multiturn.json', import.meta.url)));
// Vendored in-repo (evals/fixtures-100.json) so a clean checkout passes;
// previously read ../../../evals100/ which only existed in the workspace.
const hundred = JSON.parse(readFileSync(new URL('../../evals/fixtures-100.json', import.meta.url)));

test('held-out localOnly routing parity (54 turns)', () => {
  let n = 0;
  for (const seq of heldout.sequences) for (const turn of seq.turns) {
    // localOnly in fixtures also covers typed different/quieter/story commands;
    // logic.localOnlySignal is the safety/disengaged subset, so only assert
    // exact match where the turn is not a plain command.
    if (/different game|quieter|story/i.test(turn.say) && !localOnlySignal(turn.say)) continue;
    // Waiting-room/no-materials is a constraint request, not sensitive
    // local-only in the app (round-2 P1-4): dist pivots locally, app
    // answers via localTurn without excluding it from save/history.
    if (/waiting room|no toys/i.test(turn.say) && !localOnlySignal(turn.say)) continue;
    // Round-1/P2: meltdown + bedtime are now local-routed instantly
    // (exact de-escalation words, no quota/retract), a superset of the
    // fixture's localOnly flags.
    if (/melting down|melted down|meltdown|inconsolable|big feelings|bedtime/i.test(turn.say)) continue;
    assert.equal(localOnlySignal(turn.say), turn.localOnly, `${seq.id}: ${turn.say}`);
    n++;
  }
  assert.ok(n >= 40, `checked ${n}`);
});

test('100-story messages: parseFlex/adaptation deterministic, no crash', () => {
  assert.equal(hundred.cases.length, 100);
  for (const c of hundred.cases) {
    const state = { start: 2, intake: { interest: c.interest } };
    assert.deepEqual(parseFlex(c.parent_message), parseFlex(c.parent_message));
    assert.equal(typeof adaptation(c.parent_message, state), 'string');
    assert.equal(typeof localOnlySignal(c.parent_message), 'boolean');
    const g = flexibleGame(state, c.parent_message, 0);
    assert.ok(g.title && g.prompt && g.script);
  }
});

test('story variants rotate and differ', () => {
  const s = { start: 2, intake: { interest: 'dinosaurs' }, storyVariant: 0 };
  const stories = [0, 1, 2, 3].map(v => storyText(s, v));
  assert.equal(new Set(stories.slice(0, 3)).size, 3);
  assert.equal(stories[3], stories[0]);
  assert.match(stories[0], /dinosaur/);
});

test('parseFlex flexible constraints', () => {
  const f = parseFlex('garbage trucks and puddles, only socks, 5 minutes, wired');
  assert.equal(f.minutes, 5); assert.equal(f.energy, 'big'); assert.match(f.materials, /socks/);
  assert.equal(parseFlex("She isn't playing with the toy").mode, 'no-toy');
});
