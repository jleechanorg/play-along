import test from 'node:test'; import assert from 'node:assert';
import { loadGuestId, validGuestId, loadSession, saveSession, sanitizeSession, boundConversation, enterChildMode, childTap, exitChildMode, sessionProgress, createResilientStore, hydrateNativeSession, saveNativeConversation, parseShareLink, sharePlayLink, shareMessage, shareBaseUrl, LIVE_BASE_URL, resetAll, resetTap, thinkingLabel, CONVERSATION_KEY, GUEST_KEY, SESSION_KEY, DEFAULT_SESSION } from '../src/state.ts';
import * as stateModule from '../src/state.ts';
const NATIVE_RESET_KEY=stateModule.NATIVE_RESET_KEY??'playalong:native-reset:v1';
import { updateSession } from '../src/transport.ts';
import { createAssistantChatModel } from '../src/assistantAdapter.ts';
const mem=()=>{const m=new Map();return{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
test('guest id persists and validates',()=>{const s=mem();const a=loadGuestId(s,()=>'expo-abcdefghijklmnop');assert.ok(validGuestId(a));assert.equal(loadGuestId(s,()=>'expo-zzzzzzzzzzzzzzzz'),a);s.setItem('playalong:guest-id','bad!');assert.ok(validGuestId(loadGuestId(s,()=>'expo-abcdefghijklmnop')));});
test('session persists, clamps, sanitizes',()=>{const s=mem();saveSession(s,{ageMonths:99,track:'nope',rung:0,interest:'  cats\u0001 ',note:'x'.repeat(300)});const v=loadSession(s);assert.equal(v.ageMonths,36);assert.equal(v.ageKnown,false);assert.equal(v.track,'communication');assert.equal(v.rung,1);assert.equal(v.interest,'cats');assert.equal(v.note.length,240);assert.deepEqual(sanitizeSession(null).ageMonths,24);});
test('conversation bounded',()=>{const rows=Array.from({length:60},(_,i)=>({role:i%2?'assistant':'user',text:'t'+i}));assert.equal(boundConversation(rows).length,40);assert.equal(boundConversation([{role:'user',text:'  '}]).length,0);});
test('child mode taps/story/all-done/exit',()=>{let c=enterChildMode('dinosaurs');assert.ok(c.on&&c.story.length>10);const s1=c.story;c=childTap(c,'Tell me a story please!','dinosaurs');assert.notEqual(c.story,s1);c=childTap(c,'All done. Stop please.');assert.match(c.story,/All done/);c=childTap(c,'Again again please!');assert.match(c.story,/Again/);assert.equal(exitChildMode(c).on,false);assert.match(enterChildMode('dinosaurs','Quiet Dino Nest\nBuild it').story,/Quiet Dino Nest/);});
test('progress + outcome rung adaptation',()=>{assert.match(sessionProgress(0),/first game/);assert.match(sessionProgress(2),/2 turns/);const s={ageMonths:36,track:'social_pretend',rung:4};updateSession(s,'Did it alone');assert.equal(s.rung,4);updateSession(s,'Did it alone','alone');assert.equal(s.rung,5);updateSession(s,'Not yet / not into it');assert.equal(s.rung,5);updateSession(s,'Tried, not yet','notyet');assert.equal(s.rung,4);});
test('local-only safety never fetches',async()=>{let fetched=false;const t=createAssistantChatModel({apiBase:'',guestId:'expo-abcdefghijklmnop',getSession:()=>({ageMonths:36,track:'social_pretend',rung:4,interest:'dinosaurs'}),sleepFn:async()=>{},fetchFn:async()=>{fetched=true;throw new Error('must not fetch')}});const chunks=[];for await(const c of t.run({messages:[{id:'1',role:'user',content:[{type:'text',text:'he swallowed a coin'}]}],abortSignal:new AbortController().signal,runConfig:{},context:{}}))chunks.push(c);assert.equal(fetched,false);assert.ok(chunks.some(c=>c.content[0].type==='text'));assert.ok(!chunks.some(c=>c.content.some(p=>p.type==='tool-call')),'safety turn card null');});

test('native persistence: guest+session survive relaunch via async backend',async()=>{
  const disk=new Map();
  const backend={getItem:async k=>disk.get(k)??null,setItem:async(k,v)=>{disk.set(k,v)},removeItem:async k=>{disk.delete(k)}};
  const first=createResilientStore(backend);
  assert.equal(await first.hydrate(),'backend');
  const id=loadGuestId(first,()=>'expo-abcdefghijklmnop');
  saveSession(first,{ageMonths:24,track:'communication',rung:3,interest:'trains'});
  await new Promise(r=>setTimeout(r,0)); // write-through settles
  const relaunch=createResilientStore(backend);
  assert.equal(await relaunch.hydrate(),'backend');
  assert.equal(loadGuestId(relaunch,()=>'expo-zzzzzzzzzzzzzzzz'),id);
  assert.deepEqual(loadSession(relaunch),{ageMonths:24,track:'communication',rung:3,interest:'trains',note:undefined,constraints:undefined});
});
test('native persistence fallback: backend failure degrades to memory, no crash',async()=>{
  const broken={getItem:async()=>{throw new Error('unavailable')},setItem:async()=>{throw new Error('unavailable')},removeItem:async()=>{throw new Error('unavailable')}};
  const s=createResilientStore(broken);
  assert.equal(await s.hydrate(),'memory'); assert.equal(s.kind(),'memory');
  const id=loadGuestId(s,()=>'expo-abcdefghijklmnop'); assert.ok(validGuestId(id));
  saveSession(s,{ageMonths:18,track:'memory',rung:2,interest:'balls'});
  assert.equal(loadSession(s).interest,'balls'); // cache still serves session
  const none=createResilientStore(null);
  assert.equal(await none.hydrate(),'memory');
  assert.ok(validGuestId(loadGuestId(none,()=>'expo-abcdefghijklmnop')));
});

test('share link parity: recipient age/interest applied, hostile params clamped',()=>{
  const base={ageMonths:36,track:'social_pretend',rung:4,interest:'dinosaurs'};
  assert.deepEqual(parseShareLink('?play=1&age=24&interest=trains%2C%20balls',base),
    {ageMonths:24,track:'social_pretend',rung:4,interest:'trains, balls',note:undefined,ageKnown:true,constraints:undefined});
  assert.equal(parseShareLink('?age=24&interest=trains',base),null); // no play=1: saved session untouched
  assert.equal(parseShareLink('',base),null);
  const hostile=parseShareLink('?play=1&age=36&interest='+encodeURIComponent('<script>"cats"'),base);
  assert.equal(hostile.ageMonths,36); assert.equal(hostile.interest,'scriptcats');
  assert.equal(parseShareLink('?play=1&age=abc',base),null);
  assert.equal(parseShareLink('?play=1&age=999',base),null);
  assert.equal(parseShareLink('?play=1&interest=trains',base),null);
  const link=sharePlayLink({ageMonths:18,track:'memory',rung:2,interest:'pretend soup'},'https://example.test/');
  assert.equal(link,'https://example.test/?play=1&age=18&interest=pretend%20soup');
  assert.equal(parseShareLink(link.slice(link.indexOf('?')),base).interest,'pretend soup'); // round-trip
});

test('share button: message carries a round-trip link; native shares live web round',()=>{
  const sess={ageMonths:24,track:'social_pretend',rung:4,interest:'trains, balls'};
  const web=shareMessage(sess,shareBaseUrl('web','https://example.test'));
  assert.equal(web.url,'https://example.test/?play=1&age=24&interest=trains%2C%20balls');
  assert.match(web.text,/24 months/); assert.match(web.text,/trains, balls/);
  assert.equal(parseShareLink(web.url.slice(web.url.indexOf('?')),sess).interest,'trains, balls');
  assert.equal(shareBaseUrl('ios'),LIVE_BASE_URL);
  assert.equal(shareBaseUrl('android',''),LIVE_BASE_URL);
  assert.equal(shareBaseUrl('web',''),LIVE_BASE_URL); // no origin: still a working link
  assert.ok(shareMessage(sess,shareBaseUrl('ios')).url.startsWith(LIVE_BASE_URL+'?play=1'));
});

test('start over: two-tap guard, clears session+conversation, keeps guest id',()=>{
  const s=mem(); s.setItem(GUEST_KEY,'guest-1234567890abcd');
  saveSession(s,{ageMonths:18,track:'memory',rung:2,interest:'bubbles'});
  s.setItem(CONVERSATION_KEY,'[{"role":"user","text":"hi"}]');
  const arm=resetTap(null,1000); assert.equal(arm.confirmed,false);
  assert.equal(resetTap(arm.armedAt,9000).confirmed,false); // stale arm re-arms
  assert.equal(resetTap(arm.armedAt,3000).confirmed,true);
  const fresh=resetAll(s);
  assert.deepEqual(fresh,DEFAULT_SESSION);
  assert.equal(s.getItem(SESSION_KEY),null);
  assert.equal(s.getItem(CONVERSATION_KEY),null);
  assert.equal(s.getItem(GUEST_KEY),'guest-1234567890abcd'); // quota identity kept
  assert.equal(loadSession(s).ageMonths,DEFAULT_SESSION.ageMonths); assert.equal(loadSession(s).interest,DEFAULT_SESSION.interest);
});

test('thinking label stages reassure during reply wait', () => {
  assert.equal(thinkingLabel(0), 'Thinking…');
  assert.match(thinkingLabel(1500), /picking one game/);
  assert.match(thinkingLabel(4000), /almost there/);
  assert.match(thinkingLabel(9000), /keep playing/);
});

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const nativeGuest = 'expo-existing-1234567890';
const nativeSession = { ageMonths: 24, ageKnown: true, track: 'communication', rung: 3, interest: 'trains' };
const ordinaryRows = [
  { role: 'user', text: 'We love trains.' },
  { role: 'assistant', text: 'Take turns making train sounds.', gameTitle: 'Train sounds' },
];
const privateRows = [
  { role: 'user', text: 'Her full name is Fictional Sentinel.' },
  { role: 'assistant', text: 'Please keep personal details private.', gameTitle: 'Private fictional sentinel' },
];
const nativeDisk = () => new Map([
  [GUEST_KEY, nativeGuest],
  [SESSION_KEY, JSON.stringify(nativeSession)],
  [CONVERSATION_KEY, JSON.stringify([...ordinaryRows, ...privateRows])],
]);

test('native delayed bootstrap preserves guest and exact ordinary rows/title before settled capture', async () => {
  const disk = nativeDisk(), writes = [], reads = [];
  const reachedConversation = deferred(), releaseConversation = deferred();
  const backend = {
    async getItem(key) {
      reads.push(key);
      if (key === CONVERSATION_KEY) {
        reachedConversation.resolve();
        await releaseConversation.promise;
      }
      return disk.get(key) ?? null;
    },
    async setItem(key, value) { writes.push([key, value]); disk.set(key, value); },
    async removeItem(key) { writes.push([key, null]); disk.delete(key); },
  };
  const store = createResilientStore(backend);
  let ready = false;
  const startup = hydrateNativeSession(store, () => { throw new Error('must retain existing guest'); })
    .then(copy => { ready = true; return copy; });
  await reachedConversation.promise;
  assert.equal(ready, false);
  assert.deepEqual(reads, [GUEST_KEY, SESSION_KEY, CONVERSATION_KEY]);
  assert.equal(store.getItem(GUEST_KEY), null, 'partial read is not a snapshot');
  assert.equal(store.kind(), 'memory');
  assert.deepEqual(writes, []);
  releaseConversation.resolve();
  const copy = await startup;
  assert.equal(copy.guestId, nativeGuest);
  assert.equal(copy.session.interest, 'trains');
  assert.deepEqual(copy.conversation, ordinaryRows);
  assert.deepEqual(writes, [], 'restore is not a write');
  assert.equal(store.kind(), 'backend');

  // The mounted runtime restores text without tool-call metadata; a matching
  // first settled capture keeps the title and does not rewrite the store.
  const mountedTextRows = ordinaryRows.map(({ role, text }) => ({ role, text }));
  let previous = saveNativeConversation(store, copy.conversation, mountedTextRows);
  assert.deepEqual(previous, ordinaryRows);
  assert.deepEqual(writes, []);
  const nextRows = [...mountedTextRows, ...privateRows,
    { role: 'user', text: 'Another train game, please.' },
    { role: 'assistant', text: 'Pause for a whistle and copy it.', gameTitle: 'One more whistle' }];
  previous = saveNativeConversation(store, previous, nextRows);
  const expected = [...ordinaryRows, ...nextRows.slice(-2)];
  assert.deepEqual(JSON.parse(disk.get(CONVERSATION_KEY)), expected);
  assert.deepEqual(writes, [[CONVERSATION_KEY, JSON.stringify(expected)]]);
  assert.equal(disk.get(GUEST_KEY), nativeGuest);

  resetAll(store);
  assert.equal(disk.has(SESSION_KEY), false);
  assert.equal(disk.has(CONVERSATION_KEY), false);
  assert.equal(disk.get(GUEST_KEY), nativeGuest);
  const reopened = await hydrateNativeSession(createResilientStore(backend), () => { throw new Error('reset must retain guest'); });
  assert.equal(reopened.guestId, nativeGuest);
  assert.deepEqual(reopened.conversation, []);
});

test('native partial read blocks bootstrap and mint, then clean retry restores backend writing', async () => {
  const disk = nativeDisk(), writes = [];
  let fail = true, mint = 0;
  const backend = {
    async getItem(key) { if (fail && key === CONVERSATION_KEY) throw new Error('read interrupted'); return disk.get(key) ?? null; },
    async setItem(key, value) { writes.push([key, value]); disk.set(key, value); },
    async removeItem(key) { writes.push([key, null]); disk.delete(key); },
  };
  const store = createResilientStore(backend);
  const original = [...disk];
  const makeId = () => { mint++; return 'expo-new-1234567890'; };
  assert.equal(await hydrateNativeSession(store, makeId), null);
  assert.equal(store.kind(), 'memory');
  assert.equal(store.getItem(GUEST_KEY), null);
  assert.equal(store.getItem(SESSION_KEY), null);
  assert.equal(mint, 0);
  assert.deepEqual(writes, []);
  assert.deepEqual([...disk], original);
  fail = false;
  const copy = await hydrateNativeSession(store, makeId);
  assert.equal(copy.guestId, nativeGuest);
  assert.equal(store.kind(), 'backend');
  assert.equal(mint, 0);
  assert.deepEqual(copy.conversation, ordinaryRows);
  const next = [...copy.conversation, { role: 'user', text: 'Try another train sound.' }];
  saveNativeConversation(store, copy.conversation, next);
  assert.deepEqual(writes, [[CONVERSATION_KEY, JSON.stringify(next)]]);
  assert.equal(disk.get(GUEST_KEY), nativeGuest);

  // A later partial read must not replace an already complete cache; an
  // eventual complete null read clears stale values rather than merging.
  const before = store.getItem(SESSION_KEY);
  disk.delete(SESSION_KEY); disk.delete(CONVERSATION_KEY);
  fail = true;
  assert.equal(await store.hydrate(), 'memory');
  assert.equal(store.getItem(SESSION_KEY), before);
  fail = false;
  assert.equal(await store.hydrate(), 'backend');
  assert.equal(store.kind(), 'backend');
  assert.equal(store.getItem(SESSION_KEY), null);
  assert.equal(store.getItem(CONVERSATION_KEY), null);
});

test('native confirmed absence mints only after all reads and waits for identity write', async () => {
  const disk = new Map(), writes = [];
  const reachedWrite = deferred(), releaseWrite = deferred();
  const backend = {
    async getItem(key) { return disk.get(key) ?? null; },
    async setItem(key, value) { writes.push([key,value]); reachedWrite.resolve(); await releaseWrite.promise; disk.set(key,value); },
    async removeItem(key) { disk.delete(key); },
  };
  const store = createResilientStore(backend);
  let ready = false;
  const startup = hydrateNativeSession(store, () => 'expo-new-1234567890').then(copy => { ready = true; return copy; });
  await reachedWrite.promise;
  assert.equal(ready, false);
  assert.deepEqual(writes, [[GUEST_KEY, 'expo-new-1234567890']]);
  assert.equal(store.getItem(GUEST_KEY), null);
  releaseWrite.resolve();
  const copy = await startup;
  assert.equal(copy.guestId, disk.get(GUEST_KEY));
  assert.deepEqual(copy.conversation, []);
  assert.deepEqual(copy.session, DEFAULT_SESSION);
});

test('native uncertain identity write is not playable; retry reads committed identity without reminting', async () => {
  const disk = new Map(); let mints = 0, writes = 0;
  const backend = {
    async getItem(key) { return disk.get(key) ?? null; },
    async setItem(key, value) { writes++; disk.set(key,value); throw new Error('write acknowledgement lost'); },
    async removeItem(key) { disk.delete(key); },
  };
  const store = createResilientStore(backend);
  const makeId = () => { mints++; return 'expo-new-1234567890'; };
  assert.equal(await hydrateNativeSession(store, makeId), null);
  assert.equal(store.kind(), 'memory');
  const restored = await hydrateNativeSession(store, makeId);
  assert.equal(restored.guestId, disk.get(GUEST_KEY));
  assert.equal(mints, 1);
  assert.equal(writes, 1);
});

test('native malformed stored identity or conversation is not confirmed absence', async () => {
  for (const [key, malformed] of [[GUEST_KEY, 'invalid!'], [SESSION_KEY, '{'], [CONVERSATION_KEY, '{']]) {
    const disk = nativeDisk(); disk.set(key, malformed);
    const original = [...disk];
    const backend = {
      async getItem(key) { return disk.get(key) ?? null; },
      async setItem() { assert.fail('must not replace'); },
      async removeItem() { assert.fail('must not clear'); },
    };
    assert.equal(await hydrateNativeSession(createResilientStore(backend), () => assert.fail('must not mint')), null);
    assert.deepEqual([...disk], original);
  }
});

test('native store requires complete hydration and recovers real write-through after failure', async () => {
  const disk = nativeDisk(), writes = [];
  let failed = true;
  const backend = {
    async getItem(key) { if (failed && key === SESSION_KEY) throw new Error('interrupted'); return disk.get(key) ?? null; },
    async setItem(key, value) { writes.push([key,value]); disk.set(key,value); },
    async removeItem(key) { disk.delete(key); },
  };
  const store = createResilientStore(backend);
  assert.equal(await store.hydrate(), 'memory');
  assert.equal(store.getItem(GUEST_KEY), null, 'partial read must not install guest');
  assert.deepEqual(writes, []);
  failed = false;
  assert.equal(await store.hydrate(), 'backend');
  assert.equal(store.kind(), 'backend');
  assert.equal(store.getItem(CONVERSATION_KEY), disk.get(CONVERSATION_KEY));
  store.setItem(CONVERSATION_KEY, JSON.stringify(ordinaryRows));
  assert.deepEqual(writes, [[CONVERSATION_KEY, JSON.stringify(ordinaryRows)]]);
});

test('first-launch missing or invalid restored age is unknown and asks without a model POST', async () => {
  for (const raw of [null, {}, {ageMonths:null,ageKnown:true}, {ageMonths:'bad',ageKnown:true}, {ageMonths:'24',ageKnown:true}, {ageMonths:true,ageKnown:true}, {ageMonths:[24],ageKnown:true}, {ageMonths:0,ageKnown:true}, {ageMonths:Infinity,ageAsks:9}, {ageMonths:24,ageKnown:false}]) {
    const store=mem(); if(raw!==null)store.setItem(SESSION_KEY,JSON.stringify(raw));
    const session=loadSession(store);
    assert.equal(session.ageKnown,false,'not a deliberate age');
    const calls=[],chunks=[],saved=[];
    const adapter=createAssistantChatModel({apiBase:'',guestId:'expo-abcdefghijklmnop',getSession:()=>session,
      onSession:s=>saved.push(s),sleepFn:async()=>{},fetchFn:async(...args)=>{calls.push(args);throw new Error('unknown age must not dispatch');}});
    for await (const c of adapter.run({messages:[{id:'first',role:'user',content:'We like trains.'}],abortSignal:new AbortController().signal,runConfig:{},context:{}})) chunks.push(c);
    assert.equal(calls.length,0);
    assert.match(JSON.stringify(chunks.at(-1)),/how old/i);
    assert.equal(saved.at(-1).ageKnown,false);
  }
  const legacy=sanitizeSession({ageMonths:18,interest:'trains'});
  assert.equal(legacy.ageMonths,18);
  assert.equal(legacy.ageKnown,undefined,'valid legacy encoding is retained');
  assert.equal(sanitizeSession({ageMonths:30,ageKnown:true}).ageKnown,true);
  assert.equal(sharePlayLink(DEFAULT_SESSION,'https://example.test/'),'https://example.test/');
});

test('native reset drains older writes and waits for both durable removals before changing its cache',async()=>{
 const disk=nativeDisk(),writes=[],late=deferred(),arrived=deferred(),removeGate=deferred(),removeReached=deferred();
 const backend={
  async getItem(k){return disk.get(k)??null;},
  async setItem(k,v){writes.push([k,v]);if(k===SESSION_KEY){arrived.resolve();await late.promise;}disk.set(k,v);},
  async removeItem(k){writes.push([k,null]);if(k===CONVERSATION_KEY){removeReached.resolve();await removeGate.promise;}disk.delete(k);}
 };
 const store=createResilientStore(backend),copy=await hydrateNativeSession(store,()=>assert.fail('must retain guest'));
 assert.equal(copy.guestId,nativeGuest);
 saveSession(store,{...nativeSession,interest:'new ordinary interest'});
 await arrived.promise;
 let finished=false;
 const reset=(typeof store.resetProgress==='function'?store.resetProgress():Promise.resolve((resetAll(store),true))).then(ok=>{finished=true;return ok;});
 assert.equal(disk.has(NATIVE_RESET_KEY),false,'intent waits for older writes');
 store.setItem(CONVERSATION_KEY,'late capture must not write');
 late.resolve();await removeReached.promise;
 assert.equal(finished,false,'reset must wait for older write and durable removals');
 assert.equal(store.getItem(CONVERSATION_KEY),JSON.stringify([...ordinaryRows,...privateRows]),'cache remains until durable ack');
 assert.equal(disk.get(NATIVE_RESET_KEY),JSON.stringify({guestId:nativeGuest}));
 removeGate.resolve();assert.equal(await reset,true);
 assert.equal(store.getItem(SESSION_KEY),null);assert.equal(store.getItem(CONVERSATION_KEY),null);
 assert.equal(disk.has(SESSION_KEY),false);assert.equal(disk.has(CONVERSATION_KEY),false);
 assert.equal(disk.has(NATIVE_RESET_KEY),false);assert.equal(disk.get(GUEST_KEY),nativeGuest);
 assert.equal(writes.some(([k,v])=>k===CONVERSATION_KEY&&v!==null),false);
});
test('native partial reset failure keeps its runtime cache, and a restart completes the exact acknowledged guest intent',async()=>{
 const disk=nativeDisk(),writes=[];let fail=true;
 const backend={async getItem(k){return disk.get(k)??null;},async setItem(k,v){writes.push([k,v]);disk.set(k,v);},
  async removeItem(k){if(k===CONVERSATION_KEY&&fail)throw Error('simulated denial');writes.push([k,null]);disk.delete(k);}};
 const store=createResilientStore(backend);
 await hydrateNativeSession(store,()=>assert.fail('must retain guest'));
 const oldSession=store.getItem(SESSION_KEY),oldRows=store.getItem(CONVERSATION_KEY);
 assert.equal(await store.resetProgress(),false);
 assert.equal(store.getItem(SESSION_KEY),oldSession);assert.equal(store.getItem(CONVERSATION_KEY),oldRows);
 assert.equal(disk.has(SESSION_KEY),false);assert.equal(disk.get(CONVERSATION_KEY),oldRows);
 assert.equal(disk.get(NATIVE_RESET_KEY),JSON.stringify({guestId:nativeGuest}));
 const before=writes.length;saveNativeConversation(store,ordinaryRows,[]);assert.equal(writes.length,before,'failed reset blocks capture');
 const restarted=createResilientStore(backend);
 assert.equal(await hydrateNativeSession(restarted,()=>assert.fail('must retain guest')),null,'incomplete reset cannot mount');
 fail=false;
 const copy=await hydrateNativeSession(restarted,()=>assert.fail('must retain guest'));
 assert.deepEqual(copy.session,DEFAULT_SESSION);assert.deepEqual(copy.conversation,[]);
 assert.equal(copy.guestId,nativeGuest);assert.equal(disk.has(NATIVE_RESET_KEY),false);
});
test('native reset marker must bind exact current guest and be acknowledged before any deletion',async()=>{
 for(const marker of ['bad marker',JSON.stringify({guestId:'expo-other-guest-123456'})]){
  const disk=nativeDisk();disk.set(NATIVE_RESET_KEY,marker);
  const attempts=[];
  const backend={async getItem(k){return disk.get(k)??null;},async setItem(){attempts.push('set');},async removeItem(){attempts.push('remove');}};
  const store=createResilientStore(backend);
  assert.equal(await hydrateNativeSession(store,()=>assert.fail('must retain guest')),null);
  assert.equal(disk.get(NATIVE_RESET_KEY),marker);assert.equal(disk.get(GUEST_KEY),nativeGuest);assert.deepEqual(attempts,[]);
 }
 const disk=nativeDisk();
 const attempts=[];const backend={async getItem(k){return disk.get(k)??null;},async setItem(){/* acknowledgement without write */},async removeItem(){attempts.push('remove');}};
 const store=createResilientStore(backend);await hydrateNativeSession(store,()=>assert.fail('must retain guest'));
 const before=[...disk];assert.equal(await store.resetProgress(),false);assert.deepEqual([...disk],before);assert.deepEqual(attempts,[]);
});


test('legacy fractional age is unknown, never rounded into a confirmed age or share link', async () => {
  for (const raw of [{ ageMonths: 31.2 }, { ageMonths: 31.2, ageKnown: true }]) {
    const store = mem();
    store.setItem(SESSION_KEY, JSON.stringify(raw));
    const restored = loadSession(store);
    assert.equal(restored.ageMonths, DEFAULT_SESSION.ageMonths);
    assert.equal(restored.ageKnown, false);
    assert.equal(sharePlayLink(restored, 'https://example.test/'), 'https://example.test/');
    const calls = [], saved = [];
    const model = createAssistantChatModel({
      apiBase: '', guestId: 'guest-1234567890', getSession: () => restored,
      onSession: value => saved.push(value), sleepFn: async () => {},
      fetchFn: async (...args) => { calls.push(args); throw new Error('unknown age dispatched'); },
    });
    for await (const _ of model.run({
      messages: [{ role: 'user', id: 'restored-age', content: 'We like trains.' }],
      abortSignal: new AbortController().signal, runConfig: {}, context: {},
    })) { /* Consume the local age question. */ }
    assert.deepEqual(calls, []);
    assert.equal(saved.at(-1).ageKnown, false);
    assert.equal(saved.at(-1).ageMonths, DEFAULT_SESSION.ageMonths);
  }
  assert.equal(parseShareLink('?play=1&age=31.2&interest=trains', DEFAULT_SESSION), null);
  assert.equal(sanitizeSession({ ageMonths: 30 }).ageMonths, 30);
  assert.equal(sanitizeSession({ ageMonths: 30 }).ageKnown, undefined);
  assert.equal(sanitizeSession({ ageMonths: 48, ageKnown: true }).ageMonths, 36);
});

test('sharing an ordinary typed or imported emoji interest keeps the existing cap without a URI error', () => {
  const known = { ...DEFAULT_SESSION, ageMonths: 18, ageKnown: true };
  const base = 'https://example.test/';
  for (const [interest, expected] of [
    ['x'.repeat(119) + '🙂z', 'x'.repeat(119)],
    ['x'.repeat(118) + '🙂z', 'x'.repeat(118) + '🙂'],
    ['soft toys 🙂', 'soft toys 🙂'],
  ]) {
    const entered = updateSession({ ...known }, 'My child likes ' + interest);
    const imported = parseShareLink('?play=1&age=18&interest=' + encodeURIComponent(interest), known);
    for (const session of [entered, imported, { ...known, interest }]) {
      const store = mem();
      saveSession(store, session);
      const restored = loadSession(store);
      const msg = shareMessage(restored, base);
      assert.equal(restored.interest, expected);
      assert.ok(restored.interest.isWellFormed());
      assert.ok(msg.text.isWellFormed());
      assert.equal(new URL(msg.url).searchParams.get('interest'), expected);
      assert.equal(parseShareLink(new URL(msg.url).search, known).interest, expected);
      assert.equal(new URL(msg.url).searchParams.get('age'), '18');
    }
  }
});

test('sharing a restored unpaired surrogate normalizes only malformed text and keeps other session fields', () => {
  const store = mem();
  const previous = { ageMonths: 18, ageKnown: true, track: 'memory', rung: 3, interest: 'blocks\ud800 and balls\udc00', note: 'played\ud800', materials: 'soft toys\udc00', constraints: 'quiet\ud800' };
  store.setItem(SESSION_KEY, JSON.stringify(previous));
  const restored = loadSession(store);
  const share = shareMessage(restored, 'https://example.test/');
  assert.deepEqual(restored, { ...previous, interest: 'blocks\ufffd and balls\ufffd', note: 'played\ufffd', materials: 'soft toys\ufffd', constraints: 'quiet\ufffd' });
  assert.ok(share.text.isWellFormed());
  assert.equal(new URL(share.url).searchParams.get('interest'), 'blocks\ufffd and balls\ufffd');
  assert.equal(new URL(share.url).searchParams.get('age'), '18');
  assert.equal(sharePlayLink({ ...restored, ageKnown: false }, 'https://example.test/'), 'https://example.test/');
});

test('native saved conversation clipping stays scalar-safe at the existing 1200-unit boundary', async () => {
  const exact = 'x'.repeat(1198) + '🙂';
  const crossing = 'y'.repeat(1199);
  const rows = [
    { role: 'user', text: exact + 'z' },
    { role: 'assistant', text: crossing + '🙂z', gameTitle: 'Ordinary title 🙂' },
    { role: 'user', text: 'ready\ud800 and \udc00' },
    { role: 'assistant', text: 'Ordinary reply 🙂' },
    ...privateRows,
  ];
  const expected = [
    { ...rows[0], text: exact },
    { ...rows[1], text: crossing },
    { ...rows[2], text: 'ready\ufffd and \ufffd' },
    rows[3],
  ];
  const disk = nativeDisk(), writes = [];
  disk.set(CONVERSATION_KEY, JSON.stringify(rows));
  const backend = {
    async getItem(key) { return disk.get(key) ?? null; },
    async setItem(key, value) { writes.push([key, value]); disk.set(key, value); },
    async removeItem(key) { disk.delete(key); },
  };
  const store = createResilientStore(backend);
  const restored = await hydrateNativeSession(store, () => { throw new Error('must retain guest'); });
  assert.equal(restored.guestId, nativeGuest);
  assert.deepEqual(restored.conversation, expected);
  assert.deepEqual(writes, [], 'passive restore does not rewrite saved state');
  saveNativeConversation(store, [], rows);
  const persisted = JSON.parse(disk.get(CONVERSATION_KEY));
  assert.deepEqual(persisted, expected);
  assert.ok(persisted.every(row => row.text.length <= 1200 && row.text.isWellFormed()));
  assert.deepEqual(JSON.parse(JSON.stringify(boundConversation(rows))), expected);
});
