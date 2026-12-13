import assert from 'node:assert/strict';
import { utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseArgs } from '../src/cli.js';
import { loadConfig, parseConfig } from '../src/config.js';
import { scan, selectByIds } from '../src/scan.js';
import { parseDeviceSupportName, walkProjects, venvItems } from '../src/targets.js';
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

test('finds Rust, Dart, Maven, CocoaPods, JetBrains, Android Studio and Metro caches', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    '.cargo/registry/cache/x.crate': 30_000,
    '.cargo/git/checkouts/y/z': 30_000,
    '.pub-cache/hosted/pub.dev/http-1.0/lib.dart': 30_000,
    '.pub-cache/bin/tool': 'global package, keep',
    '.m2/repository/org/x.jar': 30_000,
    '.cocoapods/repos/trunk/Specs/x.json': 30_000,
    'Library/Caches/JetBrains/IntelliJIdea2026.2/index/x': 30_000,
    'Library/Caches/Google/AndroidStudio2026.1/caches/x': 30_000,
    'Library/Caches/Google/Chrome/Default/x': 30_000,
    'tmp/metro-cache-1/x': 30_000,
    'tmp/haste-map-abc/x': 30_000,
    'tmp/unrelated/x': 30_000,
  });
  const items = byId(await scan(context(home)));

  for (const id of ['cargo-registry', 'cargo-git', 'pub-cache', 'jetbrains-caches', 'android-studio-caches', 'metro-cache']) assert.equal(items[id]?.safety, 'safe', id);
  for (const id of ['maven-repo', 'cocoapods-repos']) assert.equal(items[id]?.safety, 'review', id);
  assert.deepEqual(items['pub-cache'].paths, [join(home, '.pub-cache/hosted')], 'global packages in bin/ are left alone');
  assert.deepEqual(items['android-studio-caches'].paths, [join(home, 'Library/Caches/Google/AndroidStudio2026.1')], 'Chrome caches are left alone');
  assert.deepEqual(items['metro-cache'].paths.sort(), [join(home, 'tmp/haste-map-abc'), join(home, 'tmp/metro-cache-1')]);
});

test('sums old Homebrew versions from a dry run and ignores its download cache', async () => {
  const home = await tempHome();
  const dryRun = [
    'Would remove: /opt/homebrew/Cellar/node/22.1.0 (2,345 files, 80.5MB)',
    'Would remove: /opt/homebrew/Caskroom/android-studio/2025.1 (1.2GB)',
    'Would remove: /Users/me/Library/Caches/Homebrew/downloads/abc--wget.bottle.tar.gz (1.5MB)',
    '==> This operation would free approximately 1.3GB of disk space.',
  ].join('\n');
  const items = byId(await scan(context(home, { exec: fakeExec({ 'brew cleanup --dry-run': dryRun }) })));

  assert.equal(items['homebrew-old-versions'].bytes, 1_280_500_000);
  assert.equal(items['homebrew-old-versions'].title, 'Old Homebrew versions (2)');
  assert.deepEqual(items['homebrew-old-versions'].command, ['brew', 'cleanup']);
});

test('offers extra Xcode apps and keeps the one xcode-select points at', async () => {
  const home = await tempHome();
  const plist = (v) => `<plist><dict><key>CFBundleShortVersionString</key>\n<string>${v}</string></dict></plist>`;
  await makeFiles(home, {
    'Applications/Xcode.app/Contents/version.plist': plist('26.5'),
    'Applications/Xcode.app/Contents/big': 40_000,
    'Applications/Xcode-16.4.app/Contents/version.plist': plist('16.4'),
    'Applications/Xcode-16.4.app/Contents/big': 40_000,
    'Applications/Other.app/Contents/big': 40_000,
  });
  const exec = fakeExec({ 'xcode-select -p': `${home}/Applications/Xcode.app/Contents/Developer\n` });
  const items = byId(await scan(context(home, { exec })));

  assert.equal(items['xcode-app:Xcode.app'].keep, true);
  assert.equal(items['xcode-app:Xcode.app'].title, 'Xcode 26.5');
  assert.equal(items['xcode-app:Xcode-16.4.app'].keep, false);
  assert.equal(items['xcode-app:Xcode-16.4.app'].hint, 'not selected');
  assert.equal(items['xcode-app:Other.app'], undefined);
});

test('finds SPM cache, Xcode previews, and Ruby gems', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'Library/Caches/org.swift.swiftpm/repositories/x': 50_000,
    'Library/Developer/Xcode/UserData/Previews/Simulator Devices/x': 50_000,
    '.gem/ruby/3.2.0/gems/x/lib.rb': 30_000,
  });
  const items = byId(await scan(context(home)));

  assert.equal(items['spm-cache']?.safety, 'safe');
  assert.equal(items['xcode-previews']?.safety, 'review');
  assert.equal(items['ruby-gems']?.safety, 'review');
});

