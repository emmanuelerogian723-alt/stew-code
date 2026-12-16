// Minimal OpenAI-compatible streaming client.
// Works with Stew Cloud (/api/v1), OpenAI, Groq, Together, OpenRouter, vLLM, Ollama.

export class ProviderError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.body = body;
  }
}

export function buildRequest({ baseUrl, apiKey, model, messages, tools, temperature = 0.2, stream = true }) {
  const body = {
    model,
    messages,
    temperature,
    stream,
  };
  if (tools && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  return {
    url: `${baseUrl.replace(/\/+$/, '')}/chat/completions`,
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
  };
}

// Parse one SSE payload into a normalized event, or null.
export function parseChunk(json) {
  const choice = json.choices && json.choices[0];
  if (!choice) {
    if (json.usage) return { type: 'usage', usage: json.usage };
    return null;
  }
  const delta = choice.delta || {};
  if (delta.content) return { type: 'text', text: delta.content };
  if (delta.tool_calls) {
    return {
      type: 'tool_delta',
      deltas: delta.tool_calls.map((tc) => ({
        index: tc.index ?? 0,
        id: tc.id,
        name: tc.function && tc.function.name,
        args: (tc.function && tc.function.arguments) || '',
      })),
    };
  }
  if (choice.finish_reason) return { type: 'finish', reason: choice.finish_reason };
  return null;
}

// Accumulate streamed tool-call deltas into whole calls.
export function mergeToolCalls(state, deltas) {
  for (const d of deltas) {
    const slot = (state[d.index] = state[d.index] || { id: '', name: '', arguments: '' });
    if (d.id) slot.id = d.id;
    if (d.name) slot.name = d.name;
    if (d.args) slot.arguments += d.args;
  }
  return state;
}

export async function* streamChat(opts) {
  const { url, init } = buildRequest(opts);
  if (!init.headers.authorization || init.headers.authorization === 'Bearer ') delete init.headers.authorization;

  // Retry transient failures instead of killing a long task.
  const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504, 522, 524]);
  let res;
  let lastBody = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    res = await fetch(url, { ...init, signal: opts.signal });
    if (res.ok) break;
    lastBody = await res.text().catch(() => '');
    if (!RETRYABLE.has(res.status) || attempt === 3) break;
    const retryAfter = Number(res.headers.get('retry-after') || 0);
    const waitMs = retryAfter ? Math.min(retryAfter * 1000, 30000) : Math.min(1500 * 2 ** attempt, 15000);
    opts.onRetry?.({ attempt: attempt + 1, status: res.status, waitMs, body: lastBody.slice(0, 200) });
    await new Promise((r) => setTimeout(r, waitMs));
  }
  if (!res.ok) {
    // Some free and small providers only implement the non-streaming path.
    // Retry once without streaming instead of failing the whole task.
    try {
      const body = JSON.parse(init.body);
      const plain = await fetch(url, { ...init, body: JSON.stringify({ ...body, stream: false }) });
      if (plain.ok) {
        const json = await plain.json();
        const choice = json.choices && json.choices[0];
        const msg = (choice && choice.message) || {};
        if (msg.content) yield { type: 'text', text: msg.content };
        if (msg.tool_calls && msg.tool_calls.length) {
          yield {
            type: 'tool_delta',
            deltas: msg.tool_calls.map((tc, i) => ({
              index: tc.index ?? i,
              id: tc.id,
              name: tc.function?.name,
              args: tc.function?.arguments,
            })),
          };
        }
        if (json.usage) yield { type: 'usage', usage: json.usage };
        yield { type: 'done' };
        return;
      }
    } catch {
      /* fall through to the real error */
    }
  }
  if (!res.ok) {
    let hint = '';
    if (res.status === 429) hint = ' (rate limited: wait a moment or switch provider with `stew-code provider use <id>`)';
    if (res.status === 402 || /FREE_LIMIT|free limit/i.test(lastBody || '')) {
      hint = ' (free tier limit: one reply every 45s on this network. Add a key with `stew-code provider set groq <key>` for unlimited use)';
    }
    throw new ProviderError(`model request failed (${res.status})${hint}`, res.status, (lastBody || '').slice(0, 800));
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        yield { type: 'done' };
        return;
      }
      let json;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }
      if (json.usage) yield { type: 'usage', usage: json.usage };
      const ev = parseChunk(json);
      if (ev && ev.type !== 'usage') yield ev;
    }
  }
  yield { type: 'done' };
}

// Collect a full response (used by tests and non-interactive callers).
export async function complete(opts) {
  const text = [];
  const toolState = {};
  let usage = null;
  for await (const ev of streamChat(opts)) {
    if (ev.type === 'text') text.push(ev.text);
    if (ev.type === 'tool_delta') mergeToolCalls(toolState, ev.deltas);
    if (ev.type === 'usage') usage = ev.usage;
  }
  const calls = Object.values(toolState)
    .filter((c) => c.name)
    .map((c) => ({
      id: c.id || `call_${c.name}_${Math.random().toString(36).slice(2, 8)}`,
      type: 'function',
      function: { name: c.name, arguments: c.arguments || '{}' },
    }));
  return { content: text.join(''), toolCalls: calls, usage };
}
