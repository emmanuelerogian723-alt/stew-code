// Interactive pickers for key, model and provider selection.
import readline from 'node:readline/promises';
import { paint } from './ui.js';

export function isInteractive() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

export async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}

export async function pick({ title, items, render }) {
  if (!items.length || !isInteractive()) return null;
  process.stdout.write('\n' + paint.bold(title) + '\n');
  items.forEach((item, i) => {
    process.stdout.write('  ' + String(i + 1).padStart(2) + '. ' + (render ? render(item, i) : String(item)) + '\n');
  });
  for (;;) {
    const answer = await ask(paint.amber('\n  choose a number (Enter to cancel): '));
    if (!answer) return null;
    const n = Number(answer);
    if (Number.isInteger(n) && n >= 1 && n <= items.length) return items[n - 1];
    process.stdout.write(paint.red('  not a valid choice') + '\n');
  }
}

export function mask(key) {
  if (!key) return '';
  const s = String(key);
  if (s.length <= 12) return s.slice(0, 2) + '...';
  return s.slice(0, 6) + '...' + s.slice(-4);
}
