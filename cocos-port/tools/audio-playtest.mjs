// node tools/audio-playtest.mjs [--baseline] [--win-previews]  (Node 24 + Edge + FFmpeg)
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { cases, simulate, previewWin, audioDir, critical } from './audio-playtest-timeline.mjs';
import { analyze } from './audio-playtest-metrics.mjs';
import { render } from './audio-playtest-edge.mjs';
import { resolveFfmpeg } from './normalize-audio.mjs';

const dir = process.env.AUDIO_PLAYTEST_OUT ?? 'D:/hermes/cache/scratch';
mkdirSync(dir, { recursive: true });
process.env.TMP = process.env.TEMP = dir;
const baseline = process.argv.includes('--baseline');
const baseFile = join(dir, 'tuanzi-audio-baseline.json');
const { openPage } = createRequire(import.meta.url)('../../claw-machine-demo/test/cdp.js');

function ffmpeg(args, input) {
  const result = spawnSync(resolveFfmpeg(), ['-hide_banner', '-nostats', '-y', ...args], { input, maxBuffer: 8 << 20 });
  if (result.error || result.status !== 0) throw result.error ?? Error(result.stderr.toString());
  const text = result.stderr.toString();
  const peak = Number(text.match(/True peak:\s*Peak:\s*([-\d.]+)/)?.[1]);
  const short = [...text.matchAll(/ t:\s*([\d.]+).*? S:\s*([-\d.]+)/g)].map(m => [+m[1], +m[2]]);
  if (!Number.isFinite(peak) || !short.length) throw Error('缺少 EBU R128 表头');
  return { peak, short };
}

