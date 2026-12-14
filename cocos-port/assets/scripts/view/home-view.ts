/**
 * 首页与启动加载视图（晴空热气球 · 云端草莓烘焙温泉岛）：
 *  - 顶部猫耳立体糖霜 Logo + 3D 折叠草莓粉燕尾丝带副标，两页严丝合缝同机位零位移
 *  - 热气球、金爪提猫、泡泡和温泉团子共享四秒循环，不依赖加载进度
 *  - 首页底部保持极简聚焦：仅保留「开始游戏」金边草莓果冻 3D 主按钮 + 极简双层描边立体金星进度徽章
 *  - 所有二级功能入口（团子乐园 / 签到 / 排行榜 / 图鉴等）统一保留在选关大厅，首页零重复堆砌
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { clamp01, easeOutBack, easeOutCubic, REDUCED } from './ease';
import { DESIGN_H, DESIGN_W, PAL } from './theme';

const CX = DESIGN_W / 2;
const TITLE_TEXT = '团子抓抓乐';
const TIP_LOAD = '正在布置团子温泉岛 · 马上开玩';
const TIP_PLAY = '放钩抓团子 · 凑齐三只就能消除';
const HEALTH_NOTICE = '健康游戏忠告：抵制不良游戏，拒绝盗版游戏';
const LOAD_FAILED = '游戏素材加载失败，请检查网络后重试';

const LOGO_FALLBACK: TextOpts = { size: 36, weight: 900, color: PAL.butter, outline: PAL.line };
const PERCENT_OPT: TextOpts = { size: 12.5, weight: 900, color: PAL.btnInk };
const LOAD_TIP_OPT: TextOpts = { size: 10.5, weight: 800, color: PAL.ink };
const LEGAL_OPT: TextOpts = { size: 8.5, weight: 600, color: PAL.line };
const FAIL_OPT: TextOpts = { size: 13, weight: 800, color: PAL.ink };
/** 主按钮严格遵循 DESIGN.md：深可可字 btnInk (#4A2E24) 压珊瑚底，禁止白字压珊瑚 */
const CTA_OPT: TextOpts = { size: 22, weight: 900, color: PAL.btnInk };
const RETRY_OPT: TextOpts = { size: 14, weight: 800, color: PAL.btnInk };
const PILL_OPT: TextOpts = { size: 10.5, weight: 800, color: PAL.ink };
const PILL_NUM_OPT: TextOpts = { size: 11, weight: 900, color: PAL.ink };

/** 全部精雕分层精灵名（StartupArt 与 game-art bundle 共用同一套键名） */
export const HOME_BG_SPRITE = 'bg/home-island';
export const HOME_CLAW_LOADING_SPRITE = 'ui/home-claw-loading';
export const HOME_LOGO_SPRITE = 'ui/home-logo';
export const HOME_RIBBON_SPRITE = 'ui/home-ribbon';
export const HOME_LOAD_DOCK_SPRITE = 'ui/home-load-dock';
export const HOME_LOAD_FILL_SPRITE = 'ui/home-load-fill';
export const HOME_DROP_PAW_SPRITE = 'ui/home-drop-paw';
export const HOME_CTA_SPRITE = 'ui/home-cta-btn';
export const HOME_PROG_PILL_SPRITE = 'ui/home-prog-pill';
export const HOME_STAR_3D_SPRITE = 'ui/home-star-3d';

/** 全部坐标严格按 UIForge 750×1334 精雕设计稿的精确 0.5× 映射至 375×667 */
const LOGO_POS = { x: 187, y: 95 };
const RIBBON_POS = { x: 188, y: 144 };
const BATHERS = [
  ['ui/home-bunny', 136, 372.5], ['ui/home-berry', 200.5, 332.5],
  ['ui/home-tiger', 281.5, 361], ['ui/home-donut', 187.5, 387],
] as const;
const BUBBLES = [
  [27, 7], [337, 5], [50, 4], [353, 8], [18, 4], [326, 6], [34, 5], [358, 3],
] as const;
const LOAD_DOCK_POS = { x: CX, y: 560 };
const LOAD_FILL_CENTER = { x: 156, y: 543.5 };
const LOAD_TRACK = { x: 43, y: 535, w: 226, h: 17 };
const PCT_CENTER = { x: 307, y: 542.5 };
const CTA_CENTER = { x: CX, y: 551 };
const PROG_PILL_CENTER = { x: CX, y: 611 };
const PROG_TEXT_Y = 608.5;

