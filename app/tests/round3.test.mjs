import test from 'node:test'; import assert from 'node:assert';
import { localTurn, developmentalConcern, safetyMouthSignal, interestUpdate, parseAgeMonths, parseFlex, flexibleGame } from '../src/logic.ts';
import { dedupeAnswer, coherentAnswer, createAssistantChatModel } from '../src/assistantAdapter.ts';
import { buildAsk, updateSession, parseAnswer } from '../src/transport.ts';
import { boundConversation } from '../src/state.ts';
import { filterSyncRows } from '../src/cloudSync.ts';

const SOUP = { title: '🦕 Dino soup order', play: 'Stir the pretend soup pot together and take the order.', script: '“One soup, please!”', watch_for: 'Watch for stirring and ordering.' };

test('round3 safety-mouth generalization: beads on tongue / mouthing beads / variants', () => {
  const positives = [
    'I can see a couple of small beads on their tongue',
    "They're mouthing some beads",
    'a coin in his mouth',
    'she is chewing a button',
    'there is a battery on her tongue',
    'a button battery in their mouth',
    'he has a magnet in his mouth',
    'she swallowed a marble',
    'mouthing a coin right now',
    'chewing on some small pieces',
    'small beads on the tongue, what do I do',
    'he put a button in his mouth',
  ];
  for (const q of positives) {
    assert.equal(safetyMouthSignal(q), true, q);
    const t = localTurn(q, { ageMonths: 24, intake: { interest: 'dinosaurs' } });
    assert.equal(t.kind, 'safety-mouth', q);
    assert.equal(t.card, null, q);
    for (const n of ['only the pieces you can see', 'blind finger sweep', '1-800-222-1222'])
      assert.ok(t.reply.includes(n), `${q} missing ${n}`);
    assert.ok(!/substitute|swap|instead:/i.test(t.reply), `no play swap: ${q}`);
  }
  const negatives = [
    'large soft ball play, roll it back and forth',
    'mouthing a large soft clean cushion, too big for her mouth',
    'she loves mouthing a washable teether, what game?',
    'keep coins away from his mouth, what can we play?',
    'buttoning a big soft shirt together game',
    'dinosaurs and blocks please',
  ];
  for (const q of negatives) assert.equal(safetyMouthSignal(q), false, q);
});

