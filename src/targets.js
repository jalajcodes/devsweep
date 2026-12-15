import { readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { ageLabel, compareVersions, daysAgo, exists, isDir, mtime, parseSize, subdirs } from './util.js';


// Every finder returns items of this shape:
//   id        stable name for `devsweep clean <id>`
//   group     heading in the report
//   title     one line that names the thing
//   why       what it is and what happens after you delete it
//   safety    'safe' (rebuilt on demand) or 'review' (you might still want it)
//   paths     directories or files to delete, or
//   command   [program, ...args] that deletes it through the owning tool
//   mode      'contents' empties a directory but keeps it; 'dir' removes it
//   bytes     size, filled in by the scanner for path items
//   hint      short status such as "newest" or "used by Pixel_8"
//   keep      true if devsweep thinks you still use it; never preselected

export const GROUPS = ['Caches', 'Xcode and simulators', 'Android', 'Containers', 'AI models', 'Projects'];

const CACHES_MACOS = [
  ['xcode-derived-data', 'Xcode DerivedData', 'Library/Developer/Xcode/DerivedData', 'Build products and indexes. Xcode rebuilds them on the next build, which takes longer once.'],
  ['simulator-caches', 'Simulator caches', 'Library/Developer/CoreSimulator/Caches', 'Shared-library caches for simulators. The simulator rebuilds them on the next boot.'],
  ['wallpaper-aerials', 'macOS Aerial wallpaper videos', 'Library/Containers/com.apple.wallpaper.agent/Data/Library/Caches', 'Downloaded screen saver and wallpaper videos. macOS downloads them again while an Aerial wallpaper or screen saver is on.'],
  ['yarn-cache', 'Yarn cache', 'Library/Caches/Yarn', 'Downloaded packages for Yarn 1. The next install downloads what it needs.'],
  ['pnpm-store', 'pnpm store', 'Library/pnpm/store', 'Content-addressed package store for pnpm. Projects relink packages on the next install.'],
  ['cocoapods-cache', 'CocoaPods cache', 'Library/Caches/CocoaPods', 'Downloaded pods. The next `pod install` downloads them again.'],
  ['homebrew-cache', 'Homebrew downloads', 'Library/Caches/Homebrew', 'Bottles and source archives that Homebrew already installed.'],
  ['pip-cache', 'pip cache', 'Library/Caches/pip', 'Downloaded Python wheels. The next install downloads what it needs.'],
  ['spm-cache', 'Swift Package Manager cache', 'Library/Caches/org.swift.swiftpm', 'Downloaded Swift packages. The next build downloads what it needs.'],
  ['go-build-cache', 'Go build cache', 'Library/Caches/go-build', 'Compiled Go packages. The next build recompiles them.'],
  ['cypress-cache', 'Cypress binaries', 'Library/Caches/Cypress', 'Cypress app downloads. The next `cypress install` downloads the version a project needs.'],
  ['jetbrains-caches', 'JetBrains IDE caches', 'Library/Caches/JetBrains', 'Indexes and caches of IntelliJ IDEA, WebStorm and other JetBrains IDEs. The IDE indexes a project again when you open it.'],
];

const CACHES_LINUX = [
  ['yarn-cache', 'Yarn cache', '.cache/yarn', 'Downloaded packages for Yarn 1. The next install downloads what it needs.'],
  ['pnpm-store', 'pnpm store', '.local/share/pnpm/store', 'Content-addressed package store for pnpm. Projects relink packages on the next install.'],
  ['pip-cache', 'pip cache', '.cache/pip', 'Downloaded Python wheels. The next install downloads what it needs.'],
  ['go-build-cache', 'Go build cache', '.cache/go-build', 'Compiled Go packages. The next build recompiles them.'],
  ['cypress-cache', 'Cypress binaries', '.cache/Cypress', 'Cypress app downloads. The next `cypress install` downloads the version a project needs.'],
  ['jetbrains-caches', 'JetBrains IDE caches', '.cache/JetBrains', 'Indexes and caches of IntelliJ IDEA, WebStorm and other JetBrains IDEs. The IDE indexes a project again when you open it.'],
  ['homebrew-cache', 'Linuxbrew downloads', '.cache/Homebrew', 'Bottles and source archives that Homebrew already installed.'],
];

const CACHES_CROSS = [
  ['yarn-berry-cache', 'Yarn Berry global cache', '.yarn/berry/cache', 'Downloaded packages for Yarn 2 and later. The next install downloads what it needs.'],
  ['npm-cache', 'npm cache', '.npm/_cacache', 'Downloaded packages for npm. The next install downloads what it needs.'],
  ['bun-cache', 'Bun install cache', '.bun/install/cache', 'Downloaded packages for Bun. The next install downloads what it needs.'],
  ['gradle-caches', 'Gradle caches', '.gradle/caches', 'Dependencies and build caches for Gradle. The next Android build downloads them again.'],
  ['android-build-cache', 'Android build cache', '.android/build-cache', 'Old Android Gradle Plugin build cache. Builds recreate it when needed.'],
  ['cargo-registry', 'Cargo registry', '.cargo/registry', 'Downloaded Rust crates and the registry index. Cargo downloads what a build needs again.'],
  ['cargo-git', 'Cargo git checkouts', '.cargo/git', 'Git dependencies that Cargo checked out. Cargo fetches them again on the next build.'],
];


const REVIEW_DIRS_MACOS = [
  ['xcode-archives', 'Xcode Archives', 'Library/Developer/Xcode/Archives', 'Archived app builds with their debug symbols. Keep them if you symbolicate crash reports from shipped versions.'],
  ['xcode-previews', 'Xcode SwiftUI preview simulators', 'Library/Developer/Xcode/UserData/Previews', 'Simulators that Xcode creates for SwiftUI previews. Xcode creates new ones on the next preview.'],
  ['playwright-browsers', 'Playwright browsers', 'Library/Caches/ms-playwright', 'Browser builds for Playwright. Run `npx playwright install` to get them back.'],
  ['cocoapods-repos', 'CocoaPods spec repos', '.cocoapods/repos', 'Git clones of pod spec repositories. CocoaPods now uses its CDN by default. A Podfile that names a spec repo clones it again on the next `pod install`.'],
];

const REVIEW_DIRS_LINUX = [
  ['playwright-browsers', 'Playwright browsers', '.cache/ms-playwright', 'Browser builds for Playwright. Run `npx playwright install` to get them back.'],
];

const REVIEW_DIRS_CROSS = [
  ['xdg-cache', 'Tool caches in ~/.cache', '.cache', 'Caches of command-line tools. It can hold large model downloads, such as Hugging Face models, that take long to fetch again.'],
  ['maven-repo', 'Maven local repository', '.m2/repository', 'Downloaded Java dependencies. It also holds what you installed with `mvn install`, which you would need to build again.'],
  ['ruby-gems', 'Ruby gems', '.gem', 'Installed Ruby gems. Run `gem install` or `bundle install` to get them back.'],
];

const isLinux = (ctx) => ctx.platform === 'linux';

export async function cacheItems(ctx) {
  const items = [];
  const caches = [...(isLinux(ctx) ? CACHES_LINUX : CACHES_MACOS), ...CACHES_CROSS];
  const reviewDirs = [...(isLinux(ctx) ? REVIEW_DIRS_LINUX : REVIEW_DIRS_MACOS), ...REVIEW_DIRS_CROSS];
  for (const [id, title, rel, why] of caches) {
    const path = join(ctx.home, rel);
    if (await isDir(path)) items.push({ id, group: 'Caches', title, why, safety: 'safe', paths: [path], mode: 'contents' });
  }
  for (const [id, title, rel, why] of reviewDirs) {
    const path = join(ctx.home, rel);
    if (await isDir(path)) items.push({ id, group: 'Caches', title, why, safety: 'review', paths: [path], mode: 'contents' });
  }
  for (const item of [...(await pubCacheItems(ctx)), ...(await androidStudioCacheItems(ctx)), ...(await metroCacheItems(ctx))]) items.push(item);
  return items;
}

// Dart and Flutter keep downloads in hosted/ and git/. Packages from `dart pub global activate` live in bin/ and global_packages/, which stay.
async function pubCacheItems(ctx) {
  const root = ctx.env.PUB_CACHE || join(ctx.home, '.pub-cache');
  const paths = [join(root, 'hosted'), join(root, 'git')];
  const found = [];
  for (const p of paths) if (await isDir(p)) found.push(p);
  if (!found.length) return [];
  return [{ id: 'pub-cache', group: 'Caches', title: 'Dart and Flutter package cache', why: 'Packages that `flutter pub get` and `dart pub get` downloaded. The next `pub get` downloads them again.', safety: 'safe', paths: found, mode: 'contents', allowRoot: root }];
}

async function androidStudioCacheItems(ctx) {
  const root = join(ctx.home, 'Library/Caches/Google');
  const dirs = (await subdirs(root)).filter((n) => n.startsWith('AndroidStudio'));
  if (!dirs.length) return [];
  return [{ id: 'android-studio-caches', group: 'Caches', title: 'Android Studio caches', why: 'Indexes and caches of every Android Studio version you have run. Android Studio indexes a project again when you open it.', safety: 'safe', paths: dirs.map((d) => join(root, d)), mode: 'dir' }];
}

// React Native's Metro bundler keeps its caches in the temporary folder. Metro rebuilds them on the next start.
async function metroCacheItems(ctx) {
  const tmp = ctx.tmp ?? tmpdir();
  const dirs = (await subdirs(tmp)).filter((n) => n.startsWith('metro-') || n.startsWith('haste-map-'));
  if (!dirs.length) return [];
  return [{ id: 'metro-cache', group: 'Caches', title: 'Metro bundler caches', why: 'Transform caches of the React Native bundler. Metro rebuilds them on the next start, which takes longer once.', safety: 'safe', paths: dirs.map((d) => join(tmp, d)), mode: 'dir', allowRoot: tmp }];
}

// `brew cleanup` removes formula and cask versions that a newer version replaced.
export async function homebrewItems(ctx) {
  const result = await ctx.exec('brew', ['cleanup', '--dry-run'], { timeout: 120000 });
  if (!result.ok) return [];
  let bytes = 0;
  let count = 0;
  for (const line of result.stdout.split('\n')) {
    const m = /^Would remove: (\S.*?) \((?:[\d,]+ files?, )?([\d.]+\s*[KMGT]?B)\)\s*$/.exec(line);
    if (!m || !/\/(Cellar|Caskroom)\//.test(m[1])) continue;
    bytes += parseSize(m[2]);
    count++;
  }
  if (!bytes) return [];
  return [
    {
      id: 'homebrew-old-versions',
      group: 'Caches',
      title: `Old Homebrew versions (${count})`,
      why: 'Formula and cask versions that a newer version replaced. Runs `brew cleanup`, which also removes downloads older than 120 days.',
      safety: 'safe',
      command: ['brew', 'cleanup'],
      bytes,
    },
  ];
}

// Xcode apps in /Applications, such as Xcode-16.4.app next to Xcode.app. The one `xcode-select` points at is kept.
export async function xcodeAppItems(ctx) {
  const apps = ctx.applications ?? '/Applications';
  let names;
  try {
    names = (await readdir(apps)).filter((n) => /^Xcode.*\.app$/.test(n));
  } catch {
    return [];
  }
  if (names.length < 2) return [];
  const selected = await ctx.exec('xcode-select', ['-p']);
  const selectedPath = selected.ok ? selected.stdout.trim() : '';
  const items = [];
  for (const name of names) {
    const path = join(apps, name);
    let version = '';
    try {
      const plist = await readFile(join(path, 'Contents/version.plist'), 'utf8');
      version = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] || '';
    } catch {}
    const inUse = selectedPath.startsWith(path + '/');
    items.push({
      id: `xcode-app:${name}`,
      group: 'Xcode and simulators',
      title: `${name.slice(0, -4)}${version ? ` ${version}` : ''}`,
      why: 'A complete Xcode install. Download it again from the App Store or developer.apple.com if you need it.',
      safety: 'review',
      paths: [path],
      mode: 'dir',
      hint: inUse ? 'selected with xcode-select' : 'not selected',
      keep: inUse,
      allowRoot: apps,
    });
  }
  return items;
}

const SIM_PLATFORMS = {
  'com.apple.platform.iphonesimulator': 'iOS',
  'com.apple.platform.appletvsimulator': 'tvOS',
  'com.apple.platform.watchsimulator': 'watchOS',
  'com.apple.platform.xrsimulator': 'visionOS',
};

export async function simulatorRuntimeItems(ctx) {
  const result = await ctx.exec('xcrun', ['simctl', 'runtime', 'list', '-j']);
  if (!result.ok) return [];
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    return [];
  }
  const runtimes = Object.values(data).filter((r) => r && r.identifier && r.deletable !== false);
  const newest = {};
  for (const r of runtimes) {
    const p = r.platformIdentifier;
    if (!newest[p] || compareVersions(r.version, newest[p].version) > 0) newest[p] = r;
  }
  return runtimes.map((r) => {
    const platform = SIM_PLATFORMS[r.platformIdentifier] || 'Simulator';
    const isNewest = newest[r.platformIdentifier] === r;
    const used = ageLabel(daysAgo(Date.parse(r.lastUsedAt), ctx.now));
    return {
      id: `sim-runtime:${r.build}`,
      group: 'Xcode and simulators',
      title: `${platform} ${r.version} simulator runtime (${r.build})`,
      why: 'A simulator runtime that Xcode downloaded. Get it back from Xcode > Settings > Components.',
      safety: 'review',
      command: ['xcrun', 'simctl', 'runtime', 'delete', r.identifier],
      bytes: r.sizeBytes || 0,
      hint: [isNewest ? 'newest' : '', used ? `last used ${used}` : ''].filter(Boolean).join(', '),
      keep: isNewest,
    };
  });
}

