import { assetManager, AudioClip, AudioSource } from 'cc';
import type { AssetManager, Node } from 'cc';
import { soundFile } from './audio-catalog';
import { effectLevel, grabPitch, VOICE_DUCK_GAIN } from './audio';
import type { ClipPlayback, SoundName } from './audio';
import type { MusicMix } from './music-mix';

export const SFX_DIR = 'audio/sfx';
const HITS_DIR = 'audio/hits';
const TRACKS = ['pond', 'melody', 'rhythm'] as const;
/** 鼓励人声目录：文件名即人声 key（见 theme.ts 的 voice），缓存键加 voice/ 前缀，避免和同名音效（如 shiny）撞名 */
export const VOICE_DIR = 'audio/voice';
/** 给叠加的双钩、消除与配乐留出余量，人声居中并优先于伴奏。 */
const VOICE_VOL = .72;
const MASTER_GAIN_COMPRESSED = .62;
const MASTER_GAIN_SAFE = .54;
const HIGHLIGHT_GAIN = .09;
/** 抢占/打断/切人声时的微淡出时长（秒），消除波形阶跃产生的咔哒爆音 */
const STOP_FADE_SEC = 0.012;
const MAX_VOICES = 6;
const FALLBACK_VOICES = 3;
const FALLBACK_SFX_VOL = .6;
const PRELOAD_WORKERS = 2;
const LOAD_TIMEOUT_MS = 2500;
const BOOT_AUDIO_BUDGET_MS = 500;
const FIRST_SOUNDS = new Set([
  'tap', 'drop', 'splash', 'clamp', 'grab', 'miss', 'deposit', 'gardenNo',
  'pairHint-0', 'eliminate-1', 'eliminate-2', 'praise-1', 'reel-1',
  'progressHit-0', 'progressHit-1', 'progressHit-2', 'explode', 'feverOn',
  'coin', 'heart-0', 'tick-1', 'tick-2', 'tick-3', 'starPop-0', 'starPop-1', 'starPop-2',
  'crisis', 'clear', 'win', 'fail', 'voice/nice', 'voice/nicestart', 'voice/welldone',
]);
const PRIMARY_SFX = new Set<SoundName>([
  'drop', 'clamp', 'grab', 'miss', 'deposit', 'slip', 'eliminate', 'pairHint', 'explode',
  'rescue', 'power', 'shuffle', 'wand', 'hammer', 'stash', 'unstash', 'twinPair',
  'praise', 'praiseShiny', 'praiseClutch', 'praisePhew', 'bonusTick', 'star', 'firefly', 'coin', 'rankUp',
]);
const CRITICAL_SFX = new Set<SoundName>([
  'crisis', 'tick', 'clear', 'win', 'fail', 'starPop', 'beltWarn', 'vortexWarn', 'feverOn', 'heart',
]);
/** 夸奖盖章组：同组新印章平滑顶替旧印章，绝不打断消除和弦 / 狂热 / 过关旋律 */
const PRAISE_CHANNEL_SFX = new Set<SoundName>(['praise', 'praiseShiny', 'praiseClutch', 'praisePhew']);
/** 同款互斥音效：同名最多同时播 1 轨，平滑淡出旧尾音（不跨音色互切，避免 reel 切碎心跳或 praise 腰斩消除） */
const SAME_NAME_EXCLUSIVE_SFX = new Set<SoundName>([
  'reel', 'heart', 'feverBeat', 'bonusTick', 'eliminate', 'feverOn', 'clear',
  'progressHit', 'splash', 'explode', 'deposit', 'grab', 'clamp',
  'iceBreak', 'iceClink', 'iceKick', 'lotusFlip', 'coin', 'pairHint', 'twinPair', 'rescue',
]);
/** 允许播速微扰的高频非定音高音效（排除五声音阶消除、倒计时升调、夸奖与人声） */
export const PITCH_VARIED_SFX: ReadonlySet<SoundName> = new Set<SoundName>([
  'tap', 'splash', 'clamp', 'reel',
  'iceClink', 'iceBreak', 'iceKick', 'lotusFlip', 'boing', 'gardenNo', 'honey',
]);
/** 播速微扰幅度（±3.5%，去机械重复感且不改变音色辨识度） */
export const PITCH_JITTER = 0.035;
/** 微信上下文 resume/suspend 超时上限（毫秒），防止 iOS 非手势恢复 Promise 永久挂起锁死音频 */
const CONTEXT_OP_TIMEOUT_MS = 1500;
/** 对局/非对局按需提权解码最大并发数，避免突发多路并发解码拖垮帧率 */
const MAX_ONDEMAND_DECODES = 2;

