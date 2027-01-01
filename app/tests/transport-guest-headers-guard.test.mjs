import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const transportSource = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');

function extractGuestHeaders() {
  const start = transportSource.indexOf('export function guestHeaders(');
  const end = transportSource.indexOf('\n\nexport function updateSession(', start);
  assert.ok(start >= 0 && end > start, 'guestHeaders must exist in transport.ts');
  const js = transportSource.slice(start, end)
    .replace('export function guestHeaders(guestId: string): Record<string, string> {', 'function guestHeaders(guestId) {');
  return new Function(`${js}\nreturn guestHeaders;`)();
}

test('guestHeaders normalizes non-string guestId to empty string', () => {
  const guestHeaders = extractGuestHeaders();
  for (const bad of [null, undefined, 42, {}, [], true]) {
    assert.deepEqual(guestHeaders(bad), {
      'Content-Type': 'application/json',
      'X-PlayAlong-Mode': 'demo',
      'X-PlayAlong-Guest-Id': '',
    });
  }
});

test('guestHeaders strips control characters/CRLF and trims valid guestId', () => {
  const guestHeaders = extractGuestHeaders();
  assert.deepEqual(guestHeaders('  guest_123\r\nX-Injected: 1\u0000  '), {
    'Content-Type': 'application/json',
    'X-PlayAlong-Mode': 'demo',
    'X-PlayAlong-Guest-Id': 'guest_123X-Injected: 1',
  });
  assert.deepEqual(guestHeaders('valid_guest_id_123456'), {
    'Content-Type': 'application/json',
    'X-PlayAlong-Mode': 'demo',
    'X-PlayAlong-Guest-Id': 'valid_guest_id_123456',
  });
});
