// Synthetic signed-in Chromium fixture. Real dist/index.html, cloud.mjs and
// persistence.mjs; Firebase SDK modules are intercepted, never contacted.
// Run with Playwright 1.51.1 and Chromium installed.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {chromium} from 'playwright';

const dist=new URL('../dist/',import.meta.url);
const files=Object.fromEntries(await Promise.all(['index.html','cloud.mjs','persistence.mjs'].map(async name=>[name,await readFile(new URL(name,dist),'utf8')])));
const origin='http://127.0.0.1:8765',cdn='https://www.gstatic.com/firebasejs/11.10.0/';
const uid='fictional-fixture-user',scope='play-trails-fictional-v1:google:'+uid;
const concern="I'm worried she isn't talking. 36 months, likes dinosaurs, only have cushions",note='She stirred and smiled at me';
const markers=['36 months','dinosaurs','cushions'];
const privateFree=value=>{const raw=JSON.stringify(value).toLowerCase();assert.ok(!raw.includes(concern.toLowerCase()));for(const marker of markers)assert.ok(!raw.includes(marker),'concern marker leaked');};
const evidence=process.env.BROWSER_EVIDENCE_DIR||'browser-evidence';
await mkdir(evidence,{recursive:true});
const modules={
 'firebase-app.js':'export const initializeApp=()=>({});',
 'firebase-auth.js':`
 const auth={currentUser:null};let changed;
 export const getAuth=()=>auth;
 export class GoogleAuthProvider{}
 export function onAuthStateChanged(a,callback){changed=callback;queueMicrotask(()=>callback(a.currentUser));}
 export async function signInWithPopup(a){a.currentUser={uid:'fictional-fixture-user',getIdToken:async()=> 'fixture-not-a-token'};changed(a.currentUser);}
 export async function signOut(a){a.currentUser=null;changed(null);}
 `,
 'firebase-firestore.js':`
 export const getFirestore=()=>({});
 export const doc=(_db,...path)=>path;
 const snapshot=r=>({exists:()=>r!==null,data:()=>r});
 export const getDocFromServer=async ref=>snapshot(await window.fixtureRead(ref));
 export async function runTransaction(_db,callback){
  let pending=null;
  const tx={get:getDocFromServer,set(ref,record){if(pending)throw Error('multiple writes');pending={ref,record};}};
  const result=await callback(tx);
  if(pending)await window.fixtureWrite(pending.ref,pending.record);
  return result;
 }
 `
};
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  let record=null;const writes=[],requests=[],reads=[],unexpected=[],errors=[],screens=[];
  const checkRef=ref=>assert.deepEqual(ref,['demoKid',uid],'unexpected synthetic collection/key');
  async function fresh(){
   const context=await browser.newContext({viewport,serviceWorkers:'block'});
   await context.exposeBinding('fixtureRead',(_source,ref)=>{checkRef(ref);reads.push(structuredClone(record));return structuredClone(record);});
   await context.exposeBinding('fixtureWrite',(_source,ref,next)=>{
    checkRef(ref);assert.equal(next.revision,(record?.revision??0)+1);assert.equal(next.deleted,false);
    assert.equal(typeof next.payload,'string');privateFree(next);
    record=structuredClone(next);writes.push(record);
   });
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    if(method==='GET'&&req.url().startsWith(cdn)){
     const name=req.url().slice(cdn.length);
     if(Object.hasOwn(modules,name))return route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':origin},body:modules[name]});
    }
    if(url.origin===origin){
     if(method==='GET'&&url.pathname==='/')return route.fulfill({contentType:'text/html',body:files['index.html']});
     if(method==='GET'&&['/cloud.mjs','/persistence.mjs'].includes(url.pathname))return route.fulfill({contentType:'text/javascript',body:files[url.pathname.slice(1)]});
     if(method==='GET'&&url.pathname==='/favicon.ico')return route.fulfill({status:204,body:''});
     const quota={used:1,limit:20,remaining:19,scope:'account',service_remaining:119};
     if(method==='GET'&&url.pathname==='/api/capabilities')return route.fulfill({json:{service:'playalong-rust',live_ai:true,live_ai_guest:true,quota}});
     if(method==='POST'&&url.pathname==='/api/chat'){
      assert.equal(req.headers()['x-playalong-firebase'],'fixture-not-a-token');
      assert.equal(req.headers()['x-playalong-mode'],undefined);
      const payload=JSON.parse(req.postData());privateFree(payload);
      const response={reply:'Synthetic coach response. Follow their lead.',card:{title:'Synthetic variation',play:'Copy their gesture.',watch_for:'A look or wave.'},quota};
      requests.push({method,path:url.pathname,auth:'X-PlayAlong-Firebase <synthetic redacted>',payload,response});
      return route.fulfill({json:response});
     }
    }
    unexpected.push({method,origin:url.origin,path:url.pathname});return route.abort();
   });
   const page=await context.newPage();
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+'/');
   assert.equal(await page.evaluate(key=>localStorage.getItem(key),scope),null,'fresh context has no signed-in copy');
   await page.locator('#settings').evaluate(el=>el.open=true);
   await page.locator('#google-in').click();
   await page.locator('#google-out').waitFor({state:'visible'});
   await page.waitForFunction(()=>!document.getElementById('game-area').inert);
   await page.locator('#settings').evaluate(el=>el.open=false);
   return {context,page};
  }
  const settled=async page=>{await page.waitForFunction(async key=>{
   const value=await window.fixtureRead(['demoKid','fictional-fixture-user']);
   return value!==null&&value.payload===localStorage.getItem(key)&&localStorage.getItem(key+':pending')===null;
  },scope);return structuredClone(record);};
  const send=async(page,text)=>{await page.locator('#note').fill(text);await page.locator('#add-note').click();await page.locator('#coach-typing').waitFor({state:'hidden'});return settled(page);};
  const outcome=async page=>{await page.locator('#game-card [data-result="alone"]').click();await page.locator('#coach-typing').waitFor({state:'hidden'});return settled(page);};
  const payload=r=>JSON.parse(r.payload);
  const practice=r=>{const s=payload(r);return {start:s.start,track:s.track,history:s.history,nextId:s.nextId};};
  const capture=async(page,stage)=>{const bytes=await page.screenshot({fullPage:true,animations:'disabled'}),name='signed-'+viewport.width+'-'+stage+'.png';await writeFile(join(evidence,name),bytes);screens.push({name,sha256:createHash('sha256').update(bytes).digest('hex')});};
  const first=await fresh();let stages;
  try{
   const p=first.page;
   assert.equal(reads[0],null,'initial demoKid absent');
   await send(p,'One year');const before=await send(p,'cats');
   await p.locator('#game-card').waitFor({state:'visible'});
   assert.equal(payload(before).intake.months,12);
   const beforeProgress=await p.locator('#progress').innerText();
   const setup=async()=>({title:await p.locator('#activity').innerText(),prompt:await p.locator('#prompt').innerText()});
   const firstSetup=await setup(),one=await outcome(p),secondSetup=await setup();
   assert.notDeepEqual(firstSetup,secondSetup,'visible setups differ');
   const two=await outcome(p);
   const outcomes=payload(two).history.slice(-2);
   assert.equal(payload(one).history.length,payload(before).history.length+1);
   assert.equal(payload(two).history.length,payload(one).history.length+1);
   assert.ok(outcomes.every(x=>x.result==='alone'));
   assert.equal(outcomes[0].track,outcomes[1].track);
   assert.equal(outcomes[0].rung,outcomes[1].rung);
   assert.notEqual(outcomes[0].variant,outcomes[1].variant);
   const afterProgress=await p.locator('#progress').innerText();
   assert.notEqual(afterProgress,beforeProgress);
   await capture(p,'outcome');
   const beforeNoteRequests=requests.length,afterNote=await send(p,note);
   assert.equal(requests.length,beforeNoteRequests+1);
   assert.deepEqual(practice(afterNote),practice(two));assert.ok(afterNote.revision>two.revision);
   assert.equal(await p.locator('#progress').innerText(),afterProgress);
   assert.ok(afterNote.payload.includes(note));
   const beforeConcernContext=Object.fromEntries(['age_months','track','rung','interest'].map(k=>[k,requests.at(-1).payload[k]]));
   assert.equal(beforeConcernContext.age_months,12);await capture(p,'note');
   const beforeConcernRequests=requests.length,firstConcernWrite=writes.length,afterConcern=await send(p,concern);
   const outsideConversation=r=>{const {conversation,...rest}=payload(r);return rest;};
   assert.deepEqual(outsideConversation(afterConcern),outsideConversation(afterNote));
   for(const r of writes.slice(firstConcernWrite)){privateFree(r);assert.deepEqual(outsideConversation(r),outsideConversation(afterNote));}
   const local=await p.evaluate(key=>JSON.parse(localStorage.getItem(key)),scope);
   privateFree(local);assert.deepEqual(local,payload(afterConcern));
   assert.equal(requests.length,beforeConcernRequests,'concern must not call coach');
   assert.deepEqual(practice(afterConcern),practice(afterNote));
   assert.ok(!afterConcern.payload.includes(concern));
   assert.ok(afterConcern.payload.includes('Development question (details not saved)'));
   assert.match(await p.locator('#ai-history .assistant').last().innerText(),/can[’']t tell you whether there[’']s a delay/i);
   assert.match(await p.locator('#ai-history .assistant').last().innerText(),/pediatrician/i);
   await capture(p,'concern');
   stages={before,one,two,afterNote,afterConcern,beforeProgress,afterProgress,firstSetup,secondSetup,beforeConcernContext};
  }finally{await first.context.close();}
  const beforeRestoreWrites=writes.length;
  const restored=await fresh();let reload,afterFollowup;
  try{
   await restored.page.locator('#game-card').waitFor({state:'visible'});
   await restored.page.waitForFunction(()=>document.getElementById('cloud-status').textContent==='Restored from Firestore.');
   reload=structuredClone(record);
   assert.deepEqual(reload,stages.afterConcern,'restore leaves record unchanged');
   assert.equal(writes.length,beforeRestoreWrites);
   const restoredLocal=await restored.page.evaluate(key=>JSON.parse(localStorage.getItem(key)),scope);
   const {conversation:localRows,...localState}=restoredLocal;
   const {conversation:cloudRows,...cloudState}=payload(reload);
   assert.deepEqual(localState,cloudState);
   // Shipped restore deliberately normalizes conversation text to 650 characters.
   const normalizedRows=rows=>rows.map(({role,text})=>({role,text:text.slice(0,650)}));
   assert.deepEqual(normalizedRows(localRows),normalizedRows(cloudRows));
   privateFree(restoredLocal);
   assert.deepEqual(practice(reload),practice(stages.afterConcern));
   privateFree(reload);await capture(restored.page,'restored');
   const beforeFollowup=requests.length;
   afterFollowup=await send(restored.page,'She smiled again');
   assert.equal(requests.length,beforeFollowup+1);
   privateFree(requests.at(-1).payload);privateFree(afterFollowup);
   assert.deepEqual(Object.fromEntries(['age_months','track','rung','interest'].map(k=>[k,requests.at(-1).payload[k]])),stages.beforeConcernContext);
   assert.equal(requests.at(-1).payload.age_months,12);
   assert.match(await restored.page.locator('#ai-history .assistant').last().innerText(),/Synthetic coach response/);
   assert.deepEqual(practice(afterFollowup),practice(reload));
  }finally{await restored.context.close();}
  assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  await writeFile(join(evidence,'signed-'+viewport.width+'-result.json'),JSON.stringify({fixture:'synthetic signed-in Chromium, intercepted Firebase SDK and coach, not live Firestore',viewport,stages,reload,afterFollowup,writes,requests,screens,unexpected,errors},null,2)+'\n');
  console.log(JSON.stringify({viewport,fixture:'synthetic signed-in',writes:writes.length,chatPosts:requests.length,concernPosts:0,screens,result:'PASS'}));
 }
}finally{await browser.close();}
