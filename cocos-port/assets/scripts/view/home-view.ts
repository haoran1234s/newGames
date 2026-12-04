import type { Ctx2D, TextOpts } from './ctx2d';
import { clamp01, easeOutCubic, REDUCED } from './ease';
import { DESIGN_H, DESIGN_W, PAL } from './theme';

const CX = DESIGN_W / 2;
const TITLE = '团子抓抓乐';
const HOME_CAPTION = '放钩抓团子 · 凑齐三只就消除';
const TIP_LOAD = '正在装填团子…';
const TIP_PLAY = '小提示：凑齐三只就能消除';
const LOAD_FAILED = '游戏素材加载失败，请重新打开游戏';
const HOME_LOGO: TextOpts = { size: 47, weight: 900, color: PAL.butter, outline: PAL.line };
const HOME_LOGO_BORDER: TextOpts = { size: 49, weight: 900, color: PAL.line, outline: PAL.paper };
const HOME_LOGO_SHADOW: TextOpts = { size: 49, weight: 900, color: PAL.honey, outline: PAL.honey };
const LOAD_CLOUD_MINT = '#BFE6DF70';
const LOAD_CLOUD_LAVENDER = '#CDBCF266';
const LOAD_PAW_INK = '#F3D9A877';
const SMALL_TEXT: TextOpts = { size: 14, weight: 800, color: PAL.ink };
const PERCENT: TextOpts = { size: 25, weight: 800, color: PAL.ink };
const LOAD_TIP: TextOpts = { size: 17, weight: 800, color: PAL.ink };
const CTA: TextOpts = { size: 23, weight: 900, color: PAL.paper, outline: PAL.scoreInk };
const LOAD_CTA: TextOpts = { size: 23, weight: 800, color: PAL.ink };
const PILL: TextOpts = { size: 13, weight: 800, color: PAL.ink };
const CAT = 'ui/menu-cat-happy';
const RABBIT = 'ui/menu-rabbit-normal';
const BEAR = 'ui/menu-bear-normal';
const LEFT = 'claw/arm-left';
const RIGHT = 'claw/arm-right';
const HOME_CAT = 0.94;
const LOAD_CAT = 1.4;
const NEIGHBOR = 1.08;
const LOAD_NEIGHBOR = 1.32;
const PERCENT_TEXT = Array.from({ length: 101 }, (_, i) => `${i}%`);
const LOAD_BAR = { x: 57, y: 479, w: DESIGN_W - 114, h: 31 };
const LOAD_READY = { x: 75, y: 540, w: DESIGN_W - 150, h: 52 };
export const HOME_RELEASE_TIME = 0.18;
export const HOME_START = { x: 67, y: 501, w: DESIGN_W - 134, h: 67, label: '开始游戏' };
export const HOME_HANDOFF_TIME = 0.5;
export const HOME_START_TIME = 0.35;

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const smooth = (t: number): number => t * t * (3 - 2 * t);

export class HomeLoadingState {
  age = 0;
  displayed = 0;
  target = 0;
  release = -1;
  handoff = -1;
  failed = false;

  progress(value: number): void {
    if (!this.failed) this.target = Math.max(this.target, clamp01(value));
  }

  finish(): void {
    if (this.failed || this.release >= 0) return;
    this.release = REDUCED ? 1 : 0;
    if (REDUCED) this.completeRelease();
    else this.progress(0.99);
  }

  fail(): void { this.failed = true; }

  private completeRelease(): void {
    this.progress(1);
    this.displayed = 1;
    this.handoff = 0;
  }

