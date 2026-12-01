import { assetManager, AudioClip, AudioSource } from 'cc';
import type { AssetManager, Node } from 'cc';
import { soundFile } from './audio-catalog';
import type { ClipPlayback, SoundName } from './audio';

const SFX_DIR = 'audio/sfx';
const MAX_VOICES = 6;
const FALLBACK_VOICES = 3;
const PRELOAD_WORKERS = 4;

interface WeChatAudio {
  createWebAudioContext?(): WeChatContext;
  getFileSystemManager?(): {
    readFile(options: {
      filePath: string;
      success(result: { data: ArrayBuffer }): void;
      fail(error: unknown): void;
    }): void;
  };
}

type WeChatContext = Pick<AudioContext, 'state' | 'destination' | 'createBufferSource'> & {
  decodeAudioData(data: ArrayBuffer, success: (buffer: AudioBuffer) => void, fail: (error: unknown) => void): void;
  resume?(): void | Promise<void>;
  close?(): void | Promise<void>;
};

export class WeChatPlayback implements ClipPlayback {
  private context?: WeChatContext;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly clips = new Map<string, AudioClip>();
  private readonly voices = new Set<AudioBufferSourceNode>();
  private readonly fallback: { source: AudioSource; freeAt: number }[] = [];
  private muted = false;
  private destroyed = false;
  private resuming = false;

  constructor(private readonly node: Node, private readonly bundle: AssetManager.Bundle,
    private readonly wx = (globalThis as { wx?: WeChatAudio }).wx) {}

  async prepare(): Promise<void> {
    const entries = this.bundle.getDirWithPath(SFX_DIR, AudioClip);
    let fs: ReturnType<NonNullable<WeChatAudio['getFileSystemManager']>> | undefined;
    try {
      fs = this.wx?.getFileSystemManager?.();
      if (fs) this.context = this.wx?.createWebAudioContext?.();
    } catch (error) {
      console.warn('小游戏音频初始化失败:', error);
    }
    const context = this.context;
    let next = 0;
    await Promise.all(Array.from({ length: PRELOAD_WORKERS }, async () => {
      while (!this.destroyed && next < entries.length) {
        const { uuid, path } = entries[next++];
        const name = path.slice(SFX_DIR.length + 1);
        if (context && fs) {
          try {
            const file = assetManager.utils.getUrlWithUuid(uuid, { isNative: true, nativeExt: '.mp3' });
            const local = fs;
            const data = await new Promise<ArrayBuffer>((resolve, reject) => {
              local.readFile({ filePath: file, success: ({ data }) => resolve(data), fail: reject });
            });
            if (this.destroyed) return;
            const buffer = await new Promise<AudioBuffer>((resolve, reject) => {
              context.decodeAudioData(data, resolve, reject);
            });
            if (!this.destroyed) this.buffers.set(name, buffer);
            continue;
          } catch (error) {
            if (this.destroyed) return;
            console.warn('小游戏音频解码失败:', path, error);
          }
        }
        await new Promise<void>(resolve => {
          this.bundle.load(path, AudioClip, (error, clip) => {
            if (error) console.warn('音效加载失败:', path, error);
            else if (!this.destroyed) this.clips.set(name, clip);
            resolve();
          });
        });
      }
    }));
    if (this.destroyed || !this.node.isValid || !this.clips.size) return;
    for (let i = 0; i < FALLBACK_VOICES; i++) {
      const source = this.node.addComponent(AudioSource);
      source.playOnAwake = false;
      this.fallback.push({ source, freeAt: 0 });
    }
  }

  resume(): void {
    if (this.context?.state !== 'suspended' || !this.context.resume || this.resuming) return;
    this.resuming = true;
    void Promise.resolve(this.context.resume()).catch(() => {}).finally(() => { this.resuming = false; });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  playEffect(name: SoundName, arg: number): void {
    if (this.muted || this.destroyed) return;
    const key = soundFile(name, arg);
    const buffer = this.buffers.get(key);
    const context = this.context;
    if (buffer && context) {
      if (this.voices.size >= MAX_VOICES) {
        const oldest = this.voices.values().next().value;
        if (oldest) this.stopVoice(oldest);
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        this.voices.delete(source);
        source.disconnect();
      };
      this.voices.add(source);
      source.start(0);
      return;
    }
    const clip = this.clips.get(key);
    if (!clip) return;
    const now = Date.now();
    const voice = this.fallback.find(v => v.freeAt <= now);
    if (!voice) return;
    voice.freeAt = now + 1000 * (clip.duration || 0.2);
    voice.source.playOneShot(clip);
  }

  stop(): void {
    for (const voice of this.voices) this.stopVoice(voice);
  }

  private stopVoice(source: AudioBufferSourceNode): void {
    this.voices.delete(source);
    source.onended = null;
    source.stop();
    source.disconnect();
  }

  destroy(): void {
    this.destroyed = true;
    this.stop();
    void Promise.resolve(this.context?.close?.()).catch(() => {});
    this.buffers.clear();
    for (const { source } of this.fallback) if (source.isValid) source.destroy();
    this.fallback.length = 0;
    this.clips.clear();
  }
}
