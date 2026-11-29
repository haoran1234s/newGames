/**
 * 团子捞捞乐 · 玩法核心（与渲染无关）
 *
 * 从 claw-machine-demo/index.html 原样移植的游戏逻辑：钩子状态机、7 格槽位凑三消除、
 * 障碍物/道具、闯关目标与进度存储。不依赖 Cocos（不 import 'cc'），因此：
 *  - Node 24 可直接运行（类型擦除），用于单元测试
 *  - Cocos 工程中原样使用，表现层通过 emit 事件播放音效、粒子、飘字、震动
 *
 * 写法约束：不使用 enum / namespace / 构造函数参数属性（Node 类型擦除不支持）；单文件无相对导入。
 * 坐标系：与原型一致，逻辑分辨率 375×667，原点左上、y 向下（表现层自行转换）。
 */

/* ================================ 配置 ================================ */

/** 池塘矩形区域 */
export interface PondRect { x0: number; x1: number; y0: number; y1: number }

/** 手感调参（数值与原型完全一致） */
export const CONFIG = {
  W: 375, H: 667,
  railY: 110,                // 钩子滑轨高度
  clawHomeY: 142,            // 钩子待机高度
  clawSwingAmplitude: 140,   // 摆动幅度 px
  clawDropSpeed: 540,        // 下落速度 px/s
  clawRiseBase: 400,         // 上升基准速度（实际速度 = 该值 / 物品重量）
  closeAnimTime: 0.18,       // 闭合动画秒数
  hookLen: 26,               // 钩尖到爪头的距离（碰撞点偏移）
  pond: { x0: 22, x1: 353, y0: 248, y1: 512 } as PondRect,
  trayY: 626,                // 槽位中心高度
  traySlots: 7,              // 槽位数
  slotW: 46,                 // 单槽宽度
  slipBase: 0,               // 滑落概率基数（0 = 暂关闭滑落机制，后续需要再恢复）
  deliverTime: 0.36,         // 物品飞入槽位动画秒数
  moveTime: 0.45,            // 洗牌移动动画秒数
  powerRiseMult: 2.5,        // 强力抓拉升速度倍率
  powerHooks: 3,             // 每次强力抓生效次数
  powerReach: 14,            // 强力抓额外判定半径 px
  stunTime: 1.0,             // 河豚爆炸眩晕秒数
  roamSpeedMin: 26,          // 团子最小巡航速度 px/s
  roamSpeedMax: 48,          // 团子最大巡航速度 px/s
  roamArriveDist: 12,        // 到达航点判定半径 px
  roamTurnRate: 2.8,         // 转向平滑插值速率
};

/* ============================== 物品与关卡 ============================== */

export type ItemKind = 'doll' | 'rock' | 'puffer' | 'star' | 'wild';
export type Rarity = 'common' | 'rare' | 'legend';
export type DollId = 'cat' | 'rabbit' | 'bear' | 'strawberry' | 'shiba' | 'unicorn';
export type ItemId = DollId | 'rock' | 'puffer' | 'star' | 'wild';

/** 物品类型定义 */
export interface ItemType {
  kind: ItemKind;
  name: string;
  weight: number;
  rarity?: Rarity;
  score?: number;
  slippery?: number;
}

/** 物品类型注册表 */
export const ITEMS: Record<ItemId, ItemType> = {
  cat:        { kind: 'doll', name: '奶猫团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  rabbit:     { kind: 'doll', name: '灰灰兔团',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  bear:       { kind: 'doll', name: '云朵熊团',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  strawberry: { kind: 'doll', name: '草莓兔团',   rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  shiba:      { kind: 'doll', name: '柴犬元宝',   rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  unicorn:    { kind: 'doll', name: '彩虹独角兽', rarity: 'legend', score: 500, weight: 1.55, slippery: 0 },
  rock:       { kind: 'rock',   name: '石头',     weight: 2.6, score: 10 },
  puffer:     { kind: 'puffer', name: '炸弹团子', weight: 1.0 },
  star:       { kind: 'star',   name: '时钟星',   weight: 0.8 },
  wild:       { kind: 'wild',   name: '万能团子', weight: 1.0, score: 150 },
};

/** 可凑三的团子 id（不含万能） */
export const DOLL_IDS = (Object.keys(ITEMS) as ItemId[]).filter(k => ITEMS[k].kind === 'doll') as DollId[];

/** 局内道具 ID */
export type PropId = 'power' | 'shuffle' | 'wand' | 'hammer';

/** 局内道具遍历顺序 */
export const PROP_IDS: PropId[] = ['power', 'shuffle', 'wand', 'hammer'];

/** 道具配置定义 */
export interface PropDef {
  name: string;
  price: number;
  desc: string;
}

/** 道具注册表 */
export const PROPS: Record<PropId, PropDef> = {
  power:   { name: '强力抓', price: 60,  desc: '3 钩范围大、拉升更快' },
  shuffle: { name: '洗牌',   price: 80,  desc: '槽里同款团子浮到最上层' },
  wand:    { name: '魔法棒', price: 120, desc: '自动凑齐一组并消除' },
  hammer:  { name: '清障锤', price: 80,  desc: '敲碎全部石头和炸弹团子' },
};

/** 经济与初始背包常量 */
export const ECONOMY = {
  startCoins: 200,
  startProps: { power: 2, shuffle: 2, wand: 1, hammer: 1 } as Record<PropId, number>,
  shopDiscounts: [0.5, 0.7, 0.8, 1],
};

/** 关后商店单条商品报价 */
export interface ShopOffer {
  id: PropId;
  price: number;
  sold: boolean;
}

/** 关卡目标 */
export interface LevelGoal { type: 'groups' | 'score'; n: number }

/** 关卡配置 */
export interface LevelDef {
  goal: LevelGoal;
  time: number;
  swing: number;
  tip?: string;
  dolls: Partial<Record<DollId, number>>;
  rocks: number;
  puffers: number;
  stars: number;
  wilds: number;
}

/* 设计原则：每关池塘过关后至少还能富余 2 组完整团子；分数关不靠连击也能稳过 */
const BASE_LEVELS: LevelDef[] = [
  { goal: { type: 'groups', n: 3 },  time: 45, swing: 1.5,
    dolls: { cat: 6, rabbit: 6, bear: 6 }, rocks: 0, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 3 },  time: 50, swing: 1.55, tip: '新朋友：石头很重，拉上来很慢',
    dolls: { cat: 6, rabbit: 6, bear: 6, strawberry: 3, shiba: 3 }, rocks: 2, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 4 },  time: 55, swing: 1.6, tip: '团子种类变多，想好再下钩',
    dolls: { cat: 6, rabbit: 6, bear: 6, strawberry: 6 }, rocks: 2, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'score', n: 600 }, time: 55, swing: 1.65, tip: '小心红色炸弹团子，钩到会爆炸',
    dolls: { cat: 6, rabbit: 6, bear: 6, strawberry: 3, shiba: 3 }, rocks: 2, puffers: 1, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 4 },  time: 55, swing: 1.7, tip: '时间更紧，障碍更多',
    dolls: { cat: 6, rabbit: 6, bear: 3, strawberry: 6, shiba: 3 }, rocks: 3, puffers: 1, stars: 1, wilds: 0 },
  { goal: { type: 'score', n: 800 }, time: 60, swing: 1.75, tip: '独角兽超值 500 分，但很重哦',
    dolls: { cat: 6, rabbit: 3, bear: 3, strawberry: 6, shiba: 3, unicorn: 3 }, rocks: 3, puffers: 1, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 5 },  time: 60, swing: 1.8, tip: '彩虹团子可以替代任意一只',
    dolls: { cat: 6, rabbit: 6, bear: 3, strawberry: 6, shiba: 3 }, rocks: 3, puffers: 1, stars: 1, wilds: 1 },
  { goal: { type: 'score', n: 1000 }, time: 65, swing: 1.9, tip: '最终考验：全员出动',
    dolls: { cat: 6, rabbit: 3, bear: 3, strawberry: 6, shiba: 6, unicorn: 3 }, rocks: 3, puffers: 2, stars: 1, wilds: 2 },
];

