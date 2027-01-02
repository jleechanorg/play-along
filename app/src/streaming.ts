// Sentence-streaming client core for PlayAlong (Jeffrey approved shipping
// 2026-12-19; prototyped in ~/workspace/proactivity/playalong-streaming/).
//
// The server makes ONE model call with the same strict json_schema, but
// with stream:true, and releases the coach reply one complete sentence at
// a time over SSE — only after that sentence passes the same checks the
// full answer faces today. The game card is never streamed: it arrives
// in the final `answer` event after the complete Answer passes the full,
// unchanged server validation. This module is the client half only
// (SSE parsing + turn orchestration); the extractor / sentence safety
// buffer live server-side in Rust.
//
// Select JSON before dispatch when streaming is unsupported. Once the
// stream POST is attempted, neither missing response bytes nor even a
// refund receipt proves another automatic request is safe. Replace any
// interrupted stream with the local fallback; an actual final answer
// remains authoritative (including server-provided local fallback).
import { parseAnswer, type Answer } from './transport.ts';

export interface SseEvent { event: string; data: string }

/** Incremental Server-Sent Events parser (chunk-boundary safe, CRLF-safe). */
export class SseParser {
  private buf = '';

  push(chunk: string): SseEvent[] {
    this.buf += chunk;
    // Normalize CRLF/CR to LF, but hold a trailing CR: it may be half of
    // a CRLF split across chunks.
    let held = '';
    if (this.buf.endsWith('\r')) { held = '\r'; this.buf = this.buf.slice(0, -1); }
    this.buf = this.buf.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const out: SseEvent[] = [];
    for (;;) {
      const idx = this.buf.indexOf('\n\n');
      if (idx < 0) break;
      const block = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 2);
      const ev = parseSseBlock(block);
      if (ev) out.push(ev);
    }
    this.buf += held;
    return out;
  }

  /** Parse a final event that arrived without its trailing blank line. */
  flush(): SseEvent[] {
    const block = this.buf.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    this.buf = '';
    const ev = block.trim() ? parseSseBlock(block) : null;
    return ev ? [ev] : [];
  }
}

function parseSseBlock(block: string): SseEvent | null {
  if (typeof block !== 'string' || !block) return null;
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue; // keepalive comment
    if (line.startsWith('event:')) event = line.slice(6).trim() || 'message';
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  return data.length ? { event, data: data.join('\n') } : null;
}

/** A stream was attempted and then failed: the caller must
 *  replace the partial reply with the local fallback game and must NOT
 *  make a second model call. */
export class RetractError extends Error {
  constructor(message: string) { super(message); this.name = 'RetractError'; }
}

export interface StreamTurnDeps {
  /** Absent when selected transport is JSON, before any POST. A supplied
   *  opener represents a stream attempt; null/throw is a failure, not a
   *  signal to switch transports. */
  openStream?: () => Promise<AsyncIterable<string> | null>;
  /** JSON path, used only when selected before a stream POST. */
  fetchJsonAnswer: () => Promise<Answer>;
  /** Called with cumulative validated reply text as sentences release. */
  onSentence: (cumulativeText: string) => void;
  /** Immediate server-composed preview (never model text), shown while
   *  the provider buffers the reply. Replaced by partial/sentence text;
   *  never authorizes a second request. */
  onPreview?: (text: string) => void;
  /** Cumulative complete-word opening of sentence one, released before
   *  its terminator arrives. */
  onPartial?: (cumulativeText: string) => void;
  /** User cancellation: an aborted turn never falls back to JSON and
   *  never retracts to the local game — it just stops. */
  signal?: AbortSignal;
}

const abortError = (): Error => {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return e;
};

/**
 * One chat turn, transport chosen before dispatch. Wire events:
 *   preview  {"text": "<server-composed early feedback>"}
 *   partial  {"text": "<cumulative complete-word opening>"}
 *   sentence {"text": "<one validated sentence>", "seq": n}
 *   answer   {"reply": ..., "card": {...}, ...}  (same shape as /api/chat)
 *   error    {"error": "...", "retract": bool, "refunded": bool}
 */
export async function runStreamingTurn(deps: StreamTurnDeps): Promise<Answer> {
  if (deps.signal?.aborted) throw abortError();
  if (!deps.openStream) return deps.fetchJsonAnswer();
  let stream: AsyncIterable<string> | null;
  try { stream = await deps.openStream(); } catch (e) {
    if (deps.signal?.aborted) throw abortError();
    throw new RetractError(e instanceof Error ? e.message : 'stream unavailable');
  }
  if (deps.signal?.aborted) throw abortError();
  if (!stream) throw new RetractError('stream unavailable');

  const parser = new SseParser();
  let shown = '';
  let sentencesShown = 0;

  // Only the final answer event settles an attempted stream.
  const handle = (ev: SseEvent): Answer | null => {
    if (ev.event === 'preview' || ev.event === 'partial') {
      const p = JSON.parse(ev.data) as { text?: unknown } | null;
      const text = p && typeof p === 'object' && !Array.isArray(p) ? p.text : undefined;
      if (typeof text !== 'string' || !text.trim()) throw new Error(`bad ${ev.event} shape`);
      if (sentencesShown === 0) {
        if (ev.event === 'preview') deps.onPreview?.(text);
        else deps.onPartial?.(text);
      }
      return null;
    }
    if (ev.event === 'sentence') {
      const p = JSON.parse(ev.data) as { text?: unknown } | null;
      const text = p && typeof p === 'object' && !Array.isArray(p) ? p.text : undefined;
      if (typeof text !== 'string' || !text.trim()) throw new Error('bad sentence shape');
      shown = shown ? `${shown} ${text}` : text;
      sentencesShown++;
      deps.onSentence(shown);
      return null;
    }
    if (ev.event === 'answer') return parseAnswer(ev.data);
    if (ev.event === 'error') {
      const p = JSON.parse(ev.data) as { error?: unknown };
      throw new RetractError(typeof p?.error === 'string' ? p.error : 'stream failed');
    }
    return null; // unknown event: ignore (forward-compatible)
  };

  let settled: Answer | null = null;
  try {
    outer: for await (const chunk of stream) {
      for (const ev of parser.push(chunk)) {
        settled = handle(ev);
        if (settled) break outer;
      }
    }
    if (!settled) {
      for (const ev of parser.flush()) {
        settled = handle(ev);
        if (settled) break;
      }
    }
  } catch (e) {
    if (deps.signal?.aborted) throw abortError();
    if (e instanceof RetractError) throw e;
    throw new RetractError('stream interrupted');
  }
  if (deps.signal?.aborted) throw abortError();
  if (settled) return settled;
  throw new RetractError('stream ended without final answer');
}
