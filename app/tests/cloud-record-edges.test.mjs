import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PAYLOAD_CHARS,
  ProgressConflictError,
  applyRecord,
  decodePayload,
  encodePayload,
  readRecord,
} from '../src/cloudRecord.ts';

const baseSession = {
  ageMonths: 24,
  track: 'communication',
  rung: 3,
  interest: 'trains',
};

test('ProgressConflictError exposes expected Error shape and code', () => {
  const err = new ProgressConflictError();
  assert.ok(err instanceof Error);
  assert.ok(err instanceof ProgressConflictError);
  assert.equal(err.code, 'progress-conflict');
  assert.equal(err.message, 'Cloud progress has changed');
});

test('readRecord returns pre-create default for null/undefined and strips extra fields', () => {
  assert.deepEqual(readRecord(null), { revision: 0, payload: '', deleted: false });
  assert.deepEqual(readRecord(undefined), { revision: 0, payload: '', deleted: false });

  const normalized = readRecord({
    revision: 3,
    payload: '{"ok":true}',
    deleted: false,
    updatedAt: '2026-12-27T00:00:00Z',
    extra: 123,
  });
  assert.deepEqual(normalized, { revision: 3, payload: '{"ok":true}', deleted: false });
  assert.deepEqual(Object.keys(normalized).sort(), ['deleted', 'payload', 'revision']);

  const tombstone = readRecord({ revision: 1, payload: '', deleted: true, extra: 'ignored' });
  assert.deepEqual(tombstone, { revision: 1, payload: '', deleted: true });

  const maxSafe = readRecord({ revision: Number.MAX_SAFE_INTEGER, payload: 'a', deleted: false });
  assert.equal(maxSafe.revision, Number.MAX_SAFE_INTEGER);
});

test('readRecord rejects malformed revisions, types, primitives, and invalid tombstone combos', () => {
  const invalidValues = [
    42,
    'string',
    true,
    false,
    [],
    {},
    { revision: 0, payload: '', deleted: true },
    { revision: -1, payload: '', deleted: true },
    { revision: 1.5, payload: 'x', deleted: false },
    { revision: NaN, payload: 'x', deleted: false },
    { revision: Infinity, payload: 'x', deleted: false },
    { revision: -Infinity, payload: 'x', deleted: false },
    { revision: Number.MAX_SAFE_INTEGER + 1, payload: 'x', deleted: false },
    { revision: '1', payload: 'x', deleted: false },
    { revision: 1, payload: '', deleted: false },
    { revision: 1, payload: 'non-empty', deleted: true },
    { revision: 1, payload: 123, deleted: false },
    { revision: 1, payload: null, deleted: false },
    { revision: 1, payload: undefined, deleted: true },
    { revision: 1, payload: 'x', deleted: 'false' },
    { revision: 1, payload: 'x', deleted: null },
  ];

  for (const bad of invalidValues) {
    assert.throws(
      () => readRecord(bad),
      /Invalid cloud record/,
      `expected Invalid cloud record for ${String(bad)}`
    );
  }
});

test('applyRecord validates stored record first and enforces MAX_PAYLOAD_CHARS boundary', () => {
  assert.throws(
    () => applyRecord({ revision: 0, payload: 'x', deleted: false }, { revision: 0, payload: 'y', deleteProgress: false }),
    /Invalid cloud record/
  );

  const exactCap = 'a'.repeat(MAX_PAYLOAD_CHARS);
  const created = applyRecord(null, { revision: 0, payload: exactCap, deleteProgress: false });
  assert.equal(created.changed, true);
  assert.equal(created.record.revision, 1);
  assert.equal(created.record.payload.length, MAX_PAYLOAD_CHARS);

  const overCap = 'a'.repeat(MAX_PAYLOAD_CHARS + 1);
  assert.throws(
    () => applyRecord(null, { revision: 0, payload: overCap, deleteProgress: false }),
    /Invalid save/
  );
  assert.throws(
    () => applyRecord(null, { revision: 0, payload: 'ok', deleteProgress: 'false' }),
    /Invalid save/
  );
});

