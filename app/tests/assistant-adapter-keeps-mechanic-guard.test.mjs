import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractKeepsMechanic() {
  const start = adapterSource.indexOf('export function keepsMechanic(');
  const end = adapterSource.indexOf('\n\n/** Coherent replacement card:', start);
  assert.ok(start >= 0 && end > start, 'keepsMechanic must exist in assistantAdapter.ts');
  const js = adapterSource.slice(start, end)
    .replace('export function keepsMechanic(opts?: DedupeOpts): boolean {', 'function keepsMechanic(opts) {');
  const calls = { explicit: [], guarantee: [] };
  const explicitMechanicMaterialSignal = (note) => { calls.explicit.push(note); return note.includes('cushions'); };
  const guaranteeSignal = (note) => { calls.guarantee.push(note); return note.includes('promise'); };
  const keepsMechanic = new Function(
    'explicitMechanicMaterialSignal', 'guaranteeSignal',
    `${js}\nreturn keepsMechanic;`
  )(explicitMechanicMaterialSignal, guaranteeSignal);
  return { keepsMechanic, calls };
}

test('keepsMechanic rejects non-object opts and avoids coercing non-string note', () => {
  const { keepsMechanic, calls } = extractKeepsMechanic();
  for (const badOpts of [null, undefined, 'again', 42, true]) {
    assert.equal(keepsMechanic(badOpts), false);
  }
  for (const badNote of [null, undefined, 123, ['again'], { toString: () => 'again' }, true]) {
    assert.equal(keepsMechanic({ note: badNote }), false);
  }
  assert.equal(calls.explicit.length, 0);
  assert.equal(calls.guarantee.length, 0);
});

test('keepsMechanic preserves outcome, signal, replay, and quiet behavior for valid inputs', () => {
  const { keepsMechanic } = extractKeepsMechanic();
  assert.equal(keepsMechanic({ outcome: 'alone' }), true);
  assert.equal(keepsMechanic({ outcome: 'help' }), true);
  assert.equal(keepsMechanic({ note: 'freeze game with cushions' }), true);
  assert.equal(keepsMechanic({ note: 'can we play that again?' }), true);
  assert.equal(keepsMechanic({ note: 'quieter please, baby sleeping' }), true);
  assert.equal(keepsMechanic({ note: 'different game please' }), false);
  assert.equal(keepsMechanic({ note: "don't play that again" }), false);
});
