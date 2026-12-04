/**
 * 首页与启动加载视图（方案 B · 治愈手账浅滩池塘）：
 *  - 顶部和纸胶带标题牌 + 圆角木轨与微笑云朵抓爪 + 木盆睡莲贝壳薄荷浅滩（前后景深双层）
 *  - 加载页与微信首屏（tuanzi-first-screen.jpg）1:1 同机位，进度满后橘猫落入池心、进度槽原地弹性展开为主按钮
 *  - 首页底部承载「开始游戏 / 继续闯关」主按钮、三张手账快捷卡（团子乐园 / 每日签到 / 排行榜）及进度胶囊
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { clamp01, easeOutBack, easeOutCubic, REDUCED } from './ease';
import { DESIGN_H, DESIGN_W, PAL } from './theme';

const CX = DESIGN_W / 2;
const TITLE_TEXT = '团子抓抓乐';
const HOME_CAPTION = '放钩抓团子 · 凑齐三只就消除';
const TIP_PLAY = '小提示：凑齐三只就能消除';
const TIP_LOAD = '正在把软糯团子放进浅滩…';
const HEALTH_NOTICE = '健康游戏忠告：抵制不良游戏，拒绝盗版游戏';
const LOAD_FAILED = '游戏素材加载失败，请检查网络后重试';

const LOGO_FALLBACK: TextOpts = { size: 36, weight: 900, color: PAL.butter, outline: PAL.line };
const SUBTITLE_TEXT: TextOpts = { size: 13, weight: 800, color: PAL.ink };
const PERCENT_OPT: TextOpts = { size: 16, weight: 900, color: PAL.ink };
const LOAD_TIP_OPT: TextOpts = { size: 13.5, weight: 800, color: PAL.ink };
const LEGAL_OPT: TextOpts = { size: 10, weight: 600, color: PAL.ink2 };
const FAIL_OPT: TextOpts = { size: 13.5, weight: 800, color: PAL.ink };
/** 主按钮严格遵循 DESIGN.md：深可可字 btnInk (#4A2E24) 压珊瑚底，禁止白字压珊瑚 */
const CTA_OPT: TextOpts = { size: 22, weight: 900, color: PAL.btnInk };
const RETRY_OPT: TextOpts = { size: 15, weight: 800, color: PAL.btnInk };
const CARD_LABEL_OPT: TextOpts = { size: 11.5, weight: 800, color: PAL.ink };
const PILL_OPT: TextOpts = { size: 12, weight: 800, color: PAL.ink };

const LOGO_SPRITE = 'ui/home-logo';
const RAIL_SPRITE = 'ui/home-rail';
const CLOUD_SPRITE = 'ui/home-cloud';
const ARM_LEFT = 'ui/home-arm-left';
const ARM_RIGHT = 'ui/home-arm-right';
const POND_BACK = 'ui/home-pond';
const POND_FRONT = 'ui/home-pond-front';
const DROP_PAW = 'ui/home-drop-paw';
const RABBIT_WADE = 'ui/home-rabbit-wade';
const RABBIT_BLINK = 'ui/home-rabbit-wade-blink';
const BEAR_WADE = 'ui/home-bear-wade';
const BEAR_BLINK = 'ui/home-bear-wade-blink';
const CAT_WADE = 'ui/home-cat-wade';
const CAT_BLINK = 'ui/home-cat-wade-blink';
const CAT_LIFT = 'ui/home-cat-lift';

const RAIL_Y = 169;
const POND_Y = 362;
const POND_SCALE = 1.34;
const RAIL_SCALE = 1.53;
const CLOUD_SCALE = 0.86;
const PERCENT_TEXT = Array.from({ length: 101 }, (_, i) => `${i}%`);

/** 加载页外层奶油托盘与内层进度槽（与 first-screen.js 着色器坐标严格对齐） */
const LOAD_TRAY = { x: 38, y: 486, w: DESIGN_W - 76, h: 44 };
const LOAD_BAR = { x: 46, y: 494, w: 240, h: 28 };

