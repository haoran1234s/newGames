/**
 * 离线音频响度体检与分级标准化工具（优先 ffmpeg EBU R128；无 ffmpeg 时自动回退 Edge WebAudio + ITU-R BS.1770-4 + lamejs）
 *
 * 分级目标（手游便携扬声器标准，保持 人声 > 音效 清晰层级）：
 *   - voice（鼓励人声）：-16 LUFS，真峰值 <= -1.5 dBTP
 *   - sfx  （局内音效）：-18 LUFS，真峰值 <= -2.0 dBTP
 *
 * 用法：
 *   node tools/normalize-audio.mjs --check              # 全量响度审计（只读，不修改 MP3）
 *   node tools/normalize-audio.mjs --check --json       # 以 JSON 输出体检报告
 *   node tools/normalize-audio.mjs --apply              # 按分级目标原地重编码标准化
 *   node tools/normalize-audio.mjs --apply --tier=voice # 仅标准化指定分组（sfx / voice）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AUDIO_ROOT = join(ROOT, 'assets/game-art/audio');
const require = createRequire(import.meta.url);

/** 分级响度契约：短于 shortSec 的极短脉冲音效按真峰值而非 EBU R128 积分响度调整 */
export const AUDIO_TIERS = {
  voice: {
    dir: 'voice',
    label: '鼓励人声',
    targetLufs: -16,
    maxTruePeak: -1.5,
    maxGainDb: 9,
    loudTolerance: 2.0,
    quietTolerance: 3.5,
    shortSec: 0.45,
    rate: 32000,
    kbps: '64k',
  },
  sfx: {
    dir: 'sfx',
    label: '局内音效',
    targetLufs: -18,
    maxTruePeak: -2.0,
    maxGainDb: 6,
    loudTolerance: 2.0,
    quietTolerance: 6.0,
    shortSec: 0.45,
    rate: 32000,
    kbps: '48k',
    channels: 1,
  },
};

