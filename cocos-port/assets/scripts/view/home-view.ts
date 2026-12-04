import type { Ctx2D, TextOpts } from './ctx2d';
import { clamp01, easeOutCubic, REDUCED } from './ease';
import { DESIGN_H, DESIGN_W, PAL } from './theme';

const CX = DESIGN_W / 2;
const TITLE = '团子抓抓乐';
const HOME_CAPTION = '放钩抓团子 · 凑齐三只就消除';
const TIP_LOAD = '正在装填团子…';
const TIP_PLAY = '小提示：凑齐三只就能消除';
const LOAD_FAILED = '游戏素材加载失败，请重新打开游戏';
const HOME_LOGO: TextOpts = { size: 39, weight: 900, color: PAL.butter, outline: PAL.line };
const HOME_LOGO_BORDER: TextOpts = { size: 39, weight: 900, color: PAL.line, outline: PAL.paper };
const SMALL_TEXT: TextOpts = { size: 14, weight: 800, color: PAL.ink };
const PERCENT: TextOpts = { size: 19, weight: 800, color: PAL.ink };
const CTA: TextOpts = { size: 23, weight: 900, color: PAL.paper, outline: PAL.scoreInk };
const PILL: TextOpts = { size: 13, weight: 800, color: PAL.ink };
const CAT = 'ui/menu-cat-happy';
const RABBIT = 'ui/menu-rabbit-normal';
const BEAR = 'ui/menu-bear-normal';
const LEFT = 'claw/arm-left';
const RIGHT = 'claw/arm-right';
const HOME_CAT = 0.86;
const NEIGHBOR = 0.97;
const SMALL_NEIGHBOR = 0.8;
const PERCENT_TEXT = Array.from({ length: 101 }, (_, i) => `${i}%`);
const LOAD_BAR = { x: 72, y: 479, w: DESIGN_W - 144, h: 23 };
export const HOME_START = { x: 69, y: 508, w: DESIGN_W - 138, h: 62, label: '开始游戏' };
export const HOME_HANDOFF_TIME = 0.5;
export const HOME_START_TIME = 0.35;

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const smooth = (t: number): number => t * t * (3 - 2 * t);

export class HomeLoadingState {
  age = 0;
  displayed = 0;
  target = 0;
  handoff = -1;
  failed = false;

  progress(value: number): void {
    if (!this.failed) this.target = Math.max(this.target, clamp01(value));
  }

  finish(): void {
    if (this.failed || this.handoff >= 0) return;
    this.progress(1);
    this.displayed = 1;
    this.handoff = 0;
  }

  fail(): void { this.failed = true; }

  tick(dt: number): boolean {
    if (this.failed) return false;
    this.displayed = Math.min(this.target, this.displayed + dt * 2.5);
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
    this.doll(RABBIT, 114, 357 + bob * 2, NEIGHBOR, !REDUCED && (t + 1) % 4 < 0.11);
    this.doll(BEAR, 261, 364 - bob * 2, NEIGHBOR, !REDUCED && (t + 2.4) % 4 < 0.11);
    this.doll(CAT, CX, 348 - bob * 2 - Math.max(0, (push - 0.56) * 20), HOME_CAT);
    this.machine(1, 1);
    this.menuLabels(level, stars, 1);
    this.cta(bob, 1);
  }

