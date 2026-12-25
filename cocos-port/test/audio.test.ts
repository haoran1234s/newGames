import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import type { AssetManager, Node } from 'cc';
import { Sfx } from '../assets/scripts/view/audio.ts';
import type { SoundName } from '../assets/scripts/view/audio.ts';
import { soundFile, soundVariants } from '../assets/scripts/view/audio-catalog.ts';
import { ClawGame, CONFIG, MemoryStorage, seededRandom } from '../assets/scripts/core/game-core.ts';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const assetManager = { utils: { getUrlWithUuid: uuid => 'subpackages/game-art/native/' + uuid + '.mp3' } };
  export class AudioClip {}
  export class AudioSource {
    static EventType = { ENDED: 'ended' };
    events = [];
    isValid = true;
    active = false;
    playOneShot(clip) { this.events.push(clip.path); }
    play() { this.active = true; this.events.push(this.clip.path); }
    stop() { this.active = false; }
    destroy() { this.isValid = false; }
  }
`);
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cc') return { url: mock, shortCircuit: true };
    return next(specifier === './audio-catalog' || specifier === './audio' ? specifier + '.ts' : specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('/audio-playback.ts')) return next(url, context);
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }) };
  },
});
const { WeChatPlayback, PITCH_VARIED_SFX, PITCH_JITTER } = await import('../assets/scripts/view/audio-playback.ts').finally(() => hook.deregister());

const createGain = () => ({ gain: { value: 1 }, connect() {}, disconnect() {} });

function setupPlayback(native: boolean, failingFile?: string, files = ['tap', 'grab', 'tick-2']) {
  const sources: { events: string[]; active: boolean; volume: number }[] = [];
  const loads: string[] = [];
  const reads: string[] = [];
  const decodes: number[] = [];
  const voices: { stopped: boolean; onended: (() => void) | null }[] = [];
  let ended: ((source: (typeof sources)[number]) => void) | undefined;
  const node = {
    isValid: true,
    on(event: string, fn: typeof ended) { if (event === 'ended') ended = fn; },
    off(event: string, fn: typeof ended) { if (event === 'ended' && ended === fn) ended = undefined; },
    addComponent(Ctor: new () => (typeof sources)[number]) {
      const source = new Ctor();
      sources.push(source);
      return source;
    },
  };
  const bundle = {
    getDirWithPath: (dir: string) => files.map(uuid => ({ uuid, path: 'audio/sfx/' + uuid })).filter(e => e.path.startsWith(dir + '/')),
    load(path: string, _type: unknown, callback: (err: null, clip: { path: string; duration: number }) => void) {
      loads.push(path);
      callback(null, { path, duration: 1 });
    },
  };
  const context = {
    state: 'suspended',
    destination: {},
    createGain,
    resume() { this.state = 'running'; },
    createBufferSource() {
      const voice = {
        stopped: false, onended: null,
        connect() {}, disconnect() {}, start() {},
        stop() { this.stopped = true; },
      };
      voices.push(voice);
      return voice;
    },
    decodeAudioData(data: ArrayBuffer, resolve: (buffer: object) => void, reject: (err: Error) => void) {
      const index = new Uint8Array(data)[0];
      decodes.push(index);
      if (files[index] === failingFile) reject(new Error('decode failed'));
      else resolve({});
    },
  };
  const wx = {
    createWebAudioContext: native ? () => context : undefined,
    getFileSystemManager: () => ({
      readFile({ filePath, success }: { filePath: string; success: (data: { data: ArrayBuffer }) => void }) {
        reads.push(filePath);
        const index = files.indexOf(filePath.split('/').at(-1)!.slice(0, -4));
        assert.notEqual(index, -1);
        success({ data: Uint8Array.of(index).buffer });
      },
    }),
  } as unknown as ConstructorParameters<typeof WeChatPlayback>[2];
  const playback = new WeChatPlayback(node as unknown as Node, bundle as unknown as AssetManager.Bundle, wx);
  return { playback, loads, reads, decodes, voices, sources, context, get ended() { return ended; } };
}

test('微信和降级端均不加载旧配乐；调整音乐开关、切回前台也不会起播', async t => {
  for (const native of [true, false]) {
    const { playback, reads, loads, sources, voices } = setupPlayback(native, undefined, ['tap', 'awakening', 'feverBeat-0']);
    t.after(() => playback.destroy());
    const list = t.mock.method(playback['bundle'], 'getDirWithPath');
    const sfx = new Sfx(new MemoryStorage(), playback, true);
    await playback.prepare();
    await sfx.resume();
    for (const value of [1, 0, 1]) {
      sfx.setMusicVolume(value);
      assert.equal(sfx.playAwakening(), false);
      playback.updateMusic([1, 1, 1], .016);
      sfx.suspend();
      sfx.show();
      await sfx.resume();
    }
    assert.ok(!list.mock.calls.some(call => call.arguments[0] === 'audio/bgm'));
    assert.deepEqual([...reads, ...loads], [native ? 'subpackages/game-art/native/tap.mp3' : 'audio/sfx/tap']);
    assert.equal(voices.length, 0);
    assert.ok(sources.every(s => !s.events.length));
  }
});

test('音乐与音效独立记忆，调整分档不会解除总静音，异常存档恢复默认', () => {
  const store = new MemoryStorage();
  const first = new Sfx(store, undefined, true);
  first.setMuted(true);
  first.setMusicVolume(1 / 3);
  first.setEffectsVolume(0);
  const second = new Sfx(store, undefined, true);
  assert.equal(second.muted, true);
  second.toggleMute();
  assert.equal(second.musicVolume, 1 / 3);
  assert.equal(second.effectsVolume, 0);
  store.setItem('tt_music_volume', '-1');
  store.setItem('tt_effects_volume', '损坏');
  const next = new Sfx(store, undefined, true);
  assert.equal(next.musicVolume, 1);
  assert.equal(next.effectsVolume, 1);
});

test('成就音均有有效的音频资源与独立导入标识', () => {
  const keys = ['hits/land', 'hits/precise', 'hits/pinch', 'hits/victory',
    ...Array.from({ length: 7 }, (_, i) => 'hits/lift-' + (i + 1))];
  const uuids = new Set<string>();
  for (const key of keys) {
    const path = new URL('../assets/game-art/audio/' + key + '.mp3', import.meta.url);
    assert.ok(readFileSync(path).length > 512, key);
    const meta = JSON.parse(readFileSync(new URL(path.href + '.meta'), 'utf8'));
    assert.equal(meta.importer, 'audio-clip');
    uuids.add(meta.uuid);
  }
  assert.equal(uuids.size, keys.length);
});

test('WeChat predecodes each SFX once, reuses the buffers and caps playback at six voices', async () => {
  const { playback, loads, reads, decodes, voices, sources, context } = setupPlayback(true);
  const storage = new MemoryStorage();
  storage.setItem('tt_muted', '1');
  const sfx = new Sfx(storage, playback, true);
  await playback.prepare();
  sfx.play('grab');
  assert.equal(voices.length, 0);
  await sfx.resume();
  assert.equal(context.state, 'running');
  sfx.toggleMute();
  for (const key of ['starPop-0', 'starPop-1', 'starPop-2', 'win', 'clear', 'coin']) {
    playback['buffers'].set(key, { duration: 1 } as AudioBuffer);
  }
  for (const n of [0, 1, 2]) playback.playEffect('starPop', n);
  for (const name of ['win', 'clear', 'coin', 'tick'] as const) playback.playEffect(name, 2);
  assert.equal(voices.length, 7);
  assert.equal(voices.filter(voice => !voice.stopped).length, 6);
  assert.equal(voices[0].stopped, true);
  assert.equal(reads.length, 3);
  assert.deepEqual(decodes.sort(), [0, 1, 2]);
  assert.deepEqual(loads, []);
  assert.deepEqual(sources, []);
  sfx.setMuted(true);
  assert.ok(voices.every(voice => voice.stopped));
  assert.equal(storage.getItem('tt_muted'), '1');
  playback.destroy();
});

test('通关片预热优先且繁忙时仍能发声；慢解码只接续本次结算，静音取消', async t => {
  for (const cancel of [false, true]) {
    const { playback, context, reads, voices } = setupPlayback(true, undefined, ['tap', 'drop', 'win']);
    t.after(() => playback.destroy());
    let release!: () => void;
    context.decodeAudioData = (data, ok) => {
      if (new Uint8Array(data)[0] === 2) release = () => ok({ duration: .88 });
      else ok({});
    };
    playback.setGameplayBusy(true);
    const ready = playback.prepareForBoot();
    const sfx = new Sfx(new MemoryStorage(), playback, true);
    await sfx.resume();
    assert.ok(reads[0].endsWith('/win.mp3'));
    sfx.play('win');
    if (cancel) { sfx.setMuted(true); sfx.setMuted(false); }
    release();
    await ready;
    assert.equal(voices.length, cancel ? 0 : 1);
    assert.equal(reads.length, 3);
  }
});

test('满载时通关号角仍起播，保留人声，普通音和逐星不抢断号角', async t => {
  for (const native of [true, false]) {
    const { playback, voices, sources } = setupPlayback(native, undefined,
      ['win', 'coin', 'tap', 'starPop-0', 'starPop-1', 'starPop-2']);
    t.after(() => playback.destroy());
    const sfx = new Sfx(new MemoryStorage(), playback, true);
    await playback.prepare();
    await sfx.resume();
    const hit = { path: 'audio/hits/victory', duration: 1.9 };
    const voice = { path: 'audio/voice/welldone', duration: 1 };
    if (native) {
      playback['buffers'].set('hits/victory', hit as unknown as AudioBuffer);
      playback['buffers'].set('voice/welldone', voice as unknown as AudioBuffer);
    } else {
      playback['clips'].set('voice/welldone', voice as never);
    }
    assert.ok(sfx.voice('welldone'));
    for (let i = 0; i < 5; i++) playback.playEffect('coin', 0);
    sfx.play('win');
    const active = () => native
      ? voices.filter(v => !v.stopped).map(v => (v as typeof v & { buffer: unknown }).buffer)
      : sources.filter(s => s.active).map(s => s.events.at(-1));
    const victory = native ? hit : 'audio/sfx/win';
    assert.ok(active().includes(victory), '六轨均为奖励或人声也要起播');
    assert.ok(playback.speaking);
    sfx.play('tap');
    for (const i of [0, 1, 2]) sfx.play('starPop', i);
    assert.ok(active().includes(victory));
    assert.equal(active().length, 6);
  }
});

test('WeChat falls back only for the failed decode and caches the Cocos clip before play', async () => {
  const { playback, loads, voices, sources } = setupPlayback(true, 'grab');
  await playback.prepare();
  await playback.resume();
  playback.playEffect('grab', 0);
  playback.playEffect('tick', 2);
  assert.deepEqual(loads, ['audio/sfx/grab']);
  assert.equal(voices.length, 1);
  assert.equal(sources.length, 6);
  assert.deepEqual(sources[0].events, ['audio/sfx/grab']);
  playback.destroy();
});

test('双钩同帧送达两对双胞胎只响一声，下一次独立送达仍能发声', async t => {
  const { playback, sources } = setupPlayback(false, undefined, ['twinPair']);
  const sfx = new Sfx(new MemoryStorage(), playback, true);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const play = t.mock.method(playback, 'playEffect');
  const game = new ClawGame({ storage: new MemoryStorage(), random: seededRandom(1), emit(e) {
    if (e.type === 'sfx' && e.name === 'twinPair') sfx.play(e.name);
  } });
  game.startLevel(60);
  const pairs = game.items.filter(it => it.twinPair);
  assert.equal(game.claws.length, 2);
  game.claws.forEach((claw, i) => {
    pairs[i].state = 'hooked';
    Object.assign(claw, { state: 'RISE', y: CONFIG.clawHomeY + .01, grabbed: pairs[i], vy: 200 });
  });
  game['updateClaw'](1 / 60);
  assert.ok(pairs.slice(0, 2).every(it => it.state === 'deliver'));
  assert.equal(play.mock.callCount(), 1);
  assert.deepEqual(sources.flatMap(s => s.events), ['audio/sfx/twinPair']);
  assert.ok(sources[0].volume > .5 && sources[0].volume < .6);
  now += 55;
  sfx.play('twinPair');
  assert.equal(play.mock.callCount(), 2);
});

test('增益节点不可用时回退录音，播报不压低已有音效，滑杆统一调节', async t => {
  const { playback, sources, context, reads } = setupPlayback(true);
  t.after(() => playback.destroy());
  Object.assign(context, { createGain: undefined });
  await playback.prepare();
  await playback.resume();
  assert.deepEqual(reads, []);
  let now = 5000;
  t.mock.method(Date, 'now', () => now);
  playback['clips'].set('voice/nice', { path: 'voice/nice', duration: .8 } as never);
  playback.playEffect('tap', 0);
  const base = sources[0].volume;
  assert.ok(base <= .6);
  assert.equal(playback.playVoice('missing'), false);
  assert.equal(playback.playVoice('nice'), true);
  playback.playEffect('grab', 0);
  assert.ok(sources[0].volume === base && sources[0].volume === sources[2].volume);
  playback.setEffectsVolume(.5);
  assert.ok(sources[0].volume === base * .5);
  now += 980;
  playback.playEffect('tick', 2);
  assert.equal(playback.speaking, false);
  assert.equal(sources[0].volume, base * .5);
  assert.equal(sources[2].volume, base * .5);
});

test('固定六槽降级池：反复播放、回收与切换音量不再新增组件', async t => {
  const { playback, loads, reads, sources } = setupPlayback(false);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const pool = sources.slice();
  assert.equal(pool.length, 6);
  for (let i = 0; i < 80; i++) {
    playback.playEffect('tick', 2);
    playback.setEffectsVolume(.8);
    now += 1200;
  }
  assert.deepEqual(loads.sort(), ['audio/sfx/grab', 'audio/sfx/tap', 'audio/sfx/tick-2']);
  assert.deepEqual(reads, []);
  assert.deepEqual(sources, pool);
  assert.equal(sources.flatMap(s => s.events).length, 80);
});

test('Cocos 结束事件立即释放正确槽位，重复播放优先复用原片段，销毁时解绑', async () => {
  const state = setupPlayback(false, undefined, ['eliminate-1', 'coin']);
  const { playback, sources } = state;
  await playback.prepare();
  await playback.resume();
  playback.playEffect('eliminate', 1);
  playback.playEffect('coin', 0);
  for (const slot of sources.slice(0, 2)) {
    slot.active = false;
    state.ended!(slot);
  }
  assert.equal(playback['playing'].size, 0);
  playback.playEffect('eliminate', 1);
  assert.equal(sources[0].events.length, 2);
  assert.equal(sources[1].events.length, 1);
  assert.equal(sources.length, 6);
  playback.destroy();
  assert.equal(state.ended, undefined);
});

test('首屏后常用变体在对局中预解码；冷门音效未就绪时播放路径不读文件', async t => {
  const { playback, reads, decodes, voices } = setupPlayback(true, undefined,
    ['tap', 'eliminate-10', 'reel-1_25', 'bonusTick-21', 'gardenPlace']);
  t.after(() => playback.destroy());
  playback.setGameplayBusy(true);
  await playback.prepareForBoot();
  await playback.resume();
  for (let i = 0; i < 40 && decodes.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(decodes.slice().sort(), [0, 1, 2, 3]);
  playback.playEffect('eliminate', 10);
  playback.playEffect('gardenPlace', 0);
  assert.equal(voices.length, 1);
  assert.equal(reads.length, 4);
  playback.setGameplayBusy(false);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(decodes.length, 5);
  assert.equal(voices.length, 1, '不追播旧事件');
});

test('同音效节流：棘轮与落槽抑制连发，跳帧多颗星不合并、同一颗不重播', async t => {
  const { playback, voices } = setupPlayback(true, undefined, ['reel-1', 'deposit', 'starPop-0', 'starPop-1', 'starPop-2']);
  t.after(() => playback.destroy());
  const sfx = new Sfx(new MemoryStorage(), playback, true);
  await playback.prepare();
  await sfx.resume();
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const name of ['reel', 'deposit'] as const) {
    sfx.play(name);
    now += 30;
    sfx.play(name);
  }
  for (const arg of [0, 0, 1, 2]) sfx.play('starPop', arg);
  assert.equal(voices.length, 5);
  // 棘轮最短续订间隔约 67ms，必须放行
  now += 35;
  sfx.play('reel');
  assert.equal(voices.length, 6);
  assert.ok(voices.every(v => !v.stopped));
});

test('every synthesized sound and argument variant has a recorded MP3', () => {
  const synth = readFileSync(new URL('../assets/scripts/view/audio.ts', import.meta.url), 'utf8');
  const names = [...synth.matchAll(/^\s*case '([a-zA-Z]+)':/gm)].map(match => match[1] as SoundName);
  assert.ok(names.length > 0);
  for (const name of names) {
    for (const arg of soundVariants[name] ?? [0]) {
      const file = soundFile(name, arg);
      assert.ok(existsSync(new URL(`../assets/game-art/audio/sfx/${file}.mp3`, import.meta.url)), file);
    }
  }
  assert.equal(soundFile('reel', 1.26), 'reel-1_25');
  assert.equal(soundFile('eliminate', 99), 'eliminate-10');
  assert.equal(soundFile('tick'), 'tick-10');
});

test('鼓励人声只加载 audio/voice，缓存键加 voice/ 前缀，不和同名音效混用', async () => {
  const loads: string[] = [];
  const played: { path: string; vol: number }[] = [];
  const node = {
    isValid: true,
    addComponent: () => ({
      isValid: true, clip: { path: '' }, volume: 0,
      play() { played.push({ path: this.clip.path, vol: this.volume }); },
      stop() {}, destroy() {},
    }),
  };
  const all = ['audio/sfx/shiny', 'audio/voice/shiny', 'audio/voice/great'];
  const bundle = {
    getDirWithPath: (dir: string) => all.filter(p => p.startsWith(dir + '/')).map(path => ({ uuid: path, path })),
    load(path: string, _type: unknown, cb: (err: null, clip: { path: string; duration: number }) => void) {
      loads.push(path);
      cb(null, { path, duration: 0.3 });
    },
  };
  const playback = new WeChatPlayback(node as unknown as Node, bundle as unknown as AssetManager.Bundle, {} as never);
  await playback.prepare(['audio/voice']);
  await playback.resume();
  assert.deepEqual(loads.sort(), ['audio/voice/great', 'audio/voice/shiny']);
  const sfx = new Sfx(new MemoryStorage(), playback, true);
  sfx.voice('shiny');
  sfx.play('praiseShiny');   // 没加载音效目录：不会误播人声
  assert.deepEqual(played, [{ path: 'audio/voice/shiny', vol: 0.95 }]);
  sfx.setMuted(true);
  sfx.voice('great');
  assert.equal(played.length, 1, '静音时不播人声');
  playback.destroy();
});

test('鼓励人声不截断与 iOS interrupted 恢复', async () => {
  const { playback, voices, context } = setupPlayback(true);
  await playback.prepare();
  // 模拟 iOS 来电中断后恢复
  (context as { state: string }).state = 'interrupted';
  await playback.resume();
  assert.equal(context.state, 'running', 'interrupted 状态应可恢复为 running');
  // 塞入两条解码后的人声缓冲测试播报保护
  (playback as unknown as { buffers: Map<string, object> }).buffers.set('voice/great', {});
  (playback as unknown as { buffers: Map<string, object> }).buffers.set('voice/amazing', {});
  playback.playVoice('great');
  assert.equal(voices.length, 1);
  assert.equal(voices[0].stopped, false);
  assert.equal(playback.playVoice('amazing'), false);
  assert.equal(voices[0].stopped, false);
  voices[0].onended?.();
  assert.equal(playback.playVoice('amazing'), true);
  assert.equal(voices.length, 2);
  playback.destroy();
});

test('夸奖印章用到的盖章音与人声都有录音文件', () => {
  // theme.ts 依赖 cc，这里直接从源码里取 voice 与 sound 配置
  const src = readFileSync(new URL('../assets/scripts/view/theme.ts', import.meta.url), 'utf8');
  const voices = [...src.matchAll(/voice: \[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'([a-z]+)'/g)].map(v => v[1]));
  const phrases = [...src.matchAll(/en: \[([^\]]*)\]/g)].flatMap(m =>
    [...m[1].matchAll(/'([A-Z ]+)!'/g)].map(v => v[1].replaceAll(' ', '').toLowerCase()));
  assert.deepEqual(voices, phrases.map(key => key === 'fevertime' ? 'fever' : key));
  const ids = new Set<string>();
  for (const key of voices) {
    const path = new URL(`../assets/game-art/audio/voice/${key}.mp3`, import.meta.url);
    assert.ok(readFileSync(path).length > 512, key);
    const meta = JSON.parse(readFileSync(new URL(path.href + '.meta'), 'utf8'));
    assert.equal(meta.importer, 'audio-clip');
    ids.add(meta.uuid);
  }
  assert.equal(ids.size, 19, '五档连击和八种特殊时刻均有独立人声');
  const sounds = [...src.matchAll(/sound: \{ name: '([a-zA-Z]+)'(?:, arg: (\d))? \}/g)].map(m => soundFile(m[1] as SoundName, Number(m[2] ?? 0)));
  assert.ok(sounds.includes('praise-5') && sounds.includes('praisePhew'));
  sounds.forEach(f => assert.ok(existsSync(new URL(`../assets/game-art/audio/sfx/${f}.mp3`, import.meta.url)), `sfx/${f}`));
});

test('新增 6 个机制音效已在 audio.ts 注册并导出有效 MP3 文件', () => {
  const synth = readFileSync(new URL('../assets/scripts/view/audio.ts', import.meta.url), 'utf8');
  const core = readFileSync(new URL('../assets/scripts/core/game-core.ts', import.meta.url), 'utf8');
  const required = ['lotusFlip', 'vortexWarn', 'twinPair', 'morph', 'rescue', 'rankUp'] as const;
  for (const name of required) {
    assert.ok(synth.includes(`case '${name}':`), `audio.ts 应包含 case '${name}':`);
    assert.ok(core.includes(`'${name}'`), `game-core.ts SfxName 应包含 '${name}'`);
    const file = new URL(`../assets/game-art/audio/sfx/${soundFile(name)}.mp3`, import.meta.url);
    assert.ok(existsSync(file), `缺少 MP3 文件: sfx/${name}.mp3`);
    const bytes = readFileSync(file);
    assert.ok(bytes.length > 512, `${name}.mp3 不应为空文件`);
    const isMp3 = (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
      || (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33);
    assert.ok(isMp3, `${name}.mp3 应为合法 MP3 文件头`);
  }
});

test('高频非定音高音效施加 ±3.5% 交替播速微扰，定音阶音效与人声保持原速 1.0', async () => {
  const rates: number[] = [];
  const node = { isValid: true, addComponent: () => ({ isValid: true, playOneShot() {}, destroy() {} }) };
  const bundle = {
    getDirWithPath: () => [],
    load(_p: string, _t: unknown, cb: (err: null, clip: { duration: number }) => void) { cb(null, { duration: 0.2 }); },
  };
  const context = {
    state: 'running',
    destination: {},
    createGain,
    createBufferSource() {
      const rate = { value: 1 };
      return {
        buffer: null,
        playbackRate: rate,
        onended: null,
        connect() {},
        disconnect() {},
        start() { rates.push(rate.value); },
        stop() {},
      };
    },
    decodeAudioData(_d: ArrayBuffer, resolve: (b: object) => void) { resolve({}); },
  };
  const wx = {
    createWebAudioContext: () => context,
    getFileSystemManager: () => ({ readFile() {} }),
  } as unknown as ConstructorParameters<typeof WeChatPlayback>[2];
  const playback = new WeChatPlayback(node as unknown as Node, bundle as unknown as AssetManager.Bundle, wx);
  await playback.prepare([]);
  await playback.resume();
  const buffers = (playback as unknown as { buffers: Map<string, object> }).buffers;
  for (const key of ['tap', 'grab', 'reel-1', 'eliminate-1', 'tick-2', 'praise-1', 'voice/great']) {
    buffers.set(key, {});
  }

  // 白名单高频音效：播速在 [1 - PITCH_JITTER, 1 + PITCH_JITTER] 内，且连续两次正负交替
  assert.ok(PITCH_VARIED_SFX.has('tap') && PITCH_VARIED_SFX.has('reel'));
  assert.ok(!PITCH_VARIED_SFX.has('eliminate') && !PITCH_VARIED_SFX.has('tick') && !PITCH_VARIED_SFX.has('praise'));
  playback.playEffect('tap', 0);
  playback.playEffect('tap', 0);
  playback.playEffect('reel', 1);
  assert.equal(rates.length, 3);
  for (const r of rates) {
    assert.notEqual(r, 1, '白名单音效播速应偏离 1.0');
    assert.ok(Math.abs(r - 1) <= PITCH_JITTER + 1e-9, `播速偏移超出 ±${PITCH_JITTER}: ${r}`);
  }
  assert.ok((rates[0] - 1) * (rates[1] - 1) < 0, '连续两次白名单音效播速应正负交替，避免重复落到同侧');
  assert.ok((rates[1] - 1) * (rates[2] - 1) < 0);

  playback.stop();
  buffers.set('clamp', {});
  rates.length = 0;
  for (const n of [1, 2, 3, 4, 5, 9]) playback.playEffect('grab', n);
  assert.equal(rates[0], 1);
  for (let n = 1; n < 5; n++) assert.ok(rates[n] > rates[n - 1], '连抓逐级升调');
  assert.equal(rates[4], rates[5], '五连后封顶');
  playback.stop();
  playback.playEffect('clamp', 1);
  assert.ok(rates[6] > 1, '精准命中有更亮的收爪声');

  // 定音阶音效与人声：必须保持严格 1.0
  rates.length = 0;
  playback.playEffect('eliminate', 1);
  playback.playEffect('tick', 2);
  playback.playEffect('praise', 1);
  playback.playVoice('great');
  assert.deepEqual(rates, [1, 1, 1, 1], '音阶消除、倒计时升调、夸奖盖章与人声不得改播速');
  playback.destroy();
});

for (const native of [true, false]) {
  test(`${native ? 'WebAudio' : 'AudioSource'}：连消、金币与结算占满时普通音、后续奖励和人声均不能截断`, async t => {
    const { playback, voices, sources } = setupPlayback(native, undefined,
      ['eliminate-1', 'eliminate-2', 'coin', 'clear', 'win', 'starPop-0', 'tap', 'tick-2', 'rankUp']);
    t.after(() => playback.destroy());
    await playback.prepare();
    await playback.resume();
    playback['buffers'].set('voice/great', { duration: 1 } as AudioBuffer);
    playback['clips'].set('voice/great', { path: 'voice/great', duration: 1 } as never);
    playback.playEffect('eliminate', 1);
    playback.playEffect('eliminate', 2);
    for (const key of ['coin', 'clear', 'win', 'starPop', 'tap', 'tick', 'rankUp'] as const) playback.playEffect(key, key === 'tick' ? 2 : 0);
    assert.equal(playback.playVoice('great'), false);
    if (native) {
      assert.equal(voices.length, 6);
      assert.ok(voices.every(v => !v.stopped));
    } else {
      assert.deepEqual(sources.flatMap(s => s.events), ['eliminate-1', 'eliminate-2', 'coin', 'clear', 'win', 'starPop-0'].map(n => `audio/sfx/${n}`));
      assert.ok(sources.every(s => s.active));
    }
    playback.setMuted(true);
    assert.ok(voices.every(v => v.stopped) && sources.every(s => !s.active));
  });
}

test('跨 WebAudio 和 AudioSource 只保留一句人声，不被后来的句子切断', async t => {
  const { playback, voices, sources } = setupPlayback(true, 'grab');
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  playback['buffers'].set('voice/great', { duration: 1 } as AudioBuffer);
  playback['clips'].set('voice/nice', { path: 'voice/nice', duration: 1 } as never);
  assert.equal(playback.playVoice('great'), true);
  assert.equal(playback.playVoice('nice'), false);
  voices[0].onended?.();
  assert.equal(playback.playVoice('nice'), true);
  assert.equal(playback.playVoice('great'), false);
  assert.equal(sources[0].active, true);
});

test('AudioClip 使用 Creator 的 getDuration 保留仍在播放的人声槽位', async t => {
  const { playback, sources } = setupPlayback(false);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  const { clips } = playback as unknown as { clips: Map<string, object> };
  clips.set('voice/fever', { path: 'voice/fever', getDuration: () => 1.776 });
  let now = 10_000;
  t.mock.method(Date, 'now', () => now);
  playback.playVoice('fever');
  now += 1500;
  playback.playEffect('tick', 2);
  assert.deepEqual(sources[0].events, ['voice/fever']);
  assert.equal(playback.speaking, true);
  now = 11_950;
  playback.playEffect('tap', 0);
  assert.deepEqual(sources[0].events, ['voice/fever', 'audio/sfx/tap'], '人声结束后回收槽位');
});

test('小游戏首次手势前、中断与异步恢复期间不发声，不追播，且解绑中断事件', async () => {
  const files = new Map(['tap', 'drop'].map(key => [key, { uuid: key, path: 'audio/sfx/' + key }]));
  let begins: (() => void) | undefined, ends: (() => void) | undefined;
  let unlock: (() => void) | undefined;
  let muteOption: boolean | undefined;
  let played = 0;
  let suspended = 0;
  let stereoPan = { value: 0 };
  const context = {
    state: 'suspended', destination: {},
    createGain,
    resume() { return new Promise<void>(resolve => { unlock = () => { this.state = 'running'; resolve(); }; }); },
    suspend() { this.state = 'suspended'; suspended++; },
    decodeAudioData(_data: ArrayBuffer, ok: (b: object) => void) { ok({}); },
    createBufferSource() { return { start() { played++; }, stop() {}, connect() {}, disconnect() {} }; },
    createStereoPanner() { stereoPan = { value: 0 }; return { pan: stereoPan, connect() {}, disconnect() {} }; },
  };
  const wx = {
    createWebAudioContext: () => context,
    getFileSystemManager: () => ({ readFile(o: { success: (res: { data: ArrayBuffer }) => void }) {
      o.success({ data: new ArrayBuffer(1) });
    } }),
    setInnerAudioOption(o: { obeyMuteSwitch: boolean }) { muteOption = o.obeyMuteSwitch; },
    onAudioInterruptionBegin(fn: () => void) { begins = fn; },
    onAudioInterruptionEnd(fn: () => void) { ends = fn; },
    offAudioInterruptionBegin(fn: () => void) { if (begins === fn) begins = undefined; },
    offAudioInterruptionEnd(fn: () => void) { if (ends === fn) ends = undefined; },
  };
  const bundle = { getDirWithPath: (dir: string) => dir.endsWith('sfx') ? [...files.values()] : [] };
  const playback = new WeChatPlayback({ isValid: true } as Node, bundle as unknown as AssetManager.Bundle,
    wx as unknown as ConstructorParameters<typeof WeChatPlayback>[2]);
  await playback.prepare();
  assert.equal(muteOption, true);
  playback.show();
  assert.equal(unlock, undefined);
  const firstResume = playback.resume();
  playback.playEffect('tap', 0);
  assert.equal(played, 0);
  unlock!();
  await firstResume;
  assert.equal(played, 1, '恢复期间的最后一个短音补播一次');
  playback.playEffect('tap', 0);
  assert.equal(played, 2);
  begins!();
  playback.playEffect('tap', 0);
  playback.suspend();
  ends!();
  assert.equal(suspended, 1);
  assert.equal(played, 2);
  playback.show();
  const recovered = playback.resume(false);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(played, 2);
  unlock!();
  await recovered;
  assert.equal(played, 2, '恢复时不补播中断、后台期间跳过的音效');
  playback.playEffect('drop', 0, -0.5);
  assert.equal(played, 3);
  assert.equal(stereoPan.value, -0.5);
  playback.destroy();
  assert.equal(begins, undefined);
  assert.equal(ends, undefined);
});

test('没有网页合成上下文时，Sfx 通过录音回退并节流重复点按', async () => {
  const { playback, sources } = setupPlayback(false);
  await playback.prepare();
  const sfx = new Sfx(new MemoryStorage(), playback);
  assert.equal(sfx.hasSynth, false);
  await sfx.resume();
  sfx.play('tap');
  sfx.play('tap');
  assert.deepEqual(sources.flatMap(s => s.events), ['audio/sfx/tap']);
  playback.destroy();
});

test('Web 切后台时在挂起前停止并断开正在播放和待播放的合成音源', t => {
  const param = () => ({
    value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
  });
  const node = () => ({ connect<T>(target: T) { return target; }, disconnect() {} });
  const sources: Source[] = [];
  class Source {
    onended: (() => void) | null = null;
    frequency = param();
    startAt = -1;
    stopAt = -1;
    connected = false;
    connect<T>(target: T): T { this.connected = true; return target; }
    disconnect() { this.connected = false; }
    start(at: number) { this.startAt = at; }
    stop(at = 0) { this.stopAt = at; }
  }
  class SynthContext {
    static instance: SynthContext;
    state = 'running';
    currentTime = 0;
    sampleRate = 32000;
    destination = node();
    audibleAtSuspend: Source[] = [];
    constructor() { SynthContext.instance = this; }
    createGain() { return { ...node(), gain: param() }; }
    createDynamicsCompressor() {
      return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() };
    }
    createBiquadFilter() { return { ...node(), Q: param(), frequency: param() }; }
    createBuffer() { return { getChannelData: () => new Float32Array(1) }; }
    createOscillator() { const source = new Source(); sources.push(source); return source; }
    createBufferSource() { return this.createOscillator(); }
    async suspend() {
      this.audibleAtSuspend = sources.filter(source => source.connected || source.stopAt > this.currentTime);
      this.state = 'suspended';
    }
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: SynthContext });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'AudioContext', original);
    else Reflect.deleteProperty(globalThis, 'AudioContext');
  });
  const sfx = new Sfx(new MemoryStorage());
  t.after(() => sfx.destroy());
  const context = SynthContext.instance;
  sfx.play('drop');
  sfx.play('pairHint');
  const oldSources = sources.slice();
  assert.equal(oldSources.length, 4);
  context.currentTime = 0.07;
  assert.ok(oldSources.some(source => source.startAt > context.currentTime));

  sfx.suspend();
  assert.equal(context.audibleAtSuspend.length, 0, '冻结时间前必须停止两种音源并断开连接');
  sfx.play('drop');
  assert.equal(sources.length, 4);
  sfx.show();
  assert.equal(context.state, 'running');
  assert.ok(oldSources.every(source => !source.connected && source.stopAt <= context.currentTime));
  sfx.play('drop');
  assert.equal(sources.length, 6, '恢复后只播放新触发的音效');
  const completed = sources[4];
  context.currentTime = completed.stopAt;
  completed.onended?.();
  assert.equal(completed.connected, false);
  sfx.suspend();
  assert.equal(completed.stopAt, context.currentTime, '自然结束的音源不再需要停止');
});

test('首屏音频等待有上限，首批完成后才加载人声且不重复加载', async () => {
  const loads: string[] = [];
  let finishInitial!: () => void;
  const paths = ['audio/sfx/tap', 'audio/voice/amazing'];
  const bundle = {
    getDirWithPath: (dir: string) => paths.filter(p => p.startsWith(dir + '/')).map(path => ({ uuid: path, path })),
    load(path: string, _type: unknown, cb: (err: null, clip: { duration: number }) => void) {
      loads.push(path);
      if (path.endsWith('/tap')) finishInitial = () => cb(null, { duration: 1 });
      else cb(null, { duration: 1 });
    },
  };
  const node = { isValid: true, addComponent: (Ctor: new () => unknown) => new Ctor() };
  const playback = new WeChatPlayback(node as unknown as Node, bundle as unknown as AssetManager.Bundle);
  await playback.prepareForBoot();
  assert.deepEqual(loads, ['audio/sfx/tap']);
  finishInitial();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(loads, paths);
  await playback.prepare();
  assert.deepEqual(loads, paths);
  playback.destroy();
});

test('离线响度解析与分级判定：长音按 LUFS 校正，短脉冲仅压超标真峰值', async () => {
  const { parseMetrics, evaluateAudio, computeBs1770, AUDIO_TIERS } = await import('../tools/normalize-audio.mjs');
  assert.ok(AUDIO_TIERS.voice.targetLufs > AUDIO_TIERS.sfx.targetLufs);
  assert.ok(!('bgm' in AUDIO_TIERS));

  // ITU-R BS.1770-4 纯 JS 测量校验：1 kHz 0 dBFS 双声道正弦波标准响度应接近 -0.691 + 10*log10(0.5+0.5) ≈ -0.7 LUFS（单声道 -3.0 LUFS）
  const sr = 48000;
  const mono = new Float32Array(sr);
  for (let i = 0; i < sr; i++) mono[i] = Math.sin((2 * Math.PI * 1000 * i) / sr);
  const monoRes = computeBs1770([mono], sr);
  assert.ok(Math.abs((monoRes.integratedLufs ?? 0) - (-3.0)) <= 0.4, `1kHz 0dBFS 单声道应约 -3.0 LUFS（实测 ${monoRes.integratedLufs}）`);
  assert.ok(Math.abs((monoRes.truePeakDbtp ?? -99) - 0) <= 0.15, `1kHz 0dBFS 真峰值应约 0 dBTP（实测 ${monoRes.truePeakDbtp}）`);

  // 偏响的长人声：应告警偏响与真峰值超标，并给出负增益
  const voiceSample = parseMetrics(`
    Duration: 00:00:00.82, start: 0.000000, bitrate: 64 kb/s
    [Parsed_ebur128_0] Summary:
      Integrated loudness:
        I:         -11.4 LUFS
      True peak:
        Peak:       -0.4 dBFS
    mean_volume: -14.2 dB
    max_volume: -0.6 dB
  `);
  assert.equal(voiceSample.integratedLufs, -11.4);
  assert.equal(voiceSample.truePeakDbtp, -0.4);
  const voiceEval = evaluateAudio(voiceSample, 'voice');
  assert.equal(voiceEval.isShort, false);
  assert.ok(voiceEval.issues.some((s: string) => s.includes('真峰值超标')));
  assert.ok(voiceEval.issues.some((s: string) => s.includes('偏响')));
  assert.ok(voiceEval.gainDb < -4);

  // 极短脉冲音效（如 0.05s 棘轮音，ebur128 积分门控为 -70 LUFS）：绝不能按 -70 LUFS 暴力拉高
  const shortSample = parseMetrics(`
    Duration: 00:00:00.05, start: 0.000000, bitrate: 64 kb/s
    [Parsed_ebur128_0] Summary:
      Integrated loudness:
        I:         -70.0 LUFS
      True peak:
        Peak:       -6.5 dBFS
  `);
  const shortEval = evaluateAudio(shortSample, 'sfx');
  assert.equal(shortEval.isShort, true);
  assert.deepEqual(shortEval.issues, []);
  assert.equal(shortEval.gainDb, 0, '短脉冲真峰值未超标时不得拉高增益');

  // 极短脉冲真峰值超标时：只把峰值压回上限
  const hotShort = evaluateAudio({ durationSec: 0.12, integratedLufs: -70, truePeakDbtp: -0.5, meanDb: -12, maxDb: -0.5 }, 'sfx');
  assert.equal(hotShort.isShort, true);
  assert.ok(hotShort.issues.some((s: string) => s.includes('真峰值超标')));
  assert.equal(hotShort.gainDb, -1.5);

  const nearSilent = { durationSec: 0.4, integratedLufs: -70, truePeakDbtp: -44, meanDb: -70, maxDb: -44 };
  assert.equal(evaluateAudio(nearSilent, 'sfx', 'twinPair.mp3').belowCriticalFloor, true);
  assert.equal(evaluateAudio({ ...nearSilent, truePeakDbtp: -20 }, 'sfx', 'twinPair.mp3').belowCriticalFloor, false);
  assert.equal(evaluateAudio(nearSilent, 'sfx', 'reel-1.mp3').belowCriticalFloor, false);
});

test('偏轻的关键短音按真峰值补足增益，普通短音保持原音量', async () => {
  const { evaluateAudio } = await import('../tools/normalize-audio.mjs');
  const metrics = { durationSec: 0.1, integratedLufs: -70, truePeakDbtp: -44, meanDb: -55, maxDb: -44 };
  const critical = evaluateAudio(metrics, 'sfx', 'twinPair.mp3');
  assert.equal(critical.isShort, true);
  assert.equal(critical.needsApply, true);
  assert.ok(metrics.truePeakDbtp + critical.gainDb >= -24, `建议增益 ${critical.gainDb} dB 未补足关键音效下限`);
  assert.equal(evaluateAudio(metrics, 'sfx', 'reel-1.mp3').gainDb, 0);
});

test('WeChatPlayback 母带压限、无自动推子、连消保留尾音与超期防泄漏', async t => {
  const files = new Map(
    ['reel-1', 'eliminate-1', 'eliminate-2', 'tap', 'drop'].map(key => [key, { uuid: key, path: 'audio/sfx/' + key }]),
  );
  const voiceFiles = new Map([['great', { uuid: 'v-great', path: 'audio/voice/great' }]]);
  let currentTime = 1.0;
  const ramps: Array<{ target: number; endTime: number }> = [];
  const makeParam = (init = 1) => ({
    value: init,
    setValueAtTime(v: number) { this.value = v; },
    cancelScheduledValues() {},
    linearRampToValueAtTime(v: number, endTime: number) {
      this.value = v;
      ramps.push({ target: v, endTime });
    },
  });
  const gains: Array<{ gain: ReturnType<typeof makeParam>; connect: () => void; disconnect: () => void }> = [];
  let compressor: {
    threshold: ReturnType<typeof makeParam>;
    knee: ReturnType<typeof makeParam>;
    ratio: ReturnType<typeof makeParam>;
    attack: ReturnType<typeof makeParam>;
    release: ReturnType<typeof makeParam>;
    connect: () => void;
    disconnect: () => void;
  } | null = null;
  const startedSources: Array<{
    onended: (() => void) | null;
    stopAt: number | null;
    stopped: boolean;
    playbackRate: { value: number };
    connect: () => void;
    disconnect: () => void;
    start: () => void;
    stop: (when?: number) => void;
  }> = [];
  const context = {
    state: 'running',
    get currentTime() { return currentTime; },
    destination: {},
    resume: () => Promise.resolve(),
    suspend: () => {},
    decodeAudioData(_data: ArrayBuffer, ok: (b: { duration: number }) => void) { ok({ duration: 0.35 }); },
    createGain() {
      const g = { gain: makeParam(1), connect() {}, disconnect() {} };
      gains.push(g);
      return g;
    },
    createDynamicsCompressor() {
      compressor = {
        threshold: makeParam(-24),
        knee: makeParam(30),
        ratio: makeParam(12),
        attack: makeParam(0.003),
        release: makeParam(0.25),
        connect() {},
        disconnect() {},
      };
      return compressor;
    },
    createBufferSource() {
      const s = {
        onended: null as (() => void) | null,
        stopAt: null as number | null,
        stopped: false,
        playbackRate: { value: 1 },
        connect() {},
        disconnect() {},
        start() {},
        stop(when?: number) { this.stopped = true; this.stopAt = when ?? currentTime; },
      };
      startedSources.push(s);
      return s;
    },
    createStereoPanner() {
      return { pan: { value: 0 }, connect() {}, disconnect() {} };
    },
  };
  const wx = {
    createWebAudioContext: () => context,
    getFileSystemManager: () => ({
      readFile(o: { success: (res: { data: ArrayBuffer }) => void }) { o.success({ data: new ArrayBuffer(1) }); },
    }),
  };
  const bundle = {
    getDirWithPath: (dir: string) => dir.endsWith('sfx') ? [...files.values()] : [...voiceFiles.values()],
  };
  let now = 50_000;
  t.mock.method(Date, 'now', () => now);

  const playback = new WeChatPlayback(
    { isValid: true } as Node,
    bundle as unknown as AssetManager.Bundle,
    wx as unknown as ConstructorParameters<typeof WeChatPlayback>[2],
  );
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();

  // 1) 母带压限器与母带余量增益已就位
  assert.ok(compressor, '支持压限器时应接入 DynamicsCompressorNode');
  assert.equal(compressor!.threshold.value, -12);
  assert.equal(compressor!.ratio.value, 6);
  assert.equal(gains.length, 1);
  assert.equal(gains[0].gain.value, .62);
  playback.playEffect('eliminate', 1);
  playback.playVoice('great');
  currentTime = 1.1;
  playback.playEffect('eliminate', 2);
  assert.equal(startedSources.length, 3);
  assert.ok(startedSources.every(s => !s.stopped));
  assert.deepEqual(ramps, []);
  startedSources[1].onended?.();
  assert.equal(playback.speaking, false);

  // 5) onended 漏触发时按 buffer.duration 超期自动回收槽位，防止 6 槽漏光
  for (let i = 0; i < 6; i++) playback.playEffect('tap', 0);
  now += 1500;
  currentTime = 3.0;
  const beforeRecover = startedSources.length;
  playback.playEffect('drop', 0);
  assert.equal(startedSources.length, beforeRecover + 1, '超过 freeAt 后应自动回收僵死槽位并正常发声');
});

test('直接进关仍优先加载人声，其他后台音效等退出繁忙后恢复', async () => {
  const loads: string[] = [];
  let finishInitial!: () => void;
  const paths = ['audio/sfx/tap', 'audio/voice/amazing', 'audio/sfx/gardenPlace'];
  const bundle = {
    getDirWithPath: (dir: string) => paths.filter(p => p.startsWith(dir + '/')).map(path => ({ uuid: path, path })),
    load(path: string, _type: unknown, cb: (err: null, clip: { duration: number }) => void) {
      loads.push(path);
      if (path.endsWith('/tap')) finishInitial = () => cb(null, { duration: 1 });
      else cb(null, { duration: 1 });
    },
  };
  const node = { isValid: true, addComponent: (Ctor: new () => unknown) => new Ctor() };
  const playback = new WeChatPlayback(node as unknown as Node, bundle as unknown as AssetManager.Bundle);
  await playback.prepareForBoot();
  assert.deepEqual(loads, ['audio/sfx/tap']);

  // 进入对局繁忙态仍完成短句准备。
  playback.setGameplayBusy(true);
  finishInitial();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(loads, paths.slice(0, 2));
  assert.equal(playback.playVoice('amazing'), true);

  // 离开繁忙态：立即恢复后台预加载
  playback.setGameplayBusy(false);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(loads, paths, '退出对局繁忙态后应自动续传剩余预加载');
  playback.destroy();
});

test('WeChatPlayback 通道细粒度隔离、中断恢复与多 worker 预加载尾端不越界', async t => {
  const keys = [
    soundFile('eliminate', 1), soundFile('praise', 0), soundFile('feverOn', 0), soundFile('clear', 0),
    soundFile('reel', 0), soundFile('heart', 0),
  ];
  const files = new Map(keys.map(key => [key, { uuid: key, path: 'audio/sfx/' + key }]));
  let currentTime = 1.0;
  let resumeCalls = 0;
  const started: Array<{ buffer: { _key?: string } | null; stopped: boolean; onended: (() => void) | null }> = [];
  const makeParam = (init = 1) => ({
    value: init,
    setValueAtTime(v: number) { this.value = v; },
    cancelScheduledValues() {},
    linearRampToValueAtTime(v: number) { this.value = v; },
  });
  let lastDecoded = '';
  const context = {
    state: 'running',
    get currentTime() { return currentTime; },
    destination: {},
    resume() { resumeCalls++; this.state = 'running'; return Promise.resolve(); },
    suspend() { this.state = 'suspended'; },
    decodeAudioData(_data: ArrayBuffer, ok: (b: { duration: number; _key: string }) => void) {
      ok({ duration: 0.4, _key: lastDecoded });
    },
    createGain: () => ({ gain: makeParam(1), connect() {}, disconnect() {} }),
    createDynamicsCompressor: () => ({
      threshold: makeParam(-12), knee: makeParam(8), ratio: makeParam(6),
      attack: makeParam(0.002), release: makeParam(0.08), connect() {}, disconnect() {},
    }),
    createBufferSource() {
      const s = {
        buffer: null as { _key?: string } | null,
        onended: null as (() => void) | null,
        playbackRate: { value: 1 },
        stopped: false,
        connect() {},
        disconnect() {},
        start() { started.push(this); },
        stop() { this.stopped = true; },
      };
      return s;
    },
    createStereoPanner: () => ({ pan: { value: 0 }, connect() {}, disconnect() {} }),
  };
  const wx = {
    createWebAudioContext: () => context,
    getFileSystemManager: () => ({
      readFile(o: { filePath: string; success: (res: { data: ArrayBuffer }) => void }) {
        lastDecoded = o.filePath.split('/').pop()!.replace('.mp3', '');
        o.success({ data: new ArrayBuffer(1) });
      },
    }),
  };
  const bundle = {
    getDirWithPath: (dir: string) => dir.endsWith('sfx') ? [...files.values()] : [],
  };
  const playback = new WeChatPlayback(
    { isValid: true } as Node,
    bundle as unknown as AssetManager.Bundle,
    wx as unknown as ConstructorParameters<typeof WeChatPlayback>[2],
  );
  t.after(() => playback.destroy());

  // 繁忙态暂停后再释放，确认多 worker 同时唤醒不会因 next >= entries.length 抛错
  playback.setGameplayBusy(true);
  const prep = playback.prepare();
  playback.setGameplayBusy(false);
  await prep;
  await playback.resume();

  // 1) praise 不得打断 eliminate；eliminate 不得打断 feverOn
  playback.playEffect('eliminate', 1);
  const elimIdx = started.length - 1;
  currentTime = 1.05;
  playback.playEffect('praise', 0);
  assert.equal(started[elimIdx].stopped, false, '称赞音效不得打断消除和弦');

  playback.playEffect('feverOn', 0);
  const feverIdx = started.length - 1;
  currentTime = 1.1;
  playback.playEffect('eliminate', 1);
  assert.equal(started[feverIdx].stopped, false, '消除音不得打断更高优先级的狂热触发音');

  // 2) reel 不得打断 heart（先回收前序已完成音轨，避免 6 轨满载触发跨通道抢占）
  for (const rec of started) rec.onended?.();
  playback.playEffect('heart', 0);
  const heartIdx = started.length - 1;
  currentTime = 1.15;
  playback.playEffect('reel', 0);
  assert.equal(started[heartIdx].stopped, false, '收绳棘轮音不得打断心跳警告音');

  // 3) 模拟切后台中断后调用 show() 清除 interrupted 标记并自愈恢复
  playback.suspend();
  context.state = 'suspended';
  playback.show();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(playback.isPlayable(), true);
  assert.equal(context.state, 'running');
  assert.ok(resumeCalls >= 1, 'show() 恢复时应尝试唤醒已挂起的 AudioContext');

  // 4) 进度球 55ms 连续 3 颗命中不被冷却误吞
  let now = 80_000;
  t.mock.method(Date, 'now', () => now);
  const played: string[] = [];
  const sfx = new Sfx(new MemoryStorage(), {
    prepare: () => Promise.resolve(),
    resume: () => Promise.resolve(),
    suspend() {},
    show() {},
    setMuted() {},
    isPlayable: () => true,
    playEffect: (name) => { played.push(name); return true; },
    playVoice: () => true,
    destroy() {},
  }, true);
  t.after(() => sfx.destroy());
  sfx.play('progressHit', 0);
  now += 55;
  sfx.play('progressHit', 1);
  now += 55;
  sfx.play('progressHit', 2);
  assert.deepEqual(played, ['progressHit', 'progressHit', 'progressHit'], '55ms 间距连续三颗进度球应全部发声');
});

/** 可控的 WebAudio 环境：记录起停时间、增益节点与上下文创建次数 */
function setupWeb(files: string[], options: { automation?: boolean; failures?: Map<string, number> } = {}) {
  const gains: Array<{ gain: Record<string, unknown> & { value: number }; target?: unknown }> = [];
  const sources: Array<{ startAt?: number; stopAt?: number; stopped: boolean; released: boolean;
    buffer: { key: string } | null; output?: unknown; onended: (() => void) | null }> = [];
  const contexts: Array<{ state: string; closed: boolean }> = [];
  const reads: string[] = [];
  const ramps: number[][] = [];
  const control = { resumeWorks: true, resumeCalls: 0, createFails: false };
  const makeContext = () => {
    const context = {
      state: 'running', closed: false, currentTime: 2, destination: {},
      resume() { control.resumeCalls++; if (control.resumeWorks) this.state = 'running'; return Promise.resolve(); },
      close() { this.closed = true; },
      createGain() {
        const param: Record<string, unknown> & { value: number } = { value: 1 };
        if (options.automation) Object.assign(param, {
          setValueAtTime() {}, cancelScheduledValues() {},
          linearRampToValueAtTime(v: number, at: number) { ramps.push([v, at]); },
        });
        const node = { gain: param, target: undefined as unknown, connect(t: unknown) { this.target = t; }, disconnect() {} };
        gains.push(node);
        return node;
      },
      createStereoPanner: () => ({ pan: { value: 0 }, connect() {}, disconnect() {} }),
      createBufferSource() {
        const source = {
          startAt: undefined as number | undefined, stopAt: undefined as number | undefined,
          stopped: false, released: false, buffer: null as { key: string } | null, output: undefined as unknown,
          onended: null as (() => void) | null,
          connect(t: unknown) { this.output = t; },
          disconnect() { this.released = true; },
          start(at: number) { this.startAt = at; sources.push(this); },
          stop(at?: number) { this.stopped = true; this.stopAt = at; },
        };
        return source;
      },
      decodeAudioData(data: ArrayBuffer, ok: (b: object) => void) {
        const key = files[new Uint8Array(data)[0]];
        ok({ key, duration: 1, numberOfChannels: 1 });
      },
    };
    contexts.push(context);
    return context;
  };
  const wx = {
    createWebAudioContext: () => {
      if (control.createFails && contexts.length) throw new Error('create failed');
      return makeContext();
    },
    getFileSystemManager: () => ({
      readFile(o: { filePath: string; success(r: { data: ArrayBuffer }): void; fail(e: unknown): void }) {
        const key = o.filePath.split('/native/')[1].slice(0, -4);
        reads.push(key);
        const left = options.failures?.get(key) ?? 0;
        if (left) {
          options.failures!.set(key, left - 1);
          o.fail(new Error('read failed'));
        } else o.success({ data: Uint8Array.of(files.indexOf(key)).buffer });
      },
    }),
  };
  const pathOf = (key: string) => key.startsWith('voice/') ? 'audio/' + key : 'audio/sfx/' + key;
  const bundle = {
    getDirWithPath: (dir: string) => files.map(key => ({ uuid: key, path: pathOf(key) }))
      .filter(entry => entry.path.startsWith(dir + '/')),
    load(path: string, _type: unknown, cb: (err: Error | null, clip?: object) => void) {
      if (control.createFails) cb(null, { path, duration: 1 });
      else cb(new Error('load failed'));
    },
  };
  const node = { isValid: true, addComponent: (Ctor: new () => unknown) => new Ctor() };
  const playback = new WeChatPlayback(node as unknown as Node, bundle as unknown as AssetManager.Bundle,
    wx as unknown as ConstructorParameters<typeof WeChatPlayback>[2]);
  return { playback, gains, sources, contexts, reads, ramps, control };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

test('人声只被更高等级淡出打断，同级与低级丢弃，Sfx.voice 透传参数', async t => {
  const { playback, sources } = setupWeb(['voice/good', 'voice/fever', 'voice/phew']);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  const sfx = new Sfx(new MemoryStorage(), playback, true);
  assert.equal(sfx.voice('good', { rank: 1 }), true);
  assert.equal(sfx.speaking, true);
  assert.equal(sfx.voice('fever'), false, '缺省等级为 0');
  assert.equal(sfx.voice('good', { rank: 1 }), false, '同级不打断');
  assert.equal(sfx.voice('fever', { rank: 11 }), true);
  assert.equal(sources[0].stopped, true);
  assert.equal(sfx.voice('phew', { rank: 10 }), false);
  assert.equal(sfx.voice('good', { rank: 1 }), false);
  assert.equal(sources[1].stopped, false);
});

test('渲染器与播放器联动：升档夸奖不再挡住狂热与过关人声', async t => {
  const keys = ['good', 'great', 'excellent', 'fever', 'welldone', 'justintime'];
  const { playback, sources } = setupWeb(keys.map(key => 'voice/' + key));
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  const ranks: Record<string, number> = { good: 1, great: 2, excellent: 3, fever: 11, welldone: 12, justintime: 12 };
  const say = (key: string) => playback.playVoice(key, { rank: ranks[key] });
  const end = () => sources.at(-1)!.onended?.();

  assert.ok(say('good') && say('great'));
  assert.ok(say('welldone'), 'good → great 之后过关人声能打断');
  end();
  assert.ok(say('great'));
  end();
  assert.ok(say('excellent'));
  assert.ok(say('fever'), '升档夸奖在播时狂热能打断');
  assert.ok(say('welldone'), '过关能打断狂热');
  assert.equal(say('fever'), false);
  assert.equal(say('justintime'), false, '过关与压哨互不打断');
  assert.equal(say('welldone'), false);
  end();
  assert.ok(say('justintime'));
  assert.equal(say('welldone'), false);
});

test('人声 delay：WebAudio 按上下文时间起播并顺延 freeAt', async t => {
  const { playback, sources } = setupWeb(['voice/good']);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  t.mock.method(Date, 'now', () => 1000);
  assert.equal(playback.playVoice('good', { delay: .25 }), true);
  assert.equal(sources[0].startAt, 2.25);
  assert.equal([...playback['playing']][0].freeAt, 1000 + 1250 + 150);
});

test('人声 delay：降级路径定时起播，等待期间占槽，停止后不再起播', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { playback, sources } = setupPlayback(false);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  playback['clips'].set('voice/good', { path: 'voice/good', duration: 1 } as never);
  assert.equal(playback.playVoice('good', { delay: .2 }), true);
  assert.equal(playback['idleSlots'].length, 5);
  assert.deepEqual(sources[0].events, []);
  t.mock.timers.tick(200);
  assert.deepEqual(sources[0].events, ['voice/good']);
  playback.stop();
  playback.playVoice('good', { delay: .2 });
  playback.stop();
  t.mock.timers.tick(200);
  assert.deepEqual(sources.flatMap(s => s.events), ['voice/good']);
  assert.equal(playback['idleSlots'].length, 6);
});

test('停止时增益 20ms 淡出再停源，onended 漏发由定时器断开', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { playback, sources, ramps } = setupWeb(['tap'], { automation: true });
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  playback.playEffect('tap', 0);
  playback.stop();
  assert.deepEqual(ramps, [[0, 2.02]]);
  assert.equal(sources[0].stopAt, 2.02);
  assert.equal(sources[0].released, false);
  t.mock.timers.tick(100);
  assert.equal(sources[0].released, true);
});

test('手势内重复调用 resume 会同步再次唤醒上下文', async t => {
  const { playback, contexts, control } = setupWeb(['tap']);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  let release!: () => void;
  contexts[0].state = 'suspended';
  Object.assign(contexts[0], { resume: () => {
    control.resumeCalls++;
    return new Promise<void>(resolve => { release = resolve; });
  } });
  const first = playback.resume(false);
  const second = playback.resume(true);
  assert.equal(control.resumeCalls, 2);
  contexts[0].state = 'running';
  release();
  // 首个 Promise 被 mock 覆盖，由超时兜底结束
  await Promise.all([first, second]);
});

test('恢复期间的短音只补播最后一个且不被冷却吞掉，过期丢弃', async t => {
  const { playback, contexts, sources } = setupWeb(['tap', 'drop']);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  const sfx = new Sfx(new MemoryStorage(), playback, true);
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  // resume 延后一拍才进入 running
  Object.assign(contexts[0], { resume() {
    return new Promise<void>(resolve => setImmediate(() => { this.state = 'running'; resolve(); }));
  } });
  contexts[0].state = 'suspended';
  const resuming = sfx.resume();
  sfx.play('tap');
  sfx.play('drop');
  await resuming;
  assert.deepEqual(sources.map(s => s.buffer!.key), ['drop']);
  sfx.play('tap');
  assert.equal(sources.length, 2, '未发声的 tap 不写冷却');

  contexts[0].state = 'suspended';
  const later = playback.resume();
  playback.playEffect('tap', 0);
  now += 400;
  await later;
  assert.equal(sources.length, 2, '超过 150ms 不补播');
});

test('手势恢复连续失败两次后重建上下文并重新预加载', async t => {
  t.mock.method(console, 'warn', () => {});
  const { playback, contexts, control, reads, sources } = setupWeb(['tap', 'voice/good']);
  t.after(() => playback.destroy());
  await playback.prepare();
  contexts[0].state = 'suspended';
  control.resumeWorks = false;
  await playback.resume();
  assert.equal(contexts.length, 1);
  await playback.resume();
  assert.equal(contexts.length, 2);
  assert.equal(contexts[0].closed, true);
  await settle();
  await new Promise<void>(resolve => setTimeout(resolve, 30));
  assert.equal(reads.length, 4);
  control.resumeWorks = true;
  await playback.resume();
  playback.playEffect('tap', 0);
  assert.equal(sources.length, 1);
});

test('重建上下文失败后降级到 AudioSource', async t => {
  t.mock.method(console, 'warn', () => {});
  const { playback, contexts, control } = setupWeb(['tap']);
  t.after(() => playback.destroy());
  await playback.prepare();
  contexts[0].state = 'suspended';
  control.resumeWorks = false;
  control.createFails = true;
  await playback.resume();
  await playback.resume();
  await settle();
  assert.equal(playback['context'], undefined);
  assert.ok(playback['clips'].has('tap'));
  assert.equal(playback.isPlayable(), true);
});

test('首屏清单包含找对提示、收绳变速与常用人声', async t => {
  const wanted = [...[4, 5, 6, 7, 8, 9, 10].map(n => 'tick-' + n), 'eliminate-3', 'eliminate-4', 'eliminate-5',
    'pairHint-1', 'pairHint-6', 'reel-0_75', 'reel-1_25', 'reel-1_5', 'deposit',
    'voice/good', 'voice/cool', 'voice/great', 'voice/fever', 'voice/justintime', 'voice/phew'];
  const { playback, reads } = setupWeb([...wanted, 'gardenPlace']);
  t.after(() => playback.destroy());
  playback.setGameplayBusy(true);
  await playback.prepareForBoot();
  assert.deepEqual(wanted.filter(key => !reads.includes(key)), []);
});

test('缺片时回退到最近的已缓存变体，无变体返回 false', async t => {
  const { playback, sources } = setupWeb(['reel-1', 'pairHint-0']);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  playback.playEffect('reel', 1.5);
  playback.playEffect('pairHint', 3);
  playback.playEffect('tap', 0);
  assert.deepEqual(sources.map(s => s.buffer!.key), ['reel-1', 'pairHint-0']);
  assert.equal(playback.playVoice('good'), false);
});

test('音高传达信息的家族缺片时不回退', async t => {
  const cached = ['tick-1', 'eliminate-1', 'bonusTick-0', 'winCoin-0', 'starPop-0', 'praise-1', 'winBadge-0', 'heart-0',
    'progressHit-0'];
  const { playback, sources } = setupWeb(cached);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  for (const [name, arg] of [['tick', 5], ['eliminate', 4], ['bonusTick', 3], ['winCoin', 2], ['starPop', 2],
    ['praise', 3], ['winBadge', 1], ['heart', 2]] as const) playback.playEffect(name, arg);
  assert.equal(sources.length, 0);
  playback.playEffect('progressHit', 3);
  assert.deepEqual(sources.map(s => s.buffer!.key), ['progressHit-0']);
});

test('可回退家族缺片时仍重试原片段，重试成功后改播原片段', async t => {
  t.mock.method(console, 'warn', () => {});
  const failures = new Map([['reel-1_5', 1]]);
  const { playback, reads, sources } = setupWeb(['reel-1', 'reel-1_5'], { failures });
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  playback.playEffect('reel', 1.5);
  await settle();
  playback.playEffect('reel', 1.5);
  assert.equal(reads.filter(k => k === 'reel-1_5').length, 2);
  assert.deepEqual(sources.map(s => s.buffer!.key), ['reel-1', 'reel-1_5']);
});

test('加载失败的条目在再次请求时重试，最多两次且不补播', async t => {
  t.mock.method(console, 'warn', () => {});
  const failures = new Map([['tap', 2], ['drop', 9]]);
  const { playback, reads, sources } = setupWeb(['tap', 'drop'], { failures });
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  for (let i = 0; i < 4; i++) {
    playback.playEffect('tap', 0);
    playback.playEffect('drop', 0);
    await settle();
  }
  assert.equal(reads.filter(k => k === 'tap').length, 3);
  assert.equal(reads.filter(k => k === 'drop').length, 3);
  assert.deepEqual(sources.map(s => s.buffer!.key), ['tap', 'tap'], '第二次重试成功后的请求才发声');
});

test('声像补偿：单声道经 StereoPanner 的主导声道增益与居中一致', async t => {
  const { playback, sources } = setupWeb(['tap']);
  t.after(() => playback.destroy());
  await playback.prepare();
  await playback.resume();
  for (const pan of [-.65, -.3, -.05, .05, .3, .65]) {
    playback.playEffect('tap', 0, pan);
    const voiceGain = sources.at(-1)!.output as { target: { gain: { value: number } } };
    const x = (pan + 1) * Math.PI / 4;
    const dominant = voiceGain.target.gain.value * Math.max(Math.cos(x), Math.sin(x));
    assert.ok(Math.abs(20 * Math.log10(dominant)) < 1, `pan ${pan}`);
    sources.at(-1)!.onended?.();
  }
});