export async function unavailableSimulatorItems(ctx) {
  const result = await ctx.exec('xcrun', ['simctl', 'list', 'devices', 'unavailable', '-j']);
  if (!result.ok) return [];
  let devices = [];
  try {
    devices = Object.values(JSON.parse(result.stdout).devices || {}).flat();
  } catch {
    return [];
  }
  if (!devices.length) return [];
  const root = join(ctx.home, 'Library/Developer/CoreSimulator/Devices');
  return [
    {
      id: 'sim-unavailable',
      group: 'Xcode and simulators',
      title: `${devices.length} simulator${devices.length === 1 ? '' : 's'} with no installed runtime`,
      why: 'Simulators whose runtime is gone. Nothing can boot them.',
      safety: 'safe',
      command: ['xcrun', 'simctl', 'delete', 'unavailable'],
      sizePaths: devices.map((d) => join(root, d.udid)),
    },
  ];
}

const DEVICE_SUPPORT_DIRS = ['iOS DeviceSupport', 'watchOS DeviceSupport', 'tvOS DeviceSupport', 'visionOS DeviceSupport'];

// Folder names look like "iPhone15,4 26.5 (23F77)" or, from older Xcode versions, "16.4 (20E247)".
export function parseDeviceSupportName(name) {
  const m = /^(?:(\S+,\S+)\s+)?(\d+(?:\.\d+)*)\s*\(([^)]+)\)/.exec(name);
  if (!m) return { model: '', version: '0' };
  return { model: m[1] || '', version: m[2] };
}

