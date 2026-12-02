import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import type { AssetManager, Node } from 'cc';
import { Sfx } from '../assets/scripts/view/audio.ts';
import type { SoundName } from '../assets/scripts/view/audio.ts';
import { soundFile, soundVariants } from '../assets/scripts/view/audio-catalog.ts';
import { MemoryStorage } from '../assets/scripts/core/game-core.ts';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const assetManager = { utils: { getUrlWithUuid: uuid => 'subpackages/game-art/native/' + uuid + '.mp3' } };
  export class AudioClip {}
  export class AudioSource {
    events = [];
    isValid = true;
    playOneShot(clip) { this.events.push(clip.path); }
    destroy() { this.isValid = false; }
  }
`);
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cc') return { url: mock, shortCircuit: true };
    return next(specifier === './audio-catalog' ? specifier + '.ts' : specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('/audio-playback.ts')) return next(url, context);
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }) };
  },
});
const { WeChatPlayback } = await import('../assets/scripts/view/audio-playback.ts').finally(() => hook.deregister());

function setupPlayback(native: boolean, failingFile?: string) {
  const files = ['tap', 'grab', 'tick-2'];
  const sources: { events: string[] }[] = [];
  const loads: string[] = [];
  const reads: string[] = [];
  const decodes: number[] = [];
  const voices: { stopped: boolean; onended: (() => void) | null }[] = [];
  const node = {
    isValid: true,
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
  return { playback, loads, reads, decodes, voices, sources, context };
}

test('WeChat predecodes each SFX once, reuses the buffers and caps playback at six voices', async () => {
  const { playback, loads, reads, decodes, voices, sources, context } = setupPlayback(true);
  const storage = new MemoryStorage();
  storage.setItem('tt_muted', '1');
  const sfx = new Sfx(storage, playback, true);
  await playback.prepare();
  sfx.play('grab');
  assert.equal(voices.length, 0);
  sfx.resume();
  assert.equal(context.state, 'running');
  sfx.toggleMute();
  for (let i = 0; i < 6; i++) sfx.play('tick', 2);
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

test('WeChat falls back only for the failed decode and caches the Cocos clip before play', async () => {
  const { playback, loads, voices, sources } = setupPlayback(true, 'grab');
  await playback.prepare();
  playback.playEffect('grab', 0);
  playback.playEffect('tick', 2);
  assert.deepEqual(loads, ['audio/sfx/grab']);
  assert.equal(voices.length, 1);
  assert.equal(sources.length, 3);
  assert.deepEqual(sources[0].events, ['audio/sfx/grab']);
  playback.destroy();
});

test('without native Web Audio, WeChat preloads Cocos clips and reuses three AudioSources', async () => {
  const { playback, loads, reads, sources } = setupPlayback(false);
  await playback.prepare();
  for (let i = 0; i < 4; i++) playback.playEffect('tick', 2);
  assert.deepEqual(loads.sort(), ['audio/sfx/grab', 'audio/sfx/tap', 'audio/sfx/tick-2']);
  assert.deepEqual(reads, []);
  assert.equal(sources.length, 3);
  assert.deepEqual(sources.map(source => source.events), Array.from({ length: 3 }, () => ['audio/sfx/tick-2']));
  playback.destroy();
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
  assert.equal(soundFile('feverBeat', 9), 'feverBeat-1');
  assert.equal(soundFile('reel', 1.26), 'reel-1_25');
  assert.equal(soundFile('eliminate', 99), 'eliminate-10');
  assert.equal(soundFile('tick'), 'tick-10');
});

test('鼓励人声只加载 audio/voice，缓存键加 voice/ 前缀，不和同名音效混用', async () => {
  const loads: string[] = [];
  const played: { path: string; vol: number }[] = [];
  const node = {
    isValid: true,
    addComponent: () => ({ isValid: true, playOneShot(clip: { path: string }, vol: number) { played.push({ path: clip.path, vol }); }, destroy() {} }),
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
  assert.deepEqual(loads.sort(), ['audio/voice/great', 'audio/voice/shiny']);
  const sfx = new Sfx(new MemoryStorage(), playback, true);
  sfx.voice('shiny');
  sfx.play('praiseShiny');   // 没加载音效目录：不会误播人声
  assert.deepEqual(played, [{ path: 'audio/voice/shiny', vol: 0.6 }]);
  sfx.setMuted(true);
  sfx.voice('great');
  assert.equal(played.length, 1, '静音时不播人声');
  playback.destroy();
});

test('鼓励人声独占打断与 iOS interrupted 恢复', async () => {
  const { playback, voices, context } = setupPlayback(true);
  await playback.prepare();
  // 模拟 iOS 来电中断后恢复
  (context as { state: string }).state = 'interrupted';
  playback.resume();
  assert.equal(context.state, 'running', 'interrupted 状态应可恢复为 running');
  // 塞入两条解码后的人声缓冲测试独占打断
  (playback as unknown as { buffers: Map<string, object> }).buffers.set('voice/great', {});
  (playback as unknown as { buffers: Map<string, object> }).buffers.set('voice/amazing', {});
  playback.playVoice('great');
  assert.equal(voices.length, 1);
  assert.equal(voices[0].stopped, false);
  playback.playVoice('amazing');
  assert.equal(voices.length, 2);
  assert.equal(voices[0].stopped, true, '播新人声时必须先打断上一句人声，避免叠音');
  assert.equal(voices[1].stopped, false);
  playback.destroy();
});

test('夸奖印章用到的盖章音与人声都有录音文件', () => {
  // theme.ts 依赖 cc，这里直接从源码里取 voice 与 sound 配置
  const src = readFileSync(new URL('../assets/scripts/view/theme.ts', import.meta.url), 'utf8');
  const voices = [...src.matchAll(/voice: \[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'([a-z]+)'/g)].map(v => v[1]));
  assert.ok(voices.length >= 19);
  voices.forEach(v => assert.ok(existsSync(new URL(`../assets/game-art/audio/voice/${v}.mp3`, import.meta.url)), `voice/${v}`));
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
