'use strict';

// Telegram offsets and lengths are UTF-16 code units (JavaScript string indices),
// but neither endpoint may split a surrogate pair.
function isUtf16Boundary(text, index) {
  if (!Number.isSafeInteger(index) || index < 0 || index > text.length) return false;
  if (index === 0 || index === text.length) return true;
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  return !(before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF);
}

function telegramEntityType(entity) {
  if (typeof entity?.type === 'string') return entity.type;
  const name = entity?.className || entity?.constructor?.name;
  if (name === 'MessageEntityTextUrl') return 'text_link';
  if (name === 'MessageEntityUrl') return 'url';
  return typeof name === 'string' && /^(?:Input)?MessageEntity/.test(name) ? name : '';
}

function cloneEntity(entity, patch = {}) {
  return Object.assign(Object.create(Object.getPrototypeOf(entity)), entity, patch);
}

function sanitizeTelegramEntities(text, entities) {
  const value = String(text ?? '');
  const valid = (Array.isArray(entities) ? entities : []).filter(entity =>
    entity && telegramEntityType(entity) &&
    Number.isSafeInteger(entity.offset) && Number.isSafeInteger(entity.length) &&
    entity.length > 0 && isUtf16Boundary(value, entity.offset) &&
    isUtf16Boundary(value, entity.offset + entity.length)
  );
  // Repeated captions can produce the same entity twice. If two hidden links
  // disagree on the destination of the same label, omit that ambiguous link.
  const linkUrls = new Map();
  for (const entity of valid.filter(entity => telegramEntityType(entity) === 'text_link')) {
    const key = `${entity.offset}:${entity.length}`;
    const urls = linkUrls.get(key) || new Set();
    urls.add(entity.url);
    linkUrls.set(key, urls);
  }
  const seen = new Set();
  return valid.filter(entity => {
    if (telegramEntityType(entity) === 'text_link' && linkUrls.get(`${entity.offset}:${entity.length}`).size > 1) return false;
    const key = JSON.stringify([telegramEntityType(entity), entity.offset, entity.length, entity.url, entity.language, String(entity.custom_emoji_id ?? entity.documentId ?? ''), String(entity.user?.id ?? entity.userId ?? '')]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueOffset(text, fragment) {
  if (!fragment) return -1;
  const first = text.indexOf(fragment);
  return first >= 0 && text.indexOf(fragment, first + 1) === -1 ? first : -1;
}

// Do not blindly reuse offsets after cleaning, decoration, link replacement or
// album consolidation. Preserve an entity if its original text can be identified
// unambiguously. Never attach a hidden URL to a different or ambiguous label.
function remapTelegramEntities(sourceText, finalText, entities) {
  const source = String(sourceText ?? '');
  const target = String(finalText ?? '');
  const valid = sanitizeTelegramEntities(source, entities);
  if (source === target) return valid.map(entity => cloneEntity(entity));
  const wholeSourceOffset = uniqueOffset(target, source);
  const remapped = [];
  for (const entity of valid) {
    // Visible URL entities are rebuilt from the final text by the publisher.
    if (telegramEntityType(entity) === 'url') continue;
    const label = source.slice(entity.offset, entity.offset + entity.length);
    let offset = wholeSourceOffset >= 0
      ? wholeSourceOffset + entity.offset
      : uniqueOffset(source, label) >= 0 ? uniqueOffset(target, label) : -1;
    // Identical link labels on different product lines are safe when the
    // containing line is itself uniquely identifiable in both texts.
    if (offset < 0 && !label.includes('\n')) {
      const start = source.lastIndexOf('\n', entity.offset - 1) + 1;
      const next = source.indexOf('\n', entity.offset + entity.length);
      const line = source.slice(start, next < 0 ? source.length : next);
      const candidate = uniqueOffset(target, line);
      if (uniqueOffset(source, line) === start && candidate >= 0) offset = candidate + entity.offset - start;
    }
    if (offset >= 0) remapped.push(cloneEntity(entity, { offset }));
  }
  return sanitizeTelegramEntities(target, remapped);
}

module.exports = { isUtf16Boundary, telegramEntityType, sanitizeTelegramEntities, remapTelegramEntities };