async function play(page, log, file) {
  const keys = new Set([...log.voices.map(v => v.key),
    ...log.events.filter(e => e.clip).map(e => e.clip.key)]);
  const files = Object.fromEntries([...keys].map(k => [k, readFileSync(new URL(k + '.mp3', audioDir)).toString('base64')]));
  const args = [log, files, critical].map(x => JSON.stringify(x)).join(',');
  const audio = await page.evaluate(`(${render})(${args})`);
  if (!audio || audio.reductions.length < log.duration * 99) throw Error('Edge 未完整渲染');
  const chunks = [];
  for (let n = 0; n < audio.bytes; n += 1048576) chunks.push(Buffer.from(await page.evaluate(`takePCM(${n})`), 'base64'));
  const pcm = Buffer.concat(chunks);
  if (pcm.length !== audio.bytes) throw Error('PCM 不完整');
  const measured = ffmpeg(['-f', 'f32le', '-ar', String(audio.rate), '-ac', '2', '-i', 'pipe:0',
    '-af', 'ebur128=peak=true', '-c:a', 'libmp3lame', '-b:a', '192k', file], pcm);
  const mp3 = ffmpeg(['-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  return { ...audio, ...measured, mp3Peak: mp3.peak };
}

function summary(log) {
  const { level, seed, scene, duration, score, audio, layers, audible } = log;
  const reductions = audio.reductions;
  const percent = limit => 100 * reductions.filter(x => x > limit).length / reductions.length;
  return { level, seed, scene, score, duration, max: layers.max, hist: layers.hist, peakAt: layers.peaks[0],
    audible: audible.max, reduction: Math.max(...reductions), over3: percent(3), over6: percent(6),
    peak: audio.peak, mp3: audio.mp3Peak, short: Math.max(...audio.short.map(x => x[1])),
    voices: log.maxVoices,
    collisions: audible.collisions.length,
    lost: layers.lost, keyCount: audio.keys.length };
}

const rows = [];
const page = await openPage('about:blank', { port: 9342 });
try {
  for (const params of cases) {
    const log = simulate(...params);
    const file = join(dir, `tuanzi-play-${log.level}${baseline ? '-baseline' : ''}`);
    log.layers = analyze(log, true);
    log.audible = analyze(log);
    log.audio = await play(page, log, file + '.mp3');
    writeFileSync(file + '.json', JSON.stringify(log));
    const row = summary(log);
    rows.push(row);
    console.log(JSON.stringify(row));
  }
  if (process.argv.includes('--win-previews')) for (const stars of [3, 1]) {
    const log = previewWin(stars);
    const file = join(dir, stars === 3 ? 'tz-win-sequence.mp3' : 'tz-win-sequence-1star.mp3');
    const audio = await play(page, log, file);
    const collisions = analyze(log).collisions;
    console.log(JSON.stringify({ file, stars, maxVoices: log.maxVoices, collisions, peak: audio.mp3Peak }));
    if (log.maxVoices > 3 || collisions.length || audio.mp3Peak > -1 ||
      log.events.some(e => !e.played || e.clip.cut != null)) throw Error(`结算试听未达标：${stars}星`);
  }
} finally { page.close(); }
if (baseline) writeFileSync(baseFile, JSON.stringify(rows, null, 2));
const before = existsSync(baseFile) ? JSON.parse(readFileSync(baseFile, 'utf8')) : [];
// 两版必须是同一场对局；不要拿另一批种子或变化后的游戏规则做 A/B。
function timeline(level, isBase) {
  const path = join(dir, `tuanzi-play-${level}${isBase ? '-baseline' : ''}.json`);
  return JSON.parse(readFileSync(path, 'utf8'));
}
if (!baseline && before.length) for (const row of rows) {
  const prev = timeline(row.level, true), now = timeline(row.level, false);
  for (const field of ['seed', 'cadence', 'taps', 'core', 'score', 'duration', 'stars', 'scene']) {
    if (JSON.stringify(prev[field]) !== JSON.stringify(now[field])) throw Error(`L${row.level}: ${field} 不同，不能比较`);
  }
}
function passed(s) {
  return s.max <= 4 && s.over6 < 1 && Math.max(s.peak, s.mp3) <= -1 && s.voices <= 6
    && Object.values(s.lost).every(x => !x);
}
writeFileSync(join(dir, 'tuanzi-audio-clash.md'), report(before, baseline ? [] : rows));

if (!baseline && !rows.every(passed)) throw Error('未达标，详见 tuanzi-audio-clash.md');

function report(before, after) {
  const text = ['# 团子抓抓乐 · 对局音频回放', '',
    'Node 24 / 60 fps，真实 ClawGame、readPlay、Renderer、Sfx.play 和 WeChatPlayback。Edge OfflineAudioContext 48 kHz 立体声，192 kbps MP3。', '',
    '验收：完整尾音 ≤4 层；含人声 ≤6 路，关键音不丢；压缩 >6 dB 的时间 <1%；PCM 和解码 MP3 均 ≤−1 dBTP。撞音另列，目标为零。', '',
    ...(before.length && after.length ? ['已比对两版随机种子、决策间隔、全部放钩与核心音效事件、分数、星数、时长和结局，一致。', ''] : []),
    '|关卡|版本|峰值层数|可闻层|最大衰减 dB|>3 dB %|>6 dB %|PCM/MP3 dBTP|最高短时 LUFS|含人声并发|撞音|吞音|',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const [level] of cases) for (const [name, data] of [['基线', before], ['当前', after]]) {
    const s = data.find(row => row.level === level);
    if (!s) continue;
    text.push(`|${level}|${name}|${s.max}|${s.audible}|${s.reduction.toFixed(2)}|${s.over3.toFixed(3)}|${s.over6.toFixed(3)}|${s.peak}/${s.mp3}|${s.short}|${s.voices ?? '—'}|${s.collisions}|${Object.values(s.lost).reduce((a,b) => a+b,0)}|`);
  }
  if (after.length) text.push('', '验收：' + after.map(s => `L${s.level} ${passed(s) ? '通过' : '未通过'}`).join('，'));
  text.push('', '## 并发与关键音', '');
  for (const [name, data] of [['基线', before], ['当前', after]]) for (const s of data) {
    text.push('', `- ${name} L${s.level} seed=${s.seed} · ${s.scene} / ${s.score} 分 / ${s.duration.toFixed(2)} s：50ms 窗数（层:窗）${JSON.stringify(s.hist)}；首次最大 ${s.peakAt.t.toFixed(3)}s ${s.peakAt.names.join('+')}；关键 ${s.keyCount}，吞音 ${JSON.stringify(s.lost)}。`);
  }
  text.push('', '## 3 秒短时响度与关键音时刻', '',
    '短时响度从第 3 秒起，每秒一格（▁ 至 █：−32 至 −18 LUFS，每级 2 LU）。完整 100 ms 曲线见 JSON 的 audio.short。', '');
  for (const [name, data] of [['基线', before], ['当前', after]]) for (const s of data) {
    const base = name === '基线', g = timeline(s.level, base);
    const file = `tuanzi-play-${s.level}${base ? '-baseline' : ''}`;
    const curve = g.audio.short.filter((_, i) => i >= 29 && (i - 29) % 10 === 0)
      .map(([, lu]) => '▁▂▃▄▅▆▇█'[Math.max(0, Math.min(7, Math.round((lu + 32) / 2)))]).join('');
    const keys = g.audio.keys.map(k => `${k.name}@${k.t.toFixed(2)}s`);
    const muted = g.events.filter(e => !e.played).map(e => `${e.name}@${e.t.toFixed(3)}s`);
    const collisions = g.audible.collisions.map(c => `${c.names.join('/')}@${c.t.toFixed(2)}s`);
    text.push(`### L${s.level} ${name} · [试听](${file}.mp3) · [时间线](${file}.json)`, '',
      `\`${curve}\``, '', `- ${keys.join('；')}`, `- 冷却/满载：${muted.join('、') || '无'}`,
      `- 撞音：${collisions.join('、') || '无'}`, '');
  }
  text.push('## 测量口径与限制', '',
    '- 第 1/3/5 关 seed=1 每帧决策，第 15 关 seed=15 每 22 帧决策。真实操作事件，不补播。',
    '- 默认音量，素材就绪。按微信缓存录音、真实母带参数和播速渲染，不模拟绘制、加载抖动、降级和真机扬声器。',
    '- 每 50 ms 窗口取同时存在的音效峰值（不含人声）；可闻层和撞音按同源乐谱的 −50 dB 包络估算。',
    '- 母带预热 3 秒，每 10 ms 记录压缩表头；真峰与短时响度使用 FFmpeg ebur128。');
  return text.join('\n') + '\n';
}
