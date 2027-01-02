import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractBusyHelpers() {
  const start = adapterSource.indexOf('export class ChatHttpError');
  const end = adapterSource.indexOf('\n/** Backoff before each busy retry', start);
  assert.ok(start >= 0 && end > start, 'ChatHttpError and isBusyError must exist in assistantAdapter.ts');
  const js = adapterSource.slice(start, end)
    .replace('export class ChatHttpError extends Error {', 'class ChatHttpError extends Error {')
    .replace('  status: number;\n', '')
    .replace('constructor(status: number, message: string) {', 'constructor(status, message) {')
    .replace('export const isBusyError = (e: unknown): boolean =>', 'const isBusyError = (e) =>');
  return new Function(`${js}\nreturn { ChatHttpError, isBusyError };`)();
}

test('isBusyError rejects non-ChatHttpError, wrong status, and non-string message coercion', () => {
  const { ChatHttpError, isBusyError } = extractBusyHelpers();
  for (const bad of [null, undefined, 'busy', 429, new Error('busy'), new ChatHttpError(500, 'busy'), new ChatHttpError(429, 'quota exceeded')]) {
    assert.equal(isBusyError(bad), false);
  }
  const coerced = new ChatHttpError(429, 'normal');
  coerced.message = { toString: () => 'busy' };
  assert.equal(isBusyError(coerced), false);
});

test('isBusyError matches ChatHttpError 429 with busy message case-insensitively', () => {
  const { ChatHttpError, isBusyError } = extractBusyHelpers();
  assert.equal(isBusyError(new ChatHttpError(429, 'Server is busy, try again')), true);
  assert.equal(isBusyError(new ChatHttpError(429, 'BUSY')), true);
});
