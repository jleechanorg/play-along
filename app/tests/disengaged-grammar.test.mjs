import test from 'node:test'; import assert from 'node:assert';
import { localTurn, mirrorPronouns } from '../src/logic.ts';
import { createAssistantChatModel, cleanCardText } from '../src/assistantAdapter.ts';

// Varied-parent reject: disengaged he-grammar / done-sleepy.
// mirrorPronouns converted they->he/she without verb agreement for
// return/turn/ask (and template verbs drift/invent/scream/supply),
// producing "if he return", "if he turn away", "until she ask".

function harness(session) {
  let fetches = 0, sessionWrites = 0;
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', sleepFn: async () => {},
    getSession: () => session, onSession: (s) => { session = s; sessionWrites++; },
    fetchFn: async () => { fetches++; throw new Error('local turn must not fetch'); },
  });
  const history = [];
  const send = async (text) => {
    history.push({ id: 'u' + history.length, role: 'user', content: [{ type: 'text', text }] });
    const out = [];
    for await (const x of model.run({ messages: [...history], abortSignal: new AbortController().signal })) out.push(x);
    const last = out[out.length - 1].content;
    const reply = last[0].text;
    const card = last.find(p => p.type === 'tool-call')?.args ?? null;
    history.push({ id: 'a' + history.length, role: 'assistant',
      content: card ? [{ type: 'text', text: reply }, { type: 'tool-call', toolName: 'game_card', args: card }]
        : [{ type: 'text', text: reply }] });
    return { reply, card };
  };
  return { send, fetches: () => fetches, sessionWrites: () => sessionWrites };
}
const base = (extra = {}) => ({ ageMonths: 36, ageKnown: true, track: 'social_pretend', rung: 3, interest: 'dinosaurs', ...extra });

test('disengaged he grammar; done sleepy wiped is calm, no new peekaboo', async () => {
  const h = harness(base());
  const a = await h.send('He walked away and turned his back');
  assert.equal(h.fetches(), 0);
  assert.match(a.card.play, /if he returns/);
  assert.match(a.card.play, /if he turns away/i);
  assert.doesNotMatch(a.reply + a.card.play, /\bhe (return|turn)\b/);
  const b = await h.send('She is done, sleepy and wiped out, no more');
  assert.equal(h.fetches(), 0);
  assert.equal(b.card, null);
  assert.match(b.reply, /No new game/);
  assert.match(b.reply, /hold her/i);
  assert.match(b.reply, /until she asks/);
  assert.doesNotMatch(b.reply, /peekaboo|she ask\b/i);
});

