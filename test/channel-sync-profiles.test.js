'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeProfileConnections } = require('../lib/channel-sync-profiles');

test('modifier un profil conserve les connexions des autres canaux', () => {
  const existing = [
    { id: 'one-a', sourceChatId: '-10010', destinationChatId: '-1001' },
    { id: 'two-a', sourceChatId: '-10020', destinationChatId: '-1002' }
  ];
  const updated = mergeProfileConnections(existing, [
    { id: 'one-b', sourceChatId: '-10011', destinationChatId: '-1001' }
  ], '-1001');
  assert.deepEqual(updated, [
    existing[1],
    { id: 'one-b', sourceChatId: '-10011', destinationChatId: '-1001' }
  ]);
});

test('un profil ne peut pas enregistrer une destination appartenant à un autre canal', () => {
  assert.throws(() => mergeProfileConnections([], [
    { id: 'bad', sourceChatId: '-10010', destinationChatId: '-1002' }
  ], '-1001'), /destination doit correspondre/);
});

test('le profil Tous les canaux remplace la configuration globale', () => {
  const updated = mergeProfileConnections([
    { id: 'old', sourceChatId: '-10010', destinationChatId: '-1001' }
  ], [
    { id: 'new', sourceChatId: '-10020', destinationChatId: '-1002' }
  ], 'all');
  assert.deepEqual(updated, [
    { id: 'new', sourceChatId: '-10020', destinationChatId: '-1002' }
  ]);
});

test('les connexions en doublon ou les identifiants réutilisés sont refusés', () => {
  assert.throws(() => mergeProfileConnections([], [
    { id: 'same', sourceChatId: '-10010', destinationChatId: '-1001' },
    { id: 'same', sourceChatId: '-10020', destinationChatId: '-1002' }
  ], 'all'), /identifiant unique/);
  assert.throws(() => mergeProfileConnections([], [
    { id: 'a', sourceChatId: '-10010', destinationChatId: '-1001' },
    { id: 'b', sourceChatId: '-10010', destinationChatId: '-1001' }
  ], 'all'), /existe déjà/);
});
