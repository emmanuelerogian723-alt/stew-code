import { Agent } from './agent.js';

/**
 * Swarm: split a heavy task into independent chunks and run many workers at once.
 * Workers share the workspace, so the split has to be by area, not by step.
 */

const MAX_WORKERS = 1000;

function parseList(raw, limit) {
  const text = String(raw || '');
  const match = text.match(/\[[\s\S]*\]/);
  if (match) {
    try {
      const arr = JSON.parse(match[0]);
      if (Array.isArray(arr)) {
        return arr.map((x) => (typeof x === 'string' ? x : x.task || x.title || '')).filter(Boolean).slice(0, limit);
      }
    } catch {
      /* fall through */
    }
  }
  const lines = text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((l) => l.length > 12);
  return lines.slice(0, limit);
}

export async function planSubtasks({ config, task, workers = 8 }) {
  const planningModel = !config.model || config.model === 'auto' ? config.strongModel || config.smallModel || 'stew-smart' : config.model;
  const body = {
    model: planningModel,
    temperature: 0,
    messages: [
      {
        role: 'system',
        content:
          'You split engineering work for parallel workers who share one repository. ' +
          'Each subtask must be independent, concrete, and safe to run at the same time (different files or read-only research). ' +
          'Reply with JSON only: {"subtasks":["...","..."]}',
      },
      { role: 'user', content: `Task: ${task}\n\nSplit it into at most ${workers} independent subtasks.` },
    ],
  };
  try {
    const res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    const payload = await res.json();
    const text = payload.choices?.[0]?.message?.content || '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      const list = (parsed.subtasks || []).filter(Boolean).slice(0, workers);
      if (list.length) return list;
    }
    const list = parseList(text, workers);
    if (list.length) return list;
  } catch {
    /* fall back to a single worker */
  }
  return [task];
}

export async function runSwarm({
  config,
  tools,
  root,
  task,
  workers = 8,
  concurrency = 4,
  ui,
  approve,
  silentUi,
}) {
  const size = Math.max(1, Math.min(MAX_WORKERS, Number(workers) || 8));
  const parallel = Math.max(1, Math.min(size, Number(concurrency) || 4));
  const subtasks = await planSubtasks({ config, task, workers: size });
  if (ui) ui.info(`swarm: ${subtasks.length} worker(s), ${parallel} at a time`);

  const perWorkerBudget = Math.max(0.005, config.budgetUsd / Math.max(1, subtasks.length));
  const results = [];
  let cursor = 0;

  const runOne = async (subtask) => {
    const agent = new Agent({
      config: { ...config, budgetUsd: perWorkerBudget, maxSteps: Math.min(10, config.maxSteps), review: false, autoCommit: false },
      tools,
      ui: silentUi,
      approve,
      root,
      depth: 1,
    });
    try {
      const res = await agent.run(subtask, { verify: false });
      results.push({ task: subtask, ok: true, summary: res.text, cost: res.cost, files: res.filesChanged });
    } catch (err) {
      results.push({ task: subtask, ok: false, summary: err.message, cost: agent.cost, files: [] });
    }
    if (ui) ui.info(`swarm: ${results.length}/${subtasks.length} finished`);
  };

  const pool = Array.from({ length: Math.min(parallel, subtasks.length) }, async () => {
    while (cursor < subtasks.length) {
      const my = subtasks[cursor++];
      await runOne(my);
    }
  });
  await Promise.all(pool);

  const cost = results.reduce((sum, r) => sum + (r.cost || 0), 0);
  const files = [...new Set(results.flatMap((r) => r.files || []))];
  const summary = results
    .map((r, i) => `${i + 1}. ${r.ok ? 'done' : 'failed'} — ${r.task.slice(0, 120)}\n   ${String(r.summary || '').split('\n')[0].slice(0, 200)}`)
    .join('\n');

  return { subtasks, results, cost, files, summary, workers: results.length };
}
