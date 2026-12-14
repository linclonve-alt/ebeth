(()=>{
const $=id=>document.getElementById(id);
const CFG=window.VC_CONFIG||{};
const pad=n=>String(n).padStart(2,"0");
const ymd=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const today=()=>ymd(new Date());
const tm=(ms,sec)=>new Date(ms).toLocaleTimeString([],sec?{hour:"numeric",minute:"2-digit",second:"2-digit"}:{hour:"numeric",minute:"2-digit"});
const dur=ms=>{const s=Math.max(0,Math.floor(ms/1000)),h=Math.floor(s/3600),m=Math.floor(s%3600/60);return h?h+"h "+pad(m)+"m":m+"m "+pad(s%60)+"s"};
const ago=ms=>{const s=Math.max(0,Math.floor((Date.now()-ms)/1000));return s<5?"just now":s<60?s+"s ago":s<3600?Math.floor(s/60)+"m ago":Math.floor(s/3600)+"h ago"};
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}

if(!CFG.url||!CFG.key||/YOUR-/.test(CFG.url+CFG.key)||!window.supabase){
  $("loginMsg").textContent="Setup needed: put your Supabase URL and anon key in this HTML file (and check you're online).";
  $("loginMsg").className="err";$("loginForm").querySelectorAll("input,button").forEach(x=>x.disabled=true);
  return;
}
const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true}});

/* ---- same clock maths as the worker app ---- */
function summarize(att,nowMs){
  let state="out",ws=null,bs=null,worked=0,brk=0,lastIn=null,lastOut=null,firstIn=null;
  for(const e of att){
    const t=e.t;
    if(e.kind==="time_in"){state="in";ws=t;lastIn=t;if(firstIn===null)firstIn=t}
    else if(e.kind==="break_start"&&state==="in"){worked+=t-ws;ws=null;bs=t;state="break"}
    else if(e.kind==="break_end"&&state==="break"){brk+=t-bs;bs=null;ws=t;state="in"}
    else if(e.kind==="time_out"&&state!=="out"){if(state==="in")worked+=t-ws;else brk+=t-bs;ws=bs=null;state="out";lastOut=t}
  }
  if(state==="in")worked+=Math.max(0,nowMs-ws);
  if(state==="break")brk+=Math.max(0,nowMs-bs);
  return {state,worked,brk,lastIn,lastOut,firstIn,brkStart:bs};
}

/* AHT = average handling time: clocked-in time without breaks, divided by tasks */
const fmtAht=(ms,tasks)=>{if(!tasks||ms<=0)return "–";const s=Math.round(ms/tasks/1000);return s<60?(s<1?"<1":s)+"s":Math.floor(s/60)+"m "+String(s%60).padStart(2,"0")+"s"};

/* ---- state ---- */
let sel=today(),follow=true,filter=null,chan=null,everLive=false,chanUp=false;
const W=new Map();            /* name -> {name,count,att:[{kind,t}],lastTask} */
let feed=[];
const seen={task:new Set(),att:new Set()};
const FEED_MAX=300;
const worker=n=>{let w=W.get(n);if(!w){w={name:n,count:0,before:0,att:[],lastTask:0};W.set(n,w)}return w};
/* a worker's clock state on the selected day; on past days the clock stops at their last entry */
const stateOf=w=>summarize(w.att,sel===today()?Date.now():w.att.length?w.att[w.att.length-1].t:0);
/* does the worker pass the "show only this person" filter? */
const vis=n=>!filter||n===filter;

/* ---- sign in ---- */
function showLogin(msg){$("app").hidden=true;$("login").hidden=false;if(msg){$("loginErr").textContent=msg;$("loginErr").hidden=false}}
$("loginForm").addEventListener("submit",async e=>{
  e.preventDefault();$("loginErr").hidden=true;
  const {error}=await sb.auth.signInWithPassword({email:$("email").value.trim(),password:$("pass").value});
  if(error){$("loginErr").textContent=error.message;$("loginErr").hidden=false;return}
  enter();
});
$("outBtn").addEventListener("click",async()=>{
  if(chan){sb.removeChannel(chan);chan=null}
  await sb.auth.signOut();showLogin();
});
async function enter(){
  const r=await sb.rpc("is_admin");
  if(r.error||r.data!==true){await sb.auth.signOut();showLogin("This account isn't set up as an admin yet. Add its email to the admins table (see supabase.sql).");return}
  $("login").hidden=true;$("app").hidden=false;
  $("dayIn").value=sel;$("payDay").value=sel;
  await load();subscribe();
}

/* ---- tasks carried into a day from earlier days, for the 600 bonus ---- */
async function loadCarry(day){
  const all=[];
  for(let i=0;;i+=1000){
    const r=await sb.from("daily_counts").select("worker,count").gte("day",BellBonus.CARRY_FROM).lt("day",day).order("day").order("worker").range(i,i+999);
    if(r.error)return r;
    all.push(...r.data);if(r.data.length<1000)return {data:all};
  }
}

/* ---- load a day ---- */
async function load(quiet){
  const day=sel;
  $("todayBtn").classList.toggle("now",day===today());
  const [wk,dc,at,te,cr]=await Promise.all([
    sb.from("workers").select("name"),
    sb.from("daily_counts").select("worker,count").eq("day",day),
    sb.from("attendance_events").select("id,worker,kind,created_at").eq("day",day).order("created_at",{ascending:true}).limit(1000),
    sb.from("task_events").select("id,worker,delta,total,source,heard,created_at").eq("day",day).order("created_at",{ascending:false}).limit(FEED_MAX),
    loadCarry(day)
  ]);
  if(day!==sel)return;
  const bad=[wk,dc,at,te,cr].find(x=>x.error);
  if(bad){setLive(false,"Can't load: "+bad.error.message);return}
  W.clear();feed=[];seen.task.clear();seen.att.clear();
  wk.data.forEach(r=>worker(r.name));
  dc.data.forEach(r=>{worker(r.worker).count=r.count});
  cr.data.forEach(r=>{worker(r.worker).before+=r.count});
  at.data.forEach(r=>{seen.att.add(r.id);const w=worker(r.worker);w.att.push({kind:r.kind,t:Date.parse(r.created_at)});feed.push(attItem(r))});
  te.data.forEach(r=>{seen.task.add(r.id);const w=worker(r.worker);w.lastTask=Math.max(w.lastTask,Date.parse(r.created_at));feed.push(taskItem(r))});
  feed.sort((a,b)=>b.t-a.t);feed=feed.slice(0,FEED_MAX);
  renderAll();setLive(chanUp);
  if(quiet){loadHelp();acctSoon();return}
  loadPay();loadStorage();loadHelp();
}

