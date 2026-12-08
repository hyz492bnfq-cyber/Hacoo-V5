'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { clearUnsentChannelSyncItems } = require('../lib/channel-sync-queue-cleanup');

test('nettoie les publications en attente et en échec sans toucher aux autres états', () => {
  const queue = [
    { id: 'pending', destinationChatId: '-1001', status: 'pending' },
    { id: 'failed', destinationChatId: '-1001', status: 'failed' },
    { id: 'sent', destinationChatId: '-1001', status: 'sent' },
    { id: 'uncertain', destinationChatId: '-1001', status: 'uncertain' },
    { id: 'sending', destinationChatId: '-1001', status: 'sending' },
    { id: 'other-profile', destinationChatId: '-1002', status: 'failed' }
  ];
  const history = [
    { id: 'failed-history', destinationChatId: '-1001', status: 'failed' },
    { id: 'sent-history', destinationChatId: '-1001', status: 'sent' },
    { id: 'other-history', destinationChatId: '-1002', status: 'failed' }
  ];

  const result = clearUnsentChannelSyncItems(queue, history, '-1001');

  assert.deepEqual(result.queue.map(item => item.id), ['sent', 'uncertain', 'sending', 'other-profile']);
  assert.deepEqual(result.history.map(item => item.id), ['sent-history', 'other-history']);
  assert.equal(result.removedQueue, 2);
  assert.equal(result.removedHistory, 1);
});

test('le profil « all » nettoie tous les profils mais conserve les envois incertains', () => {
  const result = clearUnsentChannelSyncItems([
    { destinationChatId: '-1001', status: 'pending' },
    { destinationChatId: '-1002', status: 'failed' },
    { destinationChatId: '-1002', status: 'uncertain' }
  ], [
    { destinationChatId: '-1001', status: 'failed' },
    { destinationChatId: '-1002', status: 'sent' }
  ], 'all');

  assert.deepEqual(result.queue.map(item => item.status), ['uncertain']);
  assert.deepEqual(result.history.map(item => item.status), ['sent']);
  assert.equal(result.removedQueue, 2);
  assert.equal(result.removedHistory, 1);
});

test('des tableaux absents sont traités sans erreur', () => {
  const result = clearUnsentChannelSyncItems(null, undefined, '-1001');
  assert.deepEqual(result, { queue: [], history: [], removedQueue: 0, removedHistory: 0 });
});
