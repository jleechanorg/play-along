import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const streamingSource = readFileSync(new URL('../src/streaming.ts', import.meta.url), 'utf8');

function extractHandle() {
  const start = streamingSource.indexOf('  const handle = (ev: SseEvent): Answer | null => {');
  const end = streamingSource.indexOf('\n  let settled: Answer | null = null;');
  assert.ok(start >= 0 && end > start, 'handle() must exist in runStreamingTurn');
  const js = streamingSource.slice(start, end)
    .replace('const handle = (ev: SseEvent): Answer | null => {', 'const handle = (ev) => {')
    .replace(/ as \{ text\?: unknown \} \| null/g, '')
    .replace(/ as \{ error\?: unknown \}/g, '');

  return new Function(
    'deps',
    'parseAnswer',
    'RetractError',
    `let shown = ''; let sentencesShown = 0;\n${js}\nreturn handle;`,
  );
}

test('streaming handle guards preview, partial, and sentence against null and non-object JSON', () => {
  const makeHandle = extractHandle();
  class RetractError extends Error {}
  const parseAnswer = (data) => JSON.parse(data);

  const previews = [];
  const partials = [];
  const sentences = [];
  const handle = makeHandle(
    {
      onPreview: (t) => previews.push(t),
      onPartial: (t) => partials.push(t),
      onSentence: (t) => sentences.push(t),
    },
    parseAnswer,
    RetractError,
  );

  for (const event of ['preview', 'partial', 'sentence']) {
    for (const bad of ['null', 'false', '123', '"text"', '[]', '{}', '{"text":""}', '{"text":"   "}', '{"text":42}']) {
      assert.throws(
        () => handle({ event, data: bad }),
        (err) => err instanceof Error && err.name === 'Error' && err.message === `bad ${event} shape`,
        `expected bad ${event} shape for ${bad}`,
      );
    }
  }

  assert.equal(handle({ event: 'preview', data: '{"text":"Thinking..."}' }), null);
  assert.equal(handle({ event: 'partial', data: '{"text":"Try"}' }), null);
  assert.equal(handle({ event: 'sentence', data: '{"text":"Try this."}' }), null);
  assert.deepEqual(previews, ['Thinking...']);
  assert.deepEqual(partials, ['Try']);
  assert.deepEqual(sentences, ['Try this.']);
});