/* ---- bonus and training pay ---- */
let pay=[];
async function loadPay(){
  const r=await sb.from("pay_adjustments").select("id,worker,day,kind,amount,note").order("day",{ascending:false}).order("id",{ascending:false}).limit(500);
  if(r.error){$("payMsg").textContent="Can't load pay: "+r.error.message;return}
  pay=r.data;
  const who=$("payWorker"),keep=who.value;who.textContent="";
  [...W.keys()].sort().forEach(n=>who.appendChild(el("option",null,n)));
  if(W.has(keep))who.value=keep;
  const box=$("payList");box.textContent="";
  if(!pay.length)box.appendChild(el("div","empty","No bonus or training pay yet."));
  pay.slice(0,50).forEach(p=>{
    const row=el("div","clip"),mid=el("div");
    mid.appendChild(el("div","who",p.worker+" · $"+Number(p.amount).toFixed(2)));
    mid.appendChild(el("div","txt",(p.kind==="bonus"?"Bonus":"Training pay")+(p.note?" · "+p.note:"")));
    const del=el("button","btn sm","Delete");
    del.addEventListener("click",async()=>{
      if(del.textContent==="Delete"){del.textContent="Confirm";setTimeout(()=>del.textContent="Delete",3000);return}
      const x=await sb.from("pay_adjustments").delete().eq("id",p.id);
      $("payMsg").textContent=x.error?x.error.message:"";loadPay();
    });
    row.appendChild(el("div","tm",p.day));row.appendChild(mid);row.appendChild(del);box.appendChild(row);
  });
  renderCards();acctSoon();
}
$("payForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const r=await sb.from("pay_adjustments").insert({worker:$("payWorker").value,day:$("payDay").value,kind:$("payKind").value,amount:Number($("payAmt").value),note:$("payNote").value.trim()||null});
  $("payMsg").textContent=r.error?r.error.message:"";
  if(!r.error){$("payAmt").value="";$("payNote").value="";loadPay()}
});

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