/** 检测本机是否可执行 ffmpeg（可由环境变量 FFMPEG_PATH 覆盖） */
export function resolveFfmpeg() {
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

export function hasFfmpeg() {
  const bin = resolveFfmpeg();
  const res = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  return !res.error && res.status === 0;
}

/** 将 dBFS 转为线性振幅（0.0625 ~ 1.0） */
function dbToLinear(db) {
  return Math.max(0.0625, Math.min(1, Math.pow(10, db / 20)));
}

/**
 * 纯 JS 计算 ITU-R BS.1770-4 K 加权积分响度（LUFS）与 4× 过采样真峰值（dBTP）
 * 输入：48000 Hz 的声道数组 channels（Float32Array[] / number[][]），单声道按双声道等效处理
 */
export function computeBs1770(channels, sampleRate = 48000) {
  const chCount = channels.length;
  const len = chCount > 0 ? channels[0].length : 0;
  const durationSec = len / sampleRate;
  if (!chCount || !len) {
    return { durationSec: 0, integratedLufs: null, truePeakDbtp: null, meanDb: null, maxDb: null };
  }

  // ITU-R BS.1770-4 官方 48kHz 双级 K-weighting 滤波器系数
  const biquad = (x, b0, b1, b2, a1, a2) => {
    const y = new Float64Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const x0 = x[i];
      const out = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      y[i] = out;
      x2 = x1; x1 = x0; y2 = y1; y1 = out;
    }
    return y;
  };

  let sumSqAll = 0;
  let samplePeak = 0;
  let truePeak = 0;
  const kWeighted = [];

  for (let c = 0; c < chCount; c++) {
    const src = channels[c];
    for (let i = 0; i < len; i++) {
      const v = src[i];
      const a = Math.abs(v);
      if (a > samplePeak) samplePeak = a;
      sumSqAll += v * v;
      // 4× 过采样 Catmull-Rom 三次插值估算真峰值（覆盖样本间过冲）
      if (a > truePeak) truePeak = a;
      if (i > 0 && i < len - 2) {
        const p0 = src[i - 1], p1 = v, p2 = src[i + 1], p3 = src[i + 2];
        for (let k = 1; k <= 3; k++) {
          const t = k * 0.25;
          const t2 = t * t, t3 = t2 * t;
          const interp = 0.5 * (
            2 * p1
            + (-p0 + p2) * t
            + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
            + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
          );
          const ia = Math.abs(interp);
          if (ia > truePeak) truePeak = ia;
        }
      }
    }
    const stage1 = biquad(src, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
    const stage2 = biquad(stage1, 1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621);
    kWeighted.push(stage2);
  }

  const rms = Math.sqrt(sumSqAll / (len * chCount));
  const meanDb = rms > 1e-12 ? Number((20 * Math.log10(rms)).toFixed(1)) : -91;
  const maxDb = samplePeak > 1e-12 ? Number((20 * Math.log10(samplePeak)).toFixed(1)) : -91;
  const truePeakDbtp = truePeak > 1e-12 ? Number((20 * Math.log10(truePeak)).toFixed(1)) : -91;

  // 400ms 滑动窗（75% 重叠，步长 100ms）+ -70 LUFS 绝对门控 + -10 LU 相对门控
  const blockLen = Math.round(sampleRate * 0.4);
  const hopLen = Math.round(sampleRate * 0.1);
  if (len < blockLen) {
    return { durationSec, integratedLufs: -70.0, truePeakDbtp, meanDb, maxDb };
  }

  const blocks = [];
  for (let start = 0; start + blockLen <= len; start += hopLen) {
    let z = 0;
    for (let c = 0; c < chCount; c++) {
      const ch = kWeighted[c];
      let s = 0;
      for (let i = start; i < start + blockLen; i++) s += ch[i] * ch[i];
      z += s / blockLen;
    }
    const l = z > 1e-12 ? -0.691 + 10 * Math.log10(z) : -99;
    if (l > -70) blocks.push({ z, l });
  }
  if (!blocks.length) {
    return { durationSec, integratedLufs: -70.0, truePeakDbtp, meanDb, maxDb };
  }
  const absMeanZ = blocks.reduce((acc, b) => acc + b.z, 0) / blocks.length;
  const relGate = -0.691 + 10 * Math.log10(absMeanZ) - 10;
  const kept = blocks.filter(b => b.l > relGate);
  const finalZ = kept.length ? kept.reduce((acc, b) => acc + b.z, 0) / kept.length : absMeanZ;
  const integratedLufs = Number((-0.691 + 10 * Math.log10(finalZ)).toFixed(1));
  return { durationSec, integratedLufs, truePeakDbtp, meanDb, maxDb };
}

/** 从 ffmpeg stderr 解析时长、EBU R128 积分响度/真峰值与 volumedetect 均值/峰值 */
export function parseMetrics(stderr) {
  const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const durationSec = durMatch
    ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
    : null;

  // 只读取 ebur128 末尾 Summary 段，避免误抓逐帧日志
  const summaryIdx = stderr.lastIndexOf('Summary:');
  const summary = summaryIdx >= 0 ? stderr.slice(summaryIdx) : stderr;
  const lufsMatch = summary.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
  const peakMatch = summary.match(/Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/);
  const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);

  const integratedLufs = lufsMatch ? Number(lufsMatch[1]) : null;
  const truePeakDbtp = peakMatch ? Number(peakMatch[1]) : (maxMatch ? Number(maxMatch[1]) : null);
  const meanDb = meanMatch ? Number(meanMatch[1]) : null;
  const maxDb = maxMatch ? Number(maxMatch[1]) : null;

  return { durationSec, integratedLufs, truePeakDbtp, meanDb, maxDb };
}

/** 单次 ffmpeg 测量音频响度与真峰值 */
export function measureAudio(filePath) {
  const bin = resolveFfmpeg();
  const res = spawnSync(
    bin,
    ['-hide_banner', '-nostats', '-i', filePath, '-vn', '-af', 'ebur128=peak=true:framelog=quiet,volumedetect', '-f', 'null', '-'],
    { encoding: 'utf8' },
  );
  if (res.error || res.status !== 0) {
    throw res.error ?? new Error((res.stderr || 'ffmpeg 测量失败').trim());
  }
  return parseMetrics(res.stderr || '');
}

