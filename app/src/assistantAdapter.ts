// assistant-ui (@assistant-ui/react-native 0.1.53) ChatModelAdapter for
// PlayAlong. Sentence-streaming (Jeffrey approved 2026-12-19): the Rust
// backend streams the coach reply one fully validated sentence at a time
// over SSE (POST /api/chat/stream) and sends the game card only in the
// final `answer` event, after complete server validation. If streaming
// is unavailable or fails before any sentence is shown, we fall back to
// the original one-JSON path (POST /api/chat, same turn_id) with its
// progressive word-group reveal. If it fails AFTER a sentence was shown,
// we replace the partial reply with the local fallback game and never
// make a second model call (see streaming.ts for the contract). No AI
// SDK, no Uniwind/Tailwind: the primitives are unstyled and we style
// them with plain RN styles.
import type { ChatModelAdapter, ChatModelRunResult, ThreadAssistantMessagePart } from '@assistant-ui/react-native';
import { localTurn, flexibleGame } from './logic.ts';
import { buildAsk, guestHeaders, msgParts, msgText, outcomeOf, parseAnswer, previousCards, updateSession, type Answer, type GameCardData, type Msg, type Session } from './transport.ts';
import { runStreamingTurn, RetractError } from './streaming.ts';

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** HTTP failure carrying its status, so busy (429) can be retried and
 *  capacity/provider failures fall back to a local game. */
export class ChatHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message); this.name = 'ChatHttpError'; this.status = status;
  }
}
export const isBusyError = (e: unknown): boolean =>
  e instanceof ChatHttpError && e.status === 429 && /busy/i.test(e.message);
/** Backoff before each busy retry (same turn_id: a busy 429 returns
 *  before any quota reservation, so retrying cannot double-charge). */
export const BUSY_RETRY_MS = [700, 1600];

/** Cumulative word-group prefixes of `text`, at most `maxChunks` of them. */
export function revealChunks(text: string, maxChunks = 12): string[] {
  const words = text.split(/(\s+)/).filter(Boolean);
  const tokens = words.filter(w => w.trim()).length;
  if (tokens <= 1) return [text];
  const per = Math.max(1, Math.ceil(tokens / maxChunks));
  const out: string[] = [];
  let seen = 0; let cur = '';
  for (const w of words) {
    cur += w;
    if (w.trim()) { seen++; if (seen % per === 0 && cur.trim() !== text.trim()) out.push(cur); }
  }
  if (!out.length || out[out.length - 1] !== text) out.push(text);
  return out;
}

export function gameCardPart(card: GameCardData, toolCallId: string): ThreadAssistantMessagePart {
  return {
    type: 'tool-call', toolCallId, toolName: 'game_card',
    args: { ...card }, argsText: JSON.stringify(card), result: { ...card },
  } as ThreadAssistantMessagePart;
}

const normTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(game|the|a)\b/g, ' ').split(/\s+/).filter(Boolean);
/** Near-identical next game (same/overlapping title tokens) -> swap it. */
export function similarTitle(a: string, b: string): boolean {
  const A = new Set(normTitle(a)); const B = normTitle(b);
  if (!A.size || !B.length) return false;
  const hit = B.filter(w => A.has(w)).length;
  return hit / Math.max(A.size, B.length) >= 0.6;
}
export function previousCardTitles(messages: readonly Msg[]): string[] {
  const out: string[] = [];
  for (const m of messages) for (const p of msgParts(m)) {
    if (p.type === 'tool-call' && p.toolName === 'game_card') {
      const t = (p.args as Partial<GameCardData> | undefined)?.title;
      if (typeof t === 'string') out.push(t);
    }
  }
  return out;
}
const mechanicWords = (t: string) => new Set(normTitle(t).filter(w =>
  ['soup','pot','stir','nest','hide','hiding','sort','count','story','song','peekaboo','copy','choose','mission','dialogue','blocks','bang','stack'].includes(w)));
