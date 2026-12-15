(()=>{
const $=id=>document.getElementById(id);
const KEY="bellCounter.v1",IDB_NAME="bellCounter";
const DEFAULT_CMD="done, dan, then, finish, next";
let st={count:0,cmd:DEFAULT_CMD,sound:true,bg:false,speak:true,name:"",day:"",att:[],t:0};

/* ================= supabase ================= */
const AUTH_KEY="bellCounter.auth";
let auth=null;try{auth=JSON.parse(localStorage.getItem(AUTH_KEY)||"null")}catch(e){}
function setAuth(a){auth=a;try{a?localStorage.setItem(AUTH_KEY,JSON.stringify(a)):localStorage.removeItem(AUTH_KEY)}catch(e){}}
const sameName=(a,b)=>String(a||"").toLowerCase()===String(b||"").toLowerCase();
function pinFetch(url,o={}){
  try{if(auth&&sameName(JSON.parse(o.body).p_worker,auth.name)){const h=new Headers(o.headers);h.set("x-worker-token",auth.token);o=Object.assign({},o,{headers:h})}}catch(e){}
  return fetch(url,o);
}
const CFG=window.VC_CONFIG||{};
const sb=(CFG.url&&CFG.key&&!/YOUR-/.test(CFG.url+CFG.key)&&window.supabase)
  ?window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:pinFetch}}):null;
if(!sb)$("cfgWarn").hidden=false;
async function callRpc(fn,args){
  try{
    const r=await sb.rpc(fn,args);
    if(r.error&&r.error.code==="28000"&&!$("nameSheet").classList.contains("open"))openName(true,args.p_worker);
    return r;
  }catch(e){return {error:{message:String(e),code:""}}}
}
/* errors the server raised on purpose (bad input) are dropped; anything else is retried */
const isTransient=err=>{const c=(err&&err.code)||"";return !(c==="P0001"||/^2[23]/.test(c))};

/* ================= dates ================= */
const pad=n=>String(n).padStart(2,"0");
const ymd=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const todayStr=()=>ymd(new Date());
const fmtT=ms=>new Date(ms).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
const fmtDur=ms=>{const m=Math.max(0,Math.floor(ms/60000)),h=Math.floor(m/60);return h?h+"h "+pad(m%60)+"m":m+"m"};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* Walk a day's clock events: state, session start, worked and break time */
function summarize(att,nowMs){
  let state="out",ws=null,bs=null,worked=0,brk=0,lastIn=null,lastOut=null,firstIn=null;
  for(const e of att||[]){
    const t=Date.parse(e.at);if(isNaN(t))continue;
    if(e.kind==="time_in"){state="in";ws=t;lastIn=t;if(firstIn===null)firstIn=t}
    else if(e.kind==="break_start"&&state==="in"){worked+=t-ws;ws=null;bs=t;state="break"}
    else if(e.kind==="break_end"&&state==="break"){brk+=t-bs;bs=null;ws=t;state="in"}
    else if(e.kind==="time_out"&&state!=="out"){if(state==="in")worked+=t-ws;else brk+=t-bs;ws=bs=null;state="out";lastOut=t}
  }
  if(state==="in")worked+=Math.max(0,nowMs-ws);
  if(state==="break")brk+=Math.max(0,nowMs-bs);
  return {state,worked,brk,lastIn,lastOut,firstIn,brkStart:bs};
}

/* ================= local persistence: localStorage + IndexedDB ================= */
const idb={
  db:null,_p:null,
  open(){return this._p||(this._p=new Promise(res=>{try{
    const r=indexedDB.open(IDB_NAME,2);
    r.onupgradeneeded=()=>{const d=r.result;
      if(!d.objectStoreNames.contains("kv"))d.createObjectStore("kv");
      if(!d.objectStoreNames.contains("outbox"))d.createObjectStore("outbox",{keyPath:"id"})};
    r.onsuccess=()=>{this.db=r.result;res(this.db)};r.onerror=()=>res(null);r.onblocked=()=>res(null);
  }catch(e){res(null)}}))},
  async tx(store,mode,fn){
    const d=this.db||await this.open();if(!d)return null;
    return new Promise(res=>{try{
      const t=d.transaction(store,mode),q=fn(t.objectStore(store));
      if(q){q.onsuccess=()=>res(q.result);q.onerror=()=>res(null)}else{t.oncomplete=()=>res(true);t.onerror=()=>res(null);t.onabort=()=>res(null)}
    }catch(e){res(null)}});
  },
  get(){return this.tx("kv","readonly",o=>o.get("state")).then(v=>v||null)},
  set(v){return this.tx("kv","readwrite",o=>{o.put(v,"state")})},
  all(){return this.tx("outbox","readonly",o=>o.getAll()).then(v=>v||[])},
  put(v){return this.tx("outbox","readwrite",o=>{o.put(v)})},
  del(id){return this.tx("outbox","readwrite",o=>{o.delete(id)})}
};
const within=(p,ms)=>Promise.race([p,new Promise(r=>setTimeout(()=>r(null),ms))]);
function persistLocal(){
  const s=JSON.stringify(st);
  try{localStorage.setItem(KEY,s)}catch(e){}
  idb.set(JSON.parse(s));
}
function save(){st.t=Date.now();persistLocal();keepDay()}
function flush(){persistLocal();pump()}
addEventListener("pagehide",flush);
function adopt(r){
  if(!r||typeof r!=="object"||!(r.t>st.t))return;
  Object.assign(st,{
    cmd:(r.cmd&&String(r.cmd).trim().toLowerCase()!=="done")?r.cmd:DEFAULT_CMD,   /* old default "done" -> new default list */
    sound:r.sound!==false,bg:!!r.bg,speak:r.speak!==false,name:r.name||"",t:r.t});
  if(r.day===todayStr()){st.day=r.day;st.count=r.count|0;st.att=Array.isArray(r.att)?r.att:[]}
  persistLocal();syncUI();render(false);updateName();
}
try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(e){}

/* ================= outbox: everything is queued, then saved in order ================= */
let seq=0;const nextId=()=>Date.now()*1000+(seq++%1000);
const uid=()=>(crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2)+Date.now().toString(36));
const outbox={
  items:[],
  async load(){
    const a=await within(idb.all(),1500)||[];const have=new Set(this.items.map(x=>x.id));
    a.forEach(x=>{
      if(x.stage==="clip"){idb.del(x.id);return}          /* audio left unsent by an older version: throw it away */
      if(x.clip){delete x.clip;idb.put(x)}                /* keep the count, drop its audio */
      if(!have.has(x.id))this.items.push(x)});this.items.sort((p,q)=>p.id-q.id);
  },
  add(it){this.items.push(it);idb.put(it)},
  save(it){idb.put(it)},
  remove(it){this.items=this.items.filter(x=>x!==it);idb.del(it.id)},
  pendingRpc(kind,worker){return this.items.some(x=>x.stage==="rpc"&&(!kind||x.kind===kind)&&(!worker||x.worker===worker))}
};
function enqueue(it){
  if(!sb)return;
  it.id=nextId();it.worker=st.name;it.day=st.day;it.at=Date.now();it.stage="rpc";
  outbox.add(it);pump();
}
const atFor=it=>(Date.now()-it.at>20000)?new Date(it.at).toISOString():null;   /* replayed offline events keep their real time */
let pumping=false,lastFail=false,retryT=0,retryN=0,needRefresh=false;
async function pump(){
  if(!sb||pumping||!outbox.items.length)return;
  pumping=true;lastFail=false;updateSaved();
  try{
    for(;;){
      const it=outbox.items.find(x=>x.stage==="rpc");if(!it)break;
      const r=it.kind==="task"
        ?await callRpc("record_task",Object.assign({p_worker:it.worker,p_day:it.day,p_at:atFor(it)},it.args))
        :await callRpc("clock",{p_worker:it.worker,p_day:it.day,p_kind:it.args.p_kind,p_at:atFor(it)});
      if(r.error){
        if(isTransient(r.error)){lastFail=true;break}
        console.warn("skipped a bad entry",it,r.error);outbox.remove(it);needRefresh=true;continue;
      }
      opDone(it,r.data);
    }
  }finally{pumping=false}
  clearTimeout(retryT);
  if(!lastFail&&outbox.items.length){pump();return}      /* something was added while we were busy */
  if(lastFail){retryN++;retryT=setTimeout(pump,Math.min(30000,2000*2**Math.min(retryN,4)))}
  else{retryN=0;if(needRefresh&&!outbox.pendingRpc()){needRefresh=false;refreshToday()}}
  updateSaved();
}
function opDone(it,d){
  if(it.kind==="task"){
    outbox.remove(it);
    if(d&&typeof d.total==="number"&&it.day===st.day&&it.worker===st.name&&!outbox.pendingRpc("task")&&d.total!==st.count){
      st.count=d.total;persistLocal();render(false);
    }
  }else{outbox.remove(it);needRefresh=true}
}
function updateSaved(){
  const dot=$("savedDot"),txt=$("savedTxt");
  if(!sb){dot.className="wait";txt.textContent="Saved on this device only";return}
  if(!outbox.items.length){dot.className="";txt.textContent="Saved all data"}
  else if(pumping){dot.className="busy";txt.textContent="Saving…"}
  else{dot.className="wait";txt.textContent="Not saved yet · retrying"}
}
addEventListener("online",()=>{retryN=0;pump();refreshToday()});

let refreshing=false;
async function refreshToday(){
  if(!sb||!st.name||refreshing||outbox.pendingRpc(null,st.name))return;
  refreshing=true;const nm=st.name,dy=st.day;
  const r=await callRpc("get_today",{p_worker:nm,p_day:dy});
  refreshing=false;
  if(r.error||!r.data||nm!==st.name||dy!==st.day||outbox.pendingRpc(null,st.name))return;
  st.name=r.data.worker||nm;st.count=r.data.count|0;st.att=r.data.attendance||[];
  st.t=Date.now();persistLocal();render(false);updateName();loadBalance();
}

/* ================= day rollover ================= */
function ensureDay(){
  const d=todayStr();
  if(st.day!==d){st.day=d;st.count=0;st.att=[];persistLocal();render(false);refreshToday();return true}
  return false;
}

