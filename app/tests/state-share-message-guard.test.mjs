import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');
const LIVE_BASE_URL = 'https://playalong-nuf24ayg7a-uc.a.run.app/';

function extractShareMessage() {
  const start = stateSource.indexOf('export function shareMessage(');
  const end = stateSource.indexOf('\n\nexport function thinkingLabel(', start);
  assert.ok(start >= 0 && end > start, 'shareMessage must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function shareMessage(session: Session, baseUrl: string): { title: string; text: string; url: string } {', 'function shareMessage(session, baseUrl) {');
  const sanitizeSession = (s) => (s && typeof s === 'object' ? s : { ageMonths: 24, ageKnown: false });
  const sharePlayLink = (s, base) => s.ageKnown === false ? base : `${base}?play=1&age=${s.ageMonths}&interest=${encodeURIComponent(s.interest || 'a favorite toy')}`;
  return new Function('sanitizeSession', 'sharePlayLink', 'LIVE_BASE_URL', `${js}\nreturn shareMessage;`)(sanitizeSession, sharePlayLink, LIVE_BASE_URL);
}

test('shareMessage falls back to LIVE_BASE_URL for non-string or blank baseUrl', () => {
  const shareMessage = extractShareMessage();
  for (const bad of [null, undefined, '', '   ', 42, {}, []]) {
    const out = shareMessage({ ageMonths: 24, ageKnown: true, interest: 'trains' }, bad);
    assert.equal(out.title, 'PlayAlong');
    assert.equal(out.url, `${LIVE_BASE_URL}?play=1&age=24&interest=trains`);
    assert.match(out.text, /24 months, into trains/);
  }
  const unknownAge = shareMessage({ ageMonths: 24, ageKnown: false }, null);
  assert.equal(unknownAge.url, LIVE_BASE_URL);
  assert.equal(unknownAge.text, 'Play a quick game together. No install, just tap:');
});

test('shareMessage trims valid baseUrl', () => {
  const shareMessage = extractShareMessage();
  const out = shareMessage({ ageMonths: 18, ageKnown: true, interest: 'blocks' }, '  https://example.test/  ');
  assert.equal(out.url, 'https://example.test/?play=1&age=18&interest=blocks');
});
