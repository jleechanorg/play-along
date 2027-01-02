// Durable, scope-bound explicit erasure intent. Only hashes of exact local
// strings are journaled; raw recovery data is never duplicated into the marker.
// Current scope checks surround every asynchronous boundary. Browser storage
// provides no cross-process CAS: check-before-remove narrows, not eliminates,
// the race with a different tab.
import type { KV } from './state.ts';

interface Intent { uid: string; revision: number; deleted: boolean; epoch: number; fingerprints: Array<string | null> }
export interface EraseReceipt { raw: string; intent: Intent }
const fingerprint = async (raw: string | null): Promise<string | null> => {
  if (raw === null) return null;
  // JSON.stringify escapes lone UTF-16 surrogates, so distinct raw strings
  // cannot collapse through TextEncoder's replacement-character behavior.
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(raw)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
};
export function readEraseEpoch(store: KV, marker: string): number {
  if(!store||typeof store.getItem!=='function'||typeof marker!=='string'||!marker)throw new Error('Invalid erase epoch');
  const raw=store.getItem(marker+':epoch');
  if(raw===null)return 0;
  if(typeof raw!=='string')throw new Error('Invalid erase epoch');
  const n=Number(raw);
  if(!Number.isSafeInteger(n)||n<1||String(n)!==raw)throw new Error('Invalid erase epoch');
  return n;
}
export const abandonMarkerKey = (marker:string)=>marker+':abandon';
function assertNotAbandoning(store:KV,marker:string){if(store.getItem(abandonMarkerKey(marker))!==null)throw Error('Keep recovery is pending');}
function advanceEraseEpoch(store: KV, marker: string, prior: number): number {
  const actual=readEraseEpoch(store,marker);
  if(actual===prior+1)return actual;
  if(actual!==prior||prior>=Number.MAX_SAFE_INTEGER)throw new Error('Erase scope changed');
  store.setItem(marker+':epoch',String(prior+1));
  if(readEraseEpoch(store,marker)!==prior+1)throw new Error('Erase scope fence unconfirmed');
  return prior+1;
}
const validBase = (rev: number, deleted: boolean) => Number.isSafeInteger(rev) && rev >= 0
  && (deleted ? rev > 0 : rev < Number.MAX_SAFE_INTEGER);