/* ---- accounting and invoices ---- */
let days=[],clockLog=new Map(),acct=false,acctT=0,inv=null,invName=null;
let payMap=new Map(),genInv=[];
const PAY_M={gcash:"GCash",maya:"Maya",bank:"Bank transfer",paypal:"PayPal",other:"Other"};
const payText=p=>p?(PAY_M[p.method]||p.method)+(p.bank_name?" · "+p.bank_name:"")+" · "+p.account_name+" · "+p.account_number:"";
const phtStamp=ms=>new Date(ms).toLocaleString("en-US",{timeZone:"Asia/Manila",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})+" PHT";
async function loadPayInfo(){
  const [p,i]=await Promise.all([sb.from("worker_payment").select("worker,method,account_name,account_number,bank_name"),
    sb.from("worker_invoices").select("id,worker,no,period_start,period_end,due_at,cutoff_at,lines,total_milli,pay_to").order("period_end",{ascending:false}).order("worker")]);
  payMap=new Map((p.data||[]).map(x=>[x.worker.toLowerCase(),x]));genInv=i.data||[];
  const e=p.error||i.error;$("genMsg").textContent=e?"Can't load payment details or invoices: "+e.message+" (has supabase/payment-invoices.sql been run?)":"";
}
const sumBy=(list,k)=>list.reduce((t,d)=>t+d[k],0);
async function fetchAll(table,cols){   /* Supabase returns at most 1000 rows per request */
  const all=[];
  for(let i=0;;i+=1000){
    const r=await sb.from(table).select(cols).order("day").order("worker").order(table==="daily_counts"?"day":"id").range(i,i+999);
    if(r.error)throw r.error;
    all.push(...r.data);if(r.data.length<1000)return all;
  }
}
async function loadAcct(){
  if(!acct)return;
  try{
    const [counts,extra,att]=await Promise.all([fetchAll("daily_counts","worker,day,count"),fetchAll("pay_adjustments","id,worker,day,kind,amount"),fetchAll("attendance_events","id,worker,day,kind,created_at")]);
    clockLog=new Map();
    att.forEach(r=>{const k=r.worker+"|"+r.day;if(!clockLog.has(k))clockLog.set(k,[]);clockLog.get(k).push({kind:r.kind,t:Date.parse(r.created_at)})});
    clockLog.forEach(a=>a.sort((x,y)=>x.t-y.t));
    const m=new Map();
    const get=(w,d)=>{const k=w+"|"+d;let x=m.get(k);if(!x){x={worker:w,day:d,tasks:0,base:0,auto:0,bonus:0,training:0,total:0};m.set(k,x)}return x};
    const tasks=new Map();
    counts.forEach(r=>{if(!tasks.has(r.worker))tasks.set(r.worker,{});tasks.get(r.worker)[r.day]=r.count});
    tasks.forEach((t,w)=>{const bon=BellBonus.byDay(t);for(const d in t){const x=get(w,d);x.tasks=t[d];x.base=t[d]*16;x.auto=bon[d]*3100}});
    extra.forEach(r=>{get(r.worker,r.day)[r.kind]+=Math.round(Number(r.amount)*1000)});
    days=[...m.values()].filter(x=>{x.total=x.base+x.auto+x.bonus+x.training;return x.total>0}).sort((a,b)=>a.day.localeCompare(b.day));
    await loadPayInfo();renderAcct();
  }catch(e){$("acNote").textContent="Can't load accounting: "+e.message}
}
const acctSoon=()=>{clearTimeout(acctT);acctT=setTimeout(loadAcct,800)};
const inPeriod=d=>(!$("acFrom").value||d.day>=$("acFrom").value)&&(!$("acTo").value||d.day<=$("acTo").value);
const workedOn=d=>{const a=clockLog.get(d.worker+"|"+d.day);return a?summarize(a,d.day===today()?Date.now():a[a.length-1].t).worked:0};
const aht=list=>{const t=list.filter(d=>d.tasks&&workedOn(d)>0);return fmtAht(t.reduce((n,d)=>n+workedOn(d),0),sumBy(t,"tasks"))};
const openRows=new Set();
function renderAcct(){
  const body=$("acRows");body.textContent="";$("acFoot").textContent="";
  const line=(parent,cells)=>{const tr=el("tr");cells.forEach(c=>{const td=el("td");td.dataset.label=["Worker","Payment details","Cases today","Earned today","Total cases","Total balance","Invoice period","AHT today","AHT period",""][tr.children.length];if(c instanceof Node)td.appendChild(c);else td.textContent=c;tr.appendChild(td)});parent.appendChild(tr)};
  const figures=list=>{const now=list.filter(d=>d.day===today());return [sumBy(now,"tasks"),money(sumBy(now,"total")),sumBy(list,"tasks"),money(sumBy(list,"total")),money(sumBy(list.filter(inPeriod),"total")),aht(now),aht(list.filter(inPeriod))]};
  [...new Set([...W.keys(),...days.map(d=>d.worker)])].sort().forEach(n=>{
    const b=el("button","btn sm","Invoice");b.addEventListener("click",()=>openInvoice(n));
    const pi=payMap.get(n.toLowerCase()),pc=el("span",pi?null:"err",pi?payText(pi):"Missing");
    line(body,[n,pc,...figures(days.filter(d=>d.worker===n)),b]);
  });
  line($("acFoot"),["Everyone","",...figures(days),""]);
  document.querySelectorAll("#acct tbody tr, #acct tfoot tr").forEach(tr=>{
    const n=tr.cells[0].textContent;tr.classList.toggle("open",openRows.has(n));
    tr.onclick=e=>{if(!phone.matches||e.target.closest("button"))return;openRows.has(n)?openRows.delete(n):openRows.add(n);tr.classList.toggle("open")};
  });
  $("acNote").textContent=fxNote();
  renderGen();
}
function renderGen(){
  const body=$("genRows");body.textContent="";
  if(!genInv.length){const tr=el("tr"),td=el("td","",$("genMsg").textContent?"":"No invoices generated yet.");td.colSpan=7;tr.appendChild(td);body.appendChild(tr);return}
  genInv.forEach(v=>{
    const tr=el("tr"),b=el("button","btn sm","View");b.addEventListener("click",()=>openSavedInvoice(v));
    const pt=v.pay_to||payMap.get(v.worker.toLowerCase());
    [v.no,v.worker,v.period_start+" to "+v.period_end,money(v.total_milli),phtStamp(Date.parse(v.due_at)),pt?payText(pt):"Missing",b].forEach((c,i)=>{
      const td=el("td");td.dataset.label=["Invoice","Worker","Period","Amount","Due","Pay to",""][i];
      if(c instanceof Node)td.appendChild(c);else{td.textContent=c;if(c==="Missing")td.className="err"}tr.appendChild(td)});
    body.appendChild(tr);
  });
}
function openSavedInvoice(v){
  invName=null;                       /* a saved invoice does not follow the period pickers */
  const rows=(v.lines||[]).map(d=>({day:d.day,tasks:d.tasks|0,base:+d.base,auto:+d.auto,bonus:+d.bonus,training:+d.training,total:+d.total}));
  const box=$("invBody");box.textContent="";
  box.appendChild(el("h2",null,"Invoice "+v.no));
  [["Worker: "+v.worker],["Period: "+v.period_start+" to "+v.period_end],["Cut-off: "+phtStamp(Date.parse(v.cutoff_at))],["Due: "+phtStamp(Date.parse(v.due_at))],[fxNote()]].forEach(t=>box.appendChild(el("div",null,t[0])));
  const head=["Date","Tasks","Task pay","600 bonus","Admin bonus","Training","Total"];
  const table=el("table"),add=(cells,tag)=>{const tr=el("tr");cells.forEach(c=>tr.appendChild(el(tag||"td",null,String(c))));table.appendChild(tr)};
  add(head,"th");
  const cells=(label,l)=>[label,sumBy(l,"tasks"),...["base","auto","bonus","training","total"].map(k=>dollars(sumBy(l,k)))];
  rows.forEach(d=>add(cells(d.day,[d])));add(cells("Total",rows));
  box.appendChild(table);
  box.appendChild(el("p","due","Amount due: "+money(v.total_milli)));
  const pt=v.pay_to||payMap.get(v.worker.toLowerCase());
  box.appendChild(el("p",null,pt?"Pay to: "+payText(pt):"Pay to: this worker hasn't added payment details yet."));
  inv={no:v.no,head,rows};
  $("inv").hidden=false;document.body.classList.add("invoicing");
}
function openInvoice(name){
  invName=name;
  const rows=days.filter(d=>d.worker===name&&inPeriod(d));
  const box=$("invBody");box.textContent="";
  if(!rows.length){$("acNote").textContent="No earnings for "+name+" in that period.";return}
  const from=rows[0].day,to=rows[rows.length-1].day;
  const no="INV-"+today().replace(/-/g,"")+"-"+name.replace(/[^\p{L}\p{N}]+/gu,"").slice(0,8).toUpperCase();
  box.appendChild(el("h2",null,"Invoice "+no));
  [["Worker: "+name],["Period: "+from+" to "+to],["Issued: "+today()],[fxNote()]].forEach(t=>box.appendChild(el("div",null,t[0])));
  const head=["Date","Tasks","Task pay","600 bonus","Admin bonus","Training","Total"];
  const table=el("table"),add=(cells,tag)=>{const tr=el("tr");cells.forEach(c=>tr.appendChild(el(tag||"td",null,String(c))));table.appendChild(tr)};
  add(head,"th");
  const cells=(label,l)=>[label,sumBy(l,"tasks"),...["base","auto","bonus","training","total"].map(k=>dollars(sumBy(l,k)))];
  rows.forEach(d=>add(cells(d.day,[d])));
  add(cells("Total",rows));
  box.appendChild(table);
  box.appendChild(el("p","due","Amount due: "+money(sumBy(rows,"total"))));
  const pi=payMap.get(name.toLowerCase());
  box.appendChild(el("p",null,pi?"Pay to: "+payText(pi):"Pay to: this worker hasn't added payment details yet."));
  inv={no,head,rows};
  $("inv").hidden=false;document.body.classList.add("invoicing");
}
$("invClose").addEventListener("click",()=>{$("inv").hidden=true;document.body.classList.remove("invoicing");invName=null});
$("invPrint").addEventListener("click",()=>print());
$("invCsv").addEventListener("click",()=>{
  const lines=[[...inv.head.map((h,i)=>i>1?h+" USD":h),"Total PHP"],...inv.rows.map(d=>[d.day,d.tasks,...["base","auto","bonus","training","total"].map(k=>(d[k]/1000).toFixed(3)),fx?(d.total/1000*fx.rate).toFixed(2):""])];
  const a=el("a");a.href=URL.createObjectURL(new Blob([lines.map(l=>l.join(",")).join("\n")],{type:"text/csv"}));a.download=inv.no+".csv";a.click();
});
function setView(v){
  acct=v==="acct";insOn=v==="ins";
  $("acct").hidden=!acct;$("insView").hidden=!insOn;
  document.querySelector("main").hidden=document.querySelector(".stats").hidden=$("race").hidden=v!=="live";
  $("acctBtn").textContent=acct?"Live view":"Accounting";$("insBtn").textContent=insOn?"Live view":"Work patterns";
  loadAcct();loadInsights();
}
$("acctBtn").addEventListener("click",()=>setView(acct?"live":"acct"));
$("insBtn").addEventListener("click",()=>setView(insOn?"live":"ins"));

