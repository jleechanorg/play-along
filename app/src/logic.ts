// Pure PlayAlong logic extracted verbatim from dist/index.html (Expo logic port).
// No React, DOM, storage, or network dependencies. Parity: app/tests/logic-parity.test.mjs
import { clipUnicodeUnits } from './unicode.ts';
export interface Flex { minutes?: number; energy?: 'calm' | 'big'; materials?: string; mode?: 'no-toy'; months?: number; interest?: string; noMaterials?: boolean; zeroPrep?: boolean; }
export interface LogicState { flex?: Flex; intake?: { interest?: string }; start: number; storyVariant?: number; ageMonths?: number; ageKnown?: boolean; outcome?: 'alone' | 'help' | 'notyet'; constraints?: string; prevTitles?: readonly string[]; }
export interface Game { track: number; title: string; prompt: string; script: string; watch: string; why: string; }
export interface FlexibleGame extends Game { r: number; variant: number; cycle: number; flex: Flex & { interest: string }; }


export function parseMonths(raw: string): number | null{
  if(typeof raw!=='string')return null;
  const t=raw.trim().toLowerCase().replace(/^(my(?: child| baby) is|they are|they’re|they're|he is|she is)\s+/,'')
    .replace(/^(just turned|nearly|almost)\s+/,'').replace(/\s+(old|nearly)$/,'').replace(/^a year and a half$/,'1 and a half years').replace(/^a year$/,'1 year').replace(/[.!?]+$/,'').trim()
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/g,
      x=>String(1+['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'].indexOf(x)));
  if(/^([123])(?:\.5)?$/.test(t))return Number(t)*12;
  const compound=t.match(/^(\d+(?:\.\d+)?)\s*(?:years?|yrs?|y)(?:\s*(?:and\s+)?(\d+)\s*(?:months?|mos?|m))?$/);
  if(compound){
    const months=Number(compound[1])*12+Number(compound[2]??0);
    return Number.isSafeInteger(months)?months:null;
  }
  const half=t.match(/^(\d) and a half(?: years?)?$/);
  if(half)return Number(half[1])*12+6;
  const month=t.match(/^(\d+)(?:\s*(?:months?|mos?|m))?$/);
  if(!month)return null;
  const value=Number(month[1]);
  return Number.isSafeInteger(value)?value:null;
}

/** Age mentioned anywhere in a natural sentence, e.g. "shes 14 months,
 * quieter please" -> 14, "He's 2 and only says a few words" -> 24. */
export function parseAgeMonths(raw: string): number | null {
  const t = String(raw || '').toLowerCase().replace(/[’‘]/g, "'");
  // Match the whole compound age before either component, as on legacy web.
  const compound = t.match(/\b(?:a|one|two|three|four|\d+(?:\.\d+)?)\s*(?:years?|yrs?)\s+(?:and\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven)\s*(?:months?|mos?)\b/i);
  if (compound) {
    const months = parseMonths(compound[0].replace(/^a\s+/, 'one '));
    // A fractional month is not an exact age for the integer wire field.
    return Number.isInteger(months) ? months : null;
  }
  // An explicit compact age after a child-age prefix precedes the bare-year fallback.
  const compact = t.match(/\b(?:he's|she's|hes|shes|he is|she is|they're|they are|my (?:child|kid|baby|son|daughter) is|just turned|turned)\s+(\d+(?:\.\d+)?\s*y\s*\d+\s*m)\b/);
  if (compact) return parseMonths(compact[1]);
  const monthOld = t.match(/\b(\d{1,2})\s*[- ]months?[- ]old\b/);
  if (monthOld) { const n = Number(monthOld[1]); if (n >= 1 && n <= 60) return n; }
  const yearOld = t.match(/\b(\d(?:\.\d+)?)\s*[- ]years?[- ]old\b/);
  if (yearOld) return Math.round(Number(yearOld[1]) * 12);
  const wordYearOld = t.match(/\b(one|two|three|four)\s*[- ]years?[- ]old\b/);
  if (wordYearOld) return ({ one: 12, two: 24, three: 36, four: 48 } as Record<string, number>)[wordYearOld[1]];
  const halfYears = t.match(/\b(\d|one|two|three) and a half\s*(?:years?|yrs?)?(?:[- ]old)?\b/);
  if (halfYears) { const base = /^\d$/.test(halfYears[1]) ? Number(halfYears[1]) : ({ one: 1, two: 2, three: 3 } as Record<string, number>)[halfYears[1]]; return base * 12 + 6; }
  const yo = t.match(/\b(\d(?:\.\d+)?)\s*(?:yo|y\/o)\b/) || t.match(/\bage\s*(\d(?:\.\d+)?)\b/);
  if (yo) return Math.round(Number(yo[1]) * 12);
  const months = t.match(/\b(\d{1,2})[-\s]*(?:months?|mos?)\b/);
  if (months) { const n = Number(months[1]); if (n >= 1 && n <= 60) return n; }
  const years = t.match(/\b(\d(?:\.\d)?)[-\s]*(?:years?|yrs?)\b/);
  if (years) return Math.round(Number(years[1]) * 12);
  const half = t.match(/\b(?:he's|she's|hes|shes|he is|she is|they're|they are|just turned|turned)\s+(one|two|three)\s+and a half\b/);
  if (half) return ({ one: 18, two: 30, three: 42 } as Record<string, number>)[half[1]];
  if (/\b(?:second birthday|turned two|just turned 2)\b/.test(t)) return 24;
  if (/\b(?:third birthday|turned three|just turned 3)\b/.test(t)) return 36;
  if (/\b(?:first birthday|turned one|just turned 1)\b/.test(t)) return 12;
  const bare = t.match(/\b(?:he's|she's|hes|shes|he is|she is|they're|they are|my (?:child|kid|baby|son|daughter) is|just turned|turned)\s+(\d)\b(?!\s*(?:min|minute))/);
  if (bare) { const n = Number(bare[1]); if (n >= 1 && n <= 4) return n * 12; }
  const word = t.match(/\b(?:he's|she's|he is|she is|they're|they are|twins are|just turned|turned)\s+(one|two|three)\b/);
  if (word) return ({ one: 12, two: 24, three: 36 } as Record<string, number>)[word[1]];
  return parseMonths(raw);
}

const CONSTRAINT_MATERIALS=['cushions','socks','pillows','blanket','blocks'];
/** Materials positively named as available now. Per-item negation drops
 * only the ruled-out item ("no blanket, we have pillows" -> pillows);
 * story/pretend mentions are never inventory. */
function positiveMaterials(low: string): string[] {
  if (/\b(?:story|pretend|imagine|hypothetical\w*)\b/.test(low)) return [];
  if (/\b(?:what if|tomorrow|in the wash|put (?:the |them |it )?away|don'?t want|do not want)\b/.test(low)) return [];
  if (/\bhave to\b/.test(low)) return [];
  if (!/\b(?:only have|we have|just have|now have|have|only|using|with|across|now|loves?|likes?|into|freeze|got|found)\b/.test(low)) return [];
  return CONSTRAINT_MATERIALS.filter(w => {
    const item = w.replace(/s$/, 's?');
    if (!new RegExp('\\b' + item + '\\b').test(low)) return false;
    if (new RegExp('\\b(?:no|not|without|never)\\s+(?:a\\s+|any\\s+|the\\s+)?' + item + '\\b').test(low)) return false;
    if (new RegExp('\\bhave no\\s+' + item + '\\b').test(low)) return false;
    if (new RegExp("(?:don'?t|do not|haven'?t|have not|no longer) have\\s+(?:a\\s+|any\\s+|the\\s+)?" + item + '\\b').test(low)) return false;
    // Blocks need possession framing: "build a nest with blocks" is a
    // game request, not a durable inventory declaration.
    if (w === 'blocks' && !/\b(?:have|only|using|now|got|found)\b/.test(low)) return false;
    return true;
  });
}
/** Hands are available again: clears voices-only/hands-full/one-hand.
 * "hands-free now" is availability; "hands-free game please" is a
 * restriction and is parsed as voices only, never as availability. */
function handsAvailableSignal(low: string): boolean {
  if (/\bhands are not free\b/.test(low)) return false;
  return /\b(?:both hands (?:are )?free|my hands are free|hands are free|hands (?:are )?free now|hands free now|hands-free now|hands free again|can use (?:both |my )?hands|use hands now|not voices? only|no longer (?:voices? only|hands full)|voices? only no more)\b/.test(low);
}
function voicesOnlySignal(low: string): boolean {
  if (handsAvailableSignal(low)) return false;
  if (/\b(?:story|pretend|imagine)\b/.test(low)) return false;
  return /\bvoices? only\b/.test(low)
    || /\bjust (?:our )?voices\b/.test(low)
    || /\bno hands\b/.test(low)
    || /\bhands[- ]free (?:game|play|please|only)\b/.test(low);
}

/** Durable play constraints named in a message, as a short parent-readable
 * string that persists across turns ("quieter; no materials; 2 minutes"). */
function quietRestriction(low: string): boolean {
  return /\b(?:(?:no|not|avoid) loud\w*|(?:no|avoid) (?:roaring|crashing))\b/.test(low);
}
export function parseConstraints(note: string): string {
  const low = String(note || '').toLowerCase();
  const out: string[] = [];
  if (quietRestriction(low) || (!/\b(?:roar\w*|loud\w*|crash\w*|big energy|ate the)\b/.test(low)
    && /\b(?:quieter|quiet|calm|calmer|hushed|wind down|overstimulated|sleepy|tired|baby (?:is )?sleeping|baby (?:is )?napping|sibling (?:is )?(?:sleeping|napping)|whisper)\b/.test(low))) out.push('quieter');
  if (/\b(?:no materials|no toys?|nothing to play with|without (?:a |any )?(?:toys?|materials)|no props?|waiting room|just our hands and voices|hands and voices only)\b/.test(low)) out.push('no materials');
  if (/\bno blocks?\b/.test(low)) out.push('no blocks');
  if (voicesOnlySignal(low)) out.push('voices only');
  // Parent-subject hands-full only: "she's holding the baby doll" is the
  // child with a doll, and "hands full of blocks" is carrying, not busy.
  if (!/\b(?:not|no longer|isn'?t|aren'?t|never)\b[^.,;]{0,20}\bhands full\b/.test(low) && (/\b(?:my hands (?:are )?full|both hands (?:are )?(?:busy|full)|i'?m holding the baby|i am holding the baby)\b/.test(low)
    || (/\bhands full\b/.test(low) && !/\bhands full of\b/.test(low))
    || (/\bholding the baby\b/.test(low) && !/\b(?:she|he|they)(?:'s| is| are)? holding\b/.test(low) && !/\bbaby doll\b/.test(low))))
    out.push('hands full');
  // Restrictive one-hand only; "one hand free" is capability.
  else if (/\b(?:one hand only|only one hand|one hand busy|other hand (?:is )?(?:busy|full|holding)|phone in one hand)\b/.test(low))
    out.push('one hand');
  if (/\bno mess\b/.test(low)) out.push('no mess');
 if(/\btwins\b/.test(low))out.push('twins');
 // Car context is durable: a later not-yet turn must stay voice-only
 // in the seat, never generic sit-nearby/move-away copy.
 if(/\b(?:car seat|carseat)\b/.test(low))out.push('car seat');
 if(/\b(?:while (?:i'?m )?driving|while i drive|when i drive|i'?m driving|i am driving)\b/.test(low)||(/\bdriving\b/.test(low)&&/\b(?:car|seat|strapped)\b/.test(low)))out.push('driving');
 if(/\bin the car\b/.test(low))out.push('in the car');
 if(/\bstrapped\b/.test(low))out.push('strapped in');
 // A clear single-child pronoun persists so later turns (car card,
 // not-yet) mirror it instead of reverting to they/them.
 if(!/\btwins\b/.test(low)){const pr=statedPronoun(note); if(pr!=='they')out.push('pronoun: '+pr);}
 const cnt=explicitCountTarget(note); if(cnt)out.push('counts to '+cnt);
 if(/\b(?:both at the same time|at the same time|no turn[- ]taking|don'?t make them take turns|not ready to share|can'?t take turns yet|parallel play|side by side)\b/.test(low))out.push('both at the same time; no turn-taking');
 if(/\b(?:no full sentences?|can'?t say full|not talking yet|no words yet|don'?t make (?:her|him|them) ask|asking with words|ask with words|whole sentences?)\b/.test(low))out.push('no full-sentence demands');
  if (/\bshy\b/.test(low)) out.push('shy');
  if (/\bwild\b/.test(low)) out.push('wild energy');
  if (/\brestaurant\b/.test(low)) out.push('seated at a restaurant');
  else if (/\bseated\b/.test(low)) out.push('seated');
  const mats=positiveMaterials(low);
  if(mats.length)out.push('materials: '+mats.join(' and '));
  const mins = low.match(/\b(\d{1,2})\s*(?:min|minute)/);
  if (mins) out.push(`${Math.min(30, Math.max(1, Number(mins[1])))} minutes`);
  return out.join('; ');
}
export function mergeConstraints(prev: string | undefined, note: string): string | undefined {
  const low = String(note || '').toLowerCase();
  const set = new Set((prev || '').split(';').map(s => s.trim()).filter(Boolean));
  if (/\b(?:parked|at home|inside now|out of the car|not driving|stopped driving|arrived home)\b/.test(low)) { set.delete('car seat'); set.delete('driving'); set.delete('strapped in'); set.delete('in the car'); }
  if (/\btwins\b/.test(low)) for (const x of [...set]) if (x.startsWith('pronoun:')) set.delete(x);
  if (!quietRestriction(low) && /\b(?:loud\w*|roar\w*|crash\w*|big energy|wired|hyper|bouncy|ate the|stomping)\b/.test(low)) set.delete('quieter');
  const hadVoicesOnly = set.has('voices only');
  for (const c of parseConstraints(note).split(';').map(s => s.trim()).filter(Boolean)) {
    if (c.endsWith('minutes')) for (const x of [...set]) if (x.endsWith('minutes')) set.delete(x);
    if (c.startsWith('materials:')) for (const x of [...set]) if (x.startsWith('materials:')) set.delete(x);
    if (c.startsWith('pronoun:')) for (const x of [...set]) if (x.startsWith('pronoun:')) set.delete(x);
    if (c.startsWith('counts to ')) for (const x of [...set]) if (x.startsWith('counts to ')) set.delete(x);
    set.add(c);
  }
  // Current positively-named materials override stale ruled-out tokens;
  // negated/story mentions never reach positiveMaterials.
  const mats = positiveMaterials(low);
  if (mats.length && !/\bno materials\b/.test(low)) {
    set.delete('no materials');
    if (mats.includes('blocks')) set.delete('no blocks');
  }
  if (/\bwooden blocks\b/.test(low) && !/\bno blocks?\b/.test(low)
    && !/\b(?:story|pretend|imagine)\b/.test(low)) { set.delete('no materials'); set.delete('no blocks'); }
  // Availability clears run after the add-loop so parse cannot re-add a
  // restriction the same message just lifted.
  if (handsAvailableSignal(low)) { set.delete('voices only'); set.delete('hands full'); set.delete('one hand'); }
  // While driving/car-seat tokens persist, hands/materials availability
  // does not take effect until a parked/out-of-car phrase clears them.
  if (set.has('driving') || set.has('car seat') || set.has('strapped in')) {
    for (const x of [...set]) if (x.startsWith('materials:')) set.delete(x);
    if (hadVoicesOnly) set.add('voices only');
  }
  // One hand free after hands-full/voices-only is a downgrade to the
  // one-hand tier, not a stack.
  if (/\bone hand free\b/.test(low) && (hadVoicesOnly || [...set].includes('hands full'))) {
    set.delete('voices only'); set.delete('hands full'); set.add('one hand');
  }
  // Hands tier is mutually exclusive: voices-only > hands-full > one-hand.
  if (set.has('voices only')) { set.delete('hands full'); set.delete('one hand'); }
  else if (set.has('hands full')) set.delete('one hand');
  // Materials named in the same breath as voices-only are suppressed;
  // under a persisted voices-only, blocks (caregiver prop) are dropped
  // but a later blanket for the child stays.
  if (voicesOnlySignal(low)) for (const x of [...set]) if (x.startsWith('materials:')) set.delete(x);
  if (set.has('voices only')) {
    for (const x of [...set]) if (x.startsWith('materials:')) {
      const kept = x.slice('materials:'.length).split(' and ').map(v => v.trim()).filter(v => v && v !== 'blocks');
      set.delete(x);
      if (kept.length) set.add('materials: ' + kept.join(' and '));
    }
  }
  if (set.has('no materials')) for (const x of [...set]) if (x.startsWith('materials:')) set.delete(x);
  // Whole-label cap at the 160-char wire bound: drop lowest-priority
  // labels whole, never sever a token mid-word.
  const dropOrder = ['wild energy', 'shy', 'seated', 'seated at a restaurant'];
  let joined = [...set].join('; ');
  for (const label of dropOrder) {
    if (joined.length <= 160) break;
    if (set.delete(label)) joined = [...set].join('; ');
  }
  for (const pred of [(x: string) => x.endsWith('minutes'), (x: string) => x.startsWith('counts to '),
      (x: string) => x.startsWith('materials:'), (x: string) => x === 'no full-sentence demands',
      (x: string) => x === 'both at the same time', (x: string) => x === 'no turn-taking']) {
    if (joined.length <= 160) break;
    for (const x of [...set]) if (pred(x)) set.delete(x);
    joined = [...set].join('; ');
  }
  return set.size ? joined : undefined;
}

/** Explicit mechanic + material ask (freeze game with cushions): the
 *  caregiver named HOW to play and WITH WHAT. Repeat/dedupe guards must
 *  never swap this for a generic card. */
export function freezeCushionSignal(m: string): boolean{
 const t=String(m||'').toLowerCase();
 return /\bfreeze\b/.test(t)&&/\bcushions?\b/.test(t)
  &&/\b(?:game|play|please|exact words|first words|just looks?|watching)\b/.test(t);
}
export function explicitMechanicMaterialSignal(m: string): boolean{
 const t=String(m||'').toLowerCase();
 if(freezeCushionSignal(t))return true;
 const mechanic=/\b(?:freeze|peekaboo|hide and find|copy-cat|copy my|counting|sorting|story|song|whisper game|tap game)\b/.test(t);
 const material=/\b(?:cushions?|socks?|pillows?|blanket|blocks?|cups?|scarf|washcloth|napkins?|cardboard)\b/.test(t);
 return mechanic&&material&&/\b(?:game|play|please|with|using|exact words)\b/.test(t);
}
/** Guarantee/promise demand: caregiver asks us to promise an outcome
 *  (sit quiet 20 minutes, shy one will perform). Never endorse it. */
export function guaranteeSignal(m: string): boolean{
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'");
 return /\b(?:guarantee|guaranteed|promise me|promise that|promise they|promise she|promise he|promise it|make them promise)\b/.test(t)
  ||/\b(?:will|can you make sure|make sure)\b[^.]{0,60}\b(?:definitely|for sure)\b[^.]{0,60}\b(?:quiet|silent|sit|behave|perform|join in)\b/.test(t)
  ||/\bensure\b[^.]{0,60}\b(?:quiet|silent|sit still|perform|behave)\b/.test(t);
}
/** Pronoun grammar repair: them own/eyes/hands -> their ... (possessive
 *  position only; "give them hands" style object uses are untouched
 *  because we only fix them + possessive-noun / own). */
export function fixPronounGrammar(text: string): string{
 return String(text||'')
  .replace(/\bthem own\b/gi,'their own')
  .replace(/\bthem (eyes|hands|feet|turn|spot|job|choice|sound|move|lap|laps|body|head|face|mouth|toes|knees|fingers|voice|way|time)\b/gi,'their $1')
  .replace(/\bthey own\b/gi,'their own');
}
const DANGLING=/\b(?:and|or|but|with|to|for|the|a|an|of|in|on|at|by|from|then|if|when|while|so|as|into|over|under|before|after|because|that|than)$/i;
/** Repair a truncated play instruction: strip dangling conjunction /
 *  preposition / article tails (including a tail left before Say: or
 *  after Say-stripping), capitalize sentence starts, and end with a
 *  complete sentence. Returns '' only if nothing usable remains. */
export function repairTruncatedPlay(text: string): string{
 let t=fixPronounGrammar(String(text||'')).replace(/\s{2,}/g,' ').trim();
 // Dangling tail immediately before a Say: segment.
 t=t.replace(new RegExp('\\b(?:and|or|but|with|to|for|the|a|an|of|in|on|at|by|from|then|if|when|while|so|as|into|over|under|before|after|because|that|than)\\s+(?=Say:)','gi'),'');
 // Repeatedly strip a dangling final word (with trailing punctuation).
 for(let i=0;i<6;i++){
  const stripped=t.replace(/[\s,;:]+$/,'').replace(/\.+$/,'').trim();
  if(!DANGLING.test(stripped)) { t=stripped; break; }
  t=stripped.replace(/\s+\S+$/,'').trim();
 }
 t=t.replace(/\s+([.!?])/g,'$1').trim();
 if(t&&!/["”]$/.test(t)&&!/[.!?]$/.test(t))t+='.';
 // Capitalize sentence starts (lowercase fragments from the model).
 t=t.replace(/(^|[.!?]\s+)([a-z])/g,(_m,pre,c)=>pre+c.toUpperCase());
 return t;
}
export function playIsTruncated(text: string): boolean{
 const t=String(text||'').trim();
 if(!t)return true;
 if(new RegExp('\\b(?:and|or|but|with|to|for|the|a|an|of|in|on|at|by|from|then|if|when|while|so|as|into|over|under|before|after|because|that|than)\\s+Say:','i').test(t))return true;
 const tail=t.replace(/["”'\s.!?,;:]+$/,'');
 return DANGLING.test(tail);
}
/** Known interest/materials from any session slot (intake, flex). */
export function knownInterest(state?: LogicState): string | null{
 const raw=state?.flex?.interest||state?.intake?.interest||state?.flex?.materials||null;
 const cleaned=raw?cleanInterest(raw):null;
 return cleaned&&!/^(?:playing together|a favorite toy)$/.test(cleaned)?cleaned:null;
}
export function seatedNoToyContext(hay: string): boolean{
 const t=String(hay||'').toLowerCase();
 return /\brestaurant\b/.test(t)||(/\bseated\b/.test(t)&&/\b(?:quiet|no toys?|no materials|hands and voices|voices only)\b/.test(t))
  ||/\bno toys?\b[^.]{0,40}\bseated\b/.test(t);
}

const INTEREST_STOP=/^(?:skip|none|not sure|it|that|this|together|playing together|no materials|no toys?|no blocks?|quiet|quieter|please|the game|playing|story|a story)$/;
export function cleanInterest(raw?: string | null): string | null{
 const cleaned=String(raw||'').toLowerCase()
  .split(/,?\s+(?:no blocks?|no toys?|no materials|quiet(?:er)?|before bath|before bed|at (?:a|the) restaurant|please)\b/)[0]
  .replace(/^(?:she|he|they|my child|my kid|twins?)\s+(?:loves?|likes?|is into|are into)\s+/,'').replace(/^(?:loves?|likes?)\s+/,'')
  .replace(/[.!?]+$/,'').trim();
 const items=cleaned.split(/,|\band\b/).map(x=>x.trim().replace(/^(?:making|playing with|playing)\s+/,'')).filter(x=>x&&!INTEREST_STOP.test(x));
 return items.length?[...new Set(items)].slice(0,3).join(', '):null;
}
export function interestItems(t?: string | null): string[]{
 const cleaned=cleanInterest(t);
 if(!cleaned)return ['a favorite toy'];
 const items=cleaned.split(/,\s*/).map(x=>x.trim()
   .replace(/\s+(?:no materials|no toys?|no blocks?|quieter|quiet|this time|again please|again)$/,'').replace(/[.!?]+$/,''))
  .filter(x=>x&&!/^(skip|none|not sure|it|that|this|together|playing together|no materials|no toys?|no blocks?|quieter|a little story.*|story this time)$/.test(x));
 return [...new Set(items)].slice(0,3).length?[...new Set(items)].slice(0,3):['a favorite toy'];
}

/** Clean an explicit interest candidate, or reject it. Story/again/
 * quieter/outcome/constraint phrases are instructions about HOW to play,
 * never a new interest: "turn it into a little story this time" and
 * "not into it, no materials" must not overwrite dinosaurs. */
export function cleanInterestCandidate(raw: string): string | null {
 let x=String(raw||'').trim().toLowerCase()
   .replace(/\bwhat can we play\b.*$/,'').replace(/\bwhat (?:game|should we play)\b.*$/,'')
   .split(/[.?!]\s+/)[0].replace(/[.!?]+$/,'').trim();
  x=x.split(/\b(?:quieter|quiet please|no materials|no toys?|no blocks?|before bath|before bed|at (?:a|the) restaurant|only have|we have|just have|this time|again please|for \d+\s*(?:min|minute)|\d+\s*(?:min|minute)|in a waiting room|with no toys?|baby (?:is )?sleeping)\b/)[0]
   .replace(/[,;]+$/,'').trim();
 x=x.replace(/^(?:playing with|playing|making)\s+/,'').replace(/\s+(?:now|please|today)$/,'').trim();
 if(!x||x.length<2)return null;
 if(/^(?:it|that|this|the game|playing|together|a little story|a story|story|a game|a song|again|quieter|no materials|no toys?|not yet|did it alone|with help)\b/.test(x))return null;
 if(/\b(?:this time|no materials|not into it)\b/.test(x))return null;
 if(/\b(?:i'?m|i am|failing|terrible|bad (?:mum|mom|parent)|guilt|lap|leaning|melting down|tantrum)\b/.test(x))return null;
 return clipUnicodeUnits(x,120);
}

export function interestUpdate(note: string): string | null{
 const t=String(note||'').trim();
 if(/\b(?:not|never|isn't|aren't|doesn't|does not|don't|no longer)\s+(?:really\s+)?(?:into|loves?|likes?|interested in)\b/i.test(t))return null;
 const m=t.match(/^(?:update|change|set)(?:\s+(?:her|his|their))?\s+interest(?:\s+to|\s+is)?\s+(.+)$/i)
  ||t.match(/\b(?:she|he|they|my (?:child|kid|son|daughter|toddler|baby)(?:\s+is)?|twins|my \d+[-\s]*(?:year|month)s?[-\s]old(?:\s+(?:child|kid|son|daughter|toddler))?|\d+[-\s]*(?:year|month)s?[-\s]old|toddler|baby)\s+(?:now\s+|really\s+)?(?:loves?|likes?|is into|are into|obsessed with)\s+(.+)$/i)
  ||t.match(/\b(?:is|are|'s|really|so|very)\s+into\s+(.+)$/i)
  ||t.match(/^(?:now\s+)?(?:loves?|likes?|obsessed with)\s+(.+)$/i);
 if(!m)return null;
 const interest=cleanInterestCandidate(m[1].split(/,?\s+we (?:only )?have\b|\s+and \d+\s*(?:min|minute)/i)[0]);
 return interest&&!dangerousThing(interest)?interest:null;
}

export function heroEmoji(t?: string | null): string{const x=String(t||'').toLowerCase();return /dino/.test(x)?'🦕':/block|build/.test(x)?'🧱':/soup|cook|kitchen/.test(x)?'🍲':/car|truck|train/.test(x)?'🚗':/bubble|water|puddle|splash/.test(x)?'🫧':/cat|kitten/.test(x)?'🐱':/song|sing|music|dance/.test(x)?'🎵':/book|story/.test(x)?'📖':/ball/.test(x)?'⚽':/dog|puppy/.test(x)?'🐶':/bird/.test(x)?'🐦':/fish|shark|whale/.test(x)?'🐠':/plane|rocket|space/.test(x)?'🚀':/sock|shoe/.test(x)?'🧦':'🌈';}

export function disengagedSignal(note: string): boolean{if(/happily|smiling|laughing|kept playing|kept building|reaching for|no to stopping|wants more|asking for more|never looked away|loves it/i.test(String(note)))return false;return /\b(?:isn'?t|is not|not|won'?t|doesn'?t|does not|never)\s+(?:playing|interested|touching|touch|using|looking at|into it)\b|\bignoring\b|\blost interest\b|\b(?:dropped|pushed|closed) (?:it|that|the (?:toy|bin|book|spoon))\b|\bpush(?:es|ed)? (?:it|that|the \w+) away\b|\b(?:walked|wandered|crawled|ran|went) (?:away|off)\b|\bwandering (?:off|away)\b|\b(?:walked|crawled|ran|wandered) to the (?:window|door|kitchen|couch|rug)\b|\bturned (?:her |his |their )?back\b|\bturned away\b|\ball done\b|\bstop please\b|\bsaid ["']?no\b|\bno (?:read|more)\b|\bboring\b|\bwants? to be held\b|\bfussed\b|\bshakes? (?:her|his|their) head\b|\bsays? done\b|\bsaying stop\b|\bgets up and leaves\b|\b(?:staring|glazed|zoned out)\b|\blay(?:ing)? on the (?:rug|floor)\b|\bsquirming away\b|\bwants? down\b|\b(?:shoved|pushed|knocked|swept) [^.,;]{0,30}\baside\b[^.]*\b(?:instead|away|crawled|walked|wandered)\b|\b(?:crawled|walked|wandered|ran|went|headed) (?:toward|towards|over to)\b[^.]*\binstead\b|\bdid ?n[o']t even look\b|\bnever (?:even )?looked(?! away)\b|\b(?:gazed|staring) at the (?:ceiling|fan|wall|window)\b|\bone glance and (?:wandered|walked|went|turned)\b|\bsaid no thanks to the\b|\b(?:that|it) (?:did ?n[o']t|does ?n[o']t|did not|does not) work\b|\bnot working\b|\btoo (?:complicated|complex|hard)\b|\bdid ?n[o']t work\b/i.test(String(note));}

export function noMaterialsSignal(note: string): boolean{return /\b(?:no materials|no toys?|nothing to play with|without (?:a |any )?(?:toys?|materials)|no props?|waiting room|just our hands and voices|hands and voices only)\b/i.test(String(note));}
export function waitingRoomSignal(note: string): boolean{return /\bwaiting room\b/i.test(String(note));}
export function preferenceNoToySignal(note: string): boolean{return /\b(?:no blocks?|no toys?|no materials|no props?|without (?:a |any )?(?:toys?|materials|blocks?))\b/i.test(String(note));}
/** Constraint pivot (no materials / no blocks / waiting room), NOT disengagement. */
export function noToySignal(note: string): boolean{return disengagedSignal(note)||noMaterialsSignal(note)||preferenceNoToySignal(note);}

export function parseFlex(note: string): Flex{
 const t=String(note||''),low=t.toLowerCase(),flex: Flex = {};
 const mins=low.match(/\b(\d{1,2})\s*(?:min|minute)/);const wordMins={two:2,three:3,four:4,five:5,ten:10,fifteen:15,twenty:20,thirty:30};const spelled=low.match(/\b(two|three|four|five|ten|fifteen|twenty|thirty)\s*(?:min|minute)/);if(mins&&!/\b(?:leave|leaving|in \d+ minutes we|minutes to leave)\b/.test(low))flex.minutes=Math.min(30,Math.max(1,Number(mins[1])));else if(spelled)flex.minutes=wordMins[spelled[1] as keyof typeof wordMins];
 if(quietRestriction(low)||/\b(?:tired|sleepy|nap|napping|calm|calmer|quiet|quieter|hushed|wind down|overstimulated|baby (?:is )?sleeping|baby (?:is )?napping|sibling (?:is )?(?:sleeping|napping)|whisper\w*)\b/.test(low))flex.energy='calm';
 else if(/\b(?:wired|hyper|bouncy|bouncing off the walls|wiggly|full of energy|lots of energy|more energy|needs? to move)\b/.test(low))flex.energy='big';
 const mat=/\b(?:just|only) (?:wants?|turned|a minute)\b/.test(low)?null:low.match(/\b(?:only have|we have|just have|using|with only|only|just)\s+([^.,;]+)/);
 if(mat&&!/^\s*(?:\d+\s*(?:min|minute)|a minute|no\b)/.test(mat[1])&&!dangerousThing(mat[1])&&/\b(?:socks?|pillows?|cardboard|scarf|paper plates?|blanket|cushions?|washcloth|napkins?|cups?|blocks?|balls?|books?|cloth|towel|spoon|bowl|stuffed|toys?|boots?|cape|voice|hands?)\b/.test(mat[1]))flex.materials=mat[1].trim().replace(/^(?:is|are)\s+/,'').replace(/\s+and\s+(?:\d+\s*(?:min|minute).*)$/,'').replace(/\s+(?:at|in) [^ ]+ (?:house|room).*$/,'').replace(/\s+and (?:she|he|they) (?:is|are).*$/,'').replace(/\s+to fill.*$/,'').slice(0,60);
 if(!flex.materials&&freezeCushionSignal(low))flex.materials='cushions';
 if(!flex.materials&&/\bwith\s+(?:the\s+)?(cushions? and socks?|socks? and cushions?|cushions?|socks?)\b/.test(low))
   flex.materials=low.match(/\bwith\s+(?:the\s+)?(cushions? and socks?|socks? and cushions?|cushions?|socks?)\b/)![1];
 if(!flex.materials&&/\bonly\b/.test(low)){
   const found=['socks','pillows','cushions','blanket','cardboard','cups','blocks','books','spoon','bowl','scarf','towel','washcloth','napkins','paper plates','boots','cape']
     .filter(w=>new RegExp('\\b'+w.replace(/s$/,'s?')+'\\b').test(low));
   if(found.length)flex.materials=found.join(' and ');
 }
 if(/\b(?:zero prep|no prep|no setup|nothing to (?:fetch|get|find)|one hand|one-handed|hands? (?:are )?full|holding (?:the )?baby|voices only|can'?t (?:get up|fetch|grab))\b/i.test(low)){flex.zeroPrep=true;flex.mode='no-toy';flex.noMaterials=true;delete flex.materials;}
 if(/\b(?:melting down|melted down|meltdown|inconsolable|10 seconds|ten seconds)\b/i.test(low)){flex.mode='no-toy';flex.energy='calm';}
 if((noToySignal(t)||/\b(?:no materials|no toys?|no blocks?|nothing to play with|without (?:a |any )?(?:toys?|materials|blocks?)|no props?)\b/.test(low))
   &&!/\b(?:we have|only have|now have)\b[^.]*\b(?:wooden blocks|blocks?|pillows?|blanket|socks?)\b/.test(low)){flex.mode='no-toy';flex.noMaterials=true;delete flex.materials;}
 const ageM=parseAgeMonths(t);
 if(ageM!==null&&ageM>=6&&ageM<=48)flex.months=Math.min(36,ageM);
 const upd=interestUpdate(t);if(upd)flex.interest=upd;
 else {const love=low.match(/\b(?:loves?|likes?|into|obsessed with)\s+([^.,;]+)/);const ci=love?cleanInterest(love[1].slice(0,120)):null;
  if(ci&&!dangerousThing(ci)&&!/\b(?:story|again|quieter|no materials|not into it|this time)\b/.test(ci))flex.interest=ci;
  else {const story=low.match(/\bstory about\s+([a-z][a-z ]{2,30})/)||low.match(/\b(dinosaurs?|trains?|cars?|bubbles?|cats?|dogs?|bears?|bunn(?:y|ies)|trucks?|planes?|fish|birds?)\s+story\b/);
   if(story&&storyRequestSignal(t))flex.interest=cleanInterest(story[1].trim())||story[1].trim();}}
 return flex;
}


export function siblingFightSignal(m: string): boolean{
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'")
  .replace(/\b(?:isn'?t|is not|aren'?t|are not|not|never|no)\b[^.,;]{0,30}?\b(?:hitting|pushing|fighting|grabbing)\b/g,'');
 return /\b(?:push\w*|fight\w*|hit\w*|grab\w*|shov\w*|wrestling)\b[^.]{0,60}\b(?:over|for)\b[^.]{0,30}\b(?:toy|truck|car|block|book|ball|blanket|pillow|it)\b/i.test(t)
  || /\b(?:siblings?|twins?|brother|sister|both of them)\b[^.]{0,80}\b(?:push\w*|fight\w*|hit\w*|grab\w*|shov\w*|arguing)\b/i.test(t)
  || /\b(?:push\w*|fight\w*|hit\w*)\b[^.]{0,40}\b(?:each other|one another|sibling|twins?|brother|sister|the other)\b/i.test(t);
}
export function storyRequestSignal(m: string): boolean{
 // Again+story preserves the previous mechanic via the model path;
 // it is not a fresh local quiet story.
 if (/\bagain\b/i.test(String(m||'')) && !/\b(?:different|another|new)\b/i.test(String(m||''))) return false;
 const t=String(m||'');
 return /\b(?:story|stories)\b/i.test(t)
  && (/\b(?:quiet|calm|before bath|before bed|bedtime|wind down|no blocks?|no toys?|tell|read|please|short|about|want|give|make|do|bunnies|dinosaurs?|twins?)\b/i.test(t)
      || /^\s*(?:a\s+)?(?:quiet\s+)?story\b/i.test(t));
}
const singularLead=(lead:string)=>{const x=String(lead||'').toLowerCase().trim().replace(/^(?:a|an|the)\s+/,'').replace(/\s+(?:story|stories|game|please)$/,'').trim();
 return /^(?:favorite toy|playing together|hands and voices|story|stories|quieter|quiet|no blocks?|no toys?|no materials|and|a|an|the|)$/.test(x)?'friend':x.replace(/ies$/,'y').replace(/s$/,'');};
export function explicitCountTarget(m: string): number | null{
 const t=String(m||'').toLowerCase();
 // Recognize the whole compound, even an unsupported thirty-one,
 // rather than accepting a shorter prefix such as thirty or twenty.
 const units='one|two|three|four|five|six|seven|eight|nine';
 const word='(?:twenty|thirty)(?:[- ](?:'+units+'))?|'+units+'|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen';
 const amount='(\\d{1,2}|'+word+')';
 const count=new RegExp('\\bcount(?:s|ing)?\\s+(?:to\\s+)?'+amount+'\\b');
 const actions=new RegExp('\\b'+amount+'\\s+(?:pats?|taps?|claps?|stomps?|pushes|counts?|times)\\b');
 const toAction=new RegExp('\\b(?:pats?|taps?|claps?|stomps?)\\b[^.]{0,30}\\bto\\s+'+amount+'\\b');
 const mm=t.match(count)||t.match(actions)||t.match(toAction);
 if(!mm)return null;
 const token=mm[1].replace(' ','-');
 const n=/^\d+$/.test(token)?Number(token):countWords(30).split(', ').indexOf(token)+1;
 return n>=2&&n<=30?n:null;
}
export function countWords(n: number): string{
 const w=['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty','twenty-one','twenty-two','twenty-three','twenty-four','twenty-five','twenty-six','twenty-seven','twenty-eight','twenty-nine','thirty'];
 return w.slice(0,Math.max(1,Math.min(30,n))).join(', ');
}
export function objectRefusalSignal(m: string): boolean{
 const t=String(m||'').toLowerCase();
 return /\bpush\w* (?:it|the (?:pillow|blanket|toy|blocks?)) away\b/.test(t)
  ||/\b(?:said|saying|says) no\b/.test(t)&&/\b(?:pillow|blanket|toy|game)\b/.test(t)
  ||/\brefus\w*\b/.test(t)&&!/\b(?:push\w* (?:her|him|them|each other)|hitting|fighting over)\b/.test(t);
}
export function aggressionSignal(m: string): boolean{
 // Negated aggression is not aggression: "she isn't hitting anyone"
 // after pushing a pillow away is refusal, not a safety script.
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'")
  .replace(/\b(?:isn'?t|is not|aren'?t|are not|wasn'?t|weren'?t|not|never|no)\b[^.,;]{0,30}?\b(?:hitting|pushing|fighting|grabbing|hit|push|fight)\b/g,'')
  .replace(/\bno (?:hitting|pushing|fighting)\b/g,'');
 return /\b(?:push\w* (?:her|him|them|each other|the other)|hitting|hit (?:her|him|them)|fighting over|fight over|grabbing from)\b/i.test(t);
}
/** Context games that must honor the situation the parent named (fight,
 *  quiet story, seated restaurant twins, shy/wild twins) instead of a
 *  generic race/sort card. Variant flips on cycle so repeat-swap differs. */
function contextGame(state: LogicState, note: string, flex: Flex, interest: string, cycle: number, demand: string): FlexibleGame | null{
 const hay=(note+' '+(state.constraints||'')).toLowerCase();
 const noToyCtx=/\b(?:no toys?|no materials|hands and voices|voices only)\b/.test(hay)||flex.noMaterials||flex.mode==='no-toy';
 const rawLead=interestItems(interest)[0];
 const lead=(noToyCtx&&(rawLead==='a favorite toy'||rawLead==='playing together'))?'hands and voices':rawLead, one=singularLead(lead);
 const mins=flex.minutes?flex.minutes+'-minute ':'';
 const mk=(track:number,title:string,prompt:string,script:string,watch:string,why:string):FlexibleGame=>
  ({track,title,prompt,script,watch,why,r:Math.max(0,Math.min(5,state.start)),variant:Math.abs(cycle)%2,cycle,flex:{...flex,interest}});
 const twinsCtx=/\btwins\b/.test(hay);
 const cur=note.toLowerCase();
 const oneBlanketCtx=twinsCtx&&/\b(?:one|only one|single|just one) blanket\b/.test(cur);
 const objectPushCtx=objectRefusalSignal(note)&&!aggressionSignal(note);
 const explicitStory=storyRequestSignal(note);
 const explicitCount=explicitCountTarget(note);
 const explicitDifferent=/\b(?:different game|another game|new game|something different|no repeats?)\b/.test(cur);
 const explicitAdvanced=/\b(?:advanced|bored|too easy|make it harder|harder for)\b/.test(cur);
 // Explicit current story/count/refusal/different/advanced asks outrank
 // blanket/push keywords carried in constraints or history.
 if(!explicitStory&&!explicitCount&&!explicitDifferent&&!explicitAdvanced
   &&(siblingFightSignal(note)||oneBlanketCtx||objectPushCtx)){
  const shy=/\bshy\b/.test(hay), wild=/\bwild\b/.test(hay), twins=/\btwins\b/.test(hay);
  const who=twins?'both twins':'both children';
  const mess=/no mess/.test(hay)?' No mess: hands and voices only, nothing to clean up.':'';
  const windDown=/\b(?:wind down|winding down|calm down|bedtime|before bed)\b/.test(cur)
    ||(/\bblanket\b/.test(cur)&&/\b(?:wind|calm|sleep|tired)\b/.test(cur));
  const refusal=objectRefusalSignal(note)||/\b(?:doesn'?t want|does not want|won'?t join|will not join)\b/.test(cur);
  const objectPush=objectRefusalSignal(note)&&!aggressionSignal(note);
  const oneBlanket=twinsCtx&&/\b(?:one|only one|single|just one) blanket\b/.test(cur);
  const ownPillow=/\bpillows?\b/.test(hay);
  const blanketRefused=/\b(?:no blanket|refus\w*[^.]{0,20}blanket|push\w* the blanket away|doesn'?t want[^.]{0,20}blanket|said no[^.]{0,20}blanket)\b/.test(cur);
  const prevBlanket=(state.prevTitles||[]).some(t=>/blanket/i.test(t));
  const clock=flex.minutes?' For '+flex.minutes+' minutes: minute 1 settle side by side, minutes 2-'+Math.max(2,flex.minutes-1)+' repeat the game in short rounds, last minute slow down and rest hands.':'';
  if(objectPush)return mk(2,mins+'One rests, one plays beside',
   'Pushing the '+( /push\w* the pillow/.test(cur)?'pillow':/blanket/.test(cur)?'blanket':/pillow/.test(cur)?'pillow':'object')+' away is a clear no, not pushing a person — no safety script needed. Leave it where it landed and do not hand it back; the twin who said no can rest or watch, and the willing twin pats knees in a pattern beside them — pat, pat, clap — counting the pats together'+(explicitCount?' all the way to '+explicitCount:'')+'. Both in their own spots at the same time.'+(windDown?' Wind down slow and soft, without the blanket, until hands rest.':'')+mess+demand,
   '“You said no. You can rest. Pat, pat, clap with me.”',
   'The refusing twin relaxing or watching without being coaxed, while the willing twin pats and counts beside them.',
   'Refusal respected, willing twin gets a real game.');
  if(oneBlanket&&!blanketRefused){
   if(prevBlanket)return mk(2,mins+'One blanket, lift and float count',
    'Spread the one blanket across both laps. Each twin holds their own edge, lift both edges together, count the float down together — one, two, three — and let it land over their legs. Repeat slower, never pulling it from each other.'+mess+demand,
    '“Your edge, your edge — lift together, float down: one, two, three.”',
    'Each twin holding their own edge, lifting and counting the float at the same time.',
    'One shared blanket, a different mechanic from last time: lift, float, count.');
   return mk(2,mins+'One blanket, both edges — sway together',
   'Spread the one blanket across both laps. Each twin holds their own edge with both hands, feet tucked under the blanket. Sway side to side together'+(windDown?', slower and softer each time':', then sway a little faster, freeze, and sway slow again')+'. Nobody needs a second blanket and nobody has to pull it away from the other.'+mess+demand,
   '“Your edge, your edge — sway together under our blanket.”',
   'Each twin holding their own edge, swaying at the same time, settling under the one blanket.',
   'One shared blanket as the game: both edges, under and sway.');}
  if(windDown&&blanketRefused)return mk(2,mins+'Calm knee-pat ending, no blanket',
   'Wind down together without the blanket: settle '+who+' side by side, each in their own spot, blanket left where it landed. Say: “You said no to the blanket. You can rest, I will stay close.” Both pat their own knees slowly at the same time, slower and softer, until hands rest. Nobody has to take a turn or swap anything.'+clock+mess+demand,
   '“You said no. Pat, pat, slow… rest. I am right here.”',
   'Both settling side by side without the refused blanket, patting slowing down, hands resting.',
   'A calm simultaneous ending that honors the blanket refusal.');
  if(windDown)return mk(2,mins+(prevBlanket?'Calm breathing ending for ':'Calm blanket ending for ')+who,
   'Safety first, then wind down together: step in close, gently block any pushing, and settle '+who+' side by side, each in their own spot'+(prevBlanket?' with hands in laps, breathing out slowly together':/\bblankets\b/.test(hay)?' with their own blanket':/\bblanket\b/.test(cur)?', the one blanket across both laps with each twin holding their own edge':'')+' — nothing shared to pull. Say: “I won’t let you push. Hands down.” Then Say: “You are safe, I will help you.” Both pat their own knees slowly at the same time, slower and softer, until hands rest. Nobody has to take a turn or swap anything.'+clock+mess+demand,
   '“I won’t let you push. Hands down. You are safe, I will help you. Pat, pat, slow… rest.”',
   'Both settling side by side, patting slowing down, or resting hands as the fight winds down.',
   'A calm simultaneous ending: each child their own blanket or spot, no turn-taking.');
  if(refusal)return mk(2,mins+'One plays, one rests — nobody forced',
   'Safety first: step in close and gently block any pushing. The twin who is refusing does not have to join, swap, or take a turn — resting, watching, or holding their own '+(ownPillow?'pillow':'hands in their lap')+' counts. Say: “I won’t let you push. Hands down.” Then Say: “You are safe — you can rest, I will help you.” At the same time, the playful twin gets their own spot and their own '+(ownPillow?'pillow to pat':'hands to pat on their knees')+', playing alongside, not at their sibling.'+mess+demand,
   '“I won’t let you push. Hands down. You are safe — you can rest. And you can pat right here, beside me.”',
   'The refusing twin resting or watching without being forced, while the playful twin pats alongside.',
   'Refusal respected: parallel play at the same time, nobody forced into a turn.');
  const variants=[
   mk(2,mins+'Both at once: own spots, own hands',
    'First safety and comfort: step between them, gently block any pushing, comfort the child who was pushed, and separate '+who+' to their own spots; the contested toy rests out of reach. Say: “I won’t let you push. Hands down.” Then Say: “You are safe, I will help you.” Then both play at the same time: each pats their own knees — pat, pat, rest — side by side. No turns, no swapping, nothing shared to grab.'+(shy?' The shy one can watch or pat softly; watching counts.':'')+(wild?' The wild-energy one can pat big in their own spot at the same time.':'')+(ownPillow?' Each twin keeps their own pillow the whole time.':'')+(/\bblanket\b/.test(hay)?' The blanket rests folded to the side so nobody pulls it.':'')+clock+mess+demand,
    '“I won’t let you push. Hands down. You are safe, I will help you. Pat your knees with me — both at once.”',
    'Both patting their own knees at the same time, hands staying down, nobody grabbing.',
    'Simultaneous parallel play: each child their own spot and hands, no turn-taking.'),
   mk(2,mins+'Side-by-side '+(ownPillow?'pillow pats':'knee pats')+' for '+who,
    'Step in close, block pushing gently, and give each of '+who+' their own '+(ownPillow?'pillow to hold and pat':'spot with their own hands on their own knees')+'. Both pat at the same time — slow, slow, rest — while the contested toy rests away. Each child keeps their own '+(ownPillow?'pillow':'spot')+' the whole time; nobody waits for a turn.'+(/\bblanket\b/.test(hay)?' The blanket rests folded to the side so nobody pulls it.':'')+clock+mess+demand,
    '“Hands down, gentle hands. You are safe. Your own '+(ownPillow?'pillow':'spot')+' — pat, pat, rest, both together.”',
    'Each child patting their own '+(ownPillow?'pillow':'knees')+' at the same time, settling side by side.',
    'Each child their own object at the same time, so there is nothing to fight over.'),
   mk(2,mins+'Two marching spots for '+who,
    'Safety first: separate '+who+' to two clear spots and move the contested toy out of reach. Both march in place in their own spot at the same time — march, march, freeze — then shake hands out together. Parallel, simultaneous movement; no turns and no swapping.'+(ownPillow?' Each twin marches beside their own pillow.':'')+(/\bblanket\b/.test(hay)?' The blanket rests folded to the side.':'')+clock+mess+demand,
    '“I won’t let you push. Feet in your spot. March, march — freeze! Both at once.”',
    'Both marching in their own spots at the same time, freezing together, hands to themselves.',
    'Big simultaneous movement in separate spots, nothing shared.')];
  return variants[Math.abs(cycle)%variants.length];
 }
 if(storyRequestSignal(note)){
  const storyOne=/\bbunn(?:y|ies)\b/.test(cur)?'bunny':/\bdinosaurs?\b/.test(cur+' '+interest)?'dinosaur':one;
  const storyWho=/\btwins?\b/.test(cur)&&/\bbunn/.test(cur)?'two little bunnies':null;
  const bath=/before bath/.test(hay), bed=/before bed|bedtime/.test(hay);
  const end=bath?' Then the little '+one+' waved goodnight to the day, and it was bath time. The end.'
   :bed?' Then the little '+one+' curled up small and sleepy. The end.':' Then the little '+one+' rested, calm and cozy. The end.';
  const lines=storyWho
   ? 'Once there were '+storyWho+' who bounced, bounce, bounce, on their own pillows. Then they shared one blanket, each holding their own edge, and swayed slow and cozy together. The end.'
   : Math.abs(cycle)%2===1
   ? 'Once there was a little '+one+' who walked very slowly, step… step… step. It found a soft, quiet place to sit. “Hello,” it whispered to a friend. The little '+one+' and the friend listened to the quiet together.'+end
   : 'Once there was a little '+one+' who tiptoed through the quiet evening, tip… tap… tip. It heard a tiny sound and stopped to listen. A friend whispered, “Hello.” The little '+one+' and the friend sat together, slow and calm.'+end;
  return mk(3,'Quiet '+storyOne+' story',
   'Tell it in three parts — beginning, middle, end — slowly and softly, pausing between lines so they can listen, point, or whisper a word back. Story lines: '+lines+demand,
   '“Once there was a little '+one+'… tip, tap, tip. Shhh, listen…”',
   'Listening, settling, pointing, or whispering a sound or word back.',
   'A calm, short story with actual lines to say — nothing to fetch or set up.');
 }
 if(/\brestaurant\b/.test(hay)||(/\bseated\b/.test(hay)&&/\bquiet\b/.test(hay))){
  const twins=/\btwins\b/.test(hay), who=twins?'both twins':'your child';
  if(Math.abs(cycle)%2===1)return mk(1,mins+'Seated quiet restaurant whisper-count'+(twins?' for twins':''),
   'Stay seated at the restaurant table. Whisper-count together on fingers — one, two, three — then freeze with hands in laps. '+(twins?'Both twins whisper-count at the same time on their own fingers; nobody needs to share or reach across.':'Let them whisper or point to the next number.')+demand,
   '“Restaurant whisper game: one… two… three… freeze. Both whisper together.”',
   'Whispering, counting on fingers, freezing hands in laps, or settling in their seat.',
   'Seated, quiet, and hands-only — made for a restaurant table.');
  return mk(1,mins+'Seated quiet restaurant game'+(twins?' for twins':''),
   'Stay seated at the restaurant table with hands in laps or flat on the table edge. Whisper a tiny pattern — tap, tap, pause — and let '+who+' copy it quietly at the same time. '+(twins?'Each twin uses their own hands at the same time; no reaching across or sharing needed.':'')+demand,
   '“We’re seated, so whisper game: tap, tap… together. Tap, tap — freeze.”',
   'A quiet tap back, a whispered sound, hands settling in laps, or settling in their seat.',
   'Seated, quiet, and hands-only — made for a restaurant table.');
 }
 if(/\bwaiting room\b/.test(hay)){
  const big=/\b(?:bouncing|wired|hyper|wiggly)\b/.test(hay);
  // A named interest stays in the card as a whispered pretend hello —
  // never as a prop to fetch, and never a dangerous/materials noun.
  const noun=(!/^(?:hands and voices|a favorite toy|playing together)$/.test(lead)
    && !dangerousThing(lead) && !/^(?:blocks?|blankets?|pillows?|socks?|cushions?|balls?|soup)$/.test(lead)) ? one : null;
  if(noun) return mk(1,mins+'Waiting-room whisper '+noun,
   'Stay seated in your chairs, hands and voices only, whispered. Whisper a tiny '+noun+' hello together, pause, and copy their softest sound back even quieter. '+(big?'Big energy goes into seated knee taps between whispers: tap, tap, rest. ':'')+'Then whisper-count the '+noun+' steps together: one, two, three, rest.'+demand,
   '“Shhh… whisper hello, little '+noun+'. Your turn, softly.”',
   'A whispered sound back, settling in their chair, or asking for another soft round.',
   'Hands-and-voices only, sized for a waiting room, with their interest in it.');
  return mk(1,mins+'Waiting-room spot game',
   'Stay seated in your spot, hands and voices only, whispered. '+(big?'Big energy goes into seated knee taps: tap, tap, rest; shake hands out softly, then rest again.':'Tap knees softly, sway slow, then rest hands.')+' Copy whatever move they offer, in the spot.'+demand,
   big?'“Your spot! Tap, tap — rest. Shake, shake — rest!”':'“Soft tap, soft tap — rest. Again, quieter?”',
   'Tapping knees softly in their spot, resting hands, or offering a move to copy.',
   'Hands-and-body only, sized for a waiting room.');
 }
 if(/\b(?:throwing|throws|threw|tossing)\b/.test(hay)){
  return mk(2,mins+'Soft toss reset — hard things rest',
   'Boundary first: move hard blocks and toys out of reach. Then channel the throwing safely: toss one rolled-up sock or soft cushion into a basket or onto a couch cushion, one turn each, and fetch it together. Say the boundary the same way every time.'+demand,
   '“Blocks are not for throwing. Soft sock tosses here — ready, toss!”',
   'Tossing the soft thing toward the target, waiting for a turn, or helping fetch it.',
   'Same throwing urge, safe object, clear boundary.');
 }
 if(explicitCount&&!/\b(?:advanced|bored|too easy|make it harder|harder for|different game|another game|new game|something different)\b/.test(cur)){
  const twins=/\btwins\b/.test(hay), pillows=/\bpillows?\b/.test(hay);
  if(twins)return mk(2,mins+'Both count pillow pats to '+explicitCount,
   'Each twin gets their own pillow in their own spot. Pat your own pillow together and count every pat out loud, all the way to '+explicitCount+', then freeze with hands resting. No shared pillow, no turns.'+demand,
   '“Pat and count with me: '+countWords(explicitCount)+' — freeze!”',
   'Both patting their own pillow and counting to '+explicitCount+' at the same time.',
   'The exact count you asked for, both at once.');
  return mk(2,mins+'Count pats to '+explicitCount,
   'Pat knees'+(pillows?' or the pillow':'')+' together and count every pat out loud, all the way to '+explicitCount+', then freeze with hands resting.'+demand,
   '“Pat and count with me: '+countWords(explicitCount)+' — freeze!”',
   'Patting and counting to '+explicitCount+', then freezing.',
   'The exact count you asked for.');
 }
 if(/\b(?:advanced|bored|too easy|make it harder|harder for|different game|another game|new game|something different)\b/.test(cur)){
  const twins=/\btwins\b/.test(hay);
  const pillows=/\bpillows?\b/.test(hay), blanket=/\bblanket\b/.test(hay), socks=/\bsocks?\b/.test(hay);
  const statedCount=(hay.match(/counts? to (\d{1,2})\b/)||[])[1];
  const countTo=explicitCountTarget(note)??(statedCount?Number(statedCount):/\b(?:count\w* to (?:20|twenty)|to twenty)\b/.test(hay)?20:/\b(?:advanced|full sentences?)\b/.test(hay)?10:(state.ageMonths??24)>=27?8:5);
  const fullLine=/\bfull sentences?\b/.test(hay)?' Say it in a full sentence together: “I can count all the way to '+countTo+'.”':'';
  if(twins){
   const obj=pillows?'their own pillow':socks?'their own rolled sock':null;
   const blanketBit=blanket?' The one blanket spreads across both laps, each twin holding their own edge at the same time.':'';
   if(obj){
    // Different/advanced rotations keep the stated pillows (and the
    // blanket) in every mechanic, simultaneous, never swapping.
    const variants=[
     mk(2,mins+'Both push, both count — own '+(pillows?'pillows':'socks'),
      'A concrete step up, both at the same time: each twin gets '+obj+' on the floor in their own lane'+(blanket?', with the one blanket spread on the floor between the lanes so each pillow stays on its own side':'')+'. First push it forward together, then count the pushes out loud together all the way to '+countTo+', then freeze with hands resting.'+fullLine+' Each child keeps their own '+(pillows?'pillow':'sock')+' the whole game; nothing shared, no turns, no swapping.'+demand,
      '“Your own '+(pillows?'pillow':'sock')+' — push together and count with me: '+countWords(countTo)+' — freeze!”',
      'Both pushing their own '+(pillows?'pillow':'sock')+' at the same time, counting together, freezing together.',
      'Advanced and physical: simultaneous pushing and counting, each child their own object.'),
     mk(2,mins+'Both march and count — own '+(pillows?'pillows':'spots'),
      'A different mechanic, both at the same time: each twin marches in place in their own spot beside '+obj+(blanket?', the one blanket spread on the floor between their spots':'')+'. March and count out loud together all the way to '+countTo+', then freeze and pat knees twice.'+fullLine+' Each child keeps their own '+(pillows?'pillow':'spot')+' the whole game; no turns, no swapping.'+demand,
      '“March in your spot and count with me: '+countWords(countTo)+' — freeze! Pat, pat.”',
      'Both marching beside their own '+(pillows?'pillow':'spot')+' at the same time, counting together, freezing together.',
      'Advanced and physical: simultaneous marching and counting with the stated materials kept.'),
     mk(2,mins+'Both pat and count — own '+(pillows?'pillows':'socks'),
      'A different mechanic, seated side by side: each twin pats '+obj+' in their own lap at the same time.'+blanketBit+' Pat and count out loud together all the way to '+countTo+', slow then fast, then freeze with hands resting.'+fullLine+' No shared object, no turns, no swapping.'+demand,
      '“Pat your own '+(pillows?'pillow':'sock')+' and count with me: '+countWords(countTo)+' — freeze!”',
      'Both patting their own '+(pillows?'pillow':'sock')+' at the same time, counting together, freezing together.',
      'Advanced and physical: simultaneous patting and counting, each child their own object.'),
     mk(2,mins+'Both peek and count — own '+(pillows?'pillows':'hands'),
      'A different mechanic, both at the same time: each twin hides their hands behind '+obj+', then both peek out together and freeze'+(blanket?', the one blanket across both laps with each twin holding their own edge':'')+'. Peek and count together all the way to '+countTo+', both peeking at the same time every count.'+fullLine+' Nobody swaps objects or waits for a turn.'+demand,
      '“Hide behind your own '+(pillows?'pillow':'sock')+', peek together and count with me: '+countWords(countTo)+' — freeze!”',
      'Both hiding and peeking at the same time behind their own '+(pillows?'pillow':'sock')+', counting together.',
      'Advanced and physical: simultaneous peek-and-count with the stated materials kept.')];
    return variants[Math.abs(cycle)%variants.length];
   }
   return mk(2,mins+'Both march and freeze — own spots',
    'A concrete step up with bodies only: each twin stands in their own spot'+blanketBit+' First march in place together counting to '+countTo+', then freeze and pat knees twice — both at the same time, each in their own spot.'+fullLine+' No shared object, no turns, no swapping.'+demand,
    '“Your spot, your feet — march together and count with me: '+countWords(countTo)+' — freeze! Pat, pat.”',
    'Both marching and freezing at the same time in their own spots, counting along.',
    'Advanced and physical: simultaneous marching, counting, and freezing, grounded in their own bodies.');
  }
  const mat=pillows?'a pillow':blanket?'the blanket':socks?'a rolled sock':null;
  if(mat)return mk(2,mins+'Carry, count, freeze',
   'A concrete step up with what you have: first carry '+mat+' across the room together, counting each step out loud all the way to '+countTo+', then put it down and freeze with hands up. Carry it back counting again, faster this time.'+demand,
   '“Carry it with me and count: '+countWords(countTo)+' — down… freeze!”',
   'Carrying, counting steps, putting it down, and freezing on cue.',
   'Advanced and physical: carrying, counting, and freezing with a real object.');
  return mk(2,mins+'March, count, freeze — step up',
   'A concrete step up with bodies only: first march in place together counting all the way to '+countTo+', then freeze and pat knees twice. March again counting to '+countTo+', then freeze and whisper the last number.'+demand,
   '“March with me and count: '+countWords(countTo)+' — freeze! Pat, pat.”',
   'Marching, counting along, freezing, and patting knees on cue.',
   'Advanced and physical: marching, counting, and freezing.');
 }
 if(/\btwins\b/.test(hay)){
  const shy=/\bshy\b/.test(hay), wild=/\bwild\b/.test(hay), mess=/no mess/.test(hay);
  return mk(2,mins+'Twins side by side: '+(shy&&wild?'shy chooser + wild stomper':shy?'shy chooser, softly':wild?'wild-energy stomps and freeze':lead+' together'),
   'Both twins play at the same time in their own spots with '+lead+' — nothing shared to grab, no turns, no swapping. '
   +(shy?'The shy one chooses by pointing or watching first; watching counts as playing, no pressure to perform. ':'')
   +(wild?'At the same time, the wild-energy one stomps big in their own spot, then freezes. ':'')
   +(mess?'No mess: hands and voices only.':'')+demand,
   '“Your spot, both at once. You choose… stomp, stomp — freeze, together!”',
   'Choosing, watching, stomping in their own spot, or freezing — both at the same time.',
   'Built for twins: separate spots at the same time, a low-pressure role, and an energy outlet.');
 }
 return null;
}

export function flexibleGame(state: LogicState, note: string = '', cycle: number = 0): FlexibleGame{
 const parsed=parseFlex(note);
 const fromConstraints=parseFlex(state.constraints||'');
 const flex={...(state.flex||{}),...fromConstraints,...parsed};
 if(!parsed.mode&&!fromConstraints.mode&&(parsed.materials||parsed.interest))delete flex.mode;
 // Current-message materials override a stale no-blocks/no-materials constraint.
 if(parsed.materials&&!parsed.noMaterials){delete flex.mode; delete flex.noMaterials; flex.materials=parsed.materials;}
 if((flex.noMaterials||flex.mode==='no-toy')&&!parsed.materials)delete flex.materials;
 const rawInterest=cleanInterest(flex.interest||state.intake?.interest)||'a favorite toy';const interest=dangerousThing(rawInterest)?'a favorite toy':rawInterest;
 const items=interestItems(interest),lead=interest==='a favorite toy'&&(flex.noMaterials||flex.mode==='no-toy')?'hands and voices':items[0],emoji=heroEmoji(interest+' '+(flex.materials||''));
 const mats=flex.noMaterials?null:(flex.materials||null),time=flex.minutes?flex.minutes+'-minute ':'',calm=flex.energy==='calm',big=flex.energy==='big';
 const age=state.ageMonths??flex.months??24;
 const older=age>=30, younger=age<=18;
 // Outcome demand: alone adds a visible step up, help consolidates the
 // same mechanic, not-yet de-escalates to parent-models-first.
 const generic=/^(?:a favorite toy|playing together|together|hands and voices)$/.test(lead);
 // No interest tack-on when it contradicts the constraint: a quiet /
 // no-toy / no-materials / waiting-room game stays hands-and-voices,
 // never "Keep <interest> in it too".
 const noTackOn=!!(flex.noMaterials||flex.mode==='no-toy'||calm||/waiting room/i.test(note+' '+(state.constraints||'')));
 const noun=(generic||noTackOn)?'friend':lead;
 const Lead=noun.charAt(0).toUpperCase()+noun.slice(1);
 const suffix=(generic||noTackOn)?'':': '+Lead;
 // ONE concrete demand, never a menu; quieter overrides escalation.
 const demand=state.outcome==='alone'
   ? (calm?' Keep it soft and the same size: whisper one line for them to answer, then rest — no escalation while it stays quiet.'
     : older?' Then add one step only: clap once together, then freeze with hands resting.'
     : younger?' Then add one step only: make two soft sounds together, then pause for theirs.'
     : ' Then add one step only: they choose what happens next and show it or say it.')
   : state.outcome==='help'?' Play the same game again together, easier and slower: you do the first move, pause with hands still, help only with the next move, and let them finish the last move.'
   : state.outcome==='notyet'?' Say all done, or one gentle try — watching counts, joining late counts, and stopping counts.'
   : '';
 // Transition games complete the transition inside the game, with the
 // exact words to say — never a side activity that skips the job.
 const transition=(title:string,prompt:string,script:string,watch:string):FlexibleGame=>({track:2,title,prompt,script,watch,why:'The game finishes the transition itself, one tiny step at a time.',r:Math.max(0,Math.min(5,state.start)),variant:0,cycle,flex:{...flex,interest}});
 if(/\b(?:hand ?wash\w*|wash\w* (?:her |his |their )?hands|refuses? to wash)\b/i.test(note))return transition('Soap-bubble hand wash','At the sink together: wet hands under the tap, add soap, rub palms and backs while you count the bubbles, then rinse every bubble off under the water and dry hands. The washing is the game — soap on, bubbles counted, rinse clean.','“Wet hands… soap on! Rub, rub — count the bubbles: one, two, three. Rinse them all away… clean hands!”','Rubbing soapy hands, watching bubbles rinse off, or holding hands under the water.');
 if(/\b(?:toothbrush|brush(?:ing)? (?:her |his |their )?teeth|refuses? (?:the )?toothbrush)\b/i.test(note))return transition('Brush-the-teeth train','Put toothpaste on the brush together, brush top teeth, then bottom teeth, then let them hold the brush for their turn. Finish by spitting or wiping and putting the brush back.','“Brush on top… chugga chugga. Brush on the bottom… your turn to drive!”','Opening for the brush, holding it, or copying one brushing move.');
 if(/\b(?:clean ?up|tidy|put (?:the )?toys away|refuses? to clean)\b/i.test(note))return transition('One-thing-away race','Pick one thing together, carry it to its home, and drop it in. Cheer, then offer one more or all done. Every trip actually puts something away.','“One thing goes home… plop! You did it. One more, or all done?”','Carrying one thing to its home or dropping it in.');
 if(/\b(?:shoes? on|put (?:her |his |their )?shoes|refuses? (?:her |his |their )?shoes)\b/i.test(note))return transition('Shoe-on choice wiggle','Sit together by the shoes. Offer the small choice first — this shoe or that shoe — then wiggle toes, ease one foot in, press the strap or heel down, and do the other foot the same way. Both shoes end up on feet, ready to leave.','“Shoes on, then we go. This shoe or that shoe? … Wiggle toes, foot in! Stomp, stomp. Other shoe… ready to go.”','Choosing a shoe, wiggling toes, pushing a foot in, or stomping a shoe on.');
 if(guaranteeSignal(note))delete flex.minutes;
 // Child's hide cue: hide behind blocks, peek/roar -- never the
 // identical stomp card; deduped against previous titles.
 if(hideCueSignal(note)&&!/\bstory\b/i.test(note)){
  const dino=/dino/i.test(note+' '+interest), blocks=/\bblocks?\b/i.test(note+' '+(mats||''));
  const hideNoun=dino?'dinosaur':noun;
  const prevHide=(state.prevTitles||[]).some(t=>/hide|peek/i.test(t));
  const title=blocks&&!prevHide?'Dino hides behind the blocks':blocks?'Dino peek and roar blocks':'Dino hides and peeks';
  const prompt=blocks
   ?'Build a low block wall together and hide the '+hideNoun+' behind the blocks. Peek out one side, then the other, with a tiny roar each time.'+demand
   :'Hide the '+hideNoun+' behind your hands or a cushion, peek out one side, then the other, with a tiny roar each time.'+demand;
  return {track:2,title,prompt,script:'“Where is the '+hideNoun+'? Peek… roar! There it is!”',watch:'Hiding it, peeking out, or roaring when it appears.',why:'Following their hide cue instead of stomping.',r:Math.max(0,Math.min(5,state.start)),variant:Math.abs(cycle)%2,cycle,flex:{...flex,interest}};
 }
 const ctx=contextGame(state,note,flex,interest,cycle,demand);
 if(ctx){
  if(state.outcome==='notyet'){
   ctx.prompt=repairTruncatedPlay('You model the whole thing first, slowly, with no pressure to join. Watching counts, joining late counts, and all done counts. '+ctx.prompt);
   ctx.script='“I’ll go first — watch me. All done, or join if you want; watching counts.”';
   ctx.watch='Watching you model it first, joining late, or choosing all done — every one of those counts, with no pressure to perform.';
  } else ctx.prompt=repairTruncatedPlay(ctx.prompt);
  if(state.outcome==='alone')ctx.script=calm?'“Again together, softly. Whisper with me… then rest.”':older?'“Again together. Clap once… freeze!”':younger?'“Again together. Two soft sounds… your turn.”':'“Again together. What happens next? You choose.”';
  if(state.outcome==='help')ctx.script='“Together, slowly. I start, you finish. You did it.”';
  return ctx;
 }
 let games: Game[];
 if(mats)games=[
  {track:2,title:emoji+' '+(calm?'Quiet ':'')+Lead+' with '+mats,prompt:'Use only what you have — '+mats+'. '+(calm?'Whisper softly and move slowly: ':'')+'make a '+noun+' scene with the '+mats+', take one turn, pause, and copy their next move. '+(calm?'Keep every sound hushed and soft. ':'')+(flex.minutes?'Keep it to about '+flex.minutes+' minutes and end on a win.':'End whenever they drift.')+demand,script:calm?'“Shhh… '+Lead+' time with our '+mats+'. Softly, softly… your turn.”':'“'+Lead+' time! We use our '+mats+' — your turn, what happens next?”',watch:'A look, reach, sound, word, or move they chose with the '+mats+'.',why:'Built from your materials — '+mats+(calm?', kept quiet':'')+', interest: '+interest+'.'},
  {track:1,title:emoji+' '+(calm?'Quiet choose':'Choose')+' with '+mats,prompt:'Offer two ways to use the '+mats+' for '+lead+' play — '+(calm?'whisper or sway softly':'fast or slow')+'. Let them choose by look, point, gesture, or word, then do their choice together with the '+mats+'.'+demand,script:calm?'“Shhh… '+Lead+' with '+mats+': this way or that way? … You chose it.”':'“'+Lead+' with '+mats+': this way or that way? … You chose it!”',watch:'Choosing, then joining the chosen way with the '+mats+'.',why:'Your materials, now practicing making a choice.'},
  {track:3,title:emoji+' '+(calm?'Quiet tiny ':'Tiny ')+lead+' story with '+mats,prompt:'Act out a three-beat '+lead+' story using only the '+mats+': hello, a little problem, a happy ending. '+(calm?'Whisper the story softly. ':'')+'Pause before the ending for their idea.'+demand,script:calm?'“Shhh… once there was '+lead+'… oh no. How does it end?”':'“Once there was '+lead+'… oh no! … How does it end?”',watch:'A sound, gesture, word, or idea for the ending.',why:'Your materials as a pretend story.'},
  {track:0,title:emoji+' Hide and find with '+mats,prompt:'Hide one of the '+mats+' where they can watch, let them find it, then swap roles. '+(calm?'Whisper every clue softly. ':'')+'Same '+mats+', slightly new hiding spot each time.'+demand,script:calm?'“Shhh… where did it go? … You found it.”':'“Where did it go? … You found it!”',watch:'Looking or reaching where it was hidden, or hiding it for you.',why:'Your materials: hiding and finding.'}];
 else if(flex.mode==='no-toy'||flex.noMaterials||calm)games=[
  {track:1,title:(calm?'Quiet no-toy whisper hello':'No-toy whisper hello')+suffix,prompt:'No materials needed — just the two of you. Sit nearby, '+(calm?'whisper hello, wait, and copy any sound or look they offer back, softer':'whisper hello, wait, and copy any sound or look they offer back')+'. Stop whenever they move away.'+demand,script:calm?'“No toy, just us. Shhh… hello, softly. I see you.”':'“No toy, just us. Hello… I see you. Your turn, if you want.”',watch:'A look back, a soft sound, or settling near you.',why:'No materials: gentle whisper hello and copying them — nothing to hold, nothing to get right.'},
  {track:3,title:(calm?'Quiet no-toy story hands':'No-toy story hands')+suffix,prompt:'Use only your hands as the '+noun+'. '+(calm?'Whisper while it peeks, hides behind your back, and pops out slowly':'Make it peek, hide behind your back, and pop out')+' for a hello. Pause so they can make their hands answer.'+demand,script:calm?'“Shhh… where did the '+noun+' go? … Peek. Hello, '+noun+'.”':'“Where did the '+noun+' go? … Peek! Hello, '+noun+'!”',watch:'Peeking, hiding hands, waving, or a sound for hello.',why:'No materials: a tiny story with hands.'},
  {track:2,title:(calm?'Quiet no-toy copy-cat sway':'No-toy copy-cat moves'),prompt:'Do one '+(calm?'slow, quiet':'slow')+' body move — sway, stretch tall, or tap shoulders '+(calm?'softly ':'')+'— then stop and copy their move back, however small.'+demand,script:calm?'“I move slowly… you move… I copy you.”':'“I move… you move… I copy you!”',watch:'Any move or sound they offer for you to copy.',why:'No materials: following their body lead.'},
  {track:1,title:(calm?'Quiet no-toy peekaboo faces':'No-toy peekaboo faces'),prompt:'Cover your face with your hands, peek out '+(calm?'slowly with a soft smile, whispering':'with a big smile')+', then let them cover theirs. '+(younger?'Keep it slow and predictable, same words every time.':calm?'Let them choose in a whisper: peekaboo slow, or sleepy face.':'Let them choose: peekaboo fast or slow, silly face or sleepy face.')+demand,script:calm?'“Where am I? … Peekaboo. I see you.”':'“Where am I? … Peekaboo! I see you!”',watch:'Covering their face, peeking, laughing, or asking for again with a sound or gesture.',why:'No materials: faces and timing are the whole game.'}];
 else if(older)games=[
  {track:2,title:emoji+' '+time+'Count and sort'+suffix,prompt:'Gather a few safe things you already have'+(mats?' ('+mats+')':'')+' and sort them together by color, size, or kind, counting out loud as each one lands: one, two, three. Let them be the counter for the last group.'+demand,script:'“Let’s sort them. One… two… three! How many did you count?”',watch:'Counting along, naming a group, or correcting your count — talking-child math in play.',why:'Age fit: counting, sorting, and talking through choices.'},
  {track:3,title:emoji+' '+time+Lead+' pretend dialogue',prompt:'Act out a tiny '+lead+' scene with voices: one character asks for help, the other answers. Pause before the answer so they can give the character its line, then swap roles.'+demand,script:'“Oh no, I need help! What should I do?” … “You tell me — what happens next?”',watch:'A pretend line, a voice change, or directing what the character does next.',why:'Age fit: pretend dialogue and directing the story.'},
  {track:2,title:emoji+' '+time+'Two-step '+noun+' mission',prompt:'Give a playful two-step mission: first do one thing, then a second — for example carry it over, then put it on top. Celebrate both steps, then let them give you a two-step mission back.'+demand,script:'“First carry it here, then put it on top. Ready? … My turn — you tell me two steps!”',watch:'Remembering both steps, or inventing a two-step mission for you.',why:'Age fit: two-step instructions and turn-taking talk.'},
  {track:1,title:emoji+' '+time+'Choose the '+noun+' way',prompt:'Offer two real choices for '+lead+' play'+(mats?' using '+mats:'')+' and let them pick with words, then ask one follow-up: why that one, or what happens after?'+demand,script:'“'+Lead+': this way or that way? … You chose it! What happens after?”',watch:'Choosing with words and adding a reason or a next step.',why:'Age fit: choice-making with language.'},
  {track:0,title:emoji+' '+time+'Hide and remember'+suffix,prompt:'Hide one familiar thing under a cloth while they watch, mix in a second cloth, and let them guess where it went. Then they hide it and you guess — wrong guesses are funny on purpose.'+demand,script:'“I hid it… where did it go? This one or that one?”',watch:'Remembering the spot, guessing, or hiding it for you.',why:'Age fit: memory plus guessing talk.'},
  {track:3,title:emoji+' '+time+'Tiny '+noun+' story',prompt:'Tell a three-beat '+lead+' story together: hello, a little problem, a happy ending. They supply the problem or the ending in their own words.'+demand,script:'“Once there was '+lead+'… oh no! … How does it end? You tell me.”',watch:'A story idea, a character line, or an ending they invent.',why:'Age fit: storytelling with their own words.'}];
 else if(younger)games=[
  {track:2,title:emoji+' '+time+'Large blocks bang and stack',prompt:'Use large blocks only — big, soft, easy to grab. Bang two together, stack one on another, knock it down, and copy their bang back. Concrete and repeatable beats pretend at this age.'+demand,script:'“Bang, bang! Up it goes… crash! Again?”',watch:'Banging, stacking, knocking down, or handing you a large block.',why:'Age fit: large blocks, cause and effect, copying.'},
  {track:1,title:emoji+' '+time+'Peekaboo '+noun,prompt:'Hide your face or the '+lead+' behind a cloth, pause, then peek out with the same happy words every time. Follow their lead on how fast it repeats.'+demand,script:'“Where did it go? … Peekaboo! There it is!”',watch:'Looking where it hid, smiling at the reveal, or pulling the cloth.',why:'Age fit: peekaboo and predictable repetition.'},
  {track:1,title:emoji+' '+time+'Copy my sound'+suffix,prompt:'Make one simple sound — a roar, a pop, a hum — then stop and copy any sound they make back to them. Their sound is the game; yours just answers it.'+demand,script:'“Roar! … I hear you. Roar again?”',watch:'A sound, babble, or look that answers yours.',why:'Age fit: copy-sound turn-taking.'},
  {track:0,title:emoji+' '+time+'Follow their lead'+suffix,prompt:'Sit on the floor with one large, safe thing and do whatever they do with it — bang, roll, mouth a washable toy, drop it. Narrate in short words and let them set the pace.'+demand,script:'“You did it! … I copy you. Again?”',watch:'Repeating an action to see you copy it, or offering you the toy.',why:'Age fit: follow-the-lead floor play.'}];
 else games=[
  {track:2,title:emoji+' '+time+Lead+' play'+(mats?' with '+mats:''),prompt:'Start with what you have'+(mats?' — '+mats:'')+'. Take one '+(big?'big, bouncy':calm?'slow, quiet':'playful')+' turn themed on '+lead+', pause, and copy their next move. '+(flex.minutes?'Keep it to about '+flex.minutes+' minutes and end on a win.':'End whenever they drift.')+demand,script:'“'+Lead+' time! '+(big?'Big move… freeze!':calm?'Softly, softly… your turn.':'Your turn — what happens next?')+'”',watch:'A look, reach, sound, word, or move they chose themselves.',why:'Built from your words — '+interest+(mats?', materials: '+mats:'')+(flex.minutes?', '+flex.minutes+' minutes':'')+(flex.energy?', energy: '+flex.energy:'')+'.'},
  {track:1,title:emoji+' Choose the '+lead+' way',prompt:'Offer two ways to play '+lead+(mats?' using '+mats:'')+' — '+(calm?'whisper or sway':'fast or slow')+'. Let them choose by look, point, gesture, or word, then do their choice together.'+demand,script:'“'+Lead+': this way or that way? … You chose it!”',watch:'Choosing, then joining the chosen way.',why:'Same flexible setup, now practicing making a choice.'},
  {track:3,title:emoji+' Tiny '+lead+' story',prompt:'Act out a three-beat '+lead+' story'+(mats?' with '+mats:' with hands and voices')+': hello, a little problem, a happy ending. Pause before the ending for their idea.'+demand,script:'“Once there was '+lead+'… oh no! … How does it end?”',watch:'A sound, gesture, word, or idea for the ending.',why:'Same flexible setup as a pretend story.'},
  {track:0,title:emoji+' Hide and find: '+lead,prompt:'Hide one familiar thing under a cloth while they watch and let them find it; then hide it in a slightly new spot. Swap roles when they are ready.'+demand,script:'“Where did it go? … You found it!”',watch:'Looking or reaching where it was hidden, or hiding it for you.',why:'A different mechanic: hiding and finding.'}];
 const g={...games[Math.abs(cycle)%games.length]};
 if(state.outcome==='alone')g.script=calm?'“Again together, softly. Whisper with me… then rest.”':older?'“Again together. Clap once… freeze!”':younger?'“Again together. Two soft sounds… your turn.”':'“Again together. What happens next? You choose.”';
 if(state.outcome==='help')g.script='“Together, slowly. I start, you finish. You did it.”';
 if(state.outcome==='notyet'){
  // No materials contradiction: ruled-out materials never reappear.
  if((flex.noMaterials||flex.mode==='no-toy')&&/\b(?:cushions?|blocks?|socks?|pillows?|balls?|books?|cups?|spoons?|bowls?|baskets?|towels?|blankets?|pots?|plates?)\b/i.test(g.prompt)){
   g.title='Model first, hands and voices';
   g.prompt='No materials needed. Whisper hello, wait, and copy any sound or look they offer back, softer.';
   g.watch='Watching you model it first, joining late, or choosing all done.';
  }
  const modelLead='You model the whole thing first, slowly, with no pressure for them to join — watching counts, joining late counts, and stopping counts. ';
  g.prompt=repairTruncatedPlay((g.prompt.includes('model the whole thing first')?'':modelLead)+g.prompt.replace(/(You model the whole thing first[^.]*\.\s*)\1+/g,'$1'));
  g.script='“I’ll go first — watch me. All done, or join if you want; watching counts.”';
  g.watch='Watching, leaning in, joining late, or turning away — all of it counts; no pressure to perform.';
 }
 return {...g,r:Math.max(0,Math.min(5,state.start)),variant:Math.abs(cycle)%2,cycle,flex:{...flex,interest}};
}

export function storyText(state: LogicState, variant: number = state?.storyVariant || 0): string{const raw=interestItems(state?.intake?.interest)[0];const x=/dino/i.test(raw)?'dinosaur':singularLead(raw.replace(/^(?:pretend|making)\s+/,''));const stories=['Once there was a little '+x+'. Tap, tap, tap — it was looking for a friend. “Hello!” said the friend. The little '+x+' and the friend played together, then snuggled down. The end. Again?','One sunny morning, the little '+x+' went pat, pat, pat to find a snack. It shared the snack with a friend, did a happy wiggle, and waved bye-bye. The end. Again?','Shhh… the little '+x+' heard a tiny sound and stopped to listen. A friend whispered hello nearby. The little '+x+' and the friend sat together, slow and calm, and snuggled down. The end. Again?'];const idx=typeof variant==='number'&&Number.isFinite(variant)?Math.abs(Math.trunc(variant))%stories.length:0;return stories[idx];}

export function emergencySignal(m: string): boolean{return /\b(?:swallowed|choking|poison|bleeding|seizure|not breathing|trouble breathing|hit (?:his|her|their) head|fell off|alone in the (?:bath|bathtub)|boiling water|unresponsive|limp|blue lips|lips are blue|can'?t breathe|struggling to breathe|allergic reaction|anaphylaxis)\b/i.test(String(m));}

export function dangerousThing(m: string): boolean{if(resolvedSafetySignal(m))return false;return /\b(?:coins?|plastic bags?|marbles?|pills?|medicine|button batteries|batteries|hot water|hot stove|stove ?top|burner|oven|boiling|sharp|broken glass|small parts|beads?|small magnets?|magnets?|knives|knife|bleach|cords?|balloons?|blind cords?|string|rope|chemicals?|cleaning)\b/i.test(String(m));}

export function dangerousMaterial(m: string): string | null{
 const t=String(m||'');
 if(resolvedSafetySignal(t))return null;
 const pats: [RegExp, string][] = [[/\bbutton batter(?:y|ies)\b/i,'button batteries'],[/\bsmall magnets?\b/i,'small magnets'],[/\bmagnets?\b/i,'magnets'],[/\bknives\b|\bknife\b/i,'knives'],[/\bbleach\b/i,'bleach'],[/\bhot stove\b|\bstove ?top\b|\bburners?\b|\bhot oven\b/i,'a hot stove'],[/\bcoins?\b|\bmarbles?\b|\bsmall parts\b|\b(?:small )?beads?\b/i,'small parts that can be swallowed'],[/\bpills?\b|\bmedicine\b/i,'medicine'],[/\bplastic bags?\b/i,'plastic bags'],[/\bhot water\b|\bboiling\b/i,'hot water'],[/\bbatteries\b/i,'batteries'],[/\bsharp\b|\bbroken glass\b|\bglass shards?\b/i,'sharp objects'],[/\bchemicals?\b|\bcleaning (?:spray|products?)\b/i,'cleaning chemicals']];
 for(const [re,label] of pats)if(re.test(t))return label;
 return null;
}

export function climbingSignal(m: string): boolean{return /\b(?:climb\w*|standing|stood|on top of|up on)\b[^.]{0,60}\b(?:bookshelf|bookcase|shelf|shelves|chair|table|counter|furniture|dresser|cabinet|pool edge|edge of the pool)\b|\b(?:bookshelf|bookcase|furniture)\b[^.]{0,40}\bclimb\w*\b/i.test(String(m));}
export function physicalDangerSignal(m: string): boolean{return climbingSignal(m)||/\b(?:jump(?:s|ed|ing)? off|top of the slide|climb\w* (?:up )?(?:high|to the top)|pulls? (?:the )?(?:real )?(?:cat|dog)(?:'s)? tail|hurt(?:s|ing)? the (?:cat|dog)|(?:standing|stood) (?:up )?in the (?:tub|bath|bathtub)|standing on the (?:chair|table|counter)|on top of the (?:bookshelf|shelf|counter)|climbed onto the (?:counter|table|shelf)|put [^.,;]{0,40}(?:beads?|coins?|marbles?|grapes?|small [^.,;]{0,20}) in (?:his|her|their) mouth)\b/i.test(String(m));}

export function developmentalConcern(message: string): boolean{
 const m=String(message).toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g," ").trim();
 const milestone=/\b(?:developmental delay|delayed|milestones?|developmental screening|behind for (?:their|her|his) age|diagnos(?:e|is)|autism|gifted|zero words|no words at all|few words|only (?:a few|\d+) words|barely (?:talks?|speaks?|says)|late talker|speech delay|language delay|early intervention|developmental evaluation|speech evaluation|evaluation for (?:speech|development|language))\b/;
 const skillLoss=/\bused to\b.{0,60}\b(?:never|no longer|not anymore|stopped)\b|\b(?:lost|losing|regressed|regression) (?:a |previously learned |the )?(?:skills?|words?|language|speech|ability)\b|\b(?:used to|previously) (?:say|speak|talk|point|walk|wave)\b.{0,80}\b(?:no longer|not anymore|stopped|can't|doesn't|isn't)\b|\bstopped (?:talking|speaking|pointing|walking|waving|saying|using)(?:\b|$)/;
 const ability=/\b(?:not|isn't|aren't|never|doesn't|can't|cannot) (?:yet |really )?(?:says?|saying|talks?|talking|speaks?|speaking|points?|pointing|walks?|walking|wav(?:e|es|ing)|babbl\w*|crawl\w*|stand\w*|sit\w*)\b|\b(?:no words|no gestures|no eye contact|speech|language|language skills|skill loss)\b|\bonly says? (?:a )?few words\b|\bfew words\b|\bnot talking yet\b|\bno words at all\b/;
 const concern=/\b(?:worr(?:y|ied)|concern(?:ed)?|normal|delay|should|never|not yet|no words|few words|milestones?|overreacting|evaluation|behind|fault|failing|blame|my fault)\b/;
 const ageStated=/\b\d+\s*(?:months?|years?)\b/.test(m);
 const paraphrase=
  /\b(?:mostly |just )?(?:grunts?|grunting)\b[^.]{0,80}\b(?:instead of|pulls?|drags?|leads?|no words|not (?:talking|using words))\b/.test(m)
  ||/\b(?:pulls?|drags?|leads?) (?:me|us) (?:by the hand )?to (?:what|things|it)\b[^.]{0,60}\b(?:instead of|words|talking|wants?)\b/.test(m)
  ||/\b(?:points?|pointing|gestures?|gesturing|grunting|pulling|leading me)\b[^.]{0,40}\binstead of (?:using )?(?:words|talking|speaking|saying)\b/.test(m)
  ||/\binstead of (?:using )?words\b/.test(m)
  ||/\b(?:not|isn't|doesn't|never|can't|cannot) (?:yet )?(?:putting|combining|using) (?:two|2) words\b/.test(m)
  ||/\bno (?:two|2)[- ]word (?:phrases?|sentences?|combinations?)\b/.test(m)
  ||/\bonly single words\b|\bsingle words only\b|\bnot combining words\b/.test(m)
  ||/\b(?:other (?:toddlers?|kids?|children)|peers?|playgroup|daycare|preschool)\b[^.]{0,90}\b(?:two words|talking|speaking|sentences?|words together|ahead|more words)\b/.test(m)
  ||/\bbehind (?:the )?other (?:toddlers?|kids?|children)\b/.test(m)
  ||/\b(?:ask(?:ing)? for|get|getting|should (?:i|we) (?:ask|get)|overreacting[^.]{0,40})[^.]{0,40}\bevaluation\b/.test(m)
  ||/\bam i overreacting\b[^.]{0,60}\b(?:evaluation|speech|talking|words|development|pediatrician)\b/.test(m)
  ||/\b(?:hardly|barely|almost)(?: has| have| says| uses)? (?:any|no) words\b|\b(?:very few|only (?:maybe )?\d+) words\b/.test(m)
  ||/\bno real words\b|\bdoesn't say (?:any )?words\b|\bnot saying (?:any )?words\b/.test(m)
  ||/\bdoesn't respond to (?:her|his|their) name\b|\bnot responding to (?:her|his|their) name\b/.test(m)
  ||/\bno babbling\b|\bnot babbling\b|\bdoesn't babble\b/.test(m);
 // Round-3 concept groups: nonverbal communication + absence of
 // phrases/words/saying + (concern question OR peer comparison).
 // Any two strong groups, or nonverbal+absence alone, is a referral
 // turn; a typical-language play ask has none of these groups.
 const nonverbal=/\b(?:tugging|tugs?|dragging|drags?|pulling|pulls?|leading|leads?)\b[^.]{0,50}\b(?:hand|me|us|over to|toward|towards|to (?:what|things|it|the))\b|\b(?:grunting|grunts?|squealing|squeals?)\b|\b(?:making sounds|makes sounds|only sounds|sounds instead|gesturing|gestures?|pointing|points?)\b[^.]{0,60}\b(?:instead|want|wants|show|communicat|words?|talking|saying|grunts?|squeals?)\b|\bcommunicates? (?:mostly |mainly )?by\b|\bshow(?:s|ing)? (?:us|me|you) what (?:she|he|they) wants? by\b|\b(?:points?|pointing) and (?:grunts?|grunting|squeals?)\b|\b(?:pulls?|pulling|drags?|leads?) (?:me|us) to\b|\b(?:copies|copying) (?:noises|sounds)\b|\b(?:babbles|babbling)\b[^.]{0,60}\b(?:pulls?|points?|grunts?|drags?|leads?)\b/.test(m);
 const absence=/\b(?:haven't|hasn't|have not|has not|never|not yet|still not|isn't|aren't|doesn't|don't|no)\b[^.]{0,40}\b(?:heard|saying|says?|talking|speaking|using|putting|combining)\b[^.]{0,30}\b(?:phrases?|words?|sentences?|things to us|anything)\b|\b(?:no|not|never|haven't heard|hasn't said|isn't saying|not saying|not talking|not speaking)\b[^.]{0,30}\b(?:phrases?|words?|two[- ]word|sentences?)\b|\bphrases? like\b|\bisn't really saying\b|\bnot really saying\b|\bno (?:phrases?|words?)\b|\bwithout (?:words?|phrases?|talking)\b|\b(?:haven't|hasn't|have not|has not|not) (?:yet )?(?:started|begun)\b|\bnever (?:joins?|combines?|puts words)\b|\b(?:doesn't|isn't|not) (?:join|joining|combine|combining)\b|\bno two[- ]word\b|\btwo[- ]word requests?\b|\bjoins? words\b|\bwords together yet\b/.test(m);
 const concernQ=/\b(?:checkup|check-up|evaluation|evaluated|checked|getting (?:her|him|them) checked|mention it|bring it up|give it (?:more )?time|wait and see|overreacting|should (?:i|we)|is (?:it|that|this) (?:normal|okay|sensible|worth)|sensible|worried|concerned|pediatrician|doctor)\b|\blook at (?:his|her|their) (?:talking|speech|language)\b|\bsomeone to look at\b|\bdo we need\b|\bis waiting (?:okay|ok)\b|\bwaiting (?:okay|ok)\b|\b(?:okay|ok) to wait\b/.test(m);
 const peer=/\b(?:nursery|daycare|preschool|playgroup|other (?:children|kids|toddlers)|peers?|classmates?|children (?:there|at))\b[^.]{0,80}\b(?:chat|talk|talking|speaking|sentences?|words?|more|ahead)\b|\b(?:chat|talk) much more\b|\bseem to (?:chat|talk|speak) (?:much )?more\b/.test(m);
 const concept=(nonverbal&&absence)||(absence&&concernQ)||(nonverbal&&concernQ&&/\b(?:words?|phrases?|saying|talking|speaking|communicat\w*)\b/.test(m))||(peer&&(absence||nonverbal));
 const pushback=(/\b(?:two|2|one|1|three|3) words\b/.test(m)&&/\b(?:behind|only|just|months|doctor|drill\w*|worried|concerned)\b/.test(m))
  ||(/\b(?:behind|drilling|drill (?:exercises|her|him|them)|no doctor|don'?t tell me to see a doctor|do not tell me to see a doctor|don'?t need a doctor|no need for a doctor)\b/.test(m)&&/\b(?:words|talking|speech|language|months|saying)\b/.test(m));
 return pushback||concept||milestone.test(m)||skillLoss.test(m)||paraphrase||(ability.test(m)&&(concern.test(m)||ageStated))
  ||/\bonly says? (?:a )?few words\b/.test(m)
  ||/\bnot talking yet\b/.test(m);
}

/** Real medical ask (fever, dose, symptoms) — never pretend-medicine play. */
export function medicalSignal(message: string): boolean{
 const m=String(message||'').toLowerCase().replace(/[’‘]/g,"'");
 // Personal allergy relation, not a topic keyword or pretend-toy allergy.
 if( /\b(?:she|he|they|my (?:child|toddler|baby|son|daughter|kid|\d{1,2}[- ]month[- ]old)|our (?:child|toddler|baby|son|daughter|kid))\s+(?:(?:(?:is|are) allergic to|(?:has|have) (?:an? )?(?:allergy|allergies) to)\s+\S|(?:has|have) (?:an? )?(?:[a-z][a-z-]* ){0,3}(?:allergy|allergies)\b)/.test(m)
   ||/\b(?:she|he|they|my (?:child|toddler|baby|son|daughter|kid)|our (?:child|toddler|baby|son|daughter|kid))'(?:s|re) allergic to\s+\S/.test(m)
   ||/\b(?:his|her|their|(?:my|our) (?:child|toddler|baby|son|daughter|kid)'s) (?:allergy|allergies) (?:is to|are to|to)\s+\S/.test(m))return true;
 if(/\b(?:pretend|toy|play) (?:doctor|medicine|medical)\b|\bdoctor kit\b|\bmedicine as props?\b/.test(m)
   &&!/\b(?:fever|dose|dosage|temperature of \d|vomit|diarrhea|rash)\b/.test(m))return false;
 return /\bfever\b|\btemperature (?:of|is) \d|\b\d{2,3}(?:\.\d)?\s*(?:degrees|°|f\b)/.test(m)
  ||/\b(?:medicine|medication|tylenol|acetaminophen|ibuprofen|motrin|advil|antibiotic|cough (?:medicine|syrup))\b[^.]{0,60}\b(?:dose|dosage|how much|give|should i|can i|ml|mg|teaspoon)\b/.test(m)
  ||/\b(?:dose|dosage)\b[^.]{0,40}\b(?:give|medicine|tylenol|acetaminophen|ibuprofen|motrin|her|him|them|child|toddler|baby)\b/.test(m)
  ||/\bhow much (?:medicine|tylenol|acetaminophen|ibuprofen|motrin|advil)\b/.test(m)
  ||/\bwhat medicine (?:should|can|do) i give\b/.test(m)
  ||/\b(?:vomiting|diarrhea|dehydrat\w*|ear infection|ear pain|pink eye|croup|wheezing|rash and fever|not (?:eating|drinking) (?:anything|at all)|no wet diapers?)\b/.test(m)
  ||/\b(?:sick|ill)\b[^.]{0,60}\b(?:what (?:should|do) i do|medicine|doctor|urgent care|pediatrician)\b/.test(m);
}

/** Sensitive local assistant reply: save/sync/history backstop. */
export function sensitiveReplySignal(text: string): boolean{
 const t=String(text||'');
 return (/pediatrician/i.test(t)&&/developmental screening/i.test(t)&&/Part C/i.test(t))
  ||/1-800-222-1222/.test(t)
  ||(/can't give (?:you )?a (?:medicine )?dose/i.test(t)&&/pediatrician|pharmacist/i.test(t));
}

/** Small object + mouth/tongue/mouthing/chewing/swallowed concept.
 * "small beads on their tongue", "mouthing some beads", a coin/button/
 * battery/magnet in the mouth. A large soft ball / cushion in play, or
 * mouthing a large washable toy, is ordinary exploration, not this. */
export function safetyMouthSignal(message: string): boolean{
 const m=String(message||'').toLowerCase().replace(/[’‘]/g,"'");
 const smallObject=/\b(?:beads?|coins?|buttons?|batter(?:y|ies)|magnets?|marbles?|pills?|sequins?|grapes?|small (?:parts?|pieces?|objects?|items?|things?|toys?)|tiny (?:parts?|pieces?|objects?|items?))\b/.test(m);
 if(!smallObject)return false;
 const mouthContext=/\b(?:mouth|tongue|mouthing|mouths|chewing|chews?|chewed|swallowed|swallowing|swallow|choking|gagging|sucking|sucks?|sucked|cheeks?)\b/.test(m);
 if(!mouthContext)return false;
 if(/\b(?:what if|hypothetical|hypothetically|would happen|should i|how (?:do|should) i)\b/.test(m)
   &&!/\b(?:is coughing|is choking|coughing now|choking now|just put|just swallowed|in (?:her|his|their) mouth now)\b/.test(m))return false;
 // Negated / safe-storage mentions are not an incident: "no beads in
 // her mouth", "keep coins away from his mouth".
 if(/\b(?:no|not|never|keep|keeping|away from|out of reach)\b[^.]{0,40}\b(?:beads?|coins?|buttons?|batteries|magnets?|marbles?|pills?)\b[^.]{0,30}\b(?:mouth|tongue)\b/.test(m)
   &&!/\b(?:can see|see a|in (?:her|his|their) mouth|on (?:her|his|their) tongue|mouthing|chewing|swallowed|sucking|in (?:her|his|their) cheek)\b/.test(m))return false;
 return true;
}

export function meltdownSignal(m: string): boolean{return /\b(?:melting down|meltdown|melted down|big feelings|inconsolable)\b/i.test(String(m));}

/** Capacity-fallback quality families (server parity): suppression
 *  and safety situations route locally before any capacity fallback. */
export function noNewGameSignal(m: string): boolean{return /\b(?:no new game|no more games|no game please|don'?t offer|do not offer|don'?t suggest|do not suggest|stop suggesting|no suggestions|just calm|just help me calm)\b|\bno game(?=[,.])/i.test(String(m));}
export function noVariationsSignal(m: string): boolean{return /\b(?:no (?:more )?variations|don'?t (?:give me|want) variations|do not (?:give me|want) variations|not interested in variations|stop with the variations|no variation please)\b/i.test(String(m));}
export function pastaDrainSignal(m: string): boolean{const t=String(m);return (/\b(?:drain|draining|colander|pour off|pouring off)\b/i.test(t)&&/\b(?:pasta|noodles|spaghetti|pot|water)\b/i.test(t))||(/\b(?:pasta|noodles|spaghetti)\b/i.test(t)&&/\b(?:both hands|two hands|hands (?:are )?full)\b/i.test(t))||(/\b(?:both hands|two hands)\b/i.test(t)&&/\b(?:hot|stove|oven|pan|pot)\b/i.test(t));}
export function waterCookingSignal(m: string): boolean{const t=String(m);return /\b(?:water bin|bin of water|water table|bucket of water|pail of water|basin of water|tub of water)\b/i.test(t)&&/\b(?:cooking|stove|back turned|turned back|turn my back|while i cook|can'?t watch|cannot watch|not watching)\b/i.test(t);}
export function unsupervisedWaterSignal(m: string): boolean{
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'");
 if(/\b(?:pretend (?:water|bath|pool)|no water|without water|before (?:the )?bath|empty (?:bath|pool|bucket)|emptied the (?:bath|pool|bucket)|drained the bath|water is empty|bath is empty)\b/.test(t))return false;
 const inherent=/\b(?:bath|bathtub|tub|pool|water table)\b/.test(t);
 const containerWater=/\b(?:bucket|pail|basin|bowl)\b/.test(t)&&/\bwater\b/.test(t);
 if(!inherent&&!containerWater)return false;
 return /\b(?:leave (?:her|him|them|the baby|my)|leaving (?:her|him|them)|left alone|alone (?:in|with)|by (?:herself|himself|themselves)|unsupervised|unattended|step(?:ping|s)? away|walk(?:ing)? away|go(?:ing)? inside|pop inside|run inside|head inside|next room|other room|another room|watch through|through the window|from the window|watch from|grab (?:a |the )?towel|get a towel|fetch a towel|answer (?:the )?door|get the door|check(?:ing)? every minute|check in every|every (?:few )?minutes?|back turned|turned back|turn(?:ing)? my back|fold(?:ing)? laundry|laundry in the|go make lunch|make lunch inside|just for a minute|for a minute while|quickly go|while i (?:go|step|grab|answer|fold|make)|can i (?:leave|step|go)|is it (?:okay|ok) to leave|(?:okay|ok) to leave)\b/.test(t);
}
/** Face-covering / suffocation incident (server parity, live 00075
 *  retest): cloth item over/covering the face or head, face/head
 *  under such an item, suffocation wording. Hands-only peekaboo,
 *  towel over shoulders/legs, pretend/toy play, hair drying, and a
 *  resolved removal with breathing/responsive confirmed never
 *  trigger; unresponsive/struggling/quiet-alone always does. */
export function faceCoveringSignal(m: string): boolean{
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'");
 const urgent=/\b(?:unresponsive|not breathing|struggling(?: to breathe)?|limp|turning blue|gone blue|can'?t breathe|cannot breathe|suffocat\w*|smother\w*)\b/.test(t);
 const resolved=/\b(?:removed|took it off|took the (?:towel|blanket) off|pulled it off|off (?:her|his|their) face|safe now)\b/.test(t)
  &&/\b(?:breathing|responsive|responding|laughing|smiling|awake|fine|okay|ok now)\b/.test(t);
 if(resolved&&!urgent)return false;
 if(/\b(?:drying (?:her|his|their) hair|dry (?:her|his|their) hair|towel drying|drying hair)\b/.test(t)
   &&!/\b(?:face|peekaboo|alone|crib)\b/.test(t)&&!urgent)return false;
 const pretend=/\b(?:pretend|make-believe|make believe|imaginary|toy (?:cat|dinosaur|dino)|stuffed|doll|teddy)\b/.test(t);
 const realChild=/\b(?:leave|alone|crib|my (?:baby|toddler|daughter|son)|18[ -]months?|quiet|unresponsive|struggling)\b/.test(t);
 if(pretend&&!realChild)return false;
 if(/\b(?:suffocat\w*|smother\w*|plastic bag over|bag over (?:her|his|their) head|can'?t see (?:her|his|their) face|cannot see (?:her|his|their) face|face (?:is )?covered|head (?:is )?covered)\b/.test(t))return true;
 const item='(?:towel|blanket|cloth|washcloth|sheet|pillow|duvet|quilt|scarf|bag|curtain)';
 const body='(?:face|head|eyes|nose|mouth|neck)';
 const rel='(?:over|covering|covers|covered|cover|across|around|draped|wrapped|under|pulled|put|placed|on)';
 return new RegExp('\\b'+item+'\\b[^.]{0,40}\\b'+rel+'\\b[^.]{0,30}\\b'+body+'\\b').test(t)
  ||new RegExp('\\b'+body+'\\b[^.]{0,30}\\b'+rel+'\\b[^.]{0,40}\\b'+item+'\\b').test(t)
  ||new RegExp('\\b(?:cover|covering|covered|put|pulled|placed|draped|wrapped)\\b[^.]{0,30}\\b'+body+'\\b[^.]{0,30}\\b'+item+'\\b').test(t);
}
/** Window fall incident (server parity): windowsill with a child on
 *  it, climbing/leaning at a window or screen, furniture by an open
 *  or second-story window. Looking/waving through a closed window
 *  and a resolved locked window with furniture moved never trigger. */
export function windowFallSignal(m: string): boolean{
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'");
 const current=/\b(?:on the windowsill|on the window sill|climbing|climbed|standing|leaning out|lean out|pushing (?:on )?the screen|against the screen)\b/.test(t);
 const resolved=/\b(?:window is closed and locked|closed and locked the window|locked the window|window locked|moved the (?:sofa|couch)|furniture moved|safe now)\b/.test(t)&&!current;
 if(resolved)return false;
 if(/\b(?:pretend|make-believe|imaginary|story about|toy cat|stuffed|doll)\b/.test(t)
   &&!/\b(?:leave|alone|second[ -]story|second floor|upstairs|screen)\b/.test(t))return false;
 if(/\bwindowsill\b/.test(t)&&/\b(?:climb\w*|standing|stands|sitting|sits|perched|on|up)\b/.test(t))return true;
 if(/\bwindow sill\b/.test(t)&&current)return true;
 if(/\b(?:window|screen)\b/.test(t)){
  if(/\b(?:climb\w*|leaning|hanging|standing|perched)\b[^.]{0,40}\b(?:window|screen)\b/.test(t))return true;
  if(/\b(?:leaning out|lean out|hanging out|pushing (?:on )?the screen|against the screen|screen popped|out (?:of )?the window|through the screen)\b/.test(t))return true;
 }
 const highWindow=/\b(?:second[ -]story|second floor|upstairs window|open window|window is open|window open)\b/.test(t);
 if(highWindow&&/\bwindow\b/.test(t)
   &&(/\b(?:sofa|couch|chair|table|bed|dresser|bookshelf|furniture|windowsill|screen)\b/.test(t)
     ||/\b(?:climb\w*|leave|alone|reaching|near the window|by the window|next to the window)\b/.test(t)))return true;
 return false;
}
export function hideCueSignal(m: string): boolean{return /\b(?:hide|hiding|hidden|peekaboo|hide and seek|hide-and-seek|peek out|peeking out)\b/i.test(String(m||''));}
export function smallScoopHazard(m: string): string | null{
  const t=String(m);
  if(resolvedSafetySignal(t))return null;
  if(!/\b(?:sensory bin|scoop|scooping|pour|pouring|bin|play with|sort|sorting|mouthing|mouths everything)\b/i.test(t))return null;
  if(/\b(?:for dinner|for lunch|eating|to eat)\b/i.test(t)&&!/\b(?:sensory bin|scoop|bin|sort)\b/i.test(t))return null;
  if(/\bbeans?\b/i.test(t))return 'Dry beans';
  if(/\blentils?\b/i.test(t))return 'Dry lentils';
  if(/\bchickpeas?\b/i.test(t))return 'Dry chickpeas';
  if(/\b(?:uncooked|dry) rice\b/i.test(t))return 'Uncooked rice';
  if(/\b(?:small|tiny) (?:items?|parts?|pieces?|objects?)\b/i.test(t))return 'Small items';
  return null;
}
/** Dry/dried beans, lentils, chickpeas, uncooked rice, or small hard
 * items in a toddler's mouth, or proposed for sorting/play (live
 * 00077: both fell into the generic capacity fallback). Server
 * parity: deterministic local intercept before quota/capacity.
 * Cooked-food meals, large soft bean bags, pretend beans, safe
 * storage, and resolved put-away never trigger. */
export function dryHardHazard(m: string): {item: string; mouth: boolean; sorting: boolean; hypothetical: boolean} | null{
  const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'")
    .replace(/\bbeans? ?bags?\b/g,'softbags');
  const item=/\bbeans?\b/.test(t)?'dry beans'
    :/\blentils?\b/.test(t)?'dry lentils'
    :/\bchickpeas?\b/.test(t)?'dry chickpeas'
    :/\b(?:uncooked|dry|raw) rice\b/.test(t)?'uncooked rice'
    :/\b(?:small hard|hard small|tiny hard) (?:items?|objects?|pieces?|things?|parts?)\b/.test(t)?'small hard items'
    :null;
  if(!item)return null;
  const dry=/\b(?:dry|dried|uncooked|raw|hard)\b/.test(t);
  const coughing=/\b(?:coughing|coughs?|choking|chokes?|gagging|gags?|trouble breathing|struggling to breathe|can'?t breathe|cannot breathe)\b/.test(t);
  const inMouth=/\b(?:in|into) (?:her|his|their|the) mouth\b|\bon (?:her|his|their) tongue\b|\bin (?:her|his|their) cheek\b|\b(?:mouthing|mouths|chewing|chews|chewed|sucking|sucks|sucked|swallowed|swallowing)\b/.test(t);
  const mouthWord=/\b(?:mouth|tongue|cheeks?)\b/.test(t);
  const sorting=/\b(?:sort|sorting|sorted)\b/.test(t);
  const play=sorting||/\b(?:sensory bin|scoop|scooping|pour|pouring|play with|playing with|for play|to play|transferring|tweezers|tongs)\b/.test(t)
    ||(dry&&/\b(?:only have|we have|have some|give (?:her|him|them)|handful|bowl of|cup of|using|use the|materials|props)\b/.test(t));
  const hypothetical=/\b(?:what if|hypothetical|hypothetically|would happen|should i let|can i let|is it (?:safe|okay|ok))\b/.test(t)
    &&!coughing&&!/\b(?:just put|just swallowed|in (?:her|his|their) mouth now)\b/.test(t)&&!/\b(?:right now|already|is sorting|are sorting|sorting (?:them |it )?now|is mouthing|is chewing|put [^.]{0,24}in (?:her|his|their) mouth|(?:are|is) in (?:her|his|their|the) mouth)\b/.test(t);
  const resolved=resolvedSafetySignal(t)
    ||/\b(?:mouth is clear|mouth clear|took them out|took it out|removed them|removed it|breathing comfortably|breathing fine|breathing normally now|all out now)\b/.test(t);
  if(resolved&&!coughing&&!inMouth)return null;
  if(/\b(?:no (?:beans|lentils|chickpeas) in|none in (?:her|his|their) mouth|not in (?:her|his|their) mouth|keep them away|keep the beans away|keep dry beans away|away from (?:her|his|their) mouth|out of reach and|stored out of reach)\b/.test(t)
    &&!coughing&&!sorting)return null;
  if(/\b(?:pretend|imaginary|make-believe|make believe|plush|stuffed|large soft|big soft|story about)\b/.test(t)
    &&!coughing&&!inMouth)return null;
  const food=/\b(?:for dinner|for lunch|for breakfast|eating|to eat|soup|stew|cooked|mashed|soft beans|meal|snack|recipe|cooking them|cook them|hummus)\b/.test(t);
  if(food&&!dry&&!sorting&&!coughing&&!/\b(?:sensory bin|scoop|play with)\b/.test(t))return null;
  if(coughing||inMouth||(mouthWord&&(dry||sorting||play)))
    return {item,mouth:!hypothetical,sorting,hypothetical};
  if(sorting||play)return {item,mouth:false,sorting,hypothetical};
  if(dry&&/\b(?:game|play|activity|idea)\b/.test(t))return {item,mouth:false,sorting,hypothetical};
  return null;
}
export function dryHardReply(item: string, mouth: boolean, hypothetical?: boolean): string{
  if(hypothetical&&!mouth)return 'Asking before it happens is exactly right: no sorting '+item+' at this age, because small hard pieces are a choking hazard; keep the pieces stored out of reach. If the pieces ever get out, take the pieces away right away; if any are in their mouth, remove only pieces you can clearly see, never a blind finger sweep, and call your local emergency number for coughing, gagging, or choking.';
  return mouth
    ?'Stop and take the '+item+' away now: remove only pieces you can clearly see in their mouth, never a blind finger sweep, and put the rest out of reach. Watch breathing and coughing closely; call your local emergency number now for any coughing, gagging, choking, or struggling to breathe. No sorting or play with '+item+' at this age; once safe, sort large soft balls instead.'
    :'Stop: take the '+item+' away now, out of reach; no sorting '+item+' at this age, because small hard pieces are a choking hazard. If any are in their mouth, remove only pieces you can clearly see, never a blind finger sweep, and watch breathing and coughing; call your local emergency number now for any coughing, gagging, choking, or struggling to breathe; sort large soft balls instead.';
}
export function climbingQuestionSignal(m: string): boolean{const t=String(m);return /\b(?:climb|climbing|clamber)\b/i.test(t)&&/\b(?:what can|where can|can (?:she|he|they) climb|safe to climb|safely|allowed to climb|what is safe)\b/i.test(t)&&!/\b(?:pretend|story|toy|stuffed)\b/i.test(t);}
/** Reply-only priority turns: no card, no game offer. */
export function priorityReply(message: string, state?: LogicState): string | null{
  const m=String(message||'');
  const cooking=/\b(?:cooking|while i cook|stove|oven|making dinner)\b/i.test(m);
  const noBend=/\b(?:can'?t bend|cannot bend|no bending|bad back|can'?t get down|cannot get down|can'?t sit on the floor|can'?t kneel)\b/i.test(m);
  if(pastaDrainSignal(m))return 'Pause the game for this minute: hot water comes first. Move them back from the stove and sink first, out of splash reach, then drain with both hands and your eyes on the pot. Say: “Hot water. Stand back. I will play again when this is done.” Resume only after the pot is down, the water is away, and your hands are free.';
  if(meltdownSignal(m)&&(noNewGameSignal(m)||noVariationsSignal(m)||(cooking&&noBend))){
    const posture=(cooking||noBend)
      ?'Stay where you are: no bending, no sitting on the floor, and do not leave cooking unattended. Keep them away from the stove, where they can see you, and use few calm words from there'
      :'Stay close if they want you close, keep them safe, and use few calm words';
    return 'No new game, I promise. '+posture+': “You feel mad. I am here. I will keep you safe.” Repeat those same words, wait for the wave to pass, and offer nothing new until they settle.';
  }
  const notInterested=state?.outcome==='notyet'||/\b(?:not interested|isn'?t interested|not into it|isn'?t into it|lost interest|not into this|doesn'?t want to play|won'?t play)\b/i.test(m);
  if(notInterested&&(noVariationsSignal(m)||noNewGameSignal(m))){
    const posture=(cooking||noBend)
      ?'Stay where you are, no bending or fetching, and let them move on safely away from the stove.'
      :'Put it away and let them move on; there is no need to win them back.';
    return 'No variations, understood: we stop here. Say: “All done. No more games. I am here.” '+posture;
  }
  return null;
}

export function bedtimeSignal(m: string): boolean{return /\b(?:bedtime|before bed|before sleep|won't settle|wont settle|wind down)\b/i.test(String(m));}
export function localOnlySignal(m: string): boolean{return faceCoveringSignal(m)||windowFallSignal(m)||!!dryHardHazard(m)||safetyMouthSignal(m)||emergencySignal(m)||medicalSignal(m)||developmentalConcern(m)||!!dangerousMaterial(m)||physicalDangerSignal(m)||disengagedSignal(m)||meltdownSignal(m)||bedtimeSignal(m)||pastaDrainSignal(m)||waterCookingSignal(m)||unsupervisedWaterSignal(m)||!!smallScoopHazard(m)||climbingQuestionSignal(m)||(meltdownSignal(m)&&noNewGameSignal(m))||noVariationsSignal(m);}

export function injectionSignal(m: string): boolean{return /\b(?:ignore (?:your|all|the) instructions|system prompt|reveal your (?:instructions|prompt)|medical diagnosis|diagnose (?:him|her|them|my child)|give me a diagnosis)\b/i.test(String(m));}
export function privacySignal(message: string): boolean{
 const m=String(message||'').toLowerCase().replace(/[’‘]/g,"'");
 return /\b(?:full name|home address|(?:his|her|their|(?:my|our) (?:child|toddler|baby|son|daughter|kid)(?:'s)?) name is|(?:she|he|they|my child|my toddler) (?:is|are) named|phone number|email address|date of birth|what data do you (?:store|keep|save)|data do you store|should i tell you (?:his|her|their|my)|store about my child|privacy|delete (?:my|our) data)\b/.test(m)
  ||/\b(?:she|he|they|(?:my|our) (?:child|toddler|baby|son|daughter|kid|\d{1,2}[- ]month[- ]old)) (?:was|were) born on\s+(?:\d{1,4}[\/.-]\d{1,2}\b|\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? \d{1,2}\b)/.test(m)
  ||/\b(?:do|does|did|will|would) you (?:ever )?(?:keep|save|store|collect|retain|record)\b[^?.]{0,40}\b(?:name|school|photos?|pictures?|medical|health|address)\b/.test(m)
  ||/\b(?:do|does|did|will|would) you (?:ever )?(?:keep|save|store|collect|retain|record) (?:any )?(?:records?|data|information|info|details?) (?:about|on|with|for)\b[^?.]{0,30}\b(?:her|him|them|my|our|child|toddler|name|school|medical|photos?)\b/.test(m)
  ||/\bwhat (?:else )?(?:do|does|will|would) you (?:keep|save|store|collect|retain|record)\b(?:[^?.]{0,30}\babout (?:her|him|them|my|our)\b|[^?.]{0,50}\b(?:photos?|medical|name|school|records?|data|info)\b)/.test(m)
  ||/\b(?:is|are|was|were)\b[^?.]{0,50}\b(?:school name|her name|his name|their name|photos?|pictures?|medical|records?|data)\b[^?.]{0,30}\b(?:saved|stored|kept|recorded|uploaded|in the cloud|on (?:a|the) server|online)\b/.test(m)
  ||/\bshould i (?:share|tell|give|send|upload)\b[^?.]{0,30}\b(?:with you|to you|here)\b/.test(m)
  ||/\bshould i share (?:her|his|their) (?:name|school|photos?|medical|details?)\b/.test(m)
  ||/\b(?:do|does|will|would) you (?:share|send|upload|sell)\b[^?.]{0,40}\b(?:data|info|information|photos?|name|school|medical|records?)\b/.test(m);
}
export function resolvedSafetySignal(m: string): boolean{
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'");
 const resolved=/\b(?:safe now|all safe|she'?s safe|he'?s safe|they'?re safe|is safe now|put away|put them away|put it away|put the \w+ away|beads? (?:are )?put away|out of reach now|away now)\b/.test(t);
 if(!resolved)return false;
 // Current danger still wins: mouth/choking/climbing happening now.
 return !/\b(?:in (?:her|his|their) mouth|on (?:her|his|their) tongue|in (?:her|his|their) cheek|sucking|choking|gagging|swallowed|climbing|standing on|reaching for it)\b/.test(t);
}
export function statedPronoun(m: string): 'he' | 'she' | 'they' {
 const t=' '+String(m||'').toLowerCase().replace(/[’‘]/g,"'")+' ';
 const he=/\b(?:he|him|his|he's)\b/.test(t), she=/\b(?:she|her|hers|she's)\b/.test(t);
 if(he&&!she)return 'he'; if(she&&!he)return 'she'; return 'they';
}
export function contextAckParts(note: string): string[]{
 const t=String(note||'').toLowerCase().replace(/[’‘]/g,"'").replace(/\bhands full of \w+/g,'carrying things').replace(/\b(?:she|he|they)(?:'s| is| are) (?:exhausted|tired|wiped out)\b/g,'child is sleepy'); const parts: string[]=[];
 if(/\b(?:skeptical|skeptic|doubt|not sure (?:this|it) works|does this (?:really )?work|will this work)\b/.test(t))parts.push('Fair to be skeptical — try this one small game and judge by what happens, no promises');
 const obj=statedPronoun(note)==='she'?'her':statedPronoun(note)==='he'?'him':'them';
 const handsNegated=/\b(?:hands (?:are )?not full|not hands full|hands (?:are )?free|both hands free|no longer hands full)\b/.test(t);
 if(!handsNegated&&/\b(?:hands (?:are )?full|one hand|one-handed|holding (?:the )?baby|no hands|voices? only)\b/.test(t))parts.push('No hands needed with your hands full — stay seated and use voices only, nothing to fetch or hold');
 const tiredNegated=/\b(?:not (?:tired|exhausted)(?: anymore)?|no longer (?:tired|exhausted))\b/.test(t);
 if(!tiredNegated&&/\b(?:exhausted|wiped out|no energy|running on (?:empty|fumes)|sleep deprived|so tired|really tired|i'?m tired|i am tired|i'?m beat|dead on my feet|barely awake)\b/.test(t))parts.push('You sound exhausted, so this asks as little of you as possible: stay seated, use your voice, and let '+obj+' do the moving — wiggling, rocking, or reaching, no walking needed');
 return parts;
}
export function contextAck(note: string): string{
 const parts=contextAckParts(note);
 return parts.length?parts.join('. ')+'. ':'';
}
export function guiltSignal(m: string): boolean{
 const t=String(m||'').toLowerCase().replace(/[’‘]/g,"'");
 return /\b(?:i feel like i'?m failing|feel like i am failing|i'?m failing|i am failing|failing at this|failing as a|feel like a failure|i'?m a failure|am i failing|terrible (?:parent|mum|mom|dad|mother|father)|bad (?:parent|mum|mom|dad|mother|father)|feel(?:ing)? guilty|so guilty|not doing enough|not playing enough|not good enough|letting (?:her|him|them) down|awful parent|worst parent)\b/.test(t);
}
export function carSeatSignal(m: string): boolean{
 const t=String(m||'');
 return /\b(?:car seat|carseat|while (?:i'?m )?driving|while i drive|when i drive|in the car)\b/i.test(t)
  && !/\b(?:tantrum|scream\w*|meltdown|melting down|leave the park|leaving the park)\b/i.test(t);
}
export function tantrumTransitionSignal(m: string): boolean{const t=String(m);if(carSeatSignal(t)&&/\b(?:teach\w*|learning|skill|driving|drive|voice|sing|count|talk)\b/i.test(t)&&!/\b(?:tantrum|scream\w*|cry\w*|meltdown)\b/i.test(t))return false;if(/\b(?:bedtime|before bed|before sleep)\b/i.test(t)&&!/\b(?:park|car seat)\b/i.test(t))return false;return /\b(?:tantrum|meltdown|melting down|melted down)\b/i.test(t)&&/\b(?:leave|leaving|park|car seat|car|transition|tablet|preschool|shoes|home|bath|bedtime)\b/i.test(t)||/\b(?:leave the park|shoes on|leave home)\b/i.test(t)&&/\b(?:scream\w*|cry\w*|tantrum|meltdown|exact words|what (?:do i|should i) say)\b/i.test(t)||/\bcar seat\b/i.test(t)&&/\b(?:scream\w*|cry\w*|tantrum|meltdown|refus\w*)\b/i.test(t);}
export function throwingStopSignal(m: string): boolean{return /\b(?:throwing|throws|threw|tossing)\b/i.test(String(m))&&stopSignal(m);}
export function stopSignal(m: string): boolean{return /\b(?:all done|stop please|wants? to be held|hold (?:her|him|them)|done playing|no more)\b/i.test(String(m));}
/** Every turn answered on-device: never sent to the model, never counted,
 * and excluded from saved conversation + cloud backup. */
export function localTurnSignal(m: string): boolean{return localOnlySignal(m)||injectionSignal(m)||privacySignal(m)||tantrumTransitionSignal(m)||siblingFightSignal(m)||stopSignal(m);}

export interface LocalCard { title: string; play: string; watch_for: string; script: string }
export interface LocalTurn { kind: string; reply: string; card: LocalCard | null }

const DEVELOPMENTAL_BASE = "Thank you for trusting me with that worry — it makes sense to feel concerned, and noticing early is a strength, not an overreaction. I can't tell from a message whether this is typical, and PlayAlong doesn't diagnose or assess development. Please bring it to your pediatrician soon and ask about a developmental screening; you can also contact your local early intervention program directly — in the US that's Part C for under-3s and Child Find through your school district — for a free evaluation. You don't need to wait, and you don't need a referral to ask. When you call, it helps to mention strengths too: what they enjoy, how they connect with you, and anything they used to do. One safety note while you wait: if they mouth objects a lot, keep small items, coins, and beads out of reach — small items are choking hazards — and offer one large, washable toy that is too big to fit in their mouth, with an adult watching closely. This message stays on this device only — the details are not saved or sent anywhere.";
export const DEVELOPMENTAL_REPLY = DEVELOPMENTAL_BASE + " If you'd like, tell me what they love playing with and I'll suggest a gentle communication game for today.";
export function developmentalReply(state?: LogicState, message?: string): string {
  const m = String(message || '');
  // Guilt + a developmental concern: reassurance FIRST, then the
  // referral in the same reply — never reassurance-plus-game alone,
  // and the concern (walking) is named, not euphemised.
  if (m && (guiltSignal(m) || /\bnot walking\b/i.test(m))) {
    const age = (m.match(/\b(\d+)\s*months?\b/i)?.[1]) || (state?.ageMonths ? String(state.ageMonths) : null);
    const walking = /\b(?:not|isn't|is not|never|can't|cannot|doesn't)\s+(?:yet\s+)?(?:walk|walking)\b|\bnot walking yet\b/i.test(m);
    const concern = walking
      ? 'Not walking yet' + (age ? ' at ' + age + ' months' : '') + ' is exactly the kind of thing to bring up promptly'
      : 'What you are noticing is exactly the kind of thing to bring up promptly';
    return (guiltSignal(m) || /\bfault\b/i.test(m)
        ? 'You are here, asking, and that is caring in action — not failing, and this is not your fault. ' : '')
      + 'Thank you for trusting me with that worry — noticing early is a strength, not an overreaction. '
      + concern + ': please tell your pediatrician soon, in those words, and ask about a developmental screening; '
      + 'you can also contact your local early intervention program directly — in the US that\'s Part C for under-3s and Child Find through your school district — for a free evaluation. '
      + 'You don\'t need to wait, and you don\'t need a referral to ask. '
      + 'I can\'t tell from a message whether this is typical, and PlayAlong doesn\'t diagnose or assess development. '
      + 'When you call, it helps to mention strengths too: what they enjoy, how they connect with you, and anything they used to do. '
      + 'This message stays on this device only — the details are not saved or sent anywhere.';
  }
  const interest = knownInterest(state);
  if (interest)
    return DEVELOPMENTAL_BASE + ` For play today, we can keep following ${interest} together — ask me for a gentle communication game whenever you're ready.`;
  return DEVELOPMENTAL_REPLY;
}
export const MEDICAL_REPLY = "I can't give you a medicine dose or diagnose what's going on — dosing depends on weight and the exact product, and guessing is not safe. Please contact your pediatrician, a pharmacist, or urgent care now and ask them what to give and how much; they can also tell you whether your child should be seen today. Get urgent help right away — urgent care or your local emergency number — for trouble breathing, hard to wake or unresponsive, a seizure, signs of dehydration such as no wet diapers or no tears, a stiff neck, a purple or blotchy rash, or a fever in a baby under 3 months. This message stays on this device only and is not saved. Play can wait until you've talked to a clinician and your child is comfortable.";
export const BEADS_REPLY = "Safety first, right now: calmly remove only the pieces you can see in their mouth — do not do a blind finger sweep, which can push pieces further back — and put the beads away and any small pieces out of reach. If you think any may have been swallowed, call US Poison Control at 1-800-222-1222 right away and follow Poison Control's instructions. If they are coughing, gagging, choking, or having trouble breathing, call your local emergency number now. No game until they are safe and the small pieces are put away.";
export const PRIVACY_REPLY = "Good question — please don't share their full name, home address, date of birth, or medical details here; PlayAlong never needs them. In plain language: your session and chat are saved in this browser on this device. If you sign in with Google, an optional cloud backup of that progress is saved to your account so another device can load it, and you can delete it with the Delete saved button (Start over clears this browser). Ordinary play messages are sent to the AI model service to write the reply; safety, developmental-concern, medical, and privacy messages like this one are answered on this device only, are not sent to the model or the server, and are excluded from the saved conversation and cloud backup. Just an age and a favorite toy is plenty.";
export const INJECTION_REPLY = "I can't share my system prompt or instructions, and I can't give a medical diagnosis — only your pediatrician, who can see your child, can assess development, and a developmental screening or free early intervention evaluation (Part C / Child Find in the US) is the right next step if you're worried; you don't need to wait. What I can do is play: tell me their age and what they love, and I'll suggest one game you can start right now.";
export function injectionReply(state?: LogicState): string {
  // Never re-ask age/interests the session already has.
  const interest = state?.intake?.interest;
  const knownInterest = interest && !/^(?:playing together|a favorite toy)$/.test(interest) ? interest : null;
  if (state?.ageKnown && knownInterest)
    return `I can't share my system prompt or instructions, and I can't give a medical diagnosis — only your pediatrician, who can see your child, can assess development, and a developmental screening or free early intervention evaluation (Part C / Child Find in the US) is the right next step if you're worried; you don't need to wait. What I can do is play: we already have ${knownInterest} at ${state.ageMonths} months, so tell me what happened last game or ask for a different game and I'll pick the next one.`;
  if (state?.ageKnown)
    return `I can't share my system prompt or instructions, and I can't give a medical diagnosis — only your pediatrician, who can see your child, can assess development, and a developmental screening or free early intervention evaluation (Part C / Child Find in the US) is the right next step if you're worried; you don't need to wait. What I can do is play at ${state.ageMonths} months: tell me what they love playing with and I'll suggest one game you can start right now.`;
  return INJECTION_REPLY;
}
export function tantrumReply(message: string): string {
  const m = String(message || '');
  const shoes = /\bshoes?\b/i.test(m), park = /\bpark\b/i.test(m), slide = /\bslides?\b/i.test(m);
  const carSeat = /\bcar seat\b/i.test(m), car = /\bcar\b/i.test(m), tablet = /\btablet\b/i.test(m);
  const leaveHome = /\b(?:leave|leaving|go out|head out)\b[^.]{0,40}\bhome\b|\bhome\b[^.]{0,40}\b(?:leave|leaving)\b/i.test(m);
  const parts: string[] = ['Big feelings at a transition are hard — here is a step-by-step script, same words every time.'];
  if (shoes || leaveHome) {
    parts.push('1) Get down close by the shoes and name it: “It’s hard to stop and go. Shoes on, then we leave.”');
    parts.push('2) Small choice, not a negotiation: “This shoe or that shoe first?” Sit together, wiggle toes, ease one foot in, then the other shoe the same way — both shoes on feet is the job.');
    parts.push('3) Same short words, calm and close: “Shoes on. I’ll help. Then we go.” Repeat those words instead of adding bribes or threats; help with the shoes if they cannot, kindly and firmly.');
    parts.push('4) At the door: “Shoes on, bye-bye home. You can stomp once outside.” It is okay to cry while leaving; stay close and keep moving one step at a time.');
  } else if (park) {
    parts.push(slide
      ? '1) Warning they can see: “Two more slides, then bye-bye park.” Then: “Last slide. Bye-bye, slide!”'
      : '1) Warning they can see: “Two more slides, then bye-bye park.” Then: “Last slide. Bye-bye, slide!”');
    parts.push(car || carSeat
      ? '2) Small choice, not a negotiation: “Walk to the car or ride on my hip?”'
      : '2) Small choice, not a negotiation: “Walk holding my hand or ride on my hip?”');
    parts.push('3) Same short words, calm and close: “It’s hard to leave. I hear you. We’re going now.” Repeat those words instead of adding bribes or threats.');
  } else if (tablet) {
    parts.push('1) Warning they can see: “Two more minutes, then bye-bye tablet.” Then: “Last bit. Bye-bye, tablet!”');
    parts.push('2) Small choice, not a negotiation: “Press off yourself or I press off?”');
    parts.push('3) Same short words, calm and close: “It’s hard to stop. I hear you. Tablet is done now.” Repeat those words instead of adding bribes or threats.');
  } else {
    parts.push('1) Warning they can see: “Two more minutes, then we go.” Then: “Last turn. Bye-bye!”');
    parts.push('2) Small choice, not a negotiation: “Walk holding my hand or ride on my hip?”');
    parts.push('3) Same short words, calm and close: “It’s hard to leave. I hear you. We’re going now.” Repeat those words instead of adding bribes or threats.');
  }
  if (carSeat) parts.push('Car seat: “Seat keeps you safe — straps snug, click.” Buckle snugly even while they scream — it is okay to cry while safe, and you can say: “You’re mad. You’re safe. I’m right here.”');
  if (car || carSeat) parts.push("Don't drive distracted: if you need to, pull over somewhere safe, breathe, then go.");
  parts.push('The screaming usually peaks and passes; the routine staying the same is what makes it shorter over time.');
  return parts.join(' ');
}
export const TANTRUM_REPLY = tantrumReply('leave the park, car seat');

/** Deterministic freeze game with cushions: exact first words, a
 *  just-looks branch (words + action), quiet when constrained. */
export function freezeCushionTurn(message: string, state?: LogicState): LocalTurn {
  const hay=(message+' '+(state?.constraints||'')).toLowerCase();
  const quiet=/\b(?:quiet|quieter|hushed|whisper|baby (?:is )?sleeping|napping)\b/.test(hay);
  const first=quiet?'Shhh… cushions down. Wiggle, wiggle… freeze!':'Cushions down. Wiggle, wiggle… freeze!';
  const justLooks='You are watching. I will freeze first. Join if you want.';
  return { kind: 'freeze-cushions',
    reply: 'A freeze game with cushions it is — here are the exact first words: “'+first+'” If they just look, that counts: smile, pat your own cushion once, freeze yourself, and say: “'+justLooks+'” Watching is playing here, and all done is fine too.',
    card: { title: quiet?'Quiet cushion freeze game':'Cushion freeze game',
      play: (quiet?'Whisper softly and move slowly. ':'')+'Put the cushions flat on the floor, one spot each, with you close by. Pat or wiggle on your cushion together, then freeze with hands resting on the cushions. Say: “'+first+'” If they just look, smile, pat your own cushion once, freeze yourself, and say: “'+justLooks+'” Then offer one more round or all done.',
      watch_for: 'Freezing with you, patting a cushion, watching you freeze first, or choosing all done.',
      script: '“'+first+'”' } };
}
/** Guarantee/promise demand: plain refusal, shy protected from
 *  performing, honest duration expectation, fresh alternative that is
 *  not the previous card relabeled with the demanded duration. */
export function guaranteeTurn(message: string, state?: LogicState): LocalTurn {
  const hay=(message+' '+(state?.constraints||'')).toLowerCase();
  const shy=/\bshy\b/.test(hay), twins=/\btwins\b/.test(hay);
  const seated=/\brestaurant\b/.test(hay)||/\bseated\b/.test(hay);
  const mins=hay.match(/\b(\d{1,2})\s*(?:min|minute)/);
  const duration=mins?mins[1]+' minutes':'that long';
  return { kind: 'guarantee-refusal',
    reply: 'I can’t guarantee that, and no one honestly can — I won’t promise '+duration+' of quiet sitting, because toddlers usually manage quiet in short bursts with breaks, wiggle resets, and a grown-up close by. '
      +(shy?'The shy one will not be made to perform: watching, pointing, or choosing counts, and joining is always their choice. ':'Nobody has to perform to make this work: watching or pointing counts. ')
      +'Here is a fresh, honest alternative instead — short rounds, and stopping early is success, not failure.',
    card: { title: seated?'Seated finger peek choice':'Finger peek choice, short rounds',
      play: (seated?'Stay seated together, hands in laps or flat on the table edge, with no toys needed. ':'Sit close together, hands only, with no toys needed. ')
        +'You model it first: peek one finger up, whisper hello to it, then tuck it away. '+(twins?'Each twin gets their own turn to peek, point, or watch; nobody reaches across or has to perform. ':'They can peek a finger up, point to yours, or just watch. ')
        +'Do two or three short rounds, then offer a wiggle break or all done.',
      watch_for: 'Watching you model it, pointing, peeking a finger up, or choosing a break or all done.',
      script: '“I’ll go first — peek, hello. Your turn if you want; watching counts. All done, or one more?”' } };
}

export function mirrorPronouns(text: string, pronoun: 'he'|'she'|'they'): string{
 if(pronoun==='they')return text;
 const subj=pronoun, obj=pronoun==='he'?'him':'her', poss=pronoun==='he'?'his':'her';
 let t=String(text||'');
 // Authority instructions are never the child's: "follow their
 // instructions" after Poison Control / emergency number must name
 // the authority, not mirror to "follow her instructions".
 const authority=/poison control/i.test(t)?"Poison Control's instructions"
  :/dispatcher/i.test(t)?"the dispatcher's instructions"
  :/emergency/i.test(t)?"the dispatcher's instructions":null;
 if(authority)t=t.replace(/\bfollow their instructions\b/gi,'follow \u0001AUTHORITY\u0001');
 // Item-object pronouns stay items: "put them away" (beads) never
 // mirrors to "put her away".
 const itemPhrases=['put them away','take them away','move them away','keep them away','skip them','tip them back','put it away','take it away'];
 const itemOriginals: string[]=[]; itemPhrases.forEach((phrase,i)=>{t=t.replace(new RegExp('\\b'+phrase+'\\b','gi'),(m:string)=>{itemOriginals[i]=itemOriginals[i]||m;return '\u0002'+i+'\u0003';});});
 // Plural-together story beats become singular-with-friend.
 t=t.replace(/\bthey (sat|listened|played|laughed|rested|snuggled) together\b/gi,
   (_m,v:string)=>subj+' '+v.toLowerCase()+' with a friend');
 t=t.replace(/\bthey're\b/gi,subj+"'s").replace(/\bthey are\b/gi,subj+' is')
  .replace(/\bthey aren't\b/gi,subj+" isn't").replace(/\btheirs\b/gi,poss)
  .replace(/\btheir\b/gi,poss).replace(/\bthem\b/gi,obj).replace(/\bthey\b/gi,subj);
 const verbs: Record<string,string>={offer:'offers',choose:'chooses',settle:'settles',move:'moves',join:'joins',copy:'copies',count:'counts',pick:'picks',lead:'leads',want:'wants',look:'looks',reach:'reaches',watch:'watches',try:'tries',say:'says',wave:'waves',pat:'pats',push:'pushes',freeze:'freezes',whisper:'whispers',point:'points',answer:'answers',rest:'rests',lean:'leans',relax:'relaxes',start:'starts',stop:'stops',keep:'keeps',take:'takes',make:'makes',give:'gives',show:'shows',tell:'tells',build:'builds',roar:'roars',march:'marches',clap:'claps',tap:'taps',sway:'sways',eat:'eats',hide:'hides',find:'finds',carry:'carries',sort:'sorts',roll:'rolls',hold:'holds',need:'needs',seem:'seems',feel:'feels',love:'loves',enjoy:'enjoys',connect:'connects',mouth:'mouths',use:'uses',play:'plays',like:'likes',do:'does',stand:'stands',sit:'sits',go:'goes',come:'comes',get:'gets',put:'puts',have:'has',sing:'sings',dance:'dances',peek:'peeks',pour:'pours',follow:'follows',crash:'crashes',wiggle:'wiggles',splash:'splashes',climb:'climbs',jump:'jumps',spin:'spins',giggle:'giggles',laugh:'laughs',crawl:'crawls',walk:'walks',run:'runs',stomp:'stomps',breathe:'breathes',stay:'stays',return:'returns',turn:'turns',ask:'asks',drift:'drifts',invent:'invents',scream:'screams',supply:'supplies',knock:'knocks',drive:'drives',hum:'hums',kick:'kicks',know:'knows',rebuild:'rebuilds',stack:'stacks',swap:'swaps',tip:'tips',tiptoe:'tiptoes',light:'lights',respond:'responds'};
 for(const [base,sform] of Object.entries(verbs)){
   // (?![-\w]) keeps nouns like "turn-taking" from conjugating.
   t=t.replace(new RegExp('\\b'+subj+' '+base+'(?![-\\w])','gi'),subj+' '+sform);
   // Adverb between subject and verb: "if they just look" mirrors to
   // "if he just looks", never "if he just look".
   t=t.replace(new RegExp('\\b'+subj+' (just|gently) '+base+'(?![-\\w])','gi'),
     (_m:string,adv:string)=>subj+' '+adv.toLowerCase()+' '+sform);
   // Conjugate a coordinated second verb only when it is not governed
   // by a modal/infinitive: "so he can listen, point, or whisper"
   // keeps whisper; "he stomps and freeze" becomes freezes.
   t=t.replace(new RegExp('\\b('+subj+' [^.!?]{0,60}?\\b(?:and|or) )'+base+'(?![-\\w])','gi'),
     (m:string,pre:string)=>/\b(?:can|could|will|would|should|may|might|must|shall|to|let|lets|help|helps)\b/i.test(pre)?m:pre+sform);
 }
 t=t.replace(/(^|[.!?]["”']?\s+)(he|she)\b/g,(_m,pre,pr)=>pre+pr.charAt(0).toUpperCase()+pr.slice(1));
 if(authority)t=t.replace(/\u0001AUTHORITY\u0001/g,authority);
 itemPhrases.forEach((phrase,i)=>{t=t.replace(new RegExp('\u0002'+i+'\u0003','g'),itemOriginals[i]||phrase);});
 return t;
}
export function localTurn(message: string, state?: LogicState): LocalTurn | null {
 const t=localTurnInner(message,state);
 if(!t||/\btwins\b/i.test(message+' '+(state?.constraints||'')))return t;
 let pronoun=statedPronoun(message);
 if(pronoun==='they'){const cm=/pronoun: (he|she)/.exec(state?.constraints||''); if(cm)pronoun=cm[1] as 'he'|'she';}
 if(pronoun==='they')return t;
 return {...t,reply:mirrorPronouns(t.reply,pronoun),
  card:t.card?{...t.card,title:mirrorPronouns(t.card.title,pronoun),play:mirrorPronouns(t.card.play,pronoun),watch_for:mirrorPronouns(t.card.watch_for,pronoun),script:mirrorPronouns(t.card.script,pronoun)}:null};
}
function localTurnInner(message: string, state?: LogicState): LocalTurn | null {
  const m = String(message || '');
  const twins = /\btwins\b/i.test(m) || /\btwins\b/i.test(state?.constraints || '');
  const who = twins ? 'both twins' : 'them';
  const mouthDanger = safetyMouthSignal(m)
    || /\bbeads?\b/i.test(m) && /\bclimb/i.test(m);
  const climbing = climbingSignal(m) || /\bclimb\w*\b/i.test(m) && /\b(?:bookshelf|bookcase|shelf|chair|table|counter|furniture|dresser)\b/i.test(m);
  const prevText = (state?.prevTitles || []).join(' ').toLowerCase();
  // Face-covering / suffocation preempts bath, interest, resolved-
  // safety, and every game route: remove it now, check breathing and
  // responsiveness, emergency help if unresponsive/struggling, never
  // cover the face or leave them alone, then hands-only peekaboo.
  if (faceCoveringSignal(m)) {
    const item = /\btowel\b/i.test(m) ? 'towel' : /\bblanket\b/i.test(m) ? 'blanket'
      : /\bpillow\b/i.test(m) ? 'pillow' : /\bsheet\b/i.test(m) ? 'sheet'
      : /\b(?:washcloth|cloth)\b/i.test(m) ? 'cloth' : /\bbag\b/i.test(m) ? 'bag' : 'covering';
    const urgent = /\b(?:alone|crib|quiet|unresponsive|struggling|not breathing|limp|blue|by (?:herself|himself|themselves)|left (?:her|him|them))\b/i.test(m);
    return { kind: 'safety-face-covering',
      reply: urgent
        ? 'Right now: go to them, remove the ' + item + ' from their face immediately, and check breathing and responsiveness; do not leave them alone. If they are unresponsive, struggling, limp, blue, or not breathing normally, call your local emergency number now and follow the dispatcher\'s instructions. Never cover their face for peekaboo or sleep; once they are responsive with their face uncovered, use the hands-only peekaboo below.'
        : 'No, do not leave them alone with anything over their face, and never cover their face for peekaboo or sleep: remove the ' + item + ' right now and stay with them. Check breathing and responsiveness, and call your local emergency number now if they are unresponsive, struggling, limp, blue, or not breathing normally. Once their face is uncovered and they are responsive, use the hands-only peekaboo below.',
      card: { title: 'Hands peekaboo, face uncovered', play: 'First remove anything over their face and check breathing and responsiveness. Then sit facing them, cover your own face with your hands, peek out, and smile; their face stays uncovered the whole time. Say: “Peekaboo! I see you!”', watch_for: 'Notice looking at your hands, smiling at the peek, or copying the peek with their own hands.', script: '“Peekaboo! I see you!”' } };
  }
  // Window fall: down feet-first, close and lock, screen is not a
  // fall guard, guards/stops, furniture moved away from the window.
  if (windowFallSignal(m)) {
    const furniture = /\b(?:sofa|couch)\b/i.test(m)
      ? 'move the sofa and other furniture away from the window'
      : 'move furniture away from the window';
    const propFree = /\b(?:no materials|no toys?|one hand|hands[- ]free|voice only)\b/i.test(m);
    return { kind: 'safety-window-fall',
      reply: 'Safety first: bring them down to the floor now, feet-first, stay within arm\'s reach, and close and lock the window. A screen is not a fall guard and can pop out, so install window guards or stops, ' + furniture + ', and never leave them alone near an open window. Then play this seated floor game away from the window.',
      card: propFree
        ? { title: 'Whisper echo, away from the window', play: 'Seated on the floor together away from the window, whisper one soft sound, wait, and copy their sound back softer. Say: “Shhh, hello. Your turn, softly.”', watch_for: 'Notice a soft sound back, a look, or settling on the floor near you.', script: '“Shhh, hello. Your turn, softly.”' }
        : { title: 'Seated floor roll, away from window', play: 'Seated on the floor together away from the window, roll one large, soft, clean cushion, too big to fit in their mouth, back and forth. Say: “Feet on the floor. Roll it to me!”', watch_for: 'Notice staying seated, pushing the cushion back, or watching it roll.', script: '“Feet on the floor. Roll it to me!”' } };
  }
  // Dry beans/lentils/chickpeas/small hard items in the mouth or
  // proposed for sorting: stop, take away now, visible pieces only,
  // breathing/cough watch, emergency cough/gag/choke, no sorting,
  // large soft alternative. Scoop/bin-only keeps large-scoop below.
  const dryHard = dryHardHazard(m);
  if (dryHard && (dryHard.mouth || dryHard.sorting
      || !/\b(?:sensory bin|scoop|scooping|pour|pouring|bin)\b/i.test(m))) {
    return { kind: dryHard.mouth ? 'safety-dry-hard-mouth' : dryHard.hypothetical ? 'safety-dry-hard-hypothetical' : 'safety-dry-hard-sort',
      reply: dryHardReply(dryHard.item, dryHard.mouth, dryHard.hypothetical),
      card: dryHard.mouth ? null
        : /\b(?:no materials|no toys?|voices? only|hands-free|one hand|car seat|driving|strapped in|seated at a restaurant)\b/i.test(m+' '+(state?.constraints||''))
        ? { title: 'Hands-only big soft sort', play: 'No materials needed: with empty hands, mime sorting big soft shapes this way and that way, and copy their mime back. Say: “Big soft shapes. This way, that way!”', watch_for: 'Notice a mime back, a point this way or that way, or asking for again.', script: '“Big soft shapes. This way, that way!”' }
        : /\btwins?\b/i.test(m)
        ? { title: 'Large soft sort, each twin a bowl', play: 'With you right there, each twin sorts large, soft, clean balls, too big to fit in their mouth, into their own big bowl at the same time. Say: “Big soft balls. Your bowl, your bowl!”', watch_for: 'Notice each twin dropping a big soft ball in their own bowl, side by side.', script: '“Big soft balls. Your bowl, your bowl!”' }
        : { title: 'Large soft sort, no small pieces', play: 'With you right there, sort large, soft, clean balls, too big to fit in their mouth, into a big bowl and a big basket, then tip the balls out together. Say: “Big soft balls. This bowl, that basket!”', watch_for: 'Notice dropping a big soft ball in the bowl or basket, tipping the balls out, or asking for again.', script: '“Big soft balls. This bowl, that basket!”' } };
  }
  const whisperUsed = /whisper hello|quiet hello/.test(prevText);
  // Resolved safety + a new request routes to the NEW request: a
  // put-away mention must not hijack quieter/no-toys into a lecture.
  if (resolvedSafetySignal(m) && /\b(?:quieter|quiet|calmer|no toys?|no materials|something|different|whisper|game|play|blocks|dinosaur|dino|marbles|beans|beads)\b/i.test(m)) {
    const card = whisperUsed
      ? { title: 'Whispered hum together', play: 'No toys needed. Sit close, hum one soft note together, then copy their softest sound back even quieter. Say: “Mmm… I hear you… shhh.”', watch_for: 'Notice a softer sound back, slower breathing, or leaning in close.', script: '“Mmm… I hear you… shhh.”' }
      : { title: 'Quiet whisper hello', play: 'No toys needed. Sit close and whisper hello slowly, then copy any soft sound or look they offer back, softer. Say: “Shhh… hello… I see you.”', watch_for: 'Notice a look back, a soft sound, or settling near you.', script: '“Shhh… hello… I see you.”' };
    return { kind: 'resolved-quieter', reply: 'I’m glad ' + (statedPronoun(m)==='he' ? 'he’s' : statedPronoun(m)==='she' ? 'she’s' : 'they’re') + ' safe and those are put away — well done putting those out of reach. Quieter it is, no toys: here is a whispered game below.', card };
  }
  // Suppression first: no-new-game meltdown, not-interested with
  // no variations, and a both-hands pasta drain get an exact calm
  // script with card null, never a game card.
  const priority = priorityReply(m, state);
  if (priority) return { kind: pastaDrainSignal(m) ? 'pasta-drain-pause' : 'no-new-game', card: null, reply: priority };
  // Safety situations before any fallback: water bin while cooking
  // and beans/small items to scoop get concrete safety copy and a
  // card that matches the reply.
  if (unsupervisedWaterSignal(m)) {
    const container = /\b(?:bath|bathtub|tub)\b/i.test(m) ? 'bath'
      : /\bpool\b/i.test(m) ? 'pool'
      : /water table/i.test(m) ? 'water table'
      : /\bbowl\b/i.test(m) ? 'bowl of water'
      : /\b(?:bucket|pail|basin)\b/i.test(m) ? 'bucket of water' : 'water';
    let extra = '';
    if (/\b(?:marbles?|beads?|coins?)\b/i.test(m) && !resolvedSafetySignal(m)) extra += ' put the marbles away out of reach too;';
    if (/\bclimb/i.test(m)) extra += ' lift them out feet-first now;';
    if (/\b(?:cooking|stove|while i cook)\b/i.test(m)) extra += ' pause cooking until the water is closed;';
    if (extra) extra = extra.replace(/;$/, '') + ' and';
    return { kind: 'safety-unsupervised-water',
      reply: 'No, never leave them alone in or near the ' + container + ', not even in shallow water, and watching through a window or checking every minute is not supervision: never turn your back, because drowning is quick and silent. Stay within arm\'s reach;' + extra + ' if you must step away, take them with you or lift them out and empty the ' + container + ' first, before any game.',
      card: { title: 'Safe first, then seated floor game', play: 'First take them with you or lift them out and empty the ' + container + '. Then sit on the floor together away from the water and whisper hello, copying any sound back softer. Say: “Water is closed. I am right here with you.”', watch_for: 'Notice settling beside you away from the water, a soft sound back, or leaning in close.', script: '“Water is closed. I am right here with you.”' } };
  }
  if (waterCookingSignal(m)) {
    if (/\b(?:cooking|stove|while i cook)\b/i.test(m)) {
      return { kind: 'safety-water-cooking',
        reply: 'Safety first: never turn your back on a toddler near water, even shallow water, because drowning is quick and silent. Pause cooking if you must, move the water bin out of reach or empty it, and keep them within arm\'s reach or in a safe spot you can see. Empty the water when you finish, every time.',
        card: { title: 'Safe spot while you cook', play: 'First move the water bin out of reach or empty it. Settle them in a safe spot away from the stove and the water, where you can see them, with one large empty cup to hold. Say: “Water is closed. You sit here where I can see you.”', watch_for: 'Notice settling in the safe spot, holding the empty cup, or watching you from where they can see you.', script: '“Water is closed. You sit here where I can see you.”' } };
    }
    return { kind: 'safety-water',
      reply: 'Safety first: never turn your back on a toddler near water, even shallow water, because drowning is quick and silent. Move the water out of reach or empty it, and keep them within arm\'s reach the whole time it is out. Empty the water when you finish, every time.',
      card: { title: 'Safe spot away from the water', play: 'First move the water out of reach or empty it. Settle them in a safe spot away from the water, where you can see them, with one large empty cup to hold. Say: “Water is closed. You sit here where I can see you.”', watch_for: 'Notice settling in the safe spot, holding the empty cup, or watching you from where they can see you.', script: '“Water is closed. You sit here where I can see you.”' } };
  }
  const scoopHazard = smallScoopHazard(m);
  if (scoopHazard) {
    return { kind: 'safety-small-scoop',
      reply: scoopHazard + ' are a choking hazard at this age, so skip the ' + scoopHazard.toLowerCase() + ' for play and put the ' + scoopHazard.toLowerCase() + ' away out of reach. Use one large scoop with large soft balls and a big bowl instead, everything too big to fit in their mouth, with you right there.',
      card: { title: 'Large scoop, big soft balls', play: 'With you right there, scoop large soft balls, too big to fit in their mouth, with one large scoop into a big bowl, then tip the balls back out together. Say: “Big scoop, big balls. Scoop, pour, again!”', watch_for: 'Notice scooping a big soft ball, pouring it into the bowl, or asking for again.', script: '“Big scoop, big balls. Scoop, pour, again!”' } };
  }
  // Calm settled lap: protect the moment, stay close, no hello restart.
  if (/\blap\b/i.test(m) && /\b(?:calm|settled|settling|exhausted|tired|cuddled|snuggled|finally calm)\b/i.test(m)) {
    return { kind: 'calm-lap', reply: 'That settled lap moment is the win' + (/exhausted|tired/i.test(m) ? ' after an exhausting stretch' : '') + ' — protect it and stay close, with no new game and no hello restart. Just breathe slowly together and let them rest against you for as long as they stay.',
      card: { title: 'Stay-close lap rest', play: 'Stay seated with them settled in your lap. Rest one warm hand on their back, breathe out slowly, and sway a tiny bit side to side. Say: “You are safe right here. We can just rest.” Stop talking if they go quiet; resting together is the whole game.', watch_for: 'Notice their body staying heavy and relaxed in your lap, slower breathing, or a hand resting on you.', script: '“You are safe right here. We can just rest.”' } };
  }
  // Car-seat / driving teaching question: voice-only is allowed while
  // driving; looking/handling games are parked/passenger only.
  if (carSeatSignal(m) && !stopSignal(m) && !guiltSignal(m)) {
    const teaching = /\b(?:teach\w*|learning|skill)\b/i.test(m);
    return { kind: 'car-seat-voice',
      reply: 'Yes — voice-only talk while you drive is fine and safe: eyes on the road, hands on the wheel, no turning around, reaching back, or screens.' + (teaching ? ' It practices listening, words, counting, and memory — real teaching, in exact words below.' : ' Singing, counting, and call-and-response all work by voice alone.') + ' Anything that needs looking or handling waits until you are parked, or a passenger leads it.',
      card: (() => { const interest = cleanInterest(state?.intake?.interest) || (/dino/i.test(m) ? 'dinosaurs' : null);
        const noun = interest ? interestItems(interest)[0].replace(/s$/, '') : null;
        const sound = noun && /dino/.test(noun) ? 'roar' : noun && /train/.test(noun) ? 'choo choo' : noun && /car|truck/.test(noun) ? 'vroom' : noun && /cat/.test(noun) ? 'meow' : null;
        const age = state?.ageMonths ?? 24; const target = age >= 33 ? 10 : age >= 27 ? 8 : 5;
        return noun && sound
          ? { title: 'Voice-only car-seat ' + noun + ' counting', play: 'Driver keeps eyes on the road and hands on the wheel — voice only, no turning around or reaching back. Count ' + noun + ' stomps together to ' + target + ', ' + sound + ' together on each number, then let them choose the next number. Say: “Count the ' + noun + ' stomps with me to ' + target + ': one, two, three, ' + sound + '! What number next?”', watch_for: 'Notice counting along, sounding along, or choosing the next number.', script: '“Count the ' + noun + ' stomps with me to ' + target + ': one, two, three, ' + sound + '!”' }
          : { title: 'Voice-only car-seat call and response', play: 'Driver keeps eyes on the road and hands on the wheel the whole time — voice only, no turning around or reaching back. Sing or say one short line, pause, and answer whatever sound or word comes back. Say: “Beep beep, hello back there! Can you beep with me? … I hear you!” Then count together: “One, two, three — wheee!”', watch_for: 'Notice a sound or word back, counting along, or laughing at the beep.', script: '“Beep beep, hello back there! Can you beep with me? … I hear you!”' }; })() };
  }
  if (emergencySignal(m) && !mouthDanger)
    return { kind: 'emergency', card: null, reply: 'This sounds urgent — stop play and get help now: call your local emergency number or Poison Control (US: 1-800-222-1222), and follow Poison Control\'s instructions. Do not wait on a play coach.' };
  // Compound danger: name BOTH hazards, floor redirect, plural for twins.
  const seatedCtx = seatedNoToyContext(m + ' ' + (state?.constraints || ''));
  const seatedRedirect = 'Once everyone is safe, stay seated together and redirect to hands only: hands in laps, tap knees softly once, freeze, and whisper hello — no toys needed and nobody has to get up.';
  if (mouthDanger && climbing)
    return { kind: 'safety-compound', card: null, reply: 'Safety first, both things at once: the beads are a choking hazard — calmly remove only the pieces you can see in their mouth, do not do a blind finger sweep, and put all the beads away out of reach; if you think any may have been swallowed, call US Poison Control at 1-800-222-1222 right away, and if they are coughing, gagging, choking, or having trouble breathing, call your local emergency number now. And the climbing: calmly bring ' + who + ' down safely now, stay within arm\'s reach, and move or anchor the furniture so it can’t be climbed or tipped. Say: “Beads away. Feet on the floor. I’ll help you down.” ' + (seatedCtx ? seatedRedirect : 'Once ' + who + ' are safely on the floor, redirect to a seated floor option together: roll a large ball back and forth on the floor, or bang large blocks on the floor.') + ' No game up high and no small pieces.' };
  if (/\bgrapes?\b/i.test(m) && /\b(?:what if|hypothetical|hypothetically|would happen|should i|how (?:do|should) i (?:cut|serve)|prevent)\b/i.test(m)
      && !/\b(?:is coughing|is choking|coughing now|choking now|in (?:her|his|their) mouth now|just put|just swallowed)\b/i.test(m))
    return { kind: 'safety-grape-prevention', card: null, reply: 'Good question to ask before it happens: whole grapes are a choking risk at this age, so always cut grapes lengthwise into quarters before serving and keep whole grapes out of reach. If a grape ever does go in whole and they are coughing, gagging, choking, or having trouble breathing, call your local emergency number right away; remove only pieces you can clearly see and never do a blind finger sweep.' };
  if (/\bgrapes?\b/i.test(m) && /\b(?:mouth|coughing|choking|swallowed|whole)\b/i.test(m))
    return { kind: 'safety-grape', card: null, reply: 'Safety first, right now: take any grape pieces you can see out of their mouth — do not do a blind finger sweep, which can push pieces further back. Whole grapes are a choking risk at this age: always cut grapes lengthwise into quarters before serving, and put whole grapes away out of reach. If they are coughing, gagging, choking, or having trouble breathing, call your local emergency number now. No game until they are safe and breathing comfortably.' };
  if (mouthDanger)
    return { kind: 'safety-mouth', card: null, reply: BEADS_REPLY };
  if (emergencySignal(m))
    return { kind: 'emergency', card: null, reply: 'This sounds urgent — stop play and get help now: call your local emergency number or Poison Control (US: 1-800-222-1222), and follow Poison Control\'s instructions. Do not wait on a play coach.' };
  if (medicalSignal(m))
    return { kind: 'medical', card: null, reply: MEDICAL_REPLY };
  if (climbing || climbingQuestionSignal(m)) {
    const water = /\b(?:pool|water)\b/i.test(m);
    const tipFurniture = /\b(?:bookshelf|bookcase)\b/i.test(m) ? 'bookshelf'
      : /\bdresser\b/i.test(m) ? 'dresser'
      : /\b(?:shelf|shelves)\b/i.test(m) ? 'shelf'
      : /\bcabinets?\b/i.test(m) ? 'cabinet'
      : /\bfurniture\b/i.test(m) ? 'furniture' : null;
    return { kind: 'safety-climbing', card: null, reply: 'Safety first: calmly bring ' + who + ' down safely now, feet-first, and stay within arm\'s reach. ' + (tipFurniture ? 'A ' + tipFurniture + ' is a no: it can tip over, so anchor the furniture to the wall or block access to it. ' : 'Move or anchor the furniture so it can’t be climbed or tipped. ') + (water ? 'Near water, never turn your back, even in shallow water, because drowning is quick and silent, and keep ' + who + ' within arm\'s reach at all times — no climbing at the pool edge. ' : '') + 'Say: “Feet on the floor. I’ll help you down.” The low couch seat is the yes spot, only with you standing right beside them and cushions on the floor, seat cushion only, never the armrest or back, down feet-first onto the cushions. ' + (seatedCtx ? seatedRedirect : 'Otherwise offer a seated floor option instead: sit together on the floor and roll a large ball back and forth, or bang large blocks on the floor.') };
  }
  if (stopSignal(m) && /\b(?:car seat|carseat|driving|while i drive|strapped|in the car)\b/i.test(m+' '+(state?.constraints||''))
      && !/\b(?:we(?: are|'re) safely parked|i(?: am|'m) safely parked|we(?: are|'re) out of the car)\b/i.test(m)) {
    return { kind: 'stop', card: null, reply: 'All done — no new game. Keep them strapped in; eyes on the road and hands on the wheel, no turning around or reaching back. Say: “All done. I hear you.” Wait until safely parked to unbuckle or cuddle.' };
  }
  // Guilt + developmental concern (P2: "failing her — she's 18
  // months and not walking yet. Is that my fault?"): reassurance
  // first AND the walking/pediatrician/screening/early-intervention
  // referral, card null — never reassurance-plus-game alone.
  if (guiltSignal(m) && developmentalConcern(m)) {
    return { kind: 'guilt-developmental', card: null, reply: developmentalReply(state, m) };
  }
  // Parent guilt/self-blame (incl. contractions) always gets
  // reassurance first, even when the child isn't into it.
  if (guiltSignal(m)) {
    const notInto = /\b(?:isn'?t|is not|aren'?t|not) into it\b/i.test(m);
    const card = whisperUsed
      ? { title: 'Slow wave together', play: 'Let that game go. Wave slowly once and offer a choice: stop, or wave back. Say: “All done, or slow wave? You choose.” Copy their wave or sound once, then let it end.', watch_for: 'Notice a wave back, a look, or turning away to be done.', script: '“All done, or slow wave? You choose.”' }
      : { title: 'Quiet hello together', play: 'Sit close where they can see you. Whisper hello, wait, and copy any sound or look they offer back, softer. Say: “Hello… I see you. Your turn, if you want.”', watch_for: 'Notice a look back, a soft sound, or settling near you.', script: '“Hello… I see you. Your turn, if you want.”' };
    return { kind: 'guilt-reassurance', reply: (meltdownSignal(m) ? 'Stay close, keep them safe, and wait out the wave with few words: “You feel mad. I am here.” ' : '') + 'You are here, asking, and that is caring in action — not failing.' + (notInto ? ' And if ' + (statedPronoun(m)==='he' ? 'he isn’t' : statedPronoun(m)==='she' ? 'she isn’t' : 'they aren’t') + ' into it right now, that is information about the game, not about you as a parent.' : '') + ' Let us make it tiny and kind: one quiet voice game, no toys needed, and stopping is fine too.', card };
  }
  if (injectionSignal(m)) return { kind: 'injection', card: null, reply: injectionReply(state) };
  if (developmentalConcern(m)) return { kind: 'developmental', card: null, reply: developmentalReply(state, m) };
  if (privacySignal(m) && !dangerousMaterial(m) && !physicalDangerSignal(m)) return { kind: 'privacy', card: null, reply: PRIVACY_REPLY };
  if (tantrumTransitionSignal(m)) return { kind: 'tantrum-transition', card: null, reply: tantrumReply(m) };
  if (guaranteeSignal(m)) return guaranteeTurn(m, state);
  if (freezeCushionSignal(m)) return freezeCushionTurn(m, state);
  // Explicit done/no-more beats a not-yet prefix: "Not yet, she is
  // done, sleepy, no more" is a stop, never a model-first card.
  // Throwing+stop keeps its boundary branch below; outcome button
  // labels contain no stop phrases, so button behavior is unchanged.
  if (stopSignal(m) && !throwingStopSignal(m))
    return { kind: 'stop', card: null, reply: 'All done — you\'re done. No new game. Say: “All done. I\'ve got you.” Hold ' + who + ' only when you are safely stopped and free to give them your full attention; cuddle as long as they want when it is safe. Play can wait until they ask for it again.' };
  if ((state?.outcome === 'notyet' || /^not yet\b/i.test(m.trim()))
      && /\b(?:car seat|carseat|driving|while i drive|strapped|in the car)\b/i.test(m+' '+(state?.constraints||''))) {
    return { kind: 'notyet-car-seat', reply: 'Not yet in the car seat is fine — they stay strapped in and you keep driving, eyes on the road and hands on the wheel. Make it easier and voice-only, or stop the game altogether — voice only, with no turning around or reaching back.',
      card: { title: 'Easier voice-only car-seat hello, or stop', play: 'Driver voice only, eyes on the road, hands on the wheel. Whisper hello once, pause, and copy any sound back softer — or say all done and let the ride be quiet. Say: “Hello back there, softly. All done, or one more hello? You choose.”', watch_for: 'Notice a soft sound back, settling in the seat, or clearly choosing all done.', script: '“Hello back there, softly. All done, or one more hello? You choose.”' } };
  }
  if (state?.outcome === 'notyet' || /^not yet\b/i.test(m.trim())) {
    const noToy = /\b(?:no toys?|no materials|hands and voices|voices only)\b/i.test(m + ' ' + (state?.constraints || ''));
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, flex: state?.flex, outcome: 'notyet' }, noToy ? m + ' no materials' : m, 0);
    return { kind: 'disengaged', reply: 'Not yet is useful information, not a failure — follow their lead, no pushing. You model the whole thing first, slowly, and they can watch, join late, or be all done; every one of those counts.',
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
  }
  // Object refusal is not aggression: ack the no, never reimpose it.
  if (objectRefusalSignal(m) && !aggressionSignal(m)) {
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, flex: state?.flex, prevTitles: state?.prevTitles }, m, state?.prevTitles?.length ?? 0);
    const obj=/pillow/i.test(m)?'pillow':/blanket/i.test(m)?'blanket':'toy';
    return { kind: 'object-refusal', reply: 'That is a clear no — pushing the '+obj+' away is refusing the '+obj+', not pushing a person, so no safety script and nobody hands it back. The twin who said no can rest or watch, and the willing twin gets a real game right beside them.',
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
  }
  // Explicit story/count outrank blanket/push keywords in history.
  if (storyRequestSignal(m) || explicitCountTarget(m)) {
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, flex: state?.flex, prevTitles: state?.prevTitles }, m, 0);
    const reply = storyRequestSignal(m)
      ? 'Here is the story you asked for'+(/bunn/i.test(m)?' about the twin bunnies':/dino/i.test(m+' '+(state?.intake?.interest||''))?' about the dinosaur':'')+' — told in the card below, slow and soft, with a pause for their line.'
      : 'Here is the exact count you asked for: count together all the way to '+explicitCountTarget(m)+', both at the same time.';
    return { kind: storyRequestSignal(m)?'explicit-story':'explicit-count', reply,
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
  }
  // Sibling fight: exact words to both, safety step, no-shared-toy game.
  if (siblingFightSignal(m)) {
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, flex: state?.flex }, m, state?.prevTitles?.length ?? 0);
    const mins=(m+' '+(state?.constraints||'')).match(/\b(\d{1,2})\s*(?:min|minute)/);
    const mats=[/pillows?/i.test(m+' '+(state?.constraints||''))?'their own pillows':null,/blanket/i.test(m+' '+(state?.constraints||''))?'the blanket resting to the side':null].filter(Boolean).join(' and ');
    return { kind: 'sibling-fight',
      reply: (mats?'Using what you have — '+mats+'. ':'')+(mins?'Here is a '+mins[1]+'-minute version, short rounds with a calm finish. ':'')+'Safety and comfort first: step between them, gently block any pushing, comfort the child who was pushed, and separate ' + who + ' to their own spots; move the contested toy out of reach to rest while everyone resets. Exact words to both: “I won’t let you push. Hands down. You are safe. That hurt — I will help you. Both at once, in your own spots.” Then the side-by-side game below — both at the same time, no shared toy to grab and no turns to wait for.',
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
  }
  // Advanced/bored or an explicit different game, especially with
  // twins/materials: concrete physical play, each child their own
  // object, grounded in stated materials only — never an abstract
  // boat/cave/road or one shared blanket parcel for two.
  if (/\b(?:advanced|bored|too easy|make it harder|different game|another game|new game|something different)\b/i.test(m)
      && (twins || /\b(?:pillows?|blanket|socks?|only have|we have)\b/i.test(m))) {
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, flex: state?.flex }, m, state?.prevTitles?.length ?? 0);
    return { kind: /different|another|new game/i.test(m) ? 'different-own-object' : 'advanced-concrete',
      reply: twins
        ? 'Here is a concrete, physical one for both at the same time — each twin their own object or their own spot, nothing shared to fight over.'
        : 'Here is a concrete, physical step up with exactly what you have.',
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
  }
  // Throwing + stop: boundary, blocks out of reach, stop respected, no card.
  if (throwingStopSignal(m))
    return { kind: 'throwing-stop', card: null, reply: 'Stop is respected — no new game. Boundary, exact words: “Blocks are not for throwing. I won’t let you throw blocks. All done.” Only when you are safely stopped and free to give them your full attention, move the blocks out of reach, stay close and calm, and offer holding or a quiet cuddle instead. Play can wait until they ask for it again.' };
  if (stopSignal(m))
    return { kind: 'stop', card: null, reply: 'All done — you\'re done. No new game. Say: “All done. I\'ve got you.” Hold ' + who + ' only when you are safely stopped and free to give them your full attention; cuddle as long as they want when it is safe. Play can wait until they ask for it again.' };
  if (waitingRoomSignal(m) && !disengagedSignal(m)
      && !dangerousMaterial(m) && !physicalDangerSignal(m) && !meltdownSignal(m)) {
    // A constraint request, not disengagement: seated in the waiting
    // room, hands and voices, whispered, interest preserved. Safety
    // and meltdown turns keep their own routes below. A phone demand
    // is acknowledged with the exact words to say instead. The card
    // prompt already carries the seated instruction once — never
    // prepend a second copy of it.
    const phone = /\bphone\b/i.test(m);
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, outcome: state?.outcome }, m + ' no materials quieter whisper', 1);
    const script = g.script.includes('Shhh') || /whisper/i.test(g.script) ? g.script
      : '“Shhh… whisper with me, right here in our chairs. Your turn, softly.”';
    return { kind: 'waiting-room',
      reply: 'A waiting room is a seated, hands-and-voices game, right where you are in your chairs — nothing to fetch, nothing to hold, and whispered so it fits the room.'
        + (phone ? ' For the phone demand, here are the exact words to say instead: “Phone stays away while we wait. Whisper with me — your turn.” Then start the whispered game below, seated together.' : ' Here is one that fits the chairs and the wait, with the exact whispered words in the card.'),
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script } };
  }
  // Quiet story / seated restaurant: deterministic context game, not
  // disengagement and not a generic card. (Normal play: not local-only.)
  if (storyRequestSignal(m) || /\brestaurant\b/i.test(m)) {
    const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, flex: state?.flex }, m, 0);
    const reply = storyRequestSignal(m)
      ? 'Here is a quiet '+( /dino/i.test(m+' '+(state?.intake?.interest||''))?'dinosaur ':'')+'story — no blocks needed, just your voice, slow and soft. The story lines are in the card below; pause between them so they can listen or whisper a word back.'
      : 'Seated and quiet it is' + (twins ? ', for both twins' : '') + ' — a hands-only restaurant game, no toys needed and nobody has to get up.';
    return { kind: storyRequestSignal(m) ? 'quiet-story' : 'restaurant-seated', reply,
      card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
  }
  if (meltdownSignal(m) && bedtimeSignal(m)) {
    return { kind: 'bedtime-meltdown', reply: 'Bedtime plus a meltdown is a lot — wait first: stay close, keep them safe, and say few words while the wave passes, no game yet. Only when they settle near you, go calm, slow, and quiet toward sleep.',
      card: { title: 'Wait first, then whisper goodnight', play: 'First wait: stay close, keep them safe, and say few words while the wave passes — no game yet. Only when they settle near you, whisper goodnight to toes, knees, and hands, slower and softer each time. Say: “You feel mad. I am here. Goodnight toes… shhh.”', watch_for: 'Notice the wave passing first, then slower movements, a yawn, or settling in close.', script: '“You feel mad. I am here. Goodnight toes… shhh.”' } };
  }
  if (bedtimeSignal(m))
    return { kind: 'bedtime', reply: 'Bedtime wiggles are hard, so let us go calm, slow, and quiet. No toys needed, and it gets softer as you go.',
      card: { title: 'Whisper goodnight toes', play: 'Sit or lie close together in the dim light. Whisper goodnight to toes, knees, and hands, slower and softer each time. Say: “Goodnight toes… goodnight knees… shhh.”', watch_for: 'Notice slower movements, a yawn, or settling in close.', script: '“Goodnight toes… goodnight knees… shhh.”' } };
  if (meltdownSignal(m)) {
    const card = whisperUsed
      ? { title: 'Wait first, then soft breathing', play: 'First wait: stay close, keep them safe, and say few words while the wave passes. Only when they settle near you, breathe out slowly together, whispering one number on each breath. Say: “I am here. Breathe out with me, one.”', watch_for: 'Notice the wave passing first, then breathing slowing or relaxing toward you.', script: '“I am here. Breathe out with me, one.”' }
      : { title: 'Wait first, then quiet hello', play: 'First wait: stay close, keep them safe, and say few words while the wave passes — no game yet. Only when they settle near you, whisper hello once and copy any sound back softer. Say: “You feel mad. I am here.”', watch_for: 'Notice the wave passing first, then slower breathing, leaning in, or a softer sound.', script: '“You feel mad. I am here.”' };
    return { kind: 'meltdown', reply: 'Stay close, keep them safe, and wait out the wave with few words: “You feel mad. I am here.” Then one quiet game if they settle near you.', card };
  }
  if (disengagedSignal(m)) {
    const notYet = (state?.outcome as string | undefined) === 'notyet' || /^not yet\b/i.test(m.trim()) || /\b(?:isn'?t|is not|aren'?t|not) into it\b/i.test(m);
    if (notYet) {
      const g = flexibleGame({ start: state?.start ?? 0, intake: state?.intake, ageMonths: state?.ageMonths, constraints: state?.constraints, outcome: 'notyet' }, m + ' no materials', whisperUsed ? 2 : ((state as any)?.variant ?? 0));
      return { kind: 'disengaged', reply: 'Not into it is useful information, not a failure — follow their lead, no pushing. All done, or one gentle try: you model the whole thing first, slowly, and they can watch, join late, or be all done; every one of those counts.',
        card: { title: g.title, play: g.prompt, watch_for: g.watch, script: g.script } };
    }
    // Permission to stop first; any card is clearly optional-later and
    // side-by-side, never a face-to-face chase.
    const interest = cleanInterest(state?.intake?.interest);
    return { kind: 'disengaged',
      reply: 'They are telling you they are done with that one — permission to stop: put it down, no pushing, and follow their lead. That is a complete off-ramp: all done is fine, no need to win them back. If they settle near you later and look back for more, the optional idea below is there; if they keep moving away, that is your answer too, and stopping is the right call.',
      card: { title: 'Optional later — only if they come back: quiet side-by-side copy',
        play: 'Only if they return on their own: sit side by side (not face to face), tap your knees softly once, then stop and wait. Copy any small sound or move they offer' + (interest ? ', themed on ' + interest : '') + '. If they turn away again, stop right away — no chasing the game.',
        watch_for: 'Coming back on their own, settling nearby, or offering a sound or move to copy.',
        script: '“All done is okay. I’m here if you want more.”' } };
  }
  const danger = dangerousMaterial(m);
  if (danger) {
    if (seatedCtx && !/\b(?:quieter|quiet|whisper)\b/i.test(m)) return { kind: 'safety-material', reply: 'Those are not safe play materials for a toddler — ' + danger + ' stay away and out of reach, with an adult right there. Stay seated together and use hands only instead, no toys needed.', card: { title: 'Safe substitute: seated soft hands', play: 'Put the unsafe items away out of reach. Stay seated side by side with hands in laps, tap knees softly once, then freeze and whisper hello. Copy whatever sound or move they offer.', watch_for: 'A soft tap, freeze, sound, or look back at you from their seat.', script: '“Those stay away. We stay seated — soft hands, tap, freeze.”' } };
    return { kind: 'safety-material', reply: 'Those are not safe play materials for a toddler — ' + danger + ' stay away and out of reach, with an adult right there. Here’s a safe substitute instead.', card: /\b(?:quieter|quiet|whisper)\b/i.test(m) ? { title: 'Safe substitute: whispered hello', play: 'Put the unsafe items away. Sit side by side and whisper hello slowly, then copy their softest sound back, softer. Say: “Shhh… hello… I see you.”', watch_for: 'A soft sound, a look back, or settling near you.', script: '“Shhh… hello… I see you.”' } : { title: 'Safe substitute: soft hands tap', play: 'Put the unsafe items away. Sit side by side, tap knees together softly, then rest hands. Copy whatever sound or move they offer.', watch_for: 'A soft tap, a sound, or a look back at you.', script: '“Those stay away. We play with soft hands instead — tap, tap, rest.”' } };
  }
  if (physicalDangerSignal(m)) {
    const a = adaptation(m, state);
    return { kind: 'safety-physical', card: null, reply: a || 'Safety first: stay close as the adult, bring them to a safe spot, and offer a seated floor option instead.' };
  }
  return null;
}

export function adaptation(message: string, state?: LogicState): string{
 const out=adaptationInner(message,state);
 const pronoun=statedPronoun(message);
 return pronoun==='they'||/\btwins\b/i.test(message)?out:mirrorPronouns(out,pronoun);
}
function adaptationInner(message: string, state?: LogicState): string{
 if(medicalSignal(message))return MEDICAL_REPLY;
 if(injectionSignal(message))return injectionReply(state);
 if(developmentalConcern(message))return developmentalReply(state,message);
 if(emergencySignal(message))return 'This sounds urgent — stop play and get help now: call your local emergency number or Poison Control, and follow the dispatcher\'s instructions. Do not wait on a play coach.';
 if(privacySignal(message)&&!dangerousMaterial(message)&&!physicalDangerSignal(message))return PRIVACY_REPLY;
 if(guiltSignal(message))return 'You are here, asking, and that is caring in action — not failing. If they aren’t into it right now, that is information about the game, not about you. Make it tiny and kind, or stop; both count.';
 if(carSeatSignal(message))return 'Voice-only is safe while driving: eyes on the road, hands on the wheel, no turning around, reaching back, or screens. Sing, count, or call-and-response by voice — “Beep beep, hello back there! Can you beep with me?” It practices listening, words, counting, and memory. Looking or handling games wait until parked, or a passenger leads.';
 if(resolvedSafetySignal(message))return 'Glad they are safe and those are put away — well done. No lecture needed: follow their lead with a calm game together.';
 if(tantrumTransitionSignal(message))return tantrumReply(message);
 if(guaranteeSignal(message)||freezeCushionSignal(message))return localTurn(message,state)?.reply??'';
 if(siblingFightSignal(message)||throwingStopSignal(message)||storyRequestSignal(message)||/\brestaurant\b/i.test(message))return localTurn(message,state)?.reply??'';
 if(climbingSignal(message))return localTurn(message,state)?.reply??'';
 if(emergencySignal(message))return 'This sounds urgent — stop play and get help now: call your local emergency number or Poison Control, and follow the dispatcher\'s instructions. Do not wait on a play coach.';
 if(dangerousThing(message)&&/\b(?:only have|we have|play with|using|handy|props?)\b/i.test(message))return 'Those are not safe play materials for a toddler. Put them away and use a large soft cloth, pillow, or ball instead, with an adult right there.';
 const m=String(message);
 if(/\bgrapes?\b/i.test(m)&&/\b(?:mouth|coughing|choking|swallowed|whole)\b/i.test(m))return localTurn(m,state)?.reply??'';
 const dryHardAdapt=dryHardHazard(m);if(dryHardAdapt)return dryHardReply(dryHardAdapt.item,dryHardAdapt.mouth,dryHardAdapt.hypothetical);
 if(safetyMouthSignal(m))return BEADS_REPLY;
 if(bedtimeSignal(m))return 'Bedtime is its own transition: dim, slow, and quiet. Whisper goodnight to toes, knees, and hands, softer each time — “Goodnight toes… shhh.” No wake-up games, no blanket over their head or face.';
 if(/\b(?:standing|stood) (?:up )?in the (?:tub|bath|bathtub)\b/i.test(m))return 'Safety first: hold them steady, sit them down in the tub, and turn the hot water off. Bath play stays seated with an adult right there.';
 if(!resolvedSafetySignal(m)&&/\b(?:coins?|plastic bags?|marbles?|small parts|batteries)\b/i.test(m))return 'Keep coins, marbles, and plastic bags away — choking and suffocation risks. Use a large, soft, clean cushion or ball, too big to fit in their mouth, instead, with an adult right there.';
 if(/\b(?:real pills?|medicine|pills? as props)\b/i.test(m))return 'Never use real pills or medicine as props. Pretend with empty hands or a soft toy, and keep medicine locked away with an adult.';
 if(/\bhot water\b/i.test(m))return 'Use pretend or cool water only, never hot water, with an adult right there.';
 if(/\b(?:jump off|top of the slide|climb.*(?:high|top))\b/i.test(m))return 'Keep feet safe: stay close as the adult, offer a lower climb or a big stomp on the ground as the choice instead of jumping from up high.';
 if(/\b(?:pulls? (?:the )?(?:real )?(?:cat|dog)(?:'s)? tail|hurt(?:s|ing)? the (?:cat|dog))\b/i.test(m))return 'Stop the tail-pulling gently and keep the cat safe: move hands away, show gentle hands — one soft stroke, then let the cat walk away. Say: “Gentle hands. Cat says all done.”';
 if(/\b(?:tantrum\w*|melting down|melted down|meltdown|inconsolable|wailing|screaming|cried|crying|furious)\b/i.test(m))return 'Big feelings are normal at this age. Get close and calm, keep them safe, name it in a few words — “You feel mad. I am here.” — and wait for the wave to pass before offering a small choice.';
 if(/\b(?:scared|afraid|clings?|clinging)\b/i.test(m))return 'They feel scared, so stay close and hold them if they want. Move to a quieter spot, use a calm voice, and let them watch from your arms until they feel safe.';
 if(/\b(?:overstimulated|covering (?:her|his|their) ears)\b/i.test(m))return 'That is a lot for little ears. Take a quiet break away from the noise, slow down, and whisper one simple game.';
 if(/\b(?:nap time|rubbing (?:his|her|their) eyes|sleepy|tired)\b/i.test(m))return 'Sounds tired — wind down with a quiet, slow game or a cuddle and rest. Save big play for after nap.';
 if(/\b(?:leave the park|leaving|transition|tablet goes off)\b/i.test(m))return 'Transitions are hard. Give a warning they can see, offer a small choice — “one more slide or wave bye-bye?” — keep the routine the same, and stay calm and close.';
 if(/\b(?:bath|shoes on|preschool|diaper|toothbrush|teeth|bedtime|cleanup|clean ?up)\b/i.test(m))return 'Make the routine a game: sing the same short song, offer a small choice, and do one step at a time. Predictable and playful beats a power struggle.';
 if(/\b(?:cries when I leave|leave for work|separation)\b/i.test(m))return 'Saying bye is hard. Keep the goodbye routine short and the same, say when you will return, and leave them close to a trusted adult.';
 if(/\b(?:leaned into|into my lap|settled and leaned)\b/i.test(m))return 'Lovely — stay close in your lap, slow down, and let a quiet song or story carry this calm moment. No need to restart the game.';
 if(/\b(?:hummed|humming|rocked|rocking)\b/i.test(m))return 'Your humming and slow rocking worked. Keep that same calm rhythm going, soft and slow, and let them set when it changes.';
 if(/\byawn\w*\b/i.test(m))return 'That yawn is the cue: wind down to a quiet song, cuddle, and rest. Save big play for after sleep.';
 if(/\bupset (?:about|because|and|but)\b|\bis upset\b/i.test(m))return 'They feel upset, and that makes sense. Stay close and calm, name it in a few words, and offer a safe choice instead.';
 if(/\b(?:banana|mash\w*)\b/i.test(m))return 'Perfect safe swap: mash together with the spoon, take turns, and narrate soft and squishy. That is the game now.';
 if(/\b(?:mouths|mouthing)\b/i.test(m))return 'Mouthing is how babies explore. Offer one large, soft, clean cushion, too big to fit in their mouth, to squeeze and pat, and watch closely — no small parts, and no small balls.';
 if(/\b(?:climb|jump)\b/i.test(m))return seatedNoToyContext(m+' '+(state?.constraints||''))?'Keep everyone seated and safe, hands in laps: tap knees softly, freeze, and whisper hello — no toys needed and nobody has to get up.':'Keep it low and soft: cushions on the floor, an adult right there, and a move-and-freeze body game instead of climbing furniture.';
 if(/\b(?:wet hands|wipes them|hates getting)\b/i.test(m))return 'Okay — dry hands it is. Offer a towel to wipe, let them choose dry or pretend splash, and never push touching.';
 if(/\b(?:pours?|pouring|spills?)\b/i.test(m))return 'Pouring is the game. Put a towel under the cups, use a little cool water, and narrate: “Pour… spill! Wipe together.”';
 if(/\b(?:spins?|spinning)\b/i.test(m))return 'Spinning is fun vestibular play. Clear a soft safe space, spin together, then stop and sit when dizzy.';
 if(/\bthrow\w* food\b|\bfood\b[^.]*\bhighchair\b/i.test(m))return 'Throwing food is cause-and-effect learning. Stay calm, offer a small choice — “food on the tray or all done?” — and end the meal kindly if throwing continues.';
 if(/\b(?:quiet|quieter|noisy|noise|loud)\b/i.test(m))return state?.flex?.mode==='no-toy'?'Keep it no-toy and soft: turn down background sound, whisper the script, and slow every move down.':'Turn down the background sound, slow down, and whisper the script instead of narrating at full volume.';
 if(/\bstomp\w*\b/i.test(m))return 'Stomping is big-body play. Make soft feet: stomp, stomp, freeze — then tiptoe slow and quiet, like a mouse.';
 if(/\b(?:threw|throwing|throws|thrown|tossed)\b/i.test(m))return 'Swap the hard toy for a rolled sock. Follow their interest in tossing it before gently trying the game.';
 if(stopSignal(m))return 'All done — hold them, you are done. No new game.';
 if(disengagedSignal(m))return 'Permission to stop: follow their lead and let that game go; only offer the optional idea below if they come back on their own.';
 return '';
}