/* ================= counting ================= */
let lastAdd=0;
function render(bump){
  $("count").textContent=st.count;
  document.title=(st.count?"("+st.count+") ":"")+"Bell Task Counter";
  if(bump){const c=$("count");c.classList.remove("pop");void c.offsetWidth;c.classList.add("pop")}
  updateMedia();renderClock();
}
function needName(){if(st.name)return false;openName(true);return true}
function add(n,src,heardText){
  if(needName())return;
  ensureDay();
  n=n||1;const had=bonusesToday(),was=st.count;st.count+=n;lastAdd=n;save();render(true);ring();
  enqueue({kind:"task",args:{p_delta:n,p_source:src,p_heard:heardText||null}});
  const got=bonusesToday()-had;
  if(window.ChatFeed)ChatFeed.tasks(st.name,st.day,was,st.count,got>0?bonusesEver():0);
  if(src==="voice")speakCount(got>0?". Bonus added!":"");
  $("label").textContent=(src==="voice"?"Heard it · ":"")+"+"+n;
  if(got>0)celebrate(got);
}
/* ---- the 600-case bonus: say so loudly ---- */
const bonusesToday=()=>BellBonus.byDay(taskMap())[st.day]||0;
const bonusesEver=()=>Object.values(BellBonus.byDay(taskMap())).reduce((t,k)=>t+k,0);
const bonusAmt=k=>fx?"₱"+num(k*3.1*fx.rate):"$"+num(k*3.1);
function jingle(){
  const a=ctx();if(!a)return;
  [523,659,784,1047].forEach((f,i)=>{
    const o=a.createOscillator(),v=a.createGain(),t=a.currentTime+.25+i*.13;
    o.type="triangle";o.frequency.value=f;
    v.gain.setValueAtTime(.0001,t);v.gain.exponentialRampToValueAtTime(.35,t+.02);v.gain.exponentialRampToValueAtTime(.0001,t+(i===3?.9:.25));
    o.connect(v);v.connect(a.destination);o.start(t);o.stop(t+1);
  });
}
/* a card at the top that stays until closed; the bell underneath still takes taps */
function celebrate(k,day){
  $("bwAmt").textContent="+"+bonusAmt(k);
  $("bwWhat").textContent=(k>1?k+" × $3.10 bonuses":"$3.10 bonus")+" added to "+(day&&day!==todayStr()?new Date(day+"T00:00:00").toLocaleDateString([],{month:"short",day:"numeric"}):"today's earnings");
  $("bwNext").textContent=day&&day!==todayStr()?"":(600-bonusProgress())+" cases to the next one.";
  $("bonusWin").hidden=false;
  $("label").textContent="Bonus added: +"+bonusAmt(k);
  if(st.sound)jingle();
  if(navigator.vibrate){try{navigator.vibrate([120,60,120,60,260])}catch(e){}}
}
const closeBonus=()=>{$("bonusWin").hidden=true};
$("bwClose").addEventListener("click",closeBonus);
$("bell").addEventListener("click",()=>add(1,"tap"));
$("undo").addEventListener("click",()=>{
  if(!st.name||(st.count<=0&&lastAdd>=0))return;
  const prev=st.count,nc=Math.max(0,prev-(lastAdd||1));lastAdd=0;
  if(nc===prev)return;
  ensureDay();const had=bonusesToday();st.count=nc;save();render(true);$("label").textContent="Undone";
  if(bonusesToday()<had){closeBonus();$("label").textContent="Undone · bonus removed, back under 600"}
  enqueue({kind:"task",args:{p_delta:nc-prev,p_source:"undo",p_heard:null}});
});
let resetArm=0;
$("reset").addEventListener("click",e=>{
  const b=e.currentTarget;
  if(Date.now()-resetArm<3000){
    if(st.name&&st.count!==0){ensureDay();lastAdd=0;st.count=0;save();render(true);enqueue({kind:"task",args:{p_delta:0,p_set_to:0,p_source:"reset",p_heard:null}})}
    b.textContent="Reset count";resetArm=0;$("label").textContent="Reset to 0";return;
  }
  resetArm=Date.now();b.textContent="Tap again to confirm";
  setTimeout(()=>{if(resetArm&&Date.now()-resetArm>=2900){b.textContent="Reset count";resetArm=0}},3100);
});
document.addEventListener("keydown",e=>{
  if(e.target.tagName==="INPUT")return;
  if(document.querySelector(".sheet.open"))return;
  if(e.key==="+"||e.key==="="){add(1,"key")}
});

/* ---- type in a number you already counted ---- */
const countSheet=$("countSheet");
function openCountEditor(){
  if(needName())return;
  $("countIn").value=st.count;$("countHint").textContent="Right now the app shows "+st.count+". New taps continue from the number you set.";
  $("countErr").hidden=true;countSheet.classList.add("open");
  setTimeout(()=>{$("countIn").focus();$("countIn").select()},50);
}
$("closeCount").addEventListener("click",()=>countSheet.classList.remove("open"));
$("delCount").addEventListener("click",e=>{
  const b=e.currentTarget;
  if(b.dataset.arm!=="1"){b.dataset.arm="1";b.textContent="Tap again to delete";setTimeout(()=>{b.dataset.arm="";b.textContent="Delete count"},3000);return}
  b.dataset.arm="";b.textContent="Delete count";countSheet.classList.remove("open");
  ensureDay();if(!st.count)return;
  lastAdd=0;st.count=0;save();render(true);$("label").textContent="Count deleted";
  enqueue({kind:"task",args:{p_delta:0,p_set_to:0,p_source:"reset",p_heard:null}});
});
$("countForm").addEventListener("submit",e=>{
  e.preventDefault();
  const raw=$("countIn").value.trim(),n=Number(raw);
  if(raw===""||!Number.isInteger(n)||n<0||n>100000){$("countErr").hidden=false;return}
  countSheet.classList.remove("open");
  ensureDay();
  const prev=st.count;if(n===prev){$("label").textContent="Count is already "+n;return}
  const had=bonusesToday();st.count=n;lastAdd=n-prev;save();render(true);
  $("label").textContent="Count set to "+n;
  enqueue({kind:"task",args:{p_delta:0,p_set_to:n,p_source:"manual",p_heard:null}});
  const got=bonusesToday()-had;
  if(window.ChatFeed)ChatFeed.tasks(st.name,st.day,prev,n,got>0?bonusesEver():0);
  if(got>0)celebrate(got);else if(got<0)closeBonus();
});

/* ================= name ================= */
const nameSheet=$("nameSheet");let nameRequired=false;
function updateName(){$("whoName").textContent=st.name||"Not signed in";$("acctName").textContent=st.name||"–"}
function openName(required,who){
  nameRequired=!!required;$("closeName").hidden=nameRequired;
  $("nameTitle").textContent=required?"What's your name?":"Change name";
  $("nameIn").value=who||st.name;$("pinIn").value="";$("nameErr").hidden=true;$("signOut").hidden=nameRequired;
  nameSheet.classList.add("open");setTimeout(()=>$("nameIn").focus(),50);
}
$("closeName").addEventListener("click",()=>nameSheet.classList.remove("open"));
const nameError=t=>{$("nameErr").textContent=t;$("nameErr").hidden=false};
$("nameForm").addEventListener("submit",async e=>{
  e.preventDefault();$("nameErr").hidden=true;
  let n=$("nameIn").value.replace(/\s+/g," ").trim();
  if(!n){nameError("Please type your name.");return}
  if(outbox.items.some(x=>!sameName(x.worker,n))){nameError("Entries for another name are still saving. Try again shortly.");return}
  if(sb){
    const pin=$("pinIn").value.trim();
    if(!/^\d{4,8}$/.test(pin)){nameError("Type your PIN (4 to 8 digits).");return}
    const r=await callRpc("worker_login",{p_name:n,p_pin:pin});
    if(r.error){nameError("Can't sign in. Check your connection.");return}
    if(!r.data.ok){nameError(r.data.error);return}
    n=r.data.worker;setAuth({name:n,token:r.data.token});
  }
  const changed=!sameName(n,st.name);
  st.name=n;
  if(changed){st.count=0;st.att=[];lastAdd=0}
  st.day=todayStr();save();render(false);updateName();
  nameSheet.classList.remove("open");
  pump();refreshToday();
});
async function signOutNow(onErr){
  await pump();
  if(outbox.items.length){onErr("Still saving. Try again shortly.");return}
  stopVoice();setAuth(null);resetHelp();resetPay();helpSheet.classList.remove("open");st.name="";st.count=0;st.att=[];lastAdd=0;save();render(false);updateName();
  [countSheet,sheet,hubSheet,acctSheet].forEach(x=>x.classList.remove("open"));
  openName(true);
}
$("signOut").addEventListener("click",()=>signOutNow(nameError));

/* ================= time in / break / time out ================= */
function renderClock(){
  const s=summarize(st.att,Date.now()),box=$("clock");
  box.className="clock "+s.state;
  $("btnIn").hidden=s.state!=="out";
  $("btnBreak").hidden=s.state==="out";$("btnOut").hidden=s.state==="out";
  $("btnBreak").textContent=s.state==="break"?"Resume":"Break";
  let t;
  if(s.state==="in")t="In since "+fmtT(s.lastIn)+" · worked "+fmtDur(s.worked);
  else if(s.state==="break")t="On break since "+fmtT(s.brkStart)+" · "+fmtDur(Date.now()-s.brkStart);
  else if(s.lastOut)t="Timed out at "+fmtT(s.lastOut)+" · worked "+fmtDur(s.worked);
  else t="Not clocked in";
  $("clockInfo").textContent=t;
  renderDash();
  if(s.state!=="out"){outArm=0;$("btnOut").classList.remove("arm");$("btnOut").textContent="Time Out"}
}
function clockTo(kind){
  if(needName())return;
  ensureDay();
  st.att=st.att.concat([{kind,at:new Date().toISOString()}]);
  save();renderClock();
  enqueue({kind:"clock",args:{p_kind:kind}});
  if(window.ChatFeed)ChatFeed.clock(st.name,kind);
}
$("btnIn").addEventListener("click",()=>{if(summarize(st.att,Date.now()).state==="out")clockTo("time_in")});
$("btnBreak").addEventListener("click",()=>{
  const s=summarize(st.att,Date.now()).state;
  if(s==="in")clockTo("break_start");else if(s==="break")clockTo("break_end");
});
let outArm=0;
$("btnOut").addEventListener("click",e=>{
  const b=e.currentTarget;
  if(Date.now()-outArm<3000){outArm=0;b.classList.remove("arm");b.textContent="Time Out";if(summarize(st.att,Date.now()).state!=="out")clockTo("time_out");return}
  outArm=Date.now();b.classList.add("arm");b.textContent="Tap again to confirm";
  setTimeout(()=>{if(outArm&&Date.now()-outArm>=2900){outArm=0;b.classList.remove("arm");b.textContent="Time Out"}},3100);
});
setInterval(()=>{ensureDay();renderClock()},30000);

