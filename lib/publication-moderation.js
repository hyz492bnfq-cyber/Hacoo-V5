'use strict';

const { telegramEntityType, sanitizeTelegramEntities } = require('./telegram-entities');

const list = value => Array.isArray(value) ? value : [];
const entityKind = e => ({
  MessageEntityHashtag: 'hashtag', MessageEntityMention: 'mention',
  MessageEntityMentionName: 'text_mention', InputMessageEntityMentionName: 'text_mention'
}[telegramEntityType(e)] || telegramEntityType(e));

// Match URLs before hashtags/mentions: their fragment and user-info are not
// Telegram hashtags or mentions. Bare URLs already tagged by Telegram are
// included below, as are text links with an invisible destination.
function visibleLinks(text) {
  return [...String(text || '').matchAll(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.|t\.me\/|telegram\.me\/)[^\s<>"'()\[\]{}\p{Extended_Pictographic}]+/giu)]
    .map(m => ({ url: m[0], start: m.index, end: m.index + m[0].length }));
}
function urlHost(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.hostname.toLowerCase().replace(/\.$/, '') : '';
  } catch { return ''; }
}
function domainMatches(host, domain) {
  const target = urlHost(domain).replace(/^www\./, '');
  return Boolean(host && target && (host === target || host.endsWith('.' + target)));
}
function maskedText(text, spans) {
  // Preserve UTF-16 offsets even when an emoji is present in a URL.
  const chars = text.split('');
  for (const {start, end} of spans) for (let i = start; i < end; i++) chars[i] = ' ';
  return chars.join('');
}
function allVisibleLinks(text) {
  const spans = visibleLinks(text);
  // A new bare link may not have a Telegram entity yet (e.g. after a footer
  // or manual edit). Recognize domain-shaped links, with or without a path.
  for (const m of maskedText(text, spans).matchAll(/(?<![\p{L}\p{N}_@.-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]+)(?=$|[^\p{L}\p{N}_-])(?:[/:?#][^\s<>"'()\[\]{}\p{Extended_Pictographic}]*)?/giu)) {
    if (!/\.(?:jpg|jpeg|png|gif|webp|pdf|zip|mp4|mp3|docx|xlsx)$/i.test(m[0])) spans.push({ url: m[0], start: m.index, end: m.index + m[0].length });
  }
  return spans;
}
function hashtagSpans(text, urls = allVisibleLinks(text)) {
  return [...maskedText(text, urls).matchAll(/[#＃][\p{L}\p{M}\p{N}_]+/gu)]
    .map(m => ({ start: m.index, end: m.index + m[0].length }));
}
function stripHashtags(value) {
  const text = String(value || '');
  let out = text;
  for (const {start, end} of hashtagSpans(text).reverse()) out = out.slice(0, start) + out.slice(end);
  return out;
}
function normalizedWords(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}|\p{Cf}/gu, '').toLowerCase()
    .replace(/https?:\/\/\S+|www\.\S+/giu, ' url ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
function publicationSignals(message) {
  const text = String(message?.text || message?.caption || message?.message || '');
  const rawEntities = message?.text !== undefined && message?.text !== ''
    ? message.entities : (message?.caption_entities || message?.entities);
  const entities = sanitizeTelegramEntities(text, rawEntities);
  const spans = allVisibleLinks(text);
  const links = spans.map(x => x.url);
  for (const e of entities) {
    if (entityKind(e) === 'url') {
      const url = text.slice(e.offset, e.offset + e.length);
      links.push(url); spans.push({ start: e.offset, end: e.offset + e.length });
    }
    if (entityKind(e) === 'text_link') links.push(String(e.url || ''));
  }
  for (const row of list(message?.reply_markup?.inline_keyboard)) {
    for (const button of list(row)) if (button?.url || button?.login_url?.url || button?.web_app?.url) links.push(button.url || button.login_url?.url || button.web_app.url);
  }
  for (const row of list(message?.replyMarkup?.rows)) {
    for (const button of list(row?.buttons)) if (button?.url) links.push(String(button.url));
  }
  const plain = maskedText(text, spans);
  const normalized = plain.normalize('NFKC').replace(/\p{Cf}/gu, '');
  return {
    text, plain, links,
    hashtag: entities.some(e => entityKind(e) === 'hashtag') || /#[\p{L}\p{M}\p{N}_]+/u.test(normalized),
    mention: entities.some(e => ['mention', 'text_mention'].includes(entityKind(e))) || /@[a-z0-9_]{4,}/iu.test(normalized)
  };
}
function textModerationReason(message, settings) {
  const { text, plain, links, hashtag, mention } = publicationSignals(message);
  if (settings.hashtags && hashtag) return 'Hashtag interdit';
  if (settings.dashLines && text.split('\n').some(line => /^\s*-\s+/.test(line))) return 'Ligne commençant par un tiret';
  const allowed = host => list(settings.allowedDomains).some(domain => domainMatches(host, domain));
  const hosts = links.map(urlHost);
  if (settings.blockLinks && hosts.some(host => !allowed(host))) return 'Lien interdit';
  if (settings.blockMentions && mention) return 'Mention interdite';
  const plainHosts = [...plain.matchAll(/(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}]+/gu)].map(m => urlHost(m[0]));
  for (const domain of list(settings.blockedDomains)) {
    // Match the actual hostname, never a permitted domain in the path/query of
    // an unrelated link. Preserve the existing plain-text domain prohibition.
    if ([...hosts, ...plainHosts].some(host => domainMatches(host, domain) && !allowed(host))) return 'Domaine interdit : ' + domain;
  }
  const normalizedText = ' ' + normalizedWords(text) + ' ';
  for (const phrase of [...list(settings.bannedWords), ...list(settings.blockedPhrases)]) {
    const normalized = normalizedWords(phrase);
    if (normalized && normalizedText.includes(' ' + normalized + ' ')) return 'Expression interdite : ' + phrase;
  }
  return null;
}
function moderationReason(message, settings) {
  if (settings.blockForwarded && (message.forward_origin || message.forward_date || message.forward_from || message.forward_from_chat || message.is_automatic_forward)) return 'Message transféré';
  if (message.photo && settings.allowPhotos === false) return 'Photos désactivées';
  if ((message.video || message.animation || message.video_note) && settings.allowVideos === false) return 'Vidéos désactivées';
  if (message.document && settings.allowDocuments === false) return 'Documents désactivés';
  if (!(message.photo || message.video || message.animation || message.video_note || message.document || message.audio || message.voice || message.sticker || message.poll || message.location || message.contact || message.dice) && (message.text || message.caption) && settings.allowText === false) return 'Messages texte désactivés';
  return textModerationReason(message, settings);
}
class PublicationRuleError extends Error {
  constructor(reason) { super('Publication bloquée : ' + reason); this.name = 'PublicationRuleError'; this.code = 400; }
}
function assertPublicationTextAllowed(message, settings) {
  const reason = textModerationReason(message, settings);
  if (reason) throw new PublicationRuleError(reason);
}
function plannedPublicationReason(row, settings) {
  const media = list(row.media);
  if (!media.length || media[0]?.type === 'sticker' && row.text) {
    const reason = moderationReason({ text: row.text, entities: row.entities }, settings);
    if (reason || !media.length) return reason;
  }
  for (let i = 0; i < media.length; i++) {
    const m = media[i];
    const reason = moderationReason({ [m.type]: true, caption: i === 0 ? row.text : m.caption,
      caption_entities: i === 0 ? row.entities : m.entities }, settings);
    if (reason) return reason;
  }
  return null;
}
module.exports = { plannedPublicationReason, moderationReason, textModerationReason, assertPublicationTextAllowed, PublicationRuleError, stripHashtags, publicationSignals };
