'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../dashboard.html'), 'utf8');
function section(start, end) {
 const from = html.indexOf(start), to = html.indexOf(end, from);
 assert.ok(from >= 0 && to > from);
 return html.slice(from, to);
}
test('review opens the full read-only list and keeps ordinary upcoming entries separate', () => {
 const S = {state:{}, schedulesStale:false, scheduleReviewComplete:true,
  schedules:Array.from({length:6}, (_, i) => ({id:'future'+i,status:'scheduled',preview:'à venir',scheduledAt:i+1})),
  scheduleReviews:Array.from({length:33}, (_, i) => ({
    id:'issue'+i, status:i<18?'blocked':'uncertain',preview:'Incident '+i,scheduledAt:i+100,lastError:i===0?'<img onerror=alert(1)>':'motif'
  }))};
 const elements = new Map();
 const $ = id => { if (!elements.has(id)) elements.set(id,{innerHTML:'',hidden:false,classList:{add(){}}}); return elements.get(id); };
 const ctx = {S,$, nf:String,ts:Number,fdate:String,ic:()=>'',tgOk:()=>true, rt:()=>({geminiConfigured:true}),autoInfo:()=>({}),
   esc:s=>String(s).replaceAll('<','&lt;').replaceAll('>','&gt;'),clip:(s,n)=>s.slice(0,n),histItem(){},
   SCHED_FR:{blocked:['Bloquée','bad'],uncertain:['Incertaine','bad'],scheduled:['Programmée','']},
 };
 vm.runInNewContext(section('function isScheduleReview(', 'function renderHero(')+section('function schedItem(', 'function renderAll(')+
  '\nthis.alerts=buildAlerts();renderHomeLists();',ctx);
 assert.equal(ctx.alerts.length,1);
 assert.match(ctx.alerts[0].t,/33 publications?/);
 assert.match(ctx.alerts[0].p,/18 bloquée.*15 envoi/);
 assert.equal(ctx.alerts[0].acts[0].k,'goSched');
 const review=$('#homeScheduleReviewList').innerHTML;
 assert.equal((review.match(/class="item"/g)||[]).length,33);
 assert.doesNotMatch(review,/data-cancel-sched|<img/);
 assert.match(review,/&lt;img/);
 assert.equal(($('#homeSchedules').innerHTML.match(/class="item"/g)||[]).length,4);
 assert.match(html,/k==='goSched'\)\{const t=\$\('#homeScheduleReviews'\)/);
 S.schedulesStale=true;
 vm.runInNewContext(section('function isScheduleReview(', 'function renderHero(')+'\nthis.alerts=buildAlerts();',ctx);
 assert.match(ctx.alerts[0].t,/non actualisée/);
 assert.match(ctx.alerts[1].t,/33 publications?/);
});