  tick(dt: number): boolean {
    if (this.failed) return false;
    this.displayed = Math.min(this.target, this.displayed + dt * 2.5);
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
  private progressLevel = 0;
  private progressStars = -1;
  private progressText = '';

  constructor(private readonly ctx: Ctx2D) {}

  drawMenu(t: number, level: number, stars: number, start: number): void {
    const bob = REDUCED ? 0 : Math.sin(t * 1.7);
    const push = start < 0 ? 0 : clamp01(start / HOME_START_TIME);
    this.decoration(t);
    this.title(121, 1);
    this.machine(1, 0);
    const drop = push === 0 ? 0 : Math.sin(push * Math.PI) * 33;
    this.claw(CX, 213, 263 + drop, 1.23, 0.60 - drop * 0.008, bob * 0.068);
    this.doll(RABBIT, 106, 362 + bob * 2, NEIGHBOR, !REDUCED && (t + 1) % 4 < 0.11);
    this.doll(BEAR, 269, 369 - bob * 2, NEIGHBOR, !REDUCED && (t + 2.4) % 4 < 0.11);
    this.doll(CAT, CX, 348 - bob * 2 - Math.max(0, (push - 0.56) * 20), HOME_CAT);
    this.machine(1, 1);
    this.menuLabels(level, stars, 1);
    this.cta(bob, 1);
  }

  drawLoading(state: HomeLoadingState, level: number, stars: number): void {
    const completion = Math.max(0, state.handoff);
    const p = smooth(clamp01((completion - 0.35) / 0.65));
    const cheer = state.handoff < 0 || state.failed || REDUCED ? 0 : Math.sin(Math.PI * clamp01(completion / 0.57));
    const release = smooth(Math.max(0, state.release));
    const t = REDUCED || state.failed ? 0 : state.age;
    const q = (t % 2.8) / 2.8;
    const down = (q < 0.37 ? smooth(q / 0.37) : q < 0.50 ? 1 : 1 - smooth(clamp01((q - 0.5) / 0.26)));
    const carried = q < 0.43 ? 0 : q < 0.77 ? 1 - down : 1 - smooth(clamp01((q - 0.88) / 0.12));
    const swing = Math.sin(t * 2.4) * 0.083;
    const { ctx } = this;
    ctx.drawStaticGraphics('loading-paper', this.paper);
    if (!p) ctx.drawStaticGraphics('loading-accents', this.loadingAccents);
    else {
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.drawStaticGraphics('loading-accents', this.loadingAccents);
      ctx.restore();
    }
    this.title(lerp(102, 121, p), lerp(0.90, 1, p));
    this.machine(p, 0);
    const lift = Math.sin(p * Math.PI) * 36;
    const catY = lerp(361 - carried * 70 * (1 - release), 348, easeOutCubic(p)) - lift - cheer * 11;
    const hold = smooth(clamp01((q - 0.38) / 0.10)) * (1 - smooth(clamp01((q - 0.88) / 0.08)));
    const clawY = 224 + down * 57 - hold * 9;
    const spread = lerp(lerp(0.88, 0.64, hold), 1, release);
    const neighborSize = lerp(LOAD_NEIGHBOR, NEIGHBOR, p);
    this.doll(RABBIT, lerp(79, 106, p), lerp(383, 362, p) - cheer * 17, neighborSize + cheer * 0.055);
    this.doll(BEAR, lerp(296, 269, p), lerp(386, 369, p) - cheer * 15, neighborSize + cheer * 0.055);
    if (p > 0.55) {
      const lower = smooth((p - 0.55) / 0.45);
      this.claw(CX, 213, lerp(213, 263, lower), 1.23 * lower, 0.6, 0);
    }
    this.doll(CAT, CX, catY, lerp(LOAD_CAT, HOME_CAT, p));
    if (state.handoff < 0) {
      const rise = release * 410;
      this.claw(CX, 139 - rise, clawY - rise, 1.98, spread, swing * (1 - release));
    }
    if (!state.failed && state.release < 0) {
      ctx.drawStaticGraphics('loading-claw-rays', this.loadingClawRays, 17, clawY - 276, 1.16, 1.16);
    }
    this.machine(p, 1);
    if (state.failed) {
      ctx.text(LOAD_FAILED, CX, 497, SMALL_TEXT);
      return;
    }
    if (state.handoff >= 0 && p === 0 && !REDUCED) {
      const s = 1.12 + cheer * 0.23;
      ctx.drawStaticGraphics('loading-cheer', this.cheerGeometry, 0, -cheer * 19, s, s);
    }
    if (p < 1) this.bar(state.displayed, p, t, state.handoff >= 0);
    if (state.handoff >= 0 && p === 0) {
      ctx.drawStaticGraphics('loading-ready-pill', this.readyPill);
      ctx.text(HOME_START.label, CX, LOAD_READY.y + LOAD_READY.h / 2, LOAD_CTA);
    }
    if (p > 0) {
      const labelsAlpha = smooth(clamp01((p - 0.44) / 0.56));
      if (labelsAlpha > 0) this.menuLabels(level, stars, labelsAlpha);
      if (p === 1) {
        this.cta(0, 1);
      } else {
        ctx.save();
        ctx.globalAlpha = p;
        ctx.text(level > 1 ? '继续闯关' : HOME_START.label, CX, HOME_START.y + HOME_START.h / 2 + 1, CTA);
        ctx.restore();
      }
    }
  }

  private title(y: number, scale: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(CX, y);
    ctx.scale(scale * 1.07, scale);
    ctx.rotate(-0.025);
    ctx.text(TITLE, 0, 7, HOME_LOGO_SHADOW);
    ctx.text(TITLE, 0, 1, HOME_LOGO_BORDER);
    ctx.text(TITLE, 0, 0, HOME_LOGO);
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

  private readonly loadingAccents = (): void => {
    this.cloud(0, 205, LOAD_CLOUD_MINT);
    this.cloud(DESIGN_W, 192, LOAD_CLOUD_LAVENDER);
    this.cloud(0, 638, LOAD_CLOUD_MINT);
    this.cloud(DESIGN_W, 642, LOAD_CLOUD_LAVENDER);
    this.round(38, 87, 7, 29, 4, LOAD_CLOUD_MINT);
    this.round(330, 87, 7, 29, 4, LOAD_CLOUD_LAVENDER);
    this.pawPads(90, 164, LOAD_PAW_INK);
    this.pawPads(299, 154, LOAD_PAW_INK);
    this.pawPads(62, 267, LOAD_PAW_INK);
    this.pawPads(318, 433, LOAD_PAW_INK);
    this.pawPads(76, 580, LOAD_PAW_INK);
    this.pawPads(296, 615, LOAD_PAW_INK);
  };

  private cloud(x: number, y: number, color: string): void {
    const side = x === 0 ? 1 : -1;
    const { ctx } = this;
    ctx.beginPath(); ctx.moveTo(x, y - 33);
    ctx.quadraticCurveTo(x + side * 19, y - 36, x + side * 25, y - 15);
    ctx.quadraticCurveTo(x + side * 43, y - 13, x + side * 47, y + 3);
    ctx.quadraticCurveTo(x + side * 53, y + 22, x, y + 31); ctx.closePath();
    this.paint(color);
  }

  private readonly loadingClawRays = (): void => {
    this.rays(249, 272, 1);
    this.star(119, 315, 5, PAL.butter);
  };

  private readonly cheerGeometry = (): void => {
    this.strip(99, 308, -0.75, PAL.butter);
    this.strip(123, 281, -0.63, PAL.mintDeep);
    this.strip(151, 263, -0.43, PAL.lavender);
    this.strip(174, 258, -0.17, PAL.gold);
    this.strip(205, 257, 0.13, PAL.mintDeep);
    this.strip(230, 266, 0.35, PAL.butter);
    this.strip(259, 282, 0.58, PAL.lavender);
    this.strip(282, 308, 0.78, PAL.butter);
  };

  private strip(x: number, y: number, angle: number, color: string): void {
    const { ctx } = this;
    const dx = Math.sin(angle) * 11;
    const dy = Math.cos(angle) * 11;
    ctx.beginPath(); ctx.moveTo(x - dx, y + dy); ctx.lineTo(x, y);
    ctx.lineCap = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = color; ctx.stroke();
  }

  private decoration(t: number): void {
    const float = REDUCED ? 0 : Math.sin(t * 1.34) * 4;
    this.ctx.drawStaticGraphics('home-decoration', this.decorationGeometry, 0, float);
  }

  private readonly decorationGeometry = (): void => {
    const { ctx } = this;
    ctx.beginPath(); ctx.moveTo(111, 150); ctx.quadraticCurveTo(183, 131, 268, 148);
    ctx.lineCap = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = PAL.butter; ctx.stroke();
    this.rays(50, 102, -1);
    this.star(332, 95, 11, PAL.butter);
    this.bubble(37, 185, 11, PAL.mint);
    this.bubble(338, 220, 12, PAL.lavender);
    this.bubble(43, 315, 9, PAL.lavender);
    this.bubble(338, 365, 10, PAL.mint);
    this.star(319, 163, 7, PAL.butter);
    this.bubble(51, 373, 9, PAL.mint);
    this.star(51, 245, 7, PAL.butter);
    this.star(323, 301, 7, PAL.butter);
  };

  private rays(x: number, y: number, side: number): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + side * 8, y - 8);
    ctx.moveTo(x + side * 3, y + 10); ctx.lineTo(x + side * 15, y + 9);
    ctx.lineCap = 'round'; ctx.lineWidth = 5; ctx.strokeStyle = PAL.butter; ctx.stroke();
  }

