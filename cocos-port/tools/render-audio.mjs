import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { soundFile, soundVariants } from '../assets/scripts/view/audio-catalog.ts';
import { AUDIO_TIERS, evaluateAudio, measureAudio } from './normalize-audio.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'assets/game-art/audio');
// Web / 微信共用的成就片段，与 audio-playback.ts 的 playAccent 对齐。
const hits = [
  ['pinch', 'clamp', 0], ['precise', 'clamp', 1], ['land', 'deposit', 0], ['victory', 'win', 0],
  ...Array.from({ length: 7 }, (_, i) => [`lift-${i + 1}`, 'grab', i + 1]),
];

const require = createRequire(import.meta.url);
if (!process.env.EDGE_PATH) {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(chrome)) process.env.EDGE_PATH = chrome;
}
const { openPage } = require('../../claw-machine-demo/test/cdp.js');

function pcm(audio, stereo, trimLead) {
  const left = audio.getChannelData(0);
  const right = audio.numberOfChannels > 1 ? audio.getChannelData(1) : left;
  let samples = audio.length;
  while (samples > 1 && Math.max(Math.abs(left[samples - 1]), Math.abs(right[samples - 1])) < 0.00018) --samples;
  if (samples <= 1) throw new Error('Silent render; refusing to overwrite existing audio');
  samples = Math.min(audio.length, samples + Math.round(audio.sampleRate * 0.015));
  // 起音偏晚的乐谱裁掉前导静音：阈值取峰值的 -46 dB，起点前留 4ms 并做 2ms 淡入。
  let start = 0, fade = 0;
  if (trimLead) {
    const level = i => Math.max(Math.abs(left[i]), Math.abs(right[i]));
    let max = 0;
    for (let i = 0; i < samples; ++i) max = Math.max(max, level(i));
    let first = 0;
    while (first < samples - 1 && level(first) < max * 0.005) ++first;
    start = Math.max(0, first - Math.round(audio.sampleRate * 0.004));
    if (start) fade = Math.round(audio.sampleRate * 0.002);
    samples -= start;
  }
  const result = new Int16Array(samples * (stereo ? 2 : 1));
  const quantize = x => Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  for (let i = 0; i < samples; ++i) {
    const j = start + i, k = i < fade ? i / fade : 1;
    if (stereo) {
      result[2 * i] = quantize(left[j] * k);
      result[2 * i + 1] = quantize(right[j] * k);
    } else result[i] = quantize(.5 * (left[j] + right[j]) * k);
  }
  const bytes = new Uint8Array(result.buffer);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
}

// 短脉冲没有可靠的积分响度。主操作按峰值配平；普通短音共用预增益，保留原有强弱。
const shortPeaks = {
  drop: -17, clamp: -9, grab: -8, deposit: -10, eliminate: -6, starPop: -11,
  reel: -26, tap: -22, progressHit: -21, bonusTick: -20, tick: -10,
  // 操作与机关反馈：手机外放需听得清，但不盖过 grab / clamp。
  miss: -10, iceKick: -11, iceClink: -11, rock: -10.5, lotusFlip: -11, gardenNo: -12, honey: -11, iceBreak: -10,
  // 找对提示代替 deposit 播放，各槽统一峰值；主操作反馈 -11，其余 -12。
  pairHint: -11, slip: -11, shuffle: -11, unstash: -11, boing: -12, morph: -12, gardenPlace: -12,
};
function renderGain(dest, name, file) {
  const metrics = measureAudio(dest);
  const peak = metrics.truePeakDbtp;
  if (!Number.isFinite(peak) || peak < -60) throw new Error(`Invalid level: ${file}`);
  const tier = AUDIO_TIERS.sfx;
  const verdict = evaluateAudio(metrics, 'sfx', file + '.mp3');
  // 结算各声部先统一峰值，强弱层次由 effectLevel 控制，不被短音配平抹掉。
  if (name === 'starPop') {
    const target = { 'starPop-0': -8.5, 'starPop-1': -7.5, 'starPop-2': -6 }[file];
    return Math.min(target - peak, -18 - metrics.integratedLufs);
  }
  if (name.startsWith('win') || file === 'piggy-1') {
    return Math.min(-3.1 - peak, verdict.isShort ? Infinity : -16.4 - metrics.integratedLufs);
  }
  if (verdict.isShort) {
    const gain = name in shortPeaks ? shortPeaks[name] - peak : Math.min(tier.maxGainDb, -10 - peak);
    return verdict.belowCriticalFloor ? Math.max(gain, verdict.gainDb) : gain;
  }
  // 从原始 PCM 一次性配平，给 MP3 编码和游戏内叠音预留余量，避免多次有损转码。
  return Math.min(tier.maxTruePeak - 1.5 - peak, tier.targetLufs - 1.5 - metrics.integratedLufs);
}

