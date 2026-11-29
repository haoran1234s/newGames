/**
 * 音效引擎：开心消消乐级多汁 WebAudio 合成（零外部音频依赖，无 BGM）
 *  - 母带管线：masterGain → DynamicsCompressorNode（防爆音/破音）→ destination
 *  - 乐器原语：马林巴（弯音木槌+木质泛音）、水晶风铃（高八度泛音+柔长尾音）、滤波噪声（水花/礼花/碎石）
 *  - 情绪阶梯：C 大调五声音阶 10 阶连升，随连击自动叠加和声、风铃星尘、彩带脆响与立体声声像
 *  - 静音管理：支持持久化至 storage（键 tt_muted），小游戏无 WebAudio 时安全静默
 */
import type { KVStorage, SfxName } from '../core/game-core';

type AudioCtor = new () => AudioContext;

/** C 大调五声音阶 10 阶频率（C5 ~ A6），天然悦耳不刺耳 */
const PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0];
const MUTE_KEY = 'tt_muted';

interface ToneOpts {
  f0: number;
  f1?: number;
  dur: number;
  type?: OscillatorType;
  vol?: number;
  when?: number;
  attack?: number;
  pan?: number;
  filterType?: BiquadFilterType;
  filterFreq?: number;
}

interface NoiseOpts {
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

/** WebAudio 合成播放器（环境不支持时静默） */
export class Sfx {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private storage?: KVStorage;
  muted = false;

