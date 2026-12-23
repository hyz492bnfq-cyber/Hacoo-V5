'use strict';

const OLD_INVITE_VALUE = 'SASHIMI';
const NEW_INVITE_VALUE = 'IEQE8XJJY';
const BOONBUY_CTA = '🎁 GET -40% AND -30% OFF COUPONS TODAY 🎁';
const BOONBUY_REGISTER_URL = 'https://boonbuy.com/register?inviteCode=IEQE8XJJY';


const LOVEGO_BUY_CTA = '🎁 INSCRIVEZ-VOUS ICI POUR AVOIR 450€ DE RÉDUCTION SUR LES LIVRAISONS🎁';
const LOVEGO_BUY_REGISTER_URL = 'https://lovegobuy.com/login/signup/?invite_code=U652I0';

function lineLabel(text, label) {
  const pattern = new RegExp('^[ \\t]*(?:🔗[ \\t]*)?(' + label + ')(?:[ \\t]+(https?://[^\\s]+))?[ \\t]*$', 'imu');
  const matches = [...String(text).matchAll(new RegExp(pattern.source, 'gimu'))];
  if (matches.length !== 1) return null;
  const match = matches[0];
  return { start: match.index, end: match.index + match[0].length, labelOffset: match.index + match[0].indexOf(match[1]), label: match[1], url: match[2] };
}

function getWeidianId(url) {
  try {
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol) || !['weidian.com', 'www.weidian.com'].includes(parsed.hostname.toLowerCase()) || parsed.pathname !== '/item.html') return null;
    const ids = [...parsed.searchParams].filter(([key]) => key.toLowerCase() === 'itemid').map(([, value]) => value);
    return ids.length === 1 && /^\d+$/.test(ids[0]) ? ids[0] : null;
  } catch { return null; }
}

function universalWeidian(text, entities) {
  const line = lineLabel(text, 'Universal Link');
  if (!line) return null;
  const urls = new Set();
  if (line.url) urls.add(line.url);
  for (const entity of entities || []) {
    if (entityType(entity) !== 'text_link') continue;
    const start = Number(entity.offset), end = start + Number(entity.length);
    if (start >= line.start && end <= line.end && start <= line.labelOffset && end >= line.labelOffset + line.label.length) urls.add(entity.url);
  }
  if (urls.size !== 1) return null;
  const [url] = urls;
  const id = getWeidianId(url);
  return id ? { id, url } : null;
}

function isBoonbuyTemplate(text) {
  return Boolean(lineLabel(text, 'Boonbuy Link') && lineLabel(text, 'Universal Link'));
}

function isLovegobuyTemplate(text) {
  return Boolean(lineLabel(text, 'Lovegobuy') && lineLabel(text, 'Universal Link') && text.includes('INSCRIVEZ-VOUS ICI POUR AVOIR 450€ DE RÉDUCTION SUR LES LIVRAISONS'));
}

function convertBoonbuyTemplate(text, entities) {
  if (!isBoonbuyTemplate(text)) return null;
  const universal = universalWeidian(text, entities);
  if (!universal) return text;
  const boon = lineLabel(text, 'Boonbuy Link');
  const direct = lineLabel(text, 'Universal Link');
  const edits = [
    { ...boon, replacement: '🔗 Lovegobuy' },
    ...(direct.url ? [{ ...direct, replacement: '🔗 Universal Link' }] : [])
  ].sort((a, b) => b.start - a.start);
  let result = text;
  for (const edit of edits) result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  if (result.includes(BOONBUY_CTA)) result = result.replace(BOONBUY_CTA, LOVEGO_BUY_CTA);
  else if (!result.includes(LOVEGO_BUY_CTA)) result = result.trimEnd() + '\n\n' + LOVEGO_BUY_CTA;
  return result;
}

