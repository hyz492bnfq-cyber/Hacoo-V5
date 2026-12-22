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

function sanitizeTelegramEntities(text, entities) {
  const value = String(text ?? '');
  const valid = (Array.isArray(entities) ? entities : []).filter(entity =>
    entity && typeof entity.type === 'string' && entity.type.length > 0 &&
    Number.isSafeInteger(entity.offset) && Number.isSafeInteger(entity.length) &&
    entity.length > 0 && isUtf16Boundary(value, entity.offset) &&
    isUtf16Boundary(value, entity.offset + entity.length)
  );
  // Repeated captions can produce the same entity twice. If two hidden links
  // disagree on the destination of the same label, omit that ambiguous link.
  const linkUrls = new Map();
  for (const entity of valid.filter(entity => entity.type === 'text_link')) {
    const key = `${entity.offset}:${entity.length}`;
    const urls = linkUrls.get(key) || new Set();
    urls.add(entity.url);
    linkUrls.set(key, urls);
  }
  const seen = new Set();
  return valid.filter(entity => {
    if (entity.type === 'text_link' && linkUrls.get(`${entity.offset}:${entity.length}`).size > 1) return false;
    const key = JSON.stringify([entity.type, entity.offset, entity.length, entity.url, entity.language, entity.custom_emoji_id, entity.user?.id]);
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
  if (source === target) return valid.map(entity => ({ ...entity }));
  const wholeSourceOffset = uniqueOffset(target, source);
  const remapped = [];
  for (const entity of valid) {
    // Visible URL entities are rebuilt from the final text by the publisher.
    if (entity.type === 'url') continue;
    const label = source.slice(entity.offset, entity.offset + entity.length);
    const offset = wholeSourceOffset >= 0
      ? wholeSourceOffset + entity.offset
      : uniqueOffset(source, label) >= 0 ? uniqueOffset(target, label) : -1;
    if (offset >= 0) remapped.push({ ...entity, offset });
  }
  return sanitizeTelegramEntities(target, remapped);
}

module.exports = { isUtf16Boundary, sanitizeTelegramEntities, remapTelegramEntities };
