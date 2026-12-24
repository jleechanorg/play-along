import test from 'node:test'; import assert from 'node:assert';
import { buildAsk, parseAnswer, QUICK_REPLIES, outcomeOf, updateSession } from '../src/transport.ts';
import { parseAgeMonths, parseMonths } from '../src/logic.ts';
import { DEFAULT_SESSION, loadSession, saveSession } from '../src/state.ts';
import { createAssistantChatModel } from '../src/assistantAdapter.ts';
test('buildAsk maps session+history, clamps age/rung', () => {
  const a = buildAsk([{role:'user',content:'hi'},{role:'assistant',content:'hello'},{role:'user',content:'more'}],
    {ageMonths:99,track:'memory',rung:9,interest:'cats'}, 'turn-1234567890');
  assert.equal(a.age_months,36); assert.equal(a.rung,6); assert.equal(a.message,'more');
  assert.deepEqual(a.history,[{role:'user',text:'hi'},{role:'assistant',text:'hello'}]);
});
test('buildAsk reads assistant-ui message parts (no content field)', () => {
  const a = buildAsk([
    {role:'user',parts:[{type:'text',text:'soup please'}]},
    {role:'assistant',parts:[{type:'text',text:'Try this'},{type:'tool-call',toolCallId:'g',toolName:'game_card',args:{title:'T'}}]},
    {role:'user',parts:[{type:'text',text:'Did it alone'}]},
  ], {ageMonths:36,track:'social_pretend',rung:4}, 'turn-parts');
  assert.equal(a.message,'Did it alone');
  assert.deepEqual(a.history,[{role:'user',text:'soup please'},{role:'assistant',text:'Try this'}]);
});
test('parseAnswer returns reply + card object', () => {
  assert.deepEqual(parseAnswer(JSON.stringify({reply:'Try this',card:{title:'T',play:'P',watch_for:'W'}})),
    {reply:'Try this',card:{title:'T',play:'P',watch_for:'W',script:'“Your turn — what happens next?”'}});
});
test('parseAnswer rejects bad shape', () => assert.throws(() => parseAnswer('{"reply":"x","card":{"title":"T"}}')));

test('only four explicit per-message outcome intents authorize the wire enum', () => {
  assert.equal(QUICK_REPLIES.length,4);
  for (const [i,reply] of QUICK_REPLIES.entries()) {
    const typed={id:'typed',role:'user',content:reply.label};
    const tapped={...typed,id:'tap',metadata:{custom:{playAlongOutcome:reply.id}}};
    assert.equal(outcomeOf(typed),undefined);
    assert.equal(outcomeOf({...tapped,content:'a free note'}),undefined);
    assert.equal(outcomeOf({...tapped,id:undefined}),undefined);
    assert.equal(outcomeOf(tapped),['alone','help','notyet','notyet'][i]);
    const s={ageMonths:30,track:'memory',rung:4};
    assert.equal(buildAsk([tapped],s,'turn-id').outcome,['alone','help','notyet','notyet'][i]);
    assert.equal(buildAsk([tapped,typed],s,'turn-id').outcome,undefined);
  }
});

test('compound ages match legacy web before individual months or years', () => {
  const cases = [
    ['My child is 2 years and 6 months old', 30],
    ['She is two years and six months old, likes blocks', 30],
    ['A year and six months, please', 18],
    ['He is 2 yrs 6 mos old', 30],
    ['My child is one year five months old', 17],
    ['My child is 18 months old', 18],
    ['My child is 2 years old', 24],
    ['one year', 12],
    ['We only have 2 minutes', null],
  ];
  for (const [text, months] of cases) {
    assert.equal(parseAgeMonths(text), months, text);
  }
});

test('compound age persists and supplies the correct bounded next-request age', () => {
  const data = new Map();
  const store = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  const session = updateSession({ ...DEFAULT_SESSION }, 'My child is 2 years and 6 months old');
  assert.equal(session.ageKnown, true);
  saveSession(store, session);
  const restored = loadSession(store);
  assert.equal(restored.ageMonths, 30);
  assert.equal(buildAsk([{ role: 'user', content: 'A game please' }], restored, 'turn-compound-age').age_months, 30);
  const older = updateSession({ ...restored }, 'My child is 3 years and 6 months old');
  assert.equal(older.ageMonths, 36, 'existing upper age cap remains');
});

