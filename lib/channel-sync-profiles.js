'use strict';

function mergeProfileConnections(existing, supplied, profileChannelId = 'all') {
  const profile = String(profileChannelId || 'all');
  const current = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(supplied) ? supplied : [];
  if (next.length > 50) throw new Error('Maximum 50 connexions CHANNEL SYNC par profil.');
  if (profile !== 'all' && next.some(item => String(item?.destinationChatId || '') !== profile)) {
    throw new Error('La destination doit correspondre au profil de canal sélectionné.');
  }
  const preserved = profile === 'all'
    ? []
    : current.filter(item => String(item?.destinationChatId || '') !== profile);
  const merged = [...preserved, ...next];
  if (new Set(merged.map(item => `${String(item.sourceChatId)}:${String(item.destinationChatId)}`)).size !== merged.length) {
    throw new Error('Cette connexion existe déjà.');
  }
  if (new Set(merged.map(item => String(item.id))).size !== merged.length) {
    throw new Error('Chaque connexion doit avoir un identifiant unique.');
  }
  if (merged.length > 50) throw new Error('Maximum 50 connexions CHANNEL SYNC au total.');
  return merged;
}

module.exports = { mergeProfileConnections };