function channelForEffect(name: SoundName): string | undefined {
  if (PRAISE_CHANNEL_SFX.has(name)) return 'praise';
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

interface MusicLayer {
  level: number;
  start(when: number): void;
  volume(level: number): void;
  stop(): void;
}

interface AudioEntry { uuid: string; path: string; name: string }
interface Playing {
  priority: number;
  channel?: string;
  stop(immediate?: boolean): void;
  setLevel?(level: number): void;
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
  private readonly fadingCleanups = new Set<() => void>();
  private duckTimer?: ReturnType<typeof setTimeout>;
  private onDemandActive = 0;
  private activeVoice?: Playing;
  private readonly fallback: AudioSource[] = [];
  private readonly music: MusicLayer[] = [];
  private musicState: 'idle' | 'loading' | 'buffers' | 'clips' | 'unavailable' = 'idle';
  private musicDuckLeft = 0;
  private highlightLeft = 0;
  private musicVolume = 1;
  private effectsVolume = 1;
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
      .filter(entry => entry.path.startsWith(dir + '/'))
      .map(({ uuid, path }) => ({ uuid, path, name: path.slice((dir === SFX_DIR ? SFX_DIR : 'audio').length + 1) })));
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
      this.updateMasterGain();
    } catch {
      this.masterGain = this.sfxBus = this.voiceBus = undefined;
      this.compressor = undefined;
    }
  }

  private masterNominalGain(): number {
    return this.compressor ? MASTER_GAIN_COMPRESSED : MASTER_GAIN_SAFE;
  }

  private updateMasterGain(): void {
    if (!this.masterGain) return;
    this.masterGain.gain.value = this.muted ? 0 : this.masterNominalGain();
  }

  private clearDuckTimer(): void {
    if (this.duckTimer !== undefined) {
      clearTimeout(this.duckTimer);
      this.duckTimer = undefined;
    }
  }

  private setSfxDucking(ducked: boolean): void {
    // 降级播放器没有共享增益节点，已在响的音效也要随人声压低、恢复。
    for (const track of this.playing) {
      if (track.slot && track.channel !== 'voice' && track.channel !== 'awakening') track.setLevel?.(this.effectsVolume);
    }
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
        if (context.createGain && (state === 'running' || ((state === 'suspended' || state === 'interrupted') && context.resume))) {
          this.setupMasterGraph(context);
          if (this.masterGain) this.context = context;
        }
        // 没有可用的增益节点时走 AudioSource，不能让原始录音满音量直通扬声器。
        if (!this.context) {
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
    const entries = this.list(dirs.length ? [HITS_DIR, ...dirs] : dirs);
    if (dirs.includes(VOICE_DIR) && !dirs.includes(SFX_DIR)) {
      const score = this.list([SFX_DIR]).find(entry => entry.name === 'awakening');
      if (score) entries.push(score);
    }
    await this.preload(entries, false);
  }

  async prepareForBoot(): Promise<void> {
    this.init();
    const effects = this.list([SFX_DIR]);
    const voices = this.list([VOICE_DIR]);
    const essential = [...this.list([HITS_DIR]), ...voices.filter(entry => FIRST_SOUNDS.has(entry.name)),
      ...effects.filter(entry => FIRST_SOUNDS.has(entry.name))];
    const ready = this.preload(essential, false);
    // 英文短句紧跟首批，不增加首屏等待，也不因玩家直接进关而暂停到局末。
    void ready.then(async () => {
      await this.preload(voices.filter(entry => !FIRST_SOUNDS.has(entry.name)), false);
      await this.preload(effects.filter(entry => !FIRST_SOUNDS.has(entry.name)), true);
    }).catch(error => console.warn('后台音频准备失败:', error));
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
          if (this.destroyed || next >= entries.length) break;
        }
        const entry = entries[next++];
        if (!entry || this.buffers.has(entry.name) || this.clips.has(entry.name)) continue;
        await this.ensureEntryLoading(entry);
      }
    }));
  }

  private requestOnDemand(entry: AudioEntry): void {
    if (this.pendingLoads.has(entry.name) || this.onDemandActive >= MAX_ONDEMAND_DECODES) return;
    this.onDemandActive++;
    void this.ensureEntryLoading(entry).finally(() => {
      this.onDemandActive = Math.max(0, this.onDemandActive - 1);
    });
  }

  private async loadEntry({ uuid, path, name }: AudioEntry): Promise<void> {
    const { context, fs } = this;
    if (context && (fs || name.startsWith('bgm/'))) {
      try {
        const filePath = assetManager.utils.getUrlWithUuid(uuid, { isNative: true, nativeExt: '.mp3' });
        const read = fs ? new Promise<ArrayBuffer>((resolve, reject) => {
          fs.readFile({ filePath, success: ({ data }) => resolve(data), fail: reject });
        }) : fetch(filePath).then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.arrayBuffer();
        });
        const data = await withTimeout(read, LOAD_TIMEOUT_MS);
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
    await this.loadClip(path, name);
  }

  private async loadClip(path: string, name: string): Promise<void> {
    const clip = await withTimeout(new Promise<AudioClip>((resolve, reject) => {
      this.bundle.load(path, AudioClip, (error, asset) => error ? reject(error) : resolve(asset));
    }), LOAD_TIMEOUT_MS);
    if (this.destroyed || !this.node.isValid) return;
    if (!clip) throw new Error('加载超时');
    while (!name.startsWith('bgm/') && this.fallback.length < FALLBACK_VOICES) {
      const source = this.node.addComponent(AudioSource);
      source.playOnAwake = false;
      this.fallback.push(source);
    }
    clip.addRef?.();
    this.clips.set(name, clip);
  }

  async resume(userGesture = true): Promise<void> {
    if (userGesture) {
      this.unlocked = true;
      // 玩家显式点击交互时解除可能漏发 onAudioInterruptionEnd 导致的永久中断死锁
      this.interrupted = false;
    }
    if (this.destroyed || this.hidden || this.interrupted || !this.unlocked) return;
    // Web 在用户手势内解锁分轨共用的时钟。没有 WebAudio 时整组回退到 Cocos。
    if (!this.wx && !this.context && userGesture && this.musicVolume && !this.muted && typeof AudioContext !== 'undefined') {
      try {
        const ctx = new AudioContext();
        this.setupMasterGraph(ctx);
        if (this.masterGain) this.context = ctx;
        else void ctx.close().catch(() => {});
      } catch { /* AudioSource 仍可用 */ }
    }
    const context = this.context;
    if (!context?.resume || (!this.suspending && String(context.state) === 'running')) return;
    if (this.resuming) return this.resuming;
    const generation = this.generation;
    const pending = (async () => {
      if (this.suspending) await withTimeout(this.suspending, CONTEXT_OP_TIMEOUT_MS);
      if (this.destroyed || generation !== this.generation || String(context.state) === 'running') return;
      const res = context.resume?.();
      if (res && typeof (res as Promise<void>).then === 'function') {
        await withTimeout(res as Promise<void>, CONTEXT_OP_TIMEOUT_MS);
      }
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
    // 部分微信机型来电/切后台返回时不补发 onAudioInterruptionEnd，切回前台时自愈中断标志
    this.interrupted = false;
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
    this.stop(true);
    const resume = this.resuming;
    this.resuming = undefined;
    const context = this.context;
    if (!context?.suspend || this.suspending) return;
    const pending = (async () => {
      if (resume) await withTimeout(resume, CONTEXT_OP_TIMEOUT_MS);
      if (!this.destroyed && String(context.state) === 'running') {
        const res = context.suspend?.();
        if (res && typeof (res as Promise<void>).then === 'function') {
          await withTimeout(res as Promise<void>, CONTEXT_OP_TIMEOUT_MS);
        }
      }
    })().catch(error => console.warn('小游戏音频挂起失败:', error));
    this.suspending = pending;
    void pending.finally(() => {
      if (this.suspending === pending) this.suspending = undefined;
    });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.updateMasterGain();
    if (muted) this.stop(true);
  }

  setEffectsVolume(volume: number): void {
    this.effectsVolume = volume;
    for (const v of this.playing) {
      if (v.channel === 'awakening') continue;
      if (volume === 0) this.finish(v, true, true);
      else v.setLevel?.(volume);
    }
  }

  setMusicVolume(volume: number): void {
    this.musicVolume = volume;
    if (volume === 0) {
      this.stopMusic();
      this.stopAwakening();
    } else {
      for (const v of this.playing) if (v.channel === 'awakening') v.setLevel?.(volume);
    }
  }

  /** 首触后逐轨解码。不同后端的时钟会漂移，单轨解码失败时整组回退。 */
  private async loadMusic(): Promise<void> {
    this.musicState = 'loading';
    try {
      this.list(['audio/bgm']);
      for (const track of TRACKS) {
        const key = 'bgm/' + track;
        const entry = this.catalog.get(key);
        if (entry) await this.ensureEntryLoading(entry);
        if (this.destroyed) return;
        if (!this.buffers.has(key) && !this.clips.has(key)) throw new Error(`缺少分轨 ${track}`);
      }
      if (TRACKS.every(name => this.buffers.has('bgm/' + name))) {
        this.musicState = 'buffers';
        return;
      }
      for (const track of TRACKS) {
        const key = 'bgm/' + track;
        this.buffers.delete(key);
        if (!this.clips.has(key)) await this.loadClip(this.catalog.get(key)!.path, key);
        if (this.destroyed) return;
      }
      this.musicState = 'clips';
    } catch (error) {
      this.musicState = 'unavailable';
      console.warn('背景音乐准备失败:', error);
    }
  }

  private startMusic(): void {
    const ctx = this.context;
    if (this.musicState === 'buffers' && ctx?.state !== 'running') return;
    try {
      for (const track of TRACKS) {
        const key = 'bgm/' + track;
        if (this.musicState === 'buffers' && ctx?.createGain) {
          const source = ctx.createBufferSource();
          const gain = ctx.createGain();
          source.buffer = this.buffers.get(key)!;
          source.loop = true;
          gain.gain.value = 0;
          source.connect(gain);
          gain.connect(this.masterGain!);
          this.music.push({
            level: 0, start: when => source.start(when),
            volume: level => {
              const now = ctx.currentTime;
              if (typeof now === 'number' && gain.gain.setTargetAtTime) gain.gain.setTargetAtTime(level, now, .006);
              else gain.gain.value = level;
            },
            stop: () => { try { source.stop(); } finally { source.disconnect(); gain.disconnect(); } },
          });
        } else {
          const source = this.node.addComponent(AudioSource);
          source.playOnAwake = false;
          source.loop = true;
          source.volume = 0;
          source.clip = this.clips.get(key)!;
          this.music.push({
            level: 0, start: () => source.play(),
            volume: level => { source.volume = level * MASTER_GAIN_COMPRESSED; },
            stop: () => { if (source.isValid) { source.stop(); source.destroy(); } },
          });
        }
      }
      // 全部接好后再取一次时间；AudioSource 无定时接口，在同一帧连续 play。
      const when = (ctx?.currentTime ?? 0) + .04;
      for (const layer of this.music) layer.start(when);
    } catch (error) {
      this.stopMusic();
      this.musicState = 'unavailable';
      console.warn('背景音乐播放失败:', error);
    }
  }

  private stopMusic(): void {
    this.musicDuckLeft = 0;
    this.highlightLeft = 0;
    for (const layer of this.music) {
      try { layer.stop(); } catch { /* 设备中断时音源可能已失效 */ }
    }
    this.music.length = 0;
  }

  updateMusic(mix: MusicMix, dt: number): void {
    if (!this.unlocked || !this.musicVolume || !this.isPlayable() || !this.node.isValid) return;
    if (!this.music.length) {
      if (!mix[0]) return;
      if (this.musicState === 'idle') void this.loadMusic();
      if (this.musicState !== 'buffers' && this.musicState !== 'clips') return;
      this.startMusic();
    }
    // 关键音常与播报同帧，取最深的让位，不让人声或下一次夹取提前推回音乐。
    const highlight = this.highlightLeft > 0;
    let level = this.musicVolume * (highlight ? HIGHLIGHT_GAIN : this.activeVoice ? .35 : this.musicDuckLeft > 0 ? .6 : 1);
    this.highlightLeft = Math.max(0, this.highlightLeft - dt);
    this.musicDuckLeft = Math.max(0, this.musicDuckLeft - dt);
    for (const voice of this.playing) if (voice.channel === 'awakening') level = 0;
    for (let i = 0; i < this.music.length; i++) {
      const layer = this.music[i];
      const target = mix[i] * level;
      if (layer.level === target) continue;
      const tau = target < layer.level ? (highlight ? .009 : .044) : .23;
      const next = target + (layer.level - target) * Math.exp(-dt / tau);
      layer.level = Math.abs(next - target) < .001 ? target : next;
      layer.volume(layer.level);
    }
    if (!mix[0] && this.music.every(layer => !layer.level)) this.stopMusic();
  }

  updatePlayback(): void {
    for (const voice of this.playing) {
      if (voice.channel !== 'awakening') continue;
      if (voice.freeAt !== undefined && Date.now() >= voice.freeAt) this.finish(voice, true, true);
    }
  }

  /** 长配乐独占自己的通道，跳过时不截断其他音效。 */
  playAwakening(): boolean {
    if (!this.musicVolume || !this.isPlayable() || (!this.clips.has('awakening') && !this.buffers.has('awakening'))) return false;
    this.playKey('awakening', .8, 3, 1, 0, 'awakening');
    return [...this.playing].some(v => v.channel === 'awakening');
  }

  stopAwakening(): void {
    for (const voice of [...this.playing]) {
      if (voice.channel === 'awakening') this.finish(voice, true, true);
    }
  }

  /** 当前是否处于可即时发声状态（避免未解锁或挂起态提前写入 Sfx 冷却） */
  isPlayable(): boolean {
    return !(this.muted || this.destroyed || this.hidden || this.interrupted || this.suspending || this.resuming || (this.wx && !this.unlocked));
  }

  /** 连抓步进和精准闭爪使用固定音程，避免随机播速抵消升调。 */
  private nextPitchRate(name: SoundName, arg: number): number {
    if (name === 'grab') return grabPitch(arg);
    if (name === 'clamp' && arg) return 2 ** (4 / 12);
    if (!PITCH_VARIED_SFX.has(name)) return 1;
    this.lastPitchSign = -this.lastPitchSign;
    const mag = (0.35 + Math.random() * 0.65) * PITCH_JITTER;
    return 1 + this.lastPitchSign * mag;
  }

  /** 成就音在微信和 Web 使用同一套录音。缺片时仍走原先的合成或音阶兜底。 */
  playAccent(name: SoundName, arg: number, pan = 0): boolean {
    if (!this.effectsVolume || !this.isPlayable()) return false;
    // 微信 playEffect 和 Web 合成都先经过这里；即使没有重音录音，后续合成音也要让位。
    if (this.music.length) {
      if (name === 'eliminate' || name === 'clear' || name === 'feverOn') {
        this.highlightLeft = Math.max(this.highlightLeft, name === 'feverOn' ? .76 : .46);
        // 表现层可能在本帧 updateMusic 之后才触发。立即送到 6 ms 平滑节点，
        // 不等下一帧，也不拉高已经静音 / 渐隐的轨道。
        const ceiling = this.musicVolume * HIGHLIGHT_GAIN;
        for (const layer of this.music) {
          if (layer.level <= ceiling) continue;
          layer.level = ceiling;
          layer.volume(ceiling);
        }
      } else if (name === 'praisePhew') this.musicDuckLeft = .46;
      else if (name === 'clamp' || name === 'grab' || name === 'deposit') this.musicDuckLeft = Math.max(this.musicDuckLeft, .16);
    }
    const key = name === 'clamp' ? (arg ? 'hits/precise' : 'hits/pinch')
      : name === 'grab' && arg >= 1 && arg <= 7 ? 'hits/lift-' + arg
      : name === 'deposit' ? 'hits/land' : name === 'win' ? 'hits/victory' : '';
    if (!key || (!this.buffers.has(key) && !this.clips.has(key))) return false;
    this.playKey(key, effectLevel(name, arg), name === 'win' ? 3 : 2, 1, pan, channelForEffect(name));
    return true;
  }

  playEffect(name: SoundName, arg: number, pan = 0): void {
    if (!this.effectsVolume || this.playAccent(name, arg, pan)) return;
    const priority = CRITICAL_SFX.has(name) ? 3 : PRIMARY_SFX.has(name) ? 2 : 1;
    const vol = effectLevel(name, arg) * (PRAISE_CHANNEL_SFX.has(name) && name !== 'praise' ? 0.72 : 1);
    let key = soundFile(name, arg);
    // 降级播放器不能变调，借用已缓存的短铃声，每次仍只占一轨。
    if (!this.buffers.has(key) && this.clips.has(key) && ((name === 'clamp' && arg) || (name === 'grab' && arg >= 2))) {
      const bell = soundFile('progressHit', name === 'clamp' ? 1 : Math.min(5, arg) - 2);
      if (this.clips.has(bell)) key = bell;
    }
    this.playKey(key, vol, priority, this.nextPitchRate(name, arg), pan, channelForEffect(name));
  }

  get speaking(): boolean { return !!this.activeVoice; }

  /** 只有新人声真正起播才消耗冷却，缺片或未解锁时由印章短音兜底。 */
  playVoice(key: string): boolean {
    if (!this.effectsVolume) return false;
    const previous = this.activeVoice;
    this.playKey(`voice/${key}`, VOICE_VOL, 4, 1, 0, 'voice');
    return !!this.activeVoice && previous !== this.activeVoice;
  }

  /** 按缓存键播放：优先小游戏 WebAudio 缓冲（带母带压缩、分组独占、12ms 防爆淡出与超期自愈），其次 AudioSource 兜底 */
  private playKey(key: string, volume: number, priority: number, playbackRate = 1, pan = 0, channel?: string): void {
    if (!this.isPlayable()) return;
    const level = channel === 'awakening' ? this.musicVolume : this.effectsVolume;
    const buffer = this.buffers.get(key);
    const context = this.context;
    const clip = this.clips.get(key);
    if (buffer && context && String(context.state) !== 'running') {
      // iOS 微信静默进入 interrupted/suspended 时自动触发非阻塞恢复
      void this.resume(false);
    }
    const native = buffer && context && String(context.state) === 'running';
    if (!native && !clip) {
      // 无论对局还是结算/乐园，命中未解码条目时均按需提权单条解码（受并发上限保护）
      const entry = this.catalog.get(key);
      if (entry) this.requestOnDemand(entry);
      return;
    }
    const exclusiveVoice = priority === 4;
    if (exclusiveVoice && this.activeVoice) this.finish(this.activeVoice, true, false);
    const now = Date.now();
    for (const voice of this.playing) {
      if (voice.freeAt !== undefined && voice.freeAt <= now) this.finish(voice, true, true);
    }
    // 同分组（夸奖组 / 同名高频音）独占替换且尊重优先级：低优先级不抢杀高优先级
    if (channel && !exclusiveVoice) {
      for (const active of [...this.playing]) {
        if (active.channel === channel && active.priority <= priority) this.finish(active, true, false);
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
      let source: AudioBufferSourceNode;
      let dest: AudioNode;
      let voiceGain: GainNode | undefined;
      try {
        source = context.createBufferSource();
        const baseBus = (exclusiveVoice ? this.voiceBus : this.sfxBus) ?? this.masterGain ?? context.destination;
        dest = exclusiveVoice ? baseBus : this.panNodeFor(context, pan, baseBus);
        voiceGain = context.createGain ? context.createGain() : undefined;
        if (voiceGain) voiceGain.gain.value = volume * level;
      } catch (error) {
        console.warn('小游戏音频节点创建失败:', error);
        return;
      }
      const owned: AudioNode[] = voiceGain ? [source, voiceGain] : [source];
      let disconnected = false;
      const disconnectOwned = () => {
        if (disconnected) return;
        disconnected = true;
        for (const node of owned) {
          try { node.disconnect(); } catch { /* 节点已断开 */ }
        }
      };
      const durationSec = typeof buffer.duration === 'number' && Number.isFinite(buffer.duration) && buffer.duration > 0
        ? buffer.duration : (exclusiveVoice ? 2.5 : undefined);
      const freeAt = durationSec !== undefined
        ? now + Math.ceil((durationSec / Math.max(0.5, playbackRate)) * 1000) + 120
        : undefined;
      const voice: Playing = {
        priority,
        channel,
        freeAt,
        setLevel: v => { if (voiceGain) voiceGain.gain.value = volume * v; },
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
              const hardStop = () => {
                this.fadingCleanups.delete(hardStop);
                try { source.stop(); } catch { /* 已停 */ }
                disconnectOwned();
              };
              const timer = setTimeout(() => {
                this.fadeTimers.delete(timer);
                this.fadingCleanups.delete(hardStop);
                disconnectOwned();
              }, Math.ceil((STOP_FADE_SEC + 0.025) * 1000));
              this.fadeTimers.add(timer);
              this.fadingCleanups.add(hardStop);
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
      const legacyDuration = 'duration' in clip && typeof clip.duration === 'number' ? clip.duration : undefined;
      const duration = [clip.getDuration?.(), legacyDuration].find(
        seconds => typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0,
      ) ?? (exclusiveVoice ? 1.2 : 0.25);
      const base = exclusiveVoice ? volume : volume * FALLBACK_SFX_VOL;
      const setLevel = (v: number) => {
        const duck = !exclusiveVoice && channel !== 'awakening' && this.activeVoice;
        source.volume = base * v * (duck ? VOICE_DUCK_GAIN : 1);
      };
      const voice: Playing = {
        priority, channel, slot: source, freeAt: now + 1000 * duration,
        setLevel,
        stop: () => { if (source.isValid) source.stop(); },
      };
      try {
        source.clip = clip;
        setLevel(level);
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
      this.clearDuckTimer();
      // 若微信端漏发 onended，按估算时长兜底恢复音效。
      const delayMs = voice.freeAt !== undefined ? Math.max(200, voice.freeAt - Date.now() + 80) : 2800;
      this.duckTimer = setTimeout(() => {
        this.duckTimer = undefined;
        if (this.activeVoice === voice) this.finish(voice, false, true);
      }, delayMs);
    }
  }

  private finish(voice: Playing, stop: boolean, immediate = false): void {
    const wasVoice = this.activeVoice === voice;
    if (wasVoice) {
      this.activeVoice = undefined;
      this.clearDuckTimer();
      this.setSfxDucking(false);
    }
    this.playing.delete(voice);
    try { if (stop) voice.stop(immediate); } catch { /* 播放源已结束 */ }
  }

  stop(immediate = true): void {
    this.stopMusic();
    for (const voice of [...this.playing]) this.finish(voice, true, immediate);
    if (immediate && this.fadingCleanups.size) {
      for (const cleanup of [...this.fadingCleanups]) cleanup();
      this.fadingCleanups.clear();
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.generation++;
    this.setGameplayBusy(false);
    this.clearDuckTimer();
    this.stop(true);
    for (const timer of this.fadeTimers) clearTimeout(timer);
    this.fadeTimers.clear();
    this.fadingCleanups.clear();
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