export async function deviceSupportItems(ctx) {
  const items = [];
  for (const dirName of DEVICE_SUPPORT_DIRS) {
    const root = join(ctx.home, 'Library/Developer/Xcode', dirName);
    const names = await subdirs(root);
    const newest = {};
    for (const name of names) {
      const { model, version } = parseDeviceSupportName(name);
      if (!newest[model] || compareVersions(version, newest[model].version) > 0) newest[model] = { name, version };
    }
    for (const name of names) {
      const { model } = parseDeviceSupportName(name);
      const isNewest = newest[model]?.name === name;
      items.push({
        id: `device-support:${dirName.split(' ')[0]}:${name}`,
        group: 'Xcode and simulators',
        title: `${dirName.replace(' DeviceSupport', '')} device symbols ${name}`,
        why: 'Debug symbols Xcode copied from a connected device. Xcode copies them again when that device connects.',
        safety: 'review',
        paths: [join(root, name)],
        mode: 'dir',
        hint: isNewest ? 'newest for this device' : 'older version',
        keep: isNewest,
      });
    }
  }
  return items;
}

export function androidSdkRoot(ctx) {
  return ctx.env.ANDROID_HOME || ctx.env.ANDROID_SDK_ROOT || join(ctx.home, isLinux(ctx) ? 'Android/Sdk' : 'Library/Android/sdk');
}

