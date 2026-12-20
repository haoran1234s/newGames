import { assetManager, AudioClip, AudioSource } from 'cc';
import type { AssetManager, Node } from 'cc';
import { soundFile } from './audio-catalog';
import { effectLevel, grabPitch, isReward } from './audio';
import type { ClipPlayback, SoundName } from './audio';

export const SFX_DIR = 'audio/sfx';
const HITS_DIR = 'audio/hits';
/** 鼓励人声目录：文件名即人声 key（见 theme.ts 的 voice），缓存键加 voice/ 前缀，避免和同名音效（如 shiny）撞名 */
export const VOICE_DIR = 'audio/voice';
/** 人声居中，留出叠音余量。 */
const VOICE_VOL = .72;
const MASTER_GAIN_COMPRESSED = .62;
const MASTER_GAIN_SAFE = .54;
const MAX_VOICES = 6;
const REWARD_PRIORITY = 4;
const WIN_PRIORITY = REWARD_PRIORITY + 1;
const FALLBACK_SFX_VOL = .6;
const PRELOAD_WORKERS = 2;
const LOAD_TIMEOUT_MS = 2500;
const BOOT_AUDIO_BUDGET_MS = 500;
const FIRST_SOUNDS = new Set([
  'tap', 'drop', 'splash', 'clamp', 'grab', 'miss', 'deposit', 'gardenNo',
  'pairHint-0', 'eliminate-1', 'eliminate-2', 'praise-1', 'reel-1',
  'progressHit-0', 'progressHit-1', 'progressHit-2', 'explode', 'feverOn',
  'coin', 'piggy', 'star', 'rankUp', 'shiny', 'heart-0', 'tick-1', 'tick-2', 'tick-3', 'starPop-0', 'starPop-1', 'starPop-2',
  'crisis', 'clear', 'win', 'fail', 'voice/nice', 'voice/nicestart', 'voice/welldone',
  'winDoll', 'winConfetti', 'winCash', 'piggy-1', 'winCoin-0', 'winCoin-1', 'winCoin-2', 'winCoin-3',
  'winBadge-0', 'winBadge-1', 'winBadge-2',
]);
const PRIMARY_SFX = new Set<SoundName>([
  'drop', 'clamp', 'grab', 'miss', 'deposit', 'slip', 'pairHint', 'explode',
  'power', 'shuffle', 'wand', 'hammer', 'stash', 'unstash', 'bonusTick', 'firefly',
]);
const CRITICAL_SFX = new Set<SoundName>([
  'crisis', 'tick', 'fail', 'beltWarn', 'vortexWarn', 'heart',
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

function priorityOf(name: SoundName, arg: number): number {
  if (name === 'win') return WIN_PRIORITY;
  return isReward(name, arg) ? REWARD_PRIORITY : CRITICAL_SFX.has(name) ? 3 : PRIMARY_SFX.has(name) ? 2 : 1;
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
  freeAt: number;
  slot?: AudioSource;
  stop(): void;
  setLevel(level: number): void;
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
  private readonly panners = new Map<number, StereoPannerNode>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly clips = new Map<string, AudioClip>();
  private readonly pendingLoads = new Map<string, Promise<void>>();
  private readonly playing = new Set<Playing>();
  private activeVoice?: Playing;
  private pendingWin?: Promise<void>;
  private readonly fallback: AudioSource[] = [];
  private readonly idleSlots: AudioSource[] = [];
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
    return dirs.flatMap(dir => this.bundle.getDirWithPath(dir, AudioClip)
      .filter(entry => entry.path.startsWith(dir + '/'))
      .map(({ uuid, path }) => ({ uuid, path, name: path.slice((dir === SFX_DIR ? SFX_DIR : 'audio').length + 1) }))
      // 兼容仍缓存旧版资源目录的设备。
      .filter(entry => entry.name !== 'awakening' && !entry.name.startsWith('feverBeat-')));
  }

  /** 构建微信端母带管线：单音增益 → masterGain → DynamicsCompressor → destination */
  private setupMasterGraph(context: WeChatContext): void {
    if (!context.createGain) return;
    try {
      const master = context.createGain();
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
      this.updateMasterGain();
    } catch {
      this.masterGain = undefined;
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
    const requested = dirs.filter(dir => dir === VOICE_DIR || dir === SFX_DIR);
    const entries = this.list(requested.length ? [HITS_DIR, ...requested] : []);
    await this.preload(entries, false);
  }

  async prepareForBoot(): Promise<void> {
    this.init();
    const effects = this.list([SFX_DIR]);
    const voices = this.list([VOICE_DIR]);
    const essential = [...this.list([HITS_DIR]), ...voices.filter(entry => FIRST_SOUNDS.has(entry.name)),
      ...effects.filter(entry => FIRST_SOUNDS.has(entry.name))];
    const ready = this.preload(essential, false);
    // 首屏只等核心音。其余局内变体单路分批解码，即使直接开局也不等到局末。
    void ready.then(async () => {
      const rest = effects.filter(entry => !FIRST_SOUNDS.has(entry.name));
      const garden = (e: AudioEntry) => /^(garden|poke-|sticker|rankUp)/.test(e.name);
      await this.preload([...voices.filter(entry => !FIRST_SOUNDS.has(entry.name)),
        ...rest.filter(e => !garden(e))], false, true);
      await this.preload(rest.filter(garden), true, true);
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

  private async preload(entries: readonly AudioEntry[], deferDuringGameplay: boolean, background = false): Promise<void> {
    // 首屏等待有预算，先启动号角解码，不依赖目录排序或空闲队列。
    const victory = entries.findIndex(e => e.name === 'hits/victory' || e.name === 'win');
    if (victory > 0) entries = [entries[victory], ...entries.slice(0, victory), ...entries.slice(victory + 1)];
    let next = 0;
    const workers = background ? 1 : PRELOAD_WORKERS;
    await Promise.all(Array.from({ length: workers }, async () => {
      while (!this.destroyed && next < entries.length) {
        if (deferDuringGameplay && this.gameplayBusy) {
          await this.waitUntilIdle();
          if (this.destroyed || next >= entries.length) break;
        }
        const entry = entries[next++];
        if (!entry || this.buffers.has(entry.name) || this.clips.has(entry.name)) continue;
        await this.ensureEntryLoading(entry);
        if (background && next < entries.length && this.wx) {
          await new Promise<void>(resolve => setTimeout(resolve, this.gameplayBusy ? 16 : 4));
        }
      }
    }));
  }

  private async loadEntry({ uuid, path, name }: AudioEntry): Promise<void> {
    const { context, fs } = this;
    if (context && fs) {
      try {
        const filePath = assetManager.utils.getUrlWithUuid(uuid, { isNative: true, nativeExt: '.mp3' });
        const read = new Promise<ArrayBuffer>((resolve, reject) => {
          fs.readFile({ filePath, success: ({ data }) => resolve(data), fail: reject });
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
    // 仅首个降级片段就绪时建立固定池。纯 WebAudio 路径不创建组件。
    if (!this.fallback.length) this.node.on?.(AudioSource.EventType.ENDED, this.onSlotEnded);
    while (this.fallback.length < MAX_VOICES) {
      const source = this.node.addComponent(AudioSource);
      source.playOnAwake = false;
      source.loop = false;
      this.fallback.push(source);
      this.idleSlots.push(source);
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
    this.stop();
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
    if (muted) this.stop();
  }

  setEffectsVolume(volume: number): void {
    this.effectsVolume = volume;
    if (!volume) this.stop();
    else for (const v of this.playing) v.setLevel(volume);
  }

  /** GameView 旧调用兼容，不访问场景、不分配资源。 */
  updateMusic(_mix: unknown, _dt: number): void {}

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
    const key = name === 'clamp' ? (arg ? 'hits/precise' : 'hits/pinch')
      : name === 'grab' && arg >= 1 && arg <= 7 ? 'hits/lift-' + arg
      : name === 'deposit' ? 'hits/land' : name === 'win' ? 'hits/victory' : '';
    if (!key || (!this.buffers.has(key) && !this.clips.has(key))) return false;
    return this.playKey(key, effectLevel(name, arg), priorityOf(name, arg), 1, pan);
  }

  playEffect(name: SoundName, arg: number, pan = 0): void {
    if (!this.effectsVolume || !this.isPlayable() || this.playAccent(name, arg, pan)) return;
    let key = soundFile(name, arg);
    if (name === 'win' && !this.buffers.has(key) && !this.clips.has(key)) {
      // 只接续已在解码的首屏音，不在播放路径读文件，也不补播过时的号角。
      const load = this.pendingLoads.get('hits/victory') ?? this.pendingLoads.get(key);
      if (!load || this.pendingWin) return;
      this.pendingWin = load;
      const start = Date.now();
      void load.then(() => {
        if (this.pendingWin !== load) return;
        this.pendingWin = undefined;
        if (Date.now() - start < 150 && !this.playAccent(name, arg, pan)) {
          this.playKey(key, effectLevel(name, arg), WIN_PRIORITY, 1, pan);
        }
      });
      return;
    }
    // 降级播放器不能变调，借用已缓存的短铃声，每次仍只占一轨。
    if (!this.buffers.has(key) && this.clips.has(key) && ((name === 'clamp' && arg) || (name === 'grab' && arg >= 2))) {
      const bell = soundFile('progressHit', name === 'clamp' ? 1 : Math.min(5, arg) - 2);
      if (this.clips.has(bell)) key = bell;
    }
    this.playKey(key, effectLevel(name, arg), priorityOf(name, arg), this.nextPitchRate(name, arg), pan);
  }

  get speaking(): boolean { return !!this.activeVoice; }

  /** 一次只播一句，未播完不打断，交由印章短音兜底。 */
  playVoice(key: string): boolean {
    return this.playKey(`voice/${key}`, VOICE_VOL, REWARD_PRIORITY, 1, 0, true);
  }

  /** 只读已预热的缓存。无论命中、缺片或系统中断，均不在事件路径读取/解码文件。 */
  private playKey(key: string, volume: number, priority: number, rate: number, pan: number, speech = false): boolean {
    if (!this.isPlayable() || !this.effectsVolume) return false;
    const buffer = this.buffers.get(key);
    const context = this.context;
    const clip = this.clips.get(key);
    if (buffer && context && String(context.state) !== 'running') {
      void this.resume(false);
      return false;
    }
    if (!(buffer && context) && !clip) return false;

    // 在新事件到来时才扫描至多六槽。onended 漏发时给解码/设备延迟留出余量。
    const now = Date.now();
    let victim: Playing | undefined;
    for (const v of this.playing) {
      if (v.freeAt <= now && !v.slot?.playing) {
        this.finish(v, true);
      } else if (v !== this.activeVoice && v.priority < priority && (!victim || v.priority < victim.priority)) {
        victim = v;
      }
    }
    if (speech && this.activeVoice) return false;
    // 优先让普通音腾位；只有结算号角可替换最早的奖励尾音，不抢人声。
    if (this.playing.size >= MAX_VOICES) {
      if (!victim) return false;
      this.finish(victim, true);
    }
    const level = this.effectsVolume;
    if (buffer && context) {
      let voice: Playing | undefined;
      try {
        const source = context.createBufferSource();
        const gain = context.createGain!();
        voice = {
          priority, freeAt: now + (buffer.duration || 3) * 1000 / rate + 150,
          setLevel: v => { gain.gain.value = volume * v; },
          stop: () => {
            source.onended = null;
            try { source.stop(); } finally { source.disconnect(); gain.disconnect(); }
          },
        };
        source.buffer = buffer;
        if (rate !== 1 && source.playbackRate) source.playbackRate.value = rate;
        voice.setLevel(level);
        source.connect(gain);
        gain.connect(this.panNodeFor(context, pan, this.masterGain!));
        source.onended = () => {
          this.finish(voice!, false);
          source.onended = null;
          source.disconnect();
          gain.disconnect();
        };
        this.playing.add(voice);
        if (speech) this.activeVoice = voice;
        source.start(0);
        return true;
      } catch (error) {
        if (voice) this.finish(voice, true);
        console.warn('小游戏音效播放失败:', error);
        return false;
      }
    }
    if (!clip) return false;
    // Cocos 换 clip 会重建底层播放器。优先复用仍挂着同一片段的空闲槽。
    const matched = this.idleSlots.findIndex(source => source.clip === clip);
    const slot = matched > 0 ? this.idleSlots.splice(matched, 1)[0] : this.idleSlots.shift();
    if (!slot) return false;
    const legacy = 'duration' in clip && typeof clip.duration === 'number' ? clip.duration : 0;
    const duration = clip.getDuration?.() || legacy;
    const base = speech ? volume : volume * FALLBACK_SFX_VOL;
    const voice: Playing = {
      priority, slot, freeAt: now + (duration > 0 ? duration : speech || priority === WIN_PRIORITY ? 3 : 1.2) * 1000 + 150,
      setLevel: v => { slot.volume = base * v; },
      stop: () => { if (slot.isValid) slot.stop(); },
    };
    try {
      slot.clip = clip;
      voice.setLevel(level);
      this.playing.add(voice);
      if (speech) this.activeVoice = voice;
      slot.play();
      return true;
    } catch (error) {
      this.finish(voice, true);
      console.warn('音效降级播放失败:', error);
      return false;
    }
  }

  private readonly onSlotEnded = (slot: AudioSource): void => {
    for (const v of this.playing) {
      if (v.slot === slot && !slot.playing) {
        this.finish(v, false);
        break;
      }
    }
  };

  private finish(voice: Playing, stop: boolean): void {
    if (this.activeVoice === voice) this.activeVoice = undefined;
    if (!this.playing.delete(voice)) return;
    try { if (stop) voice.stop(); } catch { /* 播放源已结束 */ }
    if (voice.slot) this.idleSlots.unshift(voice.slot);
  }

  stop(): void {
    this.pendingWin = undefined;
    for (const voice of this.playing) this.finish(voice, true);
  }

  destroy(): void {
    this.destroyed = true;
    this.generation++;
    this.setGameplayBusy(false);
    this.stop();
    for (const panner of this.panners.values()) {
      try { panner.disconnect(); } catch { /* 忽略 */ }
    }
    this.panners.clear();
    for (const node of [this.masterGain, this.compressor]) {
      try { node?.disconnect(); } catch { /* 忽略 */ }
    }
    this.masterGain = this.compressor = undefined;
    this.wx?.offAudioInterruptionBegin?.(this.onInterruptionBegin);
    this.wx?.offAudioInterruptionEnd?.(this.onInterruptionEnd);
    void Promise.resolve(this.context?.close?.()).catch(() => {});
    this.buffers.clear();
    if (this.fallback.length && this.node.isValid) this.node.off?.(AudioSource.EventType.ENDED, this.onSlotEnded);
    this.idleSlots.length = 0;
    for (const source of this.fallback) if (source.isValid) source.destroy();
    this.fallback.length = 0;
    for (const clip of this.clips.values()) clip.decRef?.();
    this.clips.clear();
  }
}
