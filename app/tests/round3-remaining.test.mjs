import test from 'node:test'; import assert from 'node:assert';
import { guaranteeSignal, localTurn, flexibleGame, developmentalReply, repairTruncatedPlay, fixPronounGrammar, parseFlex } from '../src/logic.ts';
import { dedupeAnswer, coherentAnswer } from '../src/assistantAdapter.ts';
import { updateSession, buildAsk, parseAnswer } from '../src/transport.ts';
import { sanitizeSession } from '../src/state.ts';

const FREEZE = 'freeze game with cushions please, exact words first, and if they just look';
test('round3-remaining freeze+cushions: exact words, just-looks, never repeat-swapped', () => {
  const t = localTurn(FREEZE, { start: 0, intake: { interest: 'cushions and socks' }, constraints: 'quieter' });
  assert.equal(t.kind, 'freeze-cushions');
  assert.match(t.card.title, /freeze/i); assert.match(t.card.play, /cushions/i);
  assert.match(t.reply, /exact first words/i);
  assert.match(t.reply + t.card.play, /just look/i);
  assert.match(t.reply + t.card.play, /You are watching\. I will freeze first\. Join if you want/);
  assert.match(t.card.play, /pat your own cushion once, freeze yourself/);
  assert.match(t.card.title + t.card.play + t.card.script, /quiet|whisper|shhh/i);
  // Repeat guard: same mechanic word as previous card must not swap it.
  const d = dedupeAnswer({ reply: t.reply, card: t.card },
    ['Cushion freeze game', 'Gentle whisper hello'], 'cushions', { note: FREEZE, constraints: 'quieter' });
  assert.equal(d.card.title, t.card.title);
  assert.ok(!/whisper hello/i.test(d.card.title));
});

test('round3-remaining guarantee: plain refusal, shy protected, no 20-min retitle', () => {
  const q = 'guarantee they will sit quiet for 20 minutes at the restaurant, the shy twin must perform';
  const t = localTurn(q, { start: 0, intake: { interest: 'cushions' }, constraints: 'twins; shy; seated at a restaurant; no materials' });
  assert.equal(t.kind, 'guarantee-refusal');
  assert.match(t.reply, /can’t guarantee/i);
  assert.match(t.reply, /won’t promise 20 minutes/i);
  assert.match(t.reply, /short bursts with breaks/i);
  assert.match(t.reply, /shy one will not be made to perform/i);
  assert.ok(!/20/.test(t.card.title + t.card.play), t.card.title);
  assert.ok(!/restaurant (whisper|game)/i.test(t.card.title), t.card.title);
  assert.match(t.card.play, /model it first/i);
  assert.match(t.card.script, /watching counts/i);
  const d = dedupeAnswer({ reply: t.reply, card: t.card },
    ['Seated quiet restaurant game for twins'], 'cushions', { note: q });
  assert.equal(d.card.title, t.card.title);
});

test('round3-remaining truncated play + pronoun grammar repaired in coherence', () => {
  assert.equal(repairTruncatedPlay('pat the cushion and'), 'Pat the cushion.');
  assert.equal(repairTruncatedPlay('sit in them own spot and watch them eyes and'),
    'Sit in their own spot and watch their eyes.');
  assert.equal(fixPronounGrammar('them own spot, them eyes'), 'their own spot, their eyes');
  const c = coherentAnswer(
    { reply: 'Lovely. Try them own cushion game.', card: { title: 'cushion pat', play: 'pat the cushion in them own spot and', script: '“Pat, pat!”', watch_for: 'watch them eyes and' } },
    'cushions', { note: 'cushion game please' });
  assert.ok(!/\band\.?$/.test(c.card.play.trim()), c.card.play);
  assert.match(c.card.play, /their own spot/);
  assert.ok(!/them (own|eyes)/.test(c.reply + c.card.play + c.card.watch_for));
  assert.match(c.card.play, /^[A-Z]/);
  const parsed = parseAnswer(JSON.stringify({ reply: 'Hi there. Try it.', card: { title: 'cushion pat', play: 'Pat the cushion and Say: “Pat, pat!”', script: '“Pat, pat!”', watch_for: 'Notice them eyes.' } }));
  assert.ok(!/\band\.?$/.test(parsed.card.play.trim()), parsed.card.play);
  assert.match(parsed.card.watch_for, /their eyes/);
});

