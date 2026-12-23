'use strict';

const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { NewMessage } = require('telegram/events');
const { Album } = require('telegram/events/Album');
const { CustomFile } = require('telegram/client/uploads');
const { transformBoonbuyEntities } = require('./boonbuy-affiliate-links');

function asGramJsFormattingEntities(entities) {
  return (Array.isArray(entities) ? entities : []).map(entity => {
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
async function inspectDestinationPermissions(client, destination) {
  const entity = await client.getEntity(String(destination));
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
  // Offsets remain valid only if the text is byte-for-byte unchanged.
  return { caption, entities: asGramJsFormattingEntities(transformBoonbuyEntities(caption, entities, original)) };
}
async function republish(client, destination, messages, transformText) {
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
      chunks.push({
        file: files.slice(offset, offset + 10),
        caption: payload.caption,
        ...(payload.entities.length ? { formattingEntities: payload.entities } : {})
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
    // Formatting offsets are only valid while the caption is unchanged.
    const formattingEntities = asGramJsFormattingEntities(transformBoonbuyEntities(caption, message.entities || [], String(message.message || '')));
    if (formattingEntities.length) options.formattingEntities = formattingEntities;
    return client.sendMessage(destinationEntity, options);
  }
  const file = await asFile(client, message);
  const options = { file, caption, ...(message.replyMarkup ? { buttons: message.replyMarkup } : {}) };
  const formattingEntities = asGramJsFormattingEntities(transformBoonbuyEntities(caption, message.entities || [], String(message.message || '')));
  if (formattingEntities.length) options.formattingEntities = formattingEntities;
  return client.sendFile(destinationEntity, options);
}
async function copyRecent(client, sourceId, destinationId, count, seen = [], transformText, shouldForward) {
  const source = await client.getEntity(String(sourceId)); const messages = (await client.getMessages(source, { limit: Math.min(500, count * 10) })).filter(Boolean).reverse();
  const groups = new Map(); const posts = [];
  for (const message of messages) { const key = message.groupedId ? String(message.groupedId) : `${message.id}`; if (!groups.has(key)) { const group = []; groups.set(key, group); posts.push(group); } groups.get(key).push(message); }
  const old = new Set(seen); const candidates = posts.filter(p => !old.has(`${sourceId}:${p.map(messageId).join('-')}`));
  const eligible = [];
  for (const post of candidates) if (typeof shouldForward !== 'function' || await shouldForward(post)) eligible.push(post);
  const selected = eligible.slice(-count);
  for (const post of selected) await republish(client, destinationId, post, transformText);
  return { copied: selected.reduce((n, p) => n + p.length, 0), publications: selected.length, keys: selected.map(p => `${sourceId}:${p.map(messageId).join('-')}`) };
}
function watchConnections(client, getConnections, onPost, onError = () => {}) {
  // The connection list is read for every event: adding or changing one
  // connection takes effect immediately without restarting the Telegram client.
  const dispatched = new Set();
  const stats = new Map();
  const dispatch = async messages => {
    const ordered = [...(messages || [])].filter(Boolean).sort((a, b) => messageId(a) - messageId(b));
    if (!ordered.length) return;
    const source = chatId(ordered[0]);
    if (!source || ordered.some(message => chatId(message) !== source)) return;
    const ids = ordered.map(messageId).filter(id => Number.isSafeInteger(id) && id > 0);
    if (!ids.length) return;
    for (const connection of getConnections() || []) {
      if (!connection?.enabled || String(connection.sourceChatId) !== source) continue;
      const connectionId = String(connection.id || connection.sourceChatId + ':' + connection.destinationChatId);
      const key = `${connectionId}:${source}:${ids.join('-')}`;
      if (dispatched.has(key)) continue;
      dispatched.add(key);
      if (dispatched.size > 5000) dispatched.delete(dispatched.values().next().value);
      const metric = stats.get(connectionId) || { detectedPosts: 0, forwardedPosts: 0, errors: 0, lastSeenAt: null, lastError: null, lastMessageIds: [] };
      metric.detectedPosts++;
      metric.lastSeenAt = new Date().toISOString();
      metric.lastMessageIds = ids;
      stats.set(connectionId, metric);
      try {
        await onPost(connection, ordered);
        metric.forwardedPosts++;
        metric.lastError = null;
      } catch (error) {
        metric.errors++;
        metric.lastError = String(error?.errorMessage || error?.message || error).slice(0, 240);
        onError(error, connection, ordered);
      }
    }
  };
  client.addEventHandler(event => {
    const message = event?.message;
    if (!message || message.groupedId) return;
    return dispatch([message]);
  }, new NewMessage({ incoming: true, outgoing: true }));
  client.addEventHandler(event => dispatch(event?.messages || []), new Album({}));
  return { getStats: () => Object.fromEntries([...stats.entries()].map(([id, value]) => [id, { ...value }])) };
}
module.exports = { Api, CustomFile, createClient, listChats, inspectDestinationPermissions, assertDestinationWritable, copyRecent, republish, watchConnections, messageId, chatId };
