// Firestore sign-in sync controller (Lane C slice 2), pure and injected:
// cloud.ts supplies the real Firebase backend on web; tests supply a fake.
// Semantics mirror the legacy dist/cloud.mjs client, adapted to the
// assistant-ui app: verified signed-out guest snapshots are separate;
// only guest -> account transitions import when no cloud doc exists, cloud
// wins on later sign-ins, an unsynced pending copy that no longer matches
// the cloud revision surfaces a conflict (Load cloud / Keep mine) instead
// of silently overwriting either side, saves are debounced transactions
// through applyRecord, and delete is a tombstone. Local-only safety /
// concern / disengaged turns never enter the payload.
import { applyRecord, decodePayload, encodePayload, readRecord, type ApplyResult, type CloudRecord } from './cloudRecord.ts';
import { localTurnSignal, sensitiveReplySignal, medicalSignal, developmentalConcern, privacySignal, emergencySignal, dangerousMaterial, physicalDangerSignal, safetyMouthSignal, faceCoveringSignal, windowFallSignal } from './logic.ts';
import { DEFAULT_SESSION, type KV, type Row } from './state.ts';
import type { Session } from './transport.ts';
import { prepareErase,readEraseReceipt,eraseAcknowledged,finishErase,readEraseEpoch,abandonErase,abandonMarkerKey,prepareMarkerKey,reserveGuestErase,releaseGuestErase } from './erasure.ts';

export interface CloudBackend {
  onAuth(cb: (uid: string | null) => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  load(uid: string): Promise<unknown>; // raw doc data, null when absent
  transact(uid: string, fn: (old: unknown) => ApplyResult): Promise<CloudRecord>;
}

export type CloudStatus =
  | 'signed-out' | 'checking' | 'ready' | 'saved' | 'saving' | 'conflict' | 'failed' | 'deleted' | 'quarantined' | 'erasing' | 'erase-pending' | 'erase-local-pending' | 'erase-failed' | 'erase-refresh' | 'guest-erase-pending' | 'erase-keep-pending' | 'pending-review' | 'guest-erase-reserved';

export const CLOUD_STATUS_TEXT: Record<CloudStatus, string> = {
  'signed-out': 'Saved in this browser. Sign in with Google to back up your progress.',
  checking: 'Checking your saved progress…',
  ready: 'Signed in — new progress will be backed up.',
  saved: 'Saved — backed up to your Google account.',
  saving: 'Saving your backup…',
  conflict: 'Another device changed your progress. Your unsynced copy is still in this browser.',
  failed: 'Cloud save failed. An older local copy may remain if the latest change could not be stored. Make a fresh edit or reload cloud before leaving.',
  deleted: 'Deleted your saved progress.',
  'erase-refresh': 'Saved play changed or could not be verified. Reload the saved copy before playing.',
  'pending-review': 'An older queued copy was kept because a newer local change could not be confirmed. Choose Load cloud or Keep mine before backup.',
  'erase-keep-pending': 'Keeping recovery was not confirmed. Retry before leaving this page; if storage denied the request, the earlier erase may remain pending after reload.',
  'guest-erase-reserved': 'Guest erase preparation is pending. Keep the original recovery and reload before confirming a new erase.',
  'guest-erase-pending': 'Guest erasure is not confirmed. Retry or keep recovery before playing.',
  'erase-failed': 'Could not prepare erasure. Nothing was erased. Confirm again to retry.',
  erasing: 'Confirming erasure of saved play and local recovery copies…',
  'erase-pending': 'Erasure was not confirmed. Retry this account’s erase, or keep recovery and reload if saved play changed.',
  'erase-local-pending': 'Cloud progress was deleted. Local erasure is not confirmed; retry or keep recovery before playing.',
  quarantined: 'An old copy contains details that cannot safely be backed up. Its original has been preserved locally; the restored view omits those details.',
};

export interface LocalCopy { session: Session; conversation: Row[] }

// Drop local-only turns (safety/concern/dangerous/disengaged): the user row
// that triggered local routing plus the assistant reply that follows it.
// Those turns were never sent to the model and must not be backed up.
export function filterSyncRows(rows: readonly Row[]): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.role === 'user' && (localTurnSignal(r.text)
        || (rows[i + 1]?.role === 'assistant' && sensitiveReplySignal(rows[i + 1].text)))) {
      if (rows[i + 1]?.role === 'assistant') i++; // skip its local reply too
      continue;
    }
    out.push(r);
  }
  return out;
}

const pendingKey = (uid: string) => `playalong:cloud-pending:${uid}`;
const quarantineKey = (uid: string) => `playalong:cloud-quarantine:${uid}`;
const eraseKey = (uid: string) => `playalong:cloud-erase:${uid}`;
const transitionKey = (uid:string) => `playalong:cloud-pending-transition:${uid}`;
const eraseKeys = (uid: string) => [pendingKey(uid), quarantineKey(uid), transitionKey(uid)];
// Never interpret the old generic session/conversation keys as guest data:
// previous Expo versions also wrote cloud restores there.
export const VERIFIED_GUEST_KEY = 'playalong:verified-guest:v1';
const GUEST_ERASE_KEY = VERIFIED_GUEST_KEY+':erase';
const GUEST_RECOVERY_KEY = VERIFIED_GUEST_KEY+':recovery';
const guestEraseKeys = [VERIFIED_GUEST_KEY,GUEST_RECOVERY_KEY];

