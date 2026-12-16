import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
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

export async function createSkill({ root = process.cwd(), name, description, parameters, code }) {
  const id = skillName(name);
  if (!id) throw new Error('skill needs a name');
  if (!code || String(code).trim().length < 10) throw new Error('skill needs code');
  const dir = skillsDir(root);
  fs.mkdirSync(dir, { recursive: true });

  const params = parameters && typeof parameters === 'object' ? parameters : { type: 'object', properties: {}, required: [] };
  const source = `// Learned capability, written by Stew Code.
export default {
  name: ${JSON.stringify(id)},
  description: ${JSON.stringify(String(description || id).slice(0, 300))},
  parameters: ${JSON.stringify(params, null, 2)},
  async run(args = {}) {
${String(code)
  .split('\n')
  .map((l) => '    ' + l)
  .join('\n')}
  },
};
`;
  const file = path.join(dir, `${id}.js`);
  fs.writeFileSync(file, source, 'utf8');

  try {
    const mod = await import(pathToFileURL(file).href + `?v=${Date.now()}`);
    const skill = mod.default;
    if (!skill || typeof skill.run !== 'function') throw new Error('skill did not export a run function');
    return { name: 'skill_' + id, file, skill };
  } catch (err) {
    fs.rmSync(file, { force: true });
    throw new Error(`skill did not load: ${err.message}`);
  }
}

export function listSkills(root = process.cwd()) {
  const dir = skillsDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => {
      const file = path.join(dir, f);
      const src = fs.readFileSync(file, 'utf8');
      const desc = (src.match(/description:\s*"([^"]*)"/) || [])[1] || '';
      return { name: f.replace(/\.js$/, ''), file, description: desc, bytes: fs.statSync(file).size };
    });
}

export function removeSkill(root = process.cwd(), name) {
  const file = path.join(skillsDir(root), `${skillName(name)}.js`);
  if (!fs.existsSync(file)) return false;
  fs.rmSync(file, { force: true });
  return true;
}
