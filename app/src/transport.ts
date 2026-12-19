// Pure adapter: kit messages + PlayAlong session -> Rust Ask; Answer JSON -> kit chunks.
// NOTE: createStreamTransport cannot be used here: with format:'text' it ignores
// `parser` and emits the raw response body as text (kit 0.6.1 stream.js), and the
// Rust backend returns one JSON document, not SSE. So we implement the kit's
// ChatTransport contract directly with fetch and yield typed ChatChunks.
import type { ChatChunk, ChatTransport } from 'react-native-ai-chat-kit';
import { parseMonths, interestItems, localOnlySignal, adaptation, flexibleGame } from './logic.ts';

export type Track = 'memory' | 'communication' | 'problem_solving' | 'social_pretend';
export interface Session { ageMonths: number; track: Track; rung: number; interest?: string; note?: string }
export interface GameCardData { title: string; play: string; watch_for: string }
// Structural subset of the kit's ChatMessage (role + text parts); `content`
// is kept so plain {role, content} fixtures stay valid in tests.
export interface Msg { id?: string; role: string; content?: string; parts?: readonly { type: string; text?: string }[] }
export const QUICK_REPLIES = ['Did it alone', 'With help', 'Not yet / not into it'];

export function msgText(m: Msg): string {
  return m.content ?? (m.parts ?? []).filter(p => p.type === 'text').map(p => p.text ?? '').join('');
}

export function buildAsk(messages: readonly Msg[], s: Session, turnId: string) {
  const users = messages.filter(m => m.role === 'user');
  const last = users[users.length - 1];
  let budget = 1100; const history: { role: string; text: string }[] = [];
  for (const m of messages.slice(0, -1).slice(-6).reverse()) {
    const text = msgText(m).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, Math.min(280, budget));
    if (text.trim()) { history.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', text }); budget -= text.length; }
  }
  return {
    turn_id: turnId, message: msgText(last).slice(0, 1200),
    age_months: Math.min(36, Math.max(6, s.ageMonths)), track: s.track,
    rung: Math.min(6, Math.max(1, s.rung)),
    ...(s.interest ? { interest: s.interest.slice(0, 120) } : {}),
    ...(s.note ? { note: s.note.slice(0, 240) } : {}), history,
  };
}

// Kit 0.6.1 ChatChunk shapes: text is 'text-delta', a tool card is
// 'tool-call-start' + 'tool-call-end' (args on the start chunk, which is what
// ToolRendererProps.args reads), quick replies use `replies`, not `quickReplies`.
export function parseAnswer(raw: string, toolCallId = 'game-card'): ChatChunk[] {
  const a: { reply?: unknown; card?: Partial<GameCardData> } = JSON.parse(raw);
  if (typeof a?.reply !== 'string' || !a.reply.trim() || typeof a.card?.title !== 'string' || !a.card.title.trim() || typeof a.card?.play !== 'string' || !a.card.play.trim() || typeof a.card?.watch_for !== 'string' || !a.card.watch_for.trim()) {
    throw new Error('bad answer shape');
  }
  const card: GameCardData = { title: a.card.title, play: a.card.play, watch_for: a.card.watch_for };
  return [
    { type: 'text-delta', text: a.reply },
    { type: 'tool-call-start', id: toolCallId, name: 'game_card', args: card },
    { type: 'tool-call-end', id: toolCallId, result: card },
    { type: 'quick-replies', replies: [...QUICK_REPLIES] },
  ];
}

export function guestHeaders(guestId: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'X-PlayAlong-Mode': 'demo', 'X-PlayAlong-Guest-Id': guestId };
}

export function createPlayAlongTransport(opts: {
  apiBase: string;
  guestId: string;
  getSession: () => Session;
  onSession?: (s: Session) => void;
  fetchFn?: typeof fetch;
}): ChatTransport {
  return async function* playAlongTransport({ messages, signal }) {
    const lastUser = [...messages].reverse().find(m => m.role === 'user'); const turnId = 'turn-' + (lastUser?.id ?? Date.now().toString(36));
    const session = updateSession(opts.getSession(), lastUser ? msgText(lastUser) : '');
    opts.onSession?.(session);
    // Safety/disengaged routing parity: local-only, never sent to the model.
    if (lastUser && localOnlySignal(msgText(lastUser))) {
      const g = flexibleGame({ start: 0, intake: { interest: session.interest } }, msgText(lastUser));
      const card: GameCardData = { title: g.title, play: g.prompt, watch_for: g.watch };
      yield { type: 'text-delta', text: adaptation(msgText(lastUser), { start: 0, intake: { interest: session.interest } }) } as ChatChunk;
      yield { type: 'tool-call-start', id: 'game-card-' + turnId, name: 'game_card', args: card } as ChatChunk;
      yield { type: 'tool-call-end', id: 'game-card-' + turnId, result: card } as ChatChunk;
      yield { type: 'quick-replies', replies: [...QUICK_REPLIES] } as ChatChunk;
      return;
    }
    const res = await (opts.fetchFn ?? fetch)(opts.apiBase + '/api/chat', {
      method: 'POST',
      headers: guestHeaders(opts.guestId),
      body: JSON.stringify(buildAsk(messages, session, turnId)),
      signal,
    });
    const raw = await res.text();
    if (!res.ok) {
      let message: string | undefined;
      try {
        const parsed: { error?: unknown } = JSON.parse(raw);
        if (typeof parsed.error === 'string') message = parsed.error;
      } catch { /* not JSON */ }
      throw new Error(message ?? `Request failed (${res.status})${raw ? `: ${raw.slice(0, 300)}` : ''}`);
    }
    yield* parseAnswer(raw, 'game-card-' + turnId);
  };
}

export function updateSession(s: Session, text: string): Session {
  if (/^did it alone$/i.test(text.trim())) s.rung = Math.min(6, s.rung + 1);
  else if (/^not yet/i.test(text.trim())) s.rung = Math.max(1, s.rung - 1);
  const months = parseMonths(text);
  if (months !== null && months >= 6 && months <= 48) s.ageMonths = Math.min(36, months);
  const m = text.match(/(?:loves?|likes?|into)\s+([a-z][a-z ,&'-]{2,60})/i);
  if (m) s.interest = interestItems(m[1]).join(', ').slice(0, 120);
  return s;
}
