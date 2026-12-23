import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore, doc, getDocFromServer, runTransaction} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {readRecord, applyRecord} from './persistence.mjs';

// Public Firebase web configuration; access is enforced by Firestore rules, not this API identifier.
const app=initializeApp({
  apiKey:'AIzaSyCSqzWnYWMM2pgTdWSTKjjN0L_rz6R_--s',
  authDomain:'play-trails-demo.firebaseapp.com',
  projectId:'play-trails-demo',
  appId:'1:1079315884362:web:4d121d2189e9678564b9b3',
});
const auth=getAuth(app),db=getFirestore(app),D=id=>document.getElementById(id),ui=window.playTrails;
let active=null,epoch=0,suppress=false;
const setStatus=text=>{D('cloud-status').textContent=text;};
const scope=uid=>'play-trails-fictional-v1:google:'+uid;
const readLocal=key=>{try{return JSON.parse(localStorage.getItem(key));}catch{return null;}};
function replaceLocal(key){
  let raw;try{raw=localStorage.getItem(key);}catch{return replace(key,null,undefined,true);}
  try{return replace(key,JSON.parse(raw),raw);}catch{return replace(key,null,undefined,raw!==null&&!ui.quarantineHistorical(key,raw));}
}
const current=c=>active===c&&epoch===c.epoch&&auth.currentUser?.uid===c.uid;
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
      &&eligiblePayload(pending.payload))return {pending,raw,quarantined:false};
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
  D('cloud-retry').hidden=true;D('cloud-load').hidden=true;
}
async function load(c,discard=false){
  D('game-area').inert=true;
  let confirmed=null;
  try{
    const snapshot=await getDocFromServer(c.ref);
    if(!current(c))return;
    const cloud=readRecord(snapshot.exists()?snapshot.data():null);confirmed=cloud;
    const restored=readPending(c);let pending=discard?null:restored.pending;
    c.revision=cloud.revision;c.saved=cloud.payload;c.conflict=false;
    if(discard)ui.clearResolvedRecovery(c.key,cloud.payload,cloud.revision);
    if(cloud.deleted&&pending&&pending.base<cloud.revision){quarantinePending(c,restored.raw);restored.quarantined=true;pending=null;}
    if(!pending||pending.payload===cloud.payload||discard)clearPending(c);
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
      const guest=first?ui.browserCopy():null;
      if(first&&(ui.hasGuestRecovery()||(guest!=null&&!ui.validGuestCopy(guest)))){
        replace(c.key,null);
        setStatus(ui.hasGuestReadFailure()?'Browser storage could not be read. Reload before saving or importing this browser copy.':'This browser’s demo progress could not be imported safely. The original local copy was kept.');
        return;
      }
      const view=replace(c.key,cloud.payload?JSON.parse(cloud.payload):guest,cloud.payload||undefined);
      if(view?.blocked){c.conflict=true;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;}
      if(restored.quarantined||view?.changed){setStatus('Private details in an old copy were kept only in this browser. They will not be backed up or sent.');}
      else if(first){setStatus('Google is connected. Backing up your demo progress.');const v=readLocal(c.key);if(v)capture(v);}
      else setStatus(cloud.deleted?'Saved progress was deleted. Start a fresh round or sign out.':'Restored from Firestore.');
    }
  }catch(e){if(current(c)){
    if(confirmed?.deleted)replace(c.key,null);else replaceLocal(c.key);c.conflict=true;D('cloud-load').hidden=false;
    setStatus(e?.message==='privacy quarantine failed'?'Original local copy kept. Backup is blocked until it can be preserved safely.':'Could not read Firestore. Edits stay in this browser; use Load cloud copy to reconnect.');
  }}finally{if(current(c))D('game-area').inert=false;}
}
function capture(state){
  const c=active;if(suppress||!c||!current(c)||c.deleting||ui.hasQuarantineBlocked())return;
  let payload;try{payload=JSON.stringify(state);if(!eligiblePayload(payload)){ui.quarantineHistorical(c.key,payload);setStatus('This copy cannot be backed up safely.');return;}}catch{return;}
  if(payload===c.saved&&!c.running)return;
  try{writePending(c,payload,c.revision);}
  catch{c.conflict=true;D('cloud-load').hidden=false;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;}
  c.latest=payload;
  if(!c.conflict)void flush(c);
}
window.playCloudChange=capture;
window.playCloudResolvedRecovery=key=>{
  const c=active;
  if(c&&key===c.key&&current(c)&&!c.running&&!c.deleting&&!c.conflict)
    ui.clearResolvedRecovery(c.key,c.saved,c.revision);
};
window.playCloudToken=async()=>{
  const c=active,user=auth.currentUser;
  if(!c||!user||!current(c))return null;
  const token=await user.getIdToken();
  return current(c)?token:null;
};
async function flush(c){
  if(c.running||c.conflict||c.deleting||!current(c)||!c.latest||ui.hasQuarantineBlocked())return;
  c.running=true;
  try{
    while(current(c)&&!c.deleting&&c.latest&&c.latest!==c.saved&&!ui.hasQuarantineBlocked()){
      const value=c.latest,base=c.revision;
      const replay=readPending(c);
      if(replay.quarantined||!eligiblePayload(value)){
        if(!replay.quarantined&&!ui.quarantineHistorical(c.key,JSON.stringify({payload:value,base})))throw new Error('privacy quarantine failed');
        c.latest=null;c.conflict=true;setStatus('Private old copy kept on this device; backup blocked.');return;
      }
      if(replay.pending&&(replay.pending.payload!==value||replay.pending.base!==base))throw new Error('pending changed before backup');
      setStatus('Saving to Firestore…');
      const out=await runTransaction(db,async tx=>{
        if(!current(c)||ui.hasQuarantineBlocked())throw new Error('Obsolete or blocked account scope');
        const snap=await tx.get(c.ref);
        if(!current(c)||ui.hasQuarantineBlocked())throw new Error('Obsolete or blocked account scope');
        const old=snap.exists()?snap.data():null;
        const next=applyRecord(old,{revision:base,payload:value,deleteProgress:false});
        if(next.changed)tx.set(c.ref,next.record);
        return next.record;
      });
      if(!current(c))return;
      c.revision=out.revision;c.saved=out.payload;
      if(ui.hasQuarantineBlocked()){
        c.latest=null;c.conflict=true;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;
      }
      if(c.latest===c.saved)clearPending(c);
      else writePending(c,c.latest,c.revision);
      setStatus('Saved to Firestore.');D('cloud-retry').hidden=true;
    }
  }catch(e){if(current(c)){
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
D('cloud-retry').onclick=()=>{if(active)void flush(active);};
D('cloud-load').onclick=()=>{
  if(active&&!active.running&&(!readLocal(active.key+':pending')||window.confirm('Replace this browser’s unsynced copy with the saved cloud copy?')))void load(active,true);
};
D('cloud-delete').onclick=async()=>{
  const c=active;if(!c||!current(c)||c.running||c.deleting||c.conflict||!window.confirm('Delete this account’s saved Demo Kid progress? This does not delete your Google account.'))return;
  const base=c.revision,priorSaved=c.saved;c.deleting=true;D('game-area').inert=true;
  let deletedConfirmed=false;
  try{
    ui.preserveActiveRecovery(c.key);
    readPending(c);
    const out=await runTransaction(db,async tx=>{
      if(!current(c))throw new Error('Obsolete account scope');
      const snap=await tx.get(c.ref);
      if(!current(c))throw new Error('Obsolete account scope');
      const old=snap.exists()?snap.data():null;
      const next=applyRecord(old,{revision:base,payload:'',deleteProgress:true});
      if(next.changed)tx.set(c.ref,next.record);
      return next.record;
    });
    if(!current(c))return;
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
  finally{if(current(c))D('game-area').inert=false;c.deleting=false;}
};
onAuthStateChanged(auth,u=>{
  const previous=active;
  if(previous&&!previous.running&&!previous.deleting&&!previous.conflict&&previous.uid!==u?.uid)
    ui.clearResolvedRecovery(previous.key,previous.saved,previous.revision);
  const generation=++epoch;active=null;
  visible(!!u);
  if(!u){D('game-area').inert=false;replace(null,ui.browserCopy());setStatus(ui.hasGuestReadFailure()?'Browser storage could not be read. Reload before saving or importing this browser copy.':ui.hasGuestRecovery()?'Original demo progress was kept for recovery. New signed-out changes won’t be saved.':'Saved in this browser. Sign in with Google for cloud backup.');return;}
  const c={epoch:generation,uid:u.uid,ref:doc(db,'demoKid',u.uid),key:scope(u.uid),revision:0};
  active=c;const local=replaceLocal(c.key);
  if(local?.blocked){c.conflict=true;D('game-area').inert=false;setStatus('Original local copy kept. Backup is blocked until it can be preserved safely.');return;}
  setStatus('Checking your saved progress…');void load(c);
});
D('google-in').disabled=false;
