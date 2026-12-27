import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const cloudRecordSource = readFileSync(new URL('../src/cloudRecord.ts', import.meta.url), 'utf8');

function extractDecodePayload(deps) {
  const start = cloudRecordSource.indexOf('export function decodePayload(');
  assert.ok(start >= 0, 'decodePayload() must exist in cloudRecord.ts');

  const fnJs = cloudRecordSource.slice(start)
    .replace(
      'export function decodePayload(record: CloudRecord): { session: Session; conversation: Row[] } | null {',
      'function decodePayload(record) {'
    )
    .replace('let raw: unknown;', 'let raw;')
    .replace(
      'const obj = (raw && typeof raw === \'object\' ? raw : {}) as { session?: unknown; conversation?: unknown };',
      'const obj = (raw && typeof raw === \'object\' ? raw : {});'
    )
    .replace('Array.isArray(obj.conversation) ? obj.conversation as Row[] : []', 'Array.isArray(obj.conversation) ? obj.conversation : []');

  return new Function('sanitizeSession', 'boundConversation', `${fnJs}\nreturn decodePayload;`)(
    deps.sanitizeSession,
    deps.boundConversation
  );
}

const deps = {
  sanitizeSession: (s) => (s && typeof s === 'object' ? { ...s } : { ageMonths: 24, track: 'communication', rung: 2, interest: 'playing together', ageKnown: false }),
  boundConversation: (rows) => (Array.isArray(rows) ? rows : []),
};

test('decodePayload returns null for null, undefined, non-object, deleted, or empty-payload records', () => {
  const decodePayload = extractDecodePayload(deps);

  for (const bad of [null, undefined, 42, 'str', true, { revision: 1, payload: 'x', deleted: true }, { revision: 1, payload: '', deleted: false }]) {
    assert.equal(decodePayload(bad), null, `expected null for record=${JSON.stringify(bad)}`);
  }
});

test('decodePayload rejects non-string truthy payloads and malformed JSON', () => {
  const decodePayload = extractDecodePayload(deps);

  for (const badPayload of [123, true, {}, ['x']]) {
    assert.throws(
      () => decodePayload({ revision: 1, payload: badPayload, deleted: false }),
      /Invalid cloud record/,
      `expected Invalid cloud record for payload=${JSON.stringify(badPayload)}`
    );
  }
  assert.throws(
    () => decodePayload({ revision: 1, payload: '{not json', deleted: false }),
    /Invalid cloud record/
  );
});

test('decodePayload preserves valid session and conversation decoding', () => {
  const decodePayload = extractDecodePayload(deps);
  const payload = JSON.stringify({
    session: { ageMonths: 30, track: 'communication', rung: 3, interest: 'blocks', ageKnown: true },
    conversation: [{ role: 'user', text: 'hi' }],
  });

  const out = decodePayload({ revision: 2, payload, deleted: false });
  assert.deepEqual(out.session, { ageMonths: 30, track: 'communication', rung: 3, interest: 'blocks', ageKnown: true });
  assert.deepEqual(out.conversation, [{ role: 'user', text: 'hi' }]);
});