const DEV_EXACT = [
  "My 26-month-old communicates mostly by tugging my hand toward things and making sounds. I still haven't heard phrases like 'more milk.' Should I mention it at the next checkup, or give it more time?",
  "Our daughter just had her second birthday. She'll show us what she wants by dragging us over to it and squealing, but she isn't really saying things to us yet. The nursery children seem to chat much more. Is getting her checked sensible?",
];
const DEV_PARAPHRASES = [
  ...DEV_EXACT,
  'He pulls my hand to the fridge and grunts. No phrases yet at two. Mention it at the checkup?',
  'She drags us over to toys and squeals instead of saying words. Should we get her checked?',
  'My toddler tugs me toward things and makes sounds, but I have not heard two-word phrases. Give it more time?',
  'At nursery the other children chat much more; ours mostly points and grunts. Is an evaluation sensible?',
  'He communicates by leading me by the hand and making sounds. Still no phrases like more juice. Overreacting to ask?',
  'She shows us what she wants by pulling us to it, no words yet, and daycare peers talk in sentences.',
  'Just turned two, mostly squealing and dragging me to things, not really saying things yet. Checkup question?',
  'He tugs my sleeve toward the door and grunts; I still have not heard phrases. Should I bring it up?',
  'Our son makes sounds and pulls us over to what he wants instead of talking. The playgroup kids chat more.',
  'She is not saying phrases yet and mostly communicates by tugging and squealing. Worth getting checked?',
  'Dragging me to things and grunting, no two-word phrases at 26 months, give it more time or evaluation?',
];
test('round3 developmental paraphrases: referral, card null, excluded save/sync/history', () => {
  assert.ok(DEV_PARAPHRASES.length >= 12);
  for (const q of DEV_PARAPHRASES) {
    assert.equal(developmentalConcern(q), true, q);
    const t = localTurn(q, { ageMonths: 26, ageKnown: true, intake: { interest: 'dinosaurs' } });
    assert.equal(t.kind, 'developmental', q);
    assert.equal(t.card, null, q);
    for (const n of ['pediatrician', 'developmental screening', 'Part C', 'Child Find', 'not saved'])
      assert.ok(t.reply.includes(n), `${q} missing ${n}`);
  }
  // Negative control: typical-language bubble game must not trigger.
  const bubble = 'She loves bubbles and says "more bubbles please" — what bubble game can we play?';
  assert.equal(developmentalConcern(bubble), false);
  assert.equal(localTurn(bubble, { ageMonths: 30, intake: { interest: 'bubbles' } }), null);
  for (const q of [
    'he tugs my hand toward the park because he loves the slide, game please',
    'she squeals with laughter at peekaboo and says again again',
    'the nursery children chat about dinosaurs, what game for us?',
  ]) assert.equal(developmentalConcern(q), false, q);
  // Excluded from save/sync/history.
  const rows = [
    { role: 'user', text: 'dinosaurs please' },
    { role: 'assistant', text: 'Try Dino soup.' },
    { role: 'user', text: DEV_EXACT[0] },
    { role: 'assistant', text: localTurn(DEV_EXACT[0]).reply },
    { role: 'user', text: DEV_EXACT[1] },
    { role: 'assistant', text: localTurn(DEV_EXACT[1]).reply },
  ];
  for (const kept of [boundConversation(rows), filterSyncRows(rows)]) {
    assert.ok(!kept.some(r => /tugging|dragging us|pediatrician/.test(r.text)), JSON.stringify(kept));
    assert.equal(kept.length, 2);
  }
  const ask = buildAsk(rows, { ageMonths: 26, track: 'social_pretend', rung: 3, interest: 'dinosaurs' }, 'turn-1');
  assert.ok(!JSON.stringify(ask.history).match(/tugging|dragging us|pediatrician/));
});

test('round3 intake parse: age + interest, trailing question not appended', () => {
  const q = 'My 36-month-old loves dinosaurs, blocks, and pretend soup. What can we play?';
  assert.equal(parseAgeMonths(q), 36);
  assert.equal(interestUpdate(q), 'dinosaurs, blocks, and pretend soup');
  const s = { ageMonths: 24, track: 'social_pretend', rung: 3, ageKnown: false };
  updateSession(s, q);
  assert.equal(s.ageMonths, 36); assert.equal(s.ageKnown, true);
  assert.equal(s.interest, 'dinosaurs, blocks, and pretend soup');
  assert.equal(parseAgeMonths('Our daughter just had her second birthday'), 24);
});

test('round3 materials: quiet socks+pillows only uses socks/pillows', () => {
  for (const q of [
    'Quiet please, we only have socks and pillows',
    'quiet game, socks and pillows only',
    'we have socks and pillows, something quiet',
  ]) {
    const flex = parseFlex(q);
    assert.match(flex.materials ?? '', /socks/); assert.match(flex.materials ?? '', /pillows/);
    const g = flexibleGame({ start: 0, intake: { interest: 'dinosaurs' }, ageMonths: 36 }, q);
    assert.match(g.title + g.prompt, /socks/);
    assert.match(g.title + g.prompt, /pillows/);
    assert.match(g.title + g.prompt + g.script, /quiet|whisper|soft|shhh/i);
    assert.ok(!/no materials needed/i.test(g.prompt), g.prompt);
  }
});

