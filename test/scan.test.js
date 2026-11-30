import assert from 'node:assert/strict';
import { utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { scan, selectByIds } from '../src/scan.js';
import { parseDeviceSupportName, walkProjects } from '../src/targets.js';
import { compareVersions, parseSize } from '../src/util.js';
import { context, fakeExec, makeFiles, tempHome } from './helpers.js';

const byId = (items) => Object.fromEntries(items.map((i) => [i.id, i]));

test('finds caches that exist, measures them, and preselects only safe ones', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'Library/Developer/Xcode/DerivedData/App-abc/Build/big.o': 300_000,
    '.npm/_cacache/content/x': 50_000,
    '.cache/huggingface/model.bin': 200_000,
    'Library/Caches/Yarn/.keep': '',
  });
  const items = byId(await scan(context(home)));

  assert.ok(items['xcode-derived-data'].bytes >= 300_000);
  assert.equal(items['xcode-derived-data'].selected, true);
  assert.equal(items['xdg-cache'].safety, 'review');
  assert.equal(items['xdg-cache'].selected, false);
  assert.equal(items['gradle-caches'], undefined, 'missing folders are not listed');
});

test('keeps the NDK a project pins and offers the others', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'Library/Android/sdk/ndk/23.1.7779620/source.properties': 40_000,
    'Library/Android/sdk/ndk/27.0.12077973/source.properties': 40_000,
    'projects/shop-app/android/build.gradle': 'ext {\n  ndkVersion = "27.0.12077973"\n}\n',
    'projects/other/gradle.properties': 'android.ndkVersion=23.9.9999999\n',
  });
  const items = byId(await scan(context(home, { projectRoots: [join(home, 'projects')] })));

  assert.equal(items['ndk:27.0.12077973'].keep, true);
  assert.equal(items['ndk:27.0.12077973'].hint, 'pinned by shop-app');
  assert.equal(items['ndk:23.1.7779620'].keep, false);
  assert.equal(items['ndk:23.1.7779620'].hint, 'not pinned in scanned projects');
});

test('marks system images that no emulator uses', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'Library/Android/sdk/system-images/android-34/google_apis/arm64-v8a/system.img': 60_000,
    'Library/Android/sdk/system-images/android-36/google_apis/arm64-v8a/system.img': 60_000,
    '.android/avd/Pixel_8.avd/config.ini': 'hw.ramSize=2048\nimage.sysdir.1=system-images/android-36/google_apis/arm64-v8a/\n',
    '.android/avd/Pixel_8.ini': 'path=x\n',
  });
  const items = byId(await scan(context(home)));

  assert.equal(items['system-image:android-34/google_apis/arm64-v8a'].hint, 'no emulator uses it');
  assert.equal(items['system-image:android-34/google_apis/arm64-v8a'].keep, false);
  assert.equal(items['system-image:android-36/google_apis/arm64-v8a'].hint, 'used by Pixel_8');
  assert.equal(items['avd:Pixel_8'].keep, true);
});

test('lists simulator runtimes from simctl and keeps the newest per platform', async () => {
  const home = await tempHome();
  const runtimes = {
    A: { identifier: 'A', build: '22G86', version: '18.6', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 9e9, deletable: true, lastUsedAt: '2026-06-01T00:00:00Z' },
    B: { identifier: 'B', build: '23F77', version: '26.5', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 10e9, deletable: true },
    C: { identifier: 'C', build: '22J1', version: '18.2', platformIdentifier: 'com.apple.platform.watchsimulator', sizeBytes: 4e9, deletable: true },
  };
  const exec = fakeExec({ 'xcrun simctl runtime list -j': JSON.stringify(runtimes) });
  const items = byId(await scan(context(home, { exec })));

  assert.equal(items['sim-runtime:22G86'].keep, false);
  assert.match(items['sim-runtime:22G86'].hint, /last used/);
  assert.equal(items['sim-runtime:23F77'].keep, true);
  assert.equal(items['sim-runtime:22J1'].keep, true, 'the only watchOS runtime is the newest for its platform');
  assert.deepEqual(items['sim-runtime:22G86'].command, ['xcrun', 'simctl', 'runtime', 'delete', 'A']);
});

test('reads Docker reclaimable space but leaves volumes out', async () => {
  const home = await tempHome();
  const df = [
    { Type: 'Images', Reclaimable: '2.5GB (80%)' },
    { Type: 'Containers', Reclaimable: '100MB (50%)' },
    { Type: 'Local Volumes', Reclaimable: '9GB (100%)' },
    { Type: 'Build Cache', Reclaimable: '400MB' },
  ];
  const exec = fakeExec({ 'docker system df': df.map((r) => JSON.stringify(r)).join('\n') });
  const items = byId(await scan(context(home, { exec })));

  assert.equal(items['docker-prune'].bytes, 3_000_000_000);
  assert.deepEqual(items['docker-prune'].command, ['docker', 'system', 'prune', '-af']);
});

test('finds node_modules without descending into them and dates the install', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'code/old-site/node_modules/react/index.js': 20_000,
    'code/old-site/node_modules/react/node_modules/inner/index.js': 1_000,
    'code/old-site/node_modules/.package-lock.json': '{}',
    'code/mono/packages/web/node_modules/x/index.js': 5_000,
  });
  const lock = join(home, 'code/old-site/node_modules/.package-lock.json');
  const old = new Date('2026-01-01T00:00:00Z');
  await utimes(lock, old, old);

  const { nodeModules } = await walkProjects([join(home, 'code')]);
  assert.deepEqual(nodeModules.map((n) => n.path.slice(home.length)).sort(), ['/code/mono/packages/web/node_modules', '/code/old-site/node_modules']);

  const items = byId(await scan(context(home, { projectRoots: [join(home, 'code')] })));
  assert.match(items['node-modules:code/old-site'].hint, /installed 11 months ago/);
  assert.equal(items['node-modules:code/old-site'].keep, false);
});

test('selectByIds supports exact ids and a trailing wildcard', () => {
  const items = [{ id: 'ndk:23.1' }, { id: 'ndk:27.0' }, { id: 'npm-cache' }];
  const { chosen, unknown } = selectByIds(items, ['ndk:*', 'npm-cache', 'nope']);
  assert.deepEqual(chosen.map((i) => i.id), ['ndk:23.1', 'ndk:27.0', 'npm-cache']);
  assert.deepEqual(unknown, ['nope']);
});

test('parses sizes and versions', () => {
  assert.equal(parseSize('1.2GB (40%)'), 1_200_000_000);
  assert.equal(parseSize('4.7 GB'), 4_700_000_000);
  assert.equal(parseSize('0B'), 0);
  assert.ok(compareVersions('26.5', '18.6') > 0);
  assert.ok(compareVersions('18.10', '18.6') > 0);
  assert.deepEqual(parseDeviceSupportName('iPhone15,4 26.5 (23F77)'), { model: 'iPhone15,4', version: '26.5' });
  assert.deepEqual(parseDeviceSupportName('16.4 (20E247)'), { model: '', version: '16.4' });
});
