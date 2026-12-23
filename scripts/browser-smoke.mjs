// Real Chromium, synthetic guest-only fixture; no live coach or Firebase.
// npm install --no-save --package-lock=false playwright@1.51.1
// npx playwright install chromium
// node scripts/browser-smoke.mjs
import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {chromium} from 'playwright';

const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
const evidence=process.env.BROWSER_EVIDENCE_DIR||'browser-evidence';
await mkdir(evidence,{recursive:true});
const origin='http://127.0.0.1:8765';
const key='play-trails-fictional-v1';
const concern="I'm worried she isn't talking";
const quota={used:1,limit:10,remaining:9,scope:'browser',service_remaining:119};
const browser=await chromium.launch({headless:true});
try {
 for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  const context=await browser.newContext({viewport,serviceWorkers:'block'});
  try {
   const requests=[],unexpected=[],errors=[],screens=[];
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    const method=req.method(),body=req.postData();
    if(url.origin!==origin){unexpected.push({origin:url.origin,path:url.pathname,method});return route.abort();}
    if(method==='GET'&&url.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
    // Keep Firebase disabled in this guest-only fixture. Never contact CDN/auth.
    if(method==='GET'&&url.pathname==='/cloud.mjs')return route.fulfill({contentType:'text/javascript',body:'// synthetic guest fixture'});
    if(method==='GET'&&url.pathname==='/favicon.ico')return route.fulfill({status:204,body:''});
    if(method==='GET'&&url.pathname==='/api/capabilities'){
     requests.push({method,path:url.pathname});
     return route.fulfill({json:{service:'playalong-rust',live_ai:true,live_ai_guest:true,quota}});
    }
    if(method==='POST'&&url.pathname==='/api/chat'){
     const payload=JSON.parse(body);
     requests.push({method,path:url.pathname,mode:req.headers()['x-playalong-mode'],body:payload});
     return route.fulfill({json:{reply:'Synthetic coach response. Follow their lead.',card:{title:'Synthetic variation',play:'Copy their gesture.',watch_for:'A look or wave.'},quota}});
    }
    unexpected.push({method,path:url.pathname});return route.abort();
   });
   const page=await context.newPage();
   page.on('pageerror',e=>errors.push(e.message));
   const snapshot=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
   const practice=s=>({start:s.start,track:s.track,nextId:s.nextId,history:s.history});
   const send=async input=>{
    await page.locator('#note').fill(input);
    await page.locator('#add-note').click();
    await page.locator('#coach-typing').waitFor({state:'hidden'});
   };
   const checkCard=async()=>{
    await page.locator('#ai-history .assistant:last-child #game-card').waitFor({state:'visible'});
    const controls=page.locator('#game-card [data-result]');
    assert.equal(await controls.count(),4);
    const geometry=[];
    for(const b of await controls.all()){
     assert.ok(await b.isVisible());assert.ok(await b.isEnabled());
     await b.scrollIntoViewIfNeeded();
     assert.ok(await b.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),'outcome center is obstructed');
     const box=await b.boundingBox();
     assert.ok(box&&box.width>=44&&box.height>=44&&box.x>=-1&&box.x+box.width<=viewport.width+1,JSON.stringify(box));
     geometry.push({label:await b.innerText(),width:box.width,height:box.height});
    }
    assert.deepEqual(geometry.map(x=>x.label),['Did it alone','Did it with help','Tried, not yet','Not interested / unsure']);
    assert.ok(await page.locator('#note').isEnabled());
    assert.equal(await page.locator('#begin').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
    return geometry;
   };
   const capture=async stage=>{
    const bytes=await page.screenshot({fullPage:true,animations:'disabled'});
    const name=viewport.width+'-'+stage+'.png';
    await writeFile(join(evidence,name),bytes);
    screens.push({name,sha256:createHash('sha256').update(bytes).digest('hex')});
   };
   await page.goto(origin+'/');
   await page.locator('#intake-prompt').waitFor({state:'visible'});
   assert.match(await page.locator('#intake-prompt').innerText(),/How old/);
   await send('One year');
   assert.equal((await snapshot()).intake.months,12);
   assert.match(await page.locator('#intake-prompt').innerText(),/like to play with/);
   await send('cats');
   const geometry=await checkCard();
   await capture('first-card');
   const beforeOutcome=await snapshot();
   const beforeCalls=requests.filter(r=>r.method==='POST').length;
   await page.locator('#game-card [data-result="alone"]').click();
   await page.locator('#coach-typing').waitFor({state:'hidden'});
   const afterOutcome=await snapshot();
   assert.equal(afterOutcome.history.length,beforeOutcome.history.length+1);
   assert.equal(afterOutcome.history.at(-1).result,'alone');
   assert.equal(requests.filter(r=>r.method==='POST').length,beforeCalls+1);
   assert.match(await page.locator('#ai-history .user').last().innerText(),/Did it alone/);
   assert.match(await page.locator('#ai-history .assistant').last().innerText(),/Synthetic coach response/);
   await checkCard();await capture('outcome');
   await send('She stirred and smiled at me');
   const afterNote=await snapshot();
   assert.deepEqual(practice(afterNote),practice(afterOutcome),'typed note must not score progress');
   assert.equal(requests.filter(r=>r.method==='POST').length,beforeCalls+2);
   assert.equal(await page.locator('#ai-history .user').last().innerText(),'She stirred and smiled at me');
   assert.match(await page.locator('#ai-history .assistant').last().innerText(),/Synthetic coach response/);
   await checkCard();await capture('note');
   const requestCount=requests.length;
   await send(concern);
   const afterConcern=await snapshot();
   assert.deepEqual(practice(afterConcern),practice(afterNote),'concern must not score progress');
   assert.equal(requests.length,requestCount,'concern must make no API request');
   assert.ok(!JSON.stringify(afterConcern).includes(concern),'concern must not persist');
   const concernReply=await page.locator('#ai-history .assistant').last().innerText();
   assert.match(concernReply,/can[’']t tell you whether there[’']s a delay|doesn[’']t diagnose|does not diagnose/i);
   assert.match(concernReply,/pediatrician/i);
   assert.match(concernReply,/developmental screening/i);
   await capture('concern');
   await page.reload();
   await checkCard();
   const reloaded=await snapshot();
   assert.deepEqual(practice(reloaded),practice(afterConcern),'guest reload retains progress');
   assert.ok(!JSON.stringify(reloaded).includes(concern),'concern must not persist after reload');
   assert.deepEqual(unexpected,[],'unexpected network request');
   assert.deepEqual(errors,[],'runtime errors');
   const result={fixture:'synthetic guest Chromium only; Firebase disabled; API responses stubbed',viewport,geometry,requests,screens,beforeOutcome,afterOutcome,afterNote,afterConcern,reloaded,unexpected,errors};
   await writeFile(join(evidence,viewport.width+'-result.json'),JSON.stringify(result,null,2)+'\n');
   console.log(JSON.stringify({viewport,geometry,screens,chatPosts:requests.filter(r=>r.method==='POST').length,concernRequests:0,result:'PASS'}));
  } finally {await context.close();}
 }
} finally {await browser.close();}