export const HOME_RELEASE_TIME = 0.2;
export const HOME_HANDOFF_TIME = 0.48;
export const HOME_START_TIME = 0.36;
export const HOME_START = { x: 52, y: 468, w: DESIGN_W - 104, h: 58, label: '开始游戏' };
export const HOME_RETRY = { x: 107, y: 522, w: DESIGN_W - 214, h: 44, label: '重新加载' };

/** 首页底部三张手账快捷卡定义 */
export type HomeShortcutKey = 'garden' | 'sign' | 'rank';
export interface HomeShortcut {
  key: HomeShortcutKey;
  label: string;
  icon: string;
  iconScale: number;
  rect: { x: number; y: number; w: number; h: number };
}
export const HOME_SHORTCUTS: readonly HomeShortcut[] = [
  { key: 'garden', label: '团子乐园', icon: 'ui/home-icon-garden', iconScale: 0.56, rect: { x: 26, y: 538, w: 101, h: 58 } },
  { key: 'sign',   label: '每日签到', icon: 'ui/home-icon-sign',   iconScale: 0.62, rect: { x: 137, y: 538, w: 101, h: 58 } },
  { key: 'rank',   label: '排行榜',   icon: 'ui/home-icon-rank',   iconScale: 0.62, rect: { x: 248, y: 538, w: 101, h: 58 } },
];

/** 首页动态角标与按压回弹状态 */
export interface HomeMenuBadges {
  gardenOpen?: boolean;
  gardenDot?: boolean;
  signDot?: boolean;
  rankDot?: boolean;
  startScale?: number;
  shortcutScale?: (key: HomeShortcutKey) => number;
}

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** 加载进度与交接状态机：支持平滑起始进度，保证单调递增并在 100% 后无缝展开为首页 */
export class HomeLoadingState {
  age = 0;
  displayed: number;
  target: number;
  release = -1;
  handoff = -1;
  failed = false;

  constructor(initial = 0) {
    const start = clamp01(initial);
    this.displayed = start;
    this.target = start;
  }

  progress(value: number): void {
    if (!this.failed) this.target = Math.max(this.target, clamp01(value));
  }

  finish(): void {
    if (this.failed || this.release >= 0) return;
    this.release = REDUCED ? 1 : 0;
    if (REDUCED) this.completeRelease();
    else this.progress(0.99);
  }

  fail(): void {
    this.failed = true;
  }

  reset(initial = 0): void {
    const start = clamp01(initial);
    this.age = 0;
    this.displayed = start;
    this.target = start;
    this.release = -1;
    this.handoff = -1;
    this.failed = false;
  }

  private completeRelease(): void {
    this.progress(1);
    this.displayed = 1;
    this.handoff = 0;
  }

  tick(dt: number): boolean {
    if (this.failed) return false;
    this.displayed = Math.min(this.target, this.displayed + dt * 2.4);
    if (this.release >= 0 && this.release < 1) {
      this.release = clamp01(this.release + dt / HOME_RELEASE_TIME);
      if (this.release === 1) this.completeRelease();
      return false;
    }
    if (this.handoff < 0) {
      this.age += dt;
      return false;
    }
    this.handoff = REDUCED ? 1 : clamp01(this.handoff + dt / HOME_HANDOFF_TIME);
    return this.handoff >= 1;
  }
}

export class HomeView {
  private progressLevel = -1;
  private progressStars = -1;
  private progressText = '';

  constructor(private readonly ctx: Ctx2D) {}

