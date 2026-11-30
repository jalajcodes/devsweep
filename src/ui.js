import { emitKeypressEvents } from 'node:readline';
import { c, formatBytes } from './util.js';

const visibleLength = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').length;

function truncate(text, width) {
  if (width <= 1) return '';
  return text.length > width ? text.slice(0, width - 1) + '…' : text;
}

function wrap(text, width, maxLines) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if ((line + ' ' + word).trim().length > width) {
      lines.push(line);
      line = word;
    } else line = (line + ' ' + word).trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
}

export function selectedTotal(items) {
  const chosen = items.filter((i) => i.selected);
  return { count: chosen.length, bytes: chosen.reduce((s, i) => s + i.bytes, 0) };
}

export function itemLine(item, { width, focused = false, checkbox = true }) {
  const box = checkbox ? (item.selected ? c.green('◉') : c.dim('○')) + ' ' : '';
  const size = formatBytes(item.bytes).padStart(8);
  const badge = item.safety === 'safe' ? c.green('safe  ') : c.yellow('review');
  const prefix = `${focused ? c.cyan('❯') : ' '} ${box}${c.bold(size)}  ${badge}  `;
  const room = width - visibleLength(prefix);
  const hint = item.hint ? `  ${item.hint}` : '';
  const title = truncate(item.title, room);
  const rest = truncate(hint, room - title.length);
  return prefix + (focused ? c.bold(title) : title) + c.dim(rest);
}

// Full-screen checklist. Resolves with the chosen items, or null if the user quits.
export function pick(items, { input = process.stdin, output = process.stdout } = {}) {
  return new Promise((done) => {
    let cursor = 0;
    let top = 0;
    const rows = [];
    let group = '';
    for (const item of items) {
      if (item.group !== group) {
        group = item.group;
        rows.push({ header: group });
      }
      rows.push({ item });
    }
    const itemRows = rows.map((r, i) => (r.item ? i : -1)).filter((i) => i >= 0);

    const render = () => {
      const width = Math.max(40, output.columns || 80);
      const height = Math.max(12, output.rows || 24);
      const listHeight = height - 8;
      const at = itemRows[cursor];
      if (at < top) top = Math.max(0, at - 1);
      if (at >= top + listHeight) top = at - listHeight + 1;
      if (cursor === 0) top = 0;

      const out = [];
      out.push(c.bold(' devsweep') + c.dim('  pick what to delete'));
      out.push('');
      for (const row of rows.slice(top, top + listHeight)) {
        if (row.header) out.push(' ' + c.cyan(c.bold(row.header)));
        else out.push(itemLine(row.item, { width, focused: row.item === items[cursor] }));
      }
      while (out.length < listHeight + 2) out.push('');
      const why = wrap(items[cursor].why, width - 4, 2);
      out.push(c.dim(' ' + '─'.repeat(width - 2)));
      out.push('  ' + (why[0] || ''));
      out.push('  ' + (why[1] || ''));
      const total = selectedTotal(items);
      out.push(` ${c.bold(`${total.count} selected, ${formatBytes(total.bytes)}`)}`);
      out.push(c.dim(' ↑↓ move  space toggle  s safe only  a all  n none  enter continue  q quit'));
      output.write('\x1b[H\x1b[2J' + out.map((l) => l + '\x1b[K').join('\n'));
    };

    const finish = (result) => {
      input.off('keypress', onKey);
      output.off('resize', render);
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      output.write('\x1b[?25h\x1b[?1049l');
      done(result);
    };

    const onKey = (str, key = {}) => {
      if ((key.ctrl && key.name === 'c') || key.name === 'q' || key.name === 'escape') return finish(null);
      if (key.name === 'up' || key.name === 'k') cursor = (cursor - 1 + items.length) % items.length;
      else if (key.name === 'down' || key.name === 'j') cursor = (cursor + 1) % items.length;
      else if (key.name === 'pageup') cursor = Math.max(0, cursor - 10);
      else if (key.name === 'pagedown') cursor = Math.min(items.length - 1, cursor + 10);
      else if (key.name === 'space') items[cursor].selected = !items[cursor].selected;
      else if (key.name === 'a') items.forEach((i) => (i.selected = true));
      else if (key.name === 'n') items.forEach((i) => (i.selected = false));
      else if (key.name === 's') items.forEach((i) => (i.selected = i.safety === 'safe' && !i.keep));
      else if (key.name === 'return') return finish(items.filter((i) => i.selected));
      render();
    };

    emitKeypressEvents(input);
    if (input.isTTY) input.setRawMode(true);
    input.resume();
    input.on('keypress', onKey);
    output.on('resize', render);
    output.write('\x1b[?1049h\x1b[?25l');
    render();
  });
}

export function confirm(question, { input = process.stdin, output = process.stdout } = {}) {
  return new Promise((done) => {
    output.write(question + ' ' + c.dim('[y/N] '));
    emitKeypressEvents(input);
    if (input.isTTY) input.setRawMode(true);
    input.resume();
    input.once('keypress', (str, key = {}) => {
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      const yes = key.name === 'y';
      output.write((yes ? 'yes' : 'no') + '\n');
      done(yes);
    });
  });
}

export function spinner(stream = process.stderr) {
  if (!stream.isTTY) return { update() {}, stop() {} };
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let i = 0;
  let text = '';
  const timer = setInterval(() => stream.write(`\r\x1b[K${c.cyan(frames[i++ % frames.length])} ${text}`), 80);
  return {
    update(t) {
      text = t;
    },
    stop() {
      clearInterval(timer);
      stream.write('\r\x1b[K');
    },
  };
}
