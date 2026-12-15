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
/* "ok" if the server accepted the call, "drop" if it refused this exact line for good (a bad request),
   "retry" for anything that may work later (offline, server asleep, a 404 because the SQL file has not been run yet) */
function postByFunction(worker,event,count){
  return fetch(URL_+"/rest/v1/rpc/post_bell_event",{
    method:"POST",keepalive:true,
    headers:{"Content-Type":"application/json",apikey:KEY},
    body:JSON.stringify({p_worker:worker,p_event:event,p_count:count||null,p_room:ROOM||null})
  }).then(r=>{
    if(r.ok)return "ok";
    console.warn("Chat feed: post_bell_event failed",r.status);
    return r.status===400||r.status===422?"drop":"retry";
  });
}
/* One try: the member sign-in first, then the function. */
async function attempt(it){
  try{if(await postAsMember(it.worker,it.event,it.count))return "ok"}catch(e){console.warn("Chat feed:",e)}
  try{return await postByFunction(it.worker,it.event,it.count)}catch(e){return "retry"}
}
/* Lines that could not be sent (offline, chat database asleep, ...) wait here and are retried, so a
   worker's "timed in" is not lost just because the first try failed. Lines older than 2 hours are dropped. */
const Q_KEY="bellCounter.chatQueue",MAX_AGE=2*3600e3;
let queue=[];try{queue=JSON.parse(localStorage.getItem(Q_KEY)||"[]")}catch(e){}
function saveQ(){try{localStorage.setItem(Q_KEY,JSON.stringify(queue.slice(-50)))}catch(e){}}
let flushing=false;
async function flush(){
  if(flushing||!queue.length)return;
  flushing=true;
  try{
    queue=queue.filter(it=>Date.now()-it.at<MAX_AGE);
    while(queue.length){
      const r=await attempt(queue[0]);
      if(r==="retry")break;   /* probably offline: keep everything, in order, and try again soon */
      queue.shift();          /* "ok" is done; "drop" is a line the server will never take, so don't let it block the rest */
      saveQ();
    }
  }finally{saveQ();flushing=false}
}
async function post(worker,event,count){
  if(!worker)return;
  queue.push({worker,event,count:count||null,at:Date.now(),id:crypto.randomUUID()});
  saveQ();
  flush();
}
addEventListener("online",flush);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)flush()});
setInterval(flush,30000);
setTimeout(flush,1500);
window.ChatFeed={
  clock(worker,kind){post(worker,kind)},
  /* was/now: the day's count before and after this tap; bonusNo: 0, or which bonus (1st, 2nd...) was just reached */
  tasks(worker,day,was,now,bonusNo){
    if(!worker||!(now>was))return;
    /* every 100th task crossed. Typing in a bigger number (0 -> 350) crosses 100, 200 and 300: say only the highest. */
    let hit=0;
    for(let h=Math.floor(was/100)+1;h<=Math.floor(now/100);h++)if(once(worker+"|"+day+"|"+h*100))hit=h*100;
    /* the bonus gets its own line, keyed by day so a miscounted "Nth bonus" can't silence it. The 600 line would repeat it. */
    if(bonusNo&&once(worker+"|"+day+"|bonus|"+bonusNo)){post(worker,"bonus");if(hit%600===0)hit=0}
    if(hit)post(worker,"milestone",hit);
  }
};
})();
