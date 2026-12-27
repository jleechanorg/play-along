import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUSY_RETRY_MS,
  createAssistantChatModel,
} from '../src/assistantAdapter.ts';
import { QUICK_REPLIES } from '../src/transport.ts';

function userMsg(text, id = 'u1', metadata = undefined) {
  return {
    id,
    role: 'user',
    content: [{ type: 'text', text }],
    ...(metadata ? { metadata } : {}),
  };
}

function outcomeMsg(replyId = 'alone', id = 'outcome-receipt-01') {
  const reply = QUICK_REPLIES.find(r => r.id === replyId);
  return userMsg(reply.label, id, {
    custom: { playAlongOutcome: reply.id },
  });
}

async function drain(adapter, messages, abortController = new AbortController()) {
  const chunks = [];
  for await (const chunk of adapter.run({
    messages,
    abortSignal: abortController.signal,
    runConfig: {},
    context: {},
  })) {
    chunks.push(chunk);
  }
  return chunks;
}

function jsonResponse(body, status = 200, headers = { 'content-type': 'application/json' }) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
}

const VALID_ANSWER = {
  reply: 'Try one quick dino tap together right now.',
  card: {
    title: 'Tap Dino Feet',
    play: 'Tap twice on the floor and pause for a turn.',
    watch_for: 'They look up or tap back.',
    script: 'Tap, tap — your turn!',
  },
};

test('canRun returning false aborts before reading session, fetching, or publishing card', async () => {
  let getSessionCalls = 0;
  let fetchCalls = 0;
  let cardCalls = 0;
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    canRun: () => false,
    getSession: () => {
      getSessionCalls++;
      return { ageMonths: 24, track: 'communication', rung: 2, ageKnown: true };
    },
    onCard: () => { cardCalls++; },
    fetchFn: async () => {
      fetchCalls++;
      return jsonResponse(VALID_ANSWER);
    },
    sleepFn: async () => {},
  });

  const chunks = await drain(model, [userMsg('We have dinosaurs')]);
  assert.deepEqual(chunks, []);
  assert.equal(getSessionCalls, 0);
  assert.equal(fetchCalls, 0);
  assert.equal(cardCalls, 0);
});

test('canRun flipping false mid-turn suppresses onCard publication', async () => {
  let allowed = true;
  const published = [];
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    canRun: () => allowed,
    getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'dinosaurs' }),
    onCard: (c) => published.push(c),
    fetchFn: async () => {
      allowed = false;
      return jsonResponse(VALID_ANSWER);
    },
    sleepFn: async () => {},
  });

  const chunks = await drain(model, [userMsg('Something fun with dinosaurs')]);
  assert.ok(chunks.length >= 1);
  assert.deepEqual(published, []);
});

test('turn_id is sanitized, prefixed, padded to >=20 chars, and capped at 64 chars', async () => {
  const seenTurnIds = [];
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'blocks' }),
    fetchFn: async (_url, init) => {
      seenTurnIds.push(JSON.parse(init.body).turn_id);
      return jsonResponse(VALID_ANSWER);
    },
    sleepFn: async () => {},
  });

  await drain(model, [userMsg('stack blocks', 'a!b@c')]);
  await drain(model, [userMsg('stack blocks', 'x'.repeat(90))]);

  assert.equal(seenTurnIds.length, 2);
  assert.equal(seenTurnIds[0], 'turn-a-b-c0000000000');
  assert.equal(seenTurnIds[0].length, 20);
  assert.equal(seenTurnIds[1].length, 64);
  assert.match(seenTurnIds[1], /^turn-x+$/);
});

