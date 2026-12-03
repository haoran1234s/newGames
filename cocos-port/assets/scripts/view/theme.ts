/**
 * 视觉主题：与原型 DESIGN.md「视觉与手感契约」一致的色板、字号与坐标换算
 */
import { Color, Vec3 } from 'cc';
import { CONFIG } from '../core/game-core';

/** 设计分辨率（与原型逻辑分辨率一致） */
export const DESIGN_W = CONFIG.W;
export const DESIGN_H = CONFIG.H;
/** 素材导出倍率（art/manifest.json 中的 scale） */
export const ART_SCALE = 3;
/** 团子/物品素材的基准半径 */
export const REF_R = 20;
/** 槽内团子显示半径 */
export const SLOT_R = 15;
/** 凑三吸拢动画时长（秒） */
export const MERGE_T = 0.26;

/** 色板（十六进制，与原型 PAL 一一对应，并补充方案 A 瞬时高光色） */
export const PAL = {
  cream: '#FFF6E9', paper: '#FFFDF7', ink: '#5A3D31', ink2: '#8A6A5A', line: '#6B4A3A',
  mint: '#BFE6DF', mintDeep: '#9FD6CC', mintSpark: '#7FD8C7',
  honey: '#F3D9A8', butter: '#FFE7A8', warmGlow: '#FFF2C6',
  coral: '#FF7A8A', berry: '#FF8FA3', lavender: '#CDBCF2',
  btnInk: '#4A2E24', danger: '#C8394F', blush: '#FFB3C1',
  shadow: '#6B4A3A38', scoreInk: '#D94A60', timeInk: '#2E7F73', track: '#F1E6D6',
  gold: '#FFD873', goldDeep: '#E5A82B',
} as const;

/**
 * 手账夸奖印章：每次消除都盖一个（高对比可可字压高光底），中文主字 + 英文小字
 *  - labels / en 一一对应，随机抽一条且不和上一次重复
 *  - sound：盖章音（audio.ts 的 SoundName）及档位参数；voice：鼓励人声文件名（game-art/audio/voice）
 *  - small：小号印章（单次消除用，停留更短，不抢画面）
 */
export interface PraiseStyle {
  labels: string[];
  en: string[];
  bg: string;
  tilt: number;
  /** 盖章音名与档位（null 表示不播，例如狂热 / 过关已有专属音效） */
  sound: { name: 'praise' | 'praiseShiny' | 'praiseClutch' | 'praisePhew'; arg?: number } | null;
  /** 鼓励人声文件名（与 labels 一一对应；条数少于 labels 时循环取） */
  voice: string[];
  small?: boolean;
  /** 印章停留秒数 */
  dur: number;
}

/** 连击档位印章（按连击数从高到低匹配，T1 为单次消除） */
export interface PraiseTier extends PraiseStyle { minCombo: number }
export const PRAISE_TIERS: PraiseTier[] = [
  { minCombo: 5, labels: ['团子大师！', '无敌啦！'], en: ['UNBELIEVABLE!', 'UNSTOPPABLE!'], voice: ['unbelievable', 'unstoppable'],
    bg: PAL.lavender, tilt: -0.05, sound: { name: 'praise', arg: 5 }, dur: 1.15 },
  { minCombo: 4, labels: ['超神啦！', '太秀了！'], en: ['AMAZING!', 'AWESOME!'], voice: ['amazing', 'awesome'],
    bg: PAL.berry, tilt: 0.05, sound: { name: 'praise', arg: 4 }, dur: 1.1 },
  { minCombo: 3, labels: ['绝绝子！', '太强了！'], en: ['EXCELLENT!', 'FANTASTIC!'], voice: ['excellent', 'fantastic'],
    bg: PAL.gold, tilt: -0.04, sound: { name: 'praise', arg: 3 }, dur: 1.05 },
  { minCombo: 2, labels: ['好棒！', '真厉害！'], en: ['GREAT!', 'WONDERFUL!'], voice: ['great', 'wonderful'],
    bg: PAL.butter, tilt: 0.04, sound: { name: 'praise', arg: 2 }, dur: 1.0 },
  { minCombo: 1, labels: ['不错哦！', '漂亮！', '捞到啦！'], en: ['GOOD!', 'NICE!', 'COOL!'], voice: ['good', 'nice', 'cool'],
    bg: PAL.paper, tilt: 0.03, sound: { name: 'praise', arg: 1 }, small: true, dur: 0.75 },
];