  constructor(storage?: KVStorage) {
    this.storage = storage;
    this.muted = this.readMuted();
    const g = globalThis as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
    const Ctor = g.AudioContext ?? g.webkitAudioContext;
    try {
      this.ac = Ctor ? new Ctor() : null;
      if (this.ac) {
        const master = this.ac.createGain();
        master.gain.value = 0.85;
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
      this.ac = null;
      this.master = null;
    }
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

  /** 设置并持久化静音状态 */
  setMuted(v: boolean): void {
    this.muted = v;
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

  /** 浏览器要求用户交互后才能出声：在首次点击时调用 */
  resume(): void {
    if (this.ac?.state === 'suspended') void this.ac.resume?.();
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
    const vol = Math.max(0.002, o.vol ?? 0.16);

    const osc = ac.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(20, o.f0), now);
    if (o.f1 !== undefined && o.f1 > 0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), now + dur);
    }

    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + atk);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    if (o.filterType) {
      const flt = ac.createBiquadFilter();
      flt.type = o.filterType;
      flt.frequency.setValueAtTime(o.filterFreq ?? 1800, now);
      osc.connect(flt).connect(gain).connect(dest);
    } else {
      osc.connect(gain).connect(dest);
    }
    osc.start(now);
    osc.stop(now + dur + 0.02);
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
    gain.gain.linearRampToValueAtTime(o.vol ?? 0.12, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(flt).connect(gain).connect(dest);
    src.start(now);
    src.stop(now + dur + 0.02);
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

  /** 播放指定音效（支持参数与立体声声像 pan ∈ [-1, 1]） */
  play(name: SfxName, arg = 0, pan = 0): void {
    if (this.muted || !this.ac || !this.master) return;
    this.resume();
    switch (name) {
      case 'tap':
        this.tone({ f0: 640, f1: 390, dur: 0.055, type: 'triangle', vol: 0.12, attack: 0.003, pan });
        this.tone({ f0: 1180, dur: 0.025, type: 'sine', vol: 0.06, attack: 0.002, pan });
        break;
      case 'drop':
        this.tone({ f0: 660, f1: 340, dur: 0.22, type: 'sine', vol: 0.11, attack: 0.008, pan });
        this.noise({ dur: 0.14, vol: 0.04, filterType: 'bandpass', f0: 1400, f1: 600, q: 1.8, pan });
        break;
      case 'splash':
        this.noise({ dur: 0.18, vol: 0.11, filterType: 'bandpass', f0: 950, f1: 2400, q: 1.6, pan });
        this.tone({ f0: 360, f1: 680, dur: 0.09, type: 'sine', vol: 0.11, when: 0.02, pan });
        this.tone({ f0: 520, f1: 860, dur: 0.08, type: 'sine', vol: 0.08, when: 0.07, pan: pan + 0.12 });
        break;
      case 'clamp':
        this.tone({ f0: 340, f1: 640, dur: 0.08, type: 'sine', vol: 0.15, attack: 0.005, pan });
        this.tone({ f0: 1046.5, dur: 0.09, type: 'triangle', vol: 0.10, when: 0.03, pan });
        break;
      case 'grab':
        this.marimba(523.25, 0, 0.15, pan);
        this.marimba(659.25, 0.065, 0.16, pan);
        break;
      case 'miss':
        this.tone({ f0: 290, f1: 170, dur: 0.18, type: 'triangle', vol: 0.09, attack: 0.01, filterType: 'lowpass', filterFreq: 900, pan });
        break;
      case 'deposit':
        this.tone({ f0: 540, f1: 820, dur: 0.09, type: 'sine', vol: 0.13, attack: 0.004, pan });
        this.marimba(880, 0.02, 0.13, pan);
        break;
      case 'pairHint': {
        const p = ((Math.max(0, Math.min(6, arg)) / 6) * 2 - 1) * 0.45;
        this.tone({ f0: 1318.51, dur: 0.12, type: 'sine', vol: 0.09, when: 0.04, pan: p });
        this.tone({ f0: 1567.98, dur: 0.18, type: 'sine', vol: 0.10, when: 0.11, pan: p });
        break;
      }
      case 'eliminate': {
        const combo = Math.max(1, arg || 1);
        const step = Math.min(combo - 1, PENTA.length - 1);
        const root = PENTA[step];
        const third = PENTA[Math.min(step + 2, PENTA.length - 1)];
        const fifth = PENTA[Math.min(step + 4, PENTA.length - 1)];
        const hi = PENTA[Math.min(step + 5, PENTA.length - 1)];
        // 清脆水泡啵声瞬态
        this.tone({ f0: root * 0.85, f1: root * 1.35, dur: 0.06, type: 'sine', vol: 0.12, pan });
        // 1~3 音上行马林巴琶音（2 连以上点亮水晶风铃泛音）
        this.marimba(root, 0, 0.18, pan - 0.12, combo >= 2);
        this.marimba(third, 0.055, 0.17, pan, combo >= 2);
        this.marimba(fifth, 0.11, 0.19, pan + 0.12, combo >= 2);
        // 3 连以上：风铃星尘错落散开
        if (combo >= 3) {
          this.tone({ f0: hi * 2, dur: 0.36, type: 'sine', vol: 0.09, when: 0.14, pan: pan - 0.28 });
          this.tone({ f0: fifth * 2, dur: 0.38, type: 'sine', vol: 0.09, when: 0.19, pan: pan + 0.28 });
        }
        // 4 连以上：饱满和弦 + 彩带酥脆声
        if (combo >= 4) {
          this.marimba(hi, 0.16, 0.18, pan, true);
          this.noise({ dur: 0.14, vol: 0.08, when: 0.12, filterType: 'highpass', f0: 2600, q: 1.0, pan });
        }
        // 5 连及以上：高音风铃瀑布欢呼
        if (combo >= 5) {
          [0, 1, 2, 3].forEach(k => {
            const f = PENTA[Math.min(step + 3 + k, PENTA.length - 1)] * 2;
            this.tone({ f0: f, dur: 0.32, type: 'sine', vol: 0.075, when: 0.18 + k * 0.045, pan: (k % 2 ? 0.35 : -0.35) });
          });
        }
        break;
      }
      case 'progressHit': {
        const f = PENTA[Math.min(5 + (arg || 0), PENTA.length - 1)];
        this.tone({ f0: f, dur: 0.16, type: 'sine', vol: 0.10, attack: 0.004, pan: -0.1 });
        this.tone({ f0: f * 2, dur: 0.14, type: 'triangle', vol: 0.05, attack: 0.004, pan: -0.1 });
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
        [783.99, 987.77, 1174.66, 1567.98].forEach((f, i) =>
          this.tone({ f0: f, dur: 0.22, type: 'sine', vol: 0.13, when: i * 0.05, pan: (i - 1.5) * 0.18 }));
        break;
      case 'tick':
        this.tone({ f0: 1046.5, dur: 0.05, type: 'triangle', vol: 0.075, attack: 0.003, pan: 0.35 });
        break;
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
      case 'wand':
        [783.99, 987.77, 1174.66, 1318.51, 1567.98, 2093.0].forEach((f, i) =>
          this.tone({ f0: f, dur: 0.26, type: 'sine', vol: 0.11, when: i * 0.04, pan: (i - 2.5) * 0.2 }));
        break;
      case 'hammer':
        this.tone({ f0: 420, f1: 110, dur: 0.16, type: 'triangle', vol: 0.20, attack: 0.004 });
        this.noise({ dur: 0.20, vol: 0.16, when: 0.04, filterType: 'bandpass', f0: 1400, f1: 360, q: 1.1 });
        this.marimba(523.25, 0.11, 0.12);
        break;
      case 'coin':
        this.tone({ f0: 1567.98, dur: 0.10, type: 'sine', vol: 0.13, attack: 0.003, pan: 0.25 });
        this.tone({ f0: 2093.0, dur: 0.24, type: 'sine', vol: 0.14, when: 0.065, attack: 0.003, pan: 0.25 });
        break;
      case 'rescue':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.marimba(f, i * 0.055, 0.15, (i - 1.5) * 0.15, true));
        break;
      case 'starPop': {
        const k = Math.max(0, Math.min(2, arg));
        const base = [783.99, 987.77, 1174.66][k];
        this.marimba(base, 0, 0.18, (k - 1) * 0.25, true);
        this.tone({ f0: base * 1.5, dur: 0.25, type: 'sine', vol: 0.11, when: 0.04, pan: (k - 1) * 0.25 });
        if (k === 2) this.noise({ dur: 0.16, vol: 0.07, when: 0.05, filterType: 'highpass', f0: 2800 });
        break;
      }
      case 'win':
        [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) =>
          this.marimba(f, i * 0.08, 0.17, (i % 2 ? 0.2 : -0.2), i >= 3));
        this.noise({ dur: 0.24, vol: 0.09, when: 0.24, filterType: 'highpass', f0: 2400 });
        break;
      case 'fail':
        [440, 392, 349.23, 293.66].forEach((f, i) =>
          this.tone({ f0: f, dur: 0.24, type: 'triangle', vol: 0.11, when: i * 0.12, filterType: 'lowpass', filterFreq: 1100 }));
        break;
    }
  }
}

/** 震动（Web：navigator.vibrate；小游戏平台后续接 wx/tt.vibrateShort） */
export function buzz(ms: number): void {
  try {
    (globalThis as unknown as { navigator?: { vibrate?: (ms: number) => boolean } }).navigator?.vibrate?.(ms);
  } catch { /* 部分浏览器禁止调用，忽略 */ }
}
