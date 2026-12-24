import { checkOnce } from './check.js';

// Wraps a check plus whatever runs after it (posting, recaps...) so only one
// runs at a time. A caller that arrives mid-run shares that run's result.
// afterCheck returns extra fields to merge into the result, e.g. { posted }.
export function createCheckRunner(store, { afterCheck = async () => ({}), check = checkOnce } = {}) {
  let running = null;
  return function runCheck(opts = {}) {
    running ??= (async () => {
      const result = await check(store, opts);
      return { ...result, ...(await afterCheck(result)) };
    })().finally(() => { running = null; });
    return running;
  };
}

// Allows one use per window. tryStart() returns 0 and starts the window, or
// the milliseconds left until the next use is allowed.
export function createCooldown(windowMs, now = Date.now) {
  let last = -Infinity;
  return {
    tryStart() {
      const left = last + windowMs - now();
      if (left > 0) return left;
      last = now();
      return 0;
    },
    sinceLast: () => now() - last,
  };
}
