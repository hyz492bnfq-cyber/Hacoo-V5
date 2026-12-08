'use strict';

const CHANNEL_PROFILE_SETTING_KEYS = Object.freeze([
  'enabled', 'botPaused', 'manualPublicationMode', 'hacooLinkReplacementEnabled',
  'hashtags', 'dashLines', 'blockLinks', 'blockMentions', 'blockForwarded',
  'cleanHashtags', 'cleanLinks', 'cleanMentions', 'cleanEmptyLines', 'cleanEmojis',
  'duplicates', 'duplicateMode', 'windowMinutes', 'similarityThreshold',
  'duplicateImages', 'duplicateAlbums', 'detectSimilarText', 'detectModifiedImages', 'compareLinks',
  'allowPhotos', 'allowVideos', 'allowDocuments', 'allowText', 'groupPhotos',
  'bannedWords', 'blockedPhrases', 'blockedDomains', 'allowedDomains', 'textReplacements',
  'hacooAutoAppendRules', 'retentionDays', 'logHistory', 'pauseOnErrorBurst'
]);

const BOOLEAN_KEYS = new Set(CHANNEL_PROFILE_SETTING_KEYS.filter(key => [
  'enabled', 'botPaused', 'manualPublicationMode', 'hacooLinkReplacementEnabled',
  'hashtags', 'dashLines', 'blockLinks', 'blockMentions', 'blockForwarded',
  'cleanHashtags', 'cleanLinks', 'cleanMentions', 'cleanEmptyLines', 'cleanEmojis',
  'duplicates', 'duplicateImages', 'duplicateAlbums', 'detectSimilarText',
  'detectModifiedImages', 'compareLinks', 'allowPhotos', 'allowVideos',
  'allowDocuments', 'allowText', 'groupPhotos', 'logHistory', 'pauseOnErrorBurst'
].includes(key)));

const ARRAY_KEYS = new Set([
  'bannedWords', 'blockedPhrases', 'blockedDomains', 'allowedDomains',
  'textReplacements', 'hacooAutoAppendRules'
]);

function pick(source = {}, defaults = {}) {
  const result = {};
  for (const key of CHANNEL_PROFILE_SETTING_KEYS) {
    if (source[key] !== undefined) result[key] = source[key];
    else if (defaults[key] !== undefined) result[key] = defaults[key];
  }
  return result;
}

function resolveChannelProfileSettings(data, profileId, defaults = {}, legacyOwnerId = '') {
  const id = String(profileId || '');
  const stored = id && data?.channelProfileSettings && typeof data.channelProfileSettings === 'object'
    ? data.channelProfileSettings[id]
    : null;
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    return { ...pick(defaults, defaults), ...pick(stored, defaults) };
  }
  if (Number(data?.channelProfileSettingsVersion || 0) < 1 && id && id === String(legacyOwnerId || '')) {
    return pick(data || {}, defaults);
  }
  return pick(defaults, defaults);
}

function migrateChannelProfileSettings(data, profileIds, selectedProfileId, defaults = {}) {
  const legacy = pick(data || {}, defaults);
  const map = {};
  for (const rawId of profileIds || []) {
    const id = String(rawId || '');
    if (id) map[id] = pick(defaults, defaults);
  }
  const selected = String(selectedProfileId || '');
  if (selected) map[selected] = legacy;
  data.channelProfileSettings = map;
  data.channelProfileSettingsVersion = 1;
  return map;
}

function validateChannelProfileSettingsPatch(patch, defaults = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Paramètres de canal invalides.');
  }
  const result = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!CHANNEL_PROFILE_SETTING_KEYS.includes(key)) throw new Error('Paramètre non autorisé : ' + key + '.');
    if (BOOLEAN_KEYS.has(key)) {
      if (typeof value !== 'boolean') throw new Error('Valeur booléenne invalide pour ' + key + '.');
      result[key] = value;
    } else if (ARRAY_KEYS.has(key)) {
      if (!Array.isArray(value) || value.length > 500) throw new Error('Liste invalide pour ' + key + '.');
      result[key] = value.slice(0, 500);
    } else if (key === 'duplicateMode') {
      if (!['exact', 'similar'].includes(value)) throw new Error('Mode de détection des doublons invalide.');
      result[key] = value;
    } else if (key === 'windowMinutes') {
      if (![1, 5, 15, 30, 60, 180, 360].includes(Number(value))) throw new Error('Fenêtre de détection invalide.');
      result[key] = Number(value);
    } else if (key === 'retentionDays') {
      if (![7, 30, 90].includes(Number(value))) throw new Error('Durée de conservation invalide.');
      result[key] = Number(value);
    } else if (key === 'similarityThreshold') {
      const number = Number(value);
      if (!Number.isFinite(number)) throw new Error('Seuil de similarité invalide.');
      result[key] = Math.min(0.95, Math.max(0.4, number));
    }
  }
  return result;
}

module.exports = {
  CHANNEL_PROFILE_SETTING_KEYS,
  resolveChannelProfileSettings,
  migrateChannelProfileSettings,
  validateChannelProfileSettingsPatch
};
