'use strict';

// File active distincte des incidents conservés pour contrôle manuel.
// Ne jamais remettre en concurrence une opération en cours ni rejouer une
// opération interrompue dont les effets Telegram ne sont pas connus.
const QUEUE_POLICY_VERSION = 'persistent-recovery-v2';
const STALE_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 4;
function stamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value !== '' && value != null && Number.isFinite(Number(value))) return Number(value);
  const parsed = Date.parse(value || '');
  return Number.isFinite(parsed) ? parsed : 0;
}
function jobProgressAt(job) {
  return Math.max(stamp(job?.createdAt), stamp(job?.updatedAt), stamp(job?.startedAt));
}
function validJob(job) {
  return Boolean(job && typeof job.id === 'string' && job.id && Array.isArray(job.messages) && job.messages.length &&
    job.messages.every(message => message && Number.isFinite(Number(message.message_id)) && Number(message.message_id) > 0));
}
function reviewReason(job) {
  if (!validJob(job)) return 'Tâche incomplète ou illisible';
  if (job.status === 'failed' || job.stage === 'manual_review' || Number(job.attempts) >= MAX_ATTEMPTS) return 'Échec définitif : limite de tentatives ou erreur non réessayable';
  if (job.status === 'processing' || ['processing','moderating_and_deduplicating'].includes(job.stage)) return 'Traitement interrompu : résultat incertain, aucun renvoi automatique';
  if (!['queued','retry_wait'].includes(job.status || 'queued')) return 'État non reconnu : contrôle nécessaire';
  return null;
}
function archivedJobId(data, id) {
  return Boolean(id && (data.pendingJobReviews || []).some(row => row?.job?.id === id));
}
function archivePendingJob(data, job, reason, now = Date.now()) {
  if (!(data.pendingJobs || []).includes(job)) return false;
  const archived = { archivedAt: new Date(now).toISOString(), reason, job: JSON.parse(JSON.stringify(job)) };
  if (!Array.isArray(data.pendingJobReviews)) data.pendingJobReviews = [];
  data.pendingJobReviews.push(archived);
  data.pendingJobs = data.pendingJobs.filter(item => item !== job);
  return true;
}
function reconcilePendingJobs(data, { activeIds = new Set(), canRun = () => true, now = Date.now() } = {}) {
  const archived = [], ready = [];
  for (const job of [...(data.pendingJobs || [])]) {
    // activeIds contient aussi les tâches réellement placées dans la chaîne.
    if (activeIds.has(job?.id)) continue;
    const reason = archivedJobId(data, job?.id) ? 'Tâche déjà archivée ; aucun renvoi' : reviewReason(job);
    if (reason) {
      if (archivePendingJob(data, job, reason, now)) archived.push({ id: job?.id || null, reason });
      continue;
    }
    if (canRun(job) && (job.status !== 'retry_wait' || stamp(job.nextRetryAt) <= now)) ready.push(job);
  }
  return { archived, ready };
}
function queueMetrics(data, { activeIds = new Set(), canRun = () => true, now = Date.now() } = {}) {
  const jobs = Array.isArray(data.pendingJobs) ? data.pendingJobs : [];
  const review = [], runnable = [], paused = [];
  for (const job of jobs) {
    // Une opération en cours peut être active même si le canal a été mis
    // en pause entre-temps. Ne pas masquer cette opération dans le diagnostic.
    const active = activeIds.has(job?.id) && job?.status === 'processing';
    if (!active && !activeIds.has(job?.id) && reviewReason(job)) review.push(job);
    else if (!active && !canRun(job)) paused.push(job);
    else runnable.push(job);
  }
  const oldest = runnable.reduce((age, job) => Math.max(age, now - (jobProgressAt(job) || now)), 0);
  const archived = Array.isArray(data.pendingJobReviews) ? data.pendingJobReviews.length : 0;
  return { active: runnable.length, paused: paused.length, review: review.length, archived, oldestAgeSeconds: Math.floor(oldest / 1000), stale: oldest >= STALE_MS };
}

// Annulation explicite du lot de quatre tâches en pause observé le
// 23/12/2026 à 13:30:43 UTC. Conserve les tâches plus récentes et les réglages.
const PAUSED_DISMISS_CUTOFF = Date.parse('2026-12-23T13:30:43.595Z');
function dismissRequestedPausedJobs(data, { activeIds = new Set(), canRun = () => true, now = Date.now() } = {}) {
  if (data.pausedQueueDismissal20261223) return { status: 'already-handled', count: 0 };
  const jobs = Array.isArray(data.pendingJobs) ? data.pendingJobs : [];
  const selected = jobs.filter(job => stamp(job?.createdAt) > 0 && stamp(job.createdAt) <= PAUSED_DISMISS_CUTOFF);
  const eligible = selected.length === 4 && new Set(selected.map(job => job.id)).size === 4 &&
    selected.every(job => validJob(job) && !activeIds.has(job.id) && !reviewReason(job) && !canRun(job));
  const result = { status: eligible ? 'archived' : 'skipped', count: eligible ? selected.length : 0, at: new Date(now).toISOString() };
  if (eligible) {
    for (const job of selected) archivePendingJob(data, job, 'Annulation demandée par l’administrateur : tâche ancienne en pause, aucun renvoi', now);
  }
  data.pausedQueueDismissal20261223 = result;
  return result;
}

module.exports = { dismissRequestedPausedJobs, QUEUE_POLICY_VERSION, MAX_ATTEMPTS, archivePendingJob, archivedJobId, reconcilePendingJobs, queueMetrics };
