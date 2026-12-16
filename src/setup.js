import readline from 'node:readline/promises';
import { PRESETS, detectProvider, listModels, rankModels } from './providers.js';

const BOX = (lines) => {
  const width = Math.max(...lines.map((l) => l.length)) + 4;
  const top = '╭' + '─'.repeat(width) + '╮';
  const bottom = '╰' + '─'.repeat(width) + '╯';
  const body = lines.map((l) => '│  ' + l.padEnd(width - 3) + '│');
  return [top, ...body, bottom].join('\n');
};

export function setupIntro() {
  return BOX([
    'STEW CODE  ·  connect a model',
    '',
    'Paste an API key from any provider.',
    'Stew Code finds the endpoint and lists',
    'the models you can use.',
    '',
    'Stew Cloud · OpenAI · Groq · OpenRouter',
    'DeepSeek · Together · Mistral · Ollama',
  ]);
}

export async function runSetup({ argv = [], config, ui, saveConfig }) {
  const interactive = Boolean(process.stdin.isTTY);
  const rl = interactive ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ask = (q) => (rl ? rl.question(q) : Promise.resolve(''));
  try {
    let key = argv.join(' ').replace(/^--key[=\s]*/, '').trim() || process.env.STEW_API_KEY || '';

    process.stdout.write('\n' + setupIntro() + '\n\n');

    if (!key) {
      if (!interactive) {
        process.stdout.write('usage: stew-code setup <api-key>\n');
        return 1;
      }
      key = (await ask('API key: ')).trim();
    }
    if (!key) {
      ui.error('no key entered');
      return 1;
    }

    let preset = detectProvider(key, '');
    let baseUrl = preset?.baseUrl || '';
    if (!preset && !interactive) {
      ui.error('could not recognise that key; pass a base URL with: stew-code setup <key> --url <base>');
      return 1;
    }
    if (!preset) {
      process.stdout.write('\nCould not recognise that key.\n');
      PRESETS.forEach((p, i) => process.stdout.write(`  ${i + 1}. ${p.label}  ${p.baseUrl}\n`));
      const pick = (await ask('Pick a provider number, or paste a base URL: ')).trim();
      if (/^\d+$/.test(pick)) {
        preset = PRESETS[Number(pick) - 1];
        baseUrl = preset?.baseUrl || '';
      } else {
        baseUrl = pick;
        preset = detectProvider('', baseUrl);
      }
      if (!baseUrl) {
        ui.error('no endpoint selected');
        return 1;
      }
    }

    process.stdout.write(`\nprovider: ${preset?.label || 'custom'}  ${baseUrl}\n`);
    process.stdout.write('fetching models…\n');

    let models = [];
    try {
      models = await listModels({ baseUrl, apiKey: key });
    } catch (err) {
      process.stdout.write('could not list models: ' + err.message + '\n');
    }

    let model = preset?.model || '';
    if (models.length) {
      const ranked = rankModels(models).slice(0, 12);
      process.stdout.write('\nmodels available:\n');
      ranked.forEach((m, i) => process.stdout.write(`  ${String(i + 1).padStart(2)}. ${m}\n`));
      const pick = (await ask(`\nChoose a model [1-${ranked.length}] (Enter for 1): `)).trim();
      const idx = pick ? Number(pick) - 1 : 0;
      model = ranked[Number.isInteger(idx) && idx >= 0 && idx < ranked.length ? idx : 0];
    } else if (!model) {
      model = (await ask('Model name: ')).trim();
    }

    if (!model) {
      ui.error('no model selected');
      return 1;
    }

    saveConfig({ apiKey: key, baseUrl, model, provider: preset?.id || 'custom' });
    process.stdout.write('\nconnected: ' + baseUrl + '\nmodel: ' + model + '\n');
    process.stdout.write('\nready. try:\n  stew-code "create a hello world flask app"\n  stew-code --plan "refactor src/api.js"\n  stew-code\n');
    return 0;
  } finally {
    if (rl) rl.close();
  }
}
