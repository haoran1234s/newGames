import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { registerHooks, stripTypeScriptTypes } from 'node:module';

import { ClawGame, MemoryStorage } from '../assets/scripts/core/game-core.ts';
import { MIX, musicMix } from '../assets/scripts/view/music-mix.ts';

const tracks = ['pond', 'melody', 'rhythm'];

test('场景及对局混音：连抓与连击提亮，狂热优先于倒计时，危机 / 暂停及结算优先', () => {
  const game = new ClawGame({ storage: new MemoryStorage() });
  function expect(changes: Partial<ClawGame>, key: keyof typeof MIX) {
    Object.assign(game, changes);
    assert.equal(musicMix(game), MIX[key], key);
  }
  expect({ scene: 'menu' }, 'home');
  expect({ scene: 'garden' }, 'garden');
  expect({ scene: 'prep' }, 'ready');
  expect({ scene: 'play', intro: true }, 'ready');
  expect({ intro: false, timeLeft: 7.01, hooksLeft: 0, combo: 1, catchStreak: 2 }, 'play');
  expect({ combo: 2 }, 'chain');
  expect({ combo: 0, catchStreak: 3 }, 'chain');
  expect({ timeLeft: 7 }, 'urgent');
  expect({ isHookLimited: true, hooksLeft: 3, catchStreak: 0 }, 'play');
  expect({ hooksLeft: 2, timeLeft: 50 }, 'urgent');
  expect({ feverT: 1 }, 'fever');
  expect({ crisisT: 1 }, 'quiet');
  expect({ crisisT: 0, paused: true }, 'quiet');
  expect({ paused: false, clearT: 1 }, 'end');
  expect({ scene: 'win', clearT: 0 }, 'end');
  expect({ scene: 'fail' }, 'end');
  assert.ok(MIX.play[1] < MIX.chain[1] && MIX.play[2] < MIX.chain[2] && MIX.chain[2] < MIX.fever[2]);
  assert.ok(MIX.urgent[1] < MIX.play[1] && MIX.urgent[2] > MIX.play[2]);
  assert.deepEqual(MIX.end, [0, 0, 0]);
});

test('三轨 MP3 扣除编码器前后填充后均为 16 小节，资源目录不超过 900 KB', () => {
  const dir = new URL('../assets/game-art/audio/bgm/', import.meta.url);
  const bytes = readdirSync(dir).reduce((n, f) => n + statSync(new URL(f, dir)).size, 0);
  assert.ok(bytes <= 900_000, `${bytes} bytes`);
  for (const name of tracks) {
    // FFmpeg/libmp3lame 的 MPEG-1 单声道 Info 帧，读帧数及 LAME gapless 字段；单测无需安装 ffprobe。
    const file = readFileSync(new URL(name + '.mp3', dir));
    const info = file.indexOf('Info');
    assert.ok(info >= 21, name);
    assert.equal(file[info - 20] & 0xfe, 0xfa, 'MPEG-1 Layer III');
    assert.equal(file[info - 19] & 12, 8, '32 kHz');
    assert.equal(file[info - 18] >> 6, 3, 'mono');
    assert.equal(file.readUInt32BE(info + 4), 15, 'frames / bytes / TOC / quality');
    const frames = file.readUInt32BE(info + 8);
    const trim = file.readUIntBE(info + 120 + 21, 3);
    const samples = frames * 1152 - (trim >> 12) - (trim & 4095);
    assert.equal(samples, 32 * 32000, name);
  }
});

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const assetManager = { utils: { getUrlWithUuid: id => id } };
  export class AudioClip {}
  export class AudioSource {}
