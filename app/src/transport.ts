// Pure adapter: chat messages + PlayAlong session -> Rust Ask; Answer JSON
// validation. UI-runtime specific streaming lives in assistantAdapter.ts;
// the Rust backend returns one JSON document (reply + game card), not SSE.
import { parseAgeMonths, interestItems, localTurnSignal, mergeConstraints, cleanInterestCandidate } from './logic.ts';

export type Track = 'memory' | 'communication' | 'problem_solving' | 'social_pretend';
export interface Session { ageMonths: number; track: Track; rung: number; interest?: string; note?: string; ageKnown?: boolean; constraints?: string }
export interface GameCardData { title: string; play: string; watch_for: string; script: string }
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

export function previousCards(messages: readonly Msg[]): string[] {
  const out: string[] = [];
  for (const m of messages) for (const part of msgParts(m)) {
    if (part.type === 'tool-call' && part.toolName === 'game_card') {
      const t = (part.args as Partial<GameCardData> | undefined)?.title;
      if (typeof t === 'string' && t.trim()) out.push(t.trim().slice(0, 85));
    }
  }
  return out.slice(-6);
}
export function outcomeOf(text: string): 'alone' | 'help' | 'notyet' | undefined {
  if (/^did it alone$/i.test(text.trim())) return 'alone';
  if (/^with help$/i.test(text.trim())) return 'help';
  if (/^not yet/i.test(text.trim())) return 'notyet';
  return undefined;
}

export function buildAsk(messages: readonly Msg[], s: Session, turnId: string) {
  const users = messages.filter(m => m.role === 'user');
  const last = users[users.length - 1];
  let budget = 1100; const history: { role: string; text: string }[] = [];
  // Local-only turns (safety / concern / privacy / injection / tantrum)
  // and the reply that followed them never leave the device, including
  // as history on a later model turn.
  const prior = messages.slice(0, -1);
  const kept: Msg[] = [];
  for (let i = 0; i < prior.length; i++) {
    if (prior[i].role === 'user' && localTurnSignal(msgText(prior[i]))) {
      if (prior[i + 1]?.role === 'assistant') i++;
      continue;
    }
    kept.push(prior[i]);
  }
  for (const m of kept.slice(-6).reverse()) {
    const text = msgText(m).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, Math.min(280, budget));
    if (text.trim()) { history.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', text }); budget -= text.length; }
  }
  const outcome = outcomeOf(msgText(last));
  return {
    turn_id: turnId, message: msgText(last).slice(0, 1200),
    age_months: Math.min(36, Math.max(6, s.ageMonths)), track: s.track,
    rung: Math.min(6, Math.max(1, s.rung)),
    ...(s.interest ? { interest: s.interest.slice(0, 120) } : {}),
    ...(s.note ? { note: s.note.slice(0, 240) } : {}), history,
    previous_cards: previousCards(messages),
    ...(s.constraints ? { constraints: s.constraints.slice(0, 160) } : {}),
    ...(outcome ? { outcome } : {}),
  };
}

export interface Answer { reply: string; card: GameCardData | null }
export function parseAnswer(raw: string): Answer {
  const a: { reply?: unknown; card?: Partial<GameCardData> | null } = JSON.parse(raw);
  if (typeof a?.reply !== 'string' || !a.reply.trim()) throw new Error('bad answer shape');
  if (a.card == null) return { reply: a.reply, card: null };
  if (typeof a.card.title !== 'string' || !a.card.title.trim() || typeof a.card.play !== 'string' || !a.card.play.trim() || typeof a.card.watch_for !== 'string' || !a.card.watch_for.trim()) {
    throw new Error('bad answer shape');
  }
  // Every card carries an exact say-this script; an older server that
  // drops the field gets a quoted fallback instead of a script-less card.
  const script = typeof a.card.script === 'string' && a.card.script.trim()
    ? a.card.script.trim()
    : '“Your turn — what happens next?”';
  return { reply: a.reply, card: { title: a.card.title, play: a.card.play, watch_for: a.card.watch_for, script } };
}

export function guestHeaders(guestId: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'X-PlayAlong-Mode': 'demo', 'X-PlayAlong-Guest-Id': guestId };
}

export function updateSession(s: Session, text: string): Session {
  if (/^did it alone$/i.test(text.trim())) s.rung = Math.min(6, s.rung + 1);
  else if (/^not yet/i.test(text.trim())) s.rung = Math.max(1, s.rung - 1);
  const months = parseAgeMonths(text);
  if (months !== null && months >= 6 && months <= 48) { s.ageMonths = Math.min(36, months); s.ageKnown = true; }
  s.constraints = mergeConstraints(s.constraints, text);
  // Sanitize any persisted interest: emotional/first-person phrases
  // ("i'm failing at this", "my lap") are never an interest.
  if (s.interest && !cleanInterestCandidate(s.interest)) s.interest = undefined;
  // Only a child-subject loves/likes/into counts; "I feel like I'm
  // failing" and "leaning into my lap" must not corrupt the interest.
  const m = text.match(/\b(?:she|he|they|my (?:child|kid|son|daughter|toddler|baby))\s+(?:now\s+|really\s+)?(?:loves?|likes?|is into|are into|obsessed with)\s+([a-z][a-z ,&'-]{2,60})/i);
  if (m) {
    const cleaned = cleanInterestCandidate(m[1].split(/\b(?:quieter|no materials|only have|we have)\b/i)[0]);
    if (cleaned) {
      const interest = interestItems(cleaned).join(', ').slice(0, 120);
      if (interest && interest !== 'a favorite toy' && cleanInterestCandidate(interest)) s.interest = interest;
    }
  }
  return s;
}
