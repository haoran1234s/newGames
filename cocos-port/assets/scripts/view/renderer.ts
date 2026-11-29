/**
 * 表现层：奶油手账风 + 方案 A「手账糖果屋 · 多巴胺甜点弹跳风」动画闭环
 *  - 团子 / 障碍物 / 道具 / 钩子 / 池框 / 背景：使用导出的精灵（art/manifest.json）
 *  - 卡片、按钮、HUD、槽位、四件套道具、静音章、粒子、飞珠、夸奖印章：通过 Ctx2D 绘制
 *  - 特效状态由核心事件驱动，且做了数量上限与 prefers-reduced-motion 降级
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { CONFIG, LEVELS, ITEMS, PROPS, PROP_IDS, slotX } from '../core/game-core';
import type { ClawGame, PondItem, GameEvent, ItemId, PropId, MergePoint, SceneName, KVStorage, ClawStateName } from '../core/game-core';
import { PAL, CONFETTI, PRAISE_TIERS, REF_R, SLOT_R, MERGE_T } from './theme';
import { Sfx, buzz } from './audio';

/* ------------------------------ 缓动与工具 ------------------------------ */
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const clamp01 = (t: number) => clamp(t, 0, 1);
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInCubic = (t: number) => t * t * t;
const easeOutQuart = (t: number) => 1 - (1 - t) ** 4;
const easeOutBack = (t: number) => { const c = 1.70158; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };
const easeOutBounce = (t: number) => {
  const n1 = 7.5625, d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) { const u = t - 1.5 / d1; return n1 * u * u + 0.75; }
  if (t < 2.5 / d1) { const u = t - 2.25 / d1; return n1 * u * u + 0.9375; }
  const u = t - 2.625 / d1; return n1 * u * u + 0.984375;
};
const easeOutElastic = (t: number) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
};
/** 阻尼弹簧：t 为事件发生后的秒数 */
const spring = (t: number, amp = 0.25) => amp * Math.exp(-7 * t) * Math.cos(22 * t);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** 二阶动力学弹簧（f 频率 Hz，z 阻尼，r 初始响应） */
class Spring1D {
  private xp: number;
  y: number;
  private yd = 0;
  private k1: number;
  private k2: number;
  private k3: number;

  constructor(f: number, z: number, r: number, x0 = 0) {
    const pf = Math.max(0.01, f);
    this.k1 = z / (Math.PI * pf);
    this.k2 = 1 / ((2 * Math.PI * pf) ** 2);
    this.k3 = (r * z) / (2 * Math.PI * pf);
    this.xp = x0;
    this.y = x0;
  }

  reset(x0 = 0): void {
    this.xp = x0;
    this.y = x0;
    this.yd = 0;
  }

