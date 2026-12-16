import { makeTools, toolSchemas } from './tools.js';
import { makeWebTools } from './webtools.js';

/**
 * Stew Code as an MCP server over stdio.
 * Any MCP client (Cursor, Claude Desktop, Zed, other agents) can plug in:
 *   command: stew-code
 *   args: ["mcp-serve"]
 * Read-only by default. Set STEW_MCP_ALLOW_WRITE=1 to allow edits and shell.
 */

export function buildServerTools({ root = process.cwd(), config, allowWrite = false }) {
  const local = makeTools({ root, verifyCommand: config?.verifyCommand || '' });
  const web = config ? makeWebTools({ root, config }) : {};
  const all = { ...local, ...web };
  const exposed = {};
  for (const [name, tool] of Object.entries(all)) {
    if (tool.risky && !allowWrite) continue;
    exposed[name] = tool;
  }
  return exposed;
}

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}

function fail(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');
}

export function startMcpServer({ root = process.cwd(), config, allowWrite = process.env.STEW_MCP_ALLOW_WRITE === '1' } = {}) {
  const tools = buildServerTools({ root, config, allowWrite });
  const schemas = toolSchemas(tools);
  let buffer = '';

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', async (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const text = line.trim();
      if (!text) continue;
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        continue;
      }
      const { id, method, params } = msg;
      try {
        if (method === 'initialize') {
          reply(id, {
            protocolVersion: params?.protocolVersion || '2025-03-26',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'stew-code', version: '0.5.0' },
          });
        } else if (method === 'notifications/initialized' || method === 'initialized') {
          /* notification, no reply */
        } else if (method === 'tools/list') {
          reply(id, { tools: schemas });
        } else if (method === 'tools/call') {
          const name = params?.name;
          const tool = tools[name];
          if (!tool) {
            fail(id, -32602, `unknown tool: ${name}`);
            continue;
          }
          const out = await tool.run(params?.arguments || {});
          reply(id, { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] });
        } else if (method === 'ping') {
          reply(id, {});
        } else {
          fail(id, -32601, `unsupported method: ${method}`);
        }
      } catch (err) {
        fail(id, -32000, err.message);
      }
    }
  });

  process.stderr.write(`stew-code mcp server ready (${schemas.length} tools, ${allowWrite ? 'read-write' : 'read-only'})\n`);
  return new Promise((resolve) => {
    process.stdin.on('end', () => resolve(0));
  });
}
