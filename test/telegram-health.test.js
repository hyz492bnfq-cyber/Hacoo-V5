'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTelegramHealthMonitor, probeTelegram, classifyTelegramProbeError } = require('../lib/telegram-health');

const immediate = { sleep: async () => {} };
function networkError() {
  const err = new Error("Network request for 'getMe' failed!");
  err.error = { code: 'ECONNRESET' };
  return err;
}

test('a brief Telegram network failure is retried silently with increasing delays', async () => {
  let calls = 0;
  const delays = [];
  const monitor = createTelegramHealthMonitor(async signal => {
    assert.equal(signal.aborted, false);
    if (++calls < 3) throw networkError();
    return { id: 1 };
  }, { sleep: async ms => delays.push(ms) });
  const result = await monitor.check();
  assert.equal(result.ok, true);
  assert.equal(result.attempts, 3);
  assert.equal(result.notification, null);
  assert.equal(result.recovered, false);
  assert.equal(result.nextDelayMs, 300000);
  assert.deepEqual(delays, [2000, 5000]);
});

test('persistent outage generates one alert, faster checks and a single recovery notification', async () => {
  let offline = true;
  let calls = 0;
  const monitor = createTelegramHealthMonitor(async () => {
    calls++;
    if (offline) throw networkError();
  }, immediate);
  const first = await monitor.check();
  assert.equal(first.ok, false);
  assert.equal(first.attempts, 3);
  assert.equal(first.nextDelayMs, 60000);
  assert.match(first.notification, /Aucun album incertain ne sera renvoyé/);
  const next = await monitor.check();
  assert.equal(next.notification, null);
  assert.equal(calls, 6);
  offline = false;
  const recovered = await monitor.check();
  assert.equal(recovered.ok, true);
  assert.equal(recovered.recovered, true);
  assert.match(recovered.notification, /Connexion Telegram rétablie/);
  assert.equal((await monitor.check()).notification, null);
  offline = true;
  assert.ok((await monitor.check()).notification, 'a new incident must still be reported');
});

test('explicit permanent Telegram errors do not get blindly retried', async () => {
  for (const code of [400, 401, 403, 404]) {
    let calls = 0;
    const monitor = createTelegramHealthMonitor(async () => {
      calls++;
      throw Object.assign(new Error('Unauthorized'), { error_code: code });
    }, immediate);
    const result = await monitor.check();
    assert.equal(calls, 1);
    assert.equal(result.retryable, false);
    assert.equal(result.nextDelayMs, 300000);
    assert.match(result.reason, new RegExp(String(code)));
    assert.ok(result.notification);
  }
});

test('server errors are retryable and a short rate limit is respected', async () => {
  let calls = 0;
  const delays = [];
  const result = await probeTelegram(async () => {
    if (++calls === 1) throw { error_code: 503 };
    if (calls === 2) throw { error_code: 429, parameters: { retry_after: 4 } };
  }, { sleep: async ms => delays.push(ms) });
  assert.equal(result.ok, true);
  assert.deepEqual(delays, [2000, 5000]);
});

test('long Telegram rate limits defer the next check and avoid sending an alert during the limit', async () => {
  let calls = 0;
  const monitor = createTelegramHealthMonitor(async () => {
    calls++;
    throw { error_code: 429, parameters: { retry_after: 180 } };
  }, immediate);
  const result = await monitor.check();
  assert.equal(calls, 1);
  assert.equal(result.nextDelayMs, 180000);
  assert.equal(result.notification, null);
});

test('a hung HTTP request is cancelled and retried', async () => {
  let calls = 0;
  const result = await probeTelegram(signal => {
    if (++calls === 2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('request aborted')), { once: true });
    });
  }, { timeoutMs: 5, sleep: async () => {} });
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
});

test('overlapping health checks do not start a second request', async () => {
  let release;
  let calls = 0;
  const monitor = createTelegramHealthMonitor(() => {
    calls++;
    return new Promise(resolve => { release = resolve; });
  }, immediate);
  const first = monitor.check();
  assert.deepEqual(await monitor.check(), { skipped: true });
  release();
  assert.equal((await first).ok, true);
  assert.equal(calls, 1);
});

test('shutdown stops further retries and reports no incident', async () => {
  let stopped = false;
  let calls = 0;
  const monitor = createTelegramHealthMonitor(async () => {
    calls++;
    throw networkError();
  }, { shouldStop: () => stopped, sleep: async () => { stopped = true; } });
  assert.deepEqual(await monitor.check(), { skipped: true });
  assert.equal(calls, 1);
});

test('probe diagnostics never contain raw errors or Telegram tokens', () => {
  const token = '123456789:THIS_IS_A_SECRET';
  const failure = classifyTelegramProbeError({
    message: "Network request for 'getMe' failed at https://api.telegram.org/bot" + token,
    error: { code: 'ENOTFOUND', message: token }
  });
  assert.match(failure.reason, /ENOTFOUND/);
  assert.equal(JSON.stringify(failure).includes(token), false);
  assert.equal(classifyTelegramProbeError(new Error(token)).retryable, false);
});
