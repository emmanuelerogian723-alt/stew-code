import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

/**
 * Capabilities Stew Code writes for itself.
 * Each skill is a small ES module in .stewcode/skills that becomes a real tool.
 * Skills are trusted local code: they run with the same rights as Stew Code.
 */

export function skillsDir(root = process.cwd()) {
  return path.join(root, '.stewcode', 'skills');
}

export function skillName(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

export async function loadSkills(root = process.cwd()) {
  const dir = skillsDir(root);
  const tools = {};
  if (!fs.existsSync(dir)) return tools;
  for (const file of fs.readdirSync(dir).filter((f) => /\.(js|mjs|py|sh)$/.test(f))) {
    if (/\.(py|sh)$/.test(file)) {
      const name = 'skill_' + skillName(path.basename(file).replace(/\.(py|sh)$/, ''));
      tools[name] = {
        risky: true,
        description: '[learned script] ' + path.basename(file),
        parameters: { type: 'object', properties: {}, required: [] },
        run: async (args) => runScript(path.join(dir, file), args),
      };
      continue;
    }
    try {
      const mod = await import(pathToFileURL(path.join(dir, file)).href + `?v=${fs.statSync(path.join(dir, file)).mtimeMs}`);
      const skill = mod.default || mod.skill;
      if (!skill || typeof skill.run !== 'function') continue;
      const name = 'skill_' + skillName(skill.name || path.basename(file, '.js'));
      tools[name] = {
        risky: skill.risky !== false,
        description: `[learned skill] ${skill.description || name}`,
        parameters: skill.parameters || { type: 'object', properties: {}, required: [] },
        run: skill.run,
      };
    } catch {
      /* a broken skill must never break the agent */
    }
  }
  return tools;
}

export async function createSkill({ root = process.cwd(), name, description, parameters, code, language }) {
  const id = skillName(name);
  if (!id) throw new Error('skill needs a name');
  const src = cleanCode(code);
  if (src.length < 3) throw new Error('skill needs code');
  const dir = skillsDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const kind = detectKind(src, language);

  // 1. A script in python or bash: save it, syntax check it, done.
  if (kind === 'py' || kind === 'sh') {
    const file = path.join(dir, `${id}.${kind === 'py' ? 'py' : 'sh'}`);
    fs.writeFileSync(file, src + '\n', 'utf8');
    const bad = syntaxCheck(kind, src, file);
    if (bad) {
      fs.rmSync(file, { force: true });
      throw new Error(`skill did not load: ${kind} syntax error: ${bad}`);
    }
    return {
      name: 'skill_' + id,
      file,
      kind,
      skill: { name: id, description, parameters: { type: 'object', properties: {}, required: [] }, run: (a) => runScript(file, a) },
    };
  }

  // 2. A whole module the model wrote itself.
  let source;
  if (kind === 'module') {
    source = src + (src.endsWith(';') || src.endsWith('}') ? '\n' : ';\n');
    if (/module\.exports/.test(src) && !/export\s+default/.test(src)) {
      source = src.replace(/module\.exports\s*=/, 'export default ');
    }
  } else {
    // 3. A function body: wrap it, which is what the tool description asks for.
    const params = parameters && typeof parameters === 'object' ? parameters : { type: 'object', properties: {}, required: [] };
    source = `// Learned capability, written by Stew Code.
export default {
  name: ${JSON.stringify(id)},
  description: ${JSON.stringify(String(description || id).slice(0, 300))},
  parameters: ${JSON.stringify(params, null, 2)},
  async run(args = {}) {
${src.split('\n').map((l) => '    ' + l).join('\n')}
  },
};
`;
  }

  const file = path.join(dir, `${id}.js`);
  fs.writeFileSync(file, source, 'utf8');
  try {
    const mod = await import(pathToFileURL(file).href + `?v=${Date.now()}`);
    const skill = mod.default || mod.skill;
    if (!skill || typeof skill.run !== 'function') throw new Error('it did not export a run function');
    return { name: 'skill_' + id, file, kind: 'js', skill };
  } catch (err) {
    fs.rmSync(file, { force: true });
    const hint = /Unexpected identifier|Unexpected token/.test(err.message)
      ? ' Write plain JavaScript: either a function body that returns a string, or a full module with export default { run(args) }. Python and bash are also accepted as script skills.'
      : '';
    throw new Error(`skill did not load: ${err.message}.${hint}`);
  }
}

export function listSkills(root = process.cwd()) {
  const dir = skillsDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(js|py|sh)$/.test(f))
    .map((f) => {
      const file = path.join(dir, f);
      const src = fs.readFileSync(file, 'utf8');
      const desc = (src.match(/description:\s*"([^"]*)"/) || [])[1] || '';
      return { name: f.replace(/\.(js|py|sh)$/, ''), file, kind: path.extname(f).slice(1), description: desc, bytes: fs.statSync(file).size };
    });
}

export function removeSkill(root = process.cwd(), name) {
  const file = path.join(skillsDir(root), `${skillName(name)}.js`);
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file, { force: true });
  return true;
}

/** Run a learned script. Arguments arrive as JSON, output comes back as text. */
export function runScript(file, args = {}, timeoutMs = 120000) {
  const ext = path.extname(file);
  const bin = ext === '.py' ? (process.env.STEW_PYTHON || 'python3') : 'bash';
  const res = spawnSync(bin, [file], {
    input: JSON.stringify(args || {}),
    encoding: 'utf8',
    timeout: timeoutMs,
    cwd: path.dirname(path.dirname(file)),
    env: { ...process.env, STEW_ARGS: JSON.stringify(args || {}) },
    maxBuffer: 8 * 1024 * 1024,
  });
  const out = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
  if (res.error) throw new Error('script failed to start: ' + res.error.message);
  if (res.status !== 0) throw new Error(`script exited ${res.status}\n${out.slice(0, 2000)}`);
  return out || '(no output)';
}

/** Strip markdown fences a model often wraps code in. */
export function cleanCode(code) {
  return String(code || '')
    .replace(/^\s*```[a-zA-Z]*\s*\n/, '')
    .replace(/\n```\s*$/, '')
    .trim();
}

/** Work out what the model actually wrote. */
export function detectKind(code, language) {
  const src = cleanCode(code);
  const lang = String(language || '').toLowerCase();
  if (lang === 'python' || /^\s*(import\s+\w+|from\s+\w+\s+import|def\s+\w+\s*\()/m.test(src)) return 'py';
  if (lang === 'bash' || lang === 'sh' || /^#!\s*\/.*\b(bash|sh)\b/m.test(src)) return 'sh';
  if (/export\s+default|module\.exports/.test(src)) return 'module';
  return 'js';
}

/** A syntax check before anything is saved, so a broken skill never lands. */
export function syntaxCheck(kind, source, file) {
  if (kind === 'module' || kind === 'js') return null;
  const bin = kind === 'py' ? (process.env.STEW_PYTHON || 'python3') : 'bash';
  const flag = kind === 'py' ? ['-m', 'py_compile', file] : ['-n', file];
  const res = spawnSync(bin, flag, { encoding: 'utf8', timeout: 20000 });
  if (res.status !== 0) {
    const msg = String(res.stderr || res.stdout || '').split('\n').filter(Boolean).slice(-3).join(' ');
    return msg || 'syntax error';
  }
  return null;
}