export function sameMechanic(a: string, b: string): boolean {
  const A = mechanicWords(a);
  return [...mechanicWords(b)].some(w => A.has(w));
}
export function dedupeAnswer(answer: Answer, prevTitles: readonly string[], interest?: string,
  opts?: { silent?: boolean; ageMonths?: number; constraints?: string; outcome?: 'alone' | 'help' | 'notyet'; note?: string }): Answer {
  if (!answer.card) return answer;
  const card = answer.card;
  const clash = (title: string) => prevTitles.some(t => similarTitle(t, title) || sameMechanic(t, title));
  if (!clash(card.title)) return answer;
  for (let cycle = 1; cycle <= 8; cycle++) {
    const g = flexibleGame(
      { start: 0, intake: { interest }, ageMonths: opts?.ageMonths, constraints: opts?.constraints, outcome: opts?.outcome },
      opts?.note ?? 'different game please', cycle);
    if (clash(g.title) || similarTitle(g.title, card.title)) continue;
    return {
      // When streaming, sentence one is already on screen, so the
      // "switch it up" line cannot be prepended: swap the card silently.
      reply: opts?.silent ? answer.reply : `Let's switch it up so it's not the same game again. ${answer.reply}`,
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script },
    };
  }
  return answer;
}
export function localFallbackAnswer(session: Session, text: string, busy = false): Answer {
  const g = flexibleGame(
    { start: 0, intake: { interest: session.interest }, ageMonths: session.ageMonths, constraints: session.constraints, outcome: outcomeOf(text) },
    text, previousCards([]).length);
  return {
    reply: busy
      ? "Lots of families are playing right now, so here's a game you can start this minute — send again in a bit for a fresh idea."
      : "That idea didn't come through, so here's a simple game you can start right now.",
    card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script },
  };
}

