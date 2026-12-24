import net from 'node:net';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Exit code the bot uses when another copy already holds the lock. The
// supervisor stops instead of restarting when it sees this.
export const ALREADY_RUNNING_EXIT = 3;

// A named pipe on Windows (a socket file elsewhere). Only one process can
// listen on it, and the OS frees it the moment that process dies, so a crash
// never leaves a stale lock behind.
export const lockPath = (name) => (process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`));

function listen(path) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => socket.end());
    server.once('error', reject);
    server.listen(path, () => {
      server.unref(); // holding the lock shouldn't keep the process alive
      resolve(server);
    });
  });
}

// Socket files (not Windows pipes) survive a crash; remove one nobody answers on.
function isStale(path) {
  return new Promise((resolve) => {
    const socket = net.connect(path);
    socket.once('connect', () => { socket.end(); resolve(false); });
    socket.once('error', () => resolve(true));
  });
}

// Resolves to { release } if this process now holds the lock, or null if
// another process does.
export async function acquireLock(name) {
  const path = lockPath(name);
  let server;
  try {
    server = await listen(path);
  } catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    if (process.platform === 'win32' || !(await isStale(path))) return null;
    rmSync(path, { force: true });
    server = await listen(path);
  }
  return { release: () => new Promise((resolve) => server.close(() => resolve())) };
}
