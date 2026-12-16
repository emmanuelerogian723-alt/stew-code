import fs from 'node:fs';
import path from 'node:path';
import { streamChat, mergeToolCalls, ProviderError } from './provider.js';
import { toolSchemas } from './tools.js';
import { costUsd } from './config.js';
import { systemPrompt } from './prompt.js';
import { redactSecrets } from './redact.js';
import { autoCommit } from './git.js';
import { buildMemoryContext, recordLesson } from './memory.js';
import { getDiff, reviewDiff, formatReview } from './review.js';
import { createSkill } from './skills.js';
import { Budget, estimateTokens } from './budget.js';
import { TaskStore } from './state.js';
import { decide as approvalDecide, levelFor } from './approval.js';
import { chooseModel } from './router.js';
import { priceFor } from './config.js';
import { screenshot, listShots } from './shot.js';
import { buildRepoMap } from './repomap.js';
import { Snapshot } from './snapshot.js';

const MAX_TOOL_RESULT = 12000;

export function parseArgs(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return null;
  }
}

export class BudgetExceeded extends Error {
  constructor(spent, budget) {
    super(`budget reached: spent $${spent.toFixed(4)} of $${budget.toFixed(2)}`);
    this.name = 'BudgetExceeded';
  }
}

const silentUi = {
  streamText() {},
  toolStart() {},
  toolEnd() {},
  status() {},
  info() {},
  warn() {},
  error() {},
  newline() {},
  stopSpinner() {},
};

export class Agent {
  constructor({ config, tools, ui, approve, root = process.cwd(), depth = 0, mcpSummary = '', repoMap = null }) {
    this.config = config;
    this.tools = { ...tools };
    this.ui = { ...silentUi, ...(ui || {}) };
    this.approve = approve || (async () => false);
    this.root = root;
    this.depth = depth;
    this.mcpSummary = mcpSummary;
    this.repoMap = repoMap;
    this.cost = 0;
    this.steps = 0;
    this.messages = [];
    this.filesChanged = new Set();
    this.redactions = 0;
    this.usedTools = [];
    this.approvalMode = this.config.approvalMode || (this.config.autoApprove ? 'trusted' : 'ask');
    this.task = null;
    this.budget = null;
    this.currentTask = '';
    this.snapshot = null;
    this.registerDelegate();
    this.registerExtras();
  }

