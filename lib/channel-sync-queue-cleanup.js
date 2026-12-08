'use strict';

function clearUnsentChannelSyncItems(queue, history, profileChannelId = 'all') {
  const profile = String(profileChannelId || 'all');
  const inProfile = item => profile === 'all' || String(item?.destinationChatId || '') === profile;
  const queueRows = Array.isArray(queue) ? queue : [];
  const historyRows = Array.isArray(history) ? history : [];
  const keptQueue = queueRows.filter(item => !(inProfile(item) && ['pending', 'failed'].includes(item?.status)));
  const keptHistory = historyRows.filter(item => !(inProfile(item) && item?.status === 'failed'));
  return {
    queue: keptQueue,
    history: keptHistory,
    removedQueue: queueRows.length - keptQueue.length,
    removedHistory: historyRows.length - keptHistory.length
  };
}

module.exports = { clearUnsentChannelSyncItems };
