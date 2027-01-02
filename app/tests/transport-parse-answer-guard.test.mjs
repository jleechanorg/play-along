import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source contract for Node 18 compatibility (no TS strip-types required).
const transportSource = readFileSync(new URL('../src/transport.ts', import.meta.url), 'utf8');

function extractParseAnswer() {
  const start = transportSource.indexOf('export function parseAnswer(');
  const end = transportSource.indexOf('\n\nexport function guestHeaders(', start);
  assert.ok(start >= 0 && end > start, 'parseAnswer must exist in transport.ts');
  const js = transportSource.slice(start, end)
    .replace('export function parseAnswer(raw: string): Answer {', 'function parseAnswer(raw) {')
    .replace('const a: { reply?: unknown; card?: Partial<GameCardData> | null } =', 'const a =');
  const deps = {
    cleanSayDuplication: (t) => String(t).trim(),
    playIsTruncated: () => false,
    repairTruncatedPlay: (t) => t,
    fixPronounGrammar: (t) => t,
    capitalizeTitle: (t) => String(t).trim().replace(/([A-Za-z])/, (c) => c.toUpperCase()),
  };
  return new Function(...Object.keys(deps), `${js}\nreturn parseAnswer;`)(...Object.values(deps));
}

test('parseAnswer rejects non-string, blank, array, and non-object inputs with bad answer shape', () => {
  const parseAnswer = extractParseAnswer();
  for (const bad of [null, undefined, '', '   ', 42, {}, [], '[]', '42', '"hello"', '{"reply":"ok","card":[]}', '{"reply":"ok","card":"bad"}']) {
    assert.throws(() => parseAnswer(bad), /bad answer shape/);
  }
});

test('parseAnswer preserves valid card-less and carded answers', () => {
  const parseAnswer = extractParseAnswer();
  assert.deepEqual(parseAnswer(JSON.stringify({ reply: 'All done.', card: null })), {
    reply: 'All done.',
    card: null,
  });
  const out = parseAnswer(JSON.stringify({
    reply: 'Try this.',
    card: { title: 'soft echo', play: 'Echo softly.', watch_for: 'A smile.', script: 'Hi!' },
  }));
  assert.equal(out.reply, 'Try this.');
  assert.equal(out.card.title, 'Soft echo');
  assert.equal(out.card.script, 'Hi!');
});