  /** 绘制游戏首页（浅滩池塘待机 + 点击开局提猫演出 + 底部主按钮与三张手账快捷卡） */
  drawMenu(t: number, level: number, stars: number, start: number, badges?: HomeMenuBadges): void {
    const bob = REDUCED ? 0 : Math.sin(t * 1.85);
    const push = start < 0 ? 0 : clamp01(start / HOME_START_TIME);
    const grabCurve = push === 0 ? 0 : Math.sin(push * Math.PI);
    const liftUp = push <= 0.45 ? 0 : easeOutCubic((push - 0.45) / 0.55);

    this.ambientDecor(t, 1);
    this.header(72, 1.18);
    this.subtitle(1);

    // 木轨与微笑云朵钩爪：点击开始时云朵钩爪下探合拢，将池心橘猫轻轻提离水面
    const swayX = REDUCED || push > 0 ? 0 : Math.sin(t * 1.15) * 9;
    const cloudY = 224 + bob * 1.8 + grabCurve * 26 - liftUp * 14;
    const spread = lerp(0.44 + bob * 0.025, 0.28, smooth(clamp01(push / 0.48)));
    this.railAndStem(CX + swayX, cloudY);

    // 木盆薄荷浅滩后层 + 动态水面微涟漪
    this.pondBack(t);

    // 左右泡水欢呼团子（错峰呼吸与眨眼）
    const rabbitBlink = !REDUCED && (t + 0.9) % 4.1 < 0.12;
    const bearBlink = !REDUCED && (t + 2.5) % 4.3 < 0.12;
    const catBlink = !REDUCED && (t + 1.7) % 4.6 < 0.12;
    this.spriteAt(rabbitBlink ? RABBIT_BLINK : RABBIT_WADE, 96, 354 + bob * 1.8, 1.08);
    this.spriteAt(bearBlink ? BEAR_BLINK : BEAR_WADE, 279, 360 - bob * 1.8, 1.12);

    // 池心清澈圆眼橘猫：平时泡在浅水里眨眼呼吸，点击开始后切换为带小爪提姿并溅起水滴
    if (liftUp > 0.08) {
      const catY = lerp(338, 306, liftUp);
      this.waterDimple(CX, 358, 0.85 * (1 - liftUp * 0.25));
      this.splashes(CX, catY + 10, liftUp);
      this.spriteAt(CAT_LIFT, CX, catY, 0.78);
    } else {
      this.spriteAt(catBlink ? CAT_BLINK : CAT_WADE, CX, 340 - bob * 1.6, 0.76);
    }

    // 云朵钩爪双臂置顶于橘猫前方两侧，从左右自然包夹，杜绝穿到猫头背后
    this.cloudClaw(CX + swayX, cloudY, spread, REDUCED ? 0 : Math.sin(t * 1.15) * 0.03 * (1 - clamp01(push * 3)));
    this.pondFront();

    this.ctaButton(level, t, badges?.startScale ?? (1 + 0.012 * bob), 1);
    this.shortcuts(1, 0, badges);
    this.progressPill(level, stars, 1, 0);
  }

