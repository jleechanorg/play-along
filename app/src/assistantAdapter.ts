// assistant-ui (@assistant-ui/react-native 0.1.53) ChatModelAdapter for
// PlayAlong. Sentence-streaming (Jeffrey approved 2026-12-19): the Rust
// backend streams the coach reply one fully validated sentence at a time
// over SSE (POST /api/chat/stream) and sends the game card only in the
// final `answer` event, after complete server validation. If streaming
// is unsupported, select JSON before any POST, with progressive word-
// group reveal. An interrupted stream replaces its partial/preview
// with a local fallback game, never a second model call. No AI
// SDK, no Uniwind/Tailwind: the primitives are unstyled and we style
// them with plain RN styles.
import type { ChatModelAdapter, ChatModelRunResult, ThreadAssistantMessagePart } from '@assistant-ui/react-native';
import { localTurn, flexibleGame, localTurnSignal, noVariationsSignal, disengagedSignal, cleanInterest, explicitMechanicMaterialSignal, guaranteeSignal, freezeCushionSignal, developmentalConcern, fixPronounGrammar, repairTruncatedPlay, playIsTruncated, contextAck, contextAckParts, mirrorPronouns, statedPronoun } from './logic.ts';
import { buildAsk, guestHeaders, msgParts, msgText, outcomeOf, parseAnswer, previousCards, updateSession, type Answer, type GameCardData, OUTCOME_RECEIPT_LIMIT, type Msg, type Outcome, type Session } from './transport.ts';
import { runStreamingTurn } from './streaming.ts';
import { validDeliberateAge } from './state.ts';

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
  if (typeof text !== 'string') return [];
  const words = text.split(/(\s+)/).filter(Boolean);
  const tokens = words.filter(w => w.trim()).length;
  if (tokens <= 1) return [text];
  const limit = Number.isFinite(maxChunks) && maxChunks >= 1 ? Math.floor(maxChunks) : 12;
  const per = Math.max(1, Math.ceil(tokens / limit));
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

const normTitle = (t: string) => typeof t === 'string' ? t.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(game|the|a)\b/g, ' ').split(/\s+/).filter(Boolean) : [];
/** Near-identical next game (same/overlapping title tokens) -> swap it. */
export function similarTitle(a: string, b: string): boolean {
  const A = new Set(normTitle(a)); const B = normTitle(b);
  if (!A.size || !B.length) return false;
  const hit = B.filter(w => A.has(w)).length;
  return hit / Math.max(A.size, B.length) >= 0.6;
}
export function previousCardTitles(messages?: readonly Msg[]): string[] {
  if (!Array.isArray(messages)) return [];
  const out: string[] = [];
  for (const m of messages) for (const p of msgParts(m)) {
    if (p && p.type === 'tool-call' && p.toolName === 'game_card') {
      const t = (p.args as Partial<GameCardData> | undefined)?.title;
      if (typeof t === 'string') out.push(t);
    }
  }
  return out;
}
const MECHANIC_GROUPS: Record<string, string[]> = { pond: ['pond','splash','ripple','waves'],
  soup: ['soup', 'pot', 'stir', 'stirring', 'diner', 'cafe', 'café', 'kitchen', 'cook', 'cooking', 'order', 'menu', 'recipe', 'spoonful'],
  dialogue: ['dialogue', 'voices', 'character', 'pretend line'],
  count: ['count', 'counting', 'sort', 'sorting'],
  hide: ['hide', 'hiding', 'peekaboo', 'hidden'],
  song: ['song', 'sing', 'singing', 'clap', 'tap knees'],
  story: ['story', 'storytelling'],
  mission: ['two-step', 'two step', 'mission'],
  choice: ['choose', 'choice', 'choices'],
  blocks: ['block', 'blocks', 'stack', 'stacking', 'tower'],
  car: ['car', 'truck', 'train', 'vroom'],
  bubbles: ['bubble', 'bubbles'],
  nest: ['nest'],
  stomp: ['stomp', 'stomping', 'freeze'],
  whisper: ['whisper hello', 'quiet hello', 'whispered hello'],
  boat: ['boat', 'sail', 'sailing'],
};
const mechanicWords = (t: string) => new Set(normTitle(t).filter(w =>
  ['soup','pot','stir','nest','hide','hiding','sort','count','story','song','peekaboo','copy','choose','mission','dialogue','blocks','bang','stack','stomp','boat','whisper'].includes(w)));
