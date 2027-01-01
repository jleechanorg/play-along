import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractNumericHelpers() {
  const rStart = stateSource.indexOf('export function resetTap(');
  const rEnd = stateSource.indexOf('\n\n// Share-link parity', rStart);
  assert.ok(rStart >= 0 && rEnd > rStart, 'resetTap must exist in state.ts');
  const rJs = stateSource.slice(rStart, rEnd).replace(
    'export function resetTap(armedAt: number | null, now: number): { armedAt: number | null; confirmed: boolean } {',
    'function resetTap(armedAt, now) {'
  );

  const pStart = stateSource.indexOf('export function sessionProgress(');
  const pEnd = stateSource.indexOf('\n\n// Native persistence', pStart);
  assert.ok(pStart >= 0 && pEnd > pStart, 'sessionProgress must exist in state.ts');
  const pJs = stateSource.slice(pStart, pEnd).replace(
    'export function sessionProgress(turns: number): string {',
    'function sessionProgress(turns) {'
  );

  const tStart = stateSource.indexOf('export function thinkingLabel(');
  assert.ok(tStart >= 0, 'thinkingLabel must exist in state.ts');
  const tJs = stateSource.slice(tStart).replace(
    'export function thinkingLabel(elapsedMs: number): string {',
    'function thinkingLabel(elapsedMs) {'
  );

  return new Function(`${rJs}\n${pJs}\n${tJs}\nreturn { resetTap, sessionProgress, thinkingLabel };`)();
}

test('resetTap rejects backward clock jumps, non-number armedAt, and non-finite now', () => {
  const { resetTap } = extractNumericHelpers();
  assert.deepEqual(resetTap(10000, 1000), { armedAt: 1000, confirmed: false });
  assert.deepEqual(resetTap('1000', 2000), { armedAt: 2000, confirmed: false });
  assert.deepEqual(resetTap(Number.NaN, 2000), { armedAt: 2000, confirmed: false });
  assert.deepEqual(resetTap(1000, Number.NaN), { armedAt: null, confirmed: false });
  assert.deepEqual(resetTap(1000, Number.POSITIVE_INFINITY), { armedAt: null, confirmed: false });
  assert.deepEqual(resetTap(1000, 6000), { armedAt: null, confirmed: true });
  assert.deepEqual(resetTap(1000, 6001), { armedAt: 6001, confirmed: false });
});

test('sessionProgress normalizes non-finite, non-number, and fractional turns', () => {
  const { sessionProgress } = extractNumericHelpers();
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, undefined, null, '2', -1, 0]) {
    assert.match(sessionProgress(bad), /^Session: first game ready\./);
  }
  assert.match(sessionProgress(1.9), /^Session: 1 turn played/);
  assert.match(sessionProgress(2.9), /^Session: 2 turns played/);
});

test('thinkingLabel defaults invalid or negative elapsedMs to initial label', () => {
  const { thinkingLabel } = extractNumericHelpers();
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, undefined, null, '5000', -100, 0]) {
    assert.equal(thinkingLabel(bad), 'Thinking…');
  }
  assert.match(thinkingLabel(1200), /picking one game/);
  assert.match(thinkingLabel(3000), /almost there/);
  assert.match(thinkingLabel(6000), /keep playing/);
});