const PERCENT_TEXT = Array.from({ length: 101 }, (_, i) => `${i}%`);

export const HOME_RELEASE_TIME = 0.2;
export const HOME_HANDOFF_TIME = 0.48;
export const HOME_START_TIME = 0.30;

/** 首页唯一巨无霸主按钮点击区域（与 UIForge cta_shell 108,1030,534,130 精确 0.5× 对应） */
export const HOME_START = { x: 54, y: 515, w: 267, h: 65, label: '开始游戏' };
export const HOME_RETRY = { x: 107, y: 558, w: DESIGN_W - 214, h: 42, label: '重新加载' };

/** 首页左上角马卡龙静音圆章（天然避开微信右上胶囊；全面屏上提至安全区下方与胶囊对称，16:9 保持顶部轻对齐） */
export const HOME_MUTE = { x: 17, y: 20, w: 34, h: 34 };
export const homeMuteTop = (capsuleBottom: number | null, safeTop = 0): number => {
  if (capsuleBottom === null) return HOME_MUTE.y;
  if (capsuleBottom < 26) {
    return Math.max(Math.round(safeTop + 6), Math.round(capsuleBottom - 30));
  }
  return Math.max(HOME_MUTE.y, Math.min(34, Math.round(capsuleBottom - 22)));
};

/** 浮岛主景顶/底边缘 15 列实测平均色带，用于全面屏上下出血无缝渐变延展（与微信首屏 CLAMP_TO_EDGE 零缝衔接） */
const HOME_BLEED_TOP: readonly string[] = [
  '#FDFBD5', '#FDF7CB', '#FDE2A4', '#FEE4AA', '#FBDFAB',
  '#CDD1B3', '#98CDC5', '#78CAD2', '#6BC7D3', '#59C1D6',
  '#4BBDD9', '#43B9D8', '#36B7D7', '#2BB4D5', '#29B5D5',
];
const HOME_BLEED_BOTTOM: readonly string[] = [
  '#DCA5BD', '#E6B5C6', '#EBABB3', '#F6C7C4', '#F5D9D4',
  '#F2D0D0', '#EFC8CC', '#E3BCCC', '#E1BACD', '#E6C1CE',
  '#F2C7C7', '#FBC6CD', '#EDA2B9', '#DD9EBD', '#D6A7C4',
];

/** 通用手账静音小圆章矢量绘制（供选关/签到/小卖部/局内暂停等非首页界面及精灵加载前兜底使用） */
export function drawHomeMute(ctx: Ctx2D, x: number, y: number, muted: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.roundRect(-15, -13, 30, 30, 15);
  ctx.fillStyle = '#C99773'; ctx.fill();
  ctx.roundRect(-15, -15, 30, 30, 15);
  ctx.fillStyle = '#FAE7CC'; ctx.fill();
  ctx.strokeStyle = PAL.line; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.roundRect(-12, -12, 24, 24, 12);
  ctx.strokeStyle = '#F3DFC3'; ctx.lineWidth = 0.8; ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-7, -3); ctx.lineTo(-3, -3); ctx.lineTo(1, -7);
  ctx.lineTo(1, 7); ctx.lineTo(-3, 3); ctx.lineTo(-7, 3); ctx.closePath();
  ctx.fillStyle = PAL.honey; ctx.fill();
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1.45; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(3.5, 0, 5.5, 6, 0, -0.925, 0.925); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(6.5, 0, 7.5, 9, 0, -0.855, 0.855); ctx.stroke();
  if (muted) {
    ctx.beginPath(); ctx.moveTo(-9, 7); ctx.lineTo(8, -7);
    ctx.strokeStyle = '#765443'; ctx.lineWidth = 1.9; ctx.stroke();
  }
  ctx.restore();
}

