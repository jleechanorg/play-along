import test from 'node:test'; import assert from 'node:assert';
import { localTurn, flexibleGame, mergeConstraints, mirrorPronouns, developmentalConcern, contextAck } from '../src/logic.ts';
import { createAssistantChatModel, coherentAnswer } from '../src/assistantAdapter.ts';
import { updateSession } from '../src/transport.ts';

// Remaining adversarial-parent rejects: exact sequences, not one-offs.

test('P2 Poison Control instructions are named, never follow her instructions', () => {
  const t = localTurn('She put a bead in her mouth, she may have swallowed it');
  assert.match(t.reply, /follow Poison Control's instructions/);
  assert.doesNotMatch(t.reply, /follow (her|his|their) instructions/);
  assert.match(mirrorPronouns('call Poison Control and follow their instructions', 'she'),
    /follow Poison Control's instructions/);
  assert.doesNotMatch(t.reply, /put her away/);
  assert.equal(mirrorPronouns('Put them away out of reach, then she can play.', 'she'),
    'Put them away out of reach, then she can play.');
});

test('P2 bedtime meltdown waits first, then goodnight', () => {
  const t = localTurn('It is bedtime and she is melting down, what do we do?');
  assert.equal(t.kind, 'bedtime-meltdown');
  assert.match(t.reply, /wait first/i);
  assert.match(t.card.title, /Wait first/);
  assert.match(t.card.play, /^First wait/);
  assert.match(t.card.play, /goodnight/);
});

test('P1 story grammar: whisper stays base after can, Hello sentence capital', () => {
  const t = localTurn('Quieter story please, no blocks, he loves dinosaurs',
    { start: 0, ageMonths: 24, intake: { interest: 'dinosaurs' } });
  assert.match(t.card.play, /so he can listen, point, or whisper a word back/);
  assert.doesNotMatch(t.card.play, /whispers a word|he sat together|” he /);
  assert.match(t.card.play, /friend sat together/);
  assert.equal(mirrorPronouns('A friend whispered, “Hello.” They sat together.', 'he'),
    'A friend whispered, “Hello.” He sat with a friend.');
});

test('P1 adapter sequence: car context + pronoun recorded, not-yet stays in seat', async () => {
  let session = { ageMonths: 24, track: 'social_pretend', rung: 3, interest: 'dinosaurs' };
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', sleepFn: async () => {},
    getSession: () => session, onSession: (s) => { session = s; },
    fetchFn: async () => { throw new Error('local turns must not fetch'); },
  });
  const msg = (role, text, id, card) => ({ id, role,
    content: card ? [{ type: 'text', text }, { type: 'tool-call', toolName: 'game_card', args: card }]
      : [{ type: 'text', text }] });
  const collect = async (gen) => { const out = []; for await (const x of gen) out.push(x); return out; };

  const carText = 'We are in the car, I am driving, she is strapped in her car seat, no blocks, what can we play?';
  const out1 = await collect(model.run({ messages: [msg('user', carText, 'u1')],
    abortSignal: new AbortController().signal }));
  const last1 = out1[out1.length - 1].content;
  assert.match(session.constraints, /car seat/);
  assert.match(session.constraints, /driving/);
  assert.match(session.constraints, /strapped in/);
  assert.match(session.constraints, /no blocks/);
  assert.match(session.constraints, /pronoun: she/);
  const card1 = last1.find(p => p.type === 'tool-call')?.args;
  assert.ok(card1, JSON.stringify(last1));

  const out2 = await collect(model.run({ messages: [
    msg('user', carText, 'u1'),
    msg('assistant', last1[0].text, 'a1', card1),
    msg('user', 'Not yet / not into it', 'u2'),
  ], abortSignal: new AbortController().signal }));
  const last2 = out2[out2.length - 1].content;
  const card2 = last2.find(p => p.type === 'tool-call')?.args;
  assert.match(last2[0].text, /strapped/);
  assert.match(last2[0].text, /voice-only/);
  assert.match(last2[0].text, /\bshe stays\b/);
  assert.doesNotMatch(last2[0].text + card2.play, /sit nearby|move away|\bthey\b/i);
});

