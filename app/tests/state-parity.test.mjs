import test from 'node:test'; import assert from 'node:assert';
import { loadGuestId, validGuestId, loadSession, saveSession, sanitizeSession, boundConversation, enterChildMode, childTap, exitChildMode, sessionProgress, createResilientStore, parseShareLink, sharePlayLink, shareMessage, shareBaseUrl, LIVE_BASE_URL, resetAll, resetTap, thinkingLabel, CONVERSATION_KEY, GUEST_KEY, SESSION_KEY, DEFAULT_SESSION } from '../src/state.ts';
import { updateSession } from '../src/transport.ts';
import { createAssistantChatModel } from '../src/assistantAdapter.ts';
const mem=()=>{const m=new Map();return{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
test('guest id persists and validates',()=>{const s=mem();const a=loadGuestId(s,()=>'expo-abcdefghijklmnop');assert.ok(validGuestId(a));assert.equal(loadGuestId(s,()=>'expo-zzzzzzzzzzzzzzzz'),a);s.setItem('playalong:guest-id','bad!');assert.ok(validGuestId(loadGuestId(s,()=>'expo-abcdefghijklmnop')));});
test('session persists, clamps, sanitizes',()=>{const s=mem();saveSession(s,{ageMonths:99,track:'nope',rung:0,interest:'  cats\u0001 ',note:'x'.repeat(300)});const v=loadSession(s);assert.equal(v.ageMonths,36);assert.equal(v.track,'communication');assert.equal(v.rung,1);assert.equal(v.interest,'cats');assert.equal(v.note.length,240);assert.deepEqual(sanitizeSession(null).ageMonths,24);});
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
  const hostile=parseShareLink('?play=1&age=999&interest='+encodeURIComponent('<script>"cats"'),base);
  assert.equal(hostile.ageMonths,36); assert.equal(hostile.interest,'scriptcats');
  assert.equal(parseShareLink('?play=1&age=abc',base).ageMonths,24); // dist default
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