test('mirrorPronouns conjugates template verbs, guards modals and nouns', () => {
  assert.equal(mirrorPronouns('Only if they return on their own. If they turn away again, stop.', 'he'),
    'Only if he returns on his own. If he turns away again, stop.');
  assert.equal(mirrorPronouns('Play can wait until they ask for it again.', 'she'),
    'Play can wait until she asks for it again.');
  assert.equal(mirrorPronouns('End whenever they drift. They supply the problem; a line they invent.', 'she'),
    'End whenever she drifts. She supplies the problem; a line she invents.');
  assert.equal(mirrorPronouns('Buckle snugly even while they scream.', 'he'),
    'Buckle snugly even while he screams.');
  assert.equal(mirrorPronouns('If they just look, wait. If they gently knock, copy.', 'he'),
    'If he just looks, wait. If he gently knocks, copy.');
  assert.match(mirrorPronouns("If they aren't into it right now, stop.", 'she'), /she isn't into it/);
  // Governed verbs stay base form.
  assert.equal(mirrorPronouns('So he can return when ready.', 'he'), 'So he can return when ready.');
  assert.equal(mirrorPronouns('He can listen and return later.', 'he'), 'He can listen and return later.');
  assert.equal(mirrorPronouns('He must listen and return later.', 'he'), 'He must listen and return later.');
  assert.equal(mirrorPronouns('Let him turn the page.', 'he'), 'Let him turn the page.');
  // Nouns are not verbs.
  assert.equal(mirrorPronouns('Wait for his turn, then her ask is clear.', 'he'),
    'Wait for his turn, then her ask is clear.');
  assert.doesNotMatch(mirrorPronouns('He enjoys songs and turn-taking games.', 'he'), /turns-taking/);
  // Twins / unstated keep they-forms through localTurn.
  const twins = localTurn('Twins walked away and turned their backs', { start: 0, ageMonths: 36 });
  assert.doesNotMatch(twins.reply + (twins.card?.play || ''), /\b(he|she) (returns|turns)\b/);
});

test('cleanCardText conjugates return/turn/ask for model cards', () => {
  assert.equal(cleanCardText('Then she return and he turn away'), 'Then she returns and he turns away');
  assert.equal(cleanCardText('Until they asks for more'), 'Until they ask for more');
});

test('not-yet prefix does not beat explicit done/sleepy stop', async () => {
  const h = harness(base());
  const a = await h.send('Not yet, she is done, sleepy and wiped out, no more');
  assert.equal(h.fetches(), 0);
  assert.equal(a.card, null);
  assert.match(a.reply, /No new game/);
  assert.doesNotMatch(a.reply, /peekaboo/i);
});

test('dist stop parity: done/sleepy gets stop reply before not-yet/flex card', async () => {
  const { readFileSync } = await import('node:fs');
  const dist = readFileSync(new URL('../../dist/index.html', import.meta.url), 'utf8');
  assert.match(dist, /if\(stopSignal\(message\)&&!throwingStopSignal\(message\)\)return 'All done/);
  const submit = dist.slice(dist.indexOf("D('note-form').onsubmit"));
  const stopAt = submit.indexOf('stopSignal(note)');
  const notYetAt = submit.indexOf("/^not yet\\b/i.test(note.trim())");
  assert.ok(stopAt >= 0 && notYetAt > stopAt, 'dist submit checks stop before not-yet card');
});

test('explicit stop while driving is reply-only and waits until safely parked', async () => {
  for (const [message, constraints] of [
    ['He says all done', 'car seat; driving; voices only'],
    ['Stop please while I am driving in the car', ''],
    ['She wants to be held', 'car seat; driving; voices only'],
  ]) {
    const h = harness(base({constraints}));
    const result = await h.send(message);
    assert.equal(h.fetches(), 0);
    assert.equal(result.card, null);
    assert.match(result.reply, /strapped in/i);
    assert.match(result.reply, /safely parked/i);
    assert.match(result.reply, /eyes on the road/i);
    assert.doesNotMatch(result.reply, /Cuddle as long|hold (?:him|her|them),/i);
  }
  const parked = await harness(base({constraints:'car seat; driving; voices only'})).send('We are safely parked and he says all done');
  assert.equal(parked.card,null);
  assert.match(parked.reply,/hold him/i);
  const control = await harness(base()).send('He says all done');
  assert.equal(control.card, null);
  assert.match(control.reply, /hold him/i);
});

test('urgent breathing warning beats stop under carried or current driving constraints', async () => {
  for (const [message, constraints] of [
    ['Stop please, he is not breathing','car seat; driving; voices only'],
    ['Stop please, he is not breathing while driving in the car',''],
  ]) {
    const h = harness(base({constraints}));
    const result = await h.send(message);
    assert.equal(h.fetches(),0);
    assert.equal(h.sessionWrites(),0);
    assert.equal(result.card,null);
    assert.match(result.reply,/local emergency number/i);
    assert.doesNotMatch(result.reply,/Wait until safely parked to unbuckle or cuddle/);
  }
});

test('successive stop messages remain safe without remembering the local-only driving detail',async () => {
  const h=harness(base());
  const first=await h.send('Stop please while driving in the car');
  assert.match(first.reply,/strapped in/i);
  const next=await h.send('He says all done');
  assert.equal(next.card,null);
  assert.equal(h.fetches(),0);
  assert.equal(h.sessionWrites(),0);
  assert.match(next.reply,/only when you are safely stopped/i);
  assert.doesNotMatch(next.reply,/All done — hold him/i);
});

test('guilt does not outrank urgent help or a driving stop',async () => {
  for (const [text,constraints,reply] of [
    ["I feel guilty, he is not breathing","",/local emergency number/i],
    ["I feel guilty, stop please","car seat; driving; voices only",/strapped in/i],
    ["I feel guilty, stop please while driving in the car","",/strapped in/i],
  ]) {
    const h=harness(base({constraints}));
    const result=await h.send(text);
    assert.equal(result.card,null);
    assert.equal(h.fetches(),0);
    assert.equal(h.sessionWrites(),0);
    assert.match(result.reply,reply);
  }
  const control=await harness(base()).send("I feel guilty, am I failing as a parent?");
  assert.match(control.reply,/caring in action/i);
  assert.ok(control.card);
});
test('throwing stop after a private driving stop conditions hands-on action safely',async () => {
  const h=harness(base());
  await h.send('Stop please while driving in the car');
  const next=await h.send('He is throwing blocks, all done');
  assert.equal(next.card,null);
  assert.equal(h.fetches(),0);
  assert.equal(h.sessionWrites(),0);
  assert.match(next.reply,/when you are safely stopped/i);
  assert.match(next.reply,/blocks are not for throwing/i);
  assert.match(next.reply,/move the blocks out of reach/i);
  assert.doesNotMatch(next.reply,/out of reach now/i);
});

test('dist disengagement recognizes frustrated tail phrases, but not renewed interest', async () => {
  const { readFileSync } = await import('node:fs');
  const dist = readFileSync(new URL('../../dist/index.html', import.meta.url), 'utf8');
  const source = dist.split('\n').find(line => line.startsWith('function disengagedSignal('));
  assert.ok(source);
  const signal = new Function(source + '; return disengagedSignal;')();
  for (const note of ["That didn't work", "It does not work", "Not working",
    "Too complicated", "Too complex", "Too hard", "Didn't work"]) {
    assert.equal(signal(note), true, note);
  }
  for (const note of ["That didn't work but she wants more", "happily kept playing"]) {
    assert.equal(signal(note), false, note);
  }
});
