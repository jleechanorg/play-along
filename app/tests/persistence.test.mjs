import test from 'node:test';
import assert from 'node:assert/strict';
import { readRecord, applyRecord } from '../../dist/persistence.mjs';

test('readRecord: null and undefined return empty revision-0 sentinel', () => {
  assert.deepEqual(readRecord(null), { revision: 0, payload: '', deleted: false });
  assert.deepEqual(readRecord(undefined), { revision: 0, payload: '', deleted: false });
});

test('readRecord: accepts valid active and tombstone records', () => {
  const active = readRecord({ revision: 1, payload: '{"ok":true}', deleted: false, extra: 'ignored' });
  assert.deepEqual(active, { revision: 1, payload: '{"ok":true}', deleted: false });

  const tombstone = readRecord({ revision: 42, payload: '', deleted: true });
  assert.deepEqual(tombstone, { revision: 42, payload: '', deleted: true });

  const maxSafe = readRecord({ revision: Number.MAX_SAFE_INTEGER, payload: 'a', deleted: false });
  assert.equal(maxSafe.revision, Number.MAX_SAFE_INTEGER);
});

test('readRecord: rejects malformed revisions, payloads, and flags', () => {
  const invalid = [
    { revision: 0, payload: 'x', deleted: false },
    { revision: -1, payload: 'x', deleted: false },
    { revision: 1.5, payload: 'x', deleted: false },
    { revision: NaN, payload: 'x', deleted: false },
    { revision: Infinity, payload: 'x', deleted: false },
    { revision: Number.MAX_SAFE_INTEGER + 1, payload: 'x', deleted: false },
    { revision: '1', payload: 'x', deleted: false },
    { revision: 1, payload: '', deleted: false },
    { revision: 1, payload: 'x', deleted: true },
    { revision: 1, payload: 123, deleted: false },
    { revision: 1, payload: null, deleted: true },
    { revision: 1, payload: 'x', deleted: 'false' },
    { revision: 1, payload: 'x', deleted: 0 },
  ];
  for (const bad of invalid) {
    assert.throws(() => readRecord(bad), /^Error: Invalid cloud record$/);
  }
});

test('applyRecord: create, update, tombstone delete, and recreate after delete', () => {
  const created = applyRecord(null, { revision: 0, payload: 'v1', deleteProgress: false });
  assert.deepEqual(created, {
    changed: true,
    record: { revision: 1, payload: 'v1', deleted: false },
  });

  const updated = applyRecord(created.record, { revision: 1, payload: 'v2', deleteProgress: false });
  assert.deepEqual(updated, {
    changed: true,
    record: { revision: 2, payload: 'v2', deleted: false },
  });

  const deleted = applyRecord(updated.record, { revision: 2, payload: '', deleteProgress: true });
  assert.deepEqual(deleted, {
    changed: true,
    record: { revision: 3, payload: '', deleted: true },
  });

  const recreated = applyRecord(deleted.record, { revision: 3, payload: 'v3', deleteProgress: false });
  assert.deepEqual(recreated, {
    changed: true,
    record: { revision: 4, payload: 'v3', deleted: false },
  });
});

test('applyRecord: idempotent same-revision save and tombstone delete return changed: false', () => {
  const saved = { revision: 3, payload: 'same', deleted: false };
  assert.deepEqual(
    applyRecord(saved, { revision: 3, payload: 'same', deleteProgress: false }),
    { changed: false, record: saved },
  );

  const tombstone = { revision: 5, payload: '', deleted: true };
  assert.deepEqual(
    applyRecord(tombstone, { revision: 5, payload: '', deleteProgress: true }),
    { changed: false, record: tombstone },
  );
});

test('applyRecord: stale revision with identical active payload is idempotent; all other mismatches conflict', () => {
  const current = { revision: 4, payload: 'committed', deleted: false };

  // Idempotent retry after a dropped response for an active save.
  assert.deepEqual(
    applyRecord(current, { revision: 3, payload: 'committed', deleteProgress: false }),
    { changed: false, record: current },
  );

  // Stale writer with different payload throws progress-conflict.
  assert.throws(
    () => applyRecord(current, { revision: 3, payload: 'stale', deleteProgress: false }),
    (err) => err instanceof Error && err.code === 'progress-conflict' && err.message === 'Cloud progress has changed',
  );

  // Stale delete never silently tombstones newer progress.
  assert.throws(
    () => applyRecord(current, { revision: 3, payload: '', deleteProgress: true }),
    (err) => err instanceof Error && err.code === 'progress-conflict',
  );

  // Stale delete against an already-deleted record still conflicts (deleteProgress !== false path).
  const deleted = { revision: 6, payload: '', deleted: true };
  assert.throws(
    () => applyRecord(deleted, { revision: 5, payload: '', deleteProgress: true }),
    (err) => err instanceof Error && err.code === 'progress-conflict',
  );
});

test('applyRecord: initial delete from null produces a revision-1 tombstone', () => {
  const result = applyRecord(null, { revision: 0, payload: '', deleteProgress: true });
  assert.deepEqual(result, {
    changed: true,
    record: { revision: 1, payload: '', deleted: true },
  });
});

test('applyRecord: enforces 80,000-character payload cap and save validation', () => {
  const atCap = 'x'.repeat(80000);
  const ok = applyRecord(null, { revision: 0, payload: atCap, deleteProgress: false });
  assert.equal(ok.changed, true);
  assert.equal(ok.record.payload.length, 80000);

  const invalidSaves = [
    { revision: 0, payload: 'x'.repeat(80001), deleteProgress: false },
    { revision: 0, payload: '', deleteProgress: false },
    { revision: 0, payload: 'non-empty', deleteProgress: true },
    { revision: 0, payload: 42, deleteProgress: false },
    { revision: 0, payload: 'ok', deleteProgress: 'no' },
    { revision: 0, payload: 'ok', deleteProgress: undefined },
  ];
  for (const save of invalidSaves) {
    assert.throws(() => applyRecord(null, save), /^Error: Invalid save$/);
  }
});

test('applyRecord: propagates invalid existing record error before save validation', () => {
  assert.throws(
    () => applyRecord({ revision: 0, payload: 'bad', deleted: false }, { revision: 0, payload: '', deleteProgress: false }),
    /^Error: Invalid cloud record$/,
  );
});
