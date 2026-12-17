// Plans, free tier and subscription for Stew Code.
// Free works with no account at all. Paid plans unlock premium models and
// higher limits; checkout links come from config or environment so they can be
// pointed at any Paystack (or Stripe) page without a code change.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LICENSE_PATH = path.join(os.homedir(), '.stewcode', 'license.json');

export const PLANS = [
  {
    id: 'free',
    label: 'Free',
    ngn: 0,
    models: 'Free models: Stew Free (no key), Ollama or any local model, plus free tiers of Groq, Gemini, Cerebras and OpenRouter',
    limits: 'Unlimited local use. Stew Free is rate limited by the network (about one reply every 45s).',
  },
  {
    id: 'pro',
    label: 'Pro',
    ngn: 4900,
    models: 'Everything in Free, plus stew-smart and stew-auto routing, long heavy tasks and priority queue',
    limits: 'Daily fair-use cap, higher step budget, diff review included',
  },
  {
    id: 'business',
    label: 'Business',
    ngn: 14900,
    models: 'Everything in Pro, plus team seats, shared memory and priority support',
    limits: 'Higher concurrency for swarm runs',
  },
];

export function readLicense() {
  try {
    return JSON.parse(fs.readFileSync(LICENSE_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function writeLicense(lic) {
  fs.mkdirSync(path.dirname(LICENSE_PATH), { recursive: true });
  fs.writeFileSync(LICENSE_PATH, JSON.stringify(lic, null, 2), { mode: 0o600 });
  return lic;
}

export function currentPlan() {
  const lic = readLicense();
  if (!lic || !lic.plan || lic.plan === 'free') return { plan: 'free', active: true };
  const expired = lic.expiresAt ? Date.parse(lic.expiresAt) < Date.now() : false;
  return { plan: expired ? 'free' : lic.plan, active: !expired, expiresAt: lic.expiresAt, expired };
}

export function checkoutUrl(planId, config = {}) {
  const map = {
    pro: config.paystackProLink || process.env.STEW_PAYSTACK_PRO_URL || '',
    business: config.paystackBusinessLink || process.env.STEW_PAYSTACK_BUSINESS_URL || '',
  };
  return map[planId] || '';
}

/**
 * Activate a plan. When a license endpoint is configured the key is verified
 * server side; otherwise it is stored locally and clearly marked unverified so
 * nobody is misled about what was checked.
 */
export async function activate(licenseKey, config = {}) {
  const endpoint = config.licenseEndpoint || process.env.STEW_LICENSE_ENDPOINT || '';
  if (endpoint) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ license: licenseKey }),
      signal: AbortSignal.timeout(20000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.plan) throw new Error(body.error || `license check failed (${res.status})`);
    return writeLicense({ plan: body.plan, license: licenseKey, verified: true, expiresAt: body.expiresAt || null, activatedAt: new Date().toISOString() });
  }
  return writeLicense({ plan: 'pro', license: licenseKey, verified: false, expiresAt: null, activatedAt: new Date().toISOString() });
}

export function planReport(config = {}) {
  const current = currentPlan();
  const lines = [];
  lines.push(`plan: ${current.plan}${current.expired ? ' (expired, back on free)' : ''}`);
  if (current.expiresAt) lines.push(`renews/expires: ${current.expiresAt}`);
  lines.push('');
  for (const p of PLANS) {
    const price = p.ngn ? `NGN ${p.ngn.toLocaleString()}/month` : 'free forever';
    const url = p.ngn ? checkoutUrl(p.id, config) : '';
    lines.push(`${p.id === current.plan ? '*' : ' '} ${p.label} — ${price}`);
    lines.push(`    models: ${p.models}`);
    lines.push(`    limits: ${p.limits}`);
    if (p.ngn) lines.push(`    checkout: ${url || 'not configured (set paystackProLink with: stew-code config set paystackProLink=<url>)'}`);
  }
  return lines.join('\n');
}
