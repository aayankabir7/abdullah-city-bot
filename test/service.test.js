import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureDailyBackup, backupName } from '../src/backup.js';
import { acquireLock, ALREADY_RUNNING_EXIT } from '../src/lock.js';
import { restartDelay, createRotatingLog, supervise } from '../scripts/supervisor.js';
import { installScript, removeScript, TASK_NAME } from '../scripts/service.js';
import { fmtLogTime } from '../src/format.js';
import { loadDb } from './helpers.js';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'acb-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const DAY = 86_400_000;

// --- daily backups ---

test('backups are named by the US Central date', () => {
  // 03:00 UTC on Dec 25 is still Dec 24 in Central.
  assert.equal(backupName(new Date('2026-12-25T03:00:00Z')), 'matches-2026-12-24.db');
  assert.equal(backupName(new Date('2026-12-25T07:00:00Z')), 'matches-2026-12-25.db');
});

test('a daily backup is a readable copy, made once per day', (t) => {
  const dir = tempDir(t);
  const store = loadDb();
  const now = new Date('2026-12-24T18:00:00Z');
  const first = ensureDailyBackup(store.db, { dir, now });
  assert.equal(first.created, true);
  const copy = new DatabaseSync(first.file, { readOnly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) n FROM matches').get().n, 10);
  copy.close();

  const again = ensureDailyBackup(store.db, { dir, now: new Date(now.getTime() + 3_600_000) });
  assert.equal(again.created, false, 'second check the same day does nothing');
  assert.deepEqual(readdirSync(dir), ['matches-2026-12-24.db'], 'no temp file left behind');
  store.close();
});

test('only the newest 7 backups are kept', (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'notes.txt'), 'not a backup');
  const store = loadDb();
  const start = Date.parse('2026-12-01T18:00:00Z');
  for (let d = 0; d < 9; d++) ensureDailyBackup(store.db, { dir, now: new Date(start + d * DAY) });
  const files = readdirSync(dir).sort();
  assert.deepEqual(files, [
    'matches-2026-12-03.db', 'matches-2026-12-04.db', 'matches-2026-12-05.db', 'matches-2026-12-06.db',
    'matches-2026-12-07.db', 'matches-2026-12-08.db', 'matches-2026-12-09.db', 'notes.txt',
  ]);
  store.close();
});

// --- never two copies ---

const lockName = () => `acb-test-${process.pid}-${Math.random().toString(36).slice(2)}`;

test('only one process can hold the lock, and it frees on release', async () => {
  const name = lockName();
  const first = await acquireLock(name);
  assert.ok(first);
  assert.equal(await acquireLock(name), null);
  await first.release();
  const again = await acquireLock(name);
  assert.ok(again);
  await again.release();
});

test('a second copy of the bot exits straight away with the already-running code', async () => {
  const name = lockName();
  const held = await acquireLock(name);
  // Dummy config so it gets past the config check; it stops at the lock, before any login.
  const res = spawnSync(process.execPath, ['src/bot.js'], {
    env: { ...process.env, ACB_LOCK_NAME: name, DISCORD_TOKEN: 'x', GUILD_ID: '1', CHANNEL_ID: '2' },
    encoding: 'utf8',
    timeout: 20_000,
  });
  await held.release();
  assert.equal(res.status, ALREADY_RUNNING_EXIT, res.stderr);
  assert.match(res.stderr, /already running/);
});

// --- restart on crash ---

test('restart delays grow from 5 seconds to a 5 minute cap', () => {
  assert.deepEqual([0, 1, 2, 3, 6, 10].map(restartDelay), [5000, 10000, 20000, 40000, 300000, 300000]);
});

