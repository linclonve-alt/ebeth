/* Posts short status lines from the bell counter into the group chat
   ("ara timed in", "ara reached 300 tasks", ...). The counter's own database is not used or changed.
   1. If this device has joined the group chat, the line is posted like a normal chat message, to the
      same room this device has open. No extra SQL needed.
   2. Otherwise it falls back to post_bell_event (supabase/chat-admin-push.sql), if that has been run.
   If both fail, the counter carries on as normal. */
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
const LINE={
  time_in:n=>"🟢 "+n+" timed in",
  break_start:n=>"☕ "+n+" is on break",
  break_end:n=>"▶️ "+n+" is back from break",
  time_out:n=>"🔴 "+n+" timed out",
  milestone:(n,c)=>"🎯 "+n+" reached "+c+" tasks",
  bonus:n=>"🎉 "+n+" reached the 600 task bonus"
};
/* true if the line was posted using this device's own chat sign-in */
async function postAsMember(worker,event,count){
  const room=ROOM||localStorage.getItem("chatRoom");
  if(!room||!localStorage.getItem("chatName")||!localStorage.getItem("sb-xhkgmiulwqelefrcqmcl-auth-token"))return false;
  const db=await window.getChatClient();
  if(!(await db.auth.getSession()).data.session)return false;
  const name=worker.replace(/[@\u0000-\u001f]/g,"").trim().slice(0,40);
  if(!name)return false;
  const row={id:crypto.randomUUID(),room,topic:room,name:"Bell counter",body:LINE[event](name,count)};
  let res=await db.from("messages").insert({...row,system:true});
  if(res.error)res=await db.from("messages").insert(row); /* chat database without the "system" column */
  if(res.error)console.warn("Chat feed:",res.error.message);
  return !res.error;
}
function postByFunction(worker,event,count){
  return fetch(URL_+"/rest/v1/rpc/post_bell_event",{
    method:"POST",keepalive:true,
    headers:{"Content-Type":"application/json",apikey:KEY},
    body:JSON.stringify({p_worker:worker,p_event:event,p_count:count||null,p_room:ROOM||null})
  }).then(r=>{if(!r.ok)console.warn("Chat feed: post_bell_event failed",r.status)});
}
async function post(worker,event,count){
  if(!worker)return;
  try{if(await postAsMember(worker,event,count))return}catch(e){console.warn("Chat feed:",e)}
  try{await postByFunction(worker,event,count)}catch(e){}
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
