/**
 * 首页与启动加载：共用浅滩舞台，真进度和存档状态由调用方提供。
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { clamp01, easeOutBack, easeOutCubic, REDUCED } from './ease';
import { DESIGN_H, DESIGN_W, PAL } from './theme';
import { PAGE_BLEED, uiShell } from './ui-shell';

const CX = DESIGN_W / 2;
const TITLE_TEXT = '团子抓抓乐';
const HOME_CAPTION = '放钩抓团子 · 凑齐三只就消除';
const TIP_PLAY = '小提示：凑齐三只就能消除';
const LOAD_FAILED = '游戏素材加载失败，请检查网络后重试';

const LOGO_FALLBACK: TextOpts = { size: 36, weight: 900, color: PAL.butter, outline: PAL.line };
const SUBTITLE_TEXT: TextOpts = { size: 13.3, weight: 800, color: PAL.ink };
const PERCENT_OPT: TextOpts = { size: 13, weight: 800, color: PAL.ink };
const LOAD_TIP_OPT: TextOpts = { size: 13, weight: 800, color: PAL.ink };
const FAIL_OPT: TextOpts = LOAD_TIP_OPT;
/** 主按钮严格遵循 DESIGN.md：深可可字 btnInk (#4A2E24) 压珊瑚底，禁止白字压珊瑚 */
const CTA_OPT: TextOpts = { size: 24, weight: 800, color: PAL.btnInk };
const CARD_LABEL_OPT: TextOpts = { size: 14, weight: 800, color: PAL.ink };
const PILL_OPT: TextOpts = { size: 11, weight: 800, color: PAL.ink };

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
const CAT_LIFT = 'ui/home-cat-lift';

const RAIL_Y = 193;
const POND_Y = 355;
const POND_SCALE = 1.24;
const RAIL_SCALE = 1.46;
const CLOUD_SCALE = 0.86;
const PERCENT_TEXT = Array.from({ length: 101 }, (_, i) => `${i}%`);

/** 加载页外层奶油托盘与内层进度槽（与 first-screen.js 着色器坐标严格对齐） */
const LOAD_TRAY = { x: 45, y: 477, w: 285, h: 41 };
const LOAD_BAR = { x: 51, y: 483, w: 237, h: 28 };

export const HOME_RELEASE_TIME = 0.2;
export const HOME_HANDOFF_TIME = 0.48;
export const HOME_START_TIME = 0.36;
export const HOME_START = { x: 45, y: 468, w: 285, h: 59, label: '开始游戏' };
export const HOME_RETRY = { x: 57, y: 535, w: 261, h: 54, label: '重新加载' };
export const HOME_MUTE = { x: 327, y: 23, w: 30, h: 30 };
export const homeMuteTop = (capsuleBottom: number | null): number =>
  capsuleBottom === null ? HOME_MUTE.y : Math.max(124, capsuleBottom + 8);

export function drawHomeMute(ctx: Ctx2D, x: number, y: number, muted: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.roundRect(-15, -13, 30, 30, 15);
  ctx.fillStyle = '#C99773'; ctx.fill();
  ctx.roundRect(-15, -15, 30, 30, 15);
  ctx.fillStyle = '#FAE7CC'; ctx.fill();
  ctx.strokeStyle = PAL.line; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.roundRect(-12, -12, 24, 24, 12);
  ctx.strokeStyle = '#F3DFC3'; ctx.lineWidth = .8; ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-7, -3); ctx.lineTo(-3, -3); ctx.lineTo(1, -7);
  ctx.lineTo(1, 7); ctx.lineTo(-3, 3); ctx.lineTo(-7, 3); ctx.closePath();
  ctx.fillStyle = PAL.honey; ctx.fill();
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1.45; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(3.5, 0, 5.5, 6, 0, -.925, .925); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(6.5, 0, 7.5, 9, 0, -.855, .855); ctx.stroke();
  if (muted) {
    ctx.beginPath(); ctx.moveTo(-9, 7); ctx.lineTo(8, -7);
    ctx.strokeStyle = '#765443'; ctx.lineWidth = 1.9; ctx.stroke();
  }
  ctx.restore();
}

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
  { key: 'garden', label: '团子乐园', icon: 'ui/home-icon-garden', iconScale: 0.70, rect: { x: 28, y: 548, w: 101, h: 74 } },
  { key: 'sign',   label: '每日签到', icon: 'ui/home-icon-sign',   iconScale: 0.70, rect: { x: 137, y: 548, w: 101, h: 74 } },
  { key: 'rank',   label: '排行榜',   icon: 'ui/home-icon-rank',   iconScale: 0.70, rect: { x: 246, y: 548, w: 101, h: 74 } },
];

