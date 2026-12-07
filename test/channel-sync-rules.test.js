'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeChannelSyncRules, settingsForChannelSync } = require('../lib/channel-sync-rules');

test('Une connexion CHANNEL SYNC neuve ne récupère aucune règle', () => {
  const rules = normalizeChannelSyncRules();
  assert.deepEqual(rules, { moderation: false, cleaning: false, formatting: false, replacements: false });
});

test('Les règles sélectionnées sont isolées et les autres restent désactivées', () => {
  const global = {
    blockLinks: true, allowPhotos: false, bannedWords: ['interdit'],
    cleanLinks: true, cleanEmojis: true, formatEnabled: true,
    formatFooterEnabled: true, formatTitlePrefix: 'Promo ', textReplacements: [{ find: 'a', replace: 'b' }]
  };
  const first = settingsForChannelSync(global, { rules: { moderation: true, formatting: true } });
  const second = settingsForChannelSync(global, { rules: { cleaning: true } });

  assert.equal(first.blockLinks, true);
  assert.equal(first.allowPhotos, false);
  assert.deepEqual(first.bannedWords, ['interdit']);
  assert.equal(first.formatEnabled, true);
  assert.equal(first.cleanLinks, false);
  assert.deepEqual(first.textReplacements, []);

  assert.equal(second.cleanLinks, true);
  assert.equal(second.cleanEmojis, true);
  assert.equal(second.blockLinks, false);
  assert.equal(second.formatEnabled, false);
  assert.deepEqual(second.textReplacements, [{ find: 'a', replace: 'b' }]);

  assert.equal(global.blockLinks, true);
  assert.equal(global.cleanLinks, true);
  assert.equal(global.formatEnabled, true);
});

test('Les valeurs de règles non booléennes ne sont jamais activées', () => {
  assert.deepEqual(normalizeChannelSyncRules({ moderation: 'true', cleaning: 1, formatting: true }), {
    moderation: false, cleaning: false, formatting: true, replacements: false
  });
});