export function sameMechanic(a: string, b: string): boolean {
  const A = mechanicWords(a);
  return [...mechanicWords(b)].some(w => A.has(w));
}
function mechanicGroups(text: string): Set<string> {
  const low = ' ' + String(text || '').toLowerCase() + ' ';
  const out = new Set<string>();
  for (const [group, words] of Object.entries(MECHANIC_GROUPS))
    if (words.some(w => low.includes(w))) out.add(group);
  return out;
}
const MENU_DEMAND = /add (?:one more|a) demand:[^.]*\bor\b[^.]*\./i;
function cleanMenuDemand(play: string): string {
  return play.replace(MENU_DEMAND,
    'Then stretch it once, concretely: first clap once together, then freeze — and let them pick the next move.');
}
/** Parent-ready copy cleanup for model cards: no meta instructions
 * ("Same mission game as last time", "add one two-step demand",
 * "two-part instruction:."), no they+singular-verb grammar errors, no
 * broken fragments ("Whisper one soft sound —."). */
export function cleanCardText(text: string): string {
  let out = String(text || '');
  out = out.replace(/\bfollow (?:her|his|their) instructions\b/gi,
    /poison control/i.test(out) ? "follow Poison Control's instructions" : "follow the dispatcher's instructions");
  out = out.replace(/\bSame (?:mission |\w+ )?game as last time(?: \([^)]*\))?[,]?/gi, 'Play it again together,')
    .replace(/\badd (?:one |exactly one )?(?:two-step|two step) demand\b[^.]*\./gi, 'stretch it once: first clap once together, then freeze.')
    .replace(/\badd exactly one step: a two-step instruction they say back[^.]*\./gi, 'Stretch it once: first clap once together, then freeze — and let them pick the next move.')
    .replace(/\btwo-(?:part|step) instruction:\s*\.?/gi, 'First clap once together, then freeze.')
    .replace(/\bKeep the same mechanic[^.]*\./gi, 'Play it again together, a little slower.')
    .replace(/\bthey (moves|walks|leans|answers|rests|hums|reaches|looks|watches|tries|loves|wants|says|goes|claps|taps|stomps|freezes|whispers|points|chooses|counts|pushes|pats|waves|settles|breathes|relaxes|joins|copies|starts|stops|rebuilds|knocks|stacks|tiptoes|hides|peeks|pours|drives|sings|dances|builds|carries|rolls|crashes|returns|turns|asks|drifts|invents|screams|supplies)\b/gi,
      (_m, v: string) => 'they ' + v.replace(/ies$/i, 'y').replace(/(s|x|z|ch|sh)es$/i, '$1').replace(/s$/i, ''))
    .replace(/\bthem (breathing|settling|relaxing|leaning)\b/gi, 'their $1')
    .replace(/\b(she|he) (rebuild|knock|stack|tiptoe|hide|peek|pour|drive|sing|dance|build|stomp|carry|roll|crash|move|walk|clap|tap|freeze|whisper|point|choose|count|push|pat|wave|settle|join|copy|start|stop|return|turn|ask|drift|invent|scream|supply)(?![-\w])/gi,
      (_m, pron: string, v: string) => pron + ' ' + (/y$/i.test(v) && !/[aeiou]y$/i.test(v) ? v.replace(/y$/i, 'ies') : /(s|x|z|ch|sh)$/i.test(v) ? v + 'es' : v + 's'))
    .replace(/\s*[—–-]\s*\./g, '.')
    .replace(/:\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.!?])/g, '$1');
  return out.trim();
}

export interface DedupeOpts {
  silent?: boolean; ageMonths?: number; constraints?: string;
  /** Previous card titles: coherence swaps must avoid these too. */
  prevTitles?: readonly string[];
  outcome?: 'alone' | 'help' | 'notyet'; note?: string;
  /** Local on-device answer: its reply text is authoritative and is
   * never overwritten by a card swap (round-3 dedupe P0). */
  local?: boolean;
}
const firstSentence = (text: string) =>
  text.split('. ')[0].replace(/\.+$/, '').trim().toLowerCase();
