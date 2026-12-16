import { exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Execution sandbox.
 * Uses real isolation when the machine has it (docker / podman / bwrap),
 * and otherwise falls back to a guarded runner: scrubbed environment,
 * workspace-only working directory, rlimits, command policy and a hard timeout.
 * The guard is honest about what it is: it stops accidents, not a determined attacker.
 */

const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|SESSION|COOKIE|PRIVATE)/i;

const DENY = [
  { re: /\brm\s+(-[a-z]*\s+)*\/(\s|$)/i, why: 'refusing to delete the filesystem root' },
  { re: /:\(\)\s*\{.*\};\s*:/, why: 'fork bomb' },
  { re: /\bmkfs(\.|\s)/i, why: 'refusing to format a disk' },
  { re: /\bdd\s+.*of=\/dev\/(sd|nvme|hd)/i, why: 'refusing to write to a raw disk' },
  { re: />\s*\/dev\/(sd|nvme|hd)/i, why: 'refusing to write to a raw disk' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, why: 'refusing to power off the machine' },
  { re: /\bchmod\s+(-R\s+)?777\s+\/(\s|$)/i, why: 'refusing to chmod 777 /' },
  { re: /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh)\b/i, why: 'refusing to pipe a download straight into a shell' },
  { re: /\bgit\s+push\s+.*--force(?!-with-lease)/i, why: 'refusing a force push' },
  { re: /\bnpm\s+publish\b/, why: 'refusing to publish from inside the agent sandbox' },
];

export function policyCheck(command) {
  const cmd = String(command || '');
  if (!cmd.trim()) return { allowed: false, reason: 'empty command' };
  if (cmd.length > 8000) return { allowed: false, reason: 'command is too long' };
  for (const rule of DENY) {
    if (rule.re.test(cmd)) return { allowed: false, reason: rule.why };
  }
  return { allowed: true };
}

export function scrubEnv(env = process.env, extra = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(env)) {
    if (SECRET_ENV.test(k)) continue;
    safe[k] = v;
  }
  return { ...safe, ...extra };
}

export function detectSandbox() {
  const has = (bin) => {
    const dirs = [...(process.env.PATH || '').split(':'), '/usr/local/bin', '/usr/bin', '/bin'];
    return dirs.some((dir) => dir && fs.existsSync(path.join(dir, bin)));
  };
  if (process.env.STEW_SANDBOX_KIND) return { kind: process.env.STEW_SANDBOX_KIND, runtime: true };
  if (has('docker')) return { kind: 'docker', runtime: true };
  if (has('podman')) return { kind: 'podman', runtime: true };
  if (has('bwrap')) return { kind: 'bwrap', runtime: true };
  return { kind: 'guarded', runtime: false };
}

function wrapCommand({ kind, command, root, allowNetwork, timeoutMs, image }) {
  const secs = Math.ceil(timeoutMs / 1000);
  if (kind === 'docker' || kind === 'podman') {
    const net = allowNetwork ? 'bridge' : 'none';
    return `${kind} run --rm --network ${net} -m 512m --cpus=1 -v ${JSON.stringify(root)}:/work -w /work ${image} sh -lc ${JSON.stringify(command)}`;
  }
  if (kind === 'bwrap') {
    const net = allowNetwork ? '' : '--unshare-net ';
    return `bwrap --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64 --dev /dev --proc /proc ${net}--bind ${JSON.stringify(root)} /work --chdir /work --tmpfs /tmp --die-with-parent sh -lc ${JSON.stringify(command)}`;
  }
  // guarded: rlimits + workspace cwd
  return `ulimit -v 2097152 2>/dev/null; ulimit -t ${secs} 2>/dev/null; ulimit -f 102400 2>/dev/null; cd ${JSON.stringify(root)} && ${command}`;
}

export async function runSandboxed(command, { root = process.cwd(), timeoutMs = 120000, allowNetwork = false, mode = 'auto', maxBuffer = 8 * 1024 * 1024 } = {}) {
  const policy = policyCheck(command);
  if (!policy.allowed) return { code: 126, stdout: '', stderr: `sandbox refused: ${policy.reason}`, blocked: true, kind: 'policy' };

  let kind = mode;
  if (mode === 'auto') kind = detectSandbox().kind;
  if (mode === 'off') kind = 'guarded';
  const image = process.env.STEW_SANDBOX_IMAGE || 'node:20-alpine';
  const wrapped = wrapCommand({ kind, command, root, allowNetwork, timeoutMs, image });

  return new Promise((resolve) => {
    exec(
      wrapped,
      {
        cwd: root,
        timeout: timeoutMs,
        maxBuffer,
        env: scrubEnv(process.env, { STEW_SANDBOXED: '1', HOME: root }),
        shell: '/bin/bash',
      },
      (err, stdout, stderr) => {
        const code = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
        const out = String(stdout || '');
        const errText = String(stderr || '');
        // A runtime that is missing an image should not block the user: retry guarded once.
        if ((kind === 'docker' || kind === 'podman' || kind === 'bwrap') && code !== 0 && /not found|no such image|unable to find image|permission denied|cannot create|Operation not permitted/i.test(errText)) {
          const fallback = wrapCommand({ kind: 'guarded', command, root, allowNetwork, timeoutMs, image });
          return exec(fallback, { cwd: root, timeout: timeoutMs, maxBuffer, env: scrubEnv(process.env, { STEW_SANDBOXED: '1', HOME: root }), shell: '/bin/bash' }, (e2, o2, s2) => {
            const c2 = e2 && typeof e2.code === 'number' ? e2.code : e2 ? 1 : 0;
            resolve({ code: c2, stdout: String(o2 || ''), stderr: String(s2 || ''), kind: 'guarded', degraded: true, reason: 'container runtime unavailable' });
          });
        }
        resolve({ code, stdout: out, stderr: errText, kind });
      },
    );
  });
}