/* ---- work patterns: the same charts the workers see, for one person or compared across the team ---- */
let insOn=false,insData=null,insHours={},insTick=0;
async function loadInsights(){
  if(!insOn)return;
  try{
    const [counts,att]=await Promise.all([fetchAll("daily_counts","worker,day,count"),fetchAll("attendance_events","id,worker,day,kind,created_at")]);
    insData={counts,att};Object.values(insHours).forEach(h=>h.stale=true);$("insMsg").textContent="";renderIns();
  }catch(e){$("insMsg").textContent="Can't load work patterns: "+e.message}
}
/* {worker: [day records]} in the shape the charts take */
function insDays(){
  const tasks=new Map(),ev=new Map(),out=new Map();
  insData.counts.forEach(r=>{if(!tasks.has(r.worker))tasks.set(r.worker,{});tasks.get(r.worker)[r.day]=r.count});
  insData.att.forEach(r=>{if(!ev.has(r.worker))ev.set(r.worker,{});const w=ev.get(r.worker);(w[r.day]=w[r.day]||[]).push({kind:r.kind,t:Date.parse(r.created_at)})});
  new Set([...W.keys(),...tasks.keys(),...ev.keys()]).forEach(n=>{
    const t=tasks.get(n)||{},a=ev.get(n)||{},bon=BellBonus.byDay(t);
    out.set(n,[...new Set([...Object.keys(t),...Object.keys(a)])].sort().map(day=>{
      const list=(a[day]||[]).sort((x,y)=>x.t-y.t),s=summarize(list,day===today()?Date.now():list.length?list[list.length-1].t:0);
      return {day,tasks:t[day]|0,worked:s.worked,brk:s.brk,firstIn:s.firstIn,lastOut:s.state==="out"?s.lastOut:null,bonus:bon[day]||0};
    }));
  });
  return out;
}
const HOUR_PAGES=20;   /* at most 20,000 counting events */
async function loadHours(name){
  const old=insHours[name];
  if(old&&!old.stale)return;
  const cur=insHours[name]={hours:old?old.hours:null,note:old?old.note:"Loading cases by hour…"};
  const d=new Date();d.setDate(d.getDate()-29);
  const hours=new Array(24).fill(0);let cut=false;
  for(let i=0;i<HOUR_PAGES;i++){
    const r=await sb.from("task_events").select("delta,source,created_at").eq("worker",name).gte("day",ymd(d)).order("id",{ascending:false}).range(i*1000,i*1000+999);
    if(r.error){cur.note="Can't load cases by hour: "+r.error.message;renderIns();return}
    r.data.forEach(e=>{if(e.source!=="manual"&&e.source!=="reset")hours[new Date(e.created_at).getHours()]+=e.delta});
    if(r.data.length<1000)break;
    cut=i===HOUR_PAGES-1;
  }
  cur.hours=hours;cur.note="Last 30 days, in your local time. Typed-in counts are left out"+(cut?"; only the newest 20,000 entries are included":"");
  renderIns();
}
function renderIns(){
  if(!insOn||!insData)return;
  const all=insDays(),names=[...all.keys()].sort(),sel_=$("insWorker");
  if(sel_.options.length!==names.length+1||names.some((n,i)=>sel_.options[i+1].value!==n)){
    const keep=sel_.value;sel_.textContent="";
    const o=el("option",null,"Everyone (compare)");o.value="";sel_.appendChild(o);
    names.forEach(n=>{const x=el("option",null,n);x.value=n;sel_.appendChild(x)});
    sel_.value=names.includes(keep)?keep:"";
  }
  const who=sel_.value;
  $("teamBox").hidden=!!who;$("insights").hidden=!who;
  if(who){
    loadHours(who);
    const h=insHours[who]||{};
    BellInsights.render($("insights"),{today:today(),days:all.get(who)||[],hours:h.hours,hoursNote:h.note});
    return;
  }
  const d=new Date();d.setDate(d.getDate()-29);const from=ymd(d);
  const rows=names.map(n=>{
    const l=all.get(n).filter(x=>x.day>=from),w=l.filter(x=>x.tasks>0),timed=w.filter(x=>x.worked>0),ws=sumBy(l,"worked"),bs=sumBy(l,"brk");
    return {n,cases:sumBy(l,"tasks"),bonus:sumBy(l,"bonus"),days:w.length,per:w.length?Math.round(sumBy(w,"tasks")/w.length):0,
      aht:fmtAht(sumBy(timed,"worked"),sumBy(timed,"tasks")),brk:ws+bs?Math.round(bs/(ws+bs)*100)+"%":"–"};
  }).sort((a,b)=>b.cases-a.cases);
  const max=Math.max(1,...rows.map(r=>r.cases)),body=$("teamRows");body.textContent="";
  rows.forEach(r=>{
    const tr=el("tr");tr.tabIndex=0;tr.title="Show "+r.n+"'s charts";
    tr.appendChild(el("td",null,r.n));
    const c=el("td","barcell"),b=el("i");b.style.width=r.cases/max*100+"px";c.append(b,el("span",null,r.cases.toLocaleString()));tr.appendChild(c);
    [r.bonus,r.days,r.per||"–",r.aht,r.brk].forEach(v=>tr.appendChild(el("td",null,String(v))));
    ["Worker","Cases","★ Bonuses","Days worked","Cases per day","Time per case","Break share"].forEach((t,i)=>tr.cells[i].dataset.label=t);
    const open=()=>{sel_.value=r.n;renderIns()};
    tr.addEventListener("click",open);tr.addEventListener("keydown",e=>{if(e.key==="Enter")open()});
    body.appendChild(tr);
  });
}
$("insWorker").addEventListener("change",renderIns);
setInterval(()=>{if(insOn&&document.visibilityState==="visible"&&++insTick%2===0)loadInsights()},60000);
["acFrom","acTo"].forEach(i=>$(i).addEventListener("change",()=>{renderAcct();if(invName&&!$("inv").hidden)openInvoice(invName)}));
const fxDone=()=>{renderCards();if(acct)renderAcct()};
loadFx(fxDone);setInterval(()=>loadFx(fxDone),3600e3);

