// Node 24: 无绘制的真实 Renderer + 播放器。只在同步执行一局期间接管时钟。
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { ClawGame, MemoryStorage, seededRandom } from '../assets/scripts/core/game-core.ts';
import { readPlay } from './playtest.js';

const stub = 'data:text/javascript,' + encodeURIComponent(`
  export class Color { static fromHEX() {} clone() { return this; } }
  export class Vec3 {}
  export class AudioClip {}
  export class AudioSource {}
  export const assetManager = {};
`);
const hook = registerHooks({
  resolve(id, context, next) {
    if (id === 'cc') return { url: stub, shortCircuit: true };
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, context);
  },
  load(url, context, next) {
    if (!url.includes('/assets/scripts/view/')) return next(url, context);
    const source = stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' });
    return { format: 'module', shortCircuit: true, source };
  },
});
const [{ Renderer }, { WeChatPlayback }] = await Promise.all([
  import('../assets/scripts/view/renderer.ts'), import('../assets/scripts/view/audio-playback.ts'),
]).finally(() => hook.deregister());

// 第 15 关每 22 帧决策一次，模拟观察与反应耗时；仍逐帧推进玩法和音频。
export const cases = [[1, 1], [3, 1], [5, 1], [15, 15, 22]];
export const critical = ['eliminate', 'clear', 'win', 'feverOn', 'starPop'];
export const audioDir = new URL('../assets/game-art/audio/', import.meta.url);
// 从 LAME 的 Info 帧扣除首尾 padding，单测不依赖 FFmpeg。
const clips = new Map();
for (const dir of ['voice', 'hits', 'sfx']) {
  for (const file of readdirSync(new URL(dir + '/', audioDir)).filter(f => f.endsWith('.mp3'))) {
    const data = readFileSync(new URL(`${dir}/${file}`, audioDir));
    const i = data.indexOf('Info');
    // 少数早期人声无 Info：ID3 后是 48 kbps CBR、24 kHz MPEG-2。
    if (i < 0 && data.readUInt32BE(45) === 0xfff364c4) {
      const key = (dir === 'sfx' ? '' : dir + '/') + file.slice(0, -4);
      clips.set(key, { key, duration: (data.length - 45) / 6000 });
      continue;
    }
    if (i < 0 || data.readUInt32BE(i + 4) !== 15) throw Error(`Unsupported MP3: ${file}`);
    const trim = data.readUIntBE(i + 141, 3), frames = data.readUInt32BE(i + 8);
    // MPEG-1 立体声的 side info 比单声道多 15 字节（礼炮）。
    const header = [36, 21, 13].map(offset => i - offset).find(j => data[j] === 255 && (data[j + 1] & 0xe0) === 0xe0);
    if (header == null) throw Error(`Invalid MP3 header: ${file}`);
    const mpeg1 = (data[header + 1] & 0xfe) === 0xfa;
    const rate = [44100, 48000, 32000][(data[header + 2] >> 2) & 3] / (mpeg1 ? 1 : 2);
    const duration = (frames * (mpeg1 ? 1152 : 576) - (trim >> 12) - (trim & 4095)) / rate;
    if (!(duration > 0 && duration < 5)) throw Error(`Invalid duration: ${file}`);
    const key = (dir === 'sfx' ? '' : dir + '/') + file.slice(0, -4);
    clips.set(key, { key, duration });
  }
}

function withClock(seed, fn) {
  const saved = { setTimeout, clearTimeout }, now = Date.now, random = Math.random;
  const timers = new Set();
  let ms = 0;
  globalThis.setTimeout = (callback, delay) => {
    const timer = { at: ms + delay, callback };
    timers.add(timer);
    return timer;
  };
  globalThis.clearTimeout = id => timers.delete(id);
  Date.now = () => 1700000000000 + Math.round(ms);
  Math.random = seededRandom(seed ^ 10393);
  try {
    return fn(() => ms / 1000, target => {
      for (;;) {
        let first;
        for (const t of timers) if (t.at <= target && (!first || t.at < first.at)) first = t;
        if (!first) break;
        ms = first.at;
        timers.delete(first);
        first.callback();
      }
      ms = target;
    });
  } finally {
    Object.assign(globalThis, saved);
    Date.now = now;
    Math.random = random;
  }
}

