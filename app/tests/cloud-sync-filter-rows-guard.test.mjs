import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const cloudSyncSource = readFileSync(new URL('../src/cloudSync.ts', import.meta.url), 'utf8');

function extractFilterSyncRows({
  localTurnSignal = (t) => /\b(?:911|poison|emergency)\b/i.test(t),
  sensitiveReplySignal = (t) => /\b(?:call 911|poison control)\b/i.test(t),
} = {}) {
  const start = cloudSyncSource.indexOf('export function filterSyncRows(');
  const end = cloudSyncSource.indexOf('\n\nconst pendingKey', start);
  assert.ok(start >= 0 && end > start, 'filterSyncRows() must exist in cloudSync.ts');

  const fnJs = cloudSyncSource.slice(start, end)
    .replace(
      'export function filterSyncRows(rows: readonly Row[]): Row[] {',
      'function filterSyncRows(rows) {'
    )
    .replace('const out: Row[] = [];', 'const out = [];');

  return new Function(
    'localTurnSignal',
    'sensitiveReplySignal',
    `${fnJs}\nreturn filterSyncRows;`
  )(localTurnSignal, sensitiveReplySignal);
}

test('filterSyncRows returns empty array for non-array inputs', () => {
  const filterSyncRows = extractFilterSyncRows();
  for (const bad of [null, undefined, 'rows', 42, true, false, {}]) {
    assert.deepEqual(filterSyncRows(bad), [], `expected [] for ${JSON.stringify(bad)}`);
  }
});

test('filterSyncRows skips null/non-object entries and guards non-string text', () => {
  const filterSyncRows = extractFilterSyncRows({
    localTurnSignal: (t) => {
      if (typeof t !== 'string') throw new TypeError('expected string');
      return /emergency/i.test(t);
    },
    sensitiveReplySignal: (t) => {
      if (typeof t !== 'string') throw new TypeError('expected string');
      return /call 911/i.test(t);
    },
  });

  const rows = [
    null,
    undefined,
    'str',
    42,
    { role: 'user', text: 'normal turn' },
    { role: 'assistant', text: 'normal reply' },
    { role: 'user', text: null },
    { role: 'assistant', text: null },
    { role: 'user', text: 'emergency help' },
    { role: 'assistant', text: 'dropped reply' },
    { role: 'user', text: 'benign question' },
    { role: 'assistant', text: 'call 911 now' },
    { role: 'user', text: 'afterwards' },
  ];

  assert.deepEqual(filterSyncRows(rows), [
    { role: 'user', text: 'normal turn' },
    { role: 'assistant', text: 'normal reply' },
    { role: 'user', text: null },
    { role: 'assistant', text: null },
    { role: 'user', text: 'afterwards' },
  ]);
});
