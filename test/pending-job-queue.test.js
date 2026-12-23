'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcilePendingJobs, queueMetrics, archivePendingJob, archivedJobId } = require('../lib/pending-job-queue');
const now = Date.parse('2026-12-23T13:22:00Z');
const old = now - 538*60000;
const job=(id,status,stage=status,extra={})=>({id,status,stage,createdAt:old,updatedAt:old,messages:[{message_id:1,text:id}],...extra});
test('les quatre tâches terminales ne bloquent plus la file, sans perdre les originaux',()=> {
  const archived = [job('f','failed','manual_review'),job('a','queued','queued',{attempts:4}),job('p','processing','moderating_and_deduplicating'),job('x','unknown')];
  const data={pendingJobs:[...archived,job('new','queued','queued',{createdAt:now,updatedAt:now})]};
  const result=reconcilePendingJobs(data,{now});
  assert.equal(result.archived.length,4); assert.deepEqual(result.ready.map(x=>x.id),['new']);
  assert.deepEqual(data.pendingJobReviews.map(x=>x.job),archived);
  assert.deepEqual(data.pendingJobs.map(x=>x.id),['new']);
  assert.equal(queueMetrics(data,{now}).stale,false);
  assert.equal(queueMetrics(data,{now}).archived,4);
  assert.equal(archivedJobId(data,'p'),true);
});
test('les tâches réellement en cours ne sont jamais dupliquées ni archivées par le watchdog',()=>{
  const data={pendingJobs:[job('active','processing'),job('queued','queued')]};
  const activeIds=new Set(['active','queued']);
  const result=reconcilePendingJobs(data,{activeIds,now});
  assert.equal(result.ready.length,0); assert.equal(result.archived.length,0);
  assert.equal(queueMetrics(data,{activeIds,now}).stale,true);
});
test('respecte la pause et la date de nouvelle tentative',()=>{
  const data={pendingJobs:[job('paused','queued','paused'),job('later','retry_wait','retry_wait',{nextRetryAt:now+1000,updatedAt:now})]};
  const canRun=j=>j.id!=='paused';
  assert.equal(reconcilePendingJobs(data,{canRun,now}).ready.length,0);
  assert.equal(queueMetrics(data,{canRun,now}).paused,1);
  assert.equal(queueMetrics(data,{canRun,now}).stale,false);
  assert.deepEqual(reconcilePendingJobs(data,{canRun,now:now+1000}).ready.map(x=>x.id),['later']);
});
test('archives persistantes et échec final ne relancent rien à la prochaine réconciliation',()=>{
  const data={pendingJobs:[job('last','failed','manual_review')]};
  assert.equal(archivePendingJob(data,data.pendingJobs[0],'échec',now),true);
  data.pendingJobs.push(job('last','queued'));
  assert.equal(reconcilePendingJobs(data,{now}).ready.length,0);
  assert.equal(data.pendingJobs.length,0);
  assert.equal(data.pendingJobReviews.length,2);
});
test('un échec ancien ne masque pas un vrai blocage actif',()=>{
  const data={pendingJobs:[job('failed','failed'),job('hung','processing')]};
  const activeIds=new Set(['hung']);
  reconcilePendingJobs(data,{activeIds,now});
  assert.equal(queueMetrics(data,{activeIds,now}).active,1);
  assert.equal(queueMetrics(data,{activeIds,now}).stale,true);
});


const { dismissRequestedPausedJobs } = require('../lib/pending-job-queue');
test('archive seulement les quatre anciennes tâches en pause demandées par l’administrateur',()=>{
  const oldJobs=Array.from({length:4},(_,i)=>job('paused'+i,'queued','paused'));
  const newer=job('newer','queued','paused',{createdAt:Date.parse('2026-12-23T13:31:00Z')});
  const data={pendingJobs:[...oldJobs,newer],botPaused:true};
  assert.equal(dismissRequestedPausedJobs(data,{canRun:()=>false,now}).status,'archived');
  assert.deepEqual(data.pendingJobs,[newer]);
  assert.deepEqual(data.pendingJobReviews.map(x=>x.job),oldJobs);
  assert.equal(data.botPaused,true);
  assert.equal(dismissRequestedPausedJobs(data,{canRun:()=>false,now}).status,'already-handled');
});
test('ne retire aucune tâche lorsque le lot a changé ou un traitement est actif',()=>{
  for (const config of [{count:3,activeIds:new Set()},{count:4,activeIds:new Set(['p0'])}]) {
    const data={pendingJobs:Array.from({length:config.count},(_,i)=>job('p'+i,'queued','paused'))};
    assert.equal(dismissRequestedPausedJobs(data,{canRun:()=>false,activeIds:config.activeIds,now}).status,'skipped');
    assert.equal(data.pendingJobs.length,config.count);
  }
});
