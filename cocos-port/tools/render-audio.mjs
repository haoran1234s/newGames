import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { soundFile, soundVariants } from '../assets/scripts/view/audio-catalog.ts';
import { normalizeAudioFile } from './normalize-audio.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'assets/game-art/audio');
const sfx = join(out, 'sfx');

const require = createRequire(import.meta.url);
if (!process.env.EDGE_PATH) {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(chrome)) process.env.EDGE_PATH = chrome;
}
const { openPage } = require('../../claw-machine-demo/test/cdp.js');

function pcm(audio) {
  const left = audio.getChannelData(0);
  const right = audio.getChannelData(1);
  let samples = audio.length;
  while (samples > 1 && Math.max(Math.abs(left[samples - 1]), Math.abs(right[samples - 1])) < 0.00018) --samples;
  samples = Math.min(audio.length, samples + Math.round(audio.sampleRate * 0.015));
  const result = new Int16Array(samples * 2);
  for (let i = 0; i < samples; ++i) {
    const offset = 2 * i;
    result[offset] = Math.round(Math.max(-1, Math.min(1, left[i])) * 32767);
    result[offset + 1] = Math.round(Math.max(-1, Math.min(1, right[i])) * 32767);
  }
  const bytes = new Uint8Array(result.buffer);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}

function encode(data, rate, kbps, dest) {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(rate), '-ac', '2',
    '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', kbps, '-map_metadata', '-1', dest], {
    input: Buffer.from(data, 'base64'), encoding: 'utf8',
  });
  if (result.error || result.status !== 0) throw result.error ?? new Error(result.stderr);
}

const onlyArg = process.argv.find(arg => arg.startsWith('--only='));
const selected = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',')) : null;

const page = await openPage('about:blank', { port: 9337 });
try {
  await renderEffects();
} finally {
  page.close();
}

async function renderEffects() {
  mkdirSync(sfx, { recursive: true });
  const audioSource = readFileSync(join(root, 'assets/scripts/view/audio.ts'), 'utf8');
  const synth = stripTypeScriptTypes(audioSource, { mode: 'transform' });
  const effects = [...audioSource.matchAll(/^\s*case '([a-zA-Z]+)':/gm)].map(match => match[1]);
  if (!effects.length || new Set(effects).size !== effects.length) throw new Error('Invalid sound catalog');
  const uri = 'data:text/javascript;base64,' + Buffer.from(synth).toString('base64');
  await page.evaluate(`(async () => {
    const { Sfx } = await import(${JSON.stringify(uri)});
    window.renderEffect = async (name, arg) => {
      const ctx = new OfflineAudioContext(2, 64000, 32000);
      ctx.resume = () => Promise.resolve();
      const Original = window.AudioContext, random = Math.random;
      let seed = 10393;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      try {
        window.AudioContext = function () { return ctx; };
        new Sfx({ getItem: () => '0' }).play(name, arg);
      } finally {
        window.AudioContext = Original;
        Math.random = random;
      }
      return (${pcm.toString()})(await ctx.startRendering());
    };
  })()`);
  const skipNorm = process.argv.includes('--no-normalize');
  let count = 0;
  let normalized = 0;
  const rendered = new Set();
  for (const name of effects) {
    for (const arg of soundVariants[name] ?? [0]) {
      const file = soundFile(name, arg);
      if (selected && !selected.has(file)) continue;
      const dest = join(sfx, file + '.mp3');
      encode(await page.evaluate(`renderEffect(${JSON.stringify(name)}, ${arg})`), 32000, '64k', dest);
      if (!skipNorm && normalizeAudioFile(dest, 'sfx', { rate: 32000, kbps: '64k', channels: 2 }).changed) {
        ++normalized;
      }
      ++count;
      rendered.add(file);
    }
  }
  const fileCount = readdirSync(sfx).filter(file => file.endsWith('.mp3')).length;
  if (selected) {
    const missing = [...selected].filter(file => !rendered.has(file));
    if (missing.length) throw new Error(`Unknown effect files: ${missing.join(', ')}`);
  } else if (fileCount !== count) {
    throw new Error(`Expected ${count} effects, found ${fileCount}`);
  }
  console.log(`Rendered ${count} MP3s (normalized ${normalized}).`);
}
