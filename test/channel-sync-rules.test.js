'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CHANNEL_SYNC_RULE_KEYS,
  normalizeChannelSyncRules,
  buildChannelSyncRuleSettings,
  toModerationMessage
} = require('../lib/channel-sync-rules');

test('La sélection des règles est dédupliquée et limitée aux règles reconnues', () => {
  assert.deepEqual(normalizeChannelSyncRules(['blockLinks', 'blockLinks', 'unknown', 'cleanEmojis']), ['blockLinks', 'cleanEmojis']);
  assert.ok(CHANNEL_SYNC_RULE_KEYS.includes('hacooLinkReplacementEnabled'));
});

test('Une connexion sans règle ne récupère pas les règles globales des autres connexions', () => {
  const data = {
    blockLinks: true, allowPhotos: false, bannedWords: ['interdit'],
    cleanEmojis: true, formatEnabled: true, formatFooterEnabled: true,
    textReplacements: [{ find: 'avant', replace: 'après' }],
    hacooLinkReplacementEnabled: true, allowedDomains: ['exemple.test']
  };
  const defaults = { blockLinks: false, allowPhotos: true };
  const plain = buildChannelSyncRuleSettings(data, defaults, { rules: [] });
  assert.equal(plain.blockLinks, false);
  assert.equal(plain.allowPhotos, true);
  assert.deepEqual(plain.bannedWords, []);
  assert.equal(plain.cleanEmojis, false);
  assert.equal(plain.formatEnabled, false);
  assert.equal(plain.formatFooterEnabled, false);
  assert.deepEqual(plain.textReplacements, []);
  assert.equal(plain.hacooLinkReplacementEnabled, false);
  assert.deepEqual(plain.allowedDomains, []);
  assert.equal(data.blockLinks, true);
  assert.equal(data.formatEnabled, true);
});

test('Une connexion applique uniquement les règles qu’elle a cochées', () => {
  const data = {
    blockLinks: true, allowPhotos: false, bannedWords: ['interdit'],
    cleanEmojis: true, formatEnabled: true, formatFooterEnabled: true,
    textReplacements: [{ find: 'avant', replace: 'après' }],
    hacooLinkReplacementEnabled: true, allowedDomains: ['exemple.test']
  };
  const defaults = { blockLinks: false, allowPhotos: true };
  const settings = buildChannelSyncRuleSettings(data, defaults, { rules: ['blockLinks', 'bannedWords', 'cleanEmojis'] });
  assert.equal(settings.blockLinks, true);
  assert.equal(settings.allowPhotos, true);
  assert.deepEqual(settings.bannedWords, ['interdit']);
  assert.equal(settings.cleanEmojis, true);
  assert.equal(settings.formatEnabled, false);
  assert.deepEqual(settings.textReplacements, []);
  assert.deepEqual(settings.allowedDomains, ['exemple.test']);
});

test('Les messages GramJS sont normalisés pour le filtrage texte, média et transferts', () => {
  assert.equal(toModerationMessage({ message: 'texte' }).text, 'texte');
  assert.ok(toModerationMessage({ media: { photo: {} } }).photo);
  assert.ok(toModerationMessage({ media: { document: { mimeType: 'video/mp4', attributes: [] } } }).video);
  assert.ok(toModerationMessage({ media: { document: { mimeType: 'application/pdf', attributes: [] } } }).document);
  assert.ok(toModerationMessage({ fwdFrom: { fromId: 123 } }).forward_origin);
});
