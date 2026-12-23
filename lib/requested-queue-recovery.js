'use strict';

// Demande ponctuelle : quatre tâches déjà en attente le 23/12/2026.
// Ne jamais reprogrammer des publications/album à l'état d'envoi incertain.
const KEY = 'pendingQueueRecovery20261223';
const CUTOFF = Date.parse('2026-12-23T13:02:29Z');
function timestamp(value) {
  return typeof value === 'number' ? value : Date.parse(value || '');
}
function prepareRequestedQueueRecovery(data, now = Date.now()) {
  if (data[KEY]) return { status: 'already-handled', retry: 0, archived: 0 };
  const jobs = Array.isArray(data.pendingJobs) ? data.pendingJobs : [];
  const selected = jobs.filter(job => Number.isFinite(timestamp(job?.createdAt)) && timestamp(job.createdAt) <= CUTOFF);
  const oldEnough = selected.some(job => CUTOFF - timestamp(job.createdAt) >= 15 * 60 * 1000);
  const eligible = selected.length === 4 && oldEnough &&
    new Set(selected.map(job => job.id)).size === 4 &&
    selected.every(job => typeof job.id === 'string' && job.id.length);
  const record = { at: new Date(now).toISOString(), status: eligible ? 'prepared' : 'skipped', retryIds: [], archived: [] };
  if (!eligible) {
    data[KEY] = record;
    return { status: 'skipped', retry: 0, archived: 0 };
  }
  const archiveIds = new Set();
  for (const job of selected) {
    // Une tâche déjà échouée après ses tentatives, interrompue en cours
    // d'action ou invalide est retirée de la file, mais son contenu est gardé.
    const safeToRetry = ['queued', 'retry_wait'].includes(job.status) &&
      !['manual_review', 'processing', 'moderating_and_deduplicating'].includes(job.stage) &&
      Number(job.attempts || 0) < 4 &&
      Array.isArray(job.messages) && job.messages.length > 0;
    if (safeToRetry) record.retryIds.push(job.id);
    else {
      archiveIds.add(job.id);
      record.archived.push({ job: JSON.parse(JSON.stringify(job)), reason: 'Tâche ancienne bloquée ou état non sûr à relancer', archivedAt: record.at });
    }
  }
  data.pendingJobs = jobs.filter(job => !archiveIds.has(job.id));
  data[KEY] = record;
  return { status: 'prepared', retry: record.retryIds.length, archived: record.archived.length };
}

function archiveRequestedRetryFailure(data, id, now = Date.now()) {
  const record = data[KEY];
  if (!record || !Array.isArray(record.retryIds) || !Array.isArray(record.archived) || !record.retryIds.includes(id)) return false;
  const job = data.pendingJobs.find(item => item.id === id);
  if (!job || job.status !== 'failed' || job.stage !== 'manual_review') return false;
  record.archived.push({ job: JSON.parse(JSON.stringify(job)), reason: 'Dernière tentative de reprise échouée', archivedAt: new Date(now).toISOString() });
  record.retryIds = record.retryIds.filter(value => value !== id);
  data.pendingJobs = data.pendingJobs.filter(item => item.id !== id);
  return true;
}
module.exports = { prepareRequestedQueueRecovery, archiveRequestedRetryFailure, KEY };
