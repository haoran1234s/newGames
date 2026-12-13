import { assetManager, AudioClip, AudioSource } from 'cc';
import type { AssetManager, Node } from 'cc';
import { soundFile } from './audio-catalog';
import type { ClipPlayback, SoundName } from './audio';

export const SFX_DIR = 'audio/sfx';
/** 鼓励人声目录：文件名即人声 key（见 theme.ts 的 voice），缓存键加 voice/ 前缀，避免和同名音效（如 shiny）撞名 */
export const VOICE_DIR = 'audio/voice';
/** 人声播放音量（人声文件比音效响，压一档） */
const VOICE_VOL = 0.6;
/** 微信端母带增益（有压缩器时留 2.8dB 余量，无压缩器时留 4.2dB 余量防多轨削波破音） */
const MASTER_GAIN_COMPRESSED = 0.72;
const MASTER_GAIN_SAFE = 0.62;
/** 鼓励人声播报期间对音效总线的侧链避让增益（压低约 3.8dB，突出清晰人声不撞车） */
const VOICE_DUCK_GAIN = 0.64;
/** 抢占/打断/切人声时的微淡出时长（秒），消除波形阶跃产生的咔哒爆音 */
const STOP_FADE_SEC = 0.012;
const MAX_VOICES = 6;
const FALLBACK_VOICES = 3;
const FALLBACK_SFX_VOL = 0.72;
const PRELOAD_WORKERS = 2;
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
/** 节拍/持续循环类音效组：同组内永远独占 1 轨，避免棘轮/心跳/狂热节拍互叠 */
const RHYTHM_CHANNEL_SFX = new Set<SoundName>(['reel', 'feverBeat', 'heart', 'bonusTick']);
/** 长旋律/庆贺类音效组：同组内新音平滑淡出旧尾音，避免连消与夸奖不同调性撞车 */
const MELODY_CHANNEL_SFX = new Set<SoundName>(['eliminate', 'praise', 'praiseShiny', 'praiseClutch', 'praisePhew', 'clear', 'feverOn']);
/** 同款高频撞击音效：同名最多同时播 1 轨，避免相位叠加嗡鸣 */
const SAME_NAME_EXCLUSIVE_SFX = new Set<SoundName>([
  'progressHit', 'splash', 'explode', 'deposit', 'grab', 'clamp',
  'iceBreak', 'iceClink', 'iceKick', 'lotusFlip', 'coin', 'pairHint',
]);
/** 允许播速微扰的高频非定音高音效（排除五声音阶消除、倒计时升调、夸奖与人声） */
export const PITCH_VARIED_SFX: ReadonlySet<SoundName> = new Set<SoundName>([
  'tap', 'splash', 'clamp', 'grab', 'reel',
  'iceClink', 'iceBreak', 'iceKick', 'lotusFlip', 'boing', 'gardenNo', 'honey',
]);
/** 播速微扰幅度（±3.5%，去机械重复感且不改变音色辨识度） */
export const PITCH_JITTER = 0.035;

function channelForEffect(name: SoundName): string | undefined {
  if (RHYTHM_CHANNEL_SFX.has(name)) return 'rhythm';
  if (MELODY_CHANNEL_SFX.has(name)) return 'melody';
  if (SAME_NAME_EXCLUSIVE_SFX.has(name)) return `sfx:${name}`;
  return undefined;
}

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
  currentTime?: number;
  decodeAudioData(data: ArrayBuffer, success: (buffer: AudioBuffer) => void, fail: (error: unknown) => void): void;
  resume?(): void | Promise<void>;
  suspend?(): void | Promise<void>;
  close?(): void | Promise<void>;
  createGain?(): GainNode;
  createDynamicsCompressor?(): DynamicsCompressorNode;
  createStereoPanner?(): StereoPannerNode;
};

interface AudioEntry { uuid: string; path: string; name: string }
interface Playing {
  priority: number;
  channel?: string;
  stop(immediate?: boolean): void;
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
  private masterGain?: GainNode;
  private compressor?: DynamicsCompressorNode;
  private sfxBus?: GainNode;
  private voiceBus?: GainNode;
  private readonly panners = new Map<number, StereoPannerNode>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly clips = new Map<string, AudioClip>();
  private readonly catalog = new Map<string, AudioEntry>();
  private readonly pendingLoads = new Map<string, Promise<void>>();
  private readonly playing = new Set<Playing>();
  private readonly fadeTimers = new Set<ReturnType<typeof setTimeout>>();
  private activeVoice?: Playing;
  private readonly fallback: AudioSource[] = [];
  private muted = false;
  private destroyed = false;
  private initialized = false;
  private hidden = false;
  private interrupted = false;
  private unlocked = false;
  private gameplayBusy = false;
  private readonly idleWaiters: Array<() => void> = [];
  private generation = 0;
  private resuming?: Promise<void>;
  private suspending?: Promise<void>;
  private fs?: ReturnType<NonNullable<WeChatAudio['getFileSystemManager']>>;
  /** 上一次播速微扰的符号位（交替正负半区，避免连发落在同一侧） */
  private lastPitchSign = 1;

