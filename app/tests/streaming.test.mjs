import test from 'node:test'; import assert from 'node:assert';
import { SseParser, RetractError, runStreamingTurn } from '../src/streaming.ts';
import { createAssistantChatModel, dedupeAnswer } from '../src/assistantAdapter.ts';

const ANSWER = { reply: 'What a fun hiding game. Let them lead the last step.',
  card: { title: 'Quiet Dino Nest', play: 'Build a nest.', watch_for: 'Placing a block.', script: '“Build it up!”' } };
const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const sentence = (text, seq = 0) => sse('sentence', { text, seq });
async function* chunks(...parts) { for (const p of parts) { if (p instanceof Error) throw p; yield p; } }
const jsonAnswer = (counter) => async () => { counter.n++; return ANSWER; };

// ------------------------------------------------------------- SseParser
test('SseParser: chunk boundaries, keepalives, multi-line data', () => {
  const p = new SseParser();
  const wire = ': keepalive\n\n' + sentence('Hello there.') + 'event: answer\ndata: {"a":\ndata: 1}\n\n';
  const events = [];
  for (let i = 0; i < wire.length; i += 3) events.push(...p.push(wire.slice(i, i + 3)));
  assert.equal(events.length, 2);
  assert.equal(events[0].event, 'sentence');
  assert.deepEqual(JSON.parse(events[0].data), { text: 'Hello there.', seq: 0 });
  assert.equal(events[1].data, '{"a":\n1}');
});
test('SseParser: CRLF split across chunks, flush of unterminated final event', () => {
  const p = new SseParser();
  assert.deepEqual(p.push('event: sentence\r'), []);
  const [ev] = p.push('\ndata: {"text":"Hi.","seq":0}\r\n\r\n');
  assert.equal(ev.event, 'sentence');
  assert.deepEqual(p.push('event: answer\ndata: {"reply":"x"}'), []);
  const [tail] = p.flush();
  assert.equal(tail.event, 'answer');
  assert.deepEqual(p.flush(), []);
});

