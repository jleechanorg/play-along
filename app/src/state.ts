// Pure parity state: guest identity, session persistence, child mode.
// Storage is injected (web localStorage or hydrated native AsyncStorage)
// so this module stays testable with no RN imports.
import { clipUnicodeUnits } from './unicode.ts';
import { storyText, localTurnSignal, sensitiveReplySignal } from './logic.ts';
import { OUTCOME_RECEIPT_LIMIT, validOutcomeReceiptId, type Session, type Track } from './transport.ts';

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export const GUEST_KEY = 'playalong:guest-id';
export const SESSION_KEY = 'playalong:session:v1';
// Neutral start: no invented age or interests. ageKnown=false makes the
// adapter ask for age instead of silently playing as a 36-month-old.
export const DEFAULT_SESSION: Session = { ageMonths: 24, track: 'communication', rung: 2, interest: 'playing together', ageKnown: false };
const TRACKS: Track[] = ['memory', 'communication', 'problem_solving', 'social_pretend'];
const clean = (v: unknown, max: number) => typeof v === 'string' ? clipUnicodeUnits(v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), max) || undefined : undefined;

// Server accepts guest ids matching /^[A-Za-z0-9_-]{16,64}$/ (dist parity).
export function validGuestId(id: unknown): id is string { return typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id); }
const newGuestId = (makeId: () => string) => makeId().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64).padEnd(16, '0');
export function loadGuestId(store: KV, makeId: () => string): string {
  try { const id = store.getItem(GUEST_KEY); if (validGuestId(id)) return id; } catch { /* fall through */ }
  const id = newGuestId(makeId);
  try { store.setItem(GUEST_KEY, id); } catch { /* session-only guest */ }
  return id;
}

export const validDeliberateAge = (age: unknown): age is number =>
  typeof age === 'number' && Number.isInteger(age) && age >= 6 && age <= 48;

export function sanitizeSession(raw: unknown): Session {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Session>;
  const outcomeReceiptIds = Array.isArray(s.outcomeReceiptIds)
    ? [...new Set(s.outcomeReceiptIds.slice(-OUTCOME_RECEIPT_LIMIT).filter(validOutcomeReceiptId))]
    : [];
  // A missing/invalid age is not a legacy deliberate age. Keep the
  // numeric placeholder internal, with ageKnown=false to prevent dispatch.
  // Valid numeric legacy ages without a flag retain their old encoding.
  const validAge = validDeliberateAge(s.ageMonths);
  return {
    ageMonths: typeof s.ageMonths === 'number' && Number.isInteger(s.ageMonths)
      ? Math.min(36, Math.max(6, s.ageMonths)) : DEFAULT_SESSION.ageMonths,
    track: TRACKS.includes(s.track as Track) ? s.track as Track : DEFAULT_SESSION.track,
    rung: Math.min(6, Math.max(1, Number.isFinite(Number(s.rung)) && s.rung!=null ? Math.round(Number(s.rung)) : DEFAULT_SESSION.rung)),
    interest: clean(s.interest, 120) ?? DEFAULT_SESSION.interest,
    ...(clean(s.materials, 80) ? { materials: clean(s.materials, 80) } : {}),
    note: clean(s.note, 240),
    ...(!validAge ? { ageKnown: false } : typeof s.ageKnown === 'boolean' ? { ageKnown: s.ageKnown } : {}),
    ...(validAge && Number.isFinite(Number(s.ageAsks)) && s.ageAsks != null ? { ageAsks: Math.min(9, Math.max(0, Math.round(Number(s.ageAsks)))) } : {}),
    constraints: clean(s.constraints, 160),
    ...(outcomeReceiptIds.length ? { outcomeReceiptIds } : {}),
  };
}
export function loadSession(store: KV): Session {
  try { return sanitizeSession(JSON.parse(store.getItem(SESSION_KEY) ?? 'null')); } catch { return { ...DEFAULT_SESSION }; }
}
export function saveSession(store: KV, s: Session): void {
  try { store.setItem(SESSION_KEY, JSON.stringify(sanitizeSession(s))); } catch { /* persistence is best-effort */ }
}
export function clearSession(store: KV): void { try { store.removeItem(SESSION_KEY); } catch { /* noop */ } }
export const CONVERSATION_KEY = 'playalong:conversation:v1';
export const NATIVE_RESET_KEY = 'playalong:native-reset:v1';
const resetMarker = (guestId: string) => JSON.stringify({ guestId });
// Start over (dist two-tap reset parity): clears age/interest/session and
// the saved conversation, but keeps the guest id — resetting play must not
// reset the per-guest live-reply quota identity.
export function resetAll(store: KV): Session {
  try { store.removeItem(SESSION_KEY); } catch { /* noop */ }
  try { store.removeItem(CONVERSATION_KEY); } catch { /* noop */ }
  return { ...DEFAULT_SESSION };
}
// Two-tap guard: first tap arms for 5s, second tap inside the window
// confirms; a stale arm re-arms instead of clearing by surprise.
export function resetTap(armedAt: number | null, now: number): { armedAt: number | null; confirmed: boolean } {
  if (armedAt != null && now - armedAt <= 5000) return { armedAt: null, confirmed: true };
  return { armedAt: now, confirmed: false };
}

