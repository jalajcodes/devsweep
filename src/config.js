import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CONFIG_NAME = '.devsweeprc';

export function loadConfig(home) {
  const path = join(home, CONFIG_NAME);
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return {};
  }
  return parseConfig(text, home);
}

export function parseConfig(text, home) {
  const config = {};
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key === 'projects') {
      if (!config.projects) config.projects = [];
      const resolved = value.replace(/^~(?=\/|$)/, home);
      config.projects.push(resolve(resolved));
    } else if (key === 'no-trash') {
      config.noTrash = value === 'true';
    }
  }
  return config;
}
