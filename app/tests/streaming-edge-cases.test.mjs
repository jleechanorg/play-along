import test from 'node:test';
import assert from 'node:assert/strict';
import { SseParser, RetractError, runStreamingTurn } from '../src/streaming.ts';

const VALID_ANSWER = {
  reply: 'What a fun hiding game. Let them lead the last step.',
  card: {
    title: 'Quiet Dino Nest',
    play: 'Build a nest.',
    watch_for: 'Placing a block.',
    script: '“Build it up!”',
  },
};

const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const sentence = (text, seq = 0) => sse('sentence', { text, seq });

async function* chunks(...parts) {
  for (const part of parts) {
    if (part instanceof Error) throw part;
    yield part;
  }
}

const jsonAnswer = (counter) => async () => {
  counter.n++;
  return VALID_ANSWER;
};

// ------------------------------------------------------------- SseParser edges

test('SseParser: bare CR endings, split double-CR boundary, and trailing CR before flush', () => {
  const parser = new SseParser();

  // Bare CR line endings with CRCR event separator split across chunks.
  assert.deepEqual(parser.push('event: sentence\rdata: {"text":"One."}\r'), []);
  const [first] = parser.push('\rdata: {"text":"ignored"}\r');
  assert.deepEqual(first, { event: 'sentence', data: '{"text":"One."}' });

  // Flush resolves the held trailing CR into a final event and clears state.
  const [flushed] = parser.flush();
  assert.deepEqual(flushed, { event: 'message', data: '{"text":"ignored"}' });
  assert.deepEqual(parser.flush(), []);
});

test('SseParser: defaults event to message, ignores unknown fields and data-less blocks, trims only leading data spaces', () => {
  const parser = new SseParser();
  const wire = [
    '',
    ': comment only',
    'event: orphan',
    'id: 42\nretry: 1000\nevent:   custom  \nevent:  final  \ndata:   keep trailing  \ndata: line 2',
    'data: bare message',
  ].join('\n\n') + '\n\n';

  const events = parser.push(wire);
  assert.deepEqual(events, [
    { event: 'final', data: 'keep trailing  \nline 2' },
    { event: 'message', data: 'bare message' },
  ]);
  assert.deepEqual(parser.push(''), []);
});

test('SseParser: flush returns empty for whitespace, comments, or event-only buffer', () => {
  for (const raw of ['', '   \r\n\n  ', ': keepalive\n', 'event: ping\r\n']) {
    const parser = new SseParser();
    parser.push(raw);
    assert.deepEqual(parser.flush(), [], `expected empty flush for ${JSON.stringify(raw)}`);
    assert.deepEqual(parser.flush(), [], 'buffer cleared after flush');
  }
});

// ------------------------------------------------------ runStreamingTurn edges

test('runStreamingTurn: ignores preview and partial callbacks after first sentence while still validating shapes', async () => {
  const counter = { n: 0 };
  const calls = [];
  const answer = await runStreamingTurn({
    openStream: async () => chunks(
      sentence('First line.'),
      sse('preview', { text: 'Too late preview' }),
      sse('partial', { text: 'Too late partial' }),
      sse('answer', VALID_ANSWER),
    ),
    fetchJsonAnswer: jsonAnswer(counter),
    onSentence: (t) => calls.push(['sentence', t]),
    onPreview: (t) => calls.push(['preview', t]),
    onPartial: (t) => calls.push(['partial', t]),
  });

  assert.deepEqual(answer, VALID_ANSWER);
  assert.equal(counter.n, 0);
  assert.deepEqual(calls, [['sentence', 'First line.']]);
});

test('runStreamingTurn: malformed preview, partial, and sentence payloads retract without JSON fallback', async () => {
  const badEvents = [
    sse('preview', { text: '   ' }),
    sse('preview', { text: 123 }),
    'event: preview\ndata: {not json}\n\n',
    sse('partial', { text: '' }),
    sse('partial', { text: null }),
    'event: partial\ndata: [broken\n\n',
    sse('sentence', { text: ' \t ' }),
    sse('sentence', { text: 42 }),
    'event: sentence\ndata: undefined\n\n',
    // Even after a valid sentence, a malformed late preview still retracts.
    sentence('First line.') + sse('preview', { text: '' }),
  ];

  for (const wire of badEvents) {
    const counter = { n: 0 };
    await assert.rejects(
      runStreamingTurn({
        openStream: async () => chunks(wire),
        fetchJsonAnswer: jsonAnswer(counter),
        onSentence: () => {},
        onPreview: () => {},
        onPartial: () => {},
      }),
      (err) => err instanceof RetractError && err.message === 'stream interrupted',
    );
    assert.equal(counter.n, 0);
  }
});

