import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * Background jobs: hand a task to a detached Stew Code process.
 * Close the terminal, the work keeps going. Come back and read the log.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(HERE, '..', 'bin', 'stew-code.js');

export function jobsDir(root = process.cwd()) {
  return path.join(root, '.stewcode', 'jobs');
}

function jobPath(root, id, suffix) {
  return path.join(jobsDir(root), `${id}.${suffix}`);
}

export function startJob({ root = process.cwd(), task, label, env = {} }) {
  const id = 'job_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const dir = jobsDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const log = jobPath(root, id, 'log');
  const fd = fs.openSync(log, 'a');

  const child = spawn(process.execPath, [BIN, 'run', task], {
    cwd: root,
    detached: true,
    stdio: ['ignore', fd, fd],
    env: { ...process.env, ...env, STEW_JOB_ID: id },
  });
  child.unref();

  const meta = {
    id,
    label: label || task.slice(0, 80),
    task,
    pid: child.pid,
    startedAt: new Date().toISOString(),
    log,
  };
  fs.writeFileSync(jobPath(root, id, 'json'), JSON.stringify(meta, null, 2));
  return meta;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function listJobs(root = process.cwd()) {
  const dir = jobsDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        const log = jobPath(root, meta.id, 'log');
        const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
        const finished = /"ok":\s*(true|false)/.test(text) || /checkpoint /.test(text);
        return {
          ...meta,
          status: finished ? 'done' : alive(meta.pid) ? 'running' : 'stopped',
          bytes: text.length,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

export function tailJob(root, id, lines = 40) {
  const log = jobPath(root, id, 'log');
  if (!fs.existsSync(log)) throw new Error(`no log for ${id}`);
  const text = fs.readFileSync(log, 'utf8').split('\n');
  return text.slice(-lines).join('\n');
}

export function jobResult(root, id) {
  const log = jobPath(root, id, 'log');
  if (!fs.existsSync(log)) throw new Error(`no log for ${id}`);
  const text = fs.readFileSync(log, 'utf8');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      /* fall through to raw text */
    }
  }
  return { raw: text.slice(-4000) };
}

export function killJob(root, id) {
  const meta = listJobs(root).find((j) => j.id === id);
  if (!meta) throw new Error(`no job ${id}`);
  try {
    process.kill(-meta.pid, 'SIGTERM');
  } catch {
    try {
      process.kill(meta.pid, 'SIGTERM');
    } catch {
      return false;
    }
  }
  return true;
}