function encode(data, rate, stereo, dest, gain = 0) {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(rate), '-ac', stereo ? '2' : '1',
    '-i', 'pipe:0', '-af', `volume=${gain.toFixed(2)}dB`, '-c:a', 'libmp3lame', '-b:a', stereo ? '96k' : '48k', '-map_metadata', '-1', dest], {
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
  const audioSource = readFileSync(join(root, 'assets/scripts/view/audio.ts'), 'utf8');
  const synth = stripTypeScriptTypes(audioSource, { mode: 'transform' });
  const effects = [...audioSource.matchAll(/^\s*case '([a-zA-Z]+)':/gm)].map(match => match[1]);
  if (!effects.length || new Set(effects).size !== effects.length) throw new Error('Invalid sound catalog');
  const uri = 'data:text/javascript;base64,' + Buffer.from(synth).toString('base64');
  await page.evaluate(`(async () => {
    const { Sfx } = await import(${JSON.stringify(uri)});
    window.renderEffect = async (name, arg) => {
      const ctx = new OfflineAudioContext(2, 64000, 32000);
      const Original = window.AudioContext, random = Math.random;
      let seed = 10393;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
      try {
        window.AudioContext = function () { return ctx; };
        new Sfx({ getItem: () => null }).synthesize(name, arg, 0);
      } finally {
        window.AudioContext = Original;
        Math.random = random;
      }
      return (${pcm.toString()})(await ctx.startRendering(), name === 'winConfetti', name === 'winBadge' || name === 'pairHint');
    };
  })()`);
  const skipNorm = process.argv.includes('--no-normalize');
  const jobs = effects.flatMap(name => (soundVariants[name] ?? [0]).map(arg => ({
    dir: 'sfx', file: soundFile(name, arg), name, arg,
  })));
  jobs.push(...hits.map(([file, name, arg]) => ({ dir: 'hits', file, name, arg })));
  // 先核对两套完整文件名，拒绝意外增加/遗漏资源。
  for (const dir of ['sfx', 'hits']) {
    const expected = new Set(jobs.filter(job => job.dir === dir).map(job => job.file + '.mp3'));
    const actual = readdirSync(join(out, dir)).filter(f => f.endsWith('.mp3'));
    const missing = [...expected].filter(f => !actual.includes(f) && !selected?.has(f.slice(0, -4)));
    if (missing.length || actual.some(f => !expected.has(f))) throw new Error(`Unexpected ${dir} catalog`);
  }
  if (selected) {
    const missing = [...selected].filter(file => !jobs.some(job => job.file === file));
    if (missing.length) throw new Error(`Unknown effect files: ${missing.join(', ')}`);
  }
  // 同乐谱只渲染一次，避免两次离线浮点计算的微小差异被 MP3 编码放大。
  const masters = new Map();
  const count = { sfx: 0, hits: 0 };
  let normalized = 0;
  for (const { dir, file, name, arg } of jobs) {
    if (selected && !selected.has(file)) continue;
    const dest = join(out, dir, file + '.mp3');
    const key = `${name}:${name === 'grab' && !arg ? 1 : arg}`;
    ++count[dir];
    if (masters.has(key)) {
      copyFileSync(masters.get(key), dest);
      continue;
    }
    const pcmData = await page.evaluate(`renderEffect(${JSON.stringify(name)}, ${arg})`);
    const stereo = name === 'winConfetti';
    encode(pcmData, 32000, stereo, dest);
    if (!skipNorm) {
      const gain = renderGain(dest, name, file);
      if (Math.abs(gain) >= .1) {
        encode(pcmData, 32000, stereo, dest, gain);
        ++normalized;
      }
    }
    masters.set(key, dest);
  }
  console.log(`Rendered ${count.sfx + count.hits} MP3s (sfx ${count.sfx}, hits ${count.hits}, normalized ${normalized}).`);
}