/** 确定性生成第 9~30 关配置（锐齿难度曲线，保证至少富余 2 组完整团子） */
function genLevel(n: number): LevelDef {
  const saw = [0, 0.4, 0.8, 1.2, -0.3][(n - 1) % 5];
  const d = (n - 9) / 3 + saw;
  const six = n >= 15;   // 第 15 关起有独角兽
  const dolls: Partial<Record<DollId, number>> = six
    ? { cat: 6, rabbit: 3, bear: 3, strawberry: 6, shiba: 6, unicorn: 3 }
    : { cat: 6, rabbit: 6, bear: 3, strawberry: 6, shiba: 3 };
  const G = six ? 9 : 8;
  const total = six ? 1700 : 1100;
  const dd = Math.max(0, d);
  const goal: LevelGoal = n % 2
    ? { type: 'groups', n: Math.min(6, 5 + Math.floor(dd / 4)) }
    : { type: 'score', n: Math.floor(total * (G - 2) / G * Math.min(0.95, 0.85 + dd * 0.015) / 100) * 100 };
  const baseTime = six && dd >= 4 ? 68 : 64;
  const relaxBonus = n % 5 === 0 ? 4 : 0;
  const time = Math.max(55, Math.min(70, Math.round(baseTime - d * 1.4 + relaxBonus)));
  const swing = Math.min(2.3, +(1.75 + dd * 0.06).toFixed(2));
  const rocks = Math.min(5, 2 + Math.floor(dd / 2));
  const puffers = Math.min(3, 1 + Math.floor(dd / 3));
  const stars = d >= 4 ? 2 : 1;
  const wilds = n % 3 === 0 ? 2 : 1;
  const tip = n === 9
    ? '新章节：卡住了就用下面的道具'
    : n === 15
      ? '独角兽回来了，用强力抓拉得更快'
      : n % 5 === 0
        ? '喘口气：这关轻松一点'
        : undefined;
  return { goal, time, swing, ...(tip ? { tip } : {}), dolls, rocks, puffers, stars, wilds };
}

/** 全 30 关配置（前 8 关教学，后 22 关确定性生成） */
export const LEVELS: LevelDef[] = [
  ...BASE_LEVELS,
  ...Array.from({ length: 22 }, (_, i) => genLevel(i + 9)),
];

/** 按稀有度分层的生成高度区间（适配缩高后的池塘 y1=512） */
const SPAWN_BANDS: Record<string, [number, number]> = {
  common: [257, 371], rare: [367, 474], legend: [434, 488],
  rock: [340, 488], puffer: [295, 443], star: [259, 398], wild: [367, 470],
};
/** 各类物品半径区间 */
const SIZE_RANGE: Record<string, [number, number]> = {
  common: [16, 20], rare: [17, 22], legend: [22, 25],
  rock: [18, 22], puffer: [16, 20], star: [12, 13], wild: [17, 20],
};

/* ================================ 实体 ================================ */

export type ItemState = 'pond' | 'hooked' | 'deliver' | 'moving' | 'falling' | 'tray' | 'gone';
export type Rng = () => number;

/** 池塘中的物品（团子/障碍/道具），带漂浮漂移 */
export class PondItem {
  type: ItemType;
  typeId: ItemId;
  /** 漂浮锚点 */
  ax: number; ay: number;
  x: number; y: number; r: number;
  state: ItemState = 'pond';
  /** 漂浮相位 / 水平漂移幅度 / 漂移速度 */
  phase: number; driftAmp: number; driftSpd: number;
  rot: number;
  /** 眨眼计时（表现层用） */
  blink: number;
  /** 投递/洗牌动画：进度 0..1、起点、目标槽位 */
  dt = 0; fromX = 0; fromY = 0; slotIdx = -1;
  /** 洗牌移动目标坐标 */
  tx = 0; ty = 0;
  /** 滑落抛物线速度 */
  vx = 0; vy = 0;
  /** 全图漫游状态：目标航点、当前速度、巡航速度、到达停留倒计时 */
  wpX = 0; wpY = 0;
  hasWaypoint = false;
  mvx = 0; mvy = 0;
  swimSpd: number;
  pauseT: number;
  private rng: Rng;

  constructor(typeId: ItemId, x: number, y: number, r: number, rng: Rng = Math.random) {
    const rand = (a: number, b: number) => a + rng() * (b - a);
    this.rng = rng;
    this.type = ITEMS[typeId];
    this.typeId = typeId;
    this.ax = x; this.ay = y;
    this.x = x; this.y = y; this.r = r;
    this.phase = rand(0, 6.28);
    this.driftAmp = rand(6, 14);
    this.driftSpd = rand(0.5, 1.1);
    this.rot = rand(-0.3, 0.3);
    this.blink = rand(0, 3);
    this.swimSpd = rand(CONFIG.roamSpeedMin, CONFIG.roamSpeedMax);
    this.pauseT = rand(0, 0.35);
  }

  /** 是否为可全图漫游的团子（普通团子或万能团子） */
  isRoamer(): boolean {
    return this.type.kind === 'doll' || this.type.kind === 'wild';
  }

