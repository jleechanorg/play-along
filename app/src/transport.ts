// Pure adapter: chat messages + PlayAlong session -> Rust Ask; Answer JSON
// validation. UI-runtime specific streaming lives in assistantAdapter.ts;
// the Rust backend returns one JSON document (reply + game card), not SSE.
import { clipUnicodeUnits } from './unicode.ts';
import { parseAgeMonths, interestUpdate, localTurnSignal, sensitiveReplySignal, developmentalConcern, medicalSignal, injectionSignal, privacySignal, mergeConstraints, cleanInterestCandidate, parseFlex, fixPronounGrammar, repairTruncatedPlay, playIsTruncated } from './logic.ts';

export type Track = 'memory' | 'communication' | 'problem_solving' | 'social_pretend';
export interface Session { ageMonths: number; track: Track; rung: number; interest?: string; materials?: string; note?: string; ageKnown?: boolean; ageAsks?: number; constraints?: string; outcomeReceiptIds?: string[] }
export interface GameCardData { title: string; play: string; watch_for: string; script: string }
// Structural subset of the kit's ChatMessage (role + text parts); `content`
// is kept so plain {role, content} fixtures stay valid in tests.
export type MsgPart = { type: string; text?: string; toolName?: string; args?: unknown };
// assistant-ui ThreadMessage: content is a part array (no `parts` field);
// plain fixtures may use content:string or parts[]. Handle all three.
export interface Msg { id?: string; role: string; content?: string | readonly MsgPart[]; parts?: readonly MsgPart[]; metadata?: { custom?: Record<string, unknown> } }
export const QUICK_REPLIES = [
  { id: 'alone', label: 'Did it alone' },
  { id: 'help', label: 'With help' },
  { id: 'tried', label: 'Tried, not yet' },
  { id: 'unknown', label: 'Not interested / unsure' },
] as const;
export type Outcome = 'alone' | 'help' | 'notyet';
export const OUTCOME_RECEIPT_LIMIT = 40;
export function validOutcomeReceiptId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

export function msgParts(m?: Msg): readonly MsgPart[] {
  if (!m) return [];
  if (Array.isArray(m.content)) return m.content;
  return Array.isArray(m.parts) ? m.parts : [];
}
export function msgText(m?: Msg): string {
  if (!m) return '';
  if (typeof m.content === 'string') return m.content;
  return msgParts(m).filter(p => p && p.type === 'text').map(p => typeof p.text === 'string' ? p.text : '').join('');
}

export function previousCards(messages?: readonly Msg[]): string[] {
  if (!Array.isArray(messages)) return [];
  const out: string[] = [];
  for (const m of messages) for (const part of msgParts(m)) {
    if (part && part.type === 'tool-call' && part.toolName === 'game_card') {
      const t = (part.args as Partial<GameCardData> | undefined)?.title;
      if (typeof t === 'string' && t.trim()) out.push(clipUnicodeUnits(t.trim(), 85));
    }
  }
  return out.slice(-6);
}
export function outcomeOf(message: Msg | undefined): Outcome | undefined {
  if (message?.role !== 'user' || !validOutcomeReceiptId(message.id)) return undefined;
  const action = QUICK_REPLIES.find(reply => reply.id === message.metadata?.custom?.playAlongOutcome);
  if (!action || action.label !== msgText(message)) return undefined;
  // Both explicit de-escalation buttons choose an easier rung, as on web.
  // Keep their visible labels distinct without changing the backend enum.
  return action.id === 'tried' || action.id === 'unknown' ? 'notyet' : action.id;
}

// Rust validates message.len(), which counts UTF-8 bytes, not JS code units.
// Iterate whole Unicode scalars without requiring a native TextEncoder.
function clipMessageForWire(text: string): string {
  let bytes = 0;
  let clipped = '';
  for (const scalar of text) {
    const cp = scalar.codePointAt(0)!;
    const width = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    if (bytes + width > 1200) break;
    clipped += cp >= 0xd800 && cp <= 0xdfff ? '\uFFFD' : scalar;
    bytes += width;
  }
  return clipped;
}

