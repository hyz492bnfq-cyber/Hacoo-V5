'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { inspectPublication } = require('./prepublication');
const { applyTextReplacements } = require('./text-replacements');
const { transformBoonbuyPublication, transformBoonbuyEntities } = require('./boonbuy-affiliate-links');
const { plannedPublicationReason } = require('./publication-moderation');
const { appendAudit } = require('./audit-log');
function schedulePath(root) { return path.join(root, 'workspace', 'scheduled-publications.json'); }
function readAll(root) { try { const v = JSON.parse(fs.readFileSync(schedulePath(root), 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } }
function writeAll(root, rows) { const file = schedulePath(root); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(rows.slice(-500), null, 2), { mode: 0o600 }); fs.renameSync(tmp, file); }
function listSchedules(root) { return readAll(root).slice(-100).reverse().map(({ text, ...rest }) => ({ ...rest, preview: String(text || '').slice(0, 160) })); }
// Read-only review projection; never use it to dispatch or retry a publication.
function listScheduleReviews(root) {
  return readAll(root).filter(row => row && ['blocked', 'uncertain'].includes(row.status)).reverse()
    .map(({ id, status, scheduledAt, text, lastError }) => ({
      id, status, scheduledAt, preview: String(text || '').slice(0, 160),
      lastError: typeof lastError === 'string' ? lastError.slice(0, 500) : null,
    }));
}

// Demande ponctuelle de l'administrateur du 23/12/2026 : retirer les 35
// vérifications déjà présentes, sans envoyer ni supprimer de message Telegram.
// Le nombre et la date de coupure interdisent de traiter un nouveau lot.
const REVIEW_CLEANUP_CUTOFF = Date.parse('2026-12-23T12:59:18Z');
const REVIEW_CLEANUP_COUNT = 35;
function dismissRequestedScheduleReviews(root) {
  const marker = path.join(root, 'workspace', 'review-cleanup-2026-12-23.json');
  if (fs.existsSync(marker)) return { status: 'already-handled', count: 0 };
  const rows = readAll(root);
  const review = rows.filter(row => row && ['blocked', 'uncertain'].includes(row.status));
  const eligible = review.length === REVIEW_CLEANUP_COUNT && rows.length <= 500 &&
    new Set(review.map(row => row.id)).size === REVIEW_CLEANUP_COUNT &&
    review.every(row => {
      const stamp = Date.parse(row.createdAt || row.scheduledAt || '');
      return typeof row.id === 'string' && row.id.length > 0 &&
        Number.isFinite(stamp) && stamp <= REVIEW_CLEANUP_CUTOFF;
    });
  const result = { status: eligible ? 'started' : 'skipped', count: review.length, at: new Date().toISOString() };
  fs.mkdirSync(path.dirname(marker), { recursive: true, mode: 0o700 });
  // Réservation exclusive : en cas de redémarrage ou de changement du lot,
  // ne jamais tenter de nettoyer automatiquement de nouvelles publications.
  try { fs.writeFileSync(marker, JSON.stringify(result), { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code === 'EEXIST') return { status: 'already-handled', count: 0 };
    throw error;
  }
  if (!eligible) {
    appendAudit(root, { type: 'requested_review_cleanup_skipped', message: 'Annulation ponctuelle ignorée : le lot ne correspond pas exactement à la demande.', details: { count: review.length, expected: REVIEW_CLEANUP_COUNT } });
    return result;
  }
  for (const row of review) {
    row.previousReviewStatus = row.status;
    row.status = 'cancelled';
    row.cancelledAt = result.at;
    row.reviewDismissedAt = result.at;
    row.reviewDismissalReason = 'Demande explicite de l’administrateur du 23/12/2026 ; aucun renvoi.';
  }
  writeAll(root, rows);
  result.status = 'cancelled';
  fs.writeFileSync(marker, JSON.stringify(result), { mode: 0o600 });
  appendAudit(root, { type: 'requested_review_cleanup_cancelled', message: 'Les 35 vérifications demandées ont été annulées sans renvoi ni suppression Telegram.', details: { count: review.length, ids: review.map(row => row.id) } });
  return result;
}

function normalizeMedia(input) {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > 100) throw new Error('Médias programmés invalides.');
  return input.map(item => {
    const type = String(item?.type || '');
    const fileId = String(item?.fileId || '');
    if (!['photo', 'video', 'document', 'animation', 'audio', 'voice', 'sticker'].includes(type) || !fileId || fileId.length > 500) throw new Error('Un média de la publication est invalide.');
    return { type, fileId, caption: String(item?.caption || '').slice(0, 1024) };
  });
}
function createSchedules(root, inputs, options = {}) {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 500) throw new Error('La file doit contenir entre 1 et 500 publications.');
  const all = readAll(root);
  if (all.length + inputs.length > 500) throw new Error('La file programmée est pleine (500 publications maximum).');
  const existingSources = new Set(all.filter(row => row.status !== 'cancelled' && row.sourceManualId).map(row => String(row.sourceManualId)));
  const batchSources = new Set(), batchHashes = [], now = Date.now();
  const rows = inputs.map(input => {
    const text = String(input?.text || '').trim();
    const media = normalizeMedia(input?.media);
    if (!text) throw new Error('Une publication sans texte ne peut pas être ajoutée à la file programmée.');
    const scheduledAt = Date.parse(input?.scheduledAt || '');
    if (!Number.isFinite(scheduledAt) || scheduledAt < now + 1000) throw new Error('Chaque publication doit être programmée au moins une seconde dans le futur.');
    const sourceManualId = String(input?.sourceManualId || '').slice(0, 500);
    if (sourceManualId && (existingSources.has(sourceManualId) || batchSources.has(sourceManualId))) throw new Error('Une publication sélectionnée est déjà dans la file programmée.');
    if (sourceManualId) batchSources.add(sourceManualId);
    const qc = inspectPublication({ text }, { ...options, recentHashes: [...(options.recentHashes || []), ...batchHashes] });
    if (!qc.ok) throw new Error(`Contrôle avant publication refusé : ${qc.errors.join(' ')}`);
    batchHashes.push(qc.contentHash);
    const targetChannel = String(input?.targetChannel || options.defaultChannel || '');
    if (!targetChannel) throw new Error('Aucun canal de publication autorisé.');
    return { id: crypto.randomBytes(10).toString('hex'), createdAt: new Date().toISOString(), scheduledAt: new Date(scheduledAt).toISOString(), status: 'scheduled', text, media, sourceManualId: sourceManualId || null, contentHash: qc.contentHash, quality: qc, targetChannel, attempts: 0, sentMessageIds: [], lastError: null };
  });
  all.push(...rows); writeAll(root, all);
  appendAudit(root, { type: 'publication_batch_scheduled', message: 'Publications ajoutées à la file programmée.', details: { count: rows.length, ids: rows.map(row => row.id), targetChannel: rows[0].targetChannel } });
  return rows.map(({ text: _text, media: _media, ...safe }) => safe);
}
function createSchedule(root, input, options = {}) { return createSchedules(root, [input], options)[0]; }
async function sendOneScheduledMedia(bot, channel, item, caption) {
  const options = caption && item.type !== 'sticker' ? { caption, caption_entities: transformBoonbuyEntities(caption, []) } : {};
  switch (item.type) {
    case 'photo': return bot.api.sendPhoto(channel, item.fileId, options);
    case 'video': return bot.api.sendVideo(channel, item.fileId, options);
    case 'document': return bot.api.sendDocument(channel, item.fileId, options);
    case 'animation': return bot.api.sendAnimation(channel, item.fileId, options);
    case 'audio': return bot.api.sendAudio(channel, item.fileId, options);
    case 'voice': return bot.api.sendVoice(channel, item.fileId, options);
    case 'sticker': return bot.api.sendSticker(channel, item.fileId);
    default: throw new Error('Type de média programmé non pris en charge.');
  }
}
async function sendScheduledRow(bot, row) {
  const media = Array.isArray(row.media) ? row.media : [];
  if (!media.length) {
    const sent = await bot.api.sendMessage(row.targetChannel, row.text, { entities: transformBoonbuyEntities(row.text, []), link_preview_options: { is_disabled: false } });
    return sent?.message_id ? [sent.message_id] : [];
  }
  const sentIds = [];
  if (media[0]?.type === 'sticker' && row.text) {
    const textMessage = await bot.api.sendMessage(row.targetChannel, row.text, { entities: transformBoonbuyEntities(row.text, []), link_preview_options: { is_disabled: false } });
    if (textMessage?.message_id) sentIds.push(textMessage.message_id);
  }
  const albumCompatible = media.length >= 2 && (media.every(item => ['photo', 'video'].includes(item.type)) || media.every(item => item.type === 'document') || media.every(item => item.type === 'audio'));
  if (albumCompatible) {
    for (let offset = 0; offset < media.length; offset += 10) {
      const chunk = media.slice(offset, offset + 10);
      if (chunk.length === 1) {
        const sent = await sendOneScheduledMedia(bot, row.targetChannel, chunk[0], offset === 0 ? row.text : chunk[0].caption);
        if (sent?.message_id) sentIds.push(sent.message_id);
        continue;
      }
      const payload = chunk.map((item, index) => {
        const entry = { type: item.type, media: item.fileId };
        const caption = offset === 0 && index === 0 ? row.text : item.caption;
        if (caption) {
          entry.caption = caption;
          if (offset === 0 && index === 0) entry.caption_entities = transformBoonbuyEntities(caption, []);
        }
        return entry;
      });
      const result = await bot.api.sendMediaGroup(row.targetChannel, payload);
      for (const sent of result || []) if (sent?.message_id) sentIds.push(sent.message_id);
    }
    return sentIds;
  }
  for (let index = 0; index < media.length; index++) {
    const sent = await sendOneScheduledMedia(bot, row.targetChannel, media[index], index === 0 ? row.text : media[index].caption);
    if (sent?.message_id) sentIds.push(sent.message_id);
  }
  return sentIds;
}
function cancelSchedule(root, id) { const rows = readAll(root); const row = rows.find(x => x.id === id); if (!row) return { ok: false, reason: 'Publication introuvable.' }; if (!['scheduled', 'blocked'].includes(row.status)) return { ok: false, reason: `Annulation impossible depuis l’état ${row.status}.` }; row.status = 'cancelled'; row.cancelledAt = new Date().toISOString(); writeAll(root, rows); appendAudit(root, { type: 'publication_cancelled', message: 'Publication programmée annulée.', details: { id } }); return { ok: true }; }
async function processDueSchedules({ rootDir, bot, data, allowedChannels, notifyAdmin = async () => {}, settingsForChannel = () => data || {} }) {
  const rows = readAll(rootDir); let changed = false; const now = Date.now();
  for (const row of rows) {
    if (row.status !== 'scheduled' || Date.parse(row.scheduledAt) > now) continue;
    if (!allowedChannels.includes(String(row.targetChannel))) { row.status = 'blocked'; row.lastError = 'Canal cible non autorisé par la configuration actuelle.'; changed = true; continue; }
    // Les remplacements de texte configurés s'appliquent à l'envoi : le texte stocké reste intact et le message publié utilise la version remplacée.
    const settings = settingsForChannel(row.targetChannel) || {};
    const replacedText = applyTextReplacements(row.text, settings.textReplacements).text;
    const sentText = transformBoonbuyPublication(replacedText).text;
    const reason = plannedPublicationReason({ ...row, text: sentText, entities: transformBoonbuyEntities(sentText, []) }, settings);
    if (reason) { row.status = 'blocked'; row.lastError = reason; changed = true; continue; }
    const qc = inspectPublication({ text: sentText }, { bannedWords: settings.bannedWords, blockedPhrases: settings.blockedPhrases, recentHashes: (data?.publishedHashes || []).slice(-100) });
    if (!qc.ok) { row.status = 'blocked'; row.lastError = qc.errors.join(' ').slice(0, 500); changed = true; appendAudit(rootDir, { type: 'scheduled_publication_blocked', message: 'Contrôle qualité avant publication bloquant.', details: { id: row.id, errors: qc.errors } }); await notifyAdmin(`Publication programmée bloquée (${row.id}) : ${row.lastError}`); break; }
    // Persist the sending state before the external side effect. After a crash it becomes uncertain, never auto-retried.
    row.status = 'sending'; row.sendingAt = new Date().toISOString(); row.attempts = Number(row.attempts || 0) + 1; changed = true; writeAll(rootDir, rows);
    try {
      const sentIds = await sendScheduledRow(bot, { ...row, text: sentText });
      row.status = 'sent'; row.sentAt = new Date().toISOString(); row.sentMessageIds = sentIds; row.lastError = null;
      // Le hash du texte réellement envoyé (avec remplacements) sert au dédoublonnage; le hash d'origine est conservé.
      data.publishedHashes = [...(data.publishedHashes || []).filter(h => h !== row.contentHash && h !== qc.contentHash), row.contentHash, qc.contentHash].slice(-500);
      appendAudit(rootDir, { type: 'scheduled_publication_sent', message: 'Publication programmée envoyée.', details: { id: row.id, targetChannel: row.targetChannel, messageId: sentIds[0] || null, messageIds: sentIds, contentHash: row.contentHash } });
    } catch (error) {
      row.status = 'uncertain'; row.lastError = String(error?.message || error).slice(0, 300); row.failedAt = new Date().toISOString();
      appendAudit(rootDir, { type: 'scheduled_publication_uncertain', message: 'Résultat d’envoi incertain; renvoi automatique interdit pour éviter un doublon.', details: { id: row.id, reason: row.lastError } });
      await notifyAdmin(`Publication programmée à vérifier manuellement (${row.id}). L’envoi peut avoir réussi; aucun renvoi automatique ne sera tenté.`);
    }
    changed = true;
    break; // au plus une tentative d’envoi par cycle, pour limiter les rafales
  }
  if (changed) writeAll(rootDir, rows);
  return { changed };
}
function recoverSendingSchedules(rootDir) { const rows = readAll(rootDir); let count = 0; for (const row of rows) if (row.status === 'sending') { row.status = 'uncertain'; row.lastError = 'Arrêt détecté pendant la tentative d’envoi; vérification manuelle requise.'; count++; } if (count) writeAll(rootDir, rows); return count; }
module.exports = { dismissRequestedScheduleReviews, createSchedule, createSchedules, listSchedules, listScheduleReviews, cancelSchedule, processDueSchedules, recoverSendingSchedules };
