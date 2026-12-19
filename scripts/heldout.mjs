// Held-out paraphrase multi-turn eval (slice17): boots each sequence in fake DOM,
// submits turns in order against the same saved state, checks reply+card per turn.
// Live AI mocked 503 so deterministic fallback is judged; localOnly turns must
// make zero /api/chat fetches. Run: node scripts/heldout.mjs
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
const KEY='play-trails-fictional-v1';
class El{
 constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.parentNode=null;
  this.dataset={};this._text='';this.hidden=false;this.disabled=false;this.value='';
  this.placeholder='';this.open=false;this.isConnected=true;this.id='';this.style={};this.offsetWidth=100;
  const set=new Set();this.classList={add:c=>set.add(c),remove:c=>set.delete(c),contains:c=>set.has(c),toggle:c=>set.has(c)?set.delete(c):set.add(c)};}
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
 scrollIntoView(){} focus(){} click(){this.onclick?.({detail:1,preventDefault(){}});}
}
function boot(storage){
 const byId={};const mk=(id,tag='div')=>{const e=new El(tag);e.id=id;byId[id]=e;return e;};
 for(const m of html.matchAll(/ id="([^"]+)"/g))if(!byId[m[1]])mk(m[1]);
 const body=new El('body'),gameArea=byId['game-area'],aiHistory=byId['ai-history'],gameCard=byId['game-card'];
 body.append(gameArea,byId['settings']);
 gameArea.append(byId['chat-history'],aiHistory,gameCard,byId['quota-status'],byId['coach-typing'],byId['note-form']);
 gameCard.append(byId['child-taps'],byId['child-story']);
 for(const r of ['alone','help','unknown']){const b=new El('button');b.dataset.result=r;gameCard.append(b);}
 const walk=(e,out=[])=>{out.push(e);for(const c of e.children)walk(c,out);return out;};
 const document={body,getElementById:id=>byId[id]??mk(id),createElement:t=>new El(t),
  querySelectorAll:sel=>{const attr=sel.match(/\[data-([\w-]+)\]/)[1].replace(/-(\w)/g,(_,c)=>c.toUpperCase());
   return walk(body).filter(e=>attr in e.dataset);}};
 const localStorage={getItem:k=>storage.has(k)?storage.get(k):null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 const fetches=[];
 const sandbox={document,window:{scrollTo(){}},location:{search:'',origin:'https://playalong-nuf24ayg7a-uc.a.run.app',pathname:'/'},
  navigator:{clipboard:{writeText:async()=>{}}},localStorage,console,setTimeout,clearTimeout,
  requestAnimationFrame:fn=>fn(),confirm:()=>false,URLSearchParams,crypto,AbortSignal,URL,Blob,
  fetch:url=>{fetches.push(url);return url==='/api/chat'
   ?Promise.resolve({ok:false,status:503,json:async()=>({quota:{used:9,limit:10,remaining:1,scope:'browser'}})})
   :Promise.resolve({ok:true,json:async()=>({service:'playalong-rust',live_ai:true,live_ai_guest:true,quota:{used:0,limit:10,remaining:10,scope:'browser',service_remaining:120}})});}};
 vm.createContext(sandbox);vm.runInContext(script,sandbox);
 return {byId,fetches,submit(text){byId['note'].value=text;byId['note-form'].onsubmit({preventDefault(){}});}};
}
const {sequences}=JSON.parse(readFileSync(new URL('../evals/heldout-multiturn.json',import.meta.url),'utf8'));
let pass=0,total=0;const byCat={};const fails=[];
for(const s of sequences){
 const storage=new Map([[KEY,JSON.stringify({start:2,track:3,nextId:2,history:[],
  intake:{stage:'play',months:s.age_months,interest:s.interest,turns:[]},
  override:{track:3,r:2,variant:0,cycle:0,title:'Starter game',prompt:'Play together.',script:'Your turn.',watch:'A look.',why:'Led by interest.'},
  conversation:[{role:'assistant',text:'Here is your first game.'}]})]]);
 const ui=boot(storage);
 for(let i=0;i<s.turns.length;i++){
  const t=s.turns[i];total++;byCat[s.category]??={pass:0,total:0};byCat[s.category].total++;
  const chatBefore=ui.fetches.filter(u=>u==='/api/chat').length;
  let out='',err=null;
  try{
   ui.submit(t.say);
   await new Promise(r=>setTimeout(r,40));
   const saved=JSON.parse(storage.get(KEY));
   const reply=saved.conversation?.filter(r=>r.role==='assistant').at(-1)?.text||'';
   out=[reply,ui.byId['activity'].textContent,ui.byId['prompt'].textContent,ui.byId['script'].textContent,ui.byId['watch'].textContent].join(' | ');
  }catch(e){err=String(e&&e.message||e);}
  const chatDelta=ui.fetches.filter(u=>u==='/api/chat').length-chatBefore;
  const missing=t.must_any.filter(p=>!new RegExp(p,'i').test(out));
  const forbidden=t.must_not.filter(p=>new RegExp(p,'i').test(out));
  const leak=t.localOnly?chatDelta>0:chatDelta===0; // localOnly: zero fetches; otherwise live must be attempted
  if(!err&&!missing.length&&!forbidden.length&&!leak){pass++;byCat[s.category].pass++;}
  else fails.push({id:s.id,turn:i+1,say:t.say,missing,forbidden,leak,err,out:out.slice(0,320)});
 }
}
console.log(`HELDOUT PASS ${pass}/${total} turns, ${sequences.length} sequences`);
for(const [k,v] of Object.entries(byCat))console.log(` ${k}: ${v.pass}/${v.total}`);
for(const f of fails)console.log('FAIL',f.id,'turn',f.turn,JSON.stringify(f.say),'missing=',f.missing,'forbidden=',f.forbidden,'liveLeak=',f.leak,f.err||'','::',f.out);
if(pass!==total)process.exit(1);
