// Stew Code brand palette, sampled from the official logo.
export const BRAND = {
  bg: '#0C0908',
  panel: '#15110C',
  border: '#2A2118',
  amber: '#FDAA00',
  gold: '#B57B08',
  cream: '#F7EFE1',
  muted: '#9A8E7C',
  green: '#8FD16A',
  red: '#E86A5A',
  cyan: '#7FC8D8',
};

import { renderMarkdown } from './render.js';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

export function rgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const fg = (hex) => {
  const [r, g, b] = rgb(hex);
  return (s) => (useColor ? `\x1b[38;2;${r};${g};${b}m${s}\x1b[0m` : String(s));
};

export const paint = {
  bold: (s) => (useColor ? `\x1b[1m${s}\x1b[0m` : String(s)),
  dim: (s) => (useColor ? `\x1b[2m${s}\x1b[0m` : String(s)),
  amber: fg(BRAND.amber),
  gold: fg(BRAND.gold),
  cream: fg(BRAND.cream),
  muted: fg(BRAND.muted),
  green: fg(BRAND.green),
  red: fg(BRAND.red),
  cyan: fg(BRAND.cyan),
  // legacy aliases used across the codebase
  grey: fg(BRAND.muted),
  yellow: fg(BRAND.amber),
  blue: fg(BRAND.cyan),
  magenta: fg(BRAND.amber),
};

const WORDMARK = ['█▀▀ ▀█▀ █▀▀ █ █', '▀▀█  █  █▀▀ █▄█', '▀▀▀  ▀  ▀▀▀ ▀ ▀'];

export function banner({ model, budget, budgetUsd } = {}) {
  const art = WORDMARK.map((l) => '  ' + paint.amber(l)).join('\n');
  const rule = '  ' + paint.gold('─'.repeat(19));
  const sub = '  ' + paint.cream('code') + paint.muted(' · terminal agent that finishes the job');
  const meta = '  ' + paint.muted(`${model || 'stew-auto'} · budget $${Number(budget ?? budgetUsd ?? 0).toFixed(2)}`);
  return '\n' + art + '\n' + rule + '\n' + sub + '\n' + meta + '\n';
}

export function createUi({ quiet = false } = {}) {
  let spinner = null;
  let buffer = '';
  const out = (s) => {
    if (!quiet) process.stdout.write(s);
  };

  const ui = {
    banner,
    streamText(text) {
      buffer += text;
    },
    flushText() {
      if (!buffer.trim()) {
        buffer = '';
        return;
      }
      const rendered = renderMarkdown(buffer);
      buffer = '';
      if (!quiet) process.stdout.write(rendered + '\n');
    },
    newline() {
      ui.flushText();
    },
    toolStart(name, rawArgs) {
      this.flushText();
      let summary = '';
      try {
        const a = JSON.parse(rawArgs || '{}');
        summary = a.path || a.command || a.pattern || a.query || a.url || '';
      } catch {
        summary = '';
      }
      if (summary.length > 68) summary = summary.slice(0, 65) + '...';
      out(`${paint.amber('▸')} ${paint.bold(name)} ${paint.muted(summary)}\n`);
      this.startSpinner();
    },
    toolEnd(name, result) {
      this.stopSpinner();
      const first = String(result).split('\n')[0].slice(0, 100);
      const bad = /^(tool .* failed|exit [1-9]|verify: FAIL|unknown tool)/.test(first);
      out(`  ${bad ? paint.red('✗') : paint.green('✓')} ${paint.muted(first)}\n`);
    },
    startSpinner() {
      if (!useColor || spinner) return;
      const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧'];
      let i = 0;
      spinner = setInterval(() => {
        process.stdout.write(`\r  ${paint.amber(frames[i++ % frames.length])} ${paint.muted('working')}`);
      }, 90);
    },
    stopSpinner() {
      if (spinner) {
        clearInterval(spinner);
        spinner = null;
        process.stdout.write('\r\x1b[K');
      }
    },
    status({ cost, steps, files }) {
      this.flushText();
      const money = `$${Number(cost || 0).toFixed(4)}`;
      out(`\n${paint.muted(`· ${steps} steps · ${money} · ${files} file(s) touched`)}\n`);
    },
    error(msg) {
      this.flushText();
      this.stopSpinner();
      process.stderr.write(`${paint.red('error')} ${msg}\n`);
    },
    info(msg) {
      out(`${paint.cyan('info')} ${msg}\n`);
    },
    warn(msg) {
      out(`${paint.amber('warn')} ${msg}\n`);
    },
  };
  return ui;
}
