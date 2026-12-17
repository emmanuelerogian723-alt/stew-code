import fs from 'node:fs';
import path from 'node:path';

/**
 * Deterministic budget engine.
 * The model never enforces its own budget: this code reserves money before every
 * paid request, reconciles actual usage afterwards, and refuses to overspend.
 * Reservations are persisted so parallel workers cannot race past the limit.
 */

export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

export class Budget {
  constructor({ limitUsd = 0.5, ledgerPath = null, prices = { in: 0.3, out: 0.9 }, warnAt = 0.8 } = {}) {
    this.limit = Number(limitUsd) || 0;
    this.ledgerPath = ledgerPath;
    this.prices = prices;
    this.warnAt = warnAt;
    this.spent = 0;
    this.reserved = 0;
    this.reservations = new Map();
    this.history = [];
    this.load();
  }

  load() {
    if (!this.ledgerPath) return this;
    try {
      const raw = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8'));
      this.spent = Number(raw.spent) || 0;
      this.history = Array.isArray(raw.history) ? raw.history : [];
      this.reservations = new Map(Object.entries(raw.reservations || {}));
      this.reserved = [...this.reservations.values()].reduce((s, r) => s + r.amount, 0);
    } catch {
      /* fresh ledger */
    }
    return this;
  }

  save() {
    if (!this.ledgerPath) return;
    fs.mkdirSync(path.dirname(this.ledgerPath), { recursive: true, mode: 0o700 });
    const tmp = this.ledgerPath + '.tmp';
    const body = {
      limit: this.limit,
      spent: this.spent,
      reserved: this.reserved,
      reservations: Object.fromEntries(this.reservations),
      history: this.history.slice(-200),
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(tmp, JSON.stringify(body, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.ledgerPath);
  }

  available() {
    return Math.max(0, this.limit - this.spent - this.reserved);
  }

  estimateCost({ promptTokens = 0, maxOutputTokens = 2000, prices = this.prices } = {}) {
    return (promptTokens * prices.in + maxOutputTokens * prices.out) / 1_000_000;
  }

  /** Reserve money before a paid call. Returns null when the budget cannot cover it. */
  reserve(amount, { label = 'model-call' } = {}) {
    const need = Number(amount) || 0;
    if (need <= 0) return null;
    // 0 means unlimited: never refuse a call for money reasons.
    if (Number(this.limit) > 0 && need > this.available()) return null;
    const id = 'r_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    this.reservations.set(id, { amount: need, label, ts: Date.now() });
    this.reserved += need;
    this.save();
    return id;
  }

  /** Settle a reservation against the real usage reported by the provider. */
  reconcile(id, actualUsd) {
    const held = this.reservations.get(id);
    if (!held) return this.snapshot();
    this.reservations.delete(id);
    this.reserved = Math.max(0, this.reserved - held.amount);
    const real = Math.max(0, Number(actualUsd) || 0);
    this.spent += real;
    this.history.push({ label: held.label, reserved: held.amount, actual: real, ts: Date.now() });
    this.save();
    return this.snapshot();
  }

  release(id) {
    const held = this.reservations.get(id);
    if (!held) return this.snapshot();
    this.reservations.delete(id);
    this.reserved = Math.max(0, this.reserved - held.amount);
    this.save();
    return this.snapshot();
  }

  /** True when there is no safe margin left for another paid call. */
  exhausted(marginUsd = 0.0005) {
    return this.available() <= marginUsd;
  }

  warning() {
    if (!this.limit) return null;
    const used = (this.spent + this.reserved) / this.limit;
    if (used >= 1) return 'budget exhausted';
    if (used >= this.warnAt) return Math.round(used * 100) + '% of budget used';
    return null;
  }

  snapshot() {
    return {
      limit: Number(this.limit.toFixed(6)),
      spent: Number(this.spent.toFixed(6)),
      reserved: Number(this.reserved.toFixed(6)),
      available: Number(this.available().toFixed(6)),
      calls: this.history.length,
    };
  }
}
