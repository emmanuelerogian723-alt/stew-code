import { runShell } from './tools.js';
import { autoCommit, isGitRepo, gitStatus } from './git.js';

async function remoteUrl(root, name = 'origin') {
  const res = await runShell(`git remote get-url ${name}`, root, 10000);
  return res.code === 0 ? res.stdout.trim() : '';
}

export async function createGitHubRepo(token, name, { private: isPrivate = true } = {}) {
  const res = await fetch('https://api.github.com/user/repos', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'user-agent': 'stew-code',
    },
    body: JSON.stringify({ name, private: isPrivate, auto_init: false }),
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || `github ${res.status}`);
  return body.clone_url || body.html_url;
}

export async function createGitLabRepo(token, name, { private: isPrivate = true } = {}) {
  const res = await fetch('https://gitlab.com/api/v4/projects', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name, visibility: isPrivate ? 'private' : 'public' }),
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || `gitlab ${res.status}`);
  return body.http_url_to_repo;
}

/**
 * Commit, attach a remote when needed, and push the current branch.
 * Returns a small report instead of throwing, so the CLI can print it.
 */
export async function ship(root, { task = 'ship', message, create, token, host = 'github', branch } = {}) {
  if (!(await isGitRepo(root))) {
    const init = await runShell('git init -q && git symbolic-ref HEAD refs/heads/main', root, 15000);
    if (init.code !== 0) return { ok: false, step: 'init', reason: init.stderr.trim() };
  }

  const status = await gitStatus(root);
  if (status.ok && status.files.length) {
    const commit = await autoCommit(root, message || task);
    if (!commit.ok) return { ok: false, step: 'commit', reason: commit.reason };
  }

  let remote = await remoteUrl(root);
  let created = null;
  if (!remote && create) {
    const env = process.env;
    const repoName = create === true ? root.split('/').filter(Boolean).pop() : create;
    if (host === 'gitlab') {
      const t = token || env.GITLAB_TOKEN;
      if (!t) return { ok: false, step: 'remote', reason: 'no remote and no GITLAB_TOKEN' };
      created = await createGitLabRepo(t, repoName);
    } else {
      const t = token || env.GITHUB_TOKEN;
      if (!t) return { ok: false, step: 'remote', reason: 'no remote and no GITHUB_TOKEN' };
      created = await createGitHubRepo(t, repoName);
    }
    const add = await runShell(`git remote add origin ${created}`, root, 10000);
    if (add.code !== 0) return { ok: false, step: 'remote', reason: add.stderr.trim() };
    remote = created;
  }

  if (!remote) return { ok: false, step: 'remote', reason: 'no git remote; pass --create <name> or add origin' };

  const current = await runShell('git rev-parse --abbrev-ref HEAD', root, 10000);
  const ref = branch || (current.code === 0 ? current.stdout.trim() : 'main') || 'main';
  const push = await runShell(`git push -u origin ${ref}`, root, 60000);
  if (push.code !== 0) return { ok: false, step: 'push', reason: (push.stderr || push.stdout).trim().slice(0, 300), remote };

  return { ok: true, remote, created, branch: ref };
}