  /** 在池塘有效区域内随机挑选下一个漫游航点 */
  pickWaypoint(pond: PondRect, minDist = 60): void {
    const pad = this.r + 4;
    const rawX0 = pond.x0 + pad, rawX1 = pond.x1 - pad;
    const rawY0 = pond.y0 + pad, rawY1 = pond.y1 - pad;
    const x0 = rawX1 < rawX0 ? (pond.x0 + pond.x1) / 2 : rawX0;
    const x1 = rawX1 < rawX0 ? x0 : rawX1;
    const y0 = rawY1 < rawY0 ? (pond.y0 + pond.y1) / 2 : rawY0;
    const y1 = rawY1 < rawY0 ? y0 : rawY1;
    let tx = x0, ty = y0;
    for (let i = 0; i < 4; i++) {
      tx = x0 + this.rng() * (x1 - x0);
      ty = y0 + this.rng() * (y1 - y0);
      if (dist2(tx, ty, this.ax, this.ay) >= minDist ** 2) break;
    }
    this.wpX = tx;
    this.wpY = ty;
    this.hasWaypoint = true;
  }

  /** 重置漫游状态（洗牌、滑落入水等重新落位时调用） */
  resetRoam(pond: PondRect, pauseMin = 0.25, pauseMax = 0.85): void {
    this.mvx = 0;
    this.mvy = 0;
    this.pauseT = pauseMin + this.rng() * (pauseMax - pauseMin);
    this.pickWaypoint(pond);
  }

  /** 每帧更新漂浮位置（仅 pond 状态） */
  drift(t: number): void {
    this.x = this.ax + Math.sin(t * this.driftSpd + this.phase) * this.driftAmp;
    this.y = this.ay + Math.sin(t * this.driftSpd * 1.3 + this.phase * 2) * 4;
  }

  /** 每帧更新全图漫游轨迹（非漫游物品退化为原地漂浮） */
  roam(dt: number, t: number, pond: PondRect): void {
    if (this.driftAmp <= 0) {
      this.x = this.ax;
      this.y = this.ay;
      return;
    }
    if (!this.isRoamer()) {
      this.drift(t);
      return;
    }
    if (!this.hasWaypoint) this.pickWaypoint(pond);

    const pad = this.r + 4;
    const rawX0 = pond.x0 + pad, rawX1 = pond.x1 - pad;
    const rawY0 = pond.y0 + pad, rawY1 = pond.y1 - pad;
    const x0 = rawX1 < rawX0 ? (pond.x0 + pond.x1) / 2 : rawX0;
    const x1 = rawX1 < rawX0 ? x0 : rawX1;
    const y0 = rawY1 < rawY0 ? (pond.y0 + pond.y1) / 2 : rawY0;
    const y1 = rawY1 < rawY0 ? y0 : rawY1;

    if (this.pauseT > 0) {
      this.pauseT = Math.max(0, this.pauseT - dt);
      const damp = Math.exp(-6 * dt);
      this.mvx *= damp;
      this.mvy *= damp;
    } else {
      const dx = this.wpX - this.ax;
      const dy = this.wpY - this.ay;
      const dist = Math.hypot(dx, dy);
      if (dist < CONFIG.roamArriveDist) {
        this.pauseT = 0.2 + this.rng() * 0.7;
        this.pickWaypoint(pond);
      } else {
        const arrive = Math.min(1, Math.max(0.4, dist / 45));
        const spd = this.swimSpd * arrive;
        const dvx = (dx / dist) * spd;
        const dvy = (dy / dist) * spd;
        const steer = Math.min(1, dt * CONFIG.roamTurnRate);
        this.mvx += (dvx - this.mvx) * steer;
        this.mvy += (dvy - this.mvy) * steer;
      }
    }

    this.ax += this.mvx * dt;
    this.ay += this.mvy * dt;
    if (this.ax < x0) { this.ax = x0; this.mvx = Math.abs(this.mvx) * 0.5; }
    else if (this.ax > x1) { this.ax = x1; this.mvx = -Math.abs(this.mvx) * 0.5; }
    if (this.ay < y0) { this.ay = y0; this.mvy = Math.abs(this.mvy) * 0.5; }
    else if (this.ay > y1) { this.ay = y1; this.mvy = -Math.abs(this.mvy) * 0.5; }

    const bobX = Math.sin(t * this.driftSpd + this.phase) * 2.5;
    const bobY = Math.sin(t * this.driftSpd * 1.3 + this.phase * 2) * 2.5;
    this.x = Math.max(pond.x0 + this.r, Math.min(pond.x1 - this.r, this.ax + bobX));
    this.y = Math.max(pond.y0 + this.r, Math.min(pond.y1 - this.r, this.ay + bobY));
  }
}

export type ClawStateName = 'SWING' | 'DROP' | 'CLOSE' | 'RISE' | 'STUN';

/** 钩子状态 */
export interface ClawState {
  state: ClawStateName;
  swingT: number; x: number; y: number;
  /** 爪臂张开度 1=全开 0=闭合 */
  openAngle: number; closeT: number;
  grabbed: PondItem | null;
  /** 预设滑落高度（null = 本钩不滑落） */
  slipAtY: number | null;
  accuracy: number; stunT: number;
  /** 即将滑落时颤抖 */
  tremble: boolean;
  /** 本钩是否处于强力钩强化中 */
  powered: boolean;
}

/* ================================ 事件 ================================ */

export type SfxName = 'drop' | 'clamp' | 'grab' | 'miss' | 'deposit' | 'eliminate' | 'slip' | 'explode'
  | 'star' | 'tick' | 'win' | 'fail' | 'rock' | 'splash' | 'starPop'
  | 'tap' | 'coin' | 'power' | 'shuffle' | 'wand' | 'hammer' | 'rescue' | 'pairHint' | 'progressHit';

/** 槽位消除时的单只团子 */
export interface MergePoint { x: number; y: number; item: PondItem }

/**
 * 逻辑 → 表现层事件。颜色/字号等视觉细节由表现层按 preset / style 决定，核心只描述「发生了什么」
 */
export type GameEvent =
  | { type: 'sfx'; name: SfxName; arg?: number }
  | { type: 'buzz'; ms: number }
  | { type: 'burst'; preset: 'puffer' | 'clock' | 'land' | 'winConfetti' | 'winHearts' | 'revive' | 'hammer' | 'wand'; x: number; y: number; item?: PondItem }
  | { type: 'ring'; preset: 'puffer' | 'clock' | 'hammer'; x: number; y: number }
  | { type: 'ripple'; x: number; y: number }
  | { type: 'text'; style: 'score' | 'scoreBig' | 'combo' | 'rock' | 'time' | 'boom'; x: number; y: number; text: string }
  | { type: 'hookHit'; item: PondItem }
  | { type: 'slotKick'; idx: number }
  | { type: 'merge'; pts: MergePoint[]; cx: number; cy: number; mult: number; gained?: number; source?: 'match' | 'wand' }
  | { type: 'toast'; text: string }
  | { type: 'prop'; id: PropId }
  | { type: 'scene'; scene: SceneName };

export type SceneName = 'menu' | 'levels' | 'play' | 'win' | 'fail' | 'shop';
export type FailReason = '' | 'full' | 'time';