test('the supervisor restarts a crashing bot and stops when another copy is running', async (t) => {
  const dir = tempDir(t);
  const counter = join(dir, 'runs.txt');
  // Crashes twice (exit 1), then reports another copy running.
  const child = `const fs=require('fs');const f=${JSON.stringify(counter)};`
    + 'const n=fs.existsSync(f)?Number(fs.readFileSync(f,"utf8")):0;fs.writeFileSync(f,String(n+1));'
    + 'console.log("run "+(n+1));process.exit(n<2?1:' + ALREADY_RUNNING_EXIT + ');';
  const lines = [];
  const run = supervise({
    command: process.execPath, args: ['-e', child], cwd: dir, env: process.env,
    log: { write: (text) => lines.push(String(text).trim()) },
    delay: () => 10,
  });
  const { reason } = await run.done;
  assert.equal(reason, 'already-running');
  assert.equal(readFileSync(counter, 'utf8'), '3');
  assert.equal(lines.filter((l) => /restarting in/.test(l)).length, 2);
  assert.ok(lines.includes('run 3'), 'child output goes to the log');
});

test('stopping the supervisor stops the bot', async (t) => {
  const dir = tempDir(t);
  const run = supervise({
    command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: dir, env: process.env,
    log: { write: () => {} },
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await run.stop(), { reason: 'stopped' });
});

// --- small log file ---

test('the log rotates at its size limit, keeping one old file', async (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'bot.log');
  const log = createRotatingLog(file, { maxBytes: 500, now: () => new Date('2026-12-24T09:26:11Z') });
  for (let i = 0; i < 30; i++) log.write(`line ${i} ${'x'.repeat(20)}`);
  await log.close();
  assert.ok(existsSync(`${file}.1`));
  assert.ok(statSync(file).size <= 500);
  assert.ok(statSync(`${file}.1`).size <= 500);
  const last = readFileSync(file, 'utf8').trimEnd().split('\n').at(-1);
  assert.equal(last, `2026-12-24 03:26:11 CST line 29 ${'x'.repeat(20)}`);
});

test('log timestamps are US Central', () => {
  assert.equal(fmtLogTime(new Date('2026-07-04T02:00:00Z')), '2026-07-03 21:00:00 CDT');
});

// --- Task Scheduler setup ---

test('the task starts hidden at login for this user only, with no admin rights', () => {
  const script = installScript({ root: 'C:\\bots\\acb', node: 'C:\\Program Files\\nodejs\\node.exe', user: 'PC\\me' });
  assert.match(script, /-Execute 'C:\\Windows\\System32\\conhost\.exe' -Argument '--headless "C:\\Program Files\\nodejs\\node\.exe" "C:\\bots\\acb\\scripts\\supervisor\.js"'/);
  assert.match(script, /-WorkingDirectory 'C:\\bots\\acb'/);
  assert.match(script, /New-ScheduledTaskTrigger -AtLogOn -User 'PC\\me'/);
  assert.match(script, /-LogonType Interactive -RunLevel Limited/);
  assert.match(script, /-MultipleInstances IgnoreNew/, 'never two copies');
  assert.match(script, /-ExecutionTimeLimit \(\[TimeSpan\]::Zero\)/, 'not stopped after the default 3 days');
  assert.match(script, /-RestartCount 999 -RestartInterval \(New-TimeSpan -Minutes 1\)/);
  assert.match(script, /-AllowStartIfOnBatteries -DontStopIfGoingOnBatteries/);
  assert.match(script, new RegExp(`Register-ScheduledTask -TaskName '${TASK_NAME}'`));
});

test('paths with apostrophes are quoted safely for PowerShell', () => {
  const script = installScript({ root: "C:\\Users\\o'neil\\bot", node: 'C:\\node.exe', user: "PC\\o'neil" });
  assert.match(script, /-WorkingDirectory 'C:\\Users\\o''neil\\bot'/);
  assert.match(script, /-User 'PC\\o''neil'/);
});

test('remove stops and unregisters only this task', () => {
  const script = removeScript();
  assert.match(script, new RegExp(`Stop-ScheduledTask -TaskName '${TASK_NAME}'`));
  assert.match(script, new RegExp(`Unregister-ScheduledTask -TaskName '${TASK_NAME}' -Confirm:\\$false`));
});

test('--dry-run prints the PowerShell without registering anything', () => {
  const res = spawnSync(process.execPath, ['scripts/service.js', 'install', '--dry-run'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Register-ScheduledTask/);
});
