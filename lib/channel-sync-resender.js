'use strict';

const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { NewMessage } = require('telegram/events');
const { Album } = require('telegram/events/Album');
const { CustomFile } = require('telegram/client/uploads');
const { transformBoonbuyEntities } = require('./boonbuy-affiliate-links');
const { sanitizeTelegramEntities } = require('./telegram-entities');

function asGramJsFormattingEntities(text, entities) {
  return sanitizeTelegramEntities(text, entities).map(entity => {
    if (!entity || typeof entity !== 'object') return entity;
    if (entity.className === 'MessageEntityTextUrl') return entity;
    if (entity.className === 'MessageEntityUrl') return entity;
    if (entity.type === 'text_link') {
      return entity instanceof Api.MessageEntityTextUrl
        ? entity
        : new Api.MessageEntityTextUrl({ offset: Number(entity.offset), length: Number(entity.length), url: String(entity.url || '') });
    }
    if (entity.type === 'url') {
      return entity instanceof Api.MessageEntityUrl
        ? entity
        : new Api.MessageEntityUrl({ offset: Number(entity.offset), length: Number(entity.length) });
    }
    return entity;
  });
}
function createClient({ apiId, apiHash, session = '' }) {
  const stringSession = new StringSession(session);
  return { session: stringSession, client: new TelegramClient(stringSession, Number(apiId), apiHash, { connectionRetries: 5, floodSleepThreshold: 120, autoReconnect: true }) };
}
function dialogId(dialog) { const id = String(dialog?.id || dialog?.entity?.id || ''); return id.startsWith('-') ? id : dialog?.isChannel ? `-100${id}` : `-${id}`; }
async function listChats(client) { const dialogs = await client.getDialogs({ limit: 1000 }); return dialogs.filter(d => d.isChannel || d.isGroup).map(d => { const isGroup = Boolean(d.isGroup || d.entity?.megagroup || d.entity?.gigagroup); return { id: dialogId(d), name: String(d.title || d.name || d.entity?.title || '').slice(0, 100), type: isGroup ? 'groupe' : 'canal' }; }).filter(x => x.id && x.name); }
const dialogRefreshes = new WeakMap();
async function resolveChatEntity(client, id) {
  try { return await client.getEntity(String(id)); }
  catch (error) {
    // A numeric peer can be missing its access hash after a StringSession restart.
    if (typeof client.getDialogs !== 'function') throw error;
    if (!dialogRefreshes.has(client)) {
      dialogRefreshes.set(client, Promise.resolve().then(() => client.getDialogs({ limit: 1000 }))
        .finally(() => dialogRefreshes.delete(client)));
    }
    await dialogRefreshes.get(client);
    return client.getEntity(String(id));
  }
}
async function inspectDestinationPermissions(client, destination) {
  const entity = await resolveChatEntity(client, destination);
  const isBroadcastChannel = Boolean(entity?.broadcast && !entity?.megagroup && !entity?.gigagroup);
  const isGroup = Boolean(entity?.megagroup || entity?.gigagroup || entity?.className === 'Chat');
  const creator = Boolean(entity?.creator);
  const postMessages = Boolean(entity?.adminRights?.postMessages);
  const bannedFromSending = Boolean(entity?.bannedRights?.sendMessages);
  const canPublish = isBroadcastChannel ? (creator || postMessages) : !bannedFromSending;
  const title = String(entity?.title || entity?.username || destination).slice(0, 120);
  return { id: String(destination), title, kind: isBroadcastChannel ? 'canal de diffusion' : isGroup ? 'groupe' : 'destination',
    creator, postMessages, bannedFromSending, canPublish, status: canPublish ? 'ready' : 'missing_permission',
    reason: canPublish ? null : isBroadcastChannel
      ? 'Le compte Resender doit être administrateur de ce canal avec le droit « Publier des messages ».'
      : 'Telegram interdit à ce compte de publier dans cette conversation.' };
}
async function assertDestinationWritable(client, destination) {
  const permission = await inspectDestinationPermissions(client, destination);
  if (!permission.canPublish) {
    const error = new Error(`CHAT_ADMIN_REQUIRED · ${permission.title} : ${permission.reason}`);
    error.code = 'CHAT_ADMIN_REQUIRED'; error.errorMessage = error.message; throw error;
  }
  return permission;
}
function messageId(message) { return Number(message?.id); }
function chatId(message) {
  const peer = message?.peerId || message?.toId || {};
  if (peer.channelId !== undefined && peer.channelId !== null) return `-100${String(peer.channelId)}`;
  if (peer.chatId !== undefined && peer.chatId !== null) return `-${String(peer.chatId).replace(/^-/, '')}`;
  const raw = message?.chatId;
  if (raw === undefined || raw === null) return '';
  const value = String(raw);
  if (value.startsWith('-')) return value;
  if (peer.className === 'PeerChannel' || peer._ === 'peerChannel') return `-100${value}`;
  if (peer.className === 'PeerChat' || peer._ === 'peerChat') return `-${value}`;
  return value;
}
function mediaFileName(message) {
  if (message.photo) return 'photo.jpg';
  const media = message.media?.document || message.document;
  const attributes = media?.attributes || [];
  const originalName = attributes.find(attribute => attribute?.fileName)?.fileName;
  if (originalName && !originalName.includes('/') && !originalName.includes('\\') && !originalName.includes('\0')) return originalName;
  const mime = String(media?.mimeType || message.video?.mimeType || '').toLowerCase();
  const extensions = {
    'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
    'audio/mpeg': '.mp3', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a',
    'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
    'application/pdf': '.pdf'
  };
  const extension = extensions[mime] || (mime.startsWith('video/') ? '.mp4' : mime.startsWith('image/') ? '.jpg' : '.bin');
  return `media${extension}`;
}
async function asFile(client, message) {
  const buffer = await client.downloadMedia(message, {});
  if (!buffer?.length) throw new Error(`Téléchargement Resender impossible pour le message ${messageId(message)}.`);
  return new CustomFile(mediaFileName(message), buffer.length, '', buffer);
}
async function transformedCaption(message, transformText, maxLength = 4096) {
  const original = String(message?.message || '');
  return typeof transformText === 'function' ? String((await transformText(original, maxLength, message?.entities || [])) ?? '') : original;
}