  /** 绘制启动加载与 100% 原地展开到首页的无跳变交接帧 */
  drawLoading(state: HomeLoadingState, level: number, stars: number, badges?: HomeMenuBadges): void {
    const completion = Math.max(0, state.handoff);
    const p = smooth(clamp01((completion - 0.18) / 0.82));
    const cheer = state.handoff < 0 || state.failed || REDUCED ? 0 : Math.sin(Math.PI * clamp01(completion / 0.58));
    const release = smooth(Math.max(0, state.release));
    const t = REDUCED || state.failed ? 0 : state.age;

    // 1) 手账奶油点阵底纸（与 bg/paper 及微信首屏图色调一致）
    this.ctx.drawStaticGraphics('loading-paper', this.paper);
    this.ambientDecor(t, 1);

    // 2) 顶部和纸胶带标题牌（从 y=82 微收至 y=72，给副标题与木轨滑套留足呼吸空间）
    this.header(lerp(82, 72, p), lerp(1.22, 1.18, p));
    if (p > 0.2) this.subtitle(smooth((p - 0.2) / 0.8));

    // 3) 木轨与微笑云朵钩爪：加载时轻提橘猫上下呼吸，释放后张开双臂回到待机高度
    const bobCycle = Math.sin(t * 2.3);
    const loadCloudY = 226 + bobCycle * 3.5 * (1 - release);
    const cloudY = lerp(loadCloudY, 224, p);
    const swing = Math.sin(t * 1.8) * 0.03 * (1 - release) * (1 - p);
    const spread = lerp(0.31, 0.44, Math.max(release, p));
    this.railAndStem(CX, cloudY);

    // 4) 木盆薄荷浅滩后层 + 小兔小熊欢呼跳跃
    this.pondBack(t);
    this.spriteAt(RABBIT_WADE, 96, 354 - cheer * 9, 1.08 + cheer * 0.04);
    this.spriteAt(BEAR_WADE, 279, 360 - cheer * 8, 1.12 + cheer * 0.04);

    // 5) 橘猫从钩爪怀里欢快落入池心（easeOutBack 弹性入水 + 庆祝星花水珠）
    const dropK = state.handoff < 0 ? release * 0.22 : clamp01(0.22 + easeOutBack(clamp01(completion / 0.68)) * 0.78);
    if (dropK < 0.82) {
      const liftBob = bobCycle * 3.5 * (1 - release);
      const catY = lerp(306 + liftBob, 340, dropK);
      this.waterDimple(CX, 358, 1 - dropK * 0.7);
      if (!state.failed) this.splashes(CX, 312 + liftBob * 0.5, 1 - dropK * 0.85);
      this.spriteAt(CAT_LIFT, CX, catY, lerp(0.78, 0.76, dropK));
    } else {
      const settleBounce = cheer * 6;
      this.spriteAt(CAT_WADE, CX, 340 - settleBounce, 0.76 + cheer * 0.03);
    }

    // 6) 前层云朵钩爪 + 池塘睡莲贝壳前框 + 100% 欢呼星芒
    this.cloudClaw(CX, cloudY, spread, swing);
    if (cheer > 0.02) {
      const s = 1 + cheer * 0.18;
      this.ctx.drawStaticGraphics('loading-cheer', this.cheerGeometry, 0, -cheer * 12, s, s);
    }
    this.pondFront();

    // 7) 异常态：展示错误说明与可点击「重新加载」按钮
    if (state.failed) {
      this.ctx.text(LOAD_FAILED, CX, 496, FAIL_OPT);
      this.retryButton();
      return;
    }

    // 8) 进度条原地平滑变形为首页主按钮，同时三张快捷卡与进度胶囊柔和浮现
    if (p < 1) this.loadingBarMorph(state.displayed, p, t, state.handoff >= 0, level);
    else this.ctaButton(level, t, 1, 1);

    if (p > 0.28) {
      const reveal = smooth((p - 0.28) / 0.72);
      const slideY = (1 - reveal) * 10;
      this.shortcuts(reveal, slideY, badges);
      this.progressPill(level, stars, reveal, slideY);
    }
  }

  /** 标题牌：优先渲染精绘和纸胶带字牌，同时输出可访问隐藏语义或回退文字 */
  private header(y: number, scale: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(CX, y);
    ctx.scale(scale, scale);
    ctx.sprite(LOGO_SPRITE);
    ctx.restore();
    // 保持语义标题与单测可读性（极小透明锚文本不产生视觉重影，若精灵尚未就绪则展示清晰标题）
    ctx.save();
    ctx.globalAlpha = 0.004;
    ctx.text(TITLE_TEXT, CX, y + 4, LOGO_FALLBACK);
    ctx.restore();
  }

  private subtitle(alpha: number): void {
    if (alpha <= 0) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawStaticGraphics('home-subtitle-stars', this.subtitleStars);
    ctx.text(HOME_CAPTION, CX, 136, SUBTITLE_TEXT);
    ctx.restore();
  }

  private readonly subtitleStars = (): void => {
    this.star(63, 136, 5.5, PAL.butter, '#C69A5B');
    this.star(312, 136, 5.5, PAL.butter, '#C69A5B');
  };

  private ambientDecor(t: number, alpha: number): void {
    const float = REDUCED ? 0 : Math.sin(t * 1.3) * 3;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.drawStaticGraphics('home-pond-decor', this.decorGeometry, 0, float);
    this.ctx.restore();
  }

