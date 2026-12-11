'use strict';

const PROMO_LABEL = '(?:code\\s*promo|promo(?:tionnel)?\\s*code|promo\\s*code|coupon|code\\s*de\\s*réduction|code\\s*réduction|use\\s*code|discount\\s*code)';
const PROMO_RATE = '(?:[-–—]?\\s*\\d{1,3}\\s*%?)?';
const PROMO_COLONS = '[:：](?:\\s*[:：])*';

function isPromoPlaceholderLine(value) {
  const line = String(value || '').trim();
  if (!line) return false;
  return new RegExp(PROMO_LABEL + '\\s*' + PROMO_RATE + '\\s*' + PROMO_COLONS + '\\s*$', 'iu').test(line);
}

function isExistingPromoLine(value) {
  const line = String(value || '').trim();
  if (!line || isPromoPlaceholderLine(line)) return false;

  // Coupon labels may contain repeated colons in imported Telegram posts,
  // for example: "coupon-15%: : M2REPS".
  const labelledCode = new RegExp(
    PROMO_LABEL + '\\s*' + PROMO_RATE + '\\s*' + PROMO_COLONS + '\\s*[A-Z0-9][A-Z0-9_-]{1,}',
    'iu'
  );
  if (labelledCode.test(line)) return true;

  // Hacoo compact format: "Code –15% : M2REPS".
  if (new RegExp('\\bcode\\s*[-–—]?\\s*\\d{1,3}\\s*%?\\s*' + PROMO_COLONS + '\\s*\\S+', 'iu').test(line)) return true;

  const knownCodes = ['M2REPS', 'LINKCREW10', 'REAL150', '560RIL'];
  const normalized = line.replace(/[🎁🎟️🔥✨👉🏼⭐️:：\\s]/gu, '').toUpperCase();
  return knownCodes.some(code => normalized === code || normalized === '-' + code);
}

function getPromoCodeFromLine(value) {
  const line = String(value || '').trim();
  if (!isExistingPromoLine(line)) return '';
  const separatorIndex = Math.max(line.lastIndexOf(':'), line.lastIndexOf('：'));
  if (separatorIndex >= 0) {
    const match = line.slice(separatorIndex + 1).trim().match(/^([A-Z0-9][A-Z0-9_-]*)/iu);
    if (match) return match[1].toUpperCase();
  }
  const normalized = line.replace(/[🎁🎟️🔥✨👉🏼⭐️:：\\s]/gu, '').toUpperCase();
  const knownCodes = ['M2REPS', 'LINKCREW10', 'REAL150', '560RIL'];
  return knownCodes.find(code => normalized === code || normalized === '-' + code) || '';
}

function hasExistingPromoLine(lines, titleIndex = -1) {
  return (lines || []).some((line, index) => index !== titleIndex && isExistingPromoLine(line));
}

module.exports = { isPromoPlaceholderLine, isExistingPromoLine, hasExistingPromoLine, getPromoCodeFromLine };