/* ================= logs + calendar ================= */
let calY=0,calM=0,selDay="",monthData={},monthTok=0,dayTok=0;
$("calPrev").addEventListener("click",()=>{calM--;if(calM<0){calM=11;calY--}loadMonth()});
$("calNext").addEventListener("click",()=>{calM++;if(calM>11){calM=0;calY++}loadMonth()});
$("cal").addEventListener("click",e=>{const b=e.target.closest(".day");if(b){openDaySheet();loadDay(b.dataset.d)}});
/* day details slide up only when a day is tapped; the phone's Back gesture closes them first */
const daySheet=$("daySheet");let dayHist=false;
function openDaySheet(){
  $("dayAdd").open=false;daySheet.classList.add("open");
  try{if(!dayHist){history.pushState({vcDay:1},"");dayHist=true}}catch(e){}
}
function closeDaySheet(){
  if(!daySheet.classList.contains("open"))return;
  if(dayHist){try{history.back();return}catch(e){}}
  daySheet.classList.remove("open");
}
$("closeDay").addEventListener("click",closeDaySheet);
daySheet.addEventListener("click",e=>{if(e.target===daySheet)closeDaySheet()});
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeDaySheet()});
function dashTab(t){
  ["Today","Cal","Ins"].forEach(x=>{$("tab"+x).hidden=x!==t});
  document.querySelectorAll("#tabbar button").forEach(b=>{const on=b.dataset.t===t;b.classList.toggle("on",on);b.setAttribute("aria-current",on?"page":"false")});
  scrollTo(0,0);renderChart();renderInsights();
}
$("tabbar").addEventListener("click",e=>{const b=e.target.closest("button[data-t]");if(b)dashTab(b.dataset.t)});
$("foldGrowth").addEventListener("toggle",()=>renderChart());
/* short money for a calendar cell: pesos when the rate is known, otherwise dollars */
function cmoney(m){
  const v=fx?m/1000*fx.rate:m/1000,sym=fx?"₱":"$";
  if(v>=1000)return sym+(v/1000).toFixed(v>=10000?0:1)+"k";
  const d=v>=100?0:(fx?1:2);
  return sym+v.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});
}
function renderCal(){
  const lead=new Date(calY,calM,1).getDay(),dim=new Date(calY,calM+1,0).getDate(),tk=todayStr();
  $("calTitle").textContent=new Date(calY,calM,1).toLocaleDateString([],{month:"long",year:"numeric"});
  const extras={};histDays().forEach(x=>{extras[x.day]=x});
  const fresh={};Object.keys(monthData).forEach(k=>{fresh[k]=monthData[k].tasks|0});
  const bon=BellBonus.byDay(taskMap(fresh));
  let mt=0,mm=0,mb=0;
  let h="";["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].forEach(d=>h+='<div class="dow">'+d+'</div>');
  for(let i=0;i<lead;i++)h+="<div></div>";
  for(let d=1;d<=dim;d++){
    const k=calY+"-"+pad(calM+1)+"-"+pad(d),m=monthData[k],tasks=k===st.day?st.count:m?m.tasks|0:0,b=tasks?bon[k]||0:0;
    const pay=(tasks?earn(tasks,b):0)+extra(extras[k]);
    mt+=tasks;mm+=pay;mb+=b;
    const say=new Date(calY,calM,d).toLocaleDateString([],{month:"long",day:"numeric"})+(tasks?", "+tasks+" cases":"")+(pay?", earned "+cmoney(pay):"")+(b?", "+b+" bonus added":"");
    h+='<button class="day'+(k===selDay?" sel":"")+(k===tk?" today":"")+(tasks||pay?" has":"")+(b?" bon":"")+'" data-d="'+k+'" aria-label="'+esc(say)+'">'+
      '<b>'+d+'</b>'+(b?'<em>★'+(b>1?b:"")+'</em>':"")+
      (tasks?'<i>'+tasks+'</i><s>cases</s>':"")+
      (pay?'<u>'+cmoney(pay)+'</u>':"")+'</button>';
  }
  $("cal").innerHTML=h;
  $("mCases").textContent=mt.toLocaleString();
  $("mPay").textContent=mm?cmoney(mm):(fx?"₱0":"$0");
  $("mBonus").textContent=mb;
}
async function loadMonth(){
  const tok=++monthTok;monthData={};renderCal();
  if(!sb)return;
  const r=await callRpc("get_month",{p_worker:st.name,p_from:ymd(new Date(calY,calM,1)),p_to:ymd(new Date(calY,calM+1,0))});
  if(tok!==monthTok||r.error)return;
  (r.data||[]).forEach(x=>{monthData[x.day]=x});renderCal();
}
async function loadDay(day){
  selDay=day;renderCal();
  $("dayAdd").hidden=day>todayStr();$("addCount").value="";$("addTime").value="";$("addMsg").textContent="";
  const tok=++dayTok;
  $("dayTitle").textContent=new Date(day+"T00:00:00").toLocaleDateString([],{weekday:"long",month:"long",day:"numeric"});
  ["dayTotal","dayMoney","dayCases","dayBon"].forEach(i=>$(i).textContent="–");$("dayTotal").textContent="";$("dayBonus").hidden=true;$("dayBody").innerHTML='<div class="mut">Loading…</div>';
  if(!sb){$("dayBody").innerHTML='<div class="mut">Logs appear here once the app is connected.</div>';return}
  if(outbox.items.length)await pump();
  const r=await callRpc("get_day",{p_worker:st.name,p_day:day});
  if(tok!==dayTok)return;
  if(r.error||!r.data){$("dayBody").innerHTML='<div class="mut">Can\'t load this day right now. Check your connection.</div>';return}
  const d=r.data,att=d.attendance||[];
  const end=day===todayStr()?Date.now():(att.length?Date.parse(att[att.length-1].at):0);
  const s=summarize(att,end);
  await loadBalance();if(tok!==dayTok)return;
  const hd=histDays().find(x=>x.day===day);
  const k=BellBonus.byDay(taskMap({[day]:d.total}))[day]||0;
  $("dayCases").textContent=d.total.toLocaleString();
  $("dayMoney").textContent=peso(earn(d.total,k)+extra(hd));
  $("dayBon").textContent=k;
  $("dayTotal").textContent="Cases "+usd(d.total*16)+(k?" · bonus "+usd(k*3100):"")+extraText(hd);
  $("dayBonus").hidden=!k;
  if(k)$("dayBonus").textContent="★ "+(k>1?k+" bonuses":"Bonus")+" added this day: +"+usd(k*3100);
  const AL={time_in:"Time in",break_start:"Break started",break_end:"Back from break",time_out:"Time out"};
  const ACTS='<span class="acts"><button data-a="edit">Edit</button><button data-a="del">Delete</button></span>';
  let h="";
  if(att.length){
    h+="<h3>Time</h3>"+att.map(a=>'<div class="r" data-type="clock" data-id="'+a.id+'" data-at="'+esc(a.at)+'"><span>'+AL[a.kind]+'</span><b>'+fmtT(Date.parse(a.at))+'</b>'+ACTS+'</div>').join("");
    h+='<div class="r"><em>Worked '+fmtDur(s.worked)+(s.brk?' · breaks '+fmtDur(s.brk):'')+(d.total&&s.worked>0?' · AHT '+fmtAht(s.worked,d.total):'')+(s.state!=="out"&&day!==todayStr()?' · no time out':'')+'</em><span></span></div>';
  }
  if(!h)h='<div class="mut">'+(d.total?"No time entries this day.":"Nothing logged this day.")+'</div>';
  $("dayBody").innerHTML=h;
}

/* ---- edit / delete a time entry ---- */
async function changeEntry(row,value){
  const msg=t=>{let m=$("logMsg");if(!m){m=document.createElement("div");m.id="logMsg";m.className="note";$("dayBody").prepend(m)}m.textContent=t};
  if(!sb)return;
  await pump();
  if(outbox.pendingRpc()){msg("Still saving. Check your connection and try again.");return}
  const r=await callRpc("change_clock",{p_worker:st.name,p_id:Number(row.dataset.id),p_at:value});
  if(r.error){msg(r.error.message);return}
  lastAdd=0;
  await refreshToday();loadBalance();loadMonth();loadDay(selDay);
}
$("dayBody").addEventListener("click",e=>{
  const b=e.target.closest("button[data-a]");if(!b)return;
  const row=b.closest(".r"),a=b.dataset.a;
  if(a==="cancel"){loadDay(selDay);return}
  if(a==="del"){
    if(!b.classList.contains("arm")){b.classList.add("arm");b.textContent="Confirm";setTimeout(()=>{b.classList.remove("arm");b.textContent="Delete"},3000);return}
    b.disabled=true;changeEntry(row,null);return;
  }
  if(a==="edit"){
    const i=document.createElement("input"),d=new Date(row.dataset.at);
    i.type="time";i.value=pad(d.getHours())+":"+pad(d.getMinutes());i.setAttribute("aria-label","Time");
    row.querySelector("b").replaceWith(i);
    row.querySelector(".acts").innerHTML='<button data-a="save">Save</button><button data-a="cancel">Cancel</button>';
    i.focus();return;
  }
  const v=row.querySelector("input").value;if(v==="")return;
  b.disabled=true;changeEntry(row,new Date(selDay+"T"+v+":00").toISOString());
});

/* ---- add tasks or time to a chosen day ---- */
async function addToDay(fn,args){
  const m=$("addMsg");m.textContent="";
  if(!sb){m.textContent="Not connected.";return}
  await pump();
  if(outbox.pendingRpc()){m.textContent="Still saving. Try again shortly.";return}
  const had=bonusesEver(),day=selDay,wasCount=st.count;
  const r=await callRpc(fn,Object.assign({p_worker:st.name,p_day:selDay},args));
  if(r.error){m.textContent=r.error.message;return}
  lastAdd=0;
  await refreshToday();await loadBalance();loadMonth();loadDay(selDay);
  const got=bonusesEver()-had;
  if(fn==="record_task"&&day===st.day&&window.ChatFeed)ChatFeed.tasks(st.name,day,wasCount,st.count,got>0?bonusesEver():0);
  if(fn==="record_task"&&got>0)celebrate(got,day);
}
$("addCountBtn").addEventListener("click",()=>{
  const v=$("addCount").value,n=Number(v);
  if(v===""||!Number.isInteger(n)||n<0||n>100000){$("addMsg").textContent="Enter a whole number from 0 to 100000.";return}
  addToDay("record_task",{p_delta:0,p_set_to:n,p_source:"manual"});
});
$("addTimeBtn").addEventListener("click",()=>{
  const v=$("addTime").value;
  if(!v){$("addMsg").textContent="Choose a time.";return}
  addToDay("add_clock",{p_kind:$("addKind").value,p_at:new Date(selDay+"T"+v+":00").toISOString()});
});

/* ================= bell sound + animation ================= */
let ac=null;
function ctx(){try{ac=ac||new (window.AudioContext||window.webkitAudioContext)();if(ac.state==="suspended")ac.resume()}catch(e){}return ac}
function ding(){
  const a=ctx();if(!a)return;
  const t=a.currentTime,out=a.createGain();
  out.gain.setValueAtTime(.0001,t);out.gain.exponentialRampToValueAtTime(.45,t+.008);out.gain.exponentialRampToValueAtTime(.0001,t+2);
  out.connect(a.destination);
  [[880,1],[1760,.45],[2350,.3],[3380,.18],[5120,.08]].forEach(([f,g],i)=>{
    const o=a.createOscillator(),v=a.createGain();
    o.type="sine";o.frequency.value=f;
    v.gain.setValueAtTime(g,t);v.gain.exponentialRampToValueAtTime(.0001,t+2-i*.3);
    o.connect(v);v.connect(out);o.start(t);o.stop(t+2.1);
  });
}
function ring(){
  const b=$("bell"),w=$("wave");
  b.classList.remove("ring");w.classList.remove("go");void b.offsetWidth;
  b.classList.add("ring");w.classList.add("go");
  if(st.sound)ding();
  if(navigator.vibrate){try{navigator.vibrate(20)}catch(e){}}
}

/* ================= settings sheet ================= */
const sheet=$("sheet");
const hubSheet=$("hubSheet"),acctSheet=$("acctSheet");
const closeHub=()=>hubSheet.classList.remove("open");
$("setBtn").addEventListener("click",()=>hubSheet.classList.add("open"));
$("closeHub").addEventListener("click",closeHub);
$("rowCount").addEventListener("click",()=>{closeHub();openCountEditor()});
$("rowLogs").addEventListener("click",()=>{closeHub();openDash(todayStr(),true)});
$("rowAcct").addEventListener("click",()=>{closeHub();openAccount()});
$("rowVoice").addEventListener("click",()=>{closeHub();sheet.classList.add("open")});
$("rowHelp").addEventListener("click",()=>{closeHub();$("helpBtn").click()});

/* ---- account: switch name, change my own PIN, sign out ---- */
function openAccount(){
  if(needName())return;
  $("pinOld").value=$("pinNew").value=$("pinNew2").value="";$("pinMsg").hidden=true;$("pinShow").checked=false;setPinVisible(false);
  updateName();acctSheet.classList.add("open");
}
function setPinVisible(on){["pinOld","pinNew","pinNew2"].forEach(id=>{$(id).type=on?"text":"password"})}
$("pinShow").addEventListener("change",e=>setPinVisible(e.target.checked));
$("closeAcct").addEventListener("click",()=>acctSheet.classList.remove("open"));
$("acctSwitch").addEventListener("click",()=>{acctSheet.classList.remove("open");openName(false)});
$("acctOut").addEventListener("click",()=>signOutNow(t=>pinMsg(t,false)));
function pinMsg(t,ok){const m=$("pinMsg");m.textContent=t;m.className=ok?"note2 okmsg":"note";m.hidden=false}
$("pinForm").addEventListener("submit",async e=>{
  e.preventDefault();$("pinMsg").hidden=true;
  const o=$("pinOld").value.trim(),n1=$("pinNew").value.trim(),n2=$("pinNew2").value.trim();
  if(!sb){pinMsg("Not connected, so the PIN can't be changed right now.",false);return}
  if(!/^\d{4,8}$/.test(o)){pinMsg("Type your current PIN (4 to 8 digits).",false);return}
  if(!/^\d{4,8}$/.test(n1)){pinMsg("The new PIN must be 4 to 8 digits, numbers only.",false);return}
  if(n1!==n2){pinMsg("The two new PINs don't match.",false);return}
  if(n1===o){pinMsg("Pick a PIN that is different from the old one.",false);return}
  const b=$("pinSave");b.disabled=true;b.textContent="Saving…";
  const r=await callRpc("change_pin",{p_worker:st.name,p_old:o,p_new:n1});
  b.disabled=false;b.textContent="Save new PIN";
  if(r.error){pinMsg(r.error.code==="28000"?"Please sign in again first.":"Can't change the PIN. Check your connection.",false);return}
  if(!r.data||!r.data.ok){pinMsg((r.data&&r.data.error)||"Couldn't change the PIN.",false);return}
  $("pinOld").value=$("pinNew").value=$("pinNew2").value="";
  pinMsg("PIN changed. Use the new one next time you sign in. Other phones signed in under your name were signed out.",true);
});
$("closeSet").addEventListener("click",()=>sheet.classList.remove("open"));
sheet.addEventListener("click",e=>{if(e.target===sheet)sheet.classList.remove("open")});
[countSheet,hubSheet,acctSheet].forEach(s=>s.addEventListener("click",e=>{if(e.target===s)s.classList.remove("open")}));
nameSheet.addEventListener("click",e=>{if(e.target===nameSheet&&!nameRequired)nameSheet.classList.remove("open")});
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape")return;
  [sheet,countSheet,hubSheet,acctSheet,paySheet,invSheet].forEach(s=>s.classList.remove("open"));
  if(!nameRequired)nameSheet.classList.remove("open");
});
function syncUI(){
  $("cmd").value=st.cmd;$("soundToggle").checked=st.sound;$("speakToggle").checked=st.speak;$("bgToggle").checked=st.bg;
}
$("cmd").addEventListener("input",e=>{st.cmd=e.target.value;save()});
$("soundToggle").addEventListener("change",e=>{st.sound=e.target.checked;save()});
$("speakToggle").addEventListener("change",e=>{st.speak=e.target.checked;save();if(!st.speak){try{speechSynthesis.cancel()}catch(x){}}});

