import { assetManager, AudioClip, AudioSource } from 'cc';
import type { AssetManager, Node } from 'cc';
import { soundFile } from './audio-catalog';
import type { ClipPlayback, SoundName } from './audio';

export const SFX_DIR = 'audio/sfx';
/** 鼓励人声目录：文件名即人声 key（见 theme.ts 的 voice），缓存键加 voice/ 前缀，避免和同名音效（如 shiny）撞名 */
export const VOICE_DIR = 'audio/voice';
/** 人声播放音量（人声文件比音效响，压一档） */
const VOICE_VOL = 0.6;
const MAX_VOICES = 6;
const FALLBACK_VOICES = 3;
const PRELOAD_WORKERS = 4;
/** 允许播速微扰的高频非定音高音效（排除五声音阶消除、倒计时升调、夸奖与人声） */
export const PITCH_VARIED_SFX: ReadonlySet<SoundName> = new Set<SoundName>([
  'tap', 'splash', 'clamp', 'grab', 'reel',
  'iceClink', 'iceBreak', 'iceKick', 'lotusFlip', 'boing', 'gardenNo', 'honey',
]);
/** 播速微扰幅度（±3.5%，去机械重复感且不改变音色辨识度） */
export const PITCH_JITTER = 0.035;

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
  /** 当前正在播放的鼓励人声节点（独占通道：新人声到来时先打断旧人声，避免两句人声重叠） */
  private activeVoice: AudioBufferSourceNode | null = null;
  private readonly fallback: { source: AudioSource; freeAt: number }[] = [];
  private muted = false;
  private destroyed = false;
  private resuming = false;
  /** 上一次播速微扰的符号位（交替正负半区，避免连发落在同一侧） */
  private lastPitchSign = 1;

  constructor(private readonly node: Node, private readonly bundle: AssetManager.Bundle,
    private readonly wx = (globalThis as { wx?: WeChatAudio }).wx) {}

  /** 预加载音频；dirs 默认音效 + 人声（Web 端只预加载人声，音效走合成） */
  async prepare(dirs: readonly string[] = [SFX_DIR, VOICE_DIR]): Promise<void> {
    const entries = dirs.flatMap(dir => this.bundle.getDirWithPath(dir, AudioClip)
      .map(({ uuid, path }) => ({ uuid, path, name: (dir === VOICE_DIR ? 'voice/' : '') + path.slice(dir.length + 1) })));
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
        const { uuid, path, name } = entries[next++];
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
    const state = this.context?.state as string | undefined;
    if ((state !== 'suspended' && state !== 'interrupted') || !this.context?.resume || this.resuming) return;
    this.resuming = true;
    void Promise.resolve(this.context.resume()).catch(() => {}).finally(() => { this.resuming = false; });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
  }

  /** 为高频非定音高音效生成轻微播速偏移；定音阶音效与人声恒返回 1 */
  private nextPitchRate(name: SoundName): number {
    if (!PITCH_VARIED_SFX.has(name)) return 1;
    this.lastPitchSign = -this.lastPitchSign;
    const mag = (0.35 + Math.random() * 0.65) * PITCH_JITTER;
    return 1 + this.lastPitchSign * mag;
  }

  playEffect(name: SoundName, arg: number): void {
    this.playKey(soundFile(name, arg), 1, false, this.nextPitchRate(name));
  }

  /** 播放鼓励人声（audio/voice/<key>.mp3，独占打断上一句人声） */
  playVoice(key: string): void {
    this.playKey(`voice/${key}`, VOICE_VOL, true, 1);
  }

  /** 按缓存键播放：优先小游戏 WebAudio 缓冲，其次 AudioSource 兜底 */
  private playKey(key: string, volume: number, exclusiveVoice: boolean, playbackRate = 1): void {
    if (this.muted || this.destroyed) return;
    const buffer = this.buffers.get(key);
    const context = this.context;
    if (buffer && context) {
      if (exclusiveVoice && this.activeVoice) {
        this.stopVoice(this.activeVoice);
        this.activeVoice = null;
      }
      if (this.voices.size >= MAX_VOICES) {
        const oldest = this.voices.values().next().value;
        if (oldest) this.stopVoice(oldest);
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      // 小游戏 WebAudio 能力探测：仅存在数值型 playbackRate 时施加播速微扰，避免旧基础库报错
      const rateParam = (source as unknown as { playbackRate?: { value?: unknown } }).playbackRate;
      if (playbackRate !== 1 && rateParam && typeof rateParam.value === 'number') {
        rateParam.value = playbackRate;
      }
      // 小游戏 WebAudio 是否支持 GainNode 不确定：只有人声降音量时才尝试接增益节点
      const gainCtx = context as unknown as { createGain?: () => GainNode };
      const gain = volume < 1 && typeof gainCtx.createGain === 'function' ? gainCtx.createGain() : null;
      if (gain) {
        gain.gain.value = volume;
        source.connect(gain).connect(context.destination);
      } else {
        source.connect(context.destination);
      }
      source.onended = () => {
        if (this.activeVoice === source) this.activeVoice = null;
        this.voices.delete(source);
        source.disconnect();
      };
      this.voices.add(source);
      if (exclusiveVoice) this.activeVoice = source;
      source.start(0);
      return;
    }
    const clip = this.clips.get(key);
    if (!clip) return;
    const now = Date.now();
    if (exclusiveVoice) {
      const slot = this.fallback[0];
      if (!slot) return;
      slot.freeAt = now + 1000 * (clip.duration || 0.2);
      const src = slot.source;
      if (typeof src.stop === 'function' && typeof src.play === 'function') {
        src.stop();
        src.clip = clip;
        src.volume = volume;
        src.play();
      } else {
        src.playOneShot(clip, volume);
      }
      return;
    }
    const voice = this.fallback.find(v => v.freeAt <= now);
    if (!voice) return;
    voice.freeAt = now + 1000 * (clip.duration || 0.2);
    voice.source.playOneShot(clip, volume);
  }

  stop(): void {
    this.activeVoice = null;
    for (const voice of this.voices) this.stopVoice(voice);
    for (const slot of this.fallback) {
      if (slot.source.isValid && typeof slot.source.stop === 'function') slot.source.stop();
      slot.freeAt = 0;
    }
  }

  private stopVoice(source: AudioBufferSourceNode): void {
    if (this.activeVoice === source) this.activeVoice = null;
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
