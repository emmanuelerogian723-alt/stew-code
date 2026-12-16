import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', '.stewcode', '__pycache__', '.venv', 'venv']);
const CODE_EXT = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.php', '.cs', '.swift',
  '.c', '.h', '.cpp', '.hpp', '.sh', '.sql', '.vue', '.svelte',
]);

function symbolsIn(text, ext) {
  const out = new Set();
  const push = (s) => {
    if (s && s.length > 1 && s.length < 60) out.add(s);
  };
  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.svelte'].includes(ext)) {
    for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let)\s+([A-Za-z_$][\w$]*)/g)) push(m[1]);
    for (const m of text.matchAll(/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) push(m[1]);
    for (const m of text.matchAll(/^\s*class\s+([A-Za-z_$][\w$]*)/gm)) push(m[1]);
    for (const m of text.matchAll(/^\s*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/gm)) push(m[1]);
  } else if (ext === '.py') {
    for (const m of text.matchAll(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/gm)) push(m[1]);
    for (const m of text.matchAll(/^\s*class\s+([A-Za-z_]\w*)/gm)) push(m[1]);
  } else if (ext === '.go') {
    for (const m of text.matchAll(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/gm)) push(m[1]);
    for (const m of text.matchAll(/^type\s+([A-Za-z_]\w*)/gm)) push(m[1]);
  } else if (ext === '.rs') {
    for (const m of text.matchAll(/^\s*(?:pub\s+)?fn\s+([A-Za-z_]\w*)/gm)) push(m[1]);
    for (const m of text.matchAll(/^\s*(?:pub\s+)?struct\s+([A-Za-z_]\w*)/gm)) push(m[1]);
  } else if (['.java', '.kt', '.cs'].includes(ext)) {
    for (const m of text.matchAll(/(?:class|interface|enum)\s+([A-Za-z_]\w*)/g)) push(m[1]);
    for (const m of text.matchAll(/(?:public|private|protected)\s+[\w<>\[\]]+\s+([A-Za-z_]\w*)\s*\(/g)) push(m[1]);
  }
  return [...out].slice(0, 12);
}

/**
 * Build a compact map of the repository: file -> notable symbols.
 * Cheap on tokens, makes the agent navigate instead of grepping blindly.
 */
export function buildRepoMap(root, { maxFiles = 220, maxChars = 4000 } = {}) {
  const files = [];
  const walk = (dir, depth) => {
    if (files.length >= maxFiles || depth > 6) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (files.length >= maxFiles) return;
      if (e.name.startsWith('.') && e.name !== '.env.example') {
        if (e.isDirectory()) continue;
      }
      if (SKIP_DIRS.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(abs, depth + 1);
        continue;
      }
      const ext = path.extname(e.name).toLowerCase();
      if (!CODE_EXT.has(ext)) continue;
      let text = '';
      try {
        const stat = fs.statSync(abs);
        if (stat.size > 400 * 1024) continue;
        text = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      files.push({ rel: path.relative(root, abs), syms: symbolsIn(text, ext), size: text.length });
    }
  };
  walk(root, 0);
  files.sort((a, b) => b.size - a.size);

  const lines = [];
  let used = 0;
  for (const f of files) {
    const line = f.syms.length ? `${f.rel}: ${f.syms.join(', ')}` : f.rel;
    if (used + line.length > maxChars) break;
    used += line.length + 1;
    lines.push(line);
  }
  return { text: lines.join('\n'), files: files.length };
}
