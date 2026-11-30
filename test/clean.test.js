import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanItem } from '../src/clean.js';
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
