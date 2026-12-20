// assistant-ui (@assistant-ui/react-native 0.1.53) ChatModelAdapter for
// PlayAlong. The Rust backend returns one JSON Answer (reply + game card),
// not a token stream, so — exactly as the react-native-ai-chat-kit
// smoothness slice did — we reveal the reply progressively in word groups
// (<= ~700ms) and then attach the game card as a tool-call part that the
// MessagePrimitive renderer draws. No AI SDK, no Uniwind/Tailwind: the
// primitives are unstyled and we style them with plain RN styles.
import type { ChatModelAdapter, ChatModelRunResult, ThreadAssistantMessagePart } from '@assistant-ui/react-native';
import { localOnlySignal, adaptation, flexibleGame } from './logic.ts';
import { buildAsk, guestHeaders, msgParts, msgText, parseAnswer, updateSession, type Answer, type GameCardData, type Msg, type Session } from './transport.ts';

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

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
export function dedupeAnswer(answer: Answer, prevTitles: readonly string[], interest?: string): Answer {
  if (!prevTitles.some(t => similarTitle(t, answer.card.title))) return answer;
  const g = flexibleGame({ start: 0, intake: { interest } }, 'different game please');
  if (similarTitle(g.title, answer.card.title)) return answer;
  return {
    reply: `Let's switch it up so it's not the same game again. ${answer.reply}`,
    card: { title: g.title, play: g.prompt, watch_for: g.watch },
  };
}

export function createAssistantChatModel(opts: {
  apiBase: string;
  guestId: string;
  getSession: () => Session;
  onSession?: (s: Session) => void;
  onCard?: (card: GameCardData) => void;
  fetchFn?: typeof fetch;
  revealMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}): ChatModelAdapter {
  const wait = opts.sleepFn ?? sleep;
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
      // Safety/disengaged routing parity: local-only, never sent to the model.
      if (text && localOnlySignal(text)) {
        const g = flexibleGame({ start: 0, intake: { interest: session.interest } }, text);
        answer = {
          reply: adaptation(text, { start: 0, intake: { interest: session.interest } }),
          card: { title: g.title, play: g.prompt, watch_for: g.watch },
        };
      } else {
        const res = await (opts.fetchFn ?? fetch)(opts.apiBase + '/api/chat', {
          method: 'POST', headers: guestHeaders(opts.guestId),
          body: JSON.stringify(buildAsk(msgs, session, turnId)), signal: abortSignal,
        });
        const raw = await res.text();
        if (!res.ok) {
          let message: string | undefined;
          try { const p: { error?: unknown } = JSON.parse(raw); if (typeof p.error === 'string') message = p.error; } catch { /* not JSON */ }
          throw new Error(message ?? `Request failed (${res.status})${raw ? `: ${raw.slice(0, 300)}` : ''}`);
        }
        answer = parseAnswer(raw);
      }
      answer = dedupeAnswer(answer, previousCardTitles(msgs), session.interest);
      opts.onCard?.(answer.card);

      const chunks = revealChunks(answer.reply);
      const step = Math.max(0, Math.min(60, Math.floor((opts.revealMs ?? 650) / Math.max(1, chunks.length))));
      for (let i = 0; i < chunks.length; i++) {
        if (abortSignal.aborted) return;
        const last = i === chunks.length - 1;
        yield {
          content: last
            ? [{ type: 'text', text: answer.reply }, gameCardPart(answer.card, 'game-card-' + turnId)]
            : [{ type: 'text', text: chunks[i] + ' ▍' }],
        };
        if (!last && step) await wait(step);
      }
    },
  };
}
