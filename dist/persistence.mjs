const conflict=()=>Object.assign(new Error('Cloud progress has changed'),{code:'progress-conflict'});
export function readRecord(value){
  if(value==null)return {revision:0,payload:'',deleted:false};
  const {revision,payload,deleted}=value;
  if(!Number.isSafeInteger(revision)||revision<1||typeof deleted!=='boolean'||typeof payload!=='string'||(deleted?payload!=='':!payload.length))
    throw new Error('Invalid cloud record');
  return {revision,payload,deleted};
}
export function applyRecord(value,{revision,payload,deleteProgress}){
  const old=readRecord(value);
  if(typeof deleteProgress!=='boolean'||typeof payload!=='string'||(deleteProgress?payload!=='':!payload.length)||payload.length>80000)
    throw new Error('Invalid save');
  if(old.revision!==revision){
    if(!deleteProgress&&!old.deleted&&old.payload===payload)return {changed:false,record:old};
    throw conflict();
  }
  if(old.revision&&old.deleted===deleteProgress&&old.payload===payload)return {changed:false,record:old};
  return {changed:true,record:{revision:revision+1,payload,deleted:deleteProgress}};
}
