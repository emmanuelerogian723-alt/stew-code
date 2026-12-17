// Inference provider registry.
// Every entry is OpenAI-compatible unless noted, so one code path drives them all.
// Add any other endpoint: stew-code provider add <id> <baseUrl> --key <key>

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PRESETS = [
  { id: 'stew-free', label: 'Stew Free (no key)', baseUrl: 'https://text.pollinations.ai/openai', keyPrefixes: [], model: 'openai', hint: 'free, no key', needsKey: false, free: true },
  { id: 'stew', label: 'Stew Cloud', baseUrl: 'https://stew-cloud.vercel.app/api/v1', keyPrefixes: ['stew_live_'], model: 'stew-auto', hint: 'stew_live_...' },
  { id: 'stew-render', label: 'Stew Render API', baseUrl: 'https://stew-agent.onrender.com/v1', keyPrefixes: [], model: 'stew-fast', hint: 'Stew key' },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyPrefixes: ['sk-proj-', 'sk-svcacct-', 'sk-'], model: 'gpt-4o-mini', hint: 'sk-...' },
  { id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', keyPrefixes: ['sk-ant-'], model: 'claude-sonnet-4-5', hint: 'sk-ant-...' },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyPrefixes: ['gsk_'], model: 'llama-3.3-70b-versatile', hint: 'gsk_...' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyPrefixes: ['sk-or-'], model: 'anthropic/claude-sonnet-4.5', hint: 'sk-or-...' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', keyPrefixes: [], model: 'deepseek-chat', hint: 'sk-...' },
  { id: 'together', label: 'Together AI', baseUrl: 'https://api.together.xyz/v1', keyPrefixes: [], model: 'Qwen/Qwen2.5-Coder-32B-Instruct', hint: 'together key' },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', keyPrefixes: [], model: 'mistral-large-latest', hint: 'mistral key' },
  { id: 'cerebras', label: 'Cerebras', baseUrl: 'https://api.cerebras.ai/v1', keyPrefixes: ['csk-'], model: 'llama-3.3-70b', hint: 'csk-...' },
  { id: 'fireworks', label: 'Fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1', keyPrefixes: [], model: 'accounts/fireworks/models/llama-v3p3-70b-instruct', hint: 'fw key' },
  { id: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyPrefixes: ['AIza'], model: 'gemini-2.0-flash', hint: 'AIza...' },
  { id: 'xai', label: 'xAI Grok', baseUrl: 'https://api.x.ai/v1', keyPrefixes: ['xai-'], model: 'grok-2-latest', hint: 'xai-...' },
  { id: 'perplexity', label: 'Perplexity', baseUrl: 'https://api.perplexity.ai', keyPrefixes: ['pplx-'], model: 'sonar-pro', hint: 'pplx-...' },
  { id: 'moonshot', label: 'Moonshot (Kimi)', baseUrl: 'https://api.moonshot.ai/v1', keyPrefixes: [], model: 'kimi-k2-0905-preview', hint: 'sk-...' },
  { id: 'zhipu', label: 'Zhipu GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyPrefixes: [], model: 'glm-4.6', hint: 'zhipu key' },
  { id: 'qwen', label: 'Alibaba Qwen', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyPrefixes: [], model: 'qwen3-coder-plus', hint: 'sk-...' },
  { id: 'minimax', label: 'MiniMax', baseUrl: 'https://api.minimax.io/v1', keyPrefixes: [], model: 'MiniMax-M2', hint: 'minimax key' },
  { id: 'nvidia', label: 'NVIDIA NIM', baseUrl: 'https://integrate.api.nvidia.com/v1', keyPrefixes: ['nvapi-'], model: 'qwen/qwen2.5-coder-32b-instruct', hint: 'nvapi-...' },
  { id: 'hyperbolic', label: 'Hyperbolic', baseUrl: 'https://api.hyperbolic.xyz/v1', keyPrefixes: [], model: 'Qwen/Qwen2.5-Coder-32B-Instruct', hint: 'hyperbolic key' },
  { id: 'sambanova', label: 'SambaNova', baseUrl: 'https://api.sambanova.ai/v1', keyPrefixes: [], model: 'Meta-Llama-3.3-70B-Instruct', hint: 'sambanova key' },
  { id: 'scaleway', label: 'Scaleway', baseUrl: 'https://api.scaleway.ai/v1', keyPrefixes: [], model: 'qwen2.5-coder-32b-instruct', hint: 'scaleway key' },
  { id: 'nebius', label: 'Nebius', baseUrl: 'https://api.studio.nebius.ai/v1', keyPrefixes: [], model: 'Qwen/Qwen2.5-Coder-32B-Instruct', hint: 'nebius key' },
  { id: 'github', label: 'GitHub Models', baseUrl: 'https://models.github.ai/inference', keyPrefixes: ['github_pat_', 'ghp_', 'gho_'], model: 'openai/gpt-4o', hint: 'github_pat_...' },
  { id: 'copilot', label: 'GitHub Copilot', baseUrl: 'https://api.githubcopilot.com', keyPrefixes: [], model: 'gpt-4o', hint: 'copilot token' },
  { id: 'cloudflare', label: 'Cloudflare Workers AI', baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1', keyPrefixes: [], model: '@cf/qwen/qwen2.5-coder-32b-instruct', hint: 'cf token', needsAccount: true },
  { id: 'azure', label: 'Azure OpenAI', baseUrl: 'https://{resource}.openai.azure.com/openai/v1', keyPrefixes: [], model: 'gpt-4o-mini', hint: 'azure key', needsAccount: true },
  { id: 'ollama', label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', keyPrefixes: [], model: 'qwen2.5-coder', hint: 'no key needed', needsKey: false, local: true },
  { id: 'lmstudio', label: 'LM Studio (local)', baseUrl: 'http://localhost:1234/v1', keyPrefixes: [], model: 'local-model', hint: 'no key needed', needsKey: false, local: true },
  { id: 'llamacpp', label: 'llama.cpp server (local)', baseUrl: 'http://localhost:8080/v1', keyPrefixes: [], model: 'local-model', hint: 'no key needed', needsKey: false, local: true },
  { id: 'vllm', label: 'vLLM (self-hosted)', baseUrl: 'http://localhost:8000/v1', keyPrefixes: [], model: 'local-model', hint: 'no key needed', needsKey: false, local: true },
  { id: 'custom', label: 'Any OpenAI-compatible endpoint', baseUrl: '', keyPrefixes: [], model: '', hint: 'https://host/v1' },
];

export const FREE_PROVIDERS = PRESETS.filter((p) => p.free || p.local).map((p) => p.id);
const KEYS_PATH = path.join(os.homedir(), '.stewcode', 'keys.json');

export function readKeys() {
  try { return JSON.parse(fs.readFileSync(KEYS_PATH, 'utf8')); } catch { return {}; }
}

export function writeKey(providerId, apiKey) {
  const all = readKeys();
  if (apiKey) all[providerId] = apiKey; else delete all[providerId];
  fs.mkdirSync(path.dirname(KEYS_PATH), { recursive: true });
  fs.writeFileSync(KEYS_PATH, JSON.stringify(all, null, 2), { mode: 0o600 });
  try { fs.chmodSync(KEYS_PATH, 0o600); } catch {}
  return all;
}

export function addCustomProvider({ id, baseUrl, model = '', key = '' }) {
  const all = readKeys();
  all.__custom = all.__custom || {};
  all.__custom[id] = { id, label: id, baseUrl: String(baseUrl).replace(/\/+$/, ''), keyPrefixes: [], model };
  if (key) all[id] = key;
  fs.mkdirSync(path.dirname(KEYS_PATH), { recursive: true });
  fs.writeFileSync(KEYS_PATH, JSON.stringify(all, null, 2), { mode: 0o600 });
  try { fs.chmodSync(KEYS_PATH, 0o600); } catch {}
  return all.__custom[id];
}

export function getProvider(id) {
  const known = PRESETS.find((p) => p.id === id);
  if (known) return known;
  const custom = (readKeys().__custom || {})[id];
  return custom || null;
}

export function detectProvider(key = '', url = '') {
  if (url) {
    const match = PRESETS.find((p) => p.baseUrl && url.startsWith(p.baseUrl.replace(/\{.*?\}/g, '')));
    if (match) return match;
    return { id: 'custom', label: 'Custom endpoint', baseUrl: url.replace(/\/+$/, ''), keyPrefixes: [], model: '', hint: url };
  }
  const flat = [];
  for (const preset of PRESETS) for (const prefix of preset.keyPrefixes || []) flat.push({ prefix, preset });
  flat.sort((a, b) => b.prefix.length - a.prefix.length);
  for (const { prefix, preset } of flat) if (key.startsWith(prefix)) return preset;
  return null;
}

export function resolveProvider({ config = {}, id } = {}) {
  const wanted = id || config.provider || '';
  const keys = readKeys();
  let preset = wanted ? getProvider(wanted) : null;
  if (!preset) {
    const detected = detectProvider(keys[config.provider] || config.apiKey || process.env.STEW_API_KEY || '', config.baseUrl || '');
    preset = detected || PRESETS[0];
  }
  const apiKey = keys[preset.id] || (preset.id === config.provider ? config.apiKey : '') || (preset.id === 'stew' ? process.env.STEW_API_KEY : '') || '';
  return {
    id: preset.id,
    label: preset.label,
    baseUrl: (preset.baseUrl || config.baseUrl || '').replace(/\/+$/, ''),
    apiKey,
    model: config.model && config.provider === preset.id ? config.model : preset.model,
    needsKey: preset.needsKey !== false,
    free: Boolean(preset.free),
  };
}

export async function listModels({ baseUrl, apiKey, timeoutMs = 12000 }) {
  const url = baseUrl.replace(/\/+$/, '') + '/models';
  const res = await fetch(url, { headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {}, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`model list failed (${res.status}) ${body.slice(0, 120)}`);
  }
  const body = await res.json().catch(() => ({}));
  const list = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : [];
  return list.map((m) => m.id || m.name || m.model).filter(Boolean).sort();
}

export function rankModels(models) {
  const score = (id) => {
    const s = String(id).toLowerCase();
    let n = 0;
    if (/coder|code/.test(s)) n += 6;
    if (/claude|sonnet|opus|gpt-5|gpt-4o|o3|o4|kimi|glm|qwen3/.test(s)) n += 5;
    if (/70b|72b|32b|large|smart/.test(s)) n += 3;
    if (/mini|small|fast|flash|8b|7b/.test(s)) n -= 1;
    if (/embed|whisper|tts|audio|image|vision-only|guard/.test(s)) n -= 8;
    return n;
  };
  return [...models].sort((a, b) => score(b) - score(a));
}

export async function testProvider({ baseUrl, apiKey, model, timeoutMs = 45000 }) {
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const started = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with exactly: OK' }], max_tokens: 16, stream: false }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const ms = Date.now() - started;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { ok: false, ms, status: res.status, error: body.slice(0, 200) };
  }
  const body = await res.json().catch(() => ({}));
  const text = body?.choices?.[0]?.message?.content ?? '';
  return { ok: true, ms, text: String(text).slice(0, 80) };
}
