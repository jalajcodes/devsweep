import { mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { exists, isInside } from './util.js';

// Review items that devsweep deletes itself go to the Trash, so a wrong pick can be undone.
// Safe items are caches that rebuild on demand, and command items belong to their own tool, so both are deleted.
export function goesToTrash(item, { noTrash = false } = {}) {
  return !noTrash && item.safety === 'review' && !item.command && (item.paths || []).length > 0;
}

// One folder in the Trash for each run, such as "~/.Trash/devsweep 2026-11-30 15.40.12".
export function trashRunDir(home, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
  return join(home, '.Trash', `devsweep ${stamp}`);
}

// Deletes one scanned item, or moves it into `trashDir` when that is given. It returns { ok, error } and never throws.
export async function cleanItem(item, ctx, { trashDir } = {}) {
  for (const check of item.busyIf || []) {
    if ((await ctx.exec(check[0], check.slice(1))).ok) return { ok: false, error: item.busyMessage || `${check.join(' ')} says it is in use` };
  }

  if (item.command) {
    const [file, ...args] = item.command;
    const result = await ctx.exec(file, args, { timeout: 30 * 60 * 1000 });
    if (result.ok) return { ok: true };
    const message = (result.stderr || result.stdout).trim().split('\n').pop() || `${file} exited with ${result.code}`;
    return { ok: false, error: message };
  }

  const roots = [ctx.home, item.allowRoot].filter(Boolean);
  const target = trashDir ? join(trashDir, item.title.replace(/[/:]/g, '-')) : null;
  const errors = [];
  for (const path of item.paths || []) {
    if (!isInside(path, roots)) {
      errors.push(`refused to delete ${path}: outside ${roots.join(' and ')}`);
      continue;
    }
    try {
      if (item.mode === 'contents') {
        let entries = [];
        try {
          entries = await readdir(path);
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        for (const name of entries) {
          try {
            if (target) await moveInto(join(path, name), target);
            else await rm(join(path, name), { recursive: true, force: true });
          } catch (e) {
            errors.push(describe(join(path, name), e));
          }
        }
      } else {
        if (target) {
          if (await exists(path)) await moveInto(path, target);
        } else await rm(path, { recursive: true, force: true });
        if (item.pruneUpTo) await pruneEmptyParents(dirname(path), item.pruneUpTo);
      }
    } catch (e) {
      errors.push(describe(path, e));
    }
  }
  return errors.length ? { ok: false, error: errors.slice(0, 3).join('; ') } : { ok: true };
}

function describe(path, e) {
  if (e.code === 'EXDEV') return `${path} is on another disk, so it cannot go to the Trash. Run again with --no-trash to delete it`;
  return `${path}: ${e.code || e.message}`;
}

// Moves `path` into the folder `dir`, adding " 2", " 3" and so on if the name is taken.
async function moveInto(path, dir) {
  await mkdir(dir, { recursive: true });
  const name = basename(path);
  let dest = join(dir, name);
  for (let n = 2; await exists(dest); n++) dest = join(dir, `${name} ${n}`);
  await rename(path, dest);
}

// Removes folders that became empty, such as system-images/android-34 after its last image is gone.
async function pruneEmptyParents(dir, stopAt) {
  const stop = resolve(stopAt);
  let d = resolve(dir);
  while (d.startsWith(stop + '/') && d !== stop) {
    try {
      const left = (await readdir(d)).filter((n) => n !== '.DS_Store');
      if (left.length) return;
      await rm(join(d, '.DS_Store'), { force: true });
      await rmdir(d);
    } catch {
      return;
    }
    d = dirname(d);
  }
}
