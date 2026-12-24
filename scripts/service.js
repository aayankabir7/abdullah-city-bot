// npm run service:install | service:remove | service:status
// Registers the bot as a Task Scheduler task for the current user: starts
// hidden at login, no admin rights needed. Add --dry-run to print the
// PowerShell without running it.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, LOG_FILE, PID_FILE } from './supervisor.js';
import { acquireLock } from '../src/lock.js';
import { LOCK_NAME, BACKUP_DIR } from '../src/config.js';

export const TASK_NAME = 'AbdullahCityBot';
const CONHOST = 'C:\\Windows\\System32\\conhost.exe';

// PowerShell single-quoted string: only ' needs escaping (as '').
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

export function installScript({ root = ROOT, node = process.execPath, user }) {
  const supervisor = join(root, 'scripts', 'supervisor.js');
  // conhost --headless runs node with no console window at all.
  const args = `--headless "${node}" "${supervisor}"`;
  return [
    "$ErrorActionPreference = 'Stop'",
    `$action = New-ScheduledTaskAction -Execute ${psq(CONHOST)} -Argument ${psq(args)} -WorkingDirectory ${psq(root)}`,
    `$trigger = New-ScheduledTaskTrigger -AtLogOn -User ${psq(user)}`,
    `$principal = New-ScheduledTaskPrincipal -UserId ${psq(user)} -LogonType Interactive -RunLevel Limited`,
    '$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) '
      + '-RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries',
    `Register-ScheduledTask -TaskName ${psq(TASK_NAME)} -Description ${psq('Abdullah City match bot (Discord). Runs scripts/supervisor.js.')} `
      + '-Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null',
    `Start-ScheduledTask -TaskName ${psq(TASK_NAME)}`,
    `"Installed and started task ${TASK_NAME}."`,
  ].join('\n');
}

export function removeScript() {
  return [
    `$task = Get-ScheduledTask -TaskName ${psq(TASK_NAME)} -ErrorAction SilentlyContinue`,
    'if ($task) {',
    `  Stop-ScheduledTask -TaskName ${psq(TASK_NAME)}`,
    `  Unregister-ScheduledTask -TaskName ${psq(TASK_NAME)} -Confirm:$false`,
    `  "Removed task ${TASK_NAME}."`,
    `} else { "Task ${TASK_NAME} is not installed." }`,
  ].join('\n');
}

export function statusScript() {
  return [
    `$task = Get-ScheduledTask -TaskName ${psq(TASK_NAME)} -ErrorAction SilentlyContinue`,
    `if (-not $task) { "Task: not installed (run npm run service:install)"; return }`,
    `$info = Get-ScheduledTaskInfo -TaskName ${psq(TASK_NAME)}`,
    '"Task: $($task.State)"',
    '"Last started: $($info.LastRunTime)"',
    '"Last result: $($info.LastTaskResult)"',
  ].join('\n');
}

function powershell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8' });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  return res.status ?? 1;
}

const currentUser = () => `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;

// Is some copy of the bot holding the single-instance lock?
async function botRunning() {
  const lock = await acquireLock(LOCK_NAME);
  if (!lock) return true;
  await lock.release();
  return false;
}

// The supervisor normally dies with the task; this catches a leftover one.
function stopLeftoverSupervisor() {
  if (!existsSync(PID_FILE)) return;
  const pid = Number(readFileSync(PID_FILE, 'utf8'));
  if (!pid) return;
  powershell(`$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id ${pid}; "Stopped leftover supervisor (pid ${pid})." }`);
}

async function waitForBotToStop(seconds = 30) {
  for (let i = 0; i < seconds; i++) {
    if (!(await botRunning())) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

function tail(file, lines) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines);
}

async function main([command, ...flags]) {
  const dryRun = flags.includes('--dry-run');
  if (process.platform !== 'win32' && !dryRun) {
    console.error('The service commands use Windows Task Scheduler and only work on Windows.');
    return 1;
  }

  switch (command) {
    case 'install': {
      const script = installScript({ user: currentUser() });
      if (dryRun) { console.log(script); return 0; }
      if (await botRunning()) {
        console.error('The bot is already running (maybe `npm run bot` in a terminal). Stop it, then install.');
        return 1;
      }
      return powershell(script);
    }
    case 'remove': {
      if (dryRun) { console.log(removeScript()); return 0; }
      const code = powershell(removeScript());
      stopLeftoverSupervisor();
      console.log((await waitForBotToStop()) ? 'Bot is stopped.' : 'The bot is still running. Check Task Manager for node.exe.');
      return code;
    }
    case 'status': {
      if (dryRun) { console.log(statusScript()); return 0; }
      powershell(statusScript());
      console.log(`Bot: ${(await botRunning()) ? 'running' : 'not running'}`);
      const dir = join(ROOT, BACKUP_DIR);
      const backups = existsSync(dir) ? readdirSync(dir).filter((f) => /^matches-.*\.db$/.test(f)).sort() : [];
      console.log(`Backups: ${backups.length}${backups.length ? ` (newest ${backups.at(-1)})` : ''}`);
      console.log(`\nLast lines of ${LOG_FILE}:`);
      console.log(tail(LOG_FILE, 15).join('\n') || '(no log yet)');
      return 0;
    }
    default:
      console.error('Usage: node scripts/service.js install|remove|status [--dry-run]');
      return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