test('finds Python virtual environments in project directories', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'projects/ml-app/.venv/pyvenv.cfg': 'home = /usr/bin',
    'projects/ml-app/.venv/bin/python': '',
    'projects/ml-app/.venv/lib/site-packages/numpy/x': 50_000,
    'projects/not-a-venv/.venv/random-file': 'not a real venv',
  });
  const items = byId(await scan(context(home, { projectRoots: [join(home, 'projects')] })));

  assert.ok(items['venv:projects/ml-app/.venv']);
  assert.equal(items['venv:projects/ml-app/.venv'].safety, 'review');
  assert.equal(items['venv:projects/not-a-venv/.venv'], undefined, 'directories without pyvenv.cfg or bin/python are skipped');
});

test('parseConfig reads project directories and no-trash setting', () => {
  const config = parseConfig('# comment\nprojects=~/work\nprojects=~/code\nno-trash=true\n', '/Users/test');
  assert.deepEqual(config.projects.length, 2);
  assert.ok(config.projects[0].includes('work'));
  assert.equal(config.noTrash, true);
});

test('parseConfig returns empty object for empty or missing config', () => {
  const config = parseConfig('', '/Users/test');
  assert.deepEqual(config, {});
});

test('lists the Docker Desktop disk image as a review item with a busy check', async () => {
  const home = await tempHome();
  await makeFiles(home, { 'Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw': 50_000 });
  const items = byId(await scan(context(home)));

  assert.equal(items['docker-desktop-disk'].safety, 'review');
  assert.ok(items['docker-desktop-disk'].busyIf.length > 0);
});

// --- New target tests ---

test('SPM cache is safe and measured correctly', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'Library/Caches/org.swift.swiftpm/repositories/swift-argument-parser/x': 100_000,
    'Library/Caches/org.swift.swiftpm/repositories/swift-nio/y': 200_000,
  });
  const items = byId(await scan(context(home)));

  assert.equal(items['spm-cache'].safety, 'safe');
  assert.equal(items['spm-cache'].group, 'Caches');
  assert.ok(items['spm-cache'].bytes >= 300_000);
  assert.equal(items['spm-cache'].selected, true, 'safe items are preselected');
});

test('SPM cache is not listed when the directory does not exist', async () => {
  const home = await tempHome();
  const items = byId(await scan(context(home)));
  assert.equal(items['spm-cache'], undefined);
});

test('Xcode previews is review and not preselected', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'Library/Developer/Xcode/UserData/Previews/Simulator Devices/device1/data': 100_000,
    'Library/Developer/Xcode/UserData/Previews/Simulator Devices/device2/data': 100_000,
  });
  const items = byId(await scan(context(home)));

  assert.equal(items['xcode-previews'].safety, 'review');
  assert.equal(items['xcode-previews'].selected, false, 'review items are not preselected');
  assert.ok(items['xcode-previews'].bytes >= 200_000);
});

test('Ruby gems is review and found in the right location', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    '.gem/ruby/3.2.0/gems/rails-7.0/lib/rails.rb': 50_000,
    '.gem/ruby/3.2.0/gems/nokogiri-1.15/lib/nokogiri.rb': 50_000,
    '.gem/ruby/3.2.0/cache/rails-7.0.gem': 30_000,
  });
  const items = byId(await scan(context(home)));

  assert.equal(items['ruby-gems'].safety, 'review');
  assert.equal(items['ruby-gems'].group, 'Caches');
  assert.ok(items['ruby-gems'].bytes >= 130_000);
});

test('empty Ruby gems directory is not listed', async () => {
  const home = await tempHome();
  await makeFiles(home, { '.gem/.keep': '' });
  const items = byId(await scan(context(home)));
  assert.equal(items['ruby-gems'], undefined, 'empty dir has 0 bytes and is filtered out');
});

// --- Venv tests ---

test('venv with pyvenv.cfg but no bin/python is still detected', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'projects/api/.venv/pyvenv.cfg': 'home = /usr/local/bin\nversion = 3.11.0',
    'projects/api/.venv/lib/python3.11/site-packages/flask/x': 40_000,
  });
  const items = byId(await scan(context(home, { projectRoots: [join(home, 'projects')] })));

  assert.ok(items['venv:projects/api/.venv']);
  assert.equal(items['venv:projects/api/.venv'].safety, 'review');
  assert.equal(items['venv:projects/api/.venv'].group, 'Projects');
});

test('venv with bin/python but no pyvenv.cfg is still detected', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'projects/legacy/venv/bin/python': '',
    'projects/legacy/venv/lib/x': 40_000,
  });
  const items = byId(await scan(context(home, { projectRoots: [join(home, 'projects')] })));

  assert.ok(items['venv:projects/legacy/venv']);
});

