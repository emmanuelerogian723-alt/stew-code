import readline from 'node:readline/promises';
import { paint, banner, BRAND } from './ui.js';
import { Agent } from './agent.js';
import { listSnapshots, restoreSnapshot } from './snapshot.js';
import { detectSandbox } from './sandbox.js';
import { recordAndTranscribe, voiceCapabilities } from './voice.js';
import { resolveProvider } from './providers.js';
import { startPreview, previewSummary } from './preview.js';
import path from 'node:path';

const WIDTH = () => Math.max(44, Math.min(process.stdout.columns || 80, 84) - 4);

function rule(label = '', width = WIDTH()) {
  if (!label) return paint.gold('─'.repeat(width));
  const text = ` ${label} `;
  const left = 2;
  const right = Math.max(0, width - left - text.length);
  return paint.gold('─'.repeat(left)) + paint.muted(text) + paint.gold('─'.repeat(right));
}

function panelRow(label, value, width = WIDTH()) {
  const text = '  ' + label.padEnd(9) + value;
  const plain = text.length;
  const pad = Math.max(0, width - plain - 1);
  return paint.gold('│') + paint.muted('  ' + label.padEnd(9)) + paint.cream(value) + ' '.repeat(pad) + paint.gold('│');
}

export function headerPanel({ project, model, budget, spent, mode, sandbox }) {
  const width = WIDTH();
  const title = 'STEW CODE';
  const sub = 'autonomous software engineer · built by MUTYINT';
  const top = paint.gold('╭' + '─'.repeat(width) + '╮');
  const titleRow = paint.gold('│') + '  ' + paint.amber(title) + ' '.repeat(Math.max(0, width - title.length - 2)) + paint.gold('│');
  const subRow = paint.gold('│') + '  ' + paint.muted(sub.slice(0, width - 2).padEnd(Math.max(0, width - 2))) + paint.gold('│');
  const sep = paint.gold('├' + '─'.repeat(width) + '┤');
  const bottom = paint.gold('╰' + '─'.repeat(width) + '╯');
  return [
    top,
    titleRow,
    subRow,
    sep,
    panelRow('project', project || 'workspace', width),
    panelRow('model', model, width),
    panelRow('budget', '$' + Number(budget || 0).toFixed(2) + '   spent $' + Number(spent || 0).toFixed(4), width),
    panelRow('mode', mode + ' · sandbox ' + sandbox, width),
    bottom,
  ].join('\n');
}

export function inputBox(hint = '', width = WIDTH()) {
  const body = paint.amber('❯ ') + paint.cream(hint);
  const pad = Math.max(0, width - 4 - hint.length);
  return [
    paint.gold('╭') + rule(' stew ') + paint.gold('╮'),
    paint.gold('│') + ' ' + body + ' '.repeat(pad) + ' ' + paint.gold('│'),
    paint.gold('╰') + rule('/plan · /preview · /model · /cost · /undo · /exit') + paint.gold('╯'),
  ].join('\n');
}

export function statusBar({ model, cost, steps }) {
  const left = `${model}`;
  const right = `$${Number(cost || 0).toFixed(4)}${steps ? ` · ${steps} steps` : ''}`;
  const width = WIDTH();
  const gap = Math.max(1, width - left.length - right.length - 2);
  return paint.gold('─'.repeat(width)) + '\n' + paint.muted(left) + ' '.repeat(gap) + paint.amber(right);
}

const HELP = [
  '  /plan <task>   plan first, then act',
  '  /model <name>  switch model for this session',
  '  /cost          spend this session',
  '  /snapshots     list restore points',
  '  /undo          restore the latest snapshot',
  '  /diff          git diff --stat',
  '  /clear         clear the screen',
  '  /exit          leave',
].join('\n');