/* ================= spoken feedback ================= */
let speakingUntil=0;
function speakCount(extraWords){
  if(!st.speak||!("speechSynthesis" in window))return;
  try{
    speechSynthesis.cancel();
    if(rec){pausedForSpeech=true;try{rec.stop()}catch(e){}}
    const n=st.count;
    const u=new SpeechSynthesisUtterance(n+(n===1?" task done":" tasks done")+(extraWords||""));
    u.lang=navigator.language||"en-US";u.rate=1.05;
    speakingUntil=Date.now()+4000;
    u.onend=()=>{speakingUntil=Date.now()+400;resumeAfterSpeech()};
    u.onerror=()=>{speakingUntil=0;resumeAfterSpeech()};
    speechSynthesis.speak(u);
    setTimeout(resumeAfterSpeech,3500);
  }catch(e){}
}

/* ================= voice commands ================= */
const micBtn=$("micBtn"),heard=$("heard"),warn=$("voiceWarn");
function words(){return st.cmd.split(",").map(s=>s.trim().toLowerCase()).filter(Boolean)}
const norm=s=>" "+s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu," ").replace(/\s+/g," ").trim()+" ";
function countHits(text){
  const t=norm(text);let n=0;
  for(const w of words()){
    const p=norm(w);if(p.trim()==="")continue;
    let i=0;while((i=t.indexOf(p,i))!==-1){n++;i+=p.length-1}
  }
  return n;
}
let wantListening=false,listening=false,rec=null,counted={};
function setMic(on){
  listening=on;
  if(on&&!heard.textContent)heard.textContent="Voice mode ON · say “"+(words()[0]||"done")+"”";
  micBtn.classList.toggle("live",on);
  $("micTxt").textContent=on?"Voice mode ON":"Voice";
  if(!on&&!wantListening)heard.textContent="";
}
function showWarn(t){warn.textContent=t;warn.hidden=false;sheet.classList.add("open")}
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
let pausedForSpeech=false,restarts=[];
function scheduleRestart(){
  const now=Date.now();restarts=restarts.filter(t=>now-t<8000);restarts.push(now);
  if(restarts.length>6){wantListening=false;setMic(false);showWarn("Voice keeps stopping on this phone. Voice is off for now — the bell still counts. Tap Voice any time to try again.");return}
  setTimeout(()=>{if(wantListening&&!rec&&!pausedForSpeech&&document.visibilityState==="visible")startVoice()},400);
}
function resumeAfterSpeech(){
  if(!pausedForSpeech)return;
  pausedForSpeech=false;
  if(wantListening&&!rec)setTimeout(startVoice,300);
}
function startVoice(){
  warn.hidden=true;
  if(SR){
    if(rec)return;
    try{
      rec=new SR();rec.continuous=true;rec.interimResults=true;rec.lang=navigator.language||"en-US";
      rec.onstart=()=>setMic(true);
      counted={};
      rec.onresult=ev=>{
        for(let i=ev.resultIndex;i<ev.results.length;i++){
          const r=ev.results[i],txt=r[0].transcript;
          if(Date.now()<speakingUntil)continue;
          /* count each command the instant it appears in the live text, without waiting for the phone to decide you stopped talking */
          const n=countHits(txt),prev=counted[i]||0;
          if(n>prev){counted[i]=n;heard.textContent="“"+txt.trim()+"”";add(n-prev,"voice",txt.trim())}
          else if(r.isFinal){heard.textContent="“"+txt.trim()+"”"+(n>0?"":" · not a command")}
          else heard.textContent="… "+txt.trim();
          if(r.isFinal)delete counted[i];
        }
      };
      rec.onerror=ev=>{if(ev.error==="service-not-allowed"){wantListening=false;setMic(false);showWarn("Speech recognition is turned off on this phone. Voice is off for now — the bell still counts. iPhone or iPad: Settings > General > Keyboard > turn on Enable Dictation, and turn on Siri. Android: check Settings > Apps > [your browser] > Permissions > Microphone, and that Google app's voice features aren't disabled. Then tap Voice to try again.");return}if(ev.error==="not-allowed"){wantListening=false;setMic(false);showWarn("The microphone is blocked. Voice is off for now — the bell still counts. Allow microphone access for this site, then tap Voice to try again.");return}
        if(ev.error==="audio-capture"){wantListening=false;setMic(false);showWarn("The phone can't use the microphone right now. Voice is off for now — the bell still counts. Another app (a call, recorder or assistant) may be using it; close it, then tap Voice to try again.");return}
        if(ev.error==="network"){heard.textContent="Voice needs an internet connection. Check your signal.";return}
        if(ev.error==="no-speech"){heard.textContent="Didn't hear anything. Speak closer to the phone.";return}};
      rec.onend=()=>{setMic(false);rec=null;if(wantListening&&!pausedForSpeech&&document.visibilityState==="visible")scheduleRestart()};
      rec.start();return;
    }catch(e){}
  }
  wantListening=false;setMic(false);
  showWarn("Voice commands aren't available on this phone's browser. Voice is off — the bell still counts. Try Chrome; tap Voice any time to try again.");
}
function stopVoice(){
  wantListening=false;
  if(rec){try{rec.stop()}catch(e){}rec=null}
  setMic(false);
}
micBtn.addEventListener("click",()=>{
  ctx();
  if(listening||wantListening){stopVoice();return}
  if(needName())return;
  restarts=[];wantListening=true;startVoice();
});
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible"){
    if(st.bg)acquireWake();
    ensureDay();pump();refreshToday();
    if(wantListening&&!listening)setTimeout(startVoice,300);
  }else flush();
});
setInterval(()=>{if(document.visibilityState==="visible"){pump();refreshToday()}},60000);

