import test from 'node:test';
import assert from 'node:assert/strict';
import { SseParser, RetractError, runStreamingTurn } from '../src/streaming.ts';

const ANSWER = {
  reply: 'Try rolling the blue ball back and forth.',
  card: {
    title: 'Ball Roll Pause',
    play: 'Sit across from each other and roll the ball slowly.',
    watch_for: 'Waiting with hands open for the next roll.',
    script: '"Your turn to roll!"',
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

// ------------------------------------------------------------ SseParser edges

test('SseParser: bare CR delimiters and held trailing CR before non-LF', () => {
  const parser = new SseParser();
  assert.deepEqual(parser.push('event: sentence\r'), []);

  // Trailing CR is held in case the next chunk begins with LF (split CRLF).
  assert.deepEqual(parser.push('data: {"text":"One.","seq":0}\r\r'), []);

  // Calling flush() releases the held CR as LF and completes the event.
  const flushed = parser.flush();
  assert.deepEqual(flushed, [{ event: 'sentence', data: '{"text":"One.","seq":0}' }]);
  assert.deepEqual(parser.flush(), []);

  // A subsequent non-LF chunk also converts a held CR into LF immediately.
  assert.deepEqual(parser.push('event: sentence\r'), []);
  const emitted = parser.push('data: {"text":"Two.","seq":1}\r\r ');
  assert.deepEqual(emitted, [{ event: 'sentence', data: '{"text":"Two.","seq":1}' }]);
  assert.deepEqual(parser.flush(), []);
});

test('SseParser: default message event, comment-only blocks, and event-only blocks', () => {
  const parser = new SseParser();
  const wire = [
    ': just a comment\n\n',
    'event: preview\n\n',
    'data: {"text":"hello"}\n\n',
    'id: 42\nretry: 3000\nevent: notice\ndata: value: with: colons   \n\n',
  ].join('');

  const events = parser.push(wire);
  assert.deepEqual(events, [
    { event: 'message', data: '{"text":"hello"}' },
    { event: 'notice', data: 'value: with: colons   ' },
  ]);
});

test('SseParser: multi-event chunk with trailing partial event flushed cleanly', () => {
  const parser = new SseParser();
  const events = parser.push(
    sentence('First.') +
    sentence('Second.', 1) +
    'event: answer\r\ndata: {"reply":"ok"}'
  );
  assert.equal(events.length, 2);
  assert.equal(events[0].event, 'sentence');
  assert.equal(events[1].event, 'sentence');

  const tail = parser.flush();
  assert.deepEqual(tail, [{ event: 'answer', data: '{"reply":"ok"}' }]);

  // After flush, parser buffer is clean and reusable.
  assert.deepEqual(parser.flush(), []);
  assert.deepEqual(parser.push(sentence('Third.', 2)), [
    { event: 'sentence', data: '{"text":"Third.","seq":2}' },
  ]);
});

test('SseParser: flush ignores whitespace-only and comment-only trailing buffers', () => {
  const parser = new SseParser();
  assert.deepEqual(parser.push('   \r\n: keepalive\r'), []);
  assert.deepEqual(parser.flush(), []);
});

test('SseParser: multiple data lines join with LF and trim only leading space', () => {
  const parser = new SseParser();
  const events = parser.push('event: note\ndata:   line one\ndata:line two  \ndata:\n\n');
  assert.deepEqual(events, [{ event: 'note', data: 'line one\nline two  \n' }]);
});

// ------------------------------------------------------ runStreamingTurn edges

test('runStreamingTurn: JSON path returns directly when openStream is absent', async () => {
  let jsonCalls = 0;
  let sentenceCalls = 0;
  const result = await runStreamingTurn({
    fetchJsonAnswer: async () => {
      jsonCalls++;
      return ANSWER;
    },
    onSentence: () => {
      sentenceCalls++;
    },
  });
  assert.deepEqual(result, ANSWER);
  assert.equal(jsonCalls, 1);
  assert.equal(sentenceCalls, 0);
});

test('runStreamingTurn: unknown events are ignored and answer settles without trailing blank line', async () => {
  let jsonCalls = 0;
  const shown = [];
  const result = await runStreamingTurn({
    openStream: async () =>
      chunks(
        sse('future_meta', { version: 2 }),
        sentence('Try rolling.'),
        'event: unknown_event\ndata: not-even-json\n\n',
        `event: answer\ndata: ${JSON.stringify(ANSWER)}`
      ),
    fetchJsonAnswer: async () => {
      jsonCalls++;
      return ANSWER;
    },
    onSentence: (text) => shown.push(text),
  });
  assert.deepEqual(result, ANSWER);
  assert.equal(jsonCalls, 0);
  assert.deepEqual(shown, ['Try rolling.']);
});

test('runStreamingTurn: preview and partial are suppressed after first sentence', async () => {
  const events = [];
  const result = await runStreamingTurn({
    openStream: async () =>
      chunks(
        sse('preview', { text: 'Warming up…' }),
        sse('partial', { text: 'Try rolling' }),
        sentence('Try rolling.'),
        sse('preview', { text: 'Late preview' }),
        sse('partial', { text: 'Late partial' }),
        sentence('Keep it slow.', 1),
        sse('answer', ANSWER)
      ),
    fetchJsonAnswer: async () => {
      throw new Error('must not call JSON');
    },
    onPreview: (text) => events.push(['preview', text]),
    onPartial: (text) => events.push(['partial', text]),
    onSentence: (text) => events.push(['sentence', text]),
  });
  assert.deepEqual(result, ANSWER);
  assert.deepEqual(events, [
    ['preview', 'Warming up…'],
    ['partial', 'Try rolling'],
    ['sentence', 'Try rolling.'],
    ['sentence', 'Try rolling. Keep it slow.'],
  ]);
});

test('runStreamingTurn: missing optional onPreview/onPartial callbacks are tolerated', async () => {
  const shown = [];
  const result = await runStreamingTurn({
    openStream: async () =>
      chunks(
        sse('preview', { text: 'Thinking…' }),
        sse('partial', { text: 'Opening words' }),
        sentence('Here is a game.'),
        sse('answer', ANSWER)
      ),
    fetchJsonAnswer: async () => {
      throw new Error('must not call JSON');
    },
    onSentence: (text) => shown.push(text),
  });
  assert.deepEqual(result, ANSWER);
  assert.deepEqual(shown, ['Here is a game.']);
});

test('runStreamingTurn: stops processing trailing events after final answer in same chunk', async () => {
  const shown = [];
  const result = await runStreamingTurn({
    openStream: async () =>
      chunks(
        sse('answer', ANSWER) +
        sentence('Should not appear.') +
        sse('error', { error: 'trailing error' })
      ),
    fetchJsonAnswer: async () => {
      throw new Error('must not call JSON');
    },
    onSentence: (text) => shown.push(text),
  });
  assert.deepEqual(result, ANSWER);
  assert.deepEqual(shown, []);
});

test('runStreamingTurn: error event uses fallback message when error field is non-string', async () => {
  for (const payload of [{}, { error: null }, { error: 500 }, { error: ['boom'] }]) {
    let jsonCalls = 0;
    await assert.rejects(
      runStreamingTurn({
        openStream: async () => chunks(sse('error', payload)),
        fetchJsonAnswer: async () => {
          jsonCalls++;
          return ANSWER;
        },
        onSentence: () => {},
      }),
      (err) => err instanceof RetractError && err.message === 'stream failed'
    );
    assert.equal(jsonCalls, 0);
  }
});

test('runStreamingTurn: non-Error throw from openStream surfaces RetractError stream unavailable', async () => {
  let jsonCalls = 0;
  await assert.rejects(
    runStreamingTurn({
      openStream: async () => {
        throw 'offline';
      },
      fetchJsonAnswer: async () => {
        jsonCalls++;
        return ANSWER;
      },
      onSentence: () => {},
    }),
    (err) => err instanceof RetractError && err.message === 'stream unavailable'
  );
  assert.equal(jsonCalls, 0);
});

test('runStreamingTurn: abort right after openStream resolves throws AbortError', async () => {
  const ctl = new AbortController();
  let jsonCalls = 0;
  let iterated = false;
  await assert.rejects(
    runStreamingTurn({
      openStream: async () => {
        ctl.abort();
        return (async function* () {
          iterated = true;
          yield sse('answer', ANSWER);
        })();
      },
      fetchJsonAnswer: async () => {
        jsonCalls++;
        return ANSWER;
      },
      onSentence: () => {},
      signal: ctl.signal,
    }),
    (err) => err.name === 'AbortError'
  );
  assert.equal(iterated, false);
  assert.equal(jsonCalls, 0);
});

test('runStreamingTurn: abort inside openStream rejection throws AbortError, not RetractError', async () => {
  const ctl = new AbortController();
  let jsonCalls = 0;
  await assert.rejects(
    runStreamingTurn({
      openStream: async () => {
        ctl.abort();
        throw new Error('fetch aborted');
      },
      fetchJsonAnswer: async () => {
        jsonCalls++;
        return ANSWER;
      },
      onSentence: () => {},
      signal: ctl.signal,
    }),
    (err) => err.name === 'AbortError'
  );
  assert.equal(jsonCalls, 0);
});

test('runStreamingTurn: malformed sentence after valid sentence retracts as stream interrupted', async () => {
  let jsonCalls = 0;
  const shown = [];
  await assert.rejects(
    runStreamingTurn({
      openStream: async () =>
        chunks(sentence('First good sentence.'), 'event: sentence\ndata: {"text":"   "}\n\n'),
      fetchJsonAnswer: async () => {
        jsonCalls++;
        return ANSWER;
      },
      onSentence: (text) => shown.push(text),
    }),
    (err) => err instanceof RetractError && err.message === 'stream interrupted'
  );
  assert.equal(jsonCalls, 0);
  assert.deepEqual(shown, ['First good sentence.']);
});
