#!/usr/bin/env node
import readline from 'node:readline/promises';
import path from 'node:path';
import fs from 'node:fs';
import { loadConfig, saveConfig, maskKey, CONFIG_PATH } from '../src/config.js';
import { makeTools } from '../src/tools.js';
import { Agent, BudgetExceeded } from '../src/agent.js';
import { createUi, paint, banner } from '../src/ui.js';
import { makeMcpTools } from '../src/mcp.js';
import { listSnapshots, restoreSnapshot } from '../src/snapshot.js';
import { runSetup } from '../src/setup.js';
import { checkForUpdate, selfUpdate } from '../src/update.js';
import { ship } from '../src/deploy.js';
import { chat } from '../src/chat.js';
import { startMcpServer } from '../src/mcp-server.js';
import { makeWebTools } from '../src/webtools.js';
import { detectSandbox } from '../src/sandbox.js';
import { loadMemory, addMemory, forgetMemory, searchMemory } from '../src/memory.js';
import { getDiff, reviewDiff, formatReview } from '../src/review.js';
import { runSwarm } from '../src/swarm.js';
import { startJob, listJobs, tailJob, killJob, jobResult } from '../src/jobs.js';
import { loadSkills, listSkills, removeSkill } from '../src/skills.js';
import { PRESETS, readKeys, writeKey, addCustomProvider, resolveProvider, testProvider, listModels, rankModels, FREE_PROVIDERS, getProvider } from '../src/providers.js';
import { pick, ask, mask, isInteractive } from '../src/picker.js';
import { HELP as HELP_TEXT } from '../src/help.js';
import { searchWeb, research, fetchPage } from '../src/web.js';
import { PLANS, planReport, activate, currentPlan, checkoutUrl } from '../src/billing.js';
import { recordAndTranscribe, voiceCapabilities } from '../src/voice.js';
import { listShots } from '../src/shot.js';
import { showImage, openHint } from '../src/terminal-image.js';
import * as autopreview from '../src/autopreview.js';
import { describeMode, normaliseMode } from '../src/approval.js';

const KEYS_PATH_HINT = '~/.stewcode/keys.json (0600)';

const HELP = HELP_TEXT;