const cleanReply = (text: string) => text.replace(/\.\./g, '.').replace(/\s{2,}/g, ' ').trim();
/** Outcome / again turns keep the previous mechanic by design. */
export function keepsMechanic(opts?: DedupeOpts): boolean {
  if (opts?.outcome === 'alone' || opts?.outcome === 'help') return true;
  // Explicit mechanic+material ask (freeze game with cushions) and
  // guarantee demands are never repeat-guard swapped.
  if (opts?.note && (explicitMechanicMaterialSignal(opts.note) || guaranteeSignal(opts.note))) return true;
  const note = String(opts?.note ?? '').toLowerCase();
  if (/\b(?:different|another|new) game\b|something different/.test(note)) return false;
  if (/\b(?:roar\w*|loud\w*|crash\w*|big energy|ate the)\b/.test(note)) return false;
  return (/\bagain\b/.test(note) && /\bstory\b/.test(note))
    || /^again\b/.test(note.trim())
    // Explicit replay requests are just as intentional as a leading "again".
    // Anchor the request so negated reports ("don't play that again") stay out.
    || /^(?:please\s+)?(?:(?:can we|could we|shall we|let['’]s|let us)\s+)?(?:play|try|do)\s+(?:that|it|this|the same game)\s+again\b/.test(note.trim())
    || /^(?:please\s+)?(?:the\s+)?same game\s+again\b/.test(note.trim())
    // Quieter: same game, whispered — not a subject change.
    || /\b(?:quieter|quiet|calmer|hushed|whisper|baby (?:is )?sleeping)\b/.test(note);
}

/** Coherent replacement card: honors quieter/no-materials/outcome, is a
 * concrete single demand (never a menu), age-fit, and does not clash
 * with previous cards. Returns null only if every candidate clashes. */
function replacementCard(prevTitles: readonly string[], clashTitle: string,
  interest: string | undefined, opts?: DedupeOpts) {
  const hay = `${opts?.constraints ?? ''} ${opts?.note ?? ''}`.toLowerCase();
  const loud = /\b(?:roar\w*|loud\w*|crash\w*|stomp\w*|big energy|ate the)\b/.test(String(opts?.note ?? '').toLowerCase());
  const quiet = !loud && /\b(?:quieter|quiet|calm|hushed|whisper|baby (?:is )?sleeping|napping)\b/.test(hay);
  const noMaterials = /\b(?:no materials|no toys?|waiting room|hands and voices|voices only)\b/.test(hay);
  const clash = (title: string) => prevTitles.some(t => similarTitle(t, title) || sameMechanic(t, title));
  for (let cycle = 0; cycle <= 11; cycle++) {
    const g = flexibleGame(
      { start: 0, intake: { interest }, ageMonths: opts?.ageMonths, constraints: opts?.constraints, outcome: opts?.outcome },
      opts?.note ?? 'different game please', cycle);
    if (clash(g.title) || similarTitle(g.title, clashTitle) || sameMechanic(g.title, clashTitle)) continue;
    const cardText = `${g.title} ${g.prompt} ${g.script}`.toLowerCase();
    if (quiet && !/whisper|quiet|soft|hushed|shhh/.test(cardText)) continue;
    if (quiet && /\b(?:bang|banging|drum|stomp|shout|loud|clap|clapping|freeze|two-step .* mission)\b/.test(cardText)) continue;
    if (noMaterials && /\b(?:pot|bowl|spoon|cup|blocks?|cloth|basket|toy dinosaur)\b/.test(cardText)) continue;
    if (MENU_DEMAND.test(g.prompt)) continue;
    return { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script };
  }
  return null;
}

/** Never a silent subject change: if the card is swapped, the reply is
 * rewritten to describe the replacement card (the final streamed text
 * replaces any partial sentence already shown). */
export function dedupeAnswer(answer: Answer, prevTitles: readonly string[], interest?: string,
  opts?: DedupeOpts): Answer {
  if (!answer?.card) return answer;
  const safePrevTitles = Array.isArray(prevTitles) ? prevTitles : [];
  // With-help consolidation intentionally repeats the same mechanic a
  // little easier (Sock Peekaboo -> Sock Peekaboo Drop): never swap it
  // for a mismatched card. Safety/disengaged/local turns are never
  // deduped and never get a "switch it up" prefix.
  if (opts?.local) return { reply: cleanReply(cleanCardText(answer.reply)), card: { ...answer.card, title: cleanCardText(answer.card.title), play: cleanCardText(answer.card.play), watch_for: cleanCardText(answer.card.watch_for), script: cleanCardText(answer.card.script) } };
  if (opts?.outcome === 'help') return applyContextGate(answer, opts);
  if (opts?.note && (localTurnSignal(opts.note) || disengagedSignal(opts.note))) return applyContextGate(answer, opts);
  if (keepsMechanic(opts)) {
    const coherent = coherentAnswer(answer, interest, { ...opts, prevTitles: safePrevTitles });
    return { reply: cleanReply(coherent.reply), card: coherent.card };
  }
  const card = answer.card;
  // Repeat guard swaps true repeats (near-identical title or same
  // mechanic family) -- but keepsMechanic above already exempted
  // explicit mechanic+material and guarantee turns, so an explicit
  // freeze+cushions ask is never swapped to generic whisper hello.
  const clash = (title: string) => safePrevTitles.some(t => similarTitle(t, title) || sameMechanic(t, title));
  if (!clash(card.title)) {
    const coherent = coherentAnswer(answer, interest, { ...opts, prevTitles: safePrevTitles });
    return { reply: cleanReply(coherent.reply), card: coherent.card };
  }
  const replacement = replacementCard(safePrevTitles, card.title, interest, opts);
  if (!replacement) {
    const coherent = coherentAnswer(answer, interest, { ...opts, prevTitles: safePrevTitles });
    return { reply: cleanReply(coherent.reply), card: coherent.card };
  }
  const quiet = !/\b(?:roar\w*|loud\w*|crash\w*|big energy|ate the)\b/i.test(opts?.note ?? '')
    && /\b(?:quieter|quiet|calm|hushed|whisper|baby (?:is )?sleeping|napping)\b/i
    .test(`${opts?.constraints ?? ''} ${opts?.note ?? ''}`);
  return {
    // No meta dedupe line: acknowledge the moment, describe the card.
    reply: cleanReply(quiet
      ? `Keeping it whispered: ${replacement.title} is below — ${firstSentence(replacement.play)}.`
      : `Here is a fresh one to start right now: ${replacement.title} is below — ${firstSentence(replacement.play)}.`),
    card: replacement,
  };
}

/** Context is acknowledged only when stated: drop model sentences
 * claiming hands-full / no-walking / exhaustion the parent never
 * stated (this turn's note or carried constraint labels). A sentence
 * is dropped if ANY claim in it is unstated; stated parts are
 * re-acknowledged by contextAckParts. Safety sentences are never
 * dropped, however they are phrased. */
export function stripInventedContext(reply: string, note: string, constraints?: string, scope: 'reply' | 'card' = 'reply'): string {
  const safeReply = typeof reply === 'string' ? reply : '';
  const safeNote = typeof note === 'string' ? note : '';
  const safeConstraints = typeof constraints === 'string' ? constraints : '';
  const safeScope = scope === 'card' ? 'card' : 'reply';
  if (!safeReply.trim()) return '';
  const stated = `${safeNote} ${safeConstraints}`.toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\bhands full of \w+/g, 'carrying things')
    .replace(/\b(?:she|he|they)(?:'s| is| are) (?:exhausted|tired|wiped out)\b/g, 'child is sleepy');
  const handsReleased = /\b(?:hands (?:are )?not full|not hands full|hands (?:are )?free now|both hands (?:are )?free|no longer hands full)\b/.test(stated);
  const handsStated = !handsReleased && /\b(?:hands (?:are )?full|holding (?:the )?baby|one hand(?! free)|one-handed|no hands|voices? only|carrier|nursing|arms (?:are )?full|driving|car seat|strapped in|in the car)\b/.test(stated);
  // Hands-full / car-seat / voices-only context makes "no walking
  // needed" a correct seated adaptation, not an invented claim.
  const walkingStated = handsStated || /\b(?:not (?:yet )?walking|isn'?t walking|is not walking|no walking|can'?t walk|cannot walk|crawling only|pre-walking|leg cast|wheelchair|crutches|non-weight-bearing)\b/.test(stated);
  const tiredNegated = /\b(?:not (?:tired|exhausted)(?: anymore)?|no longer (?:tired|exhausted))\b/.test(stated);
  const exhaustedStated = !tiredNegated && /\b(?:exhausted|wiped out|no energy|running on (?:empty|fumes)|sleep deprived|so tired|really tired|i'?m tired|i am tired|i'?m beat|dead on my feet|barely awake)\b/.test(stated);
  const safety = /\b(?:poison control|emergency|911|chok\w*|out of reach|breathing|pediatrician|urgent care|supervis\w*|call (?:your|the|a) (?:doctor|pediatrician|nurse))\b/i;
  const kept = safeReply.split(/(?<=[.!?])\s+/).filter((sentence) => {
    if (safety.test(sentence)) return true;
    const low = sentence.toLowerCase();
    if (!handsStated && /\bhands (?:are )?full\b|\bno hands needed\b|\bhands[- ]free\b/.test(low)) return false;
    if (safeScope === 'reply' && !handsStated && /\bholding (?:the )?baby\b|\bone-handed\b|\bvoices? only\b/.test(low)) return false;
    if (!walkingStated && /\bno walking(?: needed)?\b|\bnot (?:yet )?walking\b|\bwithout walking\b|\bno need to (?:walk|get up)\b/.test(low)) return false;
    if (!exhaustedStated && /\byou sound (?:exhausted|wiped out|tired)\b|\bsounds exhausting\b|\b(?:since|because) you'?re (?:exhausted|tired|wiped out)\b|\byou must be (?:exhausted|tired|wiped out)\b/.test(low)) return false;
    return true;
  });
  return kept.join(' ').trim();
}


/** Strip invented context + per-part stated ack, without the inner
 * mechanic gate: for dedupe paths that must preserve the card
 * (with-help consolidation, disengaged model replies). Local
 * authoritative answers never pass through here. */
export function applyContextGate(answer: Answer, opts?: DedupeOpts): Answer {
  if (!answer || typeof answer !== 'object') return answer;
  const note = typeof opts?.note === 'string' ? opts.note : '';
  const constraints = typeof opts?.constraints === 'string' ? opts.constraints : undefined;
  let out: Answer = {
    reply: stripInventedContext(answer.reply, note, constraints),
    card: answer.card && typeof answer.card === 'object' ? { ...answer.card,
      title: stripInventedTitle(answer.card.title, note, constraints),
      play: stripInventedContext(answer.card.play, note, constraints, 'card') ||
        'Show the first small move yourself, then wait and copy what they offer.',
      watch_for: stripInventedContext(answer.card.watch_for, note, constraints, 'card') ||
        'Notice a look, gesture, sound, or choice to stop.',
    } : null,
  };
  if (out.card && !out.reply.trim())
    out = { ...out, reply: `Try ${out.card.title} below — ${firstSentence(out.card.play)}.` };
  const parts = contextAckParts(note).filter((part) => {
    const low = out.reply.toLowerCase();
    if (/skeptical/.test(part)) return !/skeptic/.test(low);
    if (/hands full/.test(part)) return !/hands full/.test(low);
    if (/exhausted/.test(part)) return !/exhaust/.test(low);
    return true;
  });
  if (parts.length)
    out = { ...out, reply: cleanReply(parts.join('. ') + '. ' + out.reply) };
  return out;
}

/** Title claim phrases removed in place; empty title falls back. */
export function stripInventedTitle(title: string, note: string, constraints?: string): string {
  if (typeof title !== 'string') return 'Play together';
  const stripped = stripInventedContext(title, note, constraints, 'card');
  if (stripped && stripped === title) return title;
  const cleaned = title
    .replace(/\b(?:with )?(?:your )?hands (?:are )?full\b/gi, '')
    .replace(/\bno walking(?: needed)?\b/gi, '')
    .replace(/\s{2,}/g, ' ').replace(/^[\s—–-]+|[\s—–-]+$/g, '').trim();
  return cleaned || 'Play together';
}

/** Final coherence gate for model answers: invented context is
 * stripped first, the inner gate fixes mechanic/quiet/truncation on
 * every exit path, then stated context is acknowledged per part
 * (never duplicating a part the reply already carries). */
export function coherentAnswer(answer: Answer, interest?: string, opts?: DedupeOpts): Answer {
  if (!answer || typeof answer !== 'object') return answer;
  const note = typeof opts?.note === 'string' ? opts.note : '';
  const constraints = typeof opts?.constraints === 'string' ? opts.constraints : undefined;
  const stripped: Answer = {
    reply: stripInventedContext(answer.reply, note, constraints),
    card: answer.card && typeof answer.card === 'object' ? { ...answer.card,
      title: stripInventedTitle(answer.card.title, note, constraints),
      // An empty filtered play goes through the existing replacement-card repair.
      play: stripInventedContext(answer.card.play, note, constraints, 'card'),
      watch_for: stripInventedContext(answer.card.watch_for, note, constraints, 'card') ||
        'Notice a look, gesture, sound, or choice to stop.',
    } : null,
  };
  let out = coherentAnswerInner(stripped, interest, opts);
  if (out.card && !out.reply.trim())
    out = { ...out, reply: `Try ${out.card.title} below — ${firstSentence(out.card.play)}.` };
  const parts = contextAckParts(note).filter((part) => {
    const low = out.reply.toLowerCase();
    if (/skeptical/.test(part)) return !/skeptic/.test(low);
    if (/hands full/.test(part)) return !/hands full/.test(low);
    if (/exhausted/.test(part)) return !/exhaust/.test(low);
    return true;
  });
  if (parts.length)
    out = { ...out, reply: cleanReply(parts.join('. ') + '. ' + out.reply) };
  return out;
}

function coherentAnswerInner(answer: Answer, interest?: string, opts?: DedupeOpts): Answer {
  if (!answer.card) return { ...answer, reply: cleanCardText(fixPronounGrammar(answer.reply)) };
  const inputCard = answer.card;
  answer = { ...answer, reply: cleanCardText(fixPronounGrammar(answer.reply)) };
  let card = { ...inputCard,
    title: cleanCardText(fixPronounGrammar(inputCard.title)),
    play: cleanCardText(repairTruncatedPlay(cleanMenuDemand(inputCard.play))),
    script: cleanCardText(fixPronounGrammar(inputCard.script)),
    watch_for: cleanCardText(repairTruncatedPlay(inputCard.watch_for)) };
  if (!card.play || card.play.length < 12 || playIsTruncated(card.play)) {
    const replacement = replacementCard(opts?.prevTitles ?? [], card.title, interest, opts);
    if (replacement) return {
      reply: cleanReply(`Try ${replacement.title} below — ${firstSentence(replacement.play)}.`),
      card: { ...replacement, play: repairTruncatedPlay(replacement.play) },
    };
    card = { ...card, play: 'Play it together side by side, both at the same time, and copy what they offer.' };
  }
  const hay = `${opts?.constraints ?? ''} ${opts?.note ?? ''}`.toLowerCase();
  const loud = /\b(?:roar\w*|loud\w*|crash\w*|stomp\w*|big energy|ate the)\b/.test(String(opts?.note ?? '').toLowerCase());
  const quiet = !loud && /\b(?:quieter|quiet|calm|hushed|whisper|baby (?:is )?sleeping|napping)\b/.test(hay);
  const cardText = `${card.title} ${card.play} ${card.script}`.toLowerCase();
  if (quiet && !/whisper|quiet|soft|hushed|shhh/.test(cardText)) {
    if (keepsMechanic(opts)) {
      // Quieter outcome turn: same mechanic, whispered — soften the
      // card in place rather than swapping the game family.
      const soft = (t: string) => t.replace(/\b(bang|banging)\b/gi, 'tap softly')
        .replace(/\bStomp\b/g, 'Step softly').replace(/\b(stomp|stomping)\b/gi, 'step softly')
        .replace(/\b(shout|shouting|yell|yelling)\b/gi, 'whisper')
        .replace(/\bloud\b/gi, 'soft').replace(/\broar\b/gi, 'whisper-roar');
      card = { ...card, title: soft(card.title),
        play: 'Whisper softly together. ' + soft(card.play),
        watch_for: soft(card.watch_for),
        script: /shhh|whisper/i.test(card.script) ? soft(card.script)
          : soft(card.script).replace(/^“/, '“Shhh… ') };
      return { reply: cleanReply(answer.reply.includes(card.title)
        ? answer.reply
        : `Keeping it quiet: ${card.title} is below — ${firstSentence(card.play)}.`), card };
    }
    const replacement = replacementCard(opts?.prevTitles ?? [], card.title, interest, opts);
    if (replacement) return {
      reply: cleanReply(`Keeping it quiet: ${replacement.title} is below — ${firstSentence(replacement.play)}.`),
      card: replacement,
    };
    // No quiet candidate: soften the card in place, never ship loud.
    const soft = (t: string) => t.replace(/\b(bang|banging)\b/gi, 'tap softly')
      .replace(/\bStomp\b/g, 'Step softly').replace(/\b(stomp|stomping)\b/gi, 'step softly')
      .replace(/\b(shout|shouting|yell|yelling|roar|roaring)\b/gi, 'whisper')
      .replace(/\b(clap|clapping)\b/gi, 'pat knees softly')
      .replace(/\bfreeze\b/gi, 'rest hands softly')
      .replace(/\bloud\b/gi, 'soft');
    card = { ...card, title: soft(card.title),
      play: 'Whisper softly together. ' + soft(card.play),
      watch_for: soft(card.watch_for),
      script: /shhh|whisper/i.test(card.script) ? soft(card.script)
        : soft(card.script).replace(/^“/, '“Shhh… ') };
    return { reply: cleanReply(answer.reply.includes(card.title)
      ? answer.reply
      : `Keeping it quiet: ${card.title} is below — ${firstSentence(card.play)}.`), card };
  }
  let pronoun = statedPronoun(opts?.note ?? '');
  if (pronoun === 'they') { const cm = /pronoun: (he|she)/.exec(opts?.constraints ?? ''); if (cm) pronoun = cm[1] as 'he' | 'she'; }
  if (pronoun !== 'they' && !/\btwins\b/i.test(opts?.note ?? '')) {
    answer = { ...answer, reply: mirrorPronouns(answer.reply, pronoun) };
    card = { ...card, title: mirrorPronouns(card.title, pronoun), play: mirrorPronouns(card.play, pronoun), script: mirrorPronouns(card.script, pronoun), watch_for: mirrorPronouns(card.watch_for, pronoun) };
  }
  answer = { ...answer, reply: answer.reply.replace(/\b(dinosaurs|blocks|bunnies) is\b/gi, '$1 are').replace(/\blittle a\b/gi, 'little friend') };
  const sentences = answer.reply.split(/(?<=[.!?])\s+/).filter(Boolean);
  const nextStep = sentences.length > 1 ? sentences.slice(1).join(' ') : answer.reply;
  const replyMechanics = mechanicGroups(nextStep);
  const cardMechanics = mechanicGroups(`${card.title} ${card.play}`);
  if (replyMechanics.size && ![...replyMechanics].some(g => cardMechanics.has(g))) {
    const ack = sentences.length > 1 ? sentences[0] + ' ' : '';
    return {
      reply: cleanReply(`${ack}Try ${card.title} below — ${firstSentence(card.play)}.`),
      card,
    };
  }
  return { reply: answer.reply, card };
}
export function localFallbackAnswer(session: Session, text: string, busy = false,
  prevCountOrOpts: number | { prevTitles?: readonly string[]; outcome?: Outcome } = 0): Answer {
  const safeSession = session && typeof session === 'object' ? session : ({} as Session);
  const safeText = typeof text === 'string' ? text : '';
  const opts = prevCountOrOpts && typeof prevCountOrOpts === 'object' ? prevCountOrOpts : undefined;
  const outcome = opts?.outcome;
  const prevTitles = Array.isArray(opts?.prevTitles) ? opts.prevTitles : undefined;
  // A context turn (fight/story/restaurant/safety) keeps its local answer
  // even on the busy/502 path.
  const local = safeText ? localTurn(safeText, { start: 0, intake: { interest: safeSession.interest },
    flex: { interest: safeSession.interest, materials: safeSession.materials },
    ageMonths: safeSession.ageMonths, constraints: safeSession.constraints, outcome,
    prevTitles }) : null;
  if (local) return { reply: local.reply, card: local.card };
  const prevCount = typeof prevCountOrOpts === 'number' && Number.isFinite(prevCountOrOpts) && prevCountOrOpts >= 0
    ? Math.floor(prevCountOrOpts)
    : (prevTitles?.length ?? 0);
  const g = flexibleGame(
    { start: 0, intake: { interest: safeSession.interest }, ageMonths: safeSession.ageMonths, constraints: safeSession.constraints, outcome },
    safeText, prevCount);
  return {
    // Never "the current game still works" — on an opening turn there is
    // no current game. Name the usable game being handed over instead.
    reply: contextAck(safeText) + (busy
      ? `Lots of families are playing right now, so here's a game you can start this minute: ${g.title} is below. Send again in a bit for a fresh idea.`
      : `That idea didn't come through, so here's a simple game you can start right now: ${g.title} is below.`),
    card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script },
  };
}

export function createAssistantChatModel(opts: {
  apiBase: string;
  guestId: string;
  getSession: () => Session;
  canRun?: () => boolean; // verified, current UI scope
  onSession?: (s: Session) => void;
  onCard?: (card: GameCardData | null) => void;
  fetchFn?: typeof fetch;
  /** Explicitly opt into browser SSE; unverified native fetch uses JSON. */
  streamingSupported?: boolean;
  revealMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}): ChatModelAdapter {
  const wait = opts.sleepFn ?? sleep;
  const doFetch = opts.fetchFn ?? fetch;
  // Re-running a response must not count its original button tap again.
  const recordedOutcomes = new Set<string>();
  return {
    async *run({ messages, abortSignal }): AsyncGenerator<ChatModelRunResult, void> {
      if (opts.canRun && !opts.canRun()) return;
      const msgs = messages as readonly Msg[];
      const lastUser = [...msgs].reverse().find(m => m.role === 'user');
      const text = lastUser ? msgText(lastUser) : '';
      const outcome = outcomeOf(lastUser);
      // Backend requires turn_id 16-64 chars [A-Za-z0-9_-]; assistant-ui
      // message ids can be short, so sanitize + pad deterministically.
      const rawId = String(lastUser?.id ?? Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, '-');
      const turnId = ('turn-' + rawId).padEnd(20, '0').slice(0, 64);
      // The persistence/history filters already exclude these local-only
      // messages. Their derived age, pronouns, materials and constraints
      // likewise cannot enter the durable session. A validated button
      // outcome is an explicit practice action, not an untyped private note.
      const excluded = !outcome && localTurnSignal(text);
      const session = { ...opts.getSession() };
      if (!validDeliberateAge(session.ageMonths)) { session.ageKnown = false; session.ageAsks = 0; }
      const receiptId = outcome ? lastUser?.id : undefined;
      if (receiptId && (recordedOutcomes.has(receiptId) || session.outcomeReceiptIds?.includes(receiptId))) {
        yield { content: [{ type: 'text', text: 'That outcome is already recorded. Try the next game or tell me what happened.' }] };
        return;
      }
      // Excluded local-only turns (safety/privacy/stop/...) must not merge
      // constraints into even the in-memory copy: a same-turn "we have a
      // blanket now" would clear no-materials before localTurn reads it
      // and flip the safety card to invented props.
      if (!developmentalConcern(text) && !excluded) {
        updateSession(session, text, outcome);
        if (receiptId) {
          recordedOutcomes.add(receiptId);
          session.outcomeReceiptIds = [...(session.outcomeReceiptIds ?? []), receiptId].slice(-OUTCOME_RECEIPT_LIMIT);
        }
        if (!excluded) opts.onSession?.(session);
      }

      let answer: Answer;
      let isLocalAnswer = false;
      let streamed = false; // >=1 validated sentence was shown to the parent
      // Local-only routing: safety, developmental concern, privacy,
      // injection, tantrum/transition, stop/disengaged turns are
      // answered on-device — never sent to the model, never counted,
      // excluded from saved conversation and cloud backup. Most carry
      // no game card at all (card: null).
      const local = text ? localTurn(text, {
        start: 0, intake: { interest: session.interest },
        flex: { interest: session.interest, materials: session.materials },
        ageMonths: session.ageMonths, ageKnown: session.ageKnown,
        constraints: session.constraints, outcome,
        prevTitles: previousCardTitles(msgs),
      }) : null;
      if (local) {
        isLocalAnswer = true;
        answer = { reply: local.reply, card: local.card };
      } else if (excluded) {
        // A privacy-excluded signal without a specialized reply must not
        // fall through to age intake, a new card, or a provider request.
        isLocalAnswer = true;
        answer = { reply: noVariationsSignal(text) ? 'Okay, no variations.' : 'We can pause here.', card: null };
      } else if (session.ageKnown === false) {
        // Age unknown: ask ONCE while still handing over an age-flexible
        // game (interest-led when known). Never repeat the identical age
        // question turn after turn, and never dead-end with no game.
        isLocalAnswer = true;
        const knownInterest = cleanInterest(session.interest);
        const asks = session.ageAsks ?? 0;
        const g = flexibleGame(
          { start: 0, intake: { interest: knownInterest ?? undefined }, ageMonths: 24, constraints: session.constraints },
          text, previousCards(msgs).length + asks);
        const askOnce = asks < 1
          ? (knownInterest
            ? ' Quick question so I can size the next game right: how old are they (for example, 18 months or 3 years)?'
            : " I'd love to pick the right game — how old is your child (for example, 14 months or 3 years), and what do they love playing with right now?")
          : asks === 1 ? ' Tell me their age anytime and I will size the next game to it.' : '';
        session.ageAsks = asks + 1;
        opts.onSession?.(session);
        answer = {
          reply: `Here's an age-flexible game you can start right now${knownInterest ? ' with ' + knownInterest : ''}: ${g.title}. Younger: keep it slow, simple, and copy their sounds; older: add counting, choices, or a pretend line.${askOnce}`,
          card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script },
        };
      } else {
        // Choose one transport before dispatch. A browser may still
        // fail to expose a usable response body; that is a local fallback.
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

        const canStream = opts.streamingSupported === true
          && typeof TextDecoder !== 'undefined'
          && typeof ReadableStream !== 'undefined'
          && typeof ReadableStream.prototype.getReader === 'function';
        const openStream = async (): Promise<AsyncIterable<string>> => {
          const res = await doFetch(opts.apiBase + '/api/chat/stream', {
            method: 'POST',
            headers: { ...guestHeaders(opts.guestId), Accept: 'text/event-stream' },
            body: askBody, signal: abortSignal,
          });
          const contentType = res.headers?.get?.('content-type') ?? '';
          if (!res.ok || !contentType.includes('text/event-stream')
            || !res.body || typeof res.body.getReader !== 'function') {
            try { await res.body?.cancel(); } catch { /* already closed */ }
            throw new ChatHttpError(res.status, `Stream unavailable (${res.status})`);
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
        let turnResult: { answer: Answer } | { error: unknown } | null = null;
        const turn = runStreamingTurn({
          openStream: canStream ? openStream : undefined,
          fetchJsonAnswer, signal: abortSignal,
          onSentence: (cumulative) => { streamed = true; pending.push(cumulative); notify(); },
          // Early feedback while the provider buffers the reply: preview
          // is server-composed, partial is complete opening words. Both
          // yield immediately and are replaced by sentence/answer text.
          onPreview: (text) => { pending.push(text); notify(); },
          onPartial: (cumulative) => { streamed = true; pending.push(cumulative); notify(); },
        }).then(
          (a) => { turnResult = { answer: a }; },
          (error: unknown) => { turnResult = { error }; },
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
        const settled = turnResult as { answer: Answer } | { error: unknown } | null;
        if (!settled) throw new Error('streaming turn ended without a result');
        if ('error' in settled) {
          // Retracted partial, busy (429), or any provider failure:
          // replace with a friendly local game and a retry invitation.
          // Never surface raw errors or quota copy to a parent.
          const msg = settled.error instanceof Error ? settled.error.message : '';
          answer = localFallbackAnswer(session, text, /busy|paused|capacity|limit|429|502/i.test(msg),
            { prevTitles: previousCards(msgs), outcome });
        } else {
          answer = settled.answer;
        }
      }
      if (!isLocalAnswer) answer = dedupeAnswer(answer, previousCards(msgs), session.interest, { silent: streamed, ageMonths: session.ageMonths, constraints: session.constraints, outcome, note: text });
      // The runtime applies each yielded update before asking for the next one.
      // Publish the active card only after the final update is consumed. Stop
      // during reveal (or before the runtime accepts that update) keeps the
      // previously active card, including for a cancelled cardless reply.
      const publishCard = () => {
        if (!abortSignal.aborted && (!opts.canRun || opts.canRun())) opts.onCard?.(answer.card);
      };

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
        publishCard();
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
      publishCard();
    },
  };
}
