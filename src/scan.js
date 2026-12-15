import { homedir } from 'node:os';
import {
  GROUPS,
  avdItems,
  cacheItems,
  colimaItems,
  defaultProjectRoots,
  deviceSupportItems,
  dockerDesktopItems,
  dockerItems,
  homebrewItems,
  listAvds,
  ndkItems,
  nodeModulesItems,
  ollamaItems,
  simulatorRuntimeItems,
  systemImageItems,
  unavailableSimulatorItems,
  venvItems,
  walkProjects,
  xcodeAppItems,
} from './targets.js';
import { diskUsage, exec, folderOwnBytes, mapLimit } from './util.js';

export async function makeContext(overrides = {}) {
  const home = overrides.home ?? homedir();
  const ctx = { home, env: process.env, exec, now: Date.now(), platform: process.platform, ...overrides };
  if (!ctx.projectRoots) ctx.projectRoots = await defaultProjectRoots(home);
  return ctx;
}

export async function scan(ctx, { onProgress = () => {} } = {}) {
  onProgress('Looking for caches, simulators, SDKs and projects');
  const [avds, projects] = await Promise.all([listAvds(ctx), walkProjects(ctx.projectRoots)]);
  const groups = await Promise.all([
    cacheItems(ctx),
    simulatorRuntimeItems(ctx),
    unavailableSimulatorItems(ctx),
    deviceSupportItems(ctx),
    ndkItems(ctx, projects.pins),
    systemImageItems(ctx, avds),
    avdItems(ctx, avds),
    dockerItems(ctx),
    dockerDesktopItems(ctx),
    homebrewItems(ctx),
    xcodeAppItems(ctx),
    colimaItems(ctx),
    ollamaItems(ctx),
    nodeModulesItems(ctx, projects.nodeModules),
    venvItems(ctx, projects.venvs),
  ]);
  const items = groups.flat();

  const toMeasure = items.filter((i) => i.bytes === undefined);
  let done = 0;
  await mapLimit(toMeasure, 6, async (item) => {
    item.bytes = await diskUsage(item.sizePaths || item.paths || [], ctx.exec);
    // Cleaning a contents item keeps the folder, so its own blocks are not freed.
    if (item.mode === 'contents' && !item.sizePaths) item.bytes = Math.max(0, item.bytes - (await folderOwnBytes(item.paths)));
    onProgress(`Measuring sizes ${++done}/${toMeasure.length}`);
  });

  return items
    .filter((i) => i.bytes > 0)
    .map((i) => ({ ...i, selected: i.safety === 'safe' && !i.keep }))
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || b.bytes - a.bytes);
}

// Matches `clean` arguments against item ids. "ndk:*" selects every NDK.
export function selectByIds(items, patterns) {
  const unknown = [];
  const chosen = new Set();
  for (const pattern of patterns) {
    const matches = pattern.endsWith('*') ? items.filter((i) => i.id.startsWith(pattern.slice(0, -1))) : items.filter((i) => i.id === pattern);
    if (!matches.length) unknown.push(pattern);
    for (const m of matches) chosen.add(m);
  }
  return { chosen: items.filter((i) => chosen.has(i)), unknown };
}