test('P1 car card mirrors recorded pronoun: let him, not let them', () => {
  let s = { ageMonths: 36, track: 'social_pretend', rung: 4, interest: 'dinosaurs' };
  s = updateSession({ ...s }, 'He loves dinosaurs');
  assert.match(s.constraints, /pronoun: he/);
  const t = localTurn('What can we play in the car seat while driving?',
    { start: 0, ageMonths: 36, intake: { interest: 'dinosaurs' }, constraints: s.constraints });
  assert.match(t.card.play, /let him choose/);
  assert.doesNotMatch(t.card.play, /let them/);
});

test('P1 skepticism acknowledged once, with-help copy is concrete not meta', () => {
  const ans = coherentAnswer({
    reply: 'Skepticism noted, and fair: one small game below. Try the dinosaur game.',
    card: { title: 'Dinosaur stomp', play: 'Stomp like a dinosaur together. Say: “Stomp, roar!”',
      watch_for: 'Notice stomping.', script: '“Stomp, roar!”' },
  }, 'dinosaurs', { note: "I'm skeptical this works", ageMonths: 36 });
  assert.equal((ans.reply.match(/skeptic/gi) || []).length, 1, ans.reply);
  const help = flexibleGame({ start: 0, ageMonths: 36, outcome: 'help', intake: { interest: 'dinosaurs' } },
    'With help', 0);
  assert.doesNotMatch(help.prompt + help.script, /consolidate|actual last|same favourite/i);
  assert.match(help.prompt, /first move/);
});

test('P3 advanced count20 sequence: different keeps count20, pillows, blanket, no swap', () => {
  let constraints = mergeConstraints(undefined,
    'Twins are advanced and bored, they count to 20, we have pillows and one blanket, make it harder');
  assert.match(constraints, /counts to 20/);
  assert.match(constraints, /materials: pillows and blanket/);
  const titles = [];
  for (let cycle = 0; cycle < 4; cycle++) {
    const g = flexibleGame({ start: 0, ageMonths: 36, constraints, prevTitles: titles },
      'Different game please', cycle);
    titles.push(g.title);
    assert.match(g.prompt, /pillow/, g.title);
    assert.match(g.prompt, /blanket/, g.title);
    assert.match(g.prompt + g.script, /20|twenty/, g.title);
    assert.doesNotMatch(g.prompt, /swap who|swap roles|take turns/i, g.title);
    assert.match(g.script, /nineteen, twenty/, g.title + ' script counts in full: ' + g.script);
    assert.doesNotMatch(g.script, /one, two, three… freeze|one, two, three — freeze/, g.script);
  }
  assert.equal(new Set(titles).size, 4, titles.join(' | '));
});

test('P3 refusal pushed pillow, isn\'t hitting: no safety script', () => {
  for (const text of [
    "Twins: one pushed the pillow away and said no, she isn't hitting anyone, the other wants to play, we have pillows and a blanket",
    'Twins fighting? No — one pushed the pillow away, she is not hitting her sister, other wants to play',
  ]) {
    const t = localTurn(text, { start: 0, ageMonths: 30, constraints: 'twins' });
    assert.equal(t.kind, 'object-refusal', text);
    assert.doesNotMatch(t.reply + t.card.play + t.card.script, /won.t let you push/i);
    assert.match(t.card.play, /pushing the pillow away/i);
    assert.match(t.card.play, /willing twin/);
  }
});

test('P3 exact count20 pats script counts to twenty before freeze', () => {
  const t = localTurn('Twins, count pillow pats to 20 please, we have pillows and one blanket',
    { start: 0, ageMonths: 36, constraints: 'twins' });
  assert.match(t.card.script, /one, two, three, four, five/);
  assert.match(t.card.script, /nineteen, twenty — freeze/);
  const single = localTurn('Count pats to 20 please, we have a pillow', { start: 0, ageMonths: 36 });
  assert.match(single.card.script, /nineteen, twenty — freeze/);
});

