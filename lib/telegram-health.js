'use strict';

const DEFAULT_RETRY_DELAYS_MS = [2000, 5000];
const PROBE_TIMEOUT_MS = 15000;
const NORMAL_INTERVAL_MS = 5 * 60 * 1000;
const OUTAGE_INTERVAL_MS = 60 * 1000;

const NETWORK_CODES = new Set([
  'EAI_AGAIN', 'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
  'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'
]);

function classifyTelegramProbeError(error, timedOut = false) {
  const status = Number(error?.error_code || error?.status || error?.response?.status || 0);
  const retryAfter = Number(error?.parameters?.retry_after);
  if (timedOut) return { retryable: true, retryAfterMs: 0, reason: 'délai de connexion dépassé' };
  if (status >= 400 && status <= 599) {
    return {
      retryable: status === 408 || status === 429 || status >= 500,
      retryAfterMs: status === 429 && Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter * 1000) : 0,
      reason: 'réponse Telegram HTTP/API ' + status,
      status
    };
  }
  // grammY encapsule les erreurs de transport dans HttpError.error.
  // Ne jamais afficher une URL ou un message brut susceptible de contenir le token.
  const codes = [error?.code, error?.cause?.code, error?.error?.code, error?.error?.cause?.code];
  const networkCode = codes.find(code => NETWORK_CODES.has(code));
  if (networkCode || error?.name === 'HttpError' ||
      /network request|fetch failed|socket hang up|network error|timed?\s*out|timeout|aborterror/i.test(String(error?.message || ''))) {
    return { retryable: true, retryAfterMs: 0, reason: 'connexion Telegram indisponible' + (networkCode ? ' (' + networkCode + ')' : '') };
  }
  return { retryable: false, retryAfterMs: 0, reason: 'erreur inattendue du contrôle Telegram' };
}

async function probeTelegram(getMe, {
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  timeoutMs = PROBE_TIMEOUT_MS,
  shouldStop = () => false
} = {}) {
  for (let attempt = 1; attempt <= retryDelaysMs.length + 1; attempt++) {
    if (shouldStop()) return { skipped: true };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let failure;
    try {
      await getMe(controller.signal);
      if (shouldStop()) return { skipped: true };
      return { ok: true, attempts: attempt };
    } catch (error) {
      failure = classifyTelegramProbeError(error, controller.signal.aborted);
    } finally {
      clearTimeout(timer);
    }
    if (shouldStop()) return { skipped: true };
    const delay = retryDelaysMs[attempt - 1];
    // Un retry_after plus long que le délai prévu est respecté par le prochain
    // cycle plutôt que de bloquer la surveillance pendant plusieurs minutes.
    if (!failure.retryable || delay === undefined || failure.retryAfterMs > delay) {
      return { ok: false, attempts: attempt, ...failure };
    }
    await sleep(delay);
  }
}

function createTelegramHealthMonitor(getMe, options = {}) {
  let incident = null;
  let running = false;
  return {
    async check() {
      if (running) return { skipped: true };
      running = true;
      try {
        const result = await probeTelegram(getMe, options);
        if (result.skipped) return result;
        if (result.ok) {
          const recovered = Boolean(incident);
          incident = null;
          return {
            ...result, recovered, nextDelayMs: NORMAL_INTERVAL_MS,
            notification: recovered
              ? 'Connexion Telegram rétablie. Les tâches relançables vont reprendre ; les albums à envoi incertain restent en vérification manuelle.'
              : null
          };
        }
        const firstFailure = incident === null;
        if (firstFailure) incident = result.reason;
        // Tentative unique par incident ; si Telegram est indisponible, le
        // rétablissement sera signalé au retour de la connexion.
        return {
          ...result, recovered: false,
          nextDelayMs: Math.max(result.retryable ? OUTAGE_INTERVAL_MS : NORMAL_INTERVAL_MS, result.retryAfterMs),
          notification: firstFailure && result.status !== 429
            ? 'Contrôle Telegram toujours en échec après ' + result.attempts + ' tentative(s). Les tâches en attente sont conservées. Aucun album incertain ne sera renvoyé. Cause : ' + result.reason + '. Le bot vérifiera de nouveau automatiquement.'
            : null
        };
      } finally {
        running = false;
      }
    }
  };
}

module.exports = { createTelegramHealthMonitor, probeTelegram, classifyTelegramProbeError };
