// Shared code for the timesheet and admin pages.
// Firebase project, auth, Firestore access, pay formulas and the exchange-rate lookup
// are unchanged from the original timesheet.

// Firebase settings for project timesheet-77d76
const firebaseConfig = {
  apiKey: "AIzaSyC_S9IaCtn4MoJ1MP7hicdI1IyBz9eIq-8",
  authDomain: "timesheet-77d76.firebaseapp.com",
  projectId: "timesheet-77d76",
  storageBucket: "timesheet-77d76.firebasestorage.app",
  messagingSenderId: "119447021183",
  appId: "1:119447021183:web:3731446ee9fc41b444814a"
};

firebase.initializeApp(firebaseConfig);
const auth=firebase.auth(), db=firebase.firestore();
const $=id=>document.getElementById(id);
const TRAINING={date:'2026-12-09',php:500};
let rate=64.14;
const usd=c=>c*0.016+Math.floor(c/600)*3.10;
const money=(n,s)=>s+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const mins=t=>{const [h,m]=t.split(':').map(Number);return h*60+m};
const span=(a,b)=>(mins(b)-mins(a)+1440)%1440;
const breaksOf=d=>d.breaks?d.breaks.split('; ').map(x=>x.split('-')):[];
const worked=d=>span(d.in,d.out)-breaksOf(d).reduce((t,[a,b])=>t+span(a,b),0);
const hm=m=>Math.floor(m/60)+'h '+(m%60)+'m';
const nice=k=>new Date(k+'T00:00').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric'});
const add=(body,values)=>{const tr=body.insertRow();values.forEach(v=>tr.insertCell().textContent=v);return tr};

async function getRate(done){
  try{
    const j=await (await fetch('https://api.coinbase.com/v2/exchange-rates?currency=USD')).json();
    const v=+j.data.rates.PHP; if(!(v>0)) throw 0;
    rate=v; $('rateText').textContent=`$1 = ₱${v.toFixed(2)}, checked ${new Date().toLocaleTimeString()}`; done();
  }catch(e){$('rateText').textContent=`Live rate unavailable. Using $1 = ₱${rate.toFixed(2)}.`}
}
function login(){
  $('loginBtn').onclick=()=>auth.signInWithEmailAndPassword($('email').value.trim(),$('pass').value)
    .then(()=>$('loginMsg').textContent='').catch(e=>$('loginMsg').textContent=e.message);
  $('logout').onclick=()=>auth.signOut().then(()=>location.reload());
  // UI only: Enter in either field logs in
  for(const id of ['email','pass']) $(id).addEventListener('keydown',e=>{if(e.key==='Enter') $('loginBtn').click()});
}
