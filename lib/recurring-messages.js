'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MINUTE = 60000;
const MAX_INTERVAL = 365 * 24 * 60;
const MAX_RULES = 250;
const STATUSES = new Set(['active', 'paused', 'sending', 'uncertain', 'blocked', 'finished']);

function invalid(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function mediaFromPublication(item) {
  const messages = [...(item?.messages || [])].sort((a, b) => a.message_id - b.message_id)
    .filter(m => !(m.text && !m.photo && !m.video && !m.document && !m.animation && !m.audio && !m.voice && !m.sticker));
  const media = messages.map(m => m.photo?.length
    ? { type: 'photo', fileId: m.photo.at(-1)?.file_id }
    : m.video?.file_id ? { type: 'video', fileId: m.video.file_id } : null);
  // One Telegram API call per occurrence, including an album (2–10 items).
  if (!media.length || media.length > 10 || media.some(m => !m || !m.fileId)) return [];
  return media;
}

function normalizeInput(input, media, now) {
  if (typeof input?.text !== 'string' || /\u0000/.test(input.text) ||
      (!input.text.trim() && !media.length) || input.text.length > (media.length ? 1024 : 4096)) {
    throw invalid(media.length ? 'Légende invalide (1 024 caractères maximum).' : 'Saisis un message de 1 à 4 096 caractères.');
  }
  if (!Array.isArray(media) || media.length > 10 || media.some(m => !['photo', 'video'].includes(m.type) || typeof m.fileId !== 'string' || !m.fileId)) {
    throw invalid('Médias invalides.');
  }
  const intervalMinutes = input.intervalMinutes;
  if (!Number.isSafeInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > MAX_INTERVAL) {
    throw invalid('Choisis une fréquence entière de 1 minute à 365 jours.');
  }
  const firstAt = input.firstAt ? Date.parse(input.firstAt) : now + intervalMinutes * MINUTE;
  const endAt = input.endAt ? Date.parse(input.endAt) : null;
  if (!Number.isFinite(firstAt) || firstAt <= now) throw invalid('Le premier envoi doit être dans le futur.');
  if (endAt !== null && (!Number.isFinite(endAt) || endAt < firstAt)) throw invalid('La fin doit être après ou au premier envoi.');
  return { text: input.text, media: media.map(m => ({ type: m.type, fileId: m.fileId })),
    intervalMinutes, nextAt: firstAt, endAt };
}

function readRules(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.some(r => !r || typeof r.id !== 'string' || !STATUSES.has(r.status) ||
    !Number.isSafeInteger(r.intervalMinutes) || r.intervalMinutes < 1 || r.intervalMinutes > MAX_INTERVAL ||
    !Number.isFinite(r.nextAt) || typeof r.targetChannel !== 'string' || typeof r.text !== 'string' ||
    !Array.isArray(r.media) || r.media.length > 10 || r.media.some(m => !m || !['photo', 'video'].includes(m.type) || typeof m.fileId !== 'string' || !m.fileId)) ||
    new Set(rows.map(r => r.id)).size !== rows.length) throw new Error('Fichier des messages récurrents invalide : aucun envoi.');
  return rows;
}

