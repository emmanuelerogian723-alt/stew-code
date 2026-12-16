// Voice input: record a clip, transcribe it, hand the text to the agent.
// Nothing is invented: if no recorder or no speech backend is available the
// caller gets a precise error instead of a fake transcript.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execSync } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

function has(bin) {
  try {
    execSync(`command -v ${bin}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function recorder() {
  if (has('arecord')) return { bin: 'arecord', args: (file, seconds) => ['-q', '-f', 'S16_LE', '-r', '16000', '-c', '1', '-d', String(seconds), file], ext: 'wav' };
  if (has('sox')) return { bin: 'sox', args: (file, seconds) => ['-q', '-d', '-r', '16000', '-c', '1', '-b', '16', file, 'trim', '0', String(seconds)], ext: 'wav' };
  if (has('ffmpeg')) return { bin: 'ffmpeg', args: (file, seconds) => ['-y', '-loglevel', 'error', '-f', 'alsa', '-i', 'default', '-t', String(seconds), '-ar', '16000', '-ac', '1', file], ext: 'wav' };
  return null;
}

export function speechBackends(config = {}) {
  const list = [];
  if (process.env.GROQ_API_KEY) list.push({ id: 'groq', url: 'https://api.groq.com/openai/v1/audio/transcriptions', key: process.env.GROQ_API_KEY, model: 'whisper-large-v3-turbo' });
  if (process.env.OPENAI_API_KEY) list.push({ id: 'openai', url: 'https://api.openai.com/v1/audio/transcriptions', key: process.env.OPENAI_API_KEY, model: 'whisper-1' });
  if (config.sttUrl && config.sttKey) list.push({ id: 'custom', url: config.sttUrl, key: config.sttKey, model: config.sttModel || 'whisper-1' });
  if (has('whisper')) list.push({ id: 'local-whisper', local: true });
  return list;
}

export async function transcribeFile(file, config = {}) {
  const backends = speechBackends(config);
  if (!backends.length) {
    throw new Error(
      'no speech backend available. Set GROQ_API_KEY or OPENAI_API_KEY, or install the local whisper CLI (pip install openai-whisper).',
    );
  }
  const errors = [];
  for (const backend of backends) {
    try {
      if (backend.local) {
        const { stdout } = await run('whisper', [file, '--model', 'base', '--output_format', 'txt', '--output_dir', path.dirname(file)], { timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
        const txtFile = file.replace(/\.[^.]+$/, '.txt');
        const text = fs.existsSync(txtFile) ? fs.readFileSync(txtFile, 'utf8') : stdout;
        if (text && text.trim()) return { text: text.trim(), backend: backend.id };
        throw new Error('empty transcript');
      }
      const form = new FormData();
      const buf = fs.readFileSync(file);
      form.append('file', new Blob([buf]), path.basename(file));
      form.append('model', backend.model);
      const res = await fetch(backend.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${backend.key}` },
        body: form,
        signal: AbortSignal.timeout(180000),
      });
      const body = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 160)}`);
      const parsed = JSON.parse(body);
      const text = (parsed.text || '').trim();
      if (!text) throw new Error('empty transcript');
      return { text, backend: backend.id };
    } catch (err) {
      errors.push(`${backend.id}: ${err.message}`);
    }
  }
  throw new Error('transcription failed — ' + errors.join(' | '));
}

/** Record for N seconds then transcribe. */
export async function recordAndTranscribe({ seconds = 6, config = {}, onStatus = () => {} } = {}) {
  const rec = recorder();
  if (!rec) throw new Error('no audio recorder found. Install alsa-utils (arecord), sox or ffmpeg.');
  const file = path.join(os.tmpdir(), `stew-voice-${Date.now()}.${rec.ext}`);
  onStatus(`recording ${seconds}s — speak now`);
  try {
    await run(rec.bin, rec.args(file, seconds), { timeout: (seconds + 15) * 1000 });
  } catch (err) {
    const msg = String(err.stderr || err.message || '');
    if (/no such file|Input\/output error|cannot open|Device or resource busy|default/i.test(msg)) {
      throw new Error('no microphone available in this environment. Voice input needs a machine with an audio input device.');
    }
    throw new Error('recording failed: ' + msg.split('\n')[0]);
  }
  if (!fs.existsSync(file) || fs.statSync(file).size < 1000) throw new Error('recording produced no audio');
  onStatus('transcribing');
  const result = await transcribeFile(file, config);
  try { fs.unlinkSync(file); } catch {}
  return result;
}

export function voiceCapabilities(config = {}) {
  return {
    recorder: recorder()?.bin || null,
    backends: speechBackends(config).map((b) => b.id),
  };
}
