'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { photoGroupRecoveryAction, photoGroupSendErrorState, photoGroupNeedsReview, isTelegramRateLimitRejection } = require('../lib/photo-group-recovery');

test('un crash avant le début d’un envoi confirmé peut reprendre l’envoi', () => {
  assert.equal(photoGroupRecoveryAction('collecting'), 'resume_send');
  assert.equal(photoGroupRecoveryAction('ready'), 'resume_send');
});

test('un crash pendant un appel Telegram ne déclenche jamais un renvoi automatique', () => {
  assert.equal(photoGroupRecoveryAction('sending'), 'manual_review');
  assert.equal(photoGroupRecoveryAction('uncertain'), 'manual_review');
});

test('un crash après confirmation reprend uniquement le nettoyage des originaux', () => {
  assert.equal(photoGroupRecoveryAction('sent'), 'cleanup_only');
  assert.equal(photoGroupRecoveryAction('cleanup_failed'), 'cleanup_only');
});

test('les anciens journaux sans état gardent leur compatibilité, les états invalides sont bloqués', () => {
  assert.equal(photoGroupRecoveryAction(undefined), 'resume_send');
  assert.equal(photoGroupRecoveryAction(null), 'resume_send');
  assert.equal(photoGroupRecoveryAction(''), 'manual_review');
  assert.equal(photoGroupRecoveryAction('half_sent'), 'manual_review');
  assert.equal(photoGroupRecoveryAction('unknown'), 'manual_review');
});

test('stress: 100 000 journaux simulés ne rejouent aucun envoi incertain ou confirmé', () => {
  const states = ['collecting', 'ready', 'sending', 'uncertain', 'sent', 'cleanup_failed', 'corrupt'];
  for (let index = 0; index < 100000; index++) {
    const state = states[index % states.length];
    const action = photoGroupRecoveryAction(state);
    if (state === 'sending' || state === 'uncertain' || state === 'corrupt') {
      assert.equal(action, 'manual_review', 'state=' + state + ', index=' + index);
    }
    if (state === 'sent' || state === 'cleanup_failed') {
      assert.equal(action, 'cleanup_only', 'state=' + state + ', index=' + index);
    }
  }
});

test('un refus explicite Telegram est réessayable sans republier le morceau refusé', () => {
  for (const error_code of [400, 401, 403, 404, 429]) {
    assert.equal(photoGroupSendErrorState({ error_code, description: 'Refus Telegram' }), 'ready');
  }
  assert.equal(isTelegramRateLimitRejection({ error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 3 } }), true);
});

test('les erreurs ambiguës ne sont jamais réessayées automatiquement', () => {
  for (const error of [
    new Error('ETIMEDOUT'),
    new Error('Too Many Requests'),
    { status: 429 },
    { error_code: 429 },
    { error_code: 500, description: 'Internal Server Error' },
    { response: { status: 503 } }
  ]) {
    assert.equal(photoGroupSendErrorState(error), 'uncertain');
    assert.equal(isTelegramRateLimitRejection(error), false);
  }
});

test('un envoi actif ne peut pas déclencher une alerte ni être résolu manuellement', () => {
  const record = { sourceAnchorId: 123, anchor: { message_id: 123 }, sendState: 'sending' };
  assert.equal(photoGroupNeedsReview(record, new Set([123])), false);
  assert.equal(photoGroupNeedsReview(record, new Set()), true);
  assert.equal(photoGroupNeedsReview({ ...record, sendState: 'uncertain' }, new Set([123])), false);
  assert.equal(photoGroupNeedsReview({ ...record, sendState: 'uncertain' }), true);
  for (const sendState of ['collecting', 'ready', 'sent', 'cleanup_failed']) {
    assert.equal(photoGroupNeedsReview({ ...record, sendState }), false);
  }
});