// -------------------------------------------------------- runStreamingTurn
test('streaming happy path: cumulative sentences, answer, zero JSON calls', async () => {
  const counter = { n: 0 }; const shown = [];
  const a = await runStreamingTurn({
    openStream: async () => chunks(sentence('What a fun hiding game.'), sentence('Let them lead the last step.', 1), sse('answer', ANSWER)),
    fetchJsonAnswer: jsonAnswer(counter), onSentence: t => shown.push(t),
  });
  assert.deepEqual(a, ANSWER); assert.equal(counter.n, 0);
  assert.deepEqual(shown, ['What a fun hiding game.', 'What a fun hiding game. Let them lead the last step.']);
});
test('preview + partial show early, replaced by sentences, zero JSON calls', async () => {
  const counter = { n: 0 }; const events = [];
  const a = await runStreamingTurn({
    openStream: async () => chunks(
      sse('preview', { text: 'Thinking of a dinosaurs blocks game for you…' }),
      sse('partial', { text: 'What a lovely' }),
      sentence('What a fun hiding game.'), sse('answer', ANSWER)),
    fetchJsonAnswer: jsonAnswer(counter),
    onSentence: t => events.push(['sentence', t]),
    onPreview: t => events.push(['preview', t]),
    onPartial: t => events.push(['partial', t]),
  });
  assert.deepEqual(a, ANSWER); assert.equal(counter.n, 0);
  assert.deepEqual(events, [
    ['preview', 'Thinking of a dinosaurs blocks game for you…'],
    ['partial', 'What a lovely'],
    ['sentence', 'What a fun hiding game.'],
  ]);
});
test('preview/partial interrupted stream retracts without JSON resend', async () => {
  for (const tail of [
    sse('error', { error: 'nope', retract: false, refunded: true }),
    new Error('socket reset'),
    null,
  ]) {
    const counter = { n: 0 }; const shown = [];
    await assert.rejects(runStreamingTurn({
      openStream: async () => chunks(
        sse('preview', { text: 'Thinking…' }),
        sse('partial', { text: 'What a lovely' }),
        ...(tail ? [tail] : [])),
      fetchJsonAnswer: jsonAnswer(counter),
      onSentence: () => assert.fail('no sentence'),
      onPreview: t => shown.push(t), onPartial: t => shown.push(t),
    }), RetractError);
    assert.equal(counter.n, 0);
    assert.deepEqual(shown, ['Thinking…', 'What a lovely']);
  }
});
test('adapter: preview yields before any sentence or answer', async () => {
  const calls = [];
  let controller;
  const fetchFn = async (url) => {
    calls.push(url);
    return new Response(new ReadableStream({ start(c) { controller = c; } }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  const gen = runModel(fetchFn, [msg('user', 'dinosaurs and blocks', 'p')]);
  const firstP = gen.next();
  await new Promise(r => setTimeout(r, 10));
  controller.enqueue(new TextEncoder().encode(
    sse('preview', { text: 'Thinking of a dinosaurs blocks game for you…' })));
  const first = await firstP;
  assert.match(first.value.content[0].text, /^Thinking of a dinosaurs blocks game/);
  controller.enqueue(new TextEncoder().encode(sentence('What a fun hiding game.') + sse('answer', ANSWER)));
  controller.close();
  const rest = await collect(gen);
  assert.equal(rest[rest.length - 1].content[0].text, ANSWER.reply);
  assert.deepEqual(calls, ['/api/chat/stream']);
});
test('dispatched stream unavailable / throws / empty / pre-sentence error never resends', async () => {
  for (const openStream of [
    async () => null,
    async () => { throw new Error('network down'); },
    async () => chunks(),
    async () => chunks(sse('error', { error: 'nope', retract: false, refunded: true })),
    async () => chunks(sse('error', { error: 'nope' })),
    async () => chunks(sse('error', { error: 'nope', refunded: 'true' })),
    async () => chunks('event: answer\ndata: {bad json}\n\n'),
    async () => chunks(new Error('socket reset')),
    async () => chunks(sse('answer', { reply: '', card: {} })), // bad shape, nothing shown
  ]) {
    const counter = { n: 0 };
    await assert.rejects(runStreamingTurn({ openStream, fetchJsonAnswer: jsonAnswer(counter), onSentence: () => assert.fail('no sentence') }), RetractError);
    assert.equal(counter.n, 0);
  }
});
test('JSON preselected before dispatch, rejection propagates without a stream', async () => {
  let n = 0;
  await assert.rejects(runStreamingTurn({
    fetchJsonAnswer: async () => { n++; throw new Error('Live replies are paused for today.'); },
    onSentence: () => {},
  }), /paused/);
  assert.equal(n, 1);
});
test('retract after a shown sentence: RetractError, zero JSON calls', async () => {
  for (const tail of [
    sse('error', { error: 'bad card', retract: true, refunded: false }),
    new Error('socket reset'), // transport failure mid-stream
    null, // stream just ends
    sse('answer', { reply: 'x', card: {} }), // bad answer shape
  ]) {
    const counter = { n: 0 }; const shown = [];
    await assert.rejects(runStreamingTurn({
      openStream: async () => chunks(sentence('What a fun hiding game.'), ...(tail ? [tail] : [])),
      fetchJsonAnswer: jsonAnswer(counter), onSentence: t => shown.push(t),
    }), RetractError);
    assert.equal(counter.n, 0); assert.deepEqual(shown, ['What a fun hiding game.']);
  }
});
test('abort: no JSON fallback, no retract, AbortError surfaces', async () => {
  const counter = { n: 0 };
  const ctl = new AbortController();
  await assert.rejects(runStreamingTurn({
    openStream: async () => (async function* () {
      yield sentence('What a fun hiding game.');
      ctl.abort(); throw new Error('aborted by user');
    })(),
    fetchJsonAnswer: jsonAnswer(counter), onSentence: () => {}, signal: ctl.signal,
  }), (e) => e.name === 'AbortError');
  assert.equal(counter.n, 0);
  const pre = new AbortController(); pre.abort();
  await assert.rejects(runStreamingTurn({
    openStream: async () => assert.fail('must not open'),
    fetchJsonAnswer: jsonAnswer(counter), onSentence: () => {}, signal: pre.signal,
  }), (e) => e.name === 'AbortError');
  assert.equal(counter.n, 0);
});

// ------------------------------------------------------------- adapter
const session = () => ({ ageMonths: 36, track: 'social_pretend', rung: 4, interest: 'dinosaurs, blocks' });
const msg = (role, text, id) => ({ id: id || role + '-1', role, content: [{ type: 'text', text }], parts: [{ type: 'text', text }] });
const prevCardMsg = (title) => ({ id: 'a-0', role: 'assistant',
  content: [{ type: 'text', text: 'Earlier game.' },
    { type: 'tool-call', toolName: 'game_card', args: { title, play: 'p', watch_for: 'w' } }] });
async function collect(gen) { const out = []; for await (const x of gen) out.push(x); return out; }
const sseResponse = (parts) => new Response(new ReadableStream({
  start(c) { const enc = new TextEncoder(); for (const p of parts) c.enqueue(enc.encode(p)); c.close(); },
}), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
const runModel = (fetchFn, messages, streamingSupported = true) => createAssistantChatModel({
  apiBase: '', guestId: 'guest-1234567890', getSession: session, sleepFn: async () => {}, fetchFn, streamingSupported,
}).run({ messages, abortSignal: new AbortController().signal, runConfig: {}, context: {} });

test('adapter: sentences yield live, then final text + card, JSON never called', async () => {
  const calls = [];
  let controller;
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    assert.equal(url, '/api/chat/stream');
    return new Response(new ReadableStream({ start(c) { controller = c; } }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  const gen = runModel(fetchFn, [msg('user', 'My 3 year old loves dinosaurs and blocks', 'x')]);
  const firstP = gen.next();
  // Let openStream resolve and the reader attach, then send sentence one
  // WITHOUT the answer: it must yield before the turn completes.
  await new Promise(r => setTimeout(r, 10));
  controller.enqueue(new TextEncoder().encode(sentence('What a fun hiding game.')));
  const first = await firstP;
  assert.equal(first.value.content[0].text, 'What a fun hiding game. ▍');
  controller.enqueue(new TextEncoder().encode(sentence('Let them lead the last step.', 1) + sse('answer', ANSWER)));
  controller.close();
  const rest = await collect(gen);
  assert.equal(rest[0].content[0].text, 'What a fun hiding game. Let them lead the last step. ▍');
  const last = rest[rest.length - 1].content;
  assert.equal(last[0].text, ANSWER.reply); assert.ok(!last[0].text.includes('▍'));
  assert.equal(last[1].type, 'tool-call'); assert.equal(last[1].args.title, 'Quiet Dino Nest');
  assert.equal(calls.length, 1, 'no /api/chat fallback call');
  assert.equal(calls[0].init.headers.Accept, 'text/event-stream');
  assert.equal(calls[0].init.headers['X-PlayAlong-Guest-Id'], 'guest-1234567890');
  const turnId = JSON.parse(calls[0].init.body).turn_id;
  assert.match(turnId, /^[A-Za-z0-9_-]{16,64}$/, 'short message id padded to backend turn_id rules');
});
test('adapter: unverified native selects JSON before POST even with readable stream globals', async () => {
  const calls = [];
  const out = await collect(runModel(async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(ANSWER), { status: 200 });
  }, [msg('user', 'hi', 'y')], false));
  assert.deepEqual(calls.map(c => c.url), ['/api/chat']);
  assert.match(JSON.parse(calls[0].init.body).turn_id, /^[A-Za-z0-9_-]{16,64}$/);
  assert.ok(out.length > 2, 'progressive reveal preserved on JSON path');
  assert.equal(out.at(-1).content[1].args.title, 'Quiet Dino Nest');
});
test('adapter: unavailable web decoder selects JSON before POST', async () => {
  const saved = globalThis.TextDecoder;
  const calls = [];
  try {
    globalThis.TextDecoder = undefined;
    const out = await collect(runModel(async url => {
      calls.push(url);
      return { ok: true, status: 200, text: async () => JSON.stringify(ANSWER) };
    }, [msg('user', 'hi')]));
    assert.deepEqual(calls, ['/api/chat']);
    assert.equal(out.at(-1).content[1].args.title, 'Quiet Dino Nest');
  } finally { globalThis.TextDecoder = saved; }
});
test('adapter: ambiguous dispatched stream failures all use local fallback, exactly one POST', async () => {
  const cases = [
    () => new Response('not found', { status: 404 }),
    () => new Response(JSON.stringify(ANSWER), { status: 200 }),
    () => new Response(null, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    () => { throw new Error('socket reset before headers'); },
    () => sseResponse([]),
    () => sseResponse(['event: answer\ndata: {bad json}\n\n']),
    () => sseResponse([sse('error', { error: 'unavailable' })]),
    () => sseResponse([sse('error', { error: 'unavailable', refunded: 'true' })]),
    () => sseResponse([sse('error', { error: 'unavailable', refunded: true })]),
    () => sseResponse([sse('preview', { text: 'Thinking…' })]),
    () => sseResponse([sse('partial', { text: 'Unfinished opening' })]),
    () => new Response(new ReadableStream({ start(c) { c.error(new Error('socket reset')); } }),
      { headers: { 'Content-Type': 'text/event-stream' } }),
  ];
  for (const response of cases) {
    const calls = [];
    const out = await collect(runModel(async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body) });
      return response();
    }, [msg('user', 'dinosaurs please', 'ambiguous')]));
    assert.deepEqual(calls.map(c => [c.url, c.method]), [['/api/chat/stream', 'POST']]);
    assert.match(calls[0].body.turn_id, /^[A-Za-z0-9_-]{16,64}$/);
    const last = out.at(-1).content;
    assert.ok(last[1].args.title);
    assert.ok(last[0].text.includes(last[1].args.title));
    assert.match(last[0].text, /game you can start right now/);
    assert.doesNotMatch(last[0].text, /refunded|not counted|Unfinished opening|Thinking…/);
  }
});
test('adapter: aborted stream never resends or attaches a local fallback', async () => {
  const calls = [];
  const ctl = new AbortController();
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', getSession: session,
    sleepFn: async () => {}, streamingSupported: true,
    fetchFn: async (url, init) => {
      calls.push(url);
      assert.equal(init.signal, ctl.signal);
      ctl.abort();
      throw new Error('aborted');
    },
    onCard: () => assert.fail('aborted turn must not attach a card'),
  });
  const out = await collect(model.run({
    messages: [msg('user', 'hi')], abortSignal: ctl.signal, runConfig: {}, context: {},
  }));
  assert.deepEqual(calls, ['/api/chat/stream']);
  assert.deepEqual(out, []);
});
test('adapter: final server fallback answer without refund receipt is still final', async () => {
  const calls = [];
  const out = await collect(runModel(async url => {
    calls.push(url);
    return sseResponse([sse('answer', { ...ANSWER, fallback: true, refunded: false })]);
  }, [msg('user', 'hi')]));
  assert.deepEqual(calls, ['/api/chat/stream']);
  assert.equal(out.at(-1).content[1].args.title, 'Quiet Dino Nest');
});
test('adapter: retract replaces shown sentence with local fallback, no second model call', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    return sseResponse([sentence('What a fun hiding game.'),
      sse('error', { error: "AI couldn't provide a game this time.", retract: true, refunded: false })]);
  };
  const out = await collect(runModel(fetchFn, [msg('user', 'dinosaurs please')]));
  assert.deepEqual(calls, ['/api/chat/stream'], 'never /api/chat after a shown sentence');
  assert.equal(out[0].content[0].text, 'What a fun hiding game. ▍');
  const last = out[out.length - 1].content;
  assert.ok(!last[0].text.includes('hiding game'), 'partial sentence replaced');
  assert.match(last[0].text, /game you can start right now/); assert.ok(last[0].text.includes(last[1].args.title), 'reply names the card shown');
  assert.equal(last[1].type, 'tool-call'); assert.ok(last[1].args.title);
  assert.ok(!/quota|paused|limit/i.test(last[0].text), 'no quota copy');
});
test('adapter: duplicate card swap is never silent, reply rewritten coherently (round-2 P1-1)', async () => {
  const messages = [prevCardMsg('Quiet Dino Nest'), msg('user', 'another one')];
  const streamed = await collect(runModel(
    async () => sseResponse([sentence('What a fun hiding game.'), sse('answer',
      { reply: ANSWER.reply, card: { title: 'Quiet Dino Nest Game', play: 'p', watch_for: 'w', script: '“Go!”' } })]),
    messages));
  const sLast = streamed[streamed.length - 1].content;
  assert.notEqual(sLast[1].args.title, 'Quiet Dino Nest Game', 'card swapped');
  assert.match(sLast[0].text, /fresh one/, 'swap announced coherently, never silent, no meta line'); assert.doesNotMatch(sLast[0].text, /switch it up|same game again/);
  assert.ok(sLast[0].text.includes(sLast[1].args.title), 'reply names replacement card');
  const json = await collect(runModel(async () =>
    new Response(JSON.stringify({ reply: ANSWER.reply, card: { title: 'Quiet Dino Nest Game', play: 'p', watch_for: 'w', script: '“Go!”' } }), { status: 200 }),
    messages, false));
  assert.match(json[json.length - 1].content[0].text, /fresh one/);
  // dedupeAnswer unit: silent opt is ignored, reply always rewritten
  const d = dedupeAnswer({ reply: 'Again!', card: { title: 'Quiet Dino Nest Game', play: 'p', watch_for: 'w', script: '“Go!”' } },
    ['Quiet Dino Nest'], 'dinosaurs', { silent: true });
  assert.match(d.reply, /fresh one/); assert.doesNotMatch(d.reply, /switch it up|same game again/); assert.ok(d.reply.includes(d.card.title)); assert.notEqual(d.card.title, 'Quiet Dino Nest Game');
});
test('adapter: local-only safety turn never fetches (streaming included)', async () => {
  let fetched = false;
  const out = await collect(runModel(
    async () => { fetched = true; throw new Error('must not fetch'); },
    [msg('user', 'my toddler put a bead in their mouth')]));
  assert.equal(fetched, false);
  assert.ok(!out[out.length - 1].content.some(p => p.type === 'tool-call'), 'bead safety turn has no card');
});