/** 特殊时刻印章（优先于连击档位，见 renderer 的 pickPraise） */
export type PraiseSpecial = 'rescue' | 'shiny' | 'golden' | 'wand' | 'first' | 'fever' | 'clear' | 'clutch';
export const PRAISE_SPECIAL: Record<PraiseSpecial, PraiseStyle> = {
  rescue: { labels: ['好险！救回来了'], en: ['PHEW!'], voice: ['phew'], bg: PAL.mintSpark, tilt: -0.04, sound: { name: 'praisePhew' }, dur: 1.2 },
  shiny:  { labels: ['闪闪发光！'], en: ['SHINY!'], voice: ['shiny'], bg: PAL.gold, tilt: 0.04, sound: { name: 'praiseShiny' }, dur: 1.15 },
  golden: { labels: ['金色时刻！'], en: ['GOLDEN!'], voice: ['golden'], bg: PAL.gold, tilt: -0.04, sound: { name: 'praise', arg: 3 }, dur: 1.05 },
  wand:   { labels: ['魔法生效！'], en: ['MAGIC!'], voice: ['magic'], bg: PAL.lavender, tilt: 0.04, sound: { name: 'praise', arg: 2 }, dur: 1.0 },
  first:  { labels: ['开门红！'], en: ['NICE START!'], voice: ['nicestart'], bg: PAL.coral, tilt: -0.03, sound: { name: 'praise', arg: 2 }, dur: 1.0 },
  // 狂热 / 过关已有 feverOn / clear 专属音效，印章只配人声
  fever:  { labels: ['狂热时刻！'], en: ['FEVER TIME!'], voice: ['fever'], bg: PAL.gold, tilt: -0.04, sound: null, dur: 1.25 },
  clear:  { labels: ['目标达成！'], en: ['WELL DONE!'], voice: ['welldone'], bg: PAL.mintSpark, tilt: 0.04, sound: null, dur: 1.3 },
  clutch: { labels: ['压哨过关！'], en: ['JUST IN TIME!'], voice: ['justintime'], bg: PAL.coral, tilt: 0.04, sound: { name: 'praiseClutch' }, dur: 1.4 },
};

/** 过关时剩余秒数不超过该值算「压哨过关」 */
export const CLUTCH_SEC = 10;

/** 纸屑配色 */
export const CONFETTI = ['#FF7A8A', '#FFE7A8', '#BFE6DF', '#CDBCF2', '#FFFFFF', '#FFC9A8'];

/** 十六进制（#RRGGBB / #RRGGBBAA）→ cc.Color，带缓存 */
const colorCache = new Map<string, Color>();
export function hex(h: string): Color {
  const hit = colorCache.get(h);
  if (hit) return hit.clone();
  const c = new Color();
  Color.fromHEX(c, h);
  colorCache.set(h, c);
  return c.clone();
}

/** 常用颜色对象 */
export const PAL_COLOR = {
  cream: hex(PAL.cream),
  white: hex('#FFFFFF'),
};

/**
 * 原型坐标（左上原点、y 向下）→ Cocos 节点坐标（画布中心原点、y 向上）
 */
export function toView(x: number, y: number, out: Vec3 = new Vec3()): Vec3 {
  return out.set(x - DESIGN_W / 2, DESIGN_H / 2 - y, 0);
}

/** 原型角度（顺时针为正）→ Cocos 角度（逆时针为正，单位度） */
export function toAngle(rad: number): number {
  return -rad * 180 / Math.PI;
}

/** 系统圆体字体栈（多词字体名加引号，避免小游戏/Web Canvas2D ctx.font 解析失败回退异常字形） */
export const FONT_FAMILY = '"PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif';
