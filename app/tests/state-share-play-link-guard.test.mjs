import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');
const LIVE_BASE_URL = 'https://playalong-nuf24ayg7a-uc.a.run.app/';

function extractSharePlayLink() {
  const start = stateSource.indexOf('export function sharePlayLink(');
  const end = stateSource.indexOf('\n\n// Bounded conversation copy', start);
  assert.ok(start >= 0 && end > start, 'sharePlayLink must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function sharePlayLink(session: Session, baseUrl: string): string {', 'function sharePlayLink(session, baseUrl) {');
  const sanitizeSession = (s) => (s && typeof s === 'object' ? s : { ageMonths: 24, ageKnown: false });
  return new Function('sanitizeSession', 'LIVE_BASE_URL', `${js}\nreturn sharePlayLink;`)(sanitizeSession, LIVE_BASE_URL);
}

test('sharePlayLink falls back to LIVE_BASE_URL for non-string or blank baseUrl', () => {
  const sharePlayLink = extractSharePlayLink();
  for (const bad of [null, undefined, '', '   ', 42, {}, []]) {
    assert.equal(sharePlayLink({ ageMonths: 24, ageKnown: false }, bad), LIVE_BASE_URL);
    assert.equal(
      sharePlayLink({ ageMonths: 24, ageKnown: true, interest: 'trains' }, bad),
      `${LIVE_BASE_URL}?play=1&age=24&interest=trains`
    );
  }
});

test('sharePlayLink trims valid baseUrl and preserves query encoding', () => {
  const sharePlayLink = extractSharePlayLink();
  assert.equal(
    sharePlayLink({ ageMonths: 18, ageKnown: false }, '  https://example.test/  '),
    'https://example.test/'
  );
  assert.equal(
    sharePlayLink({ ageMonths: 18, ageKnown: true, interest: 'pretend soup' }, '  https://example.test/  '),
    'https://example.test/?play=1&age=18&interest=pretend%20soup'
  );
});
