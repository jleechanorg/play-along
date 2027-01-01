import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const adapterSource = readFileSync(new URL('../src/assistantAdapter.ts', import.meta.url), 'utf8');

function extractCleanCardText() {
  const start = adapterSource.indexOf('export function cleanCardText(');
  const end = adapterSource.indexOf('\n\nexport interface DedupeOpts', start);
  assert.ok(start >= 0 && end > start, 'cleanCardText must exist in assistantAdapter.ts');

  const fnJs = adapterSource.slice(start, end)
    .replace(
      'export function cleanCardText(text: string): string {',
      'function cleanCardText(text) {'
    )
    .replace('(_m, v: string) =>', '(_m, v) =>')
    .replace('(_m, pron: string, v: string) =>', '(_m, pron, v) =>');

  return new Function(`${fnJs}\nreturn { cleanCardText };`)();
}

test('cleanCardText returns empty string for non-string or blank inputs', () => {
  const { cleanCardText } = extractCleanCardText();
  for (const bad of [null, undefined, 42, {}, [], true, '', '   ', '\t\n']) {
    assert.equal(cleanCardText(bad), '');
  }
});

test('cleanCardText preserves meta-instruction cleanup and punctuation fixes', () => {
  const { cleanCardText } = extractCleanCardText();
  assert.equal(
    cleanCardText('Same mission game as last time, add one two-step demand.'),
    'Play it again together, stretch it once: first clap once together, then freeze.'
  );
  assert.equal(
    cleanCardText('Whisper one soft sound —.'),
    'Whisper one soft sound.'
  );
  assert.equal(
    cleanCardText('  Two-part instruction:.  Keep smiling .  '),
    'First clap once together, then freeze. Keep smiling.'
  );
});

test('cleanCardText preserves pronoun grammar fixes and safety phrasing', () => {
  const { cleanCardText } = extractCleanCardText();
  assert.equal(
    cleanCardText('Notice they moves and them breathing while she return.'),
    'Notice they move and their breathing while she returns.'
  );
  assert.equal(
    cleanCardText('Call poison control and follow their instructions.'),
    "Call poison control and follow Poison Control's instructions."
  );
  assert.equal(
    cleanCardText('Call 911 and follow her instructions.'),
    "Call 911 and follow the dispatcher's instructions."
  );
});