  constructor(private readonly node: Node, private readonly bundle: AssetManager.Bundle,
    private readonly wx = (globalThis as { wx?: WeChatAudio }).wx) {}

  private list(dirs: readonly string[]): AudioEntry[] {
    const entries = dirs.flatMap(dir => this.bundle.getDirWithPath(dir, AudioClip)
      .map(({ uuid, path }) => ({ uuid, path, name: (dir === VOICE_DIR ? 'voice/' : '') + path.slice(dir.length + 1) })));
    for (const entry of entries) this.catalog.set(entry.name, entry);
    return entries;
  }

  /** 构建微信端母带管线：sfxBus/voiceBus → masterGain → DynamicsCompressor → destination */
  private setupMasterGraph(context: WeChatContext): void {
    if (!context.createGain) return;
    try {
      const master = context.createGain();
      const sfxBus = context.createGain();
      const voiceBus = context.createGain();
      sfxBus.gain.value = 1;
      voiceBus.gain.value = 1;
      sfxBus.connect(master);
      voiceBus.connect(master);
      if (context.createDynamicsCompressor) {
        const comp = context.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 16;
        comp.ratio.value = 6;
        comp.attack.value = 0.003;
        comp.release.value = 0.12;
        master.gain.value = MASTER_GAIN_COMPRESSED;
        master.connect(comp);
        comp.connect(context.destination);
        this.compressor = comp;
      } else {
        master.gain.value = MASTER_GAIN_SAFE;
        master.connect(context.destination);
      }
      this.masterGain = master;
      this.sfxBus = sfxBus;
      this.voiceBus = voiceBus;
    } catch {
      this.masterGain = this.sfxBus = this.voiceBus = undefined;
      this.compressor = undefined;
    }
  }