  drawLoading(state: HomeLoadingState, level: number, stars: number): void {
    const p = state.handoff < 0 ? 0 : smooth(state.handoff);
    const t = REDUCED || state.failed ? 0 : state.age;
    const q = (t % 2.8) / 2.8;
    const down = (q < 0.37 ? smooth(q / 0.37) : q < 0.50 ? 1 : 1 - smooth(clamp01((q - 0.5) / 0.26)));
    const carried = q < 0.43 ? 0 : q < 0.77 ? 1 - down : 1 - smooth(clamp01((q - 0.88) / 0.12));
    const swing = Math.sin(t * 2.4) * 0.083;
    const { ctx } = this;
    ctx.drawStaticGraphics('loading-paper', this.paper);
    this.decoration(t);
    this.title(lerp(105, 121, p), lerp(0.76, 1, p));
    this.machine(p, 0);
    const lift = Math.sin(p * Math.PI) * 36;
    const catY = lerp(361 - carried * 70, 348, easeOutCubic(p)) - lift;
    const hold = smooth(clamp01((q - 0.38) / 0.10)) * (1 - smooth(clamp01((q - 0.88) / 0.08)));
    const clawY = lerp(230 + down * 69 - hold * 8, 263, p) - lift;
    const spread = lerp(lerp(0.88, 0.64, hold), 0.6, p);
    const neighborSize = lerp(SMALL_NEIGHBOR, NEIGHBOR, p);
    this.doll(RABBIT, lerp(108, 114, p), lerp(376, 357, p), neighborSize);
    this.doll(BEAR, lerp(269, 261, p), lerp(379, 364, p), neighborSize);
    if (state.handoff >= 0 && p > 0.75) {
      this.claw(CX, lerp(137, 213, p), clawY, lerp(1.42, 1.23, p), spread, swing * (1 - p));
    }
    this.doll(CAT, CX, catY, HOME_CAT);
    if (state.handoff < 0 || p <= 0.75) {
      this.claw(CX, lerp(137, 213, p), clawY, lerp(1.42, 1.23, p), spread, swing * (1 - p));
    }
    this.machine(p, 1);
    if (state.failed) {
      ctx.text(LOAD_FAILED, CX, 497, SMALL_TEXT);
      return;
    }
    if (p < 1) this.bar(state.displayed, p, t);
    if (p > 0) {
      this.menuLabels(level, stars, p);
      ctx.save();
      ctx.globalAlpha = p;
      ctx.text(level > 1 ? '继续闯关' : HOME_START.label, CX, HOME_START.y + HOME_START.h / 2 + 1, CTA);
      ctx.restore();
    }
  }

  private title(y: number, scale: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(CX, y);
    ctx.scale(scale, scale);
    ctx.rotate(-0.025);
    ctx.text(TITLE, 0, 4, HOME_LOGO_BORDER);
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

  private decoration(t: number): void {
    const float = REDUCED ? 0 : Math.sin(t * 1.34) * 4;
    this.ctx.drawStaticGraphics('home-decoration', this.decorationGeometry, 0, float);
  }

  private readonly decorationGeometry = (): void => {
    this.bubble(37, 185, 11, PAL.mint);
    this.bubble(338, 220, 12, PAL.lavender);
    this.bubble(43, 315, 9, PAL.lavender);
    this.bubble(338, 365, 10, PAL.mint);
    this.star(68, 111, 8, PAL.butter);
    this.star(305, 106, 8, PAL.butter);
    this.star(51, 245, 7, PAL.butter);
    this.star(323, 301, 7, PAL.butter);
    this.star(57, 462, 7, PAL.butter);
    this.star(318, 462, 7, PAL.butter);
  };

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
    ctx.moveTo(80, 417); ctx.quadraticCurveTo(80, 284, 105, 215);
    ctx.quadraticCurveTo(CX, 193, 270, 215);
    ctx.quadraticCurveTo(297, 292, 297, 417); ctx.closePath();
    this.paint('#FFFDF2', '#B88D71', 2.5);
    ctx.beginPath(); ctx.moveTo(90, 330); ctx.quadraticCurveTo(94, 265, 120, 218);
    ctx.lineTo(133, 218); ctx.quadraticCurveTo(105, 268, 97, 323); ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(275, 239); ctx.quadraticCurveTo(290, 288, 291, 340);
    ctx.lineCap = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
    this.oval(CX, 407, 104, 18, PAL.honey);
    this.oval(120, 400, 33, 14, PAL.warmGlow);
    this.oval(CX, 397, 46, 18, PAL.warmGlow);
    this.oval(255, 401, 31, 15, PAL.warmGlow);
    this.oval(106, 395, 23, 4, 'rgba(107,74,58,0.13)');
    this.oval(CX, 395, 34, 5, 'rgba(107,74,58,0.13)');
    this.oval(271, 395, 23, 4, 'rgba(107,74,58,0.13)');
  };