test('private compound-age concern stays local and never changes the next-request age', async () => {
  let current = { ...DEFAULT_SESSION, ageMonths: 12, ageKnown: true };
  const saved = [], calls = [];
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', getSession: () => current,
    sleepFn: async () => {},
    onSession: session => { current = session; saved.push(session); },
    fetchFn: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ reply: 'Try a quiet game.', card: null }));
    },
  });
  const run = async messages => {
    const updates = [];
    for await (const update of model.run({ messages, abortSignal: new AbortController().signal, runConfig: {}, context: {} })) updates.push(update);
    return updates;
  };
  const concern = { role: 'user', id: 'concern', content: 'My child is 2 years and 6 months old. She has a fever.' };
  const updates = await run([concern]);
  assert.ok(updates.length > 0, 'existing local guidance remains');
  assert.deepEqual(calls, []);
  assert.deepEqual(saved, []);
  assert.equal(current.ageMonths, 12);
  await run([concern, { role: 'assistant', content: updates.at(-1).content[0].text }, { role: 'user', id: 'ordinary', content: 'A game please' }]);
  assert.deepEqual(calls.map(x => x.url), ['/api/chat']);
  assert.equal(calls[0].body.age_months, 12);
  assert.doesNotMatch(JSON.stringify(calls[0].body), /fever|6 months old/i);
  assert.equal(saved.length, 1);
});

test('nonintegral compound ages never poison the integer request age', async () => {
  const invalid = 'My child is 2.1 years and 6 months old';
  assert.equal(parseAgeMonths(invalid), null, 'must not reinterpret just the month component');
  assert.equal(parseAgeMonths('My child is 1.5 years and 6 months old'), 24);
  for (const ageKnown of [true, false]) {
    let current = { ...DEFAULT_SESSION, ageMonths: 12, ageKnown };
    const calls = [];
    const model = createAssistantChatModel({
      apiBase: '', guestId: 'guest-1234567890', getSession: () => current,
      onSession: session => { current = session; }, sleepFn: async () => {},
      fetchFn: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ reply: 'Try a quiet game.', card: null }));
      },
    });
    for await (const _ of model.run({
      messages: [{ role: 'user', id: 'fractional-age', content: invalid }],
      abortSignal: new AbortController().signal, runConfig: {}, context: {},
    })) { /* Consume the local/remote reply. */ }
    assert.equal(current.ageMonths, 12);
    assert.equal(current.ageKnown, ageKnown);
    if (ageKnown) {
      assert.deepEqual(calls.map(x => x.url), ['/api/chat']);
      assert.equal(calls[0].body.age_months, 12);
      assert.ok(Number.isInteger(calls[0].body.age_months));
    } else {
      assert.deepEqual(calls, [], 'unknown age stays local until a valid age is supplied');
    }
  }
});

test('current wire message respects the Rust 1200-byte UTF-8 cap without splitting a code point', () => {
  const cases = [
    ['x'.repeat(1201), 'x'.repeat(1200)],
    ['界'.repeat(401), '界'.repeat(400)],
    ['x'.repeat(1196) + '🙂z', 'x'.repeat(1196) + '🙂'],
    ['x'.repeat(1197) + '🙂z', 'x'.repeat(1197)],
    ['x'.repeat(1197) + '\ud800z', 'x'.repeat(1197) + '\ufffd'],
    ['hello🙂', 'hello🙂'],
  ];
  for (const [text, expected] of cases) {
    const ask = buildAsk([{ role: 'user', content: text }], DEFAULT_SESSION, 'turn-utf8-message');
    assert.equal(ask.message, expected);
    assert.ok(Buffer.byteLength(ask.message, 'utf8') <= 1200);
    assert.ok(ask.message.isWellFormed(), 'Rust must receive valid Unicode');
  }
});

