import { runShell } from './tools.js';

export async function isGitRepo(root) {
  const res = await runShell('git rev-parse --is-inside-work-tree', root, 10000);
  return res.code === 0 && res.stdout.trim() === 'true';
}

export async function gitStatus(root) {
  const res = await runShell('git status --porcelain', root, 10000);
  if (res.code !== 0) return { ok: false, files: [], error: res.stderr.trim() };
  const files = res.stdout
    .split('\n')
    .filter((l) => l.trim().length > 3)
    .map((l) => l.slice(3).trim())
    .filter((f) => !f.startsWith('.stewcode/'));
  return { ok: true, files };
}

export function commitMessage(task, files) {
  const clean = String(task || 'update').replace(/\s+/g, ' ').trim();
  const short = clean.length > 64 ? clean.slice(0, 61).trimEnd() + '...' : clean;
  const list = files.slice(0, 6).join(', ') + (files.length > 6 ? ` +${files.length - 6}` : '');
  return `stew-code: ${short}${list ? `\n\nfiles: ${list}` : ''}`;
}

export async function autoCommit(root, task) {
  if (!(await isGitRepo(root))) return { ok: false, reason: 'not a git repository' };
  const status = await gitStatus(root);
  if (!status.ok) return { ok: false, reason: status.error || 'git status failed' };
  if (!status.files.length) return { ok: false, reason: 'nothing to commit' };
  const message = commitMessage(task, status.files);
  const add = await runShell('git add -A -- . ":(exclude).stewcode"', root, 30000);
  if (add.code !== 0) return { ok: false, reason: add.stderr.trim() || 'git add failed' };
  const safe = message.replace(/"/g, '\\"');
  const commit = await runShell(`git -c commit.gpgsign=false commit -m "${safe}"`, root, 30000);
  if (commit.code !== 0) return { ok: false, reason: commit.stderr.trim() || 'git commit failed' };
  const sha = await runShell('git rev-parse --short HEAD', root, 10000);
  return { ok: true, sha: sha.stdout.trim(), files: status.files, message };
}
