import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { soundFile, soundVariants } from '../assets/scripts/view/audio-catalog.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'assets/game-art/audio');
const sfx = join(out, 'sfx');
const audioSource = readFileSync(join(root, 'assets/scripts/view/audio.ts'), 'utf8');
const synth = stripTypeScriptTypes(audioSource, { mode: 'transform' });
const effects = [...audioSource.matchAll(/^\s*case '([a-zA-Z]+)':/gm)].map(match => match[1]);
if (!effects.length || new Set(effects).size !== effects.length) throw new Error('Invalid sound catalog');

const require = createRequire(import.meta.url);
if (!process.env.EDGE_PATH) {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(chrome)) process.env.EDGE_PATH = chrome;
}
const { openPage } = require('../../claw-machine-demo/test/cdp.js');
mkdirSync(sfx, { recursive: true });

function pcm(audio, trim) {
  const left = audio.getChannelData(0);
  const right = audio.getChannelData(1);
  let samples = audio.length;
  if (trim) {
    while (samples > 1 && Math.max(Math.abs(left[samples - 1]), Math.abs(right[samples - 1])) < 0.00018) --samples;
    samples = Math.min(audio.length, samples + Math.round(audio.sampleRate * 0.015));
  }
  const result = new Int16Array(samples * 2);
  for (let i = 0; i < samples; ++i) {
    result[2 * i] = Math.round(Math.max(-1, Math.min(1, left[i])) * 32767);
    result[2 * i + 1] = Math.round(Math.max(-1, Math.min(1, right[i])) * 32767);
  }
  const bytes = new Uint8Array(result.buffer);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}

async function compose() {
  const rate = 44100, beat = 60 / 102, length = 64 * beat;
  const ctx = new OfflineAudioContext(2, Math.round(length * rate), rate);
  const hz = midi => 440 * 2 ** ((midi - 69) / 12);
  const notes = [
    [72, 76, 79, 81, 79, 76], [74, 79, 83, 81, 79, 74], [72, 76, 81, 84, 81, 76], [77, 76, 72, 69, 72, 74],
    [76, 79, 84, 86, 84, 79], [74, 77, 79, 83, 81, 79], [76, 81, 84, 83, 81, 76], [77, 81, 86, 84, 81, 77],
    [74, 77, 81, 86, 84, 81], [76, 79, 83, 88, 86, 83], [77, 81, 84, 81, 77, 76], [74, 79, 83, 86, 83, 79],
    [72, 76, 79, 84, 79, 76], [74, 77, 79, 83, 79, 74], [77, 81, 84, 89, 88, 84], [83, 81, 79, 77, 74, 71],
  ];
  const chords = [
    [48, 52, 55], [43, 47, 50], [45, 48, 52], [41, 45, 48],
    [48, 52, 55], [43, 47, 50], [45, 48, 52], [41, 45, 48],
    [38, 41, 45], [40, 43, 47], [41, 45, 48], [43, 47, 50],
    [48, 52, 55], [43, 47, 50], [41, 45, 48], [43, 47, 50],
  ];
  function hit(note, at, len, volume, wave, pan = 0, fall = 1) {
    const osc = ctx.createOscillator(), gain = ctx.createGain(), stereo = ctx.createStereoPanner();
    const start = at * beat, stop = Math.min(length, (at + len) * beat);
    osc.type = wave;
    osc.frequency.setValueAtTime(hz(note), start);
    if (fall !== 1) osc.frequency.exponentialRampToValueAtTime(hz(note) * fall, stop);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, stop);
    stereo.pan.value = pan;
    osc.connect(gain).connect(stereo).connect(ctx.destination);
    osc.start(start);
    osc.stop(stop);
  }
  for (let bar = 0; bar < 16; ++bar) {
    const start = bar * 4;
    const chord = chords[bar];
    notes[bar].forEach((note, i) => {
      const at = start + [0, 0.5, 1.25, 2, 2.65, 3.25][i];
      hit(note, at, i === 3 ? 0.8 : 0.55, 0.145, 'triangle', 0.13);
      hit(note + 12, at, 0.22, 0.03, 'sine', 0.28);
    });
    [0, 1.5, 2, 3.25].forEach((at, i) => {
      hit(chord[i === 2 ? 2 : 0], start + at, 0.56, i % 2 ? 0.075 : 0.12, 'triangle', -0.15);
    });
    [0.75, 1.75, 2.75, 3.5].forEach((at, i) => {
      hit(chord[i % 3] + 12, start + at, 0.45, 0.055, 'sine', -0.45);
      hit(chord[(i + 1) % 3] + 12, start + at, 0.37, 0.025, 'triangle', 0.4);
    });
    [0, 2, 2.75].forEach(at => hit(43, start + at, 0.22, 0.12, 'sine', 0, 0.49));
    [1, 3].forEach(at => hit(83, start + at, 0.11, 0.05, 'triangle', -0.23, 0.32));
    for (let i = 0; i < 4; ++i) hit(103, start + i + 0.5, 0.075, 0.024, 'square', 0.38, 0.83);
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
  encode(await page.evaluate(`(async () => (${pcm.toString()})(await (${compose.toString()})(), false))()`),
    44100, '96k', join(out, 'pond-parade.mp3'));
  const fileCount = readdirSync(sfx).filter(file => file.endsWith('.mp3')).length;
  if (fileCount !== count) throw new Error(`Expected ${count} effects, found ${fileCount}`);
  console.log(`Rendered ${effects.length} sounds (${count} MP3s) and the Pond Parade music loop.`);
} finally {
  page.close();
}
