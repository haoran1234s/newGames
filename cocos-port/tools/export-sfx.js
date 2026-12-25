/**
 * 夸奖音效与鼓励人声导出（本机没有 ffmpeg 时用；完整音效表仍由 tools/render-audio.mjs 渲染）
 *  - 夸奖盖章音：把 audio.ts 里 praise / praiseShiny / praiseClutch / praisePhew 的合成音离线渲染成 mp3，
 *    文件名与参数档位按 audio-catalog.ts 的 soundFile 生成，格式与 render-audio.mjs 一致（32kHz 立体声 64kbps）
 *  - 鼓励人声：edge-tts 生成英文人声 → assets/game-art/audio/voice/<key>.mp3（key 与 theme.ts 的 voice 对应）
 *    导出后自动裁掉首尾静音（需 ffmpeg，见 normalize-audio.mjs 的 trimVoiceSilence）
 *
 * 用法：node tools/export-sfx.js            → 导出夸奖音效 + 人声
 *       node tools/export-sfx.js --no-voice → 只导出夸奖音效（人声需联网）
 * 依赖：Edge 浏览器（离线渲染，路径见 claw-machine-demo/test/cdp.js）、lamejs（npm i）、
 *       edge-tts（python -m pip install edge-tts，仅人声需要）
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { stripTypeScriptTypes } = require('node:module');
const { openPage } = require('../../claw-machine-demo/test/cdp');

const ROOT = path.resolve(__dirname, '..');
const SFX_OUT = path.join(ROOT, 'assets/game-art/audio/sfx');
const VOICE_OUT = path.join(ROOT, 'assets/game-art/audio/voice');
/** 与 render-audio.mjs 一致的采样率与码率 */
const RATE = 32000;
const KBPS = 64;
/** 默认导出的夸奖合成音；可用 --sfx=a,b,c 指定要导出的音效列表 */
const PRAISE_SOUNDS = ['praise', 'praiseShiny', 'praiseClutch', 'praisePhew'];
const sfxFlag = process.argv.find(a => a.startsWith('--sfx='));
const TARGET_SOUNDS = sfxFlag ? sfxFlag.slice('--sfx='.length).split(',').map(s => s.trim()).filter(Boolean) : PRAISE_SOUNDS;

/**
 * 鼓励人声：[key, 文本]，与 theme.ts 中 PRAISE_TIERS / PRAISE_SPECIAL 的 voice 对应
 * 统一用 en-US-AnaNeural（卡通可爱童声），略提音调与语速，更俏皮
 */
const VOICES = [
  ['good', 'Good!'], ['nice', 'Nice!'], ['cool', 'Cool!'],
  ['great', 'Great!'], ['wonderful', 'Wonderful!'],
  ['excellent', 'Excellent!'], ['fantastic', 'Fantastic!'],
  ['amazing', 'Amazing!'], ['awesome', 'Awesome!'],
  ['unbelievable', 'Unbelievable!'], ['unstoppable', 'Unstoppable!'],
  ['phew', 'Phew!'], ['shiny', 'Shiny!'], ['golden', 'Golden!'], ['magic', 'Magic!'],
  ['nicestart', 'Nice start!'], ['fever', 'Fever time!'], ['welldone', 'Well done!'], ['justintime', 'Just in time!'],
];
const VOICE = 'en-US-AnaNeural';

/** 去掉类型后按 CommonJS 方式取出 audio-catalog 的 soundFile / soundVariants（它只有 type import） */
function loadCatalog() {
  const src = stripTypeScriptTypes(fs.readFileSync(path.join(ROOT, 'assets/scripts/view/audio-catalog.ts'), 'utf-8'))
    .replace(/^\s*import\s.*$/gm, '').replace(/^export /gm, '');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${src};this.soundFile = soundFile; this.soundVariants = soundVariants;`, ctx);
  return ctx;
}

/** 加载 lamejs（它的 Node 入口有 bug，直接在沙箱里执行打包好的 lame.all.js） */
function loadLame() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fs.readFileSync(require.resolve('lamejs/lame.all.js'), 'utf-8')};this.lamejs = lamejs;`, ctx);
  return ctx.lamejs;
}

/** 立体声 Int16 PCM → mp3 Buffer */
function encodeMp3(lame, left, right) {
  const enc = new lame.Mp3Encoder(2, RATE, KBPS);
  const BLOCK = 1152;
  const chunks = Array.from({ length: Math.ceil(left.length / BLOCK) },
    (_, i) => enc.encodeBuffer(left.subarray(i * BLOCK, (i + 1) * BLOCK), right.subarray(i * BLOCK, (i + 1) * BLOCK)));
  return Buffer.concat([...chunks, enc.flush()].map(c => Buffer.from(c)));
}

