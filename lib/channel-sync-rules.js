'use strict';

const CHANNEL_SYNC_RULE_KEYS = Object.freeze([
  'blockForwarded', 'allowText', 'allowPhotos', 'allowVideos', 'allowDocuments',
  'hashtags', 'dashLines', 'blockLinks', 'blockMentions', 'bannedWords',
  'blockedPhrases', 'blockedDomains', 'cleanHashtags', 'cleanLinks',
  'cleanMentions', 'cleanEmptyLines', 'cleanEmojis', 'textReplacements',
  'formatEnabled', 'formatFooterEnabled', 'hacooLinkReplacementEnabled'
]);

function normalizeChannelSyncRules(value) {
  const values = Array.isArray(value) ? value : [];
  return [...new Set(values.filter(key => CHANNEL_SYNC_RULE_KEYS.includes(key)))];
}

// Missing selections retain the legacy category-wide behavior; an empty list selects none.
const INDIVIDUAL_RULE_KEYS = Object.freeze(['bannedWords', 'blockedPhrases', 'blockedDomains', 'textReplacements']);

function normalizeChannelSyncRuleSelections(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result = {};
  for (const key of INDIVIDUAL_RULE_KEYS) {
    if (Array.isArray(value[key])) {
      result[key] = [...new Set(value[key].filter(item => typeof item === 'string'))].slice(0, 500);
    }
  }
  return result;
}

function buildChannelSyncRuleSettings(data, defaults, connection) {
  const selected = new Set(normalizeChannelSyncRules(connection?.rules));
  const settings = { ...data };
  for (const key of [
    'blockForwarded', 'allowText', 'allowPhotos', 'allowVideos', 'allowDocuments',
    'hashtags', 'dashLines', 'blockLinks', 'blockMentions'
  ]) {
    if (!selected.has(key)) settings[key] = defaults[key];
  }
  for (const key of ['cleanHashtags', 'cleanLinks', 'cleanMentions', 'cleanEmptyLines', 'cleanEmojis']) {
    settings[key] = selected.has(key) && data[key] === true;
  }
  const individual = normalizeChannelSyncRuleSelections(connection?.ruleSelections);
  for (const key of INDIVIDUAL_RULE_KEYS) {
    const choices = individual?.[key];
    const wanted = Array.isArray(choices) ? new Set(choices) : null;
    settings[key] = selected.has(key) ? (data[key] || []).filter(rule =>
      !wanted || wanted.has(key === 'textReplacements' ? rule?.find : rule)
    ) : [];
  }
  settings.allowedDomains = selected.has('blockLinks') || selected.has('blockedDomains') ? [...(data.allowedDomains || [])] : [];
  settings.formatEnabled = selected.has('formatEnabled') && data.formatEnabled === true;
  settings.formatFooterEnabled = selected.has('formatFooterEnabled') && data.formatFooterEnabled === true;
  settings.hacooLinkReplacementEnabled = selected.has('hacooLinkReplacementEnabled') && data.hacooLinkReplacementEnabled === true;
  return settings;
}

function toModerationMessage(message) {
  const media = message?.media;
  const document = media?.document;
  const attributes = Array.isArray(document?.attributes) ? document.attributes : [];
  const mimeType = String(document?.mimeType || '').toLowerCase();
  const isPhoto = Boolean(media?.photo || message?.photo);
  const isAnimation = attributes.some(attribute => attribute?.className === 'DocumentAttributeAnimated') || mimeType === 'image/gif';
  const isVideo = attributes.some(attribute => attribute?.className === 'DocumentAttributeVideo') || mimeType.startsWith('video/');
  const isAudio = attributes.some(attribute => attribute?.className === 'DocumentAttributeAudio') || mimeType.startsWith('audio/');
  const isDocument = Boolean(document) && !isAnimation && !isVideo && !isAudio;
  return {
    text: String(message?.message || message?.text || message?.caption || ''),
    entities: message?.entities || message?.caption_entities || [],
    replyMarkup: message?.replyMarkup,
    reply_markup: message?.reply_markup,
    caption: '',
    photo: isPhoto ? [{}] : null,
    animation: isAnimation ? {} : null,
    video: isVideo ? {} : null,
    audio: isAudio ? {} : null,
    document: isDocument ? {} : null,
    forward_origin: message?.fwdFrom || message?.forward_origin || null
  };
}

module.exports = {
  CHANNEL_SYNC_RULE_KEYS,
  normalizeChannelSyncRules,
  INDIVIDUAL_RULE_KEYS,
  normalizeChannelSyncRuleSelections,
  buildChannelSyncRuleSettings,
  toModerationMessage
};
