'use strict';

const OLD_INVITE_VALUE = 'SASHIMI';
const NEW_INVITE_VALUE = 'IEQE8XJJY';
const BOONBUY_CTA = '🎁 GET -40% AND -30% OFF COUPONS TODAY 🎁';
const BOONBUY_REGISTER_URL = 'https://boonbuy.com/register?inviteCode=IEQE8XJJY';

function replaceInviteValue(value) {
  return String(value ?? '');
}

function replaceLovegobuyInvite(url) {
  const value = String(url ?? '');
  if (!/^https?:\/\/(?:www\.)?lovegobuy\.com(?:\/|[?#]|$)/iu.test(value)) return value;
  const hash = value.indexOf('#');
  const head = hash < 0 ? value : value.slice(0, hash);
  const tail = hash < 0 ? '' : value.slice(hash);
  const query = head.indexOf('?');
  if (query < 0) return value;
  return head.slice(0, query + 1) + head.slice(query + 1).replace(/(^|&)invite_code=[^&]*/g, '$1invite_code=U652I0') + tail;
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
  let output = original.replace(/https?:\/\/[^\s<>"']+/giu, replaceLovegobuyInvite);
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
    if (entityType(copy) === 'text_link' && typeof copy.url === 'string') copy.url = replaceLovegobuyInvite(copy.url);
    return copy;
  });
  // Rebuild visible URL entities from the final text so UTF-16 offsets stay valid
  // after other publication transformations.
  const urlPattern = /https?:\/\/[^\s<>"']+/giu;
  for (const match of value.matchAll(urlPattern)) {
    output.push({ type: 'url', offset: match.index, length: match[0].length });
  }
  const start = value.lastIndexOf(BOONBUY_CTA);
  if (start >= 0) {
    const alreadyLinked = output.some(entity =>
      entityType(entity) === 'text_link' &&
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