  private bubble(x: number, y: number, r: number, color: string): void {
    this.dot(x, y, r, color);
    this.dot(x - r * 0.3, y - r * 0.32, r * 0.25, PAL.paper);
  }

  private machine(alpha: number, front: number): void {
    if (alpha <= 0) return;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    if (front) this.ctx.drawStaticGraphics('home-machine-front', this.machineFront);
    else this.ctx.drawStaticGraphics('home-machine-back', this.machineBack);
    this.ctx.restore();
  }

  private readonly machineBack = (): void => {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(62, 417); ctx.quadraticCurveTo(64, 302, 92, 215);
    ctx.quadraticCurveTo(CX, 193, 283, 215);
    ctx.quadraticCurveTo(312, 302, 313, 417); ctx.closePath();
    this.paint(PAL.paper, PAL.honey, 2.5);
    ctx.beginPath(); ctx.moveTo(75, 339); ctx.quadraticCurveTo(84, 263, 110, 218);
    ctx.lineTo(124, 218); ctx.quadraticCurveTo(94, 274, 83, 333); ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(285, 237); ctx.quadraticCurveTo(301, 285, 305, 347);
    ctx.lineCap = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
    this.oval(CX, 409, 122, 22, PAL.cream);
    this.oval(106, 395, 23, 4, 'rgba(107,74,58,0.13)');
    this.oval(CX, 395, 34, 5, 'rgba(107,74,58,0.13)');
    this.oval(271, 395, 23, 4, 'rgba(107,74,58,0.13)');
  };

