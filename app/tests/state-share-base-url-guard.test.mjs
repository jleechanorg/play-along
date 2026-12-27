import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractShareBaseUrl() {
  const constStart = stateSource.indexOf('export const LIVE_BASE_URL = ');
  const start = stateSource.indexOf('export function shareBaseUrl(');
  const end = stateSource.indexOf('\nexport function shareMessage(');
  assert.ok(constStart >= 0, 'LIVE_BASE_URL must exist in state.ts');
  assert.ok(start >= 0 && end > start, 'shareBaseUrl() must exist in state.ts');

  const constLine = stateSource.slice(constStart, stateSource.indexOf('\n', constStart))
    .replace('export const ', 'const ');
  const fnJs = stateSource.slice(start, end)
    .replace(
      'export function shareBaseUrl(platform: string, origin?: string): string {',
      'function shareBaseUrl(platform, origin) {'
    );
  return new Function(`${constLine}\n${fnJs}\nreturn { LIVE_BASE_URL, shareBaseUrl };`)();
}

test('shareBaseUrl falls back to LIVE_BASE_URL for non-string or blank web origins', () => {
  const { LIVE_BASE_URL, shareBaseUrl } = extractShareBaseUrl();

  for (const badOrigin of [undefined, null, '', '   ', '\t\n', 42, true, {}, []]) {
    assert.equal(
      shareBaseUrl('web', badOrigin),
      LIVE_BASE_URL,
      `expected LIVE_BASE_URL for origin=${String(badOrigin)}`
    );
  }
});

test('shareBaseUrl normalizes valid web origins and falls back on non-web platforms', () => {
  const { LIVE_BASE_URL, shareBaseUrl } = extractShareBaseUrl();

  assert.equal(shareBaseUrl('web', 'https://example.com'), 'https://example.com/');
  assert.equal(shareBaseUrl('web', 'https://example.com/'), 'https://example.com/');
  assert.equal(shareBaseUrl('web', '  https://preview.example.com  '), 'https://preview.example.com/');

  assert.equal(shareBaseUrl('ios', 'https://example.com'), LIVE_BASE_URL);
  assert.equal(shareBaseUrl('android', 'https://example.com'), LIVE_BASE_URL);
  assert.equal(shareBaseUrl(undefined, 'https://example.com'), LIVE_BASE_URL);
});