test('adapter: failed explicit help outcome retains the scaffolded local card, ordinary text does not', async () => {
  for (const explicit of [true, false]) {
    const calls = [];
    const note = msg('user', 'With help', 'help-outcome');
    if (explicit) note.metadata = { custom: { playAlongOutcome: 'help' } };
    const out = await collect(runModel(async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return sseResponse([sse('error', { error: 'unavailable' })]);
    }, [note]));
    assert.deepEqual(calls.map(c => c.url), ['/api/chat/stream']);
    assert.equal(calls[0].body.outcome, explicit ? 'help' : undefined);
    const script = out.at(-1).content[1].args.script;
    if (explicit) assert.match(script, /Together, slowly\. I start, you finish/);
    else assert.doesNotMatch(script, /Together, slowly\. I start, you finish/);
  }
});


test('adapter: stopping a progressive reveal leaves the prior active card', async () => {
  const ctl = new AbortController();
  const calls = [];
  const prior = { title: 'Previously visible game' };
  let active = prior;
  const model = createAssistantChatModel({
    apiBase: '', guestId: 'guest-1234567890', getSession: session,
    sleepFn: async () => {}, streamingSupported: false,
    fetchFn: async url => { calls.push(url); return new Response(JSON.stringify(ANSWER)); },
    onCard: card => { active = card; },
  });
  const gen = model.run({ messages: [msg('user', 'hi')], abortSignal: ctl.signal, runConfig: {}, context: {} });
  const first = await gen.next();
  assert.match(first.value.content[0].text, /▍$/);
  const activeBeforeStop = active;
  ctl.abort();
  assert.equal((await gen.next()).done, true);
  assert.strictEqual(activeBeforeStop, prior, 'unseen card must not become active during reveal');
  assert.strictEqual(active, prior, 'Stop preserves the last visible card/outcome association');
  assert.deepEqual(calls, ['/api/chat']);
});

