'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CHANNEL_PROFILE_SETTING_KEYS,
  resolveChannelProfileSettings,
  migrateChannelProfileSettings,
  validateChannelProfileSettingsPatch
} = require('../lib/channel-profile-settings');

const defaults = {
  enabled: true, botPaused: false, manualPublicationMode: false, hacooLinkReplacementEnabled: true,
  hashtags: false, dashLines: false, blockLinks: false, blockMentions: false, blockForwarded: false,
  cleanHashtags: false, cleanLinks: false, cleanMentions: false, cleanEmptyLines: false, cleanEmojis: false,
  duplicates: true, duplicateMode: 'similar', windowMinutes: 15, similarityThreshold: 0.72,
  duplicateImages: true, duplicateAlbums: true, detectSimilarText: true, detectModifiedImages: true, compareLinks: true,
  allowPhotos: true, allowVideos: true, allowDocuments: true, allowText: true, groupPhotos: true,
  bannedWords: [], blockedPhrases: [], blockedDomains: [], allowedDomains: [], textReplacements: [],
  hacooAutoAppendRules: [], retentionDays: 30, logHistory: true, pauseOnErrorBurst: true
};

test('la migration conserve les anciens réglages uniquement sur le canal principal', () => {
  const data = {
    ...defaults, enabled: false, botPaused: true, manualPublicationMode: true, cleanLinks: true,
    bannedWords: ['interdit'], textReplacements: [{ find: 'A', replace: 'B', enabled: true }],
    channelProfileSettings: {}, channelProfileSettingsVersion: 0
  };
  migrateChannelProfileSettings(data, ['-1001', '-1002'], '-1001', defaults);
  assert.equal(data.channelProfileSettings['-1001'].enabled, false);
  assert.equal(data.channelProfileSettings['-1001'].manualPublicationMode, true);
  assert.equal(data.channelProfileSettings['-1001'].botPaused, true);
  assert.deepEqual(data.channelProfileSettings['-1001'].bannedWords, ['interdit']);
  assert.equal(data.channelProfileSettings['-1002'].enabled, true);
  assert.equal(data.channelProfileSettings['-1002'].manualPublicationMode, false);
  assert.equal(data.channelProfileSettings['-1002'].botPaused, false);
  assert.equal(data.channelProfileSettings['-1002'].cleanLinks, false);
  assert.deepEqual(data.channelProfileSettings['-1002'].bannedWords, []);
  assert.equal(data.channelProfileSettingsVersion, 1);
});

test('un nouveau profil reçoit les valeurs par défaut et ne récupère pas les règles existantes', () => {
  const data = {
    ...defaults, channelProfileSettingsVersion: 1,
    channelProfileSettings: { '-1001': { ...defaults, cleanLinks: true, bannedWords: ['x'] } }
  };
  assert.equal(resolveChannelProfileSettings(data, '-1002', defaults).cleanLinks, false);
  assert.deepEqual(resolveChannelProfileSettings(data, '-1002', defaults).bannedWords, []);
});

test('les anciennes valeurs globales ne sont visibles que par le canal principal', () => {
  const data = { ...defaults, cleanLinks: true, bannedWords: ['legacy'], channelProfileSettingsVersion: 0 };
  assert.equal(resolveChannelProfileSettings(data, '-1001', defaults, '-1001').cleanLinks, true);
  assert.equal(resolveChannelProfileSettings(data, '-1002', defaults, '-1001').cleanLinks, false);
  assert.deepEqual(resolveChannelProfileSettings(data, '-1002', defaults, '-1001').bannedWords, []);
});

test('les mises à jour de profil sont validées et limitées aux paramètres autorisés', () => {
  assert.deepEqual(validateChannelProfileSettingsPatch({
    cleanLinks: true, manualPublicationMode: true, windowMinutes: 60,
    bannedWords: ['spam'], textReplacements: [{ find: 'A', replace: 'B', enabled: true }]
  }, defaults), {
    cleanLinks: true, manualPublicationMode: true, windowMinutes: 60,
    bannedWords: ['spam'], textReplacements: [{ find: 'A', replace: 'B', enabled: true }]
  });
  assert.deepEqual(validateChannelProfileSettingsPatch({ botPaused: true }, defaults), { botPaused: true });
  assert.throws(() => validateChannelProfileSettingsPatch({ globalBotPaused: true }, defaults), /Paramètre non autorisé/);
  assert.throws(() => validateChannelProfileSettingsPatch({ cleanLinks: 'true' }, defaults), /booléenne/);
  assert.throws(() => validateChannelProfileSettingsPatch({ windowMinutes: 2 }, defaults), /Fenêtre/);
  assert.equal(CHANNEL_PROFILE_SETTING_KEYS.includes('textReplacements'), true);
});
