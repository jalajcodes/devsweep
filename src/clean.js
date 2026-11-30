import { readdir, rm, rmdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isInside } from './util.js';

// Deletes one scanned item. It returns { ok, error } and never throws.
export async function cleanItem(item, ctx) {
  if (item.command) {
    const [file, ...args] = item.command;
    const result = await ctx.exec(file, args, { timeout: 30 * 60 * 1000 });
    if (result.ok) return { ok: true };
    const message = (result.stderr || result.stdout).trim().split('\n').pop() || `${file} exited with ${result.code}`;
    return { ok: false, error: message };
  }

  const roots = [ctx.home, item.allowRoot].filter(Boolean);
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
            await rm(join(path, name), { recursive: true, force: true });
          } catch (e) {
            errors.push(`${join(path, name)}: ${e.code || e.message}`);
          }
        }
      } else {
        await rm(path, { recursive: true, force: true });
        if (item.pruneUpTo) await pruneEmptyParents(dirname(path), item.pruneUpTo);
      }
    } catch (e) {
      errors.push(`${path}: ${e.code || e.message}`);
    }
  }
  return errors.length ? { ok: false, error: errors.slice(0, 3).join('; ') } : { ok: true };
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
