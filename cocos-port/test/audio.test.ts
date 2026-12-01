import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { AssetManager, Node } from 'cc';
import { Sfx } from '../assets/scripts/view/audio.ts';
import type { SoundName } from '../assets/scripts/view/audio.ts';
import { soundFile, soundVariants } from '../assets/scripts/view/audio-catalog.ts';
import { MemoryStorage } from '../assets/scripts/core/game-core.ts';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export class AudioClip {}
  export class AudioSource {
    events = [];
    volume = 1;
    isValid = true;
    play() { this.events.push('play'); }
    pause() { this.events.push('pause'); }
    playOneShot(clip) { this.events.push(clip.path); }
  }
`);
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cc') return { url: mock, shortCircuit: true };
    return next(specifier === './audio-catalog' ? specifier + '.ts' : specifier, context);
  },
});
const { CocosPlayback } = await import('../assets/scripts/view/audio-playback.ts').finally(() => hook.deregister());

type ClipCallback = (error: null, clip: { path: string }) => void;

function setupPlayback() {
  const sources: { events: string[]; playOnAwake: boolean; loop: boolean; volume: number }[] = [];
  const requests = new Map<string, ClipCallback>();
  const node = {
    addComponent(Ctor: new () => (typeof sources)[number]) {
      const source = new Ctor();
      sources.push(source);
      return source;
    },
  };
  const bundle = {
    load(path: string, _type: unknown, callback: ClipCallback) {
      requests.set(path, callback);
    },
  };
  const playback = new CocosPlayback(node as unknown as Node, bundle as unknown as AssetManager.Bundle);
  const complete = (path: string) => {
    const callback = requests.get(path);
    assert.ok(callback, path);
    requests.delete(path);
    callback(null, { path });
  };
  return { playback, music: sources[0], effects: sources[1], requests, complete };
}

test('WeChat plays a variant clip and starts music only on the first unmuted tap', async () => {
  const { playback, music, effects, requests, complete } = setupPlayback();
  const storage = new MemoryStorage();
  storage.setItem('tt_muted', '1');
  const sfx = new Sfx(storage, playback, true);
  const prepared = playback.prepare();
  complete('audio/pond-parade');
  complete('audio/sfx/tap');
  await prepared;
  assert.equal(music.loop, true);
  assert.ok(music.volume >= 0.30 && music.volume <= 0.40);
  assert.equal(effects.volume, 1);
  assert.equal(music.playOnAwake, false);
  assert.deepEqual(music.events, []);
  sfx.resume();
  sfx.play('grab');
  assert.equal(requests.size, 0);
  assert.deepEqual(music.events, []);

  sfx.toggleMute();
  sfx.resume();
  assert.equal(storage.getItem('tt_muted'), '0');
  assert.deepEqual(music.events, ['play']);
  sfx.play('tick', 2);
  complete('audio/sfx/tick-2');
  await Promise.resolve();
  assert.deepEqual(effects.events, ['audio/sfx/tap', 'audio/sfx/tick-2']);

  sfx.play('grab');
  sfx.setMuted(true);
  complete('audio/sfx/grab');
  await Promise.resolve();
  assert.deepEqual(effects.events, ['audio/sfx/tap', 'audio/sfx/tick-2']);
  assert.deepEqual(music.events, ['play', 'pause']);
  assert.equal(storage.getItem('tt_muted'), '1');
});

test('unmuted music starts on the first tap, not when an effect is queued', async () => {
  const { playback, music, complete } = setupPlayback();
  const sfx = new Sfx(new MemoryStorage(), playback, true);
  const prepared = playback.prepare();
  complete('audio/pond-parade');
  complete('audio/sfx/tap');
  await prepared;
  sfx.play('tap');
  assert.deepEqual(music.events, []);
  sfx.resume();
  sfx.resume();
  assert.deepEqual(music.events, ['play']);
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