function templateEntities(text, entities, sourceText, sourceEntities) {
  if (!isLovegobuyTemplate(text)) return null;
  const universal = universalWeidian(sourceText, sourceEntities) || universalWeidian(text, entities);
  if (!universal) return null;
  const loveLine = lineLabel(text, 'Lovegobuy'), universalLine = lineLabel(text, 'Universal Link');
  const cta = text.includes(LOVEGO_BUY_CTA) ? LOVEGO_BUY_CTA : 'INSCRIVEZ-VOUS ICI POUR AVOIR 450€ DE RÉDUCTION SUR LES LIVRAISONS';
  const ranges = [
    { offset: loveLine.labelOffset, length: loveLine.label.length, url: 'https://www.lovegobuy.com/product?shop_type=weidian&id=' + universal.id + '&invite_code=U652I0' },
    { offset: universalLine.labelOffset, length: universalLine.label.length, url: universal.url },
    { offset: text.indexOf(cta), length: cta.length, url: LOVEGO_BUY_REGISTER_URL }
  ];
  // Rebuild hyperlinks at the final UTF-16 offsets. Preserve unrelated entities.
  const output = (entities || []).filter(entity => {
    if (entityType(entity) !== 'text_link' && entityType(entity) !== 'url') return true;
    const start = Number(entity.offset), end = start + Number(entity.length);
    return !ranges.some(range => start < range.offset + range.length && end > range.offset);
  });
  for (const range of ranges) output.push({ type: 'text_link', ...range });
  return output;
}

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
  const converted = convertBoonbuyTemplate(original, sourceEntities);
  if (converted !== null) return { text: converted, changed: converted !== original, hasBoonbuyLink: converted === original };
  if (isLovegobuyTemplate(original)) return { text: original, changed: false, hasBoonbuyLink: false };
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

function transformBoonbuyEntities(text, entities = [], sourceText = text, sourceEntities = entities) {
  const value = String(text ?? '');
  // GramJS passes the original entities, unlike the Bot API path which remaps them first.
  if (isLovegobuyTemplate(value) && sourceText !== value && entities === sourceEntities) {
    entities = entities.flatMap(entity => {
      if (!entity || !Number.isInteger(Number(entity.offset)) || !Number.isInteger(Number(entity.length))) return [];
      const label = String(sourceText).slice(Number(entity.offset), Number(entity.offset) + Number(entity.length));
      const offset = value.indexOf(label);
      if (!label || offset < 0 || value.indexOf(label, offset + 1) >= 0 || String(sourceText).indexOf(label) !== Number(entity.offset)) return [];
      return [Object.assign(Object.create(Object.getPrototypeOf(entity)), entity, { offset })];
    });
  }
  const converted = templateEntities(value, entities, sourceText, sourceEntities);
  if (converted) {
    for (const match of value.matchAll(/https?:\/\/[^\s<>"']+/giu)) {
      if (!converted.some(entity => entityType(entity) === 'url' && entity.offset === match.index && entity.length === match[0].length))
        converted.push({ type: 'url', offset: match.index, length: match[0].length });
    }
    return converted;
  }
  if (isBoonbuyTemplate(value) || isLovegobuyTemplate(value)) return entities;
  const output = (Array.isArray(entities) ? entities : []).filter(entity => entityType(entity) !== 'url').map(entity => {
    if (!entity || typeof entity !== 'object') return entity;
    const copy = Object.assign(Object.create(Object.getPrototypeOf(entity)), entity);
    const type = entityType(copy);
    if (type === 'text_link' && typeof copy.url === 'string') copy.url = replaceInviteValue(copy.url);
    return copy;
  });
  // Rebuild visible URL entities from the final text so UTF-16 offsets stay valid
  // even when the invite value has a different length after replacement.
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
  LOVEGO_BUY_CTA,
  LOVEGO_BUY_REGISTER_URL,
  isBoonbuyTemplate,
  isLovegobuyTemplate,
  replaceInviteValue,
  transformBoonbuyPublication,
  transformBoonbuyEntities
};
