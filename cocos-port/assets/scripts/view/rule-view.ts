/**
 * 章节规则的表现层：传送带水道、荷叶遮掩与掀叶粒子、冰面反光与擦痕、漩涡双环与流向箭头、夜色遮罩与光柱、萤火虫、双钩点击提示、教学提示
 *
 * 约定：
 *  - 只读 ClawGame 的状态，不改逻辑；规则特效事件（type: 'rule'）由 renderer 转发到 onRuleFx
 *  - 荷叶、萤火虫等元素使用图集精灵（items/lotus-leaf、items/firefly、fx/clock-glow 等），减少 Graphics 合批打断
 *  - 夜色遮罩沿锥形光柱拼接；亮物品按关卡规则另行绘制
 */
import type { Ctx2D } from './ctx2d';
import { CONFIG, DOLL_COLOR, RULE_CFG, RULES, ruleLv } from '../core/game-core';
import type { ClawGame, DollId, ItemId, PondItem, RuleId, RuleFx } from '../core/game-core';
import { PAL, REF_R } from './theme';
import { clamp01, rand, REDUCED } from './ease';
import { PLAY_RAIL_Y } from './play-layout';

/** 规则在标签、胶囊、规则卡上的代表色 */
export const RULE_COLOR: Record<RuleId, string> = {
  belt: '#9FD6CC', lotus: '#A9DCA8', ice: '#BFE3F5', vortex: '#F7B7C4', night: '#7C78B8', twin: '#FFB3C1',
};

/** 夜色遮罩颜色 */
const NIGHT_INK = '#2E2A55';

/** 一条短暂的冰面擦痕 */
interface Scratch { x: number; y: number; dx: number; life: number }
/** 一颗冰碴 / 萤火光点 / 水花微粒 */
interface Mote { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
/** 掀飞荷叶时飞散的嫩绿叶瓣 */
interface LeafPetal { x: number; y: number; vx: number; vy: number; rot: number; vr: number; life: number; max: number; color: string; size: number }
/** 荷叶生成/掀飞或漩涡反转时的扩散水环 */
interface FxRing { x: number; y: number; maxR: number; life: number; max: number; color: string }
/** 双钩点击时对应半屏的闪光 */
interface HalfFlash { left: boolean; life: number }

/** 原地过滤数组，避免 60FPS update 中每帧分配临时数组与闭包 */
function compactInPlace<T>(arr: T[], keep: (item: T) => boolean): void {
  let w = 0;
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    if (keep(item)) arr[w++] = item;
  }
  arr.length = w;
}

interface LotusDrawInfo {
  leaf: ClawGame['lotusLeaves'][number];
  lx: number;
  ly: number;
  rot: number;
  peek: PondItem | null;
  hasWanted: boolean;
}

/** 规则表现层（由 Renderer 持有，在画池塘物品前后各调用一次） */
export class RuleView {
  private scratches: Scratch[] = [];
  private motes: Mote[] = [];
  private petals: LeafPetal[] = [];
  private fxRings: FxRing[] = [];
  private halfFlash: HalfFlash | null = null;
  private readonly lotusBuf: LotusDrawInfo[] = [];
  private readonly wantedCounts = new Map<ItemId, number>();
  private readonly wantedSet = new Set<ItemId>();
  /** 传送带反向预警的剩余秒数（箭头闪烁） */
  private beltWarnT = 0;
  /** 漩涡反转预警的剩余秒数（流向箭头高亮闪烁） */
  private vortexWarnT = 0;
  /** 双钩交换时滑轨上的提示剩余秒数 */
  private swapT = 0;
  /** 萤火虫照亮瞬间的全屏柔光 */
  private lightPop = 0;

  constructor(private readonly ctx: Ctx2D, private readonly game: ClawGame) {}

  /** 新开一关：清空残留特效 */
  reset(): void {
    this.scratches = []; this.motes = []; this.petals = []; this.fxRings = []; this.halfFlash = null;
    this.beltWarnT = 0; this.vortexWarnT = 0; this.swapT = 0; this.lightPop = 0;
  }