`);
const hook = registerHooks({
  resolve(id, context, next) {
    if (id === 'cc') return { url: mock, shortCircuit: true };
    return next(id === './audio' || id === './audio-catalog' ? id + '.ts' : id, context);
  },
  load(url, context, next) {
    if (!url.endsWith('/audio-playback.ts')) return next(url, context);
    const source = stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' });
    return { format: 'module', shortCircuit: true, source };
  },
});
const { WeChatPlayback } = await import('../assets/scripts/view/audio-playback.ts').finally(() => hook.deregister());
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function player() {
  const reads: string[] = [];
  const sources: Source[] = [];
  class Source {
    loop = false;
    when = -1;
    stopped = false;
    gain = { value: 0 };
    onended?: () => void;
    start(t: number) { this.when = t; }
    connect(node: { gain: typeof this.gain }) { this.gain = node.gain; }
    stop() { this.stopped = true; }
    disconnect() {}
  }
  const ctx = {
    state: 'running', currentTime: 10, destination: {},
    createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }),
    createBufferSource() { const src = new Source(); sources.push(src); return src; },
    decodeAudioData(_bytes: ArrayBuffer, ok: (buf: object) => void) { ok({ duration: 32 }); },
  };
  const wx = {
    createWebAudioContext: () => ctx,
    getFileSystemManager: () => ({
      readFile(o: { filePath: string; success: (data: { data: ArrayBuffer }) => void }) {
        reads.push(o.filePath);
        o.success({ data: new ArrayBuffer(1) });
      },
    }),
  };
  const bundle = { getDirWithPath: (dir: string) => dir === 'audio/bgm'
    ? tracks.map(uuid => ({ uuid, path: dir + '/' + uuid })) : [] };
  const p = new WeChatPlayback({ isValid: true } as never, bundle as never, wx as never);
  return { p, reads, sources, ctx };
}

test('首触后异步加载，全轨共用一个未来起拍点，混音不重启，结果页淡出释放', async t => {
  const { p, reads, sources, ctx } = player();
  t.after(() => p.destroy());
  await p.prepare([]);
  p.show();
  p.updateMusic(MIX.home, .1);
  assert.deepEqual(reads, []);
  await p.resume();
  p.updateMusic(MIX.play, .1);
  assert.equal(sources.length, 0);
  await flush();
  p.updateMusic(MIX.play, .1);
  assert.deepEqual(reads, tracks);
  assert.equal(sources.length, 3);
  assert.ok(sources.every(s => s.loop && s.when === sources[0].when && s.when > ctx.currentTime));
  const beat = sources[2].gain.value;
  p.updateMusic(MIX.fever, .1);
  assert.equal(sources.length, 3);
  assert.ok(sources[2].gain.value > beat && sources[2].gain.value < MIX.fever[2]);
  p.updateMusic(MIX.end, .02);
  assert.ok(sources.every(s => !s.stopped));
  for (let i = 0; i < 60; i++) p.updateMusic(MIX.end, .02);
  assert.equal(sources.length, 3);
  assert.ok(sources.every(s => s.stopped && s.gain.value === 0));
});

test('静音、音乐音量为零、后台均停轨，恢复复用缓存，不追播后台事件', async t => {
  const { p, reads, sources } = player();
  t.after(() => p.destroy());
  await p.prepare([]);
  await p.resume();
  const frame = () => p.updateMusic(MIX.play, .05);
  frame();
  p.suspend();
  await flush();
  frame();
  assert.equal(sources.length, 0);
  p.show();
  frame();
  assert.equal(sources.length, 3);
  for (const toggle of [(off: boolean) => p.setMuted(off), (off: boolean) => p.setMusicVolume(off ? 0 : 1),
    (off: boolean) => off ? p.suspend() : p.show()]) {
    toggle(true);
    frame();
    assert.ok(sources.every(s => s.stopped));
    toggle(false);
    frame();
    assert.equal(sources.filter(s => !s.stopped).length, 3);
  }
  assert.equal(reads.length, 3);
});

test('Web 合成入口和微信音效都会压低音乐，短事件不缩短消除让位，人声和进化配乐结束后缓升', async t => {
  const { p, sources } = player();
  t.after(() => p.destroy());
  await p.prepare([]);
  await p.resume();
  const step = (seconds: number) => p.updateMusic(MIX.play, seconds);
  step(.01);
  await flush();
  step(2);
  const volume = () => sources[0].gain.value;
  const full = volume();
  assert.equal(full, MIX.play[0]);
  p.playAccent('grab', 1);
  step(.1);
  const duck = volume();
  assert.ok(duck > 0 && duck < .85 * full);
  step(.08);
  step(.1);
  assert.ok(volume() > duck && volume() < full, '抓取后慢慢推回');
  step(2);
  p.playEffect('eliminate', 1);
  step(.12);
  p.playEffect('deposit', 1);
  step(.20);
  const held = volume();
  step(.1);
  assert.ok(volume() <= held && held < .7 * full);
  step(.1);
  step(2);
  assert.equal(volume(), full);
  p['buffers'].set('voice/nice', { duration: 1 } as AudioBuffer);
  assert.ok(p.playVoice('nice'));
  step(.3);
  assert.ok(volume() > held && volume() < .36 * full, '人声单独让位比关键音浅，仍压到约 35%');
  sources.at(-1)!.onended?.();
  step(2);
  assert.equal(volume(), full);
  p['buffers'].set('awakening', { duration: 3 } as AudioBuffer);
  assert.ok(p.playAwakening());
  step(.5);
  assert.equal(volume(), 0);
  assert.ok(!sources[0].stopped, '保留原循环拍点');
  p.stopAwakening();
  step(.1);
  assert.ok(volume() > 0 && volume() < full);
  step(2);
  assert.equal(volume(), full);
});
