'use strict';

function isPromoPlaceholderLine(value) {
  const line = String(value || '').trim();
  if (!line) return false;
  return /(?:code\s*promo|promo(?:tionnel)?\s*code|promo\s*code|coupon|code\s*de\s*réduction|code\s*réduction|use\s*code|discount\s*code)\s*(?:[-–—]?\s*\d{1,3}\s*%?)?\s*[:：]\s*$/iu.test(line);
}

function isExistingPromoLine(value) {
  const line = String(value || '').trim();
  if (!line || isPromoPlaceholderLine(line)) return false;
  // A promo label counts as an existing coupon only when a code actually
  // follows the colon. A bare "Coupon -15% :" is just an empty placeholder.
  if (/(?:code\s*promo|promo(?:tionnel)?\s*code|promo\s*code|coupon|code\s*de\s*réduction|code\s*réduction|use\s*code|discount\s*code)\s*(?:[-–—]?\s*\d{1,3}\s*%?)?\s*[:：]\s*[A-Z0-9][A-Z0-9_-]{1,}/iu.test(line)) return true;
  // Hacoo posts often use the compact format "Code –15% : M2REPS".
  // Recognize hyphen, en dash and em dash so the formatter avoids duplicates.
  if (/\bcode\s*[-–—]?\s*\d{1,3}\s*%?\s*[:：]\s*\S+/iu.test(line)) return true;
  const knownCodes = ['M2REPS', 'LINKCREW10', 'REAL150', '560RIL'];
  const normalized = line.replace(/[🎁🎟️🔥✨👉🏼⭐️:：\s]/gu, '').toUpperCase();
  return knownCodes.some(code => normalized === code || normalized === `-${code}`);
}

function hasExistingPromoLine(lines, titleIndex = -1) {
  return (lines || []).some((line, index) => index !== titleIndex && isExistingPromoLine(line));
}

module.exports = { isPromoPlaceholderLine, isExistingPromoLine, hasExistingPromoLine };
