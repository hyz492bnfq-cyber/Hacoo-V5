'use strict';

const OLD_INVITE_VALUE = 'SASHIMI';
const NEW_INVITE_VALUE = 'IEQE8XJJY';
const BOONBUY_CTA = '🎁 GET -40% AND -30% OFF COUPONS TODAY 🎁';
const BOONBUY_REGISTER_URL = 'https://boonbuy.com/register?inviteCode=IEQE8XJJY';

function replaceInviteValue(value) {
  return String(value ?? '').replace(/=SASHIMI/g, '=IEQE8XJJY');
}

function replaceVisibleUrls(text) {
  return String(text ?? '').replace(/https?:\/\/[^\s<>"']+/giu, url => replaceInviteValue(url));
}

function entityType(entity) {
  if (entity?.type) return entity.type;
  const className = String(entity?.className || entity?.constructor?.name || '');
  if (className === 'MessageEntityTextUrl') return 'text_link';
  if (className === 'MessageEntityUrl') return 'url';
  return '';
}

function transformBoonbuyPublication(text, entities = []) {
  const original = String(text ?? '');
  const sourceEntities = Array.isArray(entities) ? entities : [];
  const hasBoonbuyEntity = sourceEntities.some(entity =>
    entity && entityType(entity) === 'text_link' && /(?:^|\.)boonbuy\.com(?:\/|$)/iu.test(String(entity.url || '').replace(/^https?:\/\//iu, ''))
  );
  let output = replaceVisibleUrls(original);
  const hasBoonbuyLink = hasBoonbuyEntity || /https?:\/\/[^\s<>"']*boonbuy\.com\//iu.test(output);
  if (hasBoonbuyLink && !output.includes(BOONBUY_CTA)) {
    output = output.trimEnd() + (output.trim() ? '\n\n' : '') + BOONBUY_CTA;
  }
  return { text: output, changed: output !== original, hasBoonbuyLink };
}

function transformBoonbuyEntities(text, entities = []) {
  const value = String(text ?? '');
  const output = (Array.isArray(entities) ? entities : []).filter(entity => entityType(entity) !== 'url').map(entity => {
    if (!entity || typeof entity !== 'object') return entity;
    const copy = Object.assign(Object.create(Object.getPrototypeOf(entity)), entity);
    const type = entityType(copy);
    if (type && !copy.type) copy.type = type;
    if (type === 'text_link' && typeof copy.url === 'string') copy.url = replaceInviteValue(copy.url);
    return copy;
  });
  // Rebuild visible URL entities from the final text so UTF-16 offsets stay valid
  // even when the invite value has a different length after replacement.
  const urlPattern = /https?:\/\/[^\s<>\"']+/giu;
  for (const match of value.matchAll(urlPattern)) {
    output.push({ type: 'url', offset: match.index, length: match[0].length });
  }
  const start = value.lastIndexOf(BOONBUY_CTA);
  if (start >= 0) {
    const alreadyLinked = output.some(entity =>
      entity?.type === 'text_link' &&
      Number(entity.offset) === start &&
      Number(entity.length) === BOONBUY_CTA.length
    );
    if (!alreadyLinked) {
      output.push({
        type: 'text_link',
        offset: start,
        length: BOONBUY_CTA.length,
        url: BOONBUY_REGISTER_URL
      });
    }
  }
  return output;
}

module.exports = {
  OLD_INVITE_VALUE,
  NEW_INVITE_VALUE,
  BOONBUY_CTA,
  BOONBUY_REGISTER_URL,
  replaceInviteValue,
  transformBoonbuyPublication,
  transformBoonbuyEntities
};