// Share-link parity (dist applyShareLink/sharePlayLink): a recipient opening
// ?play=1&age=24&interest=trains starts at that age/interest instead of the
// default session. Anything else leaves the saved session untouched, and
// hostile params are clamped/stripped the same way dist does it.
export function parseShareLink(search: string, base: Session): Session | null {
  try {
    const q = new URLSearchParams(search || '');
    if (q.get('play') !== '1') return null;
    const age = Number(q.get('age'));
    if (!validDeliberateAge(age)) return null;
    const interest = clipUnicodeUnits(String(q.get('interest') || 'a favorite toy').replace(/[<>"']/g, '').trim(), 120) || 'a favorite toy';
    return sanitizeSession({ ...base, ageMonths: Math.min(36, Math.round(age)), interest, ageKnown: true });
  } catch { return null; }
}
export function sharePlayLink(session: Session, baseUrl: string): string {
  const s = sanitizeSession(session);
  if (s.ageKnown === false) return baseUrl;
  return baseUrl + '?play=1&age=' + s.ageMonths + '&interest=' + encodeURIComponent(s.interest || 'a favorite toy');
}

// Bounded conversation copy (dist persistConversation parity: last rows, size cap).
export interface Row { role: 'user' | 'assistant'; text: string; gameTitle?: string }
export function boundConversation(rows: readonly Row[], maxRows = 40, maxBytes = 79000): Row[] {
  // Local-only turns (safety / concern / privacy / PII / injection) and
  // their replies are never saved locally or backed up to the cloud.
  const limit = Number.isFinite(maxRows) ? Math.floor(maxRows) : 0;
  if (limit <= 0) return [];
  const kept: Row[] = [];
  const list = Array.isArray(rows) ? rows : [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const next = list[i + 1];
    const nextIsAssistant = Boolean(next && typeof next === 'object' && next.role === 'assistant');
    if (r?.role === 'user' && typeof r.text === 'string' && (localTurnSignal(r.text)
        || (nextIsAssistant && typeof next.text === 'string' && sensitiveReplySignal(next.text)))) {
      if (nextIsAssistant) i++;
      continue;
    }
    kept.push(r);
  }
  let out = kept.filter(r => r && (r.role === 'user' || r.role === 'assistant') && typeof r.text === 'string' && r.text.trim())
    .map(r => ({ role: r.role, text: clipUnicodeUnits(r.text, 1200), ...(clean(r.gameTitle, 120) ? { gameTitle: clean(r.gameTitle, 120) } : {}) }))
    .slice(-limit);
  while (out.length && JSON.stringify(out).length > maxBytes) out = out.slice(2);
  return out;
}

// Child mode (dist parity): big taps only, story rotates, All done ends,
// Grown-up view exits. Pure transitions; App renders.
export interface ChildState { on: boolean; story: string; storyVariant: number; againVariant: number }
export const CHILD_TAPS = [
  { label: '↻ Again!', prompt: 'Again again please!' },
  { label: '📖 Story please', prompt: 'Tell me a story please!' },
  { label: '✋ All done', prompt: 'All done. Stop please.' },
] as const;
export function enterChildMode(interest?: string, currentGame?: string): ChildState {
  // Open on the game the parent just got, not a story (parent-test fix);
  // Story please still rotates stories from there.
  const game = typeof currentGame === 'string' ? currentGame.trim() : '';
  return { on: true, storyVariant: 0, againVariant: 0, story: game || storyText({ start: 0, intake: { interest } }) };
}
export function childTap(c: ChildState, prompt: string, interest?: string): ChildState {
  if (!c || typeof c !== 'object' || !c.on) return c;
  const safePrompt = typeof prompt === 'string' ? prompt : '';
  const safeStoryVariant = typeof c.storyVariant === 'number' && Number.isFinite(c.storyVariant) && c.storyVariant >= 0
    ? Math.floor(c.storyVariant) : 0;
  const safeAgainVariant = typeof c.againVariant === 'number' && Number.isFinite(c.againVariant) && c.againVariant >= 0
    ? Math.floor(c.againVariant) : 0;
  if (/story/i.test(safePrompt)) { const v = safeStoryVariant + 1; return { ...c, storyVariant: v, story: storyText({ start: 0, intake: { interest } }, v) }; }
  if (/all done/i.test(safePrompt)) return { ...c, story: 'All done. Bye-bye! 👋' };
  const n = safeAgainVariant + 1;
  const lines = ['Again! “Look! Your turn. … What happens next?”', 'One more time, slower… “Look! Your turn.”', 'Your turn to lead! “Show me!”', 'Again, together this time! “Ready… go!”'];
  return { ...c, againVariant: n, story: lines[(n - 1) % lines.length] };
}
export function exitChildMode(c: ChildState): ChildState { return { ...c, on: false, story: '' }; }
export function sessionProgress(turns: number): string {
  return turns <= 0 ? 'Session: first game ready. Play, then tap what happened — or type anything.'
    : `Session: ${turns} turn${turns === 1 ? '' : 's'} played · next game is ready below.`;
}

// Native persistence with fallback: an async backend (AsyncStorage on
// iOS/Android, included in Expo Go) behind the sync KV interface the rest
// of the app uses. Reads serve from an in-memory cache hydrated at launch;
// writes update the cache immediately and write through async. Any backend
// failure (unavailable, quota, private mode) degrades to memory-only for
// the session instead of crashing or losing the current session.
export interface AsyncKV {
  getItem(k: string): Promise<string | null>;
  setItem(k: string, v: string): Promise<void>;
  removeItem(k: string): Promise<void>;
}
export interface ResilientStore extends KV {
  hydrate(keys?: string[]): Promise<'backend' | 'memory'>;
  ensureGuest(makeId: () => string): Promise<string | null>;
  resetProgress(): Promise<boolean>;
  readonly kind: () => 'backend' | 'memory';
}
export function createResilientStore(backend: AsyncKV | null): ResilientStore {
  const cache = new Map<string, string>();
  // Never write to an unread durable store. Memory-only callers can still
  // use the cache, but the native app does not mount until bootstrap succeeds.
  let degraded = true, hydrated = false, resetting = false, resetIncomplete = false;
  const pendingWrites = new Set<Promise<void>>();
  const fire = (p: Promise<unknown>) => {
    const receipt = p.then(() => {}, () => { degraded = true; });
    pendingWrites.add(receipt);void receipt.then(() => pendingWrites.delete(receipt));
  };
  async function resetProgress(): Promise<boolean> {
    const guestId = cache.get(GUEST_KEY);
    if (!backend || !hydrated || resetting || !validGuestId(guestId)) return false;
    const intent = resetMarker(guestId);
    resetting = true;resetIncomplete = true;
    try {
      await Promise.all(pendingWrites);
      const marker = await backend.getItem(NATIVE_RESET_KEY);
      if (await backend.getItem(GUEST_KEY) !== guestId || (marker !== null && marker !== intent)) return false;
      // Persist the explicit reset intent before clearing either progress key.
      // A restart can safely complete a partially acknowledged reset, never
      // publish a mixed old/new snapshot or recreate the guest identity.
      if (marker === null) await backend.setItem(NATIVE_RESET_KEY, intent);
      if (await backend.getItem(NATIVE_RESET_KEY) !== intent || await backend.getItem(GUEST_KEY) !== guestId) return false;
      await backend.removeItem(SESSION_KEY);
      await backend.removeItem(CONVERSATION_KEY);
      if (await backend.getItem(SESSION_KEY) !== null || await backend.getItem(CONVERSATION_KEY) !== null
          || await backend.getItem(GUEST_KEY) !== guestId) return false;
      await backend.removeItem(NATIVE_RESET_KEY);
      if (await backend.getItem(NATIVE_RESET_KEY) !== null) return false;
      cache.delete(SESSION_KEY);cache.delete(CONVERSATION_KEY);cache.delete(NATIVE_RESET_KEY);
      resetIncomplete = false;degraded = false;
      return true;
    } catch { return false; }
    finally { resetting = false; }
  }
  return {
    kind: () => degraded || resetIncomplete || resetting ? 'memory' : 'backend',
    async hydrate(keys = [GUEST_KEY, SESSION_KEY, CONVERSATION_KEY, NATIVE_RESET_KEY]) {
      if (resetting) return 'memory';
      degraded = true;hydrated = false;
      if (!backend) return 'memory';
      try {
        // Commit the whole snapshot only after all reads succeed. Null is
        // confirmed absence, not a failed or partially completed read.
        const snapshot = new Map<string, string | null>();
        for (const k of keys) {
          const v = await backend.getItem(k);
          if (v !== null && typeof v !== 'string') throw new Error('invalid storage read');
          snapshot.set(k, v);
        }
        for (const [k, v] of snapshot) {
          if (v === null) cache.delete(k); else cache.set(k, v);
        }
        hydrated = true;degraded = false;
        resetIncomplete = cache.has(NATIVE_RESET_KEY);
        return 'backend';
      } catch { return 'memory'; }
    },
    resetProgress,
    async ensureGuest(makeId) {
      if (!backend || degraded || resetting || resetIncomplete) return null;
      const existing = cache.get(GUEST_KEY);
      if (validGuestId(existing)) return existing;
      if (existing !== undefined) return null; // do not replace an unreadable identity
      const id = newGuestId(makeId);
      try {
        // Confirm the initial identity write before it can be used for a turn.
        await backend.setItem(GUEST_KEY, id);
        cache.set(GUEST_KEY, id);
        return id;
      } catch { degraded = true; return null; }
    },
    getItem: k => cache.get(k) ?? null,
    setItem: (k, v) => { if (resetting || resetIncomplete) return;cache.set(k, v); if (backend && !degraded) fire(backend.setItem(k, v)); },
    removeItem: k => { if (resetting || resetIncomplete) return;cache.delete(k); if (backend && !degraded) fire(backend.removeItem(k)); },
  };
}

// Native bootstrap is the only path that supplies a playable native runtime.
// It does not mint a guest after a failed read or persist a restore as a turn.
export interface NativeBootstrap { guestId: string; session: Session; conversation: Row[] }
export async function hydrateNativeSession(store: ResilientStore, makeId: () => string): Promise<NativeBootstrap | null> {
  if (await store.hydrate() !== 'backend') return null;
  // A previously confirmed reset must finish before any playable restore.
  const reset = store.getItem(NATIVE_RESET_KEY);
  if (reset !== null) {
    const guest = store.getItem(GUEST_KEY);
    if (!validGuestId(guest) || reset !== resetMarker(guest) || !await store.resetProgress()) return null;
  }
  let rows: Row[];
  let session: Session;
  try {
    const raw = JSON.parse(store.getItem(CONVERSATION_KEY) ?? '[]');
    if (!Array.isArray(raw)) return null;
    rows = boundConversation(raw).map(row => ({ ...row, text: row.text.trim() }));
    const savedSession = store.getItem(SESSION_KEY);
    if (savedSession !== null) {
      const parsed = JSON.parse(savedSession);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      session = sanitizeSession(parsed);
    } else session = { ...DEFAULT_SESSION };
  } catch { return null; } // preserve malformed original, never replace on startup
  const guestId = await store.ensureGuest(makeId);
  if (guestId === null) return null;
  return { guestId, session, conversation: rows };
}

// Restored assistant text has no live tool-call part. Preserve the exact title
// on its matching row and avoid writing a passive restore as a fresh turn.
export function retainConversationTitles(previous: readonly Row[], rows: readonly Row[]): Row[] {
  if (!Array.isArray(rows)) return [];
  const prev = Array.isArray(previous) ? previous : [];
  return rows.map((row, i) => {
    if (!row || typeof row !== 'object') return row;
    const old = prev[i];
    return !row.gameTitle && old && typeof old === 'object' && old.gameTitle && old.role === row.role && old.text === row.text
      ? { ...row, gameTitle: old.gameTitle } : row;
  });
}
export function saveNativeConversation(store: KV, previous: readonly Row[], rows: readonly Row[]): Row[] {
  const next = retainConversationTitles(previous, rows);
  const payload = JSON.stringify(boundConversation(next));
  if (payload !== JSON.stringify(boundConversation(previous))) {
    try { store.setItem(CONVERSATION_KEY, payload); } catch { /* best effort */ }
  }
  return next;
}

// Share button (dist parity: Share copies a link into this round). The
// builder existed with no UI wired to it, so a parent in the Expo app had
// no way to send the round to another caregiver. Pure helpers here; App
// does navigator.share/clipboard on web and RN Share on native.
export const LIVE_BASE_URL = 'https://playalong-nuf24ayg7a-uc.a.run.app/';
export function shareBaseUrl(platform: string, origin?: string): string {
  // Web shares its own origin (works on preview/custom domains too);
  // native has no origin, so share the live web round anyone can open
  // with no install or account.
  const trimmed = typeof origin === 'string' ? origin.trim() : '';
  if (platform === 'web' && trimmed) return trimmed.replace(/\/?$/, '/');
  return LIVE_BASE_URL;
}
export function shareMessage(session: Session, baseUrl: string): { title: string; text: string; url: string } {
  const s = sanitizeSession(session);
  const url = sharePlayLink(s, baseUrl);
  return {
    title: 'PlayAlong',
    text: s.ageKnown === false
      ? 'Play a quick game together. No install, just tap:'
      : `Play a quick game together — ${s.ageMonths} months, into ${s.interest || 'a favorite toy'}. No install, just tap:`,
    url,
  };
}

export function thinkingLabel(elapsedMs: number): string {
  if (elapsedMs < 900) return 'Thinking…';
  if (elapsedMs < 2500) return 'Thinking… picking one game for you.';
  if (elapsedMs < 6000) return 'Still thinking… almost there.';
  return 'Still working — you can keep playing, or tap Stop.';
}
