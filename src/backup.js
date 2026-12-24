import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { TIME_ZONE } from './format.js';

export const KEEP_BACKUPS = 7;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const BACKUP_FILE = /^matches-\d{4}-\d{2}-\d{2}\.db$/;

// en-CA formats as YYYY-MM-DD, so names sort by date.
const centralDay = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
export const backupName = (date) => `matches-${centralDay.format(date)}.db`;

// Makes today's backup (US Central date) if it doesn't exist yet, then keeps
// only the newest `keep`. VACUUM INTO writes a consistent copy even while the
// bot is using the database; it goes to a temp name first so a half-written
// file never looks like a finished backup.
export function ensureDailyBackup(db, { dir, now = new Date(), keep = KEEP_BACKUPS }) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, backupName(now));
  let created = false;
  if (!existsSync(file)) {
    const tmp = `${file}.tmp`;
    rmSync(tmp, { force: true });
    db.prepare('VACUUM INTO ?').run(tmp);
    renameSync(tmp, file);
    created = true;
  }
  const removed = readdirSync(dir).filter((f) => BACKUP_FILE.test(f)).sort().reverse().slice(keep);
  for (const f of removed) rmSync(join(dir, f));
  return { created, file, removed };
}

// Checks once now and then hourly, so a PC that was asleep at midnight still
// gets that day's backup when it wakes.
export function startDailyBackups(db, { dir, log = console.log }) {
  const run = () => {
    try {
      const { created, file } = ensureDailyBackup(db, { dir });
      if (created) log(`backed up database to ${file}`);
    } catch (err) {
      log(`backup failed: ${err.message}`);
    }
  };
  run();
  const timer = setInterval(run, CHECK_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
