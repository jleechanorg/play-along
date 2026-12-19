// Simulates reset / interest-update / Different / child Story against dist/index.html
// with a minimal fake DOM + localStorage. Run: node scripts/harness.mjs
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';

const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
const KEY='play-trails-fictional-v1';

class El{
 constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.parentNode=null;
  this.dataset={};this._text='';this.hidden=false;this.disabled=false;this.value='';
  this.placeholder='';this.open=false;this.isConnected=true;this.id='';
  const set=new Set();this.classList={add:c=>set.add(c),remove:c=>set.delete(c),contains:c=>set.has(c)};}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 set textContent(v){this._text=String(v);for(const c of this.children)c.parentNode=null;this.children=[];}
 setAttribute(k,v){this[k]=v;}
 append(...nodes){for(const n of nodes){if(typeof n==='string'){this._text+=n;continue;}
  n.parentNode?.children.splice(n.parentNode.children.indexOf(n),1);n.parentNode=this;this.children.push(n);}}
 insertBefore(node,ref){node.parentNode?.children.splice(node.parentNode.children.indexOf(node),1);
  node.parentNode=this;const i=ref?this.children.indexOf(ref):-1;
  if(i<0)this.children.push(node);else this.children.splice(i,0,node);}
 replaceChildren(...nodes){for(const c of this.children)c.parentNode=null;this.children=[];this._text='';this.append(...nodes);}
 replaceWith(node){const p=this.parentNode;if(!p)return;const i=p.children.indexOf(this);
  p.children[i]=node;node.parentNode=p;this.parentNode=null;}
 cloneNode(){const e=new El(this.tagName);e.dataset={...this.dataset};e._text=this._text;e.id=this.id;return e;}
 focus(){} click(){this.onclick?.({detail:1,preventDefault(){}});}
}

