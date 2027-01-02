import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const erasureSource = readFileSync(new URL('../src/erasure.ts', import.meta.url), 'utf8');

function extractAbandonErase() {
  const start = erasureSource.indexOf('export function abandonErase(');
  assert.ok(start >= 0, 'abandonErase must exist in erasure.ts');
  const js = erasureSource.slice(start)
    .replace(
      'export function abandonErase(store: KV, marker: string, activeKeys: string[], quarantine: string, uid:string,\n  requireCurrent: () => void): void {',
      'function abandonErase(store, marker, activeKeys, quarantine, uid, requireCurrent) {'
    )
    .replace('let value: { uid?: unknown; epoch?: unknown };', 'let value;')
    .replace('let rows:string[]=[];', 'let rows=[];');
  const deps = {
    readEraseEpoch: (s, m) => Number(s.getItem(`${m}:epoch`) ?? '0'),
    abandonMarkerKey: (m) => `${m}:abandon`,
    readEraseReceipt: () => { throw new Error('invalid'); },
    advanceEraseEpoch: (s, m, prior) => { const next = prior + 1; s.setItem(`${m}:epoch`, String(next)); return next; },
  };
  return new Function(...Object.keys(deps), `${js}\nreturn abandonErase;`)(...Object.values(deps));
}

test('abandonErase throws Invalid keep recovery intent for malformed phase JSON or array', () => {
  const abandonErase = extractAbandonErase();
  for (const badPhase of ['{truncated', '[]', 'null', '42', '"str"', JSON.stringify({ uid: 'other', epoch: 0 })]) {
    const map = new Map([['m:abandon', badPhase]]);
    const store = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
    assert.throws(
      () => abandonErase(store, 'm', ['a'], 'q', 'u1', () => {}),
      /Invalid keep recovery intent/
    );
  }
});

test('abandonErase accepts valid persisted keep recovery intent and clears marker/phase', () => {
  const abandonErase = extractAbandonErase();
  const map = new Map([
    ['m', '{"raw":true}'],
    ['m:abandon', JSON.stringify({ uid: 'u1', epoch: 0 })],
    ['a', 'saved-value'],
  ]);
  const store = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  abandonErase(store, 'm', ['a'], 'q', 'u1', () => {});
  assert.equal(map.has('m'), false);
  assert.equal(map.has('m:abandon'), false);
  assert.equal(map.has('q'), true);
});
