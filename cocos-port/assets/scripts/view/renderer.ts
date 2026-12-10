/**
 * 表现层：奶油手账风 + 方案 A「手账糖果屋 · 多巴胺甜点弹跳风」动画闭环
 *  - 团子 / 障碍物 / 道具 / 钩子 / 池框 / 背景：使用导出的精灵（art/manifest.json）
 *  - 卡片、按钮、HUD、槽位、四件套道具、静音章、粒子、飞珠、夸奖印章：通过 Ctx2D 绘制
 *  - 特效状态由核心事件驱动，且做了数量上限与 prefers-reduced-motion 降级
 */
import type { Ctx2D, TextOpts, TextRun } from './ctx2d';
import type { SpriteFrame } from 'cc';
import type { PlayerProfile } from '../core/wechat-cloud';
import {
  ClawGame, CONFIG, LEVELS, ITEMS, PROPS, PROP_IDS, DOLL_IDS, MODS, SIGN_REWARDS, BOOSTS, BOOST_IDS, ECONOMY,
  CHAPTER_ROSTERS, CHAPTER_BLUEPRINTS, INITIAL_LEVEL_COUNT, newDollsOf, getLevelDef, rulesForLevel, DOLL_COLOR, RULES,
  STICKERS_PER_PAGE, STICKER_STARS, DAILY_UNLOCK_LEVEL, SHAKE_MAX, MemoryStorage, slotX, stashX,
} from '../core/game-core';
import type { PondItem, GameEvent, ItemId, DollId, Rarity, PropId, MergePoint, SceneName, KVStorage, ClawStateName, ClawState, ModId, OrderLine, LevelGoal, SignReward, RuleId, BoostId } from '../core/game-core';
import { LocalFriendBoardHost, LocalSimRankingProvider } from '../core/ranking';
import type { FriendBoardHost, RankingProvider } from '../core/ranking';
import { PAL, CONFETTI, PRAISE_TIERS, PRAISE_SPECIAL, CLUTCH_SEC, REF_R, SLOT_R, MERGE_T } from './theme';
import type { PraiseStyle, PraiseSpecial } from './theme';
import { Sfx, buzz } from './audio';
import type { ClipPlayback } from './audio';
import { clamp, clamp01, easeOutCubic, easeOutBack, spring, rand, REDUCED } from './ease';
import { GardenView } from './garden-view';
import { RuleView, RULE_COLOR } from './rule-view';
import type { GardenKit } from './garden-view';
import { RankView } from './rank-view';
import type { RankKit } from './rank-view';
import { drawHomeMute, HomeView, HOME_MUTE, HOME_START, HOME_START_TIME } from './home-view';
import type { HomeLoadingState, HomeMenuBadges } from './home-view';
import { rounded, uiShell } from './ui-shell';
import {
  CHAPTER_SIZE, CHAPTER_H, MAP_H, MAP_GAP, MAP_TOP_PAD, MAP_BOTTOM_PAD,
  visibleChaptersForUnlock, mapHeightForChapters, createMapLayout,
} from './map-layout';
export { CHAPTER_SIZE, MAP_H };

