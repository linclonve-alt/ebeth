// Admin dashboard. Reads every workers/{uid} document (Firestore rules decide who may).
// Bonuses live in their own collection, bonuses/{id} = { uid, name, amount (PHP), note, date },
// so a worker can never edit their own bonus through their timesheet.
let workers=[], bonuses=[];
const fail=e=>$('adminMsg').textContent=e.message, ok=t=>$('adminMsg').textContent=t||'';
const btn=(text,fn,danger)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;if(danger)b.classList.add('danger');return b};
const actions=(tr,...btns)=>{const c=tr.insertCell();c.className='act';c.append(...btns)};

async function deleteWorker(w){
  if(!confirm(`Delete ALL data for ${w.name}?\n\nThis removes every daily record, earning and bonus for this worker. It cannot be undone.`)) return;
  try{
    const batch=db.batch();
    batch.delete(db.collection('workers').doc(w.id));
    bonuses.filter(b=>b.uid===w.id).forEach(b=>batch.delete(db.collection('bonuses').doc(b.id)));
    await batch.commit(); ok(`Deleted ${w.name}.`);
  }catch(e){fail(e)}
}
function clearEarnings(w){
  if(!confirm(`Delete all daily records and earnings for ${w.name}? Bonuses and the worker are kept.`)) return;
  db.collection('workers').doc(w.id).update({days:firebase.firestore.FieldValue.delete()}).then(()=>ok(`Cleared earnings for ${w.name}.`)).catch(fail);
}
function deleteDay(w,date){
  if(!confirm(`Delete ${w.name}'s record for ${nice(date)}?`)) return;
  db.collection('workers').doc(w.id).update({['days.'+date]:firebase.firestore.FieldValue.delete()}).then(()=>ok('Record deleted.')).catch(fail);
}
function deleteBonus(b){
  if(!confirm(`Delete the ${money(b.amount,'₱')} bonus for ${b.name}?`)) return;
  db.collection('bonuses').doc(b.id).delete().then(()=>ok('Bonus deleted.')).catch(fail);
}

function render(){
  $('sum').textContent=''; $('rows').textContent=''; $('bonusRows').textContent='';
  const all=[]; let total=0, tCases=0, tTime=0, tBonus=0;
  for(const w of workers){
    let cases=0,time=0,earn=0;
    const days=Object.entries(w.days||{});
    for(const [date,d] of days){cases+=d.cases;time+=worked(d);earn+=usd(d.cases);all.push({...d,date,w})}
    all.push({date:TRAINING.date,w,training:true});
    const bonus=bonuses.filter(b=>b.uid===w.id).reduce((t,b)=>t+b.amount,0);
    const php=earn*rate+TRAINING.php+bonus; total+=php; tCases+=cases; tTime+=time; tBonus+=bonus;
    const tr=add($('sum'),[w.name,days.length,cases.toLocaleString(),hm(time),money(earn,'$'),money(TRAINING.php,'₱'),money(bonus,'₱'),money(php,'₱')]);
    actions(tr,btn('Clear earnings',()=>clearEarnings(w),true),btn('Delete worker',()=>deleteWorker(w),true));
  }
  add($('sum'),['All workers','','','','','',money(tBonus,'₱'),money(total,'₱'),'']).className='total';
  for(const d of all.sort((a,b)=>b.date.localeCompare(a.date))){
    const tr=add($('rows'),d.training?[nice(d.date),d.w.name,'Training pay','','','','','',money(TRAINING.php,'₱'),'']
      :[nice(d.date),d.w.name,d.in,d.breaks||'None',d.out,hm(worked(d)),d.cases,money(usd(d.cases),'$'),money(usd(d.cases)*rate,'₱')]);
    if(d.training) tr.className='training'; else actions(tr,btn('Delete',()=>deleteDay(d.w,d.date),true));
  }
  if(!bonuses.length) add($('bonusRows'),['No bonuses yet.']).className='training';
  for(const b of [...bonuses].sort((x,y)=>y.date.localeCompare(x.date))){
    const tr=add($('bonusRows'),[nice(b.date),b.name,b.note||'—',money(b.amount,'₱'),'']);
    tr.deleteCell(4); actions(tr,btn('Delete',()=>deleteBonus(b),true));
  }
  // summary tiles (display only)
  $('sWorkers').textContent=workers.length;
  $('sCases').textContent=tCases.toLocaleString();
  $('sHours').textContent=hm(tTime);
  $('sBonus').textContent=money(tBonus,'₱');
  $('sTotal').textContent=money(total,'₱');
  // keep the worker picker in sync without losing the current choice
  const sel=$('bWorker'), cur=sel.value; sel.textContent='';
  for(const w of workers) sel.add(new Option(w.name,w.id));
  if(cur) sel.value=cur;
}

$('bAdd').onclick=()=>{
  const uid=$('bWorker').value, amount=Number($('bAmount').value), date=$('bDate').value, note=$('bNote').value.trim();
  const w=workers.find(x=>x.id===uid);
  if(!w||!date||!(amount>0)){ $('bMsg').className='msg err'; $('bMsg').textContent='Choose a worker, a date and an amount above 0.'; return }
  $('bMsg').className='msg info'; $('bMsg').textContent='Saving…';
  db.collection('bonuses').add({uid,name:w.name,amount:Math.round(amount*100)/100,note,date,created:firebase.firestore.FieldValue.serverTimestamp()})
    .then(()=>{$('bMsg').className='msg ok';$('bMsg').textContent=`Added ${money(amount,'₱')} bonus for ${w.name}.`;$('bAmount').value='';$('bNote').value=''})
    .catch(e=>{$('bMsg').className='msg err';$('bMsg').textContent=e.message});
};
const now=new Date();
$('bDate').value=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);

login();
auth.onAuthStateChanged(user=>{
  if(!user) return;
  $('who').textContent=user.email;
  db.collection('workers').onSnapshot(q=>{
    $('login').hidden=true; $('app').hidden=false;
    workers=q.docs.map(x=>({...x.data(),id:x.id,name:x.data().name||x.id})); render();
  },e=>$('loginMsg').textContent='Not allowed. Log in with the admin email. '+e.message);
  db.collection('bonuses').onSnapshot(q=>{
    bonuses=q.docs.map(x=>({...x.data(),id:x.id})); render();
  },e=>$('adminMsg').textContent='Bonuses unavailable (check Firestore rules): '+e.message);
  $('loginMsg').textContent='';
});
getRate(render); setInterval(()=>getRate(render),600000);