/** 首页动态角标与按压回弹状态 */
export interface HomeMenuBadges {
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
  private progressText = '';
  private paperHeight = DESIGN_H;

  constructor(private readonly ctx: Ctx2D) {}

  setScreenBounds({ screenTop, screenBottom }: { screenTop: number; screenBottom: number }): void {
    this.paperHeight = Math.max(DESIGN_H, screenBottom - screenTop);
  }

  /** 绘制游戏首页（浅滩池塘待机 + 点击开局提猫演出 + 底部主按钮与三张手账快捷卡） */
  drawMenu(t: number, level: number, stars: number, start: number, badges?: HomeMenuBadges): void {
    const bob = REDUCED ? 0 : Math.sin(t * 1.85);
    const push = start < 0 ? 0 : clamp01(start / HOME_START_TIME);
    const grabCurve = push === 0 ? 0 : Math.sin(push * Math.PI);
    const liftUp = push <= 0.45 ? 0 : easeOutCubic((push - 0.45) / 0.55);

    const stage = ctxHomeStage(this.ctx, this.paperHeight, this.paper);
    if (!stage) this.backdrop(1);
    else this.ctx.text(HOME_CAPTION, CX, 140, SUBTITLE_TEXT);

    // 木轨与微笑云朵钩爪：点击开始时云朵钩爪下探合拢，将池心橘猫轻轻提离水面
    const swayX = REDUCED || push > 0 ? 0 : Math.sin(t * 1.15) * 9;
    const cloudY = 245 + bob * 1.8 + grabCurve * 26 - liftUp * 14;
    const spread = lerp(0.31 + bob * 0.025, 0.28, smooth(clamp01(push / 0.48)));

    // 木盆薄荷浅滩后层 + 动态水面微涟漪
    this.pondBack(t, stage);

    // 左右泡水欢呼团子（错峰呼吸与眨眼）
    const rabbitBlink = !REDUCED && (t + 0.9) % 4.1 < 0.12;
    const bearBlink = !REDUCED && (t + 2.5) % 4.3 < 0.12;
    this.spriteAt(rabbitBlink ? RABBIT_BLINK : RABBIT_WADE, 98, 349 + bob * 1.8, 1);
    this.spriteAt(bearBlink ? BEAR_BLINK : BEAR_WADE, 278, 356 - bob * 1.8, 1.10);

    // 池心清澈圆眼橘猫：平时泡在浅水里眨眼呼吸，点击开始后切换为带小爪提姿并溅起水滴
    if (push > 0) {
      const catY = 307 + grabCurve * 18 - liftUp * 12;
      this.waterDimple(CX, 358, 0.85 * (1 - liftUp * 0.25));
      this.splashes(CX, catY + 10, liftUp);
      this.spriteAt(CAT_LIFT, CX, catY, 0.78);
    } else {
      this.spriteAt(CAT_LIFT, CX, 307 - bob * 1.6, 0.78);
    }

    // 云朵钩爪双臂置顶于橘猫前方两侧，从左右自然包夹，杜绝穿到猫头背后
    this.pondFront();
    this.pondSparkles();
    this.railAndStem(CX + swayX, cloudY);
    this.cloudClaw(CX + swayX, cloudY, spread, REDUCED ? 0 : Math.sin(t * 1.15) * 0.03 * (1 - clamp01(push * 3)));

    this.ctaButton(level, badges?.startScale ?? 1, 1);
    this.shortcuts(1, 0, badges);
    this.progressPill(level, stars, 1, 0);
  }

