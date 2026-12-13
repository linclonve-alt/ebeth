/* Work-pattern charts, shared by the bell counter dashboard and its admin page.
   BellInsights.render(box, data) where data is
   {today:"YYYY-MM-DD", days:[{day,tasks,worked,brk,firstIn,lastOut,bonus}], hours?:[24 numbers]|null, hoursNote?:string} */
(()=>{
const pad=n=>String(n).padStart(2,"0");
const ymd=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const dateOf=k=>new Date(k+"T00:00:00");
const shift=(k,n)=>{const d=dateOf(k);d.setDate(d.getDate()+n);return ymd(d)};
const short=k=>dateOf(k).toLocaleDateString([],{month:"short",day:"numeric"});
const long=k=>dateOf(k).toLocaleDateString([],{weekday:"short",month:"short",day:"numeric"});
const WD=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const sum=(a,f)=>a.reduce((t,x)=>t+f(x),0);
const avg=(a,f)=>a.length?sum(a,f)/a.length:0;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const hm=ms=>{const m=Math.round(ms/60000),h=Math.floor(m/60);return h?h+"h "+pad(m%60)+"m":m+"m"};
const aht=ms=>{if(!(ms>0))return "–";const s=Math.round(ms/1000);return s<60?(s<1?"<1":s)+"s":Math.floor(s/60)+"m "+pad(s%60)+"s"};
const clock=h=>{const m=Math.round(h*60)%1440,H=Math.floor(m/60),M=m%60;return (H%12||12)+(M?":"+pad(M):"")+(H<12?" AM":" PM")};
const hourOfDay=(t,day)=>(t-dateOf(day).getTime())/3600000;
const ahtOf=list=>{const t=list.filter(d=>d.tasks&&d.worked>0);return t.length?sum(t,d=>d.worked)/sum(t,d=>d.tasks):0};

/* a round number at or above v, for the top of an axis */
function nice(v){if(!(v>0))return 1;const p=10**Math.floor(Math.log10(v)),f=v/p;return (f<=1?1:f<=2?2:f<=4?4:f<=5?5:f<=8?8:10)*p}
/* bar with rounded top corners, flat on the baseline */
const bar=(x,y,w,h,cls)=>{if(h<=0)return "";const r=Math.min(4,w/2,h);return '<path class="'+cls+'" d="M'+x+' '+(y+h)+'V'+(y+r)+'Q'+x+' '+y+' '+(x+r)+' '+y+'H'+(x+w-r)+'Q'+(x+w)+' '+y+' '+(x+w)+' '+(y+r)+'V'+(y+h)+'Z"/>'};

const PL=40,PR=6,PT=16,H=170,PB=22;
function frame(W,top,fmt,low){
  low=low||0;let g="";
  [0,.5,1].forEach(f=>{const y=PT+(H-PT-PB)*(1-f);g+='<line class="ins-grid" x1="'+PL+'" x2="'+(W-PR)+'" y1="'+y+'" y2="'+y+'"/><text class="ins-ax" x="'+(PL-5)+'" y="'+(y+3.5)+'" text-anchor="end">'+esc(fmt(low+(top-low)*f))+'</text>'});
  return g;
}
const Y=(v,top)=>PT+(H-PT-PB)*(1-v/top);
const xLabels=(W,labels)=>{
  const n=labels.length,step=(W-PL-PR)/n,every=Math.max(1,Math.ceil(46/step));let g="";
  labels.forEach((t,i)=>{if((n-1-i)%every===0)g+='<text class="ins-ax" x="'+(PL+step*(i+.5))+'" y="'+(H-6)+'" text-anchor="middle">'+esc(t)+'</text>'});
  return g;
};
/* invisible full-height columns, much easier to touch than the marks themselves */
const hits=(W,tips)=>{const step=(W-PL-PR)/tips.length;return tips.map((t,i)=>'<rect class="ins-hit" x="'+(PL+step*i)+'" y="0" width="'+step+'" height="'+H+'" data-tip="'+esc(t)+'"/>').join("")};
const svg=(W,body,label)=>'<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(label)+'">'+body+'</svg>';

function barChart(W,{values,labels,tips,fmt,stars,label}){
  const top=nice(Math.max(...values,0)),n=values.length,step=(W-PL-PR)/n,w=Math.max(1,Math.min(26,step-2));
  let g=frame(W,top,fmt);
  values.forEach((v,i)=>{
    const x=PL+step*i+(step-w)/2;g+=bar(x,Y(v,top),w,Y(0,top)-Y(v,top),"ins-s1");
    if(stars&&stars[i])g+='<text class="ins-star" x="'+(x+w/2)+'" y="'+Math.max(11,Y(v,top)-3)+'" text-anchor="middle">★</text>';
  });
  return svg(W,g+xLabels(W,labels)+hits(W,tips),label);
}
function stackChart(W,{a,b,labels,tips,fmt,label}){
  const top=nice(Math.max(...a.map((v,i)=>v+b[i]),0)),n=a.length,step=(W-PL-PR)/n,w=Math.max(1,Math.min(26,step-2));
  let g=frame(W,top,fmt);
  a.forEach((v,i)=>{
    const x=PL+step*i+(step-w)/2,y1=Y(v,top),h2=Y(0,top)-Y(b[i],top);
    g+=b[i]>0?'<rect class="ins-s1" x="'+x+'" y="'+y1+'" width="'+w+'" height="'+(Y(0,top)-y1)+'"/>':bar(x,y1,w,Y(0,top)-y1,"ins-s1");
    if(h2>0)g+=bar(x,y1-h2,w,Math.max(1,h2-(v>0?2:0)),"ins-s2");
  });
  return svg(W,g+xLabels(W,labels)+hits(W,tips),label);
}
function lineChart(W,{values,labels,tips,fmt,label}){
  const top=nice(Math.max(...values.map(v=>v||0),0)),n=values.length,step=(W-PL-PR)/n;
  let g=frame(W,top,fmt),path="",pen=false,dots="";
  values.forEach((v,i)=>{
    if(v==null){pen=false;return}
    const x=(PL+step*(i+.5)).toFixed(1),y=Y(v,top).toFixed(1);
    path+=(pen?"L":"M")+x+" "+y;pen=true;dots+='<circle class="ins-dot" cx="'+x+'" cy="'+y+'" r="'+(n>45?2.5:4)+'"/>';
  });
  return svg(W,g+'<path class="ins-line" d="'+path+'"/>'+dots+xLabels(W,labels)+hits(W,tips),label);
}
/* one vertical bar per day, from first time in to last time out */
function shiftChart(W,{spans,labels,tips,label}){
  const used=spans.filter(Boolean);
  let lo=Math.floor(Math.min(...used.map(s=>s[0]))),hi=Math.ceil(Math.max(...used.map(s=>s[1])));
  if(hi-lo<4)hi=lo+4;else if((hi-lo)%2)hi++;
  const n=spans.length,step=(W-PL-PR)/n,w=Math.max(2,Math.min(14,step-2)),y=v=>PT+(H-PT-PB)*((v-lo)/(hi-lo));
  let g="";
  [lo,(lo+hi)/2,hi].forEach(v=>{g+='<line class="ins-grid" x1="'+PL+'" x2="'+(W-PR)+'" y1="'+y(v)+'" y2="'+y(v)+'"/><text class="ins-ax" x="'+(PL-5)+'" y="'+(y(v)+3.5)+'" text-anchor="end">'+clock(v)+'</text>'});
  spans.forEach((s,i)=>{if(s)g+='<rect class="ins-s1" x="'+(PL+step*i+(step-w)/2)+'" y="'+y(s[0])+'" width="'+w+'" height="'+Math.max(3,y(s[1])-y(s[0]))+'" rx="'+Math.min(4,w/2)+'"/>'});
  return svg(W,g+xLabels(W,labels)+hits(W,tips),label);
}

/* plain-language findings; each one only appears when there is enough data to say it */
function findings(done,prev){
  const out=[],w=done.filter(d=>d.tasks>0),pw=prev.filter(d=>d.tasks>0);
  const change=(now,was,up,down,same)=>{const p=Math.round((now-was)/was*100);return Math.abs(p)<3?same:(p>0?up:down).replace("#",Math.abs(p)+"%")};
  if(w.length>=3&&pw.length>=3)out.push(change(avg(w,d=>d.tasks),avg(pw,d=>d.tasks),"Cases per day are up # on the period before.","Cases per day are down # on the period before.","Cases per day are about the same as the period before."));
  const a=ahtOf(w),pa=ahtOf(pw);
  if(a&&pa&&w.length>=3&&pw.length>=3)out.push(change(a,pa,"Each case is taking # longer than before.","Each case is # quicker than before.","Time per case is holding steady."));
  if(w.length>=7){
    const by=WD.map((n,i)=>({n,l:w.filter(d=>dateOf(d.day).getDay()===i)})).filter(x=>x.l.length).map(x=>({n:x.n,v:avg(x.l,d=>d.tasks)})).sort((p,q)=>q.v-p.v);
    if(by.length>1&&by[0].v>by[by.length-1].v)out.push("Strongest weekday: "+by[0].n+" (about "+Math.round(by[0].v)+" cases). Lightest: "+by[by.length-1].n+" (about "+Math.round(by[by.length-1].v)+").");
  }
  const st=done.filter(d=>d.firstIn).map(d=>hourOfDay(d.firstIn,d.day)).sort((x,y)=>x-y);
  if(st.length>=5){
    const med=st[st.length>>1],near=st.filter(x=>Math.abs(x-med)<=.5).length;
    out.push("Usual start is around "+clock(med)+"; "+near+" of "+st.length+" days began within 30 minutes of that.");
  }
  return out;
}

const state=new WeakMap();
function render(box,data){
  let s=state.get(box);
  if(!s){
    s={range:30,open:false,sig:"",card:"",notes:false};state.set(box,s);box.classList.add("ins");
    box.addEventListener("click",e=>{
      const c=e.target.closest("button[data-card]"),n=e.target.closest("button[data-notes]");
      if(c||n){
        if(c)s.card=s.card===c.dataset.card?"":c.dataset.card;else s.notes=!s.notes;
        s.sig="";render(box,s.data);
        const again=box.querySelector(c?'button[data-card="'+c.dataset.card+'"]':"button[data-notes]");
        if(again){again.focus({preventScroll:true});if(c&&s.card)again.parentNode.scrollIntoView({block:"nearest"})}
        return;
      }
      const b=e.target.closest("button[data-range]");
      if(b){s.range=Number(b.dataset.range);s.sig="";render(box,s.data);return}
      tip(e);
    });
    const tip=e=>{
      const hit=e.target.closest("[data-tip]");if(!hit)return;
      const r=hit.closest(".ins-card").querySelector(".ins-read");r.textContent=hit.dataset.tip;r.classList.add("on");
    };
    box.addEventListener("pointermove",tip);box.addEventListener("pointerdown",tip);
    let rz=0;addEventListener("resize",()=>{clearTimeout(rz);rz=setTimeout(()=>{if(box.offsetParent){s.sig="";render(box,s.data)}},150)});
  }
  s.data=data;
  const today=data.today,range=s.range,from=shift(today,1-range),map=new Map(data.days.map(d=>[d.day,d]));
  const blank=k=>({day:k,tasks:0,worked:0,brk:0,firstIn:null,lastOut:null,bonus:0});
  const cal=[];for(let k=from;k<=today;k=shift(k,1))cal.push(map.get(k)||blank(k));
  const active=cal.filter(d=>d.tasks||d.worked);
  const prevFrom=shift(from,-range),prev=data.days.filter(d=>d.day>=prevFrom&&d.day<from);
  const width=Math.max(260,(box.clientWidth||340)),narrow=width<600;
  /* skip redrawing when nothing visible has changed, so touch read-outs stay put */
  const sig=JSON.stringify([range,width,s.card,s.notes,active.map(d=>[d.day,d.tasks,Math.round(d.worked/60000),Math.round(d.brk/60000),d.bonus]),data.hours,data.hoursNote]);
  if(sig===s.sig)return;s.sig=sig;
  const det=box.querySelector("details");if(det)s.open=det.open;

  let h='<div class="ins-range" role="group" aria-label="Period">'+[7,30,90].map(r=>'<button type="button" data-range="'+r+'"'+(r===range?' class="on" aria-pressed="true"':' aria-pressed="false"')+'>Last '+r+' days</button>').join("")+'</div>';
  if(!active.length){box.innerHTML=h+'<div class="ins-empty">No cases or time logged in this period yet.</div>';return}

  const finished=active.filter(d=>d.day!==today),base=finished.length?finished:active,worked=base.filter(d=>d.tasks>0),timed=base.filter(d=>d.worked>0);
  const best=active.reduce((a,b)=>b.tasks>a.tasks?b:a),brkAll=sum(base,d=>d.brk),wAll=sum(base,d=>d.worked);
  const tile=(label,value,sub)=>'<div class="ins-tile"><span>'+label+'</span><b>'+esc(value)+'</b><small>'+esc(sub||"")+'</small></div>';
  h+='<div class="ins-tiles">'+
    tile("Cases per day",worked.length?Math.round(avg(worked,d=>d.tasks)).toLocaleString():"–",worked.length+(worked.length===1?" day":" days")+" averaged")+
    tile("Best day",best.tasks?best.tasks.toLocaleString():"–",best.tasks?long(best.day):"")+
    tile("Time per case",aht(ahtOf(base)),"while clocked in")+
    tile("Hours per day",timed.length?hm(avg(timed,d=>d.worked)):"–",timed.length?"not counting breaks":"no time in yet")+
    tile("Break share",wAll+brkAll>0?Math.round(brkAll/(wAll+brkAll)*100)+"%":"–","of clocked time")+
    tile("★ Bonuses",String(sum(active,d=>d.bonus)),"600-case bonuses reached")+'</div>';
  if(finished.length&&active.some(d=>d.day===today))h+='<div class="ins-note">Averages leave out today because it isn’t finished.</div>';
  const f=findings(finished,prev.filter(d=>d.day!==today));
  if(f.length){
    if(narrow)h+='<div class="ins-card fold"><button type="button" class="ins-head" data-notes aria-expanded="'+s.notes+'"><b>What stands out ('+f.length+')</b></button>';
    if(!narrow||s.notes)h+='<ul class="ins-find">'+f.map(t=>'<li>'+esc(t)+'</li>').join("")+'</ul>';
    if(narrow)h+='</div>';
  }

  const cols=Math.max(1,Math.floor((width+10)/430)),cw=Math.floor((width-10*(cols-1))/cols)-26,labels=cal.map(d=>short(d.day));
  const card=(title,hint,chart,legend)=>{
    const body='<small class="ins-hint">'+hint+'</small>'+(legend||"")+'<div class="ins-read">Touch the chart for details</div>'+chart;
    if(!narrow)return '<figure class="ins-card"><figcaption><b>'+title+'</b></figcaption>'+body+'</figure>';
    const open=s.card===title;
    return '<figure class="ins-card fold"><button type="button" class="ins-head" data-card="'+title+'" aria-expanded="'+open+'"><b>'+title+'</b></button>'+(open?body:"")+'</figure>';
  };
  h+='<div class="ins-charts">';
  h+=card("Cases per day","★ marks a day a 600-case bonus was added",barChart(cw,{values:cal.map(d=>d.tasks),stars:cal.map(d=>d.bonus),labels,fmt:v=>v>=1000?+(v/1000).toFixed(1)+"k":String(Math.round(v)),label:"Cases per day",
    tips:cal.map(d=>long(d.day)+": "+d.tasks+" cases"+(d.bonus?" · ★ "+d.bonus+" bonus":""))}));
  if(active.some(d=>d.worked||d.brk))h+=card("Hours worked and on break","From Time In, Break and Time Out",stackChart(cw,{a:cal.map(d=>d.worked/3600000),b:cal.map(d=>d.brk/3600000),labels,fmt:v=>+v.toFixed(1)+"h",label:"Hours worked and on break per day",
    tips:cal.map(d=>long(d.day)+": worked "+hm(d.worked)+" · break "+hm(d.brk))}),'<div class="ins-key"><span><i class="k1"></i>Worked</span><span><i class="k2"></i>Break</span></div>');
  const speed=cal.map(d=>d.tasks&&d.worked>0?d.worked/d.tasks/1000:null);
  if(speed.some(v=>v!=null))h+=card("Time per case","Seconds per case. Lower is quicker",lineChart(cw,{values:speed,labels,fmt:v=>Math.round(v*10)/10+"s",label:"Average time per case each day",
    tips:cal.map((d,i)=>long(d.day)+": "+(speed[i]==null?"no timed cases":aht(speed[i]*1000)+" per case"))}));
  const wd=WD.map((n,i)=>base.filter(d=>d.tasks&&dateOf(d.day).getDay()===i));
  if(worked.length)h+=card("Average cases by weekday","Days with no cases are left out",barChart(cw,{values:wd.map(l=>Math.round(avg(l,d=>d.tasks))),labels:WD,fmt:v=>String(Math.round(v)),label:"Average cases by weekday",
    tips:wd.map((l,i)=>WD[i]+": "+(l.length?Math.round(avg(l,d=>d.tasks))+" cases on average, "+l.length+(l.length===1?" day":" days"):"no cases"))}));
  const spans=cal.map(d=>{if(!d.firstIn)return null;const a=hourOfDay(d.firstIn,d.day),b=d.lastOut?hourOfDay(d.lastOut,d.day):a;return [a,Math.max(a,b)]});
  if(spans.some(Boolean))h+=card("Start and finish times","Each bar runs from first Time In to last Time Out",shiftChart(cw,{spans,labels,label:"Start and finish time each day",
    tips:cal.map((d,i)=>long(d.day)+": "+(spans[i]?"in "+clock(spans[i][0])+(d.lastOut?" · out "+clock(spans[i][1]):" · no time out"):"no time in"))}));
  if(data.hours&&data.hours.some(v=>v>0)){
    const used=data.hours.map((v,i)=>v>0?i:-1).filter(i=>i>=0),a=used[0],b=used[used.length-1],hr=data.hours.slice(a,b+1);
    h+=card("Cases by hour of day",esc(data.hoursNote||"When cases were counted"),barChart(cw,{values:hr.map(v=>Math.max(0,v)),labels:hr.map((v,i)=>clock(a+i).replace(" ","")),fmt:v=>v>=1000?+(v/1000).toFixed(1)+"k":String(Math.round(v)),label:"Cases by hour of day",
      tips:hr.map((v,i)=>clock(a+i)+" to "+clock(a+i+1)+": "+Math.max(0,v)+" cases")}));
  }else if(data.hoursNote)h+='<div class="ins-note">'+esc(data.hoursNote)+'</div>';
  h+='</div><details class="ins-table"'+(s.open?" open":"")+'><summary>See the numbers as a table</summary><div><table><thead><tr><th>Date</th><th>Cases</th><th>Bonus</th><th>Worked</th><th>Break</th><th>Per case</th></tr></thead><tbody>'+
    active.slice().reverse().map(d=>'<tr><td>'+esc(long(d.day))+'</td><td>'+d.tasks+'</td><td>'+(d.bonus?"★ "+d.bonus:"–")+'</td><td>'+(d.worked?hm(d.worked):"–")+'</td><td>'+(d.brk?hm(d.brk):"–")+'</td><td>'+(d.tasks&&d.worked>0?aht(d.worked/d.tasks):"–")+'</td></tr>').join("")+'</tbody></table></div></details>';
  box.innerHTML=h;
}
window.BellInsights={render};
})();
