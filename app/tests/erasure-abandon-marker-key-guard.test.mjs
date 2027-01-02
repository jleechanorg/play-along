import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const erasureSource = readFileSync(new URL('../src/erasure.ts', import.meta.url), 'utf8');

function extractAbandonMarkerKey() {
  const start = erasureSource.indexOf('export const abandonMarkerKey =');
  const end = erasureSource.indexOf('\nfunction assertNotAbandoning(', start);
  assert.ok(start >= 0 && end > start, 'abandonMarkerKey must exist in erasure.ts');
  const js = erasureSource.slice(start, end)
    .replace('export const abandonMarkerKey = (marker:string)=>{', 'const abandonMarkerKey = (marker)=>{');
  return new Function(`${js}\nreturn abandonMarkerKey;`)();
}

test('abandonMarkerKey rejects non-string and blank markers', () => {
  const abandonMarkerKey = extractAbandonMarkerKey();
  for (const bad of [null, undefined, '', '   ', 42, {}, [], true]) {
    assert.throws(() => abandonMarkerKey(bad), /Invalid erase marker/);
  }
});

test('abandonMarkerKey appends :abandon for valid string marker', () => {
  const abandonMarkerKey = extractAbandonMarkerKey();
  assert.equal(abandonMarkerKey('playalong:erase:v1'), 'playalong:erase:v1:abandon');
});