  private readonly machineFront = (): void => {
    const { ctx } = this;
    this.oval(CX, 442, 139, 10, PAL.shadow);
    this.round(69, 409, 237, 30, 15, PAL.honey, PAL.line, 2.5);
    this.round(75, 410, 224, 19, 9.5, PAL.butter);
    this.oval(91, 417, 6, 3, PAL.paper);
    this.oval(103, 416, 2.5, 2.5, PAL.paper);
    ctx.beginPath(); ctx.moveTo(114, 190); ctx.quadraticCurveTo(123, 168, 130, 171);
    ctx.quadraticCurveTo(140, 172, 150, 186); ctx.closePath(); this.paint(PAL.butter, PAL.line, 2);
    ctx.beginPath(); ctx.moveTo(225, 186); ctx.quadraticCurveTo(236, 171, 245, 171);
    ctx.quadraticCurveTo(253, 170, 261, 190); ctx.closePath(); this.paint(PAL.butter, PAL.line, 2);
    this.oval(CX, 214, 106, 14, PAL.honey);
    ctx.beginPath(); ctx.moveTo(80, 209); ctx.quadraticCurveTo(82, 182, CX, 180);
    ctx.quadraticCurveTo(293, 182, 295, 209);
    ctx.quadraticCurveTo(293, 225, 272, 220);
    ctx.quadraticCurveTo(CX, 199, 103, 220);
    ctx.quadraticCurveTo(81, 224, 80, 209); ctx.closePath();
    this.paint(PAL.butter, PAL.line, 2.4);
    ctx.beginPath(); ctx.moveTo(91, 203); ctx.quadraticCurveTo(CX, 168, 284, 203);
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
    ctx.text(HOME_CAPTION, CX, 466, SMALL_TEXT);
    ctx.drawStaticGraphics('home-pill', this.pill);
    ctx.text(this.progressText, CX, 607, PILL);
    ctx.restore();
  }

  private readonly pill = (): void => {
    this.round(CX - 80, 594, 160, 29, 14.5, PAL.shadow);
    this.round(CX - 80, 591, 160, 29, 14.5, PAL.paper, PAL.line, 1.5);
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
    this.round(x + 25, y + 5, w - 50, 10, 5, PAL.berry);
    this.oval(x + 23, y + 12, 8, 3.2, PAL.blush);
    this.star(x - 17, y + 20, 6, PAL.butter);
    this.star(x + w + 17, y + 20, 6, PAL.butter);
  };

  private bar(displayed: number, p: number, t: number): void {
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
    ctx.globalAlpha = 1 - p;
    ctx.text(PERCENT_TEXT[Math.round(displayed * 100)], CX, LOAD_BAR.y - 20, PERCENT);
    ctx.text(!REDUCED && Math.floor(t / 2.8) % 2 ? TIP_PLAY : TIP_LOAD, CX, LOAD_BAR.y + 50, SMALL_TEXT);
    this.paw(x + 3 + fill, y + h / 2);
    ctx.restore();
  }

  private readonly track = (): void => {
    const { x, y, w, h } = LOAD_BAR;
    this.round(x, y, w, h, h / 2, PAL.paper, PAL.line, 2.4);
  };

  private paw(x: number, y: number): void {
    this.ctx.beginPath(); this.ctx.arc(x, y, 11, 0, Math.PI * 2);
    this.paint(PAL.paper, PAL.line, 1.5);
    this.oval(x, y + 2.6, 4, 3, PAL.line);
    this.dot(x - 4.4, y - 2, 1.6, PAL.line);
    this.dot(x - 1.4, y - 4.3, 1.5, PAL.line);
    this.dot(x + 1.8, y - 4.3, 1.5, PAL.line);
    this.dot(x + 4.7, y - 1.9, 1.5, PAL.line);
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
