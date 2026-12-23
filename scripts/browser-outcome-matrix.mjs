// Real Chromium guest matrix: the shipped HTML, no live coach or Firebase.
// npm install --no-save --package-lock=false playwright@1.51.1
// npx playwright install chromium
// node scripts/browser-outcome-matrix.mjs
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {chromium} from 'playwright';

const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
const evidence=process.env.BROWSER_EVIDENCE_DIR||'browser-evidence';
await mkdir(evidence,{recursive:true});
const origin='http://127.0.0.1:8765';
const key='play-trails-fictional-v1',guestKey='playalong-guest-quota-id';
const labels={alone:'Did it alone',help:'Did it with help',tried:'Tried, not yet',unknown:'Not interested / unsure'};
const tracks=['memory','communication','problem_solving','social_pretend'];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const sha=value=>createHash('sha256').update(value).digest('hex');
const guestScopes=new Set();
const matrix=[];
const browser=await chromium.launch({headless:true});
try{
 for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  for(const [outcome,label] of Object.entries(labels)){
   const local=outcome==='unknown'; // Disengagement is intentionally handled locally.
   for(const failure of local?[false]:[false,true]){
    const scenario=viewport.width+'-'+outcome+'-'+(local?'local':failure?'http503':'ok');
    const context=await browser.newContext({viewport,serviceWorkers:'block'});
    try{
     // Every case starts at age intake in a distinct browser scope.
     await context.addInitScript(({key,guestKey,origin})=>{
      if(location.origin!==origin)return;
      window.fixtureEntry={state:localStorage.getItem(key),guest:localStorage.getItem(guestKey)};
     },{key,guestKey,origin});
     const requests=[],unexpected=[],errors=[],screens=[];
     let used=0,failOutcome=false;
     const quota=()=>({used,limit:10,remaining:10-used,scope:'browser',service_remaining:120-used});
     await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),method=req.method(),headers=req.headers();
      if(url.origin===origin){
       if(method==='GET'&&url.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
       // Guest-only fixture: external Firebase SDK and all non-fixture traffic are blocked.
       if(method==='GET'&&url.pathname==='/cloud.mjs')return route.fulfill({contentType:'text/javascript',body:'// synthetic guest fixture'});
       if(method==='GET'&&url.pathname==='/favicon.ico')return route.fulfill({status:204,body:''});
       if(method==='GET'&&url.pathname==='/api/capabilities'){
        const response={service:'playalong-rust',live_ai:true,live_ai_guest:true,quota:quota()};
        requests.push({method,path:url.pathname,guestHash:sha(headers['x-playalong-guest-id']??''),status:200,response});
        return route.fulfill({json:response});
       }
       if(method==='POST'&&url.pathname==='/api/chat'){
        const payload=JSON.parse(req.postData());
        const reject=failure&&failOutcome&&payload.message===label;
        if(!reject)used++;
        // In this synthetic 503 control the failed coach request consumes no
        // stub quota; this is NOT a real backend/provider refund receipt.
        const status=reject?503:200;
        const response=reject?{error:'Synthetic unavailable coach',quota:quota()}:
         {reply:'Synthetic coach response. Pause, copy their gesture, then wait.',card:{title:'Synthetic variation',play:'Pause and copy their gesture.',watch_for:'A look or wave.'},quota:quota()};
        requests.push({method,path:url.pathname,mode:headers['x-playalong-mode'],guestHash:sha(headers['x-playalong-guest-id']??''),hasFirebase:headers['x-playalong-firebase']!==undefined,body:payload,status,response});
        return route.fulfill({status,json:response});
       }
      }
      unexpected.push({method,origin:url.origin,path:url.pathname});return route.abort();
     });
     const page=await context.newPage();
     page.on('pageerror',error=>errors.push(error.message));
     const snapshot=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
     const posts=()=>requests.filter(r=>r.method==='POST');
     const send=async text=>{
      await page.locator('#note').fill(text);
      await page.locator('#add-note').click();
      await page.locator('#coach-typing').waitFor({state:'hidden'});
     };
     const view=async()=>{
      const card=page.locator('#ai-history .assistant:last-child #game-card');
      await card.waitFor({state:'visible'});
      const buttons=card.locator('[data-result]');
      assert.equal(await buttons.count(),4);
      const geometry=[];
      for(const button of await buttons.all()){
       assert.ok(await button.isEnabled());
       await button.scrollIntoViewIfNeeded();
       const box=await button.boundingBox();
       assert.ok(box&&box.width>=44&&box.height>=44&&box.x>=-1&&box.x+box.width<=viewport.width+1,JSON.stringify(box));
       assert.ok(await button.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),'outcome center obstructed');
       geometry.push({label:await button.innerText(),width:box.width,height:box.height});
      }
      assert.deepEqual(geometry.map(x=>x.label),Object.values(labels));
      const step=await page.locator('#step').innerText();
      const match=step.match(/Rung (\d+) of 6 · Game (\d+) of 2/);
      assert.ok(match,step);
      const progress=await page.locator('#progress').innerText();
      const practice=progress.match(/(\d+) recorded · Rung (\d+) of 6/);
      assert.ok(practice,progress);
      assert.ok(await page.locator('#note').isEnabled());
      assert.equal(await page.locator('#note').inputValue(),'');
      assert.ok(await page.locator('#add-note').isDisabled(),'empty composer must not send');
      assert.equal(await page.locator('#begin').count(),0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
      return {title:await page.locator('#activity').innerText(),prompt:await page.locator('#prompt').innerText(),step,progress,
       rung:Number(match[1])-1,variant:Number(match[2])-1,practiceRung:Number(practice[2])-1,geometry};
     };
     const capture=async stage=>{
      const bytes=await page.screenshot({fullPage:true,animations:'disabled'}),name=scenario+'-'+stage+'.png';
      await writeFile(join(evidence,name),bytes);screens.push({name,sha256:sha(bytes)});
     };
     await page.goto(origin+'/');
     assert.deepEqual(await page.evaluate(()=>window.fixtureEntry),{state:null,guest:null});
     await page.locator('#intake-prompt').waitFor({state:'visible'});
     assert.match(await page.locator('#intake-prompt').innerText(),/How old/);
     await send('30 months');await send('cats');
     const beforeView=await view(),before=await snapshot();
     assert.equal(before.intake.months,30);
     assert.equal(before.history.length,0);
     assert.ok(beforeView.rung>0,'pick an age above the floor so easier outcomes are distinguishable');
     await page.waitForFunction(key=>localStorage.getItem(key)!==null,guestKey);
     const initialGuest=await page.evaluate(key=>localStorage.getItem(key),guestKey);
     assert.match(initialGuest,uuid);
     const guestHash=sha(initialGuest);
     assert.ok(!guestScopes.has(guestHash),'fresh contexts must not share guest identity');
     guestScopes.add(guestHash);
     await capture('before');
     const oldButton=await page.locator('#game-card [data-result="'+outcome+'"]').elementHandle();
     assert.ok(oldButton);
     const beforePosts=posts().length,beforeUsed=used;
     failOutcome=true;
     await page.locator('#game-card [data-result="'+outcome+'"]').click();
     await page.locator('#coach-typing').waitFor({state:'hidden'});
     const afterView=await view(),after=await snapshot();
     const track=before.override?.track??before.track;
     assert.deepEqual(after.history,[...before.history,{id:before.nextId,track,rung:beforeView.rung,variant:beforeView.variant,result:outcome,note:''}]);
     assert.equal(after.nextId,before.nextId+1);
     assert.equal(after.start,before.start);assert.equal(after.track,track);
     const nextRung=outcome==='tried'||outcome==='unknown'?beforeView.rung-1:beforeView.rung;
     assert.equal(afterView.practiceRung,nextRung);
     assert.equal(afterView.rung,nextRung);
     assert.match(afterView.progress,/1 recorded/);
     const expectedPosts=beforePosts+(local?0:1);
     assert.equal(posts().length,expectedPosts);
     assert.equal(used,beforeUsed+(local||failure?0:1));
     const post=local?null:posts().at(-1),status=local?'local':post.status;
     if(post){
      assert.equal(post.body.message,label);assert.equal(post.body.note,label);
      assert.equal(post.mode,'demo');assert.equal(post.hasFirebase,false);
      assert.equal(post.guestHash,guestHash);assert.match(post.body.turn_id,uuid);
      assert.equal(post.body.age_months,30);assert.equal(post.body.track,tracks[track]);assert.equal(post.body.rung,nextRung+1);
      assert.equal(status,failure?503:200);
     }
     assert.equal(after.conversation.length,before.conversation.length+2);
     assert.deepEqual(after.conversation.slice(0,-2),before.conversation);
     assert.equal(await page.locator('#ai-history .user').last().innerText(),label);
     const reply=await page.locator('#ai-history .assistant').last().innerText();
     assert.ok(reply.includes('Recorded: '+label),reply);
     assert.ok(reply.includes(afterView.title),reply);
     if(local){
      assert.match(reply,/No need to push it/);
      assert.doesNotMatch(reply,/Synthetic coach response|refunded \/ not counted/);
     }else if(failure){
      assert.match(reply,/Could not confirm whether this turn counted/);
      assert.doesNotMatch(reply,/refunded \/ not counted/);
      assert.match(reply,/local reply still works/);
     }else assert.match(reply,/Synthetic coach response/);
     // A stale detached button is not a second physical play or a new request.
     await oldButton.evaluate(el=>{if(el.isConnected)throw Error('old button still active');el.click();});
     await oldButton.dispose();
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     assert.deepEqual(await snapshot(),after);
     assert.equal(posts().length,expectedPosts);
     await capture('after');
     await page.reload();
     const restoredView=await view(),restored=await snapshot();
     const entry=await page.evaluate(()=>window.fixtureEntry);
     assert.deepEqual(JSON.parse(entry.state),after);
     assert.equal(sha(entry.guest),guestHash);
     assert.deepEqual(restored.history,after.history);
     assert.equal(restored.nextId,after.nextId);assert.equal(restored.track,after.track);assert.equal(restored.start,after.start);
     assert.deepEqual(restored.conversation,after.conversation);
     assert.deepEqual({title:restoredView.title,step:restoredView.step,progress:restoredView.progress},
      {title:afterView.title,step:afterView.step,progress:afterView.progress});
     assert.equal(posts().length,expectedPosts,'reload must not resubmit a play');
     assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
     const receipt={fixture:'Synthetic guest Chromium; 503 and quota are intercepted, not live refunds',scenario,viewport,outcome,status,guestHash,
      beforeView,afterView,restoredView,before,after,restored,requests,screens,unexpected,errors};
     const filename=scenario+'-result.json';
     await writeFile(join(evidence,filename),JSON.stringify(receipt,null,2)+'\n');
     matrix.push({scenario,outcome,status,guestHash,receipt:filename,screens,result:'PASS'});
     console.log(JSON.stringify(matrix.at(-1)));
    }finally{await context.close();}
   }
  }
 }
 assert.equal(matrix.length,14);assert.equal(guestScopes.size,14);
 await writeFile(join(evidence,'outcome-matrix.json'),JSON.stringify({matrix},null,2)+'\n');
 console.log('CHROMIUM OUTCOME MATRIX PASS 14/14 (2 viewports × [3 live-mode outcomes × 200/503 + disengagement local-only])');
}finally{await browser.close();}
