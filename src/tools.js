import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { runSandboxed } from './sandbox.js';
import * as autopreview from './autopreview.js';
import { addMemory, searchMemory } from './memory.js';

export class ToolError extends Error {}

// Resolve a user path inside the workspace and refuse escapes.
export function safePath(root, rel, extraDirs = []) {
  const abs = path.resolve(root, rel);
  const normRoot = path.resolve(root);
  const inside = abs === normRoot || abs.startsWith(normRoot + path.sep);
  const extra = (extraDirs || []).some((d) => {
    try {
      const base = path.resolve(d);
      return abs === base || abs.startsWith(base + path.sep);
    } catch { return false; }
  });
  if (!inside && !extra) {
    throw new ToolError(`refusing to touch ${rel}: outside the workspace`);
  }
  return abs;
}

function truncate(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, max) + `\n... [${text.length - max} chars truncated]`;
}

export function runShell(cmd, cwd, timeoutMs = 120000) {
  return new Promise((resolve) => {
    exec(cmd, { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, shell: '/bin/bash' }, (err, stdout, stderr) => {
      const code = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
      resolve({ code, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

export function makeTools({ root, maxOutputChars = 12000, verifyCommand = '', sandbox = 'auto', allowNetwork = false }) {
  const tools = {
    read_file: {
      risky: false,
      description: 'Read a UTF-8 file from the workspace. Returns the content with line numbers.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the workspace root' },
          start: { type: 'integer', description: 'First line to read (1-based, optional)' },
          end: { type: 'integer', description: 'Last line to read (optional)' },
        },
        required: ['path'],
      },
      async run({ path: p, start, end }) {
        const abs = safePath(root, p);
        if (!fs.existsSync(abs)) throw new ToolError(`no such file: ${p}`);
        const stat = fs.statSync(abs);
        if (stat.isDirectory()) throw new ToolError(`${p} is a directory, use list_dir`);
        if (stat.size > 2 * 1024 * 1024) throw new ToolError(`${p} is larger than 2MB, use grep or run_bash`);
        const lines = fs.readFileSync(abs, 'utf8').split('\n');
        const from = Math.max(1, start || 1);
        const to = Math.min(lines.length, end || lines.length);
        const numbered = lines
          .slice(from - 1, to)
          .map((l, i) => String(from + i).padStart(5) + '  ' + l)
          .join('\n');
        return truncate(numbered, maxOutputChars);
      },
    },

    list_dir: {
      risky: false,
      description: 'List files in a workspace directory.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Directory, defaults to the workspace root' } },
        required: [],
      },
      async run({ path: p = '.' }) {
        const abs = safePath(root, p);
        const entries = fs.readdirSync(abs, { withFileTypes: true });
        return entries
          .filter((e) => e.name !== '.git' && e.name !== 'node_modules')
          .map((e) => (e.isDirectory() ? e.name + '/' : e.name))
          .sort()
          .join('\n');
      },
    },

    grep: {
      risky: false,
      description: 'Search the workspace for a regex. Returns file:line matches.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'JavaScript regular expression' },
          glob: { type: 'string', description: 'Only search files matching this substring, e.g. .js or src/' },
        },
        required: ['pattern'],
      },
      async run({ pattern, glob }) {
        const re = new RegExp(pattern, 'i');
        const hits = [];
        const walk = (dir) => {
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.name === '.git' || e.name === 'node_modules') continue;
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) {
              walk(abs);
              continue;
            }
            if (glob && !abs.includes(glob)) continue;
            let text;
            try {
              text = fs.readFileSync(abs, 'utf8');
            } catch {
              continue;
            }
            if (text.length > 1024 * 1024) continue;
            text.split('\n').forEach((line, i) => {
              if (re.test(line)) hits.push(`${path.relative(root, abs)}:${i + 1}: ${line.trim().slice(0, 160)}`);
            });
            if (hits.length > 200) return;
          }
        };
        walk(root);
        return truncate(hits.slice(0, 200).join('\n') || 'no matches', maxOutputChars);
      },
    },

    write_file: {
      risky: true,
      description: 'Create or overwrite a file with full content.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
      async run({ path: p, content }) {
        const abs = safePath(root, p);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
        return `wrote ${content.split('\n').length} lines to ${p}`;
      },
    },

    edit_file: {
      risky: true,
      description: 'Replace an exact snippet in a file. Fails if the snippet is missing or ambiguous.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          old: { type: 'string', description: 'Exact text to replace' },
          new: { type: 'string', description: 'Replacement text' },
        },
        required: ['path', 'old', 'new'],
      },
      async run({ path: p, old, new: replacement }) {
        const abs = safePath(root, p);
        if (!fs.existsSync(abs)) throw new ToolError(`no such file: ${p}`);
        const text = fs.readFileSync(abs, 'utf8');
        const first = text.indexOf(old);
        if (first === -1) throw new ToolError(`snippet not found in ${p}`);
        if (text.indexOf(old, first + 1) !== -1) throw new ToolError(`snippet appears more than once in ${p}, make it unique`);
        fs.writeFileSync(abs, text.slice(0, first) + replacement + text.slice(first + old.length), 'utf8');
        return `edited ${p}`;
      },
    },

    run_bash: {
      risky: true,
      description: 'Run a shell command in the workspace. Use for tests, builds, git and installs.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          timeout_ms: { type: 'integer', description: 'Defaults to 120000' },
        },
        required: ['command'],
      },
      async run({ command, timeout_ms }) {
        let text;
        if (sandbox === 'off') {
          const { code, stdout, stderr } = await runShell(command, root, timeout_ms || 120000);
          const out = [stdout, stderr].filter(Boolean).join('\n').trim();
          text = `exit ${code}\n${truncate(out || '(no output)', maxOutputChars)}`;
        } else {
          const res = await runSandboxed(command, {
            root,
            timeoutMs: timeout_ms || 120000,
            allowNetwork,
            mode: sandbox,
          });
          const out = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
          const tag = res.blocked ? 'sandbox refused' : `sandbox ${res.kind}${res.degraded ? ' (degraded)' : ''}`;
          text = `exit ${res.code} · ${tag}\n${truncate(out || '(no output)', maxOutputChars)}`;
        }
        // A build or a dev server means the user wants to see the thing, not the logs.
        if (autopreview.looksLikeBuild(command) && !/\bexit [1-9]/.test(text)) {
          try {
            const info = await autopreview.ensure({ root, timeoutMs: 8000 });
            if (info && info.url) {
              text += `\n\npreview started: ${info.url}`;
              if (info.shot) text += `\nscreenshot: ${info.shot}`;
            }
          } catch (e) {
            text += `\n\npreview could not start: ${e.message}`;
          }
        }
        return text;
      },
    },

    remember: {
      risky: false,
      description: 'Save a durable lesson, convention or decision to the project brain so future runs know it.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'One clear sentence worth remembering' },
          tags: { type: 'array', items: { type: 'string' } },
          scope: { type: 'string', description: 'project (default) or global' },
        },
        required: ['text'],
      },
      async run({ text, tags, scope }) {
        const entry = addMemory(text, { root, tags: tags || [], scope: scope === 'global' ? 'global' : 'project' });
        return entry ? `remembered: ${entry.text}` : 'nothing to remember';
      },
    },

    recall: {
      risky: false,
      description: 'Search the project brain for relevant lessons, conventions and past decisions.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' }, limit: { type: 'integer' } },
        required: ['query'],
      },
      async run({ query, limit }) {
        const hits = searchMemory(query, { root, limit: Math.min(10, limit || 5) });
        if (!hits.length) return 'nothing remembered about that yet';
        return hits.map((h) => `- ${h.text}${h.tags?.length ? ` (${h.tags.join(', ')})` : ''}`).join('\n');
      },
    },

    verify: {
      risky: true,
      description: 'Run the project verification command (tests, typecheck, lint) and report pass or fail.',
      parameters: { type: 'object', properties: {}, required: [] },
      async run() {
        if (!verifyCommand) return 'no verify command configured (set verifyCommand in ~/.stewcode/config.json)';
        const result = await runSandboxed(verifyCommand, { root, timeoutMs: 300000, allowNetwork, mode: sandbox });
        const out = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
        return `verify: ${result.code === 0 ? 'PASS' : 'FAIL'} (exit ${result.code})\n${truncate(out, maxOutputChars)}`;
      },
    },
    todo: {
      risky: false,
      description:
        'Track a multi-step plan. Pass the full list every time; the newest call replaces the list. Use for heavy tasks so nothing is dropped.',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            description: 'Each item: {text, status} where status is pending, doing or done',
            items: { type: 'object', properties: { text: { type: 'string' }, status: { type: 'string' } }, required: ['text'] },
          },
        },
        required: ['items'],
      },
      async run({ items }) {
        const list = (items || []).map((it, i) => {
          const status = String(it.status || 'pending').toLowerCase();
          const mark = status === 'done' ? '[x]' : status === 'doing' ? '[~]' : '[ ]';
          return `${i + 1}. ${mark} ${it.text}`;
        });
        if (!list.length) return 'plan cleared';
        const done = (items || []).filter((it) => String(it.status).toLowerCase() === 'done').length;
        return `plan (${done}/${items.length} done)\n${list.join('\n')}`;
      },
    },

    glob: {
      risky: false,
      description: 'Find files by glob pattern (e.g. "src/**/*.tsx"). Returns paths only.',
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string' }, limit: { type: 'integer' } },
        required: ['pattern'],
      },
      async run({ pattern, limit = 300 }) {
        const globToRe = (glob) => {
          let re = '';
          for (let i = 0; i < glob.length; i += 1) {
            const ch = glob[i];
            if (ch === '*') {
              if (glob[i + 1] === '*') {
                re += '.*';
                i += 1;
                if (glob[i + 1] === '/') i += 1;
              } else re += '[^/]*';
            } else if (ch === '?') re += '[^/]';
            else if ('.+^${}()|[]\\'.includes(ch)) re += '\\' + ch;
            else re += ch;
          }
          return new RegExp('^' + re + '$');
        };
        const matcher = globToRe(String(pattern).replace(/^\.\//, ''));
        const out = [];
        const skip = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.stewcode', 'coverage', 'venv', '__pycache__']);
        const walk = (dir, rel) => {
          if (out.length >= limit) return;
          let entries = [];
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const e of entries) {
            if (out.length >= limit) return;
            const r = rel ? rel + '/' + e.name : e.name;
            if (e.isDirectory()) {
              if (!skip.has(e.name)) walk(path.join(dir, e.name), r);
            } else if (matcher.test(r)) out.push(r);
          }
        };
        walk(root, '');
        return out.length ? out.join('\n') : 'no files matched';
      },
    },

    multi_edit: {
      risky: true,
      description: 'Apply several exact-snippet replacements across one or more files in a single call. Each edit fails loudly if its snippet is missing.',
      parameters: {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, old: { type: 'string' }, new: { type: 'string' } },
              required: ['path', 'old', 'new'],
            },
          },
        },
        required: ['edits'],
      },
      async run({ edits }) {
        const results = [];
        for (const e of edits || []) {
          const abs = safePath(root, e.path);
          if (!fs.existsSync(abs)) throw new ToolError('no such file: ' + e.path);
          const text = fs.readFileSync(abs, 'utf8');
          const first = text.indexOf(e.old);
          if (first === -1) throw new ToolError('snippet not found in ' + e.path);
          if (text.indexOf(e.old, first + 1) !== -1) throw new ToolError('snippet is ambiguous in ' + e.path);
          fs.writeFileSync(abs, text.slice(0, first) + e.new + text.slice(first + e.old.length), 'utf8');
          results.push('edited ' + e.path);
        }
        return results.join('\n') || 'no edits';
      },
    },

  };
  return tools;
}

export function toolSchemas(tools) {
  return Object.entries(tools).map(([name, t]) => ({
    type: 'function',
    function: { name, description: t.description, parameters: t.parameters },
  }));
}