const CRITICAL_SFX_MIN_PEAK = {
  'drop.mp3': -32, 'clamp.mp3': -30, 'grab.mp3': -24, 'eliminate-1.mp3': -24,
  'crisis.mp3': -24, 'clear.mp3': -24, 'win.mp3': -24, 'fail.mp3': -24,
  'twinPair.mp3': -24, 'praiseClutch.mp3': -24,
  'praise-1.mp3': -24, 'praise-2.mp3': -24, 'praise-3.mp3': -24, 'praise-4.mp3': -24, 'praise-5.mp3': -24,
  'praisePhew.mp3': -24, 'praiseShiny.mp3': -24, 'explode.mp3': -10,
  'lotusFlip.mp3': -30, 'morph.mp3': -28, 'rankUp.mp3': -24, 'vortexWarn.mp3': -28,
};

/** 短音效峰值下限（dBTP）：操作/机关反馈默认值，手机外放低于此值基本听不清 */
const SHORT_SFX_MIN_PEAK = -14.5;
/** 有意偏轻的衬音按文件名前缀放宽下限 */
const SOFT_SHORT_MIN_PEAK = { reel: -30, tap: -30, progressHit: -30, bonusTick: -30, drop: -18,
  // splash 是 effectLevel 0.4 的衬音；poke 仅比默认下限低零点几 dB，放宽 1 dB 仍能报出真正偏轻。
  splash: -18, poke: -15.5 };

/** 判断某文件是否满足对应分级契约，返回问题清单与建议增益 */
export function evaluateAudio(metrics, tierName, fileName = '') {
  const tier = AUDIO_TIERS[tierName];
  if (!tier) throw new Error(`未知音频分级: ${tierName}`);
  const issues = [];
  const isShort = (metrics.durationSec !== null && metrics.durationSec < tier.shortSec)
    || metrics.integratedLufs === null
    || metrics.integratedLufs <= -69;

  if (metrics.truePeakDbtp !== null && metrics.truePeakDbtp > tier.maxTruePeak + 0.3) {
    issues.push(`真峰值超标(${metrics.truePeakDbtp.toFixed(1)} > ${tier.maxTruePeak} dBTP)`);
  }
  const minPeak = tierName === 'sfx' ? CRITICAL_SFX_MIN_PEAK[fileName] : undefined;
  const belowCriticalFloor = minPeak !== undefined && (metrics.truePeakDbtp === null || metrics.truePeakDbtp < minPeak);
  if (belowCriticalFloor) issues.push(`关键音效真峰值低于 ${minPeak} dBTP`);

  let gainDb = 0;
  if (!isShort && metrics.integratedLufs !== null) {
    const diff = metrics.integratedLufs - tier.targetLufs;
    if (diff > tier.loudTolerance) {
      issues.push(`偏响(${metrics.integratedLufs.toFixed(1)} vs ${tier.targetLufs} LUFS)`);
    } else if (diff < -tier.quietTolerance) {
      issues.push(`偏轻(${metrics.integratedLufs.toFixed(1)} vs ${tier.targetLufs} LUFS)`);
    }
    gainDb = Math.max(-18, Math.min(tier.maxGainDb, tier.targetLufs - metrics.integratedLufs));
  } else if (metrics.truePeakDbtp !== null && metrics.truePeakDbtp > tier.maxTruePeak) {
    // 极短脉冲音效不按积分响度调增益
    gainDb = tier.maxTruePeak - metrics.truePeakDbtp;
  }
  if (belowCriticalFloor && Number.isFinite(metrics.truePeakDbtp)) {
    const targetPeak = Math.min(minPeak + 1, tier.maxTruePeak); // 为 MP3 重编码留 1 dB 余量
    gainDb = Math.max(gainDb, targetPeak - metrics.truePeakDbtp);
  }

  const needsApply = issues.length > 0 || Math.abs(gainDb) >= 0.8;
  // 短音偏轻只告警：强弱层次由 render-audio.mjs 的 shortPeaks 决定，--apply 不代为加增益。
  if (tierName === 'sfx' && isShort && !belowCriticalFloor && metrics.truePeakDbtp !== null) {
    const floor = SOFT_SHORT_MIN_PEAK[fileName.replace(/(-[\d_]+)?\.mp3$/, '')] ?? SHORT_SFX_MIN_PEAK;
    if (metrics.truePeakDbtp < floor) issues.push(`短音偏轻(${metrics.truePeakDbtp.toFixed(1)} < ${floor} dBTP)`);
  }
  return { isShort, issues, gainDb: Number(gainDb.toFixed(2)), needsApply, belowCriticalFloor };
}