/* ------------------------------ 缓动与工具 ------------------------------ */
const easeInCubic = (t: number) => t * t * t;
const easeOutQuart = (t: number) => 1 - (1 - t) ** 4;
/** 两个 #RRGGBB 颜色按 k（0~1）线性混合，返回 #RRGGBB */
const mixHex = (a: string, b: string, k: number): string => {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map(i => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * k).toString(16)).map(h => (h.length < 2 ? `0${h}` : h)).join('')}`;
};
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

  /** 给弹簧一个瞬时速度冲量（被拽、被撞时用） */
  kick(v: number): void {
    this.yd += v;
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
/** 先往下沉再回弹的衰减曲线（t 为事件发生后的秒数，0 时刻为 0，返回偏移量） */
const dip = (t: number, amp: number): number => amp * Math.exp(-8 * t) * Math.sin(20 * t);

/** 钩子整体缩放（略微缩小，更贴合团子尺寸）与滑车缩放 */
const CLAW_SCALE = 0.82;
const CARRIAGE_SCALE = 0.85;

/** 每个钩子的表现状态（独立摆锤、二次摇摆、绳索弹性、爪臂弹簧、状态切换计时） */
interface ClawFx {
  /** 爪臂张开度弹簧：命中时先轻弹蓄力，再「咔」地紧扣住物品 */
  open: Spring1D;
  /** 钩子摆锤倾角弹簧（单钩/双钩各自独立物理摆动） */
  tilt: Spring1D;
  /** 被抓物品相对钩头的二级摆锤倾角弹簧 */
  grabTilt: Spring1D;
  /** 绳索竖直弹性形变弹簧 px（正值向下拉伸：放钩后坐、命中下压、拉升承重、破水回弹、到顶顿挫） */
  ropeY: Spring1D;
  /** 上一帧的状态与位置 */
  prevState: ClawStateName;
  prevX: number;
  prevTipY: number;
  prevGrabY: number;
  /** 放钩蓄力 / 空钩触底回弹 / 抓起挤压 / 到顶顿挫 经过的秒数 */
  dropT: number;
  missT: number;
  grabT: number;
  topT: number;
  /** 重物汗珠与水中拉升气泡累计计时 */
  sweatAcc: number;
  bubbleAcc: number;
  /** 钩头相对滑车正下方的水平/竖直物理偏移 px */
  dx: number;
  dy: number;
}
const newClawFx = (c?: ClawState): ClawFx => ({
  open: new Spring1D(6.2, 0.34, 0.25, c?.openAngle ?? 1),
  tilt: new Spring1D(3.2, 0.40, 0.8, 0),
  grabTilt: new Spring1D(2.6, 0.36, 0.2, 0),
  ropeY: new Spring1D(6.5, 0.42, 0, 0),
  prevState: c?.state ?? 'SWING',
  prevX: c?.x ?? CONFIG.W / 2,
  prevTipY: (c?.y ?? CONFIG.clawHomeY) + CONFIG.hookLen,
  prevGrabY: (c?.y ?? CONFIG.clawHomeY) + CONFIG.hookLen,
  dropT: 9, missT: 9, grabT: 9, topT: 9,
  sweatAcc: 0, bubbleAcc: 0,
  dx: 0, dy: 0,
});

const LW = 2;
/** 粒子上限，防止高连击下节点池与 draw call 暴涨 */
const MAX_PARTICLES = 140;
const WIN_CARD_AT = 0.35;
const WIN_DOLLS_AT = 0.6;
const WIN_CONFETTI_AT = 0.9;
const WIN_STAR_TIMES = [0.96, 1.16, 1.36] as const;
const WIN_REWARDS_AT = 1.5;
const WIN_SETTLED_AT = 2.2;
const WIN_STARS = [[-72, 222, 25], [0, 210, 32], [72, 222, 25]] as const;

/** 词条标签的色点颜色 */
const MOD_COLOR: Record<ModId, string> = {
  tide: PAL.mintSpark, current: PAL.lavender, school: PAL.blush, golden: PAL.gold, fog: '#D9DDE8',
};
/** 开局说明弹框一行的图标：色点 / 团子头像 / 道具图标 / 规则动画图标 */
type IntroIcon = { kind: 'dot'; color: string } | { kind: 'doll'; id: DollId } | { kind: 'prop'; id: PropId } | { kind: 'rule'; id: RuleId };
/** 开局说明弹框的一行说明 */
interface IntroRow { icon: IntroIcon; head: string; text: string }
/** 开局说明弹框每行高度 */
const INTRO_ROW_H = 44;
/** 迷雾颜色 */
const FOG_COLOR = '#EEF1F6';
const STICKER_ARM_TIME = 2.5;
/** 订单关 HUD：第 i 张订单小票的左边缘 x */
const ORDER_CHIP_X = (i: number) => 82 + i * 62;
/**
 * 估算一行文字的宽度（中日韩字符约 1.05 个字宽，其余约 0.6 个字宽）。
 * 注意用 Array.from 拆字：构建开了 loose 模式，[...字符串] 会被编译成整串一个元素
 */
const textW = (s: string, size: number) => Array.from(s).reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? size * 1.05 : size * 0.6), 0);

/** 团子主体色（复活/消除粒子颜色），与核心层抽团子避撞色共用一份 */
const DOLL_BODY: Partial<Record<ItemId, string>> = DOLL_COLOR;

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
  /** 消除的是金色时刻的金光团子 */
  golden?: boolean;
  /** 消除的是哪一款（订单关用来决定飞珠飞向哪张小票） */
  kind?: ItemId;
  /** 消除的是闪光组 */
  shiny?: boolean;
  /** 这次消除化解了槽满危机 */
  rescue?: boolean;
  /** 本局第一次消除 */
  first?: boolean;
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
interface PraiseBanner {
  text: string; bg: string; tilt: number; t: number; dur: number; stamped: boolean;
  /** 英文小字（为空则不画） */
  en?: string;
  /** 小号印章（单次消除） */
  small?: boolean;
  /** 盖章那一刻要播的音效与人声 */
  sound?: PraiseStyle['sound'];
  voice?: string;
}
/** 魔法棒发射的星轨弧线 */
interface WandArc { sx: number; sy: number; tx: number; ty: number; life: number; maxLife: number; dustAcc: number }
/** 魔法棒锁定目标光环 */
interface WandTargetRing { x: number; y: number; life: number; maxLife: number }
/** 清障锤砸落演出 */
interface HammerStrike { x: number; y: number; t: number; dur: number; hitDone: boolean }
/** 强力抓按钮飞向爪头的充能流光 */
interface ChargeOrb { sx: number; sy: number; cx: number; cy: number; t: number; dur: number; delay: number; clawIdx: number }
/** 洗牌池塘水波漩涡 */
interface ShuffleVortex { x: number; y: number; life: number; maxLife: number }
/** 物品的挤压回弹计时与闪白 */
interface ItemFx {
  sqT: number; flash: number;
  /** 碰壁 Q 弹：计时、墙面法线角度、回弹幅度 */
  wallT: number; wallAng: number; wallAmp: number;
}
/** 多阶段漫画风红色爆炸动画 */
interface ExplosionFx { x: number; y: number; r: number; t: number; dur: number; seed: number }
/** 柔和全屏闪光 */
interface ScreenFlash { color: string; life: number; maxLife: number; alpha: number }

/** 按钮（坐标与原型一致，点击判定共用） */
export interface Button { x: number; y: number; w: number; h: number; label: string; icon?: 'tv' }
export const PROFILE_BTN = {
  home: { x: 18, y: 23, w: 102, h: 30, label: '我的信息' },
  close: { x: 305, y: 180, w: 29, h: 29, label: '×' },
  avatar: { x: 234, y: 271, w: 84, h: 24, label: '换头像' },
  pickerClose: { x: 305, y: 107, w: 29, h: 29, label: '×' },
  pickerBack: { x: 121, y: 525, w: 133, h: 35, label: '返回' },
  pickerPrev: { x: 63, y: 525, w: 35, h: 35, label: '‹' },
  pickerNext: { x: 277, y: 525, w: 35, h: 35, label: '›' },
  edit: { x: 66, y: 370, w: 116, h: 38, label: '改名' },
  random: { x: 193, y: 370, w: 116, h: 38, label: '随机换一个' },
  wechat: { x: 66, y: 420, w: 243, h: 33, label: '使用微信头像昵称' },
} satisfies Record<string, Button>;
export const PROFILE_PANEL = { x: 26, y: 165, w: 323, h: 313 };
const AVATAR_PANEL = { x: 26, y: 92, w: 323, h: 493 };
const AVATARS_PER_PAGE = 12;
export const AVATAR_PAGES = Math.ceil(DOLL_IDS.length / AVATARS_PER_PAGE);
export const profileAvatarCell = (index: number): Rect => ({
  x: 47 + index % 4 * 71, y: 184 + Math.floor(index % AVATARS_PER_PAGE / 4) * 88, w: 64, h: 75,
});
/** 矩形点击区域 */
export interface Rect { x: number; y: number; w: number; h: number }
/** 第 i 个局内道具按钮矩形（5 件套横向等距排布） */
export const PROP_BTN = (i: number): Rect => ({ x: 10 + i * 72, y: 610, w: 67, h: 36 });
const PROP_POPUP_PANEL: Rect = { x: 37, y: 349, w: 301, h: 233 };
export const PROP_POPUP = {
  panel: PROP_POPUP_PANEL,
  close: { x: 289, y: 354, w: 44, h: 44 },
  cancel: { x: 55, y: 520, w: 87, h: 43 },
  confirm: { x: 154, y: 520, w: 166, h: 43 },
} as const;
export const PROP_POPUP_USE = '使用';
export const PROP_POPUP_REWARD = '看广告领 1 个';

interface PropPopup {
  id: PropId;
  empty: boolean;
  text: readonly TextRun[];
  geometryKey: string;
}

const PROP_POPUP_TITLE: TextOpts = { size: 24, weight: 800, color: PAL.ink };
const PROP_POPUP_DESC: TextOpts = { size: 14, weight: 600, color: PAL.ink2 };
const PROP_POPUP_STOCK: TextOpts = { size: 12, weight: 800, color: PAL.ink };
const PROP_POPUP_EMPTY: TextOpts = { size: 12, weight: 800, color: PAL.ink2 };
const PROP_POPUP_CANCEL: TextOpts = { size: 14, weight: 800, color: PAL.ink };
const PROP_POPUP_ACTION: TextOpts = { size: 16, weight: 800, color: PAL.btnInk };
/** 「挪一挪」暂存区第 i 格的点击矩形（与槽位格同尺寸） */
export const STASH_SLOT = (i: number): Rect => ({ x: stashX(i) - 20, y: CONFIG.stashY - 21, w: 40, h: 42 });
/** 暂存区整块托盘矩形（有暂存团子时拦截其范围内点击，防点到空格误放钩） */
export const STASH_BOX: Rect = {
  x: stashX(0) - 28,
  y: CONFIG.stashY - 29,
  w: stashX(CONFIG.stashSlots - 1) - stashX(0) + 56,
  h: 58,
};
/** 局前准备卡第 i 项加成的勾选行（3 格等距排布，与开始按钮留出清晰间距） */
export const PREP_BOOST = (i: number): Rect => ({ x: 44, y: 248 + i * 57, w: CONFIG.W - 88, h: 50 });
/** 局内暂停圆章：HUD 卡片里倒计时圆盘右边（对局进行中静音章收进暂停卡片） */
export const PAUSE_BTN: Rect = { x: 326, y: 38, w: 28, h: 28 };
/** 暂停圆章的点击区域（比画出来的圆章大一圈，好点中） */
export const PAUSE_HIT: Rect = { x: 322, y: 26, w: 41, h: 52 };
/** HUD 倒计时圆盘圆心 x（右边让给暂停圆章） */
const TIMER_X = 294;
/** 左上角圆章：选关页回首页 / 图鉴页回选关页 */
export const BACK_BTN: Rect = { x: 13, y: 24, w: 36, h: 36 };
/**
 * 手账静音章矩形：大厅类页面在右上角；结算面板沿用局内右上角；暂停时在暂停卡片右上角；
 * 对局进行中不显示（返回 null，位置让给暂停圆章）
 */
export const MUTE_BTN = (scene: SceneName, paused = false): Rect | null => {
  if (scene === 'play') return paused ? { x: 291, y: 162, w: 36, h: 36 } : null;
  // 结算页静音章收到弹窗右上角内侧，避免骑在卡片边框外显得错位
  if (scene === 'win' || scene === 'fail') return { x: 291, y: 136, w: 34, h: 34 };
  return { x: 326, y: 24, w: 36, h: 36 };
};
/** 小卖部第 i 张报价卡片矩形（n 为货架上的报价数：关后 3 张大卡，常驻货架 5 张紧凑卡） */
export const SHOP_CARD = (i: number, n = 3): Rect => (
  n > 3 ? { x: 40, y: 128 + i * 68, w: 295, h: 62 } : { x: 40, y: 140 + i * 104, w: 295, h: 92 }
);

export const BTN: Record<string, Button> = {
  start: HOME_START,
  hubPlay: { x: 20, y: 530, w: 206, h: 48, label: '继续闯关' },
  hubDaily: { x: 234, y: 530, w: 121, h: 48, label: '每日挑战' },
  stickerClaim: { x: CONFIG.W / 2 - 90, y: 470, w: 180, h: 46, label: '领取整页奖励' },
  stickerBack: { x: CONFIG.W / 2 - 70, y: 532, w: 140, h: 40, label: '返回选关' },
  piggyOpen: { x: CONFIG.W / 2 - 100, y: 402, w: 200, h: 50, label: '看广告砸开', icon: 'tv' },
  piggyClose: { x: CONFIG.W / 2 - 70, y: 464, w: 140, h: 40, label: '关闭' },
  failShare: { x: CONFIG.W / 2 - 90, y: 554, w: 180, h: 34, label: '分享求助 · 送挪一挪' },
  pauseResume: { x: CONFIG.W / 2 - 90, y: 318, w: 180, h: 50, label: '继续游戏' },
  pauseRetry: { x: CONFIG.W / 2 - 90, y: 380, w: 180, h: 44, label: '重新开始' },
  pauseLevels: { x: CONFIG.W / 2 - 90, y: 434, w: 180, h: 44, label: '返回选关' },
  signClaim: { x: CONFIG.W / 2 - 90, y: 392, w: 180, h: 50, label: '签到领取' },
  signClose: { x: CONFIG.W / 2 - 70, y: 454, w: 140, h: 40, label: '关闭' },
  next: { x: CONFIG.W / 2 - 90, y: 355, w: 180, h: 46, label: '下一关' },
  retry: { x: 56, y: 409, w: 126, h: 40, label: '重玩本关' },
  winShare: { x: 193, y: 409, w: 126, h: 40, label: '分享战绩' },
  winMenu: { x: CONFIG.W / 2 - 90, y: 455, w: 180, h: 38, label: '选关' },
  revive: { x: CONFIG.W / 2 - 90, y: 386, w: 180, h: 50, label: '看广告复活', icon: 'tv' },
  failRetry: { x: CONFIG.W / 2 - 90, y: 448, w: 180, h: 44, label: '重新开始' },
  failMenu: { x: CONFIG.W / 2 - 90, y: 502, w: 180, h: 40, label: '选关' },
  shopAd: { x: CONFIG.W / 2 - 110, y: 478, w: 220, h: 44, label: '看广告免费领 1 个', icon: 'tv' },
  shopStart: { x: CONFIG.W / 2 - 90, y: 534, w: 180, h: 50, label: '开始下一关' },
  rescueWand: { x: CONFIG.W / 2 - 90, y: 332, w: 180, h: 42, label: '用魔法棒消一组' },
  prepStart: { x: CONFIG.W / 2 - 90, y: 444, w: 180, h: 48, label: '开始' },
  prepClose: { x: CONFIG.W / 2 - 70, y: 502, w: 140, h: 38, label: '返回' },
};
/* ---------------------- 选关页（纵向溯流地图）几何 ---------------------- */
/** 默认前 10 章总章数 */
export const CHAPTER_COUNT = Math.ceil(LEVELS.length / CHAPTER_SIZE);
/** 选关页右上角常驻奖杯圆章（紧贴乐园小屋下方，不遮挡顶栏与小屋） */
export const RANK_BTN: Rect = { x: CONFIG.W - 68, y: 148, w: 52, h: 52 };
type MapTicketState = 'locked' | 'current' | 'passed';
type MapTicket = { x: number; y: number; w: number; h: number; state: MapTicketState };
const MAP_TICKET_SIZE: Record<MapTicketState, { w: number; h: number }> = {
  locked: { w: 68, h: 28 },
  current: { w: 142, h: 54 },
  passed: { w: 100, h: 39 },
};

const mapNodeAt = (i: number, mapH: number): { x: number; y: number } => {
  const ch = Math.floor(i / CHAPTER_SIZE), k = i % CHAPTER_SIZE;
  const y = mapH - MAP_BOTTOM_PAD - ch * CHAPTER_H - k * MAP_GAP - 40;
  const x = CONFIG.W / 2 + (k === CHAPTER_SIZE - 1 ? 0 : k % 2 ? 39 : -51);
  return { x, y };
};
/** 第 ch 章横幅的中心 y（地图坐标，位于本章最后一关上方） */
const chapterBannerYAt = (ch: number, mapH: number): number =>
  mapH - MAP_BOTTOM_PAD - ch * CHAPTER_H - CHAPTER_SIZE * MAP_GAP - 90;
/** 地图坐标 y 属于第几章 */
const chapterAtY = (y: number, mapH: number, maxChapters: number): number =>
  clamp(Math.floor((mapH - MAP_BOTTOM_PAD - y + 60) / CHAPTER_H), 0, Math.max(0, maxChapters - 1));
/** 贴纸册标题两侧的翻页圆章（dir = -1 上一页，1 下一页） */
export const PAGE_BTN = (dir: -1 | 1): Rect => ({ x: dir < 0 ? 14 : 325, y: 80, w: 36, h: 36 });
/** 「回到当前关」浮钮（当前关滚出视野时出现在右下角） */
const MAP_CUR_BTN: Rect = { x: CONFIG.W - 98, y: 478, w: 84, h: 30 };
/** 选关页底栏入口（加新入口：这里加一项，并在 game-view 的点击分发里接上） */
export type HubTabKey = 'shop' | 'codex' | 'sign' | 'stickers' | 'piggy';
export const HUB_TABS: { key: HubTabKey; label: string }[] = [
  { key: 'shop', label: '小卖部' }, { key: 'stickers', label: '贴纸册' }, { key: 'piggy', label: '存钱罐' },
  { key: 'codex', label: '图鉴' }, { key: 'sign', label: '签到' },
];
/** 底栏第 i 个入口的矩形（一行等分；图标在上、文字在下） */
const HUB_TAB = (i: number): Rect => {
  const gap = 6;
  const w = (CONFIG.W - 32 - gap * (HUB_TABS.length - 1)) / HUB_TABS.length;
  return { x: 16 + i * (w + gap), y: 588, w, h: 52 };
};
const DEFAULT_MAP_LAYOUT = createMapLayout(CONFIG.H, MAP_H);
type MapLayout = typeof DEFAULT_MAP_LAYOUT;

function mapControlsFor({ topOffset, bottomOffset }: MapLayout) {
  const shift = <T extends Rect>(r: T, y: number): T => ({ ...r, y: r.y + y });
  return {
    back: shift(BACK_BTN, topOffset),
    mute: shift(MUTE_BTN('levels')!, topOffset),
    rank: shift(RANK_BTN, topOffset),
    current: shift(MAP_CUR_BTN, bottomOffset),
    play: shift(BTN.hubPlay, bottomOffset),
    daily: shift(BTN.hubDaily, bottomOffset),
    tabs: HUB_TABS.map((_, i) => shift(HUB_TAB(i), bottomOffset)),
  };
}
/** 贴纸册：第 k 张贴纸格子（上 3 下 2） */
export const STICKER_CELL = (k: number): Rect => (
  k < 3 ? { x: 42 + k * 100, y: 170, w: 92, h: 116 } : { x: 92 + (k - 3) * 100, y: 298, w: 92, h: 116 }
);
/** 签到卡片里第 i 天的格子（上排 4 格、下排 3 格，最后一天是双倍宽的大奖格） */
export const SIGN_CELL = (i: number): Rect => (
  { x: 44 + (i % 4) * 74, y: 204 + Math.floor(i / 4) * 86, w: i === SIGN_REWARDS.length - 1 ? 139 : 65, h: 76 }
);
/** 图鉴每页卡片数（两列六行） */
export const CODEX_PER_PAGE = 12;
/** 图鉴本页第 i 张卡片的矩形（两列） */
const CODEX_CELL = (i: number): Rect => ({ x: 20 + (i % 2) * 172, y: 132 + Math.floor(i / 2) * 74, w: 163, h: 68 });

/** 章节池塘主题配置（预烘焙垂直渐变精灵 + 角落贴纸 + 氛围微粒，零额外 Draw Call） */
export interface PondTheme {
  /** 12x96 预烘焙垂直渐变水体叠色精灵（Ch.1 复用原生 pond/frame，null = 零过绘开销） */
  tint: string | null;
  /** 波纹精灵透明度系数（夜潭/星河更柔和） */
  waveAlpha: number;
  /** 池塘木框角落贴纸名 */
  sticker: string;
  /** 池面漂浮环境微粒色（2-3 色循环） */
  moteColors: readonly string[];
  /** 微粒透明度（0 = 不绘制） */
  moteAlpha: number;
}
/** 10 大章节的池塘水体主题（按章节下标循环） */
export const POND_THEMES: readonly PondTheme[] = [
  // Ch.1 新手浅滩：复用原生暖阳浅滩水体（零额外过绘与合批开销）
  { tint: null,                waveAlpha: 0.96, sticker: 'pond/sticker-beach',    moteColors: [],                                   moteAlpha: 0 },
  // Ch.2 流水小湾：清澈溪湾
  { tint: 'pond/tint-creek',   waveAlpha: 0.95, sticker: 'pond/sticker-creek',    moteColors: ['#FFFFFF', '#D8FAF5'],               moteAlpha: 0.52 },
  // Ch.3 荷叶莲池：翡翠荷塘
  { tint: 'pond/tint-lotus',   waveAlpha: 0.85, sticker: 'pond/sticker-lotus',    moteColors: ['#FFD0DC', '#E6F9E6', '#FFFFFF'],    moteAlpha: 0.58 },
  // Ch.4 冰糖湖：晶莹冰湖
  { tint: 'pond/tint-ice',     waveAlpha: 0.92, sticker: 'pond/sticker-ice',      moteColors: ['#FFFFFF', '#DDF3FF'],               moteAlpha: 0.68 },
  // Ch.5 甜心漩涡：草莓奶昔粉池
  { tint: 'pond/tint-vortex',  waveAlpha: 0.88, sticker: 'pond/sticker-vortex',   moteColors: ['#FF9FB8', '#FFFFFF', '#FFE399'],    moteAlpha: 0.58 },
  // Ch.6 萤火夜潭：月色萤火夜潭
  { tint: 'pond/tint-night',   waveAlpha: 0.52, sticker: 'pond/sticker-night',    moteColors: ['#FFE873', '#FFF6B8', '#C8C2F4'],    moteAlpha: 0.78 },
  // Ch.7 双子码头：落日杏橘海港
  { tint: 'pond/tint-pier',    waveAlpha: 0.88, sticker: 'pond/sticker-pier',     moteColors: ['#FFE5B4', '#FFBFA0', '#FFFFFF'],    moteAlpha: 0.54 },
  // Ch.8 潮汐游园：海沫浅绿泻湖
  { tint: 'pond/tint-tide',    waveAlpha: 0.92, sticker: 'pond/sticker-tide',     moteColors: ['#FFFFFF', '#CFF7F0', '#FFE8A3'],    moteAlpha: 0.54 },
  // Ch.9 星河秘境：星辉紫蓝秘境
  { tint: 'pond/tint-star',    waveAlpha: 0.56, sticker: 'pond/sticker-star',     moteColors: ['#FFE873', '#FFFFFF', '#D8C8FF'],    moteAlpha: 0.80 },
  // Ch.10 团子嘉年华：蜂蜜香槟庆典
  { tint: 'pond/tint-carnival', waveAlpha: 0.90, sticker: 'pond/sticker-carnival', moteColors: ['#FF8C9B', '#FFD873', '#7BD4C2'],  moteAlpha: 0.62 },
];
/** 规则 ID → 对应章节主题下标（用于每日挑战等无固定章节的场景） */
const RULE_TO_CHAPTER: Record<RuleId, number> = {
  belt: 1, lotus: 2, ice: 3, vortex: 4, night: 5, twin: 6,
};
/** 章节地图底色、胶带和当前关团子头像 */
interface Chapter { name: string; mascot: DollId; tape: string; bg: string }
export const CHAPTER_PALETTE: ReadonlyArray<{ tape: string; bg: string }> = [
  { tape: PAL.coral,     bg: '#FFF3DC' },
  { tape: PAL.mintDeep,  bg: '#DEF1E8' },
  { tape: '#A9DCA8',     bg: '#E6F5E8' },
  { tape: PAL.mintDeep,  bg: '#E4F4EF' },
  { tape: PAL.blush,     bg: '#FFE4EC' },
  { tape: PAL.lavender,  bg: '#ECE5FA' },
  { tape: PAL.coral,     bg: '#FFF0E4' },
  { tape: PAL.mintSpark, bg: '#E2F3F0' },
  { tape: PAL.gold,      bg: '#E6E2FA' },
  { tape: PAL.goldDeep,  bg: '#FFF1D6' },
];
const CHAPTERS: Chapter[] = CHAPTER_BLUEPRINTS.map((bp, i) => ({
  name: bp.name,
  mascot: bp.mascot,
  ...CHAPTER_PALETTE[i % CHAPTER_PALETTE.length],
}));
const ROMAN_NUMERALS: readonly [number, string][] = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
  [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
  [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
];
function toRoman(n: number): string {
  let v = Math.max(1, Math.floor(n));
  let out = '';
  for (const [val, sym] of ROMAN_NUMERALS) {
    while (v >= val) { out += sym; v -= val; }
  }
  return out;
}
function chapterTitleName(ch: number): string {
  const base = CHAPTERS[ch % CHAPTERS.length].name;
  const season = Math.floor(ch / CHAPTERS.length);
  return season <= 0 ? base : `${base} · ${toRoman(season + 1)}`;
}


/** 图鉴条目：标签（稀有度 / 类别）+ 两行说明，分值与重量取自物品注册表 */
interface CodexEntry { id: ItemId; name: string; tag: string; tagColor: string; lines: [string, string]; trait?: 'honey' | 'magnet' }
const RARITY_TAG: Record<Rarity, [string, string]> = {
  common: ['普通', PAL.mint], rare: ['稀有', PAL.lavender], legend: ['传说', PAL.gold],
};
const weightHint = (w: number) => (w <= 1 ? '轻巧，拉得快' : w <= 1.3 ? '有点分量' : '很重，拉得慢');
/** 每款团子首次登场的章节（0 起） */
const DOLL_CHAPTER: Partial<Record<ItemId, number>> = Object.fromEntries(
  CHAPTER_ROSTERS.flatMap((ids, ch) => ids.map(id => [id, ch] as const)).reverse(),
);
/** 图鉴里团子的排列：按登场章节，同章内按普通 → 稀有 → 传说 */
const RARITY_ORDER: Record<Rarity, number> = { common: 0, rare: 1, legend: 2 };
const CODEX_DOLLS = [...DOLL_IDS].sort((a, b) =>
  (DOLL_CHAPTER[a] ?? 0) - (DOLL_CHAPTER[b] ?? 0)
  || RARITY_ORDER[ITEMS[a].rarity ?? 'common'] - RARITY_ORDER[ITEMS[b].rarity ?? 'common']);
/** 图鉴每款团子专属短性格文案（让 39 款团子更有生命力） */
const DOLL_FLAVOR: Partial<Record<DollId, string>> = {
  cat: '爱晒太阳，轻巧好抓', rabbit: '软绵绵，爱蹦跶', bear: '粉绒绒，最爱抱抱',
  strawberry: '酸甜多汁，有点分量', shiba: '憨笑小柴，沉甸甸', unicorn: '梦幻传说，分量十足',
  sheep: '卷毛蓬松，软乎乎', mouse: '机灵小嘴，溜得飞快', pig: '圆滚滚，爱打盹',
  blueberry: '清甜小浆果，轻快', cheese: '浓香芝士，有点分量', octopus: '紫触手，软糯慢摇',
  potato: '圆滚土气，软糯扎实', avocado: '牛油滑腻，营养满满', onion: '层层叠叠，圆润可爱',
  corn: '金黄饱满，颗粒分明', chocolate: '丝滑甜香，有点沉', watermelon: '瓜瓤满满，沉甸甸',
  carrot: '脆生生，活力满满', tomato: '红扑扑，圆润饱满', cucumber: '清脆爽口，爱溜达',
  eggplant: '紫亮圆胖，慢悠悠', donut: '糖霜甜甜，香喷喷', cookie: '酥脆曲奇，奶香浓',
  pineapple: '热带清香，有点分量', pomegranate: '红宝石心，沉甸甸',
  tangyuan: '糯叽叽，团圆甜蜜', matcha: '微苦清香，软糯Q弹', persimmon: '柿柿如意，暖橙圆润',
  mushroom: '小伞盖，躲在深水里', durian: '气味独特，霸气十足', melon: '蜜香清甜，传说压轴',
  lotus: '清脆多孔，水下漫步', pumpkin: '金黄饱满，爱过秋天', broccoli: '蓬松绿发，元气满满',
  kiwi: '毛茸茸，酸甜清新', octopus2: '热情红触手，活力派', chestnut: '秋日板栗，扎实微沉',
  coconut: '硬壳满满椰汁，极重',
};
const CODEX: CodexEntry[] = [
  ...CODEX_DOLLS.map((id): CodexEntry => {
    const { name, rarity = 'common', score = 0, weight } = ITEMS[id];
    const [tag, tagColor] = RARITY_TAG[rarity];
    return { id, name, tag, tagColor, lines: [`一组 ${score} 分`, DOLL_FLAVOR[id] ?? weightHint(weight)] };
  }),
  { id: 'wild', name: ITEMS.wild.name, tag: '万能', tagColor: PAL.blush, lines: ['可顶替任意团子', '有一对就能凑齐'] },
  { id: 'star', name: ITEMS.star.name, tag: '帮手', tagColor: PAL.butter, lines: ['钩上来加 5 秒', '不占槽位'] },
  { id: 'firefly', name: ITEMS.firefly.name, tag: '帮手', tagColor: PAL.butter, lines: ['夜晚抓它照亮全池', '不占槽位'] },
  { id: 'rock', name: ITEMS.rock.name, tag: '障碍', tagColor: PAL.track, lines: ['很重，拉得很慢', '还会打断连击'] },
  { id: 'puffer', name: ITEMS.puffer.name, tag: '障碍', tagColor: PAL.track, lines: ['钩到就爆炸', `钩子晕 ${CONFIG.stunTime} 秒`] },
  { id: 'bubble', name: ITEMS.bubble.name, tag: '障碍', tagColor: PAL.track, lines: ['钩子碰到会被弹回', '清障锤能敲掉'] },
  { id: 'cat', trait: 'honey', name: '蜂蜜团子', tag: '特性', tagColor: PAL.butter, lines: ['粘住旁边一只', '一钩上来两只'] },
  { id: 'bear', trait: 'magnet', name: '磁铁团子', tag: '特性', tagColor: PAL.coral, lines: ['抓起时把同款', '吸到浅水区'] },
];

/** 图鉴总页数 */
export const CODEX_PAGES = Math.ceil(CODEX.length / CODEX_PER_PAGE);

type LabelOpts = TextOpts;

export class Renderer implements GardenKit, RankKit {
  readonly sfx: Sfx;
  /** 团子乐园与选关页小屋 */
  readonly garden: GardenView;
  /** 三层排行榜视图（好友 / 每日 / 周赛 + 结算页超越槽位） */
  readonly rank: RankView;
  private trackedMapH = MAP_H;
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
  /** 上一个夸奖印章的文案（同档多条文案时避免连着两次一样） */
  private lastPraiseText = '';
  private slotKick: number[] = Array(CONFIG.traySlots).fill(9);
  private slotRipple: number[] = Array(CONFIG.traySlots).fill(9);
  private btnKick = new Map<string, number>();
  private itemFx = new WeakMap<PondItem, ItemFx>();
  private itemVel = new WeakMap<PondItem, { x: number; y: number; vx: number; vy: number }>();
  private sceneT = 0;
  private sceneFadeT = 0;
  private winSkipped = false;
  private winSource: { x: number; y: number; kind?: ItemId } | null = null;
  private prevScene: SceneName = 'menu';
  private pendingPoolRelease = false;
  private renderDirty = true;
  private renderedMute = false;
  private readonly renderErrors = new Set<string>();
  private displayScore = 0;
  private displayCoins = 0;
  private prevCoins = -1;
  private coinBumpT = 9;
  private shopSoldPrev: boolean[] = [];
  private shopStampT: number[] = [9, 9, 9];
  /** 各钩子的表现状态（下标与 game.claws 一致） */
  private clawFx: ClawFx[] = [];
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
  private reelTimer?: ReturnType<typeof setTimeout>;
  private heartAcc = 9;
  private feverBeatAcc = 0;
  private feverBeatN = 0;
  private feverStarAcc = 0;
  private bonusTickTimer?: ReturnType<typeof setTimeout>;
  private bonusTickN = 0;
  private cheerAcc = 0;
  /** 暗流水纹的累计位移 */
  private flowX = 0;
  /** 平滑震屏正弦相位（按真实时间推进，震屏归零时重置） */
  private shakePhase = 0;
  private pendingProp: PropPopup | null = null;
  /** 贴纸册待二次确认的金币兑换贴纸（防手滑误花 80 金币） */
  private stickerArm: { id: number; t: number } | null = null;
  private mapLayout = DEFAULT_MAP_LAYOUT;
  mapControls = mapControlsFor(DEFAULT_MAP_LAYOUT);
  /** 选关地图滚动值（设计坐标 y=0 对应的地图 y）、惯性速度（地图 px/秒）、平滑滚动目标、是否正被手指拖着 */
  private mapScroll = DEFAULT_MAP_LAYOUT.maxScroll;
  private mapVel = 0;
  private mapTarget: number | null = null;
  private mapDragging = false;
  /** 进入选关页后圆钮入场动画的计时 / 贴纸册翻页后格子入场动画的计时 */
  private mapT = 9;
  private pageT = 9;
  /** 贴纸册当前页 */
  private stickerPage = 0;
  /** 图鉴当前页 */
  private codexPage = 0;
  /** 暂停卡片弹出动画计时 / 上一帧是否暂停 */
  private pauseT = 9;
  private prevPaused = false;
  /** 开局说明弹框弹出动画计时 / 上一帧弹框是否开着 */
  private introT = 9;
  private prevIntro = false;
  private readonly home: HomeView;
  private homeStartT = -1;
  private homePoolTrimmed = false;
  private homeMute: Rect = { ...HOME_MUTE };
  profile: PlayerProfile | null = null;
  profileOpen = false;
  profileAvatarPicker = false;
  profileAvatarPage = 0;
  profileBusy = false;
  profileWeChat = false;
  profileAvatar: SpriteFrame | null = null;

  get profileHomeButton(): Button {
    return { ...PROFILE_BTN.home, y: this.homeMute.y };
  }

  isProfileAvatarUnlocked(id: DollId): boolean {
    return id === this.profile?.starterAvatarId || id === this.profile?.avatarId || this.game.shinyUnlocked(id);
  }

  get profileAvatarChoices(): DollId[] {
    const offset = this.profileAvatarPage * AVATARS_PER_PAGE;
    return DOLL_IDS.slice(offset, offset + AVATARS_PER_PAGE);
  }

  constructor(
    private readonly ctx: Ctx2D,
    private readonly game: ClawGame,
    storage?: KVStorage,
    clips?: ClipPlayback,
    preferClips = false,
    ranking?: RankingProvider,
    friendHost?: FriendBoardHost,
  ) {
    this.sfx = new Sfx(storage, clips, preferClips);
    this.home = new HomeView(ctx);
    this.garden = new GardenView(ctx, game, this);
    this.ruleView = new RuleView(ctx, game);
    const store = storage ?? new MemoryStorage();
    const rankSvc = ranking ?? new LocalSimRankingProvider(store, () => game.dailyRec.day);
    const friendSvc = friendHost ?? new LocalFriendBoardHost(store);
    this.rank = new RankView(ctx, game, this, rankSvc, friendSvc);
    this.trackedMapH = this.mapHeight();
    this.mapLayout = createMapLayout(CONFIG.H, this.trackedMapH);
    this.mapControls = mapControlsFor(this.mapLayout);
    this.mapScroll = this.mapLayout.maxScroll;
  }
  /** 章节规则的表现层 */
  readonly ruleView: RuleView;

  /** RankKit: 显示轻提示 */
  showToast(text: string): void {
    this.onEvent({ type: 'toast', text });
  }

  /** RankKit: 从排行榜 Tab 2 直接开启今日每日挑战 */
  startDaily(): void {
    this.resetLevelFx();
    this.game.startDaily();
  }

  /** RankKit: 关闭排行榜并原路返回进入前的大厅（首页或选关页） */
  leaveRank(): void {
    this.rank.clearFriendHost();
    this.game.leaveHubSubscene();
  }

  private get canRetainFrame(): boolean {
    const scene = this.game.scene;
    if (scene !== 'menu' && scene !== 'levels') return false;
    if (scene !== this.prevScene || this.sceneT < 0.5 || this.sceneFadeT > 0 ||
        this.game.shake > 0 || this.btnKick.size || this.toast ||
        this.particles.length || this.rings.length || this.texts.length) return false;
    return scene === 'menu' || (!this.mapDragging && this.mapTarget === null && !this.mapVel &&
      this.displayCoins === this.prevCoins && !this.garden.animatingHouse);
  }

  get isIdle(): boolean {
    return this.canRetainFrame && !this.renderDirty && this.renderedMute === this.sfx.muted;
  }

  invalidate(): void { this.renderDirty = true; }

  renderIfNeeded(): void {
    if (this.isIdle) return;
    this.render();
    const trimHome = this.game.scene === 'menu' && !this.homePoolTrimmed && this.canRetainFrame;
    if (this.isIdle || trimHome || this.pendingPoolRelease) {
      if (trimHome) this.homePoolTrimmed = true;
      this.pendingPoolRelease = false;
      this.ctx.releaseUnusedGraphics();
    }
  }

  /** 飘一行字（乐园摘花 +1 等） */
  floatText(x: number, y: number, text: string, color: string, size: number): void {
    this.invalidate();
    this.texts.push({ x, y, text, color, size, life: 1.1, maxLife: 1.1 });
  }

  /* ============================ 交互反馈 ============================ */
  /** 按钮按下弹性回弹 + 迷你奶油星屑（silent=true 时不发 tap 音） */
  pressBtn(key: string, cx: number, cy: number, silent = false): void {
    this.invalidate();
    this.btnKick.set(key, 0);
    if (!silent) this.sfx.play('tap');
    this.burst(cx, cy, [PAL.butter, PAL.coral, '#FFFFFF'], REDUCED ? 3 : 6, 'star');
  }

  get propPopup(): Readonly<PropPopup> | null {
    const g = this.game;
    return g.scene === 'play' && !g.paused && !g.intro && g.crisisT <= 0 && g.clearT <= 0
      ? this.pendingProp : null;
  }

  openPropPopup(id: PropId, count: number): void {
    const empty = count <= 0;
    const { panel, cancel, confirm } = PROP_POPUP;
    const { name, desc } = PROPS[id];
    const cx = CONFIG.W / 2;
    this.pendingProp = { id, empty, geometryKey: this.propPopupGeometryKey(id, empty), text: [
      { text: name, x: cx, y: panel.y + 97, options: PROP_POPUP_TITLE },
      { text: desc, x: cx, y: panel.y + 123, options: PROP_POPUP_DESC },
      { text: `剩余 ${Math.max(0, count)} 个`, x: cx, y: panel.y + 147, options: empty ? PROP_POPUP_EMPTY : PROP_POPUP_STOCK },
      { text: '取消', x: cancel.x + cancel.w / 2, y: cancel.y + cancel.h / 2 + 1, options: PROP_POPUP_CANCEL },
      { text: empty ? PROP_POPUP_REWARD : PROP_POPUP_USE, x: confirm.x + confirm.w / 2 + (empty ? 11 : 0),
        y: confirm.y + confirm.h / 2 + 1, options: PROP_POPUP_ACTION },
    ] };
    this.invalidate();
  }

  closePropPopup(): void {
    if (!this.pendingProp) return;
    this.pendingProp = null;
    this.invalidate();
  }

  private propPopupGeometryKey(id: PropId, empty: boolean): string {
    return `prop-popup-${id}-${empty}-${this.mapLayout.screenTop}-${this.mapLayout.screenBottom}`;
  }

  /** 当前待二次确认的贴纸 ID（没有则为 null） */
  get armedSticker(): number | null { return this.stickerArm?.id ?? null; }
  /** 选中一张待金币兑换的贴纸，等玩家 2.5 秒内再点一次确认 */
  armSticker(id: number): void { this.stickerArm = { id, t: STICKER_ARM_TIME }; }
  /** 取消待确认的贴纸 */
  disarmSticker(): void { this.stickerArm = null; }

  /** 失败/暂停/开局弹窗是否已度过弹出防误触保护期（0.28s） */
  get panelReady(): boolean {
    if (REDUCED) return true;
    const g = this.game;
    if (g.scene === 'play') {
      if (g.paused) return this.pauseT >= 0.28;
      if (g.intro) return this.introT >= 0.28;
      return true;
    }
    if (g.scene === 'fail') return this.sceneT >= 0.28;
    return true;
  }

  skipWinAnimation(): void {
    if (REDUCED || this.game.scene !== 'win' || this.winSkipped ||
        (this.prevScene === 'win' && this.sceneT >= WIN_SETTLED_AT)) return;
    this.winSkipped = true;
    this.particles = [];
    this.rings = [];
    this.invalidate();
  }

  private get winTime(): number {
    return REDUCED || this.winSkipped ? WIN_SETTLED_AT : this.sceneT;
  }

  /** 当前地图应展示的总章节数（随解锁进度动态展开） */
  visibleChapters(): number {
    return visibleChaptersForUnlock(this.game.unlock);
  }

  /** 当前整张地图动态总高度 */
  mapHeight(): number {
    return mapHeightForChapters(this.visibleChapters());
  }

  private syncMapHeight(): void {
    const nextH = this.mapHeight();
    if (nextH === this.trackedMapH) return;
    const delta = nextH - this.trackedMapH;
    this.trackedMapH = nextH;
    const prev = this.mapLayout;
    this.mapLayout = {
      ...prev,
      maxScroll: Math.max(prev.minScroll, nextH - CONFIG.H - prev.bottomOffset),
    };
    this.mapScroll = this.clampMapScroll(this.mapScroll + delta);
    if (this.mapTarget !== null) this.mapTarget = this.clampMapScroll(this.mapTarget + delta);
  }

  /** 当前视口内可见章节范围 [startCh, endCh]（虚拟裁剪，跨度 <= 3 章） */
  visibleChapterRange(): [number, number] {
    this.syncMapHeight();
    const visCh = this.visibleChapters();
    const mapH = this.trackedMapH;
    const margin = 140;
    const yTop = this.mapScroll + this.mapLayout.viewTop - margin;
    const yBottom = this.mapScroll + this.mapLayout.footerTop + margin;
    const startCh = chapterAtY(yBottom, mapH, visCh);
    const endCh = chapterAtY(yTop, mapH, visCh);
    return [Math.min(startCh, endCh), Math.max(startCh, endCh)];
  }

  /** 选关地图上正看着的章节（0 起，按屏幕中线所在位置算） */
  get page(): number {
    this.syncMapHeight();
    return chapterAtY(this.mapScroll + this.mapLayout.centerY, this.trackedMapH, this.visibleChapters());
  }
  private get hasMenuBackdrop(): boolean {
    const s = this.game.scene;
    return s === 'menu' || (s === 'sign' && this.game.hubReturnScene === 'menu');
  }
  private get hasMapBackdrop(): boolean {
    const s = this.game.scene;
    return s === 'levels' || s === 'prep' || s === 'piggy' || (s === 'sign' && this.game.hubReturnScene !== 'menu');
  }
  get muteRect(): Rect | null {
    if (this.hasMenuBackdrop) return this.homeMute;
    return this.hasMapBackdrop ? this.mapControls.mute : MUTE_BTN(this.game.scene, this.game.paused);
  }
  setHomeMuteTop(capsuleBottom: number): void {
    this.homeMute.y = Math.max(HOME_MUTE.y, capsuleBottom + 8);
  }
  setMapLayout(layout: MapLayout): void {
    this.invalidate();
    const nextH = this.mapHeight();
    const delta = nextH - this.trackedMapH;
    this.trackedMapH = nextH;
    const shift = this.mapLayout.focusY - layout.focusY;
    this.mapLayout = layout;
    if (this.pendingProp) {
      const { id, empty } = this.pendingProp;
      this.pendingProp.geometryKey = this.propPopupGeometryKey(id, empty);
    }
    this.mapControls = mapControlsFor(layout);
    this.garden.setHouseOffset(layout.topOffset);
    this.mapScroll = this.clampMapScroll(this.mapScroll + shift + delta);
    if (this.mapTarget !== null) this.mapTarget = this.clampMapScroll(this.mapTarget + shift + delta);
  }
  private clampMapScroll(scroll: number): number {
    return clamp(scroll, this.mapLayout.minScroll, this.mapLayout.maxScroll);
  }
  isMapPoint(x: number, y: number): boolean {
    return x >= 0 && x <= CONFIG.W && y > this.mapLayout.viewTop && y < this.mapLayout.footerTop;
  }
  /** 选关地图当前滚动值 */
  get scroll(): number { return this.mapScroll; }
  /** 第 i 关船票此刻在屏幕上的位置 */
  nodeOnScreen(i: number): MapTicket {
    this.syncMapHeight();
    return this.mapTicketOnScreen(i, this.mapCurIdx);
  }

  private mapTicketOnScreen(i: number, current: number): MapTicket {
    const { x, y } = mapNodeAt(i, this.trackedMapH);
    const state = i < current ? 'passed' : i === current ? 'current' : 'locked';
    return { x, y: y - this.mapScroll, state, ...MAP_TICKET_SIZE[state] };
  }
  /** 判断屏幕点 (x, y) 命中的关卡下标（仅遍历当前视口窗口内章节，未命中返回 -1） */
  hitLevelAt(x: number, y: number): number {
    if (!this.isMapPoint(x, y)) return -1;
    const [startCh, endCh] = this.visibleChapterRange();
    const maxIdx = this.visibleChapters() * CHAPTER_SIZE - 1;
    const first = Math.max(0, startCh * CHAPTER_SIZE);
    const last = Math.min(maxIdx, (endCh + 1) * CHAPTER_SIZE - 1);
    const current = this.mapCurIdx;
    for (let i = first; i <= last; i++) {
      const n = this.mapTicketOnScreen(i, current);
      if (Math.abs(x - n.x) <= n.w / 2 + 4 && Math.abs(y - n.y) <= n.h / 2 + 8) return i;
    }
    return -1;
  }
  /** 「继续闯关」对应的关卡（最新解锁的一关） */
  private get mapCurIdx(): number { return Math.max(0, this.game.unlock - 1); }
  /** 当前关相对屏幕阅读位置（55% 处）的偏移：正数表示在下方 */
  get mapCurOff(): number {
    this.syncMapHeight();
    return mapNodeAt(this.mapCurIdx, this.trackedMapH).y - (this.mapScroll + this.mapLayout.focusY);
  }
  /** 「回到当前关」浮钮是否显示：当前关离阅读位置太远 */
  get showMapCurBtn(): boolean { return Math.abs(this.mapCurOff) > 240; }

  /**
   * 手指按下：接住正在惯性滑动的地图。
   * 返回 true 表示这一下是「按停」（地图本来在快速滑动），抬手时不当作点击
   */
  beginMapDrag(): boolean {
    const caught = Math.abs(this.mapVel) > 160 || this.mapTarget !== null;
    this.mapDragging = true;
    this.mapVel = 0;
    this.mapTarget = null;
    return caught;
  }
  /** 手指拖动：dy 为手指本次下移的距离（手指往下拖 → 看到上方的关卡，滚动值减小） */
  dragMap(dy: number): void {
    const next = this.clampMapScroll(this.mapScroll - dy);
    if (next !== this.mapScroll) this.invalidate();
    this.mapScroll = next;
  }
  /** 手指抬起：fingerVy 为抬手前手指的竖向速度（px/秒，向下为正），转成地图惯性 */
  endMapDrag(fingerVy = 0): void {
    this.mapDragging = false;
    this.mapVel = REDUCED ? 0 : clamp(-fingerVy, -3200, 3200);
  }
  /** 把第 i 关滚到屏幕偏下的位置（smooth=false 时立即跳过去） */
  focusLevel(i: number, smooth = false): void {
    this.invalidate();
    this.syncMapHeight();
    const s = this.clampMapScroll(mapNodeAt(i, this.trackedMapH).y - this.mapLayout.focusY);
    this.mapVel = 0;
    if (smooth && !REDUCED) this.mapTarget = s;
    else { this.mapScroll = s; this.mapTarget = null; }
  }
  /** 平滑滚回当前关（「回到当前关」浮钮） */
  focusCurrent(): void { this.focusLevel(this.mapCurIdx, true); }
  /** 第 i 关不在可点区域时才滚过去（准备卡背后保证能看到要开的那一关） */
  private ensureLevelVisible(i: number): void {
    const { y } = this.nodeOnScreen(i);
    if (y < this.mapLayout.viewTop + 40 || y > this.mapLayout.footerTop - 40) this.focusLevel(i);
  }
  /** 惯性滚动与平滑定位：每帧推进 */
  private updateMapScroll(raw: number): void {
    if (this.mapDragging) return;
    if (this.mapTarget !== null) {
      const d = this.mapTarget - this.mapScroll;
      this.mapScroll += d * Math.min(1, raw * 9);
      if (Math.abs(d) < 0.5) { this.mapScroll = this.mapTarget; this.mapTarget = null; }
      return;
    }
    if (Math.abs(this.mapVel) < 8) { this.mapVel = 0; return; }
    const next = this.mapScroll + this.mapVel * raw;
    this.mapScroll = this.clampMapScroll(next);
    // 撞到地图两端立即停下；否则按指数衰减（约 0.6 秒降到 1/10）
    this.mapVel = next !== this.mapScroll ? 0 : this.mapVel * Math.exp(-raw * 3.8);
  }
  /** 贴纸册当前页（0 起） */
  get stickerPg(): number { return this.stickerPage; }
  /** 图鉴翻页；到头了返回 false */
  turnCodexPage(dir: -1 | 1): boolean {
    const next = this.codexPage + dir;
    if (next < 0 || next >= CODEX_PAGES) return false;
    this.codexPage = next;
    this.pageT = 0;
    return true;
  }

  /** 贴纸册翻页（按动态 visibleStickerPages）；到头时返回 false */
  turnStickerPage(dir: -1 | 1): boolean {
    const next = this.stickerPage + dir;
    if (next < 0 || next >= this.game.visibleStickerPages) return false;
    this.stickerPage = next;
    this.pageT = 0;
    return true;
  }

  btnScale(key: string): number {
    const t = this.btnKick.get(key);
    if (t === undefined || t >= 0.28 || REDUCED) return 1;
    // 前 60ms 快速压缩到 0.91，随后弹簧以相同振幅 0.09 连续回弹至 1.0，避免跳变
    if (t < 0.06) return 1 - 0.09 * (t / 0.06);
    return 1 - spring(t - 0.06, 0.09);
  }

  /* ============================ 事件 → 特效 ============================ */
  onEvent(e: GameEvent): void {
    this.invalidate();
    switch (e.type) {
      case 'rule':
        this.ruleView.onRuleFx(e.fx, e.x, e.y);
        break;
      case 'sfx':
        if ((e.name === 'explode' || e.name === 'drop') && e.arg !== undefined) {
          // 爆炸 / 双钩放钩：按 x 坐标做立体声声像
          const pan = ((e.arg / CONFIG.W) * 2 - 1) * 0.55;
          this.sfx.play(e.name, 0, pan);
        } else {
          this.sfx.play(e.name, e.arg);
        }
        if (e.name === 'grab' && this.reelTimer === undefined) this.playReelTick();
        break;
      case 'buzz': buzz(e.ms); break;
      case 'burst': {
        if (e.preset === 'winConfetti' || e.preset === 'winHearts') break;
        const presets: Record<string, [string | string[], number, ParticleShape]> = {
          puffer: [['#FF4D5E', '#E5394D', '#FF8F4C', '#FFD873', '#FFFFFF'], 28, 'shard'],
          clock: [[PAL.butter, PAL.gold, '#FFFFFF'], 14, 'star'],
          land: ['#FFFFFF', 5, 'dot'],
          revive: [(e.item && DOLL_BODY[e.item.typeId]) ?? '#FFFFFF', 10, 'star'],
          hammer: [['#8A6A5A', '#C8BEB4', PAL.gold, '#FFFFFF'], 16, 'shard'],
          wand: [[PAL.gold, PAL.berry, PAL.lavender, '#FFFFFF'], 18, 'star'],
          bubble: [['#BFE9FF', '#FFFFFF', PAL.mintSpark], 12, 'dot'],
          honey: [[PAL.goldDeep, PAL.gold, PAL.butter], 10, 'dot'],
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
        } else if (e.preset === 'magnet') {
          this.addRing(e.x, e.y, 70, PAL.coral, 3.5);
          this.addRing(e.x, e.y, 46, '#FFFFFF', 2.5);
        } else if (e.preset === 'bubble') {
          this.addRing(e.x, e.y, 40, '#8ED3F5', 3);
        } else this.addRing(e.x, e.y, 44, '#F6C453', 3.5);
        break;
      case 'ripple': this.addRipple(e.x, e.y); break;
      case 'wallBump': {
        // 沿墙面法线挤扁再回弹，撞得越快幅度越大；墙边溅一圈小水纹
        const fx = this.fxOf(e.item);
        if (fx.wallT < 0.25) break;   // 回弹还没结束不重复触发，避免贴墙抖动
        Object.assign(fx, { wallT: 0, wallAng: Math.atan2(e.ny, e.nx), wallAmp: Math.min(0.2, 0.07 + e.spd * 0.0025) });
        this.addRipple(e.item.x - e.nx * e.item.r, e.item.y - e.ny * e.item.r);
        break;
      }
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
        // 夹住的冲击：每次抓取都冒一圈细白环
        this.addRing(e.item.x, e.item.y - e.item.r * 0.3, e.item.r + 16, '#FFFFFF', 2.5);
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
        this.merges.push({
          pts: e.pts, cx: e.cx, cy: e.cy, mult: e.mult, t: 0, done: false, source: e.source, fever: e.fever, golden: e.golden,
          shiny: e.shiny, rescue: e.rescue, first: e.first,
          kind: e.pts.map(p => p.item).find(it => it.type.kind === 'doll')?.typeId,
        });
        if (e.shiny) {
          // 闪光音随「闪闪发光」印章一起播，这里只飘说明字（夹紧 x 避免贴边裁切）
          this.texts.push({ x: clamp(e.cx, 86, CONFIG.W - 86), y: CONFIG.trayY - 70, text: '闪光！带回 2 级团子', color: PAL.goldDeep, size: 15, life: 1.4, maxLife: 1.4 });
        }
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
          // 单钩与双钩都同时飞入充能光珠并爆环
          this.game.claws.forEach((cl, clawIdx) => {
            const tx = cl.x, ty = cl.y + 8;
            for (let k = 0; k < 3; k++) {
              this.chargeOrbs.push({
                sx, sy, cx: (sx + tx) * 0.5 + (k - 1) * 56, cy: (sy + ty) * 0.5,
                t: 0, dur: 0.28, delay: k * 0.05, clawIdx,
              });
            }
            this.addRing(tx, ty, 42, PAL.gold, 4);
          });
        } else if (e.id === 'undo') {
          // 暂存区每格冒一圈薄荷色光环
          Array.from({ length: CONFIG.stashSlots }, (_, k) => stashX(k)).forEach(x => this.addRing(x, CONFIG.stashY, 30, PAL.mintSpark, 3));
          this.burst(CONFIG.W / 2, CONFIG.stashY, [PAL.mintSpark, '#FFFFFF', PAL.gold], 12, 'dot');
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
      case 'tide': {
        // 涨潮：水面一排涟漪 + 入水声 + 提示
        if (!e.on) break;
        const P = CONFIG.pond;
        Array.from({ length: 5 }, (_, i) => P.x0 + 40 + i * ((P.x1 - P.x0 - 80) / 4)).forEach(x => this.addRipple(x, P.y0 + 34));
        this.sfx.play('splash');
        this.toast = { text: '涨潮啦，团子都浮上来了', life: 1.6 };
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
        this.winSource = last ? { x: last.cx, y: last.cy, kind: last.kind } : null;
        if (last) last.banner = 'clear';
        else this.startClearFx();
        if (this.bonusTickTimer !== undefined) clearTimeout(this.bonusTickTimer);
        this.bonusTickN = 0;
        this.bonusTickTimer = setTimeout(() => this.playBonusTick(), CONFIG.clearTime * 120);
        this.cheerAcc = 0;
        break;
      }
      case 'scene': this.stopRecurringSfx(); break;
    }
  }

  /** 进入狂热：金色大字印章 + 全屏金闪 + 池塘两侧金星喷泉 */
  private startFeverFx(): void {
    const P = CONFIG.pond;
    const colors = [PAL.gold, PAL.butter, '#FFFFFF'];
    this.stampPraise(PRAISE_SPECIAL.fever);
    this.screenFlash = { color: PAL.gold, life: 0.32, maxLife: 0.32, alpha: REDUCED ? 0.12 : 0.3 };
    this.spray(P.x0 + 12, P.y1 - 8, -1.4, -0.9, 240, 430, colors, 12, 'star', 380);
    this.spray(P.x1 - 12, P.y1 - 8, -2.24, -1.74, 240, 430, colors, 12, 'star', 380);
    this.feverBeatAcc = 0;
    this.feverBeatN = 0;
  }

  /** 按这次消除的情况选夸奖印章：特殊时刻优先，其次按连击数取档位 */
  private pickPraise(m: Merge): PraiseStyle {
    const special: PraiseSpecial | null = m.rescue ? 'rescue' : m.shiny ? 'shiny' : m.golden ? 'golden'
      : m.source === 'wand' ? 'wand' : m.first && m.mult <= 1 ? 'first' : null;
    return special ? PRAISE_SPECIAL[special] : PRAISE_TIERS.find(p => m.mult >= p.minCombo) ?? PRAISE_TIERS[PRAISE_TIERS.length - 1];
  }

  /** 盖一个夸奖印章：随机抽一条文案（不和上一次重复），音效与人声在印章砸落那一刻播放 */
  private stampPraise(style: PraiseStyle): void {
    const { labels, en, voice } = style;
    const options = labels.map((_, i) => i).filter(i => labels.length === 1 || labels[i] !== this.lastPraiseText);
    const i = options[Math.floor(Math.random() * options.length)] ?? 0;
    this.lastPraiseText = labels[i];
    this.praise = {
      text: labels[i], en: en[i % en.length], bg: style.bg, tilt: style.tilt, t: 0, dur: style.dur, stamped: false,
      small: style.small, sound: style.sound, voice: voice.length ? voice[i % voice.length] : undefined,
    };
  }

  /** 达成目标：大字印章 + 两侧彩带 */
  private startClearFx(): void {
    // 最后几秒或限钩关余钩 <= 1 才达成目标：换成「压哨过关」
    const clutch = this.game.isHookLimited
      ? this.game.hooksLeft <= 1
      : (this.game.timeLeft > 0 && this.game.timeLeft <= CLUTCH_SEC);
    this.stampPraise(PRAISE_SPECIAL[clutch ? 'clutch' : 'clear']);
    this.spray(24, 500, -1.35, -0.7, 240, 440, CONFETTI, 16, 'rect', 360);
    this.spray(CONFIG.W - 24, 500, -2.44, -1.79, 240, 440, CONFETTI, 16, 'rect', 360);
  }

  /** 新开一关时调用：清空残留特效（复活不调用） */
  resetLevelFx(): void {
    this.stopRecurringSfx();
    this.winSkipped = false;
    this.winSource = null;
    this.particles = []; this.texts = []; this.rings = []; this.ripples = [];
    this.trail = []; this.bubbles = []; this.merges = []; this.orbs = [];
    this.flashStars = []; this.wandArcs = []; this.wandTargetRings = [];
    this.hammers = []; this.chargeOrbs = []; this.vortices = [];
    this.explosions = []; this.screenFlash = null; this.fuseSparkAcc = 0; this.praise = null;
    this.slotKick = Array(CONFIG.traySlots).fill(9);
    this.slotRipple = Array(CONFIG.traySlots).fill(9);
    this.displayScore = 0;
    this.trayCheerT = 0; this.barPulseT = 9; this.barShine = 0; this.scoreBumpT = 9; this.panelKickT = 9;
    this.clawFx = [];
    this.ruleView.reset();
    this.prevCombo = 0;
    this.comboPopT = 9;
    this.comboFlashT = 0;
    this.barSweepT = 9;
    this.toast = null;
    this.heartAcc = 9;
    this.feverBeatAcc = 0; this.feverBeatN = 0; this.feverStarAcc = 0;
    this.cheerAcc = 0;
    this.flowX = 0;
    this.shakePhase = 0;
    this.closePropPopup();
  }

  private fxOf(it: PondItem): ItemFx {
    let fx = this.itemFx.get(it);
    if (!fx) { fx = { sqT: 9, flash: 0, wallT: 9, wallAng: 0, wallAmp: 0 }; this.itemFx.set(it, fx); }
    return fx;
  }

  private pushParticle(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push(p);
  }

  burst(x: number, y: number, color: string | string[], n: number, shape: ParticleShape = 'rect', gravity = 500): void {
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

  addRing(x: number, y: number, maxR: number, color: string, width = 4): void {
    this.rings.push({ x, y, maxR, color, width, life: 0.45, maxLife: 0.45 });
  }
  private addRipple(x: number, y: number): void {
    this.ripples.push({ x, y, life: 0.72, maxLife: 0.72 });
  }

  /**
   * 消除后能量飞珠的落点：[x, y, 是否安静]。
   * 一般飞向进度条的填充末端；订单关飞向对应的订单小票，订单外的款不推进进度，安静地飞向分数。
   */
  private progressTarget(kind?: ItemId): [number, number, boolean] {
    const { goal } = this.game.level;
    if (goal.type === 'order') {
      const i = (goal.order ?? []).findIndex(l => l.id === kind);
      return i >= 0 ? [ORDER_CHIP_X(i) + 28, 50, false] : [112, 74, true];
    }
    const cur = goal.type === 'score' ? this.displayScore : this.game.goalProgress().cur;
    const ratio = clamp01(cur / Math.max(1, goal.n));
    return [82 + Math.max(14, 180 * ratio), 50, false];
  }

  /* ============================== 更新 ============================== */
  update(raw: number, logicDt: number): void {
    if (this.pendingProp && !this.propPopup) this.closePropPopup();
    if (this.isIdle) return;
    this.invalidate();
    const g = this.game;
    const playFeedback = !g.paused && (g.scene === 'play' || g.scene === 'win' || g.scene === 'fail');
    if (g.scene !== this.prevScene) {
      const from = this.prevScene;
      this.prevScene = g.scene;
      this.homePoolTrimmed = false;
      if (g.scene !== 'menu' && g.scene !== 'levels') this.pendingPoolRelease = true;
      this.sceneT = 0;
      this.sceneFadeT = REDUCED || g.scene === 'win' ? 0 : 0.2;
      if (from === 'win') this.winSkipped = false;
      if ((from === 'rank' || from === 'win') && g.scene !== 'rank' && g.scene !== 'win') {
        this.rank.clearFriendHost();
      }
      if (g.scene === 'levels') this.syncMapHeight();
      if (g.scene === 'levels' && (from === 'menu' || from === 'play' || from === 'win' || from === 'fail')) {
        // 从首页进来或打完每日挑战回来定位到玩家自身解锁进度；打完主线一关回来，若解锁了新关就定位到新关，否则停在刚玩的那一关；
        // 从小卖部 / 图鉴 / 签到 / 准备卡 / 排行榜回来保持原来的滚动位置
        const focus = from === 'menu' || g.daily ? this.mapCurIdx : Math.max(g.levelIdx, from === 'win' ? this.mapCurIdx : 0);
        this.focusLevel(focus);
        this.mapT = 0;
      }
      if (g.scene === 'garden' && from !== 'codex') {
        this.particles = []; this.rings = []; this.texts = [];
        this.garden.enter();
      }
      if (g.scene === 'garden') g.takeFlyCatch();   // 直接进了乐园，就不用再飞进小屋了
      if (g.scene === 'levels') this.garden.startFlights(g.takeFlyCatch());
      if (g.scene === 'prep') this.ensureLevelVisible(g.prepIdx);   // 准备卡背后能看到要开的那一关
      if (g.scene === 'stickers' && from === 'levels') {
        this.stickerPage = clamp(this.page, 0, Math.max(0, g.visibleStickerPages - 1));   // 贴纸册翻到地图上正看着的那一章
      }
      if (g.scene === 'codex') { this.codexPage = 0; this.pageT = 0; }
      if (g.scene === 'rank') {
        this.rank.resetEnter();
        void this.rank.refresh();
      }
      if (g.scene === 'shop') {
        this.shopSoldPrev = g.shopOffers.map(o => o.sold);
        this.shopStampT = g.shopOffers.map(() => 9);
      }
    }
    this.sceneFadeT = Math.max(0, this.sceneFadeT - raw);
    this.garden.update(raw);
    this.rank.update(raw);
    this.pageT += raw;
    this.mapT += raw;
    this.updateMapScroll(raw);
    if (g.intro !== this.prevIntro) {
      this.prevIntro = g.intro;
      if (g.intro) this.introT = 0;
    }
    this.introT += raw;
    if (g.paused !== this.prevPaused) {
      this.prevPaused = g.paused;
      if (g.paused) this.pauseT = 0;
    }
    this.pauseT += raw;
    const prevT = this.sceneT;
    this.sceneT += raw;
    if (g.scene === 'win' && !this.winSkipped) {
      if (!REDUCED && prevT < WIN_CARD_AT && this.sceneT >= WIN_CARD_AT) {
        this.addRing(CONFIG.W / 2, 280, 94, PAL.gold, 4);
        this.burst(CONFIG.W / 2, 280, [PAL.gold, PAL.coral, PAL.paper], 14, 'star');
      }
      if (!REDUCED && prevT < WIN_CONFETTI_AT && this.sceneT >= WIN_CONFETTI_AT) {
        this.spray(28, 432, -1.35, -0.76, 270, 490, CONFETTI, 22, 'rect', 360);
        this.spray(CONFIG.W - 28, 432, -2.38, -1.79, 270, 490, CONFETTI, 22, 'rect', 360);
      }
      WIN_STAR_TIMES.slice(0, g.winStars).forEach((th, k) => {
        if (prevT < th && this.sceneT >= th) {
          this.sfx.play('starPop', k);
          if (!REDUCED) {
            const [dx, sy] = WIN_STARS[k];
            const sx = CONFIG.W / 2 + dx;
            this.addRing(sx, sy, k === 1 ? 56 : 44, PAL.gold, 4);
            this.burst(sx, sy, [PAL.gold, PAL.coral, '#FFFFFF'], 14, 'star');
            if (k === 2) {
              this.addRing(sx, sy, 86, PAL.goldDeep, 5);
              this.flashStars.push({ x: sx, y: sy, maxR: 52, color: '#FFF4C2', life: 0.26, maxLife: 0.26 });
            }
            this.panelKickT = 0;
          }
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
          const c = SHOP_CARD(i, g.shopOffers.length);
          this.burst(c.x + c.w - 46, c.y + c.h / 2, [PAL.gold, PAL.coral, '#FFFFFF'], 5, 'star', 280);
        }
      });
    }

    if (this.stickerArm) {
      this.stickerArm.t -= raw;
      if (this.stickerArm.t <= 0 || g.scene !== 'stickers') this.stickerArm = null;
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
    this.comboFlashT = Math.max(0, this.comboFlashT - raw);
    this.barShine = Math.max(0, this.barShine - raw * 2.2);
    if (g.combo > this.prevCombo && g.combo >= 2) this.comboPopT = 0;
    this.prevCombo = g.combo;

    g.items.forEach(it => {
      const fx = this.fxOf(it);
      fx.sqT += raw;
      fx.wallT += raw;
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
        if (playFeedback) this.sfx.play('eliminate', m.mult + (m.fever ? 2 : 0), pan);   // 狂热中整体升两阶
        this.flashStars.push({ x: m.cx, y: m.cy, maxR: 32 + m.mult * 4, color: '#FFFFFF', life: 0.22, maxLife: 0.22 });
        this.addRing(m.cx, m.cy, 48 + m.mult * 8, PAL.coral, 4);
        this.addRing(m.cx, m.cy, 34 + m.mult * 6, PAL.gold, 3);
        this.burst(m.cx, m.cy, CONFETTI, 16 + Math.min(10, m.mult * 2), 'rect');
        this.burst(m.cx, m.cy, [PAL.gold, PAL.coral, '#FFFFFF'], 8 + m.mult, 'star');
        this.burst(m.cx, m.cy, PAL.coral, 6, 'heart');
        this.trayCheerT = 0.55;
        this.scoreBumpT = 0;
        if (m.golden) {   // 金光团子：额外一圈金环与金星
          this.addRing(m.cx, m.cy, 70, PAL.gold, 5);
          this.burst(m.cx, m.cy, [PAL.gold, PAL.butter, '#FFFFFF'], 12, 'star', 300);
          if (playFeedback) this.sfx.play('coin');
        }

        // 3 颗流光星珠飞向顶部进度条
        const [tx, ty, quiet] = this.progressTarget(m.kind);
        const orbColors = [PAL.gold, PAL.coral, PAL.mintSpark];
        for (let k = 0; k < 3; k++) {
          this.orbs.push({
            sx: m.cx, sy: m.cy,
            cx: m.cx + (k - 1) * 48, cy: (m.cy + ty) * 0.5 - 40,
            tx, ty, delay: k * 0.055, t: 0, dur: 0.38, color: orbColors[k], idx: k, trail: [], quiet,
          });
        }
        // 每次消除都盖手账夸奖印章：过关 > 狂热 > 特殊时刻 > 连击档位
        if (m.banner === 'clear') this.startClearFx();
        else if (m.banner === 'fever') this.startFeverFx();
        else this.stampPraise(this.pickPraise(m));
        if (m.mult >= 3 && !REDUCED) this.comboFlashT = 0.14;
        g.hitStop = Math.max(g.hitStop, 0.07);
        g.addShake(Math.min(10.5, 4.8 + m.mult * 1.1));
        if (playFeedback) buzz(30);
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
          if (playFeedback) this.sfx.play('progressHit', o.idx);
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
        const cl = g.claws[o.clawIdx] ?? g.claw;
        const cx = cl.x, cy = cl.y + 8;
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
        const { sound, voice, small } = this.praise;
        if (sound && playFeedback) this.sfx.play(sound.name, sound.arg ?? 0);
        if (voice && playFeedback) this.sfx.voice(voice);
        if (!REDUCED && !small) {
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

    // 钩子物理惯性、绳索弹性、入水/破水溅花、重物流汗与拖尾（单钩与双钩统一走 updateClawFx）
    if (g.scene === 'play') this.updateClawFx(raw);

    if (g.scene === 'play') {
      g.claws.forEach(c => {
        if (c.state !== 'RISE' || c.grabbed?.type.rarity !== 'legend') return;
        this.legendDustAcc += raw;
        if (this.legendDustAcc < 0.08) return;
        this.legendDustAcc = 0;
        this.pushParticle({
          x: c.grabbed.x + rand(-10, 10), y: c.grabbed.y + rand(-6, 6),
          vx: rand(-18, 18), vy: rand(15, 45), gravity: 40, life: 0.45, maxLife: 0.45,
          color: PAL.gold, shape: 'star', size: rand(3, 5), spin: rand(0, 3),
        });
      });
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
    if (g.scene === 'play') this.ruleView.update(raw);

    // 池底气泡（涨潮时成串往上冒）；暗流水纹跟着流速走
    const P = CONFIG.pond;
    this.flowX += g.currentV * raw;
    if (g.scene === 'play' && Math.random() < raw * (g.tideUp ? 10 : 1.4)) {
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
    this.shakePhase = g.shake > 0 ? this.shakePhase + raw * 38 : 0;
  }

  beginHomeStart(): boolean {
    if (REDUCED) return false;
    if (this.homeStartT < 0) this.homeStartT = 0;
    return true;
  }

  advanceHome(dt: number): void {
    if (this.game.scene !== 'menu') {
      this.homeStartT = -1;
      return;
    }
    if (REDUCED) return;
    this.invalidate();
    if (this.homeStartT >= 0) {
      this.homeStartT += dt;
      if (this.homeStartT >= HOME_START_TIME) {
        this.homeStartT = -1;
        this.game.goLevels();
      }
    }
  }

  private totalHomeStars(): number {
    let total = 0;
    for (const key in this.game.stars) {
      const count = this.game.stars[key];
      if (Number.isFinite(count)) total += count;
    }
    return total;
  }

  private homeBadges(): HomeMenuBadges {
    const { game } = this;
    return {
      gardenDot: game.gardenOpen && (game.gardenCoins > 0 || game.gardenFresh > 0),
      signDot: game.canSign,
      rankDot: this.rank.hasRedDot,
      startScale: this.btnScale('start'),
      shortcutScale: key => this.btnScale(`home_${key}`),
    };
  }

  drawHomeHandoff(loading: HomeLoadingState, startup: HomeView): void {
    startup.drawLoading(loading, this.game.unlock, this.totalHomeStars(), this.homeBadges());
  }

  stopRecurringSfx(): void {
    if (this.reelTimer !== undefined) clearTimeout(this.reelTimer);
    if (this.bonusTickTimer !== undefined) clearTimeout(this.bonusTickTimer);
    this.reelTimer = this.bonusTickTimer = undefined;
  }

  private playReelTick(): void {
    this.reelTimer = undefined;
    const g = this.game;
    if (g.scene !== 'play' || g.clearT > 0) return;
    // 单钩 / 双钩任一钩子拉升重物时都播棘轮声，若两钩都在拉升则取较重那只
    const rising = g.claws.filter(c => c.state === 'RISE' && !!c.grabbed);
    if (!rising.length) return;
    const claw = rising.reduce((a, b) => ((b.grabbed?.type.weight ?? 0) > (a.grabbed?.type.weight ?? 0) ? b : a));
    const w = claw.powered ? 0.6 : claw.grabbed!.type.weight;
    if (!g.paused && !g.intro && g.crisisT <= 0) {
      this.sfx.play('reel', w, ((claw.x / CONFIG.W) * 2 - 1) * 0.45);
    }
    this.reelTimer = setTimeout(() => this.playReelTick(), g.paused ? 250 : 50 + 35 * w);
  }

  private playBonusTick(): void {
    this.bonusTickTimer = undefined;
    const g = this.game, k = 1 - g.clearT / CONFIG.clearTime;
    const remain = g.isHookLimited ? g.hooksLeft : g.timeLeft;
    if (g.scene !== 'play' || g.clearT <= 0 || k >= 0.88 || remain < 1) return;
    if (!g.paused && !g.intro && k > 0.12) {
      this.sfx.play('bonusTick', this.bonusTickN++);
      this.orbs.push({
        sx: 296, sy: 56, cx: 210, cy: 98, tx: 112, ty: 74,
        delay: 0, t: 0, dur: 0.28, color: PAL.gold, idx: 0, trail: [], quiet: true,
      });
    }
    this.bonusTickTimer = setTimeout(() => this.playBonusTick(), g.paused ? 250 : 70);
  }

  /** 持续性的情绪层：槽位心跳、狂热节奏与金星、过关欢呼 */
  private updateMoodFx(raw: number): void {
    const g = this.game;
    const playing = g.scene === 'play' && !g.paused && !g.intro;   // 暂停、开局说明弹框时所有持续音效层都停
    const P = CONFIG.pond;

    // 槽位心跳：5 格慢跳、6 格快跳、危机时刻最快（狂热与过关收尾时不响）
    const calm = !playing || g.clearT > 0 || (g.feverT > 0 && g.crisisT <= 0);
    let filled = 0;
    if (!calm && g.crisisT <= 0) for (const item of g.tray) if (item) filled++;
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

    // 过关收尾：池里团子头顶冒爱心
    if (playing && g.clearT > 0) {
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
    this.renderDirty = false;
    this.renderedMute = this.sfx.muted;
    try {
      this.ctx.begin();
      this.drawFrame();
    } catch (error) {
      this.reportRenderError(error);
    } finally {
      try {
        this.ctx.end();
      } catch (error) {
        this.reportRenderError(error);
      }
    }
  }

  private reportRenderError(error: unknown): void {
    const { message, stack } = error instanceof Error ? error : new Error(String(error));
    if (this.renderErrors.has(message)) return;
    this.renderErrors.add(message);
    console.error(`绘制失败 (${this.game.scene}): ${message}`, stack);
  }

  private drawFrame(): void {
    const { ctx, game } = this;
    ctx.save();
    if (game.shake > 0) {
      // Trauma 平方曲线 + 互质双频正弦：轻击微震、重击爆发，无每帧随机白噪抖动
      const trauma = clamp01(game.shake / SHAKE_MAX);
      const amp = 8 * trauma * trauma * (REDUCED ? 0.3 : 1);
      const ph = this.shakePhase + 0.45;
      ctx.translate(amp * Math.sin(ph * 1.7), amp * 0.78 * Math.sin(ph * 2.3));
    }
    if (!this.hasMenuBackdrop) ctx.spriteAt('bg/paper');
    if (this.hasMenuBackdrop) this.drawMenu();
    else if (this.hasMapBackdrop) this.drawLevelSelect();
    else if (game.scene === 'stickers') this.drawStickers();
    else if (game.scene === 'shop') this.drawShop();
    else if (game.scene === 'codex') this.drawCodex();
    else if (game.scene === 'garden') {
      this.garden.draw();
    } else if (game.scene === 'rank') {
      this.rank.render();
    }
    else {
      ctx.spriteAt('pond/frame');
      this.drawPondWater();
      if (game.feverT > 0 && game.scene === 'play') this.drawFeverGlow();
      ctx.spriteAt('claw/rail');
      const showTag = game.scene === 'play' || game.scene === 'fail';
      if (showTag && game.rules.length) this.drawRuleTag();
      else if (game.mod && showTag) this.drawModTag(game.mod);
      this.ruleView.drawUnder();
      this.drawTrail();
      const sortedItems = [...game.items].sort((a, b) => a.y - b.y);
      const pairWanted = this.pairWantedSet();
      const night = !!game.rule('night');
      // 夜里看不见的团子不画同款呼吸圈（否则等于泄露位置）
      this.drawItemAuras(night ? sortedItems.filter(it => it.state !== 'pond' || game.isLit(it)) : sortedItems, pairWanted);
      // 角落贴纸紧贴阴影与团子前绘制，与 fx/shadow 共享动态图集合批，零额外 Draw Call
      this.drawPondCornerStickers();
      this.drawItemShadows(sortedItems);
      const fogY = game.fogY;
      if (night) {
        // 夜晚：先画池里的，再盖夜色（亮着的在遮罩上重画），最后画钩上来 / 在飞的
        sortedItems.filter(it => it.state === 'pond').forEach(it => this.drawItem(it));
        this.ruleView.drawNight(sortedItems, it => this.drawItem(it));
        sortedItems.filter(it => it.state !== 'pond').forEach(it => this.drawItem(it));
      } else if (fogY === null) sortedItems.forEach(it => this.drawItem(it));
      else {
        // 迷雾：先画池里的，再盖雾，最后画钩上来 / 在飞的（钩出水面才看得清）
        sortedItems.filter(it => it.state === 'pond').forEach(it => this.drawItem(it));
        this.drawFog(fogY);
        sortedItems.filter(it => it.state !== 'pond').forEach(it => this.drawItem(it));
      }
      this.drawItemFlashes(sortedItems);
      game.claws.forEach((c, i) => this.drawClaw(c, i));
      if (game.scene === 'play' && game.aimGuideLeft > 0) this.drawAimBadge();
      this.ruleView.drawOver();
      this.drawTray();
      this.drawStash();
      if (game.scene === 'play' || game.scene === 'fail') this.drawPropBar();
      this.drawMerges();
      // 集中绘制纯矢量特效层，减少 Graphics 与 Sprite 交替打断合批
      this.drawWandTargetRings();
      this.drawWandArcs();
      this.drawChargeOrbs();
      this.drawHammerStrikes();
      if (game.scene !== 'win') this.drawFlashStars();
      const overlayFx = game.scene === 'win' || game.scene === 'fail';
      if (!overlayFx) this.drawRings();
      this.drawExplosions();
      if (this.comboFlashT > 0 && !REDUCED) {
        ctx.save();
        ctx.globalAlpha = clamp01(this.comboFlashT / 0.14) * 0.22;
        ctx.fillStyle = PAL.warmGlow;
        ctx.fillRect(0, 0, CONFIG.W, CONFIG.H);
        ctx.restore();
      }
      if (!overlayFx) this.particles.forEach(p => this.drawParticle(p));
      const hudOpacity = game.scene === 'win' ? 1 - clamp01((this.winTime - 0.16) / 0.38) : 1;
      if (hudOpacity > 0) {
        ctx.save();
        ctx.globalAlpha *= hudOpacity;
        this.drawHUD();
        ctx.restore();
      }
      if (game.crisisT > 0 && game.scene === 'play') this.drawCrisis();
      this.drawOrbs();
      if (!overlayFx) this.texts.forEach(t => this.drawFloatText(t));
      if (this.praise && game.scene !== 'win') this.drawPraise();
      if (game.slipBanner > 0) this.drawSlipBanner();
      if (this.screenFlash) this.drawScreenFlash();
      if (game.scene === 'win') this.drawWinPanel();
      if (game.scene === 'fail') this.drawFailPanel();
      if (game.intro && game.scene === 'play') this.drawIntroPanel();
      if (game.paused) this.drawPausePanel();
    }
    if (game.scene === 'sign') this.drawSignPanel();
    if (game.scene === 'prep') this.drawPrepPanel();
    if (game.scene === 'piggy') this.drawPiggyPanel();
    // 大厅、弹窗与结算面板上层统一渲染点击星屑、光圈与飘字（对局进行中已在局内层级画过）
    if (game.scene !== 'play') {
      this.drawRings();
      if (game.scene === 'win' && !this.winSkipped) this.drawFlashStars();
      this.particles.forEach(p => this.drawParticle(p));
      this.texts.forEach(t => this.drawFloatText(t));
    }
    // 对局进行中 HUD 里是暂停圆章（开局说明弹框开着、过关收尾时不显示）；其余时候是静音章
    const propPopup = this.propPopup;
    if (game.scene === 'play' && !game.paused) {
      if (game.clearT <= 0 && !game.intro && !propPopup) this.drawRoundBtn(PAUSE_BTN, 'pause', 'pause');
    } else {
      this.drawMuteButton();
    }
    if (propPopup) this.drawPropPopup(propPopup);
    if (game.scene === 'menu' && this.profileOpen && this.profile) this.drawProfile(this.profile);
    if (this.toast) this.drawToast();
    if (this.sceneFadeT > 0 && !REDUCED) {
      ctx.save();
      ctx.globalAlpha = clamp01(this.sceneFadeT / 0.2) * 0.42;
      ctx.fillStyle = PAL.cream;
      this.fillSceneBounds();
      ctx.restore();
    }
    ctx.restore();
  }

  /* ---------------------------- 绘制基础工具 ---------------------------- */
  label(text: string, x: number, y: number, o: LabelOpts = {}): void {
    this.ctx.text(text, x, y, { color: PAL.ink, ...o });
  }
  fillStroke(fill: string, lw = LW): void {
    const { ctx } = this;
    ctx.fillStyle = fill; ctx.fill();
    ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.strokeStyle = PAL.line; ctx.stroke();
  }
  /** 带实色错位投影的圆角卡片 */
  card(x: number, y: number, w: number, h: number, r: number, fill: string = PAL.paper, shadowY = 4): void {
    const { ctx } = this;
    ctx.roundRect(x, y + shadowY, w, h, r);
    ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.roundRect(x, y, w, h, r);
    this.fillStroke(fill);
  }
  /** 和纸胶带 */
  washiTape(cx: number, cy: number, w: number, h: number, rot: number, color: string): void {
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
  starPath(cx: number, cy: number, r: number, inner = 0.5): void {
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
  private iconLock(cx: number, cy: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.lineWidth = 1.4; ctx.strokeStyle = '#785E53'; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 3.3, cy - 1.5); ctx.lineTo(cx - 3.3, cy - 4);
    ctx.bezierCurveTo(cx - 3.3, cy - 8.5, cx + 3.3, cy - 8.5, cx + 3.3, cy - 4);
    ctx.lineTo(cx + 3.3, cy - 1.5);
    ctx.stroke();
    ctx.roundRect(cx - 6, cy - 1.5, 12, 9, 2);
    ctx.fillStyle = '#C6AA94'; ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy + 2); ctx.lineTo(cx, cy + 4);
    ctx.stroke();
    ctx.restore();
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
    } else if (id === 'undo') {
      // 挪一挪：托盘 + 向上的箭头
      ctx.roundRect(cx - s * 0.82, cy + s * 0.3, s * 1.64, s * 0.5, 2);
      ctx.fillStyle = PAL.honey; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy + s * 0.12);
      ctx.lineTo(cx, cy - s * 0.5);
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.46, cy - s * 0.38);
      ctx.lineTo(cx, cy - s * 0.92);
      ctx.lineTo(cx + s * 0.46, cy - s * 0.38);
      ctx.closePath(); ctx.fillStyle = PAL.mintSpark; ctx.fill();
      ctx.lineWidth = 1.4; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.stroke();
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
    const r = this.muteRect;
    if (!r) return;
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const s = this.btnScale('mute');
    if (this.hasMenuBackdrop && s === 1) {
      this.ctx.drawStaticGraphics(this.sfx.muted ? 'home-mute-off' : 'home-mute-on', this.homeMuteGeometry,
        cx - CONFIG.W / 2, cy - CONFIG.H / 2);
      return;
    }
    if (this.hasMenuBackdrop) {
      this.ctx.save();
      this.ctx.translate(cx, cy);
      this.ctx.scale(s, s);
      drawHomeMute(this.ctx, 0, 0, this.sfx.muted);
      this.ctx.restore();
    } else this.drawMuteGeometry(cx, cy, r.w / 2, s);
  }

  private readonly homeMuteGeometry = (): void => {
    drawHomeMute(this.ctx, CONFIG.W / 2, CONFIG.H / 2, this.sfx.muted);
  };

  private drawMuteGeometry(cx: number, cy: number, radius: number, s: number): void {
    const { ctx, sfx } = this;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.beginPath(); ctx.arc(0, 2, radius, 0, 7); ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, radius, 0, 7);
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
  drawCoinPill(rx: number, cy: number, coins: number): void {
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
  private drawDollSprite(d: { typeId: ItemId; r: number; blink: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void {
    const { ctx } = this;
    const blinking = d.blink % 3 < 0.12 && (face === 'normal' || face === 'worried');
    const key = face === 'normal' ? (blinking ? 'blink' : 'normal') : face === 'worried' ? (blinking ? 'worried-blink' : 'worried') : face;
    ctx.sprite(`${set}/${d.typeId}-${key}`, { scale: d.r / REF_R });
  }
  drawDoll(d: { typeId: ItemId; r: number; blink: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void {
    this.drawDollSprite(d, face, set);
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
  /** 当前关卡对应的章节池塘主题（每日挑战按主规则匹配，无规则时用嘉年华） */
  private currentPondTheme(): PondTheme {
    const { game } = this;
    const idx = game.daily
      ? (game.rules.length ? RULE_TO_CHAPTER[game.rules[0].id] : 9)
      : Math.floor(Math.max(0, game.levelIdx) / CHAPTER_SIZE) % POND_THEMES.length;
    return POND_THEMES[idx];
  }

  /** 池塘木框角落的章节主题手账贴纸（左下角主贴纸 + 右上角小伴贴，避开规则标签与托盘角标） */
  private drawPondCornerStickers(): void {
    const { ctx } = this;
    const P = CONFIG.pond;
    const theme = this.currentPondTheme();
    ctx.save();
    ctx.translate(P.x0 + 2, P.y1 + 10);
    ctx.rotate(-0.12);
    ctx.sprite(theme.sticker, { scale: 1.0 });
    ctx.restore();
    ctx.save();
    ctx.translate(P.x1 - 4, P.y0 - 14);
    ctx.rotate(0.14);
    ctx.globalAlpha = 0.95;
    ctx.sprite(theme.sticker, { scale: 0.78 });
    ctx.restore();
  }

  private drawPondWater(): void {
    const { ctx, game } = this;
    const P = CONFIG.pond, w = P.x1 - P.x0, h = P.y1 - P.y0;
    const theme = this.currentPondTheme();
    ctx.pushClip(P.x0, P.y0 - 6, w, h + 12);
    // 1) 章节水体渐变精灵 + 水面波纹精灵（同属动态图集，合批为单次 Draw Call，且仅 1x 过绘）
    if (theme.tint) {
      ctx.save();
      ctx.translate(P.x0 + w / 2, P.y0 + h / 2);
      // 12x96 @ scale=3 → 逻辑 4x32；略外扩 8px 由 pushClip 裁切，避免动态图集双线性边缘采样渗色
      ctx.scale((w + 8) / 4, (h + 20) / 32);
      ctx.sprite(theme.tint);
      ctx.restore();
    }
    [0.28, 0.55, 0.8].forEach((frac, li) => {
      const baseY = P.y0 + h * frac;
      const off = (game.pondT * (14 + li * 6)) % 90;
      Array.from({ length: 6 }, (_, k) => P.x0 - 90 + k * 90 + off + li * 30).forEach((x0, k) => {
        const bobY = REDUCED ? 0 : Math.sin(game.pondT * (1.6 + li * 0.4) + k * 1.1) * 1.8;
        ctx.save();
        ctx.globalAlpha = (REDUCED ? 1 : 0.78 + 0.22 * Math.sin(game.pondT * 1.8 + li + k * 0.9)) * theme.waveAlpha;
        ctx.translate(x0 + 20, baseY + bobY);
        ctx.sprite('pond/wave');
        ctx.restore();
      });
    });
    // 2) 矢量水泡与章节氛围微粒（合并在同一 Graphics 批次，零额外 Draw Call）
    if (theme.moteAlpha > 0 && theme.moteColors.length > 0) {
      const t = REDUCED ? 0 : game.pondT;
      ctx.save();
      for (let i = 0; i < 5; i++) {
        const mx = P.x0 + 26 + ((i * 73 + t * (5 + (i % 3) * 2.5)) % (w - 52));
        const my = P.y0 + 20 + ((i * 59 + Math.sin(t * 1.1 + i * 1.7) * 10) % (h - 40));
        const pulse = REDUCED ? 0.8 : 0.45 + 0.55 * Math.sin(t * (2.1 + (i % 3) * 0.6) + i * 1.9);
        ctx.globalAlpha = theme.moteAlpha * pulse;
        ctx.fillStyle = theme.moteColors[i % theme.moteColors.length];
        ctx.beginPath();
        ctx.arc(mx, my, 1.8 + (i % 2) * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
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
    // 暗流水纹：几道跟着流速横移的短线，流得越快越长越亮
    const flowK = Math.abs(game.currentV) / CONFIG.currentSpeed;
    if (flowK > 0.05 && !REDUCED) {
      const dir = Math.sign(game.currentV);
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.45 * flowK;
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#FFFFFF';
      ctx.beginPath();
      Array.from({ length: 9 }, (_, i) => i).forEach(i => {
        const x = P.x0 + ((((i * 71 + this.flowX * (1 + (i % 3) * 0.25)) % w) + w) % w);
        const y = P.y0 + 26 + ((i * 53) % (h - 52));
        ctx.moveTo(x, y); ctx.lineTo(x - dir * (8 + 16 * flowK), y);
      });
      ctx.stroke();
      ctx.restore();
    }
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

    const inv = game.props;
    const hasWand = (inv.wand ?? 0) > 0;
    const hasUndo = (inv.undo ?? 0) > 0 && game.canStash();
    // 指引优先指向有货的救场道具：魔法棒 > 挪一挪；都没有时指向魔法棒（点它看广告领）
    const guide: PropId = hasWand || !hasUndo ? 'wand' : 'undo';
    const tip = hasWand && hasUndo ? '快用魔法棒或挪一挪，还能继续'
      : hasWand ? '快点魔法棒消一组，还能继续'
      : hasUndo ? '快点挪一挪腾出格子，还能继续'
      : '魔法棒用完了，点它看广告领一个';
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
    this.label(tip, CONFIG.W / 2, 336, { size: 12, weight: 700 });
    ctx.restore();

    // 救场道具按钮指引：呼吸描边 + 上方跳动箭头
    const b = PROP_BTN(PROP_IDS.indexOf(guide));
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
  /** 按被抓物品半径算爪臂贴合张开度（贴住团子两侧，不穿模） */
  private targetOpen(c: ClawState): number {
    if (!c.grabbed) return c.state === 'DROP' ? 1.06 : c.openAngle;
    const gripOpen = clamp((c.grabbed.r - 9) / 24, 0.24, 0.6);
    const flutter = c.tremble && !REDUCED ? Math.abs(Math.sin(this.game.pondT * 24)) * 0.06 : 0;
    return gripOpen + c.openAngle * (1 - gripOpen) + flutter;
  }

  /** 画一个钩子：idx = 第几个钩子（双钩时右钩的绳子换个颜色区分） */
  private drawClaw(claw: ClawState = this.game.claw, idx = 0): void {
    const { ctx, game } = this;
    const heavyRise = claw.state === 'RISE' && !!claw.grabbed && !claw.powered && claw.grabbed.type.weight >= 1.5;
    const fx = this.clawFx[idx];
    const x = claw.x + (claw.tremble ? rand(-1.6, 1.6) : heavyRise && !REDUCED ? Math.sin(game.pondT * 38) * 0.8 : 0);
    // 拉到顶的急停回弹 + 绳索弹性拉伸（承重下沉、命中压实、破水回弹）
    const topDip = REDUCED || !fx ? 0 : dip(fx.topT, 4.5);
    const y = claw.y + topDip + (fx?.dy ?? 0);
    const pivotY = y + 8;
    const tilt = this.tiltOf(idx);
    const hx = x + (fx?.dx ?? 0);
    const carriageDip = topDip * 0.4;
    const ropeTop = CONFIG.railY + 4 + carriageDip;

    // 精准瞄准虚线：aimGuideLeft > 0 且钩子在 SWING 状态时，从钩尖向下画柔和棕虚线至池底
    if (game.scene === 'play' && game.aimGuideLeft > 0 && claw.state === 'SWING') {
      const tipY = y + CONFIG.hookLen;
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = PAL.ink2;
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(hx, tipY);
      ctx.lineTo(claw.x, CONFIG.pond.y1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(claw.x, CONFIG.pond.y1, 3.2, 0, 7);
      ctx.fillStyle = PAL.ink2;
      ctx.fill();
      ctx.restore();
    }

    // 绳子一直连到爪臂转轴，由金色轴环压住绳端
    const taut = (claw.state === 'RISE' || claw.state === 'CLOSE') && !!claw.grabbed;
    const slack = !REDUCED && claw.state === 'RISE' && !claw.grabbed ? 3.5 : 0;
    const midY = (ropeTop + pivotY) * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, ropeTop);
    if (heavyRise && !REDUCED) {
      ctx.quadraticCurveTo(x + Math.sin(game.pondT * 46) * 2.2, midY, hx, pivotY);
    } else if (Math.abs(hx - x) > 0.4 || slack > 0) {
      ctx.quadraticCurveTo(x + (hx - x) * 0.3 + slack * Math.sin(game.pondT * 7), midY, hx, pivotY);
    } else {
      ctx.lineTo(hx, pivotY);
    }
    ctx.lineWidth = taut ? 2.5 : 2; ctx.strokeStyle = idx === 0 ? PAL.line : PAL.coral; ctx.lineCap = 'butt'; ctx.stroke();

    ctx.save(); ctx.translate(x, CONFIG.railY + carriageDip); ctx.scale(CARRIAGE_SCALE, CARRIAGE_SCALE); ctx.sprite('claw/carriage'); ctx.restore();

    const powerOn = game.powerLeft > 0 || claw.powered;
    // 放钩蓄力与速度拉伸、空钩触底轻弹、抓起承重挤压
    let sx = 1, sy = 1;
    if (!REDUCED && fx) {
      if (fx.dropT < 0.05) {
        const k = Math.sin((fx.dropT / 0.05) * Math.PI);
        sx = 1 + 0.08 * k;
        sy = 1 - 0.09 * k;
      } else if (claw.state === 'DROP') {
        const spdK = clamp(claw.vy / CONFIG.clawDropSpeed, 0.5, 1.25);
        sx = 1 - 0.05 * spdK;
        sy = 1 + 0.06 * spdK;
      } else if (fx.missT < 0.26) {
        const b = spring(fx.missT, 0.14);
        sx = 1 + b;
        sy = 1 - b;
      }
      if (fx.grabT < 0.42) {
        const g = spring(fx.grabT, 0.12);
        sx *= 1 + g;
        sy *= 1 - g;
      }
    }

    ctx.save();
    ctx.translate(hx, pivotY);
    ctx.rotate(tilt);
    if (powerOn) {
      const glowR = 13 + Math.sin(game.pondT * 8) * 1.8;
      ctx.beginPath(); ctx.arc(0, 4, glowR, 0, 7);
      ctx.fillStyle = 'rgba(255,216,115,0.45)'; ctx.fill();
      // 强力抓扩大判定范围直觉虚线圆（只在瞄准和下潜时显示，收钩时隐藏免得挡住被抓团子）
      if (claw.state === 'SWING' || claw.state === 'DROP') {
        ctx.beginPath(); ctx.arc(0, CONFIG.hookLen - 8, 18 + CONFIG.powerReach, 0, 7);
        ctx.setLineDash([4, 4]); ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(229,168,43,0.65)'; ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.save();
    ctx.scale(sx * CLAW_SCALE, sy * CLAW_SCALE);
    // 爪臂开合走弹簧：按物品尺寸贴合夹紧，保留机械回弹感
    const open = REDUCED || !fx ? this.targetOpen(claw) : clamp(fx.open.y, -0.08, 1.14);
    const spread = 0.25 + open * 0.75;
    [-1, 1].forEach(s => {
      ctx.save(); ctx.rotate(s * spread); ctx.sprite(s < 0 ? 'claw/arm-left' : 'claw/arm-right'); ctx.restore();
    });
    ctx.restore();
    // 夜晚模式：爪轴挂一盏暖光黄铜小提灯，给光柱一个可爱光源
    if (game.rule('night')) {
      const glow = REDUCED ? 0.5 : 0.45 + 0.15 * Math.sin(game.pondT * 5 + idx);
      ctx.save();
      ctx.translate(0, -10);
      ctx.globalAlpha = glow * (1 - game.lightK * 0.45);
      ctx.beginPath(); ctx.arc(0, 3, 14, 0, 7);
      ctx.fillStyle = '#FFF3B0'; ctx.fill();
      ctx.globalAlpha = 1;
      // 灯罩与玻璃灯芯
      ctx.roundRect(-4.5, -1, 9, 8, 3);
      ctx.fillStyle = '#FFE47A'; ctx.fill();
      ctx.lineWidth = 1.3; ctx.strokeStyle = PAL.line; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 3, 2, 0, 7);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.roundRect(-5.5, -3.5, 11, 3, 1.5);
      this.fillStroke(PAL.goldDeep, 1.2);
      ctx.restore();
    }
    if (powerOn && !REDUCED) {
      [0, 1, 2, 3].forEach(k => {
        const a = game.pondT * 3.6 + k * (Math.PI / 2);
        ctx.save();
        ctx.translate(Math.cos(a) * 16, 4 + Math.sin(a) * 12);
        ctx.sprite('fx/sparkle-gold', { scale: 3.2 / 8 });
        ctx.restore();
      });
    }
    if (claw.state === 'STUN') {
      [0, 1, 2].forEach(k => {
        const a = game.pondT * 6 + k * 2.1;
        ctx.save(); ctx.translate(Math.cos(a) * 13, -8 + Math.sin(a) * 4); ctx.sprite('fx/sparkle-gold', { scale: 3.5 / 8 }); ctx.restore();
      });
    }
    ctx.restore();
    if (powerOn && idx === game.claws.length - 1) {
      const tagX = Math.min(CONFIG.W - 52, hx + 20);
      this.card(tagX, y - 4, 46, 18, 9, PAL.butter, 2);
      this.label(game.powerLeft > 0 ? `强力×${game.powerLeft}` : '强力中', tagX + 23, y + 5, { size: 10, weight: 800 });
    }
    // 蜂蜜团子粘连丝：两只一起被拉升时画一条琥珀金拉丝把它们黏在一起
    if (claw.grabbed && claw.buddy) {
      const p1 = this.hookedPose(claw.grabbed);
      const p2 = this.hookedPose(claw.buddy);
      const x1 = claw.grabbed.x + p1.dx, y1 = claw.grabbed.y + p1.dy;
      const x2 = claw.buddy.x + p2.dx, y2 = claw.buddy.y + p2.dy;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x1, y1 + claw.grabbed.r * 0.65);
      ctx.quadraticCurveTo((x1 + x2) * 0.5 - 4, (y1 + y2) * 0.5, x2, y2 - claw.buddy.r * 0.65);
      ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.gold; ctx.stroke();
      ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.goldDeep; ctx.stroke();
      ctx.restore();
    }
  }

  /** 滑轨旁精准虚线剩余钩数小角标 */
  private drawAimBadge(): void {
    const { game } = this;
    this.card(14, 120, 52, 18, 9, PAL.butter, 2);
    this.label(`瞄准×${game.aimGuideLeft}`, 40, 129.5, { size: 9.5, weight: 800, color: PAL.ink });
  }

  /** 第 idx 个钩子当前的倾斜角 */
  private tiltOf(idx: number): number {
    if (REDUCED) return 0;
    return this.clawFx[idx]?.tilt.y ?? 0;
  }

  /**
   * 推进每个钩子的表现状态（双钩各自独立）：
   * 摆锤倾角、物品二级摇摆、绳索弹性、爪臂弹簧，以及入水 / 破水溅花、水中气泡、重物汗珠与下落拖尾
   */
  private updateClawFx(raw: number): void {
    const g = this.game;
    const { claws } = g;
    if (this.clawFx.length !== claws.length) this.clawFx = claws.map(c => newClawFx(c));
    claws.forEach((c, i) => {
      const fx = this.clawFx[i];
      const tipY = c.y + CONFIG.hookLen;
      const grabY = c.grabbed ? c.grabbed.y : tipY;
      // 双钩交换位置等瞬移不算速度
      const jump = Math.abs(c.x - fx.prevX) > 60;
      const vx = jump ? 0 : clamp((c.x - fx.prevX) / Math.max(0.004, raw), -500, 500);
      const swayable = c.state === 'SWING' || c.state === 'DROP';
      const targetTilt = swayable ? clamp(-vx * 0.00058, -0.24, 0.24) : 0;
      const offDir = Math.abs(c.grabOffset) > 1.5 ? Math.sign(c.grabOffset) : (i % 2 ? 1 : -1);
      const offMag = clamp(Math.abs(c.grabOffset) / 18, 0.3, 1.2);

      if (!REDUCED) {
        if (fx.prevState === 'SWING' && c.state === 'DROP') {
          fx.dropT = 0;
          fx.ropeY.kick(-40);
        }
        if (fx.prevState === 'DROP' && c.state === 'CLOSE' && c.grabbed) {
          // 命中：爪臂先微弹蓄力再夹紧、绳索被顶一下、按偏心方向扭一下
          fx.open.kick(2.2);
          fx.ropeY.kick(-70);
          fx.tilt.kick(-offDir * 0.7 * offMag);
          fx.grabTilt.kick(offDir * 1.4 * offMag);
        }
        if (fx.prevState === 'DROP' && c.state === 'RISE' && !c.grabbed) {
          fx.missT = 0;
          fx.ropeY.kick(-110);
          fx.open.kick(-1.8);
        }
        if (fx.prevState === 'CLOSE' && c.state === 'RISE' && c.grabbed) {
          fx.grabT = 0;
          const w = c.grabbed.type.weight + (c.buddy ? c.buddy.type.weight * CONFIG.honeyWeight : 0);
          // 提起：绳索按重量被拉长再绷回，爪臂受力再扣紧一分，钩与团子双摆
          fx.ropeY.kick(95 * Math.min(2.2, w));
          fx.open.kick(-1.2 * Math.min(1.6, w));
          fx.tilt.kick(offDir * Math.min(1.4, 0.5 * w));
          fx.grabTilt.kick(-offDir * Math.min(1.8, 0.85 * w));
        }
        if (fx.prevState === 'RISE' && c.state === 'SWING') {
          fx.topT = 0;
          fx.ropeY.kick(-60);
        }
      }
      if (fx.prevState === 'DROP' && c.state === 'RISE' && !c.grabbed) {
        this.spray(c.x, tipY, -2.35, -0.79, 35, 80, ['#FFFFFF', PAL.mint], 3, 'dot', -90);
      }

      if (c.state === 'DROP') {
        if (this.trail.length < 32) {
          this.trail.push({
            x: c.x, y: tipY, life: 0.22, maxLife: 0.22,
            color: (g.powerLeft > 0 || c.powered || g.feverT > 0) ? 'rgba(255,216,115,0.9)' : 'rgba(255,255,255,0.85)',
          });
        }
        if (fx.prevTipY < CONFIG.pond.y0 && tipY >= CONFIG.pond.y0) {
          this.addRipple(c.x, CONFIG.pond.y0 + 2);
          this.addRipple(c.x, CONFIG.pond.y0 + 6);
          this.spray(c.x, CONFIG.pond.y0 + 2, -2.35, -0.79, 80, 175, ['#FFFFFF', PAL.mint, PAL.mintSpark], 6, 'dot', 420);
          this.sfx.play('splash', 0, ((c.x / CONFIG.W) * 2 - 1) * 0.45);
          if (!REDUCED) fx.ropeY.kick(-35);   // 入水被水托一下
        }
      }
      if (c.state === 'RISE' && fx.prevGrabY >= CONFIG.pond.y0 && grabY < CONFIG.pond.y0) {
        this.addRipple(c.x, CONFIG.pond.y0 + 3);
        this.spray(c.x, CONFIG.pond.y0 + 2, -2.4, -0.74, 65, 140, ['#FFFFFF', PAL.mint, PAL.mintSpark], 4, 'dot', 420);
        // 出水瞬间浮力消失：绳索轻沉一下
        if (!REDUCED && c.grabbed) fx.ropeY.kick(50 * Math.min(1.8, c.grabbed.type.weight));
      }

      if (c.state === 'RISE' && c.grabbed && !REDUCED) {
        // 水中拉升：团子身边冒阻力气泡
        if (c.grabbed.y > CONFIG.pond.y0 + 8) {
          fx.bubbleAcc += raw;
          if (fx.bubbleAcc >= 0.14) {
            fx.bubbleAcc = 0;
            this.pushParticle({
              x: c.grabbed.x + rand(-c.grabbed.r * 0.7, c.grabbed.r * 0.7),
              y: c.grabbed.y + rand(-4, c.grabbed.r * 0.5),
              vx: rand(-14, 14), vy: rand(-38, -18), gravity: -30,
              life: 0.42, maxLife: 0.42, color: 'rgba(255,255,255,0.85)', shape: 'dot', size: rand(2, 3.6), spin: 0,
            });
          }
        }
        if (!c.powered && c.grabbed.type.weight >= 1.5) {
          fx.sweatAcc += raw;
          if (fx.sweatAcc >= 0.24) {
            fx.sweatAcc = 0;
            this.pushParticle({
              x: c.x + rand(-12, 12), y: c.y,
              vx: rand(-22, 22), vy: rand(-15, 25), gravity: 320,
              life: 0.36, maxLife: 0.36, color: PAL.mintDeep, shape: 'dot', size: 3.0, spin: 0,
            });
          }
        }
      }

      fx.open.update(raw, this.targetOpen(c));
      fx.tilt.update(raw, targetTilt);
      fx.grabTilt.update(raw, c.grabbed ? clamp(-fx.tilt.y * 0.45, -0.25, 0.25) : 0);
      // 挂着重物拉升时绳索有一点静态下沉
      const sag = c.state === 'RISE' && c.grabbed ? clamp((c.grabbed.type.weight - 0.8) * 1.8, 0, 3.5) : 0;
      fx.ropeY.update(raw, sag);

      fx.dropT += raw; fx.missT += raw; fx.grabT += raw; fx.topT += raw;
      fx.prevState = c.state;
      fx.prevX = c.x;
      fx.prevTipY = tipY;
      fx.prevGrabY = grabY;
      // 绳越长摆动弧线越大（封顶，避免与判定位置差太多）
      const ropeLen = Math.max(18, c.y - CONFIG.railY);
      fx.dx = REDUCED ? 0 : Math.sin(fx.tilt.y) * Math.min(16, 10 + ropeLen * 0.03);
      fx.dy = REDUCED ? 0 : clamp(fx.ropeY.y, -8, 10);
    });
  }

  /** 被抓物品（含蜂蜜粘上来的那只）的物理位移、二级摆角与爪垫挤压量 */
  private hookedPose(it: PondItem): { dx: number; dy: number; rot: number; pinch: number } {
    const none = { dx: 0, dy: 0, rot: 0, pinch: 0 };
    const i = this.game.claws.findIndex(c => c.grabbed === it || c.buddy === it);
    const fx = i >= 0 ? this.clawFx[i] : undefined;
    if (!fx || REDUCED) return none;
    const c = this.game.claws[i];
    const tilt = fx.tilt.y;
    const pocket = CONFIG.hookLen - 8 + it.r * 0.4;
    // 团子挂在爪心下方，随钩头倾角沿弧线摆（rotate 正角让下方往左摆）
    const dx = fx.dx - Math.sin(tilt) * pocket;
    const dy = fx.dy + dip(fx.topT, 4.5);
    const rot = tilt + fx.grabTilt.y;
    const isMain = c.grabbed === it;
    const closePinch = isMain && c.state === 'CLOSE' ? clamp01(1 - c.openAngle) * 0.06 : 0;
    const liftPinch = isMain && fx.grabT < 0.35 ? Math.max(0, spring(fx.grabT, 0.05)) : 0;
    return { dx, dy, rot, pinch: it.type.kind === 'rock' ? 0 : closePinch + liftPinch };
  }

  /**
   * 选关页章节标题下方的规则胶囊：Ch.2~Ch.7 显示各自章节规则，Ch.8~10 分别标示回顾/双规则/嘉年华，没解锁的章节显示「？」
   */
  private drawChapterRulePill(ch: number, y: number, locked: boolean): void {
    const { ctx } = this;
    const first = ch * CHAPTER_SIZE;
    const rule = rulesForLevel(first)[0];
    if (!rule) return;
    const text = locked ? '？'
      : ch === 7 ? '规则回顾'
      : ch === 8 ? '双规则挑战'
      : ch === 9 ? '百关巡礼'
      : ch >= 10 ? '无尽挑战'
      : RULES[rule.id].name;
    const w = textW(text, 10.5) + 26, h = 18;
    const x = CONFIG.W / 2 - w / 2, top = y + 23;
    ctx.save();
    ctx.translate(CONFIG.W / 2, y); ctx.rotate(ch % 2 ? 0.02 : -0.02); ctx.translate(-CONFIG.W / 2, -y);
    this.card(x, top, w, h, 9, locked ? PAL.track : PAL.paper, 2);
    ctx.beginPath(); ctx.arc(x + 10, top + h / 2, 4, 0, 7);
    this.fillStroke(locked ? PAL.track : RULE_COLOR[rule.id], 1.2);
    this.label(text, x + 18, top + h / 2 + 0.5, { size: 10.5, weight: 800, align: 'left', color: locked ? PAL.ink2 : PAL.ink });
    ctx.restore();
  }

  /** 局内规则标签：骑在池塘边框左上角，色点 + 规则名 + 强度小点 + 当前状态（两条规则时名字用「+」连起来，优先显示实时状态） */
  private drawRuleTag(): void {
    const { ctx, game } = this;
    const rules = game.rules;
    const name = rules.map(r => RULES[r.id].name).join(' + ');
    const urgentRule = rules.find(r => r.boss && (
      (r.id === 'belt' && game.beltFlipT < 1.2)
      || (r.id === 'vortex' && game.vortexFlipT < 1.2)
      || (r.id === 'twin' && game.claws.length > 1 && game.twinSwapT < 1.2)
    ));
    const hint = urgentRule
      ? this.ruleView.hint(urgentRule.id)
      : rules.length > 1 && game.rule('night') && game.lightT > 0
        ? this.ruleView.hint('night')
        : this.ruleView.hint(rules[0].id);
    const lv = Math.max(...rules.map(r => r.lv));
    const boss = rules.some(r => r.boss);
    const nameW = textW(name, 12);
    const dotsW = 3 * 7 + 4;
    const x = 28, y = 222, h = 22;
    const w = 24 + nameW + 6 + dotsW + textW(hint, 10.5) + 12;
    // Boss 变化快到了：标签变黄跳动
    const live = boss && (
      (!!game.rule('belt') && game.beltFlipT < 1.2)
      || (!!game.rule('vortex') && game.vortexFlipT < 1.2)
      || (game.claws.length > 1 && game.twinSwapT < 1.2)
    );
    const pop = live && !REDUCED ? 1 + 0.03 * Math.sin(game.pondT * 10) : 1;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2); ctx.scale(pop, pop); ctx.translate(-(x + w / 2), -(y + h / 2));
    this.card(x, y, w, h, 11, live ? PAL.butter : PAL.paper, 2);
    ctx.beginPath(); ctx.arc(x + 13, y + h / 2, 5.5, 0, 7); this.fillStroke(RULE_COLOR[rules[0].id], 1.4);
    // 强度小点：实心 = 当前强度；有 Boss 变化时第 3 个点换成珊瑚色
    [0, 1, 2].forEach(k => {
      ctx.beginPath(); ctx.arc(x + 24 + nameW + 6 + 3 + k * 7, y + h / 2, 2.6, 0, 7);
      ctx.fillStyle = k < lv ? (boss && k === 2 ? PAL.coral : PAL.ink2) : PAL.track; ctx.fill();
    });
    this.label(name, x + 24, y + h / 2 + 0.5, { size: 12, weight: 800, align: 'left' });
    this.label(hint, x + 24 + nameW + 6 + dotsW, y + h / 2 + 0.5, { size: 10.5, weight: 600, color: PAL.ink2, align: 'left' });
    ctx.restore();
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
    const { ctx, game } = this;
    const P = CONFIG.pond;
    // 池内光环全部裁在池框内并乘以 beltFade，防止传送带边缘光圈探出边框
    ctx.pushClip(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
    // 金色时刻：金光团子脚下一团呼吸金晕
    if (game.goldenId) {
      items.forEach(it => {
        if (it.state !== 'pond' || it.typeId !== game.goldenId) return;
        const fade = this.beltFade(it);
        if (fade <= 0) return;
        const pulse = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(game.pondT * 4 + it.phase);
        ctx.beginPath(); ctx.arc(it.x, it.y, it.r + 5 + pulse * 2, 0, 7);
        ctx.globalAlpha = (0.3 + 0.18 * pulse) * fade;
        ctx.fillStyle = PAL.gold; ctx.fill();
        ctx.globalAlpha = 1;
      });
    }
    // 池塘同款呼应圈（珊瑚红虚线：与金色时刻/闪光团子正交分化，一眼看清「差这一只就能消」）
    items.forEach(it => {
      if (it.state !== 'pond' || !pairWanted.has(it.typeId) || game.inFog(it)) return;
      const fade = this.beltFade(it);
      if (fade <= 0) return;
      const pulse = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(game.pondT * 6 + it.phase);
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.beginPath(); ctx.arc(0, 0, it.r + 4 + pulse * 2.5, 0, 7);
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 2;
      ctx.globalAlpha = (0.52 + 0.43 * pulse) * fade;
      ctx.strokeStyle = PAL.coral;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    });
    // 池内闪光团子光环（粉紫幻彩双圈，区别于金色时刻的暖金光晕）
    items.forEach(it => {
      if (!it.shiny || it.state !== 'pond' || game.inFog(it)) return;
      const fade = this.beltFade(it);
      if (fade <= 0) return;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.beginPath(); ctx.arc(it.x, it.y, it.r + 3, 0, 7);
      ctx.lineWidth = 2.4; ctx.strokeStyle = '#C989F2'; ctx.stroke();
      ctx.beginPath(); ctx.arc(it.x, it.y, it.r + 5.5, 0, 7);
      ctx.globalAlpha = (REDUCED ? 0.55 : 0.4 + 0.35 * Math.sin(game.pondT * 5 + it.phase)) * fade;
      ctx.lineWidth = 2; ctx.strokeStyle = '#FF9EC7'; ctx.stroke();
      ctx.restore();
    });
    ctx.popClip();

    // 钩上来 / 飞进槽的闪光团子与浮层移动光环（不受池框裁剪，并跟随摆锤偏移与飞行缩放）
    items.forEach(it => {
      if (it.shiny && !game.inFog(it) && (it.state === 'hooked' || it.state === 'deliver')) {
        const pose = it.state === 'hooked' ? this.hookedPose(it) : null;
        const sc = it.state === 'deliver' ? 1 + (SLOT_R / it.r - 1) * easeOutCubic(clamp01(it.dt)) : 1;
        const rx = it.x + (pose?.dx ?? 0), ry = it.y + (pose?.dy ?? 0);
        const rr = it.r * sc;
        ctx.save();
        ctx.beginPath(); ctx.arc(rx, ry, rr + 3, 0, 7);
        ctx.lineWidth = 2.4; ctx.strokeStyle = '#C989F2'; ctx.stroke();
        ctx.beginPath(); ctx.arc(rx, ry, rr + 5.5, 0, 7);
        ctx.globalAlpha = REDUCED ? 0.55 : 0.4 + 0.35 * Math.sin(game.pondT * 5 + it.phase);
        ctx.lineWidth = 2; ctx.strokeStyle = '#FF9EC7'; ctx.stroke();
        ctx.restore();
      } else if (!REDUCED && it.state === 'moving' && it.ty < P.y0 + 108) {
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.beginPath(); ctx.arc(0, 0, it.r + 5, 0, 7);
        ctx.globalAlpha = 0.45 * Math.sin(clamp01(it.dt) * Math.PI);
        ctx.strokeStyle = PAL.coral;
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
      const fade = this.beltFade(it);
      if (fade <= 0) return;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(it.x, it.y);
      ctx.sprite('fx/shadow', { scale: it.r / REF_R });
      ctx.restore();
    });
  }

  private drawItemFlashes(items: PondItem[]): void {
    const { ctx } = this;
    items.forEach(it => {
      if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash') return;
      const fx = this.fxOf(it);
      if (fx.flash <= 0) return;
      const pose = it.state === 'hooked' ? this.hookedPose(it) : null;
      const sc = it.state === 'deliver' ? 1 + (SLOT_R / it.r - 1) * easeOutCubic(clamp01(it.dt)) : 1;
      ctx.save();
      ctx.translate(it.x + (pose?.dx ?? 0), it.y + (pose?.dy ?? 0));
      ctx.beginPath(); ctx.arc(0, 0, it.r * sc * 1.05, 0, 7);
      ctx.globalAlpha = clamp01(fx.flash / 0.12) * 0.8;
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.restore();
    });
  }

  /** 传送带：水道两端流出池塘的物品按露出的多少渐隐（池外的部分不画） */
  private beltFade(it: PondItem): number {
    if (it.lane < 0 || it.state !== 'pond') return 1;
    const P = CONFIG.pond;
    const d = Math.min(it.x - P.x0, P.x1 - it.x);
    return clamp01((d + it.r * 0.1) / (it.r * 1.1));
  }

  private drawItem(it: PondItem): void {
    if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash') return;
    const fade = this.beltFade(it);
    if (fade <= 0) return;
    if (fade < 1) {
      // 只有正从水道两端进出的几只才加矩形遮罩，裁掉伸出池框的部分
      const { ctx } = this;
      const P = CONFIG.pond;
      const a = ctx.globalAlpha;
      ctx.pushClip(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
      ctx.globalAlpha = a * fade;
      this.drawItemBody(it);
      ctx.globalAlpha = a;
      ctx.popClip();
      return;
    }
    this.drawItemBody(it);
  }

  private drawItemBody(it: PondItem): void {
    const { ctx, game } = this;
    const fx = this.fxOf(it);
    // 过关收尾时池里团子原地蹦跳欢呼；狂热中也换上开心脸
    const cheer = game.clearT > 0 && it.state === 'pond' && it.isRoamer();
    const joyful = cheer || (game.feverT > 0 && it.state === 'pond');
    ctx.save();
    // 被钩着的物品跟着钩头的摆锤弧线、绳索弹性与二级摇摆一起晃，并受爪臂夹紧微挤压
    const hookPose = it.state === 'hooked' ? this.hookedPose(it) : null;
    const morphShake = it.morphId !== null && it.morphWarn && it.state === 'pond' && !REDUCED && !game.inFog(it)
      ? Math.sin(game.pondT * 46 + it.phase) * 2.2 : 0;
    ctx.translate(
      it.x + (hookPose?.dx ?? 0) + morphShake,
      it.y + (hookPose?.dy ?? 0) - (cheer && !REDUCED ? Math.abs(Math.sin(game.pondT * 9 + it.phase)) * 7 : 0),
    );
    const s = it.state === 'deliver'
      ? 1 + (SLOT_R / it.r - 1) * easeOutCubic(clamp01(it.dt))
      : 1;
    const moveScale = it.state === 'moving' ? 1 + Math.sin(clamp01(it.dt) * Math.PI) * 0.14 : 1;
    const q = spring(fx.sqT, 0.26);
    const moveTilt = it.state === 'pond' && it.isRoamer() ? Math.max(-0.18, Math.min(0.18, it.mvx * 0.004)) : 0;
    const sway = hookPose ? hookPose.rot + Math.sin(game.pondT * 5.2 + it.phase) * 0.04
      : it.rot * 0.4 + Math.sin(game.pondT * it.driftSpd + it.phase) * 0.06 + moveTilt;
    const pinch = hookPose?.pinch ?? 0;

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
      // 碰壁 Q 弹：沿墙面法线方向压扁、切向鼓起（体积守恒），弹簧衰减回原形
      const wq = REDUCED || it.state !== 'pond' ? 0 : spring(fx.wallT, fx.wallAmp);
      if (Math.abs(wq) > 0.002) {
        ctx.rotate(fx.wallAng);
        ctx.scale(1 - wq, 1 + wq);
        ctx.rotate(-fx.wallAng);
      }
      ctx.rotate(sway);
      ctx.scale(s * moveScale * (1 + q) * (1 - pinch), s * moveScale * (1 - q) * (1 + pinch));
    }
    const k = it.type.kind;
    if (k === 'doll' || k === 'wild') {
      const face = it.state === 'falling' ? 'shock'
        : (joyful || it.state === 'hooked' || it.state === 'deliver' || it.state === 'moving') ? 'happy' : 'normal';
      if (it.twinPair) {
        // 丝带双胞胎：两只并肩小团子 + 顶部珊瑚色蝴蝶结
        const subR = it.r * 0.62;
        [-1, 1].forEach(side => {
          ctx.save();
          ctx.translate(side * it.r * 0.36, it.r * 0.12);
          ctx.rotate(side * 0.08);
          this.drawDollSprite({ typeId: it.typeId, r: subR, blink: it.blink }, face, 'dolls');
          ctx.restore();
        });
        this.drawRareSparkles(it.typeId, it.r);
        this.drawTwinBow(it.r);
      } else {
        this.drawDoll(it, face, 'dolls');
      }
      if (it.morphId !== null && it.morphWarn && it.state === 'pond' && !REDUCED && !game.inFog(it)) {
        ctx.save();
        ctx.globalAlpha = 0.25 + 0.3 * Math.abs(Math.sin(game.pondT * 24));
        ctx.beginPath(); ctx.arc(0, 0, it.r * 1.02, 0, 7);
        ctx.fillStyle = PAL.warmGlow; ctx.fill();
        ctx.restore();
      }
      if (it.shiny && !game.inFog(it)) this.drawShinySparkles(it.r, it.phase);
      if (it.typeId === game.goldenId && it.state === 'pond') {   // 金光团子头顶闪烁金星 + 迷你 ×2 角标
        ctx.save();
        ctx.translate(it.r * 0.78, -it.r * 0.92);
        ctx.roundRect(-10, -7, 20, 14, 7);
        ctx.fillStyle = PAL.gold; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
        this.label('×2', 0, 0.5, { size: 9, weight: 800, color: PAL.btnInk });
        ctx.restore();
      } else if (game.level.goal.type === 'order' && it.state === 'pond' && !game.inFog(it)
        && (game.level.goal.order ?? []).some(l => l.id === it.typeId && (game.kindDone[l.id] ?? 0) < l.n)) {
        // 订单关未完成的目标款：右上角一枚清新薄荷小星徽（图集精灵）
        ctx.save();
        ctx.translate(it.r * 0.76, -it.r * 0.84);
        ctx.sprite('items/order-star');
        ctx.restore();
      }
      if (k === 'doll' && it.morphId !== null && !game.inFog(it)) this.drawMorphBadge(it);
    } else if (k === 'rock') this.drawRock(it);
    else if (k === 'puffer') this.drawBombDoll(it);
    else if (k === 'star') this.drawClockItem(it);
    else if (k === 'bubble') this.drawBubble(it);
    else if (k === 'firefly') this.ruleView.drawFirefly(it.r, it.phase);
    else if (k === 'treasure') this.drawTreasure(it);
    if (k === 'doll' && (it.honey || it.magnet) && !game.inFog(it)) this.drawTraitBadge(it);
    if (it.frozen) this.ruleView.drawItemOverlay(it);
    ctx.restore();
  }

  /** 闪光团子身上绕着转的两颗金星（原点 = 团子中心） */
  private drawShinySparkles(r: number, phase: number): void {
    const { ctx, game } = this;
    [0, Math.PI].forEach((off, k) => {
      const a = (REDUCED ? 0.8 : game.pondT * 2.2) + phase + off;
      ctx.save();
      ctx.globalAlpha = REDUCED ? 1 : 0.55 + 0.45 * Math.abs(Math.sin(game.pondT * 3.4 + k * 1.3 + phase));
      ctx.translate(Math.cos(a) * r * 1.1, Math.sin(a) * r * 0.9);
      ctx.sprite('fx/sparkle-gold', { scale: r * 0.3 / 8 });
      ctx.restore();
    });
  }

  /** 弹弹泡：IP 小幽灵贴图 + 呼吸缩放（原点 = 团子中心；happy 等表情由调用方传入） */
  private drawBubble(it: Pick<PondItem, 'r' | 'phase'>, face: string = 'normal'): void {
    const { ctx, game } = this;
    const k = REDUCED ? 1 : 1 + 0.06 * Math.sin(game.pondT * 3 + it.phase);
    ctx.sprite(`dolls/bubble-${face}`, { scale: it.r * k / REF_R });
  }

  /** 蜂蜜 / 磁铁团子头顶的小标记（原点 = 团子中心） */
  private drawTraitBadge(it: PondItem): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(-it.r * 0.78, -it.r * 0.86);
    if (it.honey) {
      // 蜂蜜：一滴琥珀色蜜
      ctx.beginPath();
      ctx.moveTo(0, -7); ctx.quadraticCurveTo(6, 1, 0, 5); ctx.quadraticCurveTo(-6, 1, 0, -7);
      ctx.fillStyle = PAL.goldDeep; ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.line; ctx.stroke();
      ctx.beginPath(); ctx.arc(-1.5, 0, 1.4, 0, 7); ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fill();
    } else {
      // 磁铁：红色 U 形
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI);
      ctx.lineWidth = 4; ctx.lineCap = 'butt'; ctx.strokeStyle = PAL.coral; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(-5, -4); ctx.moveTo(5, 0); ctx.lineTo(5, -4);
      ctx.lineWidth = 4; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 7.2, 0, Math.PI);
      ctx.moveTo(-7.2, 0); ctx.lineTo(-7.2, -4); ctx.moveTo(7.2, 0); ctx.lineTo(7.2, -4);
      ctx.moveTo(-2.8, 0); ctx.lineTo(-2.8, -4); ctx.moveTo(2.8, 0); ctx.lineTo(2.8, -4);
      ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
    }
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

  /** 丝带双胞胎顶部珊瑚色蝴蝶结（图集精灵） */
  private drawTwinBow(r: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(0, -r * 0.52);
    ctx.sprite('items/twin-bow', { scale: r / REF_R });
    ctx.restore();
  }

  /** 变脸团子头顶小星星变身徽章（图集精灵；morphWarn 时切金底，旁附次形态色点） */
  private drawMorphBadge(it: PondItem): void {
    const { ctx, game } = this;
    const warnTint = it.morphWarn && (REDUCED || Math.sin(game.pondT * 24) > 0);
    ctx.save();
    ctx.translate(0, -it.r * 0.96);
    ctx.sprite(warnTint ? 'items/morph-star-warn' : 'items/morph-star');
    if (it.morphId) {
      ctx.beginPath(); ctx.arc(7.5, 2, 3.2, 0, 7);
      this.fillStroke(DOLL_BODY[it.morphId] ?? PAL.paper, 1.1);
    }
    ctx.restore();
  }

  /** 寻宝大礼盒（图集精灵）：柔和呼吸金晕 + 精绘奶油珊瑚礼盒 + 右上微光星点 */
  private drawTreasure(it: PondItem): void {
    const { ctx, game } = this;
    const s = it.r * 0.76;
    const k = it.r / REF_R;
    const glowA = REDUCED ? 0.5 : 0.4 + 0.2 * Math.sin(game.pondT * 3.2 + it.phase);
    const glowScale = k * (REDUCED ? 0.95 : 0.92 + 0.08 * Math.sin(game.pondT * 3.2 + it.phase));
    ctx.save();
    ctx.save();
    ctx.globalAlpha = glowA;
    ctx.sprite('fx/clock-glow', { scale: glowScale });
    ctx.restore();
    ctx.sprite('items/gift-box', { scale: k });
    ctx.save();
    ctx.translate(s * 0.86, -s * 0.96);
    ctx.globalAlpha = REDUCED ? 0.8 : 0.55 + 0.45 * Math.sin(game.pondT * 4 + it.phase);
    ctx.sprite('fx/sparkle-gold', { scale: it.r * 0.28 / 8 });
    ctx.restore();
    ctx.restore();
  }

  private drawClockItem(it: PondItem): void {
    const { ctx, game } = this;
    const k = it.r / REF_R;
    ctx.sprite('fx/clock-glow', { scale: k * (1.7 + 0.15 * Math.sin(game.pondT * 3)) / 1.7 });
    ctx.save();
    ctx.rotate(REDUCED ? 0 : Math.sin(game.pondT * 9) * 0.08);
    if (game.isHookLimited) {
      // 限钩关：「+2 钩」金钩牌精灵
      ctx.sprite('items/hook-card', { scale: k });
      this.label(`+${CONFIG.starHooks}钩`, 0, 4.5, { size: 9.5, weight: 800, color: PAL.btnInk });
    } else {
      ctx.sprite('items/clock', { scale: k });
    }
    ctx.restore();
  }

  /** 红色炸弹团子：心跳膨胀 + 导火索火星 + 钩子逼近警戒动画 */
  private drawBombDoll(it: Pick<PondItem, 'r' | 'phase' | 'x' | 'y' | 'blink'>): void {
    const { ctx, game } = this;
    // 双钩模式下左右任一钩子靠近都触发警戒惊恐
    const alert = game.scene === 'play' && game.claws.some(claw => {
      if (claw.state !== 'DROP') return false;
      const tipY = claw.y + CONFIG.hookLen;
      const inDropPath = Math.abs(claw.x - it.x) < it.r + 18 && tipY < it.y + it.r;
      return inDropPath || Math.hypot(claw.x - it.x, tipY - it.y) < 95;
    });
    const t = game.pondT;
    const freq = alert ? 12 : 5.2;
    const rawPulse = 0.5 + 0.5 * Math.sin(t * freq + it.phase);
    // 柔和心跳曲线，警戒时振幅更大
    const beat = REDUCED ? (alert ? 0.55 : 0.25) : Math.pow(rawPulse, 2.2);
    const scaleBoost = 1 + (alert ? 0.14 : 0.075) * beat;
    const r = it.r * (REDUCED ? 1 : scaleBoost);
    const jitterX = !REDUCED && (alert || beat > 0.8) ? Math.sin(t * 48 + it.phase) * (alert ? 1.5 : 0.55) : 0;

    ctx.save();
    ctx.translate(jitterX, 0);

    // 1) 外圈脉动红色警示光环（临撞时叠加淡红虚线警示圈；降动效下保留静态警示圈）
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

    // 3) 团子本体：IP 小魔鬼贴图（警戒惊讶 / 平时偶尔眨眼），心跳峰值叠加淡红热光
    const blinking = !alert && it.blink % 3.2 < 0.12;
    ctx.sprite(`dolls/puffer-${alert ? 'shock' : blinking ? 'blink' : 'normal'}`, { scale: r / REF_R });
    if (!REDUCED && beat > 0.35) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.94, 0, 7);
      ctx.globalAlpha = (beat - 0.35) * (alert ? 0.22 : 0.12);
      ctx.fillStyle = '#FF8FA3';
      ctx.fill();
      ctx.restore();
    }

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

    // 3) 矢量星标（凑对珊瑚金星 + 闪光幻彩小星）与数量角标文字
    game.tray.forEach((it, i) => {
      if (!it) return;
      const cx = slotX(i), cy = CONFIG.trayY;
      if (it.typeId !== 'wild' && counts[it.typeId] === 2) {
        const starY = cy - 16 + (REDUCED ? 0 : Math.sin(game.pondT * 7 + i) * 1.8);
        this.starPath(cx + 13, starY, 4.5, 0.5);
        ctx.fillStyle = PAL.coral; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
      }
      if (it.shiny) {
        this.starPath(cx - 13, cy - 14, 4, 0.45);
        ctx.fillStyle = '#D896FF'; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
      }
    });
    this.label(`${filled} / ${CONFIG.traySlots}`, CONFIG.W - 24 - tagW / 2, top - 4,
      { size: 12, weight: 800, color: danger ? '#FFFFFF' : PAL.ink });
  }

  /** 「挪一挪」暂存区：有团子时在池塘底部正中浮出一张小托盘，点团子放回槽里；能立刻凑三的团子带金色脉冲提示 */
  private drawStash(): void {
    const { ctx, game } = this;
    if (!game.stash.some(Boolean) || (game.scene !== 'play' && game.scene !== 'fail')) return;
    const n = CONFIG.stashSlots;
    const x0 = stashX(0) - 28, w = stashX(n - 1) - stashX(0) + 56;
    const top = CONFIG.stashY - 29;
    const trayCounts = game.tray.reduce<Record<string, number>>((m, it) => {
      if (it) m[it.typeId] = (m[it.typeId] ?? 0) + 1;
      return m;
    }, {});
    const hasPair = Object.keys(trayCounts).some(k => k !== 'wild' && trayCounts[k] >= 2);
    const canMatchNow = (it: PondItem | null) => !!it && (
      (it.typeId !== 'wild' && (trayCounts[it.typeId] ?? 0) >= 2)
      || (it.typeId === 'wild' && (hasPair || (trayCounts.wild ?? 0) >= 2))
    );
    // 1) 矢量层：托盘底卡 + 格子
    this.card(x0, top, w, 58, 16, PAL.mint, 3);
    game.stash.forEach((it, i) => {
      const r = STASH_SLOT(i);
      const hot = canMatchNow(it);
      ctx.roundRect(r.x, r.y, r.w, r.h, 11);
      ctx.fillStyle = hot ? PAL.butter : PAL.paper; ctx.fill();
      ctx.lineWidth = it ? 2 : 1.4; ctx.strokeStyle = hot ? PAL.coral : it ? PAL.line : 'rgba(107,74,58,0.45)';
      if (!it) ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    });
    this.card(CONFIG.W / 2 - 30, top - 12, 60, 18, 9, PAL.paper, 2);
    // 2) 精灵层：暂存的团子（轻轻上下浮动，提示可以点）
    game.stash.forEach((it, i) => {
      if (!it) return;
      const bob = REDUCED ? 0 : Math.sin(game.pondT * 4 + i * 1.3) * 1.5;
      ctx.save();
      ctx.translate(stashX(i), CONFIG.stashY + 3 + bob);
      ctx.scale(SLOT_R / it.r, SLOT_R / it.r);
      this.drawDoll(it, canMatchNow(it) ? 'happy' : 'normal', 'dolls-tray');
      ctx.restore();
    });
    // 能立刻凑三消除的暂存团子右上角加一颗跳动金星
    game.stash.forEach((it, i) => {
      if (!canMatchNow(it)) return;
      const starY = CONFIG.stashY - 15 + (REDUCED ? 0 : Math.sin(game.pondT * 7 + i) * 1.8);
      this.starPath(stashX(i) + 13, starY, 4.5, 0.5);
      ctx.fillStyle = PAL.gold; ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
    });
    // 3) 文字层
    this.label('点我放回', CONFIG.W / 2, top - 2.5, { size: 10, weight: 800, color: PAL.ink2 });
  }

  /** 局内五件套道具栏（强力抓 / 洗牌 / 挪一挪 / 魔法棒 / 清障锤） */
  private drawPropBar(): void {
    const { ctx, game } = this;
    const inv = game.props;
    const filled = game.tray.filter(Boolean).length;
    const danger = filled >= 5 && game.scene === 'play';
    const selectedId = this.propPopup?.id;
    const items = PROP_IDS.map((id, i) => {
      const b = PROP_BTN(i);
      const cnt = inv[id] ?? 0;
      const activePower = id === 'power' && game.powerLeft > 0;
      const disabled = !activePower && (cnt > 0 || game.crisisT > 0) && !game.propReady(id);
      return { id, i, b, cnt, activePower, disabled, selected: selectedId === id, sc: this.btnScale(`prop_${id}`) };
    });

    // 1) 纯矢量层：脉冲引导环 + 按钮底卡 + 图标 + 右上角角标圆底
    items.forEach(({ id, i, b, cnt, activePower, disabled, selected, sc }) => {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      // 脉冲环两种情况：槽快满时提示救场道具；道具引导时提示本关介绍的道具
      const teaching = game.teachT > 0 && game.teachProp === id && game.scene === 'play';
      const rescueHint = danger && !disabled && cnt > 0 && (id === 'wand' || id === 'shuffle' || id === 'undo');
      // 减弱动效模式下：救场提示不画，引导环画成静止的
      if (teaching || (rescueHint && !REDUCED)) {
        const p = REDUCED ? 1 : 0.5 + 0.5 * Math.sin(game.pondT * 7 + i);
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
      this.card(b.x, b.y, b.w, b.h, 12, activePower ? PAL.butter : PAL.paper, 2);
      if (selected || activePower) {
        ctx.roundRect(b.x, b.y, b.w, b.h, 12);
        ctx.lineWidth = selected ? 2.4 : 2; ctx.strokeStyle = selected ? PAL.coral : PAL.goldDeep; ctx.stroke();
      }
      this.iconProp(id, b.x + 14, b.y + b.h / 2, 7, PAL.ink);
      ctx.restore();

      const bx = b.x + b.w - 4, by = b.y + 3;
      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(sc, sc);
      ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, 7);
      ctx.fillStyle = cnt > 0 ? PAL.coral : PAL.butter; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.line; ctx.stroke();
      if (cnt <= 0) {
        ctx.beginPath();
        ctx.moveTo(-3.3, 0); ctx.lineTo(3.3, 0);
        ctx.moveTo(0, -3.3); ctx.lineTo(0, 3.3);
        ctx.lineCap = 'round'; ctx.lineWidth = 1.8; ctx.strokeStyle = PAL.ink; ctx.stroke();
      }
      ctx.restore();
    });

    // 2) 纯文字层：道具名称（强力抓生效时显式标出剩余次数）与角标数字连续绘制
    items.forEach(({ id, b, cnt, activePower, disabled, sc }) => {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      ctx.translate(-cx, -cy);
      if (disabled) ctx.globalAlpha = 0.5;
      this.label(activePower ? `生效×${game.powerLeft}` : PROPS[id].name, b.x + 41, b.y + b.h / 2 + 1, { size: 10.5, weight: 800, color: activePower ? PAL.scoreInk : PAL.ink });
      ctx.restore();

      if (cnt > 0) {
        const bx = b.x + b.w - 4, by = b.y + 3;
        ctx.save();
        ctx.translate(bx, by);
        ctx.scale(sc, sc);
        this.label(String(cnt), 0, 1, { size: 10, weight: 800, color: PAL.btnInk });
        ctx.restore();
      }
    });

  }

  private readonly drawPropPopupGeometry = (): void => {
    const { id, empty } = this.pendingProp!;
    const { ctx } = this;
    const { panel: { x, y, w, h }, cancel, confirm } = PROP_POPUP;
    const { screenTop, screenBottom } = this.mapLayout;
    const cx = CONFIG.W / 2;
    this.drawRoundBtn(PAUSE_BTN, 'pause');
    ctx.fillStyle = 'rgba(74,46,36,0.27)';
    const radius = 23;
    const centerTop = y + radius, centerBottom = y + h - radius;
    ctx.fillRect(0, screenTop, CONFIG.W, centerTop - screenTop);
    ctx.fillRect(0, centerTop, x + 1, centerBottom - centerTop);
    ctx.fillRect(x + w - 1, centerTop, CONFIG.W - x - w + 1, centerBottom - centerTop);
    ctx.fillRect(0, centerBottom, CONFIG.W, 597 - centerBottom);
    if (screenBottom > 661) ctx.fillRect(0, 661, CONFIG.W, screenBottom - 661);
    this.card(x, y, w, h, radius, PAL.paper, 6);
    this.washiTape(cx, y + 1, 88, 18, -0.04, empty ? PAL.mintDeep : PAL.butter);
    this.card(297, 362, 28, 28, 14, PAL.cream, 2);
    ctx.beginPath();
    ctx.moveTo(307, 372); ctx.lineTo(315, 380);
    ctx.moveTo(315, 372); ctx.lineTo(307, 380);
    ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.line; ctx.stroke();
    this.card(cx - 26, y + 24, 52, 52, 17, PAL.warmGlow, 3);
    this.iconProp(id, cx, y + 50, 21, PAL.ink);
    this.propPopupSparkle(cx - 46, y + 48, 3, PAL.gold);
    this.propPopupSparkle(cx + 45, y + 62, 2.5, PAL.coral);
    ctx.roundRect(cx - 45, y + 136, 90, 22, 11);
    ctx.fillStyle = empty ? PAL.track : PAL.mint; ctx.fill();
    this.card(cancel.x, cancel.y, cancel.w, cancel.h, cancel.h / 2);
    this.card(confirm.x, confirm.y, confirm.w, confirm.h, confirm.h / 2, PAL.coral);
    ctx.roundRect(confirm.x + 12, confirm.y + 6, confirm.w - 24, 12, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fill();
    if (empty) this.iconTv(confirm.x + 23, confirm.y + confirm.h / 2, 9, PAL.btnInk);
  };

  private propPopupSparkle(x: number, y: number, r: number, color: string): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r); ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r); ctx.closePath();
    ctx.fillStyle = color; ctx.fill();
  }

  private drawPropPopup(popup: Readonly<PropPopup>): void {
    const { ctx } = this;
    ctx.drawStaticGraphics(popup.geometryKey, this.drawPropPopupGeometry);
    ctx.drawTextBatch(popup.text);
  }

  releaseTextBatch(): void { this.ctx.releaseTextBatch(); }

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
    this.chargeOrbs.forEach(o => {
      if (o.delay > 0) return;
      const cl = this.game.claws[o.clawIdx] ?? this.game.claw;
      const tx = cl.x, ty = cl.y + 8;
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
    // 小号印章（单次消除）整体缩到 0.78；有英文小字时卡片加高，中文上移、英文贴在下沿
    if (p.small) ctx.scale(0.78, 0.78);
    const h = p.en ? 50 : 40;
    this.card(-78, -h / 2, 156, h, 20, p.bg, 3);
    const starY = p.en ? -5 : 0;
    this.starPath(-56, starY, 7, 0.48);
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.line; ctx.stroke();
    this.starPath(56, starY, 7, 0.48);
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.stroke();
    this.label(p.text, 0, p.en ? -5 : 1, { size: 17, weight: 800, color: PAL.btnInk });
    if (p.en) {
      // 珊瑚 / 莓果深底上英文副标改用深墨色（同主标题），避免低对比度发灰
      const enColor = p.bg === PAL.coral || p.bg === PAL.berry ? PAL.btnInk : PAL.ink2;
      this.label(p.en, 0, 14, { size: 10, weight: 800, color: enColor });
    }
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
    const { goal } = lv;
    const order = goal.type === 'order' ? goal.order ?? [] : [];
    const cur = goal.type === 'score' ? Math.round(this.displayScore) : game.goalProgress().cur;
    const barBounce = 1 + spring(this.barPulseT, 0.14);
    const sb = 1 + spring(this.scoreBumpT, 0.16);
    const cb = REDUCED ? 1 : 1 + spring(this.comboPopT, 0.22);
    // 过关收尾：剩余时间或剩余钩数逐格折算成分数（仅显示层，结算数值由核心在收尾结束时写入）
    const clearK = game.clearT > 0 ? easeOutCubic(clamp01((1 - game.clearT / CONFIG.clearTime - 0.12) / 0.76)) : 0;
    const hookLimited = game.isHookLimited;
    const hooksMax = Math.max(1, game.hooksMax || lv.hookLimit || 1);
    const bonusScore = hookLimited ? Math.max(0, game.hooksLeft) * CONFIG.hookBonusScore : Math.floor(game.timeLeft) * 10;
    const shownScore = Math.round(this.displayScore + bonusScore * clearK);
    const shownTime = game.timeLeft * (1 - clearK);
    const shownHooks = Math.max(0, game.hooksLeft) * (1 - clearK);
    const tr = hookLimited ? clamp01(shownHooks / hooksMax) : clamp01(shownTime / lv.time);
    const urgent = game.clearT <= 0 && (hookLimited ? game.hooksLeft <= 3 : game.timeLeft <= 10);
    const tc = urgent ? PAL.danger : PAL.timeInk;
    const pulse = urgent && !REDUCED ? 1 + 0.08 * Math.max(0, Math.sin(game.pondT * 12)) : 1;
    // 连击胶囊：下沿是时间窗倒计时条；狂热时变金色，倒计时条换成狂热剩余时间
    const fever = game.feverT > 0;
    const comboOn = game.combo >= 1 && game.clearT <= 0;
    const comboK = fever ? clamp01(game.feverT / CONFIG.feverTime) : clamp01(game.comboT / CONFIG.comboWindow);

    // 1) 纯矢量层：底卡 + 关卡圆章 + 进度条 + 连击胶囊 + 倒计时圆盘
    this.card(12, 12, CONFIG.W - 24, 80, 18);
    ctx.beginPath(); ctx.arc(46, 52, 23, 0, 7); this.fillStroke(PAL.coral);

    if (goal.type === 'order') this.drawOrderChips(order, barBounce);
    else this.drawGoalBar(goal, cur, barBounce);

    if (comboOn) {
      ctx.save();
      ctx.translate(224, 72);
      ctx.scale(cb, cb);
      ctx.roundRect(-30, -9, 60, 18, 9);
      ctx.fillStyle = fever ? PAL.gold : PAL.butter; ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.line; ctx.stroke();
      ctx.restore();
      ctx.roundRect(197, 84, 54, 3.5, 1.75); ctx.fillStyle = PAL.track; ctx.fill();
      if (comboK > 0) {
        ctx.roundRect(197, 84, Math.max(3.5, 54 * comboK), 3.5, 1.75);
        ctx.fillStyle = fever ? PAL.goldDeep : comboK < 0.3 ? PAL.danger : PAL.coral; ctx.fill();
      }
    }

    ctx.save();
    ctx.translate(TIMER_X, 52); ctx.scale(pulse, pulse);
    ctx.beginPath(); ctx.arc(0, 0, 25, 0, 7); ctx.fillStyle = PAL.paper; ctx.fill();
    ctx.lineWidth = 5; ctx.strokeStyle = PAL.track; ctx.stroke();
    if (tr > 0) {
      ctx.beginPath(); ctx.arc(0, 0, 25, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * tr);
      ctx.lineCap = 'round'; ctx.strokeStyle = urgent ? PAL.danger : PAL.mintDeep; ctx.stroke();
    }
    ctx.restore();

    // 2) 精灵层：订单小票上的团子头像（完成的换开心脸）
    order.forEach((l, i) => {
      ctx.save();
      ctx.translate(ORDER_CHIP_X(i) + 13, 50);
      ctx.sprite(`dolls-tray/${l.id}-${(game.kindDone[l.id] ?? 0) >= l.n ? 'happy' : 'normal'}`, { scale: 9 / REF_R });
      ctx.restore();
    });
    const goalNames: Record<LevelGoal['type'], string> = {
      groups: '目标  凑齐三只消除', score: '目标  拿到分数',
      order: '订单  消除指定的团子', combo: `目标  连着消除 ${goal.n} 次`,
      rescue: '目标  打捞大礼盒',
    };
    const progressText = `${Math.min(cur, goal.n)} / ${goal.n}`;
    if (goal.type === 'rescue') {
      // 寻宝目标行右侧绘制迷你手账礼盒小图标（紧贴进度计数左侧，与两侧文字保持 >= 6px 间距）
      const iconX = Math.max(82 + textW(goalNames.rescue, 12) + 12, 262 - textW(progressText, 12) - 13);
      ctx.save();
      ctx.translate(iconX, 30);
      ctx.roundRect(-5, -4, 10, 8, 2);
      this.fillStroke(PAL.butter, 1.3);
      ctx.fillStyle = PAL.coral;
      ctx.fillRect(-1.5, -4, 3, 8);
      ctx.fillRect(-5, -1, 10, 2.5);
      ctx.restore();
    }

    // 3) 纯文字层：连续绘制 HUD 所有 Label
    const lvNum = game.levelIdx + 1;
    const lvSize = game.daily ? 13 : lvNum >= 1000 ? 13 : lvNum >= 100 ? 16 : 20;
    this.label(game.daily ? '每日' : '第', 46, 39, { size: 9, weight: 700, color: PAL.btnInk });
    this.label(game.daily ? '挑战' : String(lvNum), 46, 55, { size: lvSize, weight: 800, color: PAL.btnInk });
    this.label(goalNames[goal.type], 82, 31, { size: 12, weight: 600, color: PAL.ink2, align: 'left' });
    this.label(progressText, 262, 31, { size: 12, weight: 800, color: PAL.ink, align: 'right' });
    order.forEach((l, i) => {
      const done = (game.kindDone[l.id] ?? 0) >= l.n;
      this.label(done ? '✓' : `${Math.min(game.kindDone[l.id] ?? 0, l.n)}/${l.n}`, ORDER_CHIP_X(i) + (done ? 36 : 25), 50.5,
        { size: done ? 13 : 12, weight: 800, color: done ? PAL.timeInk : PAL.ink, align: done ? 'center' : 'left' });
    });

    ctx.save();
    ctx.translate(82, 74); ctx.scale(sb, sb);
    this.label(`分数 ${shownScore}`, 0, 0, { size: 12, weight: 700, color: PAL.ink2, align: 'left' });
    ctx.restore();
    if (comboOn) {
      const comboText = fever ? `狂热 x${game.combo}` : game.combo > 1 ? `连击 x${game.combo}` : '再消 x2';
      ctx.save();
      ctx.translate(224, 72); ctx.scale(cb, cb);
      this.label(comboText, 0, 0.5, { size: 11, weight: 800, color: fever ? PAL.btnInk : PAL.scoreInk });
      ctx.restore();
    }

    ctx.save();
    ctx.translate(TIMER_X, 52); ctx.scale(pulse, pulse);
    this.label(hookLimited ? String(Math.round(shownHooks)) : String(Math.ceil(shownTime)), 0, -1, { size: 18, weight: 800, color: tc });
    this.label(hookLimited ? '钩' : '秒', 0, 14, { size: 9, weight: 700, color: PAL.ink2 });
    ctx.restore();
    // 压哨「最后一钩！」明确加时提示胶囊
    if (game.overtime) {
      const op = REDUCED ? 1 : 0.75 + 0.25 * Math.sin(game.pondT * 10);
      ctx.save();
      ctx.globalAlpha *= op;
      this.card(TIMER_X - 30, 81, 60, 17, 8.5, PAL.coral, 2);
      this.label('最后一钩！', TIMER_X, 89.5, { size: 9.5, weight: 800, color: PAL.btnInk });
      ctx.restore();
    }
  }

  /** 目标进度条（组数关与连击关带刻度） */
  private drawGoalBar(goal: LevelGoal, cur: number, bounce: number): void {
    const { ctx } = this;
    const ratio = clamp01(cur / goal.n);
    ctx.save();
    ctx.translate(172, 50);
    ctx.scale(1, bounce);
    ctx.translate(-172, -50);
    ctx.roundRect(82, 43, 180, 14, 7); ctx.fillStyle = PAL.track; ctx.fill();
    if (ratio > 0) {
      const fillW = Math.max(14, 180 * ratio);
      ctx.roundRect(82, 43, fillW, 14, 7); ctx.fillStyle = PAL.mintDeep; ctx.fill();
      if (this.barShine > 0) {
        ctx.save();
        ctx.globalAlpha *= this.barShine * 0.55;
        ctx.roundRect(82, 43, fillW, 14, 7);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.restore();
      }
      if (!REDUCED && this.barSweepT < 0.35 && fillW > 22) {
        const k = easeOutCubic(this.barSweepT / 0.35);
        const sw = Math.min(24, fillW * 0.4);
        const sx = 82 + 4 + Math.max(0, fillW - sw - 8) * k;
        ctx.save();
        ctx.globalAlpha *= Math.sin(k * Math.PI) * 0.65;
        ctx.roundRect(sx, 45, sw, 10, 5);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.roundRect(82, 43, 180, 14, 7); ctx.lineWidth = LW; ctx.strokeStyle = PAL.line; ctx.stroke();
    if (goal.type === 'groups' || goal.type === 'combo' || goal.type === 'rescue') {
      ctx.strokeStyle = 'rgba(107,74,58,0.35)'; ctx.lineWidth = 1.2;
      Array.from({ length: goal.n - 1 }, (_, k) => 82 + 180 * (k + 1) / goal.n).forEach(x => {
        ctx.beginPath(); ctx.moveTo(x, 46); ctx.lineTo(x, 54); ctx.stroke();
      });
    }
    ctx.restore();
  }

  /** 订单关的目标区：每行订单一张小票（团子头像与数字由 drawHUD 在精灵层 / 文字层补上） */
  private drawOrderChips(order: OrderLine[], bounce: number): void {
    const { ctx, game } = this;
    order.forEach((l, i) => {
      const done = (game.kindDone[l.id] ?? 0) >= l.n;
      const cx = ORDER_CHIP_X(i) + 28;
      ctx.save();
      ctx.translate(cx, 50); ctx.scale(1, bounce); ctx.translate(-cx, -50);
      ctx.roundRect(cx - 28, 39, 56, 22, 11);
      ctx.fillStyle = done ? PAL.mint : PAL.paper; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = done ? PAL.timeInk : PAL.line; ctx.stroke();
      ctx.restore();
    });
  }

  /** 词条标签上的状态提示 */
  private modHint(mod: ModId): string {
    const g = this.game;
    if (mod === 'tide') {
      if (g.tideUp) return '涨潮中，团子都浮上来了';
      const left = CONFIG.tidePeriod - CONFIG.tideUpTime - (g.modT % CONFIG.tidePeriod);
      return `${Math.ceil(left)} 秒后涨潮`;
    }
    if (mod === 'current') return g.currentV > 6 ? '水流向右' : g.currentV < -6 ? '水流向左' : '水流转向中';
    if (mod === 'school') return '同款凑在一起游';
    if (mod === 'golden') return g.isHookLimited ? `双倍分 +${CONFIG.goldenHooks} 钩` : `双倍分 +${CONFIG.goldenTime} 秒`;
    return '深水区看不清';
  }

  /** 词条标签：像槽位的计数小签一样骑在池塘边框左上角，色点 + 名称 + 当前状态（金色时刻带上金光团子的头像） */
  private drawModTag(mod: ModId): void {
    const { ctx, game } = this;
    const name = MODS[mod].name;
    const hint = this.modHint(mod);
    const goldId = mod === 'golden' ? game.goldenId : null;
    const nameW = textW(name, 12);
    const iconW = goldId ? 20 : 0;
    const x = 28, y = 222, h = 22;
    const w = 24 + nameW + 8 + iconW + textW(hint, 10.5) + 12;
    const live = game.tideUp;
    const pop = live && !REDUCED ? 1 + 0.03 * Math.sin(game.pondT * 10) : 1;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2); ctx.scale(pop, pop); ctx.translate(-(x + w / 2), -(y + h / 2));
    this.card(x, y, w, h, 11, live ? PAL.butter : PAL.paper, 2);
    ctx.beginPath(); ctx.arc(x + 13, y + h / 2, 5.5, 0, 7); this.fillStroke(MOD_COLOR[mod], 1.4);
    if (goldId) {
      ctx.save();
      ctx.translate(x + 24 + nameW + 8 + 8, y + h / 2);
      ctx.sprite(`dolls-tray/${goldId}-normal`, { scale: 8 / REF_R });
      ctx.restore();
    }
    this.label(name, x + 24, y + h / 2 + 0.5, { size: 12, weight: 800, align: 'left' });
    this.label(hint, x + 24 + nameW + 8 + iconW, y + h / 2 + 0.5, { size: 10.5, weight: 600, color: PAL.ink2, align: 'left' });
    ctx.restore();
  }

  /** 迷雾：深水区盖一层奶白雾，雾面缓慢起伏。用互不重叠的竖条拼成，透明度才均匀 */
  private drawFog(fogY: number): void {
    const { ctx, game } = this;
    const P = CONFIG.pond, w = P.x1 - P.x0;
    const t = REDUCED ? 0 : game.pondT;
    const top = (x: number) => fogY + Math.sin(x * 0.045 + t * 0.8) * 5 + Math.sin(x * 0.11 - t * 1.3) * 2.5;
    // 池塘底角是圆角（半径约 14），雾的底边跟着收一下
    const bottom = (x: number) => {
      const d = Math.min(x - P.x0 - 2, P.x1 - 2 - x);
      return P.y1 - 2 - (d < 14 ? 14 - Math.sqrt(Math.max(0, 196 - (14 - d) ** 2)) : 0);
    };
    const step = 12;
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = FOG_COLOR;
    ctx.beginPath();
    Array.from({ length: Math.ceil((w - 4) / step) }, (_, i) => P.x0 + 2 + i * step).forEach(x0 => {
      const x1 = Math.min(P.x1 - 2, x0 + step);
      ctx.moveTo(x0, top(x0)); ctx.lineTo(x1, top(x1)); ctx.lineTo(x1, bottom(x1)); ctx.lineTo(x0, bottom(x0));
      ctx.closePath();
    });
    ctx.fill();
    // 雾里漂着几团更亮的雾气
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = '#FFFFFF';
    [0, 1, 2, 3].forEach(i => {
      const x = P.x0 + 36 + ((i * 97 + t * (7 + i * 3)) % (w - 72));
      ctx.beginPath(); ctx.ellipse(x, fogY + 20 + i * 20, 30 - i * 3, 6, 0, 0, 7);
      ctx.fill();
    });
    ctx.restore();
  }

  private drawSlipBanner(): void {
    const { ctx, game } = this;
    ctx.save();
    ctx.globalAlpha = clamp01(game.slipBanner * 2);
    this.card(40, 166, CONFIG.W - 80, 58, 16);
    this.washiTape(CONFIG.W / 2, 166, 70, 14, 0.04, PAL.butter);
    this.label('哎呀，火龙果滑走了', CONFIG.W / 2, 189, { size: 15, weight: 800 });
    this.label('看广告可稳住钩子，不再滑脱', CONFIG.W / 2, 209, { size: 11, weight: 600, color: PAL.ink2 });
    ctx.restore();
  }

  /** 开局说明弹框里的一行说明：左边小图标 + 粗体标题 + 一句解释 */
  private introRows(): IntroRow[] {
    const { game } = this;
    const lv = game.level;
    const first = game.levelIdx === 0;
    const mod = game.mod;
    const teach = game.teachProp;
    // 新章节第一关：列出本章新登场且本局出现的团子
    const fresh = !game.daily && game.levelIdx > 0 && game.levelIdx % CHAPTER_SIZE === 0
      ? newDollsOf(game.levelIdx).filter(id => (lv.dolls[id] ?? 0) > 0) : [];
    const tip: IntroRow | null = first ? { icon: { kind: 'dot', color: PAL.coral }, head: '怎么玩', text: '看准时机点击屏幕放钩，7 格放满就输' }
      : game.daily ? { icon: { kind: 'dot', color: PAL.coral }, head: '每日挑战', text: '今天大家打的都是这一局' }
      : lv.tip ? { icon: { kind: 'dot', color: PAL.coral }, head: '小提示', text: lv.tip }
      : null;
    const modDesc = mod === 'golden' && game.isHookLimited
      ? `金光团子双倍分，消除还加 ${CONFIG.goldenHooks} 钩`
      : mod ? MODS[mod].desc : '';
    const rows: (IntroRow | null)[] = [
      game.dualRuleIntro ? { icon: { kind: 'dot', color: PAL.gold }, head: '双规则 · 首次联动', text: '等闪光照出目标，再擦边推开挡路的团子' } : null,
      tip,
      mod ? { icon: { kind: 'dot', color: MOD_COLOR[mod] }, head: `本局词条「${MODS[mod].name}」`, text: modDesc } : null,
      // 章节规则：第一次见到写成「新规则」+ 怎么用；之后写本章规则 + 玩法（Boss 关写 Boss 变化）
      ...game.rules.map((r): IntroRow => ({
        icon: { kind: 'rule', id: r.id },
        head: game.ruleFirst ? `新规则「${RULES[r.id].name}」` : `本章规则「${RULES[r.id].name}」`,
        text: game.ruleFirst ? `${RULES[r.id].desc}` : r.boss ? `Boss：${RULES[r.id].bossDesc}` : RULES[r.id].desc,
      })),
      fresh.length ? { icon: { kind: 'doll', id: fresh[0] }, head: '新朋友', text: this.freshText(fresh) } : null,
      teach ? { icon: { kind: 'prop', id: teach }, head: `新道具「${PROPS[teach].name}」`, text: PROPS[teach].desc } : null,
      game.introNote ? { icon: { kind: 'dot', color: PAL.gold }, head: '开局礼物', text: game.introNote } : null,
    ];
    return rows.filter((r): r is IntroRow => r !== null);
  }

  /** 新朋友一行的文字：名字放得下就全列出来，放不下只列前几个再说一共几款 */
  private freshText(fresh: DollId[]): string {
    const maxW = CONFIG.W - 88 - 52;   // 弹框内文字可用宽度（左边让出图标）
    const names = fresh.map(id => ITEMS[id].name);
    const all = `${names.join('、')}登场啦`;
    if (textW(all, 11) <= maxW) return all;
    const short = (n: number) => `${names.slice(0, n).join('、')}等 ${fresh.length} 款登场啦`;
    // 名字越列越长，宽度单调递增：数一数放得下的前缀有几个
    const fit = names.filter((_, k) => textW(short(k + 1), 11) <= maxW).length;
    return short(Math.max(1, fit));
  }

  /** 开局说明弹框的排版：卡片上沿、高度与「开始」按钮（点击判定也用这里算出的按钮） */
  introLayout(): { top: number; h: number; btn: Button; rows: IntroRow[] } {
    const rows = this.introRows();
    const h = 112 + rows.length * INTRO_ROW_H + 92;
    const top = Math.round(CONFIG.H * 0.47 - h / 2);
    const btn: Button = { x: CONFIG.W / 2 - 90, y: top + h - 82, w: 180, h: 50, label: '开始' };
    return { top, h, btn, rows };
  }

  /** 开局说明弹框：关卡目标 + 本局要注意的事，点「开始」后才计时 */
  private drawIntroPanel(): void {
    const { ctx, game } = this;
    const lv = game.level;
    const { top, h, btn, rows } = this.introLayout();
    const goalHints: Record<LevelGoal['type'], string> = {
      groups: `目标：消除 ${lv.goal.n} 组`,
      score: `目标：拿到 ${lv.goal.n} 分`,
      order: `目标：消除订单上的团子，共 ${lv.goal.n} 组`,
      combo: `目标：${CONFIG.comboWindow} 秒内连着消除 ${lv.goal.n} 次`,
      rescue: `目标：钩上 ${lv.goal.n} 个大礼盒`,
    };
    const rowY = (i: number) => top + 112 + i * INTRO_ROW_H + INTRO_ROW_H / 2;
    ctx.save();
    this.panelIn(top + h / 2, this.introT);
    this.card(36, top, CONFIG.W - 72, h, 24);
    this.washiTape(CONFIG.W / 2, top + 2, 110, 24, -0.03, PAL.butter);
    // 1) 矢量层：限时/限钩小签 + 每行的图标底
    const timeText = game.isHookLimited ? `限钩 ${game.hooksMax} 钩` : `限时 ${Math.ceil(game.timeLeft)} 秒`;
    const tw = textW(timeText, 11) + 20;
    this.card(CONFIG.W / 2 - tw / 2, top + 82, tw, 20, 10, PAL.mint, 2);
    rows.forEach((r, i) => {
      const cy = rowY(i);
      ctx.beginPath(); ctx.arc(66, cy, 13, 0, 7); this.fillStroke(PAL.cream, 1.6);
      if (r.icon.kind === 'dot') { ctx.beginPath(); ctx.arc(66, cy, 6, 0, 7); this.fillStroke(r.icon.color, 1.4); }
      if (r.icon.kind === 'prop') this.iconProp(r.icon.id, 66, cy, 6.5, PAL.ink);
      if (r.icon.kind === 'rule') this.ruleView.drawCardIcon(r.icon.id, 66, cy, game.pondT);
    });
    // 2) 精灵层：新朋友头像
    rows.forEach((r, i) => {
      if (r.icon.kind !== 'doll') return;
      ctx.save();
      ctx.translate(66, rowY(i) + 1);
      ctx.sprite(`dolls-tray/${r.icon.id}-happy`, { scale: 10 / REF_R });
      ctx.restore();
    });
    // 3) 文字层
    this.label(game.daily ? '每日挑战' : `第 ${game.levelIdx + 1} 关`, CONFIG.W / 2, top + 40, { size: 24, weight: 800 });
    this.label(goalHints[lv.goal.type], CONFIG.W / 2, top + 66, { size: 14, weight: 800, color: PAL.ink });
    this.label(timeText, CONFIG.W / 2, top + 92.5, { size: 11, weight: 800, color: PAL.timeInk });
    const maxRowW = CONFIG.W - 88 - 46;
    rows.forEach((r, i) => {
      const cy = rowY(i);
      this.label(r.head, 88, cy - 8, { size: 12.5, weight: 800, align: 'left' });
      const textSize = textW(r.text, 11) > maxRowW ? Math.max(9.5, Math.floor(11 * maxRowW / textW(r.text, 11) * 2) / 2) : 11;
      this.label(r.text, 88, cy + 9, { size: textSize, weight: 600, color: PAL.ink2, align: 'left' });
    });
    this.drawButton(btn, true, 'introStart');
    this.label('准备好了再点，点了才开始计时', CONFIG.W / 2, top + h - 16, { size: 10.5, weight: 600, color: PAL.ink2 });
    ctx.restore();
  }

  /* ------------------------------- 界面 ------------------------------- */
  drawButton(b: Button, primary = true, kickKey?: string): void {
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
      const baseSize = b.label.length > 6 ? 14 : 16;
      const maxW = b.w - 44;
      const w = textW(b.label, baseSize);
      const size = w > maxW ? Math.max(11, Math.floor(baseSize * maxW / w)) : baseSize;
      const labelW = textW(b.label, size);
      const iconX = b.x + b.w / 2 - labelW / 2 - 11;
      this.iconTv(iconX, b.y + b.h / 2, 9, color);
      this.label(b.label, b.x + b.w / 2 + 11, b.y + b.h / 2 + 1, { size, weight: 800, color });
    } else {
      const baseSize = primary ? 17 : 14;
      const maxW = b.w - 22;
      const w = textW(b.label, baseSize);
      const size = w > maxW ? Math.max(11, Math.floor(baseSize * maxW / w)) : baseSize;
      this.label(b.label, b.x + b.w / 2, b.y + b.h / 2 + 1, { size, weight: 800, color });
    }
    ctx.restore();
  }

  private drawMenu(): void {
    this.home.drawMenu(this.game.pondT, this.game.unlock, this.totalHomeStars(), this.homeStartT, this.homeBadges());
    if (this.profile) this.drawProfileButton(this.profileHomeButton, 'profile-entry', 13);
  }

  private drawProfile(profile: PlayerProfile): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha *= 140 / 255;
    ctx.fillStyle = '#38231F';
    this.fillSceneBounds();
    ctx.restore();
    const cx = CONFIG.W / 2;
    if (this.profileAvatarPicker) {
      uiShell(ctx, 'picker', AVATAR_PANEL, 24, PAL.cream, 6);
      this.drawProfileBadge(PROFILE_BTN.pickerClose, 17);
      this.label('更换头像', cx, 132, { size: 24, weight: 800 });
      this.label('在乐园合成到 3 级，即可解锁对应头像', cx, 160, { size: 11.8, weight: 800, color: PAL.ink2 });
      this.profileAvatarChoices.forEach((id, i) => {
        const r = profileAvatarCell(i);
        const unlocked = this.isProfileAvatarUnlocked(id);
        const selected = !profile.avatar && profile.avatarId === id;
        uiShell(ctx, unlocked ? 'avatar-active' : 'avatar-locked', r, 12, unlocked ? PAL.mint : PAL.track, 2);
        ctx.save();
        ctx.translate(r.x + r.w / 2, r.y + 28);
        ctx.sprite(`dolls/${id}-${unlocked ? 'happy' : 'normal'}`, { scale: .68 });
        ctx.restore();
        this.label(selected ? '使用中' : unlocked ? '可使用' : '未解锁', r.x + r.w / 2, r.y + 59,
          { size: 10, weight: 800 });
      });
      if (this.profileBusy) this.label('正在保存…', cx, 480, { size: 12, weight: 800, color: PAL.ink2 });
      this.drawProfileButton(PROFILE_BTN.pickerBack, 'picker-back', 15);
      if (this.profileAvatarPage > 0) this.drawProfileBadge(PROFILE_BTN.pickerPrev, 20);
      if (this.profileAvatarPage + 1 < AVATAR_PAGES) this.drawProfileBadge(PROFILE_BTN.pickerNext, 20);
      return;
    }
    uiShell(ctx, 'profile', PROFILE_PANEL, 24, PAL.cream, 6);
    this.drawProfileBadge(PROFILE_BTN.close, 17);
    this.label('我的信息', cx, 205, { size: 24, weight: 800 });
    ctx.save();
    ctx.translate(184, 278);
    if (this.profileAvatar) ctx.spriteFrame(this.profileAvatar, 56, 56);
    else {
      ctx.scale(1.45 / (23 / REF_R), 1.45 / (23 / REF_R));
      this.drawDoll({ typeId: profile.avatarId, r: 23, blink: 1 }, 'happy', 'dolls');
    }
    ctx.restore();
    this.drawProfileBadge(PROFILE_BTN.avatar, 11);
    this.label(profile.nickname, cx, 338, { size: 19, weight: 800 });
    this.drawProfileButton(PROFILE_BTN.edit, 'profile-action', 15);
    this.drawProfileButton(PROFILE_BTN.random, 'profile-action', 15);
    if (this.profileBusy) this.label('正在连接…', cx, 428, { size: 11, weight: 800, color: PAL.ink2 });
    else if (this.profileWeChat) this.drawProfileButton(PROFILE_BTN.wechat, 'profile-wechat', 15);
  }

  private drawProfileButton(b: Button, shell: string, size: number): void {
    uiShell(this.ctx, shell, b, b.h * .4);
    this.label(b.label, b.x + b.w / 2, b.y + b.h / 2, { size, weight: 800, color: PAL.btnInk });
  }

  private drawProfileBadge(b: Button, size: number): void {
    rounded(this.ctx, b.x, b.y, b.w, b.h, b.h / 2, PAL.honey, '#B88B69');
    this.label(b.label, b.x + b.w / 2, b.y + b.h / 2, { size, weight: 800 });
  }

  /** 手账小圆章按钮（与静音章同款底）：回首页 / 返回 / 上一页 / 下一页 / 暂停 */
  drawRoundBtn(r: Rect, icon: 'home' | 'back' | 'prev' | 'next' | 'pause', key?: string): void {
    const { ctx } = this;
    const s = key === undefined ? 1 : this.btnScale(key);
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    ctx.scale(s, s);
    ctx.beginPath(); ctx.arc(0, 2, r.w / 2, 0, 7); ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, r.w / 2, 0, 7);
    this.fillStroke(PAL.paper, 1.8);
    if (icon === 'pause') {
      ctx.fillStyle = PAL.ink;
      ctx.roundRect(-5.5, -6, 4, 12, 1.5); ctx.fill();
      ctx.roundRect(1.5, -6, 4, 12, 1.5); ctx.fill();
    } else if (icon === 'home') {
      ctx.beginPath();
      ctx.moveTo(-8, -0.5); ctx.lineTo(0, -8); ctx.lineTo(8, -0.5);
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = PAL.ink; ctx.stroke();
      ctx.roundRect(-5.5, -1.5, 11, 9, 2); ctx.fillStyle = PAL.ink; ctx.fill();
      ctx.roundRect(-1.5, 2.5, 3, 5, 1); ctx.fillStyle = PAL.paper; ctx.fill();
    } else if (icon === 'back') {
      // 返回左箭头（带横杆，与翻页 < 明显区分）
      ctx.beginPath();
      ctx.moveTo(-5.5, 0); ctx.lineTo(6.5, 0);
      ctx.moveTo(-0.5, -5.5); ctx.lineTo(-6, 0); ctx.lineTo(-0.5, 5.5);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = PAL.ink; ctx.stroke();
    } else {
      const d = icon === 'prev' ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(2.5 * d, -6); ctx.lineTo(-3.5 * d, 0); ctx.lineTo(2.5 * d, 6);
      ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = PAL.ink; ctx.stroke();
    }
    ctx.restore();
  }

  /** 选关页底栏入口图标：小卖部纸袋 / 图鉴小册子 / 签到日历 */
  private iconHub(key: HubTabKey, cx: number, cy: number, s: number): void {
    const { ctx } = this;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (key === 'shop') {
      ctx.beginPath(); ctx.arc(cx, cy - s * 0.35, s * 0.48, Math.PI, 0);
      ctx.lineWidth = 1.8; ctx.strokeStyle = PAL.ink; ctx.stroke();
      ctx.roundRect(cx - s, cy - s * 0.4, s * 2, s * 1.4, 3);
      this.fillStroke(PAL.butter, 1.8);
    } else if (key === 'codex') {
      ctx.roundRect(cx - s * 0.85, cy - s, s * 1.7, s * 2, 3);
      this.fillStroke(PAL.lavender, 1.8);
      ctx.beginPath(); ctx.moveTo(cx - s * 0.4, cy - s); ctx.lineTo(cx - s * 0.4, cy + s);
      ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.ink; ctx.stroke();
      this.starPath(cx + s * 0.22, cy, s * 0.4);
      ctx.fillStyle = PAL.paper; ctx.fill();
    } else if (key === 'stickers') {
      ctx.roundRect(cx - s, cy - s * 0.9, s * 2, s * 1.8, 3);
      this.fillStroke(PAL.blush, 1.8);
      this.starPath(cx, cy, s * 0.55);
      this.fillStroke(PAL.gold, 1.4);
    } else if (key === 'piggy') {
      ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.1, s * 1.05, s * 0.8, 0, 0, 7);
      this.fillStroke(PAL.blush, 1.8);
      ctx.beginPath(); ctx.ellipse(cx + s * 0.95, cy + s * 0.15, s * 0.28, s * 0.32, 0, 0, 7);
      this.fillStroke(PAL.berry, 1.4);
      ctx.beginPath(); ctx.moveTo(cx - s * 0.3, cy - s * 0.55); ctx.lineTo(cx + s * 0.25, cy - s * 0.55);
      ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.ink; ctx.stroke();
    } else {
      ctx.roundRect(cx - s, cy - s * 0.75, s * 2, s * 1.75, 3);
      this.fillStroke(PAL.mint, 1.8);
      ctx.beginPath();
      ctx.moveTo(cx - s, cy - s * 0.2); ctx.lineTo(cx + s, cy - s * 0.2);
      ctx.moveTo(cx - s * 0.5, cy - s * 1.1); ctx.lineTo(cx - s * 0.5, cy - s * 0.55);
      ctx.moveTo(cx + s * 0.5, cy - s * 1.1); ctx.lineTo(cx + s * 0.5, cy - s * 0.55);
      ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.ink; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.42, cy + s * 0.38); ctx.lineTo(cx - s * 0.08, cy + s * 0.68); ctx.lineTo(cx + s * 0.48, cy + s * 0.08);
      ctx.lineWidth = 1.8; ctx.strokeStyle = PAL.scoreInk; ctx.stroke();
    }
  }

  /** 入口右上角的呼吸红点 */
  redDot(x: number, y: number): void {
    const { ctx } = this;
    const pulse = REDUCED ? 1 : 1 + 0.15 * Math.max(0, Math.sin(this.game.pondT * 5));
    ctx.beginPath(); ctx.arc(x, y, 5 * pulse, 0, 7);
    ctx.fillStyle = PAL.danger; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = PAL.paper; ctx.stroke();
  }

  /** 金币小图标 */
  iconCoin(cx: number, cy: number, r: number): void {
    const { ctx } = this;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7);
    ctx.fillStyle = PAL.gold; ctx.fill();
    ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.line; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx - r * 0.3, cy - r * 0.35, r * 0.3, r * 0.18, -0.5, 0, 7);
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fill();
  }

  /**
   * 选关页：纵向「溯流而上」船票地图，仅绘制视口附近章节。
   * 第 1 关在最底部；地图随手指拖动，顶栏与底部按钮固定。
   */
  private drawLevelSelect(): void {
    const { ctx, game } = this;
    this.syncMapHeight();
    const mapH = this.trackedMapH;
    const visCh = this.visibleChapters();
    const [startCh, endCh] = this.visibleChapterRange();
    const S = this.mapScroll;
    const W = CONFIG.W;
    const { screenTop, screenBottom, topOffset, viewTop, footerTop } = this.mapLayout;
    const { back, rank: rankBtn, current, play, daily: dailyBtn, tabs } = this.mapControls;
    const { stars, unlock } = game;
    const curIdx = this.mapCurIdx;
    const curCh = Math.floor(curIdx / CHAPTER_SIZE);
    const totalStars = Object.values(stars).reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0);
    const capStars = Math.max(INITIAL_LEVEL_COUNT, Math.ceil(unlock / CHAPTER_SIZE) * CHAPTER_SIZE) * 3;
    const near = (y: number, margin = 60) => y > S + viewTop - margin && y < S + footerTop + margin;

    ctx.pushClip(0, viewTop, W, footerTop - viewTop);
    this.drawMapBackground(S, startCh, endCh, mapH, visCh);
    this.drawMapRibbon(S, curIdx, startCh, endCh, mapH, visCh);

    for (let ch = startCh; ch <= endCh; ch++) {
      const y = chapterBannerYAt(ch, mapH) - S;
      if (y <= viewTop - 80 || y >= footerTop + 80) continue;
      const c = CHAPTERS[ch % CHAPTERS.length];
      const angle = ch % 2 ? 0.02 : -0.02;
      ctx.save();
      ctx.translate(W / 2, y); ctx.rotate(angle);
      const tornCard = (dy: number) => {
        ctx.beginPath();
        ctx.moveTo(-106, -23 + dy); ctx.lineTo(106, -23 + dy); ctx.lineTo(106, 20 + dy);
        for (let k = 0; k < 14; k++) ctx.lineTo(106 - (k + 0.5) * (212 / 14), 20 + dy + (k % 2 ? -1 : 3));
        ctx.lineTo(-106, 20 + dy); ctx.closePath();
      };
      tornCard(3); ctx.fillStyle = PAL.shadow; ctx.fill();
      tornCard(0); this.fillStroke(PAL.paper, 1.4);
      this.washiTape(0, -22, 68, 14, 0.06, c.tape);
      const first = ch * CHAPTER_SIZE;
      const title = `第 ${ch + 1} 章 · ${chapterTitleName(ch)}`;
      const titleSize = Math.min(17, 17 * 190 / textW(title, 17));
      this.label(title, 0, -5, { size: titleSize, weight: 800 });
      const progress = first >= unlock ? `通关第 ${first} 关后开启` : `本章星星 ${game.chapterStars(ch)} / ${CHAPTER_SIZE * 3}`;
      const w = textW(progress, 10.5);
      if (first < unlock) {
        this.starPath(-w / 2 - 4, 11, 3.6);
        this.fillStroke(PAL.gold, 1);
      }
      this.label(progress, first < unlock ? 5 : 0, 11.5, { size: 10.5, weight: 700, color: PAL.ink2 });
      ctx.restore();
      this.drawChapterRulePill(ch, y, first >= unlock);
    }

    const currentNode = this.mapTicketOnScreen(curIdx, curIdx);
    if (near(currentNode.y + S)) this.drawMapBoat(currentNode);
    for (let i = startCh * CHAPTER_SIZE; i < (endCh + 1) * CHAPTER_SIZE; i++) {
      const n = this.mapTicketOnScreen(i, curIdx);
      if (!near(n.y + S)) continue;
      const pop = REDUCED ? 1 : easeOutBack(clamp01((this.mapT - (i % CHAPTER_SIZE) * 0.05) / 0.24));
      const sc = pop * this.btnScale(`lv${i}`);
      if (sc <= 0.01) continue;
      ctx.save();
      ctx.translate(n.x, n.y); ctx.scale(sc, sc);
      this.drawMapTicket(i, n, stars[i] ?? 0);
      ctx.restore();
    }

    // 4) 纸雾：当前章横幅以上（还没开启的章节）盖一层半透明白纸，下沿分 6 级柔和过渡
    const fogBottom = chapterBannerYAt(curCh, mapH) - 50 - S;
    if (fogBottom > viewTop) {
      ctx.save();
      ctx.fillStyle = PAL.paper;
      ctx.globalAlpha = 0.5;
      ctx.fillRect(0, viewTop, W, Math.max(0, fogBottom - 60 - viewTop));
      Array.from({ length: 6 }, (_, k) => k).forEach(k => {
        ctx.globalAlpha = 0.5 * (1 - (k + 0.5) / 6);
        ctx.fillRect(0, fogBottom - 60 + k * 10, W, 10);
      });
      ctx.restore();
    }
    // 地图顶端云海提示：继续闯关解锁新篇章
    const gateY = MAP_TOP_PAD - 28 - S;
    if (gateY > viewTop - 90) {
      [[-58, 12, 22], [-22, 2, 26], [18, 0, 26], [56, 12, 22]].forEach(([dx, dy, cr]) => {
        ctx.beginPath(); ctx.arc(W / 2 + dx, gateY + dy, cr, 0, 7);
        ctx.fillStyle = PAL.paper; ctx.fill();
        ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.line; ctx.stroke();
      });
      ctx.roundRect(W / 2 - 74, gateY + 2, 148, 28, 14);
      ctx.fillStyle = PAL.paper; ctx.fill();
      this.label('继续闯关解锁新篇章', W / 2, gateY + 18, { size: 12, weight: 800, color: PAL.ink2 });
    }
    ctx.popClip();

    // 5) 固定顶栏：奶油底 + 渐隐下沿 → 回首页 / 总星数 / 金币 → 正看着的章节小标签（静音章由 render 统一画）
    this.drawFadeBand(screenTop, viewTop - screenTop, 12, 1);
    this.drawRoundBtn(back, 'home', 'hubBack');
    const starText = `${totalStars}/${capStars}`;
    const starW = Math.max(78, textW(starText, 12) + 36);
    this.card(58, 29 + topOffset, starW, 26, 13, PAL.paper, 2);
    this.starPath(73, 42 + topOffset, 7.5);
    this.fillStroke(PAL.gold, 1.5);
    this.drawCoinPill(CONFIG.W - 58, 42 + topOffset, game.coins);
    const viewCh = this.page;
    const chLabel = `第 ${viewCh + 1} 章 · ${chapterTitleName(viewCh)}`;
    const chPillW = Math.max(148, textW(chLabel, 11.5) + 24);
    ctx.roundRect(W / 2 - chPillW / 2, 68 + topOffset, chPillW, 22, 11);
    this.fillStroke(PAL.paper, 1.5);
    this.label(starText, 58 + starW - 8, 43 + topOffset, { size: 12, weight: 800, align: 'right' });
    this.label(chLabel, W / 2, 79.5 + topOffset, { size: 11.5, weight: 800, color: PAL.ink2 });

    // 6) 回到当前关浮钮：当前关离开阅读位置时出现，箭头指向它所在的方向
    if (this.showMapCurBtn) {
      const b = current;
      const sc = this.btnScale('mapCur');
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const d = this.mapCurOff > 0 ? 1 : -1;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
      this.card(b.x, b.y, b.w, b.h, b.h / 2, PAL.butter, 2);
      ctx.beginPath();
      ctx.moveTo(b.x + 13, cy - 3 * d); ctx.lineTo(b.x + 18, cy + 3 * d); ctx.lineTo(b.x + 23, cy - 3 * d);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = PAL.ink; ctx.stroke();
      this.label('当前关', b.x + 51, cy + 0.5, { size: 12, weight: 800 });
      ctx.restore();
    }

    // 常驻右上角奖杯排行圆章（先画排行圆章再画小屋，避免初次开张气泡被遮挡）
    this.drawRankBadge(rankBtn);
    // 乐园小屋：金币胶囊正下方（第 1 关过关后出现）
    this.garden.drawHouse();

    // 7) 固定底部：奶油底 + 渐隐上沿 → 继续闯关 + 连胜小徽章 + 每日挑战 + 底栏入口
    this.drawFadeBand(footerTop, screenBottom - footerTop, 24, -1);
    this.drawButton({ ...play, label: `继续闯关 · 第 ${curIdx + 1} 关` }, true, 'hubPlay');
    if (game.winStreak >= 1) {
      const stText = `连胜 ×${game.winStreak}`;
      const sw = textW(stText, 10.5) + 18;
      this.card(play.x + play.w - sw - 6, play.y - 12, sw, 18, 9, PAL.butter, 2);
      this.label(stText, play.x + play.w - sw / 2 - 6, play.y - 2.5, { size: 10.5, weight: 800, color: PAL.scoreInk });
    }
    const dailyOpen = game.dailyUnlocked;
    const daily = game.dailyRec;
    if (dailyOpen) {
      this.drawButton({ ...dailyBtn, label: daily.wins > 0 ? '每日再挑战' : '每日挑战' }, false, 'hubDaily');
    } else {
      const cx = dailyBtn.x + dailyBtn.w / 2;
      ctx.save();
      ctx.translate(cx, dailyBtn.y + dailyBtn.h / 2);
      const sc = this.btnScale('hubDaily');
      ctx.scale(sc, sc);
      this.card(-dailyBtn.w / 2, -dailyBtn.h / 2, dailyBtn.w, dailyBtn.h, dailyBtn.h / 2, PAL.cream, 2);
      this.label('每日挑战', 0, -7, { size: 13, weight: 800 });
      this.label(`第 ${DAILY_UNLOCK_LEVEL} 关解锁`, 0, 10, { size: 10.5, weight: 700, color: PAL.ink2 });
      ctx.restore();
    }
    if (dailyOpen && (daily.wins === 0 || this.rank.hasUnclaimedDaily)) this.redDot(dailyBtn.x + dailyBtn.w - 10, dailyBtn.y + 6);
    /** 各入口的红点：今天没签到 / 有整页奖励可领 / 存钱罐能打开 */
    const dot: Partial<Record<HubTabKey, boolean>> = {
      sign: game.canSign, stickers: game.stickerClaimable, piggy: game.piggyReady,
    };
    HUB_TABS.forEach(({ key, label }, i) => {
      const b = tabs[i];
      const sc = this.btnScale(`tab_${key}`);
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
      this.card(b.x, b.y, b.w, b.h, 16, PAL.paper, 3);
      this.iconHub(key, cx, b.y + 18, 8);
      if (dot[key]) this.redDot(b.x + b.w - 8, b.y + 6);
      this.label(label, cx, b.y + 40, { size: 11.5, weight: 800 });
      ctx.restore();
    });
  }

  /** 选关页右上角常驻奖杯圆章（带红点） */
  private drawRankBadge(r: Rect): void {
    const { ctx } = this;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const sc = this.btnScale('rankBtn');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sc, sc);
    ctx.beginPath(); ctx.arc(0, 3, r.w / 2 - 1, 0, 7); ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, r.w / 2 - 1, 0, 7);
    this.fillStroke(PAL.paper, 2);
    // 手绘金奖杯
    ctx.beginPath();
    ctx.moveTo(-10, -10); ctx.lineTo(10, -10); ctx.lineTo(7, 3); ctx.quadraticCurveTo(0, 8, 0, 8);
    ctx.quadraticCurveTo(0, 8, -7, 3); ctx.closePath();
    this.fillStroke(PAL.gold, 1.6);
    ctx.beginPath(); ctx.arc(-10, -5, 4, Math.PI * 0.5, Math.PI * 1.5); ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.line; ctx.stroke();
    ctx.beginPath(); ctx.arc(10, -5, 4, -Math.PI * 0.5, Math.PI * 0.5); ctx.stroke();
    ctx.roundRect(-2, 7, 4, 5, 1); this.fillStroke(PAL.goldDeep, 1.4);
    ctx.roundRect(-7, 11, 14, 4, 2); this.fillStroke(PAL.honey, 1.4);
    ctx.restore();
    if (this.rank.hasRedDot) this.redDot(r.x + r.w - 6, r.y + 6);
    this.card(cx - 18, r.y + r.h + 1, 36, 16, 8, PAL.paper, 2);
    this.label('排行', cx, r.y + r.h + 9, { size: 10.5, weight: 800 });
  }

  /**
   * 地图底色：仅按可见章节窗口绘制底色与相邻过渡色带（Ctx2D 没有渐变，用分级色带近似）。
   */
  private drawMapBackground(S: number, startCh: number, endCh: number, mapH: number, visCh: number): void {
    const { ctx } = this;
    const W = CONFIG.W;
    const viewStart = S + this.mapLayout.viewTop, viewEnd = S + this.mapLayout.footerTop;
    const STEPS = 8, BLEND = 120;
    ctx.save();
    ctx.globalAlpha = 0.85;
    for (let ch = startCh; ch <= endCh; ch++) {
      const c = CHAPTERS[ch % CHAPTERS.length];
      // 本章在地图上的范围：下沿 y0，上沿 y1（地图最上 / 最下两章延伸到地图边缘）
      const y0 = ch === 0 ? mapH : mapH - MAP_BOTTOM_PAD - ch * CHAPTER_H + BLEND / 2;
      const y1 = ch === visCh - 1 ? 0 : mapH - MAP_BOTTOM_PAD - (ch + 1) * CHAPTER_H + BLEND / 2;
      const top = Math.max(y1 + (ch === visCh - 1 ? 0 : BLEND), viewStart), bottom = Math.min(y0, viewEnd);
      if (bottom > top) { ctx.fillStyle = c.bg; ctx.fillRect(0, top - S, W, bottom - top); }
      if (ch === visCh - 1) continue;
      // 与上一章之间的过渡带
      const next = CHAPTERS[(ch + 1) % CHAPTERS.length].bg;
      Array.from({ length: STEPS }, (_, k) => k).forEach(k => {
        const yb = y1 + BLEND - (k + 1) * (BLEND / STEPS);
        if (yb + BLEND / STEPS < viewStart || yb > viewEnd) return;
        ctx.fillStyle = mixHex(c.bg, next, (k + 0.5) / STEPS);
        ctx.fillRect(0, yb - S, W, BLEND / STEPS + 0.5);
      });
    }
    ctx.restore();

    ctx.beginPath();
    const firstY = Math.ceil(viewStart / 16) * 16;
    for (let y = firstY; y < viewEnd; y += 16) {
      for (let x = 8; x < W; x += 16) {
        ctx.moveTo(x + 0.9, y - S); ctx.arc(x, y - S, 0.9, 0, 7);
      }
    }
    ctx.fillStyle = 'rgba(115,103,86,0.14)'; ctx.fill();
  }

  private drawMapTicket(i: number, n: MapTicket, stars: number): void {
    const { ctx } = this;
    const { w, h, state } = n;
    const current = state === 'current';
    const left = -w / 2, top = -h / 2;
    const number = String(i + 1);
    const numberSize = (size: number, maxWidth: number) => Math.min(size, maxWidth * size / textW(number, size));
    if (state === 'locked') {
      ctx.roundRect(left, top, w, h, 12);
      ctx.fillStyle = '#F7F4E9'; ctx.fill();
      ctx.setLineDash([3, 4]); ctx.lineWidth = 1.1; ctx.strokeStyle = '#AC9887'; ctx.stroke();
      ctx.setLineDash([]);
      this.iconLock(-w / 4, 0);
      this.label(number, 8, 0, { size: numberSize(13, w / 2), weight: 800, color: PAL.ink2 });
      return;
    }
    if (current) {
      ctx.roundRect(left - 4, top - 4, w + 8, h + 8, 16);
      ctx.fillStyle = '#FFF1C3'; ctx.fill();
    }
    ctx.roundRect(left, top + 2.5, w, h, 11);
    ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.roundRect(left, top, w, h, 11);
    this.fillStroke(current ? '#FFF5D9' : PAL.paper, current ? 1.7 : 1.3);
    const seam = w / 2 - (current ? 35 : 32);
    ctx.beginPath(); ctx.moveTo(seam, top + 4); ctx.lineTo(seam, -top - 4);
    ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.strokeStyle = '#B9A08B'; ctx.stroke();
    ctx.setLineDash([]);
    const chapter = Math.floor(i / CHAPTER_SIZE) % CHAPTERS.length;
    for (const y of [top, -top]) {
      ctx.beginPath(); ctx.arc(seam, y, 2.5, 0, 7);
      this.fillStroke(CHAPTERS[chapter].bg, 1);
    }
    const badgeX = left + (current ? 24 : 25);
    ctx.beginPath(); ctx.arc(badgeX, 0, current ? 16 : 13, 0, 7);
    ctx.fillStyle = current ? '#A0DFCB' : '#AEE2D4'; ctx.fill();
    ctx.strokeStyle = '#769483'; ctx.lineWidth = 1; ctx.stroke();
    this.label(number, badgeX, 0.5, { size: numberSize(current ? 18 : 14, current ? 27 : 22), weight: 800, color: '#34594E' });

    if (current) {
      const { goal, kind } = getLevelDef(i);
      const target = goal.type === 'groups' ? `消 ${goal.n} 组` : goal.type === 'score' ? `${goal.n} 分`
        : goal.type === 'order' ? `订单 ${goal.n} 组` : goal.type === 'rescue' ? `寻宝 ${goal.n} 个` : `连击 ${goal.n} 次`;
      const text = kind === 'boss' ? `Boss · ${target}` : kind === 'hard' ? `困难 · ${target}` : target;
      const textX = (badgeX + 16 + seam) / 2;
      this.label('当前关', textX, -7, { size: 13, weight: 800 });
      this.label(text, textX, 10, { size: Math.min(10.5, 10.5 * (seam - badgeX - 21) / textW(text, 10.5)), weight: 700, color: PAL.ink2 });
    } else {
      for (let k = 0; k < 3; k++) {
        this.starPath(seam / 2 + (k - 1) * 10.8, -top + (k === 1 ? 1 : 3), 5.4);
        ctx.fillStyle = k < stars ? PAL.gold : PAL.paper; ctx.fill();
        ctx.lineWidth = 1.1; ctx.strokeStyle = k < stars ? PAL.line : '#B7A092'; ctx.stroke();
      }
    }

    const roster = CHAPTER_ROSTERS[chapter];
    const portrait = current ? CHAPTERS[chapter].mascot : roster[(i % CHAPTER_SIZE) % roster.length];
    ctx.save();
    ctx.translate((seam + w / 2) / 2, 1);
    ctx.sprite(`dolls/${portrait}-happy`, { scale: (current ? 11.5 : 10) / REF_R });
    ctx.restore();
  }

  private drawMapBoat(n: MapTicket): void {
    const { ctx } = this;
    const side = n.x < CONFIG.W / 2 ? 1 : -1;
    const x = n.x + side * (n.w / 2 + 46);
    ctx.save();
    ctx.translate(x, n.y + 7);
    ctx.rotate(-0.12); ctx.scale(0.84, 0.84);
    ctx.beginPath(); ctx.ellipse(0, 25, 37, 6, 0, 0, 7);
    ctx.fillStyle = 'rgba(106,157,142,0.24)'; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-40, 2); ctx.quadraticCurveTo(-6, -9, 39, 1); ctx.quadraticCurveTo(4, 18, -40, 2); ctx.closePath();
    this.fillStroke('#DBBB9D', 1.5);
    ctx.save();
    ctx.translate(0, -18);
    ctx.sprite('dolls/cat-happy', { scale: 16 / REF_R });
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(-40, 2); ctx.quadraticCurveTo(0, 11, 39, 1); ctx.quadraticCurveTo(26, 23, -1, 24);
    ctx.quadraticCurveTo(-29, 23, -40, 2); ctx.closePath();
    this.fillStroke('#F3B0B3', 1.7);
    ctx.beginPath(); ctx.moveTo(-32, 10); ctx.quadraticCurveTo(-9, 19, 25, 10);
    ctx.strokeStyle = '#FFF4D2'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(18, 10); ctx.lineTo(37, 28);
    ctx.strokeStyle = PAL.line; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(33, 25); ctx.quadraticCurveTo(46, 26, 44, 33); ctx.quadraticCurveTo(37, 34, 33, 25);
    ctx.closePath(); this.fillStroke(PAL.honey, 1.1);
    ctx.restore();
  }

  /** 浅粉船票带与缝线，仅描绘视口附近关卡。 */
  private drawMapRibbon(S: number, curIdx: number, startCh: number, endCh: number, mapH: number, visCh: number): void {
    const { ctx } = this;
    const { viewTop, footerTop } = this.mapLayout;
    const minI = Math.max(0, startCh * CHAPTER_SIZE - 1);
    const maxI = Math.min(visCh * CHAPTER_SIZE - 1, (endCh + 1) * CHAPTER_SIZE);
    const pts: { i: number; x: number; y: number }[] = [];
    for (let i = minI; i <= maxI; i++) {
      const m = mapNodeAt(i, mapH);
      if (m.y > S + viewTop - MAP_GAP * 1.5 && m.y < S + footerTop + MAP_GAP * 1.5) {
        pts.push({ i, ...m });
      }
    }
    if (pts.length < 2) return;
    /** 从 a 号关到 b 号关的路径（相邻两关之间用竖向对称的三次贝塞尔连接） */
    const trace = (list: typeof pts) => {
      ctx.beginPath();
      list.forEach((p, k) => {
        if (k === 0) { ctx.moveTo(p.x, p.y - S); return; }
        const q = list[k - 1], my = (q.y + p.y) / 2 - S;
        ctx.bezierCurveTo(q.x, my, p.x, my, p.x, p.y - S);
      });
    };
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    trace(pts);
    ctx.lineWidth = 10; ctx.strokeStyle = '#FFF4EB'; ctx.stroke();
    const done = pts.filter(p => p.i <= curIdx), todo = pts.filter(p => p.i >= curIdx);
    if (done.length > 1) {
      trace(done); ctx.strokeStyle = '#FFE3E7'; ctx.stroke();
    }
    ctx.setLineDash([3, 6]); ctx.lineWidth = 1.7;
    if (done.length > 1) { trace(done); ctx.strokeStyle = '#DD8196'; ctx.stroke(); }
    if (todo.length > 1) { trace(todo); ctx.strokeStyle = '#CDADA3'; ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.restore();
  }

  /**
   * 固定栏的奶油底：从 y 起实色铺 h 高，再朝地图方向渐隐 fade 像素。
   * dir = 1 表示往下渐隐（顶栏），-1 表示往上渐隐（底栏）
   */
  private drawFadeBand(y: number, h: number, fade: number, dir: 1 | -1): void {
    const { ctx } = this;
    const STEPS = 6;
    ctx.save();
    ctx.fillStyle = PAL.cream;
    ctx.fillRect(0, y, CONFIG.W, h);
    Array.from({ length: STEPS }, (_, k) => k).forEach(k => {
      ctx.globalAlpha = 1 - (k + 0.5) / STEPS;
      const step = fade / STEPS;
      ctx.fillRect(0, dir > 0 ? y + h + k * step : y - (k + 1) * step, CONFIG.W, step + 0.5);
    });
    ctx.restore();
  }

  /** 暂停卡片：盖住整个池塘（暂停时不能慢慢看牌）。继续 / 重新开始 / 返回选关，右上角是静音章 */
  private drawPausePanel(): void {
    const { ctx, game } = this;
    const { cur, n } = game.goalProgress();
    ctx.save();
    this.panelIn(335, this.pauseT);
    this.card(36, 150, CONFIG.W - 72, 370, 24);
    this.washiTape(CONFIG.W / 2, 152, 110, 24, 0.03, PAL.butter);
    this.label('休息一下', CONFIG.W / 2, 198, { size: 26, weight: 800 });
    const leftText = game.isHookLimited ? `还剩 ${game.hooksLeft} 钩` : `还剩 ${Math.ceil(game.timeLeft)} 秒`;
    this.label(`${game.levelLabel} · 进度 ${cur} / ${n} · ${leftText}`, CONFIG.W / 2, 226, { size: 12, weight: 600, color: PAL.ink2 });
    ctx.save();
    ctx.translate(CONFIG.W / 2, 272);
    if (!REDUCED) ctx.rotate(Math.sin(this.pauseT * 2.4) * 0.05);
    this.drawUiDoll('ui/levels-bear-normal', this.pauseT + 1);
    ctx.restore();
    this.drawButton(BTN.pauseResume, true, 'pauseResume');
    this.drawButton(BTN.pauseRetry, false, 'pauseRetry');
    this.drawButton(BTN.pauseLevels, false, 'pauseLevels');
    this.label('重新开始或返回选关，已用掉的道具不会退回', CONFIG.W / 2, 499, { size: 11, weight: 600, color: PAL.ink2 });
    ctx.restore();
  }

  /** 每日签到卡片（盖在选关页上）：7 天奖励格 + 签到按钮 */
  /** 局前准备卡：关卡目标 + 连胜奖励 + 金币加成勾选 + 开始 */
  private drawPrepPanel(): void {
    const { ctx, game } = this;
    const idx = game.prepIdx;
    const lv = getLevelDef(idx);
    const isHookLimited = (lv.hookLimit ?? 0) > 0;
    const goalText: Record<LevelGoal['type'], string> = {
      groups: `目标：消除 ${lv.goal.n} 组`, score: `目标：拿到 ${lv.goal.n} 分`,
      order: `目标：完成订单，共 ${lv.goal.n} 组`, combo: `目标：打出 x${lv.goal.n} 连击`,
      rescue: `目标：钩上 ${lv.goal.n} 个大礼盒`,
    };
    const subTitle = isHookLimited ? `${goalText[lv.goal.type]} · 限钩 ${lv.hookLimit} 钩` : goalText[lv.goal.type];
    const streak = game.prepFrom === 'fail' ? 0 : game.winStreak;
    const bonus = ClawGame.streakRewardText(streak, isHookLimited);
    const cost = game.prepCost();
    const boostDef = (id: BoostId) => (
      id === 'time' && isHookLimited
        ? { ...BOOSTS.time, name: `加钩 +${CONFIG.boostHooks} 钩`, desc: '这局可用钩数更宽裕' }
        : BOOSTS[id]
    );
    const rows = BOOST_IDS.map((id, i) => ({
      id, i, r: PREP_BOOST(i), on: game.prepPicks[id], def: boostDef(id), sc: this.btnScale(`boost_${id}`),
    }));
    /** 以勾选行中心做按压缩放 */
    const at = (row: typeof rows[number], draw: () => void) => {
      const cx = row.r.x + row.r.w / 2, cy = row.r.y + row.r.h / 2;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(row.sc, row.sc); ctx.translate(-cx, -cy);
      draw();
      ctx.restore();
    };
    ctx.save();
    this.panelIn(320);
    this.card(28, 104, CONFIG.W - 56, 456, 24);
    this.washiTape(CONFIG.W / 2, 106, 110, 24, 0.03, PAL.coral);
    // 1) 矢量层：连胜条 + 勾选行底卡与勾选框
    this.card(44, 184, CONFIG.W - 88, 52, 14, streak > 0 ? PAL.butter : PAL.cream, 2);
    rows.forEach(row => at(row, () => {
      const { r, on } = row;
      this.card(r.x, r.y, r.w, r.h, 14, on ? PAL.mint : PAL.paper, 3);
      ctx.roundRect(r.x + 14, r.y + r.h / 2 - 11, 22, 22, 6);
      this.fillStroke(on ? PAL.coral : PAL.paper, 1.8);
      if (on) {
        ctx.beginPath();
        ctx.moveTo(r.x + 19, r.y + r.h / 2); ctx.lineTo(r.x + 24, r.y + r.h / 2 + 5); ctx.lineTo(r.x + 31, r.y + r.h / 2 - 5);
        ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
      }
      this.card(r.x + r.w - 74, r.y + r.h / 2 - 13, 62, 26, 13, PAL.butter, 2);
    }));
    // 2) 文字层
    this.label(`第 ${idx + 1} 关`, CONFIG.W / 2, 142, { size: 24, weight: 800 });
    this.label(subTitle, CONFIG.W / 2, 168, { size: 13, weight: 700, color: PAL.ink2 });
    this.drawCoinPill(CONFIG.W - 40, 142, game.coins);
    this.label(streak > 0 ? `${streak} 连胜开局奖励` : '连胜开局有奖励', CONFIG.W / 2, 200, { size: 13, weight: 800, color: streak > 0 ? PAL.timeInk : PAL.ink });
    this.label(streak > 0 ? bonus : '连过 1 关送强力抓，连胜越多送得越多', CONFIG.W / 2, 220, { size: 11, weight: 700, color: PAL.ink2 });
    rows.forEach(row => at(row, () => {
      const { r, def } = row;
      this.label(def.name, r.x + 48, r.y + r.h / 2 - 8, { size: 14, weight: 800, align: 'left' });
      this.label(def.desc, r.x + 48, r.y + r.h / 2 + 10, { size: 11, weight: 600, color: PAL.ink2, align: 'left' });
      this.label(`${def.price}币`, r.x + r.w - 43, r.y + r.h / 2 + 1, { size: 13, weight: 800 });
    }));
    this.label('加成只在这一局有效', CONFIG.W / 2, 428, { size: 10.5, weight: 600, color: PAL.ink2 });
    this.drawButton({ ...BTN.prepStart, label: cost > 0 ? `开始（花 ${cost} 币）` : '开始' }, true, 'prepStart');
    this.drawButton(BTN.prepClose, false, 'prepClose');
    ctx.restore();
  }

  private drawSignPanel(): void {
    const { ctx, game } = this;
    const t = game.pondT;
    const days = game.signDays;
    const can = game.canSign;
    /** 一天的奖励拆成若干件（金币 / 道具），在格子里横向等分摆放 */
    const partsOf = (r: SignReward): { prop: PropId | null; text: string }[] => [
      ...(r.coins ? [{ prop: null, text: `+${r.coins}` }] : []),
      ...(r.prop ? [{ prop: r.prop, text: PROPS[r.prop].name }] : []),
    ];
    const cells = SIGN_REWARDS.map((r, i) => ({
      c: SIGN_CELL(i), i, done: i < days, today: can && i === days, parts: partsOf(r),
    }));
    const partX = (c: Rect, j: number, n: number) => c.x + (c.w * (j + 0.5)) / n;
    ctx.save();
    this.panelIn(310);
    this.card(28, 110, CONFIG.W - 56, 400, 24);
    this.washiTape(CONFIG.W / 2, 112, 110, 24, -0.04, PAL.mintDeep);
    // 1) 矢量层：格子底（已领薄荷色、今天可领奶黄色带呼吸描边）+ 奖励图标
    cells.forEach(({ c, done, today, parts }) => {
      this.card(c.x, c.y, c.w, c.h, 12, done ? PAL.mint : today ? PAL.butter : PAL.paper, 3);
      if (today) {
        ctx.save();
        ctx.globalAlpha = REDUCED ? 0.8 : 0.5 + 0.4 * Math.sin(t * 5);
        ctx.roundRect(c.x - 3, c.y - 3, c.w + 6, c.h + 6, 14);
        ctx.lineWidth = 2.5; ctx.strokeStyle = PAL.coral; ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      if (done) ctx.globalAlpha *= 0.45;
      parts.forEach((p, j) => {
        const px = partX(c, j, parts.length);
        if (p.prop) this.iconProp(p.prop, px, c.y + 38, 11, PAL.ink);
        else this.iconCoin(px, c.y + 38, 10);
      });
      ctx.restore();
    });
    // 2) 文字层
    this.label('每日签到', CONFIG.W / 2, 156, { size: 26, weight: 800 });
    this.label(`本轮已签 ${days} / ${SIGN_REWARDS.length} 天 · 漏签不清零`, CONFIG.W / 2, 184, { size: 12, weight: 600, color: PAL.ink2 });
    cells.forEach(({ c, i, done, parts }) => {
      this.label(`第 ${i + 1} 天`, c.x + c.w / 2, c.y + 13, { size: 10.5, weight: 700, color: PAL.ink2 });
      if (done) {
        // 倾斜「已签」手账印章，打卡反馈更足
        ctx.save();
        ctx.translate(c.x + c.w / 2, c.y + 52);
        ctx.rotate(-0.18);
        ctx.roundRect(-20, -10, 40, 20, 6);
        ctx.fillStyle = PAL.paper; ctx.fill();
        ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.coral; ctx.stroke();
        this.label('已签', 0, 0.5, { size: 10.5, weight: 800, color: PAL.coral });
        ctx.restore();
      } else {
        parts.forEach((p, j) => this.label(p.text, partX(c, j, parts.length), c.y + 62, { size: 11, weight: 800 }));
      }
    });
    if (can) this.drawButton(BTN.signClaim, true, 'signClaim');
    else this.label('今天已签到，明天再来', CONFIG.W / 2, 418, { size: 13, weight: 700, color: PAL.ink2 });
    this.drawButton(BTN.signClose, false, 'signClose');
    ctx.restore();
  }

  /** 团子图鉴：全部团子按登场章节排列 + 万能团子 / 时钟星 / 障碍 / 特性，每页 12 张，左右翻页 */
  private drawCodex(): void {
    const { ctx, game } = this;
    const t = game.pondT;
    const page = this.codexPage;
    /** 还没打到的章节里的团子：只显示淡影和登场章节 */
    const reachCh = Math.floor((game.unlock - 1) / CHAPTER_SIZE);
    const cells = CODEX.slice(page * CODEX_PER_PAGE, (page + 1) * CODEX_PER_PAGE).map((e0, i) => {
      const ch = DOLL_CHAPTER[e0.id];
      const locked = !e0.trait && ch !== undefined && ch > reachCh;
      const e: CodexEntry = locked ? { ...e0, name: '？？？', lines: [`第 ${ch + 1} 章登场`, '敬请期待'] } : e0;
      return {
        e, i, c: CODEX_CELL(i), locked,
        pop: REDUCED ? 1 : easeOutBack(clamp01((this.pageT - i * 0.03) / 0.24)),
      };
    }).filter(x => x.pop > 0.01);
    /** 以卡片中心为原点做入场缩放 */
    const at = (x: typeof cells[number], draw: () => void) => {
      const cx = x.c.x + x.c.w / 2, cy = x.c.y + x.c.h / 2;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(x.pop, x.pop); ctx.translate(-cx, -cy);
      draw();
      ctx.restore();
    };
    // 1) 矢量层：返回圆章 + 标题胶带 + 卡片 + 头像底 + 标签胶囊（炸弹团子含矢量光环与导火索，也在这一层）
    this.drawRoundBtn(BACK_BTN, 'back', 'codexBack');
    if (page > 0) this.drawRoundBtn(PAGE_BTN(-1), 'prev', 'codexPrev');
    if (page < CODEX_PAGES - 1) this.drawRoundBtn(PAGE_BTN(1), 'next', 'codexNext');
    this.washiTape(CONFIG.W / 2, 60, 110, 22, 0.03, PAL.lavender);
    cells.forEach(x => at(x, () => {
      const { c, e, locked } = x;
      this.card(c.x, c.y, c.w, c.h, 14, PAL.paper, 3);
      ctx.beginPath(); ctx.arc(c.x + 33, c.y + 34, 23, 0, 7);
      ctx.fillStyle = PAL.cream; ctx.fill();
      ctx.roundRect(c.x + 116, c.y - 7, 38, 16, 8);
      this.fillStroke(e.tagColor, 1.2);
      // 乐园最高等级徽标（已解锁的普通/稀有/传说团子显示当前在乐园的最高等级）
      const best = !locked && !e.trait && ITEMS[e.id].kind === 'doll' ? game.gardenBest(e.id as DollId) : 0;
      if (best > 0) {
        ctx.roundRect(c.x + 74, c.y - 7, 38, 16, 8);
        this.fillStroke(best >= 3 ? PAL.gold : PAL.butter, 1.2);
      }
      if (e.id === 'puffer') {
        ctx.save();
        ctx.translate(c.x + 33, c.y + 37);
        this.drawBombDoll({ r: 15, phase: 0, x: -999, y: -999, blink: t });
        ctx.restore();
      } else if (e.id === 'firefly') {
        ctx.save();
        ctx.translate(c.x + 33, c.y + 35);
        this.ruleView.drawFirefly(14, 0);
        ctx.restore();
      }
    }));
    // 2) 精灵层：头像
    cells.forEach(x => at(x, () => {
      const { c, e, i } = x;
      if (e.id === 'puffer' || e.id === 'firefly') return;
      ctx.save();
      ctx.translate(c.x + 33, c.y + 35);
      if (e.id === 'rock') ctx.sprite('items/rock-0', { scale: 16 / REF_R });
      else if (e.id === 'star') ctx.sprite('items/clock', { scale: 16 / REF_R });
      else if (e.id === 'bubble') this.drawBubble({ r: 16, phase: 0 });
      else {
        if (x.locked) ctx.globalAlpha *= 0.25;
        this.drawDoll({ typeId: e.id, r: 17, blink: t + i * 0.7 }, 'normal', 'dolls');
      }
      ctx.restore();
    }));
    // 3) 文字层
    this.label('团子图鉴', CONFIG.W / 2, 84, { size: 24, weight: 800 });
    this.label(`池塘里都住着谁 · ${page + 1}/${CODEX_PAGES}`, CONFIG.W / 2, 110, { size: 12, weight: 600, color: PAL.ink2 });
    cells.forEach(x => at(x, () => {
      const { c, e, locked } = x;
      this.label(e.name, c.x + 62, c.y + 18, { size: 13, weight: 800, align: 'left' });
      this.label(e.tag, c.x + 135, c.y + 1.5, { size: 10, weight: 800, color: PAL.btnInk });
      const best = !locked && !e.trait && ITEMS[e.id].kind === 'doll' ? game.gardenBest(e.id as DollId) : 0;
      if (best > 0) {
        this.label(best >= 3 ? `★${best}闪` : `★${best}`, c.x + 93, c.y + 1.5, { size: 9.5, weight: 800, color: PAL.btnInk });
      }
      this.label(e.lines[0], c.x + 62, c.y + 39, { size: 10.5, weight: 700, align: 'left' });
      this.label(e.lines[1], c.x + 62, c.y + 54, { size: 10, weight: 600, color: PAL.ink2, align: 'left' });
    }));
    // 4) 特性团子的小标记画在头像上
    cells.forEach(x => at(x, () => {
      const { c, e } = x;
      if (!e.trait) return;
      ctx.save();
      ctx.translate(c.x + 33, c.y + 35);
      this.drawTraitBadge({ r: 17, honey: e.trait === 'honey', magnet: e.trait === 'magnet' } as PondItem);
      ctx.restore();
    }));
  }
  private fillSceneBounds(): void {
    // 所有遮罩和转场淡入均覆盖全面屏上下安全区，避免长屏机在 win/fail/pause/intro 上下露出亮边
    const { screenTop, screenBottom } = this.mapLayout;
    this.ctx.fillRect(0, screenTop, CONFIG.W, screenBottom - screenTop);
  }

  /** 面板弹出：遮罩淡入 + 卡片 ease-out-back 缩放（复用 PAL.ink + globalAlpha 避免动态颜色字符串撑爆缓存） */
  private panelIn(cy: number, t = this.sceneT): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha *= 0.38 * clamp01(t / 0.2);
    ctx.fillStyle = PAL.ink;
    this.fillSceneBounds();
    ctx.restore();
    const pop = REDUCED ? 1 : easeOutBack(clamp01(t / 0.32));
    ctx.translate(CONFIG.W / 2, cy); ctx.scale(pop, pop); ctx.translate(-CONFIG.W / 2, -cy);
  }

  private drawWinStamp(t: number): void {
    const { ctx, winSource } = this;
    const cx = CONFIG.W / 2;
    const target = winSource ? this.progressTarget(winSource.kind) : [cx, 200];
    const gather = easeOutCubic(clamp01(t / 0.13));
    const fly = easeOutCubic(clamp01((t - 0.1) / (WIN_CARD_AT - 0.1)));
    const x = target[0] + (cx - target[0]) * fly;
    const y = target[1] + (280 - target[1]) * fly;
    for (let i = 0; i < 3; i++) {
      const a = Math.PI * 2 * i / 3;
      const bx = winSource?.x ?? target[0], by = winSource?.y ?? target[1];
      const dx = (bx - target[0]) * (1 - gather) + Math.cos(a + gather * 2) * 24 * (1 - gather);
      const dy = (by - target[1]) * (1 - gather) + Math.sin(a + gather * 2) * 24 * (1 - gather);
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, 5 * (1 - fly), 0, 7);
      ctx.fillStyle = [PAL.gold, PAL.coral, PAL.mintSpark][i];
      ctx.fill();
    }
    if (fly <= 0) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.35 * (1 - fly));
    ctx.scale(fly, fly);
    this.card(-50, -25, 100, 50, 10, PAL.butter, 3);
    ctx.roundRect(-43, -18, 86, 36, 6);
    ctx.lineWidth = 1.5; ctx.strokeStyle = PAL.coral; ctx.stroke();
    this.label('通关邮戳', 0, 1, { size: 17, weight: 800 });
    ctx.restore();
  }

  private drawWinDolls(t: number): void {
    const { ctx, game } = this;
    const p = clamp01((t - WIN_DOLLS_AT) / 0.3);
    if (p <= 0) return;
    const cx = CONFIG.W / 2;
    const idle = Math.max(0, this.sceneT - WIN_DOLLS_AT - 0.3);
    const rise = easeOutCubic(clamp01(p / 0.58));
    const land = clamp01((p - 0.58) / 0.42);
    const jump = 46 * rise - 18 * land ** 2;
    ctx.save();
    ctx.translate(cx, 96);
    ctx.rotate(REDUCED ? 0 : idle * 0.24 + p);
    ctx.globalAlpha *= (game.winStars === 3 ? 0.43 : 0.3) * p;
    ctx.fillStyle = PAL.gold;
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5;
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a - 0.09) * 56, Math.sin(a - 0.09) * 56);
      ctx.lineTo(Math.cos(a + 0.09) * 56, Math.sin(a + 0.09) * 56);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    const mascot = game.lastCatch[0]?.id ?? CHAPTERS[Math.floor(game.levelIdx / CHAPTER_SIZE) % CHAPTERS.length].mascot;
    const sides = DOLL_IDS.filter(id => id !== mascot).slice(0, 2);
    for (const [i, id] of [sides[0], mascot, sides[1]].entries()) {
      const main = i === 1;
      const side = i - 1;
      const sway = REDUCED ? 0 : Math.sin(idle * 3.2 + i * 1.1) * 0.07;
      const stretch = REDUCED ? 0 : 0.17 * Math.sin(Math.PI * rise) - 0.2 * Math.sin(Math.PI * land);
      const blink = 0.8 + idle + i * 0.92;
      ctx.save();
      ctx.globalAlpha *= REDUCED ? 1 : Math.min(1, p * 3);
      ctx.translate(cx + side * (REDUCED ? 71 : 71 + 42 * (1 - rise)), main ? 118 - jump : 137 - 31 * rise);
      ctx.rotate(sway + (REDUCED ? 0 : side * (0.14 + 0.6 * (1 - rise))));
      ctx.scale(1 - stretch * 0.65, 1 + stretch);
      this.drawDollSprite({ typeId: id, r: main ? 28 : 19, blink }, !REDUCED && blink % 3 < 0.12 ? 'normal' : 'happy', 'dolls');
      if (!main) {
        ctx.translate(side * 16, 6);
        ctx.rotate(side * (0.25 + sway * 4));
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -24);
        ctx.strokeStyle = PAL.line; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, -24); ctx.lineTo(side * 17, -20); ctx.lineTo(0, -14); ctx.closePath();
        this.fillStroke(side < 0 ? PAL.coral : PAL.mintDeep, 1.4);
      }
      ctx.restore();
    }
  }

  private winReveal(t: number, start: number, draw: () => void): void {
    const p = clamp01((t - start) / 0.2);
    if (p <= 0) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha *= p;
    ctx.translate(0, 10 * (1 - easeOutCubic(p)));
    draw();
    ctx.restore();
  }

  private drawWinReward(t: number): void {
    const { game, ctx } = this;
    const b = game.winBossBonus;
    if (!b && !game.lastWinDelta?.firstClear && !game.lastWinDelta?.dailyFirstWin) return;
    const p = clamp01((t - WIN_REWARDS_AT) / 0.32);
    if (p <= 0) return;
    const title = b ? (b.badgeId === 'stamp_100' ? '百关纪念邮戳' : 'Boss 首通') : game.daily ? '每日首胜' : '首次通关';
    const bonusCoins = b ? `+${b.coins}` : '';
    const bonusProps = b ? `×${b.propCount}` : '';
    const titleW = textW(title, 11);
    const coinW = textW(bonusCoins, 11);
    const w = 40 + titleW + (b ? coinW + textW(bonusProps, 11) + 50 : 0);
    const x = (CONFIG.W - w) / 2, y = 328, chestX = x + 16;
    ctx.save();
    ctx.globalAlpha *= Math.min(1, p * 3);
    this.card(x, y - 12, w, 24, 11, PAL.butter, 2);
    this.card(chestX - 9, y - 1, 18, 8, 2, PAL.gold, 1.5);
    ctx.save();
    ctx.translate(chestX - 9, y - 2);
    ctx.rotate(-0.48 * easeOutCubic(p));
    this.card(0, -5, 18, 6, 2, PAL.coral, 1.5);
    ctx.restore();
    this.label(title, x + 30, y + 0.5, { size: 11, weight: 800, align: 'left' });
    if (b) {
      const coinX = x + 43 + titleW;
      this.iconCoin(coinX, y, 6);
      this.label(bonusCoins, coinX + 8, y + 0.5, { size: 11, weight: 800, align: 'left' });
      const propX = coinX + coinW + 19;
      this.iconProp(b.prop, propX, y, 7, PAL.ink);
      this.label(bonusProps, propX + 9, y + 0.5, { size: 11, weight: 800, align: 'left' });
    }
    if (!REDUCED && p < 1) {
      const q = easeOutCubic(p);
      ctx.globalAlpha *= 1 - p ** 3;
      this.iconCoin(chestX - 22 * q, y - 30 * Math.sin(q * 2.1), 5.5);
      if (b) this.iconProp(b.prop, chestX + 18 * q, y - 27 * Math.sin(q * 2.1), 7, PAL.goldDeep);
    }
    ctx.restore();
  }

  private drawWinPanel(): void {
    const { ctx, game } = this;
    const t = this.winTime;
    ctx.save();
    ctx.globalAlpha *= 0.49 * clamp01(t / 0.31);
    ctx.fillStyle = PAL.ink;
    this.fillSceneBounds();
    ctx.restore();
    if (t < WIN_CARD_AT) {
      this.drawWinStamp(t);
      return;
    }
    this.drawWinDolls(t);
    const p = clamp01((t - WIN_CARD_AT) / 0.25);
    this.drawWinCard(t, p);
    const streamer = clamp01((t - WIN_CONFETTI_AT) / 0.6);
    if (!REDUCED && streamer > 0 && streamer < 1) {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 2; i++) {
          const x = CONFIG.W / 2 + side * (154 + i * 12), y = 426 - 220 * streamer;
          const wave = side * (9 + i * 3) * Math.sin(streamer * Math.PI);
          ctx.save();
          ctx.globalAlpha *= 0.78 * Math.sin(streamer * Math.PI);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.bezierCurveTo(x - wave, y + 12, x + wave, y + 30, x, y + 46);
          ctx.strokeStyle = i === 0 ? PAL.coral : PAL.gold;
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    if (t >= 2.0) this.rank.drawWinSurpass(game.daily ? 457 : 501);
  }

  private drawWinCard(t: number, p: number): void {
    const { ctx, game } = this;
    ctx.save();
    const pk = REDUCED || this.winSkipped
      ? 1
      : (0.3 + 0.7 * easeOutBack(p)) * (1 + spring(this.panelKickT, 0.03));
    ctx.translate(CONFIG.W / 2, 325); ctx.scale(pk, pk); ctx.translate(-CONFIG.W / 2, -325);
    this.card(36, 120, CONFIG.W - 72, game.daily ? 384 : 428, 24);
    this.winReveal(t, 0.4, () => this.label(game.levelLabel, CONFIG.W / 2, 134, { size: 11, weight: 800, color: PAL.ink2 }));
    const ribbon = easeOutCubic(clamp01((t - 0.38) / 0.22));
    if (ribbon > 0) {
      ctx.save();
      ctx.translate(CONFIG.W / 2, 165);
      ctx.scale(ribbon, 1);
      ctx.beginPath(); ctx.moveTo(-103, -17); ctx.lineTo(103, -17); ctx.lineTo(94, 0);
      ctx.lineTo(103, 17); ctx.lineTo(-103, 17); ctx.lineTo(-94, 0); ctx.closePath();
      this.fillStroke(PAL.coral, 2);
      this.label('闯关成功', 0, 1, { size: 25, weight: 800, color: PAL.btnInk });
      ctx.restore();
    }

    WIN_STARS.forEach(([dx, y, r], k) => {
      const x = CONFIG.W / 2 + dx;
      this.starPath(x, y, r);
      ctx.fillStyle = PAL.track; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(107,74,58,0.35)'; ctx.stroke();
      if (k >= game.winStars) return;
      const p = clamp01((t - WIN_STAR_TIMES[k] + 0.1) / 0.2);
      if (p <= 0) return;
      const s = REDUCED
        ? 1
        : p < 0.64
          ? 1.75 - 0.83 * easeInCubic(p / 0.64)
          : 1 - spring((p - 0.64) * 0.25, 0.14);
      ctx.save();
      ctx.globalAlpha = clamp01(p * 3.5);
      ctx.translate(x, y - 22 * (1 - easeOutCubic(p)));
      ctx.rotate(REDUCED ? 0 : (1 - p) * (k % 2 ? 0.5 : -0.5));
      ctx.scale(s, s);
      this.starPath(0, 0, r);
      this.fillStroke(PAL.gold, 2.2);
      ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.25, r * 0.16, r * 0.09, -0.6, 0, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fill();
      ctx.restore();
    });
    const tally = easeOutCubic(clamp01((t - WIN_REWARDS_AT) / (WIN_SETTLED_AT - WIN_REWARDS_AT)));
    this.winReveal(t, WIN_REWARDS_AT, () => {
      this.label(String(Math.round(game.winScore * tally)), CONFIG.W / 2, 263, { size: 36, weight: 800, color: PAL.scoreInk });
      this.drawWinRewardRow(t, tally);
    });
    this.drawWinReward(t);
    const nextLabel = game.daily ? '返回选关' : '下一关';
    this.winReveal(t, 1.8, () => this.drawButton({ ...BTN.next, label: nextLabel }, true, 'next'));
    this.winReveal(t, 1.86, () => this.drawButton(BTN.retry, false, 'retry'));
    this.winReveal(t, 1.92, () => this.drawButton(BTN.winShare, false, 'winShare'));
    if (!game.daily) this.winReveal(t, 1.98, () => this.drawButton({ ...BTN.winMenu, label: '返回选关' }, false, 'winMenu'));
    ctx.restore();
  }

  private drawWinRewardRow(t: number, tally: number): void {
    const { ctx, game } = this;
    const [doll] = game.lastCatch;
    const coinsW = Math.max(64, 36 + textW(`+${game.winCoins}`, 13));
    const piggyW = game.winPiggy > 0 ? Math.max(60, 36 + textW(`+${game.winPiggy}`, 13)) : 0;
    const gardenW = doll ? 57 : 0;
    const gap = 8;
    const w = coinsW + (piggyW ? piggyW + gap : 0) + (doll ? gardenW + gap : 0);
    const x = (CONFIG.W - w) / 2, y = 294, coinX = x + 15;
    const chip = (left: number, width: number, fill: string, value: number, icon: (x: number) => void) => {
      this.card(left, y - 12, width, 24, 12, fill, 1.5);
      icon(left + 15);
      this.label(`+${value}`, left + 26, y + 0.5, { size: 13, weight: 800, align: 'left' });
    };
    chip(x, coinsW, PAL.butter, Math.round(game.winCoins * tally), cx => this.iconCoin(cx, y, 7));
    const piggyX = x + coinsW + gap;
    if (piggyW) chip(piggyX, piggyW, PAL.blush, game.winPiggy, cx => this.iconHub('piggy', cx, y, 6.5));
    if (doll) chip(piggyX + (piggyW ? piggyW + gap : 0), gardenW, PAL.mint, game.lastCatch.length, cx => {
      ctx.save();
      ctx.translate(cx, y);
      ctx.scale(0.39, 0.39);
      this.garden.drawTierDoll(doll, 'happy', 1);
      ctx.restore();
    });
    if (!REDUCED && game.winCoins > 0) {
      for (let i = 0; i < 4; i++) {
        const u = clamp01((t - WIN_REWARDS_AT - i * 0.072) / 0.42);
        if (u <= 0 || u >= 1) continue;
        const k = easeOutCubic(u);
        ctx.save();
        ctx.globalAlpha *= 1 - u ** 2;
        this.iconCoin(coinX - (28 + i * 5) * (1 - k), y - 30 * (1 - k) - 10 * Math.sin(u * Math.PI), 5);
        ctx.restore();
      }
    }
  }

  private drawFailPanel(): void {
    const { ctx, game } = this;
    ctx.save();
    this.panelIn(330);
    this.card(36, 120, CONFIG.W - 72, 492, 24);
    this.washiTape(CONFIG.W / 2, 122, 110, 24, 0.04, PAL.mintDeep);
    this.label(game.levelLabel, CONFIG.W / 2, 128, { size: 11, weight: 800, color: PAL.btnInk });
    const full = game.failReason === 'full';
    const hooksOut = game.failReason === 'hooks';
    this.label(full ? '槽位满啦' : hooksOut ? '钩数用完啦' : '时间到啦', CONFIG.W / 2, 170, { size: 26, weight: 800 });
    // 写清楚离目标还差多少，「差一点」时用醒目的颜色，促使复活
    const gap = game.failGap();
    this.label(gap.text, CONFIG.W / 2, 200, { size: 14, weight: 800, color: gap.near ? PAL.danger : PAL.ink2 });
    const streak = game.winStreak;
    if (streak > 0) {
      this.label(`你有 ${streak} 连胜，放弃就会中断`, CONFIG.W / 2, 221, { size: 12, weight: 700, color: PAL.timeInk });
    }
    ctx.save();
    // 有连胜提示时多占一行：兔子缩小一点往下挪，避免压住文字
    ctx.translate(CONFIG.W / 2, streak > 0 ? 284 : 272);
    if (streak > 0) ctx.scale(0.78, 0.78);
    if (!REDUCED) ctx.rotate(Math.sin(this.sceneT * 3.2) * 0.04);
    ctx.sprite(full ? 'ui/fail-rabbit-worried' : 'ui/fail-rabbit-shock');
    ctx.restore();
    const inv = game.props;
    const rescue = game.rescueProp();
    if (rescue) {
      const label = rescue === 'wand' ? `魔法棒消一组 ×${inv.wand}` : `挪一挪腾 ${CONFIG.stashSlots} 格 ×${inv.undo}`;
      this.drawButton({ ...BTN.rescueWand, label }, false, 'rescueWand');
    } else if (!game.reviveUsed) {
      const reviveTip = full
        ? (game.isHookLimited
            ? (game.hooksLeft <= 0 ? `看广告清槽续 ${CONFIG.reviveHooks} 钩，继续冲关` : '看广告清槽复活，继续冲关')
            : '看广告清槽续 10 秒，继续冲关')
        : hooksOut ? `看广告续 ${CONFIG.reviveHooks} 钩，再冲一把` : '看广告加时续命，再冲一把';
      this.label(reviveTip, CONFIG.W / 2, 354, { size: 11.5, weight: 700, color: PAL.ink2 });
    } else {
      this.label('本局已复活过一次，换个节奏再来吧', CONFIG.W / 2, 410, { size: 12, weight: 700, color: PAL.ink2 });
    }
    if (!game.reviveUsed) this.drawButton(BTN.revive, true, 'revive');
    this.drawButton(BTN.failRetry, game.reviveUsed && !rescue, 'failRetry');
    this.drawButton(BTN.failMenu, false, 'failMenu');
    // 卡片最下面一行小按钮：分享求助（每天第一次送挪一挪）
    this.drawButton(BTN.failShare, false, 'failShare');
    const keep = game.catchPreview();
    if (keep.all > 0) {
      this.label(`放弃只能带回 ${keep.kept} / ${keep.all} 只团子回乐园`, CONFIG.W / 2, 599, { size: 10.5, weight: 700, color: PAL.ink2 });
    }
    ctx.restore();
  }

  /** 手账贴纸册：每章一页 5 张，按本章星星解锁，没攒够可以用金币换；贴满一页领奖励 */
  private drawStickers(): void {
    const { ctx, game } = this;
    const t = game.pondT;
    const page = this.stickerPage;
    const ch = CHAPTERS[page % CHAPTERS.length];
    const stars = game.chapterStars(page);
    const done = game.pageDone(page);
    const claimed = game.pageClaimed(page);
    /** 每张贴纸的团子：这一页的吉祥物 + 本章新登场的团子，最后一张是万能团子 */
    const roster = CHAPTER_ROSTERS[page % CHAPTER_ROSTERS.length];
    const fresh = roster.filter(id => DOLL_CHAPTER[id] === page % CHAPTER_ROSTERS.length);
    // loose 模式下 [...Set] 会编译错，用 Array.from 去重
    const faces = Array.from(new Set([ch.mascot, ...fresh, ...roster]));
    const pick = (k: number): ItemId => (k === STICKERS_PER_PAGE - 1 ? 'wild' : faces[k % faces.length]);
    const cells = Array.from({ length: STICKERS_PER_PAGE }, (_, k) => {
      const id = page * STICKERS_PER_PAGE + k;
      return { k, id, c: STICKER_CELL(k), owned: game.stickerOwned(id), armed: this.armedSticker === id, need: STICKER_STARS[k], doll: pick(k),
        pop: REDUCED ? 1 : easeOutBack(clamp01((this.pageT - k * 0.05) / 0.24)), sc: this.btnScale(`sticker_${k}`) };
    });
    const at = (x: typeof cells[number], draw: () => void) => {
      const cx = x.c.x + x.c.w / 2, cy = x.c.y + x.c.h / 2;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(x.pop * x.sc, x.pop * x.sc); ctx.translate(-cx, -cy);
      draw();
      ctx.restore();
    };
    // 1) 矢量层
    this.drawRoundBtn(BACK_BTN, 'back', 'stickerBack');
    this.drawCoinPill(CONFIG.W - 58, 42, game.coins);
    this.washiTape(CONFIG.W / 2, 78, 150, 20, 0.03, ch.tape);
    if (page > 0) this.drawRoundBtn(PAGE_BTN(-1), 'prev', 'stickerPrev');
    if (page < game.visibleStickerPages - 1) this.drawRoundBtn(PAGE_BTN(1), 'next', 'stickerNext');
    this.card(24, 140, CONFIG.W - 48, 300, 20);
    cells.forEach(x => at(x, () => {
      const { c, owned, armed } = x;
      ctx.roundRect(c.x, c.y, c.w, c.h, 14);
      if (owned) this.fillStroke(PAL.cream, 1.8);
      else if (armed) {
        ctx.fillStyle = PAL.butter; ctx.fill();
        ctx.lineWidth = 2.2; ctx.strokeStyle = PAL.coral; ctx.stroke();
      } else {
        ctx.fillStyle = PAL.track; ctx.fill();
        ctx.setLineDash([4, 4]); ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(107,74,58,0.45)'; ctx.stroke();
        ctx.setLineDash([]);
      }
      if (owned) this.washiTape(c.x + c.w / 2, c.y + 4, 36, 10, (x.k % 2 ? 0.12 : -0.1), PAL.mint);
      if (!owned) {
        this.starPath(c.x + c.w / 2 - 14, c.y + 86, 6);
        this.fillStroke(PAL.gold, 1.2);
        this.card(c.x + 10, c.y + 96, c.w - 20, 16, 8, armed ? PAL.coral : PAL.butter, 1);
      }
    }));
    // 2) 精灵层：拥有的贴纸是开心团子，没拥有的是灰色剪影
    cells.forEach(x => at(x, () => {
      const { c, owned, doll } = x;
      ctx.save();
      ctx.translate(c.x + c.w / 2, c.y + (owned ? 56 : 48));
      if (!owned) ctx.globalAlpha *= 0.28;
      if (owned && !REDUCED) ctx.rotate(Math.sin(t * 2 + x.k) * 0.06);
      ctx.sprite(`dolls/${doll}-${owned ? 'happy' : 'normal'}`, { scale: 26 / REF_R });
      ctx.restore();
    }));
    // 3) 文字层
    this.label('贴纸册', 110, 43, { size: 20, weight: 800 });
    this.label(`第 ${page + 1} 页 · ${chapterTitleName(page)}`, CONFIG.W / 2, 98, { size: 20, weight: 800 });
    this.label(`本章星星 ${stars} / ${CHAPTER_SIZE * 3} · 已收集 ${game.stickerCount} 张`, CONFIG.W / 2, 124, { size: 12, weight: 600, color: PAL.ink2 });
    cells.forEach(x => at(x, () => {
      const { c, owned, armed, need, doll } = x;
      if (owned) this.label(doll === 'wild' ? '彩虹贴纸' : ITEMS[doll].name, c.x + c.w / 2, c.y + 100, { size: 11, weight: 800 });
      else {
        this.label(`${need}`, c.x + c.w / 2 + 2, c.y + 86.5, { size: 12, weight: 800, align: 'left' });
        this.label(armed ? '再点确认' : `或 ${ECONOMY.stickerPrice} 币换`, c.x + c.w / 2, c.y + 104.5, { size: 10.5, weight: 800, color: armed ? PAL.btnInk : PAL.ink });
      }
    }));
    const { prop, n } = ECONOMY.pageReward;
    this.label(claimed ? '这一页的奖励已领取' : `贴满这一页送 ${PROPS[prop].name} ×${n}`, CONFIG.W / 2, 452, { size: 12, weight: 700, color: done && !claimed ? PAL.scoreInk : PAL.ink2 });
    ctx.save();
    if (!done || claimed) ctx.globalAlpha = 0.45;
    this.drawButton({ ...BTN.stickerClaim, label: claimed ? '已领取' : '领取整页奖励' }, done && !claimed, 'stickerClaim');
    ctx.restore();
    this.drawButton(BTN.stickerBack, false, 'stickerBackBtn');
  }

  /** 存钱罐：过关时一部分金币存进来，攒够后看广告砸开全部到账 */
  private drawPiggyPanel(): void {
    const { ctx, game } = this;
    const t = game.pondT;
    const n = game.piggy;
    const ratio = clamp01(n / CONFIG.piggyCap);
    const ready = game.piggyReady;
    ctx.save();
    this.panelIn(310);
    this.card(36, 130, CONFIG.W - 72, 390, 24);
    this.washiTape(CONFIG.W / 2, 132, 110, 24, 0.04, PAL.blush);
    // 小猪：卷卷小尾巴 + 身体 + 腮红 + 鼻子 + 耳朵 + 投币口，攒满时轻轻摇晃
    ctx.save();
    ctx.translate(CONFIG.W / 2, 262);
    if (ready && !REDUCED) ctx.rotate(Math.sin(t * 6) * 0.05);
    // 卷尾
    ctx.beginPath();
    ctx.arc(-68, 2, 7, -Math.PI * 0.6, Math.PI * 1.1);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.berry; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 6, 62, 50, 0, 0, 7);
    this.fillStroke(PAL.blush, 2.4);
    [[-30, -36], [26, -38]].forEach(([ex, ey]) => {
      ctx.beginPath(); ctx.moveTo(ex - 10, ey + 10); ctx.lineTo(ex, ey - 6); ctx.lineTo(ex + 10, ey + 10); ctx.closePath();
      this.fillStroke(PAL.berry, 2);
    });
    // 萌萌腮红
    ctx.beginPath(); ctx.ellipse(22, 8, 8, 5, 0, 0, 7);
    ctx.fillStyle = 'rgba(240,126,143,0.38)'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(48, 10, 16, 14, 0, 0, 7);
    this.fillStroke(PAL.berry, 2);
    [[44, 10], [53, 10]].forEach(([nx, ny]) => { ctx.beginPath(); ctx.arc(nx, ny, 2.4, 0, 7); ctx.fillStyle = PAL.ink; ctx.fill(); });
    ctx.beginPath(); ctx.arc(10, -8, 4, 0, 7); ctx.fillStyle = PAL.ink; ctx.fill();
    ctx.roundRect(-22, -42, 30, 7, 3.5); ctx.fillStyle = PAL.ink; ctx.fill();
    [[-34, 50], [26, 50]].forEach(([lx, ly]) => { ctx.roundRect(lx, ly, 14, 14, 4); this.fillStroke(PAL.berry, 2); });
    ctx.restore();
    // 进度条 + 200 可砸门槛刻度文字
    this.card(72, 340, CONFIG.W - 144, 18, 9, PAL.track, 1);
    if (ratio > 0) { ctx.roundRect(74, 342, (CONFIG.W - 148) * ratio, 14, 7); ctx.fillStyle = PAL.gold; ctx.fill(); }
    const markX = 74 + (CONFIG.W - 148) * (CONFIG.piggyOpenMin / CONFIG.piggyCap);
    ctx.beginPath(); ctx.moveTo(markX, 336); ctx.lineTo(markX, 362);
    ctx.lineWidth = 2; ctx.strokeStyle = PAL.scoreInk; ctx.stroke();
    this.label(`${CONFIG.piggyOpenMin} 可砸`, markX, 329, { size: 9.5, weight: 800, color: PAL.scoreInk });
    this.label('存钱罐', CONFIG.W / 2, 176, { size: 26, weight: 800 });
    this.label(n >= CONFIG.piggyCap ? '存钱罐满啦，快砸开把金币领走！' : `每次过关多存 ${Math.round(CONFIG.piggyRate * 100)}% 金币，最多存 ${CONFIG.piggyCap}`,
      CONFIG.W / 2, 202, { size: 12, weight: n >= CONFIG.piggyCap ? 800 : 600, color: n >= CONFIG.piggyCap ? PAL.coral : PAL.ink2 });
    this.label(`${n} / ${CONFIG.piggyCap}`, CONFIG.W / 2, 384, { size: 16, weight: 800, color: PAL.scoreInk });
    ctx.save();
    if (!ready) ctx.globalAlpha = 0.45;
    this.drawButton({
      ...BTN.piggyOpen,
      icon: ready ? 'tv' : undefined,
      label: ready ? '看广告砸开' : `攒到 ${CONFIG.piggyOpenMin} 可砸开`,
    }, ready, 'piggyOpen');
    ctx.restore();
    this.drawButton(BTN.piggyClose, false, 'piggyClose');
    ctx.restore();
  }

  /** 小卖部：关后是 3 条随机折扣报价，选关页进来是 5 种道具原价常驻（都带广告免费领 1 个） */
  private drawShop(): void {
    const { ctx, game } = this;
    this.card(24, 70, 327, 530, 22);
    this.washiTape(CONFIG.W / 2, 72, 110, 24, -0.03, PAL.coral);
    this.label('小卖部', CONFIG.W / 2, 108, { size: 24, weight: 800 });
    this.drawCoinPill(CONFIG.W - 36, 108, game.coins);
    const inv = game.props;
    const hub = game.shopFrom === 'hub';
    const count = game.shopOffers.length;
    game.shopOffers.forEach((offer, i) => {
      const c = SHOP_CARD(i, count);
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
      this.label(`${def.name}（持有 ${inv[offer.id] ?? 0}）`, c.x + 72, cy - 14, { size: 15, weight: 800, align: 'left' });
      this.label(def.desc, c.x + 72, cy + 10, { size: 11, weight: 600, color: PAL.ink2, align: 'left' });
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
        // 常驻货架没有折扣角标，价格胶囊垂直居中；关后货架价格在右下、折扣角标在右上
        const py = hub ? cy - 14 : c.y + c.h - 44;
        this.card(c.x + c.w - 78, py, 64, 28, 14, PAL.butter, 2);
        this.label(`${offer.price}币`, c.x + c.w - 46, py + 15, { size: 13, weight: 800 });
      }
      ctx.restore();
    });
    if (!game.shopAdUsed) this.drawButton(BTN.shopAd, false, 'shopAd');
    this.drawButton({ ...BTN.shopStart, label: hub ? '返回选关' : `开始第 ${game.nextLevelIdx + 1} 关` }, true, 'shopStart');
  }
}
