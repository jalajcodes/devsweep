import { mkdtemp, mkdir, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { exec } from '../src/util.js';

export async function tempHome() {
  return realpath(await mkdtemp(join(tmpdir(), 'devsweep-')));
}

// Writes `files` (relative path -> contents) under `root`. A size number writes that many bytes.
export async function makeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, typeof content === 'number' ? Buffer.alloc(content, 1) : content);
  }
}

// Fakes the external developer tools (xcrun, docker, colima, ollama) and keeps `du` real.
export function fakeExec(responses = {}) {
  const calls = [];
  const run = async (file, args = [], opts) => {
    calls.push([file, ...args]);
    if (file === 'du') return exec(file, args, opts);
    const key = [file, ...args].join(' ');
    const match = Object.keys(responses).find((k) => key.startsWith(k));
    if (match === undefined) return { ok: false, code: 1, stdout: '', stderr: `${file}: not installed` };
    const r = responses[match];
    return typeof r === 'string' ? { ok: true, code: 0, stdout: r, stderr: '' } : r;
  };
  run.calls = calls;
  return run;
}

export function context(home, overrides = {}) {
  return { home, env: {}, exec: fakeExec(), now: Date.parse('2026-11-30T00:00:00Z'), projectRoots: [], platform: 'darwin', tmp: `${home}/tmp`, applications: `${home}/Applications`, ...overrides };
}