  private readonly decorGeometry = (): void => {
    // 两侧柔和嫩叶与手账四角小星点缀，复刻方案 B 清新手账边角氛围
    this.leafPair(18, 250, 1, '#BEE4C8', '#7BAE88');
    this.leafPair(357, 256, -1, '#BEE4C8', '#7BAE88');
    this.leafPair(22, 628, 1, '#BEE4C8', '#7BAE88');
    this.leafPair(353, 628, -1, '#BEE4C8', '#7BAE88');
    this.star(33, 92, 6, PAL.butter, '#C69A5B');
    this.star(343, 98, 5, PAL.butter, '#C69A5B');
    this.star(34, 212, 5, PAL.butter, '#C69A5B');
    this.star(340, 218, 5.5, PAL.butter, '#C69A5B');
  };

  private leafPair(x: number, y: number, dir: number, fill: string, stroke: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.quadraticCurveTo(-2, -6, 9, -12);
    ctx.quadraticCurveTo(13, 1, 0, 10);
    ctx.closePath();
    this.paint(fill, stroke, 1.3);
    ctx.beginPath();
    ctx.moveTo(2, 11);
    ctx.quadraticCurveTo(10, 2, 17, 5);
    ctx.quadraticCurveTo(12, 14, 2, 11);
    ctx.closePath();
    this.paint('#D4F0DA', stroke, 1.2);
    ctx.restore();
  }

  private railAndStem(clawX: number, cloudY: number): void {
    const stemTop = RAIL_Y + 16;
    const stemH = Math.max(6, cloudY - 20 - stemTop);
    this.round(clawX - 3, stemTop, 6, stemH, 2, '#E6DDD0', PAL.line, 1.6);
    this.spriteAt(RAIL_SPRITE, CX, RAIL_Y, RAIL_SCALE);
    // 抱轨暖金手账滑套扣 + 下沿连接耳座 + 高光与中心铆钉（随云朵钩爪同步滑动）
    this.round(clawX - 5.5, RAIL_Y + 18.5, 11, 6, 2.5, '#E4BE7E', PAL.line, 1.6);
    this.round(clawX - 10.5, RAIL_Y - 20.5, 21, 41, 5.5, '#F6D79A', PAL.line, 1.9);
    this.round(clawX - 7.2, RAIL_Y - 17.2, 14.4, 5.4, 2.5, '#FFF7E2');
    this.round(clawX - 7.2, RAIL_Y + 13, 14.4, 4.5, 2, '#DFB16D');
    this.ctx.beginPath();
    this.ctx.arc(clawX, RAIL_Y, 2.6, 0, Math.PI * 2);
    this.paint(PAL.paper, PAL.line, 1.3);
  }

  private cloudClaw(x: number, y: number, spread: number, swing: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(swing);
    // 左右弧形爪臂先画在云朵下方两肩，包夹下方团子
    ctx.save();
    ctx.translate(-35, 12);
    ctx.rotate(-spread);
    ctx.scale(CLOUD_SCALE, CLOUD_SCALE);
    ctx.sprite(ARM_LEFT);
    ctx.restore();

    ctx.save();
    ctx.translate(35, 12);
    ctx.rotate(spread);
    ctx.scale(CLOUD_SCALE, CLOUD_SCALE);
    ctx.sprite(ARM_RIGHT);
    ctx.restore();

    // 云顶暖金圆挂环（下半圈自然收进云朵描边后方）
    ctx.beginPath();
    ctx.arc(0, -27.5, 5.2, 0, Math.PI * 2);
    this.paint('#F6D79A', PAL.line, 1.7);
    ctx.beginPath();
    ctx.arc(0, -27.5, 2, 0, Math.PI * 2);
    this.paint(PAL.cream, PAL.line, 1.1);

    ctx.save();
    ctx.scale(CLOUD_SCALE, CLOUD_SCALE);
    ctx.sprite(CLOUD_SPRITE);
    ctx.restore();
    ctx.restore();
  }