function avdHome(ctx) {
  return ctx.env.ANDROID_AVD_HOME || join(ctx.home, '.android/avd');
}

export async function listAvds(ctx) {
  const root = avdHome(ctx);
  const avds = [];
  for (const name of await subdirs(root)) {
    if (!name.endsWith('.avd')) continue;
    let image = '';
    try {
      const config = await readFile(join(root, name, 'config.ini'), 'utf8');
      image = /^image\.sysdir\.1\s*=\s*(.+)$/m.exec(config)?.[1]?.trim().replace(/\/+$/, '') || '';
    } catch {}
    avds.push({ name: name.slice(0, -4), dir: join(root, name), ini: join(root, `${name.slice(0, -4)}.ini`), image });
  }
  return avds;
}

export async function ndkItems(ctx, pins) {
  const root = join(androidSdkRoot(ctx), 'ndk');
  return (await subdirs(root)).map((version) => {
    const users = pins.get(version) || [];
    return {
      id: `ndk:${version}`,
      group: 'Android',
      title: `Android NDK ${version}`,
      why: 'Native development kit for one version. A Gradle build installs the version it needs again.',
      safety: 'review',
      paths: [join(root, version)],
      mode: 'dir',
      hint: users.length ? `pinned by ${users.slice(0, 2).join(', ')}${users.length > 2 ? ` and ${users.length - 2} more` : ''}` : 'not pinned in scanned projects',
      keep: users.length > 0,
      allowRoot: androidSdkRoot(ctx),
    };
  });
}

