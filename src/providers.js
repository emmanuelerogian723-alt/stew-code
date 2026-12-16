// Known OpenAI-compatible inference providers.
// Any of them works: paste the key, Stew Code finds the endpoint and lists models.

export const PRESETS = [
  {
    id: 'stew',
    label: 'Stew Cloud',
    baseUrl: 'https://stew-cloud.vercel.app/api/v1',
    keyPrefixes: ['stew_live_'],
    model: 'stew-auto',
    hint: 'stew_live_...',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyPrefixes: ['sk-proj-', 'sk-'],
    model: 'gpt-4o-mini',
    hint: 'sk-...',
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyPrefixes: ['gsk_'],
    model: 'llama-3.3-70b-versatile',
    hint: 'gsk_...',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPrefixes: ['sk-or-'],
    model: 'anthropic/claude-3.5-sonnet',
    hint: 'sk-or-...',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keyPrefixes: [],
    model: 'deepseek-chat',
    hint: 'sk-...',
  },
  {
    id: 'together',
    label: 'Together',
    baseUrl: 'https://api.together.xyz/v1',
    keyPrefixes: [],
    model: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    hint: 'together key',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    keyPrefixes: [],
    model: 'mistral-large-latest',
    hint: 'mistral key',
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    baseUrl: 'http://localhost:11434/v1',
    keyPrefixes: [],
    model: 'qwen2.5-coder',
    hint: 'no key needed',
    needsKey: false,
  },
];

export function detectProvider(key = '', url = '') {
  if (url) {
    const match = PRESETS.find((p) => url.startsWith(p.baseUrl));
    if (match) return match;
    return { id: 'custom', label: 'Custom endpoint', baseUrl: url.replace(/\/+$/, ''), keyPrefixes: [], model: '', hint: url };
  }
  // Longest matching prefix wins, so sk-or- beats the generic sk-.
  const flat = [];
  for (const preset of PRESETS) for (const prefix of preset.keyPrefixes) flat.push({ prefix, preset });
  flat.sort((a, b) => b.prefix.length - a.prefix.length);
  for (const { prefix, preset } of flat) if (key.startsWith(prefix)) return preset;
  return null;
}

export async function listModels({ baseUrl, apiKey, timeoutMs = 12000 }) {
  const url = baseUrl.replace(/\/+$/, '') + '/models';
  const res = await fetch(url, {
    headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`model list failed (${res.status}) ${body.slice(0, 120)}`);
  }
  const body = await res.json().catch(() => ({}));
  const list = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : [];
  return list
    .map((m) => m.id || m.name || m.model)
    .filter(Boolean)
    .sort();
}

// Prefer models that are actually good at code when we have to auto-pick.
export function rankModels(models) {
  const score = (id) => {
    const s = id.toLowerCase();
    let n = 0;
    if (/coder|code/.test(s)) n += 6;
    if (/claude|sonnet|opus|gpt-5|gpt-4o|o3|o4/.test(s)) n += 5;
    if (/70b|72b|32b|large|smart/.test(s)) n += 3;
    if (/mini|small|fast|flash|8b|7b/.test(s)) n -= 1;
    if (/embed|whisper|tts|audio|image|vision-only|guard/.test(s)) n -= 8;
    return n;
  };
  return [...models].sort((a, b) => score(b) - score(a));
}