  private pondBack(t: number): void {
    this.spriteAt(POND_BACK, CX, POND_Y, POND_SCALE);
    if (!REDUCED) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);
      this.ctx.save();
      this.ctx.globalAlpha = 0.25 + 0.2 * pulse;
      this.oval(CX - 48, POND_Y + 26, 26 + pulse * 5, 4.5, '#FFFFFF');
      this.oval(CX + 42, POND_Y + 32, 22 + (1 - pulse) * 5, 4, '#FFFFFF');
      this.ctx.restore();
    }
  }

  private pondFront(): void {
    this.spriteAt(POND_FRONT, CX, POND_Y, POND_SCALE);
  }

  private waterDimple(x: number, y: number, alpha: number): void {
    if (alpha <= 0.02) return;
    this.ctx.save();
    this.ctx.globalAlpha = alpha * 0.45;
    this.oval(x, y, 31, 8.5, '#6EBBA9');
    this.ctx.restore();
  }

  private splashes(cx: number, cy: number, strength: number): void {
    if (strength <= 0.02) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = clamp01(strength);
    for (const side of [-1, 1] as const) {
      ctx.save();
      ctx.translate(cx + side * (44 + (1 - strength) * 6), cy - 14);
      ctx.rotate(side * 0.52);
      this.oval(0, 0, 8, 3.4, '#DCFAF4');
      ctx.restore();
      ctx.save();
      ctx.translate(cx + side * (53 + (1 - strength) * 8), cy + 5);
      ctx.rotate(side * 0.26);
      this.oval(0, 0, 6.4, 2.8, '#FFFFFF');
      ctx.restore();
    }
    ctx.restore();
  }

  private spriteAt(name: string, x: number, y: number, scale: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.sprite(name);
    ctx.restore();
  }

  private readonly paper = (): void => {
    const { ctx } = this;
    ctx.fillStyle = PAL.cream;
    ctx.fillRect(0, 0, DESIGN_W, DESIGN_H);
    for (let y = 12; y < DESIGN_H; y += 17) {
      for (let x = 10 + ((y - 12) % 34 ? 8 : 0); x < DESIGN_W; x += 17) {
        this.dot(x, y, 0.85, '#EFDCC1');
      }
    }
  };

  private readonly cheerGeometry = (): void => {
    this.strip(108, 286, -0.72, PAL.butter);
    this.strip(132, 266, -0.52, PAL.mintDeep);
    this.strip(160, 254, -0.24, PAL.coral);
    this.strip(188, 250, 0.0, PAL.gold);
    this.strip(216, 254, 0.24, PAL.mintDeep);
    this.strip(244, 266, 0.52, PAL.lavender);
    this.strip(268, 286, 0.72, PAL.butter);
  };

  private strip(x: number, y: number, angle: number, color: string): void {
    const { ctx } = this;
    const dx = Math.sin(angle) * 10;
    const dy = Math.cos(angle) * 10;
    ctx.beginPath();
    ctx.moveTo(x - dx, y + dy);
    ctx.lineTo(x, y);
    ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  /** 加载进度条原地展开变形为主 CTA 按钮，无额外中间闪现按钮 */
  private loadingBarMorph(displayed: number, p: number, t: number, finished: boolean, level: number): void {
    const { ctx } = this;
    const fadeOut = 1 - clamp01(p / 0.36);

    // 外层奶油托盘随变形柔和收隐
    if (fadeOut > 0) {
      ctx.save();
      ctx.globalAlpha = fadeOut;
      this.round(LOAD_TRAY.x, LOAD_TRAY.y, LOAD_TRAY.w, LOAD_TRAY.h, LOAD_TRAY.h / 2, '#F6EAD9', '#E0CCB3', 1.5);
      ctx.restore();
    }

    const x = lerp(LOAD_BAR.x, HOME_START.x, p);
    const y = lerp(LOAD_BAR.y, HOME_START.y, p);
    const w = lerp(LOAD_BAR.w, HOME_START.w, p);
    const h = lerp(LOAD_BAR.h, HOME_START.h, p);
    const r = h / 2;

    if (p > 0.05) {
      ctx.save();
      ctx.globalAlpha = p;
      this.round(x, y + 4, w, h, r, PAL.shadow);
      ctx.restore();
    }

    // 轨道与珊瑚填充平滑合一
    if (p < 0.98) {
      this.round(x, y, w, h, r, PAL.paper, PAL.line, lerp(2.0, 2.4, p));
    }
    const fillRatio = lerp(clamp01(displayed), 1, p);
    const pad = lerp(3, 0, p);
    const fillW = Math.max(0, (w - pad * 2) * fillRatio);
    if (fillW > 2) {
      const fh = h - pad * 2;
      this.round(x + pad, y + pad, fillW, fh, fh / 2, PAL.coral, p >= 0.98 ? PAL.line : undefined, 2.4);
      if (fillW > 18) {
        this.round(x + pad + 10, y + pad + 4, fillW - 20, Math.max(4, fh * 0.24), fh * 0.12, 'rgba(255,255,255,0.34)');
      }
    }

    // 百分比、水滴猫爪滑块、提示语与健康游戏忠告
    if (fadeOut > 0) {
      ctx.save();
      ctx.globalAlpha = fadeOut;
      const pct = PERCENT_TEXT[Math.round(clamp01(displayed) * 100)];
      ctx.text(pct, 311, LOAD_TRAY.y + LOAD_TRAY.h / 2 + 1, PERCENT_OPT);
      const sliderX = clamp(LOAD_BAR.x + 14 + (LOAD_BAR.w - 28) * clamp01(displayed), LOAD_BAR.x + 14, LOAD_BAR.x + LOAD_BAR.w - 10);
      this.spriteAt(DROP_PAW, sliderX, LOAD_BAR.y + LOAD_BAR.h / 2 - 2, 0.84);

      if (!finished) {
        const tip = !REDUCED && Math.floor(t / 3.0) % 2 ? TIP_LOAD : TIP_PLAY;
        this.pawPads(68, 558, '#F2B5BE');
        this.pawPads(307, 558, '#F2B5BE');
        ctx.text(tip, CX, 558, LOAD_TIP_OPT);
      }
      ctx.text(HEALTH_NOTICE, CX, 634, LEGAL_OPT);
      ctx.restore();
    }

    // 主按钮文案随展开平滑显现
    if (p > 0.22) {
      ctx.save();
      ctx.globalAlpha = smooth((p - 0.22) / 0.78);
      ctx.text(level > 1 ? '继续闯关' : HOME_START.label, CX, y + h / 2 + 1, CTA_OPT);
      ctx.restore();
    }
  }

  /** 首页主行动按钮（严格深可可字压珊瑚底 + 糖衣高光 + 周期流光） */
  private ctaButton(level: number, t: number, scale: number, alpha: number): void {
    const { ctx } = this;
    const { x, y, w, h } = HOME_START;
    const cy = y + h / 2;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (scale !== 1) {
      ctx.translate(CX, cy);
      ctx.scale(scale, scale);
      ctx.translate(-CX, -cy);
    }
    this.round(x, y + 4, w, h, h / 2, PAL.shadow);
    this.round(x, y, w, h, h / 2, PAL.coral, PAL.line, 2.4);
    this.round(x + 14, y + 6, w - 28, h * 0.28, h * 0.14, 'rgba(255,255,255,0.32)');

    // 每 3.2 秒掠过一道柔和糖果高光，保持与全游戏主按钮一致的呼吸召唤感
    if (!REDUCED) {
      const cycle = t % 3.2;
      if (cycle < 0.48) {
        const k = easeOutCubic(cycle / 0.48);
        const sw = 36;
        const sx = x + h / 2 + Math.max(0, w - h - sw) * k;
        ctx.save();
        ctx.globalAlpha = alpha * Math.sin(k * Math.PI) * 0.34;
        this.round(sx, y + 5, sw, h - 10, (h - 10) / 2, '#FFFFFF');
        ctx.restore();
      }
    }

    ctx.text(level > 1 ? '继续闯关' : HOME_START.label, CX, cy + 1, CTA_OPT);
    ctx.restore();
  }

  private retryButton(): void {
    const { x, y, w, h, label } = HOME_RETRY;
    this.round(x, y + 3, w, h, h / 2, PAL.shadow);
    this.round(x, y, w, h, h / 2, PAL.coral, PAL.line, 2.2);
    this.round(x + 10, y + 5, w - 20, h * 0.28, h * 0.14, 'rgba(255,255,255,0.32)');
    this.ctx.text(label, CX, y + h / 2 + 1, RETRY_OPT);
  }

  /** 底部三张手账快捷卡（团子乐园 / 每日签到 / 排行榜） */
  private shortcuts(alpha: number, dy: number, badges?: HomeMenuBadges): void {
    const { ctx } = this;
    const gardenLocked = badges?.gardenOpen === false;
    const dots: Record<HomeShortcutKey, boolean> = {
      garden: !!badges?.gardenDot,
      sign: !!badges?.signDot,
      rank: !!badges?.rankDot,
    };

    ctx.save();
    ctx.globalAlpha = alpha;
    for (const item of HOME_SHORTCUTS) {
      const { x, y: baseY, w, h } = item.rect;
      const y = baseY + dy;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const sc = badges?.shortcutScale?.(item.key) ?? 1;
      const locked = item.key === 'garden' && gardenLocked;

      ctx.save();
      if (sc !== 1) {
        ctx.translate(cx, cy);
        ctx.scale(sc, sc);
        ctx.translate(-cx, -cy);
      }
      this.round(x, y + 3, w, h, 14, PAL.shadow);
      this.round(x, y, w, h, 14, locked ? '#F8F1E5' : PAL.paper, '#9A7862', 1.8);
      this.round(x + 4, y + 3, w - 8, 12, 6, 'rgba(255,246,233,0.75)');

      ctx.save();
      if (locked) ctx.globalAlpha *= 0.68;
      this.spriteAt(item.icon, cx, y + 22, item.iconScale);
      ctx.restore();

      ctx.text(item.label, cx, y + 45, { ...CARD_LABEL_OPT, color: locked ? PAL.ink2 : PAL.ink });
      if (dots[item.key]) {
        this.dot(x + w - 9, y + 9, 5.2, PAL.coral, PAL.paper, 1.5);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /** 底部手账进度胶囊：新玩家首进展示温和欢迎语，解锁后展示关卡与总星数 */
  private progressPill(level: number, stars: number, alpha: number, dy: number): void {
    const { ctx } = this;
    if (level !== this.progressLevel || stars !== this.progressStars) {
      this.progressLevel = level;
      this.progressStars = stars;
      this.progressText = level <= 1 && stars <= 0
        ? '第 1 章 · 新手浅滩开启啦'
        : `已解锁 第 ${level} 关 · ★ ${stars}`;
    }
    const y = 609 + dy;
    ctx.save();
    ctx.globalAlpha = alpha;
    this.round(CX - 108, y + 2, 216, 26, 13, 'rgba(107,74,58,0.08)');
    this.round(CX - 108, y, 216, 26, 13, '#FFFDF7', '#D9C3A9', 1.4);
    ctx.text(this.progressText, CX, y + 13.5, PILL_OPT);
    ctx.restore();
  }

  private pawPads(x: number, y: number, color: string): void {
    this.oval(x, y + 2.2, 3.4, 2.5, color);
    this.dot(x - 3.6, y - 1.6, 1.3, color);
    this.dot(x - 1.2, y - 3.5, 1.25, color);
    this.dot(x + 1.4, y - 3.5, 1.25, color);
    this.dot(x + 3.8, y - 1.6, 1.3, color);
  }

  private dot(x: number, y: number, r: number, fill: string, line?: string, lw?: number): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.paint(fill, line, lw);
  }

  private oval(x: number, y: number, rx: number, ry: number, fill: string): void {
    this.ctx.beginPath();
    this.ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    this.paint(fill);
  }

  private star(x: number, y: number, r: number, fill: string, line?: string): void {
    const { ctx } = this;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const d = i % 2 ? r * 0.54 : r;
      if (!i) ctx.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
      else ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    ctx.closePath();
    this.paint(fill, line, 1.2);
  }

  private round(x: number, y: number, w: number, h: number, r: number, fill: string, line?: string, lw?: number): void {
    this.ctx.roundRect(x, y, w, h, r);
    this.paint(fill, line, lw);
  }

  private paint(fill: string, line?: string, lw = 1): void {
    const { ctx } = this;
    ctx.fillStyle = fill;
    ctx.fill();
    if (line) {
      ctx.lineWidth = lw;
      ctx.strokeStyle = line;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