  /** 规则特效事件 */
  onRuleFx(fx: RuleFx, x: number, y: number): void {
    if (fx === 'beltWarn') this.beltWarnT = RULE_CFG.belt.flipWarn;
    else if (fx === 'lotusFlip') {
      const count = REDUCED ? 3 : 7;
      const colors = ['#A9DCA8', '#83C784', '#CBECC9'];
      Array.from({ length: count }).forEach(() => {
        if (this.petals.length >= 40) return;
        const a = rand(0, Math.PI * 2), sp = rand(45, 135);
        const max = rand(0.42, 0.68);
        this.petals.push({
          x: x + rand(-10, 10), y: y + rand(-10, 10),
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 55,
          rot: rand(0, Math.PI * 2), vr: rand(-7, 7),
          life: max, max, color: colors[Math.floor(rand(0, colors.length))], size: rand(5, 8),
        });
      });
      this.burst(x, y, ['#FFFFFF', PAL.mintSpark, '#A9DCA8'], REDUCED ? 3 : 6, 2.0);
      this.fxRings.push({ x, y, maxR: RULE_CFG.lotus.radius + 14, life: 0.36, max: 0.36, color: '#A9DCA8' });
    } else if (fx === 'lotusSpawn') {
      this.burst(x, y, ['#A9DCA8', '#FFFFFF', PAL.mint], REDUCED ? 4 : 8, 2.0);
      this.fxRings.push({ x, y, maxR: RULE_CFG.lotus.radius + 10, life: 0.45, max: 0.45, color: PAL.mintSpark });
    } else if (fx === 'iceKick') this.scratches.push({ x, y, dx: (Math.random() < 0.5 ? -1 : 1) * 14, life: 0.5 });
    else if (fx === 'iceHit') this.burst(x, y, ['#FFFFFF', '#DFF3FB'], 5, 1.6);
    else if (fx === 'iceBreak') this.burst(x, y, ['#FFFFFF', '#BFE3F5', '#9ED3EC'], REDUCED ? 6 : 12, 2.6);
    else if (fx === 'vortexWarn') this.vortexWarnT = RULE_CFG.vortex.flipWarn;
    else if (fx === 'vortexFlip') {
      this.vortexWarnT = 0;
      this.fxRings.push({ x, y, maxR: 72, life: 0.42, max: 0.42, color: PAL.coral });
      this.burst(x, y, [PAL.mintSpark, PAL.blush, '#FFFFFF'], REDUCED ? 4 : 10, 2.2);
    } else if (fx === 'firefly') { this.lightPop = 0.5; this.burst(x, y, [PAL.gold, '#FFF6B0', '#FFFFFF'], REDUCED ? 6 : 14, 2.2); }
    else if (fx === 'twinSwap') this.swapT = RULE_CFG.twin.swapTime;
  }

  /** 双钩：玩家点了哪半边（表现层点击分发时调用） */
  onTwinTap(x: number): void {
    if (this.game.claws.length < 2) return;
    this.halfFlash = { left: x < CONFIG.W / 2, life: 0.22 };
  }

  /** 每帧推进特效计时（原地压缩零临时数组分配） */
  update(raw: number): void {
    this.beltWarnT = Math.max(0, this.beltWarnT - raw);
    this.vortexWarnT = Math.max(0, this.vortexWarnT - raw);
    this.swapT = Math.max(0, this.swapT - raw);
    this.lightPop = Math.max(0, this.lightPop - raw);
    if (this.scratches.length) compactInPlace(this.scratches, s => { s.life -= raw; return s.life > 0; });
    if (this.motes.length) {
      compactInPlace(this.motes, m => {
        m.life -= raw; m.x += m.vx * raw; m.y += m.vy * raw; m.vy += 120 * raw;
        return m.life > 0;
      });
    }
    if (this.petals.length) {
      compactInPlace(this.petals, p => {
        p.life -= raw; p.x += p.vx * raw; p.y += p.vy * raw; p.vy += 150 * raw; p.rot += p.vr * raw;
        return p.life > 0;
      });
    }
    if (this.fxRings.length) compactInPlace(this.fxRings, r => { r.life -= raw; return r.life > 0; });
    if (this.halfFlash) {
      this.halfFlash.life -= raw;
      if (this.halfFlash.life <= 0) this.halfFlash = null;
    }
    // 冰面：正在滑动的物品身后留下擦痕
    const g = this.game;
    if (g.rule('ice') && !REDUCED) {
      for (let i = 0; i < g.items.length; i++) {
        const it = g.items[i];
        if (it.state === 'pond' && it.sliding && Math.random() < 0.5 && this.scratches.length < 40) {
          this.scratches.push({ x: it.x, y: it.y + it.r * 0.6, dx: -Math.sign(it.sx) * 10, life: 0.45 });
        }
      }
    }
  }