export interface CloudSync {
  start(): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  capture(copy: LocalCopy, generation: number): void;
  readonly generation: () => number;
  flush(): Promise<void>;
  retry(): Promise<void>;
  readonly ready: (generation: number) => boolean;
  readonly viewReady: (generation: number) => boolean;
  loadCloud(): Promise<void>; // conflict resolution: discard pending, take cloud
  keepMine(): Promise<void>; // conflict resolution: rebase pending onto cloud
  deleteProgress(): Promise<void>;
  eraseProgress(generation: number): Promise<void>; // explicitly confirmed complete account erasure
  eraseGuestProgress(generation: number): Promise<boolean>;
  canEraseProgress(): boolean;
  refreshEraseScope(): void;
  eraseIntentToken(): string|null;
  abandonEraseIntent(generation: number, token?: string|null): Promise<void>;
  resetRecovery(generation: number): void; // only redundant verified recovery in the active account
  readonly status: () => CloudStatus;
  readonly signedIn: () => boolean;
}

export function createCloudSync(opts: {
  backend: CloudBackend;
  store: KV;
  applyRemote: (copy: LocalCopy | null, generation: number, guest: boolean) => void;
  onStatus?: (status: CloudStatus) => void;
  debounceMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}): CloudSync {
  const debounceMs = opts.debounceMs ?? 800;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? (t => clearTimeout(t as ReturnType<typeof setTimeout>));
  let status: CloudStatus = 'signed-out';
  let uid: string | null = null;
  let epoch = 0;
  let generation = 0;
  let authKnown = false;
  let accountReady = false,accountVerified=false;
  let accountEpoch: number|null=null,guestEpoch: number|null=null,guestEraseBusy=false,guestReadBlocked=false;
  let revision = 0;
  let saved = '';
  let safeRestoreProjection: string | null = null; // a sanitized restore alone is never a write
  let latest: string | null = null;
  let pendingMutationBlocked = false; // failed local transition cannot resend an older queued value
  let running = false;
  let uncertain = false; // an attempted save may have committed without acknowledgement
  type GuestImport = {payload:string;raw:string;epoch:number};
  let restoreIntent: { discardPending: boolean; guestImport: GuestImport | null } | null = null;
  let deleting = false;
  let resolving = false;
  let timer: unknown = null;
  const localKeepRequests=new Set<string>();

  const setStatus = (s: CloudStatus) => { status = s; opts.onStatus?.(s); };
  const current = (e: number, u: string) => epoch === e && uid === u;
  const scopeLive = (marker:string,expected:number|null) => {
    try{return !localKeepRequests.has(marker)&&expected!==null&&readEraseEpoch(opts.store,marker)===expected&&opts.store.getItem(marker)===null&&opts.store.getItem(abandonMarkerKey(marker))===null;}
    catch{return false;}
  };
  const guestPreparing=()=>{try{return opts.store.getItem(prepareMarkerKey(GUEST_ERASE_KEY))!==null;}catch{return true;}};
  const guestLive=()=>{try{return !guestPreparing()&&scopeLive(GUEST_ERASE_KEY,guestEpoch);}catch{return false;}};
  const verifiedGuestRaw=(raw:string,payload:string)=>{try{const v=JSON.parse(raw);return v?.provenance==='guest'&&typeof v.payload==='string'&&JSON.stringify({provenance:'guest',payload:v.payload})===raw&&canonicalGuest(v.payload)===payload;}catch{return false;}};
  const importLive=(intent:GuestImport)=>{try{return guestLive()&&guestEpoch===intent.epoch&&opts.store.getItem(VERIFIED_GUEST_KEY)===intent.raw&&verifiedGuestRaw(intent.raw,intent.payload);}catch{return false;}};
  const accountLive=(u:string)=>scopeLive(eraseKey(u),accountEpoch);
  const viewReady = (g: number) => authKnown && generation === g &&
    (uid === null ? !guestEraseBusy&&!guestReadBlocked&&guestLive() : accountReady&&accountLive(uid));
  const ready = (g: number) => viewReady(g)&&status!=='pending-review';
  // A pending payload is replayable only if it is the exact current canonical
  // encoding, with no recognized private free-text in its saved fields.
  const privateText = (text: string, assistant = false): boolean => medicalSignal(text)
    || (developmentalConcern(text) && (!assistant || /\b(?:developmental|milestones?|speech|talking|walking|words?|diagnos\w*|autism|pediatrician)\b/i.test(text))) || privacySignal(text)
    || emergencySignal(text) || !!dangerousMaterial(text) || physicalDangerSignal(text)
    || safetyMouthSignal(text) || faceCoveringSignal(text) || windowFallSignal(text) || sensitiveReplySignal(text)
    || /\b(?:full name|home address|(?:his|her|their|my child(?:'s)?) name is|phone number|email address|date of birth)\b/i.test(text);
  const eligiblePayload = (payload: string): boolean => {
    try {
      const copy = decode(payload);
      if (!copy || encode(copy) !== payload) return false;
      const { interest, materials, note, constraints } = copy.session;
      return ![interest, materials, note, constraints].some(v => typeof v === 'string' && privateText(v))
        && !copy.conversation.some(row => privateText(row.text, row.role === 'assistant') || (row.gameTitle && privateText(row.gameTitle, true)));
    } catch { return false; }
  };
  // Preserve exact original bytes in a UID-bound local-only list, then
  // remove the active slot only after verified storage readback. Neither
  // a failed write nor a changed original can become a silent discard.
  const quarantineRaw = (u: string, raw: string, removeMatching=true) => {
    const key = quarantineKey(u);
    const existing = JSON.parse(opts.store.getItem(key) ?? '[]') as unknown;
    if (!Array.isArray(existing) || !existing.every(v => typeof v === 'string')) throw new Error('invalid quarantine storage');
    const next = JSON.stringify(existing.includes(raw) ? existing : [...existing, raw]);
    opts.store.setItem(key, next);
    if (opts.store.getItem(key) !== next) throw new Error('quarantine write unconfirmed');
    if (removeMatching && opts.store.getItem(pendingKey(u)) === raw) {
      opts.store.removeItem(pendingKey(u));
      if (opts.store.getItem(pendingKey(u)) !== null) throw new Error('pending changed during quarantine');
    }
  };
  // Recovery is not ordinary progress. No age/shape heuristic proves an
  // original obsolete: only an exact canonical safe payload acknowledged
  // by this account at a known revision is redundant. Unknown originals
  // (including malformed/private ones) remain recoverable byte-for-byte.
  const clearResolvedRecovery = (u: string, payload: string, rev: number) => {
    if (!payload || rev < 1 || !eligiblePayload(payload)) return;
    const key = quarantineKey(u);
    try {
      const raw = opts.store.getItem(key);
      if (raw === null) return;
      const rows = JSON.parse(raw) as unknown;
      if (!Array.isArray(rows) || !rows.every(row => typeof row === 'string')) return;
      const keep = rows.filter(row => {
        try {
          const prior = JSON.parse(row);
          return !(prior && Object.keys(prior).length === 2 && prior.payload === payload
            && JSON.stringify({ payload: prior.payload, base: prior.base }) === row
            && Number.isSafeInteger(prior.base) && prior.base >= 0 && prior.base <= rev);
        } catch { return true; }
      });
      if (keep.length === rows.length || opts.store.getItem(key) !== raw) return;
      if (keep.length) opts.store.setItem(key, JSON.stringify(keep));
      else opts.store.removeItem(key);
    } catch { /* failed cleanup isn't permission to discard anything else */ }
  };
  const quarantinedCloudMatch = (u: string, payload: string): boolean => {
    if (!payload) return false;
    try {
      const originals = JSON.parse(opts.store.getItem(quarantineKey(u)) ?? '[]');
      return Array.isArray(originals) && originals.some(raw => {
        try {
          const prior = JSON.parse(raw);
          return prior?.payload === payload;
        } catch { return false; }
      });
    } catch { return false; }
  };
  const readPending = (u: string): { pending: { payload: string; base: number } | null; quarantined: boolean } => {
    const raw = opts.store.getItem(pendingKey(u));
    if (raw === null) return { pending: null, quarantined: false };
    try {
      const value = JSON.parse(raw) as { payload?: unknown; base?: unknown } | null;
      if (value && Object.keys(value).length === 2 && typeof value.payload === 'string'
        && Number.isSafeInteger(value.base) && (value.base as number) >= 0
        && JSON.stringify({payload:value.payload,base:value.base})===raw && eligiblePayload(value.payload))
        return { pending: { payload: value.payload, base: value.base as number }, quarantined: false };
    } catch { /* uncertain bytes stay local */ }
    quarantineRaw(u, raw);
    if (opts.store.getItem(pendingKey(u)) !== null) throw new Error('pending changed during quarantine');
    return { pending: null, quarantined: true };
  };
  // The pending slot can change after restore (another tab or storage
  // corruption). Quarantine uncertain bytes before any overwrite or clear.
  const writePending = (u: string, payload: string, base: number) => {
    readPending(u);
    const raw = JSON.stringify({ payload, base });
    opts.store.setItem(pendingKey(u), raw);
    if (opts.store.getItem(pendingKey(u)) !== raw) throw new Error('pending write unconfirmed');
  };
  const clearPending = (u: string) => {
    readPending(u);
    opts.store.removeItem(pendingKey(u));
    if (opts.store.getItem(pendingKey(u)) !== null) throw new Error('pending clear unconfirmed');
  };
  // Non-content durable fence for a newer pending edit. If even this
  // marker cannot be stored, restart cannot distinguish failed new intent.
  const transitionRaw=(u:string)=>opts.store.getItem(transitionKey(u));
  const knownTransition=(u:string,raw:string)=>{
    try{const v=JSON.parse(raw);return v?.uid===u&&Number.isSafeInteger(v.epoch)&&v.epoch>=0
      &&typeof v.id==='string'&&/^[0-9a-f-]{36}$/.test(v.id)
      &&JSON.stringify({uid:v.uid,epoch:v.epoch,id:v.id})===raw;}catch{return false;}
  };
  const clearTransition=(u:string,raw:string)=>{
    if(transitionRaw(u)!==raw)throw Error('Pending transition changed');
    if(!knownTransition(u,raw))quarantineRaw(u,raw,false);
    if(transitionRaw(u)!==raw)throw Error('Pending transition changed');
    opts.store.removeItem(transitionKey(u));
    if(transitionRaw(u)!==null)throw Error('Pending transition unconfirmed');
  };
  const preserveInterrupted=(u:string)=>{
    const fence=transitionRaw(u);if(fence===null)return false;
    const raw=opts.store.getItem(pendingKey(u));if(raw!==null)quarantineRaw(u,raw);
    clearTransition(u,fence);return true;
  };
  const beginTransition=(u:string)=>{
    if(!accountLive(u)||accountEpoch===null)throw Error('Pending scope changed');
    preserveInterrupted(u);
    const raw=JSON.stringify({uid:u,epoch:accountEpoch,id:crypto.randomUUID()});
    opts.store.setItem(transitionKey(u),raw);
    if(transitionRaw(u)!==raw)throw Error('Pending transition unconfirmed');
    return raw;
  };
  const encode = (copy: LocalCopy) => encodePayload(copy.session, filterSyncRows(copy.conversation));
  const empty = encode({ session: DEFAULT_SESSION, conversation: [] });
  const decode = (payload: string) => decodePayload({ revision: 0, payload, deleted: false });
  // Check every authoritative nonempty payload, not just a matching pending
  // copy. Preserve the exact original locally before presenting a safe view.
  // Cloud is not migrated by restore; only a subsequent explicit edit saves.
  const quarantineCloud = (u: string, cloud: CloudRecord): boolean => {
    if (cloud.deleted || !cloud.payload || eligiblePayload(cloud.payload)) return false;
    if (!quarantinedCloudMatch(u, cloud.payload))
      quarantineRaw(u, JSON.stringify({ payload: cloud.payload, base: cloud.revision }));
    return true;
  };
  const restoreView = (cloud: CloudRecord, quarantined: boolean): LocalCopy | null => {
    const copy = decodePayload(cloud);
    safeRestoreProjection = null;
    if (!copy || !quarantined || eligiblePayload(cloud.payload)) return copy;
    const raw = JSON.parse(cloud.payload) as { conversation?: Row[] };
    const rawRows = Array.isArray(raw.conversation) ? raw.conversation : [];
    const sources = rawRows.filter((r, i) => r?.role === 'user' && typeof r.text === 'string'
      && (localTurnSignal(r.text) || privateText(r.text)
        || (rawRows[i+1]?.role === 'assistant' && privateText(rawRows[i+1].text, true)))).map(r => r.text.toLowerCase());
    const unsafe = (text: string | undefined) => !!text && (privateText(text) || sources.some(source => source.includes(text.toLowerCase())));
    const session = { ...copy.session };
    if (unsafe(session.interest)) session.interest = DEFAULT_SESSION.interest;
    if (unsafe(session.materials)) delete session.materials;
    if (unsafe(session.note)) delete session.note;
    if (unsafe(session.constraints)) delete session.constraints;
    const rows: Row[] = [];
    for (let i = 0; i < copy.conversation.length; i++) {
      const row = copy.conversation[i];
      const next = copy.conversation[i + 1];
      const paired = row.role === 'user' && next?.role === 'assistant'
        && (privateText(next.text, true) || unsafe(next.gameTitle));
      if ((row.role === 'user' && localTurnSignal(row.text)) || privateText(row.text, row.role === 'assistant') || unsafe(row.gameTitle) || paired) {
        if (row.role === 'user' && copy.conversation[i + 1]?.role === 'assistant') i++;
        continue;
      }
      rows.push(row);
    }
    const visible = { session, conversation: rows };
    safeRestoreProjection = encode(visible);
    return visible;
  };
  const canonicalGuest = (payload: string): string | null => {
    try {
      const copy = decode(payload);
      if (!copy) return null;
      const value = encode(copy);
      return value === empty ? null : value;
    } catch { return null; }
  };
  let guestPayload: string | null = null;
  const readGuest=()=>{
    guestPayload=null;guestEpoch=null;guestReadBlocked=true;
    try {
      guestEpoch=readEraseEpoch(opts.store,GUEST_ERASE_KEY);
      if(guestPreparing()||opts.store.getItem(GUEST_ERASE_KEY)!==null||opts.store.getItem(abandonMarkerKey(GUEST_ERASE_KEY))!==null)return false;
      const raw=JSON.parse(opts.store.getItem(VERIFIED_GUEST_KEY)??'null');
      if(raw!==null){
        if(raw?.provenance!=='guest'||typeof raw.payload!=='string'||!decode(raw.payload))return false;
        guestPayload=canonicalGuest(raw.payload);
      }
      guestReadBlocked=false;return true;
    }catch{return false;}
  };
  readGuest();
  const saveGuest = (copy: LocalCopy) => {
    guestPayload = canonicalGuest(encode(copy));
    try {
      if (guestPayload) opts.store.setItem(VERIFIED_GUEST_KEY, JSON.stringify({ provenance: 'guest', payload: guestPayload }));
      else opts.store.removeItem(VERIFIED_GUEST_KEY);
    } catch { /* verified current guest remains in memory */ }
  };
  const replaceView = (copy: LocalCopy | null, guest: boolean) => {
    opts.applyRemote(copy, ++generation, guest);
  };
  const requireCurrent = (e: number, u: string) => {
    if (!current(e, u)) throw new Error('stale account scope');
  };

  const noEraseIntent = (u: string) => accountLive(u);
  const keepExists=(marker:string)=>{if(localKeepRequests.has(marker))return true;try{return opts.store.getItem(abandonMarkerKey(marker))!==null;}catch{return false;}};
  const markerExists=(marker:string)=>{try{return opts.store.getItem(marker)!==null||opts.store.getItem(abandonMarkerKey(marker))!==null||(marker===GUEST_ERASE_KEY&&guestPreparing());}catch{return false;}};
  const pendingEraseStatus=(marker:string,local=false,guest=false):CloudStatus=>keepExists(marker)?'erase-keep-pending':guest&&guestPreparing()?'guest-erase-reserved':guest?'guest-erase-pending':local?'erase-local-pending':'erase-pending';
  const pauseForErase = () => {
    latest=null;accountReady=false;accountVerified=false;safeRestoreProjection=null;
    if(timer!=null){clearTimer(timer);timer=null;}
    replaceView(null,false);setStatus(uid&&markerExists(eraseKey(uid))?pendingEraseStatus(eraseKey(uid)):'erase-refresh');
  };
  const refreshEraseScope = () => {
    if(!authKnown||deleting||guestEraseBusy)return;
    if(uid!==null){
      if(accountReady&&!accountLive(uid)||(status==='erase-pending'||status==='erase-keep-pending')&&!markerExists(eraseKey(uid))){
        epoch++;running=false;uncertain=false;resolving=false;pauseForErase();
      }
    }else if(status==='guest-erase-reserved'&&!guestPreparing()){
      restoreGuest();
    }else if(!guestLive()&&status!=='guest-erase-pending'&&status!=='erase-keep-pending'&&status!=='guest-erase-reserved'){
      guestPayload=null;replaceView(null,true);
      setStatus(markerExists(GUEST_ERASE_KEY)?pendingEraseStatus(GUEST_ERASE_KEY,false,true):'erase-refresh');
    }
  };
  const restoreGuest=()=>{
    const ok=readGuest();guestEraseBusy=false;
    replaceView(ok&&guestPayload?decode(guestPayload):null,true);
    setStatus(ok?'signed-out':markerExists(GUEST_ERASE_KEY)?pendingEraseStatus(GUEST_ERASE_KEY,false,true):'failed');
  };
  const eraseGuest=async(retry=false):Promise<boolean>=>{
    if(!authKnown||uid!==null||guestEraseBusy||(!retry&&!guestLive()))return false;
    const e=epoch;let reservation:string|null=null;
    const check=()=>{if(!authKnown||uid!==null||epoch!==e||(reservation!==null&&opts.store.getItem(prepareMarkerKey(GUEST_ERASE_KEY))!==reservation))throw Error('stale guest scope');};
    if(keepExists(GUEST_ERASE_KEY)){setStatus('erase-keep-pending');return false;}
    guestEraseBusy=true;setStatus('erasing');
    try{
      check();
      reservation=reserveGuestErase(opts.store,GUEST_ERASE_KEY,retry?readEraseEpoch(opts.store,GUEST_ERASE_KEY):guestEpoch!);
      if(retry&&opts.store.getItem(GUEST_ERASE_KEY)===null){
        if(guestEraseKeys.some(k=>opts.store.getItem(k)!==null))throw Error('Guest erase intent unavailable');
      }else{
        const expected={epoch:retry?readEraseEpoch(opts.store,GUEST_ERASE_KEY):guestEpoch!,marker:retry?opts.store.getItem(GUEST_ERASE_KEY):null};
        const receipt=await prepareErase(opts.store,GUEST_ERASE_KEY,guestEraseKeys,'guest',0,false,check,expected);
        await finishErase(opts.store,GUEST_ERASE_KEY,guestEraseKeys,receipt,check);
      }
      check();releaseGuestErase(opts.store,GUEST_ERASE_KEY,reservation);reservation=null;guestEpoch=readEraseEpoch(opts.store,GUEST_ERASE_KEY);guestPayload=null;guestReadBlocked=false;
      guestEraseBusy=false;replaceView(null,true);setStatus('signed-out');return true;
    }catch{
      if(reservation!==null)try{releaseGuestErase(opts.store,GUEST_ERASE_KEY,reservation);}catch{}
      if(authKnown&&uid===null&&epoch===e)setStatus(markerExists(GUEST_ERASE_KEY)?pendingEraseStatus(GUEST_ERASE_KEY,false,true):'erase-refresh');
      return false;
    }finally{if(epoch===e)guestEraseBusy=false;}
  };
  const canEraseProgress=()=>uid!==null&&accountVerified&&!running&&!deleting&&!resolving&&accountLive(uid);
  async function flush(): Promise<void> {
    const u = uid; const e = epoch;
    if (!u || !accountReady || running || deleting || resolving || pendingMutationBlocked || status === 'conflict' || status === 'pending-review' || !latest) return;
    running = true;
    try {
      while (current(e, u) && !deleting && latest && (latest !== saved || uncertain)) {
        const value = latest; const base = revision;
        if(!noEraseIntent(u)){pauseForErase();return;}
        if(transitionRaw(u)!==null){latest=null;accountReady=false;restoreIntent={discardPending:false,guestImport:null};setStatus('failed');return;}
        const replay = readPending(u);
        if (replay.quarantined || !eligiblePayload(value)) {
          if (!replay.quarantined) quarantineRaw(u, JSON.stringify({ payload: value, base }));
          latest = null; uncertain = false;
          setStatus('quarantined'); return;
        }
        if (replay.pending && (replay.pending.payload !== value || replay.pending.base !== base))
          throw new Error('pending copy changed before flush');
        uncertain = true;
        setStatus('saving');
        const out = await opts.backend.transact(u, old => {
          requireCurrent(e, u);
          if(!noEraseIntent(u)||transitionRaw(u)!==null)throw new Error('Account or pending scope changed');
          return applyRecord(old, { revision: base, payload: value, deleteProgress: false });
        });
        if (!current(e, u)) return;
        revision = out.revision; saved = out.payload; safeRestoreProjection = null;
        uncertain = false;
        if(!noEraseIntent(u)){pauseForErase();return;}
        if(pendingMutationBlocked)return;
        if(transitionRaw(u)!==null){latest=null;accountReady=false;restoreIntent={discardPending:false,guestImport:null};setStatus('failed');return;}
        if (latest === saved) { latest = null; clearPending(u); }
        else if (latest !== null) writePending(u, latest, revision);
        setStatus('saved');
      }
    } catch (err) {
      if (current(e, u)) {
        setStatus((err as { code?: string })?.code === 'progress-conflict' ? 'conflict' : 'failed');
      }
    } finally { if (current(e, u)) running = false; }
  }

  async function eraseAccount(u: string, e: number, retry = false): Promise<void> {
    if (!current(e,u) || running || deleting || resolving || (!retry && !canEraseProgress())) {refreshEraseScope();return;}
    const wasReady=accountReady;
    deleting=true;accountReady=false;setStatus('erasing');
    let acknowledged=false,transactionAttempted=false;
    try {
      const check=()=>requireCurrent(e,u), marker=eraseKey(u), keys=eraseKeys(u);
      if(keepExists(marker))throw Error('Keep recovery pending');
      if(retry&&opts.store.getItem(marker)===null){
        // No durable intent: never create a fresh destructive request from Retry.
        const cloud=readRecord(await opts.backend.load(u));check();
        if(!cloud.deleted||cloud.revision!==revision||keys.some(k=>opts.store.getItem(k)!==null))
          throw new Error('Erase intent unavailable');
        accountEpoch=readEraseEpoch(opts.store,marker);accountReady=true;accountVerified=true;replaceView(null,false);setStatus('deleted');return;
      }
      const expected={epoch:retry?readEraseEpoch(opts.store,marker):accountEpoch!,marker:retry?opts.store.getItem(marker):null};
      const receipt=await prepareErase(opts.store,marker,keys,u,revision,revision>0&&saved==='',check,expected);
      check();
      let cloud=readRecord(await opts.backend.load(u));check();
      if (!eraseAcknowledged(receipt,cloud)) {
        if (cloud.revision!==receipt.intent.revision || cloud.deleted!==receipt.intent.deleted)
          throw new Error('Account changed since erase confirmation');
        if(readEraseEpoch(opts.store,marker)!==receipt.intent.epoch||opts.store.getItem(marker)!==receipt.raw||opts.store.getItem(abandonMarkerKey(marker))!==null)throw new Error('Erase scope changed');
        transactionAttempted=true;
        cloud=readRecord(await opts.backend.transact(u,old=>{
          check();
          if(opts.store.getItem(marker)!==receipt.raw||readEraseEpoch(opts.store,marker)!==receipt.intent.epoch||opts.store.getItem(abandonMarkerKey(marker))!==null)throw new Error('Local erase intent changed');
          return applyRecord(old,{revision:receipt.intent.revision,payload:'',deleteProgress:true});
        }));check();
      }
      if(!eraseAcknowledged(receipt,cloud))throw new Error('Account erasure unconfirmed');
      acknowledged=true;revision=cloud.revision;saved='';latest=null;uncertain=false;safeRestoreProjection=null;
      await finishErase(opts.store,marker,keys,receipt,check);check();accountEpoch=readEraseEpoch(opts.store,marker);
      pendingMutationBlocked=false;accountReady=true;accountVerified=true;replaceView(null,false);setStatus('deleted');
    } catch {
      if(current(e,u)){
        // A confirmed absent marker before any transaction is safe to abandon;
        // a new erase requires another explicit user confirmation.
        let absent=false;
        if(!retry&&!transactionAttempted&&!acknowledged){try{absent=!markerExists(eraseKey(u));}catch{}}
        if(absent){accountReady=wasReady;setStatus(wasReady?'erase-failed':'failed');}
        else setStatus(pendingEraseStatus(eraseKey(u),acknowledged));
      }
    }
    finally {if(current(e,u))deleting=false;}
  }

  async function load(u: string, e: number, discardPending = false, guestImport: GuestImport | null = null): Promise<void> {
    accountReady = false;accountVerified=false;
    restoreIntent = { discardPending, guestImport };
    setStatus('checking');
    try {
      const loadedEpoch=readEraseEpoch(opts.store,eraseKey(u));
      const cloud = readRecord(await opts.backend.load(u));
      if (!current(e, u)) return;
      revision = cloud.revision; saved = cloud.payload;
      uncertain = false;
      const eraseRaw=opts.store.getItem(eraseKey(u));
      if(keepExists(eraseKey(u))){setStatus('erase-keep-pending');return;}
      if(eraseRaw!==null){
        // A durable explicit erase intent suppresses pending replay on reload,
        // even if the original transaction acknowledgement was lost.
        let acknowledged=false;
        try {
          const receipt=readEraseReceipt(eraseRaw,u,eraseKeys(u).length);
          if(eraseAcknowledged(receipt,cloud)){
            acknowledged=true;
            await finishErase(opts.store,eraseKey(u),eraseKeys(u),receipt,()=>requireCurrent(e,u));
            requireCurrent(e,u);accountEpoch=readEraseEpoch(opts.store,eraseKey(u));latest=null;pendingMutationBlocked=false;accountReady=true;accountVerified=true;
            replaceView(null,false);setStatus('deleted');return;
          }
        }catch{}
        if(current(e,u))setStatus(pendingEraseStatus(eraseKey(u),acknowledged));
        return;
      }
      if(readEraseEpoch(opts.store,eraseKey(u))!==loadedEpoch){pauseForErase();return;}
      accountEpoch=loadedEpoch;accountVerified=true;
      const interrupted=transitionRaw(u);
      const restored = readPending(u);
      pendingMutationBlocked = false;
      let pending = discardPending ? null : restored.pending;
      if(interrupted!==null){
        if(!discardPending&&pending&&pending.payload!==cloud.payload&&!(cloud.deleted&&pending.base<cloud.revision)){
          latest=pending.payload;replaceView(decode(pending.payload),false);accountReady=true;setStatus('pending-review');return;
        }
        if(preserveInterrupted(u))restored.quarantined=true;
        pending=null;
      }
      // A newer deletion is authoritative over older pending content.
      if (cloud.deleted && pending && pending.base < cloud.revision) { clearPending(u); pending = null; }
      if (pending?.payload === cloud.payload || (discardPending && restored.pending)) clearPending(u);
      if (pending && pending.payload !== cloud.payload) {
        // Unsynced local copy: keep it visible, never silently overwrite.
        latest = pending.payload;
        replaceView(decodePayload({ revision: pending.base, payload: pending.payload, deleted: false }), false);
        accountReady = true;
        if (cloud.revision !== pending.base) { setStatus('conflict'); return; }
        setStatus('saving');
        await flush();
        return;
      }
      latest = null;
      if (cloud.revision === 0 && guestImport && importLive(guestImport) && eligiblePayload(guestImport.payload) && !discardPending && !restored.quarantined) {
        // Import directly, with no replayable account pending copy: a guest
        // erasure reservation can invalidate the source while tx.get awaits.
        const source=guestImport;
        setStatus('saving');
        running=true;
        let out:CloudRecord;
        try{out=await opts.backend.transact(u,old=>{
          requireCurrent(e,u);
          if(!accountLive(u)||!importLive(source)||transitionRaw(u)!==null||opts.store.getItem(pendingKey(u))!==null)
            throw Error('Guest import scope changed');
          return applyRecord(old,{revision:0,payload:source.payload,deleteProgress:false});
        });}finally{if(current(e,u))running=false;}
        requireCurrent(e,u);
        if(!accountLive(u)) {pauseForErase();return;}
        // Already committed account data is independent of later guest erase.
        revision=out.revision;saved=out.payload;
        replaceView(decodePayload(out),false);accountReady=true;setStatus('saved');
        return;
      }
      if (discardPending) clearResolvedRecovery(u, cloud.payload, cloud.revision);
      const cloudQuarantined = quarantineCloud(u, cloud);
      const quarantined = restored.quarantined || cloudQuarantined;
      replaceView(restoreView(cloud, quarantined), false);
      accountReady = true;
      setStatus(quarantined ? 'quarantined' : cloud.deleted ? 'deleted' : cloud.revision === 0 ? 'ready' : 'saved');
    } catch {
      if (current(e, u)) setStatus('failed');
    }
  }

  return {
    status: () => status,
    signedIn: () => uid != null,
    generation: () => generation,
    ready,viewReady,canEraseProgress,refreshEraseScope,
    async retry() {
      const u = uid; const e = epoch;
      if(!u){if(status==='guest-erase-pending')await eraseGuest(true);else if(status==='erase-refresh'||status==='failed')restoreGuest();return;}
      if(status==='erase-refresh'){await load(u,e);return;}
      if(u&&(status==='erase-pending'||status==='erase-local-pending')){await eraseAccount(u,e,true);return;}
      if (!u || status !== 'failed' || running || deleting || resolving || pendingMutationBlocked) return;
      if (!accountReady && restoreIntent) {
        const { discardPending, guestImport } = restoreIntent;
        await load(u, e, discardPending, guestImport);
      } else if (accountReady) await flush();
    },
    start() {
      const stop = opts.backend.onAuth(next => {
        if (authKnown && next === uid) return;
        // A guest erase reserves this controller synchronously, before its
        // fingerprint await can publish the durable intent marker. Do not
        // capture that guest for import even if auth changes before then.
        let guestImport:GuestImport|null=null;
        if(authKnown&&uid===null&&!guestEraseBusy&&!guestReadBlocked&&guestLive()&&guestPayload&&guestEpoch!==null){
          try{const raw=opts.store.getItem(VERIFIED_GUEST_KEY);if(raw!==null&&verifiedGuestRaw(raw,guestPayload))guestImport={payload:guestPayload,raw,epoch:guestEpoch};}catch{}
        }
        if (uid && accountReady && !running && !uncertain && !deleting && !resolving)
          try{if(noEraseIntent(uid))clearResolvedRecovery(uid, saved, revision);}catch{}
        authKnown = true;
        epoch++; uid = next; revision = 0; accountEpoch=null;guestEraseBusy=false;saved = ''; latest = null; pendingMutationBlocked = false; safeRestoreProjection = null;
        running = false; uncertain = false; restoreIntent = null;
        deleting = false; resolving = false; accountReady = false;accountVerified=false;
        if (timer != null) { clearTimer(timer); timer = null; }
        if (!next) {
          if(!guestLive()||guestReadBlocked)restoreGuest();
          else{replaceView(guestPayload ? decode(guestPayload) : null, true);setStatus('signed-out');}
          return;
        }
        // Clear account/guest UI before waiting for the new account load.
        setStatus('checking');
        replaceView(null, false);
        void load(next, epoch, false, guestImport);
      });
      return () => {
        epoch++; generation++; uid = null; authKnown = false; accountReady = false;accountVerified=false;
        if (timer != null) { clearTimer(timer); timer = null; }
        stop();
      };
    },
    async signIn() {
      const e = epoch;
      try { await opts.backend.signIn(); }
      catch { if (epoch === e && !uid) setStatus('failed'); }
    },
    async signOut() {
      try { await opts.backend.signOut(); } catch { /* auth listener owns state */ }
    },
    capture(copy, viewGeneration) {
      if (!ready(viewGeneration)) {if(viewGeneration===generation)refreshEraseScope();return;}
      const u = uid; const e = epoch;
      if (!u) {
        try { saveGuest(copy); } catch { /* invalid local state */ }
        return;
      }
      if (!accountReady || deleting || resolving || status === 'conflict' || status === 'pending-review' || status === 'checking') return;
      try{if(!noEraseIntent(u)){pauseForErase();return;}}catch{accountReady=false;restoreIntent={discardPending:false,guestImport:null};setStatus('failed');return;}
      let payload: string;
      try { payload = encode(copy); } catch { return; }
      const matchesSaved = payload === saved || payload === safeRestoreProjection || (payload === empty && saved === '');
      if (matchesSaved && !running && !uncertain) {
        // A proven-unsent edit reverted to the confirmed cloud: cancel
        // its pending copy and debounce, not merely the last capture.
        try { const fence=beginTransition(u);clearPending(u);clearTransition(u,fence); }
        catch { latest = null; pendingMutationBlocked = true; if (timer != null) { clearTimer(timer); timer = null; } setStatus('failed'); return; }
        latest = null;
        pendingMutationBlocked = false;
        if (timer != null) { clearTimer(timer); timer = null; }
        return;
      }
      // Inflight or uncertain saves need an ordered correction rather
      // than discarding the user's revert. The revision fence still applies.
      try { const fence=beginTransition(u);writePending(u, payload, revision);clearTransition(u,fence); }
      catch { latest = null; pendingMutationBlocked = true; if (timer != null) { clearTimer(timer); timer = null; } setStatus('failed'); return; }
      pendingMutationBlocked = false;
      latest = payload;
      if (timer != null) clearTimer(timer);
      timer = setTimer(() => {
        if (!current(e, u) || viewGeneration !== generation) return;
        timer = null; void flush();
      }, debounceMs);
    },
    flush,
    async loadCloud() {
      const u = uid; if (!u || running || deleting || resolving || status === 'checking') return;
      try{if(!noEraseIntent(u)){pauseForErase();return;}}catch{setStatus('failed');return;}
      try { if(!preserveInterrupted(u)){readPending(u);clearPending(u);}latest = null; }
      catch { setStatus('failed'); return; }
      await load(u, epoch, true);
    },
    async keepMine() {
      const u = uid; const e = epoch;
      if (!u || !accountReady || running || deleting || resolving || (status !== 'conflict' && status !== 'pending-review') || !latest) return;
      try{if(!noEraseIntent(u)){pauseForErase();return;}}catch{setStatus('failed');return;}
      resolving = true;
      // Rebase: adopt the cloud revision as the new base, then save mine
      // as the next revision. The other device's copy is superseded only
      // by this explicit choice.
      try {
        const cloud = readRecord(await opts.backend.load(u));
        if (!current(e, u) || !latest) return;
        if(!accountLive(u)){pauseForErase();return;}
        const restored = readPending(u);
        if (restored.quarantined || !eligiblePayload(latest)) {
          if (!restored.quarantined) quarantineRaw(u, JSON.stringify({ payload: latest, base: revision }));
          latest = null; uncertain = false; revision = cloud.revision; saved = cloud.payload;
          quarantineCloud(u, cloud);
          replaceView(restoreView(cloud, true), false); setStatus('quarantined'); return;
        }
        if (!restored.pending || restored.pending.payload !== latest) throw new Error('pending copy changed before rebase');
        if (cloud.deleted && cloud.revision > restored.pending.base) {
          revision = cloud.revision; saved = ''; latest = null; uncertain = false;
          if(!preserveInterrupted(u))clearPending(u); replaceView(null, false); setStatus('deleted'); return;
        }
        revision = cloud.revision; saved = cloud.payload;
        uncertain = false;
        const interrupted=transitionRaw(u);
        writePending(u, latest, revision);
        if(interrupted!==null)clearTransition(u,interrupted);
        resolving = false;
        setStatus('saving');
        await flush();
      } catch { if (current(e, u)) setStatus('failed'); }
      finally { if (current(e, u)) resolving = false; }
    },
    async eraseProgress(g){const u=uid;if(u&&g===generation)await eraseAccount(u,epoch);},
    async eraseGuestProgress(g){return authKnown&&uid===null&&g===generation&&guestLive()?eraseGuest():false;},
    eraseIntentToken:()=>{
      try{const marker=uid===null?GUEST_ERASE_KEY:eraseKey(uid),raw=opts.store.getItem(marker),keep=opts.store.getItem(abandonMarkerKey(marker)),prepare=uid===null?opts.store.getItem(prepareMarkerKey(marker)):null;
        return raw===null&&keep===null&&prepare===null?null:JSON.stringify({raw,keep,prepare,epoch:readEraseEpoch(opts.store,marker)});
      }catch{return null;}
    },
    async abandonEraseIntent(g,token){
      if(g!==generation)return;
      const e=epoch,u=uid;
      const marker=u===null?GUEST_ERASE_KEY:eraseKey(u);
      if(!authKnown||deleting||running||guestEraseBusy||!markerExists(marker))return;
      if(token!==undefined){try{if(token===null||token!==JSON.stringify({raw:opts.store.getItem(marker),keep:opts.store.getItem(abandonMarkerKey(marker)),prepare:u===null?opts.store.getItem(prepareMarkerKey(marker)):null,epoch:readEraseEpoch(opts.store,marker)}))return;}catch{return;}}
      const check=()=>{if(!authKnown||epoch!==e||uid!==u)throw Error('Stale erase scope');};
      deleting=true;guestEraseBusy=u===null;accountReady=false;localKeepRequests.add(marker);
      try{
        if(u===null){const prepare=opts.store.getItem(prepareMarkerKey(marker));if(prepare!==null){if(token===undefined)throw Error('Confirm prepared recovery');releaseGuestErase(opts.store,marker,prepare);}
          if(opts.store.getItem(marker)!==null||opts.store.getItem(abandonMarkerKey(marker))!==null)abandonErase(opts.store,GUEST_ERASE_KEY,[VERIFIED_GUEST_KEY],GUEST_RECOVERY_KEY,'guest',check);
          localKeepRequests.delete(marker);restoreGuest();}
        else{
          abandonErase(opts.store,eraseKey(u),[pendingKey(u),transitionKey(u)],quarantineKey(u),u,check);
          localKeepRequests.delete(marker);latest=null;pendingMutationBlocked=false;await load(u,e,false);
        }
      }catch{if(authKnown&&epoch===e&&uid===u)setStatus(pendingEraseStatus(marker,false,u===null));}
      finally{if(epoch===e){deleting=false;guestEraseBusy=false;}}
    },
    resetRecovery(g) {
      if (uid && ready(g) && !running && !uncertain && !deleting && !resolving)
        try{if(noEraseIntent(uid))clearResolvedRecovery(uid, saved, revision);}catch{}
    },
    async deleteProgress() {
      const u = uid; const e = epoch;
      if (!u || !accountReady || running || deleting || resolving || status === 'conflict' || status === 'checking') return;
      try{if(!noEraseIntent(u)){pauseForErase();return;}}catch{setStatus('failed');return;}
      deleting = true;
      const base = revision, priorSaved = saved;
      let deletedConfirmed = false;
      try {
        readPending(u);
        const out = await opts.backend.transact(u, old => {
          requireCurrent(e, u);
          if(!noEraseIntent(u))throw new Error('Account erase pending');
          return applyRecord(old, { revision: base, payload: '', deleteProgress: true });
        });
        if (!current(e, u)) return;
        if(!accountLive(u)){pauseForErase();return;}
        deletedConfirmed = true;
        revision = out.revision; saved = ''; latest = null; uncertain = false; safeRestoreProjection = null;
        if(!preserveInterrupted(u))clearPending(u);
        clearResolvedRecovery(u, priorSaved, base);
        pendingMutationBlocked = false;
        replaceView(null, false);
        setStatus('deleted');
      } catch (err) {
        if (current(e, u)) {
          // A confirmed tombstone followed by local recovery failure is not
          // permission to capture the stale visible view as new progress.
          if (deletedConfirmed) { accountReady = false; restoreIntent = { discardPending: false, guestImport: null }; }
          setStatus((err as { code?: string })?.code === 'progress-conflict' ? 'conflict' : 'failed');
        }
      } finally { if (current(e, u)) deleting = false; }
    },
  };
}
