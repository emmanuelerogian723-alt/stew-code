/** Permission levels. Every tool carries one, and the policy decides allow / ask / deny. */

export const LEVELS = ['READ', 'SAFE', 'MODIFY', 'EXECUTE', 'PRIVILEGED'];

const TOOL_LEVEL = {
  read_file: 'READ',
  list_dir: 'READ',
  grep: 'READ',
  recall: 'READ',
  list_shots: 'READ',
  web_search: 'READ',
  web_fetch: 'READ',
  web_design: 'READ',
  look_at_image: 'READ',
  screenshot: 'MODIFY',
  remember: 'MODIFY',
  write_file: 'MODIFY',
  edit_file: 'MODIFY',
  create_skill: 'MODIFY',
  run_bash: 'EXECUTE',
  verify: 'EXECUTE',
  swarm: 'EXECUTE',
  delegate: 'EXECUTE',
  ship: 'PRIVILEGED',
};

export function levelFor(toolName) {
  const name = String(toolName || '');
  if (TOOL_LEVEL[name]) return TOOL_LEVEL[name];
  if (name.startsWith('skill_')) return 'MODIFY';
  if (name.startsWith('mcp__')) return 'EXECUTE';
  return 'MODIFY';
}

/**
 * Two modes, and the old names still work.
 *  auto   - run everything: installs, shell, git, writes, privileged. Stop asking.
 *  manual - read freely, ask before any write, command or privileged action.
 *  safe   - read only; refuse everything that writes or runs.
 * ask is an alias for manual, trusted is an alias for auto.
 */
export const MODES = ['auto', 'manual', 'safe'];

export function normaliseMode(mode) {
  const m = String(mode || 'manual').toLowerCase();
  if (m === 'trusted' || m === 'yolo' || m === 'auto') return 'auto';
  if (m === 'safe' || m === 'read' || m === 'readonly') return 'safe';
  return 'manual';
}

export function decide({ tool, mode = 'manual' }) {
  const level = levelFor(tool);
  const m = normaliseMode(mode);
  if (level === 'READ') return 'allow';
  if (m === 'safe') return 'deny';
  if (m === 'auto') return 'allow';
  return 'ask';
}

export function describeMode(mode) {
  const m = normaliseMode(mode);
  if (m === 'safe') return 'safe: read-only, no writes, no shell';
  if (m === 'auto') return 'auto: installs, shell, writes and git run to the end without asking';
  return 'manual: every write, command and privileged action asks first';
}