test('directory named .venv without venv markers is not listed', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'projects/confused/.venv/something-else': 40_000,
  });
  const items = byId(await scan(context(home, { projectRoots: [join(home, 'projects')] })));

  assert.equal(items['venv:projects/confused/.venv'], undefined);
});

test('multiple venvs in different projects are found independently', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'projects/app1/.venv/pyvenv.cfg': 'home = /usr/bin',
    'projects/app1/.venv/lib/x': 30_000,
    'projects/app2/venv/pyvenv.cfg': 'home = /usr/bin',
    'projects/app2/venv/lib/x': 30_000,
  });
  const items = byId(await scan(context(home, { projectRoots: [join(home, 'projects')] })));

  assert.ok(items['venv:projects/app1/.venv']);
  assert.ok(items['venv:projects/app2/venv']);
});

test('walkProjects collects venvs alongside node_modules and pins', async () => {
  const home = await tempHome();
  await makeFiles(home, {
    'code/fullstack/node_modules/express/index.js': 10_000,
    'code/fullstack/.venv/pyvenv.cfg': 'home = /usr/bin',
    'code/fullstack/.venv/lib/x': 10_000,
    'code/fullstack/android/build.gradle': 'ext { ndkVersion = "25.1.8937393" }',
  });
  const result = await walkProjects([join(home, 'code')]);

  assert.equal(result.nodeModules.length, 1);
  assert.equal(result.venvs.length, 1);
  assert.ok(result.pins.has('25.1.8937393'));
});

// --- Config tests ---

test('parseConfig handles tilde expansion for home directory', () => {
  const config = parseConfig('projects=~/projects\nprojects=~/code', '/home/user');
  assert.ok(config.projects[0].startsWith('/home/user'));
  assert.ok(config.projects[1].startsWith('/home/user'));
});

test('parseConfig ignores blank lines and comments', () => {
  const config = parseConfig('\n# This is a comment\n  \n  # Another comment\nprojects=~/work\n', '/home/user');
  assert.equal(config.projects.length, 1);
});

test('parseConfig handles no-trash=false', () => {
  const config = parseConfig('no-trash=false\n', '/home/user');
  assert.equal(config.noTrash, false);
});

test('parseConfig ignores unknown keys gracefully', () => {
  const config = parseConfig('unknown-key=value\nprojects=~/work\n', '/home/user');
  assert.equal(config.projects.length, 1);
  assert.equal(config['unknown-key'], undefined);
});

test('loadConfig returns empty object when no config file exists', async () => {
  const home = await tempHome();
  const config = loadConfig(home);
  assert.deepEqual(config, {});
});

test('loadConfig reads from ~/.devsweeprc', async () => {
  const home = await tempHome();
  await makeFiles(home, { '.devsweeprc': 'projects=~/mycode\nno-trash=true\n' });
  const config = loadConfig(home);
  assert.equal(config.projects.length, 1);
  assert.equal(config.noTrash, true);
});

// --- parseArgs edge cases ---

test('parseArgs handles --since with valid and invalid inputs', () => {
  const opts = parseArgs(['scan', '--since', '30']);
  assert.equal(opts.since, 30);
  assert.equal(opts.command, 'scan');

  assert.throws(() => parseArgs(['scan', '--since']), /needs a number/);
  assert.throws(() => parseArgs(['scan', '--since', '-5']), /positive/);
  assert.throws(() => parseArgs(['scan', '--since', 'abc']), /positive/);
});

test('parseArgs handles --top with valid and invalid inputs', () => {
  const opts = parseArgs(['scan', '--top', '5']);
  assert.equal(opts.top, 5);

  assert.throws(() => parseArgs(['scan', '--top']), /needs a number/);
  assert.throws(() => parseArgs(['scan', '--top', '0']), /positive/);
  assert.throws(() => parseArgs(['scan', '--top', '-1']), /positive/);
});

test('parseArgs handles --since= and --top= inline syntax', () => {
  const opts = parseArgs(['scan', '--since=60', '--top=10']);
  assert.equal(opts.since, 60);
  assert.equal(opts.top, 10);
});

test('parseArgs accepts --stale as an alias for --since', () => {
  const opts = parseArgs(['scan', '--stale', '90']);
  assert.equal(opts.since, 90);
});

test('parseArgs handles schedule command with --on and --off', () => {
  const on = parseArgs(['schedule', '--on']);
  assert.equal(on.command, 'schedule');
  assert.equal(on.scheduleOn, true);

  const off = parseArgs(['schedule', '--off']);
  assert.equal(off.command, 'schedule');
  assert.equal(off.scheduleOff, true);

  const bare = parseArgs(['schedule']);
  assert.equal(bare.command, 'schedule');
  assert.equal(bare.scheduleOn, undefined);
  assert.equal(bare.scheduleOff, undefined);
});