export function buildAsk(messages: readonly Msg[], s: Session, turnId: string) {
  if (!Number.isInteger(s.ageMonths)) throw new Error('Age must be a whole number of months.');
  const safeMessages = Array.isArray(messages) ? messages : [];
  const users = safeMessages.filter(m => m?.role === 'user');
  const last = users[users.length - 1];
  let budget = 1100; const history: { role: string; text: string }[] = [];
  // Local-only turns (safety / concern / privacy / injection / tantrum)
  // and the reply that followed them never leave the device, including
  // as history on a later model turn.
  const prior = safeMessages.slice(0, -1);
  const kept: Msg[] = [];
  for (let i = 0; i < prior.length; i++) {
    if (!prior[i]) continue;
    if (prior[i].role === 'user' && (localTurnSignal(msgText(prior[i]))
        || (prior[i + 1]?.role === 'assistant' && sensitiveReplySignal(msgText(prior[i + 1]))))) {
      if (prior[i + 1]?.role === 'assistant') i++;
      continue;
    }
    kept.push(prior[i]);
  }
  for (const m of kept.slice(-6).reverse()) {
    const text = clipUnicodeUnits(msgText(m).replace(/[\u0000-\u001f\u007f]/g, ' '), Math.min(280, budget));
    if (text.trim()) { history.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', text }); budget -= text.length; }
  }
  const outcome = outcomeOf(last);
  return {
    turn_id: turnId, message: clipMessageForWire(msgText(last)),
    age_months: Math.min(36, Math.max(6, s.ageMonths)), track: s.track,
    rung: Math.min(6, Math.max(1, s.rung)),
    ...(s.interest ? { interest: clipUnicodeUnits(s.interest, 120) } : {}),
    ...(s.note ? { note: clipUnicodeUnits(s.note, 240) } : {}), history,
    previous_cards: previousCards(kept), // same privacy boundary as text history
    ...((s.constraints || s.materials) ? { constraints: clipUnicodeUnits([s.constraints, s.materials ? 'only have ' + s.materials : ''].filter(Boolean).join('; '), 160) } : {}),
    ...(outcome ? { outcome } : {}),
  };
}

export interface Answer { reply: string; card: GameCardData | null }
/** "…and say, Say: \"…\"" -> "…Say: \"…\"" (model duplication). */
export function cleanSayDuplication(play: string): string {
  return String(play).replace(/\b(?:and\s+)?say[,;:]?\s+(?=Say:)/gi, '')
    .replace(/\bSay:\s*Say:/g, 'Say:').replace(/\s{2,}/g, ' ').trim();
}
/** Capitalize the first letter of a card title, after any emoji. */
export function capitalizeTitle(title: string): string {
  return String(title).trim().replace(/([A-Za-z])/, c => c.toUpperCase());
}
export function parseAnswer(raw: string): Answer {
  const a: { reply?: unknown; card?: Partial<GameCardData> | null } = JSON.parse(raw);
  if (typeof a?.reply !== 'string' || !a.reply.trim()) throw new Error('bad answer shape');
  if (a.card == null) return { reply: a.reply, card: null };
  if (typeof a.card.title !== 'string' || !a.card.title.trim() || typeof a.card.play !== 'string' || !a.card.play.trim() || typeof a.card.watch_for !== 'string' || !a.card.watch_for.trim()) {
    throw new Error('bad answer shape');
  }
  // Every card carries an exact say-this script; an older server that
  // drops the field gets a quoted fallback instead of a script-less card.
  let play = cleanSayDuplication(a.card.play);
  let script = typeof a.card.script === 'string' && a.card.script.trim()
    ? a.card.script.trim() : '';
  // The exact words live in `script` (rendered as Say this); the same
  // Say: "..." segment inside play would show twice, so lift it out.
  const say = play.match(/\s*Say:\s*[“"]([^”"]+)[”"]\s*\.?\s*$/i)
    || play.match(/\s*Say:\s*[“"]([^”"]+)[”"]/i);
  if (say) {
    if (!script) script = `“${say[1].trim()}”`;
    play = play.replace(say[0], ' ').replace(/\s{2,}/g, ' ').replace(/\s+([.!?])/g, '$1').trim();
    if (play && !/[.!?]$/.test(play)) play += '.';
  }
  if (!script) script = '“Your turn — what happens next?”';
  play = playIsTruncated(play) ? repairTruncatedPlay(play) : fixPronounGrammar(play);
  if (!play) play = 'Play it together, one turn each, and copy what they offer.';
  const watch = playIsTruncated(a.card.watch_for) ? repairTruncatedPlay(a.card.watch_for) : fixPronounGrammar(a.card.watch_for);
  return { reply: fixPronounGrammar(a.reply), card: { title: capitalizeTitle(fixPronounGrammar(a.card.title)), play, watch_for: watch, script: fixPronounGrammar(script) } };
}

export function guestHeaders(guestId: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'X-PlayAlong-Mode': 'demo', 'X-PlayAlong-Guest-Id': guestId };
}

export function updateSession(s: Session, text: string, outcome?: Outcome): Session {
  if (!s || typeof s !== 'object') return s;
  const safeText = typeof text === 'string' ? text : '';
  if (s.interest !== undefined && (typeof s.interest !== 'string' || !cleanInterestCandidate(s.interest))) s.interest = undefined;
  const baseRung = typeof s.rung === 'number' && Number.isFinite(s.rung) ? Math.min(6, Math.max(1, Math.floor(s.rung))) : 2;
  if (outcome === 'alone') s.rung = Math.min(6, baseRung + 1);
  else if (outcome === 'notyet') s.rung = Math.max(1, baseRung - 1);
  const months = parseAgeMonths(safeText);
  if (months !== null && Number.isInteger(months) && months >= 6 && months <= 48) { s.ageMonths = Math.min(36, months); s.ageKnown = true; }
  s.constraints = mergeConstraints(typeof s.constraints === 'string' ? s.constraints : undefined, safeText);
  // Only explicit interest statements update the interest; story/again/
  // quieter/outcome phrases never do, and sensitive local turns never
  // write anything into the saved session interest.
  if (!developmentalConcern(safeText) && !medicalSignal(safeText) && !injectionSignal(safeText) && !privacySignal(safeText)) {
    const interest = interestUpdate(safeText);
    if (interest) s.interest = interest;
    const flex = parseFlex(safeText);
    if (flex.materials) s.materials = flex.materials;
    else if (flex.interest && /\b(?:cushions?|socks?|pillows?)\b/i.test(flex.interest)) s.materials = flex.interest;
    if (/\b(?:no materials|no toys?|hands and voices only|voices only)\b/i.test(safeText) || /\b(?:voices only|hands full)\b/.test(typeof s.constraints === 'string' ? s.constraints : '')) s.materials = undefined;
  }
  return s;
}