  private readonly machineFront = (): void => {
    const { ctx } = this;
    this.oval(CX, 442, 152, 10, PAL.shadow);
    ctx.beginPath(); ctx.moveTo(66, 419);
    ctx.quadraticCurveTo(59, 400, 79, 398); ctx.quadraticCurveTo(92, 388, 116, 402);
    ctx.quadraticCurveTo(136, 393, 152, 407); ctx.quadraticCurveTo(178, 390, 204, 404);
    ctx.quadraticCurveTo(228, 393, 248, 405); ctx.quadraticCurveTo(271, 394, 288, 403);
    ctx.quadraticCurveTo(309, 391, 315, 417); ctx.closePath();
    this.paint(PAL.cream, PAL.honey, 2);
    this.oval(91, 406, 17, 6, PAL.paper);
    this.oval(133, 410, 15, 4, PAL.paper);
    this.oval(178, 407, 22, 6, PAL.paper);
    this.oval(222, 410, 17, 4, PAL.paper);
    this.oval(263, 409, 17, 5, PAL.paper);
    this.round(56, 414, 263, 28, 14, PAL.honey, PAL.line, 2.5);
    this.round(62, 416, 251, 18, 9, PAL.butter);
    this.oval(77, 423, 6, 3, PAL.paper);
    this.oval(90, 422, 2.5, 2.5, PAL.paper);
    ctx.beginPath(); ctx.moveTo(114, 190); ctx.quadraticCurveTo(123, 168, 130, 171);
    ctx.quadraticCurveTo(140, 172, 150, 186); ctx.closePath(); this.paint(PAL.butter, PAL.line, 2);
    ctx.beginPath(); ctx.moveTo(225, 186); ctx.quadraticCurveTo(236, 171, 245, 171);
    ctx.quadraticCurveTo(253, 170, 261, 190); ctx.closePath(); this.paint(PAL.butter, PAL.line, 2);
    this.oval(CX, 214, 116, 14, PAL.honey);
    ctx.beginPath(); ctx.moveTo(71, 209); ctx.quadraticCurveTo(73, 182, CX, 180);
    ctx.quadraticCurveTo(302, 182, 304, 209);
    ctx.quadraticCurveTo(302, 225, 279, 220);
    ctx.quadraticCurveTo(CX, 199, 96, 220);
    ctx.quadraticCurveTo(72, 224, 71, 209); ctx.closePath();
    this.paint(PAL.butter, PAL.line, 2.4);
    ctx.beginPath(); ctx.moveTo(83, 203); ctx.quadraticCurveTo(CX, 168, 292, 203);
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.strokeStyle = PAL.paper; ctx.stroke();
    this.oval(110, 199, 8, 3, PAL.paper);
  };

