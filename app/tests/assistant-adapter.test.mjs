import test from 'node:test'; import assert from 'node:assert';
import { revealChunks, similarTitle, dedupeAnswer, createAssistantChatModel } from '../src/assistantAdapter.ts';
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
  const a=dedupeAnswer({reply:'Again!',card:{title:'Quiet Dino Nest Game',play:'p',watch_for:'w'}},['Quiet Dino Nest'],'dinosaurs');
  assert.notEqual(a.card.title,'Quiet Dino Nest Game'); assert.match(a.reply,/switch it up/);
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
  assert.equal(out[out.length-1].content[1].toolName,'game_card');
});
test('adapter capacity 429 falls back to a playable local game, no quota copy', async () => {
  const model=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async()=>new Response(JSON.stringify({error:'Live replies are paused for today.'}),{status:429})});
  const out=await collect(model.run({messages:[msg('user','hi')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  const last=out[out.length-1].content;
  assert.equal(last[1].toolName,'game_card'); assert.ok(last[1].args.title);
  assert.doesNotMatch(last[0].text,/paused|quota|limit|busy/i);
  assert.match(last[1].args.play,/Say:/,'exact words to say included');
});
test('adapter busy 429 retries with backoff on same turn_id, then succeeds', async () => {
  const bodies=[]; const waits=[];
  const model=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,
    sleepFn:async(ms)=>{waits.push(ms);},
    fetchFn:async(url,init)=>{bodies.push(JSON.parse(init.body));
      if(url.endsWith('/stream')||bodies.length<3)
        return new Response(JSON.stringify({error:'AI chat is busy.'}),{status:429});
      return new Response(JSON.stringify({reply:'Tap your knees softly together. Say: "tap, tap — freeze!"',card:{title:'Knee Tap Freeze',play:'Tap knees, then freeze.',watch_for:'A tap back.'}}),{status:200});}});
  const out=await collect(model.run({messages:[msg('user','a game please')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  const last=out[out.length-1].content;
  assert.equal(last[1].args.title,'Knee Tap Freeze');
  assert.ok(waits.length>=1,'backoff waited: '+waits);
  assert.equal(new Set(bodies.map(b=>b.turn_id)).size,1,'same turn_id across retries');
});
test('adapter busy 429 exhausted still yields a local game, never a bare error', async () => {
  let calls=0;
  const model=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async()=>{calls++;return new Response(JSON.stringify({error:'AI chat is busy.'}),{status:429});}});
  const out=await collect(model.run({messages:[msg('user','zero prep, one hand, melting down, 10 seconds')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  const last=out[out.length-1].content;
  assert.ok(calls>=3,'retried before fallback: '+calls);
  assert.equal(last[1].toolName,'game_card');
  assert.doesNotMatch(last[1].args.title+' '+last[1].args.play,/pot|spoon|drum|bang|fetch|grab/i,'zero-prep meltdown fallback is quiet, nothing to fetch');
  assert.match(last[1].args.play,/whisper|soft|quiet/i);
});
test('adapter developmental concern is local-only with pediatrician/screening referral', async () => {
  let fetched=false;
  const model=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async()=>{fetched=true;throw new Error('must not fetch');}});
  const out=await collect(model.run({messages:[msg('user','18mo not talking much yet, few words, should I worry')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  assert.equal(fetched,false);
  const last=out[out.length-1].content;
  assert.match(last[0].text,/pediatrician/); assert.match(last[0].text,/developmental screening/);
  assert.match(last[0].text,/early intervention/);
  assert.doesNotMatch(last[0].text,/own pace|don.t worry|probably fine/i);
  assert.equal(last[1].toolName,'game_card','gentle game still offered');
});
test('adapter failure turn pivots locally, hand-wash game completes the wash', async () => {
  const mk=()=>createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async()=>{throw new Error('must not fetch for failure pivot');}});
  const out=await collect(mk().run({messages:[msg('user',"that didn't work, too complicated, wandered off")],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  const card=out[out.length-1].content[1].args;
  assert.doesNotMatch(card.title+' '+card.play,/pot|spoon/i,'no repeat of the failed props');
  const model2=createAssistantChatModel({apiBase:'',guestId:'guest-1234567890',getSession:session,sleepFn:async()=>{},
    fetchFn:async()=>new Response(JSON.stringify({error:'AI chat is busy.'}),{status:429})});
  const out2=await collect(model2.run({messages:[msg('user','refuses hand washing, make it a game fast')],abortSignal:new AbortController().signal,runConfig:{},context:{}}));
  const card2=out2[out2.length-1].content[1].args;
  assert.match(card2.play,/soap/i); assert.match(card2.play,/rinse/i,'wash actually completed inside the game');
});
