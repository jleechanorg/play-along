import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const stateSource = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8');

function extractLoadGuestId() {
  const start = stateSource.indexOf('export function validGuestId(');
  const end = stateSource.indexOf('\n\nexport const validDeliberateAge =', start);
  assert.ok(start >= 0 && end > start, 'loadGuestId helpers must exist in state.ts');
  const js = stateSource.slice(start, end)
    .replace('export function validGuestId(id: unknown): id is string {', 'function validGuestId(id) {')
    .replace('const newGuestId = (makeId: () => string) => {', 'const newGuestId = (makeId) => {')
    .replace('export function loadGuestId(store: KV, makeId: () => string): string {', 'function loadGuestId(store, makeId) {');
  return new Function('GUEST_KEY', `${js}\nreturn { validGuestId, loadGuestId };`)('playalong:guest-id');
}

test('loadGuestId returns valid 16-char fallback when makeId is missing or returns non-string', () => {
  const { loadGuestId, validGuestId } = extractLoadGuestId();
  const emptyStore = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  for (const badMakeId of [null, undefined, () => null, () => undefined, () => 42, () => ({})]) {
    const id = loadGuestId(emptyStore, badMakeId);
    assert.equal(typeof id, 'string');
    assert.equal(id.length, 16);
    assert.equal(validGuestId(id), true);
  }
});

test('loadGuestId sanitizes and preserves valid stored or generated ids', () => {
  const { loadGuestId, validGuestId } = extractLoadGuestId();
  const saved = [];
  const store = {
    getItem: () => null,
    setItem: (k, v) => saved.push([k, v]),
    removeItem: () => {},
  };
  const id = loadGuestId(store, () => 'abc!@#def_123-xyz');
  assert.equal(id, 'abcdef_123-xyz00');
  assert.equal(validGuestId(id), true);
  assert.equal(saved.length, 1);

  const validStored = 'stored_guest_id_123456';
  const storedStore = { getItem: () => validStored, setItem: () => { throw new Error('should not write'); }, removeItem: () => {} };
  assert.equal(loadGuestId(storedStore, () => 'unused'), validStored);
});