export async function systemImageItems(ctx, avds) {
  const sdk = androidSdkRoot(ctx);
  const root = join(sdk, 'system-images');
  const items = [];
  for (const api of await subdirs(root)) {
    for (const tag of await subdirs(join(root, api))) {
      for (const abi of await subdirs(join(root, api, tag))) {
        const rel = `system-images/${api}/${tag}/${abi}`;
        const users = avds.filter((a) => a.image === rel).map((a) => a.name);
        items.push({
          id: `system-image:${api}/${tag}/${abi}`,
          group: 'Android',
          title: `Android system image ${api} ${tag} ${abi}`,
          why: 'Emulator system image. Android Studio downloads it again from the SDK Manager.',
          safety: 'review',
          paths: [join(root, api, tag, abi)],
          mode: 'dir',
          hint: users.length ? `used by ${users.join(', ')}` : 'no emulator uses it',
          keep: users.length > 0,
          pruneUpTo: root,
          allowRoot: sdk,
        });
      }
    }
  }
  return items;
}

export async function avdItems(ctx, avds) {
  return avds.map((avd) => ({
    id: `avd:${avd.name}`,
    group: 'Android',
    title: `Android emulator ${avd.name}`,
    why: 'An emulator with its disk, apps and snapshots. Deleting it removes everything installed on it.',
    safety: 'review',
    paths: [avd.dir, avd.ini],
    mode: 'dir',
    keep: true,
    allowRoot: avdHome(ctx),
  }));
}