/* ---- storage, save all, delete all ---- */
const LIMIT={file:1024**3,db:500*1024**2};   /* Supabase Free plan; change these if you upgrade */
let clipPaths=[],saved=new Set(),busy=false;
const mb=b=>(b/1048576).toFixed(1)+" MB";
function meter(id,label,used,max){
  const pc=used/max*100;$(id).value=used/max;
  $(id+"Txt").textContent=label+": "+mb(used)+" of "+mb(max)+" ("+pc.toFixed(1)+"%)"+(pc>=80?". Getting full!":"");
  $(id+"Txt").className=pc>=80?"err":"";
}
async function loadStorage(){
  const r=await sb.rpc("admin_storage");
  if(r.error){$("stFileTxt").textContent="Can't check storage: "+r.error.message;return}
  meter("stFile","Files",r.data.file_bytes,LIMIT.file);meter("stDb","Database",r.data.db_bytes,LIMIT.db);
  clipPaths=r.data.clips;
  $("saveAll").textContent="Save old recordings ("+clipPaths.length+")";
}
const say=t=>$("stMsg").textContent=t;
const lock=on=>{busy=on;$("saveAll").disabled=$("delAll").disabled=on};
async function clipNames(){
  const names=new Map();
  for(let i=0;;i+=1000){
    const r=await sb.from("recordings").select("id,worker,path,created_at").order("id").range(i,i+999);
    if(r.error)throw r.error;
    r.data.forEach(c=>{const d=new Date(c.created_at);names.set(c.path,c.worker.replace(/[^\p{L}\p{N} _-]/gu,"")+"_"+ymd(d)+"_"+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds())+"_"+c.id+"."+(c.path.split(".").pop()||"wav"))});
    if(r.data.length<1000)return names;
  }
}
$("saveAll").addEventListener("click",async()=>{
  if(busy)return;lock(true);
  try{
    if(!window.JSZip)throw new Error("the zip tool didn't load. Refresh the page");
    await loadStorage();const names=await clipNames();
    let zip=new JSZip(),batch=[],size=0,part=1,done=0,failed=0;
    const flush=async()=>{
      if(!batch.length)return;
      const a=el("a");a.href=URL.createObjectURL(await zip.generateAsync({type:"blob"}));
      a.download="recordings_"+today()+"_part"+(part++)+".zip";a.click();
      batch.forEach(x=>saved.add(x));zip=new JSZip();batch=[];size=0;
    };
    for(const path of clipPaths){
      const r=await sb.storage.from("recordings").download(path);
      if(r.error)failed++;else{zip.file(names.get(path)||path.replace("/","_"),r.data);batch.push(path);size+=r.data.size}
      say("Downloading "+(++done)+" of "+clipPaths.length+"…");
      if(size>150*1048576)await flush();
    }
    await flush();
    say(!clipPaths.length?"No recordings to save.":"Saved "+(done-failed)+" recordings to your Downloads folder."+(failed?" "+failed+" failed, try again.":""));
  }catch(e){say("Couldn't save: "+e.message)}
  lock(false);
});
$("delAll").addEventListener("click",async()=>{
  if(busy)return;
  await loadStorage();
  if(!clipPaths.length){say("No recordings to delete.");return}
  const unsaved=clipPaths.filter(x=>!saved.has(x)).length;
  const box=$("stMsg");box.textContent="Delete "+clipPaths.length+" recordings for good?"+(unsaved?" "+unsaved+" are not saved yet. ":" ");
  const yes=el("button","btn sm","Yes, delete");box.appendChild(yes);
  const paths=clipPaths.slice();
  yes.addEventListener("click",async()=>{
    lock(true);let n=0;
    try{
      for(let i=0;i<paths.length;i+=100){
        const part=paths.slice(i,i+100);
        const r=await sb.storage.from("recordings").remove(part);if(r.error)throw r.error;
        const gone=r.data.map(x=>x.name);if(!gone.length)throw new Error("nothing was removed. Run the latest supabase.sql");
        const d=await sb.from("recordings").delete().in("path",gone);if(d.error)throw d.error;
        n+=gone.length;say("Deleted "+n+" of "+paths.length+"…");
      }
      say("Deleted "+n+" recordings.");
    }catch(e){say("Stopped after "+n+": "+e.message)}
    lock(false);load();
  });
});
$("stRefresh").addEventListener("click",loadStorage);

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
const HELP_CATS={voice:"Voice not counting",count:"Wrong count",time:"Time in / out",pay:"Pay / earnings",case:"Case problem - confusing",other:"Other"};
const cardsHelp=new Map();
function applyHelpFilter(){const f=$("helpCat").value;cardsHelp.forEach(c=>{c.hidden=!!f&&c.dataset.cat!==f})}
$("helpCat").addEventListener("change",applyHelpFilter);
async function loadHelp(){
  const r=await sb.from("help_requests").select("id,worker,note,category,reply,created_at,replied_at,edited_at").order("id",{ascending:false}).limit(30);
  const box=$("helpBox");
  if(r.error){box.textContent="Can't load help requests: "+r.error.message;return}
  if(!cardsHelp.size)box.textContent="";
  const ids=new Set(r.data.map(h=>h.id));
  cardsHelp.forEach((c,id)=>{if(!ids.has(id)){c.remove();cardsHelp.delete(id)}});
  /* existing cards are left alone so a half-typed answer is never lost */
  r.data.slice().reverse().forEach(h=>{
    const old=cardsHelp.get(h.id);
    if(old&&old.dataset.at===h.replied_at+"|"+h.edited_at)return;
    const c=helpCard(h);if(old)old.replaceWith(c);else box.prepend(c);cardsHelp.set(h.id,c);
  });
  if(!r.data.length)box.appendChild(el("div","empty","No help requests."));
  applyHelpFilter();
  const n=r.data.filter(h=>!h.replied_at).length;
  $("helpN").textContent=n?n+" waiting":"";
  document.title=(n?"("+n+" need help) ":"")+"Bell Counter · Admin";
}
function helpCard(h){
  const c=el("div","hq"+(h.replied_at?"":" wait"));c.dataset.at=h.replied_at+"|"+h.edited_at;c.dataset.cat=h.category||"other";
  c.appendChild(el("span","tag",HELP_CATS[h.category]||HELP_CATS.other));
  c.appendChild(el("strong",null,h.worker+" · "+new Date(h.created_at).toLocaleString()+(h.edited_at?" · edited by worker":"")));
  if(h.note)c.appendChild(el("div",null,h.note));
  if(h.replied_at)c.appendChild(el("div",null,"Your answer: "+(h.reply||"(picture)")));
  const open=el("button","btn sm",h.replied_at?"View or change answer":"Open and answer");c.appendChild(open);
  open.addEventListener("click",async()=>{
    const r=await sb.from("help_requests").select("photo,reply_photo").eq("id",h.id).single();
    if(r.error)return;open.remove();
    const cv=el("canvas"),base=new Image(),hasPhoto=!!r.data.photo;
    if(hasPhoto){base.src=r.data.photo;await base.decode();cv.width=base.width;cv.height=base.height}
    const g=cv.getContext("2d");if(hasPhoto)g.drawImage(base,0,0);
    let down=false,drew=false,attached=null;
    const at=e=>{const b=cv.getBoundingClientRect();return [(e.clientX-b.left)*cv.width/b.width,(e.clientY-b.top)*cv.height/b.height]};
    cv.onpointerdown=e=>{down=true;cv.setPointerCapture(e.pointerId);g.beginPath();g.moveTo(...at(e))};
    cv.onpointermove=e=>{if(!down)return;g.strokeStyle="#e11";g.lineWidth=cv.width/160;g.lineCap=g.lineJoin="round";g.lineTo(...at(e));g.stroke();drew=true};
    cv.onpointerup=cv.onpointercancel=()=>down=false;
    const clear=el("button","btn sm","Clear drawing");clear.onclick=()=>{g.drawImage(base,0,0);drew=false};
    const text=el("textarea");text.placeholder="Type the solution";text.value=h.reply||"";text.maxLength=2000;
    const file=el("input");file.type="file";file.accept="image/*";file.setAttribute("aria-label","Attach a picture instead of the drawing");
    file.onchange=async()=>{attached=file.files[0]?await shrink(file.files[0]):null};
    const send=el("button","btn primary","Send solution"),msg=el("div","err");
    send.onclick=async()=>{
      const pic=attached||(hasPhoto&&drew?cv.toDataURL("image/jpeg",.7):r.data.reply_photo);
      if(!text.value.trim()&&!pic){msg.textContent="Type a solution, draw on the photo or attach a picture.";return}
      send.disabled=true;
      const u=await sb.from("help_requests").update({reply:text.value.trim()||null,reply_photo:pic,replied_at:new Date().toISOString()}).eq("id",h.id);
      send.disabled=false;
      if(u.error)msg.textContent=u.error.message;else loadHelp();
    };
    if(hasPhoto)c.append(el("div",null,"Draw on the photo to show the fix:"),cv,clear);
    c.append(text,el("div",null,"Or attach a picture:"),file,send,msg);
    if(r.data.reply_photo){const i=new Image();i.src=r.data.reply_photo;i.alt="Picture you sent";c.append(el("div",null,"Picture you sent:"),i)}
  });
  return c;
}
$("helpClear").addEventListener("click",async e=>{
  const b=e.target;
  if(b.textContent==="Delete solved"){b.textContent="Confirm delete";setTimeout(()=>b.textContent="Delete solved",3000);return}
  const r=await sb.from("help_requests").delete().not("replied_at","is",null);
  b.textContent="Delete solved";if(r.error)alert(r.error.message);loadHelp();
});

