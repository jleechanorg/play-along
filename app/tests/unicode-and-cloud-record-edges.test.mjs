import test from 'node:test';
import assert from 'node:assert/strict';
import { clipUnicodeUnits } from '../src/unicode.ts';
import {
  MAX_PAYLOAD_CHARS,
  ProgressConflictError,
  applyRecord,
  decodePayload,
  encodePayload,
  readRecord,
} from '../src/cloudRecord.ts';

test('clipUnicodeUnits handles empty strings and zero or negative budgets', () => {
  assert.equal(clipUnicodeUnits('', 10), '');
  assert.equal(clipUnicodeUnits('', 0), '');
  assert.equal(clipUnicodeUnits('hello', 0), '');
  assert.equal(clipUnicodeUnits('hello', -1), '');
  assert.equal(clipUnicodeUnits('hello', 5), 'hello');
  assert.equal(clipUnicodeUnits('hello', 3), 'hel');
});

test('clipUnicodeUnits never splits surrogate pairs and fits exact UTF-16 budgets', () => {
  // '😀' is 2 UTF-16 code units.
  assert.equal(clipUnicodeUnits('😀', 1), '');
  assert.equal(clipUnicodeUnits('😀', 2), '😀');
  assert.equal(clipUnicodeUnits('a😀b', 1), 'a');
  assert.equal(clipUnicodeUnits('a😀b', 2), 'a');
  assert.equal(clipUnicodeUnits('a😀b', 3), 'a😀');
  assert.equal(clipUnicodeUnits('a😀b', 4), 'a😀b');
  // BMP multi-byte characters are 1 UTF-16 code unit each.
  assert.equal(clipUnicodeUnits('こんにちは', 3), 'こんに');
  assert.equal(clipUnicodeUnits('café', 4), 'café');
});

test('clipUnicodeUnits replaces lone surrogates with U+FFFD while preserving valid pairs', () => {
  assert.equal(clipUnicodeUnits('\uD800', 1), '\uFFFD');
  assert.equal(clipUnicodeUnits('\uDC00', 1), '\uFFFD');
  assert.equal(clipUnicodeUnits('a\uD800b', 10), 'a\uFFFDb');
  assert.equal(clipUnicodeUnits('x\uDC00😀y', 10), 'x\uFFFD😀y');
  assert.equal(clipUnicodeUnits('x\uDC00😀y', 3), 'x\uFFFD');
  assert.equal(clipUnicodeUnits('x\uDC00😀y', 4), 'x\uFFFD😀');
  // Reversed surrogate pair is two lone surrogates, each normalized.
  assert.equal(clipUnicodeUnits('\uDC00\uD800', 2), '\uFFFD\uFFFD');
});

test('readRecord accepts null/undefined as pre-create revision 0 and rejects unsafe revisions', () => {
  assert.deepEqual(readRecord(null), { revision: 0, payload: '', deleted: false });
  assert.deepEqual(readRecord(undefined), { revision: 0, payload: '', deleted: false });

  for (const badRevision of [-1, 0, 1.1, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, '1']) {
    assert.throws(
      () => readRecord({ revision: badRevision, payload: '{}', deleted: false }),
      /Invalid cloud record/,
      `expected rejection for revision ${String(badRevision)}`,
    );
  }
  assert.deepEqual(
    readRecord({ revision: Number.MAX_SAFE_INTEGER, payload: '{}', deleted: false }),
    { revision: Number.MAX_SAFE_INTEGER, payload: '{}', deleted: false },
  );
});

test('applyRecord handles exact payload cap boundary, tombstone retries, and stale delete conflicts', () => {
  const exactCapPayload = 'a'.repeat(MAX_PAYLOAD_CHARS);
  const created = applyRecord(null, { revision: 0, payload: exactCapPayload, deleteProgress: false });
  assert.equal(created.changed, true);
  assert.equal(created.record.revision, 1);
  assert.equal(created.record.payload.length, MAX_PAYLOAD_CHARS);

  // Non-boolean deleteProgress and non-string payload are rejected as invalid saves.
  assert.throws(
    () => applyRecord(created.record, { revision: 1, payload: 'ok', deleteProgress: 'false' }),
    /Invalid save/,
  );
  assert.throws(
    () => applyRecord(created.record, { revision: 1, payload: 123, deleteProgress: false }),
    /Invalid save/,
  );

  // Tombstone creation, same-revision idempotent retry, and stale-revision conflict.
  const tombstone = applyRecord(created.record, { revision: 1, payload: '', deleteProgress: true });
  assert.equal(tombstone.changed, true);
  assert.deepEqual(tombstone.record, { revision: 2, payload: '', deleted: true });

  const sameRevRetry = applyRecord(tombstone.record, { revision: 2, payload: '', deleteProgress: true });
  assert.equal(sameRevRetry.changed, false);
  assert.deepEqual(sameRevRetry.record, tombstone.record);

  assert.throws(
    () => applyRecord(tombstone.record, { revision: 1, payload: '', deleteProgress: true }),
    (err) => err instanceof ProgressConflictError && err.code === 'progress-conflict',
  );
  assert.throws(
    () => applyRecord(tombstone.record, { revision: 1, payload: exactCapPayload, deleteProgress: false }),
    (err) => err instanceof ProgressConflictError && err.code === 'progress-conflict',
  );
});

test('decodePayload returns null for tombstones or empty payloads and sanitizes malformed JSON shapes', () => {
  assert.equal(decodePayload({ revision: 2, payload: '', deleted: true }), null);
  assert.equal(decodePayload({ revision: 2, payload: 'ignored', deleted: true }), null);
  assert.equal(decodePayload({ revision: 0, payload: '', deleted: false }), null);

  for (const raw of ['null', '123', '"hello"', '[]', '{"session":null,"conversation":"nope"}']) {
    const out = decodePayload({ revision: 1, payload: raw, deleted: false });
    assert.ok(out && typeof out === 'object');
    assert.deepEqual(out.conversation, []);
    assert.equal(typeof out.session.track, 'string');
  }
});

test('encodePayload preserves valid data and stays within MAX_PAYLOAD_CHARS even on heavy conversations', () => {
  const session = { ageMonths: 18, track: 'communication', rung: 2, interest: 'blocks' };
  const conversation = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: `Turn ${i}: ` + 'b'.repeat(2500),
  }));
  const encoded = encodePayload(session, conversation);
  assert.ok(encoded.length <= MAX_PAYLOAD_CHARS, `expected <= ${MAX_PAYLOAD_CHARS}, got ${encoded.length}`);
  const decoded = decodePayload({ revision: 1, payload: encoded, deleted: false });
  assert.equal(decoded.session.ageMonths, 18);
  assert.equal(decoded.session.interest, 'blocks');
  assert.ok(decoded.conversation.length > 0 && decoded.conversation.length <= 40);
});
