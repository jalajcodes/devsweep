import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanItem } from './clean.js';
import { makeContext, scan, selectByIds } from './scan.js';
import { confirm, itemLine, pick, selectedTotal, spinner } from './ui.js';
import { c, formatBytes, freeBytes } from './util.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const HELP = `
${c.bold('devsweep')} ${VERSION}: find and delete the space that developer tools use on your Mac.

${c.bold('Usage')}
  devsweep                     scan, pick items in a checklist, confirm, delete
  devsweep scan [--json]       print what devsweep found and delete nothing
  devsweep clean <id>...       delete items by id ("ndk:*" matches every NDK)
  devsweep clean --safe        delete every item marked safe

${c.bold('Options')}
  -y, --yes          do not ask before deleting
  --dry-run          show what would be deleted and delete nothing
  --projects <dir>   look for node_modules and NDK pins in <dir> (repeatable)
  --no-projects      skip the project scan
  --json             print the scan as JSON
  -h, --help         show this help
  -v, --version      show the version

${c.bold('Safety')}
  "safe" items are caches that tools rebuild on demand. "review" items are
  things you might still want, so devsweep never preselects them. devsweep
  never uses sudo and only deletes inside your home folder or Android SDK.

https://jalajcodes.github.io/devsweep/
`;

export function parseArgs(argv) {
  const opts = { command: null, ids: [], yes: false, dryRun: false, json: false, safe: false, projects: [], noProjects: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-v' || a === '--version') opts.version = true;
    else if (a === '-y' || a === '--yes') opts.yes = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--safe') opts.safe = true;
    else if (a === '--no-projects') opts.noProjects = true;
    else if (a === '--projects') {
      if (!argv[i + 1]) throw new Error('--projects needs a folder');
      opts.projects.push(resolve(argv[++i]));
    } else if (a.startsWith('--projects=')) opts.projects.push(resolve(a.slice(11)));
    else if (a.startsWith('-')) throw new Error(`unknown option ${a}`);
    else if (!opts.command && ['scan', 'clean'].includes(a)) opts.command = a;
    else if (opts.command === 'clean') opts.ids.push(a);
    else throw new Error(`unknown command ${a}`);
  }
  return opts;
}

function printReport(items, out) {
  const width = Math.min(out.columns || 100, 110);
  let group = '';
  for (const item of items) {
    if (item.group !== group) {
      group = item.group;
      out.write(`\n${c.cyan(c.bold(group))}\n`);
    }
    out.write(itemLine(item, { width, checkbox: false }) + '\n');
    out.write(c.dim(`                      ${item.id}`) + '\n');
  }
  const safe = items.filter((i) => i.safety === 'safe' && !i.keep);
  const review = items.filter((i) => !safe.includes(i));
  const sum = (list) => formatBytes(list.reduce((s, i) => s + i.bytes, 0));
  out.write(`\n${c.green(c.bold(`Safe to delete: ${sum(safe)}`))} in ${safe.length} items. ${c.yellow(`To review: ${sum(review)}`)} in ${review.length} items.\n`);
  out.write(c.dim('Run `devsweep` to pick items, or `devsweep clean --safe` to delete the safe ones.\n'));
}

async function runCleanup(chosen, ctx, { dryRun, out }) {
  if (dryRun) {
    out.write(c.bold('\nDry run. devsweep would delete:\n'));
    for (const item of chosen) out.write(`  ${formatBytes(item.bytes).padStart(8)}  ${item.title}  ${c.dim(item.command ? item.command.join(' ') : item.paths.join(', '))}\n`);
    return 0;
  }
  const before = await freeBytes(ctx.home);
  let failed = 0;
  for (const item of chosen) {
    out.write(`  ${c.dim('…')} ${item.title}`);
    const result = await cleanItem(item, ctx);
    if (result.ok) out.write(`\r\x1b[K  ${c.green('✓')} ${item.title} ${c.dim(formatBytes(item.bytes))}\n`);
    else {
      failed++;
      out.write(`\r\x1b[K  ${c.red('✗')} ${item.title}\n    ${c.red(result.error)}\n`);
    }
  }
  const after = await freeBytes(ctx.home);
  if (before !== undefined && after !== undefined) {
    out.write(`\n${c.bold('Free space:')} ${formatBytes(before)} → ${c.green(c.bold(formatBytes(after)))}\n`);
    out.write(c.dim('macOS can take a minute to show all of it, for example while it unmounts a simulator runtime.\n'));
  }
  return failed ? 1 : 0;
}

export async function main(argv, { out = process.stdout, err = process.stderr, input = process.stdin, context = {} } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err.write(`devsweep: ${e.message}\nRun \`devsweep --help\` for usage.\n`);
    return 2;
  }
  if (opts.help) return out.write(HELP), 0;
  if (opts.version) return out.write(VERSION + '\n'), 0;
  if (process.platform !== 'darwin' && !context.home) err.write(c.yellow('devsweep is built for macOS. Most items will not exist here.\n'));

  const ctx = await makeContext({ ...context, ...(opts.noProjects ? { projectRoots: [] } : opts.projects.length ? { projectRoots: opts.projects } : {}) });
  const spin = opts.json ? spinner({}) : spinner(err);
  let items;
  try {
    items = await scan(ctx, { onProgress: (t) => spin.update(t) });
  } finally {
    spin.stop();
  }

  if (opts.json) {
    out.write(JSON.stringify(items.map(({ id, group, title, why, safety, bytes, hint, keep, paths, command }) => ({ id, group, title, why, safety, bytes, hint, keep: !!keep, paths, command })), null, 2) + '\n');
    return 0;
  }

  const interactive = !opts.command && input.isTTY && out.isTTY;
  if (opts.command === 'scan' || (!opts.command && !interactive)) {
    if (!items.length) out.write('Nothing large found.\n');
    else printReport(items, out);
    return 0;
  }

  let chosen;
  if (opts.command === 'clean') {
    if (!opts.ids.length && !opts.safe) {
      err.write('devsweep: name items to delete, or pass --safe. Run `devsweep scan` to see ids.\n');
      return 2;
    }
    const picked = selectByIds(items, opts.ids);
    if (picked.unknown.length) err.write(c.yellow(`Not found, or already empty: ${picked.unknown.join(', ')}\n`));
    const safe = opts.safe ? items.filter((i) => i.safety === 'safe' && !i.keep) : [];
    chosen = items.filter((i) => picked.chosen.includes(i) || safe.includes(i));
  } else {
    if (!items.length) return out.write('Nothing large found.\n'), 0;
    chosen = await pick(items, { input, output: out });
    if (chosen === null) return out.write('Nothing deleted.\n'), 130;
  }

  if (!chosen.length) return out.write('Nothing selected. Nothing deleted.\n'), 0;
  const total = selectedTotal(chosen.map((i) => ({ ...i, selected: true })));
  out.write(c.bold(`\n${total.count} item${total.count === 1 ? '' : 's'}, ${formatBytes(total.bytes)}:\n`));
  for (const item of chosen) out.write(itemLine(item, { width: Math.min(out.columns || 100, 110), checkbox: false }) + '\n');
  out.write('\n');

  if (!opts.yes && !opts.dryRun) {
    if (!input.isTTY) {
      err.write('devsweep: pass --yes to delete without a terminal to confirm in.\n');
      return 2;
    }
    if (!(await confirm(c.bold(total.count === 1 ? 'Delete this item?' : `Delete these ${total.count} items?`), { input, output: out }))) return out.write('Nothing deleted.\n'), 0;
  }
  return runCleanup(chosen, ctx, { dryRun: opts.dryRun, out });
}
