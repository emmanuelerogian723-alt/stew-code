import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Task state machine with persisted, resumable sessions. */

export const STATES = [
  'IDLE',
  'INITIALIZING',
  'ANALYZING',
  'PLANNING',
  'APPROVAL_REQUIRED',
  'EXECUTING',
  'VERIFYING',
  'REVIEWING',
  'COMPLETED',
  'PAUSED',
  'FAILED',
  'CANCELLED',
  'BUDGET_EXHAUSTED',
  'WAITING_FOR_USER',
];

const TRANSITIONS = {
  IDLE: ['INITIALIZING', 'CANCELLED'],
  INITIALIZING: ['ANALYZING', 'FAILED', 'CANCELLED'],
  ANALYZING: ['PLANNING', 'EXECUTING', 'COMPLETED', 'FAILED', 'CANCELLED'],
  PLANNING: ['APPROVAL_REQUIRED', 'EXECUTING', 'FAILED', 'CANCELLED'],
  APPROVAL_REQUIRED: ['EXECUTING', 'WAITING_FOR_USER', 'CANCELLED'],
  EXECUTING: ['VERIFYING', 'REVIEWING', 'COMPLETED', 'FAILED', 'PAUSED', 'BUDGET_EXHAUSTED', 'CANCELLED'],
  VERIFYING: ['REVIEWING', 'EXECUTING', 'FAILED', 'BUDGET_EXHAUSTED', 'CANCELLED'],
  REVIEWING: ['COMPLETED', 'EXECUTING', 'FAILED', 'CANCELLED'],
  PAUSED: ['EXECUTING', 'CANCELLED'],
  WAITING_FOR_USER: ['EXECUTING', 'CANCELLED'],
  FAILED: ['EXECUTING', 'CANCELLED'],
  BUDGET_EXHAUSTED: ['EXECUTING', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

export function tasksDir(root = process.cwd()) {
  return path.join(root, '.stewcode', 'tasks');
}

export class TaskStore {
  constructor({ root = process.cwd(), id = null } = {}) {
    this.root = root;
    this.id = id || 'task_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    this.file = path.join(tasksDir(root), this.id + '.json');
    this.state = 'IDLE';
    this.record = { id: this.id, state: 'IDLE', createdAt: new Date().toISOString(), history: [] };
  }

  static list(root = process.cwd()) {
    const dir = tasksDir(root);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  static latest(root = process.cwd()) {
    return TaskStore.list(root)[0] || null;
  }

  static load(root, id) {
    const file = path.join(tasksDir(root), id + '.json');
    if (!fs.existsSync(file)) throw new Error('no such task: ' + id);
    const store = new TaskStore({ root, id });
    store.record = JSON.parse(fs.readFileSync(file, 'utf8'));
    store.state = store.record.state;
    return store;
  }

  transition(to, detail = '') {
    if (!STATES.includes(to)) throw new Error('unknown state ' + to);
    if (this.state !== to && !canTransition(this.state, to) && this.record.history.length) {
      throw new Error('illegal transition ' + this.state + ' -> ' + to);
    }
    this.state = to;
    this.record.state = to;
    this.record.history = [...(this.record.history || []), { state: to, at: new Date().toISOString(), detail: String(detail).slice(0, 300) }];
    this.record.updatedAt = new Date().toISOString();
    this.save();
    return this;
  }

  update(patch = {}) {
    Object.assign(this.record, patch);
    this.record.updatedAt = new Date().toISOString();
    this.save();
    return this;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.record, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
