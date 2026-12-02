/**
 * 章节规则的表现层：传送带水道、冰面反光与擦痕、冰封冰块、夜色遮罩与光柱、萤火虫、双钩点击提示、教学提示
 *
 * 约定：
 *  - 只读 ClawGame 的状态，不改逻辑；规则特效事件（type: 'rule'）由 renderer 转发到 onRuleFx
 *  - 全部用 Ctx2D 的矢量路径和已有精灵（fx/sparkle-gold 等）画，不需要新导出素材
 *  - Ctx2D 不支持渐变、合成模式和任意形状裁剪：夜色遮罩用「竖条拼接」挖出光柱，亮着的物品在遮罩上再画一遍
 */
import type { Ctx2D } from './ctx2d';
import { CONFIG, RULE_CFG, RULES, ruleLv } from '../core/game-core';
import type { ClawGame, PondItem, RuleId, RuleFx } from '../core/game-core';
import { PAL } from './theme';
import { clamp01, rand, REDUCED } from './ease';

/** 规则在标签、胶囊、规则卡上的代表色 */
export const RULE_COLOR: Record<RuleId, string> = {
  belt: '#9FD6CC', lotus: '#A9DCA8', ice: '#BFE3F5', vortex: '#F7B7C4', night: '#7C78B8', twin: '#FFB3C1',
};

/** 夜色遮罩颜色 */
const NIGHT_INK = '#2E2A55';

/** 一条短暂的冰面擦痕 */
interface Scratch { x: number; y: number; dx: number; life: number }
/** 一颗冰碴 / 萤火光点 */
interface Mote { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
/** 双钩点击时对应半屏的闪光 */
interface HalfFlash { left: boolean; life: number }

/** 规则表现层（由 Renderer 持有，在画池塘物品前后各调用一次） */
export class RuleView {
  private scratches: Scratch[] = [];
  private motes: Mote[] = [];
  private halfFlash: HalfFlash | null = null;
  /** 传送带反向预警的剩余秒数（箭头闪烁） */
  private beltWarnT = 0;
  /** 双钩交换时滑轨上的提示剩余秒数 */
  private swapT = 0;
  /** 萤火虫照亮瞬间的全屏柔光 */
  private lightPop = 0;

  constructor(private readonly ctx: Ctx2D, private readonly game: ClawGame) {}

  /** 新开一关：清空残留特效 */
  reset(): void {
    this.scratches = []; this.motes = []; this.halfFlash = null;
    this.beltWarnT = 0; this.swapT = 0; this.lightPop = 0;
  }

  /** 规则特效事件 */
  onRuleFx(fx: RuleFx, x: number, y: number): void {
    if (fx === 'beltWarn') this.beltWarnT = RULE_CFG.belt.flipWarn;
    else if (fx === 'iceKick') this.scratches.push({ x, y, dx: (Math.random() < 0.5 ? -1 : 1) * 14, life: 0.5 });
    else if (fx === 'iceHit') this.burst(x, y, ['#FFFFFF', '#DFF3FB'], 5, 1.6);
    else if (fx === 'iceBreak') this.burst(x, y, ['#FFFFFF', '#BFE3F5', '#9ED3EC'], REDUCED ? 6 : 12, 2.6);
    else if (fx === 'firefly') { this.lightPop = 0.5; this.burst(x, y, [PAL.gold, '#FFF6B0', '#FFFFFF'], REDUCED ? 6 : 14, 2.2); }
    else if (fx === 'twinSwap') this.swapT = RULE_CFG.twin.swapTime;
  }

  /** 双钩：玩家点了哪半边（表现层点击分发时调用） */
  onTwinTap(x: number): void {
    if (this.game.claws.length < 2) return;
    this.halfFlash = { left: x < CONFIG.W / 2, life: 0.22 };
  }

  /** 每帧推进特效计时 */
  update(raw: number): void {
    this.beltWarnT = Math.max(0, this.beltWarnT - raw);
    this.swapT = Math.max(0, this.swapT - raw);
    this.lightPop = Math.max(0, this.lightPop - raw);
    this.scratches.forEach(s => { s.life -= raw; });
    this.scratches = this.scratches.filter(s => s.life > 0);
    this.motes.forEach(m => { m.life -= raw; m.x += m.vx * raw; m.y += m.vy * raw; m.vy += 120 * raw; });
    this.motes = this.motes.filter(m => m.life > 0);
    if (this.halfFlash) {
      this.halfFlash.life -= raw;
      if (this.halfFlash.life <= 0) this.halfFlash = null;
    }
    // 冰面：正在滑动的物品身后留下擦痕
    const g = this.game;
    if (g.rule('ice') && !REDUCED) {
      g.items.forEach(it => {
        if (it.state === 'pond' && it.sliding && Math.random() < 0.5 && this.scratches.length < 40) {
          this.scratches.push({ x: it.x, y: it.y + it.r * 0.6, dx: -Math.sign(it.sx) * 10, life: 0.45 });
        }
      });
    }
  }