  private claw(x: number, startY: number, tipY: number, scale: number, spread: number, swing: number): void {
    const { ctx } = this;
    const length = Math.max(1, tipY - startY);
    ctx.drawStaticGraphics('home-claw-rope', this.rope, x - CX, startY - DESIGN_H / 2, 1, length, swing);
    ctx.save();
    ctx.translate(x, startY);
    ctx.rotate(swing);
    ctx.translate(0, length);
    ctx.scale(scale * 1.28, scale * 1.28);
    ctx.save();
    ctx.rotate(-spread);
    ctx.sprite(LEFT);
    ctx.restore();
    ctx.rotate(spread);
    ctx.sprite(RIGHT);
    ctx.restore();
  }

  private readonly rope = (): void => {
    this.ctx.fillStyle = PAL.line;
    this.ctx.fillRect(CX - 1.4, DESIGN_H / 2, 2.8, 1);
  };

  private doll(key: string, x: number, y: number, size: number, blink = false): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.sprite(blink ? key === RABBIT ? 'ui/menu-rabbit-blink' : 'ui/menu-bear-blink' : key);
    ctx.restore();
  }

  private menuLabels(level: number, stars: number, alpha: number): void {
    const { ctx } = this;
    if (level !== this.progressLevel || stars !== this.progressStars) {
      this.progressLevel = level;
      this.progressStars = stars;
      this.progressText = `第 ${level} 关 · ★ ${stars}`;
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawStaticGraphics('home-caption-stars', this.captionStars);
    ctx.text(HOME_CAPTION, CX, 466, SMALL_TEXT);
    ctx.drawStaticGraphics('home-pill', this.pill);
    ctx.text(this.progressText, CX, 607, PILL);
    ctx.restore();
  }

  private readonly captionStars = (): void => {
    this.star(68, 466, 8, PAL.gold);
    this.star(307, 466, 8, PAL.gold);
  };

  private readonly pill = (): void => {
    this.round(CX - 74, 590, 148, 34, 17, PAL.shadow);
    this.round(CX - 74, 588, 148, 34, 17, PAL.paper, PAL.line, 1.7);
  };

  private cta(bob: number, alpha: number): void {
    const { ctx } = this;
    const scale = 1 + 0.016 * bob;
    const anchor = HOME_START.y + HOME_START.h / 2;
    ctx.drawStaticGraphics('home-cta', this.ctaGeometry, 0, (1 - scale) * (anchor - DESIGN_H / 2), scale, scale);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(CX, HOME_START.y + HOME_START.h / 2 + 1);
    ctx.scale(scale, scale);
    ctx.text(this.progressLevel > 1 ? '继续闯关' : HOME_START.label, 0, 0, CTA);
    ctx.restore();
  }

  private readonly ctaGeometry = (): void => {
    const { x, y, w, h } = HOME_START;
    this.round(x, y + 5, w, h, h / 2, PAL.shadow);
    this.round(x, y, w, h, h / 2, PAL.coral, PAL.line, 2.4);
    this.round(x + 5, y + 4, w - 10, h - 12, h / 2, PAL.berry);
    this.oval(x + 23, y + 12, 8, 3.2, PAL.blush);
    this.rays(x - 15, y + 23, -1);
    this.rays(x + w + 15, y + 23, 1);
  };

  private bar(displayed: number, p: number, t: number, finished: boolean): void {
    const { ctx } = this;
    const x = lerp(LOAD_BAR.x, HOME_START.x, p);
    const y = lerp(LOAD_BAR.y, HOME_START.y, p);
    const w = lerp(LOAD_BAR.w, HOME_START.w, p);
    const h = lerp(LOAD_BAR.h, HOME_START.h, p);
    if (!p) ctx.drawStaticGraphics('home-loading-track', this.track);
    else this.round(x, y, w, h, h / 2, PAL.paper, PAL.line, 2.4);
    const fill = (w - 6) * displayed;
    if (fill > 0) {
      this.round(x + 3, y + 3, fill, h - 6, h / 2, PAL.coral);
      if (fill > 12) this.round(x + 8, y + 5, fill - 10, 4, 2, PAL.butter);
    }
    ctx.save();
    const readoutAlpha = 1 - clamp01(p / 0.34);
    if (readoutAlpha > 0) {
      ctx.globalAlpha = readoutAlpha;
      ctx.text(PERCENT_TEXT[Math.round(displayed * 100)], CX, LOAD_BAR.y - 20, PERCENT);
      if (!finished) ctx.text(!REDUCED && Math.floor(t / 2.8) % 2 ? TIP_PLAY : TIP_LOAD, CX, LOAD_BAR.y + 56, LOAD_TIP);
    }
    ctx.globalAlpha = 1 - p;
    if (!p) {
      ctx.drawStaticGraphics('loading-paw-marker', this.paw, x + 3 + fill - CX, y + h / 2 - DESIGN_H / 2);
    } else this.drawPaw(x + 3 + fill, y + h / 2);
    ctx.restore();
  }

  private readonly track = (): void => {
    const { x, y, w, h } = LOAD_BAR;
    this.round(x, y, w, h, h / 2, PAL.paper, PAL.line, 2.4);
  };

  private readonly readyPill = (): void => {
    const { x, y, w, h } = LOAD_READY;
    this.round(x, y + 4, w, h, h / 2, PAL.shadow);
    this.round(x, y, w, h, h / 2, PAL.coral, PAL.line, 2.3);
    this.round(x + 5, y + 4, w - 10, h - 12, h / 2, PAL.berry);
    this.oval(x + 22, y + 12, 8, 3, PAL.blush);
  };

  private readonly paw = (): void => {
    this.drawPaw(CX, DESIGN_H / 2);
  };

  private drawPaw(x: number, y: number): void {
    this.ctx.beginPath(); this.ctx.arc(x, y, 17, 0, Math.PI * 2);
    this.paint(PAL.paper, PAL.line, 1.8);
    this.ctx.save();
    this.ctx.translate(x, y);
    this.ctx.scale(1.28, 1.28);
    this.pawPads(0, 0, PAL.line);
    this.ctx.restore();
  }

  private pawPads(x: number, y: number, color: string): void {
    this.oval(x, y + 2.6, 4, 3, color);
    this.dot(x - 4.4, y - 2, 1.6, color);
    this.dot(x - 1.4, y - 4.3, 1.5, color);
    this.dot(x + 1.8, y - 4.3, 1.5, color);
    this.dot(x + 4.7, y - 1.9, 1.5, color);
  }

  private dot(x: number, y: number, r: number, fill: string): void { this.oval(x, y, r, r, fill); }

  private oval(x: number, y: number, rx: number, ry: number, fill: string): void {
    this.ctx.beginPath(); this.ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    this.paint(fill);
  }

  private star(x: number, y: number, r: number, fill: string): void {
    const { ctx } = this;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5 - Math.PI / 2;
      const d = i % 2 ? r * 0.54 : r;
      if (!i) ctx.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
      else ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    ctx.closePath();
    this.paint(fill);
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
      ctx.lineWidth = lw; ctx.strokeStyle = line; ctx.lineJoin = 'round'; ctx.stroke();
    }
  }
}