export async function chat({ config, tools, ui, approve, mcpSummary = '', saveConfig }) {
  process.stdout.write('\x1b[2J\x1b[H');
  let sandboxKind = 'unknown';
  try {
    sandboxKind = (await Promise.resolve(detectSandbox())).kind || 'unknown';
  } catch {
    sandboxKind = 'unknown';
  }
  const drawHeader = () =>
    process.stdout.write(
      headerPanel({
        project: path.basename(process.cwd()),
        model: config.model,
        budget: config.budgetUsd,
        spent: 0,
        mode: config.approvalMode || (config.autoApprove ? 'trusted' : 'ask'),
        sandbox: sandboxKind,
      }) + '\n\n',
    );
  drawHeader();
  if (mcpSummary) process.stdout.write(paint.muted('mcp: ' + mcpSummary) + '\n');
  process.stdout.write(paint.muted('describe what you want built. /help for commands.') + '\n\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  let spent = 0;
  let model = config.model;
  let lastSteps = 0;
  let lastPreview = null;

  const makeAgent = () =>
    new Agent({ config: { ...config, model }, tools, ui, approve, root: process.cwd(), mcpSummary });

  for (;;) {
    process.stdout.write('\n' + inputBox() + '\n');
    let line;
    try {
      line = await rl.question(paint.amber('  ❯ '));
    } catch {
      break;
    }
    const input = line.trim();
    if (!input) continue;

    if (input === '/exit' || input === '/quit') break;
    if (input === '/help') {
      process.stdout.write(HELP + '\n');
      continue;
    }
    if (input === '/clear') {
      process.stdout.write('\x1b[2J\x1b[H');
      let sandboxKind = 'unknown';
  try {
    sandboxKind = (await Promise.resolve(detectSandbox())).kind || 'unknown';
  } catch {
    sandboxKind = 'unknown';
  }
  const drawHeader = () =>
    process.stdout.write(
      headerPanel({
        project: path.basename(process.cwd()),
        model: config.model,
        budget: config.budgetUsd,
        spent: 0,
        mode: config.approvalMode || (config.autoApprove ? 'trusted' : 'ask'),
        sandbox: sandboxKind,
      }) + '\n\n',
    );
  drawHeader();
      continue;
    }
    if (input === '/voice' || input.startsWith('/voice ')) {
      const caps = voiceCapabilities(config);
      if (!caps.recorder) {
        process.stdout.write(paint.yellow('no recorder found. install alsa-utils, sox or ffmpeg.') + '\n');
        continue;
      }
      const seconds = Number(input.split(' ')[1]) || 6;
      try {
        const out = await recordAndTranscribe({ seconds, config, onStatus: (m) => process.stdout.write(paint.muted(m) + '\n') });
        process.stdout.write(paint.green('you said: ') + out.text + '\n');
        const agent = makeAgent();
        const result = await agent.run(out.text);
        spent += result.cost || 0;
        lastSteps = result.steps || 0;
        if (result.text) process.stdout.write('\n' + result.text + '\n');
      } catch (err) {
        process.stdout.write(paint.yellow('voice failed: ' + err.message) + '\n');
      }
      continue;
    }
    if (input === '/provider' || input.startsWith('/provider ')) {
      const active = resolveProvider({ config });
      const wanted = input.split(' ')[1];
      if (!wanted) {
        process.stdout.write(paint.muted(`active: ${active.id} · ${active.model}. use /provider <id> to switch.`) + '\n');
        continue;
      }
      saveConfig({ provider: wanted });
      config.provider = wanted;
      model = resolveProvider({ config }).model;
      process.stdout.write(paint.green(`switched to ${wanted} · ${model}`) + '\n');
      continue;
    }
    if (input === '/plan' || input === '/status') {
      const active = resolveProvider({ config });
      process.stdout.write(paint.muted(`provider ${active.id} · model ${active.model} · spent $${spent.toFixed(4)} · steps ${lastSteps} · mode ${config.approvalMode}`) + '\n');
      continue;
    }
    if (input === '/preview' || input.startsWith('/preview ')) {
      const portArg = input.split(' ')[1];
      const info = await startPreview({ root: process.cwd(), port: portArg ? Number(portArg) : null });
      if (!info.ok) {
        process.stdout.write(paint.red('preview: ') + (info.reason || 'failed') + '\n\n');
      } else {
        process.stdout.write(paint.amber('preview live ') + paint.cream(info.url) + '\n');
        process.stdout.write(paint.muted('  ' + previewSummary(info)) + '\n\n');
        process.stdout.write(paint.muted('  open that link in your phone browser · Ctrl+C stops the session') + '\n\n');
        lastPreview = info;
      }
      rl.prompt();
      continue;
    }

    if (input === '/cost') {
      process.stdout.write(statusBar({ model, cost: spent, steps: lastSteps }) + '\n');
      continue;
    }
    if (input.startsWith('/model ')) {
      model = input.slice(7).trim();
      process.stdout.write(paint.green('model set to ' + model) + '\n');
      continue;
    }
    if (input === '/snapshots') {
      const list = listSnapshots(process.cwd());
      process.stdout.write(list.length ? list.map((s) => `  ${s.id}  ${s.files} file(s)`).join('\n') + '\n' : '  no snapshots yet\n');
      continue;
    }
    if (input === '/undo') {
      const list = listSnapshots(process.cwd());
      if (!list.length) {
        process.stdout.write('  nothing to undo\n');
        continue;
      }
      const restored = restoreSnapshot(process.cwd(), list[0].id);
      process.stdout.write(paint.green(`  restored ${restored.length} file(s)`) + '\n');
      continue;
    }
    if (input === '/diff') {
      const res = await tools.run_bash.run({ command: 'git diff --stat' });
      process.stdout.write(String(res).slice(0, 2000) + '\n');
      continue;
    }

    const isPlan = input.startsWith('/plan ');
    const task = isPlan ? input.slice(6) : input;
    try {
      const agent = makeAgent();
      if (isPlan) {
        const plan = await agent.plan(task);
        process.stdout.write('\n' + paint.cream(plan) + '\n\n');
        spent += agent.cost;
      }
      const result = await agent.run(task);
      spent += result.cost;
      lastSteps = result.steps;
      ui.newline();
      process.stdout.write(statusBar({ model, cost: spent, steps: result.steps }) + '\n');
    } catch (err) {
      ui.error(err.message);
    }
  }
  rl.close();
  return 0;
}

export { BRAND };