/** 按分级标准对单个 MP3 原地线性增益 + 真峰值限幅（ffmpeg 路径，临时文件原子替换） */
export function normalizeAudioFile(filePath, tierName, opts = {}) {
  const tier = AUDIO_TIERS[tierName];
  if (!tier) throw new Error(`未知音频分级: ${tierName}`);
  const before = measureAudio(filePath);
  const verdict = evaluateAudio(before, tierName, basename(filePath));
  if (!verdict.needsApply && !opts.force) {
    return { changed: false, before, after: before, verdict };
  }

  const limitLin = dbToLinear(tier.maxTruePeak).toFixed(4);
  const filter = `volume=${verdict.gainDb.toFixed(2)}dB,alimiter=limit=${limitLin}:attack=3:release=40:level=disabled`;
  const tmpPath = `${filePath}.norm.tmp.mp3`;
  const args = [
    '-v', 'error', '-y', '-i', filePath, '-vn',
    '-af', filter,
    '-ar', String(opts.rate ?? tier.rate),
  ];
  const channels = opts.channels ?? (basename(filePath) === 'winConfetti.mp3' ? 2 : tier.channels);
  if (channels) args.push('-ac', String(channels));
  args.push('-c:a', 'libmp3lame', '-b:a', String(opts.kbps ?? tier.kbps), '-map_metadata', '-1', tmpPath);

  const bin = resolveFfmpeg();
  try {
    const res = spawnSync(bin, args, { encoding: 'utf8' });
    if (res.error || res.status !== 0) {
      throw res.error ?? new Error((res.stderr || 'ffmpeg 标准化失败').trim());
    }
    renameSync(tmpPath, filePath);
  } finally {
    if (existsSync(tmpPath)) {
      try { unlinkSync(tmpPath); } catch { /* 清理失败忽略 */ }
    }
  }
  const after = measureAudio(filePath);
  return { changed: true, before, after, verdict };
}

/**
 * 裁掉人声首尾静音（需 ffmpeg）：解码后开口前约 20ms、收尾后约 30ms，首尾分别做 3ms / 10ms 淡入淡出。
 * 低于 32kHz 时裁剪点直接落在起音处：重编码后 ffmpeg 解码会多出约 22ms 编码延迟，正好充当前导留白。
 * 以 5ms 为窗：先找首个明显人声窗（>= -40 dB），再向前回溯到连续高于 -50 dB 的起点，
 * 避免把开口前孤立的微弱底噪当成起音，也不切掉渐强的辅音。
 * 保持原采样率、声道与码率，不改增益；首尾已达标的文件原样跳过，避免反复有损转码。
 */
export function trimVoiceSilence(filePath) {
  const bin = resolveFfmpeg();
  const run = (args, options) => {
    const res = spawnSync(bin, args, { maxBuffer: 64 * 1024 * 1024, ...options });
    if (res.error || res.status !== 0) throw res.error ?? new Error(String(res.stderr || 'ffmpeg 裁剪失败').trim());
    return res;
  };
  const probe = spawnSync(bin, ['-hide_banner', '-i', filePath], { encoding: 'utf8' }).stderr ?? '';
  const format = probe.match(/Audio:.*?(\d+) Hz, (mono|stereo).*?(\d+) kb\/s/);
  if (!format) throw new Error(`无法识别人声格式: ${filePath}`);
  const rate = Number(format[1]);
  const channels = format[2] === 'mono' ? 1 : 2;
  const raw = run(['-v', 'error', '-i', filePath, '-f', 's16le', '-ac', '1', 'pipe:1']).stdout;
  const size = Math.round(rate * 0.005);
  const peaks = Array.from({ length: Math.ceil(raw.length / 2 / size) }, (_, w) => {
    const end = Math.min(raw.length / 2, (w + 1) * size);
    let max = 0;
    for (let i = w * size; i < end; i++) max = Math.max(max, Math.abs(raw.readInt16LE(i * 2)));
    return max / 32768;
  });
  const speech = peaks.findIndex(p => p >= 0.01);
  if (speech < 0) throw new Error(`人声文件近乎静音: ${filePath}`);
  const floor = Math.pow(10, -50 / 20);
  let onset = speech;
  while (onset > 0 && peaks[onset - 1] >= floor) --onset;
  const total = raw.length / 2 / rate;
  const start = Math.max(0, onset * 0.005 - (rate < 32000 ? 0 : 0.02));
  const end = Math.min(total, (peaks.findLastIndex(p => p >= floor) + 1) * 0.005 + 0.03);
  if (start <= 0.03 && total - end <= 0.015) return { changed: false, start: 0, end: total };

  const duration = end - start;
  const tmpPath = `${filePath}.trim.tmp.mp3`;
  const filter = `atrim=start=${start.toFixed(4)}:end=${end.toFixed(4)},asetpts=PTS-STARTPTS,`
    + `afade=t=in:d=0.003,afade=t=out:st=${(duration - 0.01).toFixed(4)}:d=0.01`;
  try {
    run(['-v', 'error', '-y', '-i', filePath, '-vn', '-af', filter, '-ar', String(rate), '-ac', String(channels),
      '-c:a', 'libmp3lame', '-b:a', `${format[3]}k`, '-map_metadata', '-1', tmpPath]);
    renameSync(tmpPath, filePath);
  } finally {
    if (existsSync(tmpPath)) unlinkSync(tmpPath);
  }
  return { changed: true, start, end };
}

