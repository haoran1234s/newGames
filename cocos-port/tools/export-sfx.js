/**
 * 音效导出：把 audio.ts 的 WebAudio 合成音离线渲染成 mp3，并用 edge-tts 生成鼓励人声
 * 小游戏没有浏览器 AudioContext，游戏内只能播放音频文件，所以合成音要先导出成文件
 *
 * 用法：node tools/export-sfx.js            → 导出音效 + 人声
 *       node tools/export-sfx.js --no-voice → 只导出合成音效（人声需联网，没网时用）
 * 依赖：Edge 浏览器（离线渲染，路径见 claw-machine-demo/test/cdp.js）、lamejs（npm i）、
 *       edge-tts（python -m pip install edge-tts，仅人声需要）
 * 输出：assets/resources/audio/*.mp3（重新导出会覆盖同名文件，.meta 保留不动）
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { stripTypeScriptTypes } = require('node:module');
const { openPage } = require('../../claw-machine-demo/test/cdp');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'assets/resources/audio');
const RATE = 44100;
/** mp3 码率（kbps）：短音效 64k 单声道听感足够，包体小 */
const KBPS = 64;

/** 要导出的合成音效：[文件名, 音效名, 参数, 渲染秒数] */
const SYNTH = [
  ...Array.from({ length: 10 }, (_, i) => [`elim_${i + 1}`, 'eliminate', i + 1, 0.9]),
  ...Array.from({ length: 5 }, (_, i) => [`praise_${i + 1}`, 'praise', i + 1, 1.2]),
  ['praise_shiny', 'praiseShiny', 0, 0.9],
  ['praise_clutch', 'praiseClutch', 0, 1.0],
  ['praise_phew', 'praisePhew', 0, 1.0],
];

/**
 * 鼓励人声：[文件名后缀, 文本]，文件名为 v_<后缀>.mp3，与 theme.ts 中 PRAISE_TIERS / PRAISE_SPECIAL 的 voice 对应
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

/** 加载 lamejs（它的 Node 入口有 bug，直接在沙箱里执行打包好的 lame.all.js） */
function loadLame() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fs.readFileSync(require.resolve('lamejs/lame.all.js'), 'utf-8')};this.lamejs = lamejs;`, ctx);
  return ctx.lamejs;
}

/** Float32 单声道 PCM → mp3 Buffer */
function encodeMp3(lame, samples) {
  const pcm = Int16Array.from(samples, v => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
  const enc = new lame.Mp3Encoder(1, RATE, KBPS);
  const BLOCK = 1152;
  const chunks = Array.from({ length: Math.ceil(pcm.length / BLOCK) }, (_, i) => enc.encodeBuffer(pcm.subarray(i * BLOCK, (i + 1) * BLOCK)));
  return Buffer.concat([...chunks, enc.flush()].map(c => Buffer.from(c)));
}

/** 去掉尾部静音（保留 30ms 余量），避免文件多出空白 */
function trimTail(samples) {
  const last = samples.findLastIndex(v => Math.abs(v) > 0.0008);
  return samples.slice(0, Math.min(samples.length, Math.max(1, last + Math.round(RATE * 0.03))));
}

/** 起一个临时静态服务，提供去掉类型的 audio.ts 和渲染页 */
function serve(audioJs) {
  const page = `<!doctype html><meta charset="utf-8"><script type="module">
    import { Sfx } from './audio.js';
    // 离线渲染一个音效：返回 Float32 单声道采样（立体声下混）
    window.renderSfx = async (name, arg, sec) => {
      const ac = new OfflineAudioContext(2, Math.ceil(${RATE} * sec), ${RATE});
      const sfx = new Sfx({ getItem: () => null, setItem: () => {} }, ac);
      sfx.synth(name, arg, 0);
      const buf = await ac.startRendering();
      const [l, r] = [buf.getChannelData(0), buf.getChannelData(1)];
      return Array.from(l, (v, i) => (v + r[i]) / 2);
    };
    window.ready = true;
  </script>`;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/audio.js')) { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(audioJs); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page);
  });
  return new Promise(res => server.listen(0, '127.0.0.1', () => res(server)));
}

/** 导出全部合成音效 */
async function exportSynth(lame) {
  const src = fs.readFileSync(path.join(ROOT, 'assets/scripts/view/audio.ts'), 'utf-8');
  // audio.ts 只有 type import，去掉类型后可直接当 ES 模块在浏览器里跑
  const audioJs = stripTypeScriptTypes(src).replace(/^\s*import\s.*$/gm, '');
  const server = await serve(audioJs);
  const page = await openPage(`http://127.0.0.1:${server.address().port}/`);
  try {
    for (let i = 0; i < 20 && !(await page.evaluate('window.ready === true')); i++) await new Promise(r => setTimeout(r, 200));
    for (const [file, name, arg, sec] of SYNTH) {
      const samples = trimTail(await page.evaluate(`renderSfx(${JSON.stringify(name)}, ${arg}, ${sec})`));
      const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      // 归一化到 -1dB 左右：小游戏没有母带压缩器，文件本身要够响又不破音
      const gain = peak > 0 ? 0.89 / peak : 1;
      const mp3 = encodeMp3(lame, samples.map(v => v * gain));
      fs.writeFileSync(path.join(OUT, `${file}.mp3`), mp3);
      console.log(`  ${file}.mp3  ${(samples.length / RATE).toFixed(2)}s  ${(mp3.length / 1024).toFixed(1)}KB`);
    }
  } finally {
    page.close();
    server.close();
  }
}

/** 用 edge-tts 生成全部人声（需联网） */
function exportVoices() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-'));
  VOICES.forEach(([key, text]) => {
    const file = path.join(OUT, `v_${key}.mp3`);
    const r = spawnSync('python', ['-m', 'edge_tts', '--voice', VOICE, '--pitch=+20Hz', '--rate=+8%',
      '--text', text, '--write-media', path.join(tmp, `${key}.mp3`)], { encoding: 'utf-8' });
    if (r.status !== 0) { console.error(`  ✗ v_${key}.mp3 生成失败：${(r.stderr ?? '').trim().split('\n').pop()}`); return; }
    fs.copyFileSync(path.join(tmp, `${key}.mp3`), file);
    console.log(`  v_${key}.mp3  ${(fs.statSync(file).size / 1024).toFixed(1)}KB`);
  });
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  console.log('导出合成音效…');
  await exportSynth(loadLame());
  if (!process.argv.includes('--no-voice')) {
    console.log('生成鼓励人声…');
    exportVoices();
  }
  const total = fs.readdirSync(OUT).filter(f => f.endsWith('.mp3')).reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0);
  console.log(`✓ 完成 → ${path.relative(ROOT, OUT)}，共 ${(total / 1024).toFixed(0)}KB`);
})().catch(err => { console.error(err); process.exit(1); });