/* ================= background mode ================= */
let wake=null,keep=null;
async function acquireWake(){
  try{if("wakeLock" in navigator&&!wake){wake=await navigator.wakeLock.request("screen");wake.addEventListener("release",()=>{wake=null})}}catch(e){wake=null}
}
function silentWav(){
  const sr=8000,n=sr,buf=new ArrayBuffer(44+n*2),v=new DataView(buf);
  const s=(o,t)=>{for(let i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i))};
  s(0,"RIFF");v.setUint32(4,36+n*2,true);s(8,"WAVE");s(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);s(36,"data");v.setUint32(40,n*2,true);
  return URL.createObjectURL(new Blob([buf],{type:"audio/wav"}));
}
function updateMedia(){
  if(!("mediaSession" in navigator)||!st.bg)return;
  try{navigator.mediaSession.metadata=new MediaMetadata({title:"Tasks done: "+st.count,artist:"Bell Task Counter",album:"Play, pause or next adds one"})}catch(e){}
}
async function bgOn(){
  ctx();
  try{if(!keep){keep=new Audio(silentWav());keep.loop=true;keep.volume=.02}await keep.play()}catch(e){}
  await acquireWake();
  if("mediaSession" in navigator){
    const h=()=>add(1,"media");
    ["play","pause","nexttrack"].forEach(a=>{try{navigator.mediaSession.setActionHandler(a,h)}catch(e){}});
    try{navigator.mediaSession.setActionHandler("previoustrack",()=>$("undo").click())}catch(e){}
    try{navigator.mediaSession.playbackState="playing"}catch(e){}
    updateMedia();
  }
  $("bgState").textContent="Background on";
}
function bgOff(){
  try{keep&&keep.pause()}catch(e){}
  try{wake&&wake.release()}catch(e){}wake=null;
  if("mediaSession" in navigator){
    ["play","pause","nexttrack","previoustrack"].forEach(a=>{try{navigator.mediaSession.setActionHandler(a,null)}catch(e){}});
    try{navigator.mediaSession.metadata=null;navigator.mediaSession.playbackState="none"}catch(e){}
  }
  $("bgState").textContent="";
}
$("bgToggle").addEventListener("change",e=>{st.bg=e.target.checked;save();st.bg?bgOn():bgOff()});
let armed=false;
function maybeArm(){
  if(!st.bg||armed)return;
  $("bgState").textContent="Tap to resume background";
  const arm=()=>{armed=true;bgOn();document.removeEventListener("pointerdown",arm,true)};
  document.addEventListener("pointerdown",arm,true);
}
setTimeout(maybeArm,900);

/* ================= balance + dashboard ================= */
const BAL_KEY="bellCounter.days";
let hist=null;try{hist=JSON.parse(localStorage.getItem(BAL_KEY)||"null")}catch(e){}
/* money is worked out in thousandths of a dollar so nothing gets rounded off */
const earn=(n,k)=>n*16+(k||0)*3100;
const extra=d=>d?Math.round((Number(d.bonus)||0)*1000)+Math.round((Number(d.training)||0)*1000):0;
const dayPay=(d,k)=>earn(d.tasks|0,k)+extra(d);
const extraText=d=>(Number(d&&d.bonus)?' · admin bonus '+usd(d.bonus*1000):'')+(Number(d&&d.training)?' · training '+usd(d.training*1000):'');
const histDays=()=>hist&&sameName(hist.name,st.name)?hist.days:[];
/* tasks for every known day, which the carried-over bonus needs; today comes from the live count */
function taskMap(more){
  const m={};
  histDays().forEach(d=>{m[d.day]=d.tasks|0});
  Object.assign(m,more);
  if(st.day)m[st.day]=st.count;
  return m;
}
const bonusProgress=()=>BellBonus.progress(taskMap(),st.day);
/* keep the saved history up to date, so today's tasks still carry over tomorrow, even offline */
function keepDay(){
  if(!st.name||!st.day||!hist||!sameName(hist.name,st.name))return;
  const d=hist.days.find(x=>x.day===st.day);
  if(d)d.tasks=st.count;else if(st.count)hist.days.push({day:st.day,tasks:st.count});else return;
  try{localStorage.setItem(BAL_KEY,JSON.stringify(hist))}catch(e){}
}
/* ---- live USD to PHP rate (open.er-api.com, updates daily) ---- */
const FX_KEY="bellCounter.fx";
let fx=null;try{fx=JSON.parse(localStorage.getItem(FX_KEY)||"null")}catch(e){}
const num=(v,d)=>v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:d||2});
const dollars=m=>"$"+num(m/1000,3);
const money=m=>fx?"₱"+num(m/1000*fx.rate)+" ("+dollars(m)+")":dollars(m);
const fxNote=()=>fx?"$1 = ₱"+num(fx.rate,4)+", rate of "+new Date(fx.date).toLocaleDateString([],{month:"short",day:"numeric",year:"numeric"}):"PHP rate not available right now, showing USD";
async function loadFx(done){
  if(!fx||Date.now()-fx.at>6*3600e3){
    try{const j=await(await fetch("https://open.er-api.com/v6/latest/USD")).json();
      if(j.result==="success"&&j.rates.PHP>0){fx={rate:j.rates.PHP,date:j.time_last_update_unix*1000,at:Date.now()};localStorage.setItem(FX_KEY,JSON.stringify(fx))}}catch(e){}
  }
  done();
}
const usd=money;
/* AHT = average handling time: clocked-in time without breaks, divided by tasks */
const fmtAht=(ms,tasks)=>{if(!tasks||ms<=0)return "–";const s=Math.round(ms/tasks/1000);return s<60?(s<1?"<1":s)+"s":Math.floor(s/60)+"m "+String(s%60).padStart(2,"0")+"s"};
let perf={name:"",days:{}};
async function loadPerf(){
  const nm=st.name,r=await callRpc("get_perf",{p_worker:nm});
  if(r.error||!Array.isArray(r.data)||nm!==st.name)return;
  const days={};r.data.forEach(e=>(days[e.day]=days[e.day]||[]).push(e));
  perf={name:nm,days};renderDash();
}
/* worked milliseconds on a day */
function workedOn(day){
  if(day===st.day)return summarize(st.att,Date.now()).worked;
  const a=sameName(perf.name,st.name)&&perf.days[day];
  return a?summarize(a,Date.parse(a[a.length-1].at)).worked:0;
}
function renderDash(){
  const n=st.count,bon=BellBonus.byDay(taskMap()),k=bon[st.day]||0,part=bonusProgress(),left=600-part;
  const past=histDays().filter(d=>d.day!==st.day);
  const td=Object.assign({},histDays().find(d=>d.day===st.day),{day:st.day,tasks:n});
  const rows=(dayPay(td,k)?[td]:[]).concat(past).sort((a,b)=>b.day.localeCompare(a.day));
  const s=summarize(st.att,Date.now());
  $("miniTxt").textContent=peso(dayPay(td,k))+" today · "+left+" to next bonus";
  $("bonusChip").hidden=!k;
  if(k)$("bonusChip").textContent="★ "+k+(k>1?" bonuses":" bonus")+" added today · +"+bonusAmt(k);
  $("miniFill").style.width=$("progFill").style.width=(part/6)+"%";
  $("prog").setAttribute("aria-valuenow",part);
  $("progNum").textContent=part+" / 600";
  $("progMsg").textContent=left+" more cases for +$3.10. Bonuses added today: "+k+".";
  $("dashName").textContent=st.name||"Dashboard";
  $("fxNote").textContent=fxNote();
  const timed=rows.filter(d=>d.tasks&&workedOn(d.day)>0);
  $("ahtToday").textContent=fmtAht(s.worked,n);
  $("ahtAll").textContent=fmtAht(timed.reduce((t,d)=>t+workedOn(d.day),0),timed.reduce((t,d)=>t+d.tasks,0));
  $("balToday").textContent=peso(dayPay(td,k));$("balTodayUsd").textContent=fx?dollars(dayPay(td,k)):"";
  $("balDetail").textContent="Today: cases "+usd(n*16)+" + bonus "+usd(k*3100)+extraText(td);
  const all=rows.reduce((t,d)=>t+dayPay(d,bon[d.day]),0);$("balTotal").textContent=peso(all);
  $("balDays").textContent=(fx?dollars(all)+" · ":"")+rows.length+(rows.length===1?" day":" days");
  $("dTasks").textContent=n;$("dWork").textContent=fmtDur(s.worked);$("dBreak").textContent=fmtDur(s.brk);
  renderChart();renderInsights();
}
function renderInsights(){
  if($("dash").hidden||$("tabIns").hidden)return;
  const m=taskMap(),bon=BellBonus.byDay(m),ev=sameName(perf.name,st.name)?perf.days:{},now=Date.now();
  const days=[...new Set([...Object.keys(m),...Object.keys(ev)])].sort().map(day=>{
    const att=day===st.day?st.att:ev[day]||[];
    const s=summarize(att,day===st.day?now:att.length?Date.parse(att[att.length-1].at):0);
    return {day,tasks:m[day]|0,worked:s.worked,brk:s.brk,firstIn:s.firstIn,lastOut:s.state==="out"?s.lastOut:null,bonus:bon[day]||0};
  });
  BellInsights.render($("insights"),{today:todayStr(),days});
}
async function loadBalance(){
  if(!sb||!st.name)return;
  const nm=st.name,r=await callRpc("get_balance",{p_worker:nm});
  if(r.error||!Array.isArray(r.data)||nm!==st.name)return;
  hist={name:nm,days:r.data};loadPerf();try{localStorage.setItem(BAL_KEY,JSON.stringify(hist))}catch(e){}
  renderDash();
  if(!$("dash").hidden)renderCal();
}
function showDash(on,day){
  $("dash").hidden=!on;document.querySelector(".app").hidden=on;
  if(on){
    const d=day?new Date(day+"T00:00:00"):new Date();
    calY=d.getFullYear();calM=d.getMonth();selDay="";
    renderDash();loadBalance();loadMonth();
  }
  scrollTo(0,0);
}
/* the phone's Back gesture closes the dashboard instead of leaving the app */
let dashHist=false;
function openDash(day,toCal){
  if(needName())return;
  showDash(true,day);dashTab(toCal?"Cal":"Today");
  try{if(!dashHist){history.pushState({vcDash:1},"");dashHist=true}}catch(e){}
}
function closeDash(){
  if(dashHist){dashHist=false;try{history.back();return}catch(e){}}
  showDash(false);
}
addEventListener("popstate",()=>{
  if(daySheet.classList.contains("open")){dayHist=false;daySheet.classList.remove("open");return}
  if(!$("dash").hidden){dashHist=false;showDash(false)}});
