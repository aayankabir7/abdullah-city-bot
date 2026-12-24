import { DB_PATH, POLL_INTERVAL_MS, MAX_POLL_INTERVAL_MS } from './config.js';
import { openDb } from './db.js';
import { checkOnce } from './check.js';

const store = openDb(DB_PATH);

if (process.argv.includes('--once')) {
  const { errors } = await checkOnce(store);
  store.close();
  process.exitCode = errors.length ? 1 : 0;
} else {
  let interval = POLL_INTERVAL_MS;
  const shutdown = () => {
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  while (true) {
    const { errors } = await checkOnce(store);
    // Double the wait after a failed check (up to the cap); reset on success.
    interval = errors.length ? Math.min(interval * 2, MAX_POLL_INTERVAL_MS) : POLL_INTERVAL_MS;
    console.log(`next check in ${Math.round(interval / 60000)} min`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