export async function dockerItems(ctx) {
  const result = await ctx.exec('docker', ['system', 'df', '--format', '{{json .}}'], { timeout: 10000 });
  if (!result.ok) return [];
  let bytes = 0;
  for (const line of result.stdout.split('\n')) {
    try {
      const row = JSON.parse(line);
      if (row.Type !== 'Local Volumes') bytes += parseSize(row.Reclaimable);
    } catch {}
  }
  if (!bytes) return [];
  return [
    {
      id: 'docker-prune',
      group: 'Containers',
      title: 'Docker images, stopped containers and build cache',
      why: 'Runs `docker system prune -af`. It keeps volumes, so database data survives. Images download again on the next pull.',
      safety: 'review',
      command: ['docker', 'system', 'prune', '-af'],
      bytes,
      hint: 'reclaimable now',
    },
  ];
}

// Docker Desktop keeps every image, container and volume in one disk image. Deleting it resets Docker Desktop.
export async function dockerDesktopItems(ctx) {
  const path = join(ctx.home, 'Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw');
  try {
    if (!(await stat(path)).isFile()) return [];
  } catch {
    return [];
  }
  return [
    {
      id: 'docker-desktop-disk',
      group: 'Containers',
      title: 'Docker Desktop disk image',
      why: 'Holds every Docker Desktop image, container and volume, including database data in volumes. Docker Desktop creates an empty disk on its next start.',
      safety: 'review',
      paths: [path],
      mode: 'dir',
      hint: 'quit Docker Desktop first',
      busyIf: [
        ['pgrep', '-x', 'com.docker.backend'],
        ['pgrep', '-x', 'Docker Desktop'],
      ],
      busyMessage: 'Docker Desktop is running. Quit it, then run devsweep again.',
    },
  ];
}

export async function colimaItems(ctx) {
  const result = await ctx.exec('colima', ['list', '--json']);
  if (!result.ok) return [];
  const items = [];
  for (const line of result.stdout.split('\n')) {
    let profile;
    try {
      profile = JSON.parse(line);
    } catch {
      continue;
    }
    const name = profile.name;
    const instance = name === 'default' ? 'colima' : `colima-${name}`;
    items.push({
      id: `colima:${name}`,
      group: 'Containers',
      title: `Colima VM "${name}"`,
      why: 'Runs `colima delete --data`, which removes the VM with all its images, containers and volumes. `colima start` creates a fresh one.',
      safety: 'review',
      command: ['colima', 'delete', '--force', '--data', '--profile', name],
      sizePaths: [join(ctx.home, '.colima/_lima', instance), join(ctx.home, '.colima/_lima/_disks', instance)],
      hint: String(profile.status || '').toLowerCase(),
    });
  }
  return items;
}

export async function ollamaItems(ctx) {
  const result = await ctx.exec('ollama', ['list']);
  if (result.ok) {
    return result.stdout
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(/\s{2,}/))
      .filter((cols) => cols.length >= 3 && cols[0])
      .map(([name, , size, modified]) => ({
        id: `ollama:${name}`,
        group: 'AI models',
        title: `Ollama model ${name}`,
        why: 'A local model. `ollama pull` downloads it again.',
        safety: 'review',
        command: ['ollama', 'rm', name],
        bytes: parseSize(size),
        hint: modified ? `modified ${modified.toLowerCase()}` : '',
      }));
  }
  // The Ollama server is not running, so fall back to the model folder.
  const models = join(ctx.home, '.ollama/models');
  if (!(await isDir(models))) return [];
  return [
    {
      id: 'ollama-models',
      group: 'AI models',
      title: 'All Ollama models',
      why: 'Every model Ollama downloaded. Start Ollama to see and delete models one by one.',
      safety: 'review',
      paths: [models],
      mode: 'dir',
    },
  ];
}

