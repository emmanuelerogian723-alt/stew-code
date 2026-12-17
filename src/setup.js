import readline from 'node:readline/promises';
import { PRESETS, detectProvider, listModels, rankModels, writeKey } from './providers.js';

const BOX = (lines) => {
  const width = Math.max(...lines.map((l) => l.length)) + 4;
  const top = '╭' + '─'.repeat(width) + '╮';
  const bottom = '╰' + '─'.repeat(width) + '╯';
  const body = lines.map((l) => '│  ' + l.padEnd(width - 3) + '│');
  return [top, ...body, bottom].join('\n');
};

export function maskKey(key) {
  const k = String(key || '');
  if (!k) return '';
  if (k.length <= 12) return k.slice(0, 3) + '…';
  return k.slice(0, 8) + '…' + k.slice(-4);
}

export function setupIntro() {
  return BOX([
    'STEW CODE  ·  provider and model',
    '',
    'Paste a key, type a provider name or number,',
    'or paste a base URL.',
    '',
    'Press Enter to keep what is already connected.',
  ]);
}

function findPreset(input) {
  const key = String(input || '').toLowerCase().trim();
  if (!key) return null;
  return PRESETS.find((p) => p.id === key || String(p.label).toLowerCase() === key) || null;
}

function looksLikeKey(input) {
  return (
    /^(stew_live_|sk-|gsk_|sk-or-|csk-|fw_|xai-|pplx-|nvapi-|ghp_|github_pat_|AIza)/.test(input) ||
    (input.length > 24 && !input.includes(' ') && !input.includes('/'))
  );
}

function looksLikeUrl(input) {
  return /^https?:\/\//i.test(input) || /^localhost(:\d+)?/i.test(input);
}

function providerLabel(config) {
  const preset = detectProvider('', config.baseUrl || '');
  return preset ? preset.label : 'custom';
}

async function pickModel({ rl, baseUrl, apiKey, current, interactive }) {
  let models = [];
  try {
    models = await listModels({ baseUrl, apiKey });
  } catch (err) {
    const rejected = /40[13]/.test(err.message);
    const message = rejected ? 'the provider rejected that key. ' : 'could not list models. ';
    if (!interactive) throw new Error(message + err.message);
    process.stdout.write(message + err.message + '\n');
  }
  if (!models.length) {
    const typed = interactive ? (await rl.question('model name (Enter cancels): ')).trim() : '';
    return typed || current || '';
  }
  const ranked = rankModels(models).slice(0, 15);
  process.stdout.write('\nmodels:\n');
  ranked.forEach((m, i) => {
    process.stdout.write('  ' + String(i + 1).padStart(2) + '. ' + m + (m === current ? '  ← current' : '') + '\n');
  });
  if (!interactive) return current || ranked[0];
  const answer = (await rl.question('\nchoose a number, or press Enter to keep ' + (current || ranked[0]) + ': ')).trim();
  if (!answer) return current || ranked[0];
  const idx = Number(answer);
  if (Number.isInteger(idx) && idx >= 1 && idx <= ranked.length) return ranked[idx - 1];
  return ranked.find((m) => m.toLowerCase() === answer.toLowerCase()) || answer;
}

/**
 * One flow for connecting a provider and choosing a model.
 * Accepts a key, a provider name or number, or a base URL.
 * Pressing Enter keeps the current connection.
 */
