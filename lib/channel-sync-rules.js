'use strict';

const RULE_GROUPS = Object.freeze({
  moderation: Object.freeze([
    'blockForwarded', 'allowText', 'allowPhotos', 'allowVideos', 'allowDocuments',
    'hashtags', 'dashLines', 'blockLinks', 'blockMentions'
  ]),
  cleaning: Object.freeze([
    'cleanHashtags', 'cleanLinks', 'cleanMentions', 'cleanEmptyLines', 'cleanEmojis'
  ]),
  formatting: Object.freeze([
    'formatEnabled', 'formatFooterEnabled'
  ]),
  replacements: Object.freeze(['textReplacements'])
});

function normalizeChannelSyncRules(value) {
  const rules = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return Object.fromEntries(Object.keys(RULE_GROUPS).map(key => [key, rules[key] === true]));
}

function settingsForChannelSync(baseSettings, connectionOrRules) {
  const settings = { ...baseSettings };
  const rules = normalizeChannelSyncRules(connectionOrRules?.rules || connectionOrRules);
  for (const [group, keys] of Object.entries(RULE_GROUPS)) {
    if (rules[group]) continue;
    for (const key of keys) {
      if (key === 'textReplacements') settings[key] = [];
      else if (key.startsWith('allow')) settings[key] = true;
      else settings[key] = false;
    }
  }
  settings.channelSyncModerationEnabled = rules.moderation;
  return settings;
}

module.exports = { RULE_GROUPS, normalizeChannelSyncRules, settingsForChannelSync };
