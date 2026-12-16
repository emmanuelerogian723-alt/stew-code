import { paint } from './ui.js';

/**
 * Render model output as clean, rich terminal text.
 * Markdown markers are consumed, not printed: no stray ** or # in the terminal.
 */

const codeLine = (s) => paint.grey('  │ ') + paint.cyan(s);

export function renderMarkdown(text, { width = process.stdout.columns || 80 } = {}) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  let inCode = false;

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');

    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      if (inCode) out.push(paint.grey('  ┌───'));
      else out.push(paint.grey('  └───'));
      continue;
    }
    if (inCode) {
      out.push(codeLine(line));
      continue;
    }

    let text2 = line;

    // headings become bold amber titles without the hashes
    const heading = text2.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const title = heading[2].replace(/\*\*/g, '').trim();
      out.push(level <= 2 ? '\n' + paint.amber(paint.bold(title)) : paint.cream(paint.bold(title)));
      continue;
    }

    // horizontal rules
    if (/^\s*([-*_])\1{2,}\s*$/.test(text2)) {
      out.push(paint.gold('─'.repeat(Math.min(24, width - 8))));
      continue;
    }

    // bullets
    const bullet = text2.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bullet) text2 = `${bullet[1]}${paint.amber('•')} ${bullet[2]}`;

    // emphasis: **bold** and __bold__ -> bold, *italic* -> italic, `code` -> cyan
    text2 = text2.replace(/\*\*(.+?)\*\*/g, (_, m) => paint.bold(paint.cream(m)));
    text2 = text2.replace(/__(.+?)__/g, (_, m) => paint.bold(paint.cream(m)));
    text2 = text2.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, (_, pre, m) => pre + paint.cream(m));
    text2 = text2.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, (_, pre, m) => pre + paint.cream(m));
    text2 = text2.replace(/`([^`\n]+)`/g, (_, m) => paint.cyan(m));

    // leftover stray markers
    text2 = text2.replace(/\*\*/g, '').replace(/(^|\s)#{1,6}\s/g, '$1');

    out.push(text2);
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** One-line summary for status output. */
export function plain(text) {
  return String(text || '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}
