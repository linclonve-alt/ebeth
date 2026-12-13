// Timesheet page. Reads and writes workers/{uid} exactly as the original did:
//   { name, days: { 'YYYY-MM-DD': { cases, in, out, breaks } } }
let data={days:{}}, ref, bonuses=[];
const say=(text,kind)=>{const m=$('msg'); m.textContent=text; m.className='msg'+(kind?' '+kind:'')};

function addBreak(a='',b=''){
  const row=document.createElement('div'); row.className='pair';
  for(const [text,v] of [['Break start',a],['Break end',b]]){
    const l=document.createElement('label'), i=document.createElement('input');
    i.type='time'; i.value=v; l.append(text+' ',i); row.append(l);
  }
  const x=document.createElement('button'); x.type='button'; x.textContent='Remove'; x.onclick=()=>row.remove();
  row.append(x); $('breaks').append(row);
}
const readBreaks=()=>[...$('breaks').children].map(r=>[...r.querySelectorAll('input')].map(i=>i.value)).filter(([a,b])=>a||b);
function breakError(d){
  if(d.breaks.some(([a,b])=>!a||!b)) return 'Fill in both times for each break.';
  let last=0;
  for(const [s,e] of d.breaks.map(([a,b])=>[span(d.in,a),span(d.in,a)+span(a,b)]).sort((x,y)=>x[0]-y[0])){
    if(s<last||e>span(d.in,d.out)) return 'Breaks must be inside the shift and not overlap.';
    last=e;
  }
  return '';
}

function preview(){
  const c=Math.max(0,Math.floor(+$('cases').value||0)), n=Math.floor(c/600), total=usd(c);
  $('php').textContent=money(total*rate,'₱');
  $('calc').textContent=`${money(c*0.016,'$')} cases + ${money(n*3.10,'$')} bonus = ${money(total,'$')}`;
  $('next').textContent=`${600-c%600} more cases to the next $3.10 bonus.`;
  $('bonusFill').style.width=(c%600)/6+'%';
}

function render(){
  let cases=0,time=0,earn=0;
  $('rows').textContent='';
  const keys=[...new Set([...Object.keys(data.days),TRAINING.date])].sort().reverse();
  for(const k of keys){
    if(k===TRAINING.date) add($('rows'),[nice(k),'Training pay','','','','','',money(TRAINING.php,'₱'),'']).className='training';
    const d=data.days[k]; if(!d) continue;
    cases+=d.cases; time+=worked(d); earn+=usd(d.cases);
    const tr=add($('rows'),[nice(k),d.in,d.breaks||'None',d.out,hm(worked(d)),d.cases,money(usd(d.cases),'$'),money(usd(d.cases)*rate,'₱')]);
    const cell=tr.insertCell();
    for(const [text,act] of [['Edit',()=>{$('date').value=k;load();scrollTo(0,0)}],['Delete',()=>{if(confirm('Delete '+nice(k)+'?')) ref.update({['days.'+k]:firebase.firestore.FieldValue.delete()}).catch(e=>say(e.message,'err'))}]]){
      const b=document.createElement('button'); b.textContent=text; b.onclick=act; cell.append(b);
    }
  }
  $('tCases').textContent=cases.toLocaleString();
  $('tHours').textContent=hm(time);
  $('tEarn').textContent=`${money(earn,'$')} (${money(earn*rate,'₱')})`;
  $('tTraining').textContent=money(TRAINING.php,'₱');
  $('trainLabel').textContent=`Training pay (${new Date(TRAINING.date+'T00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'})})`;
  const bonus=bonuses.reduce((t,b)=>t+b.amount,0);
  $('tBonus').textContent=money(bonus,'₱');
  $('balance').textContent=money(earn*rate+TRAINING.php+bonus,'₱');
  $('bonusRows').textContent='';
  if(!bonuses.length) add($('bonusRows'),['No bonuses yet.']).className='training';
  for(const b of [...bonuses].sort((x,y)=>y.date.localeCompare(x.date))) add($('bonusRows'),[nice(b.date),b.note||'—',money(b.amount,'₱')]);
}
function load(){
  const d=data.days[$('date').value]||{};
  for(const f of ['cases','in','out']) $(f).value=d[f]??'';
  $('breaks').textContent='';
  (breaksOf(d).length?breaksOf(d):[['','']]).forEach(b=>addBreak(...b));
  say('');
  preview();
}

$('save').onclick=()=>{
  const k=$('date').value, c=Number($('cases').value);
  const d={cases:c,in:$('in').value,out:$('out').value,breaks:readBreaks()};
  let err='';
  if(!k||!$('cases').value||!d.in||!d.out) err='Fill in date, cases, clock in and clock out.';
  else if(!Number.isInteger(c)||c<0) err='Cases must be a whole number.';
  else if(breakError(d)) err=breakError(d);
  else if(worked({...d,breaks:d.breaks.map(b=>b.join('-')).join('; ')})<=0) err='Check the times. No working time is left.';
  if(err){say(err,'err');return}
  d.breaks=d.breaks.map(b=>b.join('-')).join('; ');
  say('Sending… (stays pending while offline, keep this page open)','info');
  ref.set({name:$('name').value.trim()||auth.currentUser.email,days:{[k]:d}},{merge:true})
    .then(()=>say('Saved and sent: '+nice(k),'ok')).catch(e=>say(e.message,'err'));
};
$('cases').oninput=preview;
$('date').onchange=load;
$('addBreak').onclick=()=>addBreak();
const now=new Date();
$('date').value=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
login();
auth.onAuthStateChanged(user=>{
  if(!user) return;
  $('login').hidden=true;
  $('who').textContent=user.email;
  ref=db.collection('workers').doc(user.uid);
  let first=true;
  ref.onSnapshot(snap=>{
    data={days:{},...snap.data()};
    $('app').hidden=false;
    if(first){first=false; $('name').value=data.name||''; load()}
    render();
  },e=>$('loginMsg').textContent=e.message);
  db.collection('bonuses').where('uid','==',user.uid).onSnapshot(q=>{
    bonuses=q.docs.map(x=>x.data()); render();
  },e=>console.warn('Bonuses unavailable:',e.message));
});
getRate(()=>{preview();render()});
setInterval(()=>getRate(()=>{preview();render()}),600000);
