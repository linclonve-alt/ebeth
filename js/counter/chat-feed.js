/* Posts short status lines from the bell counter into the group chat
   ("ara timed in", "ara reached 300 tasks", ...). The chat lives in its own Supabase project, so this calls
   one small function there (post_bell_event in supabase/chat-admin-push.sql). Nothing is stored by the counter,
   and if the call fails (offline, SQL not run yet) the counter carries on as normal. */
(()=>{
const URL_="https://xhkgmiulwqelefrcqmcl.supabase.co",KEY="sb_publishable_fgBaaQH4_Hh9kQ_0Aau8yg_7gMMlR8t";
const ROOM=""; // leave empty to use the chat room that was active most recently; or paste a room id
const SENT_KEY="bellCounter.chatSent";
let sent={};try{sent=JSON.parse(localStorage.getItem(SENT_KEY)||"{}")}catch(e){}
/* true the first time a key is seen, so undo + tap again doesn't repeat a milestone */
function once(k){
  if(sent[k])return false;
  sent[k]=Date.now();
  const keys=Object.keys(sent);if(keys.length>300)keys.sort((a,b)=>sent[a]-sent[b]).slice(0,keys.length-300).forEach(x=>delete sent[x]);
  try{localStorage.setItem(SENT_KEY,JSON.stringify(sent))}catch(e){}
  return true;
}
function post(worker,event,count){
  if(!worker)return;
  try{
    fetch(URL_+"/rest/v1/rpc/post_bell_event",{
      method:"POST",keepalive:true,
      headers:{"Content-Type":"application/json",apikey:KEY},
      body:JSON.stringify({p_worker:worker,p_event:event,p_count:count||null,p_room:ROOM||null})
    }).catch(()=>{});
  }catch(e){}
}
window.ChatFeed={
  clock(worker,kind){post(worker,kind)},
  /* was/now: the day's count before and after this tap; bonusNo: 0, or which bonus (1st, 2nd...) was just reached */
  tasks(worker,day,was,now,bonusNo){
    if(bonusNo){if(once(worker+"|bonus"+bonusNo))post(worker,"bonus");return}
    const hit=Math.floor(now/100)>Math.floor(was/100)?Math.floor(now/100)*100:0;
    if(hit&&once(worker+"|"+day+"|"+hit))post(worker,"milestone",hit);
  }
};
})();
