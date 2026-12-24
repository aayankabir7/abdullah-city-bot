// Started by Task Scheduler at login (see scripts/service.js). Runs the bot,
// restarts it if it crashes and writes its output to logs/bot.log.
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ALREADY_RUNNING_EXIT } from '../src/lock.js';
import { fmtLogTime } from '../src/format.js';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const LOG_DIR = join(ROOT, 'logs');
export const LOG_FILE = join(LOG_DIR, 'bot.log');
export const PID_FILE = join(LOG_DIR, 'supervisor.pid');
export const MAX_LOG_BYTES = 1024 * 1024;

// A run that lasted this long counts as healthy and resets the back-off.
const STABLE_MS = 10 * 60 * 1000;

// 5s, 10s, 20s ... up to 5 minutes between restarts after quick crashes.
export const restartDelay = (failures) => Math.min(5000 * 2 ** failures, 5 * 60 * 1000);

// Appends timestamped lines. Past maxBytes the file becomes bot.log.1
// (replacing the previous one), so the logs never exceed about 2 MB.
// Writes are synchronous: the volume is tiny, and it means the file always
// exists on disk before it's rotated.
export function createRotatingLog(file, { maxBytes = MAX_LOG_BYTES, now = () => new Date() } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  let fd = openSync(file, 'a');
  let size = fstatSync(fd).size;

  return {
    write(text) {
      for (const line of String(text).split(/\r?\n/)) {
        if (!line) continue;
        const entry = `${fmtLogTime(now())} ${line}\n`;
        const bytes = Buffer.byteLength(entry);
        if (size > 0 && size + bytes > maxBytes) {
          closeSync(fd);
          rmSync(`${file}.1`, { force: true });
          renameSync(file, `${file}.1`);
          fd = openSync(file, 'a');
          size = 0;
        }
        writeSync(fd, entry);
        size += bytes;
      }
    },
    close: async () => closeSync(fd),
  };
}

// Runs the command, restarting it when it exits, until it exits with
// ALREADY_RUNNING_EXIT (another copy has the lock) or stop() is called.
export function supervise({ command, args, cwd, env, log, delay = restartDelay, now = Date.now }) {
  let child = null;
  let stopped = false;
  let failures = 0;
  let timer = null;
  let finish;
  const done = new Promise((resolveDone) => { finish = resolveDone; });

  function start() {
    const startedAt = now();
    log.write(`starting bot (${args.join(' ')})`);
    child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => log.write(d));
    child.stderr.on('data', (d) => log.write(d));
    child.on('error', (err) => log.write(`could not start bot: ${err.message}`));
    child.on('close', (code, signal) => {
      child = null;
      if (stopped) return finish({ reason: 'stopped' });
      if (code === ALREADY_RUNNING_EXIT) {
        log.write('another copy is already running, so this one is stopping');
        return finish({ reason: 'already-running' });
      }
      failures = now() - startedAt >= STABLE_MS ? 0 : failures + 1;
      const wait = delay(Math.max(0, failures - 1));
      log.write(`bot exited (${signal ?? `code ${code}`}), restarting in ${Math.round(wait / 1000)}s`);
      timer = setTimeout(start, wait);
    });
  }

  start();
  return {
    done,
    stop() {
      stopped = true;
      clearTimeout(timer);
      if (child) child.kill();
      else finish({ reason: 'stopped' });
      return done;
    },
  };
}

async function main() {
  const log = createRotatingLog(LOG_FILE);
  writeFileSync(PID_FILE, String(process.pid));
  log.write(`supervisor started (pid ${process.pid})`);
  const run = supervise({
    command: process.execPath,
    args: ['--env-file=.env', 'src/bot.js'],
    cwd: ROOT,
    env: { ...process.env, ACB_SUPERVISOR_PID: String(process.pid) },
    log,
  });
  const quit = () => run.stop();
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  const { reason } = await run.done;
  log.write(`supervisor exiting (${reason})`);
  rmSync(PID_FILE, { force: true });
  await log.close();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
