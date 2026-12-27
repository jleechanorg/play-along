import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const cloudRecordSource = readFileSync(new URL('../src/cloudRecord.ts', import.meta.url), 'utf8');

function extractApplyRecord() {
  const start = cloudRecordSource.indexOf('export function applyRecord(');
  const end = cloudRecordSource.indexOf('// Payload = JSON', start);
  assert.ok(start >= 0 && end > start, 'applyRecord() must exist in cloudRecord.ts');

  const fnJs = cloudRecordSource.slice(start, end)
    .replace(
      'export function applyRecord(value: unknown, save: SaveRequest): ApplyResult {',
      'function applyRecord(value, save) {'
    );

  const MAX_PAYLOAD_CHARS = 80000;
  class ProgressConflictError extends Error {
    constructor() {
      super('Cloud progress has changed');
      this.code = 'progress-conflict';
    }
  }
  const readRecord = (value) => {
    if (value == null) return { revision: 0, payload: '', deleted: false };
    return value;
  };

  return new Function(
    'readRecord',
    'MAX_PAYLOAD_CHARS',
    'ProgressConflictError',
    `${fnJs}\nreturn applyRecord;`
  )(readRecord, MAX_PAYLOAD_CHARS, ProgressConflictError);
}

test('applyRecord rejects null, undefined, and non-object save inputs with Invalid save', () => {
  const applyRecord = extractApplyRecord();

  for (const badSave of [null, undefined, 42, 'str', true, false, []]) {
    assert.throws(
      () => applyRecord(null, badSave),
      (err) => err instanceof Error && err.message === 'Invalid save',
      `expected Invalid save for save=${JSON.stringify(badSave)}`
    );
  }
});

test('applyRecord preserves valid create, idempotent retry, conflict, and delete behavior', () => {
  const applyRecord = extractApplyRecord();

  const created = applyRecord(null, { revision: 0, payload: '{"ok":1}', deleteProgress: false });
  assert.deepEqual(created, { changed: true, record: { revision: 1, payload: '{"ok":1}', deleted: false } });

  const same = applyRecord(created.record, { revision: 1, payload: '{"ok":1}', deleteProgress: false });
  assert.deepEqual(same, { changed: false, record: created.record });

  const retry = applyRecord(created.record, { revision: 0, payload: '{"ok":1}', deleteProgress: false });
  assert.deepEqual(retry, { changed: false, record: created.record });

  assert.throws(
    () => applyRecord(created.record, { revision: 0, payload: '{"ok":2}', deleteProgress: false }),
    (err) => err && err.code === 'progress-conflict'
  );

  const deleted = applyRecord(created.record, { revision: 1, payload: '', deleteProgress: true });
  assert.deepEqual(deleted, { changed: true, record: { revision: 2, payload: '', deleted: true } });
});