export function readEraseReceipt(raw: string, uid: string, count: number): EraseReceipt {
  if (typeof raw !== 'string' || typeof uid !== 'string' || !Number.isSafeInteger(count) || count < 0)
    throw new Error('Invalid local erase intent');
  let i: Intent;
  try {
    i = JSON.parse(raw) as Intent;
  } catch {
    throw new Error('Invalid local erase intent');
  }
  if (!i || typeof i !== 'object' || i.uid !== uid || typeof i.deleted !== 'boolean' || !validBase(i.revision, i.deleted)
      || !Number.isSafeInteger(i.epoch)||i.epoch<0||i.epoch>=Number.MAX_SAFE_INTEGER
      || !Array.isArray(i.fingerprints) || i.fingerprints.length !== count
      || !i.fingerprints.every(v => v === null || (typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)))
      || JSON.stringify({uid:i.uid,revision:i.revision,deleted:i.deleted,epoch:i.epoch,fingerprints:i.fingerprints}) !== raw)
    throw new Error('Invalid local erase intent');
  return { raw, intent: i };
}
export async function prepareErase(store: KV, marker: string, keys: string[], uid: string,
  revision: number, deleted: boolean, requireCurrent: () => void, expected?: {epoch:number;marker:string|null}): Promise<EraseReceipt> {
  requireCurrent();assertNotAbandoning(store,marker);
  const existing = store.getItem(marker);
  if(expected&&(existing!==expected.marker||readEraseEpoch(store,marker)!==expected.epoch))throw Error('Erase confirmation changed');
  if(existing!==null){
    const receipt=readEraseReceipt(existing,uid,keys.length),actual=readEraseEpoch(store,marker);
    if(expected&&actual!==expected.epoch||actual!==receipt.intent.epoch&&actual!==receipt.intent.epoch+1)throw new Error('Erase scope changed');
    return receipt;
  }
  if (!validBase(revision,deleted)) throw new Error('Invalid erase revision');
  const epoch=readEraseEpoch(store,marker);
  if(expected&&epoch!==expected.epoch)throw Error('Erase confirmation changed');
  if(epoch>=Number.MAX_SAFE_INTEGER)throw new Error('Erase epoch exhausted');
  const snapshot = keys.map(k => store.getItem(k));
  const fingerprints = await Promise.all(snapshot.map(fingerprint));
  requireCurrent();assertNotAbandoning(store,marker);
  if (store.getItem(marker) !== null || readEraseEpoch(store,marker)!==epoch || keys.some((k,i) => store.getItem(k) !== snapshot[i]))
    throw new Error('Local original changed before erase');
  const raw = JSON.stringify({uid,revision,deleted,epoch,fingerprints});
  store.setItem(marker,raw);
  if (store.getItem(marker) !== raw) throw new Error('Local erase intent unconfirmed');
  return readEraseReceipt(raw,uid,keys.length);
}
export function eraseAcknowledged(receipt: EraseReceipt, cloud: {revision:number;deleted:boolean}): boolean {
  if (!receipt || typeof receipt !== 'object' || !receipt.intent || typeof receipt.intent !== 'object') return false;
  if (!cloud || typeof cloud !== 'object' || typeof cloud.deleted !== 'boolean' || !Number.isSafeInteger(cloud.revision)) return false;
  if (!Number.isSafeInteger(receipt.intent.revision) || typeof receipt.intent.deleted !== 'boolean') return false;
  return cloud.deleted && cloud.revision === receipt.intent.revision + (receipt.intent.deleted ? 0 : 1);
}
export async function finishErase(store: KV, marker: string, keys: string[], receipt: EraseReceipt,
  requireCurrent: () => void): Promise<void> {
  requireCurrent();assertNotAbandoning(store,marker);
  if (store.getItem(marker) !== receipt.raw) throw new Error('Local erase intent changed');
  // A completed (or partially completed) explicit erase leaves a non-content
  // scope fence. Idle old controllers cannot recreate erased data on resume.
  const completedEpoch=advanceEraseEpoch(store,marker,receipt.intent.epoch);
  const snapshot = keys.map(k => store.getItem(k));
  const hashes = await Promise.all(snapshot.map(fingerprint));
  requireCurrent();assertNotAbandoning(store,marker);
  if (readEraseEpoch(store,marker)!==completedEpoch||store.getItem(marker) !== receipt.raw || keys.some((k,i) =>
      store.getItem(k) !== snapshot[i] || (snapshot[i] !== null && hashes[i] !== receipt.intent.fingerprints[i])))
    throw new Error('Local original changed after erase request');
  for (let i=0; i<keys.length; i++) {
    requireCurrent();assertNotAbandoning(store,marker);
    if (readEraseEpoch(store,marker)!==completedEpoch||store.getItem(marker) !== receipt.raw || store.getItem(keys[i]) !== snapshot[i])
      throw new Error('Local original changed during erase');
    if (snapshot[i] !== null) store.removeItem(keys[i]);
    if (store.getItem(keys[i]) !== null) throw new Error('Local erase unconfirmed');
  }
  assertNotAbandoning(store,marker);
  if (readEraseEpoch(store,marker)!==completedEpoch||keys.some(k => store.getItem(k) !== null) || store.getItem(marker) !== receipt.raw)
    throw new Error('Local erase unconfirmed');
  store.removeItem(marker);
  if (store.getItem(marker) !== null) throw new Error('Local erase marker remains');
}