test('runStreamingTurn: error event without string error uses default RetractError message', async () => {
  for (const payload of [{}, { error: 500 }, { error: null }, { error: ['boom'] }]) {
    const counter = { n: 0 };
    await assert.rejects(
      runStreamingTurn({
        openStream: async () => chunks(sse('error', payload)),
        fetchJsonAnswer: jsonAnswer(counter),
        onSentence: () => assert.fail('must not emit sentence'),
      }),
      (err) => err instanceof RetractError && err.message === 'stream failed',
    );
    assert.equal(counter.n, 0);
  }
});

test('runStreamingTurn: ignores unknown events, flushes unterminated answer, and stops after first answer', async () => {
  const counter = { n: 0 };
  const sentences = [];
  const unterminatedAnswer = `event: answer\ndata: ${JSON.stringify(VALID_ANSWER)}`;

  const fromFlush = await runStreamingTurn({
    openStream: async () => chunks(
      sse('future_meta', { version: 2 }),
      sentence('One.'),
      unterminatedAnswer,
    ),
    fetchJsonAnswer: jsonAnswer(counter),
    onSentence: (t) => sentences.push(t),
  });
  assert.deepEqual(fromFlush, VALID_ANSWER);
  assert.deepEqual(sentences, ['One.']);
  assert.equal(counter.n, 0);

  // Trailing error or sentence in the same chunk after answer is ignored.
  const trailingSentences = [];
  const fromFirstAnswer = await runStreamingTurn({
    openStream: async () => chunks(
      sse('answer', VALID_ANSWER) +
      sentence('Must not appear.') +
      sse('error', { error: 'late failure' }),
    ),
    fetchJsonAnswer: jsonAnswer(counter),
    onSentence: (t) => trailingSentences.push(t),
  });
  assert.deepEqual(fromFirstAnswer, VALID_ANSWER);
  assert.deepEqual(trailingSentences, []);
  assert.equal(counter.n, 0);
});

test('runStreamingTurn: preview/partial without optional callbacks and non-Error openStream throw', async () => {
  const counter = { n: 0 };
  const answer = await runStreamingTurn({
    openStream: async () => chunks(
      sse('preview', { text: 'Thinking...' }),
      sse('partial', { text: 'What a' }),
      sse('answer', VALID_ANSWER),
    ),
    fetchJsonAnswer: jsonAnswer(counter),
    onSentence: () => {},
  });
  assert.deepEqual(answer, VALID_ANSWER);
  assert.equal(counter.n, 0);

  await assert.rejects(
    runStreamingTurn({
      openStream: async () => { throw 'raw string failure'; },
      fetchJsonAnswer: jsonAnswer(counter),
      onSentence: () => {},
    }),
    (err) => err instanceof RetractError && err.message === 'stream unavailable',
  );
  assert.equal(counter.n, 0);
});

test('runStreamingTurn: AbortSignal firing during openStream reject, resolve, or after answer yields AbortError', async () => {
  const counter = { n: 0 };

  // Abort while openStream rejects.
  const ctlReject = new AbortController();
  await assert.rejects(
    runStreamingTurn({
      openStream: async () => { ctlReject.abort(); throw new Error('cancelled'); },
      fetchJsonAnswer: jsonAnswer(counter),
      onSentence: () => {},
      signal: ctlReject.signal,
    }),
    (err) => err.name === 'AbortError',
  );

  // Abort while openStream resolves.
  const ctlResolve = new AbortController();
  await assert.rejects(
    runStreamingTurn({
      openStream: async () => { ctlResolve.abort(); return chunks(sse('answer', VALID_ANSWER)); },
      fetchJsonAnswer: jsonAnswer(counter),
      onSentence: () => {},
      signal: ctlResolve.signal,
    }),
    (err) => err.name === 'AbortError',
  );

  // Abort during onSentence in the same chunk as answer (before final settlement check).
  const ctlAfter = new AbortController();
  await assert.rejects(
    runStreamingTurn({
      openStream: async () => chunks(sentence('Hi.') + sse('answer', VALID_ANSWER)),
      fetchJsonAnswer: jsonAnswer(counter),
      onSentence: () => { ctlAfter.abort(); },
      signal: ctlAfter.signal,
    }),
    (err) => err.name === 'AbortError',
  );

  assert.equal(counter.n, 0);
});
