import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { Sfx } from '../assets/scripts/view/audio.ts';
import { MemoryStorage } from '../assets/scripts/core/game-core.ts';

test('配乐混音模块已删除', () => {
  assert.equal(existsSync(new URL('../assets/scripts/view/music-mix.ts', import.meta.url)), false);
});

test('移除背景三轨、狂热循环节拍与长进化配乐，保留合成和闪光提示', () => {
  const audio = new URL('../assets/game-art/audio/', import.meta.url);
  for (const name of ['bgm', 'sfx/awakening.mp3', ...Array.from({ length: 8 }, (_, i) => `sfx/feverBeat-${i}.mp3`)]) {
    assert.equal(existsSync(new URL(name, audio)), false, name);
    assert.equal(existsSync(new URL(name + '.meta', audio)), false, name);
  }
  for (const name of ['shiny', 'gardenMerge-4', 'feverOn']) assert.ok(existsSync(new URL(`sfx/${name}.mp3`, audio)));
  const storage = new MemoryStorage();
  const sfx = new Sfx(storage, undefined, true);
  sfx.setMusicVolume(1);
  assert.equal(storage.getItem('tt_music_volume'), '1');
  assert.equal(sfx.playAwakening(), false);
});