test('long ordinary Unicode input uses one valid request; a private suffix stays local before clipping', async () => {
  const posts = [], saved = [];
  const session = { ...DEFAULT_SESSION, ageMonths: 18, ageKnown: true };
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', getSession: () => session,
    onSession: value => saved.push(value), sleepFn: async () => {},
    fetchFn: async (url, init) => {
      posts.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ reply: 'Try a quiet game.', card: null }));
    },
  });
  const run = async (id, content) => {
    for await (const _ of model.run({
      messages: [{ role: 'user', id, content }],
      abortSignal: new AbortController().signal, runConfig: {}, context: {},
    })) { /* Consume the reply. */ }
  };
  const prefix = '界'.repeat(401);
  await run('ordinary-unicode', prefix);
  assert.deepEqual(posts.map(x => x.url), ['/api/chat']);
  assert.equal(posts[0].body.message, '界'.repeat(400));
  assert.equal(Buffer.byteLength(posts[0].body.message, 'utf8'), 1200);
  assert.equal(posts[0].body.age_months, 18);
  const before = saved.length;
  await run('private-tail', prefix + ' My child has a fever.');
  assert.equal(posts.length, 1, 'full-input privacy check must precede message clipping');
  assert.equal(saved.length, before);
});

test('compact fractional ages are refused at parse, session and wire boundaries', () => {
  for (const parse of [parseMonths, parseAgeMonths]) {
    assert.equal(parse('2.1y6m'), null);
    assert.equal(parse('2y6m'), 30);
    assert.equal(parse('1.5y6m'), 24);
  }
  for (const prefix of ['My child is ', "She's ", 'My daughter is ']) {
    assert.equal(parseAgeMonths(prefix + '2.1y6m'), null);
    assert.equal(parseAgeMonths(prefix + '2y6m'), 30);
    assert.equal(parseAgeMonths(prefix + '1.5y6m'), 24);
  }
  assert.equal(parseAgeMonths('My child is 2'), 24);
  assert.equal(parseAgeMonths('My child is 2 years and 6 months old'), 30);
  assert.equal(parseAgeMonths('My child is 18 months old'), 18);
  assert.equal(parseAgeMonths('I only have 2 minutes'), null);
  const initial = { ...DEFAULT_SESSION, ageMonths: 12, ageKnown: true };
  const kept = updateSession({ ...initial }, '2.1y6m');
  assert.equal(kept.ageMonths, 12);
  assert.equal(kept.ageKnown, true);
  const unknown = updateSession({ ...DEFAULT_SESSION }, '2.1y6m');
  assert.equal(unknown.ageKnown, false);
  for (const ageMonths of [31.2, NaN, Infinity]) {
    assert.throws(() => buildAsk([{ role: 'user', content: 'Hi' }], { ...initial, ageMonths }, 'turn-invalid-age'), /whole number of months/);
  }
});