async function albumCaptionPayload(messages, transformText) {
  // Telegram albums have one caption. Merge the source captions while
  // shifting each entity by the UTF-16 length of the preceding caption.
  // Telegram entity offsets are UTF-16 code units, matching JavaScript
  // String.length. Do not trim source captions: doing so would invalidate offsets.
  let original = '';
  const entities = [];
  for (const message of messages) {
    const part = String(message?.message || '');
    if (!part) continue;
    if (original) original += '\n';
    const offset = original.length;
    original += part;
    for (const entity of message?.entities || []) {
      if (!entity || !Number.isInteger(Number(entity.offset)) || !Number.isInteger(Number(entity.length))) continue;
      entities.push(Object.assign(Object.create(Object.getPrototypeOf(entity)), entity, { offset: Number(entity.offset) + offset }));
    }
  }
  if (!original) return { caption: '', entities: [] };
  const caption = typeof transformText === 'function'
    ? String((await transformText(original, 1024, entities)) ?? '')
    : original;
  // Reposition original entities on the final consolidated caption.
  return { caption, entities: asGramJsFormattingEntities(caption, transformBoonbuyEntities(caption, entities, original)) };
}
async function republish(client, destination, messages, transformText, validatePayload) {
  await assertDestinationWritable(client, destination);
  const destinationEntity = await client.getEntity(String(destination));
  const ordered = [...messages].sort((a, b) => messageId(a) - messageId(b));
  if (!ordered.length) throw new Error('Publication Resender vide.');

  if (ordered.length > 1) {
    // Strict one-to-one mapping: no album item or caption may disappear silently.
    const files = [];
    for (const message of ordered) files.push(await asFile(client, message));
    // Telegram supports up to 10 media items per album. Each API chunk is
    // its own Telegram publication, so build exactly one caption per chunk.
    // Validate every caption before sending the first chunk to avoid partial
    // delivery caused by a later chunk exceeding Telegram's caption limit.
    const chunks = [];
    for (let offset = 0; offset < files.length; offset += 10) {
      const chunkMessages = ordered.slice(offset, offset + 10);
      const payload = await albumCaptionPayload(chunkMessages, transformText);
      if (payload.caption.length > 1024) {
        throw new Error(`Légende du lot Resender trop longue (${payload.caption.length}/1024 caractères). Aucun média n'a été envoyé.`);
      }
      if (validatePayload) await validatePayload({ text: payload.caption, entities: payload.entities });
      chunks.push({
        file: files.slice(offset, offset + 10),
        caption: payload.caption,
        // GramJS's album branch ignores formattingEntities and calls its
        // caption parser instead. Supply the already-transformed text/entities
        // through a per-send parser, without HTML/Markdown reinterpretation.
        formattingEntities: payload.entities,
        parseMode: {
          parse: text => [text, text === payload.caption ? payload.entities.map(entity => Object.assign(Object.create(Object.getPrototypeOf(entity)), entity)) : []],
          unparse: text => text
        }
      });
    }
    let result;
    for (const chunk of chunks) result = await client.sendFile(destinationEntity, chunk);
    return result;
  }

  const message = ordered[0];
  const caption = await transformedCaption(message, transformText, message.media && !(message.media instanceof Api.MessageMediaWebPage) ? 1024 : 4096);
  if (!message.media || message.media instanceof Api.MessageMediaWebPage) {
    const options = { message: caption, linkPreview: true, ...(message.replyMarkup ? { buttons: message.replyMarkup } : {}) };
    // Reposition and validate hyperlinks on the final text.
    const formattingEntities = asGramJsFormattingEntities(caption, transformBoonbuyEntities(caption, message.entities || [], String(message.message || '')));
    options.formattingEntities = formattingEntities;
    if (validatePayload) await validatePayload({ text: caption, entities: formattingEntities, replyMarkup: message.replyMarkup });
    return client.sendMessage(destinationEntity, options);
  }
  const file = await asFile(client, message);
  const options = { file, caption, ...(message.replyMarkup ? { buttons: message.replyMarkup } : {}) };
  const formattingEntities = asGramJsFormattingEntities(caption, transformBoonbuyEntities(caption, message.entities || [], String(message.message || '')));
  options.formattingEntities = formattingEntities;
  if (validatePayload) await validatePayload({ text: caption, entities: formattingEntities, replyMarkup: message.replyMarkup });
  return client.sendFile(destinationEntity, options);
}
async function copyRecent(client, sourceId, destinationId, count, seen = [], transformText, shouldForward, reserveAndSend, validatePayload) {
  const source = await client.getEntity(String(sourceId)); const messages = (await client.getMessages(source, { limit: Math.min(500, count * 10) })).filter(Boolean).reverse();
  const groups = new Map(); const posts = [];
  for (const message of messages) { const key = message.groupedId ? String(message.groupedId) : `${message.id}`; if (!groups.has(key)) { const group = []; groups.set(key, group); posts.push(group); } groups.get(key).push(message); }
  const old = new Set(seen); const candidates = posts.filter(p => !old.has(`${sourceId}:${p.map(messageId).join('-')}`));
  const eligible = [];
  for (const post of candidates) if (typeof shouldForward !== 'function' || await shouldForward(post)) eligible.push(post);
  const selected = eligible.slice(-count);
  const delivered = [];
  for (const post of selected) {
    const send = () => republish(client, destinationId, post, transformText, validatePayload);
    if (reserveAndSend ? await reserveAndSend(post, send) : (await send(), true)) delivered.push(post);
  }
  return { copied: delivered.reduce((n, p) => n + p.length, 0), publications: delivered.length, keys: delivered.map(p => `${sourceId}:${p.map(messageId).join('-')}`) };
}
function watchConnections(client, getConnections, onPost, onError = () => {}, options = {}) {
  const dispatched = new Set();
  const stats = new Map();
  const tails = new Map();
  const cursors = new Map();
  const polling = new Set();
  const sourceEntities = new Map();
  let stopped = false;
  let timer = null;
  const connectionKey = connection => String(connection.id || connection.sourceChatId + ':' + connection.destinationChatId);
  const identity = connection => JSON.stringify([connectionKey(connection), String(connection.sourceChatId), String(connection.destinationChatId)]);
  const active = () => (getConnections() || []).filter(connection => connection?.enabled);
  const metricFor = connection => {
    const id = connectionKey(connection);
    if (!stats.has(id)) stats.set(id, { detectedPosts: 0, forwardedPosts: 0, errors: 0, lastSeenAt: null, lastError: null, lastMessageIds: [], lastPollAt: null, lastPollError: null, filteredPosts: 0, queuedPosts: 0 });
    return stats.get(id);
  };
  const dispatch = async (messages, eligible = null) => {
    if (stopped) return;
    const ordered = [...(messages || [])].filter(Boolean).sort((a, b) => messageId(a) - messageId(b));
    if (!ordered.length) return;
    const source = chatId(ordered[0]);
    if (!source || ordered.some(message => chatId(message) !== source)) return;
    const ids = ordered.map(messageId).filter(id => Number.isSafeInteger(id) && id > 0);
    if (!ids.length) return;
    const tasks = [];
    for (const connection of active()) {
      if (String(connection.sourceChatId) !== source || (eligible && !eligible.has(identity(connection)))) continue;
      const connectionId = identity(connection);
      // The event and the history poll share the same deduplication, including albums.
      const publication = ordered[0].groupedId ? 'album:' + String(ordered[0].groupedId) : 'message:' + ids.join('-');
      const key = connectionId + ':' + publication;
      if (dispatched.has(key)) continue;
      dispatched.add(key);
      if (dispatched.size > 20000) dispatched.delete(dispatched.values().next().value);
      const metric = metricFor(connection);
      metric.detectedPosts++;
      metric.lastSeenAt = new Date().toISOString();
      metric.lastMessageIds = ids;
      // Preserve publication order within one connection, never wait on other destinations.
      const task = (tails.get(connectionId) || Promise.resolve()).catch(() => {}).then(async () => {
        const latest = active().find(item => identity(item) === connectionId);
        if (stopped || !latest) return;
        try {
          const outcome = await onPost(latest, ordered);
          if (outcome === 'filtered') metric.filteredPosts++;
          else if (outcome === 'queued') metric.queuedPosts++;
          else if (outcome !== 'duplicate') metric.forwardedPosts++;
          metric.lastError = null;
        } catch (error) {
          metric.errors++;
          metric.lastError = String(error?.errorMessage || error?.message || error).slice(0, 240);
          await onError(error, connection, ordered);
        }
      });
      tails.set(connectionId, task);
      task.finally(() => { if (tails.get(connectionId) === task) tails.delete(connectionId); }).catch(() => {});
      tasks.push(task);
    }
    await Promise.allSettled(tasks);
  };
  const onMessage = event => {
    const message = event?.message;
    if (!message || message.groupedId) return;
    return dispatch([message]);
  };
  const onAlbum = event => dispatch(event?.messages || []);
  const messageEvent = new NewMessage({});
  const albumEvent = new Album({});
  client.addEventHandler(onMessage, messageEvent);
  client.addEventHandler(onAlbum, albumEvent);

  async function pollSource(source, connections) {
    if (polling.has(source) || stopped) return;
    polling.add(source);
    try {
      const entity = sourceEntities.get(source) || await resolveChatEntity(client, source);
      sourceEntities.set(source, entity);
      const fresh = connections.filter(c => !cursors.has(identity(c)));
      if (fresh.length) {
        const latest = await client.getMessages(entity, { limit: 1 });
        const baseline = Math.max(0, ...Array.from(latest || [], messageId).filter(Number.isSafeInteger));
        for (const c of fresh) cursors.set(identity(c), baseline);
      }
      const existing = connections.filter(c => !fresh.includes(c));
      if (existing.length) {
        const minimum = Math.min(...existing.map(c => cursors.get(identity(c))));
        const rows = Array.from(await client.getMessages(entity, { minId: minimum, reverse: true, limit: 100 }) || [])
          .filter(m => Number.isSafeInteger(messageId(m)) && messageId(m) > minimum)
          .sort((a,b) => messageId(a)-messageId(b));
        const groups = new Map();
        for (const m of rows) {
          const key = m.groupedId ? 'album:' + String(m.groupedId) : 'message:' + messageId(m);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(m);
        }
        for (const messages of groups.values()) {
          const first = messageId(messages[0]), last = messageId(messages[messages.length-1]);
          // Leave recent albums (or an album at a full page boundary) for the next poll.
          // This avoids sending a partial album while Telegram is still adding media.
          if (messages[0].groupedId && (rows.length >= 100 && last === messageId(rows[rows.length-1]) ||
            messages.some(m => Number(m.date) > Date.now()/1000 - 20))) break;
          const eligible = new Set(existing.filter(c => first > cursors.get(identity(c))).map(identity));
          if (!messages.some(m => m.className === 'MessageService' || m.className === 'MessageEmpty')) {
            // Reserve in dispatch synchronously; do not make a slow destination delay polling.
            dispatch(messages, eligible).catch(() => {});
          }
          for (const c of existing) cursors.set(identity(c), Math.max(cursors.get(identity(c)), last));
        }
      }
      for (const c of connections) { const metric = metricFor(c); metric.lastPollAt = new Date().toISOString(); metric.lastPollError = null; }
    } catch (error) {
      sourceEntities.delete(source);
      for (const c of connections) { const metric = metricFor(c); metric.lastPollError = String(error?.errorMessage || error?.message || error).slice(0, 240); }
    } finally { polling.delete(source); }
  }
  async function pollNow() {
    if (stopped) return;
    const connections = active();
    const keys = new Set(connections.map(identity));
    for (const key of cursors.keys()) if (!keys.has(key)) cursors.delete(key);
    const bySource = new Map();
    for (const c of connections) {
      const source = String(c.sourceChatId);
      if (!bySource.has(source)) bySource.set(source, []);
      bySource.get(source).push(c);
    }
    await Promise.allSettled([...bySource].map(([source, list]) => pollSource(source, list)));
  }
  if (options.pollIntervalMs > 0) {
    // At startup establish current history baselines; never import old posts.
    // Telegram updates remain the fast path.
    pollNow().catch(() => {});
    timer = setInterval(() => { pollNow().catch(() => {}); }, options.pollIntervalMs);
    timer.unref?.();
  }
  return {
    pollNow,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      client.removeEventHandler?.(onMessage, messageEvent);
      client.removeEventHandler?.(onAlbum, albumEvent);
    },
    getStats: () => Object.fromEntries([...stats.entries()].map(([id, value]) => [id, { ...value }]))
  };
}
module.exports = { Api, CustomFile, createClient, listChats, inspectDestinationPermissions, assertDestinationWritable, copyRecent, republish, watchConnections, messageId, chatId };
