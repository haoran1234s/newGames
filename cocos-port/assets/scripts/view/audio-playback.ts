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
const LOAD_TIMEOUT_MS = 2500;
const BOOT_AUDIO_BUDGET_MS = 500;
const FIRST_SOUNDS = new Set([
  'tap', 'drop', 'splash', 'clamp', 'grab', 'miss', 'deposit', 'slip', 'gardenNo',
  'pairHint-0', 'eliminate-1', 'praise-1', 'reel-1', 'crisis', 'clear', 'win', 'fail',
]);
const PRIMARY_SFX = new Set<SoundName>([
  'drop', 'clamp', 'grab', 'miss', 'deposit', 'slip', 'eliminate', 'pairHint', 'explode',
  'rescue', 'power', 'shuffle', 'wand', 'hammer', 'stash', 'unstash', 'twinPair',
]);
const CRITICAL_SFX = new Set<SoundName>([
  'crisis', 'tick', 'clear', 'win', 'fail', 'starPop', 'beltWarn', 'vortexWarn',
]);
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
  setInnerAudioOption?(options: { obeyMuteSwitch: boolean }): void;
  onAudioInterruptionBegin?(listener: () => void): void;
  offAudioInterruptionBegin?(listener: () => void): void;
  onAudioInterruptionEnd?(listener: () => void): void;
  offAudioInterruptionEnd?(listener: () => void): void;
}

type WeChatContext = Pick<AudioContext, 'state' | 'destination' | 'createBufferSource'> & {
  decodeAudioData(data: ArrayBuffer, success: (buffer: AudioBuffer) => void, fail: (error: unknown) => void): void;
  resume?(): void | Promise<void>;
  suspend?(): void | Promise<void>;
  close?(): void | Promise<void>;
  createGain?(): GainNode;
  createStereoPanner?(): StereoPannerNode;
};