$("dashBtn").addEventListener("click",()=>openDash());
$("mini").addEventListener("click",()=>openDash());
$("bonusChip").addEventListener("click",()=>openDash(todayStr(),true));
$("backBtn").addEventListener("click",closeDash);

/* ---- earnings growth graph (running total; it only ever goes up) ---- */
let chartRange=30,chartSel=-1,chartPts=[];
const peso=m=>fx?"₱"+num(m/1000*fx.rate):"$"+num(m/1000);
function payMap(){
  const m={},bon=BellBonus.byDay(taskMap());
  histDays().forEach(d=>{if(d.day!==st.day)m[d.day]=(m[d.day]||0)+dayPay(d,bon[d.day])});
  const td=Object.assign({},histDays().find(d=>d.day===st.day),{day:st.day,tasks:st.count});
  m[todayStr()]=dayPay(td,bon[st.day]);
  return m;
}
function renderChart(){
  const el=$("pnlChart");if($("dash").hidden||!el.clientWidth)return;
  const m=payMap(),end=new Date(todayStr()+"T00:00:00");
  const keys=Object.keys(m).filter(k=>m[k]>0).sort();
  let start=new Date(end);
  if(chartRange===0){if(keys.length)start=new Date(keys[0]+"T00:00:00")}
  else start.setDate(start.getDate()-(chartRange-1));
  const pts=[];let cum=0;
  for(let d=new Date(start);d<=end;d.setDate(d.getDate()+1)){const k=ymd(d),v=m[k]||0;cum+=v;pts.push({k,v,cum})}
  if(pts.length<2){const p=new Date(start);p.setDate(p.getDate()-1);pts.unshift({k:ymd(p),v:0,cum:0})}
  chartPts=pts;
  const total=pts[pts.length-1].cum;
  const W=Math.max(240,el.clientWidth||320),H=170,pl=4,pr=4,pt=14,pb=22,n=pts.length;
  const X=i=>pl+(W-pl-pr)*i/(n-1),Y=c=>pt+(H-pt-pb)*(1-(total?c/total:0));
  const line=pts.map((p,i)=>(i?"L":"M")+X(i).toFixed(1)+" "+Y(p.cum).toFixed(1)).join(" ");
  const area=line+" L"+X(n-1).toFixed(1)+" "+Y(0)+" L"+X(0).toFixed(1)+" "+Y(0)+" Z";
  const lab=k=>new Date(k+"T00:00:00").toLocaleDateString([],{month:"short",day:"numeric"});
  let g="";
  [0,.5,1].forEach(f=>{const y=pt+(H-pt-pb)*(1-f);g+='<line class="gl" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y+'" y2="'+y+'"/>'});
  g+='<text class="gt" x="'+pl+'" y="'+(pt-4)+'">'+(total?cmoney(total):"")+'</text>';
  g+='<text class="gt" x="'+pl+'" y="'+(H-6)+'">'+lab(pts[0].k)+'</text><text class="gt" x="'+(W-pr)+'" y="'+(H-6)+'" text-anchor="end">'+lab(pts[n-1].k)+'</text>';
  el.innerHTML='<svg viewBox="0 0 '+W+' '+H+'" role="img"><defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--ok);stop-opacity:.38"/><stop offset="1" style="stop-color:var(--ok);stop-opacity:0"/></linearGradient></defs>'+g+
    '<path d="'+area+'" style="fill:url(#pg)"/><path class="pl" d="'+line+'"/>'+
    '<g class="cur" id="pnlCur" hidden><line y1="'+pt+'" y2="'+(H-pb)+'" id="pnlCurL"/><circle r="5" id="pnlCurC"/></g></svg>';
  el._geo={W,X,Y};
  if(chartSel>=pts.length)chartSel=-1;
  showSel(chartSel);
}
function showSel(i){
  const el=$("pnlChart"),pts=chartPts,cur=$("pnlCur");if(!pts.length||!el._geo)return;
  const val=$("pnlVal"),sub=$("pnlSub"),g=el._geo;
  chartSel=i;
  if(i<0){
    const t=pts[pts.length-1].cum;
    val.textContent=(t?"+":"")+peso(t);val.classList.toggle("zero",!t);
    sub.textContent=(chartRange?"Last "+chartRange+" days":"All time")+(fx&&t?" · "+dollars(t):"")+(t?" · touch graph for each day":" · ring the bell to start");
    if(cur)cur.hidden=true;return;
  }
  const p=pts[i];
  val.textContent=(p.cum?"+":"")+peso(p.cum);val.classList.toggle("zero",!p.cum);
  sub.textContent=new Date(p.k+"T00:00:00").toLocaleDateString([],{weekday:"short",month:"short",day:"numeric"})+" · earned "+peso(p.v)+" that day";
  if(cur){cur.hidden=false;const x=g.X(i);$("pnlCurL").setAttribute("x1",x);$("pnlCurL").setAttribute("x2",x);$("pnlCurC").setAttribute("cx",x);$("pnlCurC").setAttribute("cy",g.Y(p.cum))}
}
(()=>{
  const el=$("pnlChart");
  const pick=e=>{const r=el.getBoundingClientRect();if(!chartPts.length||!r.width)return;
    const i=Math.round((e.clientX-r.left)/r.width*(chartPts.length-1));showSel(Math.max(0,Math.min(chartPts.length-1,i)))};
  el.addEventListener("pointerdown",pick);el.addEventListener("pointermove",pick);
  el.addEventListener("pointerleave",e=>{if(e.pointerType==="mouse")showSel(-1)});
  $("pnlSeg").addEventListener("click",e=>{
    const b=e.target.closest("button[data-r]");if(!b)return;
    chartRange=Number(b.dataset.r);chartSel=-1;
    document.querySelectorAll("#pnlSeg button").forEach(x=>x.classList.toggle("on",x===b));renderChart();
  });
  let rz=0;addEventListener("resize",()=>{clearTimeout(rz);rz=setTimeout(renderChart,120)});
})();

/* shrink a photo so it sends fast and stays small in the database */
async function shrink(file){
  const url=URL.createObjectURL(file),im=new Image();im.src=url;await im.decode();URL.revokeObjectURL(url);
  const k=Math.min(1,1280/Math.max(im.width,im.height)),c=document.createElement("canvas");
  c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);c.getContext("2d").drawImage(im,0,0,c.width,c.height);
  let q=.75,out=c.toDataURL("image/jpeg",q);
  while(out.length>650000&&q>.25){q-=.15;out=c.toDataURL("image/jpeg",q)}
  return out;
}
/* ---- photo help ---- */
const SEEN_KEY="bellCounter.helpSeen",helpSheet=$("helpSheet");
const CATS=[["voice","Voice not counting"],["count","Wrong count"],["time","Time in / out"],["pay","Pay / earnings"],["case","Case problem - confusing"],["other","Other"]];
const catName=k=>(CATS.find(c=>c[0]===k)||CATS[CATS.length-1])[1];
let helpRows=[],helpSig="",helpTab="ask",helpFilter="",editingHelp=0,askCat="",askPick=null;
const openThreads=new Set(),freshSet=new Set(),photoCache={};
const seenId=()=>{try{return JSON.parse(localStorage.getItem(SEEN_KEY))||[]}catch(e){return []}};
const div=(c,t)=>{const e=document.createElement("div");if(c)e.className=c;if(t!=null)e.textContent=t;return e};
const btn=(t,c)=>{const b=document.createElement("button");b.type="button";b.className=c;b.textContent=t;return b};
const when=iso=>new Date(iso).toLocaleString([],{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const freshRows=()=>{const seen=seenId();return helpRows.filter(h=>h.replied_at&&!seen.includes(h.id+h.replied_at))};
function badge(){
  const f=freshRows().length,b=$("helpBadge"),viewing=helpSheet.classList.contains("open")&&helpTab==="mine";
  b.hidden=!f;b.textContent=f;
  const show=f&&!viewing,dot=$("helpDot");dot.hidden=!show;dot.textContent=f;
  $("helpBtn").setAttribute("aria-label",show?"Help, "+f+" new "+(f===1?"reply":"replies"):"Help");
}
function markSeen(){try{localStorage.setItem(SEEN_KEY,JSON.stringify(helpRows.filter(h=>h.replied_at).map(h=>h.id+h.replied_at)))}catch(e){}badge()}

/* full-screen photo */
const lb=$("lb");
const zoom=src=>{lb.querySelector("img").src=src;lb.classList.add("open")};
lb.addEventListener("click",()=>lb.classList.remove("open"));
document.addEventListener("keydown",e=>{if(e.key==="Escape")lb.classList.remove("open")});
function shotImg(src){const i=new Image();i.src=src;i.className="shot";i.alt="Photo";i.addEventListener("click",()=>zoom(src));return i}

/* topic buttons */
function chips(sel,onPick,small){
  const box=div("cats");
  CATS.forEach(([k,t])=>{
    const b=btn(t,"cat"+(small?" sm":"")+(k===sel?" on":""));
    b.addEventListener("click",()=>{[...box.children].forEach(x=>x.classList.toggle("on",x===b));onPick(k)});
    box.appendChild(b);
  });
  return box;
}
/* photo add / replace / remove (used by Ask and Edit) */
function picker(startSrc){
  const p={mode:startSrc?"keep":"none",data:null,err:null};
  const root=div("pk"),row=div("row"),img=new Image();
  img.className="shot";img.alt="Your photo";img.addEventListener("click",()=>img.src&&zoom(img.src));
  const cam=btn("Take photo","pill"),gal=btn("From gallery","pill"),rm=btn("Remove photo","pill danger");
  const inp=cap=>{
    const i=document.createElement("input");i.type="file";i.accept="image/*";if(cap)i.setAttribute("capture","environment");i.hidden=true;
    i.addEventListener("change",async()=>{
      const f=i.files[0];i.value="";if(!f)return;
      try{p.data=await shrink(f);p.mode="new";draw();if(p.err)p.err("")}catch(x){if(p.err)p.err("Couldn't read that photo. Try another.")}
    });
    return i;
  };
  const ic=inp(true),ig=inp(false);
  cam.addEventListener("click",()=>ic.click());gal.addEventListener("click",()=>ig.click());
  rm.addEventListener("click",()=>{p.mode="none";p.data=null;draw()});
  function draw(){
    const src=p.mode==="new"?p.data:p.mode==="keep"?startSrc:null;
    img.hidden=!src;if(src)img.src=src;rm.hidden=!src;
    cam.textContent=src?"Retake":"Take photo";gal.textContent=src?"Pick another":"From gallery";
  }
  row.append(cam,gal);root.append(img,row,rm,ic,ig);draw();
  p.el=root;p.has=()=>p.mode==="new"||p.mode==="keep";
  return p;
}

/* ---- tab 1: ask for help (3 short steps) ---- */
function buildAsk(){
  const box=$("helpAsk");box.textContent="";askCat="";
  const step=(t,sub)=>{const s=div("step"),b=document.createElement("b");b.textContent=t;if(sub){const m=document.createElement("small");m.textContent=sub;b.appendChild(m)}s.appendChild(b);return s};
  const m=div("note2");m.id="helpMsg";m.setAttribute("role","status");
  const s1=step("1 · What is it about?");s1.appendChild(chips("",k=>{askCat=k;m.textContent=""}));
  const s2=step("2 · Show the problem"," (photo, optional)");askPick=picker(null);askPick.err=t=>{m.textContent=t};s2.appendChild(askPick.el);
  const s3=step("3 · Tell the admin"," (optional if you added a photo)");
  const ta=document.createElement("textarea");ta.className="ta";ta.maxLength=500;ta.placeholder="What's wrong?";ta.setAttribute("aria-label","What's wrong?");s3.appendChild(ta);
  const send=btn("Send to admin","pill primary big");
  send.addEventListener("click",async()=>{
    const note=ta.value.trim();
    if(!askCat){m.textContent="Pick what it is about first.";return}
    if(!askPick.has()&&!note){m.textContent="Add a photo or a short note.";return}
    if(!sb){m.textContent="Not connected.";return}
    send.disabled=true;m.textContent="Sending…";
    const r=await callRpc("send_help",{p_worker:st.name,p_photo:askPick.mode==="new"?askPick.data:null,p_note:note||null,p_category:askCat});
    send.disabled=false;
    if(r.error){m.textContent="Not sent: "+r.error.message;return}
    buildAsk();await loadHelp(true);setTab("mine");flash("Sent. The admin's reply will show here.");
  });
  box.append(s1,s2,s3,send,m);
}
let flashT=0;
function flash(t){$("helpFlash").textContent=t;clearTimeout(flashT);flashT=setTimeout(()=>{$("helpFlash").textContent=""},6000)}

/* ---- tab 2: my requests, grouped by status, filtered by topic ---- */
function setTab(t){
  helpTab=t;$("helpAsk").hidden=t!=="ask";$("helpMine").hidden=t!=="mine";
  document.querySelectorAll("#helpSeg button").forEach(b=>b.classList.toggle("on",b.dataset.tab===t));
  if(t==="mine"){
    freshRows().forEach(h=>{openThreads.add(h.id);freshSet.add(h.id)});
    markSeen();renderHelp();
  }else badge();
}
$("helpSeg").addEventListener("click",e=>{const b=e.target.closest("button[data-tab]");if(b)setTab(b.dataset.tab)});

async function photosFor(h){
  if(!(h.has_photo||h.has_reply_photo))return {};
  const key=h.replied_at+"|"+h.edited_at,c=photoCache[h.id];
  if(c&&c.key===key)return c;
  const r=await callRpc("get_help_photos",{p_worker:st.name,p_id:h.id});
  if(r.error||!r.data)return {};
  return photoCache[h.id]=Object.assign({key},r.data);
}
function renderHelp(){
  const box=$("helpList"),fb=$("helpFilter");box.textContent="";fb.textContent="";
  if(!helpRows.length){box.appendChild(div("mut","No requests yet. Tap “Ask for help” to send one."));return}
  const present=CATS.filter(c=>helpRows.some(h=>(h.category||"other")===c[0]));
  if(helpFilter&&!present.some(c=>c[0]===helpFilter))helpFilter="";
  if(present.length>1){
    [["","All"]].concat(present).forEach(([k,t])=>{
      const n=k?helpRows.filter(h=>(h.category||"other")===k).length:helpRows.length;
      const b=btn(t+" ("+n+")","cat sm"+(k===helpFilter?" on":""));
      b.addEventListener("click",()=>{helpFilter=k;renderHelp()});fb.appendChild(b);
    });
  }
  const rows=helpRows.filter(h=>!helpFilter||(h.category||"other")===helpFilter);
  [["Waiting for the admin",rows.filter(h=>!h.replied_at)],["Answered",rows.filter(h=>h.replied_at)]].forEach(([t,list])=>{
    if(!list.length)return;
    box.appendChild(div("gh",t+" ("+list.length+")"));
    list.forEach(h=>box.appendChild(thread(h)));
  });
}
function thread(h){
  const t=div("th"+(freshSet.has(h.id)?" fresh":"")),open=openThreads.has(h.id);
  const head=document.createElement("button");head.type="button";head.className="thh";head.setAttribute("aria-expanded",open);
  const l1=div("l1"),tag=document.createElement("span"),stt=document.createElement("span");
  tag.className="tag";tag.textContent=catName(h.category);
  stt.className="stt "+(h.replied_at?"ok":"wait");stt.textContent=h.replied_at?(freshSet.has(h.id)?"New reply":"Answered"):"Waiting";
  l1.append(tag,stt);
  head.append(l1,div("pv",when(h.created_at)+" · "+(h.note||(h.has_photo?"Photo":""))));
  const body=div("thb");body.hidden=!open;
  head.addEventListener("click",()=>{
    const o=body.hidden;body.hidden=!o;head.setAttribute("aria-expanded",o);
    if(o){openThreads.add(h.id);if(!body.dataset.f)fill()}else openThreads.delete(h.id);
  });
  async function fill(){
    body.dataset.f="1";body.textContent="";body.appendChild(div("mut","Loading…"));
    const ph=await photosFor(h);
    body.textContent="";
    const me=div("msg me");
    if(ph.photo)me.appendChild(shotImg(ph.photo));
    if(h.note)me.appendChild(div(null,h.note));
    const s1=document.createElement("small");s1.textContent=when(h.created_at)+(h.edited_at?" · edited":"");me.appendChild(s1);
    body.appendChild(me);
    if(h.replied_at){
      const ad=div("msg ad");
      if(ph.reply_photo)ad.appendChild(shotImg(ph.reply_photo));
      if(h.reply||!ph.reply_photo)ad.appendChild(div(null,h.reply||"See the picture"));
      const s2=document.createElement("small");s2.textContent="Admin · "+when(h.replied_at);ad.appendChild(s2);
      body.appendChild(ad);
    }else body.appendChild(div("mut","Waiting for the admin…"));
    const acts=div("tacts"),ed=btn("Edit","pill"),del=btn("Delete","pill danger");
    ed.addEventListener("click",()=>editThread(h,body,ph));
    del.addEventListener("click",async()=>{
      if(!del.classList.contains("arm")){del.classList.add("arm");del.textContent="Tap again to delete";setTimeout(()=>{del.classList.remove("arm");del.textContent="Delete"},3000);return}
      del.disabled=true;
      const r=await callRpc("delete_help",{p_worker:st.name,p_id:h.id});
      if(r.error){del.disabled=false;del.classList.remove("arm");del.textContent="Delete";flash("Couldn't delete: "+r.error.message);return}
      openThreads.delete(h.id);delete photoCache[h.id];loadHelp(true);
    });
    acts.append(ed,del);body.appendChild(acts);
  }
  if(open)fill();
  t.append(head,body);return t;
}
function editThread(h,body,ph){
  editingHelp=h.id;body.textContent="";
  let cat=h.category||"other";
  const pk=picker(ph.photo||null),m=div("note");
  const ta=document.createElement("textarea");ta.className="ta";ta.maxLength=500;ta.value=h.note||"";ta.setAttribute("aria-label","Note");
  const save=btn("Save changes","pill primary big"),cancel=btn("Cancel","pill big");
  pk.err=t=>{m.textContent=t};
  const step=(t,el)=>{const s=div("step"),b=document.createElement("b");b.textContent=t;s.append(b,el);return s};
  cancel.addEventListener("click",()=>{editingHelp=0;renderHelp()});
  save.addEventListener("click",async()=>{
    const note=ta.value.trim();
    if(!pk.has()&&!note){m.textContent="Keep a photo or a short note.";return}
    save.disabled=true;m.textContent="";
    const mode=pk.mode==="new"?"replace":pk.mode==="none"?"remove":"keep";
    const r=await callRpc("edit_help",{p_worker:st.name,p_id:h.id,p_note:note||null,p_category:cat,p_photo:mode==="replace"?pk.data:null,p_photo_mode:mode});
    save.disabled=false;
    if(r.error){m.textContent="Not saved: "+r.error.message;return}
    delete photoCache[h.id];editingHelp=0;loadHelp(true);
  });
  body.append(step("Topic",chips(cat,k=>{cat=k},true)),step("Photo",pk.el),step("Note",ta),save,cancel,m);
}

async function loadHelp(force){
  if(!sb||!st.name||!auth)return;
  const nm=st.name,r=await callRpc("get_help",{p_worker:nm});
  if(r.error||!Array.isArray(r.data||[])||nm!==st.name)return;
  helpRows=r.data||[];
  const sig=nm+JSON.stringify(helpRows),changed=sig!==helpSig,hadSig=!!helpSig;
  const viewing=helpSheet.classList.contains("open")&&helpTab==="mine",fresh=freshRows();
  if(changed&&hadSig&&fresh.length&&!viewing){ding();if(navigator.vibrate)navigator.vibrate(200);$("label").textContent="The admin replied. Tap the ? at the top."}
  if(viewing){fresh.forEach(h=>{openThreads.add(h.id);freshSet.add(h.id)});}
  helpSig=sig;
  if(!editingHelp&&(changed||force)){renderHelp();if(viewing)markSeen()}
  badge();
}
function resetHelp(){
  helpRows=[];helpSig="";helpFilter="";editingHelp=0;openThreads.clear();freshSet.clear();
  Object.keys(photoCache).forEach(k=>delete photoCache[k]);
  renderHelp();badge();buildAsk();setTab("ask");
}
$("helpBtn").addEventListener("click",()=>{
  if(needName())return;
  helpSheet.classList.add("open");
  setTab(freshRows().length?"mine":"ask");
  loadHelp();
});
$("closeHelp").addEventListener("click",()=>{helpSheet.classList.remove("open");editingHelp=0;badge()});
buildAsk();
setInterval(()=>{if(document.visibilityState==="visible")loadHelp()},5000);

/* ================= payment details + year-end invoices ================= */
/* Every Dec 31 at 10:00 PM Philippine time the server cuts off and makes each worker's invoice,
   due at 11:00 PM. Philippine time is UTC+8 all year, so the instants below are fixed. */
const paySheet=$("paySheet"),invSheet=$("invSheet");
const METHODS={gcash:"GCash",maya:"Maya",bank:"Bank transfer",paypal:"PayPal",other:"Other"};
const NUM_LABEL={gcash:"GCash number",maya:"Maya number",bank:"Account number",paypal:"PayPal email",other:"Account number or handle"};
let payInfo=null,invoices=[],payLoaded=false;
const phtStamp=ms=>new Date(ms).toLocaleString("en-US",{timeZone:"Asia/Manila",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})+" PHT";
function nextCycle(){
  const nowMs=Date.now();let y=new Date(nowMs+8*3600e3).getUTCFullYear();
  const at=yy=>({cut:Date.UTC(yy,11,31,14,0),due:Date.UTC(yy,11,31,15,0)});   /* 22:00 and 23:00 PHT = 14:00 and 15:00 UTC */
  if(nowMs>at(y).due)y++;
  return at(y);
}
const payErrText=e=>e.code==="28000"?"Please sign in again first.":(e.code==="42883"||e.code==="PGRST202")?"Payment details aren't set up on the server yet. Ask the admin.":"Can't reach the server. Check your connection.";
function payMsg(t,ok){const m=$("payMsg");m.textContent=t;m.className=ok?"note2 okmsg":"note";m.hidden=!t}
function renderPayNext(){
  const c=nextCycle();
  $("payNext").textContent=phtStamp(c.cut);
  $("payNextSub").textContent="Cut-off. Your invoice is made then and is due "+phtStamp(c.due)+"."+(payInfo?"":" Add your payment details below so it shows on the invoice.");
}
function syncPayForm(){
  const m=$("payMethod").value;
  $("payBankRow").hidden=m!=="bank";$("payNumLabel").textContent=NUM_LABEL[m];
}
$("payMethod").addEventListener("change",syncPayForm);
function fillPayForm(){
  const p=payInfo||{};
  $("payMethod").value=p.method||"gcash";$("payBank").value=p.bank_name||"";
  $("payName").value=p.account_name||"";$("payNum").value=p.account_number||"";syncPayForm();
}
function renderInvList(msg){
  const box=$("invList");box.textContent="";
  if(msg||!invoices.length){const d=document.createElement("div");d.className="note2";d.textContent=msg||"No invoice yet. Your first one is made at the next cut-off.";box.appendChild(d);return}
  invoices.forEach((v,i)=>{
    const b=document.createElement("button");b.type="button";b.className="invrow";
    b.innerHTML="<span><b>"+esc(v.no)+"</b><small>Due "+esc(phtStamp(Date.parse(v.due_at)))+"</small></span><b>"+esc(peso(v.total_milli))+"</b>";
    b.addEventListener("click",()=>openInvoiceDoc(i));box.appendChild(b);
  });
}
async function loadPay(){
  if(!sb||!st.name)return;
  const nm=st.name;
  const [a,b]=await Promise.all([callRpc("get_payment_info",{p_worker:nm}),callRpc("get_invoices",{p_worker:nm})]);
  if(nm!==st.name)return;
  if(a.error||b.error){renderInvList(payErrText(a.error||b.error));return}
  payInfo=a.data||null;invoices=Array.isArray(b.data)?b.data:[];payLoaded=true;
  if(document.activeElement&&paySheet.contains(document.activeElement))return;   /* don't wipe what they are typing */
  fillPayForm();renderPayNext();renderInvList();
}
function openPay(){
  if(needName())return;
  payMsg("");fillPayForm();renderPayNext();renderInvList(payLoaded?"":"Loading…");
  paySheet.classList.add("open");loadPay();
}
$("rowPay").addEventListener("click",()=>{closeHub();openPay()});
$("closePay").addEventListener("click",()=>paySheet.classList.remove("open"));
$("payForm").addEventListener("submit",async e=>{
  e.preventDefault();payMsg("");
  if(!sb){payMsg("Not connected, so payment details can't be saved right now.",false);return}
  const method=$("payMethod").value,bank=$("payBank").value.trim(),name=$("payName").value.trim(),num=$("payNum").value.trim();
  if(method==="bank"&&!bank){payMsg("Type the bank name.");return}
  if(name.length<2){payMsg("Type the account holder name.");return}
  if(num.length<4){payMsg("Type your "+NUM_LABEL[method].toLowerCase()+".");return}
  if(method==="paypal"&&!/^\S+@\S+\.\S+$/.test(num)){payMsg("PayPal needs the email address of your account.");return}
  const b=$("paySave");b.disabled=true;b.textContent="Saving…";
  const r=await callRpc("save_payment_info",{p_worker:st.name,p_method:method,p_name:name,p_number:num,p_bank:method==="bank"?bank:null});
  b.disabled=false;b.textContent="Save payment details";
  if(r.error){payMsg(payErrText(r.error));return}
  if(!r.data||!r.data.ok){payMsg((r.data&&r.data.error)||"Couldn't save your payment details.");return}
  payInfo={method,account_name:name,account_number:num,bank_name:method==="bank"?bank:null};
  renderPayNext();payMsg("Saved. This will appear on your next invoice.",true);
});
function openInvoiceDoc(i){
  const v=invoices[i];if(!v)return;
  const to=v.pay_to||payInfo;   /* invoices made before details were added show what is saved now */
  const usdc=m=>"$"+num(m/1000,3);
  const rows=(v.lines||[]).map(d=>"<tr><td>"+esc(d.day)+"</td><td>"+(d.tasks|0)+"</td><td>"+usdc(d.base)+"</td><td>"+usdc(d.auto)+"</td><td>"+usdc((d.bonus|0)+(d.training|0))+"</td><td>"+usdc(d.total)+"</td></tr>").join("");
  const sum=k=>(v.lines||[]).reduce((t,d)=>t+(Number(d[k])||0),0);
  $("invTitle").textContent="Invoice "+v.no;
  $("invDoc").innerHTML='<div class="invdoc">'+
    '<div class="meta"><span>Worker: '+esc(st.name)+'</span><span>Period: '+esc(v.period_start)+" to "+esc(v.period_end)+'</span><span>Cut-off: '+esc(phtStamp(Date.parse(v.cutoff_at)))+'</span><span>Due: '+esc(phtStamp(Date.parse(v.due_at)))+'</span><span>'+esc(fxNote())+'</span></div>'+
    '<div class="scrollx"><table><thead><tr><th>Date</th><th>Cases</th><th>Case pay</th><th>600 bonus</th><th>Other pay</th><th>Total</th></tr></thead><tbody>'+rows+'</tbody>'+
    '<tfoot><tr><td>Total</td><td>'+sum("tasks")+'</td><td>'+usdc(sum("base"))+'</td><td>'+usdc(sum("auto"))+'</td><td>'+usdc(sum("bonus")+sum("training"))+'</td><td>'+usdc(v.total_milli)+'</td></tr></tfoot></table></div>'+
    '<p class="due">Amount due: '+esc(money(v.total_milli))+'</p>'+
    '<div class="payto"><b>Pay to</b><br>'+(to?esc(METHODS[to.method]||to.method)+(to.bank_name?" · "+esc(to.bank_name):"")+"<br>"+esc(to.account_name)+"<br>"+esc(to.account_number):"No payment details saved yet.")+'</div></div>';
  invSheet.classList.add("open");
}
$("closeInv").addEventListener("click",()=>invSheet.classList.remove("open"));
$("invPrint").addEventListener("click",()=>print());
[paySheet,invSheet].forEach(x=>x.addEventListener("click",e=>{if(e.target===x)x.classList.remove("open")}));
function resetPay(){payInfo=null;invoices=[];payLoaded=false;[paySheet,invSheet].forEach(x=>x.classList.remove("open"))}

/* ================= start ================= */
loadFx(renderDash);setInterval(()=>loadFx(renderDash),3600e3);
try{adopt(JSON.parse(localStorage.getItem(KEY)||"null"))}catch(e){}
syncUI();updateName();render(false);updateSaved();
(async()=>{
  adopt(await within(idb.get(),1500));
  await outbox.load();
  ensureDay();syncUI();updateName();
  if(!st.name||(sb&&!(auth&&sameName(auth.name,st.name))))openName(true);else{refreshToday();pump()}
  updateSaved();
})();
})();
