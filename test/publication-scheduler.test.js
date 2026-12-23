'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { createSchedule, listSchedules, listScheduleReviews, cancelSchedule, recoverSendingSchedules, processDueSchedules } = require('../lib/publication-scheduler');
test('requires future time, stores schedule, cancels only unsent work', () => {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'hacoo-sched-'));
 const row=createSchedule(root,{text:'Publication planifiée sans doublon',scheduledAt:new Date(Date.now()+3600000).toISOString(),targetChannel:'-1001'});
 assert.equal(listSchedules(root).length,1); assert.equal(cancelSchedule(root,row.id).ok,true); assert.equal(listSchedules(root)[0].status,'cancelled');
 fs.rmSync(root,{recursive:true,force:true});
});
test('recovers sending state to uncertain, not queued', () => {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'hacoo-sched-')); const dir=path.join(root,'workspace'); fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'scheduled-publications.json'),JSON.stringify([{id:'x',status:'sending',text:'x'}]));
 assert.equal(recoverSendingSchedules(root),1); assert.equal(listSchedules(root)[0].status,'uncertain'); fs.rmSync(root,{recursive:true,force:true});
});

test('sends due publications one at a time so the dispatcher can apply a safe short interval', async () => {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'hacoo-sched-due-'));
 const dir=path.join(root,'workspace'); fs.mkdirSync(dir,{recursive:true});
 const rows=[
  {id:'due-1',status:'scheduled',scheduledAt:new Date(Date.now()-1000).toISOString(),text:'Première publication',contentHash:'hash-due-1',targetChannel:'-1001',attempts:0,sentMessageIds:[]},
  {id:'due-2',status:'scheduled',scheduledAt:new Date(Date.now()-500).toISOString(),text:'Deuxième publication',contentHash:'hash-due-2',targetChannel:'-1001',attempts:0,sentMessageIds:[]}
 ];
 fs.writeFileSync(path.join(dir,'scheduled-publications.json'),JSON.stringify(rows));
 const calls=[]; const bot={api:{sendMessage:async(channel,text,options)=>{calls.push({channel,text,options});return{message_id:42};}}};
 const data={publishedHashes:[]};
 const result=await processDueSchedules({rootDir:root,bot,data,allowedChannels:['-1001']});
 const saved=JSON.parse(fs.readFileSync(path.join(dir,'scheduled-publications.json'),'utf8'));
 assert.equal(result.changed,true); assert.equal(calls.length,1); assert.equal(calls[0].channel,'-1001'); assert.equal(saved[0].status,'sent'); assert.deepEqual(saved[0].sentMessageIds,[42]); assert.equal(saved[1].status,'scheduled');
 const second=await processDueSchedules({rootDir:root,bot,data,allowedChannels:['-1001']});
 const finalRows=JSON.parse(fs.readFileSync(path.join(dir,'scheduled-publications.json'),'utf8'));
 assert.equal(second.changed,true); assert.equal(calls.length,2); assert.equal(finalRows[1].status,'sent');
 fs.rmSync(root,{recursive:true,force:true});
});

test('review includes old blocked and uncertain records without dispatching them', async (t) => {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'hacoo-sched-review-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'workspace'); fs.mkdirSync(dir,{recursive:true});
 const scheduledAt=new Date(Date.now()-1000).toISOString();
 const incident=(id,status)=>({id,status,scheduledAt,text:'Preview',lastError:'motif',targetChannel:'-1001',media:[{fileId:'private'}]});
 const rows=[incident('b','blocked'),incident('u','uncertain'),...Array.from({length:100},(_,i)=>({id:'s'+i,status:'sent'}))];
 const file=path.join(dir,'scheduled-publications.json'); const original=JSON.stringify(rows);
 fs.writeFileSync(file,original);
 assert.equal(listSchedules(root).length,100);
 assert.deepEqual(listScheduleReviews(root),[
  {id:'u',status:'uncertain',scheduledAt,preview:'Preview',lastError:'motif'},
  {id:'b',status:'blocked',scheduledAt,preview:'Preview',lastError:'motif'}
 ]);
 let attempts=0;
 const options={rootDir:root,bot:{api:{sendMessage:async()=>{attempts++;throw new Error('unexpected send');}}},data:{},allowedChannels:['-1001']};
 for(let i=0;i<2;i++) assert.deepEqual(await processDueSchedules(options),{changed:false});
 assert.equal(attempts,0);
 assert.equal(fs.readFileSync(file,'utf8'),original);
});


const { dismissRequestedScheduleReviews } = require('../lib/publication-scheduler');
function cleanupFixture(t, extra = [], count = 35) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hacoo-cleanup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'workspace'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'scheduled-publications.json');
  const review = Array.from({ length: count }, (_, i) => ({
    id: 'review-' + i, status: i % 2 ? 'blocked' : 'uncertain',
    createdAt: '2026-12-22T12:00:00Z', scheduledAt: '2026-12-22T13:00:00Z',
    text: 'Original ' + i, sentMessageIds: i % 2 ? [] : [7], lastError: 'motif'
  }));
  const rows = [...review, ...extra];
  fs.writeFileSync(file, JSON.stringify(rows));
  return { root, file, rows, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}
test('annule exactement les 35 anciennes vérifications et conserve les données et le reste de la file', t => {
  const extra = ['scheduled', 'sending', 'sent', 'cancelled'].map(status => ({ id: status, status, text: status }));
  const f = cleanupFixture(t, extra);
  assert.equal(dismissRequestedScheduleReviews(f.root).status, 'cancelled');
  assert.equal(listScheduleReviews(f.root).length, 0);
  const after = f.read();
  for (let i = 0; i < 35; i++) {
    assert.equal(after[i].status, 'cancelled');
    assert.equal(after[i].previousReviewStatus, f.rows[i].status);
    assert.equal(after[i].text, f.rows[i].text);
    assert.deepEqual(after[i].sentMessageIds, f.rows[i].sentMessageIds);
    assert.equal(after[i].lastError, f.rows[i].lastError);
  }
  assert.deepEqual(after.slice(35), extra);
  fs.writeFileSync(f.file, JSON.stringify(f.rows));
  assert.equal(dismissRequestedScheduleReviews(f.root).status, 'already-handled');
  assert.deepEqual(f.read(), f.rows);
});
test('ne modifie rien si le nombre de vérifications a changé', t => {
  const f = cleanupFixture(t, [], 34);
  assert.equal(dismissRequestedScheduleReviews(f.root).status, 'skipped');
  assert.deepEqual(f.read(), f.rows);
  assert.equal(dismissRequestedScheduleReviews(f.root).status, 'already-handled');
});
test('ne modifie rien si un des 35 dossiers est postérieur à la demande', t => {
  const f = cleanupFixture(t, [{ id: 'new', status: 'uncertain', createdAt: '2026-12-24T00:00:00Z' }], 34);
  assert.equal(dismissRequestedScheduleReviews(f.root).status, 'skipped');
  assert.deepEqual(f.read(), f.rows);
});