test('round3 dedupe: local reply never overwritten; crawled-away keeps follow-lead + off-ramp', () => {
  const local = localTurn('she crawled away from the song', { ageMonths: 18, intake: { interest: 'songs' } });
  assert.equal(local.kind, 'disengaged');
  assert.match(local.reply, /follow her lead/i);
  assert.match(local.reply, /off-ramp|all done is fine/i);
  const d = dedupeAnswer({ reply: local.reply, card: local.card },
    [local.card.title], 'songs', { local: true, note: 'she crawled away from the song' });
  assert.equal(d.reply, local.reply);
  assert.equal(d.card.title, local.card.title);
  // Stop/safety/developmental local replies likewise.
  for (const q of ['all done, stop please, she wants to be held',
                   'I can see a couple of small beads on their tongue',
                   DEV_EXACT[0]]) {
    const t = localTurn(q, { ageMonths: 24, intake: { interest: 'dinosaurs' } });
    const out = dedupeAnswer({ reply: t.reply, card: t.card ?? SOUP },
      ['Dino soup in a block pot'], 'dinosaurs', { local: true, note: q });
    assert.equal(out.reply, t.reply, q);
  }
});

test('round3 outcome sequence: alone adds demand same family, help consolidates, again+story same game story', () => {
  const alone = dedupeAnswer(
    { reply: 'Did it alone, lovely. Same soup game, one step up.', card: { ...SOUP, play: SOUP.play + ' Then add exactly one step: a two-step soup order they say back.' } },
    ['Dino soup in a block pot'], 'dinosaurs', { ageMonths: 36, outcome: 'alone', note: 'Did it alone' });
  assert.match(alone.card.title + alone.card.play, /soup/i);
  assert.ok(!/switch it up/i.test(alone.reply));
  assert.match(alone.card.play, /exactly one step/);

  const help = dedupeAnswer(
    { reply: 'With help is real learning. Same soup game, slower together.', card: SOUP },
    ['Dino soup in a block pot'], 'dinosaurs', { ageMonths: 36, outcome: 'help', note: 'With help' });
  assert.match(help.card.title + help.card.play, /soup/i);
  assert.ok(!/switch it up/i.test(help.reply));

  const again = dedupeAnswer(
    { reply: 'Again, as a story. Same soup game, told as a story.', card: { ...SOUP, title: 'Dino soup story', play: 'Tell the same soup game again as a story, stirring together.', script: '“Once there was a little dinosaur. Hello, soup!”' } },
    ['Dino soup in a block pot'], 'dinosaurs', { ageMonths: 36, note: 'again, as a story please' });
  assert.match(again.card.title + again.card.play, /soup/i);
  assert.match(again.card.title + again.card.play, /story/i);
  assert.ok(!/switch it up/i.test(again.reply));

  const quiet = coherentAnswer(
    { reply: 'Quieter it is. Same soup, whispered.', card: { ...SOUP, play: 'Stomp and roar the soup order.' } },
    'dinosaurs', { ageMonths: 36, constraints: 'quieter', outcome: 'alone', note: 'quieter please' });
  assert.match(quiet.card.title + quiet.card.play + quiet.card.script, /whisper|soft|shhh/i);
  assert.match(quiet.card.play, /soup/i);
  assert.ok(!/stomp|roar(?!-)/i.test(quiet.card.play.replace(/whisper-roar/g, '')));
});

test('round3 double period + script not duplicated in play', () => {
  const d = dedupeAnswer(
    { reply: 'Lovely.. Try this.', card: { title: 'Hide and find.', play: 'Hide it under a cloth.. Say: “Where did it go?”', script: '“Where did it go?”', watch_for: 'Watch.' } },
    ['Hide and find'], 'dinosaurs', { ageMonths: 30, note: 'different game please' });
  assert.ok(!d.reply.includes('..'), d.reply);
  const parsed = parseAnswer(JSON.stringify({ reply: 'Hi.', card: { title: 'Dino soup', play: 'Stir the soup together. Say: “One soup, please!”', script: '“One soup, please!”', watch_for: 'Watch.' } }));
  assert.ok(!parsed.card.play.includes('One soup'), parsed.card.play);
  assert.match(parsed.card.script, /One soup/);
  const lifted = parseAnswer(JSON.stringify({ reply: 'Hi.', card: { title: 'Dino soup', play: 'Stir the soup together. Say: “One soup, please!”', watch_for: 'Watch.' } }));
  assert.match(lifted.card.script, /One soup/);
  assert.ok(!lifted.card.play.includes('Say:'));
});