test('applyRecord handles tombstone create, idempotent delete, stale delete, and future-revision retry', () => {
  const firstTombstone = applyRecord(null, { revision: 0, payload: '', deleteProgress: true });
  assert.deepEqual(firstTombstone, {
    changed: true,
    record: { revision: 1, payload: '', deleted: true },
  });

  // Same-revision identical delete is an idempotent no-op.
  const sameDelete = applyRecord(firstTombstone.record, {
    revision: 1,
    payload: '',
    deleteProgress: true,
  });
  assert.deepEqual(sameDelete, {
    changed: false,
    record: firstTombstone.record,
  });

  // Stale delete against an existing tombstone still conflicts.
  assert.throws(
    () => applyRecord(firstTombstone.record, { revision: 0, payload: '', deleteProgress: true }),
    (err) => err instanceof ProgressConflictError && err.code === 'progress-conflict'
  );

  // Recreate after tombstone advances revision.
  const recreated = applyRecord(firstTombstone.record, {
    revision: 1,
    payload: '{"recreated":true}',
    deleteProgress: false,
  });
  assert.deepEqual(recreated, {
    changed: true,
    record: { revision: 2, payload: '{"recreated":true}', deleted: false },
  });

  // Revision mismatch with identical non-deleted payload is idempotent even if save.revision is ahead.
  const futureSame = applyRecord(recreated.record, {
    revision: 5,
    payload: '{"recreated":true}',
    deleteProgress: false,
  });
  assert.deepEqual(futureSame, { changed: false, record: recreated.record });

  // Revision mismatch with different payload conflicts.
  assert.throws(
    () => applyRecord(recreated.record, { revision: 5, payload: '{"recreated":false}', deleteProgress: false }),
    (err) => err instanceof ProgressConflictError && err.code === 'progress-conflict'
  );
});

test('encodePayload trims oldest pairs to stay within MAX_PAYLOAD_CHARS and handles escaped text', () => {
  const empty = encodePayload(baseSession, []);
  assert.ok(empty.length <= MAX_PAYLOAD_CHARS);
  const emptyDecoded = JSON.parse(empty);
  assert.deepEqual(emptyDecoded.conversation, []);

  // Quote/backslash-heavy text passes the raw row cap but expands past MAX_PAYLOAD_CHARS in JSON.
  const heavyRows = Array.from({ length: 39 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `row-${i}:` + '"\\'.repeat(595),
  }));
  const encoded = encodePayload(
    { ageMonths: 2, track: 'bad-track', rung: 99, interest: '  dinosaurs\u0000\u0007 ' },
    heavyRows
  );
  assert.ok(encoded.length <= MAX_PAYLOAD_CHARS, `encoded length ${encoded.length} exceeded ${MAX_PAYLOAD_CHARS}`);

  const parsed = JSON.parse(encoded);
  assert.equal(parsed.session.ageMonths, 6);
  assert.equal(parsed.session.track, 'communication');
  assert.equal(parsed.session.rung, 6);
  assert.equal(parsed.session.interest, 'dinosaurs');
  assert.ok(parsed.conversation.length > 0 && parsed.conversation.length < heavyRows.length, 'expected oldest rows to be dropped');
  assert.ok(parsed.conversation.at(-1).text.startsWith('row-38:'));
});

test('decodePayload handles tombstone precedence, non-object JSON roots, and partial shapes', () => {
  // Deleted flag takes precedence even if payload is non-empty.
  assert.equal(decodePayload({ revision: 2, payload: '{"session":{},"conversation":[]}', deleted: true }), null);
  assert.equal(decodePayload({ revision: 2, payload: '', deleted: false }), null);

  for (const scalarJson of ['"hello"', '123', 'true', 'false', 'null', '[]']) {
    const out = decodePayload({ revision: 3, payload: scalarJson, deleted: false });
    assert.ok(out, `expected object for JSON root ${scalarJson}`);
    assert.equal(out.session.track, 'communication');
    assert.deepEqual(out.conversation, []);
  }

  const badConv = decodePayload({
    revision: 4,
    payload: JSON.stringify({
      session: { ageMonths: 18, track: 'memory', rung: 2, interest: 'blocks', ageKnown: true },
      conversation: 'not-an-array',
    }),
    deleted: false,
  });
  assert.equal(badConv.session.ageMonths, 18);
  assert.equal(badConv.session.track, 'memory');
  assert.deepEqual(badConv.conversation, []);

  const missingSession = decodePayload({
    revision: 5,
    payload: JSON.stringify({
      session: null,
      conversation: [
        { role: 'tool', text: 'ignore' },
        { role: 'user', text: 'hello' },
        { role: 'assistant', text: 'try this', gameTitle: 'Block Tower' },
      ],
    }),
    deleted: false,
  });
  assert.equal(missingSession.session.ageMonths, 24);
  assert.equal(missingSession.conversation.length, 2);
  assert.equal(missingSession.conversation[1].gameTitle, 'Block Tower');
});
