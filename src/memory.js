import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

/** Stew Code's brain: durable lessons, project conventions and decisions. */

export function projectMemoryPath(root = process.cwd()) {
  return path.join(root, '.stewcode', 'memory.json');
}

export function globalMemoryPath() {
  return path.join(os.homedir(), '.stewcode', 'memory.json');
}

function readFile(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeFile(file, entries) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(entries.slice(-500), null, 2), { mode: 0o600 });
}

export function loadMemory(root = process.cwd()) {
  return [...readFile(globalMemoryPath()), ...readFile(projectMemoryPath(root))];
}

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you', 'are', 'was', 'not', 'but', 'all', 'can', 'has', 'have', 'use', 'used', 'when', 'then']);

export function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9_.\-/]+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

export function searchMemory(query, { root = process.cwd(), limit = 5, entries } = {}) {
  const all = entries || loadMemory(root);
  const q = new Set(tokens(query));
  if (!q.size) return all.slice(-limit).reverse();
  return all
    .map((entry) => {
      const t = tokens(entry.text + ' ' + (entry.tags || []).join(' '));
      let score = 0;
      for (const token of t) if (q.has(token)) score += 1;
      for (const tag of entry.tags || []) if (q.has(String(tag).toLowerCase())) score += 3;
      return { entry, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.entry.ts || 0) - (a.entry.ts || 0))
    .slice(0, limit)
    .map((x) => x.entry);
}

export function addMemory(text, { root = process.cwd(), tags = [], scope = 'project', source = 'agent' } = {}) {
  const clean = String(text || '').trim();
  if (!clean) return null;
  const file = scope === 'global' ? globalMemoryPath() : projectMemoryPath(root);
  const entries = readFile(file);
  const duplicate = entries.find((e) => e.text.toLowerCase() === clean.toLowerCase());
  if (duplicate) return duplicate;
  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    text: clean.slice(0, 800),
    tags: tags.map(String).slice(0, 8),
    ts: Date.now(),
    source,
  };
  entries.push(entry);
  writeFile(file, entries);
  return entry;
}

export function forgetMemory(id, { root = process.cwd() } = {}) {
  let removed = 0;
  for (const file of [projectMemoryPath(root), globalMemoryPath()]) {
    const entries = readFile(file);
    const next = entries.filter((e) => e.id !== id);
    if (next.length !== entries.length) {
      removed += entries.length - next.length;
      writeFile(file, next);
    }
  }
  return removed;
}

export function buildMemoryContext(query, { root = process.cwd(), limit = 5 } = {}) {
  const all = loadMemory(root);
  if (!all.length) return '';
  const relevant = searchMemory(query, { root, limit, entries: all });
  // A brain should also remember what just happened, even without keyword overlap.
  const recent = [...all].reverse().slice(0, 2);
  const merged = [...relevant];
  for (const entry of recent) if (!merged.some((m) => m.id === entry.id)) merged.push(entry);
  return merged
    .slice(0, limit)
    .map((h) => `- ${h.text}${h.tags?.length ? ` (${h.tags.join(', ')})` : ''}`)
    .join('\n');
}

/** Turn a finished run into a short lesson, so the next run starts smarter. */
export function recordLesson({ root = process.cwd(), task, files = [], verification, review }) {
  const bits = [];
  if (files.length) bits.push(`changed ${files.slice(0, 4).join(', ')}${files.length > 4 ? ` +${files.length - 4}` : ''}`);
  if (verification) bits.push(String(verification).split('\n')[0].slice(0, 120));
  if (review?.verdict) bits.push(`review: ${review.verdict}${review.issues?.length ? ` (${review.issues.length} issue(s))` : ''}`);
  if (!bits.length) return null;
  return addMemory(`${task.slice(0, 160)} -> ${bits.join('; ')}`, {
    root,
    tags: [...new Set([...tokens(task).slice(0, 4), 'lesson'])],
    source: 'lesson',
  });
}
