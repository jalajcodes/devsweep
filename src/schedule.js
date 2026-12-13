import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { c } from './util.js';

const LABEL = 'com.jalajcodes.devsweep';

function launchAgentPath() {
  return join(homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);
}

function systemdTimerDir() {
  return join(homedir(), '.config/systemd/user');
}

function devsweepBin() {
  try {
    return execSync('which devsweep', { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function nodeBin() {
  return process.execPath;
}

function plist(bin, interval) {
  const args = bin.endsWith('devsweep') || bin.endsWith('devsweep.js')
    ? `    <string>${bin}</string>`
    : `    <string>${nodeBin()}</string>\n    <string>${bin}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
    <string>scan</string>
    <string>--json</string>
  </array>
  <key>StartInterval</key>
  <integer>${interval}</integer>
  <key>StandardOutPath</key>
  <string>${join(homedir(), '.devsweep-scan.json')}</string>
  <key>StandardErrorPath</key>
  <string>${join(homedir(), '.devsweep-scan.log')}</string>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
`;
}

function systemdService(bin) {
  return `[Unit]
Description=devsweep disk scan

[Service]
Type=oneshot
ExecStart=${bin} scan --json
StandardOutput=file:${join(homedir(), '.devsweep-scan.json')}
`;
}

function systemdTimer(interval) {
  return `[Unit]
Description=Run devsweep scan weekly

[Timer]
OnBootSec=5min
OnUnitActiveSec=${interval}s
Persistent=true

[Install]
WantedBy=timers.target
`;
}

function installMacos(interval, { out }) {
  const bin = devsweepBin();
  if (!bin) {
    out.write(c.red('Could not find devsweep in PATH. Install it globally first.\n'));
    return 1;
  }
  const path = launchAgentPath();
  mkdirSync(join(homedir(), 'Library/LaunchAgents'), { recursive: true });
  writeFileSync(path, plist(bin, interval));
  try {
    execSync(`launchctl bootout gui/${process.getuid()} ${path}`, { stdio: 'ignore' });
  } catch {}
  execSync(`launchctl bootstrap gui/${process.getuid()} ${path}`);
  out.write(c.green('✓') + ` Scheduled devsweep scan every ${formatInterval(interval)}.\n`);
  out.write(c.dim(`  LaunchAgent: ${path}\n`));
  out.write(c.dim(`  Results:     ~/.devsweep-scan.json\n`));
  out.write(c.dim(`  Errors:      ~/.devsweep-scan.log\n`));
  out.write(c.dim(`  Remove with: devsweep schedule --off\n`));
  return 0;
}

function installLinux(interval, { out }) {
  const bin = devsweepBin();
  if (!bin) {
    out.write(c.red('Could not find devsweep in PATH. Install it globally first.\n'));
    return 1;
  }
  const dir = systemdTimerDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${LABEL}.service`), systemdService(bin));
  writeFileSync(join(dir, `${LABEL}.timer`), systemdTimer(interval));
  try {
    execSync('systemctl --user daemon-reload');
    execSync(`systemctl --user enable --now ${LABEL}.timer`);
  } catch (e) {
    out.write(c.red(`Failed to enable timer: ${e.message}\n`));
    return 1;
  }
  out.write(c.green('✓') + ` Scheduled devsweep scan every ${formatInterval(interval)}.\n`);
  out.write(c.dim(`  Timer: ${join(dir, LABEL + '.timer')}\n`));
  out.write(c.dim(`  Results: ~/.devsweep-scan.json\n`));
  out.write(c.dim(`  Remove with: devsweep schedule --off\n`));
  return 0;
}

function uninstallMacos({ out }) {
  const path = launchAgentPath();
  try {
    execSync(`launchctl bootout gui/${process.getuid()} ${path}`, { stdio: 'ignore' });
  } catch {}
  try {
    unlinkSync(path);
    out.write(c.green('✓') + ' Removed devsweep scheduled scan.\n');
  } catch (e) {
    if (e.code === 'ENOENT') out.write('No scheduled scan to remove.\n');
    else throw e;
  }
  return 0;
}

function uninstallLinux({ out }) {
  const dir = systemdTimerDir();
  try {
    execSync(`systemctl --user disable --now ${LABEL}.timer`, { stdio: 'ignore' });
  } catch {}
  for (const f of [`${LABEL}.service`, `${LABEL}.timer`]) {
    try { unlinkSync(join(dir, f)); } catch {}
  }
  out.write(c.green('✓') + ' Removed devsweep scheduled scan.\n');
  return 0;
}

function statusMacos({ out }) {
  const path = launchAgentPath();
  try {
    readFileSync(path);
  } catch {
    out.write('No scheduled scan. Run `devsweep schedule` to set one up.\n');
    return 0;
  }
  out.write(c.green('✓') + ` Scheduled scan active.\n`);
  out.write(c.dim(`  LaunchAgent: ${path}\n`));
  try {
    const json = readFileSync(join(homedir(), '.devsweep-scan.json'), 'utf8');
    const items = JSON.parse(json);
    const total = items.reduce((s, i) => s + i.bytes, 0);
    out.write(`  Last scan found ${items.length} items, ${formatBytesSimple(total)} reclaimable.\n`);
  } catch {}
  return 0;
}

function formatInterval(seconds) {
  if (seconds >= 86400) return `${Math.round(seconds / 86400)} day${seconds >= 172800 ? 's' : ''}`;
  if (seconds >= 3600) return `${Math.round(seconds / 3600)} hour${seconds >= 7200 ? 's' : ''}`;
  return `${Math.round(seconds / 60)} minute${seconds >= 120 ? 's' : ''}`;
}

function formatBytesSimple(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1000)} KB`;
}

export function scheduleCommand(opts, { out, err }) {
  const off = opts.scheduleOff;
  const on = opts.scheduleOn;
  const interval = 604800; // 1 week in seconds

  if (platform() === 'linux') {
    if (off) return uninstallLinux({ out });
    if (!on) {
      out.write('Scheduled scan status check is available on macOS. On Linux, use `systemctl --user status com.jalajcodes.devsweep.timer`.\n');
      return 0;
    }
    return installLinux(interval, { out });
  }

  if (platform() !== 'darwin') {
    out.write('Scheduled scans are supported on macOS and Linux.\n');
    return 1;
  }

  if (off) return uninstallMacos({ out });
  if (!on) return statusMacos({ out });
  return installMacos(interval, { out });
}