test('compact invalid age remains unknown or keeps known age before a valid correction', async () => {
  for (const ageKnown of [true, false]) {
    let current = { ...DEFAULT_SESSION, ageMonths: 12, ageKnown };
    const calls = [], saved = [];
    const model = createAssistantChatModel({
      apiBase: '', guestId: 'guest-1234567890', getSession: () => current,
      onSession: next => { current = next; saved.push(next); }, sleepFn: async () => {},
      fetchFn: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ reply: 'Try a quiet game.', card: null }));
      },
    });
    const run = async (id, content) => {
      for await (const _ of model.run({
        messages: [{ role: 'user', id, content }],
        abortSignal: new AbortController().signal, runConfig: {}, context: {},
      })) { /* Consume the reply. */ }
    };
    for (const invalid of ['2.1y6m', 'My child is 2.1y6m']) {
      await run('invalid-compact-' + calls.length + invalid, invalid);
      assert.equal(current.ageMonths, 12);
      assert.equal(current.ageKnown, ageKnown);
    }
    assert.deepEqual(calls.map(x => x.body.age_months), ageKnown ? [12, 12] : []);
    const before = saved.length, dispatched = calls.length;
    await run('private-compact', 'My child is 2y6m. She has a fever.');
    assert.equal(calls.length, dispatched);
    assert.equal(saved.length, before);
    assert.equal(current.ageMonths, 12);
    await run('valid-compact', 'My child is 2y6m');
    assert.equal(current.ageMonths, 30);
    assert.equal(current.ageKnown, true);
    assert.equal(calls.at(-1).body.age_months, 30);
  }
});
test('bounded ancillary Ask strings never split a surrogate or forward an already-unpaired surrogate', () => {
  const ordinary = { ...DEFAULT_SESSION, ageMonths: 18, ageKnown: true };
  const clipped = (n) => 'x'.repeat(n - 1) + '🙂z';
  const cards = [
    { role: 'user', content: clipped(280) },
    { role: 'assistant', parts: [{ type: 'text', text: 'ready\ud800' }, { type: 'tool-call', toolName: 'game_card', args: { title: clipped(85) } }] },
    { role: 'user', content: 'A game please' },
  ];
  const ask = buildAsk(cards, { ...ordinary, interest: clipped(120), note: clipped(240), constraints: clipped(160) }, 'turn-companion-fields');
  // Preserve existing conservative UTF-16 ceilings, never emit half a pair.
  assert.equal(ask.history[0].text, 'x'.repeat(279));
  assert.equal(ask.history[1].text, 'ready\ufffd');
  assert.deepEqual(ask.previous_cards, ['x'.repeat(84)]);
  assert.equal(ask.interest, 'x'.repeat(119));
  assert.equal(ask.note, 'x'.repeat(239));
  assert.equal(ask.constraints, 'x'.repeat(159));
  const priorDamaged = buildAsk([
    { role: 'assistant', parts: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'toy\udc00' } }] },
    { role: 'user', content: 'A game please' },
  ], { ...ordinary, interest: 'blocks\ud800', note: 'played\udc00', materials: 'soft toys\ud800' }, 'turn-damaged-fields');
  assert.equal(priorDamaged.interest, 'blocks\ufffd');
  assert.equal(priorDamaged.note, 'played\ufffd');
  assert.equal(priorDamaged.constraints, 'only have soft toys\ufffd');
  assert.deepEqual(priorDamaged.previous_cards, ['toy\ufffd']);
  const exact = buildAsk([
    { role: 'user', content: 'x'.repeat(278) + '🙂z' },
    { role: 'assistant', parts: [{ type: 'tool-call', toolName: 'game_card', args: { title: 'x'.repeat(83) + '🙂z' } }] },
    { role: 'user', content: 'A game please' },
  ], { ...ordinary, interest: 'x'.repeat(118) + '🙂z' }, 'turn-exact-companion');
  assert.equal(exact.history[0].text, 'x'.repeat(278) + '🙂');
  assert.deepEqual(exact.previous_cards, ['x'.repeat(83) + '🙂']);
  assert.equal(exact.interest, 'x'.repeat(118) + '🙂');
});

test('ordinary emoji history survives JSON dispatch instead of a malformed-body fallback', async () => {
  const calls = [];
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', getSession: () => ({ ...DEFAULT_SESSION, ageMonths: 18, ageKnown: true }),
    sleepFn: async () => {},
    fetchFn: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      // Rust serde_json rejects a JSON escape containing a lone surrogate.
      const valid = body.history.every(row => row.text.isWellFormed());
      return valid
        ? new Response(JSON.stringify({ reply: 'Server accepted Unicode history.', card: null }))
        : new Response('Malformed JSON Unicode', { status: 422 });
    },
  });
  const updates = [];
  for await (const update of model.run({
    messages: [
      { role: 'user', content: 'x'.repeat(279) + '🙂' },
      { role: 'assistant', content: 'try a game' },
      { role: 'user', id: 'current-emoji-history', content: 'A game please' },
    ],
    abortSignal: new AbortController().signal, runConfig: {}, context: {},
  })) updates.push(update);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].history[0].text, 'x'.repeat(279));
  assert.equal(updates.at(-1).content[0].text, 'Server accepted Unicode history.');
});
