import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { soundFile, soundVariants } from '../assets/scripts/view/audio-catalog.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'assets/game-art/audio');
const sfx = join(out, 'sfx');
const musicOnly = process.argv.includes('--music-only');

const require = createRequire(import.meta.url);
if (!process.env.EDGE_PATH) {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(chrome)) process.env.EDGE_PATH = chrome;
}
const { openPage } = require('../../claw-machine-demo/test/cdp.js');

function pcm(audio, trim, startFrame = 0) {
  const left = audio.getChannelData(0);
  const right = audio.getChannelData(1);
  let samples = audio.length;
  if (trim) {
    while (samples > 1 && Math.max(Math.abs(left[samples - 1]), Math.abs(right[samples - 1])) < 0.00018) --samples;
    samples = Math.min(audio.length, samples + Math.round(audio.sampleRate * 0.015));
  }
  const result = new Int16Array((samples - startFrame) * 2);
  for (let i = startFrame; i < samples; ++i) {
    const offset = 2 * (i - startFrame);
    result[offset] = Math.round(Math.max(-1, Math.min(1, left[i])) * 32767);
    result[offset + 1] = Math.round(Math.max(-1, Math.min(1, right[i])) * 32767);
  }
  const bytes = new Uint8Array(result.buffer);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}

async function compose() {
  const rate = 44100, beat = 60 / 75, loopBeats = 64;
  const ctx = new OfflineAudioContext(2, Math.round(2 * loopBeats * beat * rate), rate);
  const master = ctx.createGain();
  master.gain.value = 0.42;
  master.connect(ctx.destination);
  const hz = midi => 440 * 2 ** ((midi - 69) / 12);
  const notes = [
    [[0.5, 64], [2, 67]], [[0.5, 69], [2.5, 67]], [[0.5, 64], [2, 62]], [[1, 60]],
    [[0.5, 64], [2, 67]], [[0.5, 71], [2.5, 69]], [[0.5, 67], [2, 64]], [[1, 65], [2.5, 64]],
    [[0.5, 62], [2, 65]], [[0.5, 67], [2.5, 71]], [[0.5, 69], [2, 67]], [[1, 64]],
    [[0.5, 67], [2, 69]], [[0.5, 71], [2, 67]], [[0.5, 65], [2, 62]], [[0.5, 64], [2, 60]],
  ];
  const chords = [
    [48, 55, 59, 64], [45, 52, 55, 60], [41, 53, 57, 64], [43, 55, 60, 62],
    [48, 55, 59, 64], [43, 55, 59, 62], [45, 52, 55, 60], [41, 53, 57, 60],
    [38, 53, 57, 60], [43, 55, 59, 62], [45, 52, 55, 60], [48, 55, 59, 64],
    [41, 53, 57, 64], [43, 55, 59, 62], [38, 53, 57, 60], [48, 55, 60, 64],
  ];
  function sine(note, at, beats, volume, attack, release, pan) {
    const osc = ctx.createOscillator(), gain = ctx.createGain(), stereo = ctx.createStereoPanner();
    const start = at * beat, stop = (at + beats) * beat;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz(note), start);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + attack);
    gain.gain.linearRampToValueAtTime(volume * 0.72, stop - release);
    gain.gain.linearRampToValueAtTime(0, stop);
    stereo.pan.value = pan;
    osc.connect(gain).connect(stereo).connect(master);
    osc.start(start);
    osc.stop(stop);
  }
  // Start the next pass's first pad before the cut, just as at the start of the kept pass.
  for (let bar = 0; bar <= 2 * chords.length; ++bar) {
    const start = bar * 4, i = bar % chords.length;
    chords[i].forEach((note, voice) => {
      const at = Math.max(0, start - 0.5);
      sine(note, at, 5, voice === 0 ? 0.035 : 0.024, 0.9, 1, [0, -0.48, 0.4, -0.18][voice]);
    });
    notes[i].forEach(([offset, note]) => {
      const at = start + offset;
      sine(note, at, 1.65, 0.05, 0.16, 0.57, 0.12);
      sine(note + 12, at + 0.06, 1.1, 0.008, 0.18, 0.42, 0.27);
      sine(note, at + 0.6, 1.3, 0.009, 0.15, 0.58, -0.35);
    });
  }
  return ctx.startRendering();
}

function encode(data, rate, kbps, dest) {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(rate), '-ac', '2',
    '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', kbps, '-map_metadata', '-1', dest], {
    input: Buffer.from(data, 'base64'), encoding: 'utf8',
  });
  if (result.error || result.status !== 0) throw result.error ?? new Error(result.stderr);
}

const page = await openPage('about:blank', { port: 9337 });
try {
  if (!musicOnly) await renderEffects();
  encode(await page.evaluate(`(async () => {
    const rendered = await (${compose.toString()})();
    const start = rendered.length / 2;
    const edge = Math.round(rendered.sampleRate * 0.012);
    for (let ch = 0; ch < rendered.numberOfChannels; ++ch) {
      const samples = rendered.getChannelData(ch);
      for (let i = 0; i < edge; ++i) {
        const gain = 0.5 - 0.5 * Math.cos(Math.PI * i / edge);
        samples[start + i] *= gain;
        samples[rendered.length - 1 - i] *= gain;
      }
    }
    return (${pcm.toString()})(rendered, false, start);
  })()`), 44100, '96k', join(out, 'pond-parade.mp3'));
  console.log('Rendered the Pond Parade music loop.');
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
      return (${pcm.toString()})(await ctx.startRendering(), true);
    };
  })()`);
  let count = 0;
  for (const name of effects) {
    for (const arg of soundVariants[name] ?? [0]) {
      const dest = join(sfx, soundFile(name, arg) + '.mp3');
      encode(await page.evaluate(`renderEffect(${JSON.stringify(name)}, ${arg})`), 32000, '64k', dest);
      ++count;
    }
  }
  const fileCount = readdirSync(sfx).filter(file => file.endsWith('.mp3')).length;
  if (fileCount !== count) throw new Error(`Expected ${count} effects, found ${fileCount}`);
  console.log(`Rendered ${effects.length} sounds (${count} MP3s).`);
}