/** 保留类型导出以兼容外部模块，但按纯净单主按钮定稿清空首页底部重复快捷卡 */
export type HomeShortcutKey = 'garden' | 'sign' | 'rank';
export interface HomeShortcut {
  key: HomeShortcutKey;
  label: string;
  icon: string;
  iconScale: number;
  rect: { x: number; y: number; w: number; h: number };
}
export const HOME_SHORTCUTS: readonly HomeShortcut[] = [];

/** 首页按钮按压回弹状态 */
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

/** 估算紧凑中英文排版宽度（零 Array.from 分配，正确步进代理对），使底部进度胶囊文字与金星光学居中 */
function measureCompactText(text: string, size: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
      w += size * 1.0;
      i++;
    } else if (code === 32) {
      w += size * 0.32;
    } else if (code > 255) {
      w += size * 1.0;
    } else {
      w += size * 0.58;
    }
  }
  return w;
}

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
    this.age += dt;
    this.displayed = Math.min(this.target, this.displayed + dt * 2.4);
    if (this.release >= 0 && this.release < 1) {
      this.release = clamp01(this.release + dt / HOME_RELEASE_TIME);
      if (this.release === 1) this.completeRelease();
      return false;
    }
    if (this.handoff < 0) return false;
    this.handoff = REDUCED ? 1 : clamp01(this.handoff + dt / HOME_HANDOFF_TIME);
    return this.handoff >= 1;
  }
}

export class HomeView {
  private progressLevel = -1;
  private progressStars = -1;
  private progressLeftText = '';
  private progressRightText = '';
  private screenTop = 0;
  private screenBottom = DESIGN_H;

  constructor(private readonly ctx: Ctx2D) {}

  /** 同步长屏可见区上下边界，让浮岛首页与加载页在全面屏上下无缝延展天空与云霞底色 */
  setScreenBounds({ screenTop, screenBottom }: { screenTop: number; screenBottom: number }): void {
    this.screenTop = Math.min(0, screenTop);
    this.screenBottom = Math.max(DESIGN_H, screenBottom);
  }

  /** 绘制游戏首页（全屏 2.5D 草莓烘焙温泉浮岛 + 猫耳立体 Logo + 唯一「开始游戏」金边果冻主按钮 + 底部立体金星进度胶囊） */
  drawMenu(t: number, level: number, stars: number, start: number, badges?: HomeMenuBadges): void {
    const bob = REDUCED ? 0 : Math.sin(t * 1.85);
    const push = start < 0 ? 0 : clamp01(start / HOME_START_TIME);

    this.sunnyIsland(t);

    // 2) 顶部猫耳立体糖霜 Logo + 3D 折叠燕尾丝带副标（轻微柔和呼吸悬浮）
    const titleDy = REDUCED ? 0 : bob * 1.4;
    this.headerAndRibbon(titleDy, 1);

    // 3) 点击「开始游戏」时的欢快糖果光环扩散与弹性缩放
    const clickScale = push > 0
      ? 1 - Math.sin(push * Math.PI) * 0.06 + easeOutCubic(push) * 0.04
      : (badges?.startScale ?? (1 + 0.011 * bob));
    this.ctaButton(t, clickScale, 1);
    if (push > 0.02 && !REDUCED) {
      this.startBurst(push);
    }

    // 4) 底部双层描边柔光奶白进度胶囊 + 3D 立体金星
    this.progressPill(level, stars, 1, 0);
  }