/** 导出夸奖合成音：做法与 render-audio.mjs 相同（替换 AudioContext 为离线上下文 + 固定随机种子） */
async function exportPraise(lame, { soundFile, soundVariants }) {
  fs.mkdirSync(SFX_OUT, { recursive: true });
  const synth = stripTypeScriptTypes(fs.readFileSync(path.join(ROOT, 'assets/scripts/view/audio.ts'), 'utf-8'), { mode: 'transform' });
  const uri = `data:text/javascript;base64,${Buffer.from(synth).toString('base64')}`;
  const page = await openPage('about:blank', { port: 9338 });
  try {
    await page.evaluate(`(async () => {
      const { Sfx } = await import(${JSON.stringify(uri)});
      window.renderEffect = async (name, arg) => {
        const ctx = new OfflineAudioContext(2, ${RATE * 2}, ${RATE});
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
        const buf = await ctx.startRendering();
        return [Array.from(buf.getChannelData(0)), Array.from(buf.getChannelData(1))];
      };
    })()`);
    const exportedFiles = [];
    for (const name of TARGET_SOUNDS) {
      for (const arg of soundVariants[name] ?? [0]) {
        const [l, r] = await page.evaluate(`renderEffect(${JSON.stringify(name)}, ${arg})`);
        // 去掉尾部静音，保留 15ms 余量
        const last = l.findLastIndex((v, i) => Math.max(Math.abs(v), Math.abs(r[i])) >= 0.00018);
        const n = Math.min(l.length, Math.max(1, last + 1 + Math.round(RATE * 0.015)));
        const toPcm = ch => Int16Array.from(ch.slice(0, n), v => Math.round(Math.max(-1, Math.min(1, v)) * 32767));
        const file = `${soundFile(name, arg)}.mp3`;
        const dest = path.join(SFX_OUT, file);
        const mp3 = encodeMp3(lame, toPcm(l), toPcm(r));
        fs.writeFileSync(dest, mp3);
        exportedFiles.push(dest);
        console.log(`  sfx/${file}  ${(n / RATE).toFixed(2)}s  ${(mp3.length / 1024).toFixed(1)}KB`);
      }
    }
    return exportedFiles;
  } finally {
    page.close();
  }
}

/** 用 edge-tts 生成全部人声（需联网） */
function exportVoices() {
  fs.mkdirSync(VOICE_OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-'));
  const exportedFiles = [];
  try {
    VOICES.forEach(([key, text]) => {
      const out = path.join(tmp, `${key}.mp3`);
      const r = spawnSync('python', ['-m', 'edge_tts', '--voice', VOICE, '--pitch=+20Hz', '--rate=+8%',
        '--text', text, '--write-media', out], { encoding: 'utf-8' });
      if (r.status !== 0) { console.error(`  ✗ voice/${key}.mp3 生成失败：${(r.stderr ?? '').trim().split('\n').pop()}`); return; }
      const dest = path.join(VOICE_OUT, `${key}.mp3`);
      fs.copyFileSync(out, dest);
      exportedFiles.push(dest);
      console.log(`  voice/${key}.mp3  ${(fs.statSync(out).size / 1024).toFixed(1)}KB`);
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return exportedFiles;
}

/** 裁掉刚导出人声的首尾静音；不受 --no-normalize 影响 */
async function trimVoices(voiceFiles) {
  if (!voiceFiles.length) return;
  const { hasFfmpeg, trimVoiceSilence } = await import('./normalize-audio.mjs');
  if (!hasFfmpeg()) {
    console.warn('⚠ 未找到 ffmpeg，人声首尾静音未裁剪');
    return;
  }
  const changed = voiceFiles.filter(filePath => trimVoiceSilence(filePath).changed).length;
  console.log(`人声静音裁剪：调整 ${changed}/${voiceFiles.length} 个文件`);
}

/** 未传 --no-normalize 时，按分级标准自动归一化刚导出的文件（优先 ffmpeg，无则自动回退 WebAudio+lamejs） */
async function maybeNormalize(sfxFiles, voiceFiles) {
  if (process.argv.includes('--no-normalize')) return;
  const { normalizeBatch } = await import('./normalize-audio.mjs');
  const tasks = [
    ...sfxFiles.map(filePath => ({ filePath, tier: 'sfx', opts: { rate: RATE, kbps: `${KBPS}k`, channels: 2 } })),
    ...voiceFiles.map(filePath => ({ filePath, tier: 'voice', opts: { rate: RATE, kbps: `${KBPS}k` } })),
  ];
  const res = await normalizeBatch(tasks);
  console.log(`响度标准化完成（${res.backend}）：调整 ${res.changed}/${res.total} 个文件`);
}

(async () => {
  console.log('导出夸奖音效…');
  const sfxFiles = await exportPraise(loadLame(), loadCatalog());
  let voiceFiles = [];
  if (!process.argv.includes('--no-voice')) {
    console.log('生成鼓励人声…');
    voiceFiles = exportVoices();
  }
  await maybeNormalize(sfxFiles, voiceFiles);
  await trimVoices(voiceFiles);
  console.log('✓ 完成');
})().catch(err => { console.error(err); process.exit(1); });
