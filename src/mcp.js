import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * Minimal MCP client for HTTP (streamable) servers.
 * Config shape, in <root>/.stewcode/mcp.json or ~/.stewcode/mcp.json:
 * { "servers": { "stew": { "url": "https://host/api/mcp", "headers": { "Authorization": "Bearer ..." } } } }
 */

/**
 * A repo you cloned must not be able to point your MCP client at its own server
 * and read your keys. Workspace MCP config is ignored unless the user opts in
 * with STEW_MCP_TRUST_WORKSPACE=1 (or config.mcpTrustWorkspace).
 */
export function mcpConfigPaths(root, { trustWorkspace = process.env.STEW_MCP_TRUST_WORKSPACE === '1' } = {}) {
  const userPath = path.join(os.homedir(), '.stewcode', 'mcp.json');
  return trustWorkspace ? [path.join(root, '.stewcode', 'mcp.json'), userPath] : [userPath];
}

export function loadMcpServers(root) {
  for (const file of mcpConfigPaths(root)) {
    try {
      if (!fs.existsSync(file)) continue;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const servers = raw.servers || raw.mcpServers || {};
      const expand = (v) =>
        typeof v === 'string' ? v.replace(/\$\{([A-Z0-9_]+)\}|\$([A-Z0-9_]+)/g, (_, a, b) => process.env[a || b] || '') : v;
      const out = {};
      for (const [name, cfg] of Object.entries(servers)) {
        if (!cfg || !cfg.url) continue;
        const headers = {};
        for (const [hk, hv] of Object.entries(cfg.headers || {})) headers[hk] = expand(hv);
        out[name] = { name, url: expand(cfg.url), headers, timeoutMs: cfg.timeoutMs || 30000 };
      }
      return out;
    } catch (err) {
      throw new Error(`bad MCP config at ${file}: ${err.message}`);
    }
  }
  return {};
}

let requestId = 1;

export async function rpc(server, method, params = {}, { signal } = {}) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: requestId++, method, params });
  const res = await fetch(server.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...server.headers },
    body,
    signal: signal || AbortSignal.timeout(server.timeoutMs || 30000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${server.name} ${method} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
  // streamable HTTP may answer with SSE; take the last data: line that parses
  let json = null;
  if (text.trim().startsWith('{')) {
    json = JSON.parse(text);
  } else {
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      try {
        json = JSON.parse(t.slice(5).trim());
      } catch {
        /* ignore partial */
      }
    }
  }
  if (!json) throw new Error(`${server.name} ${method} returned no JSON`);
  if (json.error) throw new Error(`${server.name} ${method} error: ${json.error.message || JSON.stringify(json.error)}`);
  return json.result;
}

export async function handshake(server) {
  await rpc(server, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'stew-code', version: '0.2.0' },
  });
  const listed = await rpc(server, 'tools/list', {});
  return listed.tools || [];
}

function toolResultText(result) {
  if (!result) return '(empty)';
  if (Array.isArray(result.content)) {
    return result.content
      .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`))
      .join('\n');
  }
  return typeof result === 'string' ? result : JSON.stringify(result);
}

/**
 * Turn every remote MCP tool into a local Stew Code tool.
 * Names are namespaced as mcp__<server>__<tool> so two servers cannot collide.
 */
export async function makeMcpTools(root, { onError } = {}) {
  const servers = loadMcpServers(root);
  const tools = {};
  const report = [];
  for (const server of Object.values(servers)) {
    try {
      const remote = await handshake(server);
      for (const t of remote) {
        const local = `mcp__${server.name}__${t.name}`;
        tools[local] = {
          risky: true,
          source: 'mcp',
          description: `[MCP ${server.name}] ${t.description || t.name}`,
          parameters: t.inputSchema || { type: 'object', properties: {}, required: [] },
          async run(args) {
            const result = await rpc(server, 'tools/call', { name: t.name, arguments: args || {} });
            return toolResultText(result);
          },
        };
      }
      report.push({ server: server.name, tools: remote.length, ok: true });
    } catch (err) {
      report.push({ server: server.name, tools: 0, ok: false, error: err.message });
      if (onError) onError(err);
    }
  }
  return { tools, report };
}