  /* ============================== 物品下层 ============================== */
  /** 画在池塘物品下面的：水道、漩涡水纹、冰面、半屏点击闪光 */
  drawUnder(): void {
    const g = this.game;
    if (g.beltLanes.length) this.drawBelt();
    if (g.rule('vortex')) this.drawVortex();
    if (g.rule('ice')) this.drawIceFloor();
    if (this.halfFlash) this.drawHalfFlash();
  }

  /** 传送带：每条水道一条浅色水纹带，带上一排顺流移动的小箭头 */
  private drawBelt(): void {
    const { ctx, game } = this;
    const P = CONFIG.pond;
    const speed = game.rule('belt') ? ruleLv(game.rule('belt')!, RULE_CFG.belt.speed) : 30;
    const blink = this.beltWarnT > 0 && !REDUCED ? 0.4 + 0.6 * Math.abs(Math.sin(this.beltWarnT * 14)) : 1;
    ctx.pushClip(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
    game.beltLanes.forEach((y, i) => {
      const dir = game.beltDirs[i] ?? 1;
      ctx.save();
      ctx.globalAlpha = 0.48;
      ctx.roundRect(P.x0 + 4, y - 22, P.x1 - P.x0 - 8, 44, 18);
      ctx.fillStyle = '#DDF5EE'; ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = '#81B9AE'; ctx.stroke();
      ctx.restore();
      // 顺流小箭头
      const step = 46;
      const off = REDUCED ? 0 : ((game.pondT * speed * dir) % step + step) % step;
      ctx.save();
      ctx.globalAlpha = 0.55 * blink;
      ctx.strokeStyle = this.beltWarnT > 0 ? PAL.coral : PAL.mintDeep;
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      const arrowCount = Math.ceil((P.x1 - P.x0) / step) + 2;
      for (let k = 0; k < arrowCount; k++) {
        const x = P.x0 - step + k * step + off;
        ctx.moveTo(x - 4 * dir, y - 4); ctx.lineTo(x + 2 * dir, y); ctx.lineTo(x - 4 * dir, y + 4);
      }
      ctx.stroke();
      ctx.restore();
    });
    ctx.popClip();
  }

  /** 漩涡：双椭圆浅青/粉水纹虚线环与随 vortexDir 流动的小箭头，Boss 反转前 1s 高亮预警 */
  private drawVortex(): void {
    const { ctx, game } = this;
    const vortex = game.rule('vortex');
    if (!vortex) return;
    const P = CONFIG.pond;
    const { cx, cy, outerRx, outerRy, innerRx, innerRy } = RULE_CFG.vortex;
    const warn = this.vortexWarnT > 0;
    const blink = warn && !REDUCED ? 0.45 + 0.55 * Math.abs(Math.sin(this.vortexWarnT * 14)) : 1;
    ctx.pushClip(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);

    // 漩涡中心柔和水涡纹
    ctx.save();
    ctx.globalAlpha = 0.24;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(cx, cy, 20, 14, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy, 9, 6, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    const rings: { rx: number; ry: number; spd: number; trackColor: string; dashColor: string; arrowColor: string; dash: number[]; count: number }[] = [
      {
        rx: outerRx, ry: outerRy,
        spd: ruleLv(vortex, RULE_CFG.vortex.outerSpd) * game.vortexDir,
        trackColor: '#FFF2C6', dashColor: '#FFE29B', arrowColor: '#E8BD69', dash: [8, 6], count: 6,
      },
      {
        rx: innerRx, ry: innerRy,
        spd: ruleLv(vortex, RULE_CFG.vortex.innerSpd) * game.vortexDir,
        trackColor: '#FFF2C6', dashColor: '#FFE29B', arrowColor: '#E8BD69', dash: [6, 5], count: 4,
      },
    ];

    rings.forEach(({ rx, ry, spd, trackColor, dashColor, arrowColor, dash, count }) => {
      ctx.save();
      ctx.globalAlpha = 0.39;
      ctx.strokeStyle = trackColor;
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();

      ctx.globalAlpha = 0.83;
      ctx.setLineDash(dash);
      ctx.strokeStyle = warn ? PAL.coral : dashColor;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      const dir = Math.sign(spd) || 1;
      const offset = REDUCED ? 0 : game.pondT * spd;
      ctx.save();
      ctx.globalAlpha = (warn ? 0.95 : 0.78) * blink;
      ctx.strokeStyle = warn ? PAL.coral : arrowColor;
      ctx.lineWidth = warn ? 2.6 : 2.1;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let k = 0; k < count; k++) {
        const a = (Math.PI * 2 * k) / count + offset;
        const px = cx + Math.cos(a) * rx;
        const py = cy + Math.sin(a) * ry;
        const ang = Math.atan2(ry * Math.cos(a) * dir, -rx * Math.sin(a) * dir);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(-4, -4); ctx.lineTo(3, 0); ctx.lineTo(-4, 4);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    });

    ctx.popClip();
  }

  /** 冰面：几道斜向反光 + 滑动擦痕 */
  private drawIceFloor(): void {
    const { ctx, game } = this;
    const P = CONFIG.pond;
    ctx.pushClip(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#E4F5FC';
    ctx.fillRect(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    const drift = REDUCED ? 0 : (game.pondT * 6) % 96;
    ctx.beginPath();
    [-1, 0, 1, 2, 3].forEach(k => {
      const x = P.x0 + 20 + k * 96 + drift;
      ctx.moveTo(x, P.y0 + 30); ctx.lineTo(x - 40, P.y0 + 110);
      ctx.moveTo(x + 14, P.y0 + 40); ctx.lineTo(x - 6, P.y0 + 80);
      // 下半池补充柔和冰面反光，避免只有上半屏反光
      ctx.moveTo(x + 48, P.y0 + 152); ctx.lineTo(x + 12, P.y0 + 224);
    });
    ctx.stroke();
    ctx.restore();
    // 擦痕：白色短弧线，越旧越淡
    this.scratches.forEach(s => {
      ctx.save();
      ctx.globalAlpha = clamp01(s.life / 0.45) * 0.8;
      ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + s.dx, s.y + 1);
      ctx.stroke();
      ctx.restore();
    });
    ctx.popClip();
  }

  /** 双钩：点击的那半边池塘短暂提亮 */
  private drawHalfFlash(): void {
    const { ctx } = this;
    const f = this.halfFlash;
    if (!f) return;
    const P = CONFIG.pond;
    const mid = CONFIG.W / 2;
    ctx.save();
    ctx.globalAlpha = clamp01(f.life / 0.22) * 0.22;
    ctx.fillStyle = '#FFFFFF';
    ctx.roundRect(f.left ? P.x0 + 2 : mid, P.y0 + 2, (f.left ? mid - P.x0 : P.x1 - mid) - 2, P.y1 - P.y0 - 4, 12);
    ctx.fill();
    ctx.restore();
  }

  /* ============================== 物品上层 ============================== */
  /** 画在单只物品上面的：冰封冰块（renderer.drawItem 在团子画完后调用，原点 = 物品中心） */
  drawItemOverlay(it: PondItem): void {
    if (!it.frozen) return;
    const { ctx, game } = this;
    const r = it.r * 1.18;
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.roundRect(-r, -r, r * 2, r * 2, r * 0.35);
    ctx.fillStyle = '#CDEBF7'; ctx.fill();
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 2; ctx.strokeStyle = '#7FB9D6'; ctx.stroke();
    // 冰面高光
    ctx.globalAlpha = REDUCED ? 0.7 : 0.5 + 0.3 * Math.sin(game.pondT * 2 + it.phase);
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-r * 0.6, -r * 0.2); ctx.lineTo(-r * 0.2, -r * 0.62);
    ctx.moveTo(-r * 0.25, r * 0.05); ctx.lineTo(r * 0.05, -r * 0.25);
    ctx.stroke();
    ctx.restore();
  }

  drawNight(): void {
    const { ctx, game } = this;
    const night = game.rule('night');
    if (!night) return;
    const P = CONFIG.pond;
    const dark = 0.86 * (1 - game.lightK);
    if (dark > 0.01) {
      const beam = ruleLv(night, RULE_CFG.night.beam);
      const left = P.x0 + 2, right = P.x1 - 2;
      const top = P.y0 + 2, bottom = P.y1 - 2;
      ctx.save();
      const xAt = (x: number) => Math.max(left, Math.min(right, x));
      const centers = game.claws.map((cl, i) => i === 0 ? game.beamX : cl.x).sort((a, b) => a - b);
      ctx.fillStyle = NIGHT_INK;
      ctx.globalAlpha = dark * .24;
      ctx.fillRect(left, top, right - left, bottom - top);
      const near = beam * .36;
      const yAt = (half: number) => top + (bottom - top) * (half - near) / (beam - near);
      ctx.globalAlpha = dark * .82;
      ctx.beginPath();
      for (let i = 0; i <= centers.length; i++) {
        const a = centers[i - 1], b = centers[i];
        const from = (half: number) => i === 0 ? left : xAt(a + half);
        const to = (half: number) => i === centers.length ? right : xAt(b - half);
        const cuts = [near, left - a, right - a, b - left, b - right, (b - a) / 2, beam]
          .filter(half => half >= near && half <= beam).sort((a, b) => a - b);
        for (let j = 1; j < cuts.length; j++) {
          const lo = cuts[j - 1], hi = cuts[j];
          if (lo === hi || to(lo) <= from(lo)) continue;
          ctx.moveTo(from(lo), yAt(lo));
          ctx.lineTo(to(lo), yAt(lo));
          ctx.lineTo(to(hi), yAt(hi));
          ctx.lineTo(from(hi), yAt(hi));
          ctx.closePath();
        }
      }
      ctx.fill();
      ctx.restore();
    }
    if (this.lightPop > 0) {
      ctx.save();
      ctx.globalAlpha = (this.lightPop / 0.5) * 0.35;
      ctx.fillStyle = '#FFF6B0';
      ctx.roundRect(P.x0 + 2, P.y0 + 2, P.x1 - P.x0 - 4, P.y1 - P.y0 - 4, 14);
      ctx.fill();
      ctx.restore();
    }
  }

  /** 萤火虫本体（原点 = 物品中心）：底层呼吸光晕 + 精绘萤火虫精灵 + 金星点缀 */
  drawFirefly(r: number, phase: number): void {
    const { ctx, game } = this;
    const k = REDUCED ? 1 : 0.78 + 0.22 * Math.sin(game.pondT * 6 + phase);
    const flap = REDUCED ? 0 : Math.sin(game.pondT * 16 + phase);
    const scale = r / REF_R;
    ctx.save();
    ctx.globalAlpha = 0.5 * k;
    ctx.sprite('fx/clock-glow', { scale: scale * (0.76 + 0.14 * k) });
    ctx.restore();
    ctx.save();
    ctx.scale(1 + flap * 0.045, 1 - flap * 0.03);
    ctx.sprite('items/firefly', { scale });
    ctx.restore();
    ctx.save();
    ctx.translate(r * 0.5, r * 0.6);
    ctx.sprite('fx/sparkle-gold', { scale: r * 0.32 / 8 });
    ctx.restore();
  }

  /** 画在最上层的：荷叶遮掩、粒子与叶瓣、双钩交换提示、教学提示 */
  drawOver(): void {
    const { ctx, game } = this;
    if (game.lotusLeaves.length > 0) this.drawLotus();
    this.fxRings.forEach(r => {
      const k = 1 - clamp01(r.life / r.max);
      ctx.save();
      ctx.globalAlpha = (1 - k) * 0.72;
      ctx.beginPath(); ctx.arc(r.x, r.y, 12 + k * r.maxR, 0, 7);
      ctx.lineWidth = 3 * (1 - k) + 1;
      ctx.strokeStyle = r.color;
      ctx.stroke();
      ctx.restore();
    });
    this.motes.forEach(m => {
      ctx.save();
      ctx.globalAlpha = clamp01(m.life / m.max);
      ctx.beginPath(); ctx.arc(m.x, m.y, m.size, 0, 7);
      ctx.fillStyle = m.color; ctx.fill();
      ctx.restore();
    });
    this.petals.forEach(p => {
      ctx.save();
      ctx.globalAlpha = clamp01(p.life / p.max);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.56, 0, 0, 7);
      ctx.fillStyle = p.color; ctx.fill();
      ctx.lineWidth = 1.1; ctx.strokeStyle = PAL.line; ctx.stroke();
      ctx.restore();
    });
    if (this.swapT > 0 && game.claws.length === 2) {
      ctx.save();
      ctx.globalAlpha = clamp01(this.swapT / RULE_CFG.twin.swapTime);
      ctx.strokeStyle = PAL.coral; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      // 放在滑轨下方空白处，避免被顶部 HUD 卡片遮住
      const y = PLAY_RAIL_Y + 20;
      const [a, b] = RULE_CFG.twin.centers;
      ctx.beginPath();
      ctx.moveTo(a + 10, y); ctx.lineTo(b - 10, y);
      ctx.moveTo(a + 18, y - 6); ctx.lineTo(a + 10, y); ctx.lineTo(a + 18, y + 6);
      ctx.moveTo(b - 18, y - 6); ctx.lineTo(b - 10, y); ctx.lineTo(b - 18, y + 6);
      ctx.stroke();
      ctx.restore();
    }
    if (game.ruleFirst && game.scene === 'play' && !game.intro && game.groupsDone === 0) this.drawTeach();
  }

  /** 统计槽内恰好已有 2 只的团子 ID（复用成员 Map/Set，零帧分配） */
  private pairWantedSet(): Set<ItemId> {
    const counts = this.wantedCounts;
    const wanted = this.wantedSet;
    counts.clear();
    wanted.clear();
    const tray = this.game.tray;
    for (let i = 0; i < tray.length; i++) {
      const it = tray[i];
      if (it) counts.set(it.typeId, (counts.get(it.typeId) ?? 0) + 1);
    }
    let hasPair = false;
    counts.forEach((n, id) => { if (id !== 'wild' && n === 2) { wanted.add(id); hasPair = true; } });
    if (hasPair || (counts.get('wild') ?? 0) >= 2) wanted.add('wild');
    return wanted;
  }

  /** 荷叶遮掩：拆成「全部阴影 → 全部荷叶精灵 → 全部叶上提示色点/虚线环」三趟绘制，消除逐叶合批打断 */
  private drawLotus(): void {
    const { ctx, game } = this;
    const leaves = game.lotusLeaves;
    if (!leaves.length) return;
    const P = CONFIG.pond;
    const pairWanted = this.pairWantedSet();
    const buf = this.lotusBuf;
    buf.length = 0;
    const items = game.items;
    for (let idx = 0; idx < leaves.length; idx++) {
      const leaf = leaves[idx];
      let peek: PondItem | null = null;
      let hasWanted = false;
      for (let j = 0; j < items.length; j++) {
        const it = items[j];
        if (it.state !== 'pond') continue;
        if (Math.hypot(it.x - leaf.x, it.y - leaf.y) <= leaf.r) {
          if (!peek) peek = it;
          if (!hasWanted && pairWanted.has(it.typeId)) hasWanted = true;
        }
      }
      const wigglePhase = (game.pondT + idx * 1.15) % 2.6;
      const wiggling = peek !== null && wigglePhase < 0.72;
      const jx = wiggling && !REDUCED ? Math.sin(game.pondT * 28 + idx) * 1.4 : 0;
      const lx = leaf.x + jx, ly = leaf.y;
      const rot = (REDUCED ? 0 : Math.sin(game.pondT * 1.3 + idx * 1.6) * 0.09) + idx * 0.85 + (leaf.ring >= 0 ? leaf.angle * 0.25 : 0);
      buf.push({ leaf, lx, ly, rot, peek: wiggling || REDUCED ? peek : null, hasWanted });
    }
    ctx.pushClip(P.x0, P.y0, P.x1 - P.x0, P.y1 - P.y0);

    // 1) 统一阴影层（单 Graphics 合批）
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = PAL.line;
    for (let i = 0; i < buf.length; i++) {
      const info = buf[i];
      ctx.beginPath(); ctx.arc(info.lx, info.ly + 4, info.leaf.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    // 2) 统一荷叶精灵层（单图集连续合批）
    for (let i = 0; i < buf.length; i++) {
      const info = buf[i];
      ctx.save();
      ctx.translate(info.lx, info.ly);
      ctx.rotate(info.rot);
      ctx.sprite('items/lotus-leaf', { scale: info.leaf.r / RULE_CFG.lotus.radius });
      ctx.restore();
    }

    // 3) 统一前景提示层（叶下微抖色点 + 差一珊瑚红虚线环）
    for (let i = 0; i < buf.length; i++) {
      const info = buf[i];
      if (info.peek) {
        const peek = info.peek;
        const ang = Math.atan2(peek.y - info.leaf.y, peek.x - info.leaf.x) || -0.6;
        const px = info.lx + Math.cos(ang) * (info.leaf.r - 2);
        const py = info.ly + Math.sin(ang) * (info.leaf.r - 2);
        const dotColor = (peek.type.kind === 'doll' ? DOLL_COLOR[peek.typeId as DollId] : undefined)
          ?? (peek.type.kind === 'puffer' ? PAL.danger : peek.type.kind === 'rock' ? PAL.ink2 : PAL.gold);
        ctx.save();
        ctx.globalAlpha = REDUCED ? 0.85 : 0.7 + 0.3 * Math.abs(Math.sin(game.pondT * 12));
        ctx.beginPath(); ctx.arc(px, py, 4.6, 0, 7);
        ctx.fillStyle = dotColor; ctx.fill();
        ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.line; ctx.stroke();
        ctx.restore();
      }
      if (info.hasWanted) {
        const pulse = REDUCED ? 0 : Math.sin(game.pondT * 6) * 1.8;
        ctx.save();
        ctx.globalAlpha = 0.82;
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = PAL.coral;
        ctx.lineWidth = 2.1;
        ctx.beginPath(); ctx.arc(info.lx, info.ly, info.leaf.r + 4 + pulse, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }
    ctx.popClip();
  }

  /** 本章第一关的教学提示：第一组消除之前一直显示 */
  private drawTeach(): void {
    const { ctx, game } = this;
    const id = game.rules[0]?.id;
    const bob = REDUCED ? 0 : Math.sin(game.pondT * 5) * 3;
    ctx.save();
    ctx.strokeStyle = PAL.coral; ctx.fillStyle = PAL.coral; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (id === 'belt') {
      // 上层水道的空隙上方画向下箭头：找最上层水道里离钩子最近的一段空当，避开左上规则胶囊
      const top = game.items.filter(it => it.state === 'pond' && it.lane === 0).map(it => it.x).sort((a, b) => a - b);
      const P = CONFIG.pond;
      const gaps = top.slice(1).map((x, i) => ({ mid: (x + top[i]) / 2, w: x - top[i] })).filter(g2 => g2.w >= 50 && g2.mid > P.x0 + 20 && g2.mid < P.x1 - 20);
      const best = gaps.sort((a, b) => b.w - a.w)[0];
      if (best) {
        const y = Math.max(P.y0 + 34, (game.beltLanes[0] ?? P.y0 + 40) - 24) + bob;
        ctx.beginPath(); ctx.moveTo(best.mid, y - 14); ctx.lineTo(best.mid, y);
        ctx.moveTo(best.mid - 7, y - 7); ctx.lineTo(best.mid, y); ctx.lineTo(best.mid + 7, y - 7);
        ctx.stroke();
      }
    } else if (id === 'lotus') {
      // 荷叶教学：指向最靠上/居中的荷叶，提示先下钩掀开荷叶；若靠近池塘上沿则翻转到荷叶下方，避免与左上规则胶囊重叠
      const leaf = [...game.lotusLeaves].sort((a, b) => a.y - b.y)[0];
      if (leaf) {
        ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.arc(leaf.x, leaf.y, leaf.r + 6 + bob * 0.4, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
        const placeBelow = leaf.y - leaf.r - 36 < CONFIG.pond.y0 + 14;
        if (placeBelow) {
          const ay = leaf.y + leaf.r + 10 - bob;
          ctx.beginPath(); ctx.moveTo(leaf.x, ay + 14); ctx.lineTo(leaf.x, ay);
          ctx.moveTo(leaf.x - 6, ay + 6); ctx.lineTo(leaf.x, ay); ctx.lineTo(leaf.x + 6, ay + 6);
          ctx.stroke();
          ctx.roundRect(leaf.x - 28, ay + 15, 56, 18, 9);
          ctx.fillStyle = PAL.paper; ctx.fill();
          ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.coral; ctx.stroke();
          ctx.text('先掀荷叶', leaf.x, ay + 24.5, { size: 10.5, weight: 800, color: PAL.coral });
        } else {
          const ay = leaf.y - leaf.r - 10 + bob;
          ctx.beginPath(); ctx.moveTo(leaf.x, ay - 14); ctx.lineTo(leaf.x, ay);
          ctx.moveTo(leaf.x - 6, ay - 6); ctx.lineTo(leaf.x, ay); ctx.lineTo(leaf.x + 6, ay - 6);
          ctx.stroke();
          ctx.roundRect(leaf.x - 28, ay - 33, 56, 18, 9);
          ctx.fillStyle = PAL.paper; ctx.fill();
          ctx.lineWidth = 1.4; ctx.strokeStyle = PAL.coral; ctx.stroke();
          ctx.text('先掀荷叶', leaf.x, ay - 23.5, { size: 10.5, weight: 800, color: PAL.coral });
        }
      }
    } else if (id === 'ice') {
      // 第一块挡在团子上方的石头旁边：「擦这里」虚线圈 + 侧推小箭头
      const rock = game.items.find(it => it.state === 'pond' && it.type.kind === 'rock'
        && game.items.some(o => o.type.kind === 'doll' && o.state === 'pond' && o.y > it.y && Math.abs(o.x - it.x) < 26));
      if (rock) {
        const side = rock.x + rock.r + 24 < CONFIG.pond.x1 ? 1 : -1;
        const x = rock.x + side * (rock.r + 13);
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(x, rock.y, 10 + bob * 0.6, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
        ctx.text('擦边', x, rock.y - 16, { size: 10, weight: 800, color: PAL.coral });
      }
    } else if (id === 'vortex') {
      // 漩涡教学：外圈高亮引导弧与运动方向箭头
      const { cx, cy, outerRx, outerRy } = RULE_CFG.vortex;
      const a0 = REDUCED ? -Math.PI / 2 : -Math.PI / 2 + game.pondT * 0.6 * game.vortexDir;
      const span = 0.55 * game.vortexDir;
      ctx.beginPath();
      ctx.ellipse(cx, cy, outerRx + 5, outerRy + 5, 0, a0, a0 + span, game.vortexDir < 0);
      ctx.stroke();
      const head = a0 + span;
      const hx = cx + Math.cos(head) * (outerRx + 5);
      const hy = cy + Math.sin(head) * (outerRy + 5);
      const ang = Math.atan2((outerRy + 5) * Math.cos(head) * game.vortexDir, -(outerRx + 5) * Math.sin(head) * game.vortexDir);
      ctx.save();
      ctx.translate(hx, hy); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(-5, -4); ctx.lineTo(3, 0); ctx.lineTo(-5, 4); ctx.stroke();
      ctx.restore();
      ctx.text('预判公转', cx, cy - outerRy - 14 + bob * 0.4, { size: 10, weight: 800, color: PAL.coral });
    } else if (id === 'night') {
      // 夜晚教学：给池中萤火虫套一圈金色呼吸提示圈，引导先抓萤火虫照亮池塘
      const ff = game.items.find(it => it.state === 'pond' && it.type.kind === 'firefly');
      if (ff && game.lightT <= 0) {
        ctx.strokeStyle = PAL.gold;
        ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.arc(ff.x, ff.y, ff.r + 10 + bob * 0.5, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
        ctx.text('抓它照亮', ff.x, ff.y - ff.r - 16, { size: 10, weight: 800, color: PAL.gold });
      }
    } else if (id === 'twin') {
      // 左右半屏各一个小提示圆点（放在池内上部，避开顶部规则胶囊和滑轨）
      const P = CONFIG.pond;
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(CONFIG.W / 2, P.y0 + 14); ctx.lineTo(CONFIG.W / 2, P.y1 - 14); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      [CONFIG.W * 0.25, CONFIG.W * 0.75].forEach((x, k) => {
        const on = Math.floor(game.pondT * 1.2) % 2 === k;
        ctx.globalAlpha = on ? 0.9 : 0.35;
        ctx.beginPath(); ctx.arc(x, P.y0 + 28 + (on ? bob : 0), 7, 0, 7); ctx.fill();
      });
    }
    ctx.restore();
  }


  /** 一小团粒子 */
  private burst(x: number, y: number, colors: string[], n: number, size: number): void {
    Array.from({ length: n }).forEach(() => {
      if (this.motes.length > 80) return;
      const a = rand(0, Math.PI * 2), sp = rand(40, 130);
      this.motes.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: rand(0.3, 0.6), max: 0.6,
        color: colors[Math.floor(rand(0, colors.length))], size: rand(size * 0.6, size * 1.3),
      });
    });
  }

  /** 规则标签上的当前状态提示 */
  hint(id: RuleId): string {
    const g = this.game;
    const r = g.rule(id);
    if (!r) return '';
    if (id === 'belt') return r.boss ? `${Math.ceil(g.beltFlipT)} 秒后反向` : '等上层空出来再放钩';
    if (id === 'lotus') {
      if (g.lotusLeaves.length > 0) return `剩余 ${g.lotusLeaves.length} 片荷叶`;
      return r.boss ? `${Math.ceil(g.lotusSpawnT)} 秒后补叶` : '荷叶已全部掀开';
    }
    if (id === 'ice') return g.items.some(it => it.frozen) ? '还有团子被冻住' : '擦边能把东西推开';
    if (id === 'vortex') {
      if (r.boss) return `${Math.ceil(g.vortexFlipT)} 秒后反转`;
      return g.vortexDir > 0 ? '外顺内逆旋转中' : '外逆内顺旋转中';
    }
    if (id === 'night') return g.lightT > 0 ? `照亮中 ${Math.ceil(g.lightT)} 秒` : '团子会时不时闪光';
    return r.boss && RULE_CFG.twin.swap ? `${Math.ceil(g.twinSwapT)} 秒后交换` : '左右半屏各放一钩';
  }

  /** 规则说明（开局弹框一行） */
  static desc(id: RuleId, boss: boolean): string {
    return boss ? `${RULES[id].desc}；Boss：${RULES[id].bossDesc}` : RULES[id].desc;
  }
}
