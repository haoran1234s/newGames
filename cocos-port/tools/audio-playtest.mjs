// node tools/audio-playtest.mjs [--baseline]  (Node 24 + Edge + FFmpeg)
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { cases, simulate, tracks, audioDir, critical } from './audio-playtest-timeline.mjs';
import { analyze } from './audio-playtest-metrics.mjs';
import { render } from './audio-playtest-edge.mjs';
import { resolveFfmpeg } from './normalize-audio.mjs';

const dir = process.env.AUDIO_PLAYTEST_OUT ?? 'D:/hermes/cache/scratch';
mkdirSync(dir, { recursive: true });
process.env.TMP = process.env.TEMP = dir;
const baseline = process.argv.includes('--baseline');
const baseFile = join(dir, 'tuanzi-audio-baseline.json');
const { openPage } = createRequire(import.meta.url)('../../claw-machine-demo/test/cdp.js');
const source = readFileSync(new URL('../assets/scripts/view/audio.ts', import.meta.url), 'utf8');
const uri = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source, { mode: 'transform' })).toString('base64');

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
  const keys = new Set([...tracks.map(k => 'bgm/' + k), ...log.voices.map(v => v.key),
    ...log.events.filter(e => e.clip).map(e => e.clip.key)]);
  const files = Object.fromEntries([...keys].map(k => [k, readFileSync(new URL(k + '.mp3', audioDir)).toString('base64')]));
  const args = [log, files, uri, critical, tracks].map(x => JSON.stringify(x)).join(',');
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
  const reductions = audio.reductions.map(pair => Math.max(...pair));
  const percent = limit => 100 * reductions.filter(x => x > limit).length / reductions.length;
  const margins = audio.margins.filter(Number.isFinite).sort((a, b) => a - b);
  const keys = audio.keys.map(k => k.margin).filter(Number.isFinite);
  if (!keys.length || !margins.length || !audio.keys.length) throw Error('缺少音乐对照');
  return { level, seed, scene, score, duration, max: layers.max, hist: layers.hist, peakAt: layers.peaks[0],
    audible: audible.max, reduction: Math.max(...reductions), over3: percent(3), over6: percent(6),
    peak: audio.peak, mp3: audio.mp3Peak, short: Math.max(...audio.short.map(x => x[1])),
    margin: margins[Math.floor(margins.length / 2)], key: Math.min(...keys),
    collisions: audible.collisions.length, dissonance: audible.dissonance.length,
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
  return s.max <= 4 && s.over6 < 1 && Math.max(s.peak, s.mp3) <= -1 && s.key >= 6
    && Object.values(s.lost).every(x => !x);
}
writeFileSync(join(dir, 'tuanzi-audio-clash.md'), report(before, baseline ? [] : rows));

if (!baseline && !rows.every(passed)) throw Error('未达标，详见 tuanzi-audio-clash.md');

