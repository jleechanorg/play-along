import test from 'node:test'; import assert from 'node:assert';
import { revealChunks, similarTitle, dedupeAnswer, createAssistantChatModel } from '../src/assistantAdapter.ts';
import { boundConversation } from '../src/state.ts';
import { filterSyncRows } from '../src/cloudSync.ts';
const session = () => ({ageMonths:36,track:'social_pretend',rung:4,interest:'dinosaurs, blocks'});
const msg = (role,text,id) => ({id:id||role+'-1',role,content:[{type:'text',text}],parts:[{type:'text',text}]});
async function collect(gen){const out=[];for await(const x of gen)out.push(x);return out;}
test('revealChunks is cumulative, bounded, ends exact', () => {
  const text='one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen';
  const c=revealChunks(text); assert.ok(c.length>1 && c.length<=13);
  assert.equal(c[c.length-1],text);
  for(let i=1;i<c.length;i++) assert.ok(c[i].startsWith(c[i-1].trimEnd().slice(0,5)));
});
test('similarTitle catches near-identical game, not a different one', () => {
  assert.ok(similarTitle('Quiet Dino Nest','Quiet Dino Nest Game'));
  assert.ok(!similarTitle('Quiet Dino Nest','Whisper Dino Parade'));
  const a=dedupeAnswer({reply:'Again!',card:{title:'Quiet Dino Nest Game',play:'p',watch_for:'w',script:'“Go!”'}},['Quiet Dino Nest'],'dinosaurs');
  assert.notEqual(a.card.title,'Quiet Dino Nest Game'); assert.match(a.reply,/fresh one/); assert.doesNotMatch(a.reply,/switch it up|same game again/);
});
test('adapter streams text then game_card tool-call part, guest headers sent', async () => {
  let seen;
  const model=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async(url,init)=>{seen={url,init};return new Response(JSON.stringify({reply:'Dinosaurs and blocks are perfect together today. Try this calm game and let them lead the last step together.',card:{title:'Quiet Dino Nest',play:'Build a nest.',watch_for:'Placing a block.'}}),{status:200});}});
  const out=await collect(model.run({messages:[msg('user','My 3 year old loves dinosaurs and blocks')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  assert.ok(out.length>2,'progressive chunks');
  assert.match(out[0].content[0].text,/▍$/);
  const last=out[out.length-1].content;
  assert.equal(last[0].type,'text'); assert.ok(!last[0].text.includes('▍'));
  assert.equal(last[1].type,'tool-call'); assert.equal(last[1].toolName,'game_card');
  assert.equal(last[1].args.title,'Quiet Dino Nest');
  assert.equal(seen.init.headers['X-PlayAlong-Guest-Id'],'guest-1234567890');
  assert.equal(JSON.parse(seen.init.body).age_months,36);
  const tid=JSON.parse(seen.init.body).turn_id; assert.ok(tid.length>=16&&tid.length<=64&&/^[A-Za-z0-9_-]+$/.test(tid),'backend turn_id contract: '+tid);
});
test('adapter local-only safety turn never fetches', async () => {
  let fetched=false;
  const model=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async()=>{fetched=true;throw new Error('must not fetch');}});
  const out=await collect(model.run({messages:[msg('user','my toddler put a bead in their mouth')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  assert.equal(fetched,false); assert.ok(out.length>=1);
  assert.ok(!out[out.length-1].content.some(p=>p.type==='tool-call'),'safety turn has no game card');
  assert.match(out[out.length-1].content[0].text,/Poison Control/);
});
test('adapter busy 429 gives friendly local game, no quota copy', async () => {
  const model=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async()=>new Response(JSON.stringify({error:'AI chat is busy.'}),{status:429})});
  const out=await collect(model.run({messages:[msg('user','hi')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  const last=out[out.length-1].content;
  assert.match(last[0].text,/Lots of families are playing/);
  assert.ok(!/quota|paused|limit/i.test(last[0].text));
  assert.ok(last[1].args.script.includes('“'));
});

test('developmental concerns never update saved session or enter follow-up history', async () => {
  const original = {...session(), ageMonths:24, ageKnown:true};
  let current = {...original};
  const saves = [], requests = [];
  const model = createAssistantChatModel({
    apiBase:'', guestId:'guest-1234567890', getSession:() => current,
    onSession:next => {current = next; saves.push({...next});}, sleepFn:async () => {},
    fetchFn:async (url,init) => {
      requests.push({url,body:JSON.parse(init.body)});
      return new Response(JSON.stringify({reply:'Try a quiet game.',card:{title:'Quiet Dino Nest',play:'Build a nest.',watch_for:'Placing a block.'}}),{status:200});
    },
  });
  const messages = [];
  const run = () => collect(model.run({messages,abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  for (const [i,text] of ["Not yet saying any words, and I'm worried.", "I'm worried she is not walking at 18 months."].entries()) {
    const user = msg('user',text,'concern-'+i);
    messages.push(user);
    const updates = await run();
    const last = updates.at(-1).content;
    assert.match(last[0].text,/pediatrician/i);
    assert.match(last[0].text,/doesn't diagnose|can't tell/i);
    assert.ok(!last.some(p => p.type === 'tool-call'));
    messages.push(msg('assistant',last[0].text,'local-'+i));
  }
  assert.deepEqual({current,saves,requests},{current:original,saves:[],requests:[]},'private local turns never update age, rung, constraints or persist session');
  const rows = messages.map(m => ({role:m.role,text:m.parts[0].text}));
  assert.deepEqual(boundConversation(rows),[],'both actual concern turns are excluded from device conversation');
  assert.deepEqual(filterSyncRows(rows),[],'both actual concern turns are excluded from cloud conversation');
  messages.push(msg('user','Build a nest with blocks','ordinary'));
  await run();
  assert.deepEqual(requests.map(x=>x.url),['/api/chat/stream','/api/chat']);
  for (const {body} of requests) {
    assert.equal(body.age_months,24);
    assert.equal(body.rung,4);
    assert.equal(body.constraints,undefined);
    assert.doesNotMatch(JSON.stringify(body),/not walking|18 months|saying any words|pediatrician/i);
  }
  assert.equal(saves.length,1,'ordinary play still saves');
  messages.push(msg('user','Not yet / not into it','explicit-outcome'));
  await run();
  assert.equal(current.rung,3,'explicit outcome still updates difficulty');
});