// Explicitly abandon an obsolete intent without replaying or dropping old data.
// Preserve exact active/pending strings and any malformed quarantine container
// before clearing the old active slots; this is not a cloud operation.
export function abandonErase(store: KV, marker: string, activeKeys: string[], quarantine: string, uid:string,
  requireCurrent: () => void): void {
  requireCurrent();
  const raw=store.getItem(marker),era=readEraseEpoch(store,marker),phaseKey=abandonMarkerKey(marker);
  let phase=store.getItem(phaseKey),prior=era;
  if(phase===null){
    if(raw===null||era>=Number.MAX_SAFE_INTEGER)throw Error('No erase intent to abandon');
    // A durable, distinct KEEP intent must precede any preservation/cleanup.
    // An era advance for KEEP can never be mistaken for erase completion.
    phase=JSON.stringify({uid,epoch:era});
    store.setItem(phaseKey,phase);
    if(store.getItem(phaseKey)!==phase)throw Error('Keep recovery intent unconfirmed');
  }else{
    let value: { uid?: unknown; epoch?: unknown };
    try { value = JSON.parse(phase); } catch { throw Error('Invalid keep recovery intent'); }
    if(!value||typeof value!=='object'||Array.isArray(value)||value.uid!==uid||!Number.isSafeInteger(value.epoch)||value.epoch<0||value.epoch>=Number.MAX_SAFE_INTEGER
      ||JSON.stringify({uid:value.uid,epoch:value.epoch})!==phase||(era!==value.epoch&&era!==value.epoch+1))
      throw Error('Invalid keep recovery intent');
    prior=value.epoch;
  }
  const checkPhase=()=>{requireCurrent();if(store.getItem(phaseKey)!==phase)throw Error('Keep recovery intent changed');};
  checkPhase();
  if(raw===null){
    // The old marker was removed after verified preservation. Finish only KEEP.
    if(era!==prior+1||activeKeys.some(k=>store.getItem(k)!==null))throw Error('Keep recovery incomplete');
    store.removeItem(phaseKey);
    if(store.getItem(phaseKey)!==null)throw Error('Keep recovery remains pending');
    return;
  }
  const original=activeKeys.map(k=>store.getItem(k)),saved=store.getItem(quarantine);
  let rows:string[]=[];
  if(saved!==null){
    try{const parsed=JSON.parse(saved);rows=Array.isArray(parsed)&&parsed.every(v=>typeof v==='string')&&JSON.stringify(parsed)===saved?parsed:[saved];}
    catch{rows=[saved];}
  }
  // Preserve anomalous marker bytes too: unknown data is not disposable metadata.
  try{readEraseReceipt(raw,uid,activeKeys.length+1);}catch{if(!rows.includes(raw))rows.push(raw);}
  for(const value of original)if(value!==null&&!rows.includes(value))rows.push(value);
  const next=JSON.stringify(rows);
  checkPhase();
  if(store.getItem(marker)!==raw||store.getItem(quarantine)!==saved||activeKeys.some((k,i)=>store.getItem(k)!==original[i]))throw Error('Local original changed');
  store.setItem(quarantine,next);
  if(store.getItem(quarantine)!==next)throw Error('Recovery preservation unconfirmed');
  checkPhase();const fence=advanceEraseEpoch(store,marker,prior);
  for(let i=0;i<activeKeys.length;i++){
    checkPhase();
    if(store.getItem(marker)!==raw||readEraseEpoch(store,marker)!==fence||store.getItem(quarantine)!==next||store.getItem(activeKeys[i])!==original[i])
      throw Error('Local original changed during preservation');
    if(original[i]!==null)store.removeItem(activeKeys[i]);
    if(store.getItem(activeKeys[i])!==null)throw Error('Recovery preservation unconfirmed');
  }
  checkPhase();
  if(store.getItem(marker)!==raw||readEraseEpoch(store,marker)!==fence||store.getItem(quarantine)!==next||activeKeys.some(k=>store.getItem(k)!==null))
    throw Error('Recovery preservation unconfirmed');
  store.removeItem(marker);
  if(store.getItem(marker)!==null)throw Error('Erase intent retained');
  checkPhase();store.removeItem(phaseKey);
  if(store.getItem(phaseKey)!==null)throw Error('Keep recovery remains pending');
}
