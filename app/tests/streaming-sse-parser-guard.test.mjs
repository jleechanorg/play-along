import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const streamingSource = readFileSync(new URL('../src/streaming.ts', import.meta.url), 'utf8');

function extractSseParser() {
  const start = streamingSource.indexOf('export class SseParser');
  const end = streamingSource.indexOf('\n\n/** A stream was attempted', start);
  assert.ok(start >= 0 && end > start, 'SseParser and parseSseBlock must exist in streaming.ts');
  const js = streamingSource.slice(start, end)
    .replace('export class SseParser {', 'class SseParser {')
    .replace('private buf = \'\';', 'buf = \'\';')
    .replace('push(chunk: string): SseEvent[] {', 'push(chunk) {')
    .replace('const out: SseEvent[] = [];', 'const out = [];')
    .replace('flush(): SseEvent[] {', 'flush() {')
    .replace('function parseSseBlock(block: string): SseEvent | null {', 'function parseSseBlock(block) {')
    .replace('const data: string[] = [];', 'const data = [];');
  return new Function(`${js}\nreturn SseParser;`)();
}

test('SseParser.push ignores non-string and empty chunks without corrupting buffer', () => {
  const SseParser = extractSseParser();
  const parser = new SseParser();
  for (const bad of [null, undefined, '', 42, {}, [], true]) {
    assert.deepEqual(parser.push(bad), []);
  }
  assert.deepEqual(parser.flush(), []);
});

test('SseParser.push preserves valid events when non-string chunks occur mid-stream', () => {
  const SseParser = extractSseParser();
  const parser = new SseParser();
  assert.deepEqual(parser.push('event: token\r'), []);
  assert.deepEqual(parser.push(null), []);
  assert.deepEqual(parser.push(undefined), []);
  const events = parser.push('\ndata: hello\r\n\r\n');
  assert.deepEqual(events, [{ event: 'token', data: 'hello' }]);
  assert.deepEqual(parser.flush(), []);
});

test('SseParser.flush parses trailing event without blank line and ignores comments', () => {
  const SseParser = extractSseParser();
  const parser = new SseParser();
  assert.deepEqual(parser.push(': keepalive\n\n'), []);
  assert.deepEqual(parser.push('data: final'), []);
  assert.deepEqual(parser.flush(), [{ event: 'message', data: 'final' }]);
});