  /** 绘制启动加载与 100% 原地展开到首页的无跳变交接帧 */
  drawLoading(state: HomeLoadingState, level: number, stars: number, badges?: HomeMenuBadges, muteTop = HOME_MUTE.y): void {
    const completion = Math.max(0, state.handoff);
    const p = smooth(clamp01((completion - 0.18) / 0.82));
    const cheer = state.handoff < 0 || state.failed || REDUCED ? 0 : Math.sin(Math.PI * clamp01(completion / 0.58));
    const release = state.failed ? 0 : smooth(Math.max(0, state.release));
    const t = REDUCED || state.failed ? 0 : state.age;

    // 1) 手账奶油点阵底纸（与 bg/paper 及微信首屏图色调一致）
    this.backdrop(p);
    this.ctx.drawStaticGraphics('loading-home-mute', this.loadingMute, 0, muteTop - HOME_MUTE.y);

    // 3) 木轨与微笑云朵钩爪：加载时轻提橘猫上下呼吸，释放后张开双臂回到待机高度
    const bobCycle = Math.sin(t * 2.3);
    const loadCloudY = 245 + bobCycle * 3.5 * (1 - release);
    const cloudY = lerp(loadCloudY, 245, p);
    const swing = Math.sin(t * 1.8) * 0.03 * (1 - release) * (1 - p);
    const spread = .31 + cheer * .08;

    // 4) 木盆薄荷浅滩后层 + 小兔小熊欢呼跳跃
    this.pondBack(t);
    this.spriteAt(RABBIT_WADE, 98, 349 - cheer * 9, 1 + cheer * 0.04);
    this.spriteAt(BEAR_WADE, 278, 356 - cheer * 8, 1.10 + cheer * 0.04);

    // 5) 橘猫从钩爪怀里欢快落入池心（easeOutBack 弹性入水 + 庆祝星花水珠）
    const dropK = state.handoff < 0 ? release * 0.22 : clamp01(0.22 + easeOutBack(clamp01(completion / 0.68)) * 0.78);
    if (state.failed) {
      this.spriteAt(this.ctx.hasSprite(CAT_LIFT) ? CAT_LIFT : CAT_WADE, CX, 307, .78);
    } else if (dropK < 0.82) {
      const liftBob = bobCycle * 3.5 * (1 - release);
      const catY = lerp(307 + liftBob, 340, dropK);
      if (release > 0) this.splashes(CX, 312 + liftBob * 0.5, 1 - dropK * 0.85);
      this.spriteAt(CAT_LIFT, CX, catY, lerp(0.78, 0.76, dropK));
    } else if (p < .96) {
      const settleBounce = cheer * 6;
      this.spriteAt(CAT_WADE, CX, 340 - settleBounce, 0.76 + cheer * 0.03);
    } else this.spriteAt(CAT_LIFT, CX, 307, .78);

    // 6) 前层云朵钩爪 + 池塘睡莲贝壳前框 + 100% 欢呼星芒
    this.pondFront();
    this.pondSparkles();
    this.railAndStem(CX, cloudY);
    this.cloudClaw(CX, cloudY, spread, swing);
    if (cheer > 0.02) {
      const s = 1 + cheer * 0.18;
      this.ctx.drawStaticGraphics('loading-cheer', this.cheerGeometry, 0, -cheer * 12, s, s);
    }

    // 7) 异常态：展示错误说明与可点击「重新加载」按钮
    if (state.failed) {
      this.ctx.text(LOAD_FAILED, CX, 490, FAIL_OPT);
      this.retryButton();
      return;
    }

    // 8) 进度条原地平滑变形为首页主按钮，同时三张快捷卡与进度胶囊柔和浮现
    if (p < 1) this.loadingBarMorph(state.displayed, p, state.handoff >= 0, level);
    else this.ctaButton(level, 1, 1);

    if (p > 0.28) {
      const reveal = smooth((p - 0.28) / 0.72);
      const slideY = (1 - reveal) * 10;
      this.shortcuts(reveal, slideY, badges);
      this.progressPill(level, stars, reveal, slideY);
    }
  }