test('duplicate outcome receipt is rejected both from session history and in-memory re-run', async () => {
  let session = {
    ageMonths: 24,
    track: 'communication',
    rung: 2,
    ageKnown: true,
    interest: 'cars',
    outcomeReceiptIds: ['persisted-receipt-01'],
  };
  let fetchCalls = 0;
  let onSessionCalls = 0;
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    getSession: () => session,
    onSession: (s) => {
      onSessionCalls++;
      session = s;
    },
    fetchFn: async () => {
      fetchCalls++;
      return jsonResponse(VALID_ANSWER);
    },
    sleepFn: async () => {},
  });

  const fromSession = await drain(model, [outcomeMsg('alone', 'persisted-receipt-01')]);
  assert.equal(fromSession.length, 1);
  assert.match(fromSession[0].content[0].text, /already recorded/i);
  assert.equal(fetchCalls, 0);
  assert.equal(onSessionCalls, 0);

  // First run with a fresh receipt updates session and calls fetch once.
  await drain(model, [outcomeMsg('alone', 'fresh-receipt-0001')]);
  assert.equal(fetchCalls, 1);
  assert.equal(session.rung, 3);
  assert.ok(session.outcomeReceiptIds.includes('fresh-receipt-0001'));

  // Clear persisted list to verify the adapter's in-memory Set also blocks re-runs.
  session = { ...session, outcomeReceiptIds: [] };
  const rerun = await drain(model, [outcomeMsg('alone', 'fresh-receipt-0001')]);
  assert.equal(rerun.length, 1);
  assert.match(rerun[0].content[0].text, /already recorded/i);
  assert.equal(fetchCalls, 1);
  assert.equal(session.rung, 3);
});

test('invalid deliberate age resets ageKnown/ageAsks and serves age-flexible game without fetching', async () => {
  let saved = null;
  let fetchCalls = 0;
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    getSession: () => ({
      ageMonths: 24.5,
      track: 'communication',
      rung: 2,
      ageKnown: true,
      ageAsks: 4,
      interest: 'trains',
    }),
    onSession: (s) => { saved = s; },
    fetchFn: async () => {
      fetchCalls++;
      return jsonResponse(VALID_ANSWER);
    },
    sleepFn: async () => {},
  });

  const chunks = await drain(model, [userMsg('we like trains')]);
  const last = chunks[chunks.length - 1];
  assert.equal(fetchCalls, 0);
  assert.ok(saved);
  assert.equal(saved.ageKnown, false);
  assert.equal(saved.ageAsks, 1);
  assert.match(last.content[0].text, /age-flexible game/i);
  assert.match(last.content[0].text, /Quick question so I can size the next game right/i);
  assert.equal(last.content[1].type, 'tool-call');
});

test('unknown-age prompts step from full ask (0) to short reminder (1) to silent (2+)', async () => {
  const runWithAsks = async (ageAsks, interest) => {
    let saved = null;
    const model = createAssistantChatModel({
      apiBase: 'https://example.test',
      guestId: 'guest-abcdefghijklmnop',
      getSession: () => ({
        ageMonths: 24,
        track: 'communication',
        rung: 2,
        ageKnown: false,
        ageAsks,
        interest,
      }),
      onSession: (s) => { saved = s; },
      fetchFn: async () => { throw new Error('must not fetch'); },
      sleepFn: async () => {},
    });
    const chunks = await drain(model, [userMsg('hello')]);
    return { text: chunks[chunks.length - 1].content[0].text, ageAsks: saved.ageAsks };
  };

  const ask0NoInterest = await runWithAsks(0, undefined);
  assert.match(ask0NoInterest.text, /what do they love playing with/i);
  assert.equal(ask0NoInterest.ageAsks, 1);

  const ask1 = await runWithAsks(1, 'blocks');
  assert.match(ask1.text, /Tell me their age anytime/i);
  assert.equal(ask1.ageAsks, 2);

  const ask2 = await runWithAsks(2, 'blocks');
  assert.ok(!/how old|Tell me their age/i.test(ask2.text));
  assert.equal(ask2.ageAsks, 3);
});

test('busy 429 retries up to BUSY_RETRY_MS.length with exact backoff and succeeds on later attempt', async () => {
  const delays = [];
  let calls = 0;
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'dinosaurs' }),
    sleepFn: async (ms) => { delays.push(ms); },
    revealMs: 0,
    fetchFn: async () => {
      calls++;
      if (calls <= BUSY_RETRY_MS.length) {
        return jsonResponse({ error: 'Server busy right now' }, 429);
      }
      return jsonResponse(VALID_ANSWER);
    },
  });

  const chunks = await drain(model, [userMsg('dinosaurs')]);
  const last = chunks[chunks.length - 1];
  assert.equal(calls, BUSY_RETRY_MS.length + 1);
  assert.deepEqual(delays, BUSY_RETRY_MS);
  assert.equal(last.content[0].text, VALID_ANSWER.reply);
  assert.equal(last.content[1].args.title, VALID_ANSWER.card.title);
});