// 在 AudioBufferSource 边界记录启动、自然结束与低优先级抢占；冷却、抢占、重音选择、
// 播报成功与否都运行生产代码。合成乐谱同时用于分析录音重音的音高。
function recorder(game, storage, time, log) {
  let event;
  const player = new WeChatPlayback({ isValid: true }, {});
  const context = {
    state: 'running', get currentTime() { return time(); },
    createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, disconnect() {} }),
    createBufferSource: () => ({
      connect(node) { this.node = node; }, disconnect() {},
      playbackRate: { value: 1 },
      start(when) {
        if (this.loop) throw Error('不应启动循环');
        const { key, duration } = this.buffer;
        const rate = this.playbackRate.value;
        // 按上下文时间延迟起播的人声，起止时间与结束回调一并顺延。
        const t = Math.max(time(), when ?? 0);
        const rec = { t, key: key.includes('/') ? key : 'sfx/' + key, rate, volume: this.node.gain.value, end: t + duration / rate };
        if (key.startsWith('voice/')) log.voices.push(rec);
        else Object.assign(event, { clip: rec, played: true });
        this.rec = rec;
        setTimeout(() => this.onended?.(), (rec.end - time()) * 1000);
      },
      stop(at) {
        if (!this.rec || this.rec.cut != null) return;
        this.rec.cut = time();
        this.rec.end = Math.min(this.rec.end, at ?? time());
      },
    }),
  };
  // 取微信播放路径的真实母带参数。
  const params = ['threshold', 'knee', 'ratio', 'attack', 'release'];
  context.createDynamicsCompressor = () => ({ connect() {}, ...Object.fromEntries(params.map(k => [k, {}])) });
  player.setupMasterGraph(context);
  log.clipMaster = { gain: player.masterGain.gain.value,
    compressor: Object.fromEntries(params.map(k => [k, player.compressor[k].value])) };
  Object.assign(player, { context, unlocked: true, buffers: new Map(clips) });
  const renderer = new Renderer({}, game, storage, player, true);
  const sfx = renderer.sfx, play = sfx.play.bind(sfx);
  const synthesize = sfx.synthesize.bind(sfx);
  Object.assign(sfx, {
    tone: o => event.notes.push(o), noise: o => event.notes.push({ ...o, noise: true }),
    play(name, arg = 0, pan = 0) {
      event = { t: time(), name, arg, pan, played: false, notes: [] };
      log.events.push(event);
      play(name, arg, pan);
      if (event.clip) synthesize(name, arg, pan);
      log.maxVoices = Math.max(log.maxVoices, player.playing.size);
    },
  });
  return { renderer, player };
}

// 只替换结算状态，事件、逐帧落点与声部管理均走正式代码，方便对比丰收与普通结算。
export function previewWin(stars, fps = 60) {
  return withClock(1, (time, advance) => {
    const storage = new MemoryStorage();
    const game = new ClawGame({ storage, random: seededRandom(1) });
    const log = { stars, maxVoices: 0, events: [], voices: [], duration: 3.25 };
    const { renderer } = recorder(game, storage, time, log);
    Object.assign(game, { scene: 'win', winStars: stars, winCoins: 60, winPiggy: stars === 3 ? 5 : 0,
      lastWinDelta: { firstClear: stars === 3 }, resultRecordText: '' });
    renderer.onEvent({ type: 'scene', scene: 'win' });
    renderer.onEvent({ type: 'sfx', name: 'win' });
    for (let frame = 1; frame <= log.duration * fps; frame++) {
      advance(frame * 1000 / fps);
      renderer.update(1 / fps, 1 / fps);
    }
    return log;
  });
}

export function simulate(level, seed, cadence = 1) {
  return withClock(seed, (time, advance) => {
    const log = { level, seed, cadence, maxVoices: 0, events: [], voices: [], frames: [], taps: [], core: [] };
    const storage = new MemoryStorage();
    let view;
    const game = new ClawGame({ storage, intro: true, random: seededRandom(seed), emit(e) {
      if (e.type === 'sfx') log.core.push({ t: time(), ...e });
      view?.renderer.onEvent(e);
    } });
    view = recorder(game, storage, time, log);
    const { renderer, player } = view;
    game.startLevel(level - 1);
    let settled;
    const raw = 1 / 60;
    for (let i = 0; i < 180 * 60; i++) {
      advance(i * 1000 / 60);
      if (game.intro && i === 30) {
        renderer.pressBtn('introStart', 187, 400);
        game.beginPlay();
      } else if (!game.intro && i % cadence === 0 && readPlay(game, view).drop && game.tap()) log.taps.push(time());
      // game-view.ts stepFrame：顿帧只减慢玩法，不减慢听觉和视觉反馈。
      const dt = game.hitStop > 0 ? raw * .08 : raw;
      game.hitStop = Math.max(0, game.hitStop - raw);
      game.update(dt, raw);
      renderer.sfx.updatePlayback();
      renderer.update(raw, dt);
      const state = game.scene === 'win' || game.scene === 'fail' || game.clearT > 0 ? 'end'
        : game.feverT > 0 ? 'fever' : game.timeLeft <= 7 ? 'urgent' : game.scene;
      log.frames.push({ t: time(), timeLeft: game.timeLeft, state, speaking: player.speaking });
      if (game.scene === 'win' || game.scene === 'fail') settled ??= i;
      if (i - settled >= 210) return Object.assign(log, { scene: game.scene, score: game.score,
        stars: game.winStars, settled: settled / 60, duration: (i + 1) / 60 });
    }
    throw Error(`未结算 L${level}/${seed}`);
  });
}