  private backdrop(menuBlend: number): void {
    const { ctx } = this;
    if (!ctx.hasSprite('ui/home-paper')) {
      ctx.drawStaticGraphics('loading-paper', this.paper, 0, 0, 1, this.paperHeight / DESIGN_H);
    } else if (this.paperHeight === DESIGN_H) {
      ctx.spriteAt('ui/home-paper');
    } else {
      ctx.save();
      ctx.translate(CX, DESIGN_H / 2);
      ctx.spriteSized('ui/home-paper', DESIGN_W, this.paperHeight);
      ctx.restore();
    }
    const logoX = 182 - 16 * menuBlend, logoY = 72 + 12 * menuBlend;
    this.spriteAt(LOGO_SPRITE, logoX, logoY, 1.35 - .23 * menuBlend);
    if (!ctx.hasSprite(LOGO_SPRITE)) ctx.text(TITLE_TEXT, logoX, logoY, LOGO_FALLBACK);
    ctx.text(HOME_CAPTION, CX, 140, SUBTITLE_TEXT);
  }

  private readonly loadingMute = (): void => drawHomeMute(this.ctx, 342, 38, false);

  private pondSparkles(): void {
    this.sparkle(142, 334, 5);
    this.sparkle(231, 330, 6);
    this.sparkle(127, 302, 4);
    this.sparkle(246, 304, 5, true);
    this.sparkle(61, 403, 4);
    this.sparkle(315, 408, 4);
  }

  private sparkle(x: number, y: number, r: number, coral = false): void {
    this.spriteAt(coral ? 'fx/sparkle-coral' : 'fx/sparkle-gold', x, y, r / 8.66);
  }