/* ---- items ---- */
const SRC={tap:"Bell",voice:"Voice",key:"Keyboard",media:"Button",manual:"Set count",undo:"Undo",reset:"Reset"};
const taskItem=r=>({type:"task",id:r.id,t:Date.parse(r.created_at),worker:r.worker,delta:r.delta,total:r.total,source:r.source,heard:r.heard});
const attItem=r=>({type:"att",id:r.id,t:Date.parse(r.created_at),worker:r.worker,kind:r.kind});
const ATT_TXT={time_in:"timed in",break_start:"started a break",break_end:"is back from break",time_out:"timed out"};

/* ---- live ---- */
function subscribe(){
  if(chan)sb.removeChannel(chan);
  chan=sb.channel("admin-live")
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"task_events"},p=>onTask(p.new))
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"attendance_events"},p=>onAtt(p.new))
    .on("postgres_changes",{event:"UPDATE",schema:"public",table:"task_events"},reloadSoon)
    .on("postgres_changes",{event:"DELETE",schema:"public",table:"task_events"},reloadSoon)
    .on("postgres_changes",{event:"UPDATE",schema:"public",table:"attendance_events"},reloadSoon)
    .on("postgres_changes",{event:"DELETE",schema:"public",table:"attendance_events"},reloadSoon)
    .on("postgres_changes",{event:"*",schema:"public",table:"help_requests"},()=>loadHelp())
    .subscribe(status=>{
      chanUp=status==="SUBSCRIBED";
      if(status==="SUBSCRIBED"){setLive(true);if(everLive)load();everLive=true}
      else if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED")setLive(false,"Reconnecting…");
    });
}
let reloadT=0;
function reloadSoon(){clearTimeout(reloadT);reloadT=setTimeout(()=>{load();loadAcct()},500)}
function setLive(on,txt){$("live").className="live"+(on?" on":"");$("liveTxt").textContent=on?"Live":(txt||"Connecting…")}
function onTask(r){
  if(r.day<sel&&r.day>=BellBonus.CARRY_FROM)reloadSoon();   /* an earlier day changed, so the carry did too */
  if(r.day!==sel||seen.task.has(r.id))return;seen.task.add(r.id);
  const w=worker(r.worker);w.count=r.total;w.lastTask=Date.parse(r.created_at);
  const it=taskItem(r);feed.unshift(it);feed=feed.slice(0,FEED_MAX);
  renderCards(r.worker);renderStats();renderRace(r.worker,r.delta);addFeedRow(it);acctSoon();
}
function onAtt(r){
  if(r.day!==sel||seen.att.has(r.id))return;seen.att.add(r.id);
  const w=worker(r.worker);w.att.push({kind:r.kind,t:Date.parse(r.created_at)});w.att.sort((a,b)=>a.t-b.t);
  const it=attItem(r);feed.unshift(it);feed=feed.slice(0,FEED_MAX);
  renderCards(r.worker);renderStats();renderRace();addFeedRow(it);
}
function renderAll(){renderCards();renderFeed();renderStats();renderRace()}
function renderStats(){
  let work=0,brk=0,tasks=0;
  W.forEach(w=>{const s=stateOf(w);if(s.state==="in")work++;if(s.state==="break")brk++;tasks+=w.count});
  $("sWork").textContent=work;$("sBreak").textContent=brk;$("sTasks").textContent=tasks;
}
const phone=matchMedia("(max-width:700px)"),opened=new Set();
/* on a phone each section folds away behind its heading; only Team starts open */
document.querySelectorAll("#main section, #main aside").forEach(sec=>{
  const h=sec.querySelector("h2");sec.classList.add("sec");
  if(sec.querySelector("#cards")||sec.id==="race")sec.classList.add("open");
  const sync=()=>{if(phone.matches){h.tabIndex=0;h.setAttribute("role","button");h.setAttribute("aria-expanded",sec.classList.contains("open"))}else["tabindex","role","aria-expanded"].forEach(a=>h.removeAttribute(a))};
  const toggle=e=>{if(!phone.matches||e.target.closest("select,button"))return;sec.classList.toggle("open");sync()};
  h.addEventListener("click",toggle);h.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();toggle(e)}});
  phone.addEventListener("change",sync);sync();
});
function renderCards(flashName){
  const box=$("cards");box.textContent="";
  const list=[...W.values()].map(w=>({w,s:stateOf(w)}));
  const rank=x=>x.s.state==="in"?0:x.s.state==="break"?1:x.s.lastOut?2:3;
  list.sort((a,b)=>rank(a)-rank(b)||a.w.name.localeCompare(b.w.name));
  if(!list.length){box.appendChild(el("div","empty","No workers yet. They show up as soon as someone enters their name in the app."));return}
  $("clearFilter").hidden=!filter;
  for(const {w,s} of list){
    const c=el("div","wc"+(opened.has(w.name)?" open":"")+(filter===w.name?" sel":"")+(rank({s})===3&&!w.count?" off":"")+(flashName===w.name?" flash":""));
    c.dataset.w=w.name;
    const hd=el("div","hd");hd.appendChild(el("div","nm",w.name));
    hd.appendChild(el("span","pillst "+s.state,s.state==="in"?"Working":s.state==="break"?"On break":s.lastOut?"Timed out":"Not in"));
    c.appendChild(hd);
    const big=el("div","big",String(w.count));big.appendChild(el("small",null,w.count===1?"case":"cases"));c.appendChild(big);
    const got=BellBonus.reached(sel,w.before,w.count),part=((sel>=BellBonus.CARRY_FROM?w.before:0)+w.count)%BellBonus.EVERY;
    if(got){c.classList.add("bon");c.appendChild(el("div","bonbadge","★ "+got+(got>1?" bonuses":" bonus")+" added · +"+money(got*3100)))}
    const pr=el("div","bprog"),track=el("div","btrack"),fill=el("i");fill.style.width=part/6+"%";track.appendChild(fill);
    pr.append(track,el("span",null,(600-part)+" cases to next bonus"));c.appendChild(pr);
    const m=el("div","meta");
    const row=(k,v,live)=>{const a=el("span",null,k+" ");const b=el("b",null,v);if(live)b.dataset.live=live;a.appendChild(b);m.appendChild(a)};
    row("In",s.firstIn?tm(s.firstIn):"–");
    row("Out",s.lastOut&&s.state==="out"?tm(s.lastOut):"–");
    row("Break",dur(s.brk),"brk");
    row("Worked",dur(s.worked),"wk");
    row("AHT",fmtAht(s.worked,w.count),"aht");
    row("Earned",money(w.count*16+BellBonus.reached(sel,w.before,w.count)*3100+pay.filter(p=>p.worker===w.name&&p.day===sel).reduce((t,p)=>t+Math.round(Number(p.amount)*1000),0)));
    c.appendChild(m);
    const last=el("div","meta");const l=el("span",null,"Last task ");const lb=el("b",null,w.lastTask?ago(w.lastTask):"–");if(w.lastTask)lb.dataset.live="last";l.appendChild(lb);last.appendChild(l);
    c.appendChild(last);
    c.appendChild(el("div","more",opened.has(w.name)?"Hide details":"Tap for details"));
    const acts=el("div","wacts"),pinBtn=el("button","btn sm pinrst","Reset PIN"),delBtn=el("button","btn sm danger wdel","Delete worker");pinBtn.dataset.w=delBtn.dataset.w=w.name;acts.append(pinBtn,delBtn);c.appendChild(acts);
    c._w=w;box.appendChild(c);
  }
}
/* ---- live race: ranking, progress bars, AHT and pace, all moving as it happens ---- */
const MINQ=5;   /* cases needed before someone's AHT counts in the "fastest" ranking */
const race={mode:"cases",rows:new Map(),order:[],key:"",tickT:0};
const secs=ms=>{const s=Math.round(ms/1000);return s<1?"<1s":s<60?s+"s":Math.floor(s/60)+"m "+pad(s%60)+"s"};
const nth=n=>n+(n%100>=11&&n%100<=13?"th":({1:"st",2:"nd",3:"rd"})[n%10]||"th");
function raceRow(name){
  let r=race.rows.get(name);if(r)return r;
  const e=el("div","rr"),rk=el("div","rk"),main=el("div","rmain"),top=el("div","rtop"),nm=el("b","rnm",name),st=el("span","pillst"),gap=el("span","rgap"),
    track=el("div","rtrack"),fill=el("i"),stats=el("div","rst");
  const cell=(cls,label)=>{const box=el("div",cls),b=el("b",null,"–");box.append(b,el("small",null,label));stats.appendChild(box);return b};
  top.append(nm,st,gap);track.appendChild(fill);main.append(top,track);
  const c=cell("rcnt","cases"),a=cell("raht","AHT"),p=cell("rph","cases / hr");
  e.append(rk,main,stats);
  r={e,rk,st,gap,fill,c,a,p};race.rows.set(name,r);return r;
}
function raceTick(txt){
  const t=$("raceTick");t.textContent=txt;t.classList.add("hot");
  clearTimeout(race.tickT);race.tickT=setTimeout(()=>{t.classList.remove("hot");t.textContent=race.mode==="speed"?"Ranked by average handling time, lowest first. Needs "+MINQ+" cases to qualify.":"Ranked by cases counted. Bars show distance to the leader."},12000);
}
function renderRace(flash,delta){
  const board=$("raceBoard");if(!board)return;
  $("raceTitle").textContent=sel===today()?"Live race":"Standings · "+sel;
  const speed=race.mode==="speed";
  const rows=[...W.values()].map(w=>{const s=stateOf(w);return{w,s,aht:w.count&&s.worked>0?s.worked/w.count:null,pace:s.worked>0?w.count/(s.worked/36e5):0}})
    .filter(x=>x.w.count>0||x.s.firstIn);
  const q=x=>x.aht!=null&&x.w.count>=MINQ;
  const byName=(a,b)=>a.w.name.localeCompare(b.w.name);
  rows.sort(speed
    ?(a,b)=>(q(b)-q(a))||(q(a)?a.aht-b.aht:b.w.count-a.w.count)||byName(a,b)
    :(a,b)=>b.w.count-a.w.count||(a.aht==null)-(b.aht==null)||(a.aht-b.aht)||byName(a,b));
  board.classList.toggle("none",!rows.length);
  if(!rows.length){
    race.rows.forEach(r=>r.e.remove());race.rows.clear();race.order=[];
    if(!board.querySelector(".empty"))board.appendChild(el("div","empty","Nobody has clocked in or counted a case yet. The race starts with the first one."));
    return;
  }
  const stale=board.querySelector(".empty");if(stale)stale.remove();
  const best=speed?rows.find(q):null,lead=speed?(best?best.aht:0):rows[0].w.count,keep=new Set();
  rows.forEach((x,i)=>{
    const n=x.w.name,r=raceRow(n),ahead=rows[i-1],next=rows[i+1];keep.add(n);
    if(!r.e.isConnected)board.appendChild(r.e);
    r.e.style.setProperty("--i",i);
    r.e.classList.toggle("r1",i===0);r.e.classList.toggle("r2",i===1);r.e.classList.toggle("r3",i===2);
    r.e.classList.toggle("idle",x.s.state!=="in");r.e.classList.toggle("unq",speed&&!q(x));
    r.rk.textContent=i+1;
    r.st.className="pillst "+x.s.state;r.st.textContent=x.s.state==="in"?"Working":x.s.state==="break"?"On break":x.s.lastOut?"Timed out":"Not in";
    r.c.textContent=x.w.count;
    r.a.textContent=fmtAht(x.s.worked,x.w.count);
    r.p.textContent=x.pace?(x.pace>=10?Math.round(x.pace):x.pace.toFixed(1)):"–";
    const pct=speed?(q(x)&&x.aht?best.aht/x.aht*100:0):(lead?x.w.count/lead*100:0);
    r.fill.style.width=(pct>0?Math.max(pct,2):0)+"%";
    let g;
    if(speed){
      if(!q(x))g=x.w.count<MINQ?"Needs "+(MINQ-x.w.count)+" more case"+(MINQ-x.w.count===1?"":"s"):"No clocked time yet";
      else if(i===0)g="Fastest"+(next&&q(next)?" by "+secs(next.aht-x.aht)+" per case":"");
      else g="+"+secs(x.aht-ahead.aht)+" per case vs "+ahead.w.name;
    }else{
      if(i===0)g=next?(next.w.count===x.w.count?"Tied for 1st":"Leading by "+(x.w.count-next.w.count)):"Leading";
      else g=ahead.w.count===x.w.count?"Level with "+ahead.w.name:(ahead.w.count-x.w.count)+" behind "+ahead.w.name;
    }
    r.gap.textContent=g;
  });
  race.rows.forEach((r,n)=>{if(!keep.has(n)){r.e.remove();race.rows.delete(n)}});
  board.style.setProperty("--n",rows.length);
  /* who just passed whom */
  const order=rows.map(x=>x.w.name),key=race.mode+"|"+sel;
  if(race.key===key&&race.order.length){
    for(let i=0;i<order.length;i++){
      const was=race.order.indexOf(order[i]);
      if(was>i&&race.order[i]&&race.order[i]!==order[i]){raceTick(order[i]+" moved up to "+nth(i+1)+", passing "+race.order[i]);break}
    }
  }
  race.key=key;race.order=order;
  /* a case was just counted */
  const hit=flash&&race.rows.get(flash);
  if(hit){
    hit.e.classList.remove("flash");void hit.e.offsetWidth;hit.e.classList.add("flash");
    hit.c.classList.remove("pop");void hit.c.offsetWidth;hit.c.classList.add("pop");
    if(delta){const p=el("span","plus",delta>0?"+"+delta:String(delta));hit.e.appendChild(p);setTimeout(()=>p.remove(),1400)}
  }
}
document.querySelectorAll(".race-seg button").forEach(b=>b.addEventListener("click",()=>{
  race.mode=b.dataset.rk;
  document.querySelectorAll(".race-seg button").forEach(x=>{const on=x===b;x.classList.toggle("on",on);x.setAttribute("aria-pressed",on)});
  raceTick(race.mode==="speed"?"Ranked by average handling time, lowest first. Needs "+MINQ+" cases to qualify.":"Ranked by cases counted. Bars show distance to the leader.");
  renderRace();
}));
$("raceTick").textContent="Ranked by cases counted. Bars show distance to the leader.";
function tickLive(){
  renderRace();
  document.querySelectorAll(".wc").forEach(c=>{
    const w=c._w;if(!w)return;const s=stateOf(w);
    c.querySelectorAll("[data-live]").forEach(b=>{
      const k=b.dataset.live;
      b.textContent=k==="brk"?dur(s.brk):k==="wk"?dur(s.worked):k==="aht"?fmtAht(s.worked,w.count):ago(w.lastTask);
    });
  });
}
setInterval(tickLive,1000);
$("cards").addEventListener("click",async e=>{
  const delBtn=e.target.closest(".wdel");
  if(delBtn){
    const w=delBtn.dataset.w;
    const typed=prompt("DELETE "+w+" and ALL of their data?\n\nThis permanently removes their counts, time entries, pay adjustments, help requests and voice recordings. It cannot be undone.\n\nType their name exactly to confirm:");
    if(typed===null)return;
    if(typed.trim()!==w){alert("The name didn't match, so nothing was deleted.");return}
    delBtn.disabled=true;delBtn.textContent="Deleting…";
    try{
      /* 1. remove their audio files from Storage */
      const paths=[];
      for(let from=0;;from+=1000){
        const q=await sb.from("recordings").select("path").eq("worker",w).range(from,from+999);
        if(q.error)throw q.error;
        q.data.forEach(r=>paths.push(r.path));
        if(q.data.length<1000)break;
      }
      for(let i=0;i<paths.length;i+=100){const rm=await sb.storage.from("recordings").remove(paths.slice(i,i+100));if(rm.error)throw rm.error}
      /* 2. remove every database row */
      const r=await sb.rpc("admin_delete_worker",{p_worker:w});
      if(r.error)throw r.error;
      if(filter===w)filter=null;
      alert(w+" and all of their data were deleted ("+(r.data&&r.data.tasks||0)+" task entries, "+paths.length+" recordings).");
      load();loadAcct();
    }catch(err){
      delBtn.disabled=false;delBtn.textContent="Delete worker";
      alert("Couldn't delete: "+(err.message||err)+"\n\nIf it says the function doesn't exist, run the newest supabase.sql again.");
    }
    return;
  }
  const pinBtn=e.target.closest(".pinrst");
  if(pinBtn){
    const w=pinBtn.dataset.w;
    if(!confirm("Reset "+w+"'s PIN? They'll need to set a new one next time they sign in, on any phone, and any phone currently signed in under their name will be signed out."))return;
    pinBtn.disabled=true;pinBtn.textContent="Resetting…";
    const r=await sb.rpc("admin_reset_pin",{p_worker:w});
    pinBtn.disabled=false;pinBtn.textContent="Reset PIN";
    if(r.error)alert("Couldn't reset PIN: "+r.error.message);else alert(w+"'s PIN has been reset.");
    return;
  }
  const c=e.target.closest(".wc");if(!c)return;
  if(phone.matches){const n=c.dataset.w;opened.has(n)?opened.delete(n):opened.add(n);renderCards();return}
  filter=filter===c.dataset.w?null:c.dataset.w;renderCards();renderFeed();
});
$("clearFilter").addEventListener("click",()=>{filter=null;renderCards();renderFeed()});