function boot(storage,search=''){
 const byId={};
 const mk=(id,tag='div')=>{const e=new El(tag);e.id=id;byId[id]=e;return e;};
 for(const m of html.matchAll(/ id="([^"]+)"/g))if(!byId[m[1]])mk(m[1]);
 const body=new El('body'),gameArea=byId['game-area'],aiHistory=byId['ai-history'],gameCard=byId['game-card'];
 body.append(gameArea,byId['settings']);
 gameArea.append(byId['chat-history'],aiHistory,gameCard,byId['quota-status'],byId['coach-typing'],byId['note-form']);
 gameCard.append(byId['child-taps'],byId['child-story']);
 for(const r of ['alone','help','tried','unknown']){const b=new El('button');b.dataset.result=r;gameCard.append(b);}
 const childTaps=['Again again please!','Tell me a story please!','All done. Stop please.'].map(p=>{
  const b=new El('button');b.dataset.childTap=p;byId['child-taps'].append(b);return b;});
 const quick=['Try something quieter','Give me a different game','What next?'].map(p=>{
  const b=new El('button');b.dataset.coachQuick=p;gameCard.append(b);return b;});
 const walk=(e,out=[])=>{out.push(e);for(const c of e.children)walk(c,out);return out;};
 const document={body,getElementById:id=>byId[id]??mk(id),createElement:t=>new El(t),
  querySelectorAll:sel=>{const attr=sel.match(/\[data-([\w-]+)\]/)[1]
    .replace(/-(\w)/g,(_,c)=>c.toUpperCase());
   return walk(body).filter(e=>attr in e.dataset);}};
 const localStorage={getItem:k=>storage.has(k)?storage.get(k):null,
  setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 const copied=[],fetches=[];const window={scrollTo(){}};const location={search,origin:'https://playalong-nuf24ayg7a-uc.a.run.app',pathname:'/'};const navigator={clipboard:{writeText:async v=>copied.push(v)}};
 const sandbox={document,window,location,navigator,localStorage,console,setTimeout,clearTimeout,
  requestAnimationFrame:fn=>fn(),confirm:()=>false, // automation dismisses dialogs
  URLSearchParams,fetch:(url,opts={})=>{fetches.push({url,headers:opts.headers||{},body:opts.body?JSON.parse(opts.body):null});
   if(url==='/api/chat')return Promise.resolve({ok:true,json:async()=>({reply:'Live coach reply — lovely turn together.',card:{title:'Live variation',play:'Try it once more together.',watch_for:'A look, gesture, or word.'},quota:{used:2,limit:10,remaining:8,scope:'browser'}})});
   return Promise.resolve({ok:true,json:async()=>({service:'playalong-rust',live_ai:true,live_ai_guest:true,
    quota:{used:1,limit:10,remaining:9,scope:'browser',service_remaining:119}})});},
  crypto,AbortSignal,URL,Blob};
 vm.createContext(sandbox);vm.runInContext(script,sandbox);
 return {byId,body,gameArea,aiHistory,gameCard,childTaps,quick,copied,fetches,outcomes:()=>walk(gameCard).filter(e=>'result' in e.dataset),
  submit(text){byId['note'].value=text;
   byId['note-form'].onsubmit({preventDefault(){}});}};
}

const storage=new Map([[KEY,JSON.stringify({start:2,track:3,nextId:2,history:[],
 intake:{stage:'play',months:36,interest:'dinosaurs, blocks, and making pretend soup',turns:[]},
 override:{track:3,r:2,variant:0,cycle:0,title:'Dino soup in a block pot',prompt:'Build a little pot from blocks. Stir pretend soup.',script:'Stir!',watch:'Stirring.',why:'Led by dinosaurs, blocks, and pretend soup.'},
 conversation:[{role:'user',text:'hi'},{role:'assistant',text:'hello'}]})]]);
let ui=boot(storage);
const card=()=>ui.byId['activity'].textContent+' | '+ui.byId['prompt'].textContent;
assert.match(ui.byId['activity'].textContent,/Dino soup in a block pot/,'main card title is game title, not why');
console.log('interest-led main card OK:',card());

const seen=new Set([card()]);
for(let i=0;i<2;i++){ui.quick[1].click();
 assert.ok(!seen.has(card()),'Different changes main card content: '+card());seen.add(card());}
console.log('Different cycles distinct games OK:',[...seen].map(s=>s.split(' | ')[0]).join(' -> '));

ui.submit('She loves making pretend soup');
assert.match(ui.byId['activity'].textContent,/soup/i,'interest update puts soup on main card');
assert.equal(JSON.parse(storage.get(KEY)).intake.interest,'making pretend soup');
const soup1=card();ui.quick[1].click();
assert.notEqual(card(),soup1,'Different after soup update changes content');
console.log('interest update OK:',soup1,'->',card());

// Conversational G1-G5: outcome tap + free text -> new assistant reply, next game inline, composer enabled, guest live
const rowsBefore=JSON.parse(storage.get(KEY)).conversation.length;
ui.outcomes().find(b=>b.dataset.result==='alone').click();
await new Promise(r=>setTimeout(r,20));
let conv=JSON.parse(storage.get(KEY)).conversation;
assert.ok(conv.length>=rowsBefore+2,'outcome tap appends user+assistant');
assert.match(conv.at(-2).text,/Did it alone/,'outcome user bubble');
assert.match(conv.at(-1).text,/Recorded: Did it alone/,'assistant receipt/next game reply');
assert.match(conv.at(-1).text,/Live coach reply/,'guest live reply merged');
assert.equal(ui.gameCard.parentNode.textContent.includes('Live coach reply'),true,'next game inline under latest assistant');
assert.equal(ui.byId['note'].disabled,false,'composer textarea always enabled');
assert.equal(ui.byId['add-note'].disabled,false,'composer send always enabled');
let chatFetch=ui.fetches.filter(f=>f.url==='/api/chat').at(-1);
assert.equal(chatFetch.headers['X-PlayAlong-Mode'],'demo','Demo Kid guest live path');
assert.ok(chatFetch.headers['X-PlayAlong-Guest-Id'],'guest id header');
ui.submit('What next?');
await new Promise(r=>setTimeout(r,20));
conv=JSON.parse(storage.get(KEY)).conversation;
assert.equal(conv.at(-2).text,'What next?','free-text user bubble');
assert.match(conv.at(-1).text,/Live coach reply/,'free-text live assistant reply');
assert.match(conv.at(-1).text,/Next game inline below: .+\. Variation to try: .+tap Different game/,'free-text advances/variation inline clearer');
assert.equal(ui.byId['note'].disabled,false,'composer enabled after free text');
console.log('conversational outcome+free-text guest live OK:',conv.at(-1).text);
ui.byId['child-mode-on'].click();
ui.childTaps[1].click(); // Story please -> coachTurn -> render()
assert.ok(ui.body.classList.contains('child-mode'));
assert.equal(ui.gameCard.parentNode,ui.gameArea,'game card stays out of hidden #ai-history in child mode');
assert.equal(ui.byId['child-story'].hidden,false,'child story visible');
assert.match(ui.byId['child-story'].textContent,/little soup/,'child story text present');
const story1=ui.byId['child-story'].textContent;ui.childTaps[1].click();
assert.notEqual(ui.byId['child-story'].textContent,story1,'Story please retap changes story variant');
const story2=ui.byId['child-story'].textContent;ui.childTaps[1].click();
assert.notEqual(ui.byId['child-story'].textContent,story2,'Story please third tap changes again');
console.log('child Story please OK:',ui.byId['child-story'].textContent);

ui.byId['reset'].click();
assert.match(ui.byId['reset'].textContent,/Tap again/,'reset arms inline, no confirm() needed');
ui.byId['reset'].click();
assert.equal(ui.byId['game-card'].hidden,true,'reset hides game card');
assert.match(ui.byId['intake-prompt'].textContent,/How old/,'reset shows age prompt');
assert.equal(ui.body.classList.contains('child-mode'),false,'reset exits child mode');
const saved=JSON.parse(storage.get(KEY));
assert.equal(saved.intake.stage,'age','saved state is fresh, old state gone');
assert.ok(!saved.conversation?.length&&!saved.history.length,'conversation/journal cleared');

ui=boot(storage); // reload
assert.match(ui.byId['intake-prompt'].textContent,/How old/,'reload after reset stays fresh');
console.log('reset + reload OK');
// Slotbound Step6: second browser/device, fresh storage, share link drops straight into playable round
const friendStorage=new Map();
let friend=boot(friendStorage,'?play=1&age=36&interest='+encodeURIComponent('dinosaurs,blocks,pretend soup'));
assert.equal(friend.byId['game-card'].hidden,false,'share link auto-starts playable round, no onboarding');
assert.match(friend.byId['activity'].textContent,/Dino soup/,'share link interest-led main card');
assert.match(friend.byId['script'].textContent,/dino soup/i,'share link Say this script');
const friendSaved=JSON.parse(friendStorage.get(KEY));
assert.equal(friendSaved.intake.stage,'play');assert.equal(friendSaved.intake.months,36);
const interestBubbles=[...friend.byId['intake-log'].children,...friend.byId['ai-history'].children].filter(e=>e.textContent==='dinosaurs,blocks,pretend soup').length;
assert.equal(interestBubbles,1,'duplicate interest bubble removed');
await friend.byId['share-play'].onclick();
assert.equal(friend.copied.length,1,'Share button copies link');
assert.match(friend.copied[0],/play=1&age=36&interest=/,'copied link carries play/age/interest');
assert.match(friend.byId['share-status'].textContent,/no install or account/,'share status explains no install/account');
console.log('share link second-browser OK:',friend.copied[0]);
// Slice8: real quota visible before first coach turn, per-browser fair share
await new Promise(r=>setTimeout(r,20));
assert.match(friend.byId['quota-status'].textContent,/for this browser: 9 of 10 \(fair-share demo pool\)/,
 'quota real before first turn: '+friend.byId['quota-status'].textContent);
const capFetch=friend.fetches.find(f=>f.url==='/api/capabilities');
assert.ok(capFetch,'capabilities fetched on load');
assert.match(capFetch.headers['X-PlayAlong-Guest-Id'],/^[A-Za-z0-9_-]{16,64}$/,'guest quota id sent');
assert.equal(friendStorage.get('playalong-guest-quota-id'),capFetch.headers['X-PlayAlong-Guest-Id'],
 'guest quota id persisted per browser');
console.log('quota before first turn OK:',friend.byId['quota-status'].textContent);

// Slice11 remarkable + flexible + no-toy pivot
assert.match(friend.byId['interest-hero'].textContent,/🦕/,'visual interest hero emoji');
assert.match(friend.byId['interest-hero'].textContent,/dinosaurs/,'hero interest chips');
assert.ok(friend.byId['suggested-replies'].children.length>=5,'suggested reply chips rendered');
assert.match(friend.byId['suggested-replies'].textContent,/ignoring the toy/,'suggested no-toy reply');
friend.submit("She isn't playing with the toy at all");
await new Promise(r=>setTimeout(r,20));
assert.match(friend.byId['activity'].textContent,/No-toy/,'no-toy pivot replaces card: '+friend.byId['activity'].textContent);
assert.match(friend.byId['prompt'].textContent,/no toy|Put the toy down/i,'no-toy body/song/story prompt');
assert.match(friend.byId['script'].textContent,/No toy, just us|Where did|I move/,'no-toy exact script');
conv=JSON.parse(friendStorage.get(KEY)).conversation;
assert.match(conv.at(-1).text,/put the toy down, no pushing|Live coach reply/,'de-escalate reply');
console.log('no-toy pivot OK:',friend.byId['activity'].textContent,'|',friend.byId['script'].textContent);
friend.submit('He loves garbage trucks and puddles, we only have socks and 5 minutes, he is wired');
await new Promise(r=>setTimeout(r,20));
assert.match(friend.byId['activity'].textContent,/garbage trucks/,'any-interest flexible game: '+friend.byId['activity'].textContent);
assert.match(friend.byId['prompt'].textContent,/socks/,'materials adapted');
assert.match(friend.byId['prompt'].textContent,/5 minutes|big, bouncy/,'time/energy adapted');
assert.match(friend.byId['interest-hero'].textContent,/socks|5 min|big energy/,'hero shows flex context');
console.log('flexible any-interest/materials/time/energy OK:',friend.byId['activity'].textContent);
friend.submit('Actually she is 18 months and tired, calmer please');
await new Promise(r=>setTimeout(r,20));
assert.equal(JSON.parse(friendStorage.get(KEY)).intake.months,18,'age adapts mid-chat');
assert.match(friend.byId['prompt'].textContent,/slow, quiet|whisper|calm/i,'energy adapts mid-chat');
console.log('flexible age/energy mid-chat OK');
console.log('HARNESS PASS reset/story-variants/different/interest-update/share-link/quota/conversational/no-duplicate-interest/free-text-advance/remarkable/flexible/no-toy');