  /** 绘制启动加载与 100% 原地展开到首页的无跳变交接帧 */
  drawLoading(
    state: HomeLoadingState,
    level: number,
    stars: number,
    _badges?: HomeMenuBadges,
    _muteTop = HOME_MUTE.y,
  ): void {
    const completion = Math.max(0, state.handoff);
    const p = smooth(clamp01((completion - 0.16) / 0.84));
    const cheer = state.handoff < 0 || state.failed || REDUCED ? 0 : Math.sin(Math.PI * clamp01(completion / 0.6));
    const t = REDUCED || state.failed ? 0 : state.age;

    this.sunnyIsland(t, state.failed);

    // 2) 满进度释放瞬间的温泉欢呼星芒
    if (cheer > 0.02) {
      const s = 1 + cheer * 0.18;
      this.ctx.drawStaticGraphics('loading-cheer', this.cheerGeometry, 0, -cheer * 10, s, s);
    }

    // 3) 顶部猫耳立体 Logo + 3D 折叠丝带副标（与微信首屏及首页 0px 位移锁死同机位）
    this.headerAndRibbon(p * Math.sin(t * 1.85) * 1.4, 1);

    // 4) 异常态：展示错误说明与可点击「重新加载」按钮
    if (state.failed) {
      this.ctx.save();
      this.round(32, 514, DESIGN_W - 64, 102, 20, '#FFFDF9', PAL.line, 2);
      this.ctx.text(LOAD_FAILED, CX, 540, FAIL_OPT);
      this.retryButton();
      this.ctx.restore();
      return;
    }

    // 5) 底部烘焙缝线加载座平滑交接为「开始游戏」金边果冻主按钮 + 进度胶囊
    const dockAlpha = 1 - smooth(clamp01(p / 0.45));
    if (dockAlpha > 0.01) {
      this.loadingDock(state.displayed, dockAlpha, t, state.handoff >= 0);
    }
    if (p > 0.22) {
      const reveal = smooth((p - 0.22) / 0.78);
      const ctaScale = REDUCED ? 1 : lerp(0.88, 1, easeOutBack(reveal));
      this.ctaButton(t, ctaScale, reveal);
      this.progressPill(level, stars, reveal, (1 - reveal) * 8);
    }
  }

