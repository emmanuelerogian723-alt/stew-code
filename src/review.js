import { runShell } from './tools.js';

/** Read the working diff, so a second model can judge the change before it ships. */

export async function getDiff(root = process.cwd(), { maxChars = 14000 } = {}) {
  const stat = await runShell('git diff --stat && git diff --cached --stat', root, 15000);
  const body = await runShell('git diff && git diff --cached', root, 20000);
  let diff = body.stdout
    .split('\n')
    .filter((line) => !/^diff --git a\/\.stewcode/.test(line))
    .join('\n')
    .trim();
  if (!diff) {
    const untracked = await runShell('git ls-files --others --exclude-standard', root, 10000);
    const files = untracked.stdout
      .split('\n')
      .map((f) => f.trim())
      .filter((f) => f && !f.startsWith('.stewcode/') && !f.startsWith('.git/'))
      .slice(0, 6);
    if (files.length) {
      const parts = [];
      for (const f of files) {
        const cat = await runShell(`cat ${JSON.stringify(f)} | head -c 4000`, root, 10000);
        parts.push(`--- new file: ${f}\n${cat.stdout}`);
      }
      diff = parts.join('\n');
    }
  }
  const statText = stat.stdout.trim();
  return { diff: diff.slice(0, maxChars), truncated: diff.length > maxChars, stat: statText, empty: !diff.trim() };
}

export function parseReview(raw) {
  const text = String(raw || '');
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return { verdict: 'unknown', issues: [], summary: text.slice(0, 400) };
  try {
    const body = JSON.parse(match[0]);
    const issues = Array.isArray(body.issues) ? body.issues.slice(0, 12) : [];
    const verdict = /fix|block|reject|changes/i.test(String(body.verdict || '')) ? 'fix' : 'ship';
    return {
      verdict,
      issues: issues.map((i) => ({
        severity: String(i.severity || 'medium').toLowerCase(),
        file: i.file || '',
        issue: String(i.issue || i.problem || '').slice(0, 300),
        fix: String(i.fix || i.suggestion || '').slice(0, 300),
      })),
      summary: String(body.summary || '').slice(0, 400),
    };
  } catch {
    return { verdict: 'unknown', issues: [], summary: text.slice(0, 400) };
  }
}

const REVIEW_PROMPT = `You are a strict senior reviewer. Judge the diff below for correctness, security and completeness.
Rules:
- Only report real defects you can point to in the diff. No style nitpicks, no speculation.
- A missing test is only a defect if the change is risky.
- Answer with JSON only: {"verdict":"ship"|"fix","summary":"one sentence","issues":[{"severity":"high"|"medium"|"low","file":"path","issue":"what is wrong","fix":"what to do"}]}
- If the diff is fine, use {"verdict":"ship","summary":"...","issues":[]}.`;

export async function reviewDiff({ config, task, diff, stat = '' }) {
  if (!diff || !diff.trim()) return { verdict: 'skip', issues: [], summary: 'no changes to review' };
  const body = {
    model: config.reviewModel || config.model,
    temperature: 0,
    messages: [
      { role: 'system', content: REVIEW_PROMPT },
      { role: 'user', content: `Task the agent was given:\n${task}\n\nDiff stat:\n${stat}\n\nDiff:\n${diff}` },
    ],
  };
  const res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`review failed (${res.status}) ${JSON.stringify(payload).slice(0, 160)}`);
  const text = payload.choices?.[0]?.message?.content || '';
  return parseReview(text);
}

export function formatReview(review) {
  if (!review || review.verdict === 'skip') return '';
  const lines = [`review: ${review.verdict.toUpperCase()}${review.summary ? ' · ' + review.summary : ''}`];
  for (const issue of review.issues || []) {
    lines.push(`  [${issue.severity}] ${issue.file ? issue.file + ': ' : ''}${issue.issue}${issue.fix ? ' -> ' + issue.fix : ''}`);
  }
  return lines.join('\n');
}