function feedRow(it,isNew){
  const r=el("div","fi"+(it.type==="att"?" att "+it.kind:"")+(isNew?" new":""));
  r.appendChild(el("span","t",tm(it.t,true)));
  const mid=el("span");
  mid.appendChild(el("span","w",it.worker));
  if(it.type==="att"){mid.appendChild(document.createTextNode(" "+ATT_TXT[it.kind]));r.appendChild(mid);r.appendChild(el("span","tot",""))}
  else{
    let txt;
    if(it.source==="manual")txt=" set the count to "+it.total+" ("+(it.delta>0?"+":"−")+Math.abs(it.delta)+")";
    else if(it.source==="reset")txt=" reset the count to 0";
    else if(it.source==="undo")txt=" undid "+Math.abs(it.delta);
    else txt=" +"+it.delta;
    mid.appendChild(document.createTextNode(txt));
    if(!["manual","reset","undo"].includes(it.source))mid.appendChild(el("span","tag",SRC[it.source]||it.source));
    r.appendChild(mid);r.appendChild(el("span","tot","= "+it.total));
  }
  return r;
}
function renderFeed(){
  const box=$("feed");box.textContent="";
  const rows=feed.filter(i=>vis(i.worker));
  if(!rows.length){box.appendChild(el("div","empty","Nothing yet for this day."));return}
  rows.forEach(i=>box.appendChild(feedRow(i,false)));
}
function addFeedRow(it){
  if(!vis(it.worker))return;
  const box=$("feed");const first=box.firstChild;
  if(first&&first.classList.contains("empty"))box.textContent="";
  box.insertBefore(feedRow(it,true),box.firstChild);
  while(box.children.length>FEED_MAX)box.lastChild.remove();
}

/* backup refresh, so the page stays current even if realtime events don't arrive */
function refresh(){
  if(document.visibilityState!=="visible"||$("app").hidden||$("cards").querySelector("button:disabled"))return;
  load(true);
}
setInterval(refresh,10000);
document.addEventListener("visibilitychange",refresh);

/* ---- date controls ---- */
$("dayIn").addEventListener("change",e=>{if(!e.target.value)return;sel=e.target.value;$("payDay").value=sel;follow=sel===today();load()});
$("todayBtn").addEventListener("click",()=>{sel=today();follow=true;$("dayIn").value=sel;load()});
setInterval(()=>{if(follow&&sel!==today()&&!$("app").hidden){sel=today();$("dayIn").value=sel;load()}},30000);

/* ---- start ---- */
(async()=>{
  const {data}=await sb.auth.getSession();
  if(data&&data.session)enter();else showLogin();
})();
})();
