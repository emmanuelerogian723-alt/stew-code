import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CACHE = path.join(os.homedir(), '.stewcode', 'update.json');
const TTL_MS = 24 * 60 * 60 * 1000;

export function parseVersion(v) {
  return String(v || '0.0.0')
    .replace(/^v/, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

export function isNewer(candidate, current) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function readCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE, 'utf8'));
  } catch {
    return {};
  }
}

function writeCache(data) {
  try {
    fs.mkdirSync(path.dirname(CACHE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(CACHE, JSON.stringify(data), { mode: 0o600 });
  } catch {
    /* cache is best effort */
  }
}

export async function latestVersion({ timeoutMs = 2500 } = {}) {
  const res = await fetch('https://registry.npmjs.org/stew-code/latest', { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`registry ${res.status}`);
  const body = await res.json();
  return body.version;
}

/** Cached check, safe to call on every start. Never throws. */
export async function checkForUpdate(currentVersion, { force = false, timeoutMs = 2500, cache: useCache = true } = {}) {
  const cache = readCache();
  const fresh = cache.checkedAt && Date.now() - cache.checkedAt < TTL_MS;
  if (!force && fresh && cache.latest) {
    return { latest: cache.latest, newer: isNewer(cache.latest, currentVersion), cached: true };
  }
  try {
    const latest = await latestVersion({ timeoutMs });
    if (useCache) writeCache({ latest, checkedAt: Date.now() });
    return { latest, newer: isNewer(latest, currentVersion), cached: false };
  } catch {
    if (cache.latest) return { latest: cache.latest, newer: isNewer(cache.latest, currentVersion), cached: true, offline: true };
    return { latest: currentVersion, newer: false, offline: true };
  }
}

function runNpm(args) {
  return new Promise((resolve) => {
    const child = spawn('npm', args, { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => {
      out += d.toString();
      process.stdout.write(d);
    });
    child.stderr.on('data', (d) => {
      err += d.toString();
    });
    child.on('close', (code) => resolve({ code, out, err }));
    child.on('error', (e) => resolve({ code: 1, out, err: String(e.message || e) }));
  });
}

/** Remove stale bin links left by an older Stew Code install that block npm. */
function clearStaleLinks(stderr) {
  const cleared = [];
  for (const match of String(stderr).matchAll(/File exists:\s*(\S+)/g)) {
    const target = match[1];
    try {
      const st = fs.lstatSync(target);
      const pointsToStew = st.isSymbolicLink() && String(fs.readlinkSync(target)).includes('stew-code');
      if (pointsToStew) {
        fs.unlinkSync(target);
        cleared.push(target);
      }
    } catch {
      /* ignore anything we cannot inspect */
    }
  }
  return cleared;
}

/**
 * Install the newest published version in place.
 * npm refuses to overwrite an existing bin link (EEXIST), which is the classic
 * update failure on shared machines, so we clear our own stale links and retry.
 */
function aliasOccupied() {
  const candidates = ['/usr/local/bin/stew', path.join(os.homedir(), '.npm-global', 'bin', 'stew')];
  for (const candidate of candidates) {
    try {
      const st = fs.lstatSync(candidate);
      if (st.isFile() && !st.isSymbolicLink()) return candidate;
    } catch {
      /* not there */
    }
  }
  return null;
}

/** The global prefix npm refuses to write to, so fall back to the user's own. */
function userPrefix() {
  return path.join(os.homedir(), '.npm-global');
}

function binPathFor(prefix) {
  return path.join(prefix, 'bin', 'stew');
}

export async function selfUpdate({ version = 'latest' } = {}) {
  const spec = `stew-code@${version}`;
  const base = ['i', '-g', spec, '--no-audit', '--no-fund'];
  let res = await runNpm(base);
  if (res.code === 0) {
    const taken = aliasOccupied();
    if (taken) {
      process.stdout.write('note: ' + taken + ' belongs to another program, so the "stew" shortcut stays off; use "stew-code"\n');
    }
    return true;
  }

  if (/EEXIST|File exists/i.test(res.err + res.out)) {
    const cleared = clearStaleLinks(res.err + res.out);
    if (cleared.length) {
      process.stdout.write('cleared stale link(s): ' + cleared.join(', ') + '\n');
      res = await runNpm(base);
      if (res.code === 0) return true;
    }
    res = await runNpm([...base, '--force']);
    if (res.code === 0) return true;
  }

  // Permission denied: the system prefix belongs to root. Install into the user's own prefix.
  if (/EACCES|EPERM|permission denied/i.test(res.err + res.out)) {
    const prefix = userPrefix();
    process.stdout.write('no permission for the system folder, installing into ' + prefix + '\n');
    const retry = await runNpm(['i', '-g', spec, '--prefix', prefix, '--no-audit', '--no-fund']);
    if (retry.code === 0) {
      const bin = binPathFor(prefix);
      process.stdout.write('installed ' + spec + ' at ' + bin + '\n');
      const pathLine = 'export PATH="' + path.join(prefix, 'bin') + ':$PATH"';
      if (!String(process.env.PATH || '').split(path.delimiter).includes(path.join(prefix, 'bin'))) {
        process.stdout.write('add this to your shell profile so the shortcut works everywhere:\n  ' + pathLine + '\n');
      }
      return true;
    }
    if (retry.err.trim()) process.stderr.write(retry.err.trim().split('\n').slice(-4).join('\n') + '\n');
    process.stdout.write('run it yourself with: npm install -g stew-code@latest --prefix ' + prefix + '\n');
    return false;
  }

  if (res.err.trim()) process.stderr.write(res.err.trim().split('\n').slice(-4).join('\n') + '\n');
  process.stdout.write('run it yourself with: npm install -g ' + spec + '\n');
  return false;
}
