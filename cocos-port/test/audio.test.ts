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
    getDirWithPath: () => files.map(uuid => ({ uuid, path: 'audio/sfx/' + uuid })),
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