export function createAssistantChatModel(opts: {
  apiBase: string;
  guestId: string;
  getSession: () => Session;
  onSession?: (s: Session) => void;
  onCard?: (card: GameCardData | null) => void;
  fetchFn?: typeof fetch;
  revealMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}): ChatModelAdapter {
  const wait = opts.sleepFn ?? sleep;
  const doFetch = opts.fetchFn ?? fetch;
  return {
    async *run({ messages, abortSignal }): AsyncGenerator<ChatModelRunResult, void> {
      const msgs = messages as readonly Msg[];
      const lastUser = [...msgs].reverse().find(m => m.role === 'user');
      const text = lastUser ? msgText(lastUser) : '';
      // Backend requires turn_id 16-64 chars [A-Za-z0-9_-]; assistant-ui
      // message ids can be short, so sanitize + pad deterministically.
      const rawId = String(lastUser?.id ?? Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, '-');
      const turnId = ('turn-' + rawId).padEnd(20, '0').slice(0, 64);
      const session = updateSession({ ...opts.getSession() }, text);
      opts.onSession?.(session);

      let answer: Answer;
      let streamed = false; // >=1 validated sentence was shown to the parent
      // Local-only routing: safety, developmental concern, privacy,
      // injection, tantrum/transition, stop/disengaged turns are
      // answered on-device — never sent to the model, never counted,
      // excluded from saved conversation and cloud backup. Most carry
      // no game card at all (card: null).
      const local = text ? localTurn(text, {
        start: 0, intake: { interest: session.interest },
        ageMonths: session.ageMonths, constraints: session.constraints,
      }) : null;
      if (local) {
        answer = { reply: local.reply, card: local.card };
      } else if (session.ageKnown === false) {
        // No invented age/interests: ask instead of silently defaulting.
        answer = {
          reply: "I'd love to pick the right game — how old is your child (for example, 14 months or 3 years), and what do they love playing with right now?",
          card: null,
        };
      } else {
        // One Ask body for both paths: the JSON fallback reuses the exact
        // same turn_id the stream attempt used.
        const askBody = JSON.stringify(buildAsk(msgs, session, turnId));

        const fetchJsonAnswer = async (): Promise<Answer> => {
          for (let attempt = 0; ; attempt++) {
            const res = await doFetch(opts.apiBase + '/api/chat', {
              method: 'POST', headers: guestHeaders(opts.guestId),
              body: askBody, signal: abortSignal,
            });
            const raw = await res.text();
            if (res.ok) return parseAnswer(raw);
            let message: string | undefined;
            try { const p: { error?: unknown } = JSON.parse(raw); if (typeof p.error === 'string') message = p.error; } catch { /* not JSON */ }
            const failure = new ChatHttpError(res.status,
              message ?? `Request failed (${res.status})${raw ? `: ${raw.slice(0, 300)}` : ''}`);
            if (!isBusyError(failure) || attempt >= BUSY_RETRY_MS.length
              || abortSignal.aborted) throw failure;
            await wait(BUSY_RETRY_MS[attempt]);
            if (abortSignal.aborted) throw failure;
          }
        };

        const openStream = async (): Promise<AsyncIterable<string> | null> => {
          const res = await doFetch(opts.apiBase + '/api/chat/stream', {
            method: 'POST',
            headers: { ...guestHeaders(opts.guestId), Accept: 'text/event-stream' },
            body: askBody, signal: abortSignal,
          });
          const contentType = res.headers?.get?.('content-type') ?? '';
          // Unavailable: old server (404/JSON), quota/validation error
          // (the JSON fallback re-asks and surfaces the real message),
          // or a platform whose fetch has no readable body (native RN
          // until verified on device) — all keep today's JSON behavior.
          if (!res.ok || !contentType.includes('text/event-stream')
            || !res.body || typeof res.body.getReader !== 'function'
            || typeof TextDecoder === 'undefined') {
            try { await res.body?.cancel(); } catch { /* already closed */ }
            return null;
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          return (async function* (): AsyncGenerator<string, void> {
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = decoder.decode(value, { stream: true });
                if (chunk) yield chunk;
              }
              const tail = decoder.decode();
              if (tail) yield tail;
            } finally {
              try { await reader.cancel(); } catch { /* already closed */ }
              reader.releaseLock();
            }
          })();
        };

        // Bridge onSentence callbacks into this generator so each
        // validated sentence yields as it arrives (waiting feedback in
        // App.tsx shows until the first one lands).
        const pending: string[] = [];
        let wake: (() => void) | null = null;
        let turnDone = false;
        const notify = () => { const w = wake; wake = null; w?.(); };
        let outcome: { answer: Answer } | { error: unknown } | null = null;
        const turn = runStreamingTurn({
          openStream, fetchJsonAnswer, signal: abortSignal,
          onSentence: (cumulative) => { streamed = true; pending.push(cumulative); notify(); },
          // Early feedback while the provider buffers the reply: preview
          // is server-composed, partial is complete opening words. Both
          // yield immediately and are replaced by sentence/answer text.
          onPreview: (text) => { pending.push(text); notify(); },
          onPartial: (cumulative) => { streamed = true; pending.push(cumulative); notify(); },
        }).then(
          (a) => { outcome = { answer: a }; },
          (error: unknown) => { outcome = { error }; },
        ).then(() => { turnDone = true; notify(); });

        while (!turnDone || pending.length) {
          const next = pending.shift();
          if (next !== undefined) {
            if (abortSignal.aborted) return;
            yield { content: [{ type: 'text', text: next + ' ▍' }] };
            continue;
          }
          await new Promise<void>(r => { wake = r; });
        }
        await turn;
        if (abortSignal.aborted) return;
        const settled = outcome as { answer: Answer } | { error: unknown } | null;
        if (!settled) throw new Error('streaming turn ended without a result');
        if ('error' in settled) {
          // Retracted partial, busy (429), or any provider failure:
          // replace with a friendly local game and a retry invitation.
          // Never surface raw errors or quota copy to a parent.
          const msg = settled.error instanceof Error ? settled.error.message : '';
          answer = localFallbackAnswer(session, text, /busy|paused|capacity|limit|429/i.test(msg));
        } else {
          answer = settled.answer;
        }
      }
      answer = dedupeAnswer(answer, previousCards(msgs), session.interest, { silent: streamed, ageMonths: session.ageMonths, constraints: session.constraints, outcome: outcomeOf(text), note: text });
      opts.onCard?.(answer.card);

      if (streamed) {
        // Sentences already arrived live; attach the card with no
        // artificial reveal delay. The final reply text is authoritative
        // (it also replaces any retracted partial sentence).
        if (abortSignal.aborted) return;
        yield {
          content: answer.card
            ? [{ type: 'text', text: answer.reply }, gameCardPart(answer.card, 'game-card-' + turnId)]
            : [{ type: 'text', text: answer.reply }],
        };
        return;
      }
      const chunks = revealChunks(answer.reply);
      const step = Math.max(0, Math.min(60, Math.floor((opts.revealMs ?? 650) / Math.max(1, chunks.length))));
      for (let i = 0; i < chunks.length; i++) {
        if (abortSignal.aborted) return;
        const last = i === chunks.length - 1;
        yield {
          content: last
            ? (answer.card
              ? [{ type: 'text', text: answer.reply }, gameCardPart(answer.card, 'game-card-' + turnId)]
              : [{ type: 'text', text: answer.reply }])
            : [{ type: 'text', text: chunks[i] + ' ▍' }],
        };
        if (!last && step) await wait(step);
      }
    },
  };
}
