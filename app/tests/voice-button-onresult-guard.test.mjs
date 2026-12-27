import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract only: the Node suite does not mount React Native.
const source = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

function extractOnResultHandler() {
  const match = source.match(/rec\.onresult = (e => \{[\s\S]*?\n      \});/);
  assert.ok(match, 'VoiceButton rec.onresult handler must exist in App.tsx');
  return new Function('onDictate', `return (${match[1]});`);
}

test('VoiceButton rec.onresult guards missing results, missing alternatives, and non-string transcripts', () => {
  const makeHandler = extractOnResultHandler();
  const calls = [];
  const onResult = makeHandler(text => calls.push(text));

  // Missing or empty results list must not throw or call onDictate
  onResult({ results: undefined });
  onResult({ results: null });
  onResult({ results: [] });

  // Sparse / malformed result entries must be skipped safely
  onResult({ results: [undefined, null, [], [undefined], [null], [{ transcript: undefined }], [{ transcript: null }], [{ transcript: 123 }]] });
  assert.deepEqual(calls, []);

  // Valid transcript segments are concatenated while skipping malformed slots
  onResult({
    results: [
      [{ transcript: 'Hello ' }],
      undefined,
      [{ transcript: null }],
      [{ transcript: 'world' }],
    ],
  });
  assert.deepEqual(calls, ['Hello world']);
});
