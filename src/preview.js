import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

/** Work out what this project runs, without guessing wildly. */
export function detectPreview(root) {
  const has = (f) => fs.existsSync(path.join(root, f));
  let pkg = null;
  if (has('package.json')) {
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    } catch {
      pkg = null;
    }
  }
  const scripts = (pkg && pkg.scripts) || {};
  const script = ['dev', 'start', 'serve', 'preview'].find((s) => scripts[s]);
  if (script) {
    const command = pkg.scripts[script];
    return { kind: 'command', runner: 'npm', command, script, port: guessPort(command) };
  }
  for (const entry of ['index.html', 'public/index.html', 'dist/index.html', 'build/index.html']) {
    if (has(entry)) return { kind: 'static', entry, port: 4173 };
  }
  for (const entry of ['app.py', 'main.py', 'server.py']) {
    if (has(entry)) return { kind: 'command', runner: 'python', command: `python3 ${entry}`, port: 5000 };
  }
  return null;
}

function guessPort(command) {
  const match = String(command || '').match(/(?:--port[= ]|-p[= ])(\d{2,5})/);
  if (match) return Number(match[1]);
  if (/vite/.test(command)) return 5173;
  if (/next/.test(command)) return 3000;
  if (/flask|django/.test(command)) return 5000;
  return 3000;
}

function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

function waitForPort(port, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      const socket = net.connect({ port, host: '127.0.0.1' });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) resolve(false);
        else setTimeout(tick, 400);
      });
    };
    tick();
  });
}

function serveStatic(root, entry, port) {
  const baseDir = path.dirname(path.join(root, entry));
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    let file = path.join(baseDir, urlPath === '/' ? path.basename(entry) : urlPath);
    if (!file.startsWith(root)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) {
      const fallback = path.join(baseDir, path.basename(entry));
      if (fs.existsSync(fallback)) file = fallback;
    }
    try {
      const body = fs.readFileSync(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

/**
 * Start a live preview of whatever was built.
 * Static sites are served directly; apps run their own dev command.
 */
export async function startPreview({ root = process.cwd(), port = null, waitMs = 20000 } = {}) {
  const plan = detectPreview(root);
  if (!plan) return { ok: false, reason: 'nothing runnable found (no index.html, no dev script, no app.py)' };

  const chosen = port || plan.port || 3000;
  const free = await portFree(chosen);
  const finalPort = free ? chosen : chosen + 1;

  if (plan.kind === 'static') {
    const server = await serveStatic(root, plan.entry, finalPort);
    return {
      ok: true,
      kind: 'static',
      url: `http://localhost:${finalPort}/`,
      entry: plan.entry,
      stop: () => new Promise((resolve) => server.close(resolve)),
    };
  }

  const logPath = path.join(root, '.stewcode', 'preview.log');
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const log = fs.openSync(logPath, 'a');
  const args = plan.runner === 'npm' ? ['run', plan.script, '--', '--port', String(finalPort)] : ['-c', plan.command];
  const cmd = plan.runner === 'npm' ? process.platform === 'win32' ? 'npm.cmd' : 'npm' : 'sh';
  const child = spawn(cmd, args, { cwd: root, stdio: ['ignore', log, log], detached: false, env: { ...process.env, PORT: String(finalPort) } });
  const up = await waitForPort(finalPort, waitMs);
  return {
    ok: up,
    kind: 'command',
    url: `http://localhost:${finalPort}/`,
    command: `${plan.runner === 'npm' ? `npm run ${plan.script}` : plan.command}`,
    logPath,
    pid: child.pid,
    reason: up ? null : 'the command started but the port never opened; check ' + logPath,
    stop: () =>
      new Promise((resolve) => {
        try {
          child.kill('SIGTERM');
        } catch {
          /* already gone */
        }
        resolve();
      }),
  };
}

export function previewSummary(info) {
  if (!info || !info.ok) return info?.reason || 'no preview';
  const parts = [`${info.kind} preview at ${info.url}`];
  if (info.command) parts.push(`command: ${info.command}`);
  if (info.entry) parts.push(`entry: ${info.entry}`);
  if (info.logPath) parts.push(`log: ${info.logPath}`);
  return parts.join(' · ');
}
