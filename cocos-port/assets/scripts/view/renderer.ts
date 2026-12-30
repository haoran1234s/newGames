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
  ClawGame, CONFIG, CAMPAIGN_COUNT, ITEMS, PROPS, PROP_IDS, DOLL_IDS, MODS, SIGN_REWARDS, BOOSTS, BOOST_IDS, ECONOMY,
  chapterName, voyageFor, themeIndex, SEAS, GATE_Y, LANDMARKS, LANDMARK_LEVELS,
  CHAPTER_ROSTERS, CHAPTER_BLUEPRINTS, newDollsOf, getLevelDef, rulesForLevel, DOLL_COLOR, RULES,
  STICKERS_PER_PAGE, STICKER_STARS, DAILY_UNLOCK_LEVEL, SHAKE_MAX, MemoryStorage, stashX, GUESTS,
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
import { drawHomeMute, HomeView, HOME_MUTE, HOME_START, HOME_START_TIME, homeMuteTop } from './home-view';
import type { HomeLoadingState, HomeMenuBadges } from './home-view';
import { PAGE_BLEED, paperBackdrop, rounded, uiShell } from './ui-shell';
import {
  HUD_FRAME, POND_SHIFT_Y, PLAY_RAIL_Y, TOOL_COLORS, TOOL_FRAME, TRAY_CENTER_Y, TRAY_FRAME,
  clawLayoutLift, deliveryOffset, trayCenterX, trayOffsetX, trayOffsetY,
} from './play-layout';
import {
  CHAPTER_SIZE, CHAPTER_H, MAP_H, MAP_BOTTOM_PAD, MAP_STEP,
  visibleChaptersForUnlock, mapHeightForChapters, createMapLayout, mapNodeAt, mapGroupBase,
} from './map-layout';
export { CHAPTER_SIZE, MAP_H };

/* ------------------------------ 缓动与工具 ------------------------------ */
const easeInCubic = (t: number) => t * t * t;
const easeOutQuart = (t: number) => 1 - (1 - t) ** 4;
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
/** 粒子上限（小游戏端收敛至 72，防止高连击与爆炸下矢量三角化与 GC 掉帧） */
const MAX_PARTICLES = 140;
const MAX_PARTICLES_WECHAT = 72;

/** 原地紧凑回收数组，避免 60FPS 帧循环中 .filter() 反复分配临时数组触发小游戏 GC 抖动 */
function compactInPlace<T>(arr: T[], keep: (item: T) => boolean): void {
  let write = 0;
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    if (keep(item)) arr[write++] = item;
  }
  arr.length = write;
}
const WIN_CARD_AT = 0.35;
const WIN_DOLLS_AT = 0.6;
const WIN_CONFETTI_AT = 0.9;
const WIN_STAR_TIMES = [0.96, 1.16, 1.36] as const;
const WIN_REWARDS_AT = 1.5;
const WIN_SETTLED_AT = 2.2;
const WIN_STARS = [[-63, 265, 23], [0, 253, 30], [63, 265, 23]] as const;
const CARGO_SPRITES: Readonly<Record<string, string>> = {
  信件: 'mail', 请帖: 'mail', 门票: 'mail', 邮戳: 'stamp', 印章: 'stamp',
  珍珠: 'pearl', 露珠: 'pearl', 音符: 'notes', 八音盒: 'notes',
  灯笼: 'lantern', 花灯: 'lantern', 营灯: 'lantern', 灯芯: 'lantern',
  蛋糕: 'cake', 点心: 'cake', 钥匙: 'key', 发条: 'key',
  花环: 'wreath', 花冠: 'wreath', 星星: 'star', 星图: 'star', 雪花: 'snow',
  蜂蜜: 'honey', 果冻: 'jelly', 积木: 'block', 飞机: 'plane',
  花苞: 'bud', 幼苗: 'sprout', 彩旗: 'flag',
};

const PAUSE_PANEL = { x: 27, y: 155, w: 321, h: 355 };
const WIN_PANEL = { x: 27, y: 139, w: 321, h: 411 };
const FAIL_PANEL = { x: 26, y: 122, w: 323, h: 487 };

/** 关键时刻人声的打断等级；普通鼓励用档位 1–5。过关与压哨同级，互不打断。 */
const MAJOR_VOICE_RANK: Readonly<Record<string, number>> = { phew: 10, fever: 11, justintime: 12, welldone: 12 };
/** 词条标签的色点颜色 */
const MOD_COLOR: Record<ModId, string> = {
  tide: PAL.mintSpark, current: PAL.lavender, school: PAL.blush, golden: PAL.gold, fog: '#D9DDE8',
};
/** 开局说明弹框的一行说明 */
interface IntroRow { head: string; text: string }
const INTRO_COLORS = [PAL.mint, PAL.butter, PAL.blush, PAL.lavender];
const CODEX_TILE_COLORS: readonly string[] = [PAL.mint, PAL.butter, PAL.blush, PAL.lavender, PAL.gold, PAL.track, PAL.coral];
const LEVEL_ROW_SHELLS: Readonly<Record<string, string>> = {
  [PAL.mint]: 'mint', [PAL.butter]: 'butter', [PAL.blush]: 'pink', [PAL.lavender]: 'lavender', [PAL.honey]: 'honey',
};
const LEVEL_BUTTON_SHELLS: Readonly<Record<string, string>> = {
  hubPlay: 'continue', hubDaily: 'daily', introStart: 'intro-start', prepStart: 'prep-start', prepClose: 'prep-back',
};
/** 迷雾颜色 */
const FOG_COLOR = '#EEF1F6';
const STICKER_ARM_TIME = 2.5;
/** 订单关 HUD：第 i 张订单小票的左边缘 x */
const ORDER_CHIP_X = (i: number) => 92 + i * 56;
/** 估算一行文字的宽度（中日韩字符约 1.05 个字宽，其余约 0.6 个字宽；零 Array.from 分配且正确处理代理对） */
const textW = (s: string, size: number): number => {
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) {
      w += size * 1.05;
      i++;
    } else {
      w += code > 255 ? size * 1.05 : size * 0.6;
    }
  }
  return w;
};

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
  /** 最后一格凑三，或消除解除了满槽危机 */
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
  /** 人声档位：档位更高的印章可打断正在播放的低档鼓励 */
  tier?: number;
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
  precise?: boolean;
  /** 碰壁 Q 弹：计时、墙面法线角度、回弹幅度 */
  wallT: number; wallAng: number; wallAmp: number;
}
/** 多阶段漫画风红色爆炸动画 */
interface ExplosionFx { x: number; y: number; r: number; t: number; dur: number; seed: number }

/** 按钮（坐标与原型一致，点击判定共用） */
export interface Button { x: number; y: number; w: number; h: number; label: string; icon?: 'tv' }
export const PROFILE_BTN = {
  home: { x: 19, y: 633, w: 73, h: 22, label: '我的信息' },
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
  x: 46 + index % 4 * 73, y: 186 + Math.floor(index % AVATARS_PER_PAGE / 4) * 86, w: 64, h: 72,
});
/** 矩形点击区域 */
export interface Rect { x: number; y: number; w: number; h: number }
/** 第 i 个局内道具按钮矩形（5 件套横向等距排布） */
export const PROP_BTN = (i: number): Rect => ({ x: 23 + i * 67.5, y: 592, w: 61, h: 46 });
const PROP_POPUP_PANEL: Rect = { x: 26, y: 322, w: 323, h: 231 };
export const PROP_POPUP = {
  panel: PROP_POPUP_PANEL,
  close: { x: 298, y: 329, w: 44, h: 44 },
  cancel: { x: 49, y: 502, w: 91, h: 35 },
  confirm: { x: 151, y: 502, w: 175, h: 36 },
} as const;
export const PROP_POPUP_USE = '使用';
export const PROP_POPUP_REWARD = '看广告并使用';
const PROP_SHORT: Record<PropId, string> = {
  power: '强力抓', shuffle: '幸运洗牌', undo: '智能暂存', wand: '魔法棒', hammer: '全屏清障',
};

interface PropPopup {
  id: PropId;
  empty: boolean;
  text: readonly TextRun[];
  geometryKey: string;
}

const PROP_POPUP_TITLE: TextOpts = { size: 24, weight: 800, color: PAL.ink };
const PROP_POPUP_DESC: TextOpts = { size: 12, weight: 600, color: PAL.ink2 };
const PROP_POPUP_STOCK: TextOpts = { size: 12, weight: 800, color: PAL.ink };
const PROP_POPUP_EMPTY: TextOpts = { size: 12, weight: 800, color: PAL.danger };
const PROP_POPUP_CANCEL: TextOpts = { size: 14, weight: 800, color: PAL.ink };
const PROP_POPUP_ACTION: TextOpts = { size: 15, weight: 800, color: PAL.btnInk };
/** 智能暂存区第 i 格的点击矩形（与槽位格同尺寸） */
export const STASH_SLOT = (i: number): Rect => ({ x: stashX(i) - 20, y: CONFIG.stashY + POND_SHIFT_Y - 21, w: 40, h: 42 });
/** 暂存区整块托盘矩形（有暂存团子时拦截其范围内点击，防点到空格误放钩） */
export const STASH_BOX: Rect = {
  x: stashX(0) - 28,
  y: CONFIG.stashY + POND_SHIFT_Y - 41,
  w: stashX(CONFIG.stashSlots - 1) - stashX(0) + 56,
  h: 70,
};
/** 局前准备卡第 i 项加成的勾选行（3 格等距排布，与开始按钮留出清晰间距） */
export const PREP_BOOST = (i: number): Rect => ({ x: 47, y: 268 + i * 51, w: 281, h: 48 });
/** 局内暂停圆章：HUD 卡片里倒计时圆盘右边（对局进行中静音章收进暂停卡片） */
export const PAUSE_BTN: Rect = { x: 326, y: 50, w: 26, h: 29 };
/** 暂停圆章的点击区域（比画出来的圆章大一圈，好点中） */
export const PAUSE_HIT: Rect = { x: 321, y: 42, w: 37, h: 45 };
const VOLUME_STEPS = ['关', '低', '中', '高'] as const;
const VOLUME_ROWS = [
  { channel: 'music', label: '音乐', color: PAL.mint },
  { channel: 'effects', label: '音效', color: PAL.blush },
] as const;
/** HUD 倒计时圆盘圆心 x（右边让给暂停圆章） */
const TIMER_X = 293;
// 滑轨与爪尖之间的提示栏。双词条左右分列，水面和暂存区始终留给团子。
const TAG_Y = 158, TAG_H = 20, TAG_LEFT = 21, TAG_RIGHT = CONFIG.W - TAG_LEFT;
const RULE_WIDTH = 174, MOD_WIDTH = TAG_RIGHT - TAG_LEFT - RULE_WIDTH - 6;
/** 左上角圆章：选关页回首页 / 图鉴页回选关页 */
export const BACK_BTN: Rect = { x: 13, y: 24, w: 36, h: 36 };
/**
 * 手账静音章矩形：大厅类页面在右上角；结算面板沿用局内右上角；暂停时在暂停卡片右上角；
 * 对局进行中不显示（返回 null，位置让给暂停圆章）
 */
export const MUTE_BTN = (scene: SceneName, paused = false): Rect | null => {
  if (scene === 'garden') return { x: 324, y: 28, w: 30, h: 30 };
  if (scene === 'play') return paused ? { x: 302, y: 167, w: 30, h: 30 } : null;
  if (scene === 'win') return { x: 302, y: 155, w: 30, h: 30 };
  if (scene === 'fail') return { x: 305, y: 133, w: 30, h: 30 };
  return { x: 326, y: 24, w: 36, h: 36 };
};
/** 小卖部第 i 张报价卡片矩形（n 为货架上的报价数：关后 3 张大卡，常驻货架 5 张紧凑卡） */
export const SHOP_CARD = (i: number, n = 3): Rect => (
  { x: 36, y: 145 + i * (n > 3 ? 70 : 117), w: 303, h: n > 3 ? 57 : 93 }
);
export const SHOP_AD = (hub: boolean): Button => ({ ...BTN.shopAd, y: hub ? 507 : 517 });
export const COLLECTION_BACK: Rect = { x: 19, y: 28, w: 30, h: 30 };
export const CODEX_PAGE_BTN = (dir: -1 | 1): Rect => ({ x: dir < 0 ? 25 : 320, y: 82, w: 27, h: 27 });
export const ALBUM_PAGE_BTN = (dir: -1 | 1): Rect => ({ x: dir < 0 ? 23 : 325, y: 137, w: 27, h: 27 });

export const BTN: Record<string, Button> = {
  start: HOME_START,
  hubPlay: { x: 17, y: 539, w: 213, h: 39, label: '继续闯关' },
  hubDaily: { x: 240, y: 539, w: 118, h: 39, label: '每日挑战' },
  stickerClaim: { x: 97, y: 520, w: 181, h: 37, label: '领取整页奖励' },
  piggyOpen: { x: 57, y: 393, w: 261, h: 46, label: '看广告砸开' },
  piggyClose: { x: 117, y: 463, w: 141, h: 35, label: '关闭' },
  failShare: { x: 171, y: 516, w: 142, h: 34, label: '分享求助 · 送暂存' },
  pauseResume: { x: 61, y: 338, w: 253, h: 48, label: '继续游戏' },
  pauseRetry: { x: 61, y: 405, w: 122, h: 37, label: '重新开始' },
  pauseLevels: { x: 192, y: 405, w: 122, h: 37, label: '返回选关' },
  signClaim: { x: 57, y: 416, w: 261, h: 48, label: '签到领取' },
  signClose: { x: 119, y: 484, w: 137, h: 36, label: '关闭' },
  next: { x: 58, y: 403, w: 259, h: 47, label: '下一关' },
  retry: { x: 58, y: 466, w: 125, h: 35, label: '重玩本关' },
  winShare: { x: 192, y: 466, w: 125, h: 35, label: '分享战绩' },
  winMenu: { x: 97.5, y: 510, w: 180, h: 34, label: '返回选关' },
  revive: { x: 53, y: 390, w: 269, h: 44, label: '看广告复活' },
  failRetry: { x: 62, y: 454, w: 251, h: 40, label: '重新开始' },
  failMenu: { x: 62, y: 516, w: 95, h: 34, label: '选关' },
  shopAd: { x: 69, y: 507, w: 237, h: 35, label: '看广告免费领 1 个' },
  shopStart: { x: 47, y: 580, w: 281, h: 47, label: '开始下一关' },
  rescueWand: { x: 63, y: 338, w: 249, h: 37, label: '用魔法棒消一组' },
  prepStart: { x: 51, y: 451, w: 273, h: 48, label: '开始' },
  prepClose: { x: 119, y: 516, w: 137, h: 34, label: '返回' },
};
/* ---------------------- 选关页（纵向溯流地图）几何 ---------------------- */
/** 正式航线总章数，远航按当前进度逐步展开。 */
export const CHAPTER_COUNT = Math.ceil(CAMPAIGN_COUNT / CHAPTER_SIZE);
/** 选关页右上角常驻奖杯圆章（紧贴乐园小屋下方，不遮挡顶栏与小屋） */
export const RANK_BTN: Rect = { x: 297, y: 222, w: 42, h: 42 };
type MapTicketState = 'locked' | 'current' | 'passed';
type MapTicket = { x: number; y: number; w: number; h: number; state: MapTicketState };
const MAP_TICKET_SIZE: Record<MapTicketState, { w: number; h: number }> = {
  locked: { w: 63, h: 31 },
  current: { w: 102, h: 38 },
  passed: { w: 59, h: 31 },
};
/** 地图坐标 y 属于第几章 */
const chapterAtY = (y: number, mapH: number, maxChapters: number): number =>
  clamp(Math.floor((mapH - MAP_BOTTOM_PAD - y + MAP_STEP / 2) / CHAPTER_H), 0, Math.max(0, maxChapters - 1));
/** 「回到当前关」浮钮（当前关滚出视野时出现在右下角） */
const MAP_CUR_BTN: Rect = { x: 262, y: 476, w: 82, h: 25 };
/** 选关页底栏入口（加新入口：这里加一项，并在 game-view 的点击分发里接上） */
export type HubTabKey = 'shop' | 'codex' | 'sign' | 'stickers' | 'piggy';
export const HUB_TABS: { key: HubTabKey; label: string }[] = [
  { key: 'shop', label: '小卖部' }, { key: 'stickers', label: '贴纸册' }, { key: 'piggy', label: '存钱罐' },
  { key: 'codex', label: '图鉴' }, { key: 'sign', label: '签到' },
];
/** 底栏第 i 个入口的矩形（一行等分；图标在上、文字在下） */
const HUB_TAB = (i: number): Rect => ({ x: 17 + i * 69, y: 593, w: 64, h: 52 });
const MAP_TAB_COLORS = ['#F7D79C', '#FFB0BA', '#FFE390', '#BDE5D9', '#D6C8F3'];
const DEFAULT_MAP_LAYOUT = createMapLayout(CONFIG.H, MAP_H);
type MapLayout = typeof DEFAULT_MAP_LAYOUT;

function mapControlsFor({ topOffset, bottomOffset }: MapLayout) {
  const shift = <T extends Rect>(r: T, y: number): T => ({ ...r, y: r.y + y });
  return {
    back: shift({ x: 19, y: 28, w: 30, h: 30 }, topOffset),
    mute: shift({ x: 324, y: 28, w: 30, h: 30 }, topOffset),
    rank: shift(RANK_BTN, topOffset),
    current: shift(MAP_CUR_BTN, bottomOffset),
    play: shift(BTN.hubPlay, bottomOffset),
    daily: shift(BTN.hubDaily, bottomOffset),
    tabs: HUB_TABS.map((_, i) => shift(HUB_TAB(i), bottomOffset)),
  };
}
/** 贴纸册：第 k 张贴纸格子（上 3 下 2） */
export const STICKER_CELL = (k: number): Rect => (
  { x: k < 3 ? 40 + k * 100 : k === 3 ? 89 : 190, y: k < 3 ? 223 : 356, w: 94, h: 111 }
);
/** 签到卡片里第 i 天的格子（上排 4 格、下排 3 格，最后一天是双倍宽的大奖格） */
export const SIGN_CELL = (i: number): Rect => (
  { x: 42 + (i % 4) * 74, y: 216 + Math.floor(i / 4) * 90, w: i === SIGN_REWARDS.length - 1 ? 139 : 65, h: 76 }
);
/** 图鉴每页卡片数（两列六行） */
export const CODEX_PER_PAGE = 12;
/** 图鉴本页第 i 张卡片的矩形（两列） */
const CODEX_CELL = (i: number): Rect => ({ x: 20 + (i % 2) * 173, y: 124 + Math.floor(i / 2) * 87, w: 163, h: 70 });

