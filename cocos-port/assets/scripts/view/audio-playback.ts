import { AudioClip, AudioSource } from 'cc';
import type { AssetManager, Node } from 'cc';
import { soundFile } from './audio-catalog';
import type { ClipPlayback, SoundName } from './audio';

const MUSIC = 'audio/pond-parade';
const TAP = 'audio/sfx/tap';

export class CocosPlayback implements ClipPlayback {
  private readonly music: AudioSource;
  private readonly effects: AudioSource;
  private readonly bundle: AssetManager.Bundle;
  private readonly clips = new Map<string, Promise<AudioClip | null>>();
  private muted = false;
  private touched = false;
  private effectEpoch = 0;

  constructor(node: Node, bundle: AssetManager.Bundle) {
    this.bundle = bundle;
    this.music = node.addComponent(AudioSource);
    this.music.playOnAwake = false;
    this.music.loop = true;
    this.music.volume = 0.34;
    this.effects = node.addComponent(AudioSource);
    this.effects.playOnAwake = false;
  }

  async prepare(): Promise<void> {
    const [music] = await Promise.all([this.load(MUSIC), this.load(TAP)]);
    if (music && this.music.isValid) this.music.clip = music;
  }

  startMusic(): void {
    if (this.touched) return;
    this.touched = true;
    if (!this.muted && this.music.clip) this.music.play();
  }

  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    if (muted) ++this.effectEpoch;
    if (!this.touched || !this.music.clip) return;
    if (muted) this.music.pause();
    else this.music.play();
  }

  playEffect(name: SoundName, arg: number): void {
    if (this.muted) return;
    const epoch = this.effectEpoch;
    void this.load('audio/sfx/' + soundFile(name, arg)).then(clip => {
      if (clip && !this.muted && epoch === this.effectEpoch && this.effects.isValid) this.effects.playOneShot(clip);
    });
  }

  private load(path: string): Promise<AudioClip | null> {
    const pending = this.clips.get(path);
    if (pending) return pending;
    const loaded = new Promise<AudioClip | null>(resolve => {
      this.bundle.load(path, AudioClip, (error, clip) => {
        if (error) console.warn('音频加载失败:', path, error);
        resolve(error ? null : clip);
      });
    });
    this.clips.set(path, loaded);
    return loaded;
  }
}
