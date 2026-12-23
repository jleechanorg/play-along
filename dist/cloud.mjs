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
function saveLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}}
function removeLocal(key){try{localStorage.removeItem(key);}catch{}}
const current=c=>active===c&&epoch===c.epoch&&auth.currentUser?.uid===c.uid;
function replace(key,content){suppress=true;try{ui.switchCopy(key,content);}finally{suppress=false;}}
function visible(logged){
  D('google-in').hidden=logged;D('google-out').hidden=!logged;D('cloud-delete').hidden=!logged;
  D('cloud-retry').hidden=true;D('cloud-load').hidden=true;
}
async function load(c,discard=false){
  D('game-area').inert=true;
  try{
    const snapshot=await getDocFromServer(c.ref);
    if(!current(c))return;
    const cloud=readRecord(snapshot.exists()?snapshot.data():null),pending=discard?null:readLocal(c.key+':pending');
    c.revision=cloud.revision;c.saved=cloud.payload;c.conflict=false;
    if(!pending||pending.payload===cloud.payload||discard)removeLocal(c.key+':pending');
    if(pending&&pending.payload!==cloud.payload){
      replace(c.key,JSON.parse(pending.payload));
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
      replace(c.key,cloud.payload?JSON.parse(cloud.payload):guest);
      if(first){setStatus('Google is connected. Backing up your demo progress.');const v=readLocal(c.key);if(v)capture(v);}
      else setStatus(cloud.deleted?'Saved progress was deleted. Start a fresh round or sign out.':'Restored from Firestore.');
    }
  }catch(e){if(current(c)){
    replace(c.key,readLocal(c.key));c.conflict=true;D('cloud-load').hidden=false;
    setStatus('Could not read Firestore. Edits stay in this browser; use Load cloud copy to reconnect.');
  }}finally{if(current(c))D('game-area').inert=false;}
}
function capture(state){
  const c=active;if(suppress||!c||!current(c)||c.deleting)return;
  let payload;try{payload=JSON.stringify(state);}catch{return;}
  if(payload===c.saved&&!c.running)return;
  c.latest=payload;
  saveLocal(c.key+':pending',{payload,base:c.revision});
  if(!c.conflict)void flush(c);
}
window.playCloudChange=capture;
window.playCloudToken=async()=>{
  const c=active,user=auth.currentUser;
  if(!c||!user||!current(c))return null;
  const token=await user.getIdToken();
  return current(c)?token:null;
};
async function flush(c){
  if(c.running||c.conflict||c.deleting||!current(c)||!c.latest)return;
  c.running=true;
  try{
    while(current(c)&&!c.deleting&&c.latest&&c.latest!==c.saved){
      const value=c.latest,base=c.revision;setStatus('Saving to Firestore…');
      const out=await runTransaction(db,async tx=>{
        if(!current(c))throw new Error('Obsolete account scope');
        const snap=await tx.get(c.ref);
        if(!current(c))throw new Error('Obsolete account scope');
        const old=snap.exists()?snap.data():null;
        const next=applyRecord(old,{revision:base,payload:value,deleteProgress:false});
        if(next.changed)tx.set(c.ref,next.record);
        return next.record;
      });
      if(!current(c))return;
      c.revision=out.revision;c.saved=out.payload;
      if(c.latest===c.saved)removeLocal(c.key+':pending');
      else saveLocal(c.key+':pending',{payload:c.latest,base:c.revision});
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
  const base=c.revision;c.deleting=true;D('game-area').inert=true;
  try{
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
    c.revision=out.revision;c.saved='';c.latest=null;
    removeLocal(c.key+':pending');replace(c.key,null);ui.clearCopy(c.key);
    setStatus('Deleted saved Demo Kid progress.');
  }catch(e){if(current(c))setStatus('Could not delete progress. Nothing was cleared from this browser.');}
  finally{if(current(c))D('game-area').inert=false;c.deleting=false;}
};
onAuthStateChanged(auth,u=>{
  const generation=++epoch;active=null;
  visible(!!u);
  if(!u){D('game-area').inert=false;replace(null,ui.browserCopy());setStatus(ui.hasGuestReadFailure()?'Browser storage could not be read. Reload before saving or importing this browser copy.':ui.hasGuestRecovery()?'Original demo progress was kept for recovery. New signed-out changes won’t be saved.':'Saved in this browser. Sign in with Google for cloud backup.');return;}
  const c={epoch:generation,uid:u.uid,ref:doc(db,'demoKid',u.uid),key:scope(u.uid),revision:0};
  active=c;replace(c.key,readLocal(c.key));setStatus('Checking your saved progress…');void load(c);
});
D('google-in').disabled=false;