  /* ============================== 物品下层 ============================== */
  /** 画在池塘物品下面的：水道、冰面、半屏点击闪光 */
  drawUnder(): void {
    const g = this.game;
    if (g.beltLanes.length) this.drawBelt();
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
      ctx.globalAlpha = 0.28;
      ctx.roundRect(P.x0 + 4, y - 22, P.x1 - P.x0 - 8, 44, 18);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.restore();
      // 顺流小箭头
      const step = 46;
      const off = REDUCED ? 0 : ((game.pondT * speed * dir) % step + step) % step;
      ctx.save();
      ctx.globalAlpha = 0.55 * blink;
      ctx.strokeStyle = this.beltWarnT > 0 ? PAL.coral : PAL.mintDeep;
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      Array.from({ length: Math.ceil((P.x1 - P.x0) / step) + 2 }, (_, k) => P.x0 - step + k * step + off).forEach(x => {
        ctx.moveTo(x - 4 * dir, y + 27 - 4); ctx.lineTo(x + 2 * dir, y + 27); ctx.lineTo(x - 4 * dir, y + 27 + 4);
      });
      ctx.stroke();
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

  /** 画在所有池塘物品上面、钩子下面的：夜色遮罩（返回需要在遮罩上重画的亮物品） */
  drawNight(items: PondItem[], redraw: (it: PondItem) => void): void {
    const { ctx, game } = this;
    const night = game.rule('night');
    if (!night) return;
    const P = CONFIG.pond;
    const dark = 0.86 * (1 - game.lightK);
    // 池塘四角圆角（半径 14）：收束夜色竖条上下沿，防止直角探出圆角池框
    const cornerInset = (x: number) => {
      const d = Math.min(x - (P.x0 + 2), (P.x1 - 2) - x);
      return d < 14 ? 14 - Math.sqrt(Math.max(0, 196 - (14 - d) ** 2)) : 0;
    };
    const topY = (x: number) => P.y0 + 2 + cornerInset(x);
    const botY = (x: number) => P.y1 - 2 - cornerInset(x);
    if (dark > 0.01) {
      const beam = ruleLv(night, RULE_CFG.night.beam);
      // 光柱：遮罩按竖条拼，6 档透明度让光柱边缘过渡更柔和
      const step = 5;
      const xStart = P.x0 + 2;
      const xEnd = P.x1 - 2;
      const cols = Math.ceil((xEnd - xStart) / step);
      ctx.save();
      ctx.fillStyle = NIGHT_INK;
      const levels = [1, 0.84, 0.64, 0.42, 0.22, 0.08];
      levels.forEach((lvAlpha, li) => {
        ctx.globalAlpha = dark * lvAlpha;
        ctx.beginPath();
        for (let c = 0; c < cols; c++) {
          const x0 = xStart + c * step;
          const x1 = Math.min(xEnd, x0 + step);
          const cx = (x0 + x1) * 0.5;
          const d = Math.min(...game.claws.map(cl => Math.abs(cx - cl.x)));
          const k = d >= beam ? 0 : d >= beam * 0.84 ? 1 : d >= beam * 0.68 ? 2 : d >= beam * 0.5 ? 3 : d >= beam * 0.3 ? 4 : 5;
          if (k !== li) continue;
          ctx.moveTo(x0, topY(x0)); ctx.lineTo(x1, topY(x1)); ctx.lineTo(x1, botY(x1)); ctx.lineTo(x0, botY(x0));
          ctx.closePath();
        }
        ctx.fill();
      });
      // 提灯投射在水面上沿的柔暖光晕
      game.claws.forEach(cl => {
        const lx = Math.max(P.x0 + 24, Math.min(P.x1 - 24, cl.x));
        ctx.globalAlpha = dark * 0.14;
        ctx.fillStyle = '#FFF3B0';
        ctx.beginPath(); ctx.ellipse(lx, P.y0 + 18, beam * 0.72, 22, 0, 0, 7); ctx.fill();
      });
      ctx.restore();
      // 亮着的物品（自己闪光 / 槽里差一只 / 萤火虫）在遮罩上再画一遍；光柱里的本来就透出来了
      items
        .filter(it => it.state === 'pond' && game.isLit(it) && !game.claws.some(c => Math.abs(it.x - c.x) < beam * 0.45))
        .forEach(it => {
          const flash = game.flashOn(it);
          if (flash && it.type.kind !== 'firefly') {
            ctx.save();
            ctx.globalAlpha = 0.5;
            ctx.beginPath(); ctx.arc(it.x, it.y, it.r + 6, 0, 7);
            ctx.fillStyle = '#FFF2C6'; ctx.fill();
            ctx.restore();
          }
          redraw(it);
        });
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

  /** 萤火虫本体（原点 = 物品中心）：底层呼吸光晕 + 翅膀 + 发光尾巴 + 小脑袋 */
  drawFirefly(r: number, phase: number): void {
    const { ctx, game } = this;
    const k = REDUCED ? 1 : 0.7 + 0.3 * Math.sin(game.pondT * 6 + phase);
    const flap = REDUCED ? 0.5 : Math.abs(Math.sin(game.pondT * 16 + phase));
    ctx.save();
    // 呼吸光晕画在本体之下，避免盖淡萤火虫五官
    ctx.globalAlpha = 0.42 * k;
    ctx.beginPath(); ctx.arc(0, 0, r + 8 * k, 0, 7);
    ctx.fillStyle = '#FFF6B0'; ctx.fill();
    // 翅膀
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PAL.line; ctx.lineWidth = 1.4;
    [-1, 1].forEach(s => {
      ctx.beginPath(); ctx.ellipse(s * r * 0.55, -r * 0.55, r * 0.55, r * (0.25 + flap * 0.2), s * 0.6, 0, 7);
      ctx.fill(); ctx.stroke();
    });
    ctx.globalAlpha = 1;
    // 发光尾巴
    ctx.beginPath(); ctx.arc(0, r * 0.35, r * 0.62, 0, 7);
    ctx.fillStyle = '#FFE873'; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.goldDeep; ctx.stroke();
    // 头
    ctx.beginPath(); ctx.arc(0, -r * 0.3, r * 0.48, 0, 7);
    ctx.fillStyle = '#6B5A8A'; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = PAL.line; ctx.stroke();
    // 眼睛
    ctx.fillStyle = '#FFFFFF';
    [-1, 1].forEach(s => { ctx.beginPath(); ctx.arc(s * r * 0.18, -r * 0.34, r * 0.1, 0, 7); ctx.fill(); });
    ctx.restore();
    ctx.save();
    ctx.translate(r * 0.5, r * 0.6);
    ctx.sprite('fx/sparkle-gold', { scale: r * 0.32 / 8 });
    ctx.restore();
  }

  /** 画在最上层的：粒子、双钩交换提示、教学提示 */
  drawOver(): void {
    const { ctx, game } = this;
    this.motes.forEach(m => {
      ctx.save();
      ctx.globalAlpha = clamp01(m.life / m.max);
      ctx.beginPath(); ctx.arc(m.x, m.y, m.size, 0, 7);
      ctx.fillStyle = m.color; ctx.fill();
      ctx.restore();
    });
    if (this.swapT > 0 && game.claws.length === 2) {
      ctx.save();
      ctx.globalAlpha = clamp01(this.swapT / RULE_CFG.twin.swapTime);
      ctx.strokeStyle = PAL.coral; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      // 放在滑轨下方空白处，避免被顶部 HUD 卡片遮住
      const y = CONFIG.railY + 20;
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
    if (id === 'lotus') return '避开或推开漂浮荷叶';
    if (id === 'ice') return g.items.some(it => it.frozen) ? '还有团子被冻住' : '擦边能把东西推开';
    if (id === 'vortex') return '预判漩涡旋转再放钩';
    if (id === 'night') return g.lightT > 0 ? `照亮中 ${Math.ceil(g.lightT)} 秒` : '团子会时不时闪光';
    return r.boss && RULE_CFG.twin.swap ? `${Math.ceil(g.twinSwapT)} 秒后交换` : '左右半屏各放一钩';
  }

  /** 规则说明（开局弹框一行） */
  static desc(id: RuleId, boss: boolean): string {
    return boss ? `${RULES[id].desc}；Boss：${RULES[id].bossDesc}` : RULES[id].desc;
  }
}
