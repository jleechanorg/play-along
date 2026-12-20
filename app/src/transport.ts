// Pure adapter: chat messages + PlayAlong session -> Rust Ask; Answer JSON
// validation. UI-runtime specific streaming lives in assistantAdapter.ts;
// the Rust backend returns one JSON document (reply + game card), not SSE.
import { parseMonths, interestItems } from './logic.ts';

export type Track = 'memory' | 'communication' | 'problem_solving' | 'social_pretend';
export interface Session { ageMonths: number; track: Track; rung: number; interest?: string; note?: string }
export interface GameCardData { title: string; play: string; watch_for: string }
// Structural subset of the kit's ChatMessage (role + text parts); `content`
// is kept so plain {role, content} fixtures stay valid in tests.
export type MsgPart = { type: string; text?: string; toolName?: string; args?: unknown };
// assistant-ui ThreadMessage: content is a part array (no `parts` field);
// plain fixtures may use content:string or parts[]. Handle all three.
export interface Msg { id?: string; role: string; content?: string | readonly MsgPart[]; parts?: readonly MsgPart[] }
export const QUICK_REPLIES = ['Did it alone', 'With help', 'Not yet / not into it'];

export function msgParts(m: Msg): readonly MsgPart[] {
  if (Array.isArray(m.content)) return m.content;
  return m.parts ?? [];
}
export function msgText(m: Msg): string {
  if (typeof m.content === 'string') return m.content;
  return msgParts(m).filter(p => p.type === 'text').map(p => p.text ?? '').join('');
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

export interface Answer { reply: string; card: GameCardData }
export function parseAnswer(raw: string): Answer {
  const a: { reply?: unknown; card?: Partial<GameCardData> } = JSON.parse(raw);
  if (typeof a?.reply !== 'string' || !a.reply.trim() || typeof a.card?.title !== 'string' || !a.card.title.trim() || typeof a.card?.play !== 'string' || !a.card.play.trim() || typeof a.card?.watch_for !== 'string' || !a.card.watch_for.trim()) {
    throw new Error('bad answer shape');
  }
  return { reply: a.reply, card: { title: a.card.title, play: a.card.play, watch_for: a.card.watch_for } };
}

export function guestHeaders(guestId: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'X-PlayAlong-Mode': 'demo', 'X-PlayAlong-Guest-Id': guestId };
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
