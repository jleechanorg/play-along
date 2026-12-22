import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('dist/index.html','utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
if(!scripts.length) throw new Error('no inline script');
for(const s of scripts) new vm.Script(s);
JSON.parse(readFileSync('evals/playalong-fixtures.json','utf8'));
const heldout=JSON.parse(readFileSync('evals/heldout-multiturn.json','utf8'));if(heldout.sequences.length<16)throw new Error('heldout too small');
for(const needle of ['child-taps','quota-status','MAX_CHAT_ROWS','interestGame','overrideGame','storyText','child-story','Say this','Slice19: quota line hidden','Slice20 mock1: one decision row','Type anything — what happened','You can type anything in your own words','interestItems','Dino soup in a block pot','Tap again to reset demo','interestUpdate','exitChildMode',"insertBefore(D('game-card'),D('quota-status'))",'Different game ','Same interest-led game, quieter','Soup ingredient choices','!childMode','share-play','applyShareLink','sharePlayLink','no install or account','guestQuotaId','loadCapabilities','X-PlayAlong-Guest-Id','Conversational chat G7','live_ai_guest',"D('note').disabled=false",'Here’s your first game','storyVariant','Next game inline below','Variation for ','intakeTurns','interest-hero','typing-dots','parseFlex','flexibleGame','noToySignal','memoryCallback','No-toy whisper hello','heroEmoji','dangerousMaterial','dangerousReply','not safe play materials','Safe substitute inline below','refunded / not counted','Live replies are paused for today','quota-banner','showToast','toast-close','--composer-height','scroll-margin-bottom:calc(var(--composer-height)','token!==cardToken','if(outcomeFrameBusy)return','progress-bar','pa-pulse','scrollIntoView','againVariant']) if(!html.includes(needle)) throw new Error('missing '+needle);
const fixtures=JSON.parse(readFileSync('evals/playalong-fixtures.json','utf8'));
if(fixtures.cases.length<14) throw new Error('evals too small');
for(const kind of ['parent','child','memory','safety','quota','share','control'])
  if(!fixtures.cases.some(c=>c.kind===kind)) throw new Error('eval kind missing '+kind);
for(const [file,needles] of Object.entries({
  'firestore.rules':['demoKid','request.auth.uid == uid','allow delete, list: if false'],
  'docs/operations.md':['playalong','play-trails-demo','fair-share','max instances 1','firestore.rules'],
  'docs/roadmap.md':['Slice 8','00011','share link'],
  'rust-backend/src/main.rs':['guest_uid','quota_status_day','GUEST_LIMIT: usize = 10'],
})) { const text=readFileSync(file,'utf8');
  for(const needle of needles) if(!text.includes(needle)) throw new Error(file+' missing '+needle); }
console.log('JS syntax + fixtures OK');
