import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { exists } from '../src/util.js';
import { makeFiles, tempHome } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/devsweep.js', import.meta.url));

// Runs the real CLI with a temporary HOME. Stub scripts stand in for xcrun, docker, colima and ollama.
async function setup() {
  const home = await tempHome();
  await makeFiles(home, {
    'Library/Developer/Xcode/DerivedData/App/Build/x.o': 200_000,
    '.gradle/caches/modules/x.jar': 100_000,
    '.cache/tool/blob': 100_000,
    'Library/Android/sdk/ndk/23.1.7779620/source.properties': 100_000,
    'Library/Android/sdk/ndk/25.1.8937393/source.properties': 100_000,
    'tmp/metro-abc/cache.bin': 50_000,
    'stubs/xcrun': '#!/bin/sh\nexit 1\n',
    'stubs/docker': '#!/bin/sh\nexit 1\n',
    'stubs/colima': '#!/bin/sh\nexit 1\n',
    'stubs/ollama': '#!/bin/sh\nexit 1\n',
  });
  for (const tool of ['xcrun', 'docker', 'colima', 'ollama']) await chmod(join(home, 'stubs', tool), 0o755);
  const run = (args) =>
    new Promise((done) => {
      execFile(process.execPath, [BIN, ...args, '--no-projects'], { env: { HOME: home, TMPDIR: join(home, 'tmp'), PATH: `${join(home, 'stubs')}:/usr/bin:/bin`, NO_COLOR: '1' } }, (error, stdout, stderr) =>
        done({ code: error ? error.code : 0, stdout, stderr }),
      );
    });
  return { home, run };
}

test('scan --json lists items with ids, safety and sizes', async () => {
  const { run } = await setup();
  const { code, stdout } = await run(['scan', '--json']);
  assert.equal(code, 0);
  const items = JSON.parse(stdout);
  const ids = items.map((i) => i.id);
  assert.ok(ids.includes('xcode-derived-data'));
  assert.ok(ids.includes('gradle-caches'));
  assert.equal(items.find((i) => i.id === 'xdg-cache').safety, 'review');
  assert.ok(items.every((i) => i.bytes > 0));
});

test('clean --safe --yes deletes safe caches and leaves review items alone', async () => {
  const { home, run } = await setup();
  const { code, stdout } = await run(['clean', '--safe', '--yes']);
  assert.equal(code, 0, stdout);
  assert.deepEqual(await readdir(join(home, 'Library/Developer/Xcode/DerivedData')), []);
  assert.deepEqual(await readdir(join(home, '.gradle/caches')), []);
  assert.equal(await exists(join(home, '.cache/tool/blob')), true);
  assert.match(stdout, /Free space:/);
});

test('clean refuses to delete without --yes when there is no terminal', async () => {
  const { home, run } = await setup();
  const { code, stderr } = await run(['clean', 'xcode-derived-data']);
  assert.equal(code, 2);
  assert.match(stderr, /--yes/);
  assert.equal(await exists(join(home, 'Library/Developer/Xcode/DerivedData/App/Build/x.o')), true);
});

test('--dry-run deletes nothing', async () => {
  const { home, run } = await setup();
  const { code, stdout } = await run(['clean', 'gradle-caches', 'xdg-cache', '--dry-run']);
  assert.equal(code, 0);
  assert.match(stdout, /Dry run/);
  assert.equal(await exists(join(home, '.gradle/caches/modules/x.jar')), true);
  assert.equal(await exists(join(home, '.cache/tool/blob')), true);
});

test('unknown options exit with a usage error', async () => {
  const { run } = await setup();
  const { code, stderr } = await run(['--frobnicate']);
  assert.equal(code, 2);
  assert.match(stderr, /unknown option --frobnicate/);
});

test('review items go to a devsweep folder in the Trash, and --no-trash deletes them', async () => {
  const { home, run } = await setup();
  const first = await run(['clean', 'ndk:23.1.7779620', '--yes']);
  assert.equal(first.code, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /will go to the Trash/);
  assert.match(first.stdout, /is in the Trash/);
  assert.equal(await exists(join(home, 'Library/Android/sdk/ndk/23.1.7779620')), false);
  const [runDir] = (await readdir(join(home, '.Trash'))).filter((n) => n.startsWith('devsweep '));
  assert.ok(runDir, 'a devsweep folder exists in the Trash');
  assert.equal(await exists(join(home, '.Trash', runDir, 'Android NDK 23.1.7779620', '23.1.7779620', 'source.properties')), true);

  const second = await run(['clean', 'ndk:25.1.8937393', '--yes', '--no-trash']);
  assert.equal(second.code, 0, second.stdout + second.stderr);
  assert.doesNotMatch(second.stdout, /Trash/);
  assert.equal(await exists(join(home, 'Library/Android/sdk/ndk/25.1.8937393')), false);
  assert.deepEqual((await readdir(join(home, '.Trash', runDir))).sort(), ['Android NDK 23.1.7779620']);
});

test('safe items are deleted, not trashed, including Metro caches in TMPDIR', async () => {
  const { home, run } = await setup();
  const { code, stdout } = await run(['clean', '--safe', '--yes']);
  assert.equal(code, 0, stdout);
  assert.equal(await exists(join(home, 'tmp/metro-abc')), false);
  assert.equal(await exists(join(home, '.Trash')), false);
});
