import { POLL_INTERVAL_MS, MAX_POLL_INTERVAL_MS } from './config.js';
import { checkOnce } from './check.js';

// Runs checkOnce now and then every 15 minutes. afterCheck receives the check
// result; a failure there is logged and never stops the loop.
export function startPolling(store, { afterCheck = async () => {}, log = console.log } = {}) {
  let interval = POLL_INTERVAL_MS;
  let timer;
  let stopped = false;

  async function tick() {
    let errors = [];
    try {
      const result = await checkOnce(store);
      errors = result.errors;
      await afterCheck(result);
    } catch (err) {
      errors = [err];
      log(`check failed: ${err.message}`);
    }
    if (stopped) return;
    // Double the wait after a failed check (up to the cap); reset on success.
    interval = errors.length ? Math.min(interval * 2, MAX_POLL_INTERVAL_MS) : POLL_INTERVAL_MS;
    log(`next check in ${Math.round(interval / 60000)} min`);
    timer = setTimeout(tick, interval);
  }

  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