  private setSfxDucking(ducked: boolean): void {
    const bus = this.sfxBus;
    const context = this.context;
    if (!bus) return;
    const target = ducked ? VOICE_DUCK_GAIN : 1;
    const param = bus.gain;
    const now = context?.currentTime;
    if (typeof now === 'number' && Number.isFinite(now)
      && typeof param.setValueAtTime === 'function'
      && typeof param.linearRampToValueAtTime === 'function') {
      param.cancelScheduledValues?.(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(target, now + (ducked ? 0.02 : 0.12));
    } else {
      param.value = target;
    }
  }

  /** 复用量化后的 StereoPannerNode（避免高频播音反复创建/销毁声像节点引发安卓杂音与 GC） */
  private panNodeFor(context: WeChatContext, pan: number, fallbackTarget: AudioNode): AudioNode {
    if (!pan || !context.createStereoPanner) return fallbackTarget;
    const clamped = Math.max(-0.65, Math.min(0.65, pan));
    const bucket = Math.round(clamped * 20) / 20;
    if (Math.abs(bucket) < 0.02) return fallbackTarget;
    let node = this.panners.get(bucket);
    if (!node) {
      node = context.createStereoPanner();
      node.pan.value = bucket;
      node.connect(fallbackTarget);
      this.panners.set(bucket, node);
    }
    return node;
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
          this.setupMasterGraph(context);
        } else {
          void Promise.resolve(context.close?.()).catch(() => {});
        }
      }
      if (this.hidden || this.interrupted) this.suspendOutput();
    } catch (error) {
      console.warn('小游戏音频初始化失败:', error);
    }
  }

  setGameplayBusy(busy: boolean): void {
    if (this.gameplayBusy === busy) return;
    this.gameplayBusy = busy;
    if (!busy && this.idleWaiters.length) {
      const waiters = this.idleWaiters.splice(0, this.idleWaiters.length);
      for (const resolve of waiters) resolve();
    }
  }

  private waitUntilIdle(): Promise<void> {
    if (!this.gameplayBusy || this.destroyed) return Promise.resolve();
    return new Promise<void>(resolve => { this.idleWaiters.push(resolve); });
  }

  async prepare(dirs: readonly string[] = [SFX_DIR, VOICE_DIR]): Promise<void> {
    this.init();
    await this.preload(this.list(dirs), false);
  }

  async prepareForBoot(): Promise<void> {
    this.init();
    const entries = this.list([SFX_DIR, VOICE_DIR]);
    const essential = entries.filter(entry => FIRST_SOUNDS.has(entry.name));
    const remaining = entries.filter(entry => !FIRST_SOUNDS.has(entry.name));
    const ready = this.preload(essential, false);
    void ready.then(() => this.preload(remaining, true)).catch(error => console.warn('后台音频准备失败:', error));
    await withTimeout(ready, BOOT_AUDIO_BUDGET_MS);
  }

  private ensureEntryLoading(entry: AudioEntry): Promise<void> {
    if (this.buffers.has(entry.name) || this.clips.has(entry.name)) return Promise.resolve();
    let load = this.pendingLoads.get(entry.name);
    if (!load) {
      load = this.loadEntry(entry).catch(error => console.warn('音效加载失败:', entry.path, error))
        .finally(() => this.pendingLoads.delete(entry.name));
      this.pendingLoads.set(entry.name, load);
    }
    return load;
  }

  private async preload(entries: readonly AudioEntry[], deferDuringGameplay: boolean): Promise<void> {
    let next = 0;
    const workers = deferDuringGameplay && this.wx ? 1 : PRELOAD_WORKERS;
    await Promise.all(Array.from({ length: workers }, async () => {
      while (!this.destroyed && next < entries.length) {
        if (deferDuringGameplay && this.gameplayBusy) {
          await this.waitUntilIdle();
          if (this.destroyed) break;
        }
        const entry = entries[next++];
        if (this.buffers.has(entry.name) || this.clips.has(entry.name)) continue;
        await this.ensureEntryLoading(entry);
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
    const vol = name === 'praise' ? 0.72 : 1;
    this.playKey(soundFile(name, arg), vol, priority, this.nextPitchRate(name), pan, channelForEffect(name));
  }

  /** 播放鼓励人声（audio/voice/<key>.mp3，独占打断上一句人声） */
  playVoice(key: string): void {
    this.playKey(`voice/${key}`, VOICE_VOL, 4, 1, 0, 'voice');
  }

  /** 按缓存键播放：优先小游戏 WebAudio 缓冲（带母带压缩、分组独占、12ms 防爆淡出与超期自愈），其次 AudioSource 兜底 */
  private playKey(key: string, volume: number, priority: number, playbackRate = 1, pan = 0, channel?: string): void {
    if (this.muted || this.destroyed || this.hidden || this.interrupted || this.suspending || this.resuming || (this.wx && !this.unlocked)) return;
    const buffer = this.buffers.get(key);
    const context = this.context;
    const clip = this.clips.get(key);
    const native = buffer && context && String(context.state) === 'running';
    if (!native && !clip) {
      // 对局暂停后台批量解码期间，若某音效尚未就绪则按需单条解码供后续使用
      const entry = this.catalog.get(key);
      if (entry && this.gameplayBusy) void this.ensureEntryLoading(entry);
      return;
    }
    const exclusiveVoice = priority === 4;
    if (exclusiveVoice && this.activeVoice) this.finish(this.activeVoice, true, false);
    const now = Date.now();
    for (const voice of this.playing) {
      if (voice.freeAt !== undefined && voice.freeAt <= now) this.finish(voice, true, true);
    }
    // 同分组（节拍 / 旋律 / 同款撞击）独占替换：新音柔和淡出旧尾音，杜绝相位叠加与旋律撞车
    if (channel && !exclusiveVoice) {
      for (const active of [...this.playing]) {
        if (active.channel === channel) this.finish(active, true, false);
      }
    }
    let slot = native ? undefined : this.fallback.find(s => ![...this.playing].some(v => v.slot === s));
    if (this.playing.size >= MAX_VOICES || (!native && !slot)) {
      const victim = [...this.playing].reduce<Playing | undefined>((best, v) => {
        if (v.priority > priority || (!native && !slot && (!v.slot || v.priority === priority))) return best;
        return !best || v.priority < best.priority ? v : best;
      }, undefined);
      if (!victim) return;
      slot ??= victim.slot;
      this.finish(victim, true, false);
    }
    if (native) {
      const source = context.createBufferSource();
      const baseBus = (exclusiveVoice ? this.voiceBus : this.sfxBus) ?? this.masterGain ?? context.destination;
      const dest = exclusiveVoice ? baseBus : this.panNodeFor(context, pan, baseBus);
      const voiceGain = context.createGain ? context.createGain() : undefined;
      if (voiceGain) voiceGain.gain.value = volume;
      const owned: AudioNode[] = voiceGain ? [source, voiceGain] : [source];
      const disconnectOwned = () => {
        for (const node of owned) {
          try { node.disconnect(); } catch { /* 节点已断开 */ }
        }
      };
      const durationSec = typeof buffer.duration === 'number' && Number.isFinite(buffer.duration) && buffer.duration > 0
        ? buffer.duration : undefined;
      const freeAt = durationSec !== undefined
        ? now + Math.ceil((durationSec / Math.max(0.5, playbackRate)) * 1000) + 120
        : undefined;
      const voice: Playing = {
        priority,
        channel,
        freeAt,
        stop: (immediate = false) => {
          source.onended = null;
          const t = context.currentTime;
          if (!immediate && voiceGain && typeof t === 'number' && Number.isFinite(t)
            && typeof voiceGain.gain?.linearRampToValueAtTime === 'function') {
            try {
              voiceGain.gain.cancelScheduledValues?.(t);
              voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), t);
              voiceGain.gain.linearRampToValueAtTime(0.0001, t + STOP_FADE_SEC);
              source.stop(t + STOP_FADE_SEC + 0.003);
              const timer = setTimeout(() => {
                this.fadeTimers.delete(timer);
                disconnectOwned();
              }, Math.ceil((STOP_FADE_SEC + 0.025) * 1000));
              this.fadeTimers.add(timer);
              return;
            } catch { /* 回退立即停止 */ }
          }
          try { source.stop(); } finally { disconnectOwned(); }
        },
      };
      try {
        source.buffer = buffer;
        const rate = source.playbackRate;
        if (playbackRate !== 1 && typeof rate?.value === 'number') rate.value = playbackRate;
        if (voiceGain) {
          source.connect(voiceGain);
          voiceGain.connect(dest);
        } else {
          source.connect(dest);
        }
        source.onended = () => {
          this.finish(voice, false);
          disconnectOwned();
        };
        this.track(voice, exclusiveVoice);
        source.start(0);
      } catch (error) {
        this.finish(voice, true, true);
        console.warn('小游戏音效播放失败:', error);
      }
    } else if (slot && clip) {
      const source = slot;
      const duration = [clip.getDuration?.(), clip.duration].find(
        seconds => typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0,
      ) ?? 0.2;
      const voice: Playing = {
        priority, channel, slot: source, freeAt: now + 1000 * duration,
        stop: () => { if (source.isValid) source.stop(); },
      };
      try {
        source.clip = clip;
        source.volume = exclusiveVoice ? volume : Math.min(1, volume * FALLBACK_SFX_VOL);
        this.track(voice, exclusiveVoice);
        source.play();
      } catch (error) {
        this.finish(voice, true, true);
        console.warn('音效降级播放失败:', error);
      }
    }
  }

  private track(voice: Playing, exclusive: boolean): void {
    this.playing.add(voice);
    if (exclusive) {
      this.activeVoice = voice;
      this.setSfxDucking(true);
    }
  }

  private finish(voice: Playing, stop: boolean, immediate = false): void {
    const wasVoice = this.activeVoice === voice;
    if (wasVoice) {
      this.activeVoice = undefined;
      this.setSfxDucking(false);
    }
    this.playing.delete(voice);
    try { if (stop) voice.stop(immediate); } catch { /* 播放源已结束 */ }
  }

  stop(immediate = true): void {
    for (const voice of [...this.playing]) this.finish(voice, true, immediate);
  }

  destroy(): void {
    this.destroyed = true;
    this.generation++;
    this.setGameplayBusy(false);
    this.stop(true);
    for (const timer of this.fadeTimers) clearTimeout(timer);
    this.fadeTimers.clear();
    for (const panner of this.panners.values()) {
      try { panner.disconnect(); } catch { /* 忽略 */ }
    }
    this.panners.clear();
    for (const node of [this.sfxBus, this.voiceBus, this.masterGain, this.compressor]) {
      try { node?.disconnect(); } catch { /* 忽略 */ }
    }
    this.sfxBus = this.voiceBus = this.masterGain = this.compressor = undefined;
    this.wx?.offAudioInterruptionBegin?.(this.onInterruptionBegin);
    this.wx?.offAudioInterruptionEnd?.(this.onInterruptionEnd);
    void Promise.resolve(this.context?.close?.()).catch(() => {});
    this.buffers.clear();
    this.catalog.clear();
    for (const source of this.fallback) if (source.isValid) source.destroy();
    this.fallback.length = 0;
    for (const clip of this.clips.values()) clip.decRef?.();
    this.clips.clear();
  }
}
