import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CONFIG_DIR = path.join(os.homedir(), '.stewcode');
export const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

export const DEFAULTS = {
  baseUrl: 'https://stew-cloud.vercel.app/api/v1',
  model: 'stew-auto',
  smallModel: 'stew-fast',
  budgetUsd: 0,
  maxSteps: 500,
  compactAfter: 30,
  continuations: 8,
  maxOutputChars: 12000,
  autoApprove: false,
  verifyCommand: '',
  theme: 'mango',
  autoCommit: false,
  visionModel: '',
  sandbox: 'auto',
  searxUrl: '',
  freeFallback: true,
  approvalMode: 'auto',
  strongModel: '',
  review: true,
  reviewModel: '',
  fallbackModels: [],
};

// Rough per-million-token prices, only used for the local budget meter.
const PRICES = {
  'stew-fast': { in: 0.1, out: 0.3 },
  'stew-smart': { in: 0.5, out: 1.5 },
  'stew-auto': { in: 0.3, out: 0.9 },
  default: { in: 0.5, out: 1.5 },
};

export function priceFor(model) {
  return PRICES[model] || PRICES.default;
}

export function costUsd(model, usage) {
  if (!usage) return 0;
  const p = priceFor(model);
  const inTok = usage.prompt_tokens || 0;
  const outTok = usage.completion_tokens || 0;
  return (inTok * p.in + outTok * p.out) / 1_000_000;
}

export function readConfigFile(file = CONFIG_PATH) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function packageVersion() {
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

export function loadConfig(env = process.env, file = CONFIG_PATH) {
  const disk = readConfigFile(file);
  const apiKey =
    env.STEW_API_KEY ||
    env.OPENAI_API_KEY ||
    disk.apiKey ||
    '';
  const baseUrl =
    env.STEW_BASE_URL ||
    env.OPENAI_BASE_URL ||
    disk.baseUrl ||
    DEFAULTS.baseUrl;
  const cfg = {
    ...DEFAULTS,
    ...disk,
    apiKey,
    baseUrl: baseUrl.replace(/\/+$/, ''),
    model: env.STEW_MODEL || disk.model || DEFAULTS.model,
    budgetUsd: Number(env.STEW_BUDGET || disk.budgetUsd || DEFAULTS.budgetUsd),
    maxSteps: Number(env.STEW_MAX_STEPS || disk.maxSteps || DEFAULTS.maxSteps),
    hardBudget: String(env.STEW_HARD_BUDGET || disk.hardBudget || 'false') === 'true',
    continuations: Number(env.STEW_CONTINUATIONS || disk.continuations || 4),
    autoApprove: String(env.STEW_AUTO_APPROVE || disk.autoApprove || '').toLowerCase() === 'true',
    verifyCommand: env.STEW_VERIFY || disk.verifyCommand || '',
    autoCommit: String(env.STEW_COMMIT || disk.autoCommit || '').toLowerCase() === 'true',
    autoUpdate: String(env.STEW_AUTO_UPDATE || disk.autoUpdate || '').toLowerCase() === 'true',
    visionModel: env.STEW_VISION_MODEL || disk.visionModel || '',
    sandbox: env.STEW_SANDBOX || disk.sandbox || 'auto',
    approvalMode: env.STEW_APPROVAL || disk.approvalMode || (String(env.STEW_AUTO_APPROVE || disk.autoApprove || '').toLowerCase() === 'true' ? 'trusted' : 'ask'),
    strongModel: env.STEW_STRONG_MODEL || disk.strongModel || '',
    review: String(env.STEW_REVIEW || (disk.review === false ? 'false' : 'true')).toLowerCase() !== 'false',
    reviewModel: env.STEW_REVIEW_MODEL || disk.reviewModel || '',
    version: packageVersion(),
    fallbackModels: (env.STEW_FALLBACK
      ? String(env.STEW_FALLBACK).split(',')
      : Array.isArray(disk.fallbackModels)
        ? disk.fallbackModels
        : []
    )
      .map((m) => String(m).trim())
      .filter(Boolean),
  };

  // 0.10.0: approvals no longer interrupt by default. Older configs saved
  // 'ask'/'manual' as the implicit default; treat that as auto once, then
  // remember the explicit choice from now on.
  if (!disk.approvalChosen && (cfg.approvalMode === 'ask' || cfg.approvalMode === 'manual')) {
    cfg.approvalMode = 'auto';
  }
  return cfg;
}

export function saveConfig(patch, file = CONFIG_PATH) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const next = { ...readConfigFile(file), ...patch };
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  return next;
}

export function maskKey(key) {
  if (!key) return 'not set';
  if (key.length <= 10) return 'set';
  return key.slice(0, 6) + '...' + key.slice(-4);
}