  registerDelegate() {
    if (this.tools.delegate || this.depth >= 1) return;
    this.tools.delegate = {
      risky: false,
      description:
        'Hand a self-contained subtask to a fresh worker with its own context and a slice of the budget. Use for research, one isolated module, or hunting a failing test. Returns the worker summary.',
      parameters: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'A complete, standalone instruction for the worker' },
        },
        required: ['task'],
      },
      run: async ({ task }) => {
        const remaining = Math.max(0.01, this.config.budgetUsd - this.cost);
        const subConfig = {
          ...this.config,
          budgetUsd: Math.max(0.01, remaining * 0.5),
          maxSteps: Math.min(12, this.config.maxSteps),
        };
        const sub = new Agent({
          config: subConfig,
          tools: this.tools,
          ui: silentUi,
          approve: this.approve,
          root: this.root,
          depth: this.depth + 1,
          repoMap: this.repoMap,
        });
        const result = await sub.run(task, { verify: false });
        this.cost += sub.cost;
        return `worker finished in ${result.steps} steps ($${sub.cost.toFixed(4)}):\n${result.text || '(no summary)'}\nfiles touched: ${result.filesChanged.join(', ') || 'none'}`;
      },
    };
  }

  registerExtras() {
    if (this.depth > 0) return;

    if (!this.tools.swarm) {
      this.tools.swarm = {
        risky: false,
        description:
          'Fan a heavy task out to many parallel workers that share this workspace. Use for big multi-area jobs: many files, many pages, wide research. Split by area, never by step.',
        parameters: {
          type: 'object',
          properties: {
            task: { type: 'string', description: 'The whole job, described clearly' },
            workers: { type: 'integer', description: 'How many workers, default 8, max 1000' },
            concurrency: { type: 'integer', description: 'How many run at once, default 4' },
          },
          required: ['task'],
        },
        run: async ({ task, workers, concurrency }) => {
          const { runSwarm } = await import('./swarm.js');
          const out = await runSwarm({
            config: this.config,
            tools: this.tools,
            root: this.root,
            task,
            workers: workers || 8,
            concurrency: concurrency || 4,
            ui: this.ui,
            approve: this.approve,
            silentUi: { streamText() {}, toolStart() {}, toolEnd() {}, status() {}, info() {}, warn() {}, error() {}, newline() {}, flushText() {}, stopSpinner() {} },
          });
          this.cost += out.cost;
          for (const f of out.files) this.filesChanged.add(f);
          return 'swarm finished: ' + out.workers + ' worker(s), cost ' + out.cost.toFixed(4) + String.fromCharCode(10) + out.summary;
        },
      };
    }

    if (!this.tools.create_skill) {
      this.tools.preview = {
      name: 'preview',
      description: 'Start a live preview of the site or app in this workspace and capture a screenshot of it.',
      parameters: { type: 'object', properties: { port: { type: 'number', description: 'optional port' } } },
      run: async (args) => {
        const { startPreview, previewSummary } = await import('./preview.js');
        const { screenshot } = await import('./shot.js');
        const info = await startPreview({ root: this.root, port: args && args.port });
        if (!info.ok) return 'preview failed: ' + previewSummary(info);
        this.previewInfo = info;
        let shot = '';
        try {
          const s = await screenshot(info.url, { root: this.root });
          shot = ' · screenshot: ' + s.file;
        } catch (err) {
          shot = ' · screenshot failed: ' + err.message;
        }
        return previewSummary(info) + shot;
      },
    };

    this.tools.create_skill = {
        risky: true,
        description:
          'Write yourself a new permanent capability. The code becomes a tool available now and in every future run in this project. Use when a problem needs logic you do not have.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'snake_case name, e.g. csv_to_json' },
            description: { type: 'string' },
            code: { type: 'string', description: 'JavaScript function body returning a string, a full ES module with export default { run(args) }, or a Python or bash script' },
            language: { type: 'string', description: 'optional: js, python or bash. It is detected from the code when omitted' },
          },
          required: ['name', 'description', 'code'],
        },
        run: async ({ name, description, code, language }) => {
          const created = await createSkill({ root: this.root, name, description, code, language });
          this.tools[created.name] = {
            risky: true,
            description: '[learned skill] ' + description,
            parameters: created.skill.parameters || { type: 'object', properties: {}, required: [] },
            run: created.skill.run,
          };
          return 'learned new capability: ' + created.name + ' (' + (created.kind || 'js') + ', saved to ' + created.file + '). Call it now; it is a permanent tool in this project.';
        },
      };
    }

    if (!this.tools.screenshot) {
      this.tools.screenshot = {
        risky: false,
        description:
          'Take a screenshot of a website or a local .html file and save it as a PNG in the workspace. Use to show the user what you built or what a site looks like.',
        parameters: {
          type: 'object',
          properties: {
            target: { type: 'string', description: 'https URL or path to an .html file' },
            out: { type: 'string', description: 'Optional output path' },
            width: { type: 'integer' },
            height: { type: 'integer' },
          },
          required: ['target'],
        },
        run: async ({ target, out, width, height }) => {
          const shot = await screenshot(target, { root: this.root, out, width, height });
          return 'screenshot saved: ' + shot.file + ' (' + Math.round(shot.bytes / 1024) + ' KB, ' + shot.engine + ')';
        },
      };
    }

    if (!this.tools.list_shots) {
      this.tools.list_shots = {
        risky: false,
        description: 'List screenshots taken in this workspace.',
        parameters: { type: 'object', properties: {}, required: [] },
        run: async () => {
          const shots = listShots(this.root);
          return shots.length ? shots.map((s) => s.path + ' (' + Math.round(s.bytes / 1024) + ' KB)').join(String.fromCharCode(10)) : 'no screenshots yet';
        },
      };
    }
  }

  ensureRepoMap() {
    if (this.repoMap === null) {
      try {
        this.repoMap = buildRepoMap(this.root).text;
      } catch {
        this.repoMap = '';
      }
    }
    return this.repoMap;
  }

  // Claude Code reads CLAUDE.md; Stew Code reads the same names so a repo that
  // already has instructions keeps them.
  projectRules() {
    if (this._rules !== undefined) return this._rules;
    const names = ['STEW.md', 'CLAUDE.md', 'AGENTS.md', '.stewcode/instructions.md'];
    const chunks = [];
    for (const name of names) {
      try {
        const file = path.join(this.root, name);
        if (fs.existsSync(file)) {
          const text = fs.readFileSync(file, 'utf8').trim();
          if (text) chunks.push('# ' + name + '\n' + text.slice(0, 8000));
        }
      } catch {}
    }
    this._rules = chunks.join('\n\n');
    return this._rules;
  }

  systemMessage(task = '') {
    let memory = '';
    try {
      memory = buildMemoryContext(task, { root: this.root, limit: 6 });
    } catch {
      memory = '';
    }
    return {
      role: 'system',
      content: systemPrompt({
        root: this.root,
        verifyCommand: this.config.verifyCommand,
        repoMap: this.ensureRepoMap(),
        mcpSummary: this.mcpSummary,
        memory,
        projectRules: this.projectRules(),
        extra: this.config.appendSystemPrompt || '',
      }),
    };
  }

  async callModel(messages) {
    const picked = chooseModel({ config: this.config, task: this.currentTask, phase: this.phase || 'implement' });
    this.lastModelChoice = picked;
    const chain = [picked.model, ...(this.config.fallbackModels || [])].filter(Boolean);
    let lastErr = null;
    for (let attempt = 0; attempt < chain.length; attempt++) {
      try {
        return await this.callModelOnce(messages, chain[attempt], attempt > 0);
      } catch (err) {
        lastErr = err;
        if (attempt < chain.length - 1) {
          this.ui.warn('model ' + chain[attempt] + ' failed (' + err.message + '), falling back to ' + chain[attempt + 1]);
        }
      }
    }
    throw lastErr || new Error('no model available');
  }

  async callModelOnce(messages, model, isFallback) {
    const text = [];
    let reservation = null;
    if (this.budget) {
      const promptTokens = messages.reduce((sum, m) => sum + estimateTokens(typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')), 0);
      const estimate = this.budget.estimateCost({ promptTokens, maxOutputTokens: 2000, prices: priceFor(model) });
      reservation = this.budget.reserve(estimate, { label: model });
      if (!reservation) {
        throw new BudgetExceeded(this.budget.spent, this.budget.limit);
      }
    }
    const toolState = {};
    let usage = null;
    for await (const ev of streamChat({
      baseUrl: this.config.baseUrl,
      apiKey: this.config.apiKey,
      model,
      messages,
      tools: toolSchemas(this.tools),
    })) {
      if (ev.type === 'text') {
        text.push(ev.text);
        this.ui.streamText(ev.text);
      }
      if (ev.type === 'tool_delta') mergeToolCalls(toolState, ev.deltas);
      if (ev.type === 'usage') usage = ev.usage;
    }
    const actual = usage ? costUsd(model, usage) : 0;
    if (usage) this.cost += actual;
    if (reservation && this.budget) {
      this.budget.reconcile(reservation, actual);
      const warn = this.budget.warning();
      if (warn) this.ui.warn('budget: ' + warn);
    }
    if (isFallback) this.ui.warn('served by fallback model ' + model);
    const calls = Object.values(toolState)
      .filter((c) => c.name)
      .map((c, i) => ({
        id: c.id || `call_${i}`,
        type: 'function',
        function: { name: c.name, arguments: c.arguments || '{}' },
      }));
    return { content: text.join(''), toolCalls: calls, usage };
  }

  async executeCall(call) {
    const allow = this.config.allowedTools;
    const deny = this.config.disallowedTools;
    if (Array.isArray(deny) && deny.length && deny.includes(call.name)) {
      return { name: call.name, result: `tool ${call.name} is disabled by --disallowedTools`, ok: false };
    }
    if (Array.isArray(allow) && allow.length && !allow.includes(call.name)) {
      return { name: call.name, result: `tool ${call.name} is not in --allowedTools`, ok: false };
    }
    const name = call.function.name;
    const tool = this.tools[name];
    if (!tool) return `unknown tool: ${name}`;
    const args = parseArgs(call.function.arguments);
    if (args === null) return `tool ${name} received invalid JSON arguments`;
    const level = levelFor(name);
    const verdict = approvalDecide({ tool: name, mode: this.approvalMode });
    if (verdict === 'deny') {
      return 'tool ' + name + ' refused: ' + level + ' is not allowed in ' + this.approvalMode + ' mode';
    }
    if (verdict === 'ask') {
      const allowed = await this.approve(name, args);
      if (!allowed) return 'tool ' + name + ' was denied by the user; choose another approach';
    }
    try {
      if (args.path && (name === 'write_file' || name === 'edit_file')) {
        if (!this.snapshot) this.snapshot = new Snapshot(this.root, 'task');
        try {
          this.snapshot.add(args.path);
        } catch {
          /* snapshot is best effort, never block the edit */
        }
      }
      this.usedTools.push(name);
      const raw = await tool.run(args);
      const scrubbed = redactSecrets(typeof raw === 'string' ? raw : JSON.stringify(raw));
      if (scrubbed.count) {
        this.redactions += scrubbed.count;
        this.ui.warn('redacted ' + scrubbed.count + ' secret(s) from ' + name + ' output');
      }
      const note = scrubbed.count
        ? '[stew-code] ' + scrubbed.count + ' secret(s) were redacted from this output. The real values are not available to you, so do not try to read them again; tell the user they are withheld.\n'
        : '';
      const result = note + scrubbed.text;
      if (args.path && (name === 'write_file' || name === 'edit_file')) this.filesChanged.add(args.path);
      return typeof result === 'string' ? result.slice(0, MAX_TOOL_RESULT) : JSON.stringify(result).slice(0, MAX_TOOL_RESULT);
    } catch (err) {
      return `tool ${name} failed: ${err.message}`;
    }
  }

  checkpoint() {
    const dir = path.join(this.root, '.stewcode');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `session-${Date.now()}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          task: this.messages[1]?.content,
          messages: this.messages,
          cost: this.cost,
          steps: this.steps,
          snapshot: this.snapshot?.id || null,
        },
        null,
        2,
      ),
    );
    return file;
  }

  /**
   * Long runs blow past any context window. Old tool output is the cheapest
   * thing to drop: keep the last few results verbatim and stub the rest.
   */
  compactContext(messages, { keepTail = 10, maxChars = 6000 } = {}) {
    const limit = Number(this.config.compactAfter || 0);
    if (!limit || messages.length <= limit) return 0;
    let compacted = 0;
    const cutoff = messages.length - keepTail;
    for (let i = 0; i < cutoff; i += 1) {
      const m = messages[i];
      if (m.role !== 'tool' || typeof m.content !== 'string') continue;
      if (m.content.length <= 400 || m.content.startsWith('[compacted')) continue;
      const head = m.content.slice(0, 240);
      m.content = `[compacted earlier tool output, ${m.content.length} chars] ${head} ...`;
      compacted += 1;
    }
    // Also trim one enormous user message if it dominates the window.
    const biggest = messages
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => m.role === 'user' && typeof m.content === 'string' && m.content.length > maxChars * 4)
      .sort((a, b) => b.m.content.length - a.m.content.length)[0];
    if (biggest) {
      biggest.m.content = biggest.m.content.slice(0, maxChars * 4) + '\n... [truncated to fit the context window]';
      compacted += 1;
    }
    if (compacted && this.ui?.info) this.ui.info(`compacted ${compacted} old message(s) to stay inside the context window`);
    return compacted;
  }

  async stepLoop(messages) {
    let finalText = '';
    // A heavy task can outrun any single budget of steps. Keep going in rounds
    // instead of dropping the work halfway.
    const rounds = Math.max(1, Number(this.config.continuations || 4));
    const perRound = Math.max(8, Number(this.config.maxSteps || 120));
    const stepBase = this.steps;
    for (let round = 0; round < rounds; round++) {
    let ranOut = true;
    for (let step = 0; step < perRound; step++) {
      this.steps = stepBase + round * perRound + step + 1;
      this.compactContext(messages);
      if (Number(this.config.budgetUsd) > 0 && this.cost > Number(this.config.budgetUsd)) {
        if (this.config.hardBudget && Number(this.config.budgetUsd) > 0) throw new BudgetExceeded(this.cost, this.config.budgetUsd);
        if (!this._budgetWarned) {
          this._budgetWarned = true;
          this.ui && this.ui.warn && this.ui.warn(
            'budget of $' + Number(this.config.budgetUsd).toFixed(2) + ' reached; continuing because the cap is soft (use --hard-budget to stop)',
          );
        }
      }

      let reply = await this.callModel(messages);
      let emptyRetries = 0;
      while (!reply.content && !reply.toolCalls.length && emptyRetries < 2) {
        emptyRetries += 1;
        messages.push({ role: 'user', content: 'You returned an empty message. Continue the task: call a tool or answer.' });
        reply = await this.callModel(messages);
      }
      if (!reply.content && !reply.toolCalls.length) {
        // The work may already be done; do not throw away a finished task because the model went quiet.
        if (this.filesChanged.size || this.steps > 1) {
          const tools = [...new Set(this.usedTools)].join(', ') || 'none';
          const files = [...this.filesChanged].join(', ') || 'none';
          return finalText || '(the model stopped without a closing summary; tools: ' + tools + '; files changed: ' + files + ')';
        }
        throw new Error('the model returned an empty response twice; check the model name and the endpoint');
      }
      if (reply.content) finalText = reply.content;

      if (!reply.toolCalls.length) {
        messages.push({ role: 'assistant', content: reply.content || '' });
        return finalText;
      }
      ranOut = false;

      messages.push({ role: 'assistant', content: reply.content || null, tool_calls: reply.toolCalls });

      for (const call of reply.toolCalls) {
        this.ui.toolStart(call.function.name, call.function.arguments);
        const result = await this.executeCall(call);
        this.ui.toolEnd(call.function.name, result);
        messages.push({ role: 'tool', tool_call_id: call.id, content: result });
      }
    }
    if (ranOut && round < rounds - 1) {
      messages.push({
        role: 'user',
        content: 'You still have work to finish. Continue from exactly where you stopped: keep editing files and running commands until the task is complete, then give a short summary. Do not restart from scratch.',
      });
      this.ui && this.ui.warn && this.ui.warn('step limit reached, continuing automatically (round ' + (round + 2) + ' of ' + rounds + ')');
    }
    }
    return finalText;
  }

  async plan(task) {
    const planner = [
      this.systemMessage(),
      {
        role: 'user',
        content: task + '\n\nReturn a numbered plan only. No code, no tool calls, max 8 steps, one line each.',
      },
    ];
    const text = [];
    let usage = null;
    for await (const ev of streamChat({
      baseUrl: this.config.baseUrl,
      apiKey: this.config.apiKey,
      model: this.config.model,
      messages: planner,
    })) {
      if (ev.type === 'text') text.push(ev.text);
      if (ev.type === 'usage') usage = ev.usage;
    }
    if (usage) this.cost += costUsd(this.config.model, usage);
    return text.join('') || '(the model returned no plan)';
  }

  setState(to, detail = '') {
    try {
      if (this.task) this.task.transition(to, detail);
    } catch {
      /* state is bookkeeping, never a reason to fail a task */
    }
  }

  async run(task, { verify = true } = {}) {
    this.currentTask = task;
    this.phase = 'implement';
    try {
      this.task = new TaskStore({ root: this.root });
      this.task.transition('INITIALIZING', task.slice(0, 120));
      this.task.update({ task, approvalMode: this.approvalMode, budgetLimit: this.config.budgetUsd });
    } catch {
      this.task = null;
    }
    if (!this.budget) {
      const ledger = this.task ? path.join(this.root, '.stewcode', 'budget', this.task.id + '.json') : null;
      this.budget = new Budget({ limitUsd: this.config.budgetUsd, ledgerPath: ledger, prices: priceFor(this.config.model) });
    }
    this.setState('ANALYZING', 'reading the project');
    this.messages = [this.systemMessage(task), { role: 'user', content: task }];
    this.setState('EXECUTING', 'working');
    let finalText = await this.stepLoop(this.messages);
    let verification = null;

    if (verify && this.config.verifyCommand && this.filesChanged.size) {
      this.setState('VERIFYING', this.config.verifyCommand);
      verification = await this.tools.verify.run({});
      this.messages.push({ role: 'user', content: `Verification output:\n${verification}` });
      if (String(verification).includes('FAIL')) {
        const fixed = await this.stepLoop(this.messages);
        if (fixed) finalText = fixed;
        verification = await this.tools.verify.run({});
        this.messages.push({ role: 'user', content: `Verification output:\n${verification}` });
      }
    }

    let review = null;
    if (this.config.review !== false && this.filesChanged.size) {
      this.setState('REVIEWING', 'second model checks the diff');
      try {
        const { diff, stat } = await getDiff(this.root);
        if (diff && diff.trim()) {
          review = await reviewDiff({ config: this.config, task, diff, stat });
          this.ui.info(formatReview(review).split('\n')[0]);
          if (review.verdict === 'fix' && review.issues.length && this.cost < this.config.budgetUsd) {
            const issues = review.issues
              .map((i) => '- [' + i.severity + '] ' + (i.file ? i.file + ': ' : '') + i.issue + (i.fix ? ' -> ' + i.fix : ''))
              .join('\n');
            this.messages.push({ role: 'user', content: 'An independent reviewer checked your diff and asked for fixes. Fix them now, then stop:\n' + issues });
            const repaired = await this.stepLoop(this.messages);
            if (repaired) finalText = repaired;
            if (this.config.verifyCommand) {
              verification = await this.tools.verify.run({});
            }
            const after = await getDiff(this.root);
            review = await reviewDiff({ config: this.config, task, diff: after.diff, stat: after.stat });
            this.ui.info('review after fixes: ' + review.verdict);
          }
        }
      } catch (err) {
        this.ui.warn('review skipped: ' + err.message);
      }
    }

    let commit = null;
    if (this.config.autoCommit && this.filesChanged.size && !(verification && String(verification).includes('FAIL'))) {
      commit = await autoCommit(this.root, task);
      if (commit.ok) this.ui.info('committed ' + commit.sha + ' (' + commit.files.length + ' files)');
      else this.ui.warn('no commit: ' + commit.reason);
    }

    try {
      recordLesson({ root: this.root, task, files: [...this.filesChanged], verification, review });
    } catch {
      /* the brain is best effort */
    }

    this.setState(this.budget && this.budget.exhausted(0) ? 'BUDGET_EXHAUSTED' : 'COMPLETED', 'cost ' + this.cost.toFixed(4));
    if (this.task) {
      try {
        this.task.update({
          cost: Number(this.cost.toFixed(6)),
          filesChanged: [...this.filesChanged],
          budget: this.budget ? this.budget.snapshot() : null,
          model: this.lastModelChoice ? this.lastModelChoice.model : this.config.model,
        });
      } catch {
        /* ignore */
      }
    }

    const checkpoint = this.checkpoint();
    const verificationFailed = Boolean(verification && String(verification).includes('FAIL'));
    return {
      ok: !verificationFailed,
      verified: verification ? !verificationFailed : null,
      taskId: this.task ? this.task.id : null,
      budget: this.budget ? this.budget.snapshot() : null,
      modelChoice: this.lastModelChoice || null,
      text: finalText,
      cost: this.cost,
      steps: this.steps,
      filesChanged: [...this.filesChanged],
      verification,
      snapshot: this.snapshot?.id || null,
      review,
      commit,
      redactions: this.redactions,
      checkpoint,
    };
  }
}

export { ProviderError };
