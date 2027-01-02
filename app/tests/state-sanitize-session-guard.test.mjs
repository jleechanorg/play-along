import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractSanitizeSession() {
  const start = stateSource.indexOf('export function sanitizeSession(');
  const end = stateSource.indexOf('\nexport function loadSession(', start);
  assert.ok(start >= 0 && end > start, 'sanitizeSession must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function sanitizeSession(raw: unknown): Session {', 'function sanitizeSession(raw) {')
    .replace(' as Partial<Session>', '')
    .replaceAll(' as Track', '')
    .replace(' as number', '');
  const DEFAULT_SESSION = { ageMonths: 24, track: 'communication', rung: 2, interest: 'playing together', ageKnown: false };
  const TRACKS = ['memory', 'communication', 'problem_solving', 'social_pretend'];
  const OUTCOME_RECEIPT_LIMIT = 40;
  const validOutcomeReceiptId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
  const validDeliberateAge = (age) => typeof age === 'number' && Number.isInteger(age) && age >= 6 && age <= 48;
  const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) || undefined : undefined);
  return new Function(
    'DEFAULT_SESSION', 'TRACKS', 'OUTCOME_RECEIPT_LIMIT', 'validOutcomeReceiptId', 'validDeliberateAge', 'clean',
    `${js}\nreturn sanitizeSession;`
  )(DEFAULT_SESSION, TRACKS, OUTCOME_RECEIPT_LIMIT, validOutcomeReceiptId, validDeliberateAge, clean);
}

test('sanitizeSession treats arrays (even with session-like properties) as empty defaults', () => {
  const sanitizeSession = extractSanitizeSession();
  const disguised = [];
  disguised.ageMonths = 18;
  disguised.track = 'memory';
  disguised.rung = 5;
  disguised.interest = 'trucks';
  disguised.ageKnown = true;
  for (const bad of [null, undefined, 'bad', 42, true, [], disguised]) {
    const out = sanitizeSession(bad);
    assert.equal(out.ageMonths, 24);
    assert.equal(out.track, 'communication');
    assert.equal(out.rung, 2);
    assert.equal(out.ageKnown, false);
    assert.equal(out.outcomeReceiptIds, undefined);
  }
});

test('sanitizeSession preserves valid session fields', () => {
  const sanitizeSession = extractSanitizeSession();
  const out = sanitizeSession({
    ageMonths: 18,
    track: 'memory',
    rung: 4,
    interest: 'trucks',
    ageKnown: true,
    outcomeReceiptIds: ['r1', 'bad id!', 'r2'],
  });
  assert.equal(out.ageMonths, 18);
  assert.equal(out.track, 'memory');
  assert.equal(out.rung, 4);
  assert.equal(out.interest, 'trucks');
  assert.equal(out.ageKnown, true);
  assert.deepEqual(out.outcomeReceiptIds, ['r1', 'r2']);
});
