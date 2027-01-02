import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const crSource = readFileSync(new URL('../src/cloudRecord.ts', import.meta.url), 'utf8');

function extractReadRecord() {
  const start = crSource.indexOf('export function readRecord(');
  const end = crSource.indexOf('\n\n// One transaction step:', start);
  assert.ok(start >= 0 && end > start, 'readRecord must exist in cloudRecord.ts');
  const js = crSource.slice(start, end)
    .replace('export function readRecord(value: unknown): CloudRecord {', 'function readRecord(value) {')
    .replace(' as Partial<CloudRecord>', '')
    .replace(' as number', '')
    .replace(' as number', '');
  return new Function(`${js}\nreturn readRecord;`)();
}

test('readRecord returns pre-create default for nullish values', () => {
  const readRecord = extractReadRecord();
  assert.deepEqual(readRecord(null), { revision: 0, payload: '', deleted: false });
  assert.deepEqual(readRecord(undefined), { revision: 0, payload: '', deleted: false });
});

test('readRecord rejects primitives, arrays (even with matching fields), and malformed objects', () => {
  const readRecord = extractReadRecord();
  const disguisedArray = [];
  disguisedArray.revision = 1;
  disguisedArray.payload = '{"ok":true}';
  disguisedArray.deleted = false;
  for (const bad of [
    'bad',
    42,
    true,
    [],
    disguisedArray,
    {},
    { revision: 0, payload: 'x', deleted: false },
    { revision: 1.5, payload: 'x', deleted: false },
    { revision: 1, payload: '', deleted: false },
    { revision: 1, payload: 'x', deleted: true },
    { revision: 1, payload: 123, deleted: false },
    { revision: 1, payload: 'x', deleted: 'false' },
  ]) {
    assert.throws(() => readRecord(bad), /Invalid cloud record/);
  }
});

test('readRecord accepts valid live records and tombstones', () => {
  const readRecord = extractReadRecord();
  assert.deepEqual(
    readRecord({ revision: 2, payload: '{"ok":true}', deleted: false }),
    { revision: 2, payload: '{"ok":true}', deleted: false }
  );
  assert.deepEqual(
    readRecord({ revision: 3, payload: '', deleted: true }),
    { revision: 3, payload: '', deleted: true }
  );
});
