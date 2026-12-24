import { POLL_INTERVAL_MS, MAX_POLL_INTERVAL_MS } from './config.js';

// Calls run() now and then every 30 minutes. run() resolves to a check result
// ({ errors, ... }); a failure there never stops the loop.
export function startPolling(run, {
  log = console.log,
  intervalMs = POLL_INTERVAL_MS,
  maxIntervalMs = MAX_POLL_INTERVAL_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let interval = intervalMs;
  let timer;
  let stopped = false;

  async function tick() {
    let failed;
    try {
      failed = (await run()).errors.length > 0;
    } catch (err) {
      failed = true;
      log(`check failed: ${err.message}`);
    }
    if (stopped) return;
    // Double the wait after a failed check (up to the cap); reset on success.
    interval = failed ? Math.min(interval * 2, maxIntervalMs) : intervalMs;
    log(`next check in ${Math.round(interval / 60000)} min`);
    timer = setTimer(tick, interval);
  }

  tick();
  return () => {
    stopped = true;
    clearTimer(timer);
  };
}