export async function runSetup({ argv = [], config, ui, saveConfig }) {
  const interactive = Boolean(process.stdin.isTTY);
  const rl = interactive ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ask = async (q) => {
    try {
      return rl ? await rl.question(q) : '';
    } catch {
      return '';
    }
  };

  try {
    process.stdout.write('\n' + setupIntro() + '\n\n');
    if (config.baseUrl) {
      process.stdout.write(
        'connected: ' + providerLabel(config) + ' · ' + config.baseUrl + '\n' +
          'model    : ' + (config.model || 'not set') + ' · key ' + maskKey(config.apiKey) + '\n\n',
      );
    }

    let input = argv.join(' ').replace(/^--key[=\s]*/, '').trim();
    if (!input && process.env.STEW_API_KEY) input = process.env.STEW_API_KEY;
    if (!input && interactive) input = (await ask('provider, key or URL (Enter keeps current): ')).trim();

    if (!input) {
      if (!config.baseUrl || !config.apiKey) {
        process.stdout.write('usage: stew-code setup <key|provider|url>\n');
        return 1;
      }
      if (!interactive) {
        process.stdout.write('nothing changed\n');
        return 0;
      }
      const model = await pickModel({ rl, baseUrl: config.baseUrl, apiKey: config.apiKey, current: config.model, interactive });
      if (!model) {
        process.stdout.write('nothing changed\n');
        return 0;
      }
      saveConfig({ model });
      process.stdout.write('\nmodel: ' + model + '\n');
      return 0;
    }

    let preset = null;
    if (!looksLikeKey(input) && !looksLikeUrl(input)) {
      preset = /^\d+$/.test(input) ? PRESETS[Number(input) - 1] || null : findPreset(input);
      if (!preset) {
        process.stdout.write('\nproviders:\n');
        PRESETS.forEach((p, i) => process.stdout.write('  ' + String(i + 1).padStart(2) + '. ' + String(p.id).padEnd(12) + p.label + '\n'));
        if (!interactive) {
          ui.error('unknown provider: ' + input);
          return 1;
        }
        const pick = (await ask('\nchoose a number (Enter cancels): ')).trim();
        if (!pick) return 0;
        preset = /^\d+$/.test(pick) ? PRESETS[Number(pick) - 1] : findPreset(pick);
        if (!preset) {
          ui.error('unknown provider');
          return 1;
        }
      }
    }

    let apiKey = '';
    let baseUrl = '';
    let providerId = 'custom';

    if (preset) {
      baseUrl = preset.baseUrl || '';
      providerId = preset.id;
      const same = config.baseUrl === baseUrl && config.apiKey;
      if (preset.needsKey === false) {
        apiKey = same ? config.apiKey : 'local';
      } else if (same) {
        apiKey = config.apiKey;
        process.stdout.write('using the saved key for ' + preset.label + '\n');
      } else {
        apiKey = (await ask(preset.label + ' API key (' + (preset.hint || 'key') + '): ')).trim();
      }
      if (!baseUrl) {
        baseUrl = (await ask('base URL for ' + preset.label + ': ')).trim().replace(/\/+$/, '');
      }
      if (!baseUrl) {
        ui.error('that provider needs a base URL');
        return 1;
      }
    } else if (looksLikeUrl(input)) {
      baseUrl = input.replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(baseUrl)) baseUrl = 'http://' + baseUrl;
      const match = detectProvider('', baseUrl);
      providerId = match ? match.id : 'custom';
      apiKey = (await ask('API key (Enter for none): ')).trim() || 'local';
    } else {
      apiKey = input;
      const match = detectProvider(apiKey, '');
      if (match) {
        preset = match;
        baseUrl = match.baseUrl;
        providerId = match.id;
      } else {
        process.stdout.write('\ncould not recognise that key. providers:\n');
        PRESETS.forEach((p, i) => process.stdout.write('  ' + String(i + 1).padStart(2) + '. ' + String(p.id).padEnd(12) + p.label + '\n'));
        if (!interactive) {
          ui.error('could not recognise that key; try: stew-code setup openai');
          return 1;
        }
        const pick = (await ask('\nchoose a number, or paste a base URL: ')).trim();
        if (/^\d+$/.test(pick)) {
          preset = PRESETS[Number(pick) - 1];
          baseUrl = preset?.baseUrl || '';
          providerId = preset?.id || 'custom';
        } else if (pick) {
          baseUrl = pick.replace(/\/+$/, '');
          providerId = 'custom';
        }
        if (!baseUrl) {
          ui.error('no endpoint selected');
          return 1;
        }
      }
    }

    process.stdout.write('\nprovider: ' + (preset ? preset.label : providerId) + ' · ' + baseUrl + '\n');
    const currentModel = preset && preset.baseUrl === config.baseUrl ? config.model : '';
    const model = await pickModel({ rl, baseUrl, apiKey, current: currentModel, interactive });
    if (!model) {
      ui.error('no model selected');
      return 1;
    }

    // keep the per-provider key store in step, so `provider list` and
    // `provider use <id>` see the same credential this flow just saved
    if (apiKey && apiKey !== 'local') {
      try {
        writeKey(providerId, apiKey);
      } catch {
        /* key store is optional */
      }
    }
    saveConfig({ apiKey, baseUrl, model, provider: providerId });
    process.stdout.write('\nconnected: ' + (preset ? preset.label : providerId) + ' · ' + baseUrl + '\n');
    process.stdout.write('model    : ' + model + '\n');
    process.stdout.write('\nready. try:\n  stew-code "create a hello world flask app"\n  stew-code chat\n');
    return 0;
  } catch (err) {
    ui.error(err.message);
    return 1;
  } finally {
    if (rl) rl.close();
  }
}
