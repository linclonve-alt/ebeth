/* The $3.10 bonus rule, shared by the bell counter and its admin page.
   Before CARRY_FROM: one bonus for every 600 tasks within a single day.
   From CARRY_FROM on: tasks add up across days, and every 600th task pays one bonus
   on the day it is reached. Nothing resets at midnight. */
(()=>{
const CARRY_FROM="2026-12-13",EVERY=600;
/* tasks already counted towards the rule before this day started (0 before CARRY_FROM) */
const carried=(tasks,day)=>Object.keys(tasks).reduce((t,d)=>d>=CARRY_FROM&&d<day?t+(tasks[d]|0):t,0);
/* bonuses reached on a day with n tasks, after `before` carried tasks */
const reached=(day,before,n)=>{const b=day>=CARRY_FROM?before:0;return Math.floor((b+n)/EVERY)-Math.floor(b/EVERY)};
/* {day: tasks} -> {day: bonuses reached that day} */
function byDay(tasks){
  const out={};let run=0;
  Object.keys(tasks).sort().forEach(d=>{const n=tasks[d]|0;out[d]=reached(d,run,n);if(d>=CARRY_FROM)run+=n});
  return out;
}
/* how far into the next 600 a worker is at the end of this day */
const progress=(tasks,day)=>((day>=CARRY_FROM?carried(tasks,day):0)+(tasks[day]|0))%EVERY;
window.BellBonus={CARRY_FROM,EVERY,carried,reached,byDay,progress};
})();
