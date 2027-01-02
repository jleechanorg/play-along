// Pure Firestore progress-record logic, ported from dist/persistence.mjs
// (legacy page) so the Expo/assistant-ui app can transact with the same
// demoKid/{uid} document. No Firebase import: slice 2 (cloud.ts) supplies
// sign-in + runTransaction around applyRecord; this module is the testable
// core and mirrors firestore.rules validRecord exactly:
//   { revision, payload, deleted } only, payload <= 80,000 chars,
//   create at revision 1, every write revision+1, tombstone = deleted with
//   empty payload, no hard delete (revision chain continues after delete).
import { boundConversation, sanitizeSession, type Row } from './state.ts';
import type { Session } from './transport.ts';

export interface CloudRecord { revision: number; payload: string; deleted: boolean }
export interface SaveRequest { revision: number; payload: string; deleteProgress: boolean }
export interface ApplyResult { changed: boolean; record: CloudRecord }

export const MAX_PAYLOAD_CHARS = 80000; // firestore.rules payload.size() cap

export class ProgressConflictError extends Error {
  code = 'progress-conflict' as const;
  constructor() { super('Cloud progress has changed'); }
}

// Absent document reads as revision 0 (pre-create). Anything present must
// match the rules shape or it is rejected, never partially trusted.
export function readRecord(value: unknown): CloudRecord {
  if (value == null) return { revision: 0, payload: '', deleted: false };
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid cloud record');
  const { revision, payload, deleted } = value as Partial<CloudRecord>;
  if (!Number.isSafeInteger(revision) || (revision as number) < 1
    || typeof deleted !== 'boolean' || typeof payload !== 'string'
    || (deleted ? payload !== '' : !payload.length))
    throw new Error('Invalid cloud record');
  return { revision: revision as number, payload, deleted };
}

// One transaction step: given the stored record and the revision the writer
// based its save on, produce the next record or throw progress-conflict.
// Idempotent retries (same payload already stored, e.g. response lost after
// commit) return changed:false instead of bumping the revision or
// conflicting — including a retry whose base revision is now stale.
export function applyRecord(value: unknown, save: SaveRequest): ApplyResult {
  const old = readRecord(value);
  if (!save || typeof save !== 'object') throw new Error('Invalid save');
  const { revision, payload, deleteProgress } = save;
  if (typeof deleteProgress !== 'boolean' || typeof payload !== 'string'
    || (deleteProgress ? payload !== '' : !payload.length)
    || payload.length > MAX_PAYLOAD_CHARS)
    throw new Error('Invalid save');
  if (old.revision !== revision) {
    if (!deleteProgress && !old.deleted && old.payload === payload)
      return { changed: false, record: old };
    throw new ProgressConflictError();
  }
  if (old.revision && old.deleted === deleteProgress && old.payload === payload)
    return { changed: false, record: old };
  return { changed: true, record: { revision: revision + 1, payload, deleted: deleteProgress } };
}

// Payload = JSON { session, conversation }, sanitized through the same
// helpers local persistence uses (sanitizeSession clamps age/rung/track and
// strips control chars; boundConversation caps 40 rows / 79k). The encoded
// string is then hard-checked against the 80k rules cap, dropping oldest
// conversation rows until it fits, so encode can never produce a save the
// rules would reject. Callers must not pass local-only safety/concern turns
// (they never enter conversation state; slice 2 asserts this at wiring).
export function encodePayload(session: Session, conversation: readonly Row[]): string {
  const cleanSession = sanitizeSession(session);
  let rows = boundConversation(conversation);
  let payload = JSON.stringify({ session: cleanSession, conversation: rows });
  while (payload.length > MAX_PAYLOAD_CHARS && rows.length) {
    rows = rows.slice(2);
    payload = JSON.stringify({ session: cleanSession, conversation: rows });
  }
  if (payload.length > MAX_PAYLOAD_CHARS) throw new Error('Invalid save');
  return payload;
}

// Restore path: parse + re-sanitize, so a hand-edited or stale cloud payload
// can never inject an out-of-range session or unbounded conversation.
// Returns null for a tombstone/empty payload (fresh start, keep revision).
export function decodePayload(record: CloudRecord): { session: Session; conversation: Row[] } | null {
  if (!record || typeof record !== 'object' || record.deleted || !record.payload) return null;
  if (typeof record.payload !== 'string') throw new Error('Invalid cloud record');
  let raw: unknown;
  try { raw = JSON.parse(record.payload); } catch { throw new Error('Invalid cloud record'); }
  const obj = (raw && typeof raw === 'object' ? raw : {}) as { session?: unknown; conversation?: unknown };
  return {
    session: sanitizeSession(obj.session),
    conversation: boundConversation(Array.isArray(obj.conversation) ? obj.conversation as Row[] : []),
  };
}
