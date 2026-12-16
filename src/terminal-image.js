import fs from 'node:fs';
import os from 'node:os';

/** Show a PNG inside the terminal, or fall back to a path the user can open. */

function b64(file) {
  return fs.readFileSync(file).toString('base64');
}

function supports(fn) {
  try {
    return fn();
  } catch {
    return false;
  }
}

export function detect() {
  const env = process.env;
  const term = String(env.TERM_PROGRAM || '').toLowerCase();
  if (env.TERM_PROGRAM === 'iTerm.app' || env.LC_TERMINAL === 'iTerm2') return 'iterm';
  if (env.KITTY_WINDOW_ID || String(env.TERM || '').includes('kitty')) return 'kitty';
  if (env.WEZTERM_PANE || term.includes('wezterm')) return 'iterm';
  if (String(env.TERM || '').includes('sixel')) return 'sixel';
  return 'none';
}

/** Print the picture inline. Returns true when the terminal took it. */
export function showImage(file, { width = 60, quiet = false } = {}) {
  if (!file || !fs.existsSync(file)) return false;
  const kind = detect();
  if (quiet) return false;
  if (kind === 'iterm') {
    const data = b64(file);
    process.stdout.write(`\u001b]1337;File=inline=1;width=${width}%;preserveAspectRatio=1:${data}\u0007\n`);
    return true;
  }
  if (kind === 'kitty') {
    const data = b64(file);
    process.stdout.write(`\u001b_Gf=100,a=T,m=1;${data}\u001b\\\n`);
    return true;
  }
  if (kind === 'sixel') {
    process.stdout.write(`screenshot saved: ${file}\n`);
    return false;
  }
  return false;
}

export function openHint(file) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  return `${cmd} ${file}`;
}