const VENV_NAMES = new Set(['.venv', 'venv', '.env', 'env']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'Pods', 'build', 'dist', '.gradle', '.next', 'DerivedData', 'vendor', '.venv', 'venv', 'target']);
const NDK_PIN = /ndkVersion["']?\s*[=:]?\s*["']?(\d+\.\d+\.\d+)/g;
const PIN_FILES = new Set(['build.gradle', 'build.gradle.kts', 'gradle.properties', 'app.json', 'app.config.js', 'app.config.ts']);

// Walks project folders once. It collects node_modules folders and the NDK versions that projects pin.
export async function walkProjects(roots, { maxDepth = 5 } = {}) {
  const nodeModules = [];
  const venvs = [];
  const pins = new Map();
  async function visit(dir, depth, root) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === 'node_modules') nodeModules.push({ path: full, project: dir, root });
        else if (VENV_NAMES.has(e.name)) venvs.push({ path: full, project: dir, root });
        else if (!SKIP_DIRS.has(e.name) && depth < maxDepth && !e.name.startsWith('.')) await visit(full, depth + 1, root);
      } else if (e.isFile() && PIN_FILES.has(e.name)) {
        let text;
        try {
          text = await readFile(full, 'utf8');
        } catch {
          continue;
        }
        for (const m of text.matchAll(NDK_PIN)) {
          const users = pins.get(m[1]) || [];
          const project = basename(projectDir(dir));
          if (!users.includes(project)) users.push(project);
          pins.set(m[1], users);
        }
      }
    }
  }
  for (const root of roots) await visit(root, 0, root);
  return { nodeModules, venvs, pins };
}

// A React Native project keeps Gradle files in android/ or android/app/, so name the project above them.
function projectDir(dir) {
  let d = dir;
  while (['android', 'app'].includes(basename(d))) d = dirname(d);
  return d;
}

export async function nodeModulesItems(ctx, found) {
  return Promise.all(
    found.map(async ({ path, project, root }) => {
      const installed = (await mtime(join(path, '.package-lock.json'))) ?? (await mtime(join(path, '.yarn-integrity'))) ?? (await mtime(path));
      const days = daysAgo(installed, ctx.now);
      const name = relative(dirname(root), project) || basename(project);
      return {
        id: `node-modules:${name}`,
        group: 'Projects',
        title: `${name}/node_modules`,
        why: 'Installed packages for one project. Run your package manager install command to get them back.',
        safety: 'review',
        paths: [path],
        mode: 'dir',
        hint: days === undefined ? '' : `installed ${ageLabel(days)}`,
        keep: days !== undefined && days < 30,
        days,
      };
    }),
  );
}

export async function venvItems(ctx, found) {
  const items = [];
  for (const { path, project, root } of found) {
    const hasCfg = await exists(join(path, 'pyvenv.cfg'));
    const hasBin = await exists(join(path, 'bin', 'python')) || await exists(join(path, 'Scripts', 'python.exe'));
    if (!hasCfg && !hasBin) continue;
    const name = relative(dirname(root), project) || basename(project);
    items.push({
      id: `venv:${name}/${basename(path)}`,
      group: 'Projects',
      title: `${name}/${basename(path)}`,
      why: 'A Python virtual environment. Recreate it with `python -m venv` and `pip install -r requirements.txt`.',
      safety: 'review',
      paths: [path],
      mode: 'dir',
    });
  }
  return items;
}

export const DEFAULT_PROJECT_DIRS = ['projects', 'code', 'Code', 'dev', 'src', 'Developer', 'workspace', 'repos', 'git', 'Projects', 'Sites'];

export async function defaultProjectRoots(home) {
  const roots = [];
  for (const name of DEFAULT_PROJECT_DIRS) {
    const path = join(home, name);
    // macOS file systems usually ignore case, so "code" and "Code" can be the same folder.
    if ((await isDir(path)) && !roots.some((r) => r.toLowerCase() === path.toLowerCase())) roots.push(path);
  }
  return roots;
}