/** 加载 lamejs（用于无 ffmpeg 时回退重编码） */
function loadLame() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${readFileSync(require.resolve('lamejs/lame.all.js'), 'utf8')};this.lamejs = lamejs;`, ctx);
  return ctx.lamejs;
}

/** 无 ffmpeg 时通过无头 Edge WebAudio 会话批量解码测量与标准化（确保 finally 关闭浏览器） */
async function withWebAudioSession(fn) {
  const { openPage } = require('../../claw-machine-demo/test/cdp.js');
  const page = await openPage('about:blank', { port: 9339 });
  try {
    await page.evaluate(`(() => {
      const computeBs1770 = ${computeBs1770.toString()};
      const decodeB64 = async (b64, sampleRate) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const ctx = new OfflineAudioContext(2, 1, sampleRate);
        return await ctx.decodeAudioData(bytes.buffer);
      };
      window.__measureMp3 = async (b64) => {
        const buf = await decodeB64(b64, 48000);
        const chs = [];
        for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
        return computeBs1770(chs, buf.sampleRate);
      };
      window.__processMp3 = async (b64, gainDb, maxTruePeak, outRate) => {
        const buf = await decodeB64(b64, outRate);
        const gain = Math.pow(10, gainDb / 20);
        const limit = Math.pow(10, maxTruePeak / 20);
        const len = buf.length;
        const left = buf.getChannelData(0);
        const right = buf.numberOfChannels > 1 ? buf.getChannelData(1) : left;
        const outL = new Int16Array(len);
        const outR = new Int16Array(len);
        // 线性增益 + 平滑前瞻包络限幅（保护瞬态不削波且严格压在 maxTruePeak 以下）
        let env = 1;
        const release = Math.exp(-1 / (outRate * 0.04));
        for (let i = 0; i < len; i++) {
          const l = left[i] * gain;
          const r = right[i] * gain;
          const peak = Math.max(Math.abs(l), Math.abs(r));
          const target = peak > limit ? limit / peak : 1;
          env = target < env ? target : env * release + target * (1 - release);
          const fl = Math.max(-limit, Math.min(limit, l * env));
          const fr = Math.max(-limit, Math.min(limit, r * env));
          outL[i] = Math.round(Math.max(-1, Math.min(1, fl)) * 32767);
          outR[i] = Math.round(Math.max(-1, Math.min(1, fr)) * 32767);
        }
        const pack = (arr) => {
          const bytes = new Uint8Array(arr.buffer);
          const parts = [];
          for (let i = 0; i < bytes.length; i += 16384) parts.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
          return btoa(parts.join(''));
        };
        return { left: pack(outL), right: pack(outR) };
      };
    })()`);

    const measure = async (filePath) => {
      const b64 = readFileSync(filePath).toString('base64');
      return await page.evaluate(`window.__measureMp3(${JSON.stringify(b64)})`);
    };

    let lame = null;
    const normalize = async (filePath, tierName, opts = {}) => {
      const tier = AUDIO_TIERS[tierName];
      const before = await measure(filePath);
      const verdict = evaluateAudio(before, tierName, basename(filePath));
      if (!verdict.needsApply && !opts.force) {
        return { changed: false, before, after: before, verdict };
      }
      if (!lame) lame = loadLame();
      const rate = opts.rate ?? tier.rate;
      const kbps = parseInt(String(opts.kbps ?? tier.kbps), 10) || 64;
      const b64 = readFileSync(filePath).toString('base64');
      const { left, right } = await page.evaluate(
        `window.__processMp3(${JSON.stringify(b64)}, ${verdict.gainDb}, ${tier.maxTruePeak}, ${rate})`,
      );
      const toInt16 = (s) => {
        const buf = Buffer.from(s, 'base64');
        return new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
      };
      const pcmL = toInt16(left);
      const pcmR = toInt16(right);
      const channels = opts.channels ?? (basename(filePath) === 'winConfetti.mp3' ? 2 : tier.channels ?? 1);
      const enc = new lame.Mp3Encoder(channels, rate, kbps);
      const BLOCK = 1152;
      const chunks = [];
      for (let i = 0; i < pcmL.length; i += BLOCK) {
        if (channels === 1) {
          chunks.push(Buffer.from(enc.encodeBuffer(pcmL.subarray(i, i + BLOCK))));
        } else {
          chunks.push(Buffer.from(enc.encodeBuffer(pcmL.subarray(i, i + BLOCK), pcmR.subarray(i, i + BLOCK))));
        }
      }
      chunks.push(Buffer.from(enc.flush()));
      const tmpPath = `${filePath}.norm.tmp.mp3`;
      try {
        writeFileSync(tmpPath, Buffer.concat(chunks));
        renameSync(tmpPath, filePath);
      } finally {
        if (existsSync(tmpPath)) {
          try { unlinkSync(tmpPath); } catch { /* 清理失败忽略 */ }
        }
      }
      const after = await measure(filePath);
      return { changed: true, before, after, verdict };
    };

    return await fn({ measure, normalize });
  } finally {
    page.close();
  }
}

/** 批量标准化一批文件（自动选择 ffmpeg 或无头 Edge WebAudio 回退） */
export async function normalizeBatch(items) {
  if (!items.length) return { backend: 'none', changed: 0, total: 0 };
  if (hasFfmpeg()) {
    let changed = 0;
    for (const { filePath, tier, opts } of items) {
      if (normalizeAudioFile(filePath, tier, opts).changed) changed++;
    }
    return { backend: 'ffmpeg', changed, total: items.length };
  }
  return await withWebAudioSession(async ({ normalize }) => {
    let changed = 0;
    for (const { filePath, tier, opts } of items) {
      if ((await normalize(filePath, tier, opts)).changed) changed++;
    }
    return { backend: 'webaudio+lamejs', changed, total: items.length };
  });
}

/** 扫描并审计指定分级目录（可复用外部传入的 measureFn） */
async function auditTierWith(tierName, measureFn, audioRoot = AUDIO_ROOT) {
  const tier = AUDIO_TIERS[tierName];
  const dir = join(audioRoot, tier.dir);
  if (!existsSync(dir)) return { tier: tierName, dir, missing: true, files: [] };
  const names = readdirSync(dir).filter(f => f.endsWith('.mp3')).sort();
  const files = [];
  for (const name of names) {
    const filePath = join(dir, name);
    const metrics = await measureFn(filePath);
    const verdict = evaluateAudio(metrics, tierName, name);
    files.push({ name, filePath, metrics, verdict });
  }
  return { tier: tierName, dir, missing: false, files };
}

function formatNum(v, unit = '') {
  return v === null || !Number.isFinite(v) ? '  —  ' : `${v.toFixed(1)}${unit}`;
}

function printReport(reports, backend) {
  console.log(`测量引擎：${backend}`);
  for (const rep of reports) {
    const tier = AUDIO_TIERS[rep.tier];
    if (rep.missing) {
      console.log(`\n[${rep.tier}] ${tier.label}（目录不存在，已跳过：${rep.dir}）`);
      continue;
    }
    const validLufs = rep.files
      .filter(f => !f.verdict.isShort && f.metrics.integratedLufs !== null)
      .map(f => f.metrics.integratedLufs);
    const peaks = rep.files.map(f => f.metrics.truePeakDbtp).filter(v => v !== null);
    const shortCount = rep.files.filter(f => f.verdict.isShort).length;
    const flagged = rep.files.filter(f => f.verdict.issues.length > 0);
    const avgLufs = validLufs.length ? validLufs.reduce((a, b) => a + b, 0) / validLufs.length : null;
    const minLufs = validLufs.length ? Math.min(...validLufs) : null;
    const maxLufs = validLufs.length ? Math.max(...validLufs) : null;
    const maxPeak = peaks.length ? Math.max(...peaks) : null;

    console.log(`\n=== [${rep.tier}] ${tier.label}（共 ${rep.files.length} 个，短脉冲 ${shortCount} 个）===`);
    console.log(`目标：${tier.targetLufs} LUFS，真峰值 <= ${tier.maxTruePeak} dBTP`);
    console.log(
      `实测：长音均值 ${formatNum(avgLufs, ' LUFS')}（范围 ${formatNum(minLufs)} ~ ${formatNum(maxLufs)}） | 最高真峰值 ${formatNum(maxPeak, ' dBTP')} | 告警 ${flagged.length} 个`,
    );
    if (flagged.length) {
      console.log('超标/偏离明细：');
      for (const f of flagged) {
        const dur = f.metrics.durationSec !== null ? `${f.metrics.durationSec.toFixed(2)}s` : '?';
        console.log(
          `  - ${f.name.padEnd(22)} 时长 ${dur.padStart(5)} | I=${formatNum(f.metrics.integratedLufs).padStart(6)} | Peak=${formatNum(f.metrics.truePeakDbtp).padStart(6)} | ${f.verdict.issues.join('；')}`,
        );
      }
    } else {
      console.log('✓ 全部文件处于目标容差内');
    }
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const asJson = args.includes('--json');
  const tierArg = args.find(a => a.startsWith('--tier='));
  const tiers = tierArg
    ? tierArg.slice('--tier='.length).split(',').map(s => s.trim()).filter(Boolean)
    : ['voice', 'sfx'];

  for (const t of tiers) {
    if (!AUDIO_TIERS[t]) {
      console.error(`未知分级 "${t}"，可选：${Object.keys(AUDIO_TIERS).join(', ')}`);
      process.exit(2);
    }
  }

  const useFfmpeg = hasFfmpeg();
  const backend = useFfmpeg ? 'ffmpeg (ebur128)' : 'Edge WebAudio (ITU-R BS.1770-4) + lamejs';

  const execute = async (measureFn, normalizeFn) => {
    if (apply) {
      const summary = [];
      for (const tierName of tiers) {
        const rep = await auditTierWith(tierName, measureFn);
        if (rep.missing) continue;
        let changed = 0;
        for (const item of rep.files) {
          const res = await normalizeFn(item.filePath, tierName);
          if (res.changed) changed++;
        }
        summary.push({ tier: tierName, total: rep.files.length, changed });
      }
      const afterReports = [];
      for (const t of tiers) afterReports.push(await auditTierWith(t, measureFn));
      if (asJson) {
        console.log(JSON.stringify({ mode: 'apply', backend, summary, reports: afterReports }, null, 2));
      } else {
        for (const s of summary) console.log(`[apply] ${s.tier}: 已标准化 ${s.changed}/${s.total} 个文件`);
        printReport(afterReports, backend);
      }
      return;
    }

    const reports = [];
    for (const t of tiers) reports.push(await auditTierWith(t, measureFn));
    if (asJson) {
      console.log(JSON.stringify({ mode: 'check', backend, tiers: AUDIO_TIERS, reports }, null, 2));
    } else {
      printReport(reports, backend);
    }
    if (reports.some(rep => rep.files.some(file => file.verdict.belowCriticalFloor))) process.exitCode = 1;
  };

  if (useFfmpeg) {
    await execute(async p => measureAudio(p), async (p, t) => normalizeAudioFile(p, t));
  } else {
    await withWebAudioSession(async ({ measure, normalize }) => {
      await execute(measure, normalize);
    });
  }
}

const isEntry = Boolean(
  process.argv[1]
  && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase(),
);
if (isEntry) {
  runCli().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