interface AudioEntry { uuid: string; path: string; name: string }
interface Playing {
  priority: number;
  stop(): void;
  slot?: AudioSource;
  freeAt?: number;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<undefined>(resolve => { timer = setTimeout(resolve, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

export class WeChatPlayback implements ClipPlayback {
  private context?: WeChatContext;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly clips = new Map<string, AudioClip>();
  private readonly pendingLoads = new Map<string, Promise<void>>();
  private readonly playing = new Set<Playing>();
  private activeVoice?: Playing;
  private readonly fallback: AudioSource[] = [];
  private muted = false;
  private destroyed = false;
  private initialized = false;
  private hidden = false;
  private interrupted = false;
  private unlocked = false;
  private generation = 0;
  private resuming?: Promise<void>;
  private suspending?: Promise<void>;
  private fs?: ReturnType<NonNullable<WeChatAudio['getFileSystemManager']>>;
  /** 上一次播速微扰的符号位（交替正负半区，避免连发落在同一侧） */
  private lastPitchSign = 1;

  constructor(private readonly node: Node, private readonly bundle: AssetManager.Bundle,
    private readonly wx = (globalThis as { wx?: WeChatAudio }).wx) {}

  private list(dirs: readonly string[]): AudioEntry[] {
    return dirs.flatMap(dir => this.bundle.getDirWithPath(dir, AudioClip)
      .map(({ uuid, path }) => ({ uuid, path, name: (dir === VOICE_DIR ? 'voice/' : '') + path.slice(dir.length + 1) })));
  }

  private init(): void {
    if (this.initialized || this.destroyed) return;
    this.initialized = true;
    try {
      this.wx?.setInnerAudioOption?.({ obeyMuteSwitch: true });
    } catch (error) {
      console.warn('小游戏音频设置失败:', error);
    }
    try {
      this.wx?.onAudioInterruptionBegin?.(this.onInterruptionBegin);
      this.wx?.onAudioInterruptionEnd?.(this.onInterruptionEnd);
      this.fs = this.wx?.getFileSystemManager?.();
      const context = this.fs && this.wx?.createWebAudioContext?.();
      if (context) {
        const state = String(context.state);
        if (state === 'running' || ((state === 'suspended' || state === 'interrupted') && context.resume)) {
          this.context = context;
        } else {
          void Promise.resolve(context.close?.()).catch(() => {});
        }
      }
      if (this.hidden || this.interrupted) this.suspendOutput();
    } catch (error) {
      console.warn('小游戏音频初始化失败:', error);
    }
  }

  async prepare(dirs: readonly string[] = [SFX_DIR, VOICE_DIR]): Promise<void> {
    this.init();
    await this.preload(this.list(dirs));
  }

  async prepareForBoot(): Promise<void> {
    this.init();
    const entries = this.list([SFX_DIR, VOICE_DIR]);
    const essential = entries.filter(entry => FIRST_SOUNDS.has(entry.name));
    const remaining = entries.filter(entry => !FIRST_SOUNDS.has(entry.name));
    const ready = this.preload(essential);
    void ready.then(() => this.preload(remaining)).catch(error => console.warn('后台音频准备失败:', error));
    await withTimeout(ready, BOOT_AUDIO_BUDGET_MS);
  }

  private async preload(entries: readonly AudioEntry[]): Promise<void> {
    let next = 0;
    await Promise.all(Array.from({ length: PRELOAD_WORKERS }, async () => {
      while (!this.destroyed && next < entries.length) {
        const entry = entries[next++];
        if (this.buffers.has(entry.name) || this.clips.has(entry.name)) continue;
        let load = this.pendingLoads.get(entry.name);
        if (!load) {
          load = this.loadEntry(entry).catch(error => console.warn('音效加载失败:', entry.path, error))
            .finally(() => this.pendingLoads.delete(entry.name));
          this.pendingLoads.set(entry.name, load);
        }
        await load;
      }
    }));
  }

  private async loadEntry({ uuid, path, name }: AudioEntry): Promise<void> {
    const { context, fs } = this;
    if (context && fs) {
      try {
        const filePath = assetManager.utils.getUrlWithUuid(uuid, { isNative: true, nativeExt: '.mp3' });
        const data = await withTimeout(new Promise<ArrayBuffer>((resolve, reject) => {
          fs.readFile({ filePath, success: ({ data }) => resolve(data), fail: reject });
        }), LOAD_TIMEOUT_MS);
        if (this.destroyed) return;
        if (!data) throw new Error('读取超时');
        const buffer = await withTimeout(new Promise<AudioBuffer>((resolve, reject) => {
          context.decodeAudioData(data, resolve, reject);
        }), LOAD_TIMEOUT_MS);
        if (this.destroyed) return;
        if (!buffer) throw new Error('解码超时');
        this.buffers.set(name, buffer);
        return;
      } catch (error) {
        if (this.destroyed) return;
        console.warn('小游戏音频解码失败:', path, error);
      }
    }
    const clip = await withTimeout(new Promise<AudioClip>((resolve, reject) => {
      this.bundle.load(path, AudioClip, (error, asset) => error ? reject(error) : resolve(asset));
    }), LOAD_TIMEOUT_MS);
    if (this.destroyed || !this.node.isValid) return;
    if (!clip) throw new Error('加载超时');
    while (this.fallback.length < FALLBACK_VOICES) {
      const source = this.node.addComponent(AudioSource);
      source.playOnAwake = false;
      this.fallback.push(source);
    }
    clip.addRef?.();
    this.clips.set(name, clip);
  }

  async resume(userGesture = true): Promise<void> {
    if (userGesture) this.unlocked = true;
    if (this.destroyed || this.hidden || this.interrupted || !this.unlocked) return;
    const context = this.context;
    if (!context?.resume || (!this.suspending && String(context.state) === 'running')) return;
    if (this.resuming) return this.resuming;
    const generation = this.generation;
    const pending = (async () => {
      if (this.suspending) await this.suspending;
      if (generation !== this.generation || String(context.state) === 'running') return;
      await context.resume?.();
    })().catch(error => console.warn('小游戏音频恢复失败:', error));
    this.resuming = pending;
    try {
      await pending;
    } finally {
      if (this.resuming === pending) this.resuming = undefined;
    }
  }

  show(): void {
    this.hidden = false;
    void this.resume(false);
  }

  suspend(): void {
    this.hidden = true;
    this.suspendOutput();
  }

  private readonly onInterruptionBegin = (): void => {
    this.interrupted = true;
    this.suspendOutput();
  };

  private readonly onInterruptionEnd = (): void => {
    this.interrupted = false;
    void this.resume(false);
  };

  private suspendOutput(): void {
    this.generation++;
    this.stop();
    const resume = this.resuming;
    this.resuming = undefined;
    const context = this.context;
    if (!context?.suspend || this.suspending) return;
    const pending = (async () => {
      if (resume) await resume;
      if (!this.destroyed && String(context.state) === 'running') await context.suspend?.();
    })().catch(error => console.warn('小游戏音频挂起失败:', error));
    this.suspending = pending;
    void pending.finally(() => {
      if (this.suspending === pending) this.suspending = undefined;
    });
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

  playEffect(name: SoundName, arg: number, pan = 0): void {
    const priority = CRITICAL_SFX.has(name) ? 3 : PRIMARY_SFX.has(name) ? 2 : 1;
    this.playKey(soundFile(name, arg), 1, priority, this.nextPitchRate(name), pan);
  }

  /** 播放鼓励人声（audio/voice/<key>.mp3，独占打断上一句人声） */
  playVoice(key: string): void {
    this.playKey(`voice/${key}`, VOICE_VOL, 4);
  }

  /** 按缓存键播放：优先小游戏 WebAudio 缓冲，其次 AudioSource 兜底 */
  private playKey(key: string, volume: number, priority: number, playbackRate = 1, pan = 0): void {
    if (this.muted || this.destroyed || this.hidden || this.interrupted || this.suspending || this.resuming || (this.wx && !this.unlocked)) return;
    const buffer = this.buffers.get(key);
    const context = this.context;
    const clip = this.clips.get(key);
    const native = buffer && context && String(context.state) === 'running';
    if (!native && !clip) return;
    const exclusiveVoice = priority === 4;
    if (exclusiveVoice && this.activeVoice) this.finish(this.activeVoice, true);
    const now = Date.now();
    for (const voice of this.playing) {
      if (voice.freeAt !== undefined && voice.freeAt <= now) this.finish(voice, true);
    }
    let slot = native ? undefined : this.fallback.find(s => ![...this.playing].some(v => v.slot === s));
    if (this.playing.size >= MAX_VOICES || (!native && !slot)) {
      const victim = [...this.playing].reduce<Playing | undefined>((best, v) => {
        if (v.priority > priority || (!native && !slot && (!v.slot || v.priority === priority))) return best;
        return !best || v.priority < best.priority ? v : best;
      }, undefined);
      if (!victim) return;
      slot ??= victim.slot;
      this.finish(victim, true);
    }
    if (native) {
      const source = context.createBufferSource();
      const route: AudioNode[] = [source];
      const voice: Playing = { priority, stop: () => {
        source.onended = null;
        try { source.stop(); } finally { for (const node of route) node.disconnect(); }
      } };
      try {
        source.buffer = buffer;
        const rate = source.playbackRate;
        if (playbackRate !== 1 && typeof rate?.value === 'number') rate.value = playbackRate;
        if (pan && context.createStereoPanner) {
          const panner = context.createStereoPanner();
          panner.pan.value = Math.max(-0.65, Math.min(0.65, pan));
          route.push(panner);
        }
        if (volume < 1 && context.createGain) {
          const gain = context.createGain();
          gain.gain.value = volume;
          route.push(gain);
        }
        route.forEach((node, i) => node.connect(route[i + 1] ?? context.destination));
        source.onended = () => {
          this.finish(voice, false);
          for (const node of route) node.disconnect();
        };
        this.track(voice, exclusiveVoice);
        source.start(0);
      } catch (error) {
        this.finish(voice, true);
        console.warn('小游戏音效播放失败:', error);
      }
    } else if (slot && clip) {
      const source = slot;
      const duration = [clip.getDuration?.(), clip.duration].find(
        seconds => typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0,
      ) ?? 0.2;
      const voice: Playing = {
        priority, slot: source, freeAt: now + 1000 * duration,
        stop: () => { if (source.isValid) source.stop(); },
      };
      try {
        source.clip = clip;
        source.volume = volume;
        this.track(voice, exclusiveVoice);
        source.play();
      } catch (error) {
        this.finish(voice, true);
        console.warn('音效降级播放失败:', error);
      }
    }
  }

  private track(voice: Playing, exclusive: boolean): void {
    this.playing.add(voice);
    if (exclusive) this.activeVoice = voice;
  }

  private finish(voice: Playing, stop: boolean): void {
    if (this.activeVoice === voice) this.activeVoice = undefined;
    this.playing.delete(voice);
    try { if (stop) voice.stop(); } catch { /* 播放源已结束 */ }
  }

  stop(): void {
    for (const voice of this.playing) this.finish(voice, true);
  }

  destroy(): void {
    this.destroyed = true;
    this.generation++;
    this.stop();
    this.wx?.offAudioInterruptionBegin?.(this.onInterruptionBegin);
    this.wx?.offAudioInterruptionEnd?.(this.onInterruptionEnd);
    void Promise.resolve(this.context?.close?.()).catch(() => {});
    this.buffers.clear();
    for (const source of this.fallback) if (source.isValid) source.destroy();
    this.fallback.length = 0;
    for (const clip of this.clips.values()) clip.decRef?.();
    this.clips.clear();
  }
}