  private railAndStem(clawX: number, cloudY: number): void {
    const stemTop = RAIL_Y;
    const stemH = Math.max(6, cloudY - 27 - stemTop);
    this.round(clawX - 3, stemTop, 6, stemH, 2, '#E6DDD0', PAL.line, 1.6);
    this.spriteAt(RAIL_SPRITE, CX, RAIL_Y, RAIL_SCALE);
    // 抱轨暖金手账滑套扣 + 下沿连接耳座 + 高光与中心铆钉（随云朵钩爪同步滑动）
    this.round(clawX - 5.5, RAIL_Y + 14, 11, 6, 2.5, '#E4BE7E', PAL.line, 1.6);
    this.round(clawX - 10.5, RAIL_Y - 17, 21, 38, 5.5, '#F6D79A', PAL.line, 1.9);
    this.round(clawX - 7.5, RAIL_Y - 14, 15, 5, 2.5, '#FFF7E2');
    this.round(clawX - 7.5, RAIL_Y + 12, 15, 4, 2.5, '#DFB16D');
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

  private pondBack(t: number, baked = false): void {
    if (!baked) this.spriteAt(POND_BACK, CX, POND_Y, POND_SCALE);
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

  private loadingBarMorph(displayed: number, p: number, finished: boolean, level: number): void {
    const { ctx } = this;
    const { x, y, w, h } = LOAD_BAR;
    ctx.save();
    ctx.globalAlpha = 1 - p;
    uiShell(ctx, 'load', LOAD_TRAY, 18, '#FFF3D9', 4);
    const width = w * displayed;
    if (width > 0) {
      if (ctx.hasSprite('ui/load-fill')) {
        ctx.save();
        ctx.translate(x + width / 2, y + h / 2);
        ctx.scale(displayed, 1);
        ctx.sprite('ui/load-fill', { scale: 1.5 });
        ctx.restore();
      } else {
        this.round(x, y, width, h, Math.min(14, width / 2), PAL.mintDeep);
        this.round(x, y + 2, width, 7, Math.min(3.5, width / 2), '#D6F3E8');
      }
    }
    this.spriteAt(DROP_PAW, 68 + 219 * displayed, 497, .54);
    ctx.text(PERCENT_TEXT[Math.round(displayed * 100)], 307, 497, PERCENT_OPT);
    if (!finished) ctx.text(TIP_PLAY, CX, 574, LOAD_TIP_OPT);
    ctx.restore();
    if (p > .22) this.ctaButton(level, 1, smooth((p - .22) / .78));
  }

  private ctaButton(level: number, scale: number, alpha: number): void {
    const { ctx } = this;
    const cy = HOME_START.y + HOME_START.h / 2;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (scale !== 1) {
      ctx.translate(CX, cy);
      ctx.scale(scale, scale);
      ctx.translate(-CX, -cy);
    }
    uiShell(ctx, 'start', HOME_START, HOME_START.h * .4, PAL.coral, 5);
    this.sparkle(74, 498, 8);
    this.sparkle(301, 498, 8);
    ctx.text(level > 1 ? '继续闯关' : HOME_START.label, CX, cy, CTA_OPT);
    ctx.restore();
  }

  private retryButton(): void {
    uiShell(this.ctx, 'retry', HOME_RETRY, HOME_RETRY.h * .4, PAL.berry, 5);
    this.ctx.text(HOME_RETRY.label, CX, HOME_RETRY.y + HOME_RETRY.h / 2, CTA_OPT);
  }

  private shortcuts(alpha: number, dy: number, badges?: HomeMenuBadges): void {
    const { ctx } = this;
    const dots = { garden: badges?.gardenDot, sign: badges?.signDot, rank: badges?.rankDot };
    ctx.save();
    ctx.globalAlpha = alpha;
    for (const item of HOME_SHORTCUTS) {
      const { x, y: baseY, w, h } = item.rect;
      const y = baseY + dy;
      const cx = x + w / 2, cy = y + h / 2;
      const sc = badges?.shortcutScale?.(item.key) ?? 1;
      ctx.save();
      if (sc !== 1) {
        ctx.translate(cx, cy);
        ctx.scale(sc, sc);
        ctx.translate(-cx, -cy);
      }
      const shell = `home-shortcut-${item.key}`;
      const baked = ctx.hasSprite(`ui/shell-${shell}`);
      uiShell(ctx, baked ? shell : item.key, { x, y, w, h }, 15);
      if (!baked) this.spriteAt(item.icon, cx, y + 26, item.iconScale);
      ctx.text(item.label, cx, y + 58, CARD_LABEL_OPT);
      if (dots[item.key]) this.dot(x + 83, y + 9, 4.8, PAL.coral, PAL.line);
      ctx.restore();
    }
    ctx.restore();
  }

  private progressPill(level: number, stars: number, alpha: number, dy: number): void {
    const { ctx } = this;
    if (level !== this.progressLevel) {
      this.progressLevel = level;
      this.progressText = `已解锁 第 ${level} 关`;
    }
    const y = 633 + dy;
    ctx.save();
    ctx.globalAlpha = alpha;
    this.round(96, y, 183, 22, 11, '#FFF4DF', '#B88B69', 1);
    this.star(225, y + 11, 5, PAL.gold, '#9A6940');
    ctx.text(this.progressText, 174, y + 11, PILL_OPT);
    ctx.text(String(stars), 241, y + 11, PILL_OPT);
    ctx.restore();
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

function ctxHomeStage(ctx: Ctx2D, paperHeight: number, paper: () => void): boolean {
  const name = 'ui/shell-home-stage';
  if (!ctx.hasSprite(name)) return false;
  if (paperHeight > DESIGN_H + 2 * PAGE_BLEED)
    ctx.drawStaticGraphics('loading-paper', paper, 0, 0, 1, paperHeight / DESIGN_H);
  ctx.save();
  ctx.translate(CX, DESIGN_H / 2);
  ctx.sprite(name);
  ctx.restore();
  return true;
}
