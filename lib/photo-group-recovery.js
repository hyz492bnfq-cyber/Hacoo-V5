'use strict';

const SEND_STATES = new Set(['collecting', 'ready', 'sending', 'uncertain', 'sent', 'cleanup_failed']);

function photoGroupRecoveryAction(sendState) {
  const state = sendState === undefined || sendState === null ? 'collecting' : String(sendState);
  if (!SEND_STATES.has(state)) return 'manual_review';
  if (state === 'sending' || state === 'uncertain') return 'manual_review';
  if (state === 'sent' || state === 'cleanup_failed') return 'cleanup_only';
  return 'resume_send';
}

// Seules les réponses d'erreur explicites de la Bot API (grammY) sont
// certaines. Un statut HTTP seul, une exception réseau ou un 5xx ne suffit pas.
function telegramRejectionCode(error) {
  if (!Number.isInteger(error?.error_code) || typeof error?.description !== 'string' || !error.description.trim()) return null;
  return [400, 401, 403, 404, 429].includes(error.error_code) ? error.error_code : null;
}

function isTelegramRateLimitRejection(error) {
  return telegramRejectionCode(error) === 429;
}

function photoGroupSendErrorState(error) {
  return telegramRejectionCode(error) === null ? 'uncertain' : 'ready';
}

function photoGroupNeedsReview(record, activeIds = new Set()) {
  if (!record?.anchor || !['sending', 'uncertain'].includes(record.sendState)) return false;
  const id = Number(record.sourceAnchorId || record.anchor.message_id);
  return Number.isFinite(id) && !activeIds.has(id);
}

module.exports = { photoGroupRecoveryAction, photoGroupSendErrorState, photoGroupNeedsReview, isTelegramRateLimitRejection };
