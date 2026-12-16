import fs from 'node:fs';
import path from 'node:path';

export function snapshotsDir(root) {
  return path.join(root, '.stewcode', 'snapshots');
}

/** Records the original bytes of every file an agent is about to modify. */
export class Snapshot {
  constructor(root, label = 'task') {
    this.root = root;
    this.label = label;
    this.id = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    this.dir = path.join(snapshotsDir(root), this.id);
    this.files = [];
  }

  add(rel) {
    if (this.files.some((f) => f.rel === rel)) return;
    const abs = path.join(this.root, rel);
    const existed = fs.existsSync(abs);
    fs.mkdirSync(this.dir, { recursive: true });
    if (existed) {
      const backup = path.join(this.dir, rel.replace(/[\/\\]/g, '__'));
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.copyFileSync(abs, backup);
      this.files.push({ rel, existed: true, backup: path.basename(backup) });
    } else {
      this.files.push({ rel, existed: false, backup: null });
    }
    this.flush();
  }

  flush() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(
      path.join(this.dir, 'manifest.json'),
      JSON.stringify({ id: this.id, label: this.label, root: this.root, files: this.files }, null, 2),
    );
  }

  get size() {
    return this.files.length;
  }
}

export function listSnapshots(root) {
  const dir = snapshotsDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => fs.existsSync(path.join(dir, name, 'manifest.json')))
    .sort()
    .reverse()
    .map((name) => {
      const m = JSON.parse(fs.readFileSync(path.join(dir, name, 'manifest.json'), 'utf8'));
      return { id: m.id, label: m.label, files: m.files.length, createdAt: m.id };
    });
}

/** Restore every file recorded in a snapshot, deleting files that did not exist before. */
export function restoreSnapshot(root, id) {
  const dir = path.join(snapshotsDir(root), id);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error(`no snapshot ${id}`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const restored = [];
  for (const f of manifest.files) {
    const abs = path.join(root, f.rel);
    if (f.existed && f.backup) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.copyFileSync(path.join(dir, f.backup), abs);
      restored.push(f.rel);
    } else if (!f.existed && fs.existsSync(abs)) {
      fs.rmSync(abs, { force: true });
      restored.push(`${f.rel} (removed)`);
    }
  }
  return restored;
}
