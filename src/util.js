import { execFile } from 'node:child_process';
import { readdir, stat, statfs } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

// Runs an external program without a shell. It never throws: callers check `ok`.
export function exec(file, args = [], { timeout = 15000, env } = {}) {
  return new Promise((done) => {
    execFile(file, args, { timeout, env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      done({ ok: !error, code: error?.code ?? 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

export async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function isDir(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export async function subdirs(path) {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

export async function mtime(path) {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return undefined;
  }
}

// Disk usage in bytes, measured by `du` so that APFS clones and sparse files count the way Finder counts them.
export async function diskUsage(paths, run = exec) {
  if (!paths.length) return 0;
  const result = await run('du', ['-sk', ...paths], { timeout: 10 * 60 * 1000 });
  // du exits non-zero on unreadable entries but still prints totals for what it could read.
  return result.stdout
    .split('\n')
    .map((line) => parseInt(line, 10))
    .filter((n) => Number.isFinite(n))
    .reduce((sum, kb) => sum + kb * 1024, 0);
}

// The blocks a folder takes for itself, apart from its contents: 4 KB on ext4, 0 on APFS.
export async function folderOwnBytes(paths) {
  let total = 0;
  for (const p of paths) {
    try {
      const s = await stat(p);
      if (s.isDirectory()) total += s.blocks * 512;
    } catch {}
  }
  return total;
}

export async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return out;
}

export async function freeBytes(path) {
  try {
    const s = await statfs(path);
    return s.bavail * s.bsize;
  } catch {
    return undefined;
  }
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let n = bytes;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

// Parses sizes printed by Docker and Ollama, such as "1.2GB", "512 MB" or "0B". Both use decimal units.
export function parseSize(text) {
  const m = /^\s*([\d.]+)\s*([kKMGTP]?)B/.exec(text || '');
  if (!m) return 0;
  const power = { '': 0, k: 1, K: 1, M: 2, G: 3, T: 4, P: 5 }[m[2]];
  return Math.round(parseFloat(m[1]) * 1000 ** power);
}

export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

export function daysAgo(ms, now = Date.now()) {
  if (!ms) return undefined;
  return Math.floor((now - ms) / 86400000);
}

export function ageLabel(days) {
  if (days === undefined) return '';
  if (days <= 0) return 'today';
  if (days === 1) return '1 day ago';
  if (days < 60) return `${days} days ago`;
  return `${Math.round(days / 30)} months ago`;
}

// True if `path` lies strictly inside one of `roots`. Deletion refuses anything else.
export function isInside(path, roots) {
  const p = resolve(path);
  return roots.some((root) => {
    const r = resolve(root);
    return p !== r && p.startsWith(r.endsWith(sep) ? r : r + sep);
  });
}

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const paint = (code) => (s) => (useColor() ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const c = {
  bold: paint('1'),
  dim: paint('2'),
  red: paint('31'),
  green: paint('32'),
  yellow: paint('33'),
  cyan: paint('36'),
  inverse: paint('7'),
};
