import { DB_PATH, BACKUP_DIR } from './config.js';
import { openDb } from './db.js';
import { checkOnce } from './check.js';
import { startPolling } from './poller.js';

const store = openDb(DB_PATH, { backupDir: BACKUP_DIR });

if (process.argv.includes('--once')) {
  const { errors } = await checkOnce(store);
  store.close();
  process.exitCode = errors.length ? 1 : 0;
} else {
  const stop = startPolling(() => checkOnce(store));
  const shutdown = () => {
    stop();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