test('P2 guilt + not walking: reassurance first, then referral, card null', () => {
  const q = "I feel like I'm failing her — she's 18 months and not walking yet. Is that my fault?";
  assert.equal(developmentalConcern(q), true, q);
  const t = localTurn(q, { start: 0, ageMonths: 18, ageKnown: true });
  assert.equal(t.kind, 'guilt-developmental');
  assert.equal(t.card, null);
  assert.match(t.reply, /^You are here, asking, and that is caring in action — not failing, and this is not your fault\./);
  assert.ok(t.reply.indexOf('not failing') < t.reply.indexOf('pediatrician'), t.reply);
  for (const n of ['Not walking yet at 18 months', 'pediatrician', 'developmental screening',
    'early intervention', 'Part C', 'Child Find', 'free evaluation', "don't need to wait",
    "doesn't diagnose", 'not saved'])
    assert.ok(t.reply.includes(n), `${q} missing ${n}: ${t.reply}`);
  assert.doesNotMatch(t.reply, /quiet voice game|Say:/);
  // Guilt alone keeps the approved reassurance-plus-game route.
  const g = localTurn("I feel like I'm failing and she isn't into it",
    { start: 0, ageMonths: 18, ageKnown: true });
  assert.equal(g.kind, 'guilt-reassurance');
  assert.ok(g.card);
  // Plain walking concern names walking and refers, no fault copy.
  const w = localTurn('She is 18 months and not walking yet, should I worry?',
    { start: 0, ageMonths: 18, ageKnown: true });
  assert.equal(w.card, null);
  assert.match(w.reply, /Not walking yet at 18 months/);
  assert.match(w.reply, /pediatrician/);
  assert.doesNotMatch(w.reply, /not your fault/);
});

test('P2 adapter sequence: hands/exhausted ack, then exact guilt-walking turn local', async () => {
  const ack = contextAck('I am exhausted and my hands are full, she is 18 months, we are seated');
  assert.match(ack, /No hands needed with your hands full — stay seated and use voices only/);
  assert.match(ack, /let her do the moving — wiggling, rocking, or reaching, no walking needed/);
  let session = { ageMonths: 18, ageKnown: true, track: 'social_pretend', rung: 2, interest: 'bubbles' };
  let fetches = 0;
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', sleepFn: async () => {},
    getSession: () => session, onSession: (s) => { session = s; },
    fetchFn: async () => {
      fetches++;
      return new Response(JSON.stringify({
        reply: 'Here is a tiny seated voices game for right now. Copy her softest sound back, softer.',
        card: { title: 'Seated whisper echo', play: 'Stay seated together, voices only. Whisper one soft sound, wait, and copy her sound back softer. Say: “Shhh… hello… your turn.”',
          script: '“Shhh… hello… your turn.”', watch_for: 'Notice a soft sound back or a look toward you.' },
      }), { status: 200 });
    },
  });
  const msg = (role, text, id, card) => ({ id, role,
    content: card ? [{ type: 'text', text }, { type: 'tool-call', toolName: 'game_card', args: card }]
      : [{ type: 'text', text }] });
  const collect = async (gen) => { const out = []; for await (const x of gen) out.push(x); return out; };

  const turn1 = 'I am exhausted and my hands are full, we are seated — what can we play with her?';
  const out1 = await collect(model.run({ messages: [msg('user', turn1, 'u1')],
    abortSignal: new AbortController().signal }));
  const last1 = out1[out1.length - 1].content;
  assert.match(last1[0].text, /No hands needed with your hands full/);
  assert.match(last1[0].text, /stay seated and use voices only/);
  assert.match(last1[0].text, /let her do the moving/);
  assert.match(last1[0].text, /no walking needed/);
  const card1 = last1.find(p => p.type === 'tool-call')?.args;
  assert.ok(card1, JSON.stringify(last1));
  assert.doesNotMatch(card1.play, /pat|clap|tap knees|walk|march/i, card1.play);

  const turn2 = "I feel like I'm failing her — she's 18 months and not walking yet. Is that my fault?";
  const before = fetches;
  const out2 = await collect(model.run({ messages: [
    msg('user', turn1, 'u1'),
    msg('assistant', last1[0].text, 'a1', card1),
    msg('user', turn2, 'u2'),
  ], abortSignal: new AbortController().signal }));
  const last2 = out2[out2.length - 1].content;
  assert.equal(fetches, before, 'developmental turn must stay local, no fetch');
  assert.equal(last2.find(p => p.type === 'tool-call'), undefined, JSON.stringify(last2));
  assert.match(last2[0].text, /^You are here, asking.*not failing, and this is not your fault\./);
  for (const n of ['Not walking yet at 18 months', 'pediatrician', 'developmental screening',
    'early intervention', 'Part C', 'Child Find'])
    assert.ok(last2[0].text.includes(n), `turn2 missing ${n}: ${last2[0].text}`);
});