function writeRules(file, rows) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(rows));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, file);
    // Persist the rename on hosts that support directory fsync.
    try { const d = fs.openSync(dir, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch {}
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function sameRule(a, b) {
  return a.targetChannel === b.targetChannel && a.intervalMinutes === b.intervalMinutes &&
    a.text === b.text && JSON.stringify(a.media) === JSON.stringify(b.media) && a.status !== 'finished';
}

async function sendOccurrence(bot, row) {
  const { media, targetChannel, text } = row;
  let result;
  // No parse_mode or reconstructed offsets: Telegram detects plain links itself.
  if (!media.length) result = [await bot.api.sendMessage(targetChannel, text)];
  else if (media.length === 1) {
    const m = media[0], options = text ? { caption: text } : {};
    result = [await (m.type === 'photo' ? bot.api.sendPhoto(targetChannel, m.fileId, options) : bot.api.sendVideo(targetChannel, m.fileId, options))];
  } else {
    result = await bot.api.sendMediaGroup(targetChannel, media.map((m, i) => ({
      type: m.type, media: m.fileId, ...(i === 0 && text ? { caption: text } : {})
    })));
  }
  if (!Array.isArray(result) || result.length !== Math.max(1, media.length) ||
      result.some(m => !Number.isSafeInteger(m?.message_id) || m.message_id <= 0)) throw new Error('Confirmation Telegram incomplète.');
  return result.map(m => m.message_id);
}

function createRecurringStore(file, clock = Date.now) {
  let running = false;
  function recover() {
    if (running) return 0;
    const rows = readRules(file);
    let count = 0;
    for (const row of rows) if (row.status === 'sending') {
      row.status = 'uncertain';
      row.lastError = 'Envoi interrompu ou confirmation non sauvegardée. Vérifie le canal avant de reprendre au prochain créneau.';
      count++;
    }
    if (count) writeRules(file, rows);
    return count;
  }
  function list() {
    return readRules(file).map(({ media, ...r }) => ({ ...r, mediaCount: media.length }));
  }
  function create(input, channels, media = []) {
    const rows = readRules(file), now = clock();
    const settings = normalizeInput(input, media, now);
    const targets = input.targetChannels;
    if (!Array.isArray(targets) || !targets.length || targets.some(t => typeof t !== 'string' || !channels.includes(t))) throw invalid('Sélectionne au moins un canal configuré.');
    const unique = [...new Set(targets)];
    if (rows.length + unique.length > MAX_RULES) throw invalid('Limite de 250 messages récurrents : supprime les anciennes règles.');
    const newRows = unique.map(targetChannel => ({
      ...settings, targetChannel, id: crypto.randomUUID(), status: input.active === false ? 'paused' : 'active',
      createdAt: now, sentCount: 0, lastSentAt: null, lastMessageIds: [], lastError: null, retryAt: null
    }));
    if (newRows.some(r => rows.some(old => sameRule(old, r)))) throw invalid('Ce message est déjà planifié à cette fréquence dans un canal sélectionné.', 409);
    writeRules(file, [...rows, ...newRows]);
    return newRows.map(r => r.id);
  }
  function change(id, action, input, channels, media) {
    const rows = readRules(file), now = clock();
    const row = rows.find(r => r.id === id);
    if (!row) throw invalid('Message récurrent introuvable.', 404);
    if (row.status === 'sending') throw invalid('Envoi en cours : attends sa confirmation.', 409);
    if (action === 'delete') {
      writeRules(file, rows.filter(r => r.id !== id)); return;
    }
    if (action === 'pause') {
      // Preserve uncertain/blocked state until an explicit, informed resume.
      if (row.status === 'active') row.status = 'paused';
    } else if (action === 'resume') {
      if (!['paused', 'uncertain', 'blocked'].includes(row.status)) throw invalid('Ce message ne peut pas être repris.', 409);
      if (!channels.includes(row.targetChannel)) throw invalid('Le canal n’est plus configuré.');
      if (row.status === 'uncertain' && input?.confirmUncertain !== true) throw invalid('Confirme la vérification du canal. Le créneau incertain ne sera pas rejoué.', 409);
      row.nextAt = Math.max(row.nextAt, now + row.intervalMinutes * MINUTE);
      row.status = row.endAt !== null && row.nextAt > row.endAt ? 'finished' : 'active';
      row.lastError = null;
    } else if (action === 'edit') {
      if (!['paused', 'active', 'finished', 'blocked'].includes(row.status)) throw invalid('Vérifie le résultat incertain avant de modifier ce message.', 409);
      if (typeof input.targetChannel !== 'string' || !channels.includes(input.targetChannel)) throw invalid('Canal invalide.');
      const settings = normalizeInput(input, media === undefined ? row.media : media, now);
      const updated = { ...row, ...settings, targetChannel: input.targetChannel,
        status: input.active === false ? 'paused' : 'active', lastError: null };
      if (rows.some(old => old.id !== id && sameRule(old, updated))) throw invalid('Ce message est déjà planifié dans ce canal.', 409);
      Object.assign(row, updated);
    } else throw invalid('Action inconnue.');
    writeRules(file, rows);
  }
  async function processDue({ bot, channelState, paused = () => false, notify = async () => {}, validate = () => null }) {
    if (running || paused()) return;
    recover(); // Also recover a failed final disk write without restarting.
    running = true;
    try {
      const now = clock(), rows = readRules(file);
      let changed = false;
      for (const row of rows) if (row.status === 'active' && row.endAt !== null && now > row.endAt) {
        row.status = 'finished'; changed = true;
      }
      if (changed) writeRules(file, rows);
      // A Telegram 429 is a definite rejection. Respect its full cooldown
      // before attempting ANY recurring message, even across a restart.
      if (rows.some(r => r.retryAt > now)) return;
      const row = rows.filter(r => r.status === 'active' && r.nextAt <= now && channelState(r.targetChannel) === 'ready')
        .sort((a, b) => a.nextAt - b.nextAt)[0];
      if (!row || paused()) return;
      const reason = validate(row);
      if (reason) { row.status = 'blocked'; row.lastError = String(reason).slice(0, 300); writeRules(file, rows); return; }
      row.status = 'sending';
      row.retryAt = null;
      row.lastAttemptAt = now;
      writeRules(file, rows); // Must succeed before any Telegram side effect.
      let ids, failure;
      try { ids = await sendOccurrence(bot, row); } catch (error) { failure = error; }
      // Other rules may have been created/edited during the Telegram request.
      // Re-read to avoid overwriting them with the pre-request snapshot.
      const current = readRules(file);
      const saved = current.find(r => r.id === row.id);
      if (!saved || saved.status !== 'sending') throw new Error('État d’envoi récurrent modifié pendant la requête.');
      const finishedAt = clock();
      if (!failure) {
        saved.sentCount = (saved.sentCount || 0) + 1;
        saved.lastSentAt = finishedAt;
        saved.lastMessageIds = ids;
        saved.nextAt = finishedAt + saved.intervalMinutes * MINUTE;
        saved.status = saved.endAt !== null && saved.nextAt > saved.endAt ? 'finished' : 'active';
        saved.lastError = null;
      } else {
        const code = Number(failure.error_code);
        const retry = Number(failure.parameters?.retry_after);
        if (code === 429) {
          saved.status = 'active';
          saved.retryAt = finishedAt + (Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : 60) * 1000;
          saved.lastError = 'Limite Telegram temporaire : nouvel essai après le délai imposé.';
        } else if ([400, 401, 403, 404].includes(code)) {
          saved.status = 'blocked';
          saved.lastError = String(failure.description || 'Envoi refusé par Telegram.').slice(0, 300);
        } else {
          saved.status = 'uncertain';
          saved.lastError = 'Telegram n’a pas confirmé le résultat. Aucun renvoi automatique de ce créneau.';
        }
      }
      writeRules(file, current);
      if (['blocked', 'uncertain'].includes(saved.status)) {
        await notify('Message récurrent ' + (saved.status === 'uncertain' ? 'à vérifier' : 'refusé') +
          ' · canal ' + saved.targetChannel + '. Consulte Publications → Messages récurrents. Aucun renvoi automatique de ce créneau.');
      }
    } finally { running = false; }
  }
  return { list, create, change, recover, processDue };
}
module.exports = { createRecurringStore, mediaFromPublication };
