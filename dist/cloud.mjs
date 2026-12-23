import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore, doc, getDocFromServer, runTransaction} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {readRecord, applyRecord} from './persistence.mjs';
import {prepareErase,readEraseReceipt,eraseAcknowledged,finishErase,readEraseEpoch,abandonErase,abandonMarkerKey,prepareMarkerKey,reserveGuestErase,releaseGuestErase} from './erasure.mjs';

// Public Firebase web configuration; access is enforced by Firestore rules, not this API identifier.
const app=initializeApp({
  apiKey:'AIzaSyCSqzWnYWMM2pgTdWSTKjjN0L_rz6R_--s',
  authDomain:'play-trails-demo.firebaseapp.com',
  projectId:'play-trails-demo',
  appId:'1:1079315884362:web:4d121d2189e9678564b9b3',
});
const auth=getAuth(app),db=getFirestore(app),D=id=>document.getElementById(id),ui=window.playTrails;
let active=null,epoch=0,suppress=false,authKnown=false,guestErasing=false;
const localKeepRequests=new Set();
const setStatus=text=>{D('cloud-status').textContent=text;};
const scope=uid=>'play-trails-fictional-v1:google:'+uid;
const eraseMarker=key=>key+':erase';
const eraseKeys=key=>[key,key+':pending',key+':private-quarantine'];
const keepPending=key=>localKeepRequests.has(key)||localStorage.getItem(abandonMarkerKey(eraseMarker(key)))!==null;
const guestPreparing=key=>key===ui.localKey&&localStorage.getItem(prepareMarkerKey(eraseMarker(key)))!==null;
const erasePending=key=>localStorage.getItem(eraseMarker(key))!==null||keepPending(key)||guestPreparing(key);
const guestImportLive=source=>{try{return source.raw!==null&&!guestErasing&&!erasePending(ui.localKey)&&readEraseEpoch(localStorage,eraseMarker(ui.localKey))===source.epoch&&localStorage.getItem(ui.localKey)===source.raw;}catch{return false;}};
const readLocal=key=>{try{return JSON.parse(localStorage.getItem(key));}catch{return null;}};
function replaceLocal(key){
  let raw;try{raw=localStorage.getItem(key);}catch{return replace(key,null,undefined,true);}
  try{return replace(key,JSON.parse(raw),raw);}catch{return replace(key,null,undefined,raw!==null&&!ui.quarantineHistorical(key,raw));}
}
const current=c=>active===c&&epoch===c.epoch&&auth.currentUser?.uid===c.uid;
const liveScope=c=>{try{return c.storeEpoch!==null&&readEraseEpoch(localStorage,eraseMarker(c.key))===c.storeEpoch&&!erasePending(c.key);}catch{return false;}};
function blockStaleScope(c){c.latest=null;c.pendingMutationBlocked=true;c.staleEpoch=true;D('game-area').inert=true;D('cloud-load').hidden=true;D('cloud-retry').hidden=true;D('cloud-keep-local').hidden=true;setStatus('Saved play changed in another tab or could not be checked. Reload before playing.');}
function replace(key,content,raw,blocked=false){suppress=true;try{return ui.switchCopy(key,content,raw,blocked);}finally{suppress=false;}}
function eligiblePayload(payload){
  try{
    if(typeof payload!=='string'||payload.length>80000)return false;
    const copy=JSON.parse(payload);
    return ui.validGuestCopy(copy)&&JSON.stringify(copy)===payload&&!ui.inspectHistoricalCopy(copy).changed;
  }catch{return false;}
}
function quarantinePending(c,raw){
  const key=c.key+':pending';
  if(!ui.quarantineHistorical(c.key,raw)||localStorage.getItem(key)!==raw)throw new Error('privacy quarantine failed');
  localStorage.removeItem(key);
  if(localStorage.getItem(key)!==null)throw new Error('privacy quarantine failed');
}
function readPending(c){
  const key=c.key+':pending',raw=localStorage.getItem(key);if(raw===null)return {pending:null,quarantined:false};
  try{
    const pending=JSON.parse(raw);
    if(pending&&Object.keys(pending).length===2&&Number.isSafeInteger(pending.base)&&pending.base>=0
      &&JSON.stringify({payload:pending.payload,base:pending.base})===raw&&eligiblePayload(pending.payload))return {pending,raw,quarantined:false};
  }catch{}
  quarantinePending(c,raw);
  return {pending:null,quarantined:true};
}
function writePending(c,payload,base){
  readPending(c);
  const key=c.key+':pending',raw=JSON.stringify({payload,base});
  localStorage.setItem(key,raw);
  if(localStorage.getItem(key)!==raw)throw new Error('pending write unconfirmed');
}
function clearPending(c){
  readPending(c);
  const key=c.key+':pending';
  localStorage.removeItem(key);
  if(localStorage.getItem(key)!==null)throw new Error('pending clear unconfirmed');
}
function visible(logged){
  D('google-in').hidden=logged;D('google-out').hidden=!logged;D('cloud-delete').hidden=!logged;
  D('cloud-erase').hidden=!logged;D('guest-erase').hidden=logged;
  D('cloud-retry').hidden=true;D('cloud-load').hidden=true;D('erase-abandon').hidden=true;D('cloud-keep-local').hidden=true;
}
async function load(c,discard=false,preserveRecovery=false){
  D('game-area').inert=true;
  let confirmed=null,eraseRead=false;
  try{
    let marker=localStorage.getItem(eraseMarker(c.key));eraseRead=true;
    const loadedEpoch=readEraseEpoch(localStorage,eraseMarker(c.key));
    if(marker!==null||keepPending(c.key))c.erasePending=true;
    const snapshot=await getDocFromServer(c.ref);
    if(!current(c))return;
    const cloud=readRecord(snapshot.exists()?snapshot.data():null);confirmed=cloud;
    marker=localStorage.getItem(eraseMarker(c.key));
    if(keepPending(c.key)){ui.showEraseScope(c.key,true);showErasePending(c,false);return;}
    if(marker!==null||c.erasePending&&!c.eraseUnknown){
      c.revision=cloud.revision;c.saved=cloud.payload;c.erasePending=true;ui.showEraseScope(c.key,true);
      let acknowledged=false;
      try{
        if(marker===null)throw Error('Erase intent changed during restore');
        const receipt=readEraseReceipt(marker,c.uid,eraseKeys(c.key).length);
        if(eraseAcknowledged(receipt,cloud)){
          acknowledged=true;
          await finishErase(localStorage,eraseMarker(c.key),eraseKeys(c.key),receipt,()=>{if(!current(c))throw Error('Obsolete account scope');});
          if(!current(c))return;
          c.storeEpoch=readEraseEpoch(localStorage,eraseMarker(c.key));c.erasePending=false;c.conflict=false;c.pendingMutationBlocked=false;c.latest=null;
          ui.showEraseScope(c.key,false);D('cloud-retry').hidden=true;D('erase-abandon').hidden=true;D('cloud-retry').textContent='Retry cloud save';setStatus('Erased saved play and local recovery.');return;
        }
      }catch{}
      if(current(c))showErasePending(c,acknowledged);return;
    }
    if(readEraseEpoch(localStorage,eraseMarker(c.key))!==loadedEpoch||c.storeEpoch!==loadedEpoch){blockStaleScope(c);return;}
    c.erasePending=false;c.eraseUnknown=false;D('cloud-retry').textContent='Retry cloud save';
    c.revision=cloud.revision;c.saved=cloud.payload;c.conflict=false;c.uncertain=false;
    const restored=readPending(c);let pending=discard?null:restored.pending;
    if(discard&&!preserveRecovery)ui.clearResolvedRecovery(c.key,cloud.payload,cloud.revision);
    const localBefore=c.restoreLocalRaw,displayed=c.visibleLocalRaw;c.restoreLocalRaw=null;c.visibleLocalRaw=null;
    const diverged=!!pending&&eligiblePayload(localBefore)&&localBefore!==pending.payload;
    if(cloud.deleted&&pending&&pending.base<cloud.revision){
      if(diverged&&!ui.quarantineHistorical(c.key,localBefore))throw Error('privacy quarantine failed');
      quarantinePending(c,restored.raw);restored.quarantined=true;pending=null;
    }else if(pending&&diverged){
      // A newer active copy can survive a failed pending write. Do not replay
      // the differing older queued intent automatically on restart.
      if(!eligiblePayload(displayed)||localStorage.getItem(c.key)!==displayed){blockStaleScope(c);return;}
      quarantinePending(c,restored.raw);
      c.latest=null;c.pendingIntentConflict=true;c.conflictShownPayload=displayed;
      D('cloud-load').hidden=false;D('cloud-keep-local').hidden=false;
      setStatus('An older queued save may no longer match this browser’s latest play. It was kept for recovery. Choose the browser copy or load cloud.');
      return;
    }
    if(!pending||pending.payload===cloud.payload||discard)clearPending(c);
    c.pendingMutationBlocked=false;
    if(pending&&pending.payload!==cloud.payload){
      if(replace(c.key,JSON.parse(pending.payload))?.blocked){
        c.latest=null;c.conflict=true;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;
      }
      c.latest=pending.payload;
      if(cloud.revision!==pending.base){c.conflict=true;D('cloud-load').hidden=false;setStatus('Another device changed your progress. Your unsynced copy is still in this browser.');}
      else{setStatus('Found an unsynced save. Resuming cloud backup.');void flush(c);}
    }else {
      c.latest=null;
      const first=cloud.revision===0&&!discard;
      const source=first&&!guestErasing&&!guestPreparing(ui.localKey)?ui.browserCopy(true):null;
      const guest=source?.copy??null;
      if(first&&(guestErasing||guestPreparing(ui.localKey)||ui.hasGuestRecovery()||(guest!=null&&!ui.validGuestCopy(guest)))){
        replace(c.key,null);
        setStatus(ui.hasGuestReadFailure()?'Browser storage could not be read. Reload before saving or importing this browser copy.':'This browser’s demo progress could not be imported safely. The original local copy was kept.');
        return;
      }
      if(first&&source&&guest&&!restored.quarantined){
        // Source is fenced through the transaction read; no replayable pending
        // copy or account view is written until the import commits.
        const payload=JSON.stringify(guest);
        if(!guestImportLive(source)||!eligiblePayload(payload)){replace(c.key,null);setStatus('Guest play could not be imported safely. The browser copy was kept.');return;}
        setStatus('Google is connected. Backing up your demo progress.');
        c.running=true;let out;
        try{out=await runTransaction(db,async tx=>{
          if(!current(c)||!liveScope(c)||!guestImportLive(source))throw Error('Guest import scope changed');
          const snap=await tx.get(c.ref);
          if(!current(c)||!liveScope(c)||!guestImportLive(source)||localStorage.getItem(c.key+':pending')!==null)throw Error('Guest import scope changed');
          const next=applyRecord(snap.exists()?snap.data():null,{revision:0,payload,deleteProgress:false});
          if(next.changed)tx.set(c.ref,next.record);return next.record;
        });}finally{c.running=false;}
        if(!current(c))return;
        if(!liveScope(c)){blockStaleScope(c);return;}
        c.revision=out.revision;c.saved=out.payload;replace(c.key,JSON.parse(out.payload),out.payload);
        setStatus('Saved to Firestore.');return;
      }
      const view=replace(c.key,cloud.payload?JSON.parse(cloud.payload):guest,cloud.payload||undefined);
      if(view?.blocked){c.conflict=true;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;}
      if(restored.quarantined||view?.changed){setStatus('Private details in an old copy were kept only in this browser. They will not be backed up or sent.');}
      else if(first){setStatus('Google is connected. New progress will be backed up.');}
      else setStatus(cloud.deleted?'Saved progress was deleted. Start a fresh round or sign out.':'Restored from Firestore.');
    }
  }catch(e){if(current(c)){
    if(!eraseRead){c.eraseUnknown=true;ui.showEraseScope(c.key,true);showErasePending(c,false);D('cloud-retry').textContent='Retry storage check';return;}
    if(c.erasePending){ui.showEraseScope(c.key,true);showErasePending(c,false);return;}
    if(confirmed?.deleted)replace(c.key,null);else replaceLocal(c.key);c.conflict=true;D('cloud-load').hidden=false;
    setStatus(e?.message==='privacy quarantine failed'?'Original local copy kept. Backup is blocked until it can be preserved safely.':'Could not read Firestore. Edits stay in this browser; use Load cloud copy to reconnect.');
  }}finally{if(current(c))D('game-area').inert=!!(c.erasePending||c.staleEpoch);}
}
function blockPendingIntent(c){
  c.latest=null;c.pendingMutationBlocked=true;
  D('cloud-retry').hidden=true;D('cloud-load').hidden=false;
  setStatus('The latest change could not be queued. An older local copy was kept and may restore if you reload. Load the cloud copy or make a fresh edit first.');
}
function capture(state){
  const c=active;if(suppress||!c||!current(c)||c.deleting||c.erasePending||c.staleEpoch||ui.hasQuarantineBlocked())return;
  if(!liveScope(c)){
    try{if(erasePending(c.key)){ui.showEraseScope(c.key,true);showErasePending(c,false);return;}}catch{}
    blockStaleScope(c);return;
  }
  let payload;try{payload=JSON.stringify(state);if(!eligiblePayload(payload)){ui.quarantineHistorical(c.key,payload);blockPendingIntent(c);return;}}catch{blockPendingIntent(c);return;}
  if(c.pendingIntentConflict){c.pendingIntentConflict=false;D('cloud-keep-local').hidden=true;}
  if(payload===c.saved&&!c.running&&!c.uncertain){
    try{clearPending(c);}catch{blockPendingIntent(c);return;}
    c.latest=null;c.pendingMutationBlocked=false;return;
  }
  try{writePending(c,payload,c.revision);}
  catch{blockPendingIntent(c);return;}
  c.latest=payload;c.pendingMutationBlocked=false;
  if(!c.conflict)void flush(c);
}
window.playCloudChange=capture;
window.playCloudBlocked=key=>{const c=active;if(c&&key===c.key&&current(c)){
  try{if(erasePending(key)){showErasePending(c,false);return;}}catch{}
  if(!liveScope(c))blockStaleScope(c);else blockPendingIntent(c);
}};
window.playCloudResolvedRecovery=key=>{
  const c=active;
  if(c&&key===c.key&&current(c)&&liveScope(c)&&!c.running&&!c.deleting&&!c.erasePending&&!c.conflict)
    ui.clearResolvedRecovery(c.key,c.saved,c.revision);
};
window.playCloudToken=async()=>{
  const c=active,user=auth.currentUser;
  if(!c||!user||!current(c)||!liveScope(c)||c.deleting||c.erasePending||c.staleEpoch)return null;
  const token=await user.getIdToken();
  return current(c)&&liveScope(c)&&!c.deleting&&!c.erasePending?token:null;
};
async function flush(c){
  if(c.running||c.conflict||c.deleting||c.erasePending||c.staleEpoch||c.pendingIntentConflict||c.pendingMutationBlocked||!current(c)||!c.latest||ui.hasQuarantineBlocked())return;
  c.running=true;
  try{
    while(current(c)&&!c.deleting&&!c.erasePending&&!c.conflict&&!c.pendingMutationBlocked&&c.latest&&(c.latest!==c.saved||c.uncertain)&&!ui.hasQuarantineBlocked()){
      const value=c.latest,base=c.revision;
      if(!liveScope(c)){ui.showEraseScope(c.key,true);if(erasePending(c.key))showErasePending(c,false);else blockStaleScope(c);return;}
      const replay=readPending(c);
      if(replay.quarantined||!eligiblePayload(value)){
        if(!replay.quarantined&&!ui.quarantineHistorical(c.key,JSON.stringify({payload:value,base})))throw new Error('privacy quarantine failed');
        c.latest=null;c.conflict=true;setStatus('Private old copy kept on this device; backup blocked.');return;
      }
      if(replay.pending&&(replay.pending.payload!==value||replay.pending.base!==base))throw new Error('pending changed before backup');
      c.uncertain=true;setStatus('Saving to Firestore…');
      const out=await runTransaction(db,async tx=>{
        if(!current(c)||c.pendingMutationBlocked||ui.hasQuarantineBlocked()||!liveScope(c))throw new Error('Obsolete or blocked account scope');
        const snap=await tx.get(c.ref);
        if(!current(c)||c.pendingMutationBlocked||ui.hasQuarantineBlocked()||!liveScope(c))throw new Error('Obsolete or blocked account scope');
        const old=snap.exists()?snap.data():null;
        const next=applyRecord(old,{revision:base,payload:value,deleteProgress:false});
        if(next.changed)tx.set(c.ref,next.record);
        return next.record;
      });
      if(!current(c))return;
      c.revision=out.revision;c.saved=out.payload;c.uncertain=false;
      if(c.pendingMutationBlocked)return;
      if(!liveScope(c)){ui.showEraseScope(c.key,true);if(erasePending(c.key))showErasePending(c,false);else blockStaleScope(c);return;}
      if(ui.hasQuarantineBlocked()){
        c.latest=null;c.conflict=true;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;
      }
      if(c.latest===c.saved){clearPending(c);c.latest=null;}
      else writePending(c,c.latest,c.revision);
      setStatus('Saved to Firestore.');D('cloud-retry').hidden=true;
    }
  }catch(e){if(current(c)&&!c.pendingMutationBlocked){
    c.conflict=e.code==='progress-conflict';
    D('cloud-retry').hidden=c.conflict;D('cloud-load').hidden=!c.conflict;
    setStatus(c.conflict?'Another device changed your progress. Your unsynced copy is still in this browser.':'Cloud save failed. Your progress is still in this browser.');
  }}finally{c.running=false;}
}
D('google-in').onclick=async()=>{
  try{setStatus('Opening Google sign-in…');await signInWithPopup(auth,new GoogleAuthProvider());}
  catch(e){setStatus(e.code==='auth/popup-blocked'?'Allow pop-ups for this site, then try again.':'Google sign-in did not finish. You can try again.');}
};
D('google-out').onclick=async()=>{try{await signOut(auth);}catch{setStatus('Sign-out did not finish. Try again.');}};
D('cloud-retry').onclick=()=>{if(active){if(active.staleEpoch)return;else if(active.eraseUnknown)void load(active);else if(active.erasePending)void eraseAccount(active,true);else void flush(active);}};
D('cloud-keep-local').onclick=()=>{
  const c=active;if(!c||!c.pendingIntentConflict||!liveScope(c))return;
  const shown=c.conflictShownPayload;
  try{if(!eligiblePayload(shown)||localStorage.getItem(c.key)!==shown){setStatus('Browser play changed. Reload and confirm the copy again.');return;}}catch{return;}
  if(!window.confirm('Back up the latest play shown in this browser? The older queued copy stays in local recovery.'))return;
  if(!current(c)||!liveScope(c))return;
  try{if(localStorage.getItem(c.key)!==shown){setStatus('Browser play changed. Reload and confirm the copy again.');return;}}catch{return;}
  capture(JSON.parse(shown));
};
D('cloud-load').onclick=()=>{
  const c=active;if(!c||c.running||c.erasePending||!liveScope(c))return;
  if(readLocal(c.key+':pending')&&!window.confirm('Replace this browser’s unsynced copy with the saved cloud copy?'))return;
  if(current(c)&&liveScope(c))void load(c,true);
};
D('cloud-delete').onclick=async()=>{
  const c=active;if(!c||!current(c)||c.running||c.deleting||c.erasePending||c.conflict||c.pendingMutationBlocked||!window.confirm('Delete this account’s saved Demo Kid progress? This does not delete your Google account.'))return;
  if(!current(c)||!liveScope(c))return;
  if(!current(c)||!liveScope(c))return;
  const base=c.revision,priorSaved=c.saved;c.deleting=true;D('game-area').inert=true;
  let deletedConfirmed=false;
  try{
    if(!liveScope(c)){blockStaleScope(c);return;}
    ui.preserveActiveRecovery(c.key);
    readPending(c);
    const out=await runTransaction(db,async tx=>{
      if(!current(c))throw new Error('Obsolete account scope');
      const snap=await tx.get(c.ref);
      if(!current(c)||!liveScope(c))throw new Error('Obsolete account scope');
      const old=snap.exists()?snap.data():null;
      const next=applyRecord(old,{revision:base,payload:'',deleteProgress:true});
      if(next.changed)tx.set(c.ref,next.record);
      return next.record;
    });
    if(!current(c))return;
    if(!liveScope(c)){blockStaleScope(c);return;}
    deletedConfirmed=true;
    c.revision=out.revision;c.saved='';c.latest=null;
    ui.preserveActiveRecovery(c.key);
    clearPending(c);
    if(replace(c.key,null)?.blocked)throw new Error('privacy quarantine failed');
    ui.clearCopy(c.key);
    ui.clearResolvedRecovery(c.key,priorSaved,base);
    setStatus('Deleted saved Demo Kid progress.');
  }catch(e){if(current(c)){
    if(deletedConfirmed){c.conflict=true;D('cloud-load').hidden=false;setStatus('Saved progress was deleted. Original local copy kept; load cloud copy before continuing.');}
    else setStatus('Could not delete progress. Nothing was cleared from this browser.');
  }}
  finally{if(current(c))D('game-area').inert=!!(c.erasePending||c.staleEpoch);c.deleting=false;}
};
function showErasePending(c,acknowledged){
  c.erasePending=true;D('game-area').inert=true;
  D('cloud-load').hidden=true;D('cloud-retry').hidden=false;D('cloud-keep-local').hidden=true;
  try{
    D('erase-abandon').hidden=!erasePending(c.key);
    if(keepPending(c.key)){D('cloud-retry').hidden=true;setStatus('Keeping recovery was not confirmed. Retry Keep recovery and reload. Erasure will not continue.');return;}
  }catch{D('erase-abandon').hidden=true;}
  D('cloud-retry').textContent='Retry erase';
  setStatus(acknowledged?'Cloud progress was deleted. Local erasure is not confirmed; retry before playing.':'Erasure was not confirmed. Retry this account’s erase before playing.');
}
async function eraseAccount(c,retry=false){
  if(!current(c)||c.running||c.deleting||(!retry&&(c.erasePending||(typeof c.saved!=='string'&&!c.blockedRestore)||!liveScope(c)))){if(current(c))setStatus('Wait for the current save to finish or reload saved play before erasing.');return;}
  c.deleting=true;D('game-area').inert=true;ui.pauseEraseScope(c.key,true);
  let acknowledged=false,attempted=false,prepared=false,verifiedCloud=null;
  setStatus('Confirming erasure of saved play and local recovery copies…');
  const marker=eraseMarker(c.key),keys=eraseKeys(c.key);
  const check=()=>{if(!current(c))throw Error('Obsolete account scope');};
  try{
    if(keepPending(c.key))throw Error('Keep recovery pending');
    if(!retry&&typeof c.saved!=='string'){
      // A failed quarantine restore deliberately made no cloud read. Only an
      // explicit erase confirmation permits this scope's revision verification;
      // never restore the unreadable local original as a side effect.
      const snap=await getDocFromServer(c.ref);check();
      if(!liveScope(c))throw Error('Erase scope changed');
      verifiedCloud=readRecord(snap.exists()?snap.data():null);
      c.revision=verifiedCloud.revision;c.saved=verifiedCloud.payload;
    }
    if(retry&&localStorage.getItem(marker)===null){
      const snap=await getDocFromServer(c.ref);check();
      const cloud=readRecord(snap.exists()?snap.data():null);
      if(!cloud.deleted||cloud.revision!==c.revision||keys.some(k=>localStorage.getItem(k)!==null))throw Error('Erase intent unavailable');
      c.storeEpoch=readEraseEpoch(localStorage,marker);c.erasePending=false;ui.showEraseScope(c.key,false);D('cloud-retry').hidden=true;D('erase-abandon').hidden=true;D('cloud-retry').textContent='Retry cloud save';setStatus('Erased saved play and local recovery.');return;
    }
    const expected={epoch:retry?readEraseEpoch(localStorage,marker):c.storeEpoch,marker:retry?localStorage.getItem(marker):null};
    const receipt=await prepareErase(localStorage,marker,keys,c.uid,c.revision,c.revision>0&&c.saved==='',check,expected);
    check();prepared=true;c.erasePending=true;c.latest=null;ui.showEraseScope(c.key,true);
    let cloud=verifiedCloud;
    if(cloud===null){const snap=await getDocFromServer(c.ref);check();cloud=readRecord(snap.exists()?snap.data():null);}
    if(!eraseAcknowledged(receipt,cloud)){
      if(cloud.revision!==receipt.intent.revision||cloud.deleted!==receipt.intent.deleted)throw Error('Account changed since erase confirmation');
      if(readEraseEpoch(localStorage,marker)!==receipt.intent.epoch||localStorage.getItem(marker)!==receipt.raw||keepPending(c.key))throw Error('Erase scope changed');
      attempted=true;
      cloud=await runTransaction(db,async tx=>{
        check();const snap=await tx.get(c.ref);check();
        if(localStorage.getItem(marker)!==receipt.raw||readEraseEpoch(localStorage,marker)!==receipt.intent.epoch||keepPending(c.key))throw Error('Local erase intent changed');
        const out=applyRecord(snap.exists()?snap.data():null,{revision:receipt.intent.revision,payload:'',deleteProgress:true});
        if(out.changed)tx.set(c.ref,out.record);return out.record;
      });
      check();
    }
    if(!eraseAcknowledged(receipt,cloud))throw Error('Account erasure unconfirmed');
    acknowledged=true;c.revision=cloud.revision;c.saved='';c.uncertain=false;
    await finishErase(localStorage,marker,keys,receipt,check);check();
    c.storeEpoch=readEraseEpoch(localStorage,marker);c.erasePending=false;c.blockedRestore=false;c.pendingMutationBlocked=false;c.conflict=false;ui.showEraseScope(c.key,false);D('erase-abandon').hidden=true;
    D('cloud-retry').hidden=true;setStatus('Erased saved play and local recovery.');
  }catch{
    if(current(c)){
      let absent=false;if(!retry&&!prepared&&!attempted){try{absent=!erasePending(c.key);}catch{}}
      if(absent){ui.pauseEraseScope(c.key,false);setStatus('Could not prepare erasure. Nothing was erased. Confirm again to retry.');}
      else{ui.showEraseScope(c.key,true);showErasePending(c,acknowledged);}
    }
  }finally{if(current(c))D('game-area').inert=!!(c.erasePending||c.staleEpoch);c.deleting=false;}
}
D('cloud-erase').onclick=async()=>{
  const c=active;
  if(!c)return;
  if(c.running||c.deleting||c.erasePending||(typeof c.saved!=='string'&&!c.blockedRestore)||!liveScope(c)){setStatus('Wait for the current save to finish or reload saved play before erasing.');return;}
  if(!window.confirm('Erase this account’s saved play and all its local recovery copies in this browser? Your Google account and other accounts will not be deleted.'))return;
  await eraseAccount(c);
};
D('guest-erase').onclick=async()=>{
  if(!authKnown||active||auth.currentUser||guestErasing)return;
  const e=epoch,key=ui.localKey,marker=eraseMarker(key),keys=eraseKeys(key);
  let expected;
  try{
    if(guestPreparing(key)){D('erase-abandon').hidden=false;setStatus('Guest erase preparation is pending. Keep recovery and reload before confirming a new erase.');return;}
    if(keepPending(key)){D('erase-abandon').hidden=false;setStatus('Keeping recovery was not confirmed. Retry Keep recovery and reload.');return;}
    expected={epoch:readEraseEpoch(localStorage,marker),marker:localStorage.getItem(marker)};
    if(!ui.copyScopeLive()&&expected.marker===null){setStatus('Saved guest play changed or could not be checked. Reload before erasing.');return;}
  }catch{return;}
  if(!window.confirm('Erase guest saved play and all guest recovery copies in this browser? Your guest identity and other accounts will not be deleted.'))return;
  if(e!==epoch||active||auth.currentUser)return;
  try{if(readEraseEpoch(localStorage,marker)!==expected.epoch||localStorage.getItem(marker)!==expected.marker){setStatus('Saved guest play changed. Reload before erasing.');return;}}catch{return;}
  let reservation=null;
  const check=()=>{if(e!==epoch||active||auth.currentUser||(reservation!==null&&localStorage.getItem(prepareMarkerKey(marker))!==reservation))throw Error('Obsolete guest scope');};
  guestErasing=true;D('game-area').inert=true;ui.showEraseScope(key,true);
  try{
    check();reservation=reserveGuestErase(localStorage,marker,expected.epoch);
    const receipt=await prepareErase(localStorage,marker,keys,'guest',0,false,check,expected);check();
    await finishErase(localStorage,marker,keys,receipt,check);check();
    releaseGuestErase(localStorage,marker,reservation);reservation=null;
    ui.showEraseScope(key,false);D('game-area').inert=false;D('erase-abandon').hidden=true;setStatus('Erased guest saved play and recovery.');
  }catch{if(reservation!==null)try{releaseGuestErase(localStorage,marker,reservation);}catch{}if(e===epoch&&!active){try{D('erase-abandon').hidden=!erasePending(key);}catch{}setStatus('Guest erasure is not confirmed. Retry erase before playing.');}}
  finally{guestErasing=false;}
};
D('erase-abandon').onclick=async()=>{
  if(!authKnown||guestErasing)return;
  const c=active,e=epoch,key=c?c.key:ui.localKey,marker=eraseMarker(key);
  if(c&&(c.running||c.deleting||!current(c)))return;
  let expected;
  try{expected={epoch:readEraseEpoch(localStorage,marker),marker:localStorage.getItem(marker),keep:localStorage.getItem(abandonMarkerKey(marker)),prepare:c?null:localStorage.getItem(prepareMarkerKey(marker))};if(expected.marker===null&&expected.keep===null&&expected.prepare===null)return;}catch{return;}
  if(!window.confirm('Keep remaining local recovery copies and abandon this erase request? Then reload current saved play.'))return;
  if(e!==epoch||(c?!current(c):active||auth.currentUser))return;
  try{if(readEraseEpoch(localStorage,marker)!==expected.epoch||localStorage.getItem(marker)!==expected.marker||localStorage.getItem(abandonMarkerKey(marker))!==expected.keep||(!c&&localStorage.getItem(prepareMarkerKey(marker))!==expected.prepare))return;}catch{return;}
  const check=()=>{if(e!==epoch||(c?!current(c):active||auth.currentUser))throw Error('Obsolete erase scope');};
  if(c)c.deleting=true;else guestErasing=true;localKeepRequests.add(key);
  try{
    if(!c&&expected.prepare!==null)releaseGuestErase(localStorage,marker,expected.prepare);
    const hadErase=expected.marker!==null||expected.keep!==null;
    if(hadErase)abandonErase(localStorage,marker,[key,key+':pending'],key+':private-quarantine',c?c.uid:'guest',check);
    check();localKeepRequests.delete(key);
    D('erase-abandon').hidden=true;
    if(c){
      c.storeEpoch=readEraseEpoch(localStorage,marker);c.erasePending=false;c.staleEpoch=false;c.eraseUnknown=false;c.pendingMutationBlocked=false;c.latest=null;
      await load(c,true,true);
    }else{if(hadErase)ui.showEraseScope(key,false);else{ui.showEraseScope(key,false);replace(null,ui.browserCopy());}D('game-area').inert=false;setStatus('Local recovery copies retained. Guest play can start fresh.');}
  }catch{if(e===epoch)setStatus('Keeping recovery was not confirmed. Retry Keep recovery and reload; if the keep intent could not be stored, the earlier erase may remain pending.');}
  finally{if(c)c.deleting=false;else guestErasing=false;}
};
onAuthStateChanged(auth,u=>{
  authKnown=true;D('cloud-retry').textContent='Retry cloud save';
  const previous=active;
  if(previous&&liveScope(previous)&&!previous.running&&!previous.deleting&&!previous.erasePending&&!previous.conflict&&!previous.pendingMutationBlocked&&!previous.uncertain&&previous.uid!==u?.uid)
    ui.clearResolvedRecovery(previous.key,previous.saved,previous.revision);
  const generation=++epoch;active=null;
  visible(!!u);
  if(!u){
    try{if(erasePending(ui.localKey)){ui.showEraseScope(ui.localKey,true);D('game-area').inert=true;D('erase-abandon').hidden=false;setStatus(guestPreparing(ui.localKey)?'Guest erase preparation is pending. Keep recovery and reload before confirming a new erase.':keepPending(ui.localKey)?'Keeping recovery was not confirmed. Retry Keep recovery and reload.':'Guest erasure is not confirmed. Retry erase before playing.');return;}}catch{ui.showEraseScope(ui.localKey,true);D('game-area').inert=true;setStatus('Browser storage could not be checked.');return;}
    D('game-area').inert=false;replace(null,ui.browserCopy());setStatus(ui.hasGuestReadFailure()?'Browser storage could not be read. Reload before saving or importing this browser copy.':ui.hasGuestRecovery()?'Original demo progress was kept for recovery. New signed-out changes won’t be saved.':'Saved in this browser. Sign in with Google for cloud backup.');return;}
  const c={epoch:generation,uid:u.uid,ref:doc(db,'demoKid',u.uid),key:scope(u.uid),revision:0,storeEpoch:null};
  active=c;
  try{c.storeEpoch=readEraseEpoch(localStorage,eraseMarker(c.key));if(erasePending(c.key)){c.erasePending=true;ui.showEraseScope(c.key,true);void load(c);return;}}catch{c.eraseUnknown=true;ui.showEraseScope(c.key,true);showErasePending(c,false);D('cloud-retry').textContent='Retry storage check';return;}
  try{c.restoreLocalRaw=localStorage.getItem(c.key);}catch{}
  const local=replaceLocal(c.key);
  try{c.visibleLocalRaw=localStorage.getItem(c.key);}catch{}
  if(local?.blocked){c.conflict=true;c.blockedRestore=true;D('game-area').inert=false;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;}
  setStatus('Checking your saved progress…');void load(c);
});
D('google-in').disabled=false;

window.addEventListener?.('storage',()=>ui.refreshEraseScope());
document.addEventListener?.('visibilitychange',()=>ui.refreshEraseScope());