function report(before, after) {
  const text = ['# 团子抓抓乐 · 对局音频回放', '',
    'Node 24 / 60 fps，真实 ClawGame、readPlay、Renderer、Sfx.play 和 WeChatPlayback。Edge OfflineAudioContext 48 kHz 立体声，192 kbps MP3。', '',
    '验收：完整尾音 ≤4 层；关键音不丢且相对伴奏 ≥6 dB；两路压缩中任一路 >6 dB 的时间 <1%；PCM 和解码 MP3 均 ≤−1 dBTP。撞音另列，目标为零。', '',
    ...(before.length && after.length ? ['已比对两版随机种子、决策间隔、全部放钩与核心音效事件、分数、星数、时长和结局，一致。', ''] : []),
    '|关卡|版本|峰值层数|可闻层|最大衰减 dB|>3 dB %|>6 dB %|PCM/MP3 dBTP|最高短时 LUFS|SFX/BGM 中位 dB|关键最小 dB|撞音|和弦冲突|吞音|',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const [level] of cases) for (const [name, data] of [['基线', before], ['当前', after]]) {
    const s = data.find(row => row.level === level);
    if (!s) continue;
    text.push(`|${level}|${name}|${s.max}|${s.audible}|${s.reduction.toFixed(2)}|${s.over3.toFixed(3)}|${s.over6.toFixed(3)}|${s.peak}/${s.mp3}|${s.short}|${s.margin.toFixed(2)}|${s.key.toFixed(2)}|${s.collisions}|${s.dissonance}|${Object.values(s.lost).reduce((a,b) => a+b,0)}|`);
  }
  if (after.length) text.push('', '验收：' + after.map(s => `L${s.level} ${passed(s) ? '通过' : '未通过'}`).join('，'));
  text.push('', '## 并发与关键音', '');
  for (const [name, data] of [['基线', before], ['当前', after]]) for (const s of data) {
    text.push('', `- ${name} L${s.level} seed=${s.seed} · ${s.scene} / ${s.score} 分 / ${s.duration.toFixed(2)} s：50ms 窗数（层:窗）${JSON.stringify(s.hist)}；首次最大 ${s.peakAt.t.toFixed(3)}s ${s.peakAt.names.join('+')}；关键 ${s.keyCount}，吞音 ${JSON.stringify(s.lost)}。`);
  }
  text.push('', '## 3 秒短时响度与关键音余量', '',
    '短时响度从第 3 秒起，每秒一格（▁ 至 █：−32 至 −18 LUFS，每级 2 LU）。完整 100 ms 曲线见 JSON 的 audio.short。', '');
  for (const [name, data] of [['基线', before], ['当前', after]]) for (const s of data) {
    const base = name === '基线', g = timeline(s.level, base);
    const file = `tuanzi-play-${s.level}${base ? '-baseline' : ''}`;
    const curve = g.audio.short.filter((_, i) => i >= 29 && (i - 29) % 10 === 0)
      .map(([, lu]) => '▁▂▃▄▅▆▇█'[Math.max(0, Math.min(7, Math.round((lu + 32) / 2)))]).join('');
    const keys = g.audio.keys.map(k => `${k.name}@${k.t.toFixed(2)}s ${k.margin == null ? '无伴奏' : k.margin.toFixed(2) + ' dB'}`);
    const muted = g.events.filter(e => !e.played).map(e => `${e.name}@${e.t.toFixed(3)}s`);
    const conflict = g.audible.dissonance.map(d => `${d.name}/${d.chord}@${d.t.toFixed(2)}s`);
    const collisions = g.audible.collisions.map(c => `${c.names.join('/')}@${c.t.toFixed(2)}s`);
    text.push(`### L${s.level} ${name} · [试听](${file}.mp3) · [时间线](${file}.json)`, '',
      `\`${curve}\``, '', `- ${keys.join('；')}`, `- 冷却/互斥：${muted.join('、') || '无'}`,
      `- 撞音：${collisions.join('、') || '无'}`, `- 和弦风险：${conflict.join('、') || '无'}`, '');
  }
  text.push('## 测量口径与限制', '',
    '- 第 1/3/5 关 seed=1 每帧决策，第 15 关 seed=15 每 22 帧决策，均第 30 帧开始，结算继续 3.5 秒。无关卡状态注入。沿用顿帧缩放和定时回调，直接运行 onEvent 和 update，不手工补音；当前 Renderer 狂热不发连续 feverBeat。',
    '- 默认音量、已解锁、素材已就绪。按 Web 合成 + 播放器缓冲录音路径混音，夹取等专用 hits 不叠加同名合成。人声用原文件，随播放区间约 20 ms 压低、120 ms 回推；相对实际逐帧更新可能差一帧。不模拟 Cocos 绘制、加载抖动、AudioSource 降级、微信真机扬声器。',
    '- 每 50 ms 窗口取真正同时存在的事件峰值，含跨窗尾音；同一事件多声部算一层，不含人声和配乐。主列从触发计到最后包络结束或录音结束（含互斥淡出），可闻列按指数包络 −50 dB 估算。所有峰值窗口见 layers.peaks，所有窗口见 layers.windows。',
    '- 直接读取合成母带（0.72 → −14 dB、4:1）及录音母带（0.62 → −12 dB、6:1）的 reduction，每 10 ms 取两者较大值。预热 3 秒排除浏览器在无信号时的初始表头回落，单独保存 audio.startup，不裁切任何对局时间。末端相加，无额外限幅、响度归一化。真峰与短时响度用 FFmpeg ebur128。',
    '- 1 ms 块按 6 ms 前瞻对齐压缩前后能量，估算各分轨增益。SFX/BGM 列为 50 ms 有伴奏、音效 RMS 超过 −60 dBFS 的窗中位数；关键列仅取整段关键音分轨与同期伴奏的能量比最小值，不含人声和普通操作声。结算停乐标无伴奏，不计作 0 dB。',
    '- 撞音按可闻重叠、稳定基频差 <1 半音的不同事件对去重，排除噪声、快速滑音及同起的弱倍频。录音按同源乐谱估算。以 render-music.mjs 实际速度及和弦音求起音时的关系：非和弦音且和任一和弦音成小二度、大七度或三全音计一次。只提示潜在风险，未作听觉掩蔽或人耳判定。');
  if (before.length && after.length) text.push('', '## 本轮调整', '',
    '- 飞珠原本 160 ms，连续三颗约每 55 ms 一响；缩至 48 ms，并让随后 60 ms 内的棘轮让拍，缩短入水低音，保留每颗飞珠和全部关键音。',
    '- 闭爪改为 D/A，落槽回响降至 D4，飞珠提八度并减弱泛音，二档夸奖改从 C6 起，分别错开狂热、抓取、结算和消除。',
    '- 消除和通关让位 460 ms、狂热 760 ms，触发当帧就下送推子上限，6 ms 节点平滑，重点段目标为各轨原值的 9%，下降 τ=9 ms，恢复 τ=230 ms。普通操作与播报维持 60% 和 35%。不改曲谱、母带或人声。');
  return text.join('\n') + '\n';
}