/**
 * 音效引擎：WebAudio 合成与小游戏录音回放
 *  - 母带管线：masterGain → DynamicsCompressorNode（防爆音/破音）→ destination
 *  - 乐器原语：马林巴（弯音木槌+木质泛音）、水晶风铃（高八度泛音+柔长尾音）、滤波噪声（水花/礼花/碎石）
 *  - 情绪阶梯：C 大调五声音阶 10 阶连升，随连击自动叠加和声、风铃星尘、彩带脆响与立体声声像
 *  - 静音管理：支持持久化至 storage（键 tt_muted）
 */
import type { KVStorage, SfxName } from '../core/game-core';

const REDUCED_MOTION = ((): boolean => {
  try {
    const mm = (globalThis as unknown as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
    return mm?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch { return false; }
})();

type AudioCtor = new () => AudioContext;

/** 可播放的音效名：核心事件音效 + 表现层自驱动的持续层（收线、心跳、结算计数） */
export type SoundName = SfxName | 'reel' | 'heart' | 'bonusTick' | 'poke'
  | 'praise' | 'praiseShiny' | 'praiseClutch' | 'praisePhew'
  | 'winDoll' | 'winConfetti' | 'winCoin' | 'winCash' | 'winBadge';

/** 夸奖印章音档数（T1 单消 ~ T5 五连以上） */
export const PRAISE_CLIP_TIERS = 5;
/** Web 合成音和独立录音同时输出，给人声和叠音留出余量。 */
const SYNTH_GAIN = .72;

export interface ClipPlayback {
  playEffect(name: SoundName, arg: number, pan?: number): void;
  playAccent?(name: SoundName, arg: number, pan: number): boolean;
  setEffectsVolume?(volume: number): void;
  /** 播放鼓励人声，未就绪时不占用下一次鼓励的冷却。rank 高于当前人声时打断，delay 为延迟起播秒数。 */
  playVoice(key: string, opts?: { rank?: number; delay?: number }): boolean;
  /** 当前是否有人声尚未播完 */
  readonly speaking?: boolean;
  /** 上下文尚未恢复时暂存最后一个短音，恢复后限时补播一次 */
  deferEffect?(name: SoundName, arg: number, pan: number): void;
  resume(userGesture?: boolean): Promise<void>;
  suspend(): void;
  show(): void;
  setMuted(muted: boolean): void;
  /** 返回当前是否可即时发声（用于避免未解锁/挂起态提前写入冷却时间戳） */
  isPlayable?(): boolean;
  /** 通知播放器当前是否处于活跃对局中（对局期间后台解码降速，低频资源推迟到空闲） */
  setGameplayBusy?(busy: boolean): void;
}

/** C 大调五声音阶 10 阶频率（C5 ~ A6），天然悦耳不刺耳 */
const PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0];
const MUTE_KEY = 'tt_muted';
const MUSIC_KEY = 'tt_music_volume';
const EFFECTS_KEY = 'tt_effects_volume';

/** 已经响起的奖励不抢断。普通抓取与精准连抓奖励共用事件名，按参数区分。 */
const REWARDS = new Set<SoundName>([
  'eliminate', 'star', 'starPop', 'clear', 'win', 'coin', 'piggy', 'rankUp', 'feverOn',
  'winDoll', 'winConfetti', 'winCoin', 'winCash', 'winBadge',
  'gardenMerge', 'shiny', 'rescue', 'twinPair', 'praise', 'praiseShiny', 'praiseClutch', 'praisePhew',
]);
export function isReward(name: SoundName, arg: number): boolean {
  return REWARDS.has(name) || (name === 'grab' && (arg === 6 || arg === 7));
}

/** 统一母带前，奖励相对普通抓取 +3.52 dB；棘轮、计分等衬音更轻。 */
export function effectLevel(name: SoundName, arg: number): number {
  if (name === 'winDoll') return .34;
  if (name === 'winConfetti') return .48;
  if (name === 'winCoin') return .22 + .016 * arg;
  if (name === 'winCash' || (name === 'piggy' && arg === 1)) return .38;
  if (name === 'winBadge') return .68;
  if (isReward(name, arg)) return .96;
  if (name === 'deposit' && arg === 1) return .38;
  if (name === 'reel') return .32;
  if (name === 'splash' || name === 'progressHit' || name === 'bonusTick') return .4;
  if (name === 'heart' || name === 'tick') return .55;
  return .64;
}

/** 合成和录音共用连抓音阶，五次后封顶，给消除音效留出高音区。 */
function grabStep(streak: number): number {
  // 6、7 是精准三连 / 五连奖励，不是普通连抓的第六、第七级。
  return streak === 6 ? 2 : Math.max(0, Math.min(4, Math.floor(streak || 0) - 1));
}
export function grabPitch(streak: number): number {
  return PENTA[grabStep(streak)] / PENTA[0];
}

interface ToneOpts {
  f0: number;
  f1?: number;
  dur: number;
  type?: OscillatorType;
  vol?: number;
  when?: number;
  attack?: number;
  hold?: number;
  pan?: number;
  filterType?: BiquadFilterType;
  filterFreq?: number;
}

interface NoiseOpts {
  attack?: number;
  dur: number;
  vol?: number;
  when?: number;
  filterType?: BiquadFilterType;
  f0?: number;
  f1?: number;
  q?: number;
  pan?: number;
}

/** 音符事件描述（保留调试/离线渲染兼容） */
export interface Note { f: number; dur: number; type: OscillatorType; vol: number; when: number }

/** 双钩可在同一帧发出两个完全同相的声音。普通音效合并一帧内的重复事件。 */
const DEFAULT_COOLDOWN_MS = 32;
const SFX_COOLDOWN_BY_NAME: Partial<Record<SoundName, number>> = {
  starPop: 100, // 按星级分别节流，结算跳帧时允许跨级同响。
  tap: 45,
  poke: 50,
  progressHit: 45,
  bonusTick: 55, // 结算计数音 70ms 续订一次。
  deposit: 90,
  reel: 60, // 棘轮续订间隔最短约 67ms。
  iceBreak: 60,
  iceClink: 60,
  iceKick: 60,
  clamp: 60,
  drop: 60,
  grab: 60,
  eliminate: 60,
  gardenNo: 65,
  lotusFlip: 65,
  coin: 125,
  splash: 100,
  explode: 80,
  pairHint: 90,
  praise: 120,
  heart: 220,
};
let buzzMuted = false;
let lastBuzzAt = 0;

/** WebAudio 合成播放器（环境不支持时播放录制的音效） */
export class Sfx {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private readonly synthSources = new Map<AudioScheduledSourceNode, () => void>();
  private readonly lastPlayed = new Map<string, number>();
  private storage?: KVStorage;
  private clips?: ClipPlayback;
  private hidden = false;
  muted = false;
  musicVolume = 1;
  effectsVolume = 1;
  private synthLevel = 1;

  constructor(storage?: KVStorage, clips?: ClipPlayback, preferClips = false) {
    this.storage = storage;
    this.clips = clips;
    this.muted = this.readMuted();
    this.musicVolume = this.readVolume(MUSIC_KEY);
    this.effectsVolume = this.readVolume(EFFECTS_KEY);
    buzzMuted = this.muted;
    clips?.setEffectsVolume?.(this.effectsVolume);
    clips?.setMuted(this.muted);
    if (preferClips) return;
    const g = globalThis as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
    const Ctor = g.AudioContext ?? g.webkitAudioContext;
    try {
      this.ac = Ctor ? new Ctor() : null;
      if (this.ac) {
        const master = this.ac.createGain();
        master.gain.value = this.muted ? 0 : SYNTH_GAIN * this.effectsVolume;
        const comp = this.ac.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.005;
        comp.release.value = 0.15;
        master.connect(comp).connect(this.ac.destination);
        this.master = master;
      }
    } catch {
      void this.ac?.close?.().catch(() => {});
      this.ac = null;
      this.master = null;
    }
  }

  get hasSynth(): boolean { return this.master !== null; }

  /** 兼容旧视图；播放结束由音源事件回收，不轮询推子。 */
  updatePlayback(): void {}

  private readVolume(key: string): number {
    try {
      const raw = (this.storage ?? globalThis.localStorage)?.getItem(key);
      if (!raw?.trim()) return 1;
      const n = Number(raw);
      return n >= 0 && n <= 1 ? n : 1;
    } catch { return 1; }
  }

  private saveVolume(key: string, value: number): number {
    const level = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
    try { (this.storage ?? globalThis.localStorage)?.setItem(key, String(level)); } catch { /* 仅本次生效 */ }
    return level;
  }

  setMusicVolume(value: number): void {
    this.musicVolume = this.saveVolume(MUSIC_KEY, value);
  }

  setEffectsVolume(value: number): void {
    this.effectsVolume = this.saveVolume(EFFECTS_KEY, value);
    if (!this.effectsVolume) this.stopSynthSources();
    this.clips?.setEffectsVolume?.(this.effectsVolume);
    this.updateSynthGain();
  }

  private updateSynthGain(): void {
    if (!this.master || !this.ac) return;
    const level = this.muted ? 0 : SYNTH_GAIN * this.effectsVolume;
    const gain = this.master.gain;
    const now = this.ac.currentTime;
    gain.cancelScheduledValues?.(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(level, now + .02);
  }

  /** 读取静音状态（优先传入 storage，兜底 globalThis.localStorage） */
  private readMuted(): boolean {
    try {
      const store = this.storage ?? (globalThis as unknown as { localStorage?: KVStorage }).localStorage;
      return store?.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  /** 设置并持久化静音状态（同时立即切断 WebAudio 母带增益与残留音源） */
  setMuted(v: boolean): void {
    this.muted = v;
    buzzMuted = v;
    if (v) this.stopSynthSources();
    this.clips?.setMuted(v);
    this.updateSynthGain();
    try {
      const store = this.storage ?? (globalThis as unknown as { localStorage?: KVStorage }).localStorage;
      store?.setItem(MUTE_KEY, v ? '1' : '0');
    } catch { /* 无存储环境忽略 */ }
  }

  /** 切换静音状态并返回新状态 */
  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) this.play('tap');
    return this.muted;
  }

  /** 浏览器要求用户交互后才能出声：在首次点击或切回前台时调用 */
  resume(): Promise<void> | undefined {
    this.resumeSynth();
    return this.clips?.resume();
  }

  show(): void {
    this.hidden = false;
    this.resumeSynth();
    this.clips?.show();
  }

  /** 切后台时挂起 WebAudio 上下文，防止后台空转或回前台杂音 */
  suspend(): void {
    this.hidden = true;
    this.lastPlayed.clear();
    this.stopSynthSources();
    if (this.ac?.state === 'running') void this.ac.suspend().catch(() => {});
    this.clips?.suspend();
  }

  /** 组件销毁时释放 WebAudio 资源 */
  destroy(): void {
    this.stopSynthSources();
    if (this.ac) {
      void this.ac.close().catch(() => {});
      this.ac = null;
      this.master = null;
      this.noiseBuf = null;
    }
  }

  private resumeSynth(): void {
    const st = this.ac?.state as string | undefined;
    if (st === 'suspended' || st === 'interrupted') void this.ac?.resume().catch(() => {});
  }

  private scheduleSynthSource(source: AudioScheduledSourceNode, now: number, dur: number, ...nodes: AudioNode[]): void {
    let tail: AudioNode = source;
    for (const node of nodes) tail = tail.connect(node);
    const release = () => {
      this.synthSources.delete(source);
      source.onended = null;
      source.disconnect();
      for (const node of nodes) if (node !== this.master) node.disconnect();
    };
    source.onended = release;
    source.start(now);
    source.stop(now + dur + 0.02);
    this.synthSources.set(source, release);
  }

  private stopSynthSources(): void {
    for (const [source, release] of Array.from(this.synthSources)) {
      try { source.stop(); } catch { /* Safari/WebKit 对已结束或未启动音源 stop 可能抛 InvalidStateError */ }
      try { release(); } catch { /* 节点已断开 */ }
    }
  }

  /** 绑定节点到立体声声像（不支持 StereoPanner 时直连母带） */
  private destFor(pan = 0): AudioNode | null {
    const { ac, master } = this;
    if (!ac || !master) return null;
    const p = Math.max(-0.65, Math.min(0.65, pan));
    if (Math.abs(p) < 0.02 || typeof ac.createStereoPanner !== 'function') return master;
    const panner = ac.createStereoPanner();
    panner.pan.value = p;
    panner.connect(master);
    return panner;
  }

  /** 合成带弯音、包络、可选滤波的音调 */
  private tone(o: ToneOpts): void {
    const ac = this.ac;
    const dest = this.destFor(o.pan);
    if (!ac || !dest) return;
    const now = ac.currentTime + (o.when ?? 0);
    const dur = Math.max(0.02, o.dur);
    const atk = Math.min(o.attack ?? 0.008, dur * 0.4);
    const vol = Math.max(0.002, o.vol ?? 0.16) * this.synthLevel;

    const osc = ac.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(20, o.f0), now);
    if (o.f1 !== undefined && o.f1 > 0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), now + dur);
    }

    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + atk);
    if (o.hold) gain.gain.setValueAtTime(vol, now + Math.min(dur, atk + o.hold));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    if (o.filterType) {
      const flt = ac.createBiquadFilter();
      flt.type = o.filterType;
      flt.frequency.setValueAtTime(o.filterFreq ?? 1800, now);
      this.scheduleSynthSource(osc, now, dur, flt, gain, dest);
    } else {
      this.scheduleSynthSource(osc, now, dur, gain, dest);
    }
  }

  /** 合成滤波白噪声（水花、碎石、礼花、气浪） */
  private noise(o: NoiseOpts): void {
    const ac = this.ac;
    const dest = this.destFor(o.pan);
    if (!ac || !dest) return;
    if (!this.noiseBuf) {
      const len = Math.floor(ac.sampleRate * 0.8);
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }
    const now = ac.currentTime + (o.when ?? 0);
    const dur = Math.max(0.02, o.dur);
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;

    const flt = ac.createBiquadFilter();
    flt.type = o.filterType ?? 'bandpass';
    flt.Q.value = o.q ?? 1.4;
    flt.frequency.setValueAtTime(Math.max(40, o.f0 ?? 1200), now);
    if (o.f1 !== undefined && o.f1 > 0) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(40, o.f1), now + dur);
    }

    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime((o.vol ?? 0.12) * this.synthLevel, now + Math.min(o.attack ?? .008, dur * .9));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    this.scheduleSynthSource(src, now, dur, flt, gain, dest);
  }

  /** 暖木马林巴 + 可选水晶风铃高音泛音 */
  private marimba(freq: number, when = 0, vol = 0.18, pan = 0, sparkle = false): void {
    // 1) 基频暖音（25ms 微弯模拟木槌敲击瞬态）
    this.tone({ f0: freq * 1.03, f1: freq, dur: 0.26, type: 'sine', vol, when, attack: 0.006, pan });
    // 2) 木琴 4 倍频清脆敲击头
    this.tone({ f0: freq * 4, dur: 0.045, type: 'triangle', vol: vol * 0.28, when, attack: 0.003, pan });
    // 3) 2 倍频柔和泛音
    this.tone({ f0: freq * 2, dur: 0.14, type: 'sine', vol: vol * 0.22, when, attack: 0.005, pan });
    if (sparkle) {
      this.tone({ f0: freq * 2, dur: 0.42, type: 'sine', vol: vol * 0.34, when: when + 0.015, attack: 0.01, pan });
    }
  }

  /** 短鼓皮下弯，二次谐波跟随同一条曲线，给手机外放保留可听的冲击。 */
  private thump(when: number, vol: number, pan = 0): void {
    for (const k of [1, 2]) {
      this.tone({ f0: 172 * k, f1: 65 * k, dur: .19, vol: k === 1 ? vol : vol * .53, when, attack: .003, pan });
    }
  }

  /** 播放鼓励人声（只有录音文件，没有合成兜底） */
  voice(key: string, opts?: { rank?: number; delay?: number }): boolean {
    if (this.muted || this.hidden || !this.effectsVolume || !this.clips?.playVoice(key, opts)) return false;
    return true;
  }

  /** 当前是否有鼓励人声尚未播完 */
  get speaking(): boolean { return !!this.clips?.speaking; }

  /** 长进化配乐已移除。返回 false 让乐园继续播放一次性闪光提示。 */
  playAwakening(): boolean { return false; }
  stopAwakening(): void {}

  /** 播放指定音效（支持参数与立体声声像 pan ∈ [-1, 1]） */
  play(name: SoundName, arg = 0, pan = 0): void {
    if (this.muted || this.hidden || !this.effectsVolume) return;
    if (this.ac && this.master) {
      this.resumeSynth();
      if (String(this.ac.state) !== 'running') return;
    } else if (this.clips?.isPlayable && !this.clips.isPlayable()) {
      // 未真正发声，不写冷却；交给播放器决定是否补播。
      this.clips.deferEffect?.(name, arg, pan);
      return;
    }
    const now = Date.now();
    // 飞珠约每 55 ms 一颗，棘轮让出这一拍，保留每一颗的上行音。
    if (name === 'reel' && now - (this.lastPlayed.get('progressHit') ?? -Infinity) < 60) return;
    const key = name === 'starPop' || name === 'winCoin' || name === 'eliminate' || (name === 'grab' && isReward(name, arg))
      ? name + ':' + Math.max(0, Math.min(10, Math.floor(arg))) : name;
    const last = this.lastPlayed.get(key);
    if (last !== undefined && now - last < (SFX_COOLDOWN_BY_NAME[name] ?? DEFAULT_COOLDOWN_MS)) return;
    this.lastPlayed.set(key, now);
    if (!this.ac || !this.master) {
      this.clips?.playEffect(name, arg, pan);
      return;
    }
    if (this.clips?.playAccent?.(name, arg, pan)) return;
    this.synthLevel = effectLevel(name, arg);
    this.synthesize(name, arg, pan);
  }

  /** 离线渲染也从此处排音，不经过实时状态/冷却检查，effectLevel 留给录音回放。 */
  private synthesize(name: SoundName, arg: number, pan: number): void {
    switch (name) {
      case 'tap':
        this.tone({ f0: 610, f1: 390, dur: .064, type: 'triangle', vol: .096, attack: .003, pan });
        this.tone({ f0: PENTA[5], dur: .032, vol: .046, attack: .002, pan });
        break;
      case 'drop':
        this.tone({ f0: PENTA[4], f1: PENTA[0] / 2, dur: .165, vol: .15, attack: .005, pan });
        this.noise({ dur: .155, vol: .102, f0: 2350, f1: 630, q: 1.3, attack: .04, pan });
        break;
      case 'splash':
        this.noise({ dur: 0.18, vol: 0.11, filterType: 'bandpass', f0: 950, f1: 2400, q: 1.6, pan });
        this.tone({ f0: 360, f1: 680, dur: 0.09, type: 'sine', vol: 0.11, when: 0.02, pan });
        this.tone({ f0: 520, f1: 860, dur: 0.08, type: 'sine', vol: 0.08, when: 0.07, pan: pan + 0.12 });
        // 入水后的闷音下潜
        this.tone({ f0: 250, f1: 105, dur: 0.14, type: 'sine', vol: 0.07, when: 0.06, filterType: 'lowpass', filterFreq: 420, pan });
        break;
      case 'clamp':
        // 两扇爪子相隔 14 ms 扣合：木质短击、金属簧片，精准才有第三声。
        this.noise({ dur: .032, vol: .185, attack: .001, f0: 3400, f1: 1350, q: 1, pan });
        this.tone({ f0: 740, f1: 325, dur: .07, vol: .21, type: 'triangle', attack: .002, pan });
        this.tone({ f0: PENTA[6], dur: .14, vol: .153, when: .014, attack: .002, pan });
        this.tone({ f0: PENTA[9], dur: .074, vol: .089, when: .014, attack: .002, pan });
        if (arg) {
          this.tone({ f0: PENTA[6] * 2, dur: .21, vol: .10, when: .054, attack: .003, pan });
          this.tone({ f0: PENTA[9] * 2, dur: .19, vol: .045, when: .072, pan });
        }
        break;
      case 'grab': {
        const step = grabStep(arg);
        const root = PENTA[step];
        // 弹起的气泡很短，随后两颗木珠落在准确音高上。
        this.tone({ f0: root * .62, f1: root * 1.3, dur: .055, vol: .14, attack: .003, pan });
        this.tone({ f0: root, dur: .24, vol: .21, when: .018, attack: .004, pan });
        this.tone({ f0: root * 2, dur: .091, vol: .065, when: .018, attack: .002, pan });
        this.marimba(PENTA[step + 2], .083, .17, pan);
        if (arg === 6 || arg === 7) {
          [step + 3, step + 4, step + 5].forEach((n, i) =>
            this.tone({ f0: PENTA[n], dur: .3, vol: .125, when: .15 + i * .0625, pan: pan + (i - 1) * .2 }));
        }
        break;
      }
      case 'miss':
        this.tone({ f0: 290, f1: 170, dur: .165, type: 'triangle', vol: .1, attack: .008, filterType: 'lowpass', filterFreq: 900, pan });
        // 500Hz 以上的短下滑音与轻气声，手机外放也能听出“抓空了”。
        this.tone({ f0: 600, f1: 380, dur: .14, vol: .085, attack: .008, pan });
        this.noise({ dur: .07, vol: .025, f0: 1500, f1: 700, q: 1.2, attack: .006, pan });
        break;
      case 'deposit':
        this.tone({ f0: 380, f1: 155, dur: .165, vol: .22, attack: .005, pan });
        this.tone({ f0: 760, f1: 310, dur: .094, vol: .083, attack: .003, pan });
        this.tone({ f0: PENTA[0], f1: PENTA[2], dur: .115, vol: .12, when: .043, pan });
        // 底座回响放在 D4，给同时响的抓取、过关和计分铃留出上方音区。
        this.tone({ f0: PENTA[1] / 2, dur: .145, vol: .075, when: .072, pan });
        break;
      case 'pairHint': {
        const p = ((Math.max(0, Math.min(6, arg)) / 6) * 2 - 1) * 0.45;
        this.tone({ f0: 1318.51, dur: 0.12, type: 'sine', vol: 0.09, when: 0.04, pan: p });
        this.tone({ f0: 1567.98, dur: 0.18, type: 'sine', vol: 0.10, when: 0.11, pan: p });
        break;
      }
      case 'eliminate': {
        const combo = Math.min(PENTA.length, Math.max(1, Math.floor(arg || 1)));
        const step = combo - 1;
        const root = PENTA[step];
        // 顶端继续跨八度而不是把和声都钳在 A6。高声部只用正弦，不叠尖锐的四倍频。
        const above = (offset: number) => PENTA[(step + offset) % 5] * 2 ** Math.floor((step + offset) / 5);
        this.noise({ f0: 3800, f1: 1300, dur: .028, attack: .001, vol: .21, q: .85, pan });
        this.thump(.002, .19, pan);
        this.tone({ f0: root * .68, f1: root * 1.28, dur: .055, vol: .114, attack: .002, pan });
        // 三颗糖珠依次弹开；每颗隔一个 32 分音符（120 BPM）。
        this.tone({ f0: root, dur: .31, vol: .235, when: .014, attack: .003, pan });
        this.tone({ f0: root * 2, dur: .1, vol: .071, when: .014, attack: .002, pan });
        this.tone({ f0: above(2), dur: .24, vol: .17, when: .0765, attack: .004, pan: pan - .16 });
        this.tone({ f0: above(3), dur: .28, vol: .154, when: .139, attack: .004, pan: pan + .16 });
        // 收束在五度与柔和低八度，错开下一颗飞珠；短反射给手机外放保留尾韵。
        this.tone({ f0: above(3) / 2, dur: .47, vol: .143, when: .175, attack: .009, pan });
        this.tone({ f0: root, dur: .39, vol: .063, when: .238, attack: .015, pan: pan - .18 });
        if (combo >= 2) {
          this.tone({ f0: root / 2, dur: .37, vol: .14, when: .028, pan });
          this.tone({ f0: above(2) / 2, dur: .29, vol: .106, when: .075, pan });
        }
        if (combo >= 3) {
          this.tone({ f0: root * 2, dur: .37, vol: .088, when: .16, pan: pan - .32 });
          this.tone({ f0: above(2), dur: .36, vol: .083, when: .205, pan: pan + .32 });
        }
        if (combo >= 4) this.noise({ dur: .16, vol: .093, when: .13, f0: 2200, f1: 4900, q: .8, pan });
        if (combo >= 5) {
          // 留一小段空隙后，反拍再落一下，铃声向下散开，给人声让位。
          this.thump(.25, .144);
          [3, 2, 0].forEach((n, i) => this.tone({ f0: above(n), dur: .28, vol: .102 - i * .016,
            when: .25 + i * .045, pan: pan + (1 - i) * .38 }));
        }
        if (combo >= 6) this.tone({ f0: root / 2, dur: .38, vol: .117, when: .34, attack: .018, pan });
        break;
      }
      case 'praise': {
        // 夸奖印章落下：arg = 档位 1~5，档位越高音越多、越亮、声像越开
        const t = Math.max(1, Math.min(PRAISE_CLIP_TIERS, arg || 1));
        // 每档一段上行旋律（PENTA 下标），最后一个音带风铃泛音
        const lines = [[5, 7], [5, 6, 8], [3, 5, 7, 9], [2, 4, 6, 8, 9], [0, 4, 2, 6, 4, 9]];
        const line = lines[t - 1];
        const gap = t >= 5 ? 0.075 : 0.065;
        line.forEach((k, i) => {
          const last = i === line.length - 1;
          const p = t >= 4 ? (i % 2 ? 0.3 : -0.3) : (i - (line.length - 1) / 2) * 0.15;
          this.marimba(PENTA[k], i * gap, last ? 0.2 : 0.16, p, last || t >= 3);
        });
        const end = line.length * gap;
        // T2 起：尾音铃声
        if (t >= 2) this.tone({ f0: PENTA[Math.min(9, line[line.length - 1])] * 2, dur: 0.45, type: 'sine', vol: 0.09, when: end, attack: 0.006 });
        // T3 起：同时敲一个大三和弦 + 彩带脆响
        if (t >= 3) {
          [523.25, 659.25, 783.99].forEach((f, i) => this.marimba(f * 2, end, 0.1, (i - 1) * 0.25, true));
          this.noise({ dur: 0.18, vol: 0.07, when: end, filterType: 'highpass', f0: 2800, q: 0.9 });
        }
        // T4 起：高音风铃瀑布左右散开
        if (t >= 4) {
          [9, 8, 7, 6].forEach((k, i) =>
            this.tone({ f0: PENTA[k] * 2, dur: 0.3, type: 'sine', vol: 0.06, when: end + 0.05 + i * 0.05, pan: i % 2 ? 0.4 : -0.4 }));
        }
        // T5：欢呼气浪 + 一记底鼓
        if (t >= 5) {
          this.noise({ dur: 0.4, vol: 0.07, when: 0.02, filterType: 'bandpass', f0: 600, f1: 5000, q: 1.1 });
          this.tone({ f0: 120, f1: 55, dur: 0.2, type: 'sine', vol: 0.18, when: end, attack: 0.004 });
        }
        break;
      }
      case 'praiseShiny':
        // 闪光：高音风铃串（两层错开，左右交替）
        [1046.5, 1318.51, 1567.98, 2093, 2637].forEach((f, i) => {
          this.tone({ f0: f, dur: 0.5, type: 'sine', vol: 0.08, when: i * 0.05, attack: 0.004, pan: i % 2 ? 0.35 : -0.35 });
          this.tone({ f0: f * 1.5, dur: 0.3, type: 'sine', vol: 0.035, when: i * 0.05 + 0.02, attack: 0.004 });
        });
        break;
      case 'praiseClutch':
        // 压哨绝杀：两记鼓点 + 饱满和弦
        [0, 0.11].forEach(w => this.tone({ f0: 140, f1: 60, dur: 0.16, type: 'sine', vol: 0.2, when: w, attack: 0.003 }));
        this.noise({ dur: 0.06, vol: 0.06, when: 0.11, filterType: 'highpass', f0: 3000 });
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.marimba(f, 0.22 + i * 0.02, 0.16, (i - 1.5) * 0.2, true));
        break;
      case 'praisePhew':
        // 好险：先往下滑（吓一跳）再往上扬（松口气）
        this.tone({ f0: 880, f1: 440, dur: 0.22, type: 'triangle', vol: 0.09, attack: 0.006, filterType: 'lowpass', filterFreq: 2400 });
        this.tone({ f0: 440, f1: 1046.5, dur: 0.3, type: 'sine', vol: 0.12, when: 0.2, attack: 0.01 });
        this.marimba(1318.51, 0.48, 0.15, 0, true);
        break;
      case 'progressHit': {
        // 含离线编码前预留的 15 ms 尾音也短于相邻飞珠间隔，避开抓取和狂热的 C6 / E6 尾音。
        const f = PENTA[Math.min(5 + (arg || 0), PENTA.length - 1)] * 2;
        this.tone({ f0: f, dur: .034, type: 'sine', vol: .10, attack: .004, pan: -.1 });
        this.tone({ f0: f * 2, dur: .032, type: 'triangle', vol: .014, attack: .004, pan: -.1 });
        break;
      }
      case 'slip':
        this.tone({ f0: 540, f1: 210, dur: 0.28, type: 'triangle', vol: 0.13, attack: 0.008, pan });
        this.tone({ f0: 360, f1: 150, dur: 0.24, type: 'sine', vol: 0.09, when: 0.06, pan });
        break;
      case 'explode':
        // 1) 起爆瞬态脆爆：高频方/锯齿冲击 + 带通白噪冲击
        this.tone({ f0: 520, f1: 130, dur: 0.07, type: 'sawtooth', vol: 0.14, attack: 0.002, filterType: 'bandpass', filterFreq: 950, pan });
        this.noise({ dur: 0.065, vol: 0.14, filterType: 'bandpass', f0: 2400, f1: 650, q: 1.5, pan });
        // 2) 超低频重击（Sub-bass punch）
        this.tone({ f0: 165, f1: 36, dur: 0.44, type: 'sine', vol: 0.30, attack: 0.004, pan });
        // 3) 中低频火球轰鸣
        this.tone({ f0: 190, f1: 52, dur: 0.32, type: 'sawtooth', vol: 0.13, when: 0.012, attack: 0.006, filterType: 'lowpass', filterFreq: 520, pan });
        this.noise({ dur: 0.44, vol: 0.22, when: 0.01, filterType: 'lowpass', f0: 1500, f1: 140, q: 1.3, pan });
        // 4) 立体声火星碎片余韵
        this.noise({ dur: 0.12, vol: 0.08, when: 0.055, filterType: 'highpass', f0: 2200, q: 1.0, pan: pan - 0.3 });
        this.tone({ f0: 980, f1: 420, dur: 0.08, type: 'triangle', vol: 0.06, when: 0.06, attack: 0.002, pan: pan - 0.3 });
        this.noise({ dur: 0.14, vol: 0.08, when: 0.11, filterType: 'bandpass', f0: 2800, f1: 1100, q: 1.2, pan: pan + 0.3 });
        this.tone({ f0: 1240, f1: 540, dur: 0.09, type: 'triangle', vol: 0.06, when: 0.115, attack: 0.002, pan: pan + 0.3 });
        break;
      case 'rock':
        this.tone({ f0: 220, f1: 130, dur: 0.14, type: 'triangle', vol: 0.14, filterType: 'lowpass', filterFreq: 750, pan });
        break;
      case 'star':
        this.tone({ f0: 783.99, dur: .49, vol: .097, when: .16, attack: .009 });
        [783.99, 987.77, 1174.66, 1567.98].forEach((f, i) =>
          this.tone({ f0: f, dur: 0.22, type: 'sine', vol: 0.13, when: i * 0.05, pan: (i - 1.5) * 0.18 }));
        break;
      case 'tick': {
        const left = arg > 0 ? Math.min(10, Math.ceil(arg)) : 10;
        const f = PENTA[10 - left];
        this.tone({ f0: f, dur: .083, vol: .112, attack: .003, pan: .22 });
        if (left <= 3) this.tone({ f0: f / 2, dur: .07, vol: .089, when: .115, attack: .003, pan: .22 });
        break;
      }
      case 'power':
        this.marimba(523.25, 0, 0.15, -0.15, true);
        this.marimba(783.99, 0.06, 0.16, 0.15, true);
        this.tone({ f0: 1046.5, f1: 1567.98, dur: 0.24, type: 'triangle', vol: 0.12, when: 0.11 });
        break;
      case 'shuffle':
        this.noise({ dur: 0.22, vol: 0.09, filterType: 'bandpass', f0: 700, f1: 2200, q: 2.0 });
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          this.tone({ f0: f, dur: 0.12, type: 'sine', vol: 0.09, when: i * 0.04, pan: (i - 1.5) * 0.25 }));
        break;
      case 'stash':
        // 挪一挪：三只团子依次往上挪的上行木琴
        [659.25, 783.99, 987.77].forEach((f, i) => this.marimba(f, i * 0.05, 0.13, (i - 1) * 0.3));
        this.noise({ dur: 0.12, vol: 0.05, filterType: 'bandpass', f0: 900, f1: 1800, q: 2.0 });
        break;
      case 'unstash':
        // 从暂存区放回槽里：轻快的下行两音
        this.tone({ f0: 880, f1: 560, dur: 0.09, type: 'sine', vol: 0.12, attack: 0.004, pan });
        this.marimba(659.25, 0.04, 0.12, pan);
        break;
      case 'boing':
        // 弹弹泡：橡皮筋似的上下弯音
        this.tone({ f0: 300, f1: 720, dur: 0.12, type: 'sine', vol: 0.14, attack: 0.004 });
        this.tone({ f0: 720, f1: 380, dur: 0.16, type: 'sine', vol: 0.1, when: 0.1 });
        break;
      case 'honey':
        // 蜂蜜粘住：黏糊糊的低滑音 + 一声轻啵
        this.tone({ f0: 420, f1: 260, dur: 0.18, type: 'triangle', vol: 0.1, attack: 0.01, filterType: 'lowpass', filterFreq: 1200 });
        this.tone({ f0: 880, dur: 0.06, type: 'sine', vol: 0.08, when: 0.12 });
        break;
      case 'magnet':
        // 磁铁：上扫嗡鸣 + 两声上行
        this.tone({ f0: 220, f1: 660, dur: 0.22, type: 'sawtooth', vol: 0.05, filterType: 'lowpass', filterFreq: 1400 });
        this.marimba(783.99, 0.08, 0.12);
        this.marimba(1046.5, 0.15, 0.12, 0, true);
        break;
      case 'piggy':
        if (arg === 1) {
          // 结算只投一枚，不播放开罐时的整串金币。
          this.tone({ f0: PENTA[5] * 2, dur: .094, vol: .168, attack: .002 });
          this.tone({ f0: PENTA[3] / 4, when: .018, dur: .145, vol: .22, attack: .004 });
          this.noise({ when: .018, dur: .055, vol: .123, attack: .002, f0: 1900, f1: 750 });
          break;
        }
        // 存钱罐打开：一串金币哗啦
        this.tone({ f0: PENTA[5], dur: .43, vol: .108, when: .31, attack: .006 });
        [1567.98, 1760, 2093, 1760, 2349.32, 2093].forEach((f, i) =>
          this.tone({ f0: f, dur: 0.12, type: 'sine', vol: 0.1, when: i * 0.06, pan: (i % 2 ? 0.3 : -0.3) }));
        this.noise({ dur: 0.3, vol: 0.05, filterType: 'highpass', f0: 4000 });
        break;
      case 'gardenMerge': {
        // 乐园合成：五声音阶三连上行，arg = 合成后的等级，越高起音越高；4 级再加一段钢片琴上行
        const base = Math.max(0, Math.min(6, (arg - 2) * 2 + 1));
        [0, 1, 2].forEach(k => this.marimba(PENTA[base + k], k * 0.06, 0.17, (k - 1) * 0.2, k === 2));
        this.noise({ dur: 0.14, vol: 0.05, when: 0.14, filterType: 'highpass', f0: 3000 });
        if (arg >= 4) PENTA.slice(5).forEach((f, i) => this.tone({ f0: f * 2, dur: 0.3, type: 'sine', vol: 0.07, when: 0.22 + i * 0.05 }));
        break;
      }
      case 'poke': {
        // 乐园里戳团子：软糯「啵啾」，连戳越戳越高（arg = 第几下，1~5）
        const f = PENTA[Math.max(0, Math.min(9, 2 + Math.round(arg * 1.4)))];
        this.tone({ f0: f * 0.6, f1: f, dur: 0.07, type: 'sine', vol: 0.12, attack: 0.004 });
        this.marimba(f, 0.04, 0.12, 0, arg >= 5);
        break;
      }
      case 'gardenPlace':
        // 团子落地：软软的「扑通」
        this.tone({ f0: 300, f1: 180, dur: 0.12, type: 'sine', vol: 0.13, attack: 0.004 });
        this.marimba(783.99, 0.05, 0.11);
        break;
      case 'gardenNo':
        // 凑不齐：两声轻碰
        this.tone({ f0: 520, f1: 440, dur: 0.07, type: 'triangle', vol: 0.09 });
        this.tone({ f0: 440, f1: 380, dur: 0.08, type: 'triangle', vol: 0.08, when: 0.09 });
        break;
      case 'shiny':
        // 闪光组出现：高音风铃一串
        [1567.98, 2093, 2637, 3136].forEach((f, i) => this.tone({ f0: f, dur: 0.32, type: 'sine', vol: 0.07, when: i * 0.07, pan: (i - 1.5) * 0.25 }));
        break;
      case 'sticker':
        // 贴贴纸：撕胶带的沙沙 + 一声轻敲
        this.noise({ dur: 0.12, vol: 0.07, filterType: 'bandpass', f0: 2600, f1: 1200, q: 1.2 });
        this.marimba(1046.5, 0.08, 0.14, 0, true);
        break;
      case 'wand':
        [783.99, 987.77, 1174.66, 1318.51, 1567.98, 2093.0].forEach((f, i) =>
          this.tone({ f0: f, dur: 0.26, type: 'sine', vol: 0.11, when: i * 0.04, pan: (i - 2.5) * 0.2 }));
        break;
      case 'hammer':
        this.tone({ f0: 420, f1: 110, dur: 0.16, type: 'triangle', vol: 0.20, attack: 0.004 });
        this.noise({ dur: 0.20, vol: 0.16, when: 0.04, filterType: 'bandpass', f0: 1400, f1: 360, q: 1.1 });
        this.marimba(523.25, 0.11, 0.12);
        break;
      // —— 章节规则 ——
      case 'beltWarn':   // 传送带反向预警：两声上行提示
        [659.25, 880].forEach((f, i) => this.tone({ f0: f, dur: 0.12, type: 'triangle', vol: 0.12, when: i * 0.14, attack: 0.004 }));
        break;
      case 'lotusFlip':  // 轻脆水花掀叶：水花过滤噪声 + 上滑音 + 脆水滴
        this.noise({ dur: 0.16, vol: 0.10, filterType: 'bandpass', f0: 1400, f1: 3200, q: 1.5, pan });
        this.tone({ f0: 380, f1: 780, dur: 0.09, type: 'sine', vol: 0.12, attack: 0.004, pan });
        this.tone({ f0: 1174.66, dur: 0.14, type: 'triangle', vol: 0.09, when: 0.04, attack: 0.003, pan });
        break;
      case 'iceKick':    // 擦边推开：短促的「嗖」
        this.noise({ dur: 0.14, vol: 0.09, filterType: 'bandpass', f0: 3200, f1: 1400, q: 1.4, pan });
        this.tone({ f0: 1320, f1: 880, dur: 0.08, type: 'sine', vol: 0.05, attack: 0.002, pan });
        break;
      case 'iceClink':   // 冰面相撞：清脆「叮」
        this.tone({ f0: 2093, dur: 0.16, type: 'sine', vol: 0.09, attack: 0.002, pan });
        this.tone({ f0: 3136, dur: 0.09, type: 'sine', vol: 0.04, when: 0.01, attack: 0.002, pan });
        break;
      case 'iceBreak':   // 碎冰：「咔啦」+ 冰碴高频
        this.noise({ dur: 0.18, vol: 0.16, filterType: 'highpass', f0: 2600, pan });
        this.tone({ f0: 1760, f1: 990, dur: 0.12, type: 'triangle', vol: 0.08, attack: 0.002, pan });
        this.tone({ f0: 2637, dur: 0.18, type: 'sine', vol: 0.05, when: 0.05, pan });
        break;
      case 'vortexWarn': // 漩涡反转预警：水流扫过 + 上行双音提示
        this.noise({ dur: 0.24, vol: 0.06, filterType: 'bandpass', f0: 700, f1: 2100, q: 1.8 });
        [587.33, 880].forEach((f, i) =>
          this.tone({ f0: f, f1: f * 1.06, dur: 0.13, type: 'triangle', vol: 0.12, when: i * 0.13, attack: 0.005 }));
        break;
      case 'firefly':    // 萤火虫照亮：一段上行琶音
        [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) => this.marimba(f, i * 0.06, 0.12, (i - 2) * 0.15, true));
        break;
      case 'twinSwap':   // 双钩交换：滑轨滑动 + 铃
        this.noise({ dur: 0.4, vol: 0.06, filterType: 'bandpass', f0: 900, f1: 1800, q: 2 });
        this.tone({ f0: 1174.66, dur: 0.22, type: 'sine', vol: 0.1, when: 0.32 });
        break;
      case 'twinPair':   // 丝带双胞胎拆分入槽：双连清脆啵咚
        this.tone({ f0: 480, f1: 760, dur: 0.075, type: 'sine', vol: 0.13, attack: 0.003, pan: -0.18 });
        this.marimba(783.99, 0.015, 0.13, -0.18);
        this.tone({ f0: 580, f1: 920, dur: 0.08, type: 'sine', vol: 0.14, when: 0.085, attack: 0.003, pan: 0.18 });
        this.marimba(1046.5, 0.10, 0.14, 0.18, true);
        break;
      case 'morph':      // 变脸团子切换形态：俏皮滑音 + 叮咚
        this.tone({ f0: 520, f1: 980, dur: 0.09, type: 'triangle', vol: 0.09, attack: 0.004 });
        this.tone({ f0: 1046.5, dur: 0.12, type: 'sine', vol: 0.11, when: 0.06, attack: 0.003, pan: -0.15 });
        this.tone({ f0: 1318.51, dur: 0.20, type: 'sine', vol: 0.12, when: 0.13, attack: 0.003, pan: 0.15 });
        break;
      case 'rankUp':     // 手账周赛晋级：温暖竖琴琶音 + 星尘尾韵
        [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1318.51].forEach((f, i) => {
          const p = (i - 3) * 0.12;
          this.tone({ f0: f, dur: 0.34, type: 'sine', vol: 0.12, when: i * 0.055, attack: 0.004, pan: p });
          this.tone({ f0: f * 2, dur: 0.18, type: 'triangle', vol: 0.045, when: i * 0.055, attack: 0.003, pan: p });
        });
        this.marimba(1046.5, 0.38, 0.16, 0, true);
        this.tone({ f0: 2093, dur: 0.42, type: 'sine', vol: 0.07, when: 0.43, attack: 0.006 });
        break;
      case 'coin':
        this.tone({ f0: PENTA[5], dur: .33, vol: .102, when: .024, attack: .005 });
        this.tone({ f0: PENTA[7] * 2, dur: .24, vol: .082, when: .13, attack: .004 });
        this.tone({ f0: PENTA[7], dur: .405, vol: .118, when: .145, attack: .009 });
        this.tone({ f0: 1567.98, dur: 0.10, type: 'sine', vol: 0.13, attack: 0.003, pan: 0.25 });
        this.tone({ f0: 2093.0, dur: 0.24, type: 'sine', vol: 0.14, when: 0.065, attack: 0.003, pan: 0.25 });
        break;
      case 'rescue':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.marimba(f, i * 0.055, 0.15, (i - 1.5) * 0.15, true));
        break;
      case 'starPop': {
        const k = Math.max(0, Math.min(2, Math.floor(arg)));
        const f = PENTA[[3, 5, 7][k]];
        const p = (k - 1) * .25;
        // 逐星抬亮泛音；前两颗收薄低八度的尾巴，给下一颗的起音腾位。
        this.tone({ f0: f, dur: .29, vol: .216, attack: .003, hold: .009 + .005 * k, pan: p });
        this.tone({ f0: f * 2, dur: .165, vol: .052 + .027 * k, when: .019, pan: p });
        this.tone({ f0: f / 2, dur: .48, vol: k === 2 ? .106 : .072, when: .055, attack: .01, pan: p });
        this.tone({ f0: f * 2, dur: .34, vol: .034 + .009 * k, when: .105, attack: .012, pan: -p });
        if (k === 2) {
          this.noise({ dur: .1, vol: .075, when: .035, f0: 2900, f1: 4900 });
          this.tone({ f0: PENTA[8], dur: .34, vol: .097, when: .0625, pan: -.24 });
          this.tone({ f0: PENTA[5] * 2, dur: .39, vol: .084, when: .125, pan: .24 });
        }
        break;
      }
      case 'win': {
        // 三声上行短号留一拍气口，卡片落下时以 C3–G3–E4–C5 的开放和弦解决。
        const down = .345;
        [0, 2, 3].forEach((n, i) => {
          const f = PENTA[n] / 2, when = i * .095;
          this.tone({ f0: f, when, dur: .235, type: 'triangle', vol: .185 + i * .025, attack: .012, hold: .024 });
          this.tone({ f0: f * 2, when, dur: .175, vol: .103, attack: .009, hold: .016 });
        });
        this.noise({ dur: .19, vol: .09, when: .15, attack: .14, f0: 900, f1: 3800 });
        this.thump(down, .27);
        this.noise({ dur: .16, vol: .15, when: down, attack: .002, f0: 5100, f1: 2300 });
        [PENTA[0] / 4, PENTA[3] / 4, PENTA[2] / 2, PENTA[0]].forEach((f, i) => {
          const when = down + i * .006, pan = (i - 1.5) * .18;
          this.tone({ f0: f, when, dur: .46, vol: i === 3 ? .245 : .153, attack: .022, hold: .07, pan });
          this.tone({ f0: f, when, dur: .22, type: 'sawtooth', filterType: 'lowpass', filterFreq: 1900,
            vol: .085, attack: .008, hold: .021, pan });
        });
        this.tone({ f0: PENTA[5], when: down + .021, dur: .34, vol: .12, attack: .013 });
        // 主音的两次短反射在团子出场前退到后面，不拖进星星。
        this.tone({ f0: PENTA[0], when: .446, dur: .44, vol: .062, attack: .028, pan: -.24 });
        this.tone({ f0: PENTA[0] / 2, when: .498, dur: .39, vol: .038, attack: .026, pan: .24 });
        break;
      }
      case 'winDoll':
        this.tone({ f0: PENTA[2] / 2, f1: PENTA[2], dur: .128, vol: .26, attack: .013 });
        this.tone({ f0: PENTA[2], when: .034, dur: .13, vol: .122, attack: .013 });
        break;
      case 'winConfetti':
        // 同一个立体声片段里的两侧纸炮；错开起音，宽带低中频给星铃让位。
        for (const side of [-1, 1]) {
          const when = side < 0 ? 0 : .03;
          this.noise({ when, dur: .108, vol: .54, attack: .002, f0: 575, f1: 130, q: .55, pan: side });
          this.noise({ when, dur: .04, vol: .155, attack: .001, f0: 4400, f1: 2400, q: .7, pan: side });
        }
        break;
      case 'winCoin': {
        const f = PENTA[[5, 7, 8, 9][Math.max(0, Math.min(3, Math.floor(arg)))]];
        this.tone({ f0: f, dur: .103, vol: .21, attack: .003 });
        this.tone({ f0: f * 2, dur: .052, vol: .077, attack: .002 });
        break;
      }
      case 'winCash':
        [0, .021, .038, .061].forEach((when, i) => {
          this.noise({ when, dur: .065, vol: .19, attack: .002, f0: 5200, f1: 2400 });
          this.tone({ when, f0: PENTA[[8, 7, 5, 3][i]] * 2, dur: .078, vol: .116, attack: .002 });
        });
        break;
      case 'winBadge': {
        // 首通上行八度、纪录切分、三星高音回落；统一在 C 上收束。
        const steps = arg === 0 ? [0, 2, 3, 5] : arg === 1 ? [3, 4, 5] : [7, 8, 5];
        steps.forEach((n, i) => {
          const when = .045 + i * (arg === 0 ? .073 : .095), last = i === steps.length - 1;
          const f = PENTA[n];
          const hold = last && arg !== 1 ? .046 : .009;
          this.tone({ f0: f, when, dur: last ? .409 : .18, vol: .172, attack: .008, hold });
          this.tone({ f0: f / 2, when, dur: last ? .36 : .155, vol: .133, type: 'triangle', attack: .01, hold });
          if (last && arg !== 1) {
            this.tone({ f0: PENTA[3] / 2, when, dur: .32, vol: .112, attack: .015 });
            this.tone({ f0: PENTA[2], when, dur: .31, vol: .092, attack: .012 });
            this.tone({ f0: f * 2, when: when + .052, dur: .3, vol: .08, pan: .24 });
          }
        });
        break;
      }
      case 'fail':
        [4, 3, 2, 0].forEach((n, i) =>
          this.tone({ f0: PENTA[n] / 2, dur: i === 3 ? .49 : .32, vol: .162, when: i * .14, attack: .018 }));
        this.tone({ f0: PENTA[2] / 2, dur: .42, vol: .075, when: .49, attack: .027 });
        break;
      case 'crisis':
        [3, 2, 3, 2].forEach((n, i) =>
          this.tone({ f0: PENTA[n], dur: .15, vol: .147, when: i * .105 + (i > 1 ? .04 : 0), attack: .007 }));
        this.thump(0, .14);
        break;
      case 'feverOn':
        // 先渐强再撞击，避免一开始就把气浪和低鼓一起打完。
        this.noise({ dur: .33, vol: .168, attack: .231, f0: 460, f1: 4900, q: .9 });
        PENTA.slice(0, 6).forEach((f, i) => this.tone({ f0: f, dur: .16, vol: .094 + .012 * i, when: i * .041, pan: (i - 2.5) * .16 }));
        this.thump(.25, .24);
        this.noise({ dur: .115, vol: .132, attack: .002, f0: 3800, f1: 1600, when: .25 });
        [3, 5, 7, 8].forEach((n, i) => this.tone({ f0: PENTA[n], dur: .445, vol: .136, when: .251 + i * .016, pan: (i - 1.5) * .21 }));
        this.tone({ f0: PENTA[5] * 2, dur: .38, vol: .089, when: .375 });
        break;
      case 'feverOff':
        [5, 3, 0].forEach((n, i) => this.tone({ f0: PENTA[n], dur: .25, vol: .138 - i * .018, when: i * .082, attack: .012 }));
        break;
      case 'clear':
        [2, 3, 5].forEach((n, i) => this.marimba(PENTA[n], i * .0625, .196, (i - 1) * .16, i === 2));
        this.noise({ dur: .15, vol: .114, when: .12, f0: 2300, f1: 4700 });
        this.tone({ f0: PENTA[0], dur: .49, vol: .134, when: .125 });
        this.tone({ f0: PENTA[3], dur: .43, vol: .093, when: .208, attack: .014 });
        break;
      case 'reel': {
        // 齿轮轻触后有一声更低的回扣，重物的咬合时间更长。
        const w = Math.max(.5, Math.min(3, arg || 1));
        const f = 700 / Math.sqrt(w);
        this.tone({ f0: f, f1: f * .61, dur: .022 + .009 * w, type: 'triangle', vol: .076, attack: .0015, pan });
        this.noise({ f0: f * 2.8, f1: f, dur: .023, vol: .063, attack: .001, when: .011, pan });
        break;
      }
      case 'heart': {
        const urgency = Math.min(2, Math.max(0, arg));
        [0, .14 - urgency * .018].forEach((when, i) => {
          const vol = (.146 + urgency * .022) * (i ? .68 : 1);
          const f = 116 - i * 15;
          this.tone({ f0: f, f1: 56, dur: .156, vol, when, attack: .007 });
          this.tone({ f0: f * 2, f1: 112, dur: .156, vol: vol * .48, when, attack: .007 });
        });
        break;
      }
      case 'bonusTick': {
        // 每三声上一级，同一级内以泛音渐亮连接，25 个变体保持不同。
        const i = Math.floor(Math.min(24, Math.max(0, arg)));
        const f = PENTA[1 + Math.floor(i / 3)];
        this.tone({ f0: f, dur: .071, vol: .118, attack: .003, pan: .16 });
        this.tone({ f0: f * 2, dur: .045, vol: .02 + .011 * (i % 3), attack: .002, pan: .16 });
        break;
      }
    }
  }
}

/** 震动（微信/抖音小游戏走 vibrateShort，Web 走 navigator.vibrate；静音/降动效关闭且 35ms 节流） */
export function buzz(ms: number): void {
  if (REDUCED_MOTION || buzzMuted) return;
  const now = Date.now();
  if (now - lastBuzzAt < 35) return;
  lastBuzzAt = now;
  try {
    const g = globalThis as unknown as {
      wx?: { vibrateShort?: (opts: { type: 'light' | 'medium' | 'heavy' }) => void };
      tt?: { vibrateShort?: (opts?: { type?: 'light' | 'medium' | 'heavy' }) => void };
      navigator?: { vibrate?: (ms: number) => boolean };
    };
    const type: 'light' | 'medium' | 'heavy' = ms <= 18 ? 'light' : ms <= 35 ? 'medium' : 'heavy';
    if (g.wx?.vibrateShort) { g.wx.vibrateShort({ type }); return; }
    if (g.tt?.vibrateShort) { g.tt.vibrateShort({ type }); return; }
    g.navigator?.vibrate?.(ms);
  } catch { /* 部分浏览器或平台禁止调用，忽略 */ }
}