/** 章节池塘主题素材 */
export interface PondTheme {
  tint: string | null;
  sticker: string;
}
/** 10 大章节的池塘水体主题（按章节下标循环） */
export const POND_THEMES: readonly PondTheme[] = [
  { tint: null,                 sticker: 'pond/sticker-beach' },
  { tint: 'pond/tint-creek',     sticker: 'pond/sticker-creek' },
  { tint: 'pond/tint-lotus',     sticker: 'pond/sticker-lotus' },
  { tint: 'pond/tint-ice',       sticker: 'pond/sticker-ice' },
  { tint: 'pond/tint-vortex',    sticker: 'pond/sticker-vortex' },
  { tint: 'pond/tint-night',     sticker: 'pond/sticker-night' },
  { tint: 'pond/tint-pier',      sticker: 'pond/sticker-pier' },
  { tint: 'pond/tint-tide',      sticker: 'pond/sticker-tide' },
  { tint: 'pond/tint-star',      sticker: 'pond/sticker-star' },
  { tint: 'pond/tint-carnival',  sticker: 'pond/sticker-carnival' },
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
  { id: 'bubble', name: ITEMS.bubble.name, tag: '障碍', tagColor: PAL.track, lines: ['钩子碰到会被弹回', '全屏清障能敲掉'] },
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
  private fuseSparkAcc = 0;
  private praise: PraiseBanner | null = null;
  /** 中文连击文案只显示次数，按实际播出的英文短句去重。 */
  private lastPraiseVoice = '';
  private praiseVoiceCooldown = 0;
  /** 最近一句播出的鼓励等级，仅在它仍在播放时参与冷却绕过判断。 */
  private praiseVoiceRank = 0;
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
  private renderedMusic = -1;
  private renderedEffects = -1;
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
  private lastMapScene = '';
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
  homeAudioOpen = false;
  private signMuteTop = HOME_MUTE.y;
  private playHudTop = HUD_FRAME.y;
  private capsuleBottom: number | null = null;
  private readonly maxParticles: number;
  private readonly sortedItemsBuf: PondItem[] = [];
  private readonly wantedCounts = new Map<ItemId, number>();
  private readonly wantedSet = new Set<ItemId>();
  private propBarTextCache?: { key: string; runs: TextRun[] };
  private codexTextCache?: { key: string; runs: TextRun[] };
  profile: PlayerProfile | null = null;
  profileOpen = false;
  profileAvatarPicker = false;
  profileAvatarPage = 0;
  profileBusy = false;
  profileWeChat = false;
  profileAvatar: SpriteFrame | null = null;

  /** 首页「我的信息」胶囊：全面屏时顺应底部安全区温和下移，拉出与进度胶囊的呼吸间距并避开 Home 条 */
  get profileHomeButton(): Button {
    if (this.mapLayout.bottomOffset <= 0) return PROFILE_BTN.home;
    const y = Math.min(680, PROFILE_BTN.home.y + Math.round(this.mapLayout.bottomOffset * 0.7));
    return { ...PROFILE_BTN.home, y };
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
    this.maxParticles = preferClips ? MAX_PARTICLES_WECHAT : MAX_PARTICLES;
    this.home = new HomeView(ctx);
    const store = storage ?? new MemoryStorage();
    this.garden = new GardenView(ctx, game, this, store);
    this.ruleView = new RuleView(ctx, game);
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
    const isStaticSubscene = scene === 'shop' || scene === 'stickers' || scene === 'prep'
      || scene === 'sign' || scene === 'piggy'
      || (scene === 'play' && this.game.paused && this.pauseT >= 0.35);
    if (scene !== 'menu' && scene !== 'levels' && !isStaticSubscene) return false;
    if (scene !== this.prevScene || this.sceneT < 0.5 || this.sceneFadeT > 0 ||
        this.game.shake > 0 || this.btnKick.size || this.toast ||
        this.particles.length || this.rings.length || this.texts.length) return false;
    if (scene === 'shop' && (this.displayCoins !== this.prevCoins || this.shopStampT.some(t => t < 0.45))) return false;
    if (scene === 'stickers' && (this.pageT < 0.45 || this.stickerArm !== null)) return false;
    if (isStaticSubscene) return true;
    return scene === 'menu' || (!this.mapDragging && this.mapTarget === null && !this.mapVel &&
      this.displayCoins === this.prevCoins && !this.garden.animatingHouse);
  }

  get isIdle(): boolean {
    return this.canRetainFrame && !this.renderDirty && this.renderedMute === this.sfx.muted
      && this.renderedMusic === this.sfx.musicVolume && this.renderedEffects === this.sfx.effectsVolume;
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
    return g.scene === 'play' && !g.paused && !g.intro && g.clearT <= 0
      && (!g.crisis || (this.pendingProp?.empty && ClawGame.isRescueProp(this.pendingProp.id)))
      ? this.pendingProp : null;
  }

  openPropPopup(id: PropId, count: number): void {
    const empty = count <= 0;
    const { panel, cancel, confirm } = PROP_POPUP;
    const { name } = PROPS[id];
    const desc = this.game.propPreview(id);
    const stock = empty ? `本局还可看广告使用 ${this.game.propAdsLeft} 次` : `剩余 ${count} 个`;
    const cx = CONFIG.W / 2;
    this.pendingProp = { id, empty, geometryKey: this.propPopupGeometryKey(id, empty), text: [
      { text: name, x: cx, y: panel.y + 40, options: PROP_POPUP_TITLE },
      { text: desc, x: cx, y: panel.y + 127, options: { ...PROP_POPUP_DESC, size: Math.min(12, 12 * 280 / textW(desc, 12)) } },
      { text: stock, x: cx, y: panel.y + 154, options: empty ? PROP_POPUP_EMPTY : PROP_POPUP_STOCK },
      { text: '取消', x: cancel.x + cancel.w / 2, y: cancel.y + cancel.h / 2 + 1, options: PROP_POPUP_CANCEL },
      { text: empty ? PROP_POPUP_REWARD : PROP_POPUP_USE, x: confirm.x + confirm.w / 2,
        y: confirm.y + confirm.h / 2 + 1, options: PROP_POPUP_ACTION },
    ] };
    this.invalidate();
  }

  closePropPopup(): void {
    if (!this.pendingProp) return;
    this.pendingProp = null;
    this.ctx.releaseTextBatch('prop-popup');
    this.invalidate();
  }

  private propPopupGeometryKey(id: PropId, empty: boolean): string {
    return `prop-popup-${id}-${empty}-${this.mapLayout.screenTop}-${this.mapLayout.screenBottom}-${this.playHudTop}`;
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

  /** 结算页次级按钮（重玩 / 分享 / 返回选关）是否已渐显；动画前 1.8s 点屏幕只跳动画不误触 */
  get winGardenButton(): Rect | null {
    const game = this.game;
    return game.scene === 'win' && game.levelIdx === 0 && !game.daily && game.lastWinDelta?.firstClear && game.gardenNew
      ? { x: 67.5, y: 560, w: 240, h: 38 } : null;
  }

  get winButtonsReady(): boolean {
    return this.game.scene !== 'win' || REDUCED || this.winSkipped || (this.prevScene === 'win' && this.sceneT >= 1.8);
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
    if (this.game.scene === 'win' && this.winTime < WIN_CARD_AT) return null;
    if (this.game.scene === 'garden' && (this.garden.residenceOpen || this.garden.evolving)) return null;
    if (this.game.scene === 'sign') {
      const anchor = this.game.hubReturnScene === 'menu' ? this.homeMute : this.mapControls.mute;
      const y = this.game.hubReturnScene === 'menu' ? this.signMuteTop : Math.max(anchor.y, this.signMuteTop);
      return { ...anchor, y: y > 86 ? Math.max(558, y) : y };
    }
    if (this.hasMenuBackdrop) return this.homeMute;
    const capBottom = this.capsuleBottom;
    if (this.game.scene === 'shop' || this.game.scene === 'codex' || this.game.scene === 'stickers') {
      // 微信短屏右上胶囊覆盖顶栏时，静音章迁至左上角返回钮右侧，完全让出胶囊区
      return capBottom !== null && capBottom + 6 > 28
        ? { x: 56, y: 28, w: 30, h: 30 }
        : { x: 324, y: 28, w: 30, h: 30 };
    }
    if (this.game.scene === 'garden') {
      if (!this.garden.inWorkshop) return this.garden.journalMuteRect;
      if (capBottom !== null && capBottom + 6 > 28) {
        // 16:9 挖孔屏等高胶囊机型（capBottom > 58）切到左侧指南钮旁，彻底避免胶囊底边遮挡
        return capBottom + 6 > 64
          ? { x: 82, y: 63, w: 30, h: 30 }
          : { x: 324, y: Math.round(capBottom + 6), w: 30, h: 30 };
      }
      return { x: 324, y: 28, w: 30, h: 30 };
    }
    if (this.game.scene === 'rank') {
      return capBottom !== null && capBottom + 6 > 24
        ? { x: 238, y: 20, w: 30, h: 30 }
        : { x: 326, y: 24, w: 36, h: 36 };
    }
    return this.hasMapBackdrop ? this.mapControls.mute : MUTE_BTN(this.game.scene, this.game.paused);
  }
  private syncWeChatSafeControls(): void {
    this.homeMute.y = homeMuteTop(this.capsuleBottom, this.mapLayout.safeTop);
    this.garden.setCapsuleBottom(this.capsuleBottom);
    this.rank.setCapsuleBottom(this.capsuleBottom);
  }
  setHomeMuteTop(capsuleBottom: number | null): void {
    this.capsuleBottom = capsuleBottom;
    this.syncWeChatSafeControls();
    this.signMuteTop = capsuleBottom === null ? HOME_MUTE.y : capsuleBottom + 8;
    const top = capsuleBottom === null ? HUD_FRAME.y : clamp(capsuleBottom + 6, HUD_FRAME.y, 84);
    if (top !== this.playHudTop) {
      this.playHudTop = top;
      if (this.pendingProp) this.pendingProp.geometryKey = this.propPopupGeometryKey(this.pendingProp.id, this.pendingProp.empty);
      this.invalidate();
    }
  }
  private get playHudScale(): number {
    const railClearanceY = PLAY_RAIL_Y + POND_SHIFT_Y - 11;
    return Math.min(1, (railClearanceY - this.playHudTop) / (HUD_FRAME.h + 4));
  }
  private get playHudOffset(): number {
    return this.playHudTop - HUD_FRAME.y * this.playHudScale;
  }
  private playHudRect(rect: Rect): Rect {
    return { ...rect, y: this.playHudOffset + rect.y * this.playHudScale, h: rect.h * this.playHudScale };
  }
  get playPauseHit(): Rect { return this.playHudRect(PAUSE_HIT); }
  get playPauseButton(): Rect { return this.playHudRect(PAUSE_BTN); }

  /** 首页开场动画进行中 */
  get homeStarting(): boolean {
    return this.homeStartT >= 0;
  }

  get homeAudioButton(): Rect | null {
    if (this.game.scene !== 'menu' || this.profileOpen || this.homeStartT >= 0) return null;
    return { ...this.homeMute, x: this.homeMute.x + this.homeMute.w + 8 };
  }

  get homeAudioPanel(): Rect {
    return { x: this.homeMute.x, y: this.homeMute.y + 43, w: 224, h: this.sfx.muted ? 109 : 90 };
  }

  /** 首页浮层和暂停卡共用档位、点击区域和语义按钮。 */
  get volumeButtons() {
    const home = this.game.scene === 'menu' && this.homeAudioOpen && !!this.homeAudioButton;
    if (!home && !(this.game.scene === 'play' && this.game.paused)) return [];
    const left = home ? this.homeMute.x + 46 : 139;
    const top = home ? this.homeMute.y + 52 : 254;
    return VOLUME_ROWS.flatMap((row, j) => {
      const volume = row.channel === 'music' ? this.sfx.musicVolume : this.sfx.effectsVolume;
      const selected = Math.round(volume * (VOLUME_STEPS.length - 1));
      return VOLUME_STEPS.map((step, i) => ({
        ...row, step, selected: i === selected, value: i / (VOLUME_STEPS.length - 1),
        key: `${row.channel}_${i}`, x: left + i * 42, y: top + j * 37, w: 42, h: 35,
      }));
    });
  }
  setMapLayout(layout: MapLayout): void {
    this.invalidate();
    const nextH = this.mapHeight();
    const delta = nextH - this.trackedMapH;
    this.trackedMapH = nextH;
    const shift = this.mapLayout.focusY - layout.focusY;
    this.mapLayout = layout;
    this.home.setScreenBounds(layout);
    this.syncWeChatSafeControls();
    if (this.pendingProp) {
      const { id, empty } = this.pendingProp;
      this.pendingProp.geometryKey = this.propPopupGeometryKey(id, empty);
    }
    this.mapControls = mapControlsFor(layout);
    this.garden.setScreenBounds(layout);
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
  /** 「回到当前关」浮钮是否显示：当前关离阅读位置太远 */
  get showMapCurBtn(): boolean {
    const { y, h } = this.nodeOnScreen(this.mapCurIdx);
    return y + h / 2 < this.mapLayout.viewTop || y - h / 2 > this.mapLayout.footerTop;
  }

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
    const base = mapGroupBase(i, this.trackedMapH) - this.mapLayout.focusY;
    const topLimit = mapNodeAt(i, this.trackedMapH).y - this.mapLayout.viewTop - 48;
    const s = this.clampMapScroll(Math.min(base, topLimit));
    this.mapVel = 0;
    if (smooth && !REDUCED) {
      // 远距离回程只平滑滚动最后一屏，避免沿途瞬间请求几十张背景。
      this.mapScroll = clamp(this.mapScroll, s - CHAPTER_H, s + CHAPTER_H);
      this.mapTarget = s;
    } else { this.mapScroll = s; this.mapTarget = null; }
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
    if (this.mapTarget !== null || this.mapVel) this.invalidate();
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
  get stickerClaimLabel(): string {
    if (this.game.pageClaimed(this.stickerPage)) return '本页已领取';
    return this.game.pageDone(this.stickerPage) ? BTN.stickerClaim.label : '集齐贴纸后领取';
  }
  get failShareLabel(): string {
    return this.game.shareHelpRewardAvailable ? BTN.failShare.label : '分享求助';
  }
  get codexPg(): number { return this.codexPage; }

  get piggyActionLabel(): string {
    return this.game.piggyReady ? BTN.piggyOpen.label : `攒到 ${CONFIG.piggyOpenMin} 可砸开`;
  }

  get shopStartLabel(): string {
    return this.game.shopFrom === 'hub' ? '返回选关' : `开始第 ${this.game.nextLevelIdx + 1} 关`;
  }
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
        if (e.name === 'grab') this.deferReel();
        if (e.name === 'star') this.encourage('cool');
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
        const y = e.y + (e.preset === 'revive' ? trayOffsetY : POND_SHIFT_Y);
        if (e.preset === 'hammer') {
          this.hammers.push({ x: e.x, y, t: 0, dur: 0.38, hitDone: false });
          break;
        }
        this.burst(e.x, y, color, n, shape);
        if (e.preset === 'puffer') {
          this.explosions.push({ x: e.x, y, r: (e.item?.r ?? 18) * .8, t: 0, dur: 0.72, seed: Math.random() * 6.28 });
          this.flashStars.push({ x: e.x, y, maxR: 56, color: '#FFF4C2', life: 0.26, maxLife: 0.26 });
          this.burst(e.x, y, ['#FF4D5E', '#FF8F4C', '#FFD873', '#FFFFFF'], 12, 'star', 240);
          this.burst(e.x, y, ['#FF4D5E', '#E5394D', '#FFB3BD'], 8, 'dot', 180);
          this.addRipple(e.x, e.y);
        }
        break;
      }
      case 'ring': {
        const y = e.y + POND_SHIFT_Y;
        if (e.preset === 'puffer') {
          this.addRing(e.x, y, 78, '#E85C6F', 3.5);
          this.addRing(e.x, y, 56, '#FFD18D', 2.5);
          this.addRing(e.x, y, 35, '#FFFFFF', 2);
        } else if (e.preset === 'hammer') {
          // 交由 HammerStrike 砸落瞬间触发冲击波
        } else if (e.preset === 'magnet') {
          this.addRing(e.x, y, 70, PAL.coral, 3.5);
          this.addRing(e.x, y, 46, '#FFFFFF', 2.5);
        } else if (e.preset === 'bubble') {
          this.addRing(e.x, y, 40, '#8ED3F5', 3);
        } else this.addRing(e.x, y, 44, '#F6C453', 3.5);
        break;
      }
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
        this.texts.push({ x: e.x, y: e.y + POND_SHIFT_Y, text: e.text, color, size, life: 1.1, maxLife: 1.1 });
        break;
      }
      case 'hookHit': {
        const fx = this.fxOf(e.item);
        fx.sqT = 0;
        fx.flash = 0.12;
        fx.precise = e.precise;
        // 夹住的冲击：每次抓取都冒一圈细白环
        const y = e.item.y + POND_SHIFT_Y + this.hookedLift(e.item);
        this.addRing(e.item.x, y - e.item.r * 0.3, e.item.r + 16, '#FFFFFF', 2.5);
        if (e.precise) {
          const n = e.preciseStreak;
          if (n === 1) this.encourage('nice');
          else if (n % 5 === 3) this.encourage('excellent');
          else if (n % 5 === 0) this.encourage('amazing');
          const text = n % 5 === 0 ? `精准 ×${n} · 下次快收` : n % 5 === 3 ? `精准 ×${n}  +${CONFIG.preciseScore}`
            : n > 1 ? `精准 ×${n}` : '精准！';
          const offset = 17 + textW(text, 14) / 2;
          const x = e.item.x + (e.item.x < CONFIG.W / 2 ? offset : -offset);
          this.texts.push({ x, y: y - 6, text, color: PAL.scoreInk, size: 14, life: 0.82, maxLife: 0.82 });
        }
        const rarity = e.item.type.rarity;
        if (rarity === 'rare' || rarity === 'legend') {
          const c = rarity === 'legend' ? PAL.gold : PAL.coral;
          this.addRing(e.item.x, y, rarity === 'legend' ? 46 : 34, c, 3.5);
          this.burst(e.item.x, y, [c, '#FFFFFF'], 8, 'star');
        } else if (e.precise || e.streak >= 3) {
          this.burst(e.item.x, y, [PAL.gold, '#FFFFFF', PAL.mintSpark], e.streak >= 5 ? 7 : 4, 'star', 260);
        }
        break;
      }
      case 'slotKick':
        this.slotKick[e.idx] = 0;
        if (e.idx > 0) this.slotRipple[e.idx - 1] = 0;
        if (e.idx < CONFIG.traySlots - 1) this.slotRipple[e.idx + 1] = 0;
        break;
      case 'merge': {
        const pts = e.pts.map(p => p.y === CONFIG.trayY + 3
          ? { ...p, x: p.x + trayOffsetX(p.item.slotIdx), y: TRAY_CENTER_Y }
          : { ...p, y: p.y + POND_SHIFT_Y });
        const mx = pts.length ? pts.reduce((sum, p) => sum + p.x, 0) / pts.length : e.cx;
        const my = e.cy + trayOffsetY;
        this.merges.push({
          pts, cx: mx, cy: my, mult: e.mult, t: 0, done: false, source: e.source, fever: e.fever, golden: e.golden,
          shiny: e.shiny, rescue: e.rescue, first: e.first,
          kind: e.pts.map(p => p.item).find(it => it.type.kind === 'doll')?.typeId,
        });
        if (e.shiny) {
          // 闪光音随「闪闪发光」印章一起播，这里只飘说明字（夹紧 x 避免贴边裁切）
          this.texts.push({ x: clamp(mx, 86, CONFIG.W - 86), y: TRAY_CENTER_Y - 70, text: '闪光！带回 2 级团子', color: PAL.goldDeep, size: 15, life: 1.4, maxLife: 1.4 });
        }
        if (e.source === 'wand') {
          const b = PROP_BTN(PROP_IDS.indexOf('wand'));
          this.wandArcs.push({ sx: b.x + b.w / 2, sy: b.y, tx: mx, ty: my, life: 0.38, maxLife: 0.38, dustAcc: 0 });
          pts.forEach(p => {
            this.wandTargetRings.push({ x: p.x, y: p.y, life: 0.42, maxLife: 0.42 });
          });
        }
        break;
      }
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
            const tx = cl.x, ty = cl.y + 8 + POND_SHIFT_Y + clawLayoutLift(cl.y);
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
          const y = CONFIG.stashY + POND_SHIFT_Y;
          Array.from({ length: CONFIG.stashSlots }, (_, k) => stashX(k)).forEach(x => this.addRing(x, y, 30, PAL.mintSpark, 3));
          this.burst(CONFIG.W / 2, y, [PAL.mintSpark, '#FFFFFF', PAL.gold], 12, 'dot');
        } else if (e.id === 'shuffle') {
          const cx = (CONFIG.pond.x0 + CONFIG.pond.x1) / 2;
          const cy = (CONFIG.pond.y0 + CONFIG.pond.y1) / 2 + POND_SHIFT_Y;
          this.vortices.push({ x: cx, y: cy, life: 0.52, maxLife: 0.52 });
          this.addRing(cx, cy, 120, '#CCF5EC', 4.5);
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
        else if (!last) {
          this.startFeverFx();
          if (!this.game.paused) this.sfx.play('feverOn');
        }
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
        if (e.on) this.heartAcc = 9;
        break;
      case 'clear': {
        const last = this.merges[this.merges.length - 1];
        this.winSource = last ? { x: last.cx, y: last.cy, kind: last.kind } : null;
        if (last) last.banner = 'clear';
        else this.startClearFx();
        this.stopRecurringSfx();
        this.bonusTickN = 0;
        this.bonusTickTimer = setTimeout(() => this.playBonusTick(), CONFIG.clearTime * 120);
        this.cheerAcc = 0;
        break;
      }
      case 'scene': this.stopRecurringSfx(); break;
    }
  }

  /** 进入狂热：金色大字印章 + 池塘两侧金星喷泉 */
  private startFeverFx(): void {
    const P = CONFIG.pond;
    const colors = [PAL.gold, PAL.butter, '#FFFFFF'];
    this.stampPraise(PRAISE_SPECIAL.fever);
    this.spray(P.x0 + 12, P.y1 - 8 + POND_SHIFT_Y, -1.4, -0.9, 240, 430, colors, 12, 'star', 380);
    this.spray(P.x1 - 12, P.y1 - 8 + POND_SHIFT_Y, -2.24, -1.74, 240, 430, colors, 12, 'star', 380);
  }

  /** 按这次消除的情况选夸奖印章：特殊时刻优先，其次按连击数取档位 */
  private pickPraise(m: Merge): PraiseStyle & { tier?: number } {
    if (m.rescue && m.source === 'match') return { ...PRAISE_SPECIAL.rescue, labels: ['漂亮救场！'] };
    const special: PraiseSpecial | null = m.rescue ? 'rescue' : m.shiny ? 'shiny' : m.golden ? 'golden'
      : m.source === 'wand' ? 'wand' : m.first && m.mult <= 1 ? 'first' : null;
    // 特殊印章按盖章音的档位参与比较，没有档位的专属音效视为 3 档。
    if (special) return { ...PRAISE_SPECIAL[special], tier: PRAISE_SPECIAL[special].sound?.arg ?? 3 };
    const tier = PRAISE_TIERS.find(p => m.mult >= p.minCombo) ?? PRAISE_TIERS[PRAISE_TIERS.length - 1];
    return { ...tier, tier: tier.minCombo, labels: [m.mult > 1 ? `连击 ×${m.mult}` : '不错哦'], tilt: 0,
      bg: m.mult > 1 ? PAL.blush : PAL.butter };
  }

  /**
   * 精准和加时提示让位给消除印章；救场、狂热和过关无视冷却。
   * 等级高于仍在播放的上一句时，印章也可无视冷却；能否打断由播放器按等级决定。
   * @param delay 延迟起播秒数
   * @param tier 普通鼓励的档位（1–5），缺省按 PRAISE_TIERS 中的人声归属推断
   */
  private encourage(key: string, stamp = false, delay = 0,
    tier = PRAISE_TIERS.find(p => p.voice.includes(key))?.minCombo ?? 1): boolean {
    const g = this.game;
    if (g.scene !== 'play' || g.paused || g.intro) return false;
    if (!stamp && (g.clearT > 0 || this.merges.length || this.praise)) return false;
    const major = MAJOR_VOICE_RANK[key];
    const rank = major ?? tier;
    const bypass = major !== undefined || (stamp && this.sfx.speaking && rank > this.praiseVoiceRank);
    if ((!bypass && this.praiseVoiceCooldown > 0) || !this.sfx.voice(key, { rank, delay })) return false;
    this.lastPraiseVoice = key;
    this.praiseVoiceRank = rank;
    this.praiseVoiceCooldown = key === 'nice' || key === 'good' || key === 'cool' ? .85 : 1.15;
    return true;
  }

  /** 生成待盖章的夸奖印章，并挑选与上一句不重复的人声 */
  private stampPraise(style: PraiseStyle & { tier?: number }): void {
    const { labels, en, voice } = style;
    const options = voice.map((_, i) => i).filter(i => voice.length === 1 || voice[i] !== this.lastPraiseVoice);
    const i = options[Math.floor(Math.random() * options.length)] ?? 0;
    this.praise = {
      text: labels[i % labels.length], en: en[i], bg: style.bg, tilt: style.tilt, t: 0, dur: style.dur, stamped: false,
      small: style.small, sound: style.sound, voice: voice[i], tier: style.tier,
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
    this.explosions = []; this.fuseSparkAcc = 0; this.praise = null;
    this.praiseVoiceCooldown = 0;
    this.praiseVoiceRank = 0;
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
    this.feverStarAcc = 0;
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
    if (this.particles.length >= this.maxParticles) this.particles.shift();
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
      return i >= 0 ? [ORDER_CHIP_X(i) + 25, 66, false] : [112, 86, true];
    }
    const cur = goal.type === 'score' ? this.displayScore : this.game.goalProgress().cur;
    const ratio = clamp01(cur / Math.max(1, goal.n));
    return [95 + Math.max(9, 160 * ratio), 65, false];
  }

  /* ============================== 更新 ============================== */
  update(raw: number, logicDt: number): void {
    if (this.pendingProp && !this.propPopup) this.closePropPopup();
    // 暂停画面复用上一帧，只有眨眼切帧时才需要重画。
    if (this.game.paused !== this.prevPaused) {
      this.prevPaused = this.game.paused;
      if (this.game.paused) this.cancelReel();
      else if (this.game.claws.some(c => c.state === 'RISE' && c.grabbed)) this.deferReel();
      this.pauseT = 0;
      this.invalidate();
    }
    if (this.game.paused) {
      const blink = this.pauseBlink;
      this.pauseT += raw;
      if (blink !== this.pauseBlink) this.invalidate();
    }
    if (this.isIdle) return;
    this.invalidate();
    const g = this.game;
    const playFeedback = !g.paused && (g.scene === 'play' || g.scene === 'win' || g.scene === 'fail');
    this.praiseVoiceCooldown = Math.max(0, this.praiseVoiceCooldown - raw);
    if (g.scene !== this.prevScene) {
      const from = this.prevScene;
      this.prevScene = g.scene;
      if (g.scene !== 'menu') this.homeAudioOpen = false;
      this.homePoolTrimmed = false;
      if (g.scene !== 'menu' && g.scene !== 'levels') this.pendingPoolRelease = true;
      this.sceneT = 0;
      this.sceneFadeT = REDUCED || g.scene === 'win' ? 0 : 0.2;
      if (from === 'win') this.winSkipped = false;
      if ((from === 'rank' || from === 'win') && g.scene !== 'rank' && g.scene !== 'win') {
        this.rank.clearFriendHost();
      }
      if (!this.hasMapBackdrop) this.lastMapScene = '';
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
    const prevT = this.sceneT;
    this.sceneT += raw;
    if (g.scene === 'win' && !this.winSkipped) {
      const crossed = (at: number) => prevT < at && this.sceneT >= at;
      if (crossed(WIN_DOLLS_AT) && this.sceneT < WIN_CONFETTI_AT) this.sfx.play('winDoll');
      if (crossed(WIN_CONFETTI_AT) && this.sceneT < WIN_STAR_TIMES[0]) this.sfx.play('winConfetti');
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
      if (g.winCoins > 0) {
        // 与飞币的四个落点同步。掉帧跨过多枚时只响最新一枚，避免挤成和弦。
        for (let i = 3; i >= 0; i--) {
          const landing = WIN_REWARDS_AT + i * .072 + .42;
          if (crossed(landing) && this.sceneT < WIN_SETTLED_AT) {
            this.sfx.play('winCoin', i);
            break;
          }
        }
        if (crossed(WIN_SETTLED_AT)) {
          if (g.winPiggy > 0) this.sfx.play('piggy', 1);
          else this.sfx.play('winCash');
        }
      }
      if (crossed(WIN_SETTLED_AT + .05)) {
        // updateRecords 仅在 improvements 非空时写入这两个标题，不把“还差”当作纪录。
        if (g.lastWinDelta?.firstClear) this.sfx.play('winBadge', 0);
        else if (/^(本关|今日)新纪录 · /.test(g.resultRecordText)) this.sfx.play('winBadge', 1);
        else if (g.winStars === 3) this.sfx.play('winBadge', 2);
      }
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
      for (let i = 0; i < this.shopStampT.length; i++) this.shopStampT[i] += raw;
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
    for (let i = 0; i < this.slotKick.length; i++) this.slotKick[i] += raw;
    for (let i = 0; i < this.slotRipple.length; i++) this.slotRipple[i] += raw;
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
        // 同一次爆裂只保留一个主音，过关旋律已由核心触发。
        const clearing = g.clearT > 0 && !g.hasNextStage;
        if (playFeedback && !clearing && m.banner !== 'clear') {
          if (m.banner === 'fever') this.sfx.play('feverOn');
          else this.sfx.play('eliminate', m.mult + (m.fever ? 2 : 0), pan);
        }
        this.flashStars.push({ x: m.cx, y: m.cy, maxR: 32 + m.mult * 4, color: '#FFFFFF', life: 0.22, maxLife: 0.22 });
        this.addRing(m.cx, m.cy, (m.rescue ? 66 : 48) + m.mult * 8, m.rescue ? PAL.mintSpark : PAL.coral, 4);
        this.addRing(m.cx, m.cy, 34 + m.mult * 6, PAL.gold, 3);
        this.burst(m.cx, m.cy, CONFETTI, 16 + Math.min(10, m.mult * 2), 'rect');
        this.burst(m.cx, m.cy, [PAL.gold, PAL.coral, '#FFFFFF'], 8 + m.mult, 'star');
        this.burst(m.cx, m.cy, PAL.coral, 6, 'heart');
        this.trayCheerT = m.rescue ? 0.85 : 0.55;
        this.scoreBumpT = 0;
        if (m.golden) {   // 金光团子：额外一圈金环与金星
          this.addRing(m.cx, m.cy, 70, PAL.gold, 5);
          this.burst(m.cx, m.cy, [PAL.gold, PAL.butter, '#FFFFFF'], 12, 'star', 300);
          if (playFeedback && !clearing && !m.banner) this.sfx.play('coin');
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
        else if (!clearing) {
          if (m.banner === 'fever') this.startFeverFx();
          else this.stampPraise(this.pickPraise(m));
        }
        if (m.mult >= 3 && !REDUCED) this.comboFlashT = 0.14;
        g.hitStop = Math.max(g.hitStop, 0.07);
        g.addShake(Math.min(10.5, 4.8 + m.mult * 1.1));
        if (playFeedback) buzz(30);
      }
    });
    compactInPlace(this.merges, m => !m.done);

    // 能量飞珠推进与撞击进度条反馈（记录流光拖尾）
    compactInPlace(this.orbs, o => {
      if (o.delay > 0) { o.delay -= raw; return true; }
      o.t += raw / o.dur;
      if (o.t >= 1) {
        if (o.quiet) {
          this.scoreBumpT = 0;
        } else {
          // 狂热中只留最后一颗飞珠的落点，过关时让给剩余奖励计数。
          if (playFeedback && g.clearT <= 0 && (!g.feverT || o.idx === 2)) this.sfx.play('progressHit', o.idx);
          this.barPulseT = 0;
          this.barSweepT = 0;
          this.barShine = 1;
          this.burst(o.tx, o.ty, [o.color, '#FFFFFF'], 4, 'star', 240);
        }
        return false;
      }
      const tt = clamp01(o.t), u = 1 - tt;
      const ox = u * u * o.sx + 2 * u * tt * o.cx + tt * tt * o.tx;
      const oy = u * u * o.sy + 2 * u * tt * o.cy + tt * tt * o.ty;
      o.trail.push([ox, oy]);
      if (o.trail.length > 5) o.trail.shift();
      return true;
    });

    // 强力抓充能飞向爪头
    compactInPlace(this.chargeOrbs, o => {
      if (o.delay > 0) { o.delay -= raw; return true; }
      o.t += raw / o.dur;
      if (o.t >= 1) {
        const cl = g.claws[o.clawIdx] ?? g.claw;
        const cx = cl.x, cy = cl.y + 8 + POND_SHIFT_Y + clawLayoutLift(cl.y);
        this.burst(cx, cy, [PAL.gold, '#FFFFFF'], 5, 'star', 200);
        this.addRing(cx, cy, 28, PAL.gold, 3);
        return false;
      }
      return true;
    });

    // 清障锤砸落过程演出
    compactInPlace(this.hammers, h => {
      h.t += raw;
      if (!h.hitDone && h.t >= 0.14) {
        h.hitDone = true;
        this.burst(h.x, h.y, ['#8A6A5A', '#C8BEB4', PAL.gold, '#FFFFFF'], 16, 'shard');
        this.addRing(h.x, h.y, 58, PAL.goldDeep, 4);
        this.addRing(h.x, h.y, 38, PAL.coral, 3);
        this.flashStars.push({ x: h.x, y: h.y, maxR: 28, color: '#FFFFFF', life: 0.18, maxLife: 0.18 });
      }
      return h.t < h.dur;
    });

    // 魔法棒弧线星尘播撒
    compactInPlace(this.wandArcs, a => {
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
      return a.life > 0;
    });
    compactInPlace(this.wandTargetRings, r => (r.life -= raw) > 0);
    compactInPlace(this.vortices, v => (v.life -= raw) > 0);

    compactInPlace(this.flashStars, s => (s.life -= raw) > 0);
    compactInPlace(this.explosions, ex => (ex.t += raw) < ex.dur);
    if (this.praise) {
      this.praise.t += raw;
      if (!this.praise.stamped && this.praise.t >= 0.13) {
        this.praise.stamped = true;
        // 录音前导很短，落章时延迟 0.16 秒起播，先听到消除起音再听到人声。
        const { sound, small, voice, tier } = this.praise;
        const spoken = playFeedback && voice && this.encourage(voice, true, 0.16, tier);
        if (sound && playFeedback && !(sound.name === 'praise' && spoken)) {
          this.sfx.play(sound.name, sound.arg ?? 0);
        }
        if (!REDUCED && !small) {
          this.spray(CONFIG.W / 2 - 62, 168, Math.PI * 0.65, Math.PI * 1.35, 50, 120, [PAL.gold, PAL.coral, '#FFFFFF'], 3, 'star', 220);
          this.spray(CONFIG.W / 2 + 62, 168, -Math.PI * 0.35, Math.PI * 0.35, 50, 120, [PAL.gold, PAL.coral, '#FFFFFF'], 3, 'star', 220);
        }
      }
      if (!playFeedback) this.praise.voice = undefined;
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

    compactInPlace(this.rings, r => (r.life -= raw) > 0);
    compactInPlace(this.ripples, r => (r.life -= raw) > 0);

    // 钩子物理惯性、绳索弹性、入水/破水溅花、重物流汗与拖尾（单钩与双钩统一走 updateClawFx）
    if (g.scene === 'play') this.updateClawFx(raw);

    if (g.scene === 'play') {
      g.claws.forEach(c => {
        if (c.state !== 'RISE' || c.grabbed?.type.rarity !== 'legend') return;
        this.legendDustAcc += raw;
        if (this.legendDustAcc < 0.08) return;
        this.legendDustAcc = 0;
        this.pushParticle({
          x: c.grabbed.x + rand(-10, 10), y: c.grabbed.y + POND_SHIFT_Y + clawLayoutLift(c.y) + rand(-6, 6),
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
          const [x, y] = it.state === 'deliver' ? deliveryOffset(it.slotIdx, clamp01(it.dt)) : [0, POND_SHIFT_Y];
          this.trail.push({
            x: it.x + x, y: it.y + y, life: 0.24, maxLife: 0.24,
            color: it.state === 'moving' ? PAL.mintSpark : (DOLL_BODY[it.typeId] ?? PAL.butter),
          });
        }
      });
    }

    compactInPlace(this.trail, p => (p.life -= raw) > 0);

    this.updateMoodFx(raw);
    if (g.scene === 'play') this.ruleView.update(raw);

    // 池底气泡（涨潮时成串往上冒）；暗流水纹跟着流速走
    const P = CONFIG.pond;
    this.flowX += g.currentV * raw;
    if (g.scene === 'play' && Math.random() < raw * (g.tideUp ? 10 : 1.4)) {
      this.bubbles.push({ x: rand(P.x0 + 12, P.x1 - 12), y: P.y1 - 6, r: rand(2, 4), vy: rand(14, 26), ph: rand(0, 6) });
    }
    compactInPlace(this.bubbles, b => {
      b.y -= b.vy * raw; b.ph += raw * 3;
      return b.y > P.y0 + 6;
    });

    // 粒子 / 飘字（顿帧时一起放慢）
    compactInPlace(this.particles, p => {
      p.vy += p.gravity * logicDt;
      p.x += p.vx * logicDt; p.y += p.vy * logicDt;
      p.life -= logicDt; p.spin += logicDt * 6;
      return p.life > 0;
    });
    compactInPlace(this.texts, t => {
      t.y -= 32 * logicDt; t.life -= logicDt;
      return t.life > 0;
    });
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

  private homeTimeOffset = 0;

  drawHomeHandoff(loading: HomeLoadingState, startup: HomeView): void {
    this.homeTimeOffset = loading.age - this.game.pondT;
    startup.drawLoading(loading, this.game.unlock, this.totalHomeStars(), this.homeBadges(), this.homeMute.y);
  }

  stopRecurringSfx(): void {
    this.cancelReel();
    if (this.bonusTickTimer !== undefined) clearTimeout(this.bonusTickTimer);
    this.bonusTickTimer = undefined;
  }

  /** 切回前台时恢复被 stopRecurringSfx 停掉的过关计数音与收线棘轮声 */
  resumeRecurringSfx(): void {
    const g = this.game;
    if (g.scene !== 'play') return;
    // 保留 bonusTickN，计数音从中断处的音高继续。
    if (g.clearT > 0 && this.bonusTickTimer === undefined) {
      this.bonusTickTimer = setTimeout(() => this.playBonusTick(), 70);
    }
    if (g.claws.some(c => c.state === 'RISE' && !!c.grabbed)) this.deferReel();
  }

  private cancelReel(): void {
    if (this.reelTimer !== undefined) clearTimeout(this.reelTimer);
    this.reelTimer = undefined;
  }

  private deferReel(): void {
    // 双钩共用一条棘轮声，每次收爪先让玩家听到抓中旋律。
    this.cancelReel();
    if (!this.game.paused && this.game.clearT <= 0) this.reelTimer = setTimeout(() => this.playReelTick(), 110);
  }

  private playReelTick(): void {
    this.reelTimer = undefined;
    const g = this.game;
    if (g.scene !== 'play' || g.paused || g.clearT > 0) return;
    // 单钩 / 双钩任一钩子拉升重物时都播棘轮声，若两钩都在拉升则取较重那只
    const rising = g.claws.filter(c => c.state === 'RISE' && !!c.grabbed);
    if (!rising.length) return;
    const claw = rising.reduce((a, b) => ((b.grabbed?.type.weight ?? 0) > (a.grabbed?.type.weight ?? 0) ? b : a));
    const w = claw.powered ? 0.6 : claw.grabbed!.type.weight;
    // 道具弹框冻结爪子时静音但继续续订，关闭弹框后自动恢复。
    if (!g.intro && g.crisisT <= 0 && !this.propPopup) {
      this.sfx.play('reel', w, ((claw.x / CONFIG.W) * 2 - 1) * 0.45);
    }
    this.reelTimer = setTimeout(() => this.playReelTick(), 50 + 35 * w);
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
    const playing = g.scene === 'play' && !g.paused && !g.intro && !this.propPopup && g.reviveReadyT <= 0;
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

    // 狂热期间只保留金星动画，避免连续鼓点盖住操作音效。
    if (playing && g.feverT > 0 && g.clearT <= 0 && g.crisisT <= 0) {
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
        if (it) this.burst(it.x, it.y - it.r + POND_SHIFT_Y, [PAL.coral, PAL.gold, '#FFFFFF'], 2, Math.random() < 0.5 ? 'heart' : 'star', 260);
      }
    }
  }

  /* ============================== 绘制 ============================== */
  render(): void {
    this.renderDirty = false;
    this.renderedMute = this.sfx.muted;
    this.renderedMusic = this.sfx.musicVolume;
    this.renderedEffects = this.sfx.effectsVolume;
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
    if (game.scene === 'play' || game.scene === 'win' || game.scene === 'fail') this.drawPaperBleed();
    const { screenTop, screenBottom } = this.mapLayout;
    if (this.hasMapBackdrop) this.drawMapPaper();
    else if (game.scene === 'garden') paperBackdrop(ctx, CONFIG.W, CONFIG.H, screenTop, screenBottom);
    ctx.save();
    if (game.shake > 0) {
      // Trauma 平方曲线 + 互质双频正弦：轻击微震、重击爆发，无每帧随机白噪抖动
      const trauma = clamp01(game.shake / SHAKE_MAX);
      const amp = 8 * trauma * trauma * (REDUCED ? 0.3 : 1);
      const ph = this.shakePhase + 0.45;
      ctx.translate(amp * Math.sin(ph * 1.7), amp * 0.78 * Math.sin(ph * 2.3));
    }
    if (this.hasMenuBackdrop) this.drawMenu();
    else if (this.hasMapBackdrop) this.drawLevelSelect();
    else if (game.scene === 'stickers') this.drawStickers();
    else if (game.scene === 'shop') this.drawShop();
    else if (game.scene === 'codex') this.drawCodex();
    else if (game.scene === 'garden') {
      this.garden.draw();
    } else if (game.scene === 'rank') {
      this.rank.render(screenTop, screenBottom);
    } else if (game.scene === 'win' && this.winTime >= WIN_SETTLED_AT) {
      this.drawPlayBoard();
      this.drawHUD(true);
      this.drawTray();
      this.drawPropBar();
      this.drawWinPanel();
    } else {
      this.drawPlayBoard();
      ctx.save(); ctx.translate(0, POND_SHIFT_Y);
      this.drawPondWater();
      if (game.feverT > 0 && game.scene === 'play') this.drawFeverGlow();
      const showTag = game.scene === 'play' || game.scene === 'fail';
      this.ruleView.drawUnder();
      const sortedItems = this.sortedItemsBuf;
      sortedItems.length = game.items.length;
      for (let i = 0; i < game.items.length; i++) sortedItems[i] = game.items[i];
      sortedItems.sort((a, b) => a.y - b.y);
      const night = !!game.rule('night');
      const visibleItems = night ? sortedItems.filter(it => game.isLit(it)) : sortedItems;
      this.drawItemAuras(visibleItems, this.pairWantedSet());
      const fogY = game.fogY;
      if (night) this.ruleView.drawNight();
      this.drawItemShadows(visibleItems);
      if (night || fogY === null) this.drawItemsBatched(visibleItems);
      else {
        // 迷雾：先画池里的，再盖雾，最后画钩上来 / 在飞的（钩出水面才看得清）
        this.drawItemsBatched(sortedItems, 'pond');
        this.drawFog(fogY);
        this.drawItemsBatched(sortedItems, 'nonPond');
      }
      this.drawItemFlashes(visibleItems);
      for (const claw of game.claws) this.drawAimHint(claw);
      if (game.level.feature) this.drawVoyageMechanism();
      game.claws.forEach((c, i) => this.drawClaw(c, i));
      this.ruleView.drawOver();
      this.drawStash();
      ctx.restore();
      this.drawTrail();
      // 交换开始时核心已重置下次倒计时，等两钩都能响应后再显示它。
      if (showTag && game.claws.length === 2 && game.twinSwapK < 1) this.drawSwapTag();
      else if (showTag && game.level.feature) this.drawVoyageTag();
      else if (showTag && game.rules.length) this.drawRuleTag();
      if (showTag && game.mod) this.drawModTag(game.mod);
      if (showTag && game.guests.length) this.drawGuests();
      if (game.scene === 'play' && game.aimGuideLeft > 0) this.drawAimBadge();
      this.drawTray();
      for (const it of sortedItems) if (it.state === 'deliver') {
        this.drawItemBody(it);
        if (it.shiny) this.drawMovingShinyAura(it);
      }
      if (game.scene === 'play' || game.scene === 'fail')
        this.drawPropBar();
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
        ctx.globalAlpha = clamp01(this.comboFlashT / 0.14) * 0.14;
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
      if (game.crisisT > 0 && game.scene === 'play' && !this.propPopup) this.drawCrisis();
      this.drawOrbs();
      if (!overlayFx) this.texts.forEach(t => this.drawFloatText(t));
      if (this.praise && game.scene !== 'win') this.drawPraise();
      if (game.slipBanner > 0) this.drawSlipBanner();
      if (game.paused || game.scene === 'fail')
        this.drawRoundBtn(this.playPauseButton, 'pause');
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
      if (game.clearT <= 0 && !game.intro && !propPopup) {
        const button = this.playPauseButton;
        if (!ctx.hasOpenGraphics && this.btnScale('pause') === 1) {
          ctx.drawStaticGraphics(`play-pause-${this.playHudTop}`, () => this.drawRoundBtn(button, 'pause'));
        } else this.drawRoundBtn(button, 'pause', 'pause');
      }
    } else if (!this.game.paused && this.game.scene !== 'win' && this.game.scene !== 'fail') {
      this.drawMuteButton();
    }
    if (propPopup) this.drawPropPopup(propPopup);
    const audioButton = this.homeAudioButton;
    if (audioButton) this.drawHomeAudio(audioButton);
    if (game.scene === 'menu' && this.profileOpen && this.profile) this.drawProfile(this.profile);
    if (!propPopup && this.toast) this.drawToast();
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
    rounded(ctx, -w / 2, -h / 2, w, h, 4, color, '#B78D6E');
    ctx.globalAlpha = a * 0.7;
    ctx.strokeStyle = '#FFF8E9'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -w / 2 - h + 6; x < w / 2 - 2; x += 7) {
      const lo = Math.max(-w / 2 + 2, x);
      const hi = Math.min(w / 2 - 2, x + h - 4);
      if (lo >= hi) continue;
      ctx.moveTo(lo, -h / 2 + 2 + lo - x);
      ctx.lineTo(hi, -h / 2 + 2 + hi - x);
    }
    ctx.stroke();
    ctx.restore();
  }
  starPath(cx: number, cy: number, r: number, inner = 0.5): void {
    const { ctx } = this;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * (Math.PI / 5);
      const rr = i % 2 ? r * inner : r;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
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
  private iconTv(cx: number, cy: number, s: number, color: string): void {
    const { ctx } = this;
    ctx.roundRect(cx - s, cy - s * 0.72, s * 2, s * 1.44, 4);
    ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.3, cy - s * 0.38); ctx.lineTo(cx + s * 0.45, cy); ctx.lineTo(cx - s * 0.3, cy + s * 0.38);
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  }

  /** 局内道具图标，统一 2px 圆角风格 */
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
      // 智能暂存用托盘和向上的箭头表示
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

  /** 静音圆章：首页渲染左上角马卡龙精雕精灵，其余场景保持手账矢量小圆章 */
  private drawMuteButton(): void {
    const r = this.muteRect;
    if (!r) return;
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const s = this.btnScale('mute');
    if (this.hasMenuBackdrop) {
      const spriteName = this.sfx.muted ? 'ui/home-mute-off' : 'ui/home-mute-on';
      if (this.ctx.hasSprite(spriteName)) {
        this.ctx.save();
        this.ctx.translate(cx, cy);
        this.ctx.scale(s, s);
        this.ctx.sprite(spriteName);
        this.ctx.restore();
        return;
      }
      if (s === 1) {
        this.ctx.drawStaticGraphics(this.sfx.muted ? 'home-mute-off' : 'home-mute-on', this.homeMuteGeometry,
          cx - CONFIG.W / 2, cy - CONFIG.H / 2);
        return;
      }
      this.ctx.save();
      this.ctx.translate(cx, cy);
      this.ctx.scale(s, s);
      drawHomeMute(this.ctx, 0, 0, this.sfx.muted);
      this.ctx.restore();
    } else {
      this.ctx.save();
      this.ctx.translate(cx, cy);
      this.ctx.scale(s * r.w / 30, s * r.h / 30);
      drawHomeMute(this.ctx, 0, 0, this.sfx.muted);
      this.ctx.restore();
    }
  }

  private readonly homeMuteGeometry = (): void => {
    drawHomeMute(this.ctx, CONFIG.W / 2, CONFIG.H / 2, this.sfx.muted);
  };

  private drawHomeAudio(r: Rect): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    const scale = this.btnScale('audio');
    ctx.scale(scale, scale);
    rounded(ctx, -15, -12, 30, 30, 15, '#D39971', PAL.line, 1.4);
    rounded(ctx, -15, -15, 30, 30, 15, this.homeAudioOpen ? PAL.mint : PAL.cream, PAL.line, 1.4);
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    if (this.homeAudioOpen) {
      ctx.beginPath(); ctx.moveTo(-5, -5); ctx.lineTo(5, 5);
      ctx.moveTo(-5, 5); ctx.lineTo(5, -5); ctx.stroke();
    } else {
      for (const y of [-6, 0, 6]) {
        ctx.beginPath(); ctx.moveTo(-8, y); ctx.lineTo(8, y); ctx.stroke();
        rounded(ctx, (y === 0 ? 3 : -3) - 2.5, y - 2.5, 5, 5, 2.5, PAL.blush, PAL.ink, 1.3);
      }
    }
    ctx.restore();
    if (!this.homeAudioOpen) return;
    const box = this.homeAudioPanel;
    this.card(box.x, box.y, box.w, box.h, 16, PAL.cream, 3);
    this.drawVolumeControls();
  }

  private drawVolumeControls(): void {
    const home = this.game.scene === 'menu';
    for (const b of this.volumeButtons) {
      const cy = b.y + b.h / 2;
      if (b.value === 0) this.label(b.label, b.x - 20, cy, { size: 13, weight: 800 });
      rounded(this.ctx, b.x + 2, cy - 13, b.w - 4, 26, 10, b.selected ? b.color : PAL.paper,
        b.selected ? PAL.line : '#D9BE9E', b.selected ? 1.5 : 1);
      this.label(b.step, b.x + b.w / 2, cy, { size: 13, weight: b.selected ? 800 : 600, color: b.selected ? PAL.btnInk : PAL.ink2 });
    }
    if (this.sfx.muted) this.label('已静音，点扬声器恢复声音', home ? this.homeMute.x + 112 : CONFIG.W / 2,
      home ? this.homeMute.y + 137 : 462, { size: 11, weight: 800, color: PAL.scoreInk });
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
  private drawDollSprite(d: { typeId: ItemId; r: number; blink: number; fit?: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void {
    const { ctx } = this;
    const blinking = d.blink % 3 < 0.12 && (face === 'normal' || face === 'worried');
    const key = face === 'normal' ? (blinking ? 'blink' : 'normal') : face === 'worried' ? (blinking ? 'worried-blink' : 'worried') : face;
    if (!d.fit && set === 'dolls' && (this.game.scene === 'garden' || this.game.scene === 'codex' || this.game.level.feature)
      && (d.typeId === 'cat' || d.typeId === 'rabbit' || d.typeId === 'bear')) {
      const toyFace = face === 'worried' ? (blinking ? 'blink' : 'shock') : key;
      const toy = `voyage/${d.typeId}-${toyFace}`;
      if (ctx.hasSprite(toy)) {
        ctx.sprite(toy, { scale: d.r / 17.2 });
        return;
      }
    }
    if (d.fit) ctx.spriteFit(`${set}/${d.typeId}-${key}`, d.fit);
    else ctx.sprite(`${set}/${d.typeId}-${key}`, { scale: d.r / REF_R });
  }
  drawDoll(d: { typeId: ItemId; r: number; blink: number; fit?: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void {
    this.drawDollSprite(d, face, set);
    this.drawRareSparkles(d.typeId, d.fit ? d.fit * .42 : d.r);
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

  /* ------------------------------ 池塘 ------------------------------ */
  /** 当前关卡对应的章节池塘主题（每日挑战按主规则匹配，无规则时用嘉年华） */
  private currentPondTheme(): PondTheme {
    const { game } = this;
    const idx = game.daily
      ? (game.rules.length ? RULE_TO_CHAPTER[game.rules[0].id] : 9)
      : themeIndex(Math.max(0, game.levelIdx));
    return POND_THEMES[idx];
  }

  private drawPlayBoard(): void {
    const theme = this.currentPondTheme();
    const board = `ui/shell-play-board-${theme.sticker.slice('pond/sticker-'.length)}`;
    if (this.ctx.hasSprite(board)) this.ctx.spriteAt(board);
    else this.drawPlayBoardFallback(theme);
    if (this.game.level.feature && this.ctx.hasSprite('voyage/rim')) {
      this.ctx.save();
      this.ctx.translate(CONFIG.W / 2, 342);
      this.ctx.spriteSized('voyage/rim', 359, 318);
      this.ctx.restore();
    }
  }

  private drawPlayBoardFallback(theme: PondTheme): void {
    const { ctx } = this;
    ctx.drawStaticGraphics('play-board-fallback', () => {
      ctx.fillStyle = '#FFF6E9';
      ctx.fillRect(0, 0, CONFIG.W, CONFIG.H);
      this.levelSurface(16, 142, 343, 356, 22, '#FAE9CB', 4);
      rounded(ctx, 23, 195, 329, 294, 16, PAL.mint, PAL.mintDeep);
      rounded(ctx, 13, 141, 349, 15, 6, '#C99773', PAL.line);
      for (const [box, fill, radius] of [[TRAY_FRAME, '#F7E2BA', 16], [TOOL_FRAME, PAL.cream, 14]] as const)
        this.levelSurface(box.x, box.y, box.w, box.h, radius, fill, 3);
      for (let i = 0; i < CONFIG.stashSlots; i++)
        rounded(ctx, stashX(i) - 17, CONFIG.stashY + POND_SHIFT_Y - 14, 34, 28, 8, '#C3E7DE', '#81B9AE');
    });
    ctx.save();
    ctx.translate(34, 197);
    ctx.rotate(-0.16);
    ctx.sprite(theme.sticker, { scale: 0.88 });
    ctx.restore();
  }

  private drawPondWater(): void {
    const { ctx, game } = this;
    const P = CONFIG.pond, w = P.x1 - P.x0, h = P.y1 - P.y0;
    const flowK = Math.abs(game.currentV) / CONFIG.currentSpeed;
    if (!this.bubbles.length && !this.ripples.length && !this.vortices.length && (flowK <= 0.05 || REDUCED)) return;
    ctx.pushClip(P.x0, P.y0 - 6, w, h + 12);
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
    if (flowK > 0.05 && !REDUCED) {
      const dir = Math.sign(game.currentV);
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.45 * flowK;
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#FFFFFF';
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        const x = P.x0 + ((((i * 71 + this.flowX * (1 + (i % 3) * 0.25)) % w) + w) % w);
        const y = P.y0 + 26 + ((i * 53) % (h - 52));
        ctx.moveTo(x, y); ctx.lineTo(x - dir * (8 + 16 * flowK), y);
      }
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

  /** 狂热：池塘呼吸金边（结束前半秒淡出） */
  private drawFeverGlow(): void {
    const { ctx, game } = this;
    const pulse = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(game.pondT * 9);
    const fade = clamp01(game.feverT / 0.5);
    ctx.save();
    ctx.globalAlpha = (0.5 + 0.45 * pulse) * fade;
    ctx.roundRect(23, 195 - POND_SHIFT_Y, 329, 294, 16);
    ctx.lineWidth = 1.8 + pulse; ctx.strokeStyle = PAL.gold; ctx.stroke();
    ctx.restore();
  }

  /** 槽满危机时刻：池框、提示卡与救场按钮描边 */
  private drawCrisis(): void {
    const { ctx, game } = this;
    const k = clamp01(game.crisisT / CONFIG.crisisTime);
    const pulse = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(game.pondT * 14);
    ctx.save();
    ctx.globalAlpha = 0.7 + 0.3 * pulse;
    ctx.roundRect(17, 153, 341, 345, 23);
    ctx.lineWidth = 3; ctx.strokeStyle = PAL.danger; ctx.stroke();
    ctx.restore();

    const guide = game.recommendedProp();
    const tip = guide ? `${game.props[guide] > 0 ? '点' : '看广告用'}${PROP_SHORT[guide]} · ${game.propPreview(guide)}`
      : game.reviveUsed ? '暂无可用的救场道具' : '本局还有一次复活机会';
    const pop = REDUCED ? 1 : 1 + spring(CONFIG.crisisTime - game.crisisT, 0.16);
    const barW = CONFIG.W - 132;
    ctx.save();
    ctx.translate(CONFIG.W / 2, 330); ctx.scale(pop, pop); ctx.translate(-CONFIG.W / 2, -330);
    rounded(ctx, 51, 300, 273, 96, 17, PAL.blush, PAL.danger, 1.5);
    rounded(ctx, 51, 296, 273, 96, 17, '#FFE1E5', PAL.danger, 1.5);
    ctx.roundRect(55, 300, 265, 88, 14);
    ctx.strokeStyle = '#FFCECF'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.roundRect(66, 369, barW, 9, 4.5); ctx.fillStyle = '#FFF0EA'; ctx.fill();
    if (k > 0) {
      ctx.roundRect(67, 370, Math.max(7, (barW - 2) * k), 7, 3.5);
      ctx.fillStyle = '#EF8F9D'; ctx.fill();
    }
    this.label('槽满啦！', CONFIG.W / 2, 320, { size: 22, weight: 800, color: PAL.danger });
    this.label(tip, CONFIG.W / 2, 351, { size: Math.min(12, 246 / textW(tip, 1)), weight: 700 });
    ctx.restore();

    if (!guide) return;
    const b = PROP_BTN(PROP_IDS.indexOf(guide));
    ctx.save();
    ctx.globalAlpha = 0.6 + 0.4 * pulse;
    ctx.roundRect(b.x - 1, b.y - 4, b.w + 2, b.h + 5, 11);
    ctx.lineWidth = 2; ctx.strokeStyle = PAL.danger; ctx.stroke();
    ctx.restore();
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

  /** 强力抓只连向实际锁定的团子，线头停在光圈边缘。 */
  private drawAimHint(claw: ClawState): void {
    const { game, ctx } = this;
    const target = game.powerLeft > 0 ? game.powerTarget(claw) : null;
    if (target) {
      if (this.beltFade(target) < 0.9 || game.inFog(target) || !game.isLit(target) || game.isCovered(target)) return;
      const tipY = claw.y + clawLayoutLift(claw.y) + CONFIG.hookLen;
      const dx = target.x - claw.x, dy = target.y - tipY;
      const r = target.r + 4;
      const dist = Math.hypot(dx, dy);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (dist > r) {
        ctx.moveTo(claw.x, tipY);
        ctx.lineTo(target.x - dx * r / dist, target.y - dy * r / dist);
      }
      ctx.moveTo(target.x + r, target.y);
      ctx.arc(target.x, target.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = PAL.goldDeep; ctx.lineWidth = 3.5; ctx.stroke();
      ctx.strokeStyle = '#FFF6BD'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.restore();
      return;
    }
    const cue = this.game.aimCue(claw);
    if (!cue || this.beltFade(cue.item) < 0.9) return;
    const it = cue.item;
    const span = cue.early ? 0.32 : 0.56;
    ctx.save();
    ctx.globalAlpha *= cue.strength;
    ctx.lineCap = 'round';
    for (const angle of [0, Math.PI]) {
      ctx.beginPath();
      ctx.arc(it.x, it.y, it.r + 3, angle - span, angle + span);
      ctx.strokeStyle = PAL.mintDeep; ctx.lineWidth = 3.5; ctx.stroke();
      ctx.strokeStyle = '#FFFFEC'; ctx.lineWidth = 1.8; ctx.stroke();
    }
    ctx.restore();
  }

  private drawClaw(claw: ClawState = this.game.claw, idx = 0): void {
    const { ctx, game } = this;
    const heavyRise = claw.state === 'RISE' && !!claw.grabbed && !claw.powered && claw.grabbed.type.weight >= 1.5;
    const fx = this.clawFx[idx];
    const x = claw.x + (claw.tremble ? rand(-1.6, 1.6) : heavyRise && !REDUCED ? Math.sin(game.pondT * 38) * 0.8 : 0);
    // 拉到顶的急停回弹 + 绳索弹性拉伸（承重下沉、命中压实、破水回弹）
    const topDip = REDUCED || !fx ? 0 : dip(fx.topT, 4.5);
    const y = claw.y + clawLayoutLift(claw.y) + topDip + (fx?.dy ?? 0);
    const pivotY = y + 8;
    const tilt = this.tiltOf(idx);
    const hx = x + (fx?.dx ?? 0);
    const carriageDip = topDip * 0.4;
    const ropeTop = PLAY_RAIL_Y + 4 + carriageDip;

    // 精准瞄准虚线：aimGuideLeft > 0 且钩子在 SWING 状态时，从钩尖向下画柔和棕虚线至池底
    if (game.scene === 'play' && game.aimGuideLeft > 0 && claw.state === 'SWING' && !game.powerTarget(claw)) {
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

    ctx.save(); ctx.translate(x, PLAY_RAIL_Y + carriageDip); ctx.scale(CARRIAGE_SCALE, CARRIAGE_SCALE);
    if (this.game.level.feature && ctx.hasSprite('voyage/carriage')) {
      ctx.translate(0, -12);
      ctx.sprite('voyage/carriage');
    } else ctx.sprite('claw/carriage');
    ctx.restore();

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
    if (claw.grabbed && (claw.hitStreak >= 5 || (game.preciseStreak >= 2 && this.fxOf(claw.grabbed).precise)) && !REDUCED) {
      const k = clamp01(this.fxOf(claw.grabbed).sqT / 0.48);
      if (k < 1) {
        ctx.save();
        ctx.globalAlpha *= Math.sin(k * Math.PI);
        for (const side of [-1, 1]) {
          this.starPath(side * (15 + k * 9), -3 - k * 8, 5, 0.42);
          ctx.fillStyle = PAL.gold; ctx.fill();
          ctx.lineWidth = 1; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
        }
        ctx.restore();
      }
    }
    if (powerOn || claw.quickRise || (game.quickRiseReady && claw.state === 'SWING')) {
      const glowR = 13 + Math.sin(game.pondT * 8) * 1.8;
      ctx.beginPath(); ctx.arc(0, 4, glowR, 0, 7);
      ctx.fillStyle = 'rgba(255,216,115,0.45)'; ctx.fill();
      // 强力抓扩大判定范围直觉虚线圆（只在瞄准和下潜时显示，收钩时隐藏免得挡住被抓团子）
      if (powerOn && (claw.state === 'SWING' || claw.state === 'DROP')) {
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
      const tagX = Math.min(CONFIG.W - 58, hx + 15);
      this.levelBadge(tagX, y - 5, 51, game.powerLeft > 0 ? `强力 ×${game.powerLeft}` : '强力中', '#FFEAC0', 17);
    }
    // 蜂蜜团子粘连丝：两只一起被拉升时画一条琥珀金拉丝把它们黏在一起
    if (claw.grabbed && claw.buddy) {
      const p1 = this.hookedPose(claw.grabbed);
      const p2 = this.hookedPose(claw.buddy);
      const lift = clawLayoutLift(claw.y);
      const x1 = claw.grabbed.x + p1.dx, y1 = claw.grabbed.y + p1.dy + lift;
      const x2 = claw.buddy.x + p2.dx, y2 = claw.buddy.y + p2.dy + lift;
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
    const x = game.claws.length > 1 ? 145 : game.claw.x > CONFIG.W / 2 ? 32 : 258;
    this.levelBadge(x, game.guests.length ? 222 : 181, 85, `精准虚线 ×${game.aimGuideLeft}`, '#FFF0CD', 19);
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
        this.spray(c.x, tipY + POND_SHIFT_Y + clawLayoutLift(c.y), -2.35, -0.79, 35, 80, ['#FFFFFF', PAL.mint], 3, 'dot', -90);
      }

      if (c.state === 'DROP') {
        if (this.trail.length < 32) {
          this.trail.push({
            x: c.x, y: tipY + POND_SHIFT_Y + clawLayoutLift(c.y), life: 0.22, maxLife: 0.22,
            color: (g.powerLeft > 0 || c.powered || g.feverT > 0) ? 'rgba(255,216,115,0.9)' : 'rgba(255,255,255,0.85)',
          });
        }
        if (fx.prevTipY < CONFIG.pond.y0 && tipY >= CONFIG.pond.y0) {
          this.addRipple(c.x, CONFIG.pond.y0 + 2);
          this.addRipple(c.x, CONFIG.pond.y0 + 6);
          this.spray(c.x, CONFIG.pond.y0 + 2 + POND_SHIFT_Y, -2.35, -0.79, 80, 175, ['#FFFFFF', PAL.mint, PAL.mintSpark], 6, 'dot', 420);
          this.sfx.play('splash', 0, ((c.x / CONFIG.W) * 2 - 1) * 0.45);
          if (!REDUCED) fx.ropeY.kick(-35);   // 入水被水托一下
        }
      }
      if (c.state === 'RISE' && fx.prevGrabY >= CONFIG.pond.y0 && grabY < CONFIG.pond.y0) {
        this.addRipple(c.x, CONFIG.pond.y0 + 3);
        this.spray(c.x, CONFIG.pond.y0 + 2 + POND_SHIFT_Y, -2.4, -0.74, 65, 140, ['#FFFFFF', PAL.mint, PAL.mintSpark], 4, 'dot', 420);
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
              y: c.grabbed.y + POND_SHIFT_Y + clawLayoutLift(c.y) + rand(-4, c.grabbed.r * 0.5),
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
              x: c.x + rand(-12, 12), y: c.y + POND_SHIFT_Y + clawLayoutLift(c.y),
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

  /** 固定在滚动区外，船票经过页首时仍能看清和点选。 */
  private drawChapterHeading(ch: number, offset: number, current: number): void {
    const first = ch * CHAPTER_SIZE;
    const rule = ch >= 1 && ch <= 6 ? rulesForLevel(first)[0] : undefined;
    const locked = first > current;
    const subtitle = locked ? '未解锁'
      : first >= CAMPAIGN_COUNT ? '无尽挑战'
      : ch === 7 ? '规则回顾'
      : ch === 8 ? '双规则挑战'
      : ch === 9 ? '百关巡礼'
      : rule ? RULES[rule.id].name : SEAS[Math.floor(first / 50)];
    const title = chapterName(ch);
    const center = CONFIG.W / 2;
    const size = Math.min(23, 166 / textW(title, 1));
    const theme = CHAPTER_BLUEPRINTS[themeIndex(first)].themeKey;
    for (const side of [-1, 1]) {
      const x = center + side * (textW(title, size) / 2 + 18);
      if (theme === 'ice') this.mapSprite('flake', x, 44 + offset, 20, 20);
      else if (theme === 'lotus') this.mapSprite('flower', x, 44 + offset, 22, 14);
      else {
        this.ctx.save();
        this.ctx.translate(x, 44 + offset);
        this.ctx.spriteSized(`pond/sticker-${theme}`, 20, 20);
        this.ctx.restore();
      }
    }
    this.label(title, center, 44 + offset, { size, weight: 800 });
    this.label(first < CAMPAIGN_COUNT ? `第 ${ch + 1} 章 · ${subtitle}` : subtitle,
      center, 68 + offset, { size: 11.7, weight: 700, color: '#8D6B55' });
    for (let i = 0; i < CHAPTER_SIZE; i++) {
      const active = first + i === current;
      const filled = first + i < current;
      const r = active ? 4.5 : 3.25;
      rounded(this.ctx, center + (i - 4.5) * 12 - r, 98 + offset - r, r * 2, r * 2, r,
        filled ? PAL.gold : active ? PAL.coral : PAL.paper, active ? '#B95663' : '#B79A7E', .85);
    }
  }

  /** 深水区机关与钩尖碰撞使用同一条水线。 */
  private drawVoyageMechanism(): void {
    const { ctx, game } = this;
    if (game.hasGate) {
      const { x0, x1 } = CONFIG.pond;
      for (const side of [-1, 1]) {
        const left = side === -1 ? x0 : CONFIG.W / 2;
        const right = side === -1 ? CONFIG.W / 2 : x1;
        const state = game.gateState(left);
        const x = side === -1 ? left + 9 : right - 9;
        const y = GATE_Y - (state === 'warn' ? 15 : 6);
        const color = state === 'open' ? '#4CC4A2' : state === 'warn' ? PAL.butter : PAL.coral;
        if (state !== 'open') {
          rounded(ctx, left, GATE_Y - 4, right - left, 8, 4, color, '#804E3B');
          for (let u = left + 9; u < right - 4; u += 17) {
            ctx.fillStyle = '#FFFAEB'; ctx.fillRect(u, GATE_Y - 3, 5, 6);
          }
        }
        rounded(ctx, x - 3, y, 6, GATE_Y - y + 10, 3, PAL.butter, PAL.line);
        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); this.fillStroke(color, 1.5);
      }
    } else if (game.level.feature === 'gear') {
      ctx.save(); ctx.translate(game.gearX, GATE_Y);
      if (ctx.hasSprite('voyage/gear')) {
        ctx.save();
        if (!REDUCED) ctx.rotate(game.modT * .4);
        ctx.sprite('voyage/gear', { scale: 1.34 });
        ctx.restore();
      } else {
        ctx.beginPath(); ctx.arc(0, 0, 32, 0, Math.PI * 2); this.fillStroke(PAL.honey, 2);
        ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); this.fillStroke(PAL.paper, 2);
      }
      this.label(String(game.gearLeft), 0, 0, { size: 15, weight: 800 });
      ctx.restore();
    }
  }

  private drawSwapTag(): void {
    const { ctx, game } = this;
    const cx = game.mod ? TAG_LEFT + RULE_WIDTH / 2 : CONFIG.W / 2;
    const cy = TAG_Y + TAG_H / 2;
    ctx.save();
    rounded(ctx, cx - RULE_WIDTH / 2, TAG_Y, RULE_WIDTH, TAG_H, 10, PAL.butter, '#AC7455');
    ctx.strokeStyle = PAL.danger;
    ctx.lineWidth = 2;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const side of [-1, 1]) {
      const tip = cx + side * 73;
      ctx.moveTo(cx + side * 42, cy);
      ctx.lineTo(tip, cy);
      ctx.moveTo(tip - side * 6, cy - 4);
      ctx.lineTo(tip, cy);
      ctx.lineTo(tip - side * 6, cy + 4);
    }
    ctx.stroke();
    this.label('双钩交换中', cx, cy, { size: 12, weight: 800 });
    ctx.restore();
  }

  private drawVoyageTag(): void {
    const { ctx, game } = this;
    const lv = game.level;
    const parts = [chapterName(Math.floor(game.levelIdx / CHAPTER_SIZE))];
    if (lv.stages) {
      const unit = lv.feature === 'batch' && lv.stages[0].goal.type === 'order' ? '批' : '段';
      parts.push(`${game.stage + 1}/${lv.stages.length + 1} ${unit}`);
    }
    if (game.hasGate) {
      const state = game.gateState(game.claw.x);
      parts.push(state === 'open' ? '开闸' : state === 'warn' ? '即将开闸' : '闭闸');
    } else if (game.cargoLocked) {
      const bloom = lv.feature === 'bloom';
      parts.push((bloom ? '开花 ' + game.bloomCount : '开贝 ' + game.groupsDone) + '/' + Math.min(2, lv.goal.n));
    } else if (lv.feature === 'gear') parts.push(game.gearLeft + ' 钩后换位');
    if (game.rules.length) parts.push(this.ruleView.hint(game.rules[0].id));
    if (game.mod && parts.length > 1) parts.shift();
    const text = parts.join(' · ');
    const w = Math.min(game.mod ? RULE_WIDTH : TAG_RIGHT - TAG_LEFT, textW(text, 11) + 22);
    rounded(ctx, TAG_LEFT, TAG_Y, w, TAG_H, 10, PAL.paper, '#AC7455');
    this.label(text, TAG_LEFT + w / 2, TAG_Y + TAG_H / 2,
      { size: Math.min(11, Math.floor((w - 12) / textW(text, 1))), weight: 800 });
  }

  private drawTagGeometry(key: string, draw: () => void): void {
    if (this.ctx.hasOpenGraphics) draw();
    else this.ctx.drawStaticGraphics(key, draw);
  }

  private drawRuleTag(): void {
    const { ctx, game } = this;
    const rules = game.rules;
    const compact = !!game.mod;
    const name = rules.map(r => RULES[r.id].name).join(compact ? '+' : ' + ');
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
    const text = compact ? `${name}·${hint}` : `${name} · ${hint}`;
    const x = TAG_LEFT, y = TAG_Y, h = TAG_H;
    const w = clamp(textW(text, 11) + 46, 118, game.mod ? RULE_WIDTH : TAG_RIGHT - TAG_LEFT);
    // Boss 变化快到了：标签变黄跳动
    const live = boss && (
      (!!game.rule('belt') && game.beltFlipT < 1.2)
      || (!!game.rule('vortex') && game.vortexFlipT < 1.2)
      || (game.claws.length > 1 && game.twinSwapT < 1.2)
    );
    const pop = live && !REDUCED ? 1 + 0.03 * Math.sin(game.pondT * 10) : 1;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2); ctx.scale(pop, pop); ctx.translate(-(x + w / 2), -(y + h / 2));
    const fill = live ? PAL.butter : rules.length > 1 ? '#E0D6F5' : rules[0].id === 'lotus' ? '#FFF0CE' : RULE_COLOR[rules[0].id];
    // 仅缓存背景，提示文案仍实时刷新；Boss 跳动和震屏变换由 ctx 自动回退到动态绘制。
    this.drawTagGeometry(`play-rule-${w}-${fill}-${compact}-${rules[0].id}-${lv}-${boss}`, () => {
      rounded(ctx, x, y + 2, w, h, 11, '#C99773', '#B88B69');
      rounded(ctx, x, y, w, h, 11, fill, '#B28869');
      if (compact) return;
      ctx.beginPath(); ctx.arc(x + 13, y + h / 2, 5, 0, 7); this.fillStroke(RULE_COLOR[rules[0].id], 1);
      for (let k = 0; k < 3; k++) {
        ctx.beginPath(); ctx.arc(x + w - 19 + k * 5, y + h / 2, 1.8, 0, 7);
        ctx.fillStyle = k < lv ? (boss && k === 2 ? PAL.coral : PAL.ink2) : PAL.track; ctx.fill();
      }
    });
    if (compact) {
      this.label(text, x + w / 2, y + h / 2, { size: Math.min(11, (w - 14) / textW(text, 1)), weight: 800 });
      ctx.restore();
      return;
    }
    this.label(text, x + 23, y + h / 2, { size: Math.min(11, Math.floor((w - 45) / textW(text, 1))), weight: 800, align: 'left' });
    ctx.restore();
  }

  /* ------------------------------ 物品 ------------------------------ */
  /** 收集当前槽位中恰好已有 2 只的团子 ID（复用成员 Map/Set，零帧分配） */
  private pairWantedSet(): Set<ItemId> {
    const counts = this.wantedCounts;
    const wanted = this.wantedSet;
    counts.clear();
    wanted.clear();
    const tray = this.game.tray;
    for (let i = 0; i < tray.length; i++) {
      const it = tray[i];
      if (it && it.typeId !== 'wild') counts.set(it.typeId, (counts.get(it.typeId) ?? 0) + 1);
    }
    counts.forEach((n, id) => { if (n === 2) wanted.add(id); });
    return wanted;
  }

  private drawItemAuras(items: PondItem[], pairWanted: Set<ItemId>): void {
    const { ctx, game } = this;
    const P = CONFIG.pond;
    // 无任何池内光环时跳过 Stencil Mask，避免无谓的模板缓冲切换与节点树重排
    const preparing = game.reviveReadyT > 0 && game.scene === 'play';
    let hasPondAura = preparing;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.state !== 'pond') continue;
      if (game.goldenId && it.typeId === game.goldenId) { hasPondAura = true; break; }
      if (!game.inFog(it) && (pairWanted.has(it.typeId) || it.shiny)) { hasPondAura = true; break; }
    }
    if (hasPondAura) {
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
      // 复活准备期优先标识可抓的目标，沿用同款呼应圈，避免两种高亮叠加。
      items.forEach(it => {
        if (it.state !== 'pond' || game.inFog(it)) return;
        if (preparing ? !game.isAidTarget(it) || game.isCovered(it) || it.frozen : !pairWanted.has(it.typeId)) return;
        const fade = this.beltFade(it);
        if (fade <= 0) return;
        const pulse = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(game.pondT * 6 + it.phase);
        ctx.save();
        ctx.translate(it.x, it.y);
        ctx.beginPath(); ctx.arc(0, 0, it.r + 4 + pulse * 2.5, 0, 7);
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = preparing ? 3 : 2;
        ctx.globalAlpha = (0.52 + 0.43 * pulse) * fade;
        ctx.strokeStyle = preparing ? PAL.mintDeep : PAL.coral;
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
    }

    items.forEach(it => {
      if (it.shiny && !game.inFog(it) && it.state === 'hooked') {
        this.drawMovingShinyAura(it);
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

  private drawMovingShinyAura(it: PondItem): void {
    const { ctx, game } = this;
    const [x, y] = this.itemDrawOffset(it);
    const r = it.state === 'deliver' ? it.r + (SLOT_R - it.r) * easeOutCubic(clamp01(it.dt)) : it.r;
    ctx.save();
    ctx.beginPath(); ctx.arc(it.x + x, it.y + y, r + 3, 0, 7);
    ctx.lineWidth = 2.4; ctx.strokeStyle = '#C989F2'; ctx.stroke();
    ctx.beginPath(); ctx.arc(it.x + x, it.y + y, r + 5.5, 0, 7);
    ctx.globalAlpha = REDUCED ? 0.55 : 0.4 + 0.35 * Math.sin(game.pondT * 5 + it.phase);
    ctx.lineWidth = 2; ctx.strokeStyle = '#FF9EC7'; ctx.stroke();
    ctx.restore();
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
      if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash' || it.state === 'deliver') return;
      const fx = this.fxOf(it);
      if (fx.flash <= 0) return;
      const [x, y] = this.itemDrawOffset(it);
      ctx.save();
      ctx.translate(it.x + x, it.y + y);
      ctx.beginPath(); ctx.arc(0, 0, it.r * 1.05, 0, 7);
      ctx.globalAlpha = clamp01(fx.flash / 0.12) * 0.8;
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.restore();
    });
    // 复用本帧同款呼应圈的配对结果。乐园小屋贴在左下，避开脸和顶部的特殊标记。
    const target = this.game.gardenMergeTarget(this.wantedSet);
    if (target && this.beltFade(target) >= 0.9) {
      const P = CONFIG.pond;
      ctx.save();
      ctx.translate(Math.max(P.x0 + 8, target.x - target.r * 0.8), Math.min(P.y1 - 8, target.y + target.r * 0.8));
      ctx.sprite('ui/home-icon-garden', { scale: 0.28 });
      ctx.restore();
    }
  }

  /** 传送带：水道两端流出池塘的物品按露出的多少渐隐（池外的部分不画） */
  private beltFade(it: PondItem): number {
    if (it.lane < 0 || it.state !== 'pond') return 1;
    const P = CONFIG.pond;
    const d = Math.min(it.x - P.x0, P.x1 - it.x);
    return clamp01((d + it.r * 0.1) / (it.r * 1.1));
  }

  /**
   * 物品分层合批绘制：把非边缘裁剪的池中物品拆为「1) 炸弹底环/导火索矢量 → 2) 全部物品本体精灵 → 3) 炸弹热光/特性角标/变脸点/冰块矢量与文字」三趟，
   * 彻底消除逐只炸弹或特性团子穿插 Graphics/Sprite/Label 导致的数十次合批打断与 2.25 MB Graphics VBO 膨胀。
   */
  private drawItemsBatched(items: readonly PondItem[], filter: 'all' | 'pond' | 'nonPond' = 'all'): void {
    let hasUnder = false;
    let hasOver = false;
    let hasClipped = false;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash' || it.state === 'deliver') continue;
      if (filter === 'pond' && it.state !== 'pond') continue;
      if (filter === 'nonPond' && it.state === 'pond') continue;
      const fade = this.beltFade(it);
      if (fade <= 0) continue;
      if (fade < 1) { hasClipped = true; continue; }
      const k = it.type.kind;
      if (k === 'puffer') { hasUnder = true; hasOver = true; }
      else if (k === 'doll' && (it.honey || it.magnet || it.morphId !== null || it.typeId === this.game.goldenId)) hasOver = true;
      else if (k === 'star' && this.game.isHookLimited) hasOver = true;
      if (it.frozen) hasOver = true;
    }
    if (hasUnder) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash' || it.state === 'deliver') continue;
        if (filter === 'pond' && it.state !== 'pond') continue;
        if (filter === 'nonPond' && it.state === 'pond') continue;
        if (it.type.kind !== 'puffer' || this.beltFade(it) < 1) continue;
        this.drawItemBody(it, 'under');
      }
    }
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash' || it.state === 'deliver') continue;
      if (filter === 'pond' && it.state !== 'pond') continue;
      if (filter === 'nonPond' && it.state === 'pond') continue;
      if (this.beltFade(it) < 1) continue;
      this.drawItemBody(it, 'sprite');
    }
    if (hasOver) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash' || it.state === 'deliver') continue;
        if (filter === 'pond' && it.state !== 'pond') continue;
        if (filter === 'nonPond' && it.state === 'pond') continue;
        if (this.beltFade(it) < 1) continue;
        const k = it.type.kind;
        if (k === 'puffer' || it.frozen || (k === 'star' && this.game.isHookLimited)
          || (k === 'doll' && (it.honey || it.magnet || it.morphId !== null || it.typeId === this.game.goldenId))) {
          this.drawItemBody(it, 'over');
        }
      }
    }
    if (hasClipped) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash' || it.state === 'deliver') continue;
        if (filter === 'pond' && it.state !== 'pond') continue;
        if (filter === 'nonPond' && it.state === 'pond') continue;
        const fade = this.beltFade(it);
        if (fade <= 0 || fade >= 1) continue;
        this.drawItem(it);
      }
    }
  }

  private drawItem(it: PondItem): void {
    if (it.state === 'gone' || it.state === 'tray' || it.state === 'stash' || it.state === 'deliver') return;
    const fade = this.beltFade(it);
    if (fade <= 0) return;
    if (fade < 1) {
      // 只有正从水道两端进出的几只才加矩形遮罩，裁掉伸出池框的部分
      const { ctx } = this;
      const P = CONFIG.pond;
      const a = ctx.globalAlpha;
      ctx.pushClip(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
      ctx.globalAlpha = a * fade;
      this.drawItemBody(it, 'all');
      ctx.globalAlpha = a;
      ctx.popClip();
      return;
    }
    this.drawItemBody(it, 'all');
  }

  private hookedLift(it: PondItem): number {
    const claw = this.game.claws.find(c => c.grabbed === it || c.buddy === it);
    return claw ? clawLayoutLift(claw.y) : 0;
  }

  private itemDrawOffset(it: PondItem, hookPose = it.state === 'hooked' ? this.hookedPose(it) : null): [number, number] {
    if (it.state === 'deliver') return deliveryOffset(it.slotIdx, clamp01(it.dt));
    return hookPose ? [hookPose.dx, hookPose.dy + this.hookedLift(it)] : [0, 0];
  }

  private drawItemBody(it: PondItem, pass: 'all' | 'under' | 'sprite' | 'over' = 'all'): void {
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
    const [x, y] = this.itemDrawOffset(it, hookPose);
    ctx.translate(
      it.x + x + morphShake,
      it.y + y
        - (cheer && !REDUCED ? Math.abs(Math.sin(game.pondT * 9 + it.phase)) * 7 : 0),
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
      if (pass === 'all' || pass === 'sprite') {
        const face = it.state === 'falling' || (it.state === 'hooked' && fx.precise && fx.sqT < 0.23) ? 'shock'
          : (joyful || it.state === 'hooked' || it.state === 'deliver' || it.state === 'moving') ? 'happy' : 'normal';
        if (it.twinPair) {
          // 丝带双胞胎：两只并肩小团子 + 顶部珊瑚色蝴蝶结
          const subR = it.r * 0.62;
          for (const side of [-1, 1]) {
            ctx.save();
            ctx.translate(side * it.r * 0.36, it.r * 0.12);
            ctx.rotate(side * 0.08);
            this.drawDollSprite({ typeId: it.typeId, r: subR, blink: it.blink }, face, 'dolls');
            ctx.restore();
          }
          this.drawRareSparkles(it.typeId, it.r);
          this.drawTwinBow(it.r);
        } else {
          this.drawDoll(it, face, 'dolls');
        }
        if (it.shiny && !game.inFog(it)) this.drawShinySparkles(it.r, it.phase);
        if (it.typeId !== game.goldenId && game.level.goal.type === 'order' && it.state === 'pond' && !game.inFog(it)
          && (game.level.goal.order ?? []).some(l => l.id === it.typeId && (game.kindDone[l.id] ?? 0) < l.n)) {
          // 订单关未完成的目标款：右上角一枚清新薄荷小星徽（图集精灵）
          ctx.save();
          ctx.translate(it.r * 0.76, -it.r * 0.84);
          ctx.sprite('items/order-star');
          ctx.restore();
        }
        if (k === 'doll' && it.morphId !== null && !game.inFog(it)) this.drawMorphBadge(it, pass === 'sprite' ? 'sprite' : 'all');
      }
      if (pass === 'all' || pass === 'over') {
        if (it.morphId !== null && it.morphWarn && it.state === 'pond' && !REDUCED && !game.inFog(it)) {
          ctx.save();
          ctx.globalAlpha = 0.25 + 0.3 * Math.abs(Math.sin(game.pondT * 24));
          ctx.beginPath(); ctx.arc(0, 0, it.r * 1.02, 0, 7);
          ctx.fillStyle = PAL.warmGlow; ctx.fill();
          ctx.restore();
        }
        if (it.typeId === game.goldenId && it.state === 'pond') {   // 金光团子头顶闪烁金星 + 迷你 ×2 角标
          ctx.save();
          ctx.translate(it.r * 0.78, -it.r * 0.92);
          ctx.roundRect(-10, -7, 20, 14, 7);
          ctx.fillStyle = PAL.gold; ctx.fill();
          ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
          this.label('×2', 0, 0.5, { size: 9, weight: 800, color: PAL.btnInk });
          ctx.restore();
        }
        if (pass === 'over' && k === 'doll' && it.morphId !== null && !game.inFog(it)) this.drawMorphBadge(it, 'dot');
        if (k === 'doll' && (it.honey || it.magnet) && !game.inFog(it)) this.drawTraitBadge(it);
      }
    } else if (k === 'rock') {
      if (pass === 'all' || pass === 'sprite') this.drawRock(it);
    } else if (k === 'puffer') {
      this.drawBombDoll(it, pass);
    } else if (k === 'star') {
      this.drawClockItem(it, pass);
    } else if (k === 'bubble') {
      if (pass === 'all' || pass === 'sprite') this.drawBubble(it);
    } else if (k === 'firefly') {
      if (pass === 'all' || pass === 'sprite') this.ruleView.drawFirefly(it.r, it.phase);
    } else if (k === 'treasure') {
      if (pass === 'all' || pass === 'sprite') this.drawTreasure(it);
    }
    if ((pass === 'all' || pass === 'over') && it.frozen) this.ruleView.drawItemOverlay(it);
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

  /** 变脸团子头顶小星星变身徽章（支持拆分精灵与色点两趟，避免打断团子精灵合批） */
  private drawMorphBadge(it: PondItem, mode: 'all' | 'sprite' | 'dot' = 'all'): void {
    const { ctx, game } = this;
    const warnTint = it.morphWarn && (REDUCED || Math.sin(game.pondT * 24) > 0);
    ctx.save();
    ctx.translate(0, -it.r * 0.96);
    if (mode === 'all' || mode === 'sprite') {
      ctx.sprite(warnTint ? 'items/morph-star-warn' : 'items/morph-star');
    }
    if ((mode === 'all' || mode === 'dot') && it.morphId) {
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
    const cargo = game.level.cargo;
    const model = cargo && CARGO_SPRITES[cargo];
    if (game.levelIdx === 100 && it.state === 'pond') {
      const y = -s - 13 + (REDUCED ? 0 : 3 * Math.sin(game.pondT * 6));
      ctx.beginPath(); ctx.moveTo(-8, y - 6); ctx.lineTo(0, y + 2); ctx.lineTo(8, y - 6);
      ctx.closePath(); this.fillStroke(PAL.butter, 1.5);
    }
    if (game.cargoLocked) {
      const toy = game.level.feature === 'bloom' ? 'voyage/bloom' : 'voyage/shell';
      if (ctx.hasSprite(toy)) ctx.sprite(toy, { scale: k });
      else {
        ctx.beginPath(); ctx.arc(0, 0, s, 0, Math.PI * 2); this.fillStroke(PAL.lavender, 1.5);
        this.label('锁', 0, 0, { size: 12, weight: 800 });
      }
    } else if (model && ctx.hasSprite('voyage/' + model)) {
      ctx.sprite('voyage/' + model, { scale: model === 'mail' ? k * 1.27 : k });
    } else if (cargo === '珍珠') {
      ctx.beginPath(); ctx.arc(0, 0, s, 0, Math.PI * 2);
      this.fillStroke('#F8E9FF', 1.7);
      ctx.beginPath(); ctx.arc(-s * .32, -s * .38, s * .28, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
    } else if (cargo === '灯笼') {
      rounded(ctx, -s * .58, -s, s * 1.16, s * 2, 4, PAL.butter, PAL.line);
      rounded(ctx, -s, -s * .76, s * 2, s * 1.52, 12, PAL.coral, PAL.line);
      this.label('福', 0, 0, { size: 14, weight: 900, color: PAL.butter });
    } else {
      ctx.sprite('items/gift-box', { scale: k });
      if (cargo && cargo !== '礼盒') {
        rounded(ctx, -16, -6, 32, 14, 5, PAL.paper, PAL.line);
        this.label(cargo, 0, 1, { size: 9, weight: 800 });
      }
    }
    ctx.save();
    ctx.translate(s * 0.86, -s * 0.96);
    ctx.globalAlpha = REDUCED ? 0.8 : 0.55 + 0.45 * Math.sin(game.pondT * 4 + it.phase);
    ctx.sprite('fx/sparkle-gold', { scale: it.r * 0.28 / 8 });
    ctx.restore();
    ctx.restore();
  }

  private drawClockItem(it: PondItem, pass: 'all' | 'under' | 'sprite' | 'over' = 'all'): void {
    const { ctx, game } = this;
    const k = it.r / REF_R;
    if (pass === 'all' || pass === 'sprite') {
      ctx.sprite('fx/clock-glow', { scale: k * (1.7 + 0.15 * Math.sin(game.pondT * 3)) / 1.7 });
      ctx.save();
      ctx.rotate(REDUCED ? 0 : Math.sin(game.pondT * 9) * 0.08);
      if (game.isHookLimited) {
        // 限钩关：「+2 钩」金钩牌精灵
        ctx.sprite('items/hook-card', { scale: k });
        if (pass === 'all') this.label(`+${CONFIG.starHooks}钩`, 0, 4.5, { size: 9.5, weight: 800, color: PAL.btnInk });
      } else {
        ctx.sprite('items/clock', { scale: k });
      }
      ctx.restore();
    } else if (pass === 'over' && game.isHookLimited) {
      ctx.save();
      ctx.rotate(REDUCED ? 0 : Math.sin(game.pondT * 9) * 0.08);
      this.label(`+${CONFIG.starHooks}钩`, 0, 4.5, { size: 9.5, weight: 800, color: PAL.btnInk });
      ctx.restore();
    }
  }

  /** 红色炸弹团子：支持分三趟（under 警示圈/导火索 → sprite 本体 → over 热光/热气）以合批全部炸弹 */
  private drawBombDoll(it: Pick<PondItem, 'r' | 'phase' | 'x' | 'y' | 'blink'>, pass: 'all' | 'under' | 'sprite' | 'over' = 'all'): void {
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

    if (pass === 'all' || pass === 'under') {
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
      const fuseTipX = r * 0.45;
      const fuseTipY = -r * 1.25;
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.12);
      ctx.quadraticCurveTo(r * 0.14, -r * 1.38, fuseTipX, fuseTipY);
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = PAL.line;
      ctx.stroke();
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
    }

    if (pass === 'all' || pass === 'sprite') {
      // 3) 团子本体：IP 小魔鬼贴图（警戒惊讶 / 平时偶尔眨眼）
      const blinking = !alert && it.blink % 3.2 < 0.12;
      ctx.sprite(`dolls/puffer-${alert ? 'shock' : blinking ? 'blink' : 'normal'}`, { scale: r / REF_R });
    }

    if (pass === 'all' || pass === 'over') {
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
        for (const ang of [-0.45, 0, 0.45]) {
          const a = -Math.PI * 0.75 + ang;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * r * 0.14, Math.sin(a) * r * 0.14);
          ctx.lineTo(Math.cos(a) * r * (0.28 + 0.08 * pop), Math.sin(a) * r * (0.28 + 0.08 * pop));
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    ctx.restore();
  }

  /* ------------------------------ 槽位 ------------------------------ */
  private drawTray(): void {
    const { ctx, game } = this;
    const filled = game.tray.filter(Boolean).length;
    const danger = filled >= 6 && (game.scene === 'play' || game.scene === 'fail');
    const counts = game.tray.reduce<Record<string, number>>((m, it) => {
      if (it) m[it.typeId] = (m[it.typeId] ?? 0) + 1;
      return m;
    }, {});
    const cheering = this.trayCheerT > 0;
    const critical = danger;
    let trayKey = `play-tray-${critical ? 1 : 0}-`;
    for (let i = 0; i < game.tray.length; i++) {
      const it = game.tray[i];
      trayKey += !it ? '0' : (it.typeId !== 'wild' && counts[it.typeId] === 2 ? '2' : '1');
    }
    ctx.drawStaticGraphics(trayKey, () => {
      game.tray.forEach((it, i) => {
        const cx = trayCenterX(i), cy = TRAY_CENTER_Y;
        const pairHint = !!it && it.typeId !== 'wild' && counts[it.typeId] === 2;
        const lastSlots = i >= 5 && critical;
        rounded(ctx, cx - 21.5, 519, 43, 45, 10, lastSlots ? '#FFE2E1' : pairHint ? '#FFF3CA' : '#FAECD5',
          lastSlots ? PAL.coral : pairHint ? '#BA7A47' : '#BD9975', 1.35);
        ctx.roundRect(cx - 19, 521.5, 38, 40, 8);
        ctx.strokeStyle = '#FFF9E7'; ctx.lineWidth = 0.8; ctx.stroke();
        if (!it && !critical) {
          ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2);
          ctx.strokeStyle = '#D9BC94'; ctx.stroke();
        }
      });
    }, 0, 0, 1, 1, 0, true);

    // 2) 纯精灵层：全部槽位团子一次性合批绘制
    game.tray.forEach((it, i) => {
      if (!it) return;
      const cx = trayCenterX(i), cy = TRAY_CENTER_Y;
      const s = SLOT_R / it.r;
      const b = REDUCED ? 0 : spring(this.slotKick[i], 0.32);
      const rip = REDUCED ? 0 : spring(this.slotRipple[i], 0.12);
      const paired = it.type.kind === 'doll' && counts[it.typeId] === 2;
      const cheerY = cheering && !REDUCED ? -Math.abs(Math.sin(this.trayCheerT * 18 + i)) * 5 : 0;
      const anxiousX = critical && !REDUCED ? Math.sin(game.pondT * 36 + i * 2.1) * 0.8 : 0;
      ctx.save();
      ctx.translate(cx + anxiousX, cy + cheerY - Math.max(0, -b) * 16);
      ctx.scale(s * (1 + b + rip), s * (1 - b - rip));
      const face = cheering || paired ? 'happy' : danger ? 'worried' : 'normal';
      this.drawDoll(it, face, 'dolls-tray');
      ctx.restore();
    });

    // 3) 矢量星标（凑对珊瑚金星 + 闪光幻彩小星）与数量角标文字
    if (critical && filled === CONFIG.traySlots - 1 && game.clearT <= 0) {
      const last = game.tray.findIndex(slot => !slot);
      const x = trayCenterX(last);
      this.label('剩 1 格', x, TRAY_CENTER_Y - 7, { size: 10, weight: 800, color: PAL.danger });
      const hasPair = Object.keys(counts).some(id => id !== 'wild' && counts[id] === 2);
      const hint = hasPair ? '抓同款' : game.canOfferProp('undo') ? '用暂存' : '小心抓';
      this.label(hint, x, TRAY_CENTER_Y + 7, { size: 10, weight: 800 });
    }
    game.tray.forEach((it, i) => {
      if (!it) return;
      const cx = trayCenterX(i), cy = TRAY_CENTER_Y;
      if (it.typeId !== 'wild' && counts[it.typeId] === 2) {
        const starY = cy - 20 + (REDUCED ? 0 : Math.sin(game.pondT * 7 + i) * 1.8);
        this.starPath(cx + 13, starY, 4.5, 0.5);
        ctx.fillStyle = PAL.gold; ctx.fill();
        ctx.lineWidth = 1.2; ctx.strokeStyle = PAL.line; ctx.stroke();
      }
      if (it.shiny) {
        this.starPath(cx - 13, cy - 14, 4, 0.45);
        ctx.fillStyle = '#D896FF'; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
      }
    });
  }

  /** 暂存区允许手动取回，自动凑三前给团子标星。 */
  private drawStash(): void {
    const { ctx, game } = this;
    if (!game.stash.some(Boolean) || (game.scene !== 'play' && game.scene !== 'fail')) return;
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
    this.card(CONFIG.W / 2 - 30, top - 12, 60, 18, 9, PAL.paper, 2);
    game.stash.forEach((it, i) => {
      if (!it) return;
      ctx.save();
      ctx.translate(stashX(i), CONFIG.stashY);
      ctx.scale(16 / it.r, 16 / it.r);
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

  /** 订单客人：滑轨与水面之间的两张小卡，底部细条是剩余耐心 */
  private drawGuests(): void {
    const { ctx, game } = this;
    const left = clamp01(game.guestT / GUESTS.patience);
    game.guests.forEach((guest, i) => {
      const x = 45 + i * 150, y = 188;
      this.card(x, y, 135, 32, 11, PAL.paper, 2);
      ctx.save();
      ctx.translate(x + 19, y + 16);
      ctx.scale(0.75, 0.75);
      this.drawDoll({ typeId: guest.id, r: 16, blink: 1 }, left < 0.3 ? 'worried' : 'happy', 'dolls-tray');
      ctx.restore();
      this.label(`×3 → ${game.guestRewardText(guest.reward)}`, x + 80, y + 13, { size: 11, weight: 800, color: PAL.ink });
      ctx.roundRect(x + 38, y + 23, Math.max(3, 86 * left), 4, 2);
      ctx.fillStyle = left < 0.3 ? PAL.coral : PAL.mintDeep; ctx.fill();
    });
  }

  /** 推荐和准备提示共用槽位与道具之间的空隙，不遮住池塘。 */
  private drawAidHint(guide: PropId | null): void {
    const { game } = this;
    if (game.reviveReadyT > 0) {
      this.levelBadge(106, 569, 163, `准备 ${Math.ceil(game.reviveReadyT)} 秒 · 出钩即开始`, PAL.mint, 18);
    } else if (guide) {
      const b = PROP_BTN(PROP_IDS.indexOf(guide));
      const tip = `${game.props[guide] ? '' : '看广告用'}${PROP_SHORT[guide]} · ${game.propPreview(guide)}`;
      const w = Math.min(304, textW(tip, 11) + 18);
      this.levelBadge(clamp(b.x + b.w / 2 - w / 2, 20, CONFIG.W - 20 - w), 569, w, tip, PAL.butter, 18);
    }
  }

  private drawPropBar(): void {
    const { ctx, game } = this;
    const inv = game.props;
    const popupOpen = this.propPopup !== null;
    const canHint = game.scene === 'play' && !game.paused && !popupOpen && !game.intro && !game.crisis && game.clearT <= 0;
    const guide = canHint ? game.recommendedProp() : null;
    const items = PROP_IDS.map((id, i) => {
      const b = PROP_BTN(i);
      const cnt = inv[id] ?? 0;
      const activePower = id === 'power' && game.powerLeft > 0;
      const disabled = !activePower && !game.canOfferProp(id);
      return { id, i, b, cnt, activePower, disabled, sc: popupOpen ? 1 : this.btnScale(`prop_${id}`) };
    });

    // 1) 只高亮本次推荐或教学的一种可用道具。危机时由救场卡单独描边。
    items.forEach(({ id, i, b, disabled }) => {
      const teaching = !guide && !game.reviveReadyT && game.teachT > 0 && game.teachProp === id;
      if (canHint && !disabled && (teaching || guide === id)) {
        const p = REDUCED ? 1 : 0.5 + 0.5 * Math.sin(game.pondT * 7 + i);
        ctx.save();
        ctx.globalAlpha = 0.35 + 0.45 * p;
        ctx.roundRect(b.x - 2.5 - p * 1.5, b.y - 2.5 - p * 1.5, b.w + 5 + p * 3, b.h + 5 + p * 3, 14);
        ctx.lineWidth = 2;
        ctx.strokeStyle = PAL.coral;
        ctx.stroke();
        ctx.restore();
      }
    });

    // 2) 道具底卡 + 图标 + 角标圆底（无按钮缩放弹跳时整组走静态矢量缓存，消除 60FPS 重复三角化）
    const drawButtons = () => {
      items.forEach(({ id, i, b, activePower, disabled, sc }) => {
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        ctx.save();
        if (sc !== 1) {
          ctx.translate(cx, cy);
          ctx.scale(sc, sc);
          ctx.translate(-cx, -cy);
        }
        if (disabled) ctx.globalAlpha = 0.5;
        this.playTool(b, i);
        if (activePower) {
          ctx.roundRect(b.x, b.y, b.w, b.h, 12);
          ctx.lineWidth = 2; ctx.strokeStyle = PAL.goldDeep; ctx.stroke();
        }
        this.iconProp(id, b.x + 29, b.y + 16, 11, PAL.ink);
        ctx.restore();

        const bx = b.x + 53, by = b.y + 5;
        ctx.save();
        ctx.translate(bx, by);
        if (sc !== 1) ctx.scale(sc, sc);
        ctx.beginPath(); ctx.arc(0, 0, 7.5, 0, 7);
        ctx.fillStyle = PAL.paper; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = PAL.line; ctx.stroke();
        ctx.restore();
      });
    };
    const allStill = items.every(item => item.sc === 1);
    if (allStill) {
      const propKey = 'play-propbar-' + items.map(it => (it.disabled ? 'd' : it.activePower ? 'a' : 'n')).join('');
      ctx.drawStaticGraphics(propKey, drawButtons, 0, 0, 1, 1, 0, true);
    } else {
      drawButtons();
    }

    // 3) 纯文字层：静止且无弹窗时把全部 10 个道具名与角标数字合成单张文字图集（10 DC → 1 DC）
    if (allStill && !popupOpen) {
      const textKey = `${game.powerLeft}|` + items.map(it => `${it.cnt}:${it.disabled ? 1 : 0}:${it.activePower ? 1 : 0}`).join(',');
      if (this.propBarTextCache?.key !== textKey) {
        const runs: TextRun[] = [];
        for (let idx = 0; idx < items.length; idx++) {
          const { id, b, cnt, activePower, disabled } = items[idx];
          const cx = b.x + b.w / 2;
          runs.push({
            text: activePower ? `生效×${game.powerLeft}` : PROP_SHORT[id],
            x: cx,
            y: b.y + 37,
            options: {
              size: 10.5, weight: 800,
              color: disabled ? 'rgba(90,61,49,0.5)' : activePower ? PAL.scoreInk : PAL.ink,
            },
          });
          runs.push({
            text: String(cnt),
            x: b.x + 53,
            y: b.y + 5,
            options: { size: 9, weight: 800, color: PAL.btnInk },
          });
        }
        this.propBarTextCache = { key: textKey, runs };
      }
      ctx.drawTextBatch(this.propBarTextCache.runs, 'play-propbar');
    } else {
      items.forEach(({ id, b, cnt, activePower, disabled, sc }) => {
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(sc, sc);
        ctx.translate(-cx, -cy);
        if (disabled) ctx.globalAlpha = 0.5;
        this.label(activePower ? `生效×${game.powerLeft}` : PROP_SHORT[id], cx, b.y + 37, { size: 10.5, weight: 800, color: activePower ? PAL.scoreInk : PAL.ink });
        ctx.restore();

        ctx.save();
        ctx.translate(b.x + 53, b.y + 5);
        ctx.scale(sc, sc);
        this.label(String(cnt), 0, 0, { size: 9, weight: 800, color: PAL.btnInk });
        ctx.restore();
      });
    }

    if (canHint) this.drawAidHint(guide);
  }

  private playTool(b: Rect, i: number): void {
    const { ctx } = this;
    rounded(ctx, b.x, b.y, b.w, b.h, 10, TOOL_COLORS[i], '#B59072', 1);
    ctx.roundRect(b.x + 2.5, b.y + 2.5, b.w - 5, b.h - 5, 8);
    ctx.lineWidth = 0.75; ctx.strokeStyle = '#FFF8EC'; ctx.stroke();
  }

  private readonly drawPropPopupGeometry = (): void => {
    const { id, empty } = this.pendingProp!;
    const { ctx } = this;
    const { panel: { x, y, w, h }, cancel, confirm } = PROP_POPUP;
    const { screenTop, screenBottom } = this.mapLayout;
    const cx = CONFIG.W / 2;
    this.drawRoundBtn(this.playPauseButton, 'pause');
    ctx.fillStyle = 'rgba(74,46,36,0.46)';
    ctx.fillRect(0, screenTop, CONFIG.W, screenBottom - screenTop);
    this.levelSurface(x, y, w, h, 24, '#FFF9EC', 5);
    ctx.roundRect(x + 6, y + 6, w - 12, h - 12, 19);
    ctx.lineWidth = 1; ctx.strokeStyle = '#EACFB0'; ctx.stroke();
    this.washiTape(cx, y + 1, 91, 19, -0.087, '#DEC9F6');
    rounded(ctx, 305, 337, 29, 29, 14.5, PAL.honey, '#B88B69');
    ctx.beginPath();
    ctx.moveTo(315.5, 347.5); ctx.lineTo(323.5, 355.5);
    ctx.moveTo(323.5, 347.5); ctx.lineTo(315.5, 355.5);
    ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.line; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, 410, 20, 0, Math.PI * 2);
    ctx.fillStyle = empty ? '#FFE8AE' : '#CEEDE5'; ctx.fill();
    ctx.lineWidth = .85; ctx.strokeStyle = '#C8AE90'; ctx.stroke();
    this.iconProp(id, cx, 409, 12, PAL.ink);
    this.card(cancel.x, cancel.y, cancel.w, cancel.h, 14);
    this.levelSurface(confirm.x, confirm.y, confirm.w, confirm.h, 15, '#F9899B', 4);
    rounded(ctx, confirm.x + 6, confirm.y + 4, confirm.w - 12, 6, 3, '#FFAFBD');
  };

  private drawPropPopup(popup: Readonly<PropPopup>): void {
    const { ctx } = this;
    ctx.drawStaticGraphics(popup.geometryKey, this.drawPropPopupGeometry);
    ctx.drawTextBatch(popup.text, 'prop-popup');
  }

  releaseTextBatch(): void { this.ctx.releaseTextBatch(); }

  private drawToast(): void {
    const { ctx, game, toast } = this;
    if (!toast) return;
    ctx.save();
    ctx.globalAlpha = clamp01(toast.life * 2);
    const playNotice = game.scene === 'play' && !game.paused
      && (toast.text === '最后一钩！' || game.stash.some(Boolean));
    const shopAd = SHOP_AD(game.shopFrom === 'hub');
    const shopReceipt = game.scene === 'shop' && game.shopAdUsed && /^(演示：)?看完广告获得/.test(toast.text);
    const y = playNotice ? 127
      : game.scene === 'play' ? (game.paused ? 548 : 486)
      : game.scene === 'win' ? 580
      : game.scene === 'fail' ? 636
      : game.scene === 'shop' ? 564
      : game.scene === 'garden' ? this.garden.toastY(toast.text)
      : game.scene === 'sign' ? 591
      : game.scene === 'piggy' ? 572
      : game.scene === 'stickers' ? 601
      : game.scene === 'menu' && this.profileOpen ? (this.profileAvatarPicker ? 615 : 548)
      : 218;
    const h = game.scene === 'shop' ? 26 : 34;
    const w = game.scene === 'shop' ? 268 : 305;
    uiShell(ctx, 'result-toast', { x: (CONFIG.W - w) / 2, y: y - h / 2, w, h }, 15, '#FFF3D8');
    if (game.scene === 'shop') {
      const negative = /不足|还差|不够|失败/.test(toast.text);
      ctx.beginPath();
      ctx.arc((CONFIG.W - w) / 2 + 16, y, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = negative ? PAL.coral : PAL.mintSpark;
      ctx.fill();
    }
    const size = Math.min(game.scene === 'shop' ? 12 : 13, (w - (game.scene === 'shop' ? 40 : 30)) / Math.max(1, textW(toast.text, 1)));
    this.label(toast.text, CONFIG.W / 2 + (game.scene === 'shop' ? 6 : 0), y, { size, weight: 800 });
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
          const x = p.x + dx * 0.08 * k, y = p.y + dy * 0.08 * k - (REDUCED ? 0 : Math.sin(raw / 0.3 * Math.PI) * 5);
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
          ctx.translate(m.cx + (p.x - m.cx) * 1.08 * (1 - k), m.cy + (p.y - m.cy) * 1.08 * (1 - k) - arc);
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
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#FFF1B9';
      ctx.stroke();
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
      const tx = cl.x, ty = cl.y + 8 + POND_SHIFT_Y + clawLayoutLift(cl.y);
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
        ctx.ellipse(h.x, h.y + 4, 17 * (0.7 + 0.5 * ik), 6 * (1 - ik * 0.4), 0, 0, 7);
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
    const clear = this.game.clearT > 0;
    ctx.translate(CONFIG.W / 2, (clear ? 278 : 325) + liftY);
    ctx.rotate(p.tilt);
    ctx.scale(inK, inK);
    const size = clear ? 17 : 16;
    const w = Math.max(clear ? 163 : 116, textW(p.text, size) + 26);
    const h = clear ? 36 : 40;
    const fill = clear ? PAL.butter : p.bg === PAL.butter ? '#FFF8E7' : p.bg === PAL.coral ? '#FFD0D7' : p.bg;
    rounded(ctx, -w / 2, 4 - h / 2, w, h, 12, fill, PAL.line, 1.4);
    rounded(ctx, -w / 2, -h / 2, w, h, 12, fill, PAL.line, 1.4);
    ctx.roundRect(-w / 2 + 3, -h / 2 + 3, w - 6, h - 6, 10);
    ctx.strokeStyle = PAL.paper; ctx.lineWidth = 1; ctx.stroke();
    if (!clear) {
      for (const x of [-25, 0, 25]) {
        this.starPath(x, 19, 3.7, .48);
        this.fillStroke(PAL.gold, 1);
      }
    }
    this.label(p.text, 0, clear ? 0 : -1, { size, weight: 800, color: PAL.btnInk });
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
        const outerR = ex.r * (0.65 + 0.85 * easeOutBack(Math.min(1, sk * 1.15)));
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
        this.fillStroke('#FFC86C', 1.5);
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
        const puffColor = pk < 0.62 ? '#FFD38D' : '#FFF0CB';
        const puffs = REDUCED ? 4 : 6;
        for (let i = 0; i < puffs; i++) {
          const ang = ex.seed + (i * Math.PI * 2) / puffs;
          const dist = ex.r * (0.45 + 0.95 * ease);
          const pr = ex.r * (0.19 + 0.22 * Math.sin(pk * Math.PI));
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
  private drawHUD(settledWin = false): void {
    const { ctx, game } = this;
    const lv = game.level;
    const { goal } = lv;
    const order = goal.type === 'order' ? goal.order ?? [] : [];
    const cur = goal.type === 'score' ? Math.round(this.displayScore) : game.goalProgress().cur;
    const barBounce = 1 + spring(this.barPulseT, 0.14);
    const sb = 1 + spring(this.scoreBumpT, 0.16);
    const cb = REDUCED ? 1 : 1 + spring(this.comboPopT, 0.22);
    // 过关收尾：剩余时间或剩余钩数逐格折算成分数（仅显示层，结算数值由核心在收尾结束时写入）
    const clearK = game.clearT > 0 && !game.hasNextStage ? easeOutCubic(clamp01((1 - game.clearT / CONFIG.clearTime - 0.12) / 0.76)) : 0;
    const hookLimited = game.isHookLimited;
    const hooksMax = Math.max(1, game.hooksMax || lv.hookLimit || 1);
    const bonusScore = hookLimited ? Math.max(0, game.hooksLeft) * CONFIG.hookBonusScore : Math.floor(game.timeLeft) * 10;
    // 分数滚动过渡期间按 5 分步进刷新文案，大幅减少小游戏 Label Canvas 纹理重传；收敛或结算时精确显示
    const rollingScore = !settledWin && game.clearT <= 0 && Math.abs(game.score - this.displayScore) >= 1;
    const shownScore = settledWin
      ? game.winScore
      : rollingScore
        ? Math.round(this.displayScore / 5) * 5
        : Math.round(this.displayScore + bonusScore * clearK);
    const shownTime = game.timeLeft * (1 - clearK);
    const shownHooks = Math.max(0, game.hooksLeft) * (1 - clearK);
    const tr = hookLimited ? clamp01(shownHooks / hooksMax) : clamp01(shownTime / lv.time);
    const urgent = !settledWin && game.clearT <= 0 && (hookLimited ? game.hooksLeft <= 3 : game.timeLeft <= 10);
    const tc = urgent ? PAL.danger : PAL.timeInk;
    const pulse = urgent && !REDUCED ? 1 + 0.08 * Math.max(0, Math.sin(game.pondT * 12)) : 1;
    // 连击胶囊：下沿是时间窗倒计时条；狂热时变金色，倒计时条换成狂热剩余时间
    const fever = game.feverT > 0;
    const comboOn = game.combo >= 1 && game.clearT <= 0;
    const comboK = fever ? clamp01(game.feverT / CONFIG.feverTime) : clamp01(game.comboT / CONFIG.comboWindow);

    // 1) 静态 HUD 底卡与关卡圆章：走持久化静态矢量缓存并折叠安全区偏移与震屏平移，避免 60FPS 击穿重建
    const hudDy = this.playHudOffset - (CONFIG.H / 2) * (1 - this.playHudScale);
    ctx.drawStaticGraphics(
      settledWin ? 'play-hud-base-win' : 'play-hud-base',
      () => {
        const { x, y, w, h } = HUD_FRAME;
        this.levelSurface(x, y, w, h, 20, '#FFF8EA', 4);
        if (settledWin) this.drawRoundBtn(PAUSE_BTN, 'pause');
        rounded(ctx, 26, 38, 53, 55, 18, PAL.blush, PAL.line, 1.4);
        ctx.roundRect(29, 41, 47, 49, 15);
        ctx.strokeStyle = '#FFD8D8'; ctx.lineWidth = .8; ctx.stroke();
      },
      0,
      hudDy,
      1,
      this.playHudScale,
      0,
      true,
    );

    // 2) 动态矢量层：进度条 + 连击胶囊 + 倒计时圆盘
    ctx.save();
    ctx.translate(0, this.playHudOffset);
    ctx.scale(1, this.playHudScale);

    if (goal.type === 'order') this.drawOrderChips(order, barBounce);
    else this.drawGoalBar(goal, cur, barBounce);

    if (comboOn) {
      ctx.save();
      ctx.translate(224, 86);
      ctx.scale(cb, cb);
      ctx.roundRect(-30, -9, 60, 18, 9);
      ctx.fillStyle = fever ? PAL.gold : PAL.butter; ctx.fill();
      ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.line; ctx.stroke();
      ctx.restore();
      ctx.roundRect(197, 98, 54, 3.5, 1.75); ctx.fillStyle = PAL.track; ctx.fill();
      if (comboK > 0) {
        ctx.roundRect(197, 98, Math.max(3.5, 54 * comboK), 3.5, 1.75);
        ctx.fillStyle = fever ? PAL.goldDeep : comboK < 0.3 ? PAL.danger : PAL.coral; ctx.fill();
      }
    }

    ctx.save();
    ctx.translate(TIMER_X, 65); ctx.scale(pulse, pulse);
    ctx.beginPath(); ctx.arc(0, 0, 23, 0, 7); ctx.fillStyle = PAL.paper; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = PAL.track; ctx.stroke();
    if (tr > 0) {
      ctx.beginPath(); ctx.arc(0, 0, 23, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * tr);
      ctx.lineCap = 'round'; ctx.strokeStyle = urgent ? PAL.danger : PAL.mintDeep; ctx.stroke();
    }
    ctx.restore();

    // 2) 精灵层：订单小票上的团子头像（完成的换开心脸）
    order.forEach((l, i) => {
      ctx.save();
      ctx.translate(ORDER_CHIP_X(i) + 11, 66);
      ctx.sprite(`dolls-tray/${l.id}-${(game.kindDone[l.id] ?? 0) >= l.n ? 'happy' : 'normal'}`, { scale: 7 / REF_R });
      ctx.restore();
    });
    const goalNames: Record<LevelGoal['type'], string> = {
      groups: '目标  凑齐三只消除', score: '目标  拿到分数',
      order: '订单  消除指定的团子', combo: `目标  连着消除 ${goal.n} 次`,
      rescue: '目标  打捞' + (game.level.cargo ?? '大礼盒'),
    };
    const progressText = `${Math.min(cur, goal.n)} / ${goal.n}`;
    const progressSize = goal.n > 99 ? 11 : 13;
    if (goal.type === 'rescue' && !game.level.cargo) {
      // 寻宝目标行右侧绘制迷你手账礼盒小图标（紧贴进度计数左侧，与两侧文字保持 >= 6px 间距）
      const iconX = (93 + textW(goalNames.rescue, 11.5) + 257 - textW(progressText, progressSize)) / 2;
      ctx.save();
      ctx.translate(iconX, 45);
      ctx.roundRect(-5, -4, 10, 8, 2);
      this.fillStroke(PAL.butter, 1.3);
      ctx.fillStyle = PAL.coral;
      ctx.fillRect(-1.5, -4, 3, 8);
      ctx.fillRect(-5, -1, 10, 2.5);
      ctx.restore();
    }

    // 3) 纯文字层：连续绘制 HUD 所有 Label
    const lvNum = game.levelIdx + 1;
    const lvSize = game.daily ? 13 : lvNum >= 1000 ? 13 : lvNum >= 100 ? 16 : 23;
    this.label(game.daily ? '每日' : '第', 52.5, 52, { size: 10, weight: 700, color: PAL.btnInk });
    this.label(game.daily ? '挑战' : String(lvNum), 52.5, 70, { size: lvSize, weight: 800, color: PAL.btnInk });
    if (!game.daily) this.label('关', 68, 82, { size: 8, weight: 800 });
    this.label(goalNames[goal.type], 93, 45, { size: 11.5, weight: 800, color: PAL.ink, align: 'left' });
    this.label(progressText, 257, 45, { size: progressSize, weight: 800, color: PAL.ink, align: 'right' });
    order.forEach((l, i) => {
      const done = (game.kindDone[l.id] ?? 0) >= l.n;
      this.label(done ? '✓' : `${Math.min(game.kindDone[l.id] ?? 0, l.n)}/${l.n}`, ORDER_CHIP_X(i) + 34, 66,
        { size: 10, weight: 800, color: done ? PAL.timeInk : PAL.ink });
    });

    ctx.save();
    ctx.translate(93, 86); ctx.scale(sb, sb);
    this.label(`分数 ${shownScore}`, 0, 0, { size: 12, weight: 700, color: PAL.ink2, align: 'left' });
    ctx.restore();
    if (comboOn) {
      const comboText = fever ? `狂热 x${game.combo}` : game.combo > 1 ? `连击 x${game.combo}` : '再消 x2';
      ctx.save();
      ctx.translate(224, 86); ctx.scale(cb, cb);
      this.label(comboText, 0, 0.5, { size: 11, weight: 800, color: fever ? PAL.btnInk : PAL.scoreInk });
      ctx.restore();
    }

    ctx.save();
    ctx.translate(TIMER_X, 65); ctx.scale(pulse, pulse);
    this.label(hookLimited ? String(Math.round(shownHooks)) : String(Math.ceil(shownTime)), 0, -4, { size: 18, weight: 800, color: tc });
    this.label(hookLimited ? '钩' : '秒', 0, 12, { size: 9, weight: 700, color: PAL.ink2 });
    ctx.restore();
    // 压哨「最后一钩！」明确加时提示胶囊
    if (game.overtime) {
      const op = REDUCED ? 1 : 0.75 + 0.25 * Math.sin(game.pondT * 10);
      ctx.save();
      ctx.globalAlpha *= op;
      this.card(TIMER_X - 30, 91, 60, 17, 8.5, PAL.coral, 2);
      this.label('最后一钩！', TIMER_X, 99.5, { size: 9.5, weight: 800, color: PAL.btnInk });
      ctx.restore();
    }
    ctx.restore();
  }

  /** 目标进度条（组数关与连击关带刻度） */
  private drawGoalBar(goal: LevelGoal, cur: number, bounce: number): void {
    const { ctx } = this;
    const ratio = clamp01(cur / goal.n);
    ctx.save();
    ctx.translate(175, 65);
    ctx.scale(1, bounce);
    ctx.translate(-175, -65);
    rounded(ctx, 93, 58, 164, 14, 7, PAL.track, '#C6AA92');
    if (ratio > 0) {
      const fillW = Math.max(9, 160 * ratio);
      ctx.roundRect(95, 60, fillW, 10, 5); ctx.fillStyle = PAL.mintDeep; ctx.fill();
      if (this.barShine > 0) {
        ctx.save();
        ctx.globalAlpha *= this.barShine * 0.55;
        ctx.roundRect(95, 60, fillW, 10, 5);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.restore();
      }
      if (!REDUCED && this.barSweepT < 0.35 && fillW > 22) {
        const k = easeOutCubic(this.barSweepT / 0.35);
        const sw = Math.min(24, fillW * 0.4);
        const sx = 95 + 4 + Math.max(0, fillW - sw - 8) * k;
        ctx.save();
        ctx.globalAlpha *= Math.sin(k * Math.PI) * 0.65;
        ctx.roundRect(sx, 60, sw, 10, 5);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.restore();
      }
    }
    if (goal.type === 'groups' || goal.type === 'combo' || goal.type === 'rescue') {
      ctx.strokeStyle = 'rgba(107,74,58,0.35)'; ctx.lineWidth = 1.2;
      const ticks = Math.min(7, goal.n);
      for (let k = 1; k < ticks; k++) {
        const x = 93 + 164 * k / ticks;
        ctx.beginPath(); ctx.moveTo(x, 60); ctx.lineTo(x, 70); ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 订单关的目标区：每行订单一张小票（团子头像与数字由 drawHUD 在精灵层 / 文字层补上） */
  private drawOrderChips(order: OrderLine[], bounce: number): void {
    const { ctx, game } = this;
    order.forEach((l, i) => {
      const done = (game.kindDone[l.id] ?? 0) >= l.n;
      const cx = ORDER_CHIP_X(i) + 25.5;
      ctx.save();
      ctx.translate(cx, 66); ctx.scale(1, bounce); ctx.translate(-cx, -66);
      rounded(ctx, cx - 25.5, 57, 51, 18, 7, done ? PAL.mint : PAL.honey, '#C8A882', .75);
      ctx.restore();
    });
  }

  /** 词条标签上的状态提示 */
  private modHint(mod: ModId): string {
    const g = this.game;
    if (mod === 'tide') {
      if (g.tideUp) return '团子已上浮';
      const left = CONFIG.tidePeriod - CONFIG.tideUpTime - (g.modT % CONFIG.tidePeriod);
      return `${Math.ceil(left)} 秒后涨潮`;
    }
    if (mod === 'current') return g.currentV > 6 ? '水流向右' : g.currentV < -6 ? '水流向左' : '水流转向中';
    if (mod === 'school') return '同款凑在一起游';
    if (mod === 'golden') return g.isHookLimited ? `双倍分 +${CONFIG.goldenHooks} 钩` : `双倍分 +${CONFIG.goldenTime} 秒`;
    return '深水区看不清';
  }

  /** 和规则并排时，金光团子的头像替代色点。 */
  private drawModTag(mod: ModId): void {
    const { ctx, game } = this;
    const paired = game.rules.length > 0 || !!game.level.feature;
    const name = MODS[mod].name;
    const hint = this.modHint(mod);
    const goldId = mod === 'golden' ? game.goldenId : null;
    const nameW = textW(name, 12);
    const w = clamp(41 + nameW + textW(hint, 11), 122, paired ? MOD_WIDTH : TAG_RIGHT - TAG_LEFT);
    const x = paired ? TAG_RIGHT - w : TAG_LEFT, y = TAG_Y, h = TAG_H;
    const live = game.tideUp;
    const pop = live && !REDUCED ? 1 + 0.03 * Math.sin(game.pondT * 10) : 1;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2); ctx.scale(pop, pop); ctx.translate(-(x + w / 2), -(y + h / 2));
    const fill = live ? PAL.butter : mod === 'school' ? '#F8D5DB' : mod === 'golden' ? '#FFEDB8' : MOD_COLOR[mod];
    this.drawTagGeometry(`play-mod-${mod}-${x}-${w}-${fill}-${!!goldId}`, () => {
      rounded(ctx, x, y + 2, w, h, 11, '#C99773', '#B88B69');
      rounded(ctx, x, y, w, h, 11, fill, '#A98366');
      if (!goldId) {
        ctx.beginPath(); ctx.arc(x + 13, y + h / 2, 5.5, 0, 7); this.fillStroke(MOD_COLOR[mod], 1.4);
      }
    });
    if (goldId) {
      ctx.save();
      ctx.translate(x + 13, y + h / 2);
      ctx.sprite(`dolls-tray/${goldId}-normal`, { scale: 8 / REF_R });
      ctx.restore();
    }
    this.label(name, x + 24, y + h / 2 + 0.5, { size: 12, weight: 800, align: 'left' });
    this.label(hint, x + 30 + nameW, y + h / 2 + 0.5,
      { size: Math.min(11, (w - 38 - nameW) / textW(hint, 1)), weight: 700, color: PAL.line, align: 'left' });
    ctx.restore();
  }

  /** 迷雾：沿着起伏的雾面逐层淡入 */
  private drawFog(fogY: number): void {
    const { ctx, game } = this;
    const P = CONFIG.pond;
    const t = REDUCED ? 0 : game.pondT;
    const top = (x: number) => fogY + Math.sin(x * 0.023 + t * 0.6) * 9;
    // 池塘底角是圆角（半径约 14），雾的底边跟着收一下
    const bottom = (x: number) => {
      const d = Math.min(x - P.x0 - 2, P.x1 - 2 - x);
      return P.y1 - 2 - (d < 14 ? 14 - Math.sqrt(Math.max(0, 196 - (14 - d) ** 2)) : 0);
    };
    const left = P.x0 + 2, right = P.x1 - 2;
    const points = Array.from({ length: Math.ceil((right - left) / 18) + 1 },
      (_, i) => Math.min(right, left + 18 * i));
    ctx.save();
    ctx.fillStyle = FOG_COLOR;
    for (let band = 0; band < 8; band++) {
      const u = (band + 1) / 9;
      ctx.globalAlpha = .115 * (4 * u * (1 - u));
      ctx.beginPath();
      for (const [i, x] of points.entries()) {
        const y = Math.min(bottom(x), top(x) - 34 + 10.8 * band);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = points.length - 1; i >= 0; i--) ctx.lineTo(points[i], bottom(points[i]));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSlipBanner(): void {
    const { ctx, game } = this;
    ctx.save();
    ctx.globalAlpha = clamp01(game.slipBanner * 2);
    this.levelSurface(61, 166, 253, 51, 15, '#FFDBE1', 3);
    this.label('哎呀，火龙果滑走了', CONFIG.W / 2, 180, { size: 15, weight: 800 });
    this.label('看广告可稳住钩子，不再滑脱', CONFIG.W / 2, 197, { size: 11, weight: 600, color: PAL.ink });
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
    const tip: IntroRow | null = game.daily ? { head: '每日挑战', text: '今天大家打的都是这一局' }
      : first ? { head: '怎么玩', text: game.unlock === 1 ? '弧线亮起时点一下，先抓 3 只小猫凑一组' : '弧线亮起时点一下抓取，凑齐 3 只同款消除' }
      : lv.tip ? { head: lv.feature ? chapterName(Math.floor(game.levelIdx / CHAPTER_SIZE)) : '小提示', text: lv.tip }
      : null;
    const modDesc = mod === 'golden' && game.isHookLimited
      ? `金光团子双倍分，消除还加 ${CONFIG.goldenHooks} 钩`
      : mod ? MODS[mod].desc : '';
    const rows: (IntroRow | null)[] = [
      game.dualRuleIntro ? { head: '双规则 · 首次联动', text: '等闪光照出目标，再擦边推开挡路的团子' } : null,
      tip,
      mod ? { head: `本局词条「${MODS[mod].name}」`, text: modDesc } : null,
      // 章节规则：第一次见到写成「新规则」+ 怎么用；之后写本章规则 + 玩法（Boss 关写 Boss 变化）
      ...game.rules.map((r): IntroRow => ({
        head: game.ruleFirst ? `新规则「${RULES[r.id].name}」` : `本章规则「${RULES[r.id].name}」`,
        text: r.boss && !game.ruleFirst ? `Boss：${RULES[r.id].bossDesc}`
          : r.id === 'night' && lv.feature === 'light' ? '光柱独立移动，团子会定时闪光'
          : RULES[r.id].desc,
      })),
      fresh.length ? { head: '新朋友', text: this.freshText(fresh) } : null,
      teach ? { head: `新道具「${PROPS[teach].name}」`, text: PROPS[teach].desc } : null,
      game.introNote ? { head: '开局礼物', text: game.introNote } : null,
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
  introLayout(): { top: number; h: number; stride: number; btn: Button; rows: IntroRow[] } {
    const rows = this.introRows();
    const stride = rows.length > 5 ? 44 : 53;
    const extra = Math.max(0, rows.length * stride - 147);
    const top = 139 - Math.min(88, Math.round(extra / 2));
    const h = 388 + extra;
    const btn: Button = { x: 57, y: top + h - 106, w: 261, h: 49, label: '开始' };
    return { top, h, stride, btn, rows };
  }

  /** 短说明卡在开始按钮上方演示本关的打捞物或三消组合。 */
  private drawIntroTarget(y: number): void {
    const { ctx, game } = this;
    const { goal, dolls, cargo } = game.level;
    ctx.save();
    ctx.translate(CONFIG.W / 2, y);
    if (goal.type === 'rescue') {
      const model = cargo && CARGO_SPRITES[cargo];
      const sprite = model && ctx.hasSprite('voyage/' + model) ? 'voyage/' + model : 'items/gift-box';
      rounded(ctx, -33, -32, 66, 64, 32, PAL.mint, '#83BFB3');
      ctx.sprite(sprite, { scale: model === 'mail' ? 1.7 : 1.15 });
    } else {
      const match = goal.order?.[0]?.id ?? DOLL_IDS.find(id => (dolls[id] ?? 0) >= 3);
      if (match) {
        for (const side of [-1, 0, 1]) {
          ctx.save();
          ctx.translate(side * 46, side ? 3 : -3);
          ctx.rotate(side * .12);
          this.drawDollSprite({ typeId: match, r: 19, blink: 1 }, side ? 'normal' : 'happy', 'dolls');
          ctx.restore();
        }
      }
    }
    this.drawResultSparkles([[-82, -7, 4], [80, 6, 4], [72, -12, 2.5], [-73, 12, 2.5]]);
    ctx.restore();
  }

  /** 开局说明弹框：关卡目标 + 本局要注意的事，点「开始」后才计时 */
  private drawIntroPanel(): void {
    const { ctx, game } = this;
    const lv = game.level;
    const { top, h, stride, btn, rows } = this.introLayout();
    const goalHints: Record<LevelGoal['type'], string> = {
      groups: `目标：消除 ${lv.goal.n} 组`,
      score: `目标：拿到 ${lv.goal.n} 分`,
      order: `目标：消除订单上的团子，共 ${lv.goal.n} 组`,
      combo: `目标：${CONFIG.comboWindow} 秒内连着消除 ${lv.goal.n} 次`,
      rescue: `目标：钩上 ${lv.goal.n} 个${lv.cargo ?? '大礼盒'}`,
    };
    ctx.save();
    this.panelIn(top + h / 2, this.introT, 140 / 255, '#38231F');
    const shell = `level-intro-card-${rows.length}`;
    const baked = ctx.hasSprite(`ui/shell-${shell}`);
    if (baked) uiShell(ctx, shell, { x: 26, y: top, w: 323, h }, 24);
    else this.levelPanel(top, h, PAL.mint);
    const timeText = game.isHookLimited ? `限钩 ${game.hooksMax} 钩` : `限时 ${Math.ceil(game.timeLeft)} 秒`;
    this.label(game.daily ? '每日挑战' : `第 ${game.levelIdx + 1} 关`, CONFIG.W / 2, top + 40, { size: 24, weight: 800 });
    const hint = goalHints[lv.goal.type];
    const firstGoal = lv.stages ? hint.replace('目标：', '第一段：') : hint;
    this.label(firstGoal, CONFIG.W / 2, top + 68, { size: 11.8, weight: 800, color: PAL.ink2 });
    if (baked) this.label(timeText, 187.5, top + 100, { size: 13, weight: 800 });
    else this.levelBadge(126, top + 88, 123, timeText, PAL.mint);
    if (game.sideGoal) this.label(game.challengeText, CONFIG.W / 2, top + 122, { size: 10.5, weight: 800, color: PAL.mintDeep });
    if (!baked) rows.forEach((_, i) => this.levelRow(47, top + 135 + i * stride, 281, stride - 5,
      INTRO_COLORS[i % INTRO_COLORS.length]));
    rows.forEach((r, i) => {
      const y = top + 135 + i * stride, height = stride - 5, cy = y + height / 2;
      if (baked) this.label(String(i + 1), 71, cy, { size: 11, weight: 800 });
      else this.levelBadge(56, cy - 11, 30, String(i + 1), PAL.butter, 22);
      this.label(r.head, 95, cy - 7, { size: 14, weight: 800, align: 'left' });
      const size = Math.min(10.5, 10.5 * 224 / textW(r.text, 10.5));
      this.label(r.text, 95, cy + 10, { size, weight: 600, color: PAL.ink2, align: 'left' });
    });
    if (rows.length <= 1) this.drawIntroTarget((top + 135 + rows.length * stride + btn.y) / 2);
    if (baked) this.label(btn.label, CONFIG.W / 2, btn.y + btn.h / 2, { size: 24, weight: 800, color: PAL.btnInk });
    else this.levelButton(btn, 'introStart', true, 24);
    const startTip = game.isHookLimited ? '本关限钩，瞄准后再出手' : '准备好了再点，点了才开始计时';
    this.label(startTip, CONFIG.W / 2, top + h - 32, { size: 11, weight: 600, color: PAL.ink2 });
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

  drawWelcomeSign(x: number, y: number): void {
    if (this.game.unlock <= 10) return;
    const name = Array.from(this.profile?.nickname || '团子').slice(0, 6).join('') + '的小岛';
    rounded(this.ctx, x - 42, y - 10, 84, 20, 6, PAL.honey, PAL.line, 1.4);
    this.label(name, x, y, { size: Math.min(11, 740 / textW(name, 10)), weight: 800 });
  }

  private drawMenu(): void {
    this.home.drawMenu(this.game.pondT + this.homeTimeOffset, this.game.unlock, this.totalHomeStars(), this.homeStartT, this.homeBadges());
    this.drawWelcomeSign(CONFIG.W / 2, 475);
    if (this.profile && !this.profileOpen) this.drawProfileButton(this.profileHomeButton, 'profile-entry', 11);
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
      if (!ctx.hasSprite('ui/shell-picker')) this.drawProfileClose(PROFILE_BTN.pickerClose);
      this.label('更换头像', cx, 133, { size: 22, weight: 800 });
      this.label('在乐园合成到 3 级，即可解锁对应头像', cx, 161, { size: 11.8, weight: 800, color: PAL.ink2 });
      this.profileAvatarChoices.forEach((id, i) => {
        const r = profileAvatarCell(i);
        const unlocked = this.isProfileAvatarUnlocked(id);
        const selected = !profile.avatar && profile.avatarId === id;
        uiShell(ctx, unlocked ? 'avatar-active' : 'avatar-locked', r, 12, unlocked ? PAL.mint : '#F3EBDC', 2);
        ctx.save();
        ctx.translate(r.x + r.w / 2, r.y + 27);
        ctx.sprite(`dolls/${id}-${unlocked ? 'happy' : 'normal'}`, { scale: .68 });
        ctx.restore();
        this.label(selected ? '使用中' : unlocked ? '可使用' : '未解锁', r.x + r.w / 2, r.y + 58,
          { size: 10, weight: 800 });
      });
      if (this.profileBusy) this.label('正在保存…', cx, 480, { size: 12, weight: 500, color: PAL.ink2 });
      this.drawProfileButton(PROFILE_BTN.pickerBack, 'picker-back', 14);
      if (this.profileAvatarPage > 0) this.drawProfileBadge(PROFILE_BTN.pickerPrev, 20);
      if (this.profileAvatarPage + 1 < AVATAR_PAGES) this.drawProfileBadge(PROFILE_BTN.pickerNext, 20);
      return;
    }
    const wechat = !this.profileBusy && this.profileWeChat;
    const shell = `profile-card-${wechat ? 'wechat' : 'local'}`;
    const baked = ctx.hasSprite(`ui/shell-${shell}`);
    if (baked) uiShell(ctx, shell, PROFILE_PANEL, 24, PAL.cream, 6);
    else if (ctx.isSpritePending(`ui/shell-${shell}`)) this.card(PROFILE_PANEL.x, PROFILE_PANEL.y, PROFILE_PANEL.w, PROFILE_PANEL.h, 24, PAL.cream, 6);
    else uiShell(ctx, 'profile', PROFILE_PANEL, 24, PAL.cream, 6);
    if (!baked) this.drawProfileClose(PROFILE_BTN.close);
    ctx.save();
    ctx.translate(184, 278);
    if (this.profileAvatar) ctx.spriteFrame(this.profileAvatar, 56, 56);
    else {
      ctx.scale(1.45 / (23 / REF_R), 1.45 / (23 / REF_R));
      this.drawDoll({ typeId: profile.avatarId, r: 23, blink: 1 }, 'happy', 'dolls');
    }
    ctx.restore();
    this.label('我的信息', cx, 205, { size: 24, weight: 800 });
    if (!baked) {
      const { x, y, w, h } = PROFILE_BTN.avatar;
      rounded(ctx, x, y, w, h, 12, '#FAE9C7', '#B58865');
    }
    this.label(PROFILE_BTN.avatar.label, 276, 283, { size: 11, weight: 500 });
    const nameSize = Math.min(19, 260 / Math.max(1, textW(profile.nickname, 1)));
    this.label(profile.nickname, cx, 338, { size: nameSize, weight: 800 });
    this.drawProfileButton(PROFILE_BTN.edit, 'profile-action', 15, baked);
    this.drawProfileButton(PROFILE_BTN.random, 'profile-action', 15, baked);
    if (this.profileBusy) this.label('正在连接…', cx, 428, { size: 11, weight: 500, color: PAL.ink2 });
    else if (wechat) this.drawProfileButton(PROFILE_BTN.wechat, 'profile-wechat', 15, baked);
  }

  private drawProfileButton(b: Button, shell: string, size: number, baked = false): void {
    if (!baked) uiShell(this.ctx, shell, b, b.h * .4);
    this.label(b.label, b.x + b.w / 2, b.y + b.h / 2, { size, weight: 800, color: PAL.btnInk });
  }

  private drawProfileBadge(b: Button, size: number, fill: string = PAL.honey, weight = 800): void {
    rounded(this.ctx, b.x, b.y, b.w, b.h, b.h / 2, fill, '#B88B69');
    this.label(b.label, b.x + b.w / 2, b.y + b.h / 2, { size, weight });
  }

  private drawProfileClose(b: Button): void {
    const { ctx } = this;
    rounded(ctx, b.x, b.y, b.w, b.h, b.h / 2, '#FAE9C7', '#B58865');
    const x = b.x + b.w / 2, y = b.y + b.h / 2, r = 5;
    ctx.beginPath();
    ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r);
    ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r);
    ctx.lineWidth = 1.8; ctx.strokeStyle = '#593C2D'; ctx.stroke();
  }

  /** 手账小圆章按钮（与静音章同款底）：回首页 / 返回 / 上一页 / 下一页 / 暂停 */
  drawRoundBtn(r: Rect, icon: 'home' | 'back' | 'prev' | 'next' | 'pause', key?: string): void {
    const { ctx } = this;
    const s = key === undefined ? 1 : this.btnScale(key);
    ctx.save();
    ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
    ctx.scale(s, s);
    if (icon === 'pause') {
      const h = PAUSE_BTN.h;
      ctx.scale(1, r.h / h);
      this.levelSurface(-r.w / 2, -h / 2, r.w, h, 12, '#FAE6C6', 2);
      rounded(ctx, -r.w / 2 + 2, -h / 2 + 2, r.w - 4, h - 5, 10, PAL.paper, '#E9C9A4', .8);
      ctx.fillStyle = PAL.line;
      ctx.roundRect(-5, -7.5, 3, 12, 1); ctx.fill();
      ctx.roundRect(2, -7.5, 3, 12, 1); ctx.fill();
      ctx.restore();
      return;
    }
    const pager = icon === 'prev' || icon === 'next';
    if (!pager) {
      ctx.beginPath(); ctx.arc(0, 2, r.w / 2, 0, 7); ctx.fillStyle = PAL.shadow; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(0, 0, r.w / 2, 0, 7);
    if (pager) {
      ctx.fillStyle = '#FFF1D6'; ctx.fill();
      ctx.strokeStyle = '#C8A483'; ctx.lineWidth = .9; ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r.w / 2 - 1.2, Math.PI, Math.PI * 2);
      ctx.strokeStyle = '#FFFAED'; ctx.lineWidth = 1.2; ctx.stroke();
    } else this.fillStroke(key === 'hubBack' ? '#FFE6A7' : PAL.paper, 1.8);
    if (icon === 'home') {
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
      ctx.moveTo(1.25 * d, -3); ctx.lineTo(-1.5 * d, 0); ctx.lineTo(1.25 * d, 3);
      ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#593C2D'; ctx.stroke();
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
      rounded(ctx, cx - s * .98, cy - s * .37, s * 1.96, s * .5, 2, PAL.coral, PAL.ink, 1.2);
      rounded(ctx, cx - s * .22, cy - s * .08, s * .44, s * .44, 1, PAL.gold, PAL.ink, 1);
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
      ctx.beginPath();
      ctx.moveTo(cx + s * .27, cy - s * .58);
      ctx.lineTo(cx + s * .72, cy - s * .95);
      ctx.lineTo(cx + s * .79, cy - s * .33);
      this.fillStroke(PAL.berry, 1.3);
      ctx.beginPath(); ctx.arc(cx + s * .46, cy, s * .12, 0, 7);
      ctx.fillStyle = PAL.ink; ctx.fill();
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
    ctx.beginPath(); ctx.arc(cx, cy - r * .09, r * .74, 0, 7);
    ctx.fillStyle = '#FFE49A'; ctx.fill();
    ctx.lineWidth = Math.max(.65, r * .1); ctx.strokeStyle = '#BE883F'; ctx.stroke();
    this.starPath(cx, cy - r * .07, r * .41);
    ctx.fillStyle = '#E5A645'; ctx.fill();
  }

  private collectionCoin(cx: number, cy: number, r: number): void {
    const { ctx } = this;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#FFDF87'; ctx.fill();
    ctx.lineWidth = Math.max(.75, r * .10); ctx.strokeStyle = '#9A6B43'; ctx.stroke();
    this.starPath(cx, cy, r * .66);
    ctx.fillStyle = '#FFF0AA'; ctx.fill();
    ctx.lineWidth = Math.max(.6, r * .10); ctx.stroke();
  }

  private mapSprite(key: string, x: number, y: number, w: number, h: number): boolean {
    const name = `map/${key}`;
    if (!this.ctx.hasSprite(name)) return false;
    this.ctx.save();
    this.ctx.translate(x, y);
    this.ctx.spriteSized(name, w, h);
    this.ctx.restore();
    return true;
  }

  /** 地图只在手账内换页，预读相邻两章。 */
  private drawMapScene(ch: number): void {
    const { ctx } = this;
    const { viewTop, footerTop, centerY } = this.mapLayout;
    const height = footerTop - viewTop;
    rounded(ctx, 16, viewTop - 2, 343, height + 12, 16, '#DDB69A', PAL.line, 1.5);
    rounded(ctx, 16, viewTop - 6, 343, height + 12, 16, '#FFFCF5', PAL.line, 1.5);
    const pos = (this.trackedMapH - MAP_BOTTOM_PAD - this.mapScroll - centerY + MAP_STEP / 2) / CHAPTER_H;
    const scene = (c: number) => `map/scene-${Math.min(c, CHAPTER_COUNT) + 1}`;
    const last = this.visibleChapters() - 1;
    const ready = ctx.hasSprite(scene(ch));
    const prev = ch > 0 && ctx.hasSprite(scene(ch - 1));
    const next = ch < last && ctx.hasSprite(scene(ch + 1));
    const paint = (name: string, alpha = 1) => {
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.translate(CONFIG.W / 2, centerY);
      ctx.spriteSized(name, 332, height);
      ctx.restore();
    };
    if (!ready) {
      if (this.lastMapScene && ctx.hasSprite(this.lastMapScene)) paint(this.lastMapScene);
      else rounded(ctx, 21.5, viewTop, 332, height, 18, '#E3F6F4', '#B5CCC1');
      return;
    }
    this.lastMapScene = scene(ch);
    const adjacent = pos < ch + .5 ? ch - 1 : ch + 1;
    const distance = Math.abs(pos - Math.max(ch, adjacent));
    const blend = !REDUCED && distance < .12 && (adjacent < ch ? prev : next) && scene(adjacent) !== scene(ch);
    if (!blend) {
      paint(scene(ch));
      return;
    }
    const upper = Math.max(ch, adjacent);
    const t = clamp01(.5 + (pos - upper) / .24);
    paint(scene(upper - 1));
    paint(scene(upper), t * t * (3 - 2 * t));
  }

  private drawMapTrail(startCh: number, endCh: number): void {
    const { ctx } = this;
    const { viewTop, footerTop } = this.mapLayout;
    const last = this.visibleChapters() - 1;
    for (let ch = startCh; ch <= endCh; ch++) {
      const first = ch * CHAPTER_SIZE;
      const base = mapNodeAt(first, this.trackedMapH).y - this.mapScroll;
      if (base < viewTop || base - CHAPTER_H > footerTop) continue;
      // 末章不向外延伸；相同形状的点线只平移，不随拖动重建。
      const count = ch === last ? CHAPTER_SIZE - 1 : CHAPTER_SIZE;
      const passed = clamp(this.mapCurIdx - first, 0, count);
      ctx.drawStaticGraphics(`map-trail-${ch - startCh}-${count}-${passed}`, () => {
        ctx.lineCap = 'round';
        for (let i = 0; i < count; i++) {
          const a = mapNodeAt(i, MAP_BOTTOM_PAD), b = mapNodeAt(i + 1, MAP_BOTTOM_PAD);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.bezierCurveTo(a.x, a.y - 35, b.x, b.y + 35, b.x, b.y);
          ctx.setLineDash([]);
          ctx.lineWidth = 6; ctx.strokeStyle = '#FFFFFFA6'; ctx.stroke();
          ctx.setLineDash([.5, 7]);
          ctx.lineWidth = 2.65; ctx.strokeStyle = i < passed ? '#DB9864' : '#A98C70'; ctx.stroke();
        }
      }, 0, base, 1, 1, 0, true);
    }
  }

  /** 航线与关卡共用地图坐标，顶栏与底部按钮固定。 */
  private drawLevelSelect(): void {
    const { ctx, game } = this;
    this.syncMapHeight();
    const S = this.mapScroll, mapH = this.trackedMapH;
    const { topOffset, viewTop, footerTop } = this.mapLayout;
    const { back, rank, current, play, daily, tabs } = this.mapControls;
    const ch = this.page;
    const curIdx = this.mapCurIdx;
    const stars = game.stars;
    const total = Object.values(stars).reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0);
    this.drawMapScene(ch);
    const [startCh, endCh] = this.visibleChapterRange();
    const first = startCh * CHAPTER_SIZE, last = (endCh + 1) * CHAPTER_SIZE;
    ctx.save();
    ctx.pushClip(22, viewTop, 331, footerTop - viewTop);
    this.drawMapTrail(startCh, endCh);
    const sprite = (name: string, x: number, y: number, scale: number, angle = 0, alpha = 1) => {
      ctx.save();
      ctx.translate(x, y); ctx.rotate(angle); ctx.globalAlpha *= alpha;
      ctx.sprite(name, { scale });
      ctx.restore();
    };
    // 地标关右侧的小岛随航线移动。
    for (let c = startCh; c <= endCh; c++) {
      const sea = Math.floor(c / 5);
      const goal = (c + 1) * CHAPTER_SIZE;
      const y = mapNodeAt(goal - 1, mapH).y - S;
      if (goal !== LANDMARK_LEVELS[sea] || y < viewTop - 35 || y > footerTop + 35) continue;
      const island = 'voyage/island-' + sea;
      if (!ctx.hasSprite(island)) continue;
      const bob = REDUCED ? 0 : 2 * Math.sin(this.mapT * 2 + c);
      sprite('pond/wave', 240, y + 15, .95);
      sprite(island, 240, y - 4 + bob, .92, 0, goal <= game.unlock ? 1 : .55);
      if (game.landmarkAvailable(sea)) sprite('fx/sparkle-gold', 262, y - 18 - bob, .7);
    }
    const tickets: { i: number; n: MapTicket; sc: number }[] = [];
    for (let i = first; i < last; i++) {
      const n = this.mapTicketOnScreen(i, curIdx);
      if (n.y < viewTop - 48 || n.y > footerTop + 48) continue;
      const pop = REDUCED ? 1 : easeOutBack(clamp01((this.mapT - (i % CHAPTER_SIZE) * .025) / .24));
      const sc = pop * this.btnScale(`lv${i}`);
      if (sc <= .01) continue;
      tickets.push({ i, n, sc });
    }
    for (const layer of ['shell', 'marks', 'mascot', 'label'] as const) {
      for (const { i, n, sc } of tickets) {
        ctx.save(); ctx.translate(n.x, n.y); ctx.scale(sc, sc);
        this.drawMapTicket(i, n, stars[i] ?? 0, layer);
        ctx.restore();
      }
    }
    ctx.popClip();
    ctx.restore();

    this.drawRoundBtn(back, 'back', 'hubBack');
    this.drawChapterHeading(ch, topOffset, curIdx);
    for (const [name, x, value, label] of [['stars', 61, total, '总星数'], ['coins', 314, game.coins, '金币']] as const) {
      if (this.mapSprite(name, x, 98 + topOffset, 82, 25)) {
        this.label(String(value), x + 7, 98 + topOffset, { size: Math.min(13, 49 / textW(String(value), 1)), weight: 800 });
      } else this.levelBadge(x - 45, 86 + topOffset, 90, `${label}  ${value}`);
    }

    if (this.showMapCurBtn) this.levelButton({ ...current, label: '回到当前关' }, 'mapCur', false, 11);
    this.drawRankBadge(rank);
    this.garden.drawHouse();

    this.levelButton({ ...play, label: `继续闯关 · 第 ${curIdx + 1} 关` }, 'hubPlay', true, 15);
    if (game.winStreak >= 1) {
      const text = `连胜 ×${game.winStreak}`;
      const w = textW(text, 11) + 18;
      this.levelBadge(play.x + play.w - w - 8, play.y - 12, w, text, PAL.butter, 17);
    }
    const dailyOpen = game.dailyUnlocked;
    const dailyRec = game.dailyRec;
    if (dailyOpen) {
      this.levelButton({ ...daily, label: dailyRec.wins > 0 ? '每日再挑战' : '每日挑战' }, 'hubDaily', false, 14);
      if (dailyRec.wins === 0 || this.rank.hasUnclaimedDaily) this.redDot(daily.x + daily.w - 10, daily.y + 6);
    } else {
      this.levelButton(daily, 'hubDaily', false, 13, `第 ${DAILY_UNLOCK_LEVEL} 关解锁`);
    }
    const dot: Partial<Record<HubTabKey, boolean>> = {
      sign: game.canSign, stickers: game.stickerClaimable, piggy: game.piggyReady,
    };
    HUB_TABS.forEach(({ key, label }, i) => {
      const b = tabs[i], cx = b.x + b.w / 2;
      this.levelPress(b, `tab_${key}`, () => {
        if (!this.mapSprite(key, cx, b.y + 27, b.w + 2, b.h + 4)) {
          this.levelSurface(b.x, b.y, b.w, b.h, 11, MAP_TAB_COLORS[i], 2);
          this.iconHub(key, cx, b.y + 18, 11);
        }
        if (dot[key]) this.redDot(b.x + b.w - 8, b.y + 6);
        this.label(label, cx, b.y + 39, { size: 11.3, weight: 800 });
      });
    });
  }

  private drawRankBadge(r: Rect): void {
    const { ctx } = this;
    this.levelPress(r, 'rankBtn', () => {
      ctx.save();
      ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
      rounded(ctx, -18, -18, 36, 36, 18, '#FFFCF4', '#BA9976');
      ctx.sprite('ui/home-icon-rank', { scale: .48 });
      ctx.restore();
    });
    if (this.rank.hasRedDot) this.redDot(r.x + r.w - 6, r.y + 6);
  }

  private drawMapTicket(i: number, n: MapTicket, stars: number, layer: 'shell' | 'marks' | 'mascot' | 'label'): void {
    const { ctx } = this;
    const { w, h, state } = n;
    const current = state === 'current', passed = state === 'passed';
    if (layer === 'shell') {
      if (!this.mapSprite(current ? 'active' : passed ? 'passed' : 'ivory', 0, 2, w + 3, h + 7)) {
        this.levelSurface(-w / 2, -h / 2, w, h, 13, current ? PAL.coral : passed ? PAL.butter : PAL.paper, 2);
      }
    } else if (layer === 'label') {
      const text = current ? `第 ${i + 1} 关` : String(i + 1);
      const x = current ? 13 : passed ? 0 : -6;
      const space = current ? 65 : passed ? 51 : 38;
      this.label(text, x, 0, { size: Math.min(current ? 14 : 15, space / textW(text, 1)), weight: 800 });
    } else if (state === 'locked' && layer === 'marks') {
      const cx = 17;
      if (this.mapSprite('lock', cx, 0, 12, 14)) return;
      ctx.beginPath(); ctx.arc(cx, -2, 2.6, Math.PI, Math.PI * 2);
      ctx.strokeStyle = PAL.line; ctx.lineWidth = 1.2; ctx.stroke();
      rounded(ctx, cx - 3.5, -2, 7, 6, 1.5, '#C9AB94', PAL.line, .8);
    } else if (current && layer === 'mascot') {
      const chapter = themeIndex(i);
      if (chapter === 3 && this.mapSprite('snowball', -39, -11, 48, 60)) return;
      ctx.save();
      ctx.translate(-39, -5);
      ctx.sprite(`dolls/${CHAPTERS[chapter].mascot}-normal`, { scale: .92 });
      ctx.restore();
    } else if (passed && layer === 'marks') {
      for (let k = 0; k < 3; k++) {
        this.starPath((k - 1) * 12, k === 1 ? 16 : 14.5, 6);
        this.fillStroke(k < stars ? PAL.gold : PAL.track, 1);
      }
    }
  }

  private levelSurface(x: number, y: number, w: number, h: number, r: number, color: string, depth: number): void {
    const { ctx } = this;
    rounded(ctx, x, y + depth, w, h, r, '#C99773', PAL.line, 1.5);
    rounded(ctx, x, y, w, h, r, color, PAL.line, 1.5);
    ctx.roundRect(x + 3, y + 3, w - 6, h - 6, Math.max(1, r - 3));
    ctx.strokeStyle = '#FFF9EB'; ctx.lineWidth = .8; ctx.stroke();
  }

  private drawMapPaper(): void {
    const { ctx } = this;
    const { screenTop, screenBottom } = this.mapLayout;
    const h = screenBottom - screenTop;
    ctx.drawStaticGraphics(`map-paper-${screenTop}-${screenBottom}`, () => {
      ctx.fillStyle = '#FFF9EF';
      ctx.fillRect(0, screenTop, CONFIG.W, h);
      ctx.beginPath();
      const slope = 1.72;
      for (let x = -h / slope; x < CONFIG.W; x += 14) {
        const a = Math.max(0, x), b = Math.min(CONFIG.W, x + h / slope);
        ctx.moveTo(a, screenBottom - (a - x) * slope);
        ctx.lineTo(b, screenBottom - (b - x) * slope);
      }
      ctx.strokeStyle = '#FCEDE5'; ctx.lineWidth = 4.5; ctx.stroke();
    }, 0, 0, 1, 1, 0, true);
  }

  private drawPaperBleed(): void {
    const { ctx } = this;
    const { screenTop, screenBottom } = this.mapLayout;
    if (screenTop >= 0 && screenBottom <= CONFIG.H) return;
    ctx.drawStaticGraphics(`paper-bleed-${screenTop}-${screenBottom}`, () => {
      ctx.fillStyle = PAL.cream;
      ctx.fillRect(0, screenTop, CONFIG.W, 10 - screenTop);
      ctx.fillStyle = '#F4E2C8';
      ctx.fillRect(0, CONFIG.H - 10, CONFIG.W, screenBottom - CONFIG.H + 10);
      ctx.beginPath();
      for (let y = 7 + 13 * Math.floor((screenTop - 7) / 13); y < screenBottom; y += 13) {
        if (y >= 0 && y < CONFIG.H) continue;
        for (let x = 7; x < CONFIG.W; x += 13) {
          ctx.moveTo(x + 0.8, y);
          ctx.arc(x, y, 0.8, 0, Math.PI * 2);
        }
      }
      ctx.fillStyle = '#EAD0AD';
      ctx.fill();
    }, 0, 0, 1, 1, 0, true);
  }

  private levelBadge(x: number, y: number, w: number, text: string, color: string = PAL.butter, h = 24): void {
    rounded(this.ctx, x, y, w, h, h / 2, color, '#B88B69');
    this.label(text, x + w / 2, y + h / 2, { size: Math.min(11, (w - 10) / textW(text, 1)), weight: 800 });
  }

  private levelPanel(top: number, height: number, tape: string): void {
    const { ctx } = this;
    if (height === 388 || height === 441) {
      uiShell(ctx, height === 388 ? 'level-intro' : 'level-prep', { x: 26, y: top, w: 323, h: height }, 24, '#FFFDF5', 6);
    } else {
      this.levelSurface(26, top, 323, height, 24, '#FFFDF5', 6);
      ctx.roundRect(32, top + 6, 311, height - 12, 19);
      ctx.strokeStyle = '#E9C9A4'; ctx.lineWidth = 1; ctx.stroke();
    }
    this.washiTape(187.5, top + 1, 94, 20, -.087, tape);
  }

  private levelRow(x: number, y: number, w: number, h: number, color: string): void {
    const name = `level-row-${LEVEL_ROW_SHELLS[color]}`;
    if (h === 48 && this.ctx.hasSprite(`ui/shell-${name}`)) {
      uiShell(this.ctx, name, { x, y, w, h }, 12);
      return;
    }
    rounded(this.ctx, x, y, w, h, 12, color, '#C9A98A');
    rounded(this.ctx, x + 2, y + 2, w - 4, h / 2 + 2, 10, '#FFFDF779');
  }

  private levelPress(b: Rect, key: string, draw: () => void): void {
    const { ctx } = this;
    const x = b.x + b.w / 2, y = b.y + b.h / 2, sc = this.btnScale(key);
    ctx.save();
    ctx.translate(x, y); ctx.scale(sc, sc); ctx.translate(-x, -y);
    draw();
    ctx.restore();
  }

  private levelButton(b: Button, key: string, primary: boolean, size: number, detail?: string,
    layer?: 'shell' | 'label'): void {
    const x = b.x + b.w / 2, y = b.y + b.h / 2;
    this.levelPress(b, key, () => {
      if (layer !== 'label') {
        const fill = primary ? '#FFB5BE' : key === 'mapCur' ? '#FFE6A7' : '#FFFDF8';
        const shell = LEVEL_BUTTON_SHELLS[key];
        if (shell === 'continue' || shell === 'daily') {
          if (!this.mapSprite(shell, x, y + 2.5, b.w + 2, b.h + 7)) this.levelSurface(b.x, b.y, b.w, b.h, b.h * .4, fill, 3);
        } else if (shell) uiShell(this.ctx, `level-${shell}`, b, b.h * .4, fill, primary ? 5 : 3);
        else this.levelSurface(b.x, b.y, b.w, b.h, b.h * .4, fill, 3);
      }
      if (layer === 'shell') return;
      this.label(b.label, x, y - (detail ? 7 : 0), { size: Math.min(size, size * (b.w - 16) / textW(b.label, size)), weight: 800, color: PAL.btnInk });
      if (detail) this.label(detail, x, y + 9, { size: 10.5, weight: 700, color: PAL.ink2 });
    });
  }
  /** 暂停卡片：盖住整个池塘（暂停时不能慢慢看牌）。继续 / 重新开始 / 返回选关，右上角是静音章 */
  private drawPausePanel(): void {
    const { ctx, game } = this;
    const { cur, n } = game.goalProgress();
    ctx.save();
    this.panelIn(332.5, this.pauseT, 160 / 255, '#38231F');
    const baked = this.drawResultSurface('pause', PAUSE_PANEL, 26, 7, [157, 98, 22, PAL.butter]);
    this.drawMuteButton();
    this.label('休息一下', CONFIG.W / 2, 195, { size: 26, weight: 800 });
    const leftText = game.isHookLimited ? `还剩 ${game.hooksLeft} 钩` : `还剩 ${Math.ceil(game.timeLeft)} 秒`;
    this.label(`${game.levelLabel} · 进度 ${cur} / ${n} · ${leftText}`, CONFIG.W / 2, 224, { size: 13, weight: 800 });
    if (game.sideGoal) this.label(game.challengeText, CONFIG.W / 2, 244, { size: 11, weight: 800, color: PAL.timeInk });
    this.drawVolumeControls();
    this.drawResultSparkles([[57, 268, 3.5], [90, 310, 3]]);
    ctx.save();
    ctx.translate(74, 289);
    if (!REDUCED) ctx.rotate(Math.sin(this.pauseT * 2.4) * 0.05);
    this.drawDollSprite({ typeId: 'bear', r: 19, blink: this.pauseBlink ? 0 : 1 }, 'normal', 'dolls');
    ctx.restore();
    this.drawResultButton('pauseResume', baked, 24);
    this.drawResultButton('pauseRetry', baked, 15);
    this.drawResultButton('pauseLevels', baked, 15);
    this.label('重新开始或返回选关，已用掉的道具不会退回', CONFIG.W / 2, 482, { size: 11.4, color: PAL.ink2 });
    ctx.restore();
  }

  private get pauseBlink(): boolean {
    return !REDUCED && (this.pauseT + 1) % 3 < 0.12;
  }

  private drawResultSurface(key: string, box: Rect, radius: number, depth: number,
    [y, w, h, color]: readonly [number, number, number, string]): boolean {
    const baked = this.ctx.hasSprite(`ui/shell-result-${key}`);
    uiShell(this.ctx, `result-${key}`, box, radius, PAL.cream, depth);
    if (!baked) this.washiTape(CONFIG.W / 2, y, w, h, -Math.PI / 36, color);
    return baked;
  }

  private drawResultButton(key: string, baked: boolean, size: number, label = BTN[key].label, detail?: string): void {
    const { ctx } = this;
    const b = BTN[key];
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const scale = this.btnScale(key);
    ctx.save();
    if (scale !== 1) {
      ctx.translate(cx, cy); ctx.scale(scale, scale); ctx.translate(-cx, -cy);
    }
    const primary = size >= 22;
    if (!baked) this.levelSurface(b.x, b.y, b.w, b.h, b.h * .4, primary ? PAL.coral : PAL.paper, primary ? 5 : 3);
    this.label(label, cx, cy - (detail ? 7 : 0), {
      size: Math.min(detail ? 17 : size, (b.w - 18) / textW(label, 1)), weight: 800, color: primary ? PAL.btnInk : PAL.ink,
    });
    if (detail) this.label(detail, cx, cy + 10, {
      size: Math.min(11.5, (b.w - 22) / textW(detail, 1)), weight: 800, color: PAL.btnInk,
    });
    ctx.restore();
  }

  private drawResultSparkles(points: readonly (readonly [number, number, number])[]): void {
    const { ctx } = this;
    points.forEach(([x, y, r], i) => {
      ctx.beginPath(); ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 0.28, y - r * 0.24); ctx.lineTo(x + r, y);
      ctx.lineTo(x + r * 0.28, y + r * 0.24); ctx.lineTo(x, y + r);
      ctx.lineTo(x - r * 0.28, y + r * 0.24); ctx.lineTo(x - r, y);
      ctx.lineTo(x - r * 0.28, y - r * 0.24); ctx.closePath();
      ctx.fillStyle = i % 4 === 3 ? PAL.coral : PAL.goldDeep;
      ctx.fill();
    });
  }

  /** 每日签到卡片（盖在选关页上）：7 天奖励格 + 签到按钮 */
  /** 局前准备卡：关卡目标 + 连胜奖励 + 金币加成勾选 + 开始 */
  private drawPrepPanel(): void {
    const { ctx, game } = this;
    const idx = game.prepIdx;
    const lv = getLevelDef(idx);
    const isHookLimited = (lv.hookLimit ?? 0) > 0;
    const goalText: Record<LevelGoal['type'], string> = {
      groups: `目标 · 消除 ${lv.goal.n} 组`, score: `目标 · 拿到 ${lv.goal.n} 分`,
      order: `目标 · 完成订单，共 ${lv.goal.n} 组`, combo: `目标 · 打出 x${lv.goal.n} 连击`,
      rescue: `目标 · 钩上 ${lv.goal.n} 个${lv.cargo ?? '大礼盒'}`,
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
    ctx.save();
    this.panelIn(346.5, this.sceneT, 140 / 255, '#38231F');
    this.levelPanel(126, 441, PAL.blush);
    this.label(`第 ${idx + 1} 关`, 187.5, 166, { size: 24, weight: 800 });
    this.label(subTitle, 187.5, 194, { size: 11.8, weight: 800, color: PAL.ink2 });
    this.levelBadge(64, 211, 247, streak > 0 ? `${streak} 连胜开局奖励` : '连胜开局有奖励', '#C5E6DD', 23);
    this.label(streak > 0 ? bonus : '连过 1 关送强力抓，连胜越多送得越多', 187.5, 252, { size: 10.5, color: PAL.ink2 });
    BOOST_IDS.forEach((id, i) => {
      const r = PREP_BOOST(i);
      this.levelPress(r, `boost_${id}`, () =>
        this.levelRow(r.x, r.y, r.w, r.h, game.prepPicks[id] ? PAL.mint : PAL.honey));
    });
    BOOST_IDS.forEach((id, i) => {
      const r = PREP_BOOST(i), def = boostDef(id), on = game.prepPicks[id], y = r.y + r.h / 2;
      this.levelPress(r, `boost_${id}`, () => {
        rounded(ctx, r.x + 14, y - 10, 20, 20, 5, on ? '#F38D9D' : PAL.paper, '#A5765D', 1.2);
        if (on) {
          ctx.beginPath();
          ctx.moveTo(r.x + 19, y); ctx.lineTo(r.x + 23, y + 4); ctx.lineTo(r.x + 30, y - 4);
          ctx.lineWidth = 1.65; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = PAL.paper; ctx.stroke();
        }
        this.label(def.name, r.x + 46, y - 8, { size: 13, weight: 800, align: 'left' });
        this.label(def.desc, r.x + 46, y + 9, { size: 10, weight: 600, color: PAL.ink2, align: 'left' });
        this.label(`${def.price}币`, r.x + r.w - 12, y, { size: 10.5, weight: 800, align: 'right' });
      });
    });
    this.label('加成只在这一局有效', 187.5, 431, { size: 10.5, weight: 600, color: PAL.ink2 });
    const start = { ...BTN.prepStart, label: cost > 0 ? `开始（花 ${cost} 币）` : '开始' };
    for (const layer of ['shell', 'label'] as const) {
      this.levelButton(start, 'prepStart', true, 24, undefined, layer);
      this.levelButton(BTN.prepClose, 'prepClose', false, 15, undefined, layer);
    }
    ctx.restore();
  }

  private drawSignPanel(): void {
    const { ctx, game } = this;
    const days = game.signDays;
    const can = game.canSign;
    /** 一天的奖励拆成若干件（金币 / 道具），在格子里横向等分摆放 */
    const partsOf = (r: SignReward): { prop: PropId | null; text: string }[] => [
      ...(r.coins ? [{ prop: null, text: `+${r.coins}` }] : []),
      ...(r.prop ? [{ prop: r.prop, text: '×1' }] : []),
    ];
    const cells = SIGN_REWARDS.map((r, i) => ({
      c: SIGN_CELL(i), i, done: i < days, today: can && i === days, parts: partsOf(r),
    }));
    const partX = (c: Rect, j: number, n: number) => c.x + (c.w * (j + 0.5)) / n;
    ctx.save();
    this.panelIn(334.5, this.sceneT, 140 / 255, '#38231F');
    const shell = `collection-sign-card-${days}-${can ? 1 : 0}`;
    const baked = ctx.hasSprite(`ui/shell-${shell}`);
    if (baked) uiShell(ctx, shell, { x: 26, y: 122, w: 323, h: 425 }, 24, PAL.cream, 6);
    else if (ctx.isSpritePending(`ui/shell-${shell}`)) this.card(26, 122, 323, 425, 24, PAL.cream, 6);
    else uiShell(ctx, 'collection-sign', { x: 26, y: 122, w: 323, h: 425 }, 24, PAL.cream, 6);
    if (!baked) this.washiTape(CONFIG.W / 2, 123, 94, 20, -Math.PI / 36, PAL.blush);
    // 1) 矢量层：格子底（已领薄荷色、今天可领奶黄色带呼吸描边）+ 奖励图标
    cells.forEach(({ c, done, today, parts }) => {
      if (!baked) uiShell(ctx, `collection-sign-${c.w}-${done ? 'done' : today ? 'today' : 'future'}`,
        c, 12, done ? PAL.mint : today ? PAL.butter : PAL.paper);
      parts.forEach((p, j) => {
        const px = partX(c, j, parts.length);
        if (p.prop) this.iconProp(p.prop, px, c.y + 39, 11, PAL.ink);
        else this.collectionCoin(px, c.y + 39, 11);
      });
    });
    // 2) 文字层
    this.label('每日签到', CONFIG.W / 2, 162, { size: 24, weight: 800 });
    this.label(`本轮已签 ${days} / ${SIGN_REWARDS.length} 天 · 漏签不清零`, CONFIG.W / 2, 190, { size: 12, weight: 800, color: PAL.ink2 });
    cells.forEach(({ c, i, done, parts }) => {
      this.label(`第 ${i + 1} 天`, c.x + c.w / 2, c.y + 13, { size: 10.5, weight: 700, color: PAL.ink2 });
      if (done) {
        this.label('已签', c.x + c.w / 2, c.y + 62, { size: 11, weight: 800 });
      } else {
        parts.forEach((p, j) => this.label(p.text, partX(c, j, parts.length), c.y + 62, { size: 11, weight: 800 }));
      }
    });
    if (can) this.drawCollectionButton(BTN.signClaim, 'signClaim', 'sign-claim', 22, true, baked);
    else this.label('今天已签到，明天再来', CONFIG.W / 2, 435, { size: 14, weight: 800 });
    this.drawCollectionButton(BTN.signClose, 'signClose', 'sign-close', 14, false, baked);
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
        best: !locked && !e.trait && ITEMS[e.id].kind === 'doll' ? game.gardenBest(e.id as DollId) : 0,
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
    // 1) 卡片底、徽标与特殊团子
    this.drawCollectionHeader('codex', '团子图鉴', 'codexBack');
    if (page > 0) this.drawRoundBtn(CODEX_PAGE_BTN(-1), 'prev', 'codexPrev');
    if (page < CODEX_PAGES - 1) this.drawRoundBtn(CODEX_PAGE_BTN(1), 'next', 'codexNext');
    cells.forEach(x => at(x, () => {
      const { c, e } = x;
      const tone = CODEX_TILE_COLORS.indexOf(e.tagColor);
      const tile = `collection-codex-tile-${tone}`;
      const baked = ctx.hasSprite(`ui/shell-${tile}`);
      uiShell(ctx, tile, c, 13);
      if (!baked) {
        rounded(ctx, c.x + 9, c.y + 12, 45, 48, 12, e.tagColor);
        rounded(ctx, c.x + 110, c.y - 5, 46, 20, 10, e.tagColor, '#B88B69');
      }
    }));
    cells.forEach(x => at(x, () => {
      const { c, e } = x;
      // 乐园最高等级徽标（已解锁的普通/稀有/传说团子显示当前在乐园的最高等级）
      if (x.best > 0) {
        rounded(ctx, c.x + 55, c.y - 5, 50, 20, 10, PAL.butter, '#B88B69');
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
      else if (x.best >= 2) {
        ctx.scale(.88, .88);
        this.garden.drawTierDoll({ id: e.id as DollId, tier: x.best }, 'normal', t + i * .7);
      } else {
        if (x.locked) ctx.globalAlpha *= 0.25;
        const blink = t + i * 0.7;
        const icon = `ui/shell-collection-codex-face-${e.id}-${blink % 3 < 0.12 ? 'blink' : 'normal'}`;
        if (ctx.hasSprite(icon)) ctx.sprite(icon);
        else this.drawDollSprite({ typeId: e.id, r: 17, blink }, 'normal', 'dolls');
      }
      ctx.restore();
    }));
    // 3) 文字层：翻页入场动画落稳后整页 ~55 个文字合成单张图集，微信端直降 ~54 Draw Call
    const settledCodex = cells.every(x => Math.abs(x.pop - 1) < 0.001);
    if (settledCodex) {
      const key = `${page}|` + cells.map(x => `${x.locked ? 1 : 0}:${x.best}`).join(',');
      if (this.codexTextCache?.key !== key) {
        const runs: TextRun[] = [
          { text: `池塘里都住着谁 · ${page + 1}/${CODEX_PAGES}`, x: CONFIG.W / 2, y: 78, options: { size: 11, weight: 800, color: PAL.ink2 } },
        ];
        for (let idx = 0; idx < cells.length; idx++) {
          const { c, e, best } = cells[idx];
          runs.push(
            { text: e.name, x: c.x + 61, y: c.y + 22, options: { size: 12, weight: 700, color: PAL.ink, align: 'left' } },
            { text: e.tag, x: c.x + 133, y: c.y + 5, options: { size: 9, weight: 650, color: PAL.ink } },
          );
          if (best > 0) {
            runs.push({ text: best >= 3 ? `★${best}闪` : `★${best}`, x: c.x + 80, y: c.y + 5, options: { size: 9, weight: 800, color: PAL.ink } });
          }
          runs.push(
            { text: e.lines[0], x: c.x + 61, y: c.y + 40, options: { size: 10, color: PAL.line, align: 'left' } },
            { text: e.lines[1], x: c.x + 61, y: c.y + 54, options: { size: 10, color: PAL.line, align: 'left' } },
          );
        }
        this.codexTextCache = { key, runs };
      }
      ctx.drawTextBatch(this.codexTextCache.runs, 'codex-page');
    } else {
      this.label(`池塘里都住着谁 · ${page + 1}/${CODEX_PAGES}`, CONFIG.W / 2, 78, { size: 11, weight: 800, color: PAL.ink2 });
      cells.forEach(x => at(x, () => {
        const { c, e, best } = x;
        this.label(e.name, c.x + 61, c.y + 22, { size: 12, weight: 700, align: 'left' });
        this.label(e.tag, c.x + 133, c.y + 5, { size: 9, weight: 650 });
        if (best > 0) {
          this.label(best >= 3 ? `★${best}闪` : `★${best}`, c.x + 80, c.y + 5, { size: 9, weight: 800 });
        }
        this.label(e.lines[0], c.x + 61, c.y + 40, { size: 10, color: PAL.line, align: 'left' });
        this.label(e.lines[1], c.x + 61, c.y + 54, { size: 10, color: PAL.line, align: 'left' });
      }));
    }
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
  private panelIn(cy: number, t = this.sceneT, opacity = 0.38, shade: string = PAL.ink): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha *= opacity * clamp01(t / 0.2);
    ctx.fillStyle = shade;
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
    const mascot = game.lastCatch[0]?.id ?? CHAPTERS[themeIndex(game.levelIdx)].mascot;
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
    const landmark = game.daily ? -1 : LANDMARK_LEVELS.indexOf(game.levelIdx + 1);
    const title = b?.badgeId === 'parade_500' ? '花车图纸与纪念票'
      : landmark === 1 ? '百关纪念邮戳与灯塔图纸'
      : landmark >= 0 ? LANDMARKS[landmark] + '图纸'
      : !game.daily && game.levelIdx >= 100 && game.levelIdx < 109 ? '邮局图纸 · 邮戳 ' + game.portStamps + '/10'
      : b ? 'Boss 首通' : game.daily ? '每日首胜' : '首次通关';
    const bonusCoins = b ? `+${b.coins}` : '';
    const bonusProps = b ? `×${b.propCount}` : '';
    const y = 391;
    ctx.save();
    ctx.globalAlpha *= Math.min(1, p * 3);
    this.label(title, b ? 140 : CONFIG.W / 2, y, { size: 11, weight: 800, color: PAL.scoreInk });
    if (b) {
      this.iconCoin(199, y, 5);
      this.label(bonusCoins, 207, y, { size: 10.5, weight: 800, align: 'left' });
      const propX = 221 + textW(bonusCoins, 10.5);
      this.iconProp(b.prop, propX, y, 5.5, PAL.ink);
      this.label(bonusProps, propX + 8, y, { size: 10.5, weight: 800, align: 'left' });
    }
    ctx.restore();
  }

  private drawWinPanel(): void {
    const { ctx } = this;
    const t = this.winTime;
    ctx.save();
    ctx.globalAlpha *= 125 / 255 * clamp01(t / 0.31);
    ctx.fillStyle = '#38231F';
    const settled = t >= WIN_SETTLED_AT && ctx.hasSprite('ui/shell-result-win-settled');
    if (settled) {
      const { screenTop, screenBottom } = this.mapLayout;
      if (screenTop < 0) ctx.fillRect(0, screenTop, CONFIG.W, -screenTop);
      if (screenBottom > CONFIG.H) ctx.fillRect(0, CONFIG.H, CONFIG.W, screenBottom - CONFIG.H);
    } else this.fillSceneBounds();
    ctx.restore();
    if (t < WIN_CARD_AT) {
      this.drawWinStamp(t);
      return;
    }
    if (t < WIN_REWARDS_AT) this.drawWinDolls(t);
    if (settled) uiShell(ctx, 'result-win-settled', { x: 0, y: 0, w: CONFIG.W, h: CONFIG.H }, 0);
    else this.drawResultSparkles([[47, 140, 4], [322, 147, 4], [20, 236, 4], [353, 241, 4],
      [17, 440, 4], [354, 449, 4], [49, 564, 3], [330, 560, 3]]);
    const p = clamp01((t - WIN_CARD_AT) / 0.25);
    this.drawWinCard(t, p, settled);
    const garden = this.game.resultGardenText;
    if (garden) this.winReveal(t, 1.98, () => {
      const button = this.winGardenButton;
      const w = button?.w ?? Math.min(307, textW(garden, 12) + 34);
      this.card((CONFIG.W - w) / 2, button?.y ?? 565, w, button?.h ?? 28, 14, button ? PAL.mint : '#E0F6E9', 2);
      this.label(garden, CONFIG.W / 2, 579, { size: Math.min(12, (w - 20) / textW(garden, 1)), weight: 800 });
    });
    this.drawMuteButton();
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
    if (t >= 2.0) this.rank.drawWinSurpass(608);
  }

  private drawWinCard(t: number, p: number, baked: boolean): void {
    const { ctx, game } = this;
    ctx.save();
    const pk = baked || REDUCED || this.winSkipped
      ? 1
      : (0.3 + 0.7 * easeOutBack(p)) * (1 + spring(this.panelKickT, 0.03));
    ctx.translate(CONFIG.W / 2, 325); ctx.scale(pk, pk); ctx.translate(-CONFIG.W / 2, -325);
    if (!baked) this.drawResultSurface('win-enter', WIN_PANEL, 26, 7, [142, 90, 22, PAL.honey]);
    this.winReveal(t, 0.4, () => this.label(game.levelLabel, CONFIG.W / 2, 142, { size: 12, weight: 800 }));
    const ribbon = easeOutCubic(clamp01((t - 0.38) / 0.22));
    if (ribbon > 0) {
      ctx.save();
      ctx.translate(CONFIG.W / 2, 198);
      ctx.scale(ribbon, 1);
      if (!baked) {
        ctx.beginPath(); ctx.moveTo(-118, -16); ctx.lineTo(118, -16); ctx.lineTo(108, 0);
        ctx.lineTo(118, 16); ctx.lineTo(-118, 16); ctx.lineTo(-108, 0); ctx.closePath();
        this.fillStroke('#FF9BA9', 1.7);
        ctx.beginPath(); ctx.moveTo(-99, -13); ctx.lineTo(101, -13);
        ctx.lineWidth = 1; ctx.strokeStyle = '#FFD9D8'; ctx.stroke();
      }
      this.label('闯关成功', 0, 0, { size: 24, weight: 800, color: PAL.btnInk });
      ctx.restore();
    }

    if (!baked) this.drawResultSparkles([[92, 245, 3], [280, 247, 3], [153, 224, 3], [221, 225, 2.5], [82, 278, 2.5], [291, 280, 2.5]]);
    WIN_STARS.forEach(([dx, y, r], k) => {
      const x = CONFIG.W / 2 + dx;
      const p = k < game.winStars ? clamp01((t - WIN_STAR_TIMES[k] + 0.1) / 0.2) : 0;
      if (p < 1) {
        this.starPath(x, y, r);
        this.fillStroke(PAL.track, 1.5);
      }
      if (!p) return;
      const s = REDUCED
        ? 1
        : p < 0.64
          ? 1.75 - 0.83 * easeInCubic(p / 0.64)
          : 1 - spring((p - 0.64) * 0.25, 0.14);
      ctx.save();
      ctx.globalAlpha = clamp01(p * 3.5);
      ctx.translate(x, y - 22 * (1 - easeOutCubic(p)));
      ctx.rotate((k - 1) * 0.17 + (REDUCED ? 0 : (1 - p) * (k % 2 ? 0.5 : -0.5)));
      ctx.scale(s, s);
      this.starPath(0, 0, r);
      this.fillStroke(PAL.gold, 1.6);
      ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.25, r * 0.16, r * 0.09, -0.6, 0, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fill();
      ctx.restore();
    });
    const tally = easeOutCubic(clamp01((t - WIN_REWARDS_AT) / (WIN_SETTLED_AT - WIN_REWARDS_AT)));
    this.winReveal(t, WIN_REWARDS_AT, () => {
      for (const [name, x, scale, rotation] of [['rabbit', 72, 0.59, -0.14], ['cat', 303, 0.63, 0.15]] as const) {
        ctx.save(); ctx.translate(x, 303); ctx.rotate(rotation);
        ctx.sprite(`dolls/${name}-happy`, { scale });
        ctx.restore();
      }
      this.drawWinRewardRow(t, tally);
      this.label(String(Math.round(game.winScore * tally)), CONFIG.W / 2, 300, { size: 26, weight: 800, color: '#BC4154' });
      if (game.resultRecordText) this.label(game.resultRecordText, CONFIG.W / 2, 322,
        { size: Math.min(11, 202 / textW(game.resultRecordText, 1)), color: PAL.scoreInk, weight: 800 });
      if (game.winChallengeCoins) this.label(`挑战达成 · 金币含额外奖励 +${game.winChallengeCoins}`, CONFIG.W / 2, 336,
        { size: 10.5, weight: 800, color: PAL.mintDeep });
    });
    this.drawWinReward(t);
    const nextLabel = game.daily ? '返回选关' : '下一关';
    this.winReveal(t, 1.8, () => this.drawResultButton('next', baked, 24, nextLabel));
    this.winReveal(t, 1.86, () => this.drawResultButton('retry', baked, 14));
    this.winReveal(t, 1.92, () => this.drawResultButton('winShare', baked, 14));
    if (!game.daily) this.winReveal(t, 1.98, () => this.label(BTN.winMenu.label, CONFIG.W / 2, 527, { size: 14, weight: 800 }));
    ctx.restore();
  }

  private drawWinRewardRow(t: number, tally: number): void {
    const { ctx, game } = this;
    const [doll] = game.lastCatch;
    const coinsW = Math.max(75, 35 + textW(`+${game.winCoins}`, 13));
    const piggyW = game.winPiggy > 0 ? Math.max(75, 35 + textW(`+${game.winPiggy}`, 13)) : 0;
    const gardenW = Math.max(75, 35 + textW(`+${game.lastCatch.length}`, 13));
    const gap = 9;
    const w = coinsW + (piggyW ? piggyW + gap : 0) + gardenW + gap;
    const x = (CONFIG.W - w) / 2, y = 362, coinX = x + 17;
    const piggyX = x + coinsW + gap;
    const gardenX = piggyX + (piggyW ? piggyW + gap : 0);
    const chips = [
      { left: x, width: coinsW, fill: PAL.butter, value: Math.round(game.winCoins * tally) },
      ...(piggyW ? [{ left: piggyX, width: piggyW, fill: '#FFE0E4', value: game.winPiggy }] : []),
      { left: gardenX, width: gardenW, fill: '#DAF1E7', value: game.lastCatch.length },
    ];
    chips.forEach(({left, width, fill}) => this.card(left, y - 17, width, 34, 11, fill, 3));
    this.iconCoin(coinX, y, 7);
    if (piggyW) this.iconHub('piggy', piggyX + 17, y, 6.5);
    ctx.save();
    ctx.translate(gardenX + 17, y);
    ctx.scale(0.39, 0.39);
    if (doll) this.garden.drawTierDoll(doll, 'happy', 1);
    else ctx.sprite('dolls-tray/cat-happy');
    ctx.restore();
    chips.forEach(({left, value}) => this.label(`+${value}`, left + 34, y, { size: 13, weight: 800, align: 'left' }));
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

  private failTip(): string {
    const { game } = this;
    const { level } = game;
    if (game.failReason === 'full') return '先补槽里成对的团子，凑三就能腾出空位';
    if (game.missCount >= 3 && game.missCount >= game.hooksUsed / 4) return '试试在团子两侧亮起弧线时出钩';
    if (game.failReason === 'hooks') return level.stars > 0
      ? `抓到金钩牌能多出 ${CONFIG.starHooks} 钩` : '这关不限时，等目标对准再出钩';
    if (level.goal.type === 'order') return '先抓订单里还没凑齐的团子';
    if (level.goal.type === 'rescue') {
      if (game.cargoLocked) return level.feature === 'bloom' ? '先消除不同款的团子，让花苞绽放' : '先凑三消除，打开贝壳';
      return `等上层游出空隙，再下钩抓${level.cargo ?? '大礼盒'}`;
    }
    if (level.goal.type === 'combo') return `每次消除后 ${CONFIG.comboWindow} 秒内再消一组就能连击`;
    return `连消 ${CONFIG.feverCombo} 组进入狂热，爪子收放更快`;
  }

  private drawFailPanel(): void {
    const { ctx, game } = this;
    ctx.save();
    this.panelIn(365.5, this.sceneT, 140 / 255, '#38231F');
    const rescueLabel = this.failRescueLabel;
    const variant = `fail${game.reviveUsed ? '-used' : ''}${rescueLabel ? '-rescue' : ''}`;
    const baked = this.drawResultSurface(variant, FAIL_PANEL, 24, 6, [123, 94, 20, PAL.mint]);
    this.drawMuteButton();
    this.label(game.levelLabel, CONFIG.W / 2, 124, { size: 11, weight: 800, color: PAL.btnInk });
    const full = game.failReason === 'full';
    const hooksOut = game.failReason === 'hooks';
    this.label(full ? '槽位满啦' : hooksOut ? '钩数用完啦' : '时间到啦', CONFIG.W / 2, 162, { size: 24, weight: 800 });
    // 写清楚离目标还差多少，「差一点」时用醒目的颜色，促使复活
    const gap = game.failGap();
    this.label(gap.text, CONFIG.W / 2, 190, { size: 11.8, weight: 800, color: gap.near ? '#BC4154' : PAL.ink2 });
    this.label(this.failTip(), CONFIG.W / 2, 210, { size: 12, weight: 800, color: PAL.timeInk });
    const streak = game.daily ? 0 : game.winStreak;
    if (streak > 0) {
      this.label(`你有 ${streak} 连胜，放弃就会中断`, CONFIG.W / 2, 227, { size: 10.5, weight: 800, color: PAL.ink2 });
    }
    ctx.save();
    ctx.translate(CONFIG.W / 2, streak > 0 ? 288 : 282);
    if (!REDUCED) ctx.rotate(Math.sin(this.sceneT * 3.2) * 0.04);
    ctx.sprite(full ? 'ui/fail-rabbit-worried' : 'ui/fail-rabbit-shock', { scale: streak > 0 ? 0.78 : 0.94 });
    ctx.restore();
    this.drawResultSparkles([[105, 264, 3], [270, 270, 2.5]]);
    if (rescueLabel) {
      this.drawResultButton('rescueWand', baked, 13, rescueLabel);
    } else if (!game.reviveUsed) {
      this.label(`复活后有 ${CONFIG.reviveReady} 秒准备时间，出钩即开始`, CONFIG.W / 2, 363, { size: 11.5, weight: 800 });
    } else {
      this.label('本局已用过复活机会', CONFIG.W / 2, 374, { size: 11.5, weight: 800 });
    }
    if (!game.reviveUsed) this.drawResultButton('revive', baked, 23, BTN.revive.label, game.revivePreview());
    const retryPrimary = game.reviveUsed && !rescueLabel;
    this.drawResultButton('failRetry', baked, retryPrimary ? 22 : 14);
    this.drawResultButton('failMenu', baked, 13);
    // 每天第一次分享求助赠送智能暂存
    this.drawResultButton('failShare', baked, 13, this.failShareLabel);
    if (game.resultRecordText) this.label(game.resultRecordText, CONFIG.W / 2, game.resultGardenText ? 568 : 580,
      { size: 12, weight: 800, color: PAL.scoreInk });
    if (game.resultGardenText) this.label(game.resultGardenText, CONFIG.W / 2, 589,
      { size: Math.min(11.5, 284 / textW(game.resultGardenText, 1)), weight: 800, color: PAL.ink2 });
    ctx.restore();
  }

  get failRescueLabel(): string | null {
    const { game } = this;
    const rescue = game.rescueProp();
    return rescue ? `${PROP_SHORT[rescue]} ×${game.props[rescue]} · ${game.propPreview(rescue)}` : null;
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
    const baked = this.drawCollectionHeader('album', '贴纸册', 'stickerBack', game.coins);
    if (!baked) this.levelSurface(16, 116, 343, 460, 24, PAL.cream, 6);
    if (page > 0) this.drawRoundBtn(ALBUM_PAGE_BTN(-1), 'prev', 'stickerPrev');
    if (page < game.visibleStickerPages - 1) this.drawRoundBtn(ALBUM_PAGE_BTN(1), 'next', 'stickerNext');
    cells.forEach(x => at(x, () => {
      const { c, owned } = x;
      const name = owned ? 'collection-owned' : 'collection-locked';
      const bakedCell = ctx.hasSprite(`ui/shell-${name}`);
      uiShell(ctx, name, c, 11, owned ? PAL.mint : PAL.track);
      if (bakedCell) return;
      if (owned) this.washiTape(c.x + c.w / 2, c.y + 3, 34, 11, (x.k % 2 ? 0.105 : -0.12), PAL.mint);
      else {
        ctx.roundRect(c.x + 8, c.y + 13, 78, 55, 11);
        ctx.lineWidth = 1; ctx.strokeStyle = '#CBAA8D'; ctx.stroke();
      }
    }));
    // 2) 精灵层：拥有的贴纸是开心团子，没拥有的是灰色剪影
    cells.forEach(x => at(x, () => {
      const { c, owned, doll } = x;
      ctx.save();
      ctx.translate(c.x + c.w / 2, c.y + 46);
      if (!owned) ctx.globalAlpha *= 0.28;
      if (owned && !REDUCED) ctx.rotate(Math.sin(t * 2 + x.k) * 0.06);
      ctx.sprite(`dolls/${doll}-${owned ? 'happy' : 'normal'}`);
      ctx.restore();
    }));
    const landmark = LANDMARK_LEVELS.indexOf((page + 1) * CHAPTER_SIZE);
    const photo = game.landmarkPhoto(landmark);
    if (photo.length) {
      ctx.save();
      ctx.translate(316, 411);
      ctx.rotate(.09);
      rounded(ctx, -29, -41, 58, 82, 4, PAL.paper, PAL.line);
      rounded(ctx, -25, -37, 50, 56, 3, PAL.mint, PAL.mint);
      ctx.sprite('voyage/island-' + landmark, { scale: .8 });
      photo.forEach((id, i) => {
        ctx.save(); ctx.translate((i - (photo.length - 1) / 2) * 15, 10);
        this.drawDoll({ typeId: id, r: 9, blink: 1 }, 'happy', 'dolls');
        ctx.restore();
      });
      this.label('合影', 0, 29, { size: 10, weight: 800 });
      ctx.restore();
    }
    // 3) 文字层
    const title = `第 ${page + 1} 页 · ${chapterName(page)}`;
    this.label(title, CONFIG.W / 2, 151, { size: Math.min(21, 218 / textW(title, 1)), weight: 800 });
    this.label(`本章星星 ${stars} / ${CHAPTER_SIZE * 3} · 已收集 ${cells.filter(c => c.owned).length} 张`,
      CONFIG.W / 2, 182, { size: 12, weight: 800, color: PAL.ink2 });
    cells.forEach(x => at(x, () => {
      const { c, owned, armed, need, doll } = x;
      if (owned) this.label(doll === 'wild' ? '彩虹贴纸' : ITEMS[doll].name, c.x + c.w / 2, c.y + 88, { size: 11, weight: 800 });
      else {
        this.label(`★  ${need}`, c.x + c.w / 2, c.y + 80, { size: 11, weight: 800 });
        this.label(armed ? '再点确认' : `或 ${ECONOMY.stickerPrice} 币换`, c.x + c.w / 2, c.y + 98, { size: 10, weight: 800, color: armed ? PAL.danger : PAL.ink });
      }
    }));
    const { prop, n } = ECONOMY.pageReward;
    const reward = `${PROPS[prop].name} ×${n}`;
    this.label(claimed ? `已获得 ${reward}` : `贴满这一页送 ${reward}`, CONFIG.W / 2, 490, { size: 12, weight: 800 });
    const ready = done && !claimed;
    this.drawCollectionButton({ ...BTN.stickerClaim, label: this.stickerClaimLabel },
      'stickerClaim', ready ? 'album-claim' : 'album-idle', ready ? 20 : 14, ready);
  }

  /** 存钱罐：过关时一部分金币存进来，攒够后看广告砸开全部到账 */
  private drawPiggyPanel(): void {
    const { ctx, game } = this;
    const t = game.pondT;
    const n = game.piggy;
    const ratio = clamp01(n / CONFIG.piggyCap);
    const ready = game.piggyReady;
    ctx.save();
    this.panelIn(334, this.sceneT, 140 / 255, '#38231F');
    uiShell(ctx, 'collection-piggy', { x: 26, y: 141, w: 323, h: 386 }, 24, PAL.cream, 6);
    this.washiTape(CONFIG.W / 2, 142, 94, 20, -Math.PI / 36, PAL.blush);
    this.drawResultSparkles([[125, 248, 4], [247, 251, 5], [231, 294, 3], [140, 299, 3]]);
    ctx.save();
    ctx.translate(183, 270);
    if (ready && !REDUCED) ctx.rotate(Math.sin(t * 6) * 0.05);
    for (const [lx, tx, rx] of [[-25, -26, -8], [9, 25, 28]]) {
      ctx.beginPath(); ctx.moveTo(lx, -17); ctx.lineTo(tx, -40); ctx.lineTo(rx, -18); ctx.closePath();
      this.fillStroke(PAL.blush, 1.8);
    }
    ctx.beginPath(); ctx.ellipse(0, 0, 38, 29, 0, 0, 7);
    this.fillStroke(PAL.blush, 2);
    ctx.beginPath(); ctx.ellipse(11, 6, 23, 15, 0, 0, 7);
    this.fillStroke('#FF98A9', 1.7);
    [[2, 6], [19, 6], [-15, -6]].forEach(([x, y]) => {
      ctx.beginPath(); ctx.ellipse(x, y, 2.3, 2.6, 0, 0, 7); ctx.fillStyle = PAL.ink; ctx.fill();
    });
    ctx.beginPath(); ctx.moveTo(-13, -23); ctx.lineTo(1, -23);
    ctx.lineWidth = 2.2; ctx.strokeStyle = PAL.line; ctx.stroke();
    ctx.restore();
    // 进度条 + 200 可砸门槛刻度文字
    rounded(ctx, 68, 327, 239, 15, 8, PAL.track, '#C5A18A');
    if (ratio > 0) {
      rounded(ctx, 70, 329, 235 * ratio, 11, Math.min(5.5, 117.5 * ratio), '#EDB847');
      rounded(ctx, 72, 330, 231 * ratio, 3, Math.min(1.5, 115.5 * ratio), '#FFE7A7');
    }
    const markX = 70 + 235 * (CONFIG.piggyOpenMin / CONFIG.piggyCap);
    ctx.beginPath(); ctx.moveTo(markX, 324); ctx.lineTo(markX, 346);
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#BB7659'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(markX - 3.5, 321); ctx.lineTo(markX + 3.5, 321);
    ctx.lineTo(markX, 326); ctx.closePath(); this.fillStroke('#F3C277', .8);
    this.label(`${CONFIG.piggyOpenMin} 可砸`, markX, 314, { size: 10, weight: 800, color: PAL.scoreInk });
    this.label('存钱罐', CONFIG.W / 2, 181, { size: 24, weight: 800 });
    this.label(n >= CONFIG.piggyCap ? '存钱罐满啦，快砸开把金币领走！' : `每次过关多存 ${Math.round(CONFIG.piggyRate * 100)}% 金币，最多存 ${CONFIG.piggyCap}`,
      CONFIG.W / 2, 209, { size: 12, weight: 800, color: PAL.ink2 });
    this.label(`${n} / ${CONFIG.piggyCap}`, CONFIG.W / 2, 363, { size: 17, weight: 800, color: PAL.scoreInk });
    this.drawCollectionButton({ ...BTN.piggyOpen, label: this.piggyActionLabel }, 'piggyOpen',
      ready ? 'piggy-open' : 'piggy-wait', ready ? 22 : 14, ready);
    this.drawCollectionButton(BTN.piggyClose, 'piggyClose', 'piggy-close', 14);
    ctx.restore();
  }

  private drawCollectionButton(b: Button, key: string, shell: string, size: number, primary = false, baked = false): void {
    const { ctx } = this;
    const x = b.x + b.w / 2, y = b.y + b.h / 2;
    const scale = this.btnScale(key);
    ctx.save();
    if (scale !== 1) {
      ctx.translate(x, y); ctx.scale(scale, scale); ctx.translate(-x, -y);
    }
    if (!baked) uiShell(ctx, `collection-${shell}`, b, b.h * .4, primary ? PAL.coral : PAL.paper, primary ? 5 : 3);
    this.label(b.label, x, y, { size, weight: 800 });
    ctx.restore();
  }

  private drawCollectionHeader(kind: 'codex' | 'album' | 'shop' | 'shop-offers', title: string, backKey: string, coins?: number): boolean {
    const isShop = kind === 'shop' || kind === 'shop-offers';
    const name = `ui/shell-collection-${isShop ? 'shop' : kind}-board`;
    const baked = this.ctx.hasSprite(name);
    const { screenTop, screenBottom } = this.mapLayout;
    if (!baked || screenTop < -PAGE_BLEED || screenBottom > CONFIG.H + PAGE_BLEED)
      paperBackdrop(this.ctx, CONFIG.W, CONFIG.H, screenTop, screenBottom);
    if (baked) {
      this.ctx.save();
      this.ctx.translate(CONFIG.W / 2, CONFIG.H / 2);
      this.ctx.sprite(name);
      this.ctx.restore();
    } else if (isShop) {
      // 无预渲染底图时画柔和雨棚条纹
      const stripe = 23.4;
      for (let i = 0; i < 16; i++) {
        this.ctx.fillStyle = i % 2 === 0 ? '#FFD4DC' : '#FFF9F0';
        this.ctx.fillRect(i * stripe, 0, stripe, 70);
      }
      rounded(this.ctx, 123.5, 29, 128, 36, 14, PAL.paper, '#B88B69', 1.4);
    } else {
      rounded(this.ctx, 12, 12, 351, 641, 20, PAL.cream, PAL.line);
    }
    this.drawRoundBtn(COLLECTION_BACK, 'prev', backKey);
    if (isShop && coins !== undefined) {
      const ctx = this.ctx;
      const shown = this.prevCoins >= 0 ? Math.round(this.displayCoins) : coins;
      const sc = REDUCED ? 1 : 1 + spring(this.coinBumpT, 0.16);
      const x = 244, y = 85, w = 110, h = 26, cy = y + h / 2;
      ctx.save();
      ctx.translate(x + w / 2, cy);
      ctx.scale(sc, sc);
      ctx.translate(-(x + w / 2), -cy);
      this.card(x, y, w, h, 13, PAL.butter, 2);
      this.drawShopCoin(x + 15, cy, 7.5, false);
      this.label(String(shown), x + w - 10, cy + 1, { size: 13, weight: 800, align: 'right', color: PAL.btnInk });
      ctx.restore();
    } else if (coins !== undefined) {
      const w = 99;
      rounded(this.ctx, 349 - w, 88, w, 24, 12, '#FFF0C5', '#B88B69', 1.2);
      this.label(`金币 ${this.prevCoins >= 0 ? Math.round(this.displayCoins) : coins}`, 349 - w / 2, 100, { size: 11, weight: 800 });
    }
    this.label(title, CONFIG.W / 2, 47, { size: 21, weight: 700 });
    return baked;
  }

  private drawShopCoin(cx: number, cy: number, r: number, dim: boolean): void {
    const { ctx } = this;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = dim ? '#E2D0B8' : PAL.gold; ctx.fill();
    ctx.lineWidth = 1.4; ctx.strokeStyle = dim ? '#9D8370' : PAL.line; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.64, -Math.PI * 0.85, -Math.PI * 0.15);
    ctx.lineWidth = 1.2; ctx.strokeStyle = dim ? '#F2E7DA' : '#FFF7D6'; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.4, r * 0.22), 0, Math.PI * 2);
    ctx.fillStyle = dim ? '#B89E8A' : '#E5A82B'; ctx.fill();
  }

  /** 小卖部：关后是 3 条随机折扣报价，选关页进来是 5 种道具原价常驻（都带广告免费领 1 个） */
  private drawShop(): void {
    const { ctx, game } = this;
    const inv = game.props;
    const hub = game.shopFrom === 'hub';
    const count = game.shopOffers.length;
    const baked = this.drawCollectionHeader(hub ? 'shop' : 'shop-offers', '小卖部', 'shopBack', game.coins);

    // 场景副标题（真实规则说明，避开右侧金币胶囊）
    ctx.beginPath(); ctx.arc(24, 98, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = hub ? PAL.mintDeep : PAL.coral; ctx.fill();
    this.label(hub ? '常驻补给 · 随时可购' : '过关特惠 · 离店即失效', 33, 98, { size: 11, weight: 700, color: PAL.ink2, align: 'left' });

    // 货架面板底壳 + 和纸胶带 + 底部福利槽分割线
    if (!baked) this.levelSurface(18, 124, 339, 441, 24, PAL.cream, 5);
    ctx.save();
    ctx.translate(CONFIG.W / 2, 123);
    ctx.rotate(-0.044);
    rounded(ctx, -34, -7, 68, 14, 3, '#FAD3DC', '#D89AA8', 0.9);
    ctx.globalAlpha = 0.45;
    for (let sx = -26; sx <= 26; sx += 10) {
      ctx.beginPath(); ctx.moveTo(sx, -6); ctx.lineTo(sx - 5, 6);
      ctx.lineWidth = 2; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
    }
    ctx.restore();
    const divY = hub ? 496 : 504;
    ctx.beginPath(); ctx.moveTo(36, divY); ctx.lineTo(339, divY);
    ctx.lineWidth = 1; ctx.strokeStyle = '#EBD9C4'; ctx.stroke();

    const themes: Record<PropId, { bg: string; edge: string }> = {
      power: { bg: '#FFF0B8', edge: '#E0AC46' },
      shuffle: { bg: '#DDF6F0', edge: '#6ABFB0' },
      undo: { bg: '#FFEBD6', edge: '#DE9B57' },
      wand: { bg: '#EFE6FF', edge: '#A48AE0' },
      hammer: { bg: '#FFE4EA', edge: '#E08496' },
    };
    const descBig: Record<PropId, [string, string]> = {
      power: ['3 抓优先吸附目标', '自动避开普通障碍'],
      shuffle: ['打乱当前排列', '需要的团子浮到前排'],
      undo: ['优先保留对子', '凑齐后自动消除'],
      wand: ['自动消除一组', '优先完成关卡目标'],
      hammer: ['清除障碍、冰块和荷叶', '目标团子直接上浮'],
    };
    const descSmall: Record<PropId, string> = {
      power: '3 抓优先吸目标，避普通障碍',
      shuffle: '让需要的团子浮到前排',
      undo: '优先留对子，凑齐自动消',
      wand: '自动消一组，优先完成目标',
      hammer: '清障碍冰块荷叶，目标上浮',
    };

    // 真实“超值”推荐：仅关后特惠且存在未购商品时计算
    const unsoldRates = !hub
      ? game.shopOffers.map((o, i) => ({ i, sold: o.sold, rate: o.price / PROPS[o.id].price })).filter(r => !r.sold)
      : [];
    const minRate = unsoldRates.length ? Math.min(...unsoldRates.map(r => r.rate)) : 1;
    const bestSet = new Set<number>();
    if (!hub && minRate <= 0.5) {
      unsoldRates.filter(r => r.rate <= 0.5).forEach(r => bestSet.add(r.i));
    } else if (!hub && minRate <= 0.7) {
      const first = unsoldRates.find(r => r.rate === minRate);
      if (first) bestSet.add(first.i);
    }

    let hasUnaffordable = false;
    game.shopOffers.forEach((offer, i) => {
      const c = SHOP_CARD(i, count);
      const def = PROPS[offer.id];
      const theme = themes[offer.id];
      const isBig = !hub && c.h >= 80;
      const discounted = offer.price < def.price;
      const fold = Math.round((offer.price / def.price) * 10);
      const canAfford = game.coins >= offer.price;
      const isBest = !offer.sold && bestSet.has(i);
      if (!offer.sold && !canAfford) hasUnaffordable = true;

      const sc = this.btnScale(`shop_${i}`);
      const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);

      // 卡片底壳（矢量高清描边 + 底部厚边）
      const r = isBig ? 16 : 12;
      const lip = offer.sold ? 2 : isBig ? 3 : 2;
      const cardFill = offer.sold ? '#EBF6F3' : isBest ? '#FFF9E6' : PAL.paper;
      const cardEdge = offer.sold ? '#9BC4BA' : isBest ? PAL.coral : PAL.line;
      const lipFill = offer.sold ? '#C7DFD9' : isBest ? '#E8B8B0' : '#DFC4AA';
      rounded(ctx, c.x, c.y + lip, c.w, c.h - lip, r, lipFill);
      rounded(ctx, c.x, c.y, c.w, c.h - lip, r, cardFill, cardEdge, isBest ? 2 : (isBig ? 1.6 : 1.4));

      // 左侧固定道具色徽章
      const bx = c.x + (isBig ? 11 : 8), by = c.y + (isBig ? 13 : 7);
      const bs = isBig ? 64 : 42;
      ctx.save();
      if (offer.sold) ctx.globalAlpha = 0.62;
      rounded(ctx, bx, by, bs, bs, isBig ? 14 : 10, theme.bg, theme.edge, 1.3);
      rounded(ctx, bx + 5, by + 3, bs - 10, isBig ? 4 : 2.5, 2, 'rgba(255,255,255,0.72)');
      this.iconProp(offer.id, bx + bs / 2, by + bs / 2, isBig ? 20 : 15, PAL.ink);
      ctx.restore();

      // 标题 + 持有数胶囊 + 说明
      const tx = c.x + (isBig ? 85 : 58);
      const titleY = c.y + (isBig ? 25 : 19);
      const titleSize = isBig ? 14 : 12.5;
      this.label(def.name, tx, titleY, { size: titleSize, weight: 800, color: PAL.btnInk, align: 'left' });
      const titleW = textW(def.name, titleSize);
      const pillX = tx + titleW + (isBig ? 6 : 5);
      const pillW = isBig ? 44 : 40, pillH = isBig ? 17 : 15;
      rounded(ctx, pillX, titleY - pillH / 2, pillW, pillH, pillH / 2, offer.sold ? '#DDF0EB' : '#F3EAE0');
      this.label(`持有 ${inv[offer.id] ?? 0}`, pillX + pillW / 2, titleY, { size: isBig ? 9.5 : 9, weight: 700, color: PAL.ink2 });

      if (isBig) {
        const [l1, l2] = descBig[offer.id];
        this.label(l1, tx, c.y + 50, { size: 10.5, weight: 600, color: PAL.ink, align: 'left' });
        this.label(l2, tx, c.y + 66, { size: 10.5, weight: 600, color: PAL.ink, align: 'left' });
      } else {
        this.label(descSmall[offer.id], tx, c.y + 39, { size: 10, weight: 600, color: PAL.ink, align: 'left' });
      }

      // 右侧购买按钮 / 已收入印章
      if (offer.sold) {
        const st = this.shopStampT[i] ?? 9;
        const stampSc = !REDUCED && st < 0.35
          ? (st < 0.12 ? 1.65 - 0.73 * easeInCubic(st / 0.12) : 1 - spring(st - 0.12, 0.12))
          : 1;
        const sw = isBig ? 80 : 72, sh = isBig ? 32 : 28;
        ctx.save();
        ctx.translate(c.x + c.w - (isBig ? 51 : 47), cy - 1);
        ctx.rotate(-0.105);
        ctx.scale(stampSc, stampSc);
        rounded(ctx, -sw / 2, -sh / 2, sw, sh, 8, 'rgba(235,246,243,0.9)', PAL.timeInk, 1.8);
        ctx.roundRect(-sw / 2 + 3, -sh / 2 + 3, sw - 6, sh - 6, 6);
        ctx.strokeStyle = '#7DB8AC'; ctx.lineWidth = 0.9; ctx.stroke();
        this.label('✓ 已收入', 0, 0.5, { size: 12, weight: 800, color: PAL.timeInk });
        ctx.restore();
      } else {
        const bw = isBig ? 80 : 74, bh = isBig ? 38 : 34;
        const bxBtn = c.x + (isBig ? 212 : 220);
        const byBtn = c.y + (isBig ? (discounted ? 34 : 27) : 11);
        const bcy = byBtn + bh / 2;
        if (isBig && discounted) {
          const origTxt = `原价 ${def.price}`;
          const ocx = bxBtn + bw / 2, ocy = c.y + 23;
          this.label(origTxt, ocx, ocy, { size: 10, weight: 700, color: PAL.ink2 });
          const ow = textW(origTxt, 10) + 4;
          ctx.beginPath(); ctx.moveTo(ocx - ow / 2, ocy); ctx.lineTo(ocx + ow / 2, ocy);
          ctx.lineWidth = 1.2; ctx.strokeStyle = '#B08D7A'; ctx.stroke();
        }
        const bLip = canAfford ? (isBig ? 3 : 2.5) : 1.5;
        rounded(ctx, bxBtn, byBtn + bLip, bw, bh - bLip, isBig ? 13 : 11, canAfford ? '#D69A2B' : '#D5C4B3');
        rounded(ctx, bxBtn, byBtn, bw, bh - bLip, isBig ? 13 : 11, canAfford ? '#FFD973' : '#F2E8DC', canAfford ? PAL.line : '#B89E8A', 1.4);
        if (canAfford) {
          rounded(ctx, bxBtn + 6, byBtn + 3, bw - 12, 3.5, 2, 'rgba(255,255,255,0.65)');
        }
        const coinR = isBig ? 7 : 6;
        const coinX = bxBtn + (isBig ? 18 : 16);
        this.drawShopCoin(coinX, bcy - 1, coinR, !canAfford);
        this.label(String(offer.price), coinX + coinR + 6, bcy, {
          size: isBig ? 15.5 : 14,
          weight: 800,
          color: canAfford ? PAL.btnInk : PAL.danger,
          align: 'left',
        });
      }

      // 探出卡片上沿的推荐 / 折扣贴纸（仅未购关后大卡）
      if (!offer.sold && isBig) {
        if (isBest) {
          const badgeTxt = minRate <= 0.5 ? '半价特惠' : '本场最省';
          rounded(ctx, c.x + 11, c.y - 7, 58, 18, 9, PAL.danger, PAL.line, 1.2);
          this.label(badgeTxt, c.x + 40, c.y + 2, { size: 9.5, weight: 800, color: PAL.paper });
        }
        if (discounted) {
          const dFill = fold <= 5 ? PAL.danger : fold <= 7 ? '#FF9A52' : PAL.butter;
          const dInk = fold <= 5 ? PAL.paper : PAL.btnInk;
          const dEdge = fold <= 5 ? PAL.line : fold <= 7 ? PAL.line : '#D48A3B';
          ctx.save();
          ctx.translate(c.x + c.w - 34, c.y - 1);
          ctx.rotate(-0.052);
          rounded(ctx, -26, -9.5, 52, 19, 9.5, dFill, dEdge, 1.3);
          this.label(`${fold}折`, 0, 0.5, { size: 10, weight: 800, color: dInk });
          ctx.restore();
        }
      }

      ctx.restore();
    });

    // 每日免费福利广告按钮（已领态原位保留不跳动）
    const adBtn = SHOP_AD(hub);
    if (!game.shopAdUsed) {
      const adScale = this.btnScale('shopAd');
      const acx = adBtn.x + adBtn.w / 2, acy = adBtn.y + adBtn.h / 2;
      ctx.save();
      ctx.translate(acx, acy); ctx.scale(adScale, adScale); ctx.translate(-acx, -acy);
      if (hasUnaffordable) {
        const pulse = REDUCED ? 0.5 : 0.3 + 0.35 * (0.5 + 0.5 * Math.sin(this.sceneT * 4.5));
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.roundRect(adBtn.x - 3, adBtn.y - 3, adBtn.w + 6, adBtn.h + 6, adBtn.h * 0.45);
        ctx.strokeStyle = PAL.gold; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.restore();
      }
      uiShell(ctx, 'collection-shop-ad', adBtn, adBtn.h * 0.4, PAL.mint, 3);
      this.iconTv(adBtn.x + 28, acy, 6.8, PAL.timeInk);
      this.label('看广告免费领随机道具', acx - 2, acy + 0.5, { size: 12.2, weight: 800, color: PAL.btnInk });
      rounded(ctx, adBtn.x + adBtn.w - 38, acy - 8, 30, 16, 8, PAL.danger);
      this.label('免费', adBtn.x + adBtn.w - 23, acy + 0.5, { size: 9, weight: 800, color: PAL.paper });
      ctx.restore();
    } else {
      rounded(ctx, adBtn.x, adBtn.y, adBtn.w, adBtn.h, adBtn.h * 0.4, '#EFE6DA', '#C8B5A2', 1.1);
      this.label(hub ? '今日免费道具已领' : '本场免费道具已领', adBtn.x + adBtn.w / 2, adBtn.y + adBtn.h / 2 + 0.5, {
        size: 11.5, weight: 700, color: PAL.ink,
      });
    }

    // 底部主按钮：选关入口降级为次级奶油按钮，过关入口保持草莓粉主按钮
    this.drawCollectionButton(
      { ...BTN.shopStart, label: this.shopStartLabel },
      'shopStart',
      hub ? 'shop-back' : 'shop-start',
      hub ? 16 : 19,
      !hub,
    );
  }
}