/** 键值存储（浏览器 localStorage / Cocos sys.localStorage 均满足） */
export interface KVStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 内存存储（测试用） */
export class MemoryStorage implements KVStorage {
  private m = new Map<string, string>();
  getItem(key: string): string | null { return this.m.get(key) ?? null; }
  setItem(key: string, value: string): void { this.m.set(key, String(value)); }
}

/** 可复现伪随机（mulberry32），测试与回放用 */
export function seededRandom(seed: number): Rng {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

/** 槽位 i 的中心 x 坐标 */
export function slotX(i: number): number {
  const totalW = CONFIG.traySlots * CONFIG.slotW;
  return (CONFIG.W - totalW) / 2 + i * CONFIG.slotW + CONFIG.slotW / 2;
}

/* ================================ 游戏 ================================ */

export interface GameOptions {
  random?: Rng;
  storage?: KVStorage;
  /** 事件回调（表现层订阅） */
  emit?: (e: GameEvent) => void;
}

/** 游戏逻辑主体 */
export class ClawGame {
  scene: SceneName = 'menu';
  levelIdx = 0;
  score = 0;
  combo = 0;
  groupsDone = 0;
  maxCombo = 1;
  timeLeft = 0;
  lastTickSec = -1;
  reviveUsed = false;
  failReason: FailReason = '';
  winStars = 0;
  winScore = 0;
  /** 本关过关奖励金币数 */
  winCoins = 0;
  items: PondItem[] = [];
  tray: (PondItem | null)[] = Array(CONFIG.traySlots).fill(null);
  /** 强力抓剩余生效次数 */
  powerLeft = 0;
  /** 本关小卖部随机折扣报价 */
  shopOffers: ShopOffer[] = [];
  /** 本次商店是否已使用看广告领道具 */
  shopAdUsed = false;
  /** 屏幕震动量 / 滑落横幅 / 教学提示剩余时间 */
  shake = 0;
  slipBanner = 0;
  tutorT = 0;
  /** 池塘全局时间（驱动漂移） */
  pondT = 0;
  /** 顿帧剩余秒数：期间逻辑时间放慢到 8% */
  hitStop = 0;
  claw: ClawState = {
    state: 'SWING', swingT: 0, x: CONFIG.W / 2, y: CONFIG.clawHomeY,
    openAngle: 1, closeT: 0, grabbed: null, slipAtY: null, accuracy: 0, stunT: 0, tremble: false, powered: false,
  };

  private rng: Rng;
  private storage: KVStorage;
  private emitFn: (e: GameEvent) => void;

  constructor(opts: GameOptions = {}) {
    this.rng = opts.random ?? Math.random;
    this.storage = opts.storage ?? new MemoryStorage();
    this.emitFn = opts.emit ?? (() => {});
    // 新版本背包迁移/首启初始化：老存档保留金币并重置为四件套初始道具
    if (this.storage.getItem('tt_init2') === null) {
      if (this.storage.getItem('tt_coins') === null) this.coins = ECONOMY.startCoins;
      this.props = { ...ECONOMY.startProps };
      this.storage.setItem('tt_init2', '1');
    }
  }

  /* ------------------------------ 工具 ------------------------------ */
  private rand(a: number, b: number): number { return a + this.rng() * (b - a); }
  private emit(e: GameEvent): void { this.emitFn(e); }
  private sfx(name: SfxName, arg?: number): void { this.emit({ type: 'sfx', name, arg }); }
  private buzz(ms: number): void { this.emit({ type: 'buzz', ms }); }
  private setScene(scene: SceneName): void {
    this.scene = scene;
    this.emit({ type: 'scene', scene });
  }

  /* ------------------------------ 进度 ------------------------------ */
  /** 已解锁关卡数（至少 1） */
  get unlock(): number { return parseInt(this.storage.getItem('tt_unlock') ?? '1', 10); }
  set unlock(v: number) { this.storage.setItem('tt_unlock', String(v)); }
  /** 各关最高星级 */
  get stars(): Record<number, number> {
    try { return JSON.parse(this.storage.getItem('tt_stars') ?? '{}'); } catch { return {}; }
  }
  set stars(v: Record<number, number>) { this.storage.setItem('tt_stars', JSON.stringify(v)); }
  /** 当前金币数 */
  get coins(): number {
    const n = parseInt(this.storage.getItem('tt_coins') ?? '0', 10);
    return Number.isFinite(n) ? n : 0;
  }
  set coins(v: number) { this.storage.setItem('tt_coins', String(Math.max(0, Math.floor(v)))); }
  /** 背包道具数量（v2 四件套） */
  get props(): Record<PropId, number> {
    try {
      const raw = JSON.parse(this.storage.getItem('tt_props2') ?? '{}') as Partial<Record<PropId, number>>;
      return {
        power: raw.power ?? 0,
        shuffle: raw.shuffle ?? 0,
        wand: raw.wand ?? 0,
        hammer: raw.hammer ?? 0,
      };
    } catch {
      return { power: 0, shuffle: 0, wand: 0, hammer: 0 };
    }
  }
  set props(v: Record<PropId, number>) { this.storage.setItem('tt_props2', JSON.stringify(v)); }

  get level(): LevelDef { return LEVELS[this.levelIdx]; }
  /** 商店下一关索引（已是最后一关时停在当前关） */
  get nextLevelIdx(): number { return this.levelIdx + 1 >= LEVELS.length ? this.levelIdx : this.levelIdx + 1; }
  /** 池塘中是否存在可洗牌团子或万能团子 */
  hasPondDolls(): boolean {
    return this.items.some(it => it.state === 'pond' && (it.type.kind === 'doll' || it.type.kind === 'wild'));
  }
  /** 池塘中是否存在石头或河豚障碍物 */
  hasObstacles(): boolean {
    return this.items.some(it => it.state === 'pond' && (it.type.kind === 'rock' || it.type.kind === 'puffer'));
  }
  /** 当前是否可以使用魔法棒凑出一组消除 */
  canWand(): boolean {
    return this.wandPlan() !== null;
  }

  /* ------------------------------ 场景 ------------------------------ */
  goMenu(): void { this.setScene('menu'); }
  goLevels(): void { this.setScene('levels'); }
  /** 进入关后小卖部 */
  goShop(): void { this.setScene('shop'); }

  /** 开始第 idx 关（0 起） */
  startLevel(idx: number): void {
    const lv = LEVELS[idx];
    this.levelIdx = idx;
    this.score = 0; this.combo = 0; this.groupsDone = 0; this.maxCombo = 1;
    this.timeLeft = lv.time; this.lastTickSec = Math.ceil(lv.time);
    this.reviveUsed = false; this.failReason = '';
    this.items = []; this.tray = Array(CONFIG.traySlots).fill(null);
    this.powerLeft = 0;
    this.slipBanner = 0; this.tutorT = idx === 0 ? 3.5 : (lv.tip ? 3 : 1.6);
    this.hitStop = 0;
    Object.assign(this.claw, { state: 'SWING', grabbed: null, openAngle: 1, slipAtY: null, tremble: false, powered: false });

    // 生成物品：位置随机采样 + 碰撞排斥
    const P = CONFIG.pond;
    const spawnOne = (typeId: ItemId, bandKey: string) => {
      const [y0, y1] = SPAWN_BANDS[bandKey];
      const [r0, r1] = SIZE_RANGE[bandKey];
      const r = this.rand(r0, r1);
      const spot = Array.from({ length: 60 }).reduce<[number, number] | null>((found) => {
        if (found) return found;
        const x = this.rand(P.x0 + r + 4, P.x1 - r - 4);
        const y = this.rand(y0, y1);
        const overlap = this.items.some(it => dist2(x, y, it.ax, it.ay) < (r + it.r + 10) ** 2);
        return overlap ? null : [x, y];
      }, null) ?? [this.rand(P.x0 + r, P.x1 - r), this.rand(y0, y1)];
      this.items.push(new PondItem(typeId, spot[0], spot[1], r, this.rng));
    };
    (Object.keys(lv.dolls) as DollId[]).forEach(typeId => {
      Array.from({ length: lv.dolls[typeId] ?? 0 }).forEach(() => spawnOne(typeId, ITEMS[typeId].rarity as string));
    });
    const extras: [ItemId, number][] = [['rock', lv.rocks], ['puffer', lv.puffers], ['star', lv.stars], ['wild', lv.wilds]];
    extras.forEach(([id, n]) => Array.from({ length: n }).forEach(() => spawnOne(id, id)));

    this.setScene('play');
  }

  /** 玩家点击（游戏中 = 放钩） */
  tap(): void {
    if (this.scene === 'play' && this.claw.state === 'SWING') {
      this.claw.state = 'DROP';
      this.sfx('drop');
    }
  }

  /** 看广告复活：清空槽位 + 续 10 秒（每关限 1 次） */
  revive(): boolean {
    if (this.scene !== 'fail' || this.reviveUsed) return false;
    this.reviveUsed = true;
    this.tray.forEach((it, i) => {
      if (it) {
        this.emit({ type: 'burst', preset: 'revive', x: slotX(i), y: CONFIG.trayY, item: it });
        it.state = 'gone';
      }
      this.tray[i] = null;
    });
    this.items = this.items.filter(x => x.state !== 'gone');
    this.timeLeft += 10;
    this.combo = 0;
    this.setScene('play');
    this.sfx('rescue');
    return true;
  }

  /** 规划魔法棒可凑齐的一组消除（优先补全槽内数量最多的款，否则取池中最多的款） */
  private wandPlan(): { id: DollId; trayIdxs: number[]; pondItems: PondItem[] } | null {
    const trayIdxsOf = (id: DollId) => this.tray.map((it, i) => (it && it.typeId === id ? i : -1)).filter(i => i >= 0);
    const pondSorted = (id: DollId) => this.items
      .filter(it => it.state === 'pond' && it.typeId === id)
      .sort((a, b) => a.y - b.y);
    const trayOrder = [...DOLL_IDS]
      .map(id => ({ id, idxs: trayIdxsOf(id), ord: DOLL_IDS.indexOf(id) }))
      .filter(x => x.idxs.length > 0)
      .sort((a, b) => b.idxs.length - a.idxs.length || a.ord - b.ord);
    const trayMatch = trayOrder
      .map(e => ({ id: e.id, trayIdxs: e.idxs.slice(0, 3), pond: pondSorted(e.id) }))
      .find(x => x.pond.length >= 3 - x.trayIdxs.length);
    if (trayMatch) {
      const need = 3 - trayMatch.trayIdxs.length;
      return { id: trayMatch.id, trayIdxs: trayMatch.trayIdxs, pondItems: trayMatch.pond.slice(0, need) };
    }
    const pondMatch = [...DOLL_IDS]
      .map(id => ({ id, pond: pondSorted(id), ord: DOLL_IDS.indexOf(id) }))
      .sort((a, b) => b.pond.length - a.pond.length || a.ord - b.ord)
      .find(x => x.pond.length >= 3);
    return pondMatch ? { id: pondMatch.id, trayIdxs: [], pondItems: pondMatch.pond.slice(0, 3) } : null;
  }

  /** 使用局内道具（play 场景可用；满槽失败时可用魔法棒直接消一组救场） */
  useProp(id: PropId): boolean {
    const canRescue = this.scene === 'fail' && this.failReason === 'full' && id === 'wand';
    if (this.scene !== 'play' && !canRescue) return false;
    const inv = this.props;
    if ((inv[id] ?? 0) <= 0) {
      this.emit({ type: 'toast', text: '道具不够了' });
      return false;
    }
    let plan: { id: DollId; trayIdxs: number[]; pondItems: PondItem[] } | null = null;
    if (id === 'power') {
      if (this.powerLeft > 0) {
        this.emit({ type: 'toast', text: '强力抓生效中' });
        return false;
      }
    } else if (id === 'shuffle') {
      if (!this.hasPondDolls()) {
        this.emit({ type: 'toast', text: '池塘里没有团子' });
        return false;
      }
    } else if (id === 'wand') {
      plan = this.wandPlan();
      if (!plan) {
        this.emit({ type: 'toast', text: '没有可以凑齐的团子' });
        return false;
      }
    } else if (id === 'hammer') {
      if (!this.hasObstacles()) {
        this.emit({ type: 'toast', text: '池塘里没有障碍物' });
        return false;
      }
    }

    if (this.scene === 'fail') {
      this.failReason = '';
      this.setScene('play');
    }
    this.combo = 0;

    if (id === 'power') {
      this.powerLeft = CONFIG.powerHooks;
      this.sfx('power');
    } else if (id === 'shuffle') {
      const pondItems = this.items.filter(it => it.state === 'pond');
      const trayDolls = this.tray
        .filter((it): it is PondItem => !!it && it.type.kind === 'doll')
        .map(it => it.typeId as DollId);
      let targetIds: DollId[] = DOLL_IDS.filter(d => trayDolls.indexOf(d) >= 0);
      if (targetIds.length === 0) {
        const counts = DOLL_IDS
          .map(d => ({ d, n: pondItems.filter(it => it.typeId === d).length, ord: DOLL_IDS.indexOf(d) }))
          .filter(x => x.n > 0)
          .sort((a, b) => b.n - a.n || a.ord - b.ord);
        targetIds = counts.slice(0, 2).map(x => x.d);
      }
      const isWanted = (it: PondItem) => it.type.kind === 'wild' || targetIds.indexOf(it.typeId as DollId) >= 0;
      const isObs = (it: PondItem) => it.type.kind === 'rock' || it.type.kind === 'puffer';
      const wanted = pondItems.filter(isWanted);
      const obstacles = pondItems.filter(isObs);
      const others = pondItems.filter(it => !isWanted(it) && !isObs(it));
      const P = CONFIG.pond;
      const placed: { x: number; y: number; r: number }[] = [];
      const placeBand = (group: PondItem[], [y0, y1]: [number, number]) => {
        group.forEach(it => {
          let fx = this.rand(P.x0 + it.r + 4, P.x1 - it.r - 4);
          let fy = this.rand(y0, y1);
          const spot = Array.from({ length: 40 }).reduce<[number, number] | null>((found) => {
            if (found) return found;
            const cx = this.rand(P.x0 + it.r + 4, P.x1 - it.r - 4);
            const cy = this.rand(y0, y1);
            fx = cx; fy = cy;
            return placed.some(q => dist2(cx, cy, q.x, q.y) < (it.r + q.r + 6) ** 2) ? null : [cx, cy];
          }, null);
          const [tx, ty] = spot ?? [fx, fy];
          placed.push({ x: tx, y: ty, r: it.r });
          it.state = 'moving';
          it.dt = 0;
          it.fromX = it.x;
          it.fromY = it.y;
          it.tx = tx;
          it.ty = ty;
        });
      };
      placeBand(wanted, [P.y0 + 22, P.y0 + 100]);
      placeBand(others, [P.y0 + 100, P.y1 - 62]);
      placeBand(obstacles, [P.y1 - 44, P.y1 - 22]);
      this.sfx('shuffle');
      this.shake = Math.max(this.shake, 3);
    } else if (id === 'wand' && plan) {
      this.eliminate(plan.trayIdxs, ITEMS[plan.id].score ?? 0, plan.pondItems, 'wand');
      this.sfx('wand');
    } else if (id === 'hammer') {
      const obstacles = this.items.filter(it => it.state === 'pond' && (it.type.kind === 'rock' || it.type.kind === 'puffer'));
      obstacles.forEach(it => {
        this.emit({ type: 'burst', preset: 'hammer', x: it.x, y: it.y });
        this.emit({ type: 'ring', preset: 'hammer', x: it.x, y: it.y });
        this.emit({ type: 'text', style: 'boom', x: it.x, y: it.y - 20, text: '咚！' });
        it.state = 'gone';
      });
      this.items = this.items.filter(x => x.state !== 'gone');
      this.shake = Math.max(this.shake, 10);
      this.hitStop = Math.max(this.hitStop, 0.08);
      this.buzz(40);
      this.sfx('hammer');
    }

    inv[id] = inv[id] - 1;
    this.props = inv;
    this.emit({ type: 'prop', id });
    return true;
  }

  /** 在小卖部购买第 i 张报价道具 */
  buyOffer(i: number): boolean {
    if (this.scene !== 'shop') return false;
    const offer = this.shopOffers[i];
    if (!offer || offer.sold) return false;
    if (this.coins < offer.price) {
      this.emit({ type: 'toast', text: '金币不够啦' });
      return false;
    }
    this.coins -= offer.price;
    const inv = this.props;
    inv[offer.id] = (inv[offer.id] ?? 0) + 1;
    this.props = inv;
    offer.sold = true;
    this.sfx('coin');
    return true;
  }

  /** 看广告免费领取 1 个道具（商店限 1 次，局内不限） */
  adReward(id?: PropId): PropId | null {
    if (this.scene === 'shop' && this.shopAdUsed) return null;
    const picked = id ?? PROP_IDS[Math.floor(this.rng() * PROP_IDS.length)];
    const inv = this.props;
    inv[picked] = (inv[picked] ?? 0) + 1;
    this.props = inv;
    if (this.scene === 'shop') this.shopAdUsed = true;
    this.sfx('star');
    this.emit({ type: 'toast', text: `演示：看完广告获得 1 个${PROPS[picked].name}` });
    return picked;
  }

  private endWin(): void {
    const lv = this.level;
    const ratio = this.timeLeft / lv.time;
    this.winStars = ratio > 0.45 ? 3 : ratio > 0.2 ? 2 : 1;
    this.winScore = this.score + Math.floor(this.timeLeft) * 10;   // 剩余时间奖励
    this.score = this.winScore;
    this.unlock = Math.max(this.unlock, Math.min(this.levelIdx + 2, LEVELS.length));
    const stars = this.stars;
    stars[this.levelIdx] = Math.max(stars[this.levelIdx] ?? 0, this.winStars);
    this.stars = stars;
    this.winCoins = 20 + this.winStars * 15 + Math.floor(this.winScore / 100);
    this.coins += this.winCoins;
    const pool = [...PROP_IDS];
    const picks = Array.from({ length: 3 }, () => pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
    this.shopOffers = picks.map(id => ({
      id,
      price: Math.round(PROPS[id].price * ECONOMY.shopDiscounts[Math.floor(this.rng() * 4)]),
      sold: false,
    }));
    this.shopAdUsed = false;
    this.setScene('win');
    this.sfx('win');
    this.emit({ type: 'burst', preset: 'winConfetti', x: CONFIG.W / 2, y: 200 });
    this.emit({ type: 'burst', preset: 'winHearts', x: CONFIG.W / 2, y: 200 });
  }

  private endFail(reason: FailReason): void {
    if (this.scene !== 'play') return;   // 防止与过关判定同帧冲突
    this.failReason = reason;
    this.setScene('fail');
    this.sfx('fail');
  }

  /* ------------------------------ 槽位 ------------------------------ */
  /** 入槽后消除结算，返回消除组数 */
  resolveTray(): number {
    const indicesOf = (id: ItemId) => this.tray.map((it, i) => (it && it.typeId === id ? i : -1)).filter(i => i >= 0);
    let groups = 0;
    let again = true;
    while (again) {
      again = false;
      // 1) 同款自然凑三
      const triple = DOLL_IDS.find(id => indicesOf(id).length >= 3);
      if (triple) {
        this.eliminate(indicesOf(triple).slice(0, 3), ITEMS[triple].score ?? 0);
        groups++; again = true; continue;
      }
      // 2) 万能团子补对：任意同款一对 + 万能 = 消除
      const wildIdx = this.tray.findIndex(it => it?.typeId === 'wild');
      const pair = wildIdx >= 0 ? DOLL_IDS.find(id => indicesOf(id).length === 2) : undefined;
      if (pair) {
        this.eliminate([...indicesOf(pair), wildIdx], ITEMS[pair].score ?? 0);
        groups++; again = true;
      }
    }
    return groups;
  }

  /** 消除一组：计分（连击倍率）、清槽，并通知表现层做吸拢动画 */
  eliminate(idxs: number[], baseScore: number, extra: PondItem[] = [], source: 'match' | 'wand' = 'match'): void {
    const mult = Math.max(1, this.combo);
    const gained = baseScore * mult;
    this.score += gained;
    this.groupsDone++;
    this.maxCombo = Math.max(this.maxCombo, mult);
    const trayPts: MergePoint[] = idxs
      .filter(i => this.tray[i])
      .map(i => ({ x: slotX(i), y: CONFIG.trayY + 3, item: this.tray[i] as PondItem }));
    const extraPts: MergePoint[] = extra.map(it => ({ x: it.x, y: it.y, item: it }));
    const pts = [...trayPts, ...extraPts];
    const cx = pts.reduce((sum, p) => sum + p.x, 0) / Math.max(1, pts.length);
    pts.forEach(p => { p.item.state = 'gone'; });
    idxs.forEach(i => { this.tray[i] = null; });
    this.items = this.items.filter(x => x.state !== 'gone');
    this.emit({ type: 'merge', pts, cx, cy: CONFIG.trayY - 4, mult, gained, source });
    this.emit({ type: 'text', style: mult > 1 ? 'scoreBig' : 'score', x: cx, y: CONFIG.trayY - 42, text: `+${gained}` });
    if (mult > 1) this.emit({ type: 'text', style: 'combo', x: cx, y: CONFIG.trayY - 66, text: `连击 x${mult}` });
    this.checkGoal();
  }

  /** 检查关卡目标是否达成 */
  checkGoal(): void {
    const { goal } = this.level;
    const done = goal.type === 'groups' ? this.groupsDone >= goal.n : this.score >= goal.n;
    if (done && this.scene === 'play') this.endWin();
  }

  /* ------------------------------ 钩子 ------------------------------ */
  /** 下落中的碰撞检测：钩尖碰到第一个物品即命中 */
  private hookCollide(): PondItem | null {
    const { x, y } = this.claw;
    const tipY = y + CONFIG.hookLen;
    const reach = this.powerLeft > 0 ? CONFIG.powerReach : 0;
    return this.items.find(it => it.state === 'pond' && dist2(x, tipY, it.x, it.y) < (it.r + 7 + reach) ** 2) ?? null;
  }

  /** 命中物品后的分流处理 */
  private onHookHit(it: PondItem): void {
    const claw = this.claw;
    if (it.type.kind === 'puffer') {
      this.explodeAt(it);
      claw.state = 'STUN'; claw.stunT = CONFIG.stunTime;
      claw.openAngle = 1;
      return;
    }
    claw.state = 'CLOSE'; claw.closeT = 0;
    claw.grabbed = it; it.state = 'hooked';
    claw.accuracy = Math.max(0, 1 - Math.abs(it.x - claw.x) / (it.r + 20));
    this.sfx('clamp');
    // 手感：顿帧 + 闪白 + 挤压回弹（表现层处理 hookHit）+ 短震
    this.emit({ type: 'hookHit', item: it });
    this.hitStop = Math.max(this.hitStop, 0.06);
    this.buzz(15);
  }

  /** 炸弹团子爆炸：冲击波推开周围物品锚点 */
  private explodeAt(puffer: PondItem): void {
    puffer.state = 'gone';
    this.items = this.items.filter(x => x !== puffer);
    this.emit({ type: 'burst', preset: 'puffer', x: puffer.x, y: puffer.y, item: puffer });
    this.emit({ type: 'ring', preset: 'puffer', x: puffer.x, y: puffer.y });
    this.emit({ type: 'text', style: 'boom', x: puffer.x, y: puffer.y - 24, text: '砰！' });
    this.hitStop = Math.max(this.hitStop, 0.1);
    this.buzz(60);
    const P = CONFIG.pond;
    this.items.forEach(it => {
      if (it.state !== 'pond') return;
      const d2 = dist2(puffer.x, puffer.y, it.ax, it.ay);
      if (d2 < 130 ** 2) {
        const d = Math.sqrt(d2) || 1;
        const push = (130 - d) * 0.5;
        const nx = (it.ax - puffer.x) / d;
        const ny = (it.ay - puffer.y) / d;
        it.ax += nx * push;
        it.ay += ny * push * 0.6;
        it.ax = Math.max(P.x0 + it.r, Math.min(P.x1 - it.r, it.ax));
        it.ay = Math.max(P.y0 + it.r, Math.min(P.y1 - it.r, it.ay));
        it.x = it.ax;
        it.y = it.ay;
        if (it.isRoamer()) {
          it.mvx = nx * push * 1.4;
          it.mvy = ny * push * 1.0;
          it.pauseT = 0;
          it.pickWaypoint(P);
        }
      }
    });
    this.shake = 14;
    this.sfx('explode', Math.round(puffer.x));
  }

  /** 物品被拉到顶后的分流：进槽 / 丢弃石头 / 加时间 */
  private deliverItem(it: PondItem): void {
    const { kind } = it.type;
    const claw = this.claw;
    if (kind === 'rock') {
      this.score += 10;
      this.emit({ type: 'text', style: 'rock', x: claw.x, y: claw.y + 40, text: '+10 只是块石头' });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('rock');
      this.combo = 0;   // 抓石头中断连击
      return;
    }
    if (kind === 'star') {
      this.timeLeft += 5;
      this.emit({ type: 'text', style: 'time', x: claw.x, y: claw.y + 40, text: '+5 秒' });
      this.emit({ type: 'burst', preset: 'clock', x: claw.x, y: claw.y + 30 });
      this.emit({ type: 'ring', preset: 'clock', x: claw.x, y: claw.y + 30 });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('star');
      return;
    }
    const slotIdx = this.tray.findIndex(s => s === null);
    if (slotIdx < 0) {   // 理论上不会发生（槽满即败），防御性丢弃
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      return;
    }
    it.state = 'deliver';
    it.dt = 0; it.fromX = it.x; it.fromY = it.y; it.slotIdx = slotIdx;
    this.sfx('deposit');
  }

  /** 投递动画结束 → 入槽结算 */
  trayArrive(it: PondItem): void {
    this.tray[it.slotIdx] = it;
    it.state = 'tray';
    this.emit({ type: 'slotKick', idx: it.slotIdx });
    this.buzz(8);
    this.combo++;                          // 先假设延续连击
    const groups = this.resolveTray();
    if (groups === 0) {
      this.combo = 0;                      // 未消除 → 连击中断
      if (this.scene === 'play' && it.typeId !== 'wild') {
        const pairCount = this.tray.filter(s => s && s.typeId === it.typeId).length;
        if (pairCount === 2) this.sfx('pairHint', it.slotIdx);
      }
    }
    if (this.scene === 'play' && this.tray.every(s => s !== null)) this.endFail('full');
    if (this.scene === 'play' && this.tray.filter(Boolean).length >= 5 && this.storage.getItem('tt_hint_props') === null) {
      this.emit({ type: 'toast', text: '槽快满了，试试魔法棒' });
      this.storage.setItem('tt_hint_props', '1');
    }
  }

  /* ------------------------------ 主循环 ------------------------------ */
  /** 按真实帧间隔推进：处理顿帧缩放后调用 update */
  step(rawDt: number): void {
    const raw = Math.min(rawDt, 0.05);
    const dt = this.hitStop > 0 ? raw * 0.08 : raw;
    this.hitStop = Math.max(0, this.hitStop - raw);
    this.update(dt);
  }

  /** 逻辑更新（dt 已含顿帧缩放） */
  update(dt: number): void {
    this.pondT += dt;
    this.shake = Math.max(0, this.shake - dt * 30);
    this.slipBanner = Math.max(0, this.slipBanner - dt);
    if (this.scene !== 'play') return;

    this.tutorT = Math.max(0, this.tutorT - dt);
    this.timeLeft -= dt;
    const sec = Math.ceil(this.timeLeft);
    if (sec !== this.lastTickSec) {
      this.lastTickSec = sec;
      if (sec <= 10 && sec > 0) this.sfx('tick');
    }
    if (this.timeLeft <= 0) { this.timeLeft = 0; this.endFail('time'); }

    this.updateClaw(dt);
    this.updateItems(dt);
  }

  private updateClaw(dt: number): void {
    const claw = this.claw;
    switch (claw.state) {
      case 'SWING': {
        claw.swingT += dt * this.level.swing;
        claw.x = CONFIG.W / 2 + Math.sin(claw.swingT) * CONFIG.clawSwingAmplitude;
        claw.y = CONFIG.clawHomeY;
        claw.openAngle = Math.min(1, claw.openAngle + dt * 3);
        break;
      }
      case 'DROP': {
        claw.y += CONFIG.clawDropSpeed * dt;
        const hit = this.hookCollide();
        if (hit) this.onHookHit(hit);
        else if (claw.y + CONFIG.hookLen >= CONFIG.pond.y1 + 10) {
          claw.state = 'RISE';   // 空钩到底，直接返回
          this.sfx('miss');
        }
        break;
      }
      case 'CLOSE': {
        claw.closeT += dt;
        claw.openAngle = Math.max(0, 1 - claw.closeT / CONFIG.closeAnimTime);
        if (claw.closeT >= CONFIG.closeAnimTime) {
          // 滑落判定：强力钩生效时跳过滑落；否则只有滑落高度落在上升路径内才生效
          const it = claw.grabbed;
          claw.slipAtY = null;
          if (it && this.powerLeft > 0) {
            claw.powered = true;
            this.powerLeft--;
          } else if (CONFIG.slipBase > 0 && it && it.type.slippery) {
            const slipChance = CONFIG.slipBase * it.type.slippery * (1 - claw.accuracy) + 0.05 * it.type.weight;
            const at = this.rng() < slipChance ? claw.y - this.rand(60, 200) : null;
            claw.slipAtY = at !== null && at > CONFIG.clawHomeY ? at : null;
          }
          claw.state = 'RISE';
          this.sfx('grab');
          this.shake = Math.max(this.shake, 4);
        }
        break;
      }
      case 'RISE': {
        const w = claw.powered ? 1 : (claw.grabbed ? claw.grabbed.type.weight : 1);
        // 即将滑落：减速到 30% 并颤抖
        claw.tremble = claw.slipAtY !== null && claw.y - claw.slipAtY < 50;
        const speedMult = (claw.powered ? CONFIG.powerRiseMult : 1) * (claw.tremble ? 0.3 : 1);
        claw.y -= (CONFIG.clawRiseBase / w) * dt * speedMult;
        if (claw.grabbed) {
          claw.grabbed.x = claw.x;
          claw.grabbed.y = claw.y + CONFIG.hookLen + claw.grabbed.r * 0.4;
          if (claw.slipAtY !== null && claw.y <= claw.slipAtY) {
            const d = claw.grabbed;
            d.state = 'falling'; d.vx = this.rand(-90, 90); d.vy = -50;
            claw.grabbed = null; claw.slipAtY = null;
            claw.openAngle = 0.5; claw.tremble = false;
            this.sfx('slip');
            this.buzz(40);
            this.slipBanner = 1.6;   // 激励视频点位：看广告稳住钩子
          }
        }
        if (claw.y <= CONFIG.clawHomeY) {
          claw.y = CONFIG.clawHomeY;
          claw.slipAtY = null; claw.tremble = false; claw.powered = false;   // 每钩结束清理强化与滑落状态
          if (claw.grabbed) {
            const it = claw.grabbed;
            claw.grabbed = null;
            this.deliverItem(it);
          }
          claw.state = 'SWING';
          claw.swingT = Math.asin(Math.max(-1, Math.min(1, (claw.x - CONFIG.W / 2) / CONFIG.clawSwingAmplitude)));
        }
        break;
      }
      case 'STUN': {
        claw.stunT -= dt;
        claw.y = Math.max(CONFIG.clawHomeY, claw.y - CONFIG.clawRiseBase * 1.8 * dt);
        if (claw.stunT <= 0) claw.state = 'SWING';
        break;
      }
    }
  }

  private updateItems(dt: number): void {
    const P = CONFIG.pond;
    // 遍历快照：入槽结算可能替换 this.items
    [...this.items].forEach(it => {
      if (it.state === 'pond') it.roam(dt, this.pondT, P);
      else if (it.state === 'deliver') {
        it.dt += dt / CONFIG.deliverTime;
        if (it.dt >= 1) this.trayArrive(it);
        else {
          const tx = slotX(it.slotIdx), ty = CONFIG.trayY;
          const t = it.dt, e = t * (2 - t);
          it.x = it.fromX + (tx - it.fromX) * e;
          it.y = it.fromY + (ty - it.fromY) * e - Math.sin(t * Math.PI) * 60;   // 弧线
        }
      } else if (it.state === 'moving') {
        it.dt += dt / CONFIG.moveTime;
        if (it.dt >= 1) {
          it.state = 'pond';
          it.ax = it.tx; it.ay = it.ty;
          it.x = it.tx; it.y = it.ty;
          if (it.isRoamer()) it.resetRoam(P, 0.9, 1.5);
          this.emit({ type: 'ripple', x: it.tx, y: it.ty });
        } else {
          const t = it.dt, e = t * (2 - t);
          it.x = it.fromX + (it.tx - it.fromX) * e;
          it.y = it.fromY + (it.ty - it.fromY) * e - Math.sin(t * Math.PI) * 24;   // 洗牌移动弧线
        }
      } else if (it.state === 'falling') {
        it.vy += 900 * dt;
        it.x += it.vx * dt; it.y += it.vy * dt;
        if (it.y >= P.y1 - it.r) {
          it.ay = P.y1 - it.r - this.rand(0, 30);
          it.ax = Math.max(P.x0 + it.r, Math.min(P.x1 - it.r, it.x));
          it.x = it.ax; it.y = it.ay;
          it.state = 'pond';
          if (it.isRoamer()) it.resetRoam(P, 0.3, 0.7);
          this.emit({ type: 'burst', preset: 'land', x: it.x, y: it.y });
          this.emit({ type: 'ripple', x: it.x, y: it.y });
        }
      }
      it.blink += dt;
    });
  }
}