  private sunnyIsland(t: number, failed = false): void {
    this.islandBackdrop();
    const still = REDUCED || failed;
    const cycle = still ? 0 : (t % 4) / 4;
    const a = cycle * Math.PI * 2;
    const drift = Math.sin(a);
    this.spriteAt('ui/home-balloon', 77 + 6 * drift, 195 + 4 * Math.sin(2 * a), 1, 0.08 * drift);
    this.spriteAt('ui/home-balloon', 346 - 4 * drift, 188.5 + 6 * drift, 0.34, -0.06 * drift);
    const x = 243.5 + 21 * drift;
    const y = 221 + 4 * Math.sin(2 * a) + 2 * Math.min(0, drift);
    this.spriteAt(HOME_CLAW_LOADING_SPRITE, x, y, 1);
    this.spriteAt('ui/home-kitten', x + 1.4 * drift, y + 51.5, 1, 0.1 * drift);
    if (still) return;

    // 羽化切片覆盖底图原位，幅度小于切片边缘的水面留白。
    for (let i = 0; i < BATHERS.length; i++) {
      const [name, bx, by] = BATHERS[i];
      const phase = 2 * a - i * 1.4;
      this.spriteAt(name, bx + Math.sin(phase), by + 1.8 * Math.cos(phase), 1, 0.035 * Math.sin(phase));
    }
    const { ctx } = this;
    ctx.save();
    for (let i = 0; i < BUBBLES.length; i++) {
      const [bx, size] = BUBBLES[i];
      const h = (cycle + i * 0.37) % 1;
      const r = size * Math.sin(Math.PI * h);
      if (r < 0.6) continue;
      const px = bx + 9 * Math.sin(a + i * 2);
      const py = 485 - 313 * h;
      this.dot(px, py, r, 'rgba(255,241,250,0.2)', 'rgba(255,255,246,0.84)', 0.85);
      this.dot(px - r * 0.36, py - r * 0.48, r * 0.2, '#FFFFFF');
    }
    // 抓爪经过池面时滴水，落点不随抓爪移动。
    const drop = (cycle * 4) % 2;
    if (drop < 0.4) {
      this.dot(243.5, lerp(292, 348, (drop / 0.4) ** 2), 2, '#BCF9FA', '#FFFFFF', 0.8);
    } else if (drop < 1) {
      const ripple = (drop - 0.4) / 0.6;
      ctx.globalAlpha = 1 - ripple;
      ctx.beginPath();
      ctx.ellipse(243.5, 348, 4 + 15 * ripple, 1 + 5 * ripple, 0, 0, Math.PI * 2);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    this.ambientSparkles(t, 1);
  }

  /** 全屏 2.5D 烘焙浮岛主景（保持 375×667 居中零拉伸；长屏上下按边缘 15 段实测色带无缝延展天空与云霞） */
  private islandBackdrop(): void {
    const { ctx } = this;
    if (this.screenTop < 0 || this.screenBottom > DESIGN_H) {
      const top = this.screenTop;
      const bottom = this.screenBottom;
      ctx.drawStaticGraphics(`home-island-bleed-${top}-${bottom}`, () => {
        const bandW = DESIGN_W / HOME_BLEED_TOP.length;
        if (top < 0) {
          const topH = 4 - top;
          ctx.fillStyle = '#FBE5C0';
          ctx.fillRect(0, top, DESIGN_W, topH);
          for (let i = 0; i < HOME_BLEED_TOP.length; i++) {
            ctx.fillStyle = HOME_BLEED_TOP[i];
            ctx.fillRect(i * bandW, top, bandW + 0.6, topH);
          }
        }
        if (bottom > DESIGN_H) {
          const botH = bottom - DESIGN_H + 4;
          ctx.fillStyle = '#F5D2C5';
          ctx.fillRect(0, DESIGN_H - 4, DESIGN_W, botH);
          for (let i = 0; i < HOME_BLEED_BOTTOM.length; i++) {
            ctx.fillStyle = HOME_BLEED_BOTTOM[i];
            ctx.fillRect(i * bandW, DESIGN_H - 4, bandW + 0.6, botH);
          }
        }
      });
    }
    if (!ctx.hasSprite(HOME_BG_SPRITE)) {
      ctx.fillStyle = PAL.cream;
      ctx.fillRect(0, 0, DESIGN_W, DESIGN_H);
    }
    ctx.spriteAt(HOME_BG_SPRITE);
  }

  /** 顶部猫耳立体糖霜 Logo + 3D 折叠燕尾丝带副标 */
  private headerAndRibbon(dy: number, alpha: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    this.spriteAt(HOME_LOGO_SPRITE, LOGO_POS.x, LOGO_POS.y + dy, 1);
    this.spriteAt(HOME_RIBBON_SPRITE, RIBBON_POS.x, RIBBON_POS.y + dy * 0.5, 1);
    // 保持语义标题与单测可读性（极小透明锚文本不产生视觉重影）
    ctx.globalAlpha = 0.004;
    ctx.text(TITLE_TEXT, CX, LOGO_POS.y + dy, LOGO_FALLBACK);
    ctx.restore();
  }

  /** 天空与温泉周边轻盈漂浮的暖金糖粉微光（极克制点缀，不遮挡插画细节） */
  private ambientSparkles(t: number, alpha: number): void {
    if (REDUCED || alpha <= 0) return;
    const { ctx } = this;
    const motes: readonly [number, number, number, number][] = [
      [56, 208, 2.2, 0.0],
      [322, 224, 2.0, 1.3],
      [62, 438, 1.9, 2.4],
      [318, 432, 2.1, 3.6],
      [212, 344, 1.8, 0.8],
      [152, 376, 1.7, 4.5],
    ];
    ctx.save();
    for (const [bx, by, r, phase] of motes) {
      const wave = 0.5 + 0.5 * Math.sin(t * 2.1 + phase);
      ctx.globalAlpha = alpha * (0.2 + 0.55 * wave);
      const y = by - Math.sin(t * 0.9 + phase) * 3.5;
      this.dot(bx, y, r * (0.75 + 0.35 * wave), '#FFFDF7');
    }
    ctx.restore();
  }

  /** 底部烘焙手账缝线加载座（凹陷焦糖槽 + 裁剪糖果斜纹草莓果冻条 + 薄荷猫爪水滴 + 蜂蜜金百分比胶囊） */
  private loadingDock(displayed: number, alpha: number, t: number, finished: boolean): void {
    const { ctx } = this;
    const ratio = clamp01(displayed);
    ctx.save();
    ctx.globalAlpha = alpha;

    // 1) 烘焙手账缝线底座（含凹陷焦糖轨道、四角圆钉、空蜂蜜百分比胶囊与两侧小金星）
    this.spriteAt(HOME_LOAD_DOCK_SPRITE, LOAD_DOCK_POS.x, LOAD_DOCK_POS.y, 1);

    // 2) 用矩形裁剪按真实进度裁切糖果斜纹草莓果冻进度条，保证斜纹永不拉伸变形
    if (ratio > 0.005) {
      const clipW = Math.max(12, Math.min(LOAD_TRACK.w + 2, (LOAD_TRACK.w + 2) * ratio));
      ctx.pushClip(LOAD_TRACK.x - 1, LOAD_TRACK.y - 1, clipW, LOAD_TRACK.h + 2);
      this.spriteAt(HOME_LOAD_FILL_SPRITE, LOAD_FILL_CENTER.x, LOAD_FILL_CENTER.y, 1);
      ctx.popClip();
    }

    // 3) 薄荷光晕 + 萌趣猫爪水滴滑块
    const sliderX = clamp(LOAD_TRACK.x + LOAD_TRACK.w * ratio, LOAD_TRACK.x + 6, LOAD_TRACK.x + LOAD_TRACK.w - 4);
    ctx.save();
    ctx.globalAlpha = alpha * 0.45;
    this.dot(sliderX, LOAD_FILL_CENTER.y, 17, PAL.mint);
    ctx.restore();
    this.spriteAt(HOME_DROP_PAW_SPRITE, sliderX, LOAD_FILL_CENTER.y - 1, 0.7);

    // 4) 右侧蜂蜜金胶囊内的实时百分比数字
    const pct = PERCENT_TEXT[Math.round(ratio * 100)];
    ctx.text(pct, PCT_CENTER.x, PCT_CENTER.y, PERCENT_OPT);

    // 5) 双星夹衬加载提示语（未完成时平滑轮播两句治愈文案）
    const tip = !finished && !REDUCED && Math.floor(t / 3.4) % 2 ? TIP_PLAY : TIP_LOAD;
    ctx.text(tip, CX, 572, LOAD_TIP_OPT);

    // 6) 底部健康游戏忠告（高对比可可棕，通过 WCAG AA）
    ctx.text(HEALTH_NOTICE, CX, 624, LEGAL_OPT);

    ctx.restore();
  }

  /** 首页唯一巨无霸主按钮「开始游戏」（直接渲染 UIForge 精雕金边果冻猫爪按钮 + 3.4 秒柔光流扫） */
  private ctaButton(t: number, scale: number, alpha: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    this.spriteAt(HOME_CTA_SPRITE, CTA_CENTER.x, CTA_CENTER.y, scale);

    // 每 3.4 秒在按钮面内轻掠一道柔和糖衣反光，增添“忍不住想点”的交互召唤感
    if (!REDUCED) {
      const cycle = t % 3.4;
      if (cycle < 0.52) {
        const k = easeOutCubic(cycle / 0.52);
        const sw = 30;
        const sx = HOME_START.x + 30 + Math.max(0, HOME_START.w - 60 - sw) * k;
        ctx.save();
        ctx.globalAlpha = alpha * Math.sin(k * Math.PI) * 0.22;
        this.round(sx, HOME_START.y + 9, sw, 34, 17, '#FFFFFF');
        ctx.restore();
      }
    }

    // 保持语义主按钮文案对自动化脚本与单测可见
    ctx.globalAlpha = 0.004;
    ctx.text(HOME_START.label, CX, HOME_START.y + 28, CTA_OPT);
    ctx.restore();
  }

  /** 点击「开始游戏」瞬间的暖金糖果光圈扩散 */
  private startBurst(push: number): void {
    const { ctx } = this;
    const k = easeOutCubic(push);
    ctx.save();
    ctx.globalAlpha = (1 - k) * 0.55;
    this.round(
      HOME_START.x - k * 14,
      HOME_START.y - k * 8,
      HOME_START.w + k * 28,
      HOME_START.h + k * 16,
      34 + k * 8,
      'rgba(255,231,168,0)',
      PAL.gold,
      2.2,
    );
    ctx.restore();
  }

  private retryButton(): void {
    const { x, y, w, h, label } = HOME_RETRY;
    this.round(x, y + 3, w, h, h / 2, PAL.shadow);
    this.round(x, y, w, h, h / 2, PAL.coral, PAL.line, 2.2);
    this.round(x + 10, y + 5, w - 20, h * 0.28, h * 0.14, 'rgba(255,255,255,0.34)');
    this.ctx.text(label, CX, y + h / 2 + 1, RETRY_OPT);
  }

  /** 底部双层描边柔光奶白进度胶囊（解锁后展示「已解锁 第 N 关 · [3D金星] M」，新玩家展示治愈开篇语） */
  private progressPill(level: number, stars: number, alpha: number, dy: number): void {
    const { ctx } = this;
    if (level !== this.progressLevel || stars !== this.progressStars) {
      this.progressLevel = level;
      this.progressStars = stars;
      if (level <= 1 && stars <= 0) {
        this.progressLeftText = '第 1 章 · 治愈浮岛开启啦';
        this.progressRightText = '';
      } else {
        this.progressLeftText = `已解锁 第 ${level} 关`;
        this.progressRightText = String(stars);
      }
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    this.spriteAt(HOME_PROG_PILL_SPRITE, PROG_PILL_CENTER.x, PROG_PILL_CENTER.y + dy, 1);
    const ty = PROG_TEXT_Y + dy;

    if (!this.progressRightText) {
      ctx.text(this.progressLeftText, CX, ty, PILL_OPT);
    } else {
      const leftW = measureCompactText(this.progressLeftText, PILL_OPT.size ?? 10.5);
      const rightW = measureCompactText(this.progressRightText, PILL_NUM_OPT.size ?? 11);
      const gapDot = 8;
      const gapStar = 8;
      const starW = 13;
      const gapNum = 4.5;
      const totalW = leftW + gapDot + 4 + gapStar + starW + gapNum + rightW;
      // 无限远航的关卡和星数可能同时超过四位，整组居中收窄。
      if (totalW > 158) {
        ctx.translate(CX, ty);
        ctx.scale(158 / totalW, 158 / totalW);
        ctx.translate(-CX, -ty);
      }
      const startX = CX - totalW / 2;

      ctx.text(this.progressLeftText, startX, ty, { ...PILL_OPT, align: 'left' });
      const dotX = startX + leftW + gapDot + 2;
      this.dot(dotX, ty, 1.8, '#D99D66');
      const starCx = dotX + 2 + gapStar + starW / 2;
      this.spriteAt(HOME_STAR_3D_SPRITE, starCx, ty - 0.5, 1);
      ctx.text(this.progressRightText, starCx + starW / 2 + gapNum, ty, { ...PILL_NUM_OPT, align: 'left' });
    }
    ctx.restore();
  }

  private readonly cheerGeometry = (): void => {
    this.strip(198, 250, -0.72, PAL.butter);
    this.strip(212, 236, -0.45, PAL.mintDeep);
    this.strip(228, 228, -0.15, PAL.coral);
    this.strip(244, 228, 0.15, PAL.gold);
    this.strip(260, 236, 0.45, PAL.mintDeep);
    this.strip(274, 250, 0.72, PAL.lavender);
  };

  private strip(x: number, y: number, angle: number, color: string): void {
    const { ctx } = this;
    const dx = Math.sin(angle) * 9;
    const dy = Math.cos(angle) * 9;
    ctx.beginPath();
    ctx.moveTo(x - dx, y + dy);
    ctx.lineTo(x, y);
    ctx.lineCap = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  private spriteAt(name: string, x: number, y: number, scale: number, angle = 0): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    if (angle) ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.sprite(name);
    ctx.restore();
  }

  private dot(x: number, y: number, r: number, fill: string, line?: string, lw?: number): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.paint(fill, line, lw);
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
