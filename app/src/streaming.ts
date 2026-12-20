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
// Fallback rule (the safety/quota contract): the server never
// dead-ends a turn. On any model/validation/provider failure it
// refunds unconditionally and serves a deterministic constraint-aware
// local fallback in the normal answer event (fallback:true,
// refunded:true, retract:true when a sentence was already shown, so
// the final reply replaces it). The error-event handling below is
// retained for network failures and older servers: the JSON path
// (POST /api/chat, SAME turn_id) is used iff no sentence was ever
// shown; once a sentence is shown, a later failure throws
// RetractError and the caller substitutes the local fallback game.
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
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue; // keepalive comment
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  return data.length ? { event, data: data.join('\n') } : null;
}

/** A sentence was already shown and the turn then failed: the caller must
 *  replace the partial reply with the local fallback game and must NOT
 *  make a second model call. */
export class RetractError extends Error {
  constructor(message: string) { super(message); this.name = 'RetractError'; }
}

export interface StreamTurnDeps {
  /** POST /api/chat/stream; resolves to an async iterable of SSE text
   *  chunks, or throws / returns null if streaming is unavailable
   *  (non-200, wrong content-type, no readable body on this platform). */
  openStream: () => Promise<AsyncIterable<string> | null>;
  /** Current JSON path: POST /api/chat with the SAME turn_id. Safe to
   *  reuse because the server refunds (releasing the turn_id) whenever
   *  it fails before emitting a sentence. */
  fetchJsonAnswer: () => Promise<Answer>;
  /** Called with cumulative validated reply text as sentences release. */
  onSentence: (cumulativeText: string) => void;
  /** Immediate server-composed preview (never model text), shown while
   *  the provider buffers the reply. Replaced by partial/sentence text;
   *  does not affect fallback/retract: a pre-sentence failure still
   *  falls back to JSON with the same turn_id. */
  onPreview?: (text: string) => void;
  /** Cumulative complete-word opening of sentence one, released before
   *  its terminator arrives. Same fallback rule as preview: only a
   *  complete shown sentence blocks the JSON fallback. */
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
 * One chat turn, streaming-first with JSON fallback (see header for the
 * fallback/retract contract). Wire events:
 *   preview  {"text": "<server-composed early feedback>"}
 *   partial  {"text": "<cumulative complete-word opening>"}
 *   sentence {"text": "<one validated sentence>", "seq": n}
 *   answer   {"reply": ..., "card": {...}, ...}  (same shape as /api/chat)
 *   error    {"error": "...", "retract": bool, "refunded": bool}
 */
export async function runStreamingTurn(deps: StreamTurnDeps): Promise<Answer> {
  if (deps.signal?.aborted) throw abortError();
  let stream: AsyncIterable<string> | null = null;
  try { stream = await deps.openStream(); } catch { stream = null; }
  if (deps.signal?.aborted) throw abortError();
  if (!stream) return deps.fetchJsonAnswer();

  const parser = new SseParser();
  let shown = '';
  let sentencesShown = 0;

  // Returns an Answer when the turn resolves (answer event, or JSON
  // fallback after a pre-sentence error event), else null to keep reading.
  const handle = (ev: SseEvent): Promise<Answer> | Answer | null => {
    if (ev.event === 'preview' || ev.event === 'partial') {
      const { text } = JSON.parse(ev.data) as { text: string };
      if (typeof text !== 'string' || !text.trim()) throw new Error(`bad ${ev.event} shape`);
      if (sentencesShown === 0) {
        if (ev.event === 'preview') deps.onPreview?.(text);
        else deps.onPartial?.(text);
      }
      return null;
    }
    if (ev.event === 'sentence') {
      const { text } = JSON.parse(ev.data) as { text: string };
      if (typeof text !== 'string' || !text.trim()) throw new Error('bad sentence shape');
      shown = shown ? `${shown} ${text}` : text;
      sentencesShown++;
      deps.onSentence(shown);
      return null;
    }
    if (ev.event === 'answer') return parseAnswer(ev.data);
    if (ev.event === 'error') {
      const p = JSON.parse(ev.data) as { error?: string; retract?: boolean };
      if (sentencesShown > 0 || p.retract) {
        throw new RetractError(p.error ?? 'stream failed after partial reply');
      }
      return deps.fetchJsonAnswer();
    }
    return null; // unknown event: ignore (forward-compatible)
  };

  // The settled result is returned OUTSIDE the try: awaiting the JSON
  // fallback inside it would let its rejection land in catch and trigger
  // a second /api/chat call.
  let settled: Promise<Answer> | Answer | null = null;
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
    if (sentencesShown > 0) throw new RetractError('stream interrupted after partial reply');
    return deps.fetchJsonAnswer();
  }
  if (settled) return settled;
  // Stream ended with no answer event.
  if (deps.signal?.aborted) throw abortError();
  if (sentencesShown > 0) throw new RetractError('stream ended after partial reply');
  return deps.fetchJsonAnswer();
}
