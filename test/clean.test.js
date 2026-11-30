import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanItem, goesToTrash, trashRunDir } from '../src/clean.js';
import { exists } from '../src/util.js';
import { context, fakeExec, makeFiles, tempHome } from './helpers.js';

test('contents mode empties a cache folder but keeps the folder', async () => {
  const home = await tempHome();
  await makeFiles(home, { 'cache/a/b.bin': 10, 'cache/c.bin': 10 });
  const result = await cleanItem({ paths: [join(home, 'cache')], mode: 'contents' }, context(home));

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(await readdir(join(home, 'cache')), []);
});

test('dir mode removes the folder and prunes parents that became empty', async () => {
  const home = await tempHome();
  const images = join(home, 'sdk/system-images');
  await makeFiles(home, {
    'sdk/system-images/android-34/google_apis/arm64-v8a/system.img': 10,
    'sdk/system-images/android-36/google_apis/arm64-v8a/system.img': 10,
  });
  const item = { paths: [join(images, 'android-34/google_apis/arm64-v8a')], mode: 'dir', pruneUpTo: images };
  assert.deepEqual(await cleanItem(item, context(home)), { ok: true });

  assert.equal(await exists(join(images, 'android-34')), false);
  assert.equal(await exists(join(images, 'android-36/google_apis/arm64-v8a/system.img')), true);
});

test('refuses to delete outside the home folder and the allowed root', async () => {
  const home = await tempHome();
  const outside = await tempHome();
  await makeFiles(outside, { 'precious.txt': 'keep me' });

  const result = await cleanItem({ paths: [join(outside, 'precious.txt')], mode: 'dir' }, context(home));
  assert.equal(result.ok, false);
  assert.match(result.error, /refused/);
  assert.equal(await exists(join(outside, 'precious.txt')), true);

  const home2 = await cleanItem({ paths: [home], mode: 'dir' }, context(home));
  assert.equal(home2.ok, false, 'the home folder itself is never deleted');
  assert.equal(await exists(home), true);

  const allowed = await cleanItem({ paths: [join(outside, 'precious.txt')], mode: 'dir', allowRoot: outside }, context(home));
  assert.deepEqual(allowed, { ok: true });
});

test('command items run the owning tool and report its error', async () => {
  const home = await tempHome();
  const exec = fakeExec({ 'xcrun simctl runtime delete GOOD': '' , 'xcrun simctl runtime delete BAD': { ok: false, code: 1, stdout: '', stderr: 'warning\nRuntime is in use' } });
  const ctx = context(home, { exec });

  assert.deepEqual(await cleanItem({ command: ['xcrun', 'simctl', 'runtime', 'delete', 'GOOD'] }, ctx), { ok: true });
  assert.deepEqual(await cleanItem({ command: ['xcrun', 'simctl', 'runtime', 'delete', 'BAD'] }, ctx), { ok: false, error: 'Runtime is in use' });
});

test('trash moves a folder and the contents of another into one folder per item', async () => {
  const home = await tempHome();
  await makeFiles(home, { 'sdk/ndk/23.1/a.bin': 10, '.m2/repository/org/x.jar': 10, '.m2/repository/com/y.jar': 10 });
  const trashDir = trashRunDir(home, new Date(2026, 10, 30, 15, 4, 5));
  assert.equal(trashDir, join(home, '.Trash', 'devsweep 2026-11-30 15.04.05'));
  const ctx = context(home);

  assert.deepEqual(await cleanItem({ title: 'Android NDK 23.1', paths: [join(home, 'sdk/ndk/23.1')], mode: 'dir' }, ctx, { trashDir }), { ok: true });
  assert.deepEqual(await cleanItem({ title: 'Maven local repository', paths: [join(home, '.m2/repository')], mode: 'contents' }, ctx, { trashDir }), { ok: true });

  assert.equal(await exists(join(home, 'sdk/ndk/23.1')), false);
  assert.equal(await exists(join(trashDir, 'Android NDK 23.1/23.1/a.bin')), true);
  assert.deepEqual(await readdir(join(home, '.m2/repository')), [], 'contents mode keeps the folder itself');
  assert.deepEqual((await readdir(join(trashDir, 'Maven local repository'))).sort(), ['com', 'org']);
});

test('trash keeps both items when two paths share a name', async () => {
  const home = await tempHome();
  await makeFiles(home, { 'a/node_modules/x.js': 10, 'b/node_modules/y.js': 10 });
  const trashDir = join(home, '.Trash/devsweep test');
  const item = { title: 'two/node_modules', paths: [join(home, 'a/node_modules'), join(home, 'b/node_modules')], mode: 'dir' };
  assert.deepEqual(await cleanItem(item, context(home), { trashDir }), { ok: true });
  assert.deepEqual((await readdir(join(trashDir, 'two-node_modules'))).sort(), ['node_modules', 'node_modules 2']);
});

test('only review items that devsweep removes itself go to the Trash', () => {
  assert.equal(goesToTrash({ safety: 'review', paths: ['/x'] }), true);
  assert.equal(goesToTrash({ safety: 'review', paths: ['/x'] }, { noTrash: true }), false);
  assert.equal(goesToTrash({ safety: 'safe', paths: ['/x'] }), false);
  assert.equal(goesToTrash({ safety: 'review', command: ['docker', 'system', 'prune', '-af'] }), false);
});

test('refuses an item while its busy check reports the owning app is running', async () => {
  const home = await tempHome();
  await makeFiles(home, { 'Docker.raw': 10 });
  const item = { title: 'disk', paths: [join(home, 'Docker.raw')], mode: 'dir', busyIf: [['pgrep', '-x', 'com.docker.backend']], busyMessage: 'Docker Desktop is running.' };

  const running = await cleanItem(item, context(home, { exec: fakeExec({ 'pgrep -x com.docker.backend': '123' }) }));
  assert.deepEqual(running, { ok: false, error: 'Docker Desktop is running.' });
  assert.equal(await exists(join(home, 'Docker.raw')), true);

  assert.deepEqual(await cleanItem(item, context(home)), { ok: true });
  assert.equal(await exists(join(home, 'Docker.raw')), false);
});
