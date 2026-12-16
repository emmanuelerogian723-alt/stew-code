import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';

/** Screenshots of websites, local HTML files, or anything on the web. */

const CHROME = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'];

function findChrome() {
  const dirs = [...(process.env.PATH || '').split(':'), '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'];
  for (const bin of CHROME) {
    for (const dir of dirs) {
      if (!dir) continue;
      const full = path.join(dir, bin);
      try {
        if (fs.existsSync(full)) return full;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function run(cmd, timeoutMs = 90000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? 1 : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function slug(url) {
  return String(url)
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'page';
}

async function download(url, outFile, timeoutMs = 60000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error('screenshot came back empty');
  fs.writeFileSync(outFile, buf);
  return buf.length;
}

/**
 * Capture a screenshot.
 * Order: local Chrome/Chromium (full control, works offline) -> microlink -> thum.io.
 */
export async function screenshot(target, { root = process.cwd(), out, width = 1280, height = 900, fullPage = true } = {}) {
  const isUrl = /^https?:\/\//i.test(target);
  const isLocal = isUrl && /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(target);
  let url = target;
  if (isLocal && !findChrome()) {
    throw new Error('a preview on localhost can only be screenshotted by a local browser; install chromium (apk add chromium) or open the URL yourself');
  }
  if (!isUrl) {
    const abs = path.resolve(root, target);
    if (!fs.existsSync(abs)) throw new Error(`no such file: ${target}`);
    if (!/\.html?$/i.test(abs)) throw new Error('local screenshots need an .html file, or pass an https URL');
    url = 'file://' + abs;
  }

  const dir = path.join(root, '.stewcode', 'shots');
  fs.mkdirSync(dir, { recursive: true });
  const file = out ? path.resolve(root, out) : path.join(dir, `${slug(isUrl ? target : path.basename(target))}-${Date.now()}.png`);

  const chrome = findChrome();
  if (chrome) {
    const flags = [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      `--window-size=${width},${height}`,
      fullPage ? '--screenshot-full-page' : '',
      `--screenshot=${JSON.stringify(file)}`,
      JSON.stringify(url),
    ].filter(Boolean).join(' ');
    const res = await run(`${JSON.stringify(chrome)} ${flags}`);
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) {
      return { file, bytes: fs.statSync(file).size, engine: 'chrome', url };
    }
    // fall through to the hosted service
  }

  if (isUrl) {
    try {
      const api = `https://api.microlink.io/?url=${encodeURIComponent(target)}&screenshot=true&meta=false&viewport.width=${width}&viewport.height=${height}`;
      const res = await fetch(api, { signal: AbortSignal.timeout(60000) });
      const body = await res.json();
      const shot = body?.data?.screenshot?.url;
      if (shot) {
        const bytes = await download(shot, file);
        return { file, bytes, engine: 'microlink', url: target };
      }
    } catch {
      /* try the next provider */
    }
    const thum = `https://image.thum.io/get/width/${width}/crop/${height}/${target}`;
    const bytes = await download(thum, file);
    return { file, bytes, engine: 'thum.io', url: target };
  }

  throw new Error('no screenshot engine available: install chromium, or pass an https URL');
}

export function listShots(root = process.cwd()) {
  const dir = path.join(root, '.stewcode', 'shots');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.png'))
    .sort()
    .reverse()
    .map((f) => ({ name: f, path: path.join(dir, f), bytes: fs.statSync(path.join(dir, f)).size }));
}