test('adapter: card activation follows accepted final update on JSON and SSE', async () => {
  for (const streamingSupported of [false, true]) {
    for (const card of [ANSWER.card, null]) {
      const response = { ...ANSWER, card };
      const calls = [], published = [];
      const model = createAssistantChatModel({
        apiBase: '', guestId: 'guest-1234567890', getSession: session,
        sleepFn: async () => {}, streamingSupported,
        fetchFn: async url => {
          calls.push(url);
          return streamingSupported
            ? sseResponse([sentence('What a fun hiding game.'), sse('answer', response)])
            : new Response(JSON.stringify(response));
        },
        onCard: value => { published.push(value); },
      });
      const gen = model.run({ messages: [msg('user', 'hi')], abortSignal: new AbortController().signal, runConfig: {}, context: {} });
      let final;
      for (;;) {
        const next = await gen.next();
        if (next.done) break;
        assert.deepEqual(published, [], 'runtime has not applied this update yet');
        if (!next.value.content[0].text.endsWith('▍')) final = next.value.content;
      }
      assert.ok(final);
      assert.equal(published.length, 1, 'one activation after final consumption');
      assert.deepEqual(published[0], card ? final.find(part => part.type === 'tool-call').args : null);
      assert.deepEqual(calls, [streamingSupported ? '/api/chat/stream' : '/api/chat']);
    }
  }
});

test('adapter: Stop before accepting final card or cardless update does not replace prior card', async () => {
  for (const streamingSupported of [false, true]) {
    for (const card of [ANSWER.card, null]) {
      const ctl = new AbortController();
      const prior = { title: 'Visible prior game' };
      let active = prior;
      const response = { ...ANSWER, card };
      const model = createAssistantChatModel({
        apiBase: '', guestId: 'guest-1234567890', getSession: session,
        streamingSupported, sleepFn: async () => {},
        fetchFn: async () => streamingSupported
          ? sseResponse([sentence('What a fun hiding game.'), sse('answer', response)])
          : new Response(JSON.stringify(response)),
        onCard: value => { active = value; },
      });
      const gen = model.run({ messages: [msg('user', 'hi')], abortSignal: ctl.signal, runConfig: {}, context: {} });
      for (;;) {
        const next = await gen.next();
        assert.equal(next.done, false);
        if (!next.value.content[0].text.endsWith('▍')) {
          // The pinned runtime checks abort before applying the yielded update.
          ctl.abort();
          await gen.return();
          break;
        }
      }
      assert.strictEqual(active, prior, 'discarded final update must not alter active card');
    }
  }
});