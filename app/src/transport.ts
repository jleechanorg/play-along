// Pure adapter: kit messages + PlayAlong session -> Rust Ask; Answer JSON -> kit chunks.
export type Track = 'memory'|'communication'|'problem_solving'|'social_pretend';
export interface Session { ageMonths:number; track:Track; rung:number; interest?:string; note?:string }
export interface Msg { role:string; content?:string; parts?:{type:string;text?:string}[] }
export const QUICK_REPLIES = ['Did it alone','With help','Not yet / not into it'];
export function msgText(m:Msg):string { return m.content ?? (m.parts??[]).filter(p=>p.type==='text').map(p=>p.text??'').join(''); }
export function buildAsk(messages:Msg[], s:Session, turnId:string) {
  const users = messages.filter(m=>m.role==='user');
  const last = users[users.length-1];
  const history = messages.slice(0,-1).slice(-6)
    .map(m=>({role:m.role==='assistant'?'assistant':'user', text:msgText(m).slice(0,280)}))
    .filter(h=>h.text.trim());
  return { turn_id:turnId, message:msgText(last).slice(0,1200),
    age_months:Math.min(36,Math.max(6,s.ageMonths)), track:s.track,
    rung:Math.min(6,Math.max(1,s.rung)),
    ...(s.interest?{interest:s.interest.slice(0,120)}:{}),
    ...(s.note?{note:s.note.slice(0,240)}:{}), history };
}
export function parseAnswer(raw:string) {
  const a = JSON.parse(raw);
  if (!a?.reply || !a?.card?.title || !a?.card?.play || !a?.card?.watch_for) throw new Error('bad answer shape');
  return [
    {type:'text', text:a.reply},
    {type:'tool-call', id:'game-card', name:'game_card', state:'done', args:a.card},
    {type:'quick-replies', quickReplies:QUICK_REPLIES},
  ];
}
export function guestHeaders(guestId:string) {
  return {'Content-Type':'application/json','X-PlayAlong-Mode':'demo','X-PlayAlong-Guest-Id':guestId};
}