test('round3 waiting room: seated + phone demand exact words + whispered script', () => {
  const t = localTurn('we are in a waiting room, seated in chairs, she keeps demanding my phone, no toys',
    { ageMonths: 30, ageKnown: true, intake: { interest: 'dinosaurs' } });
  assert.equal(t.kind, 'waiting-room');
  assert.match(t.reply, /waiting room/i);
  assert.match(t.reply, /seated/i);
  assert.match(t.reply, /phone/i);
  assert.match(t.reply, /Phone stays away while we wait/);
  assert.match(t.card.script, /shhh|whisper/i);
  assert.match(t.card.play, /seated/i);
});

test('round3 adapter sequence: outcome turns keep soup family, fallback rate 0/5', async () => {
  // Simulated live-style sequence through the adapter with a model
  // that returns good same-family answers: none may be swapped into
  // generic fallback / switch-it-up copy.
  const answers = [
    { reply: 'Dinosaurs and blocks, lovely. Try dino soup in a block pot.', card: { title: 'Dino soup in a block pot', play: 'Build a block pot and stir pretend soup together.', script: '“Stir, stir, soup!”', watch_for: 'Watch for stirring.' } },
    { reply: 'Did it alone, lovely. Same soup game, one step up.', card: { title: 'Dino soup order', play: 'Stir the pretend soup pot together. Then add exactly one step: a two-step soup order they say back.', script: '“One soup, then two!”', watch_for: 'Watch for the two-step order.' } },
    { reply: 'With help is real learning. Same soup game, slower together.', card: { title: 'Dino soup together', play: 'Keep the same soup mechanic and stir together once more, a little slower, so they can consolidate it.', script: '“Stir with me, slowly.”', watch_for: 'Watch for stirring with you.' } },
    { reply: 'Again, as a story. Same soup game, told as a story.', card: { title: 'Dino soup story', play: 'Tell the same soup game again as a story, stirring the pot together.', script: '“Once there was a little dinosaur. Hello, soup!”', watch_for: 'Watch for a story line.' } },
    { reply: 'Quieter it is. Same soup, whispered.', card: { title: 'Quiet dino soup', play: 'Whisper the soup order softly and stir slowly together.', script: '“Shhh… one quiet soup.”', watch_for: 'Watch for a whispered order.' } },
  ];
  const turns = [
    'My 36-month-old loves dinosaurs, blocks, and pretend soup. What can we play?',
    'Did it alone', 'With help', 'again, as a story please', 'quieter please, baby sleeping',
  ];
  let i = 0; let fallbacks = 0;
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-round3-test',
    getSession: () => ({ ageMonths: 36, track: 'social_pretend', rung: 3, interest: 'dinosaurs, blocks, and pretend soup', ageKnown: true }),
    fetchFn: async (url) => {
      if (String(url).includes('/stream')) return new Response('no', { status: 404 });
      return new Response(JSON.stringify(answers[i]), { status: 200, headers: { 'content-type': 'application/json' } });
    },
    revealMs: 0, sleepFn: async () => {},
  });
  const messages = [];
  for (const turn of turns) {
    const metadata = i === 1 || i === 2 ? { custom: { playAlongOutcome: i === 1 ? 'alone' : 'help' } } : undefined;
    messages.push({ id: `u${i}`, role: 'user', content: [{ type: 'text', text: turn }], metadata });
    let final = null;
    for await (const chunk of model.run({ messages, abortSignal: new AbortController().signal })) final = chunk;
    const text = final.content.filter(p => p.type === 'text').map(p => p.text).join('');
    const card = final.content.find(p => p.type === 'tool-call')?.args;
    if (/didn't come through|simple game you can start|switch it up/i.test(text)) fallbacks++;
    assert.match(card.title + card.play, /soup/i, `turn ${i} ${turn}: ${card.title}`);
    assert.ok(!text.includes('..'), text);
    messages.push({ id: `a${i}`, role: 'assistant', content: final.content });
    i++;
  }
  assert.equal(fallbacks, 0, 'fallback rate 0/5');
});
