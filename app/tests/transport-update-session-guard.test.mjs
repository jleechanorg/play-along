import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const transportSource = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');

function extractUpdateSession() {
  const start = transportSource.indexOf('export function updateSession(');
  assert.ok(start >= 0, 'updateSession must exist in transport.ts');

  const fnJs = transportSource.slice(start)
    .replace(
      'export function updateSession(s: Session, text: string, outcome?: Outcome): Session {',
      'function updateSession(s, text, outcome) {'
    );

  const calls = { parseAgeMonths: [], mergeConstraints: [], interestUpdate: [], parseFlex: [] };
  const deps = {
    cleanInterestCandidate: (v) => v.trim().length > 0 && v !== 'bad',
    parseAgeMonths: (t) => { calls.parseAgeMonths.push(t); return t.includes('18 months') ? 18 : null; },
    mergeConstraints: (c, t) => { calls.mergeConstraints.push({ c, t }); return c; },
    developmentalConcern: () => false,
    medicalSignal: () => false,
    injectionSignal: () => false,
    privacySignal: () => false,
    interestUpdate: (t) => { calls.interestUpdate.push(t); return t.includes('trains') ? 'trains' : undefined; },
    parseFlex: (t) => { calls.parseFlex.push(t); return {}; },
  };

  const fn = new Function(
    ...Object.keys(deps),
    `${fnJs}\nreturn { updateSession };`
  )(...Object.values(deps));

  return { updateSession: fn.updateSession, calls };
}

test('updateSession returns nullish and non-object sessions unchanged without throwing', () => {
  const { updateSession } = extractUpdateSession();
  assert.equal(updateSession(null, 'hi'), null);
  assert.equal(updateSession(undefined, 'hi'), undefined);
  assert.equal(updateSession('bad', 'hi'), 'bad');
  assert.equal(updateSession(42, 'hi'), 42);
});

test('updateSession normalizes non-string text, interest, and constraints', () => {
  const { updateSession, calls } = extractUpdateSession();
  const s = { ageMonths: 24, track: 'communication', rung: 2, interest: 123, constraints: { bad: true } };
  const out = updateSession(s, { bad: true });
  assert.equal(out.interest, undefined);
  assert.equal(calls.parseAgeMonths[0], '');
  assert.deepEqual(calls.mergeConstraints[0], { c: undefined, t: '' });
  assert.equal(calls.interestUpdate[0], '');
  assert.equal(calls.parseFlex[0], '');
});

test('updateSession avoids NaN rung when rung is missing or non-finite', () => {
  const { updateSession } = extractUpdateSession();
  const missing = { ageMonths: 24, track: 'communication' };
  assert.equal(updateSession(missing, 'hi', 'alone').rung, 3);

  const nanRung = { ageMonths: 24, track: 'communication', rung: Number.NaN };
  assert.equal(updateSession(nanRung, 'hi', 'notyet').rung, 1);

  const highRung = { ageMonths: 24, track: 'communication', rung: 99 };
  assert.equal(updateSession(highRung, 'hi', 'alone').rung, 6);
});

test('updateSession preserves valid updates for age, rung, and interest', () => {
  const { updateSession } = extractUpdateSession();
  const s = { ageMonths: 24, track: 'communication', rung: 2, interest: 'blocks', ageKnown: false };
  const out = updateSession(s, 'she is 18 months and loves trains', 'alone');
  assert.equal(out.rung, 3);
  assert.equal(out.ageMonths, 18);
  assert.equal(out.ageKnown, true);
  assert.equal(out.interest, 'trains');
});
