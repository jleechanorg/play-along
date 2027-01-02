import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const streamingSource = readFileSync(new URL('../src/streaming.ts', import.meta.url), 'utf8');

function extractParseSseBlock() {
  const start = streamingSource.indexOf('function parseSseBlock(');
  const end = streamingSource.indexOf('\n\n/** A stream was attempted', start);
  assert.ok(start >= 0 && end > start, 'parseSseBlock must exist in streaming.ts');
  const js = streamingSource.slice(start, end)
    .replace('function parseSseBlock(block: string): SseEvent | null {', 'function parseSseBlock(block) {')
    .replace('const data: string[] = [];', 'const data = [];');
  return new Function(`${js}\nreturn parseSseBlock;`)();
}

test('parseSseBlock returns null for non-string or empty blocks', () => {
  const parseSseBlock = extractParseSseBlock();
  for (const bad of [null, undefined, '', 42, {}, []]) {
    assert.equal(parseSseBlock(bad), null);
  }
});

test('parseSseBlock defaults blank event name to message and joins multiline data', () => {
  const parseSseBlock = extractParseSseBlock();
  assert.deepEqual(parseSseBlock('event:   \ndata: line1\ndata: line2'), {
    event: 'message',
    data: 'line1\nline2',
  });
  assert.deepEqual(parseSseBlock('event: token\nevent:\ndata: reset'), {
    event: 'message',
    data: 'reset',
  });
  assert.deepEqual(parseSseBlock(': keepalive\nevent: done\ndata: ok'), {
    event: 'done',
    data: 'ok',
  });
});