  update(dt: number, x: number): number {
    const h = Math.min(dt, 0.05);
    if (h <= 0) return this.y;
    const xd = (x - this.xp) / h;
    this.xp = x;
    const k2Stable = Math.max(this.k2, (h * h) / 2 + (h * this.k1) / 2, h * this.k1);
    this.y += h * this.yd;
    this.yd += h * (x + this.k3 * xd - this.y - this.k1 * this.yd) / k2Stable;
    return this.y;
  }
}
const LW = 2;
/** 粒子上限，防止高连击下节点池与 draw call 暴涨 */
const MAX_PARTICLES = 140;
/** 系统「减少动态效果」 */
const REDUCED = (() => {
  try {
    const mm = (globalThis as unknown as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
    return mm?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch { return false; }
})();

/** 团子主体色（复活/消除粒子颜色） */
const DOLL_BODY: Partial<Record<ItemId, string>> = {
  cat: '#FFF3E4', rabbit: '#CFCBE0', bear: '#DCEEFF', strawberry: '#FFB7C9', shiba: '#F7B24A', unicorn: '#E8D5FF',
};

/* ------------------------------ 特效实体 ------------------------------ */
type ParticleShape = 'rect' | 'heart' | 'star' | 'dot' | 'shard';
interface Particle {
  x: number; y: number; vx: number; vy: number; gravity: number;
  life: number; maxLife: number; color: string; shape: ParticleShape; size: number; spin: number;
}
interface FloatText { x: number; y: number; text: string; color: string; size: number; life: number; maxLife: number }
interface Ring { x: number; y: number; maxR: number; color: string; width: number; life: number; maxLife: number }
interface Ripple { x: number; y: number; life: number; maxLife: number }
interface Trail { x: number; y: number; life: number; maxLife: number; color: string }
interface Bubble { x: number; y: number; r: number; vy: number; ph: number }
interface Merge {
  pts: MergePoint[]; cx: number; cy: number; mult: number; t: number; done: boolean; source?: 'match' | 'wand';
  /** 这次消除发生在狂热中 */
  fever?: boolean;
  /** 吸拢动画放完后要盖的大字印章（优先于连击夸奖） */
  banner?: 'fever' | 'clear';
}
/** 三消飞向顶部进度条的流光星珠 */
interface FlyOrb {
  sx: number; sy: number; cx: number; cy: number; tx: number; ty: number;
  delay: number; t: number; dur: number; color: string; idx: number; trail: [number, number][];
  /** 安静模式：到达时只让分数弹一下，不触发进度条撞击反馈 */
  quiet?: boolean;
}
/** 爆裂瞬间 4 芒星闪白 */
interface FlashStar { x: number; y: number; maxR: number; color: string; life: number; maxLife: number }
/** 连击手账夸奖印章 */
interface PraiseBanner { text: string; bg: string; tilt: number; t: number; dur: number; stamped: boolean }
/** 魔法棒发射的星轨弧线 */
interface WandArc { sx: number; sy: number; tx: number; ty: number; life: number; maxLife: number; dustAcc: number }
/** 魔法棒锁定目标光环 */
interface WandTargetRing { x: number; y: number; life: number; maxLife: number }
/** 清障锤砸落演出 */
interface HammerStrike { x: number; y: number; t: number; dur: number; hitDone: boolean }
/** 强力抓按钮飞向爪头的充能流光 */
interface ChargeOrb { sx: number; sy: number; cx: number; cy: number; t: number; dur: number; delay: number }
/** 洗牌池塘水波漩涡 */
interface ShuffleVortex { x: number; y: number; life: number; maxLife: number }
/** 物品的挤压回弹计时与闪白 */
interface ItemFx { sqT: number; flash: number }
/** 多阶段漫画风红色爆炸动画 */
interface ExplosionFx { x: number; y: number; r: number; t: number; dur: number; seed: number }
/** 柔和全屏闪光 */
interface ScreenFlash { color: string; life: number; maxLife: number; alpha: number }

/** 按钮（坐标与原型一致，点击判定共用） */
export interface Button { x: number; y: number; w: number; h: number; label: string; icon?: 'tv' }
/** 矩形点击区域 */
export interface Rect { x: number; y: number; w: number; h: number }
/** 第 i 个局内道具按钮矩形（4 件套横向等距排布，i=0 中心 (53, 552) 兼容点击脚本） */
export const PROP_BTN = (i: number): Rect => ({ x: 12 + i * 90, y: 536, w: 82, h: 32 });
/** 右上角手账静音章矩形（按场景自动避让 HUD 与按钮） */
export const MUTE_BTN = (scene: SceneName): Rect => (
  scene === 'menu' || scene === 'levels' || scene === 'shop'
    ? { x: 326, y: 24, w: 36, h: 36 }
    : { x: 330, y: 204, w: 32, h: 32 }
);
/** 小卖部第 i 张报价卡片矩形 */
export const SHOP_CARD = (i: number): Rect => ({ x: 40, y: 140 + i * 104, w: 295, h: 92 });

export const BTN: Record<string, Button> = {
  start: { x: CONFIG.W / 2 - 90, y: 430, w: 180, h: 54, label: '开始游戏' },
  levelsBack: { x: CONFIG.W / 2 - 70, y: 560, w: 140, h: 44, label: '返回' },
  next: { x: CONFIG.W / 2 - 90, y: 400, w: 180, h: 50, label: '下一关' },
  retry: { x: CONFIG.W / 2 - 90, y: 462, w: 180, h: 44, label: '重玩本关' },
  winMenu: { x: CONFIG.W / 2 - 90, y: 516, w: 180, h: 40, label: '选关' },
  revive: { x: CONFIG.W / 2 - 90, y: 386, w: 180, h: 50, label: '看广告复活', icon: 'tv' },
  failRetry: { x: CONFIG.W / 2 - 90, y: 448, w: 180, h: 44, label: '重新开始' },
  failMenu: { x: CONFIG.W / 2 - 90, y: 502, w: 180, h: 40, label: '选关' },
  shopAd: { x: CONFIG.W / 2 - 110, y: 478, w: 220, h: 44, label: '看广告免费领 1 个', icon: 'tv' },
  shopStart: { x: CONFIG.W / 2 - 90, y: 534, w: 180, h: 50, label: '开始下一关' },
  rescueWand: { x: CONFIG.W / 2 - 90, y: 332, w: 180, h: 42, label: '用魔法棒消一组' },
};
/** 选关圆钮中心（5 列 × 6 行，共 30 关） */
export const levelButtonCenter = (i: number): [number, number] => [47 + (i % 5) * 70, 168 + Math.floor(i / 5) * 65];

type LabelOpts = TextOpts;

export class Renderer {
  readonly sfx: Sfx;
  private particles: Particle[] = [];
  private texts: FloatText[] = [];
  private rings: Ring[] = [];
  private ripples: Ripple[] = [];
  private trail: Trail[] = [];
  private bubbles: Bubble[] = [];
  private merges: Merge[] = [];
  private orbs: FlyOrb[] = [];
  private flashStars: FlashStar[] = [];
  private wandArcs: WandArc[] = [];
  private wandTargetRings: WandTargetRing[] = [];
  private hammers: HammerStrike[] = [];
  private chargeOrbs: ChargeOrb[] = [];
  private vortices: ShuffleVortex[] = [];
  private explosions: ExplosionFx[] = [];
  private screenFlash: ScreenFlash | null = null;
  private fuseSparkAcc = 0;
  private praise: PraiseBanner | null = null;
  private slotKick: number[] = Array(CONFIG.traySlots).fill(9);
  private slotRipple: number[] = Array(CONFIG.traySlots).fill(9);
  private btnKick = new Map<string, number>();
  private itemFx = new WeakMap<PondItem, ItemFx>();
  private itemVel = new WeakMap<PondItem, { x: number; y: number; vx: number; vy: number }>();
  private sceneT = 0;
  private sceneFadeT = 0;
  private prevScene: SceneName = 'menu';
  private displayScore = 0;
  private displayCoins = 0;
  private prevCoins = -1;
  private coinBumpT = 9;
  private shopSoldPrev: boolean[] = [];
  private shopStampT: number[] = [9, 9, 9];
  private prevTipY = 0;
  private prevGrabY = 0;
  private prevClawX = CONFIG.W / 2;
  private prevClawState: ClawStateName = 'SWING';
  private clawTiltSpring = new Spring1D(3.2, 0.42, 0.8, 0);
  private dropKickT = 9;
  private missBumpT = 9;
  private sweatDropAcc = 0;
  private prevCombo = 0;
  private comboPopT = 9;
  private comboFlashT = 0;
  private barSweepT = 9;
  private deliverTrailAcc = 0;
  private legendDustAcc = 0;
  private trayCheerT = 0;
  private barPulseT = 9;
  private barShine = 0;
  private scoreBumpT = 9;
  private panelKickT = 9;
  private toast: { text: string; life: number } | null = null;
  /** 持续性情绪层的节拍累计：收线棘轮音 / 心跳 / 狂热节奏与金星 / 过关结算计数音与欢呼 */
  private reelAcc = 9;
  private heartAcc = 9;
  private feverBeatAcc = 0;
  private feverBeatN = 0;
  private feverStarAcc = 0;
  private bonusTickAcc = 0;
  private bonusTickN = 0;
  private cheerAcc = 0;

  constructor(private readonly ctx: Ctx2D, private readonly game: ClawGame, storage?: KVStorage) {
    this.sfx = new Sfx(storage);
  }

  /* ============================ 交互反馈 ============================ */
  /** 按钮按下弹性回弹 + 迷你奶油星屑（silent=true 时不发 tap 音） */
  pressBtn(key: string, cx: number, cy: number, silent = false): void {
    this.btnKick.set(key, 0);
    if (!silent) this.sfx.play('tap');
    this.burst(cx, cy, [PAL.butter, PAL.coral, '#FFFFFF'], REDUCED ? 3 : 6, 'star');
  }

  private btnScale(key: string): number {
    const t = this.btnKick.get(key);
    if (t === undefined || t >= 0.28 || REDUCED) return 1;
    // 前 60ms 快速压缩到 0.91，随后弹簧回弹至 1.0
    if (t < 0.06) return 1 - 0.09 * (t / 0.06);
    return 1 - spring(t - 0.06, 0.14);
  }

  /* ============================ 事件 → 特效 ============================ */
  onEvent(e: GameEvent): void {
    switch (e.type) {
      case 'sfx':
        if (e.name === 'explode' && e.arg !== undefined) {
          const pan = ((e.arg / CONFIG.W) * 2 - 1) * 0.55;
          this.sfx.play(e.name, 0, pan);
        } else {
          this.sfx.play(e.name, e.arg);
        }
        break;
      case 'buzz': buzz(e.ms); break;
      case 'burst': {
        const presets: Record<string, [string | string[], number, ParticleShape]> = {
          puffer: [['#FF4D5E', '#E5394D', '#FF8F4C', '#FFD873', '#FFFFFF'], 28, 'shard'],
          clock: [[PAL.butter, PAL.gold, '#FFFFFF'], 14, 'star'],
          land: ['#FFFFFF', 5, 'dot'],
          winConfetti: [CONFETTI, 28, 'rect'],
          winHearts: [PAL.coral, 12, 'heart'],
          revive: [(e.item && DOLL_BODY[e.item.typeId]) ?? '#FFFFFF', 10, 'star'],
          hammer: [['#8A6A5A', '#C8BEB4', PAL.gold, '#FFFFFF'], 16, 'shard'],
          wand: [[PAL.gold, PAL.berry, PAL.lavender, '#FFFFFF'], 18, 'star'],
        };
        const [color, n, shape] = presets[e.preset];
        if (e.preset === 'hammer') {
          this.hammers.push({ x: e.x, y: e.y, t: 0, dur: 0.38, hitDone: false });
          break;
        }
        this.burst(e.x, e.y, color, n, shape);
        if (e.preset === 'puffer') {
          this.explosions.push({ x: e.x, y: e.y, r: e.item?.r ?? 18, t: 0, dur: 0.72, seed: Math.random() * 6.28 });
          this.flashStars.push({ x: e.x, y: e.y, maxR: 56, color: '#FFF4C2', life: 0.26, maxLife: 0.26 });
          this.burst(e.x, e.y, ['#FF4D5E', '#FF8F4C', '#FFD873', '#FFFFFF'], 12, 'star', 240);
          this.burst(e.x, e.y, ['#FF4D5E', '#E5394D', '#FFB3BD'], 8, 'dot', 180);
          this.addRipple(e.x, e.y);
          this.screenFlash = { color: '#FF4D5E', life: 0.24, maxLife: 0.24, alpha: REDUCED ? 0.1 : 0.24 };
        }
        break;
      }
      case 'ring':
        if (e.preset === 'puffer') {
          this.addRing(e.x, e.y, 124, '#E5394D', 7);
          this.addRing(e.x, e.y, 88, '#FF8F4C', 4.5);
          this.addRing(e.x, e.y, 52, '#FFFFFF', 3);
        } else if (e.preset === 'hammer') {
          // 交由 HammerStrike 砸落瞬间触发冲击波
        } else this.addRing(e.x, e.y, 44, '#F6C453', 3.5);
        break;
      case 'ripple': this.addRipple(e.x, e.y); break;
      case 'text': {
        const styles: Record<string, [string, number]> = {
          score: [PAL.scoreInk, 18], scoreBig: [PAL.scoreInk, 23], combo: [PAL.ink, 16],
          rock: [PAL.ink2, 14], time: [PAL.timeInk, 20], boom: [PAL.danger, 24],
        };
        const [color, size] = styles[e.style];
        this.texts.push({ x: e.x, y: e.y, text: e.text, color, size, life: 1.1, maxLife: 1.1 });
        break;
      }
      case 'hookHit': {
        this.fxOf(e.item).sqT = 0;
        this.fxOf(e.item).flash = 0.12;
        const rarity = e.item.type.rarity;
        if (rarity === 'rare' || rarity === 'legend') {
          const c = rarity === 'legend' ? PAL.gold : PAL.coral;
          this.addRing(e.item.x, e.item.y, rarity === 'legend' ? 46 : 34, c, 3.5);
          this.burst(e.item.x, e.item.y, [c, '#FFFFFF'], 8, 'star');
        }
        break;
      }
      case 'slotKick':
        this.slotKick[e.idx] = 0;
        if (e.idx > 0) this.slotRipple[e.idx - 1] = 0;
        if (e.idx < CONFIG.traySlots - 1) this.slotRipple[e.idx + 1] = 0;
        break;
      case 'merge':
        this.merges.push({ pts: e.pts, cx: e.cx, cy: e.cy, mult: e.mult, t: 0, done: false, source: e.source, fever: e.fever });
        if (e.source === 'wand') {
          const b = PROP_BTN(PROP_IDS.indexOf('wand'));
          this.wandArcs.push({ sx: b.x + b.w / 2, sy: b.y, tx: e.cx, ty: e.cy, life: 0.38, maxLife: 0.38, dustAcc: 0 });
          e.pts.forEach(p => {
            this.wandTargetRings.push({ x: p.x, y: p.y, life: 0.42, maxLife: 0.42 });
          });
        }
        break;
      case 'toast': this.toast = { text: e.text, life: 1.6 }; break;
      case 'prop': {
        const i = PROP_IDS.indexOf(e.id);
        if (i >= 0) {
          const b = PROP_BTN(i);
          this.burst(b.x + b.w / 2, b.y + b.h / 2, [PAL.gold, PAL.coral, PAL.mintSpark], 10, 'star');
        }
        if (e.id === 'power') {
          const b = PROP_BTN(PROP_IDS.indexOf('power'));
          const sx = b.x + b.w / 2, sy = b.y + b.h / 2;
          const tx = this.game.claw.x, ty = this.game.claw.y + 8;
          for (let k = 0; k < 3; k++) {
            this.chargeOrbs.push({
              sx, sy, cx: (sx + tx) * 0.5 + (k - 1) * 56, cy: (sy + ty) * 0.5,
              t: 0, dur: 0.28, delay: k * 0.05,
            });
          }
          this.addRing(tx, ty, 42, PAL.gold, 4);
        } else if (e.id === 'shuffle') {
          const cx = (CONFIG.pond.x0 + CONFIG.pond.x1) / 2;
          const cy = (CONFIG.pond.y0 + CONFIG.pond.y1) / 2;
          this.vortices.push({ x: cx, y: cy, life: 0.52, maxLife: 0.52 });
          this.addRing(cx, cy, 120, PAL.mintSpark, 4);
          this.addRing(cx, cy, 78, '#FFFFFF', 3);
          this.spray(cx, cy, -Math.PI, 0, 40, 120, ['#FFFFFF', PAL.mintSpark, PAL.mint], 8, 'dot', -90);
        }
        break;
      }
      case 'fever': {
        // 进入狂热的大字印章等这次消除的吸拢动画放完再盖（否则会被连击夸奖顶掉）
        if (!e.on) break;
        const last = this.merges[this.merges.length - 1];
        if (last && !last.banner) last.banner = 'fever';
        else if (!last) this.startFeverFx();
        break;
      }
      case 'crisis':
        if (e.on) {
          this.screenFlash = { color: PAL.danger, life: 0.3, maxLife: 0.3, alpha: REDUCED ? 0.1 : 0.22 };
          this.heartAcc = 9;
        }
        break;
      case 'clear': {
        const last = this.merges[this.merges.length - 1];
        if (last) last.banner = 'clear';
        else this.startClearFx();
        this.bonusTickAcc = 0;
        this.bonusTickN = 0;
        this.cheerAcc = 0;
        break;
      }
      case 'scene': break;
    }
  }

  /** 进入狂热：金色大字印章 + 全屏金闪 + 池塘两侧金星喷泉 */
  private startFeverFx(): void {
    const P = CONFIG.pond;
    const colors = [PAL.gold, PAL.butter, '#FFFFFF'];
    this.praise = { text: '狂热时刻！', bg: PAL.gold, tilt: -0.04, t: 0, dur: 1.25, stamped: false };
    this.screenFlash = { color: PAL.gold, life: 0.32, maxLife: 0.32, alpha: REDUCED ? 0.12 : 0.3 };
    this.spray(P.x0 + 12, P.y1 - 8, -1.4, -0.9, 240, 430, colors, 12, 'star', 380);
    this.spray(P.x1 - 12, P.y1 - 8, -2.24, -1.74, 240, 430, colors, 12, 'star', 380);
    this.feverBeatAcc = 0;
    this.feverBeatN = 0;
    buzz(30);
  }

  /** 达成目标：大字印章 + 两侧彩带 */
  private startClearFx(): void {
    this.praise = { text: '目标达成！', bg: PAL.mintSpark, tilt: 0.04, t: 0, dur: 1.3, stamped: false };
    this.spray(24, 500, -1.35, -0.7, 240, 440, CONFETTI, 16, 'rect', 360);
    this.spray(CONFIG.W - 24, 500, -2.44, -1.79, 240, 440, CONFETTI, 16, 'rect', 360);
  }

  /** 新开一关时调用：清空残留特效（复活不调用） */
  resetLevelFx(): void {
    this.particles = []; this.texts = []; this.rings = []; this.ripples = [];
    this.trail = []; this.bubbles = []; this.merges = []; this.orbs = [];
    this.flashStars = []; this.wandArcs = []; this.wandTargetRings = [];
    this.hammers = []; this.chargeOrbs = []; this.vortices = [];
    this.explosions = []; this.screenFlash = null; this.fuseSparkAcc = 0; this.praise = null;
    this.slotKick = Array(CONFIG.traySlots).fill(9);
    this.slotRipple = Array(CONFIG.traySlots).fill(9);
    this.displayScore = 0;
    this.trayCheerT = 0; this.barPulseT = 9; this.barShine = 0; this.scoreBumpT = 9; this.panelKickT = 9;
    this.clawTiltSpring.reset(0);
    this.prevClawX = CONFIG.W / 2;
    this.prevClawState = 'SWING';
    this.prevTipY = 0;
    this.prevGrabY = 0;
    this.dropKickT = 9;
    this.missBumpT = 9;
    this.sweatDropAcc = 0;
    this.prevCombo = 0;
    this.comboPopT = 9;
    this.comboFlashT = 0;
    this.barSweepT = 9;
    this.toast = null;
    this.reelAcc = 9; this.heartAcc = 9;
    this.feverBeatAcc = 0; this.feverBeatN = 0; this.feverStarAcc = 0;
    this.bonusTickAcc = 0; this.bonusTickN = 0; this.cheerAcc = 0;
  }

  private fxOf(it: PondItem): ItemFx {
    let fx = this.itemFx.get(it);
    if (!fx) { fx = { sqT: 9, flash: 0 }; this.itemFx.set(it, fx); }
    return fx;
  }

  private pushParticle(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push(p);
  }

  private burst(x: number, y: number, color: string | string[], n: number, shape: ParticleShape = 'rect', gravity = 500): void {
    const count = REDUCED ? Math.max(2, Math.ceil(n * 0.45)) : n;
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2), s = rand(60, 230);
      const life = rand(0.5, 1.15);
      this.pushParticle({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 110, gravity, life, maxLife: life,
        color: Array.isArray(color) ? color[Math.floor(Math.random() * color.length)] : color,
        shape, size: rand(3.5, 7), spin: rand(0, 3),
      });
    }
  }

  /** 礼花炮 / 水花喷溅等有向喷射 */
  private spray(x: number, y: number, a0: number, a1: number, speedMin: number, speedMax: number, color: string | string[], n: number, shape: ParticleShape, gravity = 460): void {
    const count = REDUCED ? Math.max(3, Math.ceil(n * 0.4)) : n;
    for (let i = 0; i < count; i++) {
      const a = rand(a0, a1), s = rand(speedMin, speedMax);
      const life = rand(0.65, 1.35);
      this.pushParticle({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, gravity, life, maxLife: life,
        color: Array.isArray(color) ? color[Math.floor(Math.random() * color.length)] : color,
        shape, size: rand(4, 7.5), spin: rand(0, 4),
      });
    }
  }

  private addRing(x: number, y: number, maxR: number, color: string, width = 4): void {
    this.rings.push({ x, y, maxR, color, width, life: 0.45, maxLife: 0.45 });
  }
  private addRipple(x: number, y: number): void {
    this.ripples.push({ x, y, life: 0.72, maxLife: 0.72 });
  }

  /** 计算顶部目标进度条当前的填充末端坐标（供能量飞珠瞄准） */
  private progressTarget(): [number, number] {
    const lv = this.game.level;
    const cur = lv.goal.type === 'groups' ? this.game.groupsDone : this.displayScore;
    const ratio = clamp01(cur / Math.max(1, lv.goal.n));
    return [82 + Math.max(14, 180 * ratio), 50];
  }

  /* ============================== 更新 ============================== */
  update(raw: number, logicDt: number): void {
    const g = this.game;
    if (g.scene !== this.prevScene) {
      this.prevScene = g.scene;
      this.sceneT = 0;
      this.sceneFadeT = REDUCED ? 0 : 0.2;
      if (g.scene === 'win') {
        // 双侧彩带礼花炮开场狂欢
        this.spray(28, 560, -1.35, -0.7, 260, 480, CONFETTI, 22, 'rect', 360);
        this.spray(CONFIG.W - 28, 560, -2.44, -1.79, 260, 480, CONFETTI, 22, 'rect', 360);
      } else if (g.scene === 'shop') {
        this.shopSoldPrev = g.shopOffers.map(o => o.sold);
        this.shopStampT = g.shopOffers.map(() => 9);
      }
    }
    this.sceneFadeT = Math.max(0, this.sceneFadeT - raw);
    const prevT = this.sceneT;
    this.sceneT += raw;
    if (g.scene === 'win') {
      Array.from({ length: g.winStars }, (_, k) => 0.3 + k * 0.22).forEach((th, k) => {
        if (prevT < th && this.sceneT >= th) {
          const sx = CONFIG.W / 2 + (k - 1) * 72;
          const sy = k === 1 ? 218 : 230;
          this.sfx.play('starPop', k);
          this.addRing(sx, sy, k === 1 ? 56 : 44, PAL.gold, 4);
          this.burst(sx, sy, [PAL.gold, PAL.coral, '#FFFFFF'], 14, 'star');
          this.spray(sx, sy, -Math.PI * 0.85, -Math.PI * 0.15, 90, 210, CONFETTI, 6, 'rect', 380);
          this.panelKickT = 0;
          buzz(12);
        }
      });
    }

    // 金币滚动与商店「已购」盖章触发
    if (this.prevCoins < 0) {
      this.prevCoins = g.coins;
      this.displayCoins = g.coins;
    } else if (g.coins !== this.prevCoins) {
      this.prevCoins = g.coins;
      this.coinBumpT = 0;
    }
    this.displayCoins += (g.coins - this.displayCoins) * Math.min(1, raw * 14);
    if (Math.abs(g.coins - this.displayCoins) < 0.5) this.displayCoins = g.coins;
    this.coinBumpT += raw;
    if (g.scene === 'shop') {
      this.shopStampT = this.shopStampT.map(t => t + raw);
      g.shopOffers.forEach((offer, i) => {
        if (offer.sold && !this.shopSoldPrev[i]) {
          this.shopSoldPrev[i] = true;
          this.shopStampT[i] = 0;
          const c = SHOP_CARD(i);
          this.burst(c.x + c.w - 46, c.y + c.h / 2, [PAL.gold, PAL.coral, '#FFFFFF'], 5, 'star', 280);
        }
      });
    }

    // 按钮/槽位/HUD 弹性计时更新
    this.btnKick.forEach((t, k) => {
      const nt = t + raw;
      if (nt >= 0.3) this.btnKick.delete(k);
      else this.btnKick.set(k, nt);
    });
    this.displayScore += (g.score - this.displayScore) * Math.min(1, raw * 12);
    if (Math.abs(g.score - this.displayScore) < 0.5) this.displayScore = g.score;
    this.slotKick = this.slotKick.map(t => t + raw);
    this.slotRipple = this.slotRipple.map(t => t + raw);
    this.trayCheerT = Math.max(0, this.trayCheerT - raw);
    this.barPulseT += raw;
    this.barSweepT += raw;
    this.scoreBumpT += raw;
    this.panelKickT += raw;
    this.comboPopT += raw;
    this.dropKickT += raw;
    this.missBumpT += raw;
    this.comboFlashT = Math.max(0, this.comboFlashT - raw);
    this.barShine = Math.max(0, this.barShine - raw * 2.2);
    if (g.combo > this.prevCombo && g.combo >= 2) this.comboPopT = 0;
    this.prevCombo = g.combo;

    g.items.forEach(it => {
      const fx = this.fxOf(it);
      fx.sqT += raw;
      fx.flash = Math.max(0, fx.flash - raw);
      const pv = this.itemVel.get(it);
      if (!pv) {
        this.itemVel.set(it, { x: it.x, y: it.y, vx: 0, vy: 0 });
      } else {
        const dtSafe = Math.max(0.004, raw);
        pv.vx = (it.x - pv.x) / dtSafe;
        pv.vy = (it.y - pv.y) / dtSafe;
        pv.x = it.x;
        pv.y = it.y;
      }
    });

    // 凑三吸拢 → 爆裂高潮 + 飞珠 + 夸奖印章
    this.merges.forEach(m => {
      m.t += raw;
      if (!m.done && m.t >= MERGE_T) {
        m.done = true;
        const pan = ((m.cx / CONFIG.W) * 2 - 1) * 0.55;
        this.sfx.play('eliminate', m.mult + (m.fever ? 2 : 0), pan);   // 狂热中整体升两阶
        this.flashStars.push({ x: m.cx, y: m.cy, maxR: 32 + m.mult * 4, color: '#FFFFFF', life: 0.22, maxLife: 0.22 });
        this.addRing(m.cx, m.cy, 48 + m.mult * 8, PAL.coral, 4);
        this.addRing(m.cx, m.cy, 34 + m.mult * 6, PAL.gold, 3);
        this.burst(m.cx, m.cy, CONFETTI, 16 + Math.min(10, m.mult * 2), 'rect');
        this.burst(m.cx, m.cy, [PAL.gold, PAL.coral, '#FFFFFF'], 8 + m.mult, 'star');
        this.burst(m.cx, m.cy, PAL.coral, 6, 'heart');
        this.trayCheerT = 0.55;
        this.scoreBumpT = 0;

        // 3 颗流光星珠飞向顶部进度条
        const [tx, ty] = this.progressTarget();
        const orbColors = [PAL.gold, PAL.coral, PAL.mintSpark];
        for (let k = 0; k < 3; k++) {
          this.orbs.push({
            sx: m.cx, sy: m.cy,
            cx: m.cx + (k - 1) * 48, cy: (m.cy + ty) * 0.5 - 40,
            tx, ty, delay: k * 0.055, t: 0, dur: 0.38, color: orbColors[k], idx: k, trail: [],
          });
        }
        // 连击 ≥ 2 弹出手账夸奖印章
        const tier = PRAISE_TIERS.find(p => m.mult >= p.minCombo);
        if (m.banner === 'clear') this.startClearFx();
        else if (m.banner === 'fever') this.startFeverFx();
        else if (tier) {
          this.praise = { text: tier.label, bg: tier.bg, tilt: tier.tilt, t: 0, dur: 1.05, stamped: false };
        }
        if (m.mult >= 3 && !REDUCED) this.comboFlashT = 0.14;
        g.hitStop = Math.max(g.hitStop, 0.07);
        g.shake = Math.max(g.shake, 3 + m.mult);
        buzz(30);
      }
    });
    this.merges = this.merges.filter(m => !m.done);

    // 能量飞珠推进与撞击进度条反馈（记录流光拖尾）
    const remainOrbs: FlyOrb[] = [];
    this.orbs.forEach(o => {
      if (o.delay > 0) { o.delay -= raw; remainOrbs.push(o); return; }
      o.t += raw / o.dur;
      if (o.t >= 1) {
        if (o.quiet) {
          this.scoreBumpT = 0;
        } else {
          this.sfx.play('progressHit', o.idx);
          this.barPulseT = 0;
          this.barSweepT = 0;
          this.barShine = 1;
          this.burst(o.tx, o.ty, [o.color, '#FFFFFF'], 4, 'star', 240);
        }
      } else {
        const tt = clamp01(o.t), u = 1 - tt;
        const ox = u * u * o.sx + 2 * u * tt * o.cx + tt * tt * o.tx;
        const oy = u * u * o.sy + 2 * u * tt * o.cy + tt * tt * o.ty;
        o.trail.push([ox, oy]);
        if (o.trail.length > 5) o.trail.shift();
        remainOrbs.push(o);
      }
    });
    this.orbs = remainOrbs;

    // 强力抓充能飞向爪头
    const remainCharge: ChargeOrb[] = [];
    this.chargeOrbs.forEach(o => {
      if (o.delay > 0) { o.delay -= raw; remainCharge.push(o); return; }
      o.t += raw / o.dur;
      if (o.t >= 1) {
        const cx = g.claw.x, cy = g.claw.y + 8;
        this.burst(cx, cy, [PAL.gold, '#FFFFFF'], 5, 'star', 200);
        this.addRing(cx, cy, 28, PAL.gold, 3);
      } else {
        remainCharge.push(o);
      }
    });
    this.chargeOrbs = remainCharge;

    // 清障锤砸落过程演出
    this.hammers.forEach(h => {
      h.t += raw;
      if (!h.hitDone && h.t >= 0.14) {
        h.hitDone = true;
        this.burst(h.x, h.y, ['#8A6A5A', '#C8BEB4', PAL.gold, '#FFFFFF'], 16, 'shard');
        this.addRing(h.x, h.y, 58, PAL.goldDeep, 4);
        this.addRing(h.x, h.y, 38, PAL.coral, 3);
        this.flashStars.push({ x: h.x, y: h.y, maxR: 28, color: '#FFFFFF', life: 0.18, maxLife: 0.18 });
      }
    });
    this.hammers = this.hammers.filter(h => h.t < h.dur);

    // 魔法棒弧线星尘播撒
    this.wandArcs.forEach(a => {
      a.life -= raw;
      a.dustAcc += raw;
      if (a.life > 0 && a.dustAcc >= 0.04) {
        a.dustAcc = 0;
        const k = clamp01(1 - a.life / a.maxLife);
        const u = 1 - k;
        const mx = (a.sx + a.tx) / 2 + 40;
        const my = (a.sy + a.ty) / 2 - 36;
        const px = u * u * a.sx + 2 * u * k * mx + k * k * a.tx;
        const py = u * u * a.sy + 2 * u * k * my + k * k * a.ty;
        this.pushParticle({
          x: px + rand(-4, 4), y: py + rand(-4, 4),
          vx: rand(-24, 24), vy: rand(-24, 24), gravity: 120,
          life: 0.35, maxLife: 0.35, color: Math.random() < 0.5 ? PAL.gold : '#FFFFFF',
          shape: 'star', size: rand(3, 4.5), spin: rand(0, 3),
        });
      }
    });
    this.wandArcs = this.wandArcs.filter(a => a.life > 0);
    this.wandTargetRings.forEach(r => { r.life -= raw; });
    this.wandTargetRings = this.wandTargetRings.filter(r => r.life > 0);
    this.vortices.forEach(v => { v.life -= raw; });
    this.vortices = this.vortices.filter(v => v.life > 0);

    this.flashStars.forEach(s => { s.life -= raw; });
    this.flashStars = this.flashStars.filter(s => s.life > 0);
    this.explosions.forEach(ex => { ex.t += raw; });
    this.explosions = this.explosions.filter(ex => ex.t < ex.dur);
    if (this.screenFlash) {
      this.screenFlash.life -= raw;
      if (this.screenFlash.life <= 0) this.screenFlash = null;
    }
    if (this.praise) {
      this.praise.t += raw;
      if (!this.praise.stamped && this.praise.t >= 0.13) {
        this.praise.stamped = true;
        if (!REDUCED) {
          this.spray(CONFIG.W / 2 - 62, 168, Math.PI * 0.65, Math.PI * 1.35, 50, 120, [PAL.gold, PAL.coral, '#FFFFFF'], 3, 'star', 220);
          this.spray(CONFIG.W / 2 + 62, 168, -Math.PI * 0.35, Math.PI * 0.35, 50, 120, [PAL.gold, PAL.coral, '#FFFFFF'], 3, 'star', 220);
        }
      }
      if (this.praise.t >= this.praise.dur) this.praise = null;
    }

    // 池塘红色炸弹团子导火索火星粒子
    if (!REDUCED && g.scene === 'play') {
      this.fuseSparkAcc += raw;
      if (this.fuseSparkAcc >= 0.18) {
        this.fuseSparkAcc = 0;
        g.items.forEach(it => {
          if (it.state !== 'pond' || it.type.kind !== 'puffer') return;
          const life = rand(0.26, 0.38);
          this.pushParticle({
            x: it.x + it.r * 0.45 + rand(-2, 2),
            y: it.y - it.r * 1.25 + rand(-2, 2),
            vx: rand(-26, 26),
            vy: rand(-55, -25),
            gravity: 160,
            life,
            maxLife: life,
            color: Math.random() < 0.55 ? '#FF4D5E' : '#FFE270',
            shape: 'dot',
            size: rand(2.5, 4),
            spin: 0,
          });
        });
      }
    }

    this.rings.forEach(r => { r.life -= raw; });
    this.rings = this.rings.filter(r => r.life > 0);
    this.ripples.forEach(r => { r.life -= raw; });
    this.ripples = this.ripples.filter(r => r.life > 0);

    // 钩子物理惯性 + 放钩/触底/破水/重物流汗 + 拖尾
    const claw = g.claw;
    const tipY = claw.y + CONFIG.hookLen;
    if (g.scene === 'play') {
      const vx = clamp((claw.x - this.prevClawX) / Math.max(0.004, raw), -500, 500);
      const targetTilt = claw.state === 'SWING' ? clamp(-vx * 0.00055, -0.22, 0.22) : 0;
      this.clawTiltSpring.update(raw, targetTilt);

      if (this.prevClawState === 'SWING' && claw.state === 'DROP') this.dropKickT = 0;
      if (this.prevClawState === 'DROP' && claw.state === 'RISE' && !claw.grabbed) {
        this.missBumpT = 0;
        this.spray(claw.x, tipY, -2.35, -0.79, 35, 80, ['#FFFFFF', PAL.mint], 3, 'dot', -90);
      }

      const grabY = claw.grabbed ? claw.grabbed.y : tipY;
      if (claw.state === 'RISE' && this.prevGrabY >= CONFIG.pond.y0 && grabY < CONFIG.pond.y0) {
        this.addRipple(claw.x, CONFIG.pond.y0 + 3);
        this.spray(claw.x, CONFIG.pond.y0 + 2, -2.4, -0.74, 65, 140, ['#FFFFFF', PAL.mint, PAL.mintSpark], 4, 'dot', 420);
      }
      this.prevGrabY = grabY;

      if (claw.state === 'RISE' && claw.grabbed && !claw.powered && claw.grabbed.type.weight >= 1.5 && !REDUCED) {
        this.sweatDropAcc += raw;
        if (this.sweatDropAcc >= 0.24) {
          this.sweatDropAcc = 0;
          this.pushParticle({
            x: claw.x + rand(-14, 14), y: claw.y - 2,
            vx: rand(-22, 22), vy: rand(-15, 25), gravity: 320,
            life: 0.36, maxLife: 0.36, color: PAL.mintDeep, shape: 'dot', size: 3.2, spin: 0,
          });
        }
      }

      if (claw.state === 'DROP') {
        if (this.trail.length < 24) {
          this.trail.push({
            x: claw.x, y: tipY, life: 0.22, maxLife: 0.22,
            color: (g.powerLeft > 0 || claw.powered || g.feverT > 0) ? 'rgba(255,216,115,0.9)' : 'rgba(255,255,255,0.85)',
          });
        }
        if (this.prevTipY < CONFIG.pond.y0 && tipY >= CONFIG.pond.y0) {
          this.addRipple(claw.x, CONFIG.pond.y0 + 2);
          this.addRipple(claw.x, CONFIG.pond.y0 + 6);
          this.spray(claw.x, CONFIG.pond.y0 + 2, -2.35, -0.79, 80, 175, ['#FFFFFF', PAL.mint, PAL.mintSpark], 6, 'dot', 420);
          this.sfx.play('splash', 0, ((claw.x / CONFIG.W) * 2 - 1) * 0.45);
        }
      }
      this.prevClawX = claw.x;
      this.prevClawState = claw.state;
    }
    this.prevTipY = tipY;

    if (g.scene === 'play' && claw.state === 'RISE' && claw.grabbed?.type.rarity === 'legend') {
      this.legendDustAcc += raw;
      if (this.legendDustAcc >= 0.08) {
        this.legendDustAcc = 0;
        this.pushParticle({
          x: claw.grabbed.x + rand(-10, 10), y: claw.grabbed.y + rand(-6, 6),
          vx: rand(-18, 18), vy: rand(15, 45), gravity: 40, life: 0.45, maxLife: 0.45,
          color: PAL.gold, shape: 'star', size: rand(3, 5), spin: rand(0, 3),
        });
      }
    }

    this.deliverTrailAcc += raw;
    if (g.scene === 'play' && this.deliverTrailAcc >= 0.03) {
      this.deliverTrailAcc = 0;
      g.items.forEach(it => {
        if ((it.state === 'deliver' || it.state === 'moving') && this.trail.length < 24) {
          this.trail.push({
            x: it.x, y: it.y, life: 0.24, maxLife: 0.24,
            color: it.state === 'moving' ? PAL.mintSpark : (DOLL_BODY[it.typeId] ?? PAL.butter),
          });
        }
      });
    }

    this.trail.forEach(p => { p.life -= raw; });
    this.trail = this.trail.filter(p => p.life > 0);

    this.updateMoodFx(raw);

    // 池底气泡
    const P = CONFIG.pond;
    if (g.scene === 'play' && Math.random() < raw * 1.4) {
      this.bubbles.push({ x: rand(P.x0 + 12, P.x1 - 12), y: P.y1 - 6, r: rand(2, 4), vy: rand(14, 26), ph: rand(0, 6) });
    }
    this.bubbles.forEach(b => { b.y -= b.vy * raw; b.ph += raw * 3; });
    this.bubbles = this.bubbles.filter(b => b.y > P.y0 + 6);

    // 粒子 / 飘字（顿帧时一起放慢）
    this.particles.forEach(p => {
      p.vy += p.gravity * logicDt;
      p.x += p.vx * logicDt; p.y += p.vy * logicDt;
      p.life -= logicDt; p.spin += logicDt * 6;
    });
    this.particles = this.particles.filter(p => p.life > 0);
    this.texts.forEach(t => { t.y -= 32 * logicDt; t.life -= logicDt; });
    this.texts = this.texts.filter(t => t.life > 0);
    if (this.toast) {
      this.toast.life -= raw;
      if (this.toast.life <= 0) this.toast = null;
    }
  }

  /** 持续性的情绪层：收线棘轮音、槽位心跳、狂热节奏与金星、过关结算计数音与欢呼 */
  private updateMoodFx(raw: number): void {
    const g = this.game;
    const claw = g.claw;
    const playing = g.scene === 'play';
    const P = CONFIG.pond;

    // 收线棘轮音：越重越慢、越低沉
    if (playing && claw.state === 'RISE' && claw.grabbed && g.crisisT <= 0) {
      const w = claw.powered ? 0.6 : claw.grabbed.type.weight;
      this.reelAcc += raw;
      if (this.reelAcc >= 0.05 + 0.035 * w) {
        this.reelAcc = 0;
        this.sfx.play('reel', w, ((claw.x / CONFIG.W) * 2 - 1) * 0.45);
      }
    } else {
      this.reelAcc = 9;
    }

    // 槽位心跳：5 格慢跳、6 格快跳、危机时刻最快（狂热与过关收尾时不响）
    const filled = g.tray.filter(Boolean).length;
    const calm = !playing || g.clearT > 0 || (g.feverT > 0 && g.crisisT <= 0);
    const heartGap = calm ? 0 : g.crisisT > 0 ? 0.36 : filled >= 6 ? 0.55 : filled >= 5 ? 0.9 : 0;
    if (heartGap > 0) {
      this.heartAcc += raw;
      if (this.heartAcc >= heartGap) {
        this.heartAcc = 0;
        this.sfx.play('heart', g.crisisT > 0 ? 2 : filled >= 6 ? 1 : 0);
        if (g.crisisT > 0) buzz(12);
      }
    } else {
      this.heartAcc = 9;
    }

    // 狂热：节奏层 + 池底金星上升
    if (playing && g.feverT > 0 && g.clearT <= 0 && g.crisisT <= 0) {
      this.feverBeatAcc += raw;
      if (this.feverBeatAcc >= 0.16) {
        this.feverBeatAcc -= 0.16;
        this.sfx.play('feverBeat', this.feverBeatN++);
      }
      this.feverStarAcc += raw;
      if (!REDUCED && this.feverStarAcc >= 0.08) {
        this.feverStarAcc = 0;
        const life = rand(0.7, 1.1);
        this.pushParticle({
          x: rand(P.x0 + 10, P.x1 - 10), y: P.y1 - 6, vx: rand(-12, 12), vy: rand(-110, -60), gravity: -30,
          life, maxLife: life, color: Math.random() < 0.6 ? PAL.gold : '#FFFFFF', shape: 'star', size: rand(3, 5), spin: rand(0, 3),
        });
      }
    }

    // 过关收尾：剩余时间逐格结算成分数（音高递增，金珠从倒计时飞向分数），池里团子头顶冒爱心
    if (playing && g.clearT > 0) {
      const k = 1 - g.clearT / CONFIG.clearTime;
      this.bonusTickAcc += raw;
      if (k > 0.12 && k < 0.88 && g.timeLeft >= 1 && this.bonusTickAcc >= 0.07) {
        this.bonusTickAcc = 0;
        this.sfx.play('bonusTick', this.bonusTickN++);
        this.orbs.push({
          sx: 296, sy: 56, cx: 210, cy: 98, tx: 112, ty: 74,
          delay: 0, t: 0, dur: 0.28, color: PAL.gold, idx: 0, trail: [], quiet: true,
        });
      }
      this.cheerAcc += raw;
      if (!REDUCED && this.cheerAcc >= 0.16) {
        this.cheerAcc = 0;
        const dolls = g.items.filter(it => it.state === 'pond' && it.isRoamer());
        const it = dolls[Math.floor(Math.random() * dolls.length)];
        if (it) this.burst(it.x, it.y - it.r, [PAL.coral, PAL.gold, '#FFFFFF'], 2, Math.random() < 0.5 ? 'heart' : 'star', 260);
      }
    }
  }

  /* ============================== 绘制 ============================== */
  render(): void {
    const { ctx, game } = this;
    ctx.begin();
    ctx.save();
    const shake = game.shake * (REDUCED ? 0.3 : 1);
    if (shake > 0) ctx.translate(rand(-0.5, 0.5) * shake, rand(-0.5, 0.5) * shake);
    ctx.spriteAt('bg/paper');
    if (game.scene === 'menu') this.drawMenu();
    else if (game.scene === 'levels') this.drawLevelSelect();
    else if (game.scene === 'shop') this.drawShop();
    else {
      ctx.spriteAt('pond/frame');
      this.drawPondWater();
      if (game.feverT > 0 && game.scene === 'play') this.drawFeverGlow();
      ctx.spriteAt('claw/rail');
      this.drawTrail();
      const sortedItems = [...game.items].sort((a, b) => a.y - b.y);
      const pairWanted = this.pairWantedSet();
      this.drawItemAuras(sortedItems, pairWanted);
      this.drawItemShadows(sortedItems);
      sortedItems.forEach(it => this.drawItem(it));
      this.drawItemFlashes(sortedItems);
      this.drawClaw();
      this.drawTray();
      if (game.scene === 'play' || game.scene === 'fail') this.drawPropBar();
      this.drawMerges();
      // 集中绘制纯矢量特效层，减少 Graphics 与 Sprite 交替打断合批
      this.drawWandTargetRings();
      this.drawWandArcs();
      this.drawChargeOrbs();
      this.drawHammerStrikes();
      this.drawFlashStars();
      this.drawRings();
      this.drawExplosions();
      if (this.comboFlashT > 0 && !REDUCED) {
        ctx.save();
        ctx.globalAlpha = clamp01(this.comboFlashT / 0.14) * 0.22;
        ctx.fillStyle = PAL.warmGlow;
        ctx.fillRect(0, 0, CONFIG.W, CONFIG.H);
        ctx.restore();
      }
      this.particles.forEach(p => this.drawParticle(p));
      this.drawHUD();
      if (game.crisisT > 0 && game.scene === 'play') this.drawCrisis();
      this.drawOrbs();
      this.texts.forEach(t => this.drawFloatText(t));
      if (this.praise) this.drawPraise();
      if (game.slipBanner > 0) this.drawSlipBanner();
      if (game.tutorT > 0 && game.scene === 'play') this.drawTutor();
      if (this.screenFlash) this.drawScreenFlash();
      if (game.scene === 'win') this.drawWinPanel();
      if (game.scene === 'fail') this.drawFailPanel();
    }
    this.drawMuteButton();
    if (this.toast) this.drawToast();
    if (this.sceneFadeT > 0 && !REDUCED) {
      ctx.save();
      ctx.globalAlpha = clamp01(this.sceneFadeT / 0.2) * 0.42;
      ctx.fillStyle = PAL.cream;
      ctx.fillRect(0, 0, CONFIG.W, CONFIG.H);
      ctx.restore();
    }
    ctx.restore();
    ctx.end();
  }

  /* ---------------------------- 绘制基础工具 ---------------------------- */
  private label(text: string, x: number, y: number, o: LabelOpts = {}): void {
    this.ctx.text(text, x, y, { color: PAL.ink, ...o });
  }
  private fillStroke(fill: string, lw = LW): void {
    const { ctx } = this;
    ctx.fillStyle = fill; ctx.fill();
    ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.strokeStyle = PAL.line; ctx.stroke();
  }
  /** 带实色错位投影的圆角卡片 */
  private card(x: number, y: number, w: number, h: number, r: number, fill: string = PAL.paper, shadowY = 4): void {
    const { ctx } = this;
    ctx.roundRect(x, y + shadowY, w, h, r);
    ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.roundRect(x, y, w, h, r);
    this.fillStroke(fill);
  }
  /** 和纸胶带 */
  private washiTape(cx: number, cy: number, w: number, h: number, rot: number, color: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(rot);
    const a = ctx.globalAlpha;
    ctx.globalAlpha = a * 0.88;
    ctx.fillStyle = color; ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.globalAlpha = a * 0.3;
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2;
    Array.from({ length: Math.floor(w / 9) }, (_, i) => -w / 2 + 5 + i * 9).forEach(x => {
      ctx.beginPath(); ctx.moveTo(x, -h / 2); ctx.lineTo(x - 5, h / 2); ctx.stroke();
    });
    ctx.restore();
  }
  private starPath(cx: number, cy: number, r: number, inner = 0.5): void {
    const { ctx } = this;
    ctx.beginPath();
    Array.from({ length: 10 }, (_, i) => {
      const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * inner : r;
      return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
    }).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  }
  private heartPath(s: number): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.75);
    ctx.bezierCurveTo(-s * 1.1, 0, -s * 0.55, -s * 0.9, 0, -s * 0.3);
    ctx.bezierCurveTo(s * 0.55, -s * 0.9, s * 1.1, 0, 0, s * 0.75);
    ctx.closePath();
  }
  private iconLock(cx: number, cy: number, s: number): void {
    const { ctx } = this;
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.2, s * 0.4, Math.PI, 0);
    ctx.lineWidth = 2.5; ctx.strokeStyle = PAL.ink2; ctx.stroke();
    ctx.roundRect(cx - s * 0.58, cy - s * 0.2, s * 1.16, s * 0.9, 4);
    ctx.fillStyle = PAL.ink2; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy + s * 0.2, s * 0.13, 0, 7);
    ctx.fillStyle = PAL.paper; ctx.fill();
  }
  private iconTv(cx: number, cy: number, s: number, color: string): void {
    const { ctx } = this;
    ctx.roundRect(cx - s, cy - s * 0.72, s * 2, s * 1.44, 4);
    ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.3, cy - s * 0.38); ctx.lineTo(cx + s * 0.45, cy); ctx.lineTo(cx - s * 0.3, cy + s * 0.38);
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  }

  /** 矢量绘制四件套道具图标（强力抓 / 洗牌 / 魔法棒 / 清障锤），统一 2px 圆角风格 */
  private iconProp(id: PropId, cx: number, cy: number, s: number, color: string): void {
    const { ctx } = this;
    if (id === 'power') {
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.16, cy - s * 0.92);
      ctx.lineTo(cx - s * 0.48, cy + s * 0.08);
      ctx.lineTo(cx + s * 0.04, cy + s * 0.08);
      ctx.lineTo(cx - s * 0.18, cy + s * 0.92);
      ctx.lineTo(cx + s * 0.5, cy - s * 0.12);
      ctx.lineTo(cx - s * 0.02, cy - s * 0.12);
      ctx.closePath();
      ctx.fillStyle = PAL.gold; ctx.fill();
      ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.stroke();
    } else if (id === 'shuffle') {
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.68, -Math.PI * 0.85, -Math.PI * 0.08);
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.68, Math.PI * 0.15, Math.PI * 0.92);
      ctx.stroke();
      // 上箭头
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.45, cy - s * 0.48);
      ctx.lineTo(cx + s * 0.78, cy - s * 0.18);
      ctx.lineTo(cx + s * 0.32, cy - s * 0.14);
      ctx.closePath(); ctx.fillStyle = PAL.mintSpark; ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = color; ctx.stroke();
      // 下箭头
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.45, cy + s * 0.48);
      ctx.lineTo(cx - s * 0.78, cy + s * 0.18);
      ctx.lineTo(cx - s * 0.32, cy + s * 0.14);
      ctx.closePath(); ctx.fillStyle = PAL.mintSpark; ctx.fill();
      ctx.stroke();
    } else if (id === 'wand') {
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.68, cy + s * 0.68);
      ctx.lineTo(cx + s * 0.12, cy - s * 0.12);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.stroke();
      this.starPath(cx + s * 0.32, cy - s * 0.32, s * 0.56, 0.46);
      ctx.fillStyle = PAL.gold; ctx.fill();
      ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.stroke();
    } else {
      // 清障锤
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.62, cy + s * 0.65);
      ctx.lineTo(cx + s * 0.14, cy - s * 0.12);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.stroke();
      ctx.save();
      ctx.translate(cx + s * 0.25, cy - s * 0.25);
      ctx.rotate(-0.78);
      ctx.roundRect(-s * 0.55, -s * 0.32, s * 1.1, s * 0.64, 3);
      ctx.fillStyle = PAL.berry; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = color; ctx.stroke();
      ctx.restore();
    }
  }

  /** 右上角手账静音小圆章 */
  private drawMuteButton(): void {
    const { ctx, game, sfx } = this;
    const r = MUTE_BTN(game.scene);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const s = this.btnScale('mute');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.beginPath(); ctx.arc(0, 2, r.w / 2, 0, 7); ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, r.w / 2, 0, 7);
    this.fillStroke(sfx.muted ? PAL.track : PAL.paper, 1.8);
    // 喇叭主体
    ctx.beginPath();
    ctx.moveTo(-6, -2.5); ctx.lineTo(-2.5, -2.5); ctx.lineTo(2, -6);
    ctx.lineTo(2, 6); ctx.lineTo(-2.5, 2.5); ctx.lineTo(-6, 2.5);
    ctx.closePath();
    ctx.fillStyle = sfx.muted ? PAL.ink2 : PAL.ink; ctx.fill();
    if (sfx.muted) {
      ctx.beginPath();
      ctx.moveTo(4, -4); ctx.lineTo(8.5, 4);
      ctx.moveTo(8.5, -4); ctx.lineTo(4, 4);
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.danger; ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(2.5, 0, 4.5, -0.75, 0.75);
      ctx.lineWidth = 1.7; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.coral; ctx.stroke();
      ctx.beginPath(); ctx.arc(2.5, 0, 7.5, -0.75, 0.75);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 右上角金币胶囊（rx 为右边缘 x，cy 为中心 y） */
  private drawCoinPill(rx: number, cy: number, coins: number): void {
    const { ctx } = this;
    const shown = this.prevCoins >= 0 ? Math.round(this.displayCoins) : coins;
    const sc = REDUCED ? 1 : 1 + spring(this.coinBumpT, 0.16);
    const w = 82, h = 26, x = rx - w, y = cy - h / 2;
    ctx.save();
    ctx.translate(x + w / 2, cy);
    ctx.scale(sc, sc);
    ctx.translate(-(x + w / 2), -cy);
    this.card(x, y, w, h, 13, PAL.butter, 2);
    ctx.beginPath(); ctx.arc(x + 15, cy, 7.5, 0, 7);
    ctx.fillStyle = PAL.gold; ctx.fill();
    ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.line; ctx.stroke();
    this.label(String(shown), x + w - 10, cy + 1, { size: 13, weight: 800, align: 'right' });
    ctx.restore();
  }

  /* ------------------------------ 团子精灵 ------------------------------ */
  private drawDoll(d: { typeId: ItemId; r: number; blink: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void {
    const { ctx } = this;
    const blinking = d.blink % 3 < 0.12 && (face === 'normal' || face === 'worried');
    const key = face === 'normal' ? (blinking ? 'blink' : 'normal') : face === 'worried' ? (blinking ? 'worried-blink' : 'worried') : face;
    ctx.sprite(`${set}/${d.typeId}-${key}`, { scale: d.r / REF_R });
    this.drawRareSparkles(d.typeId, d.r);
  }
  private drawRareSparkles(id: ItemId, r: number): void {
    const rarity = ITEMS[id].rarity;
    const isWild = id === 'wild';
    if (rarity !== 'rare' && rarity !== 'legend' && !isWild) return;
    const { ctx } = this;
    const name = (rarity === 'legend' || isWild) ? 'fx/sparkle-gold' : 'fx/sparkle-coral';
    if (rarity === 'rare' || rarity === 'legend') {
      [[-r * 1.15, -r * 0.65], [r * 1.18, -r * 0.1]].forEach(([sx, sy], i) => {
        ctx.save();
        ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(this.game.pondT * 2.5 + i * 1.7));
        ctx.translate(sx, sy);
        ctx.sprite(name, { scale: r * 0.2 / 8 });
        ctx.restore();
      });
    }
    // 周期斜向星芒扫光（Sprite 合批零打断）
    if (!REDUCED) {
      const cycle = (this.game.pondT + (id.charCodeAt(0) % 7) * 0.42) % 2.8;
      if (cycle < 0.42) {
        const k = cycle / 0.42;
        ctx.save();
        ctx.globalAlpha = Math.sin(k * Math.PI) * 0.9;
        ctx.translate((-0.65 + k * 1.3) * r, (-0.55 + k * 1.1) * r);
        ctx.rotate(k * 1.4);
        ctx.sprite(name, { scale: (r * 0.28 / 8) * (0.6 + 0.5 * Math.sin(k * Math.PI)) });
        ctx.restore();
      }
    }
  }
  private drawUiDoll(name: string, blink?: number): void {
    const useBlink = blink !== undefined && blink % 3 < 0.12;
    this.ctx.sprite(useBlink ? name.replace(/-normal$/, '-blink') : name);
  }

  /* ------------------------------ 池塘 ------------------------------ */
  private drawPondWater(): void {
    const { ctx, game } = this;
    const P = CONFIG.pond, w = P.x1 - P.x0, h = P.y1 - P.y0;
    ctx.pushClip(P.x0, P.y0 - 6, w, h + 12);
    [0.28, 0.55, 0.8].forEach((frac, li) => {
      const baseY = P.y0 + h * frac;
      const off = (game.pondT * (14 + li * 6)) % 90;
      Array.from({ length: 6 }, (_, k) => P.x0 - 90 + k * 90 + off + li * 30).forEach((x0, k) => {
        const bobY = REDUCED ? 0 : Math.sin(game.pondT * (1.6 + li * 0.4) + k * 1.1) * 1.8;
        ctx.save();
        ctx.globalAlpha = REDUCED ? 1 : 0.78 + 0.22 * Math.sin(game.pondT * 1.8 + li + k * 0.9);
        ctx.translate(x0 + 20, baseY + bobY);
        ctx.sprite('pond/wave');
        ctx.restore();
      });
    });
    this.bubbles.forEach(b => {
      ctx.beginPath(); ctx.arc(b.x + Math.sin(b.ph) * 3, b.y, b.r, 0, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fill();
    });
    this.ripples.forEach(r => {
      const k = 1 - r.life / r.maxLife;
      ctx.beginPath(); ctx.ellipse(r.x, r.y, 8 + k * 34, 3 + k * 9, 0, 0, 7);
      ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.globalAlpha = 1;
    });
    // 洗牌水波漩涡
    this.vortices.forEach(v => {
      const k = 1 - v.life / v.maxLife;
      ctx.save();
      ctx.translate(v.x, v.y);
      ctx.rotate(k * 4.5);
      ctx.globalAlpha = (1 - k) * 0.75;
      ctx.lineWidth = 3 * (1 - k) + 1.2;
      ctx.lineCap = 'round';
      [0, Math.PI].forEach(a0 => {
        ctx.beginPath();
        ctx.arc(0, 0, 24 + k * 82, a0, a0 + Math.PI * 0.72);
        ctx.strokeStyle = PAL.mintSpark;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 14 + k * 54, a0 + 0.5, a0 + Math.PI * 0.72 + 0.5);
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
      });
      ctx.restore();
    });
    ctx.popClip();
  }

  /** 狂热：池塘金色滤镜 + 呼吸金边（结束前半秒淡出） */
  private drawFeverGlow(): void {
    const { ctx, game } = this;
    const P = CONFIG.pond, w = P.x1 - P.x0, h = P.y1 - P.y0;
    const pulse = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(game.pondT * 9);
    const fade = clamp01(game.feverT / 0.5);
    ctx.save();
    ctx.globalAlpha = (0.13 + 0.07 * pulse) * fade;
    ctx.roundRect(P.x0 + 2, P.y0 + 2, w - 4, h - 4, 14);
    ctx.fillStyle = PAL.gold; ctx.fill();
    ctx.globalAlpha = (0.5 + 0.45 * pulse) * fade;
    ctx.roundRect(P.x0 + 1.5, P.y0 + 1.5, w - 3, h - 3, 12);
    ctx.lineWidth = 2.5 + pulse * 1.5; ctx.strokeStyle = PAL.gold; ctx.stroke();
    ctx.restore();
  }

  /** 槽满危机时刻：红色呼吸遮罩 + 提示卡与倒计时条 + 魔法棒按钮指引 */
  private drawCrisis(): void {
    const { ctx, game } = this;
    const k = clamp01(game.crisisT / CONFIG.crisisTime);
    const pulse = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(game.pondT * 14);
    ctx.save();
    ctx.globalAlpha = 0.1 + 0.08 * pulse;
    ctx.fillStyle = PAL.danger;
    ctx.fillRect(0, 0, CONFIG.W, CONFIG.H);
    ctx.restore();

    const hasWand = (game.props.wand ?? 0) > 0;
    const pop = REDUCED ? 1 : 1 + spring(CONFIG.crisisTime - game.crisisT, 0.16);
    const barW = CONFIG.W - 132;
    ctx.save();
    ctx.translate(CONFIG.W / 2, 330); ctx.scale(pop, pop); ctx.translate(-CONFIG.W / 2, -330);
    this.card(48, 294, CONFIG.W - 96, 72, 18, PAL.paper, 4);
    ctx.roundRect(66, 351, barW, 6, 3); ctx.fillStyle = PAL.track; ctx.fill();
    if (k > 0) {
      ctx.roundRect(66, 351, Math.max(6, barW * k), 6, 3);
      ctx.fillStyle = PAL.danger; ctx.fill();
    }
    this.label('槽满啦！', CONFIG.W / 2, 314, { size: 19, weight: 800, color: PAL.danger });
    this.label(hasWand ? '快点魔法棒消一组，还能继续' : '魔法棒用完了，点它看广告领一个', CONFIG.W / 2, 336, { size: 12, weight: 700 });
    ctx.restore();

    // 魔法棒按钮指引：呼吸描边 + 上方跳动箭头
    const b = PROP_BTN(PROP_IDS.indexOf('wand'));
    const bob = REDUCED ? 0 : Math.abs(Math.sin(game.pondT * 9)) * 6;
    ctx.save();
    ctx.globalAlpha = 0.6 + 0.4 * pulse;
    ctx.roundRect(b.x - 4 - pulse * 2, b.y - 4 - pulse * 2, b.w + 8 + pulse * 4, b.h + 8 + pulse * 4, 15);
    ctx.lineWidth = 3; ctx.strokeStyle = PAL.coral; ctx.stroke();
    ctx.restore();
    const ax = b.x + b.w / 2, ay = b.y - 8 - bob;
    ctx.beginPath();
    ctx.moveTo(ax - 9, ay - 11); ctx.lineTo(ax + 9, ay - 11); ctx.lineTo(ax, ay);
    ctx.closePath();
    this.fillStroke(PAL.coral);
  }

  private drawTrail(): void {
    const { ctx } = this;
    this.trail.forEach(p => {
      const k = clamp01(p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = k * 0.85;
      ctx.beginPath(); ctx.arc(p.x, p.y, 3.2 * k + 1, 0, 7);
      ctx.fillStyle = p.color; ctx.fill();
      ctx.restore();
    });
  }

  /* ------------------------------ 钩子 ------------------------------ */
  private drawClaw(): void {
    const { ctx, game } = this;
    const claw = game.claw;
    const heavyRise = claw.state === 'RISE' && !!claw.grabbed && !claw.powered && claw.grabbed.type.weight >= 1.5;
    const x = claw.x + (claw.tremble ? rand(-1.6, 1.6) : heavyRise && !REDUCED ? Math.sin(game.pondT * 38) * 0.8 : 0);
    const y = claw.y;
    const tilt = REDUCED ? 0 : this.clawTiltSpring.y;
    const hx = x + (claw.state === 'SWING' ? Math.sin(tilt) * 14 : 0);

    ctx.save(); ctx.translate(x, CONFIG.railY); ctx.sprite('claw/carriage'); ctx.restore();
    ctx.beginPath();
    ctx.moveTo(x, CONFIG.railY + 7);
    if (heavyRise && !REDUCED) {
      const midY = (CONFIG.railY + 7 + y) * 0.5;
      ctx.quadraticCurveTo(x + Math.sin(game.pondT * 46) * 2.2, midY, hx, y);
    } else if (Math.abs(hx - x) > 0.4) {
      ctx.quadraticCurveTo(x, (CONFIG.railY + 7 + y) * 0.5, hx, y);
    } else {
      ctx.lineTo(hx, y);
    }
    ctx.lineWidth = 2; ctx.strokeStyle = PAL.line; ctx.lineCap = 'butt'; ctx.stroke();

    const powerOn = game.powerLeft > 0 || claw.powered;
    // 放钩蓄力与速度拉伸、空钩触底轻弹
    let sx = 1, sy = 1;
    if (!REDUCED) {
      if (this.dropKickT < 0.045) {
        const k = Math.sin((this.dropKickT / 0.045) * Math.PI);
        sx = 1 + 0.07 * k;
        sy = 1 - 0.08 * k;
      } else if (claw.state === 'DROP') {
        sx = 0.94;
        sy = 1.07;
      } else if (this.missBumpT < 0.25) {
        const b = spring(this.missBumpT, 0.14);
        sx = 1 + b;
        sy = 1 - b;
      }
    }

    ctx.save();
    ctx.translate(hx, y + 8);
    ctx.rotate(tilt);
    ctx.scale(sx, sy);
    if (powerOn) {
      const glowR = 16 + Math.sin(game.pondT * 8) * 2;
      ctx.beginPath(); ctx.arc(0, 0, glowR, 0, 7);
      ctx.fillStyle = 'rgba(255,216,115,0.45)'; ctx.fill();
      // 强力抓扩大判定范围直觉虚线圆
      ctx.beginPath(); ctx.arc(0, CONFIG.hookLen - 8, 18 + CONFIG.powerReach, 0, 7);
      ctx.setLineDash([4, 4]); ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(229,168,43,0.65)'; ctx.stroke();
      ctx.setLineDash([]);
    }
    const spread = 0.25 + claw.openAngle * 0.75;
    [-1, 1].forEach(s => {
      ctx.save(); ctx.rotate(s * spread); ctx.sprite(s < 0 ? 'claw/arm-left' : 'claw/arm-right'); ctx.restore();
    });
    const stun = claw.state === 'STUN';
    ctx.sprite(`claw/head-${stun ? 'stun' : (claw.tremble || heavyRise) ? 'sweat' : 'normal'}`);
    if (powerOn && !REDUCED) {
      [0, 1, 2, 3].forEach(k => {
        const a = game.pondT * 3.6 + k * (Math.PI / 2);
        ctx.save();
        ctx.translate(Math.cos(a) * 19, Math.sin(a) * 15);
        ctx.sprite('fx/sparkle-gold', { scale: 3.2 / 8 });
        ctx.restore();
      });
    }
    if (stun) {
      [0, 1, 2].forEach(k => {
        const a = game.pondT * 6 + k * 2.1;
        ctx.save(); ctx.translate(Math.cos(a) * 15, -15 + Math.sin(a) * 4); ctx.sprite('fx/sparkle-gold', { scale: 3.5 / 8 }); ctx.restore();
      });
    }
    ctx.restore();
    if (powerOn) {
      const tagX = Math.min(CONFIG.W - 52, hx + 22);
      this.card(tagX, y - 4, 46, 18, 9, PAL.butter, 2);
      this.label(`强力×${game.powerLeft}`, tagX + 23, y + 5, { size: 10, weight: 800 });
    }
  }

  /* ------------------------------ 物品 ------------------------------ */
  /** 收集当前槽位中恰好已有 2 只的团子 ID（用于池塘同款呼吸呼应） */
  private pairWantedSet(): Set<ItemId> {
    const counts = new Map<ItemId, number>();
    this.game.tray.forEach(it => {
      if (it && it.typeId !== 'wild') counts.set(it.typeId, (counts.get(it.typeId) ?? 0) + 1);
    });
    const wanted = new Set<ItemId>();
    counts.forEach((n, id) => { if (n === 2) wanted.add(id); });
    return wanted;
  }

  private drawItemAuras(items: PondItem[], pairWanted: Set<ItemId>): void {
    if (REDUCED) return;
    const { ctx, game } = this;
    items.forEach(it => {
      if (it.state === 'pond' && pairWanted.has(it.typeId)) {
        const pulse = 0.5 + 0.5 * Math.sin(game.pondT * 6 + it.phase);
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.beginPath(); ctx.arc(0, 0, it.r + 4 + pulse * 2.5, 0, 7);
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1.8;
        ctx.globalAlpha = 0.45 + 0.45 * pulse;
        ctx.strokeStyle = PAL.goldDeep;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else if (it.state === 'moving' && it.ty < CONFIG.pond.y0 + 108) {
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.beginPath(); ctx.arc(0, 0, it.r + 5, 0, 7);
        ctx.globalAlpha = 0.45 * Math.sin(clamp01(it.dt) * Math.PI);
        ctx.strokeStyle = PAL.gold;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  private drawItemShadows(items: PondItem[]): void {
    const { ctx } = this;
    items.forEach(it => {
      if (it.state !== 'pond') return;
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.sprite('fx/shadow', { scale: it.r / REF_R });
      ctx.restore();
    });
  }

  private drawItemFlashes(items: PondItem[]): void {
    const { ctx } = this;
    items.forEach(it => {
      if (it.state === 'gone' || it.state === 'tray') return;
      const fx = this.fxOf(it);
      if (fx.flash <= 0) return;
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.beginPath(); ctx.arc(0, 0, it.r * 1.05, 0, 7);
      ctx.globalAlpha = clamp01(fx.flash / 0.12) * 0.8;
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.restore();
    });
  }

  private drawItem(it: PondItem): void {
    if (it.state === 'gone' || it.state === 'tray') return;
    const { ctx, game } = this;
    const fx = this.fxOf(it);
    // 过关收尾时池里团子原地蹦跳欢呼；狂热中也换上开心脸
    const cheer = game.clearT > 0 && it.state === 'pond' && it.isRoamer();
    const joyful = cheer || (game.feverT > 0 && it.state === 'pond');
    ctx.save();
    ctx.translate(it.x, it.y - (cheer && !REDUCED ? Math.abs(Math.sin(game.pondT * 9 + it.phase)) * 7 : 0));
    const s = it.state === 'deliver'
      ? 1 + (SLOT_R / it.r - 1) * easeOutCubic(clamp01(it.dt))
      : 1;
    const moveScale = it.state === 'moving' ? 1 + Math.sin(clamp01(it.dt) * Math.PI) * 0.14 : 1;
    const q = spring(fx.sqT, 0.26);
    const moveTilt = it.state === 'pond' && it.isRoamer() ? Math.max(-0.18, Math.min(0.18, it.mvx * 0.004)) : 0;
    const sway = it.state === 'hooked' ? Math.sin(game.pondT * 5) * 0.09
      : it.rot * 0.4 + Math.sin(game.pondT * it.driftSpd + it.phase) * 0.06 + moveTilt;

    // 投递/洗牌飞行切向体积守恒拉伸
    const pv = this.itemVel.get(it);
    let flyAngle = 0, flyStretch = 1;
    if (!REDUCED && pv && (it.state === 'deliver' || it.state === 'moving')) {
      const spd = Math.hypot(pv.vx, pv.vy);
      if (spd > 20) {
        flyAngle = Math.atan2(pv.vy, pv.vx);
        flyStretch = 1 + Math.min(0.16, spd * 0.00024);
      }
    }
    if (flyStretch > 1) {
      ctx.rotate(flyAngle);
      ctx.scale(s * moveScale * flyStretch, s * moveScale / flyStretch);
      ctx.rotate(-flyAngle + sway * 0.35);
    } else {
      ctx.rotate(sway);
      ctx.scale(s * moveScale * (1 + q), s * moveScale * (1 - q));
    }
    const k = it.type.kind;
    if (k === 'doll' || k === 'wild') {
      const face = it.state === 'falling' ? 'shock'
        : (joyful || it.state === 'hooked' || it.state === 'deliver' || it.state === 'moving') ? 'happy' : 'normal';
      this.drawDoll(it, face, 'dolls');
    } else if (k === 'rock') this.drawRock(it);
    else if (k === 'puffer') this.drawBombDoll(it);
    else if (k === 'star') this.drawClockItem(it);
    ctx.restore();
  }

  private drawRock(it: PondItem): void {
    const { ctx, game } = this;
    const variant = Math.min(2, Math.floor(((it.phase % 6.28) + 6.28) % 6.28 / 6.28 * 3));
    ctx.sprite(`items/rock-${variant}`, { scale: it.r / REF_R });
    const zt = (game.pondT * 0.6 + it.phase) % 1;
    ctx.save();
    ctx.globalAlpha = 1 - zt;
    ctx.translate(it.r * 0.85, -it.r * (0.7 + zt * 0.6));
    ctx.sprite('items/rock-z', { scale: Math.max(9, it.r * 0.5) / (REF_R * 0.5) });
    ctx.restore();
  }

  private drawClockItem(it: PondItem): void {
    const { ctx, game } = this;
    const k = it.r / REF_R;
    ctx.sprite('fx/clock-glow', { scale: k * (1.7 + 0.15 * Math.sin(game.pondT * 3)) / 1.7 });
    ctx.save();
    ctx.rotate(Math.sin(game.pondT * 9) * 0.08);
    ctx.sprite('items/clock', { scale: k });
    ctx.restore();
  }

  /** 红色炸弹团子：心跳膨胀 + 导火索火星 + 钩子逼近警戒动画 */
  private drawBombDoll(it: PondItem): void {
    const { ctx, game } = this;
    const claw = game.claw;
    const tipY = claw.y + CONFIG.hookLen;
    const inDropPath = Math.abs(claw.x - it.x) < it.r + 18 && tipY < it.y + it.r;
    const alert = game.scene === 'play' && claw.state === 'DROP'
      && (inDropPath || Math.hypot(claw.x - it.x, tipY - it.y) < 95);
    const t = game.pondT;
    const freq = alert ? 12 : 5.2;
    const rawPulse = 0.5 + 0.5 * Math.sin(t * freq + it.phase);
    // 柔和心跳曲线，警戒时振幅更大
    const beat = Math.pow(rawPulse, 2.2);
    const scaleBoost = 1 + (alert ? 0.14 : 0.075) * beat;
    const r = it.r * (REDUCED ? 1 : scaleBoost);
    const jitterX = !REDUCED && (alert || beat > 0.8) ? Math.sin(t * 48 + it.phase) * (alert ? 1.5 : 0.55) : 0;

    ctx.save();
    ctx.translate(jitterX, 0);

    // 1) 外圈脉动红色警示光环（临撞时叠加淡红虚线警示圈）
    if (!REDUCED) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.22 + beat * (alert ? 0.25 : 0.12)), 0, 7);
      ctx.globalAlpha = (alert ? 0.34 : 0.18) * (0.45 + 0.55 * beat);
      ctx.fillStyle = '#FF4D5E';
      ctx.fill();
      if (alert) {
        ctx.beginPath();
        ctx.arc(0, 0, r * (1.42 + beat * 0.15), 0, 7);
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1.6;
        ctx.globalAlpha = 0.55 + 0.35 * beat;
        ctx.strokeStyle = '#FF4D5E';
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // 2) 顶部金属帽 + 弯曲导火索 + 双层动态 4 芒火星
    ctx.save();
    ctx.roundRect(-r * 0.26, -r * 1.12, r * 0.52, r * 0.24, 3);
    this.fillStroke('#8A6A5A', 1.8);
    // 导火索弯曲弧线
    const fuseTipX = r * 0.45;
    const fuseTipY = -r * 1.25;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.12);
    ctx.quadraticCurveTo(r * 0.14, -r * 1.38, fuseTipX, fuseTipY);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = PAL.line;
    ctx.stroke();
    // 火星动态闪烁（旋转 + 呼吸缩放）
    const sparkPulse = REDUCED ? 1 : 0.78 + 0.42 * Math.abs(Math.sin(t * 18 + it.phase));
    ctx.save();
    ctx.translate(fuseTipX, fuseTipY);
    ctx.rotate(REDUCED ? 0.2 : t * 7 + it.phase);
    ctx.scale(sparkPulse, sparkPulse);
    this.starPath(0, 0, r * 0.36, 0.36);
    ctx.fillStyle = '#FF6B3D';
    ctx.fill();
    this.starPath(0, 0, r * 0.24, 0.38);
    ctx.fillStyle = '#FFE270';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.1, 0, 7);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // 3) 团子圆润红体（鲜红主色 + 底部弧形阴影 + 顶部高光斑 + 手账统一描边）
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 7);
    ctx.fillStyle = '#FF4D5E';
    ctx.fill();
    // 底部弧形阴影
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, r * 0.46, r * 0.78, r * 0.42, 0, 0.15, Math.PI - 0.15);
    ctx.fillStyle = '#D93349';
    ctx.globalAlpha = 0.72;
    ctx.fill();
    ctx.restore();
    // 心跳峰值时叠加微弱热红高光
    if (!REDUCED && beat > 0.35) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.94, 0, 7);
      ctx.globalAlpha = (beat - 0.35) * (alert ? 0.28 : 0.16);
      ctx.fillStyle = '#FF8FA3';
      ctx.fill();
      ctx.restore();
    }
    // 顶部高光斑与小高光点
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(-r * 0.34, -r * 0.46, r * 0.28, r * 0.14, -0.5, 0, 7);
    ctx.fillStyle = '#FFB3BD';
    ctx.globalAlpha = 0.82;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-r * 0.1, -r * 0.62, r * 0.08, 0, 7);
    ctx.fillStyle = '#FFFFFF';
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.restore();
    // 统一外轮廓描边
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 7);
    ctx.lineWidth = LW;
    ctx.strokeStyle = PAL.line;
    ctx.stroke();

    // 4) 可爱又危险的表情：紧皱怒眉 + 带高光圆眼 + 双颊腮红 + 憋气小嘴
    ctx.save();
    // 腮红
    ctx.fillStyle = '#FF8B99';
    ctx.globalAlpha = 0.75;
    [-1, 1].forEach(s => {
      ctx.beginPath();
      ctx.ellipse(s * r * 0.46, r * 0.16, r * 0.16, r * 0.1, 0, 0, 7);
      ctx.fill();
    });
    ctx.globalAlpha = 1;

    // 眼睛（警戒时不眨眼）
    const blinking = !alert && it.blink % 3.2 < 0.12;
    ctx.strokeStyle = PAL.ink;
    ctx.fillStyle = PAL.ink;
    ctx.lineCap = 'round';
    [-1, 1].forEach(s => {
      const ex = s * r * 0.28;
      const ey = -r * 0.02;
      if (blinking) {
        ctx.beginPath();
        ctx.arc(ex, ey + r * 0.03, r * 0.11, Math.PI * 1.1, Math.PI * 1.9);
        ctx.lineWidth = Math.max(1.6, r * 0.1);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(ex, ey, r * 0.115, 0, 7);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ex - r * 0.035, ey - r * 0.035, r * 0.042, 0, 7);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.fillStyle = PAL.ink;
      }
      // 紧皱八字怒眉
      ctx.beginPath();
      ctx.moveTo(ex - s * r * 0.15, ey - r * 0.24);
      ctx.lineTo(ex + s * r * 0.1, ey - r * 0.13);
      ctx.lineWidth = Math.max(1.8, r * 0.11);
      ctx.stroke();
    });

    // 嘴：警戒时张口惊怒，平时憋气小嘟嘴
    if (alert) {
      ctx.beginPath();
      ctx.ellipse(0, r * 0.26, r * 0.16, r * 0.14, 0, 0, 7);
      ctx.fillStyle = '#7A202E';
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, r * 0.08);
      ctx.strokeStyle = PAL.ink;
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-r * 0.14, r * 0.25);
      ctx.quadraticCurveTo(0, r * 0.16, r * 0.14, r * 0.25);
      ctx.lineWidth = Math.max(1.6, r * 0.095);
      ctx.strokeStyle = PAL.ink;
      ctx.stroke();
    }
    ctx.restore();

    // 5) 右上角跳动热气符号（3 条放射短线，随脉动闪现）
    if (!REDUCED && (alert || beat > 0.35)) {
      const pop = alert ? 1 : (beat - 0.35) / 0.65;
      ctx.save();
      ctx.globalAlpha = clamp01(pop);
      ctx.translate(-r * 0.78, -r * 0.78);
      ctx.strokeStyle = '#FF4D5E';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      [-0.45, 0, 0.45].forEach(ang => {
        const a = -Math.PI * 0.75 + ang;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.14, Math.sin(a) * r * 0.14);
        ctx.lineTo(Math.cos(a) * r * (0.28 + 0.08 * pop), Math.sin(a) * r * (0.28 + 0.08 * pop));
        ctx.stroke();
      });
      ctx.restore();
    }

    ctx.restore();
  }

  /* ------------------------------ 槽位 ------------------------------ */
  private drawTray(): void {
    const { ctx, game } = this;
    const filled = game.tray.filter(Boolean).length;
    const danger = filled >= 5 && (game.scene === 'play' || game.scene === 'fail');
    const pulse = danger ? 0.5 + 0.5 * Math.sin(game.pondT * (filled >= 6 ? 10 : 5)) : 0;
    const top = CONFIG.trayY - 31, h = 62;
    // 1) 纯矢量层：底卡 + 危险外框 + 槽位格 + 数量角标底
    this.card(10, top, CONFIG.W - 20, h, 18, PAL.honey, 4);
    if (danger) {
      ctx.roundRect(10, top, CONFIG.W - 20, h, 18);
      ctx.globalAlpha = 0.45 + 0.55 * pulse;
      ctx.lineWidth = 2.5 + pulse * 2; ctx.strokeStyle = PAL.danger; ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const tagW = 54;
    this.card(CONFIG.W - 24 - tagW, top - 15, tagW, 22, 11, danger ? PAL.danger : PAL.paper, 2);
    const counts = game.tray.reduce<Record<string, number>>((m, it) => {
      if (it) m[it.typeId] = (m[it.typeId] ?? 0) + 1;
      return m;
    }, {});
    const cheering = this.trayCheerT > 0;
    const critical = filled >= 6 && game.scene === 'play';
    game.tray.forEach((it, i) => {
      const cx = slotX(i), cy = CONFIG.trayY;
      const pairHint = !!it && it.typeId !== 'wild' && counts[it.typeId] === 2;
      const lastEmpty = !it && critical;
      ctx.roundRect(cx - 20, cy - 21, 40, 42, 11);
      ctx.fillStyle = pairHint ? PAL.butter : lastEmpty ? 'rgba(200,57,79,0.12)' : PAL.paper;
      ctx.fill();
      ctx.lineWidth = it ? 2 : 1.6;
      ctx.strokeStyle = pairHint ? PAL.goldDeep : lastEmpty ? PAL.danger : (it ? PAL.line : 'rgba(107,74,58,0.45)');
      if (!it) ctx.setLineDash([4, 4]);
      if (lastEmpty && !REDUCED) ctx.globalAlpha = 0.55 + 0.45 * pulse;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    });

    // 2) 纯精灵层：全部槽位团子一次性合批绘制
    game.tray.forEach((it, i) => {
      if (!it) return;
      const cx = slotX(i), cy = CONFIG.trayY;
      const s = SLOT_R / it.r;
      const b = spring(this.slotKick[i], 0.32);
      const rip = spring(this.slotRipple[i], 0.12);
      const cheerY = cheering && !REDUCED ? -Math.abs(Math.sin(this.trayCheerT * 18 + i)) * 5 : 0;
      const anxiousX = critical && !REDUCED ? Math.sin(game.pondT * 36 + i * 2.1) * 0.8 : 0;
      ctx.save();
      ctx.translate(cx + anxiousX, cy + 3 + cheerY);
      ctx.scale(s * (1 + b + rip), s * (1 - b - rip));
      const face = cheering ? 'happy' : danger ? 'worried' : 'normal';
      this.drawDoll(it, face, 'dolls-tray');
      ctx.restore();
    });

    // 3) 矢量星标 + 数量角标文字
    if (!REDUCED) {
      game.tray.forEach((it, i) => {
        if (!it || it.typeId === 'wild' || counts[it.typeId] !== 2) return;
        const cx = slotX(i), cy = CONFIG.trayY;
        const starY = cy - 16 + Math.sin(game.pondT * 7 + i) * 1.8;
        this.starPath(cx + 13, starY, 4.5, 0.5);
        ctx.fillStyle = PAL.gold; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
      });
    }
    this.label(`${filled} / ${CONFIG.traySlots}`, CONFIG.W - 24 - tagW / 2, top - 4,
      { size: 12, weight: 800, color: danger ? '#FFFFFF' : PAL.ink });
  }

  /** 局内四件套道具栏（强力抓 / 洗牌 / 魔法棒 / 清障锤） */
  private drawPropBar(): void {
    const { ctx, game } = this;
    const inv = game.props;
    const filled = game.tray.filter(Boolean).length;
    const danger = filled >= 5 && game.scene === 'play';
    const items = PROP_IDS.map((id, i) => {
      const b = PROP_BTN(i);
      const cnt = inv[id] ?? 0;
      const disabled = (game.crisisT > 0 && id !== 'wand')
        || (id === 'power' && game.powerLeft > 0)
        || (id === 'shuffle' && !game.hasPondDolls())
        || (id === 'wand' && !game.canWand())
        || (id === 'hammer' && !game.hasObstacles());
      return { id, i, b, cnt, disabled, sc: this.btnScale(`prop_${id}`) };
    });

    // 1) 纯矢量层：脉冲引导环 + 按钮底卡 + 图标 + 右上角角标圆底
    items.forEach(({ id, i, b, cnt, disabled, sc }) => {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      if (danger && !disabled && cnt > 0 && (id === 'wand' || id === 'shuffle') && !REDUCED) {
        const p = 0.5 + 0.5 * Math.sin(game.pondT * 7 + i);
        ctx.save();
        ctx.globalAlpha = 0.35 + 0.45 * p;
        ctx.roundRect(b.x - 2.5 - p * 1.5, b.y - 2.5 - p * 1.5, b.w + 5 + p * 3, b.h + 5 + p * 3, 14);
        ctx.lineWidth = 2;
        ctx.strokeStyle = PAL.coral;
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      ctx.translate(-cx, -cy);
      if (disabled) ctx.globalAlpha = 0.5;
      this.card(b.x, b.y, b.w, b.h, 12, PAL.paper, 2);
      this.iconProp(id, b.x + 17, b.y + b.h / 2, 7.5, PAL.ink);
      ctx.restore();

      const bx = b.x + b.w - 4, by = b.y + 3;
      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(sc, sc);
      ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, 7);
      ctx.fillStyle = cnt > 0 ? PAL.coral : PAL.butter; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.line; ctx.stroke();
      ctx.restore();
    });

    // 2) 纯文字层：道具名称与角标数字连续绘制
    items.forEach(({ id, b, cnt, disabled, sc }) => {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      ctx.translate(-cx, -cy);
      if (disabled) ctx.globalAlpha = 0.5;
      this.label(PROPS[id].name, b.x + 51, b.y + b.h / 2 + 1, { size: 12, weight: 800 });
      ctx.restore();

      const bx = b.x + b.w - 4, by = b.y + 3;
      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(sc, sc);
      this.label(cnt > 0 ? String(cnt) : '+', 0, 1, { size: 10, weight: 800, color: PAL.btnInk });
      ctx.restore();
    });
  }

  private drawToast(): void {
    const { ctx, toast } = this;
    if (!toast) return;
    ctx.save();
    ctx.globalAlpha = clamp01(toast.life * 2);
    this.card(58, 218, CONFIG.W - 116, 36, 18, PAL.butter, 3);
    this.label(toast.text, CONFIG.W / 2, 236, { size: 13, weight: 800 });
    ctx.restore();
  }

  /** 四段式吸拢：前 30% 微扩蓄力挤压，后 70% 旋弧冲向中心并点亮暖金光晕 */
  private drawMerges(): void {
    const { ctx } = this;
    this.merges.forEach(m => {
      const raw = clamp01(m.t / MERGE_T);
      if (raw > 0.3) {
        const gk = (raw - 0.3) / 0.7;
        ctx.save();
        ctx.globalAlpha = gk * 0.45;
        ctx.beginPath(); ctx.arc(m.cx, m.cy, 16 + gk * 20, 0, 7);
        ctx.fillStyle = PAL.warmGlow; ctx.fill();
        ctx.restore();
      }
      m.pts.forEach((p, idx) => {
        if (raw < 0.3) {
          const k = easeOutCubic(raw / 0.3);
          const dx = p.x - m.cx, dy = p.y - m.cy;
          const x = p.x + dx * 0.08 * k, y = p.y + dy * 0.08 * k;
          const s = SLOT_R / p.item.r;
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(s * (1 + 0.16 * k), s * (1 - 0.14 * k));
          this.drawDoll(p.item, 'happy', 'dolls-tray');
          ctx.restore();
        } else {
          const k = easeInCubic((raw - 0.3) / 0.7);
          const arc = Math.sin(k * Math.PI) * (14 + idx * 4);
          const s = SLOT_R / p.item.r * (1 + 0.32 * k);
          ctx.save();
          ctx.translate(p.x + (m.cx - p.x) * k, p.y + (m.cy - p.y) * k - arc);
          ctx.rotate((idx - 1) * 0.35 * k);
          ctx.scale(s, s);
          this.drawDoll(p.item, 'happy', 'dolls-tray');
          ctx.restore();
        }
      });
    });
  }

  private drawWandTargetRings(): void {
    const { ctx } = this;
    this.wandTargetRings.forEach(r => {
      const k = 1 - r.life / r.maxLife;
      ctx.save();
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.beginPath();
      ctx.arc(r.x, r.y, 12 + easeOutBack(clamp01(k * 1.4)) * 14, 0, 7);
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = PAL.gold;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    });
  }

  private drawWandArcs(): void {
    const { ctx } = this;
    this.wandArcs.forEach(a => {
      const k = clamp01(1 - a.life / a.maxLife);
      const mx = (a.sx + a.tx) / 2 + 40;
      const my = (a.sy + a.ty) / 2 - 36;
      const u = 1 - k;
      const hx = u * u * a.sx + 2 * u * k * mx + k * k * a.tx;
      const hy = u * u * a.sy + 2 * u * k * my + k * k * a.ty;
      ctx.save();
      ctx.globalAlpha = 1 - k * 0.85;
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.quadraticCurveTo(mx, my, a.tx, a.ty);
      ctx.lineWidth = 4 * (1 - k) + 1.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = PAL.gold;
      ctx.stroke();
      // 星头光球推进
      ctx.translate(hx, hy);
      ctx.rotate(k * 8);
      this.starPath(0, 0, 9 * (1 - k * 0.35), 0.45);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.goldDeep; ctx.stroke();
      ctx.restore();
    });
  }

  private drawChargeOrbs(): void {
    const { ctx } = this;
    const tx = this.game.claw.x, ty = this.game.claw.y + 8;
    this.chargeOrbs.forEach(o => {
      if (o.delay > 0) return;
      const t = clamp01(o.t), u = 1 - t;
      const x = u * u * o.sx + 2 * u * t * o.cx + t * t * tx;
      const y = u * u * o.sy + 2 * u * t * o.cy + t * t * ty;
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 7);
      ctx.fillStyle = PAL.gold; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, 3, 0, 7);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.restore();
    });
  }

  private drawHammerStrikes(): void {
    const { ctx } = this;
    this.hammers.forEach(h => {
      const t = h.t;
      let rot = -0.7;
      let alpha = 1;
      let sc = 1;
      if (t < 0.1) {
        // 蓄力后仰
        const k = easeOutCubic(t / 0.1);
        rot = -0.6 - 0.55 * k;
        sc = 0.8 + 0.35 * k;
      } else if (t < 0.16) {
        // 猛砸下劈
        const k = easeInCubic((t - 0.1) / 0.06);
        rot = -1.15 + 1.35 * k;
        sc = 1.15 - 0.05 * k;
      } else {
        // 回抬与淡出
        const k = clamp01((t - 0.16) / (h.dur - 0.16));
        rot = 0.2 - 0.5 * easeOutCubic(k);
        alpha = 1 - k;
        sc = 1.1 - 0.15 * k;
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      // 砸落点白光压痕
      if (t >= 0.14) {
        const ik = clamp01((t - 0.14) / 0.24);
        ctx.beginPath();
        ctx.ellipse(h.x, h.y + 4, 22 * (0.7 + 0.5 * ik), 8 * (1 - ik * 0.4), 0, 0, 7);
        ctx.fillStyle = '#FFFFFF';
        ctx.globalAlpha = alpha * (1 - ik) * 0.75;
        ctx.fill();
        ctx.globalAlpha = alpha;
      }
      ctx.translate(h.x + 14, h.y + 8);
      ctx.rotate(rot);
      ctx.scale(sc, sc);
      // 手账木柄
      ctx.roundRect(-3.5, -34, 7, 34, 3.5);
      this.fillStroke(PAL.honey, 1.8);
      // 莓果粉锤头
      ctx.roundRect(-15, -44, 30, 16, 6);
      this.fillStroke(PAL.berry, 2);
      ctx.roundRect(-11, -41, 22, 4, 2);
      ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fill();
      ctx.restore();
    });
  }

  private drawFlashStars(): void {
    const { ctx } = this;
    this.flashStars.forEach(s => {
      const k = 1 - s.life / s.maxLife;
      const r = s.maxR * easeOutQuart(k);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.translate(s.x, s.y);
      ctx.rotate(k * 0.5);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        const rr = i % 2 === 0 ? r : r * 0.24;
        if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fillStyle = s.color; ctx.fill();
      ctx.restore();
    });
  }

  private drawOrbs(): void {
    const { ctx } = this;
    this.orbs.forEach(o => {
      if (o.delay > 0) return;
      const t = clamp01(o.t);
      const u = 1 - t;
      const x = u * u * o.sx + 2 * u * t * o.cx + t * t * o.tx;
      const y = u * u * o.sy + 2 * u * t * o.cy + t * t * o.ty;
      ctx.save();
      // 流光拉丝拖尾
      o.trail.forEach((pt, ti) => {
        const f = (ti + 1) / (o.trail.length + 1);
        ctx.globalAlpha = f * 0.55;
        ctx.beginPath(); ctx.arc(pt[0], pt[1], 1.5 + f * 4.5, 0, 7);
        ctx.fillStyle = o.color; ctx.fill();
      });
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(x, y, 7, 0, 7);
      ctx.fillStyle = o.color; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.restore();
    });
  }

  private drawPraise(): void {
    const p = this.praise;
    if (!p) return;
    const { ctx } = this;
    // 盖章砸落：1.55 → 0.90（0~0.13s），随后弹簧回稳至 1.0
    let inK = 1;
    if (!REDUCED) {
      if (p.t < 0.13) {
        inK = 1.55 - 0.65 * easeInCubic(p.t / 0.13);
      } else {
        inK = 1 - spring(p.t - 0.13, 0.12);
      }
    }
    const outK = p.t > p.dur - 0.28 ? clamp01((p.dur - p.t) / 0.28) : 1;
    const liftY = p.t > p.dur - 0.28 ? (1 - outK) * -14 : 0;
    ctx.save();
    ctx.globalAlpha = outK;
    ctx.translate(CONFIG.W / 2, 168 + liftY);
    ctx.rotate(p.tilt);
    ctx.scale(inK, inK);
    this.card(-74, -20, 148, 40, 20, p.bg, 3);
    this.starPath(-52, 0, 7, 0.48);
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.line; ctx.stroke();
    this.starPath(52, 0, 7, 0.48);
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.stroke();
    this.label(p.text, 0, 1, { size: 17, weight: 800, color: PAL.btnInk });
    ctx.restore();
  }

  private drawRings(): void {
    const { ctx } = this;
    this.rings.forEach(r => {
      const k = 1 - r.life / r.maxLife;
      ctx.beginPath(); ctx.arc(r.x, r.y, 8 + easeOutCubic(k) * r.maxR, 0, 7);
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = r.width * (1 - k) + 1; ctx.strokeStyle = r.color; ctx.stroke();
      ctx.globalAlpha = 1;
    });
  }

  /** 多阶段漫画风红色爆炸动画：12 角爆裂星芒 + 6 朵环形红橙火球云团 */
  private drawExplosions(): void {
    const { ctx } = this;
    this.explosions.forEach(ex => {
      const k = clamp01(ex.t / ex.dur);
      // 阶段 1：中心 12 角漫画爆裂星芒（前 48% 时长）
      if (k < 0.48) {
        const sk = clamp01(k / 0.48);
        const outerR = ex.r * (0.9 + 2.7 * easeOutBack(Math.min(1, sk * 1.15)));
        const innerR = outerR * 0.44;
        ctx.save();
        ctx.translate(ex.x, ex.y);
        ctx.rotate(ex.seed + sk * 0.45);
        ctx.globalAlpha = sk < 0.65 ? 1 : clamp01(1 - (sk - 0.65) / 0.35);
        // 外层炽红 12 角芒 + 手账描边
        ctx.beginPath();
        for (let i = 0; i < 24; i++) {
          const a = (i * Math.PI) / 12;
          const rr = i % 2 === 0 ? outerR : innerR;
          if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
          else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        this.fillStroke('#FF4D5E', 2);
        // 内层亮金 12 角芒
        ctx.beginPath();
        for (let i = 0; i < 24; i++) {
          const a = (i * Math.PI) / 12 + 0.08;
          const rr = (i % 2 === 0 ? outerR : innerR) * 0.64;
          if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
          else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fillStyle = '#FFE270';
        ctx.fill();
        // 白热核心
        ctx.beginPath();
        ctx.arc(0, 0, outerR * 0.24 * (1 - sk * 0.4), 0, 7);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.restore();
      }
      // 阶段 2：6 朵环形辐射扩张的卡通红橙火球/热烟云团
      if (k > 0.08) {
        const pk = clamp01((k - 0.08) / 0.92);
        const ease = easeOutQuart(pk);
        const alpha = pk < 0.35 ? 0.92 : clamp01(0.92 * (1 - (pk - 0.35) / 0.65));
        const puffColor = pk < 0.28 ? '#FF4D5E' : pk < 0.62 ? '#FF8F4C' : '#FFD4D9';
        const puffs = REDUCED ? 4 : 6;
        for (let i = 0; i < puffs; i++) {
          const ang = ex.seed + (i * Math.PI * 2) / puffs;
          const dist = ex.r * (0.45 + 2.55 * ease);
          const pr = ex.r * (0.45 + 0.55 * Math.sin(pk * Math.PI));
          const px = ex.x + Math.cos(ang) * dist;
          const py = ex.y + Math.sin(ang) * dist - pk * 14;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(px, py, pr, 0, 7);
          ctx.fillStyle = puffColor;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = PAL.line;
          ctx.stroke();
          // 亮色高光内圈
          ctx.beginPath();
          ctx.arc(px - pr * 0.24, py - pr * 0.24, pr * 0.32, 0, 7);
          ctx.fillStyle = '#FFF4D8';
          ctx.globalAlpha = alpha * 0.6;
          ctx.fill();
          ctx.restore();
        }
      }
    });
  }

  /** 爆炸瞬间全屏柔和红色闪光 */
  private drawScreenFlash(): void {
    const f = this.screenFlash;
    if (!f) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = clamp01(f.life / f.maxLife) * f.alpha;
    ctx.fillStyle = f.color;
    ctx.fillRect(0, 0, CONFIG.W, CONFIG.H);
    ctx.restore();
  }
  private drawParticle(p: Particle): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = clamp01(p.life / p.maxLife * 1.6);
    ctx.translate(p.x, p.y); ctx.rotate(p.spin);
    if (p.shape === 'heart') {
      this.heartPath(p.size * 1.1);
      ctx.fillStyle = p.color; ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
    } else if (p.shape === 'star') {
      this.starPath(0, 0, p.size * 1.05, 0.46);
      ctx.fillStyle = p.color; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = PAL.line; ctx.stroke();
    } else if (p.shape === 'dot') {
      ctx.beginPath(); ctx.arc(0, 0, p.size * 0.55, 0, 7);
      ctx.fillStyle = p.color; ctx.fill();
    } else if (p.shape === 'shard') {
      ctx.beginPath();
      ctx.moveTo(-p.size * 0.6, -p.size * 0.3);
      ctx.lineTo(p.size * 0.55, -p.size * 0.5);
      ctx.lineTo(p.size * 0.45, p.size * 0.55);
      ctx.lineTo(-p.size * 0.4, p.size * 0.35);
      ctx.closePath();
      ctx.fillStyle = p.color; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = PAL.line; ctx.stroke();
    } else {
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.55);
    }
    ctx.restore();
  }
  private drawFloatText(t: FloatText): void {
    const { ctx } = this;
    const age = t.maxLife - t.life;
    const s = 0.55 + 0.45 * easeOutBack(clamp01(age / 0.2));
    ctx.save();
    ctx.globalAlpha = clamp01(t.life * 1.8);
    ctx.translate(t.x, t.y); ctx.scale(s, s);
    this.label(t.text, 0, 0, { size: t.size, weight: 800, color: t.color, outline: PAL.paper });
    ctx.restore();
  }

  /* ------------------------------- HUD ------------------------------- */
  private drawHUD(): void {
    const { ctx, game } = this;
    const lv = game.level;
    const isGroups = lv.goal.type === 'groups';
    const cur = isGroups ? game.groupsDone : Math.round(this.displayScore);
    const ratio = clamp01(cur / lv.goal.n);
    const barBounce = 1 + spring(this.barPulseT, 0.14);
    const sb = 1 + spring(this.scoreBumpT, 0.16);
    const cb = REDUCED ? 1 : 1 + spring(this.comboPopT, 0.22);
    // 过关收尾：剩余时间逐格折算成分数（仅显示层，结算数值由核心在收尾结束时写入）
    const clearK = game.clearT > 0 ? easeOutCubic(clamp01((1 - game.clearT / CONFIG.clearTime - 0.12) / 0.76)) : 0;
    const shownScore = Math.round(this.displayScore + Math.floor(game.timeLeft) * 10 * clearK);
    const shownTime = game.timeLeft * (1 - clearK);
    const tr = clamp01(shownTime / lv.time);
    const urgent = game.clearT <= 0 && game.timeLeft <= 10;
    const tc = urgent ? PAL.danger : PAL.timeInk;
    const pulse = urgent ? 1 + 0.08 * Math.max(0, Math.sin(game.pondT * 12)) : 1;
    // 连击胶囊：下沿是时间窗倒计时条；狂热时变金色，倒计时条换成狂热剩余时间
    const fever = game.feverT > 0;
    const comboOn = game.combo >= 1 && game.clearT <= 0;
    const comboK = fever ? clamp01(game.feverT / CONFIG.feverTime) : clamp01(game.comboT / CONFIG.comboWindow);

    // 1) 纯矢量层：底卡 + 关卡圆章 + 进度条 + 连击胶囊 + 倒计时圆盘
    this.card(12, 12, CONFIG.W - 24, 80, 18);
    ctx.beginPath(); ctx.arc(46, 52, 23, 0, 7); this.fillStroke(PAL.coral);

    ctx.save();
    ctx.translate(172, 50);
    ctx.scale(1, barBounce);
    ctx.translate(-172, -50);
    ctx.roundRect(82, 43, 180, 14, 7); ctx.fillStyle = PAL.track; ctx.fill();
    if (ratio > 0) {
      const fillW = Math.max(14, 180 * ratio);
      ctx.roundRect(82, 43, fillW, 14, 7); ctx.fillStyle = PAL.mintDeep; ctx.fill();
      if (this.barShine > 0) {
        ctx.save();
        ctx.globalAlpha = this.barShine * 0.55;
        ctx.roundRect(82, 43, fillW, 14, 7);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.restore();
      }
      if (!REDUCED && this.barSweepT < 0.35 && fillW > 22) {
        const k = easeOutCubic(this.barSweepT / 0.35);
        const sw = Math.min(24, fillW * 0.4);
        const sx = 82 + 4 + Math.max(0, fillW - sw - 8) * k;
        ctx.save();
        ctx.globalAlpha = Math.sin(k * Math.PI) * 0.65;
        ctx.roundRect(sx, 45, sw, 10, 5);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.roundRect(82, 43, 180, 14, 7); ctx.lineWidth = LW; ctx.strokeStyle = PAL.line; ctx.stroke();
    if (isGroups) {
      ctx.strokeStyle = 'rgba(107,74,58,0.35)'; ctx.lineWidth = 1.2;
      Array.from({ length: lv.goal.n - 1 }, (_, k) => 82 + 180 * (k + 1) / lv.goal.n).forEach(x => {
        ctx.beginPath(); ctx.moveTo(x, 46); ctx.lineTo(x, 54); ctx.stroke();
      });
    }
    ctx.restore();

    if (comboOn) {
      ctx.save();
      ctx.translate(234, 72);
      ctx.scale(cb, cb);
      ctx.roundRect(-32, -9, 64, 18, 9);
      ctx.fillStyle = fever ? PAL.gold : PAL.butter; ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.line; ctx.stroke();
      ctx.restore();
      ctx.roundRect(206, 84, 56, 3.5, 1.75); ctx.fillStyle = PAL.track; ctx.fill();
      if (comboK > 0) {
        ctx.roundRect(206, 84, Math.max(3.5, 56 * comboK), 3.5, 1.75);
        ctx.fillStyle = fever ? PAL.goldDeep : comboK < 0.3 ? PAL.danger : PAL.coral; ctx.fill();
      }
    }

    ctx.save();
    ctx.translate(322, 52); ctx.scale(pulse, pulse);
    ctx.beginPath(); ctx.arc(0, 0, 25, 0, 7); ctx.fillStyle = PAL.paper; ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = PAL.track; ctx.stroke();
    if (tr > 0) {
      ctx.beginPath(); ctx.arc(0, 0, 25, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * tr);
      ctx.lineCap = 'round'; ctx.strokeStyle = urgent ? PAL.danger : PAL.mintDeep; ctx.stroke();
    }
    ctx.restore();

    // 2) 纯文字层：连续绘制 HUD 所有 Label
    this.label('第', 46, 39, { size: 9, weight: 700, color: PAL.btnInk });
    this.label(String(game.levelIdx + 1), 46, 55, { size: 20, weight: 800, color: PAL.btnInk });
    this.label(isGroups ? '目标  凑齐三只消除' : '目标  拿到分数', 82, 31, { size: 12, weight: 600, color: PAL.ink2, align: 'left' });
    this.label(`${Math.min(cur, lv.goal.n)} / ${lv.goal.n}`, 262, 31, { size: 12, weight: 800, color: PAL.ink, align: 'right' });

    ctx.save();
    ctx.translate(82, 74); ctx.scale(sb, sb);
    this.label(`分数 ${shownScore}`, 0, 0, { size: 12, weight: 700, color: PAL.ink2, align: 'left' });
    ctx.restore();
    if (comboOn) {
      const comboText = fever ? `狂热 x${game.combo}` : game.combo > 1 ? `连击 x${game.combo}` : '再消 x2';
      ctx.save();
      ctx.translate(234, 72); ctx.scale(cb, cb);
      this.label(comboText, 0, 0.5, { size: 11, weight: 800, color: fever ? PAL.btnInk : PAL.scoreInk });
      ctx.restore();
    }

    ctx.save();
    ctx.translate(322, 52); ctx.scale(pulse, pulse);
    this.label(String(Math.ceil(shownTime)), 0, -1, { size: 18, weight: 800, color: tc });
    this.label('秒', 0, 14, { size: 9, weight: 700, color: PAL.ink2 });
    ctx.restore();
  }

  private drawSlipBanner(): void {
    const { ctx, game } = this;
    ctx.save();
    ctx.globalAlpha = clamp01(game.slipBanner * 2);
    this.card(40, 166, CONFIG.W - 80, 58, 16);
    this.washiTape(CONFIG.W / 2, 166, 70, 14, 0.04, PAL.butter);
    this.label('哎呀，独角兽滑走了', CONFIG.W / 2, 189, { size: 15, weight: 800 });
    this.label('激励视频点位：看广告可稳住钩子', CONFIG.W / 2, 209, { size: 11, weight: 600, color: PAL.ink2 });
    ctx.restore();
  }

  private drawTutor(): void {
    const { ctx, game } = this;
    const lv = game.level;
    const first = game.levelIdx === 0;
    const title = first ? '看准时机，点击屏幕放钩' : (lv.tip ?? `第 ${game.levelIdx + 1} 关 · 加油`);
    const sub = first ? '凑齐 3 只同款自动消除，7 格放满就输' : (lv.goal.type === 'groups' ? `目标：消除 ${lv.goal.n} 组` : `目标：拿到 ${lv.goal.n} 分`);
    ctx.save();
    ctx.globalAlpha = clamp01(game.tutorT * 2);
    const y = 176 + (1 - easeOutCubic(clamp01((3.5 - game.tutorT) * 4))) * -8;
    this.card(44, y, CONFIG.W - 88, 50, 25);
    this.label(title, CONFIG.W / 2, y + 18, { size: 14, weight: 800 });
    this.label(sub, CONFIG.W / 2, y + 36, { size: 11, weight: 600, color: PAL.ink2 });
    ctx.restore();
  }

  /* ------------------------------- 界面 ------------------------------- */
  private drawButton(b: Button, primary = true, kickKey?: string): void {
    const { ctx } = this;
    const r = b.h / 2;
    const sc = kickKey ? this.btnScale(kickKey) : 1;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    ctx.save();
    if (sc !== 1) {
      ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
    }
    ctx.roundRect(b.x, b.y + 4, b.w, b.h, r); ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.roundRect(b.x, b.y, b.w, b.h, r); this.fillStroke(primary ? PAL.coral : PAL.paper);
    if (primary) {
      ctx.roundRect(b.x + 12, b.y + 6, b.w - 24, b.h * 0.28, b.h * 0.14);
      ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fill();
      if (!REDUCED) {
        const cycle = this.game.pondT % 3.2;
        if (cycle < 0.48) {
          const k = easeOutCubic(cycle / 0.48);
          const sw = Math.min(34, (b.w - r * 2) * 0.32);
          const sx = b.x + r + Math.max(0, b.w - r * 2 - sw) * k;
          ctx.save();
          ctx.globalAlpha = Math.sin(k * Math.PI) * 0.35;
          ctx.roundRect(sx, b.y + 5, sw, b.h - 10, (b.h - 10) / 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.restore();
        }
      }
    }
    const color = primary ? PAL.btnInk : PAL.ink;
    if (b.icon === 'tv') {
      const long = b.label.length > 6;
      this.iconTv(b.x + b.w / 2 - (long ? 68 : 48), b.y + b.h / 2, 9, color);
      this.label(b.label, b.x + b.w / 2 + (long ? 14 : 12), b.y + b.h / 2 + 1, { size: long ? 14 : 16, weight: 800, color });
    } else {
      this.label(b.label, b.x + b.w / 2, b.y + b.h / 2 + 1, { size: primary ? 17 : 14, weight: 800, color });
    }
    ctx.restore();
  }

  private drawMenu(): void {
    const { ctx, game } = this;
    const t = game.pondT;
    const bob = (ph: number, amp = 6) => (REDUCED ? 0 : Math.sin(t * 2 + ph) * amp);
    const dolls: [number, number, string, number, number][] = [
      [95, 232, 'ui/menu-rabbit-normal', 28, 1.2], [282, 230, 'ui/menu-bear-normal', 28, 2.4], [187, 192, 'ui/menu-cat-happy', 50, 0],
    ];
    dolls.forEach(([x, y, name, r, ph]) => {
      ctx.save();
      ctx.translate(x, y + bob(ph));
      const q = REDUCED ? 0 : Math.sin(t * 4 + ph) * 0.03;
      ctx.scale(1 + q, 1 - q);
      ctx.beginPath(); ctx.ellipse(0, r * 1.02 - bob(ph), r * 0.8, r * 0.16, 0, 0, 7);
      ctx.fillStyle = 'rgba(107,74,58,0.12)'; ctx.fill();
      this.drawUiDoll(name, name.endsWith('-happy') ? undefined : t + r);
      ctx.restore();
    });
    ctx.roundRect(CONFIG.W / 2 - 98, 292, 196, 14, 7);
    ctx.fillStyle = PAL.butter; ctx.fill();
    this.label('团子捞捞乐', CONFIG.W / 2, 290, { size: 38, weight: 800 });
    this.label('钩子捞团子 · 凑齐三只就消除', CONFIG.W / 2, 334, { size: 14, weight: 600, color: PAL.ink2 });
    this.label('30 个池塘关卡 · 4 种道具助阵', CONFIG.W / 2, 356, { size: 13, weight: 600, color: PAL.ink2 });
    this.drawButton(BTN.start, true, 'start');
    this.label('Cocos 版 · 数值与原型一致', CONFIG.W / 2, CONFIG.H - 22, { size: 11, weight: 600, color: PAL.ink2 });
  }

  private drawLevelSelect(): void {
    const { ctx, game } = this;
    this.washiTape(CONFIG.W / 2, 66, 120, 22, -0.03, PAL.coral);
    this.label('选择池塘', CONFIG.W / 2, 92, { size: 24, weight: 800 });
    this.label('收集星星，解锁下一关', CONFIG.W / 2, 120, { size: 12, weight: 600, color: PAL.ink2 });
    this.drawCoinPill(CONFIG.W - 58, 42, game.coins);
    const stars = game.stars;
    const unlock = game.unlock;
    LEVELS.forEach((_, i) => {
      const [cx, baseY] = levelButtonCenter(i);
      const pop = REDUCED ? 1 : easeOutBack(clamp01((this.sceneT - i * 0.008) / 0.22));
      if (pop <= 0.01) return;
      const isNext = i === unlock - 1 && !stars[i];
      const cy = baseY + (isNext && !REDUCED ? Math.sin(game.pondT * 4) * 3 : 0);
      const unlocked = i < unlock;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(pop, pop);
      ctx.translate(-cx, -cy);
      ctx.beginPath(); ctx.arc(cx, cy + 3, 24, 0, 7); ctx.fillStyle = PAL.shadow; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, 24, 0, 7);
      if (unlocked) {
        this.fillStroke(PAL.coral);
        ctx.beginPath(); ctx.ellipse(cx - 7, cy - 10, 6.5, 3.8, -0.5, 0, 7);
        ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fill();
        this.label(String(i + 1), cx, cy + 1, { size: 18, weight: 800, color: PAL.btnInk });
      } else {
        ctx.fillStyle = PAL.paper; ctx.fill();
        ctx.setLineDash([4, 4]); ctx.lineWidth = 1.8; ctx.strokeStyle = 'rgba(107,74,58,0.5)'; ctx.stroke();
        ctx.setLineDash([]);
        this.iconLock(cx, cy, 10);
      }
      const s = stars[i] ?? 0;
      [-1, 0, 1].forEach((o, k) => {
        this.starPath(cx + o * 12, cy + 31 - (o === 0 ? 2 : 0), 5);
        ctx.fillStyle = k < s ? PAL.gold : PAL.paper; ctx.fill();
        ctx.lineWidth = 1.4; ctx.strokeStyle = k < s ? PAL.line : 'rgba(107,74,58,0.35)'; ctx.stroke();
      });
      ctx.restore();
    });
    this.drawButton(BTN.levelsBack, false, 'levelsBack');
  }

  /** 面板弹出：遮罩淡入 + 卡片 ease-out-back 缩放 */
  private panelIn(cy: number): void {
    const { ctx } = this;
    const t = this.sceneT;
    ctx.fillStyle = `rgba(90,61,49,${(0.38 * clamp01(t / 0.2)).toFixed(3)})`;
    ctx.fillRect(0, 0, CONFIG.W, CONFIG.H);
    const pop = REDUCED ? 1 : easeOutBack(clamp01(t / 0.32));
    ctx.translate(CONFIG.W / 2, cy); ctx.scale(pop, pop); ctx.translate(-CONFIG.W / 2, -cy);
  }

  private drawWinPanel(): void {
    const { ctx, game } = this;
    const t = this.sceneT;
    ctx.save();
    this.panelIn(340);
    const pk = 1 + spring(this.panelKickT, 0.03);
    ctx.translate(CONFIG.W / 2, 340); ctx.scale(pk, pk); ctx.translate(-CONFIG.W / 2, -340);
    this.card(36, 120, CONFIG.W - 72, 456, 24);
    this.washiTape(CONFIG.W / 2, 122, 110, 24, -0.04, PAL.coral);
    this.label('过关啦', CONFIG.W / 2, 170, { size: 28, weight: 800 });

    // 3 星满星旋转暖光射线
    if (game.winStars === 3 && t > 0.72) {
      ctx.save();
      ctx.translate(CONFIG.W / 2, 222);
      ctx.rotate(REDUCED ? 0 : t * 0.45);
      ctx.globalAlpha = 0.22 * clamp01((t - 0.72) / 0.3);
      ctx.fillStyle = PAL.butter;
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI * 2) / 10;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a - 0.11) * 96, Math.sin(a - 0.11) * 96);
        ctx.lineTo(Math.cos(a + 0.11) * 96, Math.sin(a + 0.11) * 96);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    const starsDef: [number, number, number][] = [[-72, 230, 26], [0, 218, 34], [72, 230, 26]];
    starsDef.forEach(([dx, y, r], k) => {
      const x = CONFIG.W / 2 + dx;
      this.starPath(x, y, r);
      ctx.fillStyle = PAL.track; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(107,74,58,0.35)'; ctx.stroke();
      if (k >= game.winStars) return;
      const p = clamp01((t - 0.3 - k * 0.22) / 0.25);
      if (p <= 0) return;
      const s = REDUCED
        ? 1
        : p < 0.64
          ? 1.75 - 0.83 * easeInCubic(p / 0.64)
          : 1 - spring((p - 0.64) * 0.25, 0.14);
      ctx.save();
      ctx.globalAlpha = clamp01(p * 3.5);
      ctx.translate(x, y);
      ctx.rotate(REDUCED ? 0 : (1 - p) * (k % 2 ? 0.5 : -0.5));
      ctx.scale(s, s);
      this.starPath(0, 0, r);
      this.fillStroke(PAL.gold, 2.2);
      ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.25, r * 0.16, r * 0.09, -0.6, 0, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fill();
      ctx.restore();
    });
    const shown = Math.round(game.winScore * easeOutCubic(clamp01((t - 0.35) / 0.8)));
    const coinsShown = Math.round(game.winCoins * easeOutCubic(clamp01((t - 0.55) / 0.6)));
    // 三项星级条件：达成的点亮金点
    const critNames = ['时间充裕', '槽位从容', `连击 x${CONFIG.starCombo}`];
    critNames.forEach((_, k) => {
      ctx.beginPath(); ctx.arc(CONFIG.W / 2 + (k - 1) * 76 - 24, 266, 4, 0, 7);
      ctx.fillStyle = game.winCrit[k] ? PAL.gold : PAL.track; ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = game.winCrit[k] ? PAL.line : 'rgba(107,74,58,0.35)'; ctx.stroke();
    });
    critNames.forEach((name, k) => {
      this.label(name, CONFIG.W / 2 + (k - 1) * 76 + 5, 266.5, { size: 10, weight: 700, color: game.winCrit[k] ? PAL.ink : PAL.ink2 });
    });
    this.label('本关得分', CONFIG.W / 2, 284, { size: 11, weight: 600, color: PAL.ink2 });
    this.label(String(shown), CONFIG.W / 2, 308, { size: 30, weight: 800, color: PAL.scoreInk });
    this.label(`消除 ${game.groupsDone} 组 · 最高连击 x${game.maxCombo}`, CONFIG.W / 2, 338, { size: 13, weight: 700, color: PAL.ink });
    const coinPop = t > 0.55 ? 1 + spring(t - 0.55, 0.14) : 1;
    ctx.save();
    ctx.translate(CONFIG.W / 2, 366); ctx.scale(coinPop, coinPop);
    this.label(`金币 +${coinsShown}`, 0, 0, { size: 14, weight: 800, color: PAL.scoreInk });
    ctx.restore();
    const isLast = game.levelIdx + 1 >= LEVELS.length;
    this.drawButton({ ...BTN.next, label: isLast ? '全部通关 · 再玩一次' : '下一关' }, true, 'next');
    this.drawButton(BTN.retry, false, 'retry');
    this.drawButton(BTN.winMenu, false, 'winMenu');
    ctx.restore();
  }

  private drawFailPanel(): void {
    const { ctx, game } = this;
    ctx.save();
    this.panelIn(330);
    this.card(36, 120, CONFIG.W - 72, 436, 24);
    this.washiTape(CONFIG.W / 2, 122, 110, 24, 0.04, PAL.mintDeep);
    const full = game.failReason === 'full';
    this.label(full ? '槽位满啦' : '时间到啦', CONFIG.W / 2, 170, { size: 26, weight: 800 });
    this.label(full ? '7 个格子都放满了，没法凑成三只' : '只差一点点就达标了', CONFIG.W / 2, 200, { size: 13, weight: 600, color: PAL.ink2 });
    ctx.save();
    ctx.translate(CONFIG.W / 2, 272);
    if (!REDUCED) ctx.rotate(Math.sin(this.sceneT * 3.2) * 0.04);
    ctx.sprite(full ? 'ui/fail-rabbit-worried' : 'ui/fail-rabbit-shock');
    ctx.restore();
    const inv = game.props;
    const canRescue = full && (inv.wand ?? 0) > 0 && game.canWand();
    if (canRescue) {
      this.drawButton({ ...BTN.rescueWand, label: `魔法棒消一组 ×${inv.wand}` }, false, 'rescueWand');
    } else {
      this.label('演示：复活按钮 = 激励视频点位（正式版接平台广告）', CONFIG.W / 2, 352, { size: 11, weight: 600, color: PAL.ink2 });
    }
    if (!game.reviveUsed) this.drawButton(BTN.revive, true, 'revive');
    this.drawButton(BTN.failRetry, false, 'failRetry');
    this.drawButton(BTN.failMenu, false, 'failMenu');
    ctx.restore();
  }

  /** 关后小卖部（随机折扣道具 + 广告免费领 1 个） */
  private drawShop(): void {
    const { ctx, game } = this;
    this.card(24, 70, 327, 530, 22);
    this.washiTape(CONFIG.W / 2, 72, 110, 24, -0.03, PAL.coral);
    this.label('小卖部', CONFIG.W / 2, 108, { size: 24, weight: 800 });
    this.drawCoinPill(CONFIG.W - 36, 108, game.coins);
    const inv = game.props;
    game.shopOffers.forEach((offer, i) => {
      const c = SHOP_CARD(i);
      const def = PROPS[offer.id];
      const sc = this.btnScale(`shop_${i}`);
      const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
      if (offer.sold) ctx.globalAlpha = 0.55;
      this.card(c.x, c.y, c.w, c.h, 16, PAL.paper, 4);
      ctx.beginPath(); ctx.arc(c.x + 38, c.y + c.h / 2, 22, 0, 7);
      this.fillStroke(PAL.cream, 1.8);
      this.iconProp(offer.id, c.x + 38, c.y + c.h / 2, 13, PAL.ink);
      this.label(`${def.name}（持有 ${inv[offer.id] ?? 0}）`, c.x + 72, c.y + 32, { size: 15, weight: 800, align: 'left' });
      this.label(def.desc, c.x + 72, c.y + 56, { size: 11, weight: 600, color: PAL.ink2, align: 'left' });
      if (offer.price < def.price && !offer.sold) {
        const fold = Math.round((offer.price / def.price) * 10);
        this.card(c.x + c.w - 78, c.y + 10, 64, 20, 10, PAL.coral, 2);
        this.label(`${fold}折`, c.x + c.w - 46, c.y + 20, { size: 11, weight: 800, color: PAL.btnInk });
      }
      if (offer.sold) {
        const st = this.shopStampT[i] ?? 9;
        const stampSc = !REDUCED && st < 0.35
          ? (st < 0.12 ? 1.65 - 0.73 * easeInCubic(st / 0.12) : 1 - spring(st - 0.12, 0.12))
          : 1;
        ctx.save();
        ctx.translate(c.x + c.w - 46, c.y + c.h / 2);
        ctx.rotate(-0.15);
        ctx.scale(stampSc, stampSc);
        ctx.roundRect(-26, -13, 52, 26, 6);
        ctx.fillStyle = PAL.paper; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = PAL.coral; ctx.stroke();
        this.label('已购', 0, 1, { size: 12, weight: 800, color: PAL.coral });
        ctx.restore();
      } else {
        this.card(c.x + c.w - 78, c.y + c.h - 44, 64, 28, 14, PAL.butter, 2);
        this.label(`${offer.price}币`, c.x + c.w - 46, c.y + c.h - 29, { size: 13, weight: 800 });
      }
      ctx.restore();
    });
    if (!game.shopAdUsed) this.drawButton(BTN.shopAd, false, 'shopAd');
    this.drawButton({ ...BTN.shopStart, label: `开始第 ${game.nextLevelIdx + 1} 关` }, true, 'shopStart');
  }
}