test('exhausted busy 429 retries fall back locally without leaking raw error or quota copy', async () => {
  const delays = [];
  let calls = 0;
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'dinosaurs' }),
    sleepFn: async (ms) => { delays.push(ms); },
    revealMs: 0,
    fetchFn: async () => {
      calls++;
      return jsonResponse({ error: 'busy quota exceeded' }, 429);
    },
  });

  const chunks = await drain(model, [userMsg('dinosaurs')]);
  const last = chunks[chunks.length - 1];
  assert.equal(calls, BUSY_RETRY_MS.length + 1);
  assert.deepEqual(delays, BUSY_RETRY_MS);
  assert.equal(last.content[1].type, 'tool-call');
  assert.ok(!/quota exceeded|Request failed/i.test(last.content[0].text));
});

test('non-busy 429 and non-JSON 500 responses do not retry and fall back cleanly', async () => {
  for (const [status, body] of [
    [429, JSON.stringify({ error: 'Daily limit reached' })],
    [500, 'upstream gateway html error '.repeat(20)],
  ]) {
    let calls = 0;
    const delays = [];
    const model = createAssistantChatModel({
      apiBase: 'https://example.test',
      guestId: 'guest-abcdefghijklmnop',
      getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'dinosaurs' }),
      sleepFn: async (ms) => { delays.push(ms); },
      revealMs: 0,
      fetchFn: async () => {
        calls++;
        return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
      },
    });

    const chunks = await drain(model, [userMsg('dinosaurs')]);
    const last = chunks[chunks.length - 1];
    assert.equal(calls, 1, `status ${status} must not retry`);
    assert.deepEqual(delays, []);
    assert.equal(last.content[1].type, 'tool-call');
    assert.ok(!/upstream gateway html error|Daily limit reached/i.test(last.content[0].text));
  }
});

test('abort during busy retry backoff stops without extra fetch or onCard call', async () => {
  const controller = new AbortController();
  let calls = 0;
  let cardPublished = false;
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'dinosaurs' }),
    onCard: () => { cardPublished = true; },
    sleepFn: async () => { controller.abort(); },
    fetchFn: async () => {
      calls++;
      return jsonResponse({ error: 'busy' }, 429);
    },
  });

  const chunks = await drain(model, [userMsg('dinosaurs')], controller);
  assert.equal(calls, 1);
  assert.equal(cardPublished, false);
  assert.deepEqual(chunks, []);
});

test('excluded no-variations signal replies locally with card: null and never fetches', async () => {
  let fetchCalls = 0;
  const published = [];
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'dinosaurs' }),
    onCard: (c) => published.push(c),
    fetchFn: async () => {
      fetchCalls++;
      return jsonResponse(VALID_ANSWER);
    },
    sleepFn: async () => {},
    revealMs: 0,
  });

  const chunks = await drain(model, [userMsg('no more variations please')]);
  const last = chunks[chunks.length - 1];
  assert.equal(fetchCalls, 0);
  assert.equal(last.content.length, 1);
  assert.equal(last.content[0].type, 'text');
  assert.deepEqual(published, [null]);
});

test('stream response with wrong content-type cancels body once and falls back locally', async () => {
  let cancelled = false;
  let calls = 0;
  const model = createAssistantChatModel({
    apiBase: 'https://example.test',
    guestId: 'guest-abcdefghijklmnop',
    streamingSupported: true,
    getSession: () => ({ ageMonths: 24, track: 'communication', rung: 2, ageKnown: true, interest: 'dinosaurs' }),
    sleepFn: async () => {},
    revealMs: 0,
    fetchFn: async () => {
      calls++;
      const body = new ReadableStream({
        cancel() { cancelled = true; },
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const chunks = await drain(model, [userMsg('dinosaurs')]);
  const last = chunks[chunks.length - 1];
  assert.equal(calls, 1);
  assert.equal(cancelled, true);
  assert.equal(last.content[1].type, 'tool-call');
});
