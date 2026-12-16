import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

export function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'image/png';
}

export async function toDataUrl(source, { root = process.cwd(), timeoutMs = 20000 } = {}) {
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`image fetch failed (${res.status})`);
    const type = res.headers.get('content-type') || 'image/png';
    if (!type.startsWith('image/')) throw new Error(`that URL is ${type}, not an image`);
    const buf = Buffer.from(await res.arrayBuffer());
    return { dataUrl: `data:${type};base64,${buf.toString('base64')}`, bytes: buf.length, type, local: null };
  }
  const abs = path.resolve(root, source);
  if (!fs.existsSync(abs)) throw new Error(`no such image: ${source}`);
  const buf = fs.readFileSync(abs);
  if (buf.length > 8 * 1024 * 1024) throw new Error('image is larger than 8MB');
  const type = mimeFor(abs);
  return { dataUrl: `data:${type};base64,${buf.toString('base64')}`, bytes: buf.length, type, local: abs };
}

/** Offline text extraction when no vision model is available. */
export function tesseractOcr(file, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    execFile('tesseract', [file, 'stdout'], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      const text = String(stdout || '').trim();
      resolve(text ? text : null);
    });
  });
}

/**
 * Ask a vision-capable model about an image.
 * Tries the configured vision model, then the main model, then fallbacks,
 * and finally falls back to local tesseract OCR when only text is needed.
 */
export async function lookAtImage({ config, source, question = 'Describe this image in detail.', root = process.cwd() }) {
  const { dataUrl, bytes, type, local } = await toDataUrl(source, { root });
  const chain = [...new Set([config.visionModel, config.model, ...(config.fallbackModels || [])].filter(Boolean))];
  const errors = [];

  for (const model of chain) {
    try {
      const res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: question },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(90000),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(body).slice(0, 120)}`);
      const text = body.choices?.[0]?.message?.content || '';
      if (!text) throw new Error('empty answer');
      return { text, model, engine: 'vision-model', bytes, type };
    } catch (err) {
      errors.push(`${model}: ${err.message}`);
    }
  }

  if (local) {
    const ocr = await tesseractOcr(local);
    if (ocr) return { text: ocr, model: 'tesseract', engine: 'tesseract', bytes, type };
  }

  throw new Error(
    'no vision model answered (' +
      errors.join(' | ') +
      '). Set a multimodal model, e.g. stew-code config set visionModel=gpt-4o, or install tesseract for offline OCR.',
  );
}