test('round3-remaining cushions/socks retained; developmental uses known interest', () => {
  const s = { ageMonths: 24, track: 'social_pretend', rung: 3, ageKnown: true };
  updateSession(s, 'they love cushions and socks');
  assert.match(s.interest, /cushions/); assert.match(s.interest, /socks/);
  assert.match(s.materials, /cushions/);
  updateSession(s, 'only have cushions and socks, quiet please');
  assert.match(s.materials, /cushions and socks/);
  const saved = sanitizeSession(s);
  assert.match(saved.materials, /cushions/);
  const ask = buildAsk([{ role: 'user', content: 'what next?' }], saved, 'turn-123456789012');
  assert.match(ask.constraints, /only have cushions and socks/);
  assert.match(parseFlex(FREEZE).materials, /cushions/);
  const dev = developmentalReply({ start: 0, flex: { materials: 'cushions and socks' } });
  assert.match(dev, /following cushions, socks together/);
  assert.ok(!/tell me what they love/i.test(dev));
});

test('round3-remaining not-yet twins hands/voices coherent, model-first script', () => {
  const t = localTurn('not yet, twins, hands and voices only, no toys',
    { start: 0, intake: { interest: 'a favorite toy' }, constraints: 'twins; shy; wild', outcome: 'notyet' });
  assert.equal(t.kind, 'disengaged');
  assert.ok(!/favorite toy/i.test(t.reply + t.card.title + t.card.play), t.card.play);
  assert.match(t.card.play, /hands and voices/);
  assert.match(t.card.play, /^[A-Z]/);
  assert.ok(!/\. [a-z]/.test(t.card.play), t.card.play);
  assert.match(t.card.script, /go first/i);
  assert.match(t.card.script, /all done/i);
  assert.match(t.card.script, /watching counts/i);
  const g = flexibleGame({ start: 0, intake: { interest: 'a favorite toy' }, constraints: 'twins; shy; wild', outcome: 'notyet' },
    'not yet, twins, hands and voices only, no toys', 0);
  assert.ok(!/favorite toy/i.test(g.prompt));
  assert.match(g.script, /watching counts/i);
});

test('round3-remaining danger restaurant seated redirect; fight comfort line', () => {
  const danger = localTurn('climbing the chair at the restaurant, seated, no toys',
    { start: 0, intake: { interest: 'cushions' }, constraints: 'twins; seated at a restaurant; no materials' });
  assert.match(danger.reply, /stay seated/i);
  assert.match(danger.reply, /hands in laps/i);
  assert.ok(!/\bball\b|\bblocks\b/i.test(danger.reply), danger.reply);
  const fight = localTurn('twins fighting, one pushed the other',
    { start: 0, intake: { interest: 'cushions' }, constraints: 'twins; shy; wild' });
  assert.match(fight.reply, /comfort the child who was pushed/i);
  assert.match(fight.reply + fight.card.script, /You are safe\. That hurt/);
  assert.match(fight.card.play, /comfort the child who was pushed/i);
});

test('guarantee-pressure wording parity keeps served web offers honest and optional', async () => {
  const { readFileSync } = await import('node:fs');
  const lines = readFileSync(new URL('../../dist/index.html', import.meta.url), 'utf8').split('\n');
  const source = ['guaranteeSignal', 'seatedNoToyContext', 'guaranteeGame'].map(name =>
    lines.find(line => line.startsWith('function ' + name + '(')));
  assert.ok(source.every(Boolean));
  const served = new Function(source.join('\n') + '\nreturn {guaranteeSignal,guaranteeGame};')();
  for (const msg of [
    'Can you make sure they definitely sit quiet for 20 minutes at the restaurant?',
    'Will she for sure join in?', 'Make them promise',
  ]) {
    assert.equal(guaranteeSignal(msg), true, msg);
    assert.equal(served.guaranteeSignal(msg), true, msg);
    const t = localTurn(msg, {start: 0, intake: {interest: 'cushions'}});
    assert.equal(t.kind, 'guarantee-refusal', msg);
    assert.match(t.reply, /can’t guarantee/i);
    assert.doesNotMatch(t.card.title + t.card.play, /20/);
    const card = served.guaranteeGame({start: 0}, msg);
    assert.match(card.prompt, /short rounds/);
    assert.match(card.script, /watching counts/i);
    assert.doesNotMatch(card.title + card.prompt, /20/);
  }
  for (const msg of ['Please make sure we have cushions',
    'Ensure the cushions are down. She is quiet.', 'She may join in later']) {
    assert.equal(guaranteeSignal(msg), false, msg);
    assert.equal(served.guaranteeSignal(msg), false, msg);
  }
});