async function main() {
  const rawArgv = process.argv.slice(2);
  const jsonMode = rawArgv.includes('--json') || rawArgv.includes('--output-format=json') || rawArgv.includes('--output-format=stream-json');
  const planMode = rawArgv.includes('--plan');
  const commitMode = rawArgv.includes('--commit');
  const noReview = rawArgv.includes('--no-review');
  const safeMode = rawArgv.includes('--safe');
  const printMode = rawArgv.includes('--print') || rawArgv.includes('-p');
  const askMode = rawArgv.includes('--ask');
  const permissionFlag = (rawArgv.find((a) => a.startsWith('--permission-mode=')) || '').split('=')[1] || '';
  const outputFormat = (rawArgv.find((a) => a.startsWith('--output-format=')) || '').split('=')[1] || '';
  const appendPromptIdx = rawArgv.findIndex((a) => a === '--append-system-prompt');
  const appendPrompt = appendPromptIdx >= 0 ? rawArgv[appendPromptIdx + 1] : '';
  const budgetFlag = (rawArgv.find((a) => a.startsWith('--max-budget-usd=')) || '').split('=')[1];
  const fallbackFlag = (rawArgv.find((a) => a.startsWith('--fallback-model=')) || '').split('=')[1];
  const allowedFlag = (rawArgv.find((a) => a.startsWith('--allowedTools=')) || rawArgv.find((a) => a.startsWith('--allowed-tools=')) || '').split('=')[1];
  const disallowedFlag = (rawArgv.find((a) => a.startsWith('--disallowedTools=')) || rawArgv.find((a) => a.startsWith('--disallowed-tools=')) || '').split('=')[1];
  const addDirIdx = rawArgv.findIndex((a) => a === '--add-dir');
  const addDirs = addDirIdx >= 0 ? rawArgv.slice(addDirIdx + 1).filter((a) => !a.startsWith('--')) : [];
  const resumeIdx = rawArgv.findIndex((a) => a === '--resume');
  const resumeId = resumeIdx >= 0 ? rawArgv[resumeIdx + 1] : null;
  const continueMode = rawArgv.includes('--continue');
  const sandboxFlag = rawArgv.find((a) => a.startsWith('--sandbox='));
  const valueFlags = ['--permission-mode=', '--output-format=', '--max-budget-usd=', '--fallback-model=', '--allowedTools=', '--allowed-tools=', '--disallowedTools=', '--disallowed-tools=', '--sandbox=', '--mode=', '--max-steps='];
  const plainFlags = ['--json', '--plan', '--commit', '--no-review', '--safe', '--continue', '--resume', '--print', '-p', '--ask', '--append-system-prompt', '--add-dir', '--hard-budget'];
  const argv = rawArgv.filter((a) => !plainFlags.includes(a) && !valueFlags.some((v) => a.startsWith(v)) && a !== resumeId && a !== appendPrompt && !addDirs.includes(a));
  const ui = createUi();
  const wantsSession = !argv.length && (process.stdin.isTTY || process.env.STEW_FORCE_SESSION === '1');
  if ((!argv.length && !wantsSession) || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (argv[0] === '--version' || argv[0] === '-v') {
    const pkg = JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
    process.stdout.write(`${pkg.name} ${pkg.version}\n`);
    return 0;
  }  if (argv[0] === 'mcp-serve') {
    const config = loadConfig();
    return startMcpServer({ root: process.cwd(), config });
  }



  const config = loadConfig();
  if (commitMode) config.autoCommit = true;
  if (noReview) config.review = false;
  if (safeMode) { config.approvalMode = 'safe'; config.approvalChosen = true; }
  if (askMode) { config.approvalMode = 'manual'; config.approvalChosen = true; }
  if (permissionFlag) {
    const map = { plan: 'safe', read: 'safe', default: 'auto', acceptEdits: 'auto', bypassPermissions: 'auto', manual: 'manual', safe: 'safe' };
    config.approvalMode = map[permissionFlag] || 'auto';
    config.approvalChosen = true;
  }
  if (appendPrompt) config.appendSystemPrompt = appendPrompt;
  if (budgetFlag && Number(budgetFlag) > 0) { config.budgetUsd = Number(budgetFlag); config.hardBudget = true; }
  if (fallbackFlag) config.fallbackModels = String(fallbackFlag).split(',').map((x) => x.trim()).filter(Boolean);
  if (allowedFlag) config.allowedTools = String(allowedFlag).split(/[,\s]+/).filter(Boolean);
  if (disallowedFlag) config.disallowedTools = String(disallowedFlag).split(/[,\s]+/).filter(Boolean);
  if (addDirs.length) config.extraDirs = addDirs;
  if (rawArgv.includes('--ask') || rawArgv.includes('--manual')) { config.approvalMode = 'manual'; config.approvalChosen = true; }
  if (rawArgv.includes('--hard-budget')) config.hardBudget = true;
  const stepArg = rawArgv.find((a) => a.startsWith('--max-steps='));
  if (stepArg) config.maxSteps = Number(stepArg.split('=')[1]) || config.maxSteps;
  const modeArg = rawArgv.find((a) => a.startsWith('--mode='));
  if (modeArg) { config.approvalMode = modeArg.split('=')[1]; config.approvalChosen = true; }
  if (sandboxFlag) config.sandbox = sandboxFlag.split('=')[1] || 'auto';

  if (argv[0] === 'config') {
    if (argv[1] === 'set' && argv[2]) {
      const [k, ...rest] = argv[2].split('=');
      const v = rest.join('=');
      saveConfig({ [k]: k === 'budgetUsd' || k === 'maxSteps' ? Number(v) : v });
      process.stdout.write(`set ${k}\n`);
      return 0;
    }
    const shown = { ...config, apiKey: maskKey(config.apiKey) };
    process.stdout.write(JSON.stringify(shown, null, 2) + '\n');
    return 0;
  }

  if (argv[0] === 'doctor') {
    if (!jsonMode) process.stdout.write(banner(config));
    process.stdout.write(`base url : ${config.baseUrl}\n`);
    process.stdout.write(`api key  : ${maskKey(config.apiKey)}\n`);
    process.stdout.write(`model    : ${config.model}\n`);
    const sandboxInfo = detectSandbox();
    process.stdout.write(`sandbox  : ${config.sandbox === 'off' ? 'off' : sandboxInfo.kind}${sandboxInfo.runtime ? '' : ' (guarded: no container runtime found)'}\n`);
    process.stdout.write(`brain    : ${loadMemory(process.cwd()).length} memories\n`);
    process.stdout.write(`review   : ${config.review ? 'on' : 'off'}\n`);
    const active = resolveProvider({ config });
    process.stdout.write(`provider : ${active.label} (${active.id})\n`);
    if (!active.apiKey && active.needsKey) {
      ui.error('no key for this provider. run: stew-code provider set ' + active.id + ' <key>');
      return 2;
    }
    // /models is public on several providers, so it proves nothing about the key.
    // Ask for one tiny completion instead: that is the real test.
    try {
      const probe = await testProvider({ baseUrl: active.baseUrl, apiKey: active.apiKey, model: active.model, timeoutMs: 60000 });
      if (!probe.ok) {
        ui.error(`model call failed (${probe.status}) ${probe.error || ''}`);
        process.stdout.write('hint: stew-code provider list  ·  stew-code provider use <id>  ·  stew-code provider test <id>\n');
        return 1;
      }
      process.stdout.write(`model    : ${active.model} · answered in ${probe.ms}ms\n`);
      process.stdout.write(`reply    : ${probe.text.replace(/\s+/g, ' ')}\n`);
      return 0;
    } catch (err) {
      ui.error(`cannot reach ${active.baseUrl}: ${err.message}`);
      return 1;
    }
  }

  if (argv[0] === 'provider' || argv[0] === 'providers') {
    const sub = argv[1] || 'list';
    const keys = readKeys();
    if (sub === 'list' || sub === 'ls') {
      const active = resolveProvider({ config });
      process.stdout.write('inference providers (any OpenAI-compatible endpoint works)\n\n');
      for (const p of PRESETS) {
        const hasKey = Boolean(keys[p.id]);
        const mark = p.id === active.id ? '*' : ' ';
        const state = p.needsKey === false ? 'no key needed' : hasKey ? 'key saved' : 'no key';
        process.stdout.write(`${mark} ${p.id.padEnd(13)} ${p.label.padEnd(32)} ${state}\n`);
      }
      process.stdout.write(`\n* active: ${active.id} · ${active.model}\n`);
      process.stdout.write('switch: stew-code provider use <id>   add key: stew-code provider set <id> <key>\n');
      process.stdout.write('any other endpoint: stew-code provider add <id> <baseUrl> --key <key>\n');
      return 0;
    }
    if (sub === 'use') {
      const id = argv[2];
      const preset = id && getProvider(id);
      if (!preset) {
        ui.error('unknown provider. run: stew-code provider list');
        return 1;
      }
      if (preset.needsKey !== false && !keys[preset.id]) {
        ui.warn(`${preset.label} needs a key first: stew-code provider set ${preset.id} <key>`);
      }
      saveConfig({ provider: preset.id, baseUrl: preset.baseUrl || config.baseUrl, model: preset.model || config.model });
      process.stdout.write(`active provider: ${preset.label} (${preset.id}) · model ${preset.model || config.model}\n`);
      return 0;
    }
    if (sub === 'set' || sub === 'add') {
      const id = argv[2];
      const maybeUrl = argv[3] && /^https?:\/\//.test(argv[3]) ? argv[3] : '';
      const keyArg = argv.find((a) => a.startsWith('--key='));
      const key = keyArg ? keyArg.split('=')[1] : maybeUrl ? argv[4] || '' : argv[3] || '';
      if (!id) {
        ui.error('usage: stew-code provider set <id> <key>   |   stew-code provider add <id> <baseUrl> --key=<key>');
        return 1;
      }
      if (maybeUrl) addCustomProvider({ id, baseUrl: maybeUrl, key: key ? key.trim() : '' });
      else if (key) writeKey(id, key.trim());
      const preset = getProvider(id);
      if (preset && !maybeUrl) saveConfig({ provider: id, baseUrl: preset.baseUrl, model: preset.model });
      process.stdout.write(`saved key for ${id}${maybeUrl ? ' at ' + maybeUrl : ''} (stored 0600 in ~/.stewcode/keys.json)\n`);
      return 0;
    }
    if (sub === 'test') {
      const active = resolveProvider({ config, id: argv[2] });
      process.stdout.write(`testing ${active.label} · ${active.baseUrl} · ${active.model}\n`);
      try {
        const r = await testProvider({ baseUrl: active.baseUrl, apiKey: active.apiKey, model: active.model });
        if (!r.ok) {
          ui.error(`failed (${r.status}) ${r.error}`);
          return 1;
        }
        process.stdout.write(`ok in ${r.ms}ms — reply: ${r.text}\n`);
        return 0;
      } catch (err) {
        ui.error(err.message);
        return 1;
      }
    }
    if (sub === 'models') {
      const active = resolveProvider({ config, id: argv[2] });
      try {
        const models = await listModels({ baseUrl: active.baseUrl, apiKey: active.apiKey });
        process.stdout.write(`${active.id}: ${models.length} models\n`);
        for (const m of rankModels(models).slice(0, 60)) process.stdout.write('  ' + m + '\n');
        return 0;
      } catch (err) {
        ui.error(err.message);
        return 1;
      }
    }
    ui.error('usage: stew-code provider [list|use <id>|set <id> <key>|add <id> <url>|test [id]|models [id]]');
    return 1;
  }

  if (argv[0] === 'models') {
    const active = resolveProvider({ config, id: argv[1] });
    try {
      const models = await listModels({ baseUrl: active.baseUrl, apiKey: active.apiKey });
      process.stdout.write(`${active.label} · ${models.length} models\n`);
      for (const m of rankModels(models)) process.stdout.write('  ' + m + '\n');
      return 0;
    } catch (err) {
      ui.error(err.message);
      return 1;
    }
  }

  if (argv[0] === 'search') {
    const query = argv.slice(1).join(' ').trim();
    if (!query) {
      ui.error('usage: stew-code search <query>');
      return 1;
    }
    const found = await searchWeb(query, { limit: 8, keys: { brave: process.env.BRAVE_API_KEY, tavily: process.env.TAVILY_API_KEY, exa: process.env.EXA_API_KEY }, searxUrl: config.searxUrl });
    if (!found.results.length) {
      ui.error('no results — ' + (found.attempts.join(' | ') || 'every backend refused'));
      return 1;
    }
    process.stdout.write(`engine: ${found.engine}\n\n`);
    found.results.forEach((r, i) => process.stdout.write(`${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}\n\n`));
    return 0;
  }

  if (argv[0] === 'research') {
    const query = argv.slice(1).join(' ').trim();
    if (!query) {
      ui.error('usage: stew-code research <question>');
      return 1;
    }
    const r = await research(query, { limit: 6, read: 3, keys: { brave: process.env.BRAVE_API_KEY, tavily: process.env.TAVILY_API_KEY, exa: process.env.EXA_API_KEY }, searxUrl: config.searxUrl });
    process.stdout.write(`engine: ${r.engine}\n\nsources\n`);
    r.results.forEach((x, i) => process.stdout.write(`${i + 1}. ${x.title}\n   ${x.url}\n`));
    process.stdout.write('\nread\n');
    for (const p of r.pages) process.stdout.write(`\n## ${p.title}\n${p.url}\n${p.excerpt}\n`);
    return 0;
  }

  if (argv[0] === 'fetch') {
    const url = argv[1];
    if (!url) {
      ui.error('usage: stew-code fetch <url>');
      return 1;
    }
    const page = await fetchPage(url);
    process.stdout.write(`${page.title}\n${page.url}\n\n${page.text}\n`);
    return 0;
  }


  // ---- stew-code key : the command Emmanuel could not find ----
  if (argv[0] === 'key' || argv[0] === 'keys' || argv[0] === 'apikey') {
    const sub = argv[1];
    const keys = readKeys();
    const activeNow = resolveProvider({ config });

    const showKeys = () => {
      process.stdout.write(paint.bold('API keys') + '  (' + KEYS_PATH_HINT + ')\n\n');
      for (const p of PRESETS) {
        const saved = keys[p.id];
        const state = saved ? 'saved  ' + mask(saved) : p.needsKey === false ? 'not needed' : 'missing';
        const mark = p.id === activeNow.id ? '*' : ' ';
        process.stdout.write(`${mark} ${p.id.padEnd(13)} ${p.label.padEnd(30)} ${state}\n`);
      }
      process.stdout.write(`\n* active provider: ${activeNow.id}\n`);
      process.stdout.write('change a key : stew-code key set <provider> <key>\n');
      process.stdout.write('remove a key : stew-code key remove <provider>\n');
      process.stdout.write('pick one now : stew-code key\n');
    };

    if (sub === 'set') {
      const id = argv[2];
      if (!id) { ui.error('usage: stew-code key set <provider> <key>'); return 1; }
      const preset = getProvider(id);
      if (!preset) { ui.error('unknown provider: ' + id + '. run: stew-code key list'); return 1; }
      let value = argv[3];
      if (!value && isInteractive()) {
        const current = keys[id];
        if (current) process.stdout.write(paint.muted(`current ${id} key: ${mask(current)}`) + '\n');
        value = await ask(paint.amber(`paste the new ${preset.label} key: `));
      }
      if (!value) { ui.error('no key given'); return 1; }
      writeKey(id, value.trim());
      saveConfig({ provider: id, baseUrl: preset.baseUrl || config.baseUrl });
      process.stdout.write(paint.green(`saved key for ${preset.label} (${id}) and made it the active provider`) + '\n');
      try {
        const test = await testProvider({
          baseUrl: preset.baseUrl || config.baseUrl,
          apiKey: value.trim(),
          model: preset.model || config.model,
        });
        const detail = test.ok ? `answered in ${test.ms}ms: ${test.text}` : `${test.status || ''} ${String(test.error || '').slice(0, 90)}`;
        process.stdout.write((test.ok ? paint.green('key works — ' + detail) : paint.red('key rejected — ' + detail)) + '\n');
      } catch (err) {
        ui.warn('saved, but the test failed: ' + err.message);
      }
      return 0;
    }

    if (sub === 'remove' || sub === 'rm' || sub === 'delete') {
      const id = argv[2];
      if (!id) { ui.error('usage: stew-code key remove <provider>'); return 1; }
      writeKey(id, '');
      process.stdout.write(paint.green('removed the key for ' + id) + '\n');
      return 0;
    }

    if (sub === 'list' || sub === 'ls') { showKeys(); return 0; }

    // no subcommand: interactive picker, the whole point
    showKeys();
    if (!isInteractive()) return 0;
    const chosen = await pick({
      title: 'Which provider do you want to set a key for?',
      items: PRESETS.filter((p) => p.needsKey !== false),
      render: (p) => p.label.padEnd(30) + (keys[p.id] ? paint.muted('current ' + mask(keys[p.id])) : paint.muted('no key')),
    });
    if (!chosen) return 0;
    const value = await ask(paint.amber(`paste your ${chosen.label} key: `));
    if (!value) { ui.error('no key given'); return 1; }
    writeKey(chosen.id, value.trim());
    saveConfig({ provider: chosen.id, baseUrl: chosen.baseUrl || config.baseUrl });
    process.stdout.write(paint.green(`saved and activated ${chosen.label}`) + '\n');
    return 0;
  }

  // ---- stew-code model : switch the model in the terminal ----
  if (argv[0] === 'model') {
    const sub = argv[1];
    const activeNow = resolveProvider({ config });
    const loadModels = async () => {
      try {
        const list = await listModels({ baseUrl: activeNow.baseUrl, apiKey: activeNow.apiKey });
        return list;
      } catch (err) {
        ui.warn('could not list models from ' + activeNow.baseUrl + ': ' + err.message);
        return [];
      }
    };

    if (sub === 'set') {
      const name = argv.slice(2).join(' ').trim();
      if (!name) { ui.error('usage: stew-code model set <model-name>'); return 1; }
      saveConfig({ model: name });
      process.stdout.write(paint.green('model set to ' + name + ' (' + activeNow.id + ')') + '\n');
      return 0;
    }

    const models = await loadModels();
    process.stdout.write(paint.bold('models on ' + activeNow.id + ' (' + activeNow.baseUrl + ')') + '\n\n');
    if (!models.length) {
      process.stdout.write('  no model list returned; set one directly: stew-code model set <name>\n');
    }
    models.slice(0, 60).forEach((m) => {
      const mark = m === config.model ? paint.amber('* ') : '  ';
      process.stdout.write(mark + m + '\n');
    });
    process.stdout.write(`\ncurrent model: ${config.model}\n`);
    process.stdout.write('change it: stew-code model set <name>   or run stew-code model with no arguments to pick\n');
    if (sub || !isInteractive()) return 0;
    const chosen = await pick({ title: 'Which model should Stew Code use?', items: models });
    if (!chosen) return 0;
    saveConfig({ model: chosen });
    process.stdout.write(paint.green('model set to ' + chosen) + '\n');
    return 0;
  }

  if (argv[0] === 'init') {
    const target = path.join(process.cwd(), 'STEW.md');
    if (fs.existsSync(target) && !rawArgv.includes('--force')) {
      process.stdout.write('STEW.md already exists (use --force to overwrite)\n');
      return 0;
    }
    const name = path.basename(process.cwd());
    const body = [
      '# ' + name,
      '',
      'Instructions for Stew Code. It reads this file at the start of every task,',
      'and so does any agent that understands CLAUDE.md or AGENTS.md.',
      '',
      '## What this project is',
      '',
      '- ',
      '',
      '## Commands',
      '',
      '- install: ',
      '- test: ',
      '- build: ',
      '',
      '## Rules',
      '',
      '- Never commit secrets.',
      '- Run the tests before claiming a change works.',
      '- Keep diffs small and focused.',
      '',
    ].join('\n');
    fs.writeFileSync(target, body);
    process.stdout.write(paint.green('wrote STEW.md — edit it with your project rules') + '\n');
    return 0;
  }

  if (argv[0] === 'plans' || argv[0] === 'subscribe') {
    process.stdout.write(planReport(config) + '\n');
    const target = argv[1];
    if (target && target !== 'status') {
      const url = checkoutUrl(target, config);
      if (!url) {
        ui.warn(`no checkout link for ${target}. Set one: stew-code config set paystackProLink=<paystack-url>`);
        return 1;
      }
      process.stdout.write(`open this to pay for ${target}: ${url}\n`);
      return 0;
    }
    return 0;
  }

  if (argv[0] === 'activate') {
    const key = argv[1];
    if (!key) {
      ui.error('usage: stew-code activate <license-key>');
      return 1;
    }
    try {
      const lic = await activate(key, config);
      process.stdout.write(`plan: ${lic.plan}${lic.verified ? ' (verified)' : ' (stored locally, not server-verified)'}\n`);
      return 0;
    } catch (err) {
      ui.error(err.message);
      return 1;
    }
  }

  if (argv[0] === 'voice') {
    const seconds = Number(argv[1]) || 6;
    const caps = voiceCapabilities(config);
    if (!caps.recorder) {
      ui.error('no recorder found. Install alsa-utils (arecord), sox or ffmpeg.');
      return 1;
    }
    try {
      const out = await recordAndTranscribe({
        seconds,
        config,
        onStatus: (m) => process.stdout.write(paint.grey(m) + '\n'),
      });
      process.stdout.write(`\n${out.text}\n`);
      if (argv.includes('--run')) {
        config.approvalMode = config.approvalMode || 'auto';
        const tools = makeTools({ root: process.cwd(), verifyCommand: config.verifyCommand, sandbox: config.sandbox });
        const agent = new Agent({ config, tools, ui, approve: approveFactory(config, ui), root: process.cwd() });
        const result = await agent.run(out.text);
        process.stdout.write('\n' + (result.text || '') + '\n');
      }
      return 0;
    } catch (err) {
      ui.error(err.message);
      return 1;
    }
  }

  if (argv[0] === 'plan' || argv[0] === 'status') {
    const active = resolveProvider({ config });
    const lic = currentPlan();
    const caps = voiceCapabilities(config);
    process.stdout.write(`provider : ${active.label} (${active.id})\nmodel    : ${active.model}\nkey      : ${active.needsKey === false ? 'not needed' : active.apiKey ? maskKey(active.apiKey) : 'missing'}\n`);
    process.stdout.write(`plan     : ${lic.plan}\napproval : ${config.approvalMode}\nsandbox  : ${config.sandbox}\n`);
    process.stdout.write(`voice    : recorder=${caps.recorder || 'none'} stt=${caps.backends.join(',') || 'none'}\n`);
    return 0;
  }

  if (argv[0] === 'snapshots') {
    const snaps = listSnapshots(process.cwd());
    if (!snaps.length) {
      process.stdout.write('no snapshots yet\n');
      return 0;
    }
    for (const snap of snaps) process.stdout.write(snap.id + '  ' + snap.files + ' file(s)\n');
    return 0;
  }

  if (argv[0] === 'undo') {
    const snaps = listSnapshots(process.cwd());
    const id = argv[1] || snaps[0]?.id;
    if (!id) {
      ui.error('no snapshot to restore');
      return 1;
    }
    try {
      const restored = restoreSnapshot(process.cwd(), id);
      process.stdout.write('restored ' + restored.length + ' file(s) from ' + id + '\n');
      for (const f of restored) process.stdout.write('  ' + f + '\n');
      return 0;
    } catch (err) {
      ui.error(err.message);
      return 1;
    }
  }

  if (argv[0] === 'review') {
    const diff = await getDiff(process.cwd());
    if (diff.empty) {
      process.stdout.write('no changes to review\n');
      return 0;
    }
    process.stdout.write(paint.grey(diff.stat || 'diff ready') + '\n');
    try {
      const review = await reviewDiff({ config, task: argv.slice(1).join(' ') || 'review the working changes', diff: diff.diff, stat: diff.stat });
      process.stdout.write(formatReview(review) + '\n');
      return review.verdict === 'fix' ? 4 : 0;
    } catch (err) {
      ui.error(err.message);
      return 1;
    }
  }

  if (argv[0] === 'memory') {
    const action = argv[1] || 'list';
    if (action === 'list') {
      const entries = loadMemory(process.cwd());
      if (!entries.length) process.stdout.write('brain is empty; it fills as Stew Code works\n');
      else for (const e of entries.slice(-25)) process.stdout.write('- ' + e.text + (e.tags?.length ? paint.grey('  (' + e.tags.join(', ') + ')') : '') + '\n');
      return 0;
    }
    if (action === 'add') {
      const entry = addMemory(argv.slice(2).join(' '), { root: process.cwd() });
      process.stdout.write(entry ? 'remembered\n' : 'nothing to remember\n');
      return entry ? 0 : 1;
    }
    if (action === 'search') {
      const hits = searchMemory(argv.slice(2).join(' '), { root: process.cwd(), limit: 10 });
      if (!hits.length) process.stdout.write('nothing remembered about that\n');
      else for (const e of hits) process.stdout.write('- ' + e.text + '\n');
      return 0;
    }
    if (action === 'forget') {
      const removed = forgetMemory(argv[2] || '', { root: process.cwd() });
      process.stdout.write(removed ? 'forgotten\n' : 'no such memory id\n');
      return removed ? 0 : 1;
    }
    process.stdout.write('usage: stew-code memory [list|add <text>|search <query>|forget <id>]\n');
    return 1;
  }

  if (argv[0] === 'about') {
    process.stdout.write(paint.bold('Stew Code') + ' ' + config.version + '\n');
    process.stdout.write('built by MUTYINT\n');
    process.stdout.write(paint.muted('terminal coding agent · npm stew-code · github emmanuelerogian723-alt/stew-code') + '\n');
    return 0;
  }

  if (argv[0] === 'shots') {
    const shots = listShots(process.cwd());
    if (!shots.length) process.stdout.write('no screenshots yet\n');
    else for (const shot of shots) process.stdout.write(shot.path + ' (' + Math.round(shot.bytes / 1024) + ' KB)\n');
    return 0;
  }

  if (argv[0] === 'skills') {
    const action = argv[1] || 'list';
    if (action === 'remove') {
      const ok = removeSkill(process.cwd(), argv[2] || '');
      process.stdout.write(ok ? 'removed\n' : 'no such skill\n');
      return ok ? 0 : 1;
    }
    const list = listSkills(process.cwd());
    if (!list.length) process.stdout.write('no learned skills yet; Stew writes them with create_skill\n');
    else for (const skill of list) process.stdout.write(skill.name + paint.grey('  ' + skill.description) + '\n');
    return 0;
  }

  if (argv[0] === 'job') {
    const action = argv[1] || 'list';
    const rest = argv.slice(2).filter((a) => !a.startsWith('--'));
    if (action === 'start') {
      const jobTask = rest.join(' ').trim();
      if (!jobTask) {
        ui.error('usage: stew-code job start "task"');
        return 1;
      }
      const meta = startJob({ root: process.cwd(), task: jobTask });
      process.stdout.write('started ' + meta.id + ' (pid ' + meta.pid + ')\n');
      process.stdout.write(paint.muted('log: ' + meta.log) + '\n');
      process.stdout.write(paint.muted('follow: stew-code job tail ' + meta.id) + '\n');
      return 0;
    }
    if (action === 'list') {
      const jobs = listJobs(process.cwd());
      if (!jobs.length) process.stdout.write('no background jobs\n');
      else for (const job of jobs) {
        process.stdout.write(job.id + '  ' + paint.amber(job.status) + '  ' + job.label.slice(0, 60) + '\n');
      }
      return 0;
    }
    if (action === 'tail') {
      const id = rest[0] || listJobs(process.cwd())[0]?.id;
      if (!id) {
        ui.error('no job');
        return 1;
      }
      process.stdout.write(tailJob(process.cwd(), id, 40) + '\n');
      return 0;
    }
    if (action === 'result') {
      const id = rest[0] || listJobs(process.cwd())[0]?.id;
      if (!id) {
        ui.error('no job');
        return 1;
      }
      process.stdout.write(JSON.stringify(jobResult(process.cwd(), id), null, 2) + '\n');
      return 0;
    }
    if (action === 'kill') {
      const id = rest[0] || listJobs(process.cwd())[0]?.id;
      if (!id) {
        ui.error('no job');
        return 1;
      }
      process.stdout.write(killJob(process.cwd(), id) ? 'stopped ' + id + '\n' : 'could not stop ' + id + '\n');
      return 0;
    }
    process.stdout.write('usage: stew-code job [start <task>|list|tail <id>|result <id>|kill <id>]\n');
    return 1;
  }

  if (argv[0] === 'swarm') {
    const rest = argv.slice(1);
    const workersArg = rest.find((a) => a.startsWith('--workers='));
    const concArg = rest.find((a) => a.startsWith('--concurrency='));
    const swarmTask = rest.filter((a) => !a.startsWith('--')).join(' ').trim();
    if (!swarmTask) {
      ui.error('usage: stew-code swarm [--workers=8] [--concurrency=4] "task"');
      return 1;
    }
    if (!config.apiKey) {
      ui.error('no key. run: stew-code setup');
      return 2;
    }
    const swarmTools = makeTools({
      root: process.cwd(),
      maxOutputChars: config.maxOutputChars,
      verifyCommand: config.verifyCommand,
      sandbox: config.sandbox,
    });
    Object.assign(swarmTools, makeWebTools({ root: process.cwd(), config, maxOutputChars: config.maxOutputChars }));
    Object.assign(swarmTools, await loadSkills(process.cwd()));
    process.stdout.write(banner(config));
    const out = await runSwarm({
      config,
      tools: swarmTools,
      root: process.cwd(),
      task: swarmTask,
      workers: workersArg ? Number(workersArg.split('=')[1]) : 8,
      concurrency: concArg ? Number(concArg.split('=')[1]) : 4,
      ui,
      approve: approveFactory(config, ui),
      silentUi: ui,
    });
    process.stdout.write('\n' + out.summary + '\n');
    ui.status({ cost: out.cost, steps: out.workers, files: out.files.length });
    return 0;
  }

  if (argv[0] === 'preview') {
    const { startPreview, previewSummary } = await import('../src/preview.js');
    const { screenshot } = await import('../src/shot.js');
    const portArg = argv[1] && !String(argv[1]).startsWith('-') ? Number(argv[1]) : null;
    const info = await startPreview({ root: process.cwd(), port: portArg });
    if (!info.ok) {
      ui.error(previewSummary(info));
      return 1;
    }
    process.stdout.write(paint.amber('preview live ') + paint.cream(info.url) + '\n');
    process.stdout.write(paint.muted('  ' + previewSummary(info)) + '\n');
    try {
      const s = await screenshot(info.url, { root: process.cwd() });
      process.stdout.write(paint.muted('  screenshot: ' + s.file) + '\n');
    } catch (err) {
      process.stdout.write(paint.muted('  screenshot skipped: ' + err.message) + '\n');
    }
    process.stdout.write(paint.muted('  open the link in your browser · Ctrl+C to stop') + '\n');
    await new Promise(() => {});
    return 0;
  }

  if (argv[0] === 'models') {
    try {
      const res = await fetch(config.baseUrl + '/models', { headers: { authorization: 'Bearer ' + config.apiKey } });
      const body = await res.json();
      const ids = (body.data || []).map((m) => m.id);
      process.stdout.write(paint.bold('models at ' + config.baseUrl) + '\n');
      for (const id of ids) {
        const mark = id === config.model ? paint.amber(' ← selected') : '';
        process.stdout.write('  ' + id + mark + '\n');
      }
      const { modelsFor } = await import('../src/router.js');
      const pick = modelsFor(config);
      process.stdout.write('\nrouter: cheap ' + pick.cheap + ' · strong ' + pick.strong + '\n');
    } catch (err) {
      ui.error('could not list models: ' + err.message);
      return 1;
    }
    return 0;
  }

  if (argv[0] === 'checkpoints') {
    const list = listSnapshots(process.cwd());
    if (!list.length) process.stdout.write('no checkpoints yet\n');
    else for (const snap of list) process.stdout.write(snap.id + '  ' + snap.files.length + ' file(s)\n');
    return 0;
  }

  if (argv[0] === 'tasks') {
    const { TaskStore } = await import('../src/state.js');
    const list = TaskStore.list(process.cwd());
    if (!list.length) process.stdout.write('no tasks recorded yet\n');
    else {
      for (const task of list.slice(0, 12)) {
        process.stdout.write(task.id + '  ' + paint.amber(task.state) + '  ' + String(task.task || '').slice(0, 60) + '\n');
      }
    }
    return 0;
  }

  if (argv[0] === 'switch' || argv[0] === 'provider') {
    return runSetup({ argv: argv.slice(1), config, ui, saveConfig });
  }

  if (argv[0] === 'model') {
    const wanted = argv.slice(1).join(' ').trim();
    if (!wanted) return runSetup({ argv: [], config, ui, saveConfig });
    saveConfig({ model: wanted });
    process.stdout.write('model set to ' + wanted + '\n');
    return 0;
  }

  if (argv[0] === 'webcheck' || argv[0] === 'web-check') {
    const { diagnoseSearch } = await import('../src/web.js');
    const rows = await diagnoseSearch(argv.slice(1).join(' ') || 'stew code terminal agent');
    for (const row of rows) {
      process.stdout.write((row.ok ? paint.green('ok  ') : paint.red('fail')) + ' ' + row.engine.padEnd(11) + row.detail + paint.grey('  ' + row.ms + 'ms') + '\n');
    }
    process.stdout.write(paint.grey('\nset BRAVE_API_KEY or TAVILY_API_KEY for a reliable engine') + '\n');
    return rows.some((r) => r.ok) ? 0 : 1;
  }

  if (argv[0] === 'research' || argv[0] === 'browse') {
    const query = argv.slice(1).join(' ').trim();
    if (!query) {
      ui.error('usage: stew-code research "what you want to know"');
      return 1;
    }
    const web = await import('../src/web.js');
    const run = web.browse || web.browseWeb || web.research;
    if (typeof run !== 'function') {
      ui.error('browse is not available in this build');
      return 1;
    }
    try {
      const out = await run(query, { limit: 3 });
      process.stdout.write(paint.amber('engine: ' + (out.engine || 'search')) + '\n\n');
      for (const page of out.pages || out.results || []) {
        process.stdout.write(paint.bold(page.title || page.url) + '\n' + paint.muted(page.url || '') + '\n');
        process.stdout.write(((page.error ? 'could not read: ' + page.error : page.text || page.snippet || '')).slice(0, 900) + '\n\n');
      }
      return 0;
    } catch (err) {
      ui.error(err.message);
      return 1;
    }
  }

  if (argv[0] === 'setup') {
    return runSetup({ argv: argv.slice(1), config, ui, saveConfig });
  }

  if (argv[0] === 'update') {
    const info = await checkForUpdate(config.version || '0.0.0', { force: true });
    process.stdout.write('installed: ' + (config.version || 'unknown') + '\nlatest: ' + info.latest + '\n');
    if (!info.newer) {
      process.stdout.write('already up to date\n');
      return 0;
    }
    process.stdout.write('installing ' + info.latest + '…\n');
    const ok = await selfUpdate();
    process.stdout.write(ok ? 'updated to ' + info.latest + '\n' : 'update failed; run: npm i -g stew-code@latest\n');
    return ok ? 0 : 1;
  }

  if (argv[0] === 'ship') {
    const rest = argv.slice(1);
    const createIdx = rest.indexOf('--create');
    const create = createIdx >= 0 ? rest[createIdx + 1] || true : false;
    const host = rest.includes('--gitlab') ? 'gitlab' : 'github';
    const task = rest.filter((a) => !a.startsWith('--') && a !== create).join(' ') || 'ship';
    ui.info('shipping ' + process.cwd());
    const report = await ship(process.cwd(), { task, create, host });
    if (report.ok) {
      process.stdout.write('pushed to ' + report.remote + ' (' + report.branch + ')' + (report.created ? '\ncreated: ' + report.created : '') + '\n');
      return 0;
    }
    ui.error(report.step + ': ' + report.reason);
    return 1;
  }

  let task = argv[0] === 'run' ? argv.slice(1).join(' ') : argv.join(' ');

  if (resumeId || continueMode) {
    const { TaskStore } = await import('../src/state.js');
    let record = null;
    try {
      record = resumeId ? TaskStore.load(process.cwd(), resumeId).record : TaskStore.latest(process.cwd());
    } catch (err) {
      ui.error(err.message);
      return 1;
    }
    if (!record) {
      ui.error('no recorded task to resume');
      return 1;
    }
    task = record.task || '';
    process.stdout.write(paint.muted('resuming ' + record.id + ' from ' + record.state) + '\n');
  }
  // A provider that needs no key (Stew Free, Ollama, LM Studio, vLLM) must not
  // be blocked by a missing key.
  const startProvider = resolveProvider({ config });
  if (!startProvider.apiKey && startProvider.needsKey) {
    if (process.stdin.isTTY && !jsonMode) return runSetup({ argv: [], config, ui, saveConfig });
    ui.error(`no key for ${startProvider.label}. run: stew-code provider set ${startProvider.id} <key>`);
    return 2;
  }

  const willChat = !task.trim() && (process.stdin.isTTY || process.env.STEW_FORCE_SESSION === '1');
  if (!jsonMode && !willChat) process.stdout.write(banner(config));

  let rl = null;
  const approve = async (name, args) => {
    if (config.autoApprove) return true;
    if (!process.stdin.isTTY) {
      ui.error(`${name} needs approval but stdin is not interactive; rerun with STEW_AUTO_APPROVE=true`);
      return false;
    }
    rl = rl || readline.createInterface({ input: process.stdin, output: process.stdout });
    const detail = args.command || args.path || JSON.stringify(args).slice(0, 80);
    const answer = await rl.question(`${paint.yellow('approve')} ${name} ${paint.grey(detail)}  ${paint.cream('[y] yes  [a] always  [Enter] no')} `);
    const pick = answer.trim().toLowerCase();
    if (pick === 'a' || pick === 'always') {
      config.autoApprove = true;
      saveConfig({ autoApprove: true });
      process.stdout.write(paint.green('auto-approve on: writes and shell will not ask again') + '\n');
      return true;
    }
    return /^y(es)?$/.test(pick);
  };

  const tools = makeTools({
    root: process.cwd(),
    maxOutputChars: config.maxOutputChars,
    verifyCommand: config.verifyCommand,
    sandbox: config.sandbox,
  });
  Object.assign(tools, makeWebTools({ root: process.cwd(), config, maxOutputChars: config.maxOutputChars }));
  Object.assign(tools, await loadSkills(process.cwd()));

  if (!jsonMode && argv[0] !== 'update') {
    const info = await checkForUpdate(config.version || '0.0.0');
    if (info.newer) {
      if (config.autoUpdate) {
        process.stdout.write(paint.grey('updating to ' + info.latest + '…') + '\n');
        await selfUpdate();
      } else {
        process.stdout.write(paint.yellow('update') + ' ' + info.latest + ' available ' + paint.grey('(stew-code update)') + '\n');
      }
    }
  }

  // MCP servers can be unreachable. That must never take the session down.
  let mcpTools = {};
  let report = [];
  try {
    const mcp = await makeMcpTools(process.cwd(), {
      onError: (err) => ui.warn('mcp: ' + err.message),
    });
    mcpTools = mcp.tools || {};
    report = mcp.report || [];
  } catch (err) {
    ui.warn('mcp unavailable: ' + err.message + ' (continuing without it)');
  }
  Object.assign(tools, mcpTools);
  const mcpSummary = report.length
    ? report.map((r) => r.server + ' (' + (r.ok ? r.tools + ' tools' : 'offline') + ')').join(', ')
    : '';
  if (mcpSummary && !jsonMode) process.stdout.write(paint.grey('mcp') + ' ' + mcpSummary + '\n');
  if (!task.trim()) {
    if (!process.stdin.isTTY && process.env.STEW_FORCE_SESSION !== '1') {
      process.stdout.write(HELP);
      return 1;
    }
    return chat({ config, tools, ui, approve: approveFactory(config, ui), mcpSummary, saveConfig });
  }

  const agent = new Agent({ config, tools, ui: jsonMode ? null : ui, approve, root: process.cwd(), mcpSummary });
  if (planMode && !jsonMode) {
    process.stdout.write(paint.grey('planning') + '\n');
    try {
      const plan = await agent.plan(task);
      process.stdout.write('\n' + plan + '\n\n');
    } catch (err) {
      ui.error('planning failed: ' + err.message);
    }
  }


  try {
    const result = await agent.run(task);
    if (jsonMode) {
      process.stdout.write(
        JSON.stringify(
          {
            ok: result.ok,
            text: result.text,
            cost: result.cost,
            steps: result.steps,
            filesChanged: result.filesChanged,
            verification: result.verification,
            snapshot: result.snapshot,
      commit: result.commit,
      redactions: result.redactions,
            checkpoint: result.checkpoint,
          },
          null,
          2,
        ) + '\n',
      );
      if (rl) rl.close();
      return result.verification && String(result.verification).includes('FAIL') ? 4 : 0;
    }
    ui.newline();
    ui.status({ cost: result.cost, steps: result.steps, files: result.filesChanged.length });
    if (result.verification) process.stdout.write(`${paint.grey(result.verification.split('\n')[0])}\n`);
    if (result.review && result.review.verdict !== 'skip') process.stdout.write(`${paint.grey(formatReview(result.review).split('\n')[0])}\n`);
    process.stdout.write(`${paint.grey('checkpoint')} ${result.checkpoint}\n`);
    if (rl) rl.close();
    return 0;
  } catch (err) {
    if (rl) rl.close();
    if (err instanceof BudgetExceeded) {
      ui.error(err.message);
      process.stdout.write(`${paint.grey('raise the cap with STEW_BUDGET=1.00 or stew-code config set budgetUsd=1')}\n`);
      return 3;
    }
    ui.error(err.message);
    if (err.status) process.stdout.write(`${paint.grey(String(err.body || '').slice(0, 400))}\n`);
    return 1;
  }
}


const DOLLAR = "$";

function approveFactory(config, ui) {
  return async (name, args) => {
    if (config.autoApprove) return true;
    if (!process.stdin.isTTY) {
      ui.error(name + ' needs approval but stdin is not interactive; rerun with STEW_AUTO_APPROVE=true');
      return false;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const detail = args.command || args.path || JSON.stringify(args).slice(0, 80);
    const answer = await rl.question(
      paint.yellow('approve') + ' ' + name + ' ' + paint.grey(detail) + '  ' + paint.cream('[y] yes  [a] always  [Enter] no') + ' ',
    );
    rl.close();
    const pick = answer.trim().toLowerCase();
    if (pick === 'a' || pick === 'always') {
      config.autoApprove = true;
      saveConfig({ autoApprove: true });
      process.stdout.write(paint.green('auto-approve on: writes and shell will not ask again') + '\n');
      return true;
    }
    return /^y(es)?$/.test(pick);
  };
}

const SESSION_HELP = [
  '/mode [auto|manual|safe]  switch how much it asks before acting',
  '/preview      start the app and show a picture of it',
  '/plan <task>  show a plan first',
  '/cost         spend so far this session',
  '/snapshots    list restore points',
  '/undo         restore the latest snapshot',
  '/diff         git diff --stat',
  '/help         this list',
  '/exit         leave',
].join('\n');

async function session(config, ui, tools, approve, mcpSummary) {
  process.stdout.write(banner(config));
  if (mcpSummary) process.stdout.write(paint.grey('mcp') + ' ' + mcpSummary + '\n');
  process.stdout.write(paint.grey('type /help for commands, /exit to leave') + '\n\n');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let spent = 0;

  const makeAgent = () => new Agent({ config, tools, ui, approve, root: process.cwd(), mcpSummary });

  for (;;) {
    const line = await rl.question(paint.grey('stew> '));
    const input = line.trim();
    if (!input) continue;
    if (input === '/exit' || input === '/quit') break;
    if (input === '/help') {
      process.stdout.write(SESSION_HELP + '\n');
      continue;
    }
    if (input.startsWith('/mode')) {
      const want = input.split(/\s+/)[1];
      if (!want) {
        process.stdout.write('mode: ' + describeMode(config.approvalMode) + '\n');
      } else {
        config.approvalMode = normaliseMode(want);
        process.stdout.write('mode: ' + describeMode(config.approvalMode) + '\n');
      }
      continue;
    }
    if (input === '/preview') {
      try {
        const info = await autopreview.ensure({ root: process.cwd(), force: true });
        if (!info || !info.url) process.stdout.write('nothing to preview here\n');
        else {
          process.stdout.write('preview: ' + info.url + '\n');
          if (info.shot && !showImage(info.shot)) process.stdout.write('screenshot: ' + info.shot + '\n');
        }
      } catch (e) {
        ui.error(e.message);
      }
      continue;
    }
    if (input === '/cost') {
      process.stdout.write('session spend: ' + DOLLAR + spent.toFixed(4) + ' of ' + DOLLAR + config.budgetUsd.toFixed(2) + '\n');
      continue;
    }
    if (input === '/snapshots') {
      const list = listSnapshots(process.cwd());
      if (!list.length) process.stdout.write('no snapshots yet\n');
      else for (const snap of list) process.stdout.write(snap.id + '  ' + snap.files.length + ' file(s)\n');
      continue;
    }
    if (input === '/undo') {
      const list = listSnapshots(process.cwd());
      if (!list.length) {
        process.stdout.write('nothing to undo\n');
        continue;
      }
      const restored = restoreSnapshot(process.cwd(), list[0].id);
      process.stdout.write('restored ' + restored.length + ' file(s)\n');
      continue;
    }
    if (input === '/diff') {
      const res = await tools.run_bash.run({ command: 'git diff --stat' });
      process.stdout.write(String(res).slice(0, 2000) + '\n');
      continue;
    }
    if (input.startsWith('/plan ')) {
      const agent = makeAgent();
      process.stdout.write((await agent.plan(input.slice(6))) + '\n');
      spent += agent.cost;
      continue;
    }
    try {
      const agent = makeAgent();
      const result = await agent.run(input);
      spent += result.cost;
      ui.newline();
      process.stdout.write(
        paint.grey('· ' + result.steps + ' steps · ' + DOLLAR + result.cost.toFixed(4) + ' · ' + result.filesChanged.length + ' file(s)') + '\n',
      );
      if (autopreview.active()) {
        const shot = await autopreview.capture(process.cwd());
        if (shot) {
          if (!showImage(shot)) process.stdout.write(paint.grey('screenshot: ' + shot + ' · ' + openHint(shot)) + '\n');
        }
      }
    } catch (err) {
      ui.error(err.message);
    }
  }
  rl.close();
  return 0;
}

main().then((code) => process.exit(code)).catch((err) => {
  process.stderr.write(`fatal: ${err.stack || err.message}\n`);
  process.exit(1);
});
