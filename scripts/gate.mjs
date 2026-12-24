// Runs a command while holding one of two machine-wide slots, so heavy GPU jobs never pile up.
// Usage: node scripts/gate.mjs <command> [...args]
import { spawn } from 'node:child_process';
import { mkdirSync, openSync, writeSync, closeSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SLOTS = 2;
const dir = join(tmpdir(), 'nightline-gate');
mkdirSync(dir, { recursive: true });

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

function tryAcquire() {
  for (let i = 0; i < SLOTS; i++) {
    const path = join(dir, `slot${i}`);
    try {
      const fd = openSync(path, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return path;
    } catch {
      let pid = 0;
      try { pid = Number(readFileSync(path, 'utf8')); } catch { /* released between the two calls */ }
      if (pid && !alive(pid)) rmSync(path, { force: true });
    }
  }
  return null;
}

export async function withSlot(run) {
  let slot = tryAcquire();
  while (!slot) {
    await new Promise((r) => setTimeout(r, 250));
    slot = tryAcquire();
  }
  try { return await run(); } finally { rmSync(slot, { force: true }); }
}

export const exec = (cmd, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', windowsHide: true, ...options });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}`))));
  });

if (process.argv[1]?.endsWith('gate.mjs')) {
  const [cmd, ...args] = process.argv.slice(2);
  await withSlot(() => exec(cmd, args)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
