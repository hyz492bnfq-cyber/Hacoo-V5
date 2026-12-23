'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareRequestedQueueRecovery, archiveRequestedRetryFailure, KEY } = require('../lib/requested-queue-recovery');
function job(id, status, stage = status, createdAt = Date.parse('2026-12-23T04:00:00Z')) {
  return { id, status, stage, createdAt, messages: [{message_id: 1, text: id}], attempts: status === 'failed' ? 4 : 0 };
}
test('archive les tâches anciennes non sûres et relance uniquement les tâches à reprendre', () => {
  const data = { pendingJobs: [job('a','failed','manual_review'), job('b','processing'), job('c','queued'), job('d','retry_wait'), job('new','queued','queued',Date.parse('2026-12-24T00:00:00Z'))] };
  assert.deepEqual(prepareRequestedQueueRecovery(data), {status:'prepared', retry:2, archived:2});
  assert.deepEqual(data.pendingJobs.map(j=>j.id), ['c','d','new']);
  assert.deepEqual(data[KEY].archived.map(x=>x.job.id), ['a','b']);
  assert.equal(data[KEY].archived[0].job.messages[0].text,'a');
  assert.equal(prepareRequestedQueueRecovery(data).status,'already-handled');
});
test('archive uniquement une reprise ciblée qui échoue de nouveau', () => {
  const data={pendingJobs:[job('a','queued'),job('b','queued'),job('c','queued'),job('d','queued')]};
  prepareRequestedQueueRecovery(data);
  assert.equal(archiveRequestedRetryFailure(data,'a'),false);
  data.pendingJobs[0].status='failed'; data.pendingJobs[0].stage='manual_review';
  assert.equal(archiveRequestedRetryFailure(data,'a'),true);
  assert.deepEqual(data.pendingJobs.map(j=>j.id),['b','c','d']);
  assert.equal(data[KEY].archived[0].job.status,'failed');
});
test('ignore le lot si le nombre ne correspond pas et ne recommence jamais', () => {
  const data={pendingJobs:[job('a','failed')]};
  assert.equal(prepareRequestedQueueRecovery(data).status,'skipped');
  assert.equal(data.pendingJobs.length,1);
  data.pendingJobs.push(job('b','failed'),job('c','failed'),job('d','failed'));
  assert.equal(prepareRequestedQueueRecovery(data).status,'already-handled');
  assert.equal(data.pendingJobs.length,4);
});
