import fs from 'node:fs';
import path from 'node:path';
import { detectPreview, startPreview, previewSummary } from './preview.js';
import { screenshot } from './shot.js';

/**
 * After a build or a dev command, bring the preview up on its own and take a
 * picture of it, so the terminal shows what was built instead of a wall of logs.
 */

const BUILDISH = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview|build)\b|\bvite\b|\bnext\s+(dev|start)\b|\bflask\s+run\b|\buvicorn\b|\bmanage\.py\s+runserver\b|\bhttp\.server\b|\bnodemon\b/i;

let current = null;

export function looksLikeBuild(command) {
  return BUILDISH.test(String(command || ''));
}

export function active() {
  return current;
}

export function stop() {
  if (current && current.stop) {
    try {
      current.stop();
    } catch {
      /* ignore */
    }
  }
  current = null;
}

/** Start (or reuse) the preview and return a shot of it. */
export async function ensure({ root = process.cwd(), port = null, force = false, timeoutMs = 25000 } = {}) {
  // Only pay the startup cost once per workspace unless someone asks again.
  if (current && !force && current.url) {
    const shot = await capture(root);
    return { ...current, shot };
  }
  const detected = detectPreview(root);
  if (!detected || !detected.command) return null;
  const info = await startPreview({ root, port: port || detected.port || null, waitMs: timeoutMs });
  current = { ...info, detected: detected.kind || detected.command };
  const shot = await capture(root);
  return { ...current, shot };
}

export async function capture(root = process.cwd()) {
  if (!current || !current.url) return null;
  try {
    const out = await screenshot(current.url, { root, width: 1280, height: 800 });
    const saved = typeof out === 'string' ? out : out && out.file;
    return saved && fs.existsSync(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function summary(info) {
  if (!info) return 'no preview';
  return previewSummary(info) || info.url || 'preview ready';
}
