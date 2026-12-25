/** 舞台只读取六个座位，接收的交换状态已经更新到目标座位。 */
import type { GardenWheel } from '../core/garden-wheel';
import type { Ctx2D } from './ctx2d';
import type { GardenKit } from './garden-view';
import { clamp01, REDUCED } from './ease';
import { DESIGN_W, PAL } from './theme';
import { rounded } from './ui-shell';

const CX = DESIGN_W / 2, CY = 249, R = 112;
const STEP = Math.PI / 3;
const EDGE = '#78442F', CREAM = '#FFF8E6';
const SCENES = [
  { sky: '#A1E2F9', haze: '#EBFFEF', cloud: '#F8FEFF', far: '#9EE1C8', hill: '#8FCDA8', lawn: '#D2EA9D', bush: '#8DC773', shade: '#539568', rim: '#FFE7BA', base: '#FFA6AE' },
  { sky: '#FFA78C', haze: '#FFF4BA', cloud: '#FFF1DF', far: '#E7A27A', hill: '#D3896F', lawn: '#FFE19A', bush: '#DD9A52', shade: '#B06C40', rim: '#FFDB8F', base: '#F8B957' },
  { sky: '#363875', haze: '#A19BD9', cloud: '#978CCA', far: '#706CB0', hill: '#515B93', lawn: '#629499', bush: '#477881', shade: '#34546A', rim: '#FFE2A0', base: '#B39EE3' },
];
const PODS = ['#FF9EA7', '#9BE1D4', '#C9B6F1', '#FFDD83'];

function stroke(ctx: Ctx2D, color: string, width: number): void {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

function paint(ctx: Ctx2D, color: string, edge?: string, width = 1.4): void {
  ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  if (edge) stroke(ctx, edge, width);
}

function oval(ctx: Ctx2D, x: number, y: number, rx: number, ry: number, color: string, border?: string): void {
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
  paint(ctx, color, border);
}

function sparkle(ctx: Ctx2D, x: number, y: number, r: number, fill: string): void {
  ctx.beginPath(); ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r * .8, y); ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r * .8, y); ctx.quadraticCurveTo(x, y, x, y - r);
  paint(ctx, fill);
}

function sky(ctx: Ctx2D, theme: number): void {
  const c = SCENES[theme];
  ctx.fillStyle = c.sky; ctx.fillRect(0, 100, DESIGN_W, 305);
  for (let i = 0; i < 24; i++) {
    ctx.globalAlpha = (i + 1) / 25;
    ctx.fillStyle = c.haze; ctx.fillRect(0, 100 + i * 8, DESIGN_W, 8);
  }
  ctx.globalAlpha = 1;
  if (theme === 2) {
    for (let i = 0; i < 24; i++) sparkle(ctx, 8 + i * 237 % 358, 113 + i * 73 % 178, i % 3 === 0 ? 4 : 2, '#FFEEAB');
    ctx.beginPath(); ctx.moveTo(336, 167);
    ctx.bezierCurveTo(305, 177, 324, 219, 352, 196);
    ctx.bezierCurveTo(330, 201, 322, 180, 336, 167);
    paint(ctx, '#FFEB98');
    ctx.beginPath(); ctx.moveTo(94, 163); ctx.lineTo(129, 143);
    stroke(ctx, '#FFE9BE70', 2); sparkle(ctx, 94, 163, 7, '#FFF3A8');
  } else if (theme === 1) {
    oval(ctx, 327, 177, 38, 38, '#FFF1A655');
    oval(ctx, 327, 177, 29, 29, '#FFF4BD');
  }
  for (const [x, y, w] of [[39, 221, 32], [335, 221, 34], [84, 154, 17]]) {
    oval(ctx, x, y, w, w * .28, c.cloud);
    oval(ctx, x - w * .18, y - w * .26, w * .39, w * .39, c.cloud);
    oval(ctx, x + w * .32, y - w * .16, w * .31, w * .31, c.cloud);
  }
  ctx.save(); ctx.translate(0, -51);
  ctx.beginPath(); ctx.moveTo(0, 294); ctx.quadraticCurveTo(73, 223, 189, 296);
  ctx.quadraticCurveTo(278, 205, 375, 278); ctx.lineTo(375, 378); ctx.lineTo(0, 378); paint(ctx, c.far);
  ctx.beginPath(); ctx.moveTo(0, 303); ctx.quadraticCurveTo(128, 272, 225, 321);
  ctx.quadraticCurveTo(315, 248, 375, 308); ctx.lineTo(375, 378); ctx.lineTo(0, 378); paint(ctx, c.hill);
  ctx.fillStyle = c.lawn; ctx.fillRect(0, 368, DESIGN_W, 88);
  ctx.restore();
  for (let j = 0; j < 2; j++) {
    ctx.save();
    if (j) { ctx.translate(DESIGN_W, 0); ctx.scale(-1, 1); }
    ctx.beginPath(); ctx.moveTo(5, 159); ctx.quadraticCurveTo(49, 165, 106, 106);
    stroke(ctx, theme === 2 ? '#FDD997' : '#956042', 1.4);
    for (let i = 0; i < 5; i++) {
      const u = .1 + i * .19, x = 5 + 88 * u + 13 * u * u, y = 159 + 12 * u - 65 * u * u;
      ctx.save(); ctx.translate(x, y); ctx.rotate(-.78 * u);
      if (theme === 2) {
        oval(ctx, 0, 5, 7, 7, '#FFDA7877'); oval(ctx, 0, 5, 3.8, 4.8, '#FFF6B3');
      } else {
        ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(0, 15); ctx.lineTo(8, 0);
        paint(ctx, PODS[(i + j) % 4], '#AF7156', 1);
      }
      ctx.restore();
    }
    rounded(ctx, 3, 157, 5, 166, 2, '#FFDFAE', EDGE);
    oval(ctx, 6, 158, 5, 5, '#FFF3CB', EDGE);
    ctx.translate(0, -51);
    rounded(ctx, 0, 343, 110, 8, 2, CREAM, '#BB926F');
    for (let x = 6; x < 102; x += 23) rounded(ctx, x, 332, 12, 38, 5, CREAM, '#BB926F');
    for (const [x, y, r] of [[20, 431, 19], [44, 424, 14], [59, 441, 13]]) {
      oval(ctx, x, y, r, r, c.bush, c.shade);
      oval(ctx, x - 3, y - r * .58, r / 3, 1.8, '#FFFFFF77');
    }
    for (const [x, y] of [[18, 433], [48, 425], [78, 398]]) {
      for (let i = 0; i < 5; i++) oval(ctx, x + 4 * Math.sin(i * 1.257), y + 4 * Math.cos(i * 1.257), 3.2, 3.2, CREAM);
      oval(ctx, x, y, 2.6, 2.6, '#FFAD41');
    }
    ctx.restore();
  }
}

function frame(ctx: Ctx2D, theme: number): void {
  const c = SCENES[theme];
  oval(ctx, CX, 393, 112, 9, '#63353336');
  rounded(ctx, 83, 381, 209, 16, 8, c.base, EDGE, 1.7);
  rounded(ctx, 90, 383, 195, 3.5, 1.7, '#FFFCEBA8');
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(CX + side * 69, 384);
    stroke(ctx, EDGE, 17); stroke(ctx, '#EFA66E', 13); stroke(ctx, '#FFCF92', 9);
    oval(ctx, CX + side * 91, 389, 4.2, 3.7, PAL.butter, '#C5804C');
  }
  oval(ctx, CX, CY, R, R, '#FFF1DB28', EDGE);
  stroke(ctx, EDGE, 11.5); stroke(ctx, c.rim, 8.5); stroke(ctx, '#FFF9E6', 4);
}

function hub(ctx: Ctx2D, kit: GardenKit, theme: number): void {
  oval(ctx, CX, CY + 2, 30, 30, '#C69066', EDGE);
  oval(ctx, CX, CY, 30, 30, CREAM, EDGE);
  oval(ctx, CX, CY, 25, 25, '#FFE6CF', '#EDB781');
  if (theme === 0) {
    ctx.beginPath(); ctx.moveTo(CX, CY + 17);
    ctx.bezierCurveTo(CX - 30, CY - 4, CX - 13, CY - 14, CX, CY - 10);
    ctx.bezierCurveTo(CX + 13, CY - 14, CX + 30, CY - 4, CX, CY + 17);
    paint(ctx, '#FF7D88', EDGE);
    for (const dx of [-6, 0, 6]) oval(ctx, CX + dx, CY + (dx ? 0 : 6), 1.2, 2.1, CREAM);
    kit.starPath(CX, CY - 10, 9, .64); paint(ctx, '#89C57B', '#608651');
  } else {
    kit.starPath(CX, CY, 19, theme === 1 ? .75 : .58); paint(ctx, '#FFD366', '#B47438');
    oval(ctx, CX - 3, CY - 5, 3, 2, CREAM);
  }
}

/** 屏幕坐标与点选判定共用，从正上方按顺时针编号。 */
export function wheelSeat(i: number): { x: number; y: number } {
  return { x: CX + R * Math.sin(i * STEP), y: CY - R * Math.cos(i * STEP) };
}

const seats = Array.from({ length: 6 }, (_, i) => wheelSeat(i));

function stage(ctx: Ctx2D, kit: GardenKit, theme: number): void {
  sky(ctx, theme);
  frame(ctx, theme);
  for (let i = 0; i < seats.length; i++) {
    const { x, y } = seats[i];
    ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(x, y);
    stroke(ctx, '#985F46', 7.2); stroke(ctx, '#FFDC9E', 4.6); stroke(ctx, '#FFF0C9', 1.6);
    for (let j = 2; j <= 4; j++) {
      const a = (i + j / 6) * STEP, u = CX + R * Math.sin(a), v = CY - R * Math.cos(a);
      if (theme === 2) oval(ctx, u, v, 7, 7, '#FFD66E70');
      oval(ctx, u, v, 3, 3, theme === 2 ? '#FFFAB8' : '#FFD274');
    }
    oval(ctx, x, y + 5, 32, 31, '#FFF4D9', '#AA6842');
    oval(ctx, x, y + 5, 29, 28, '#FFE5CA');
  }
  hub(ctx, kit, theme);
}

function basket(ctx: Ctx2D, i: number): void {
  const { x, y } = seats[i];
  ctx.beginPath(); ctx.moveTo(x - 30, y + 19);
  ctx.bezierCurveTo(x - 29, y + 45, x + 29, y + 45, x + 30, y + 19);
  paint(ctx, PODS[i % PODS.length], EDGE, 1.8);
  rounded(ctx, x - 32, y + 16, 64, 8, 4, CREAM, EDGE, 1.5);
  oval(ctx, x - 17, y + 28, 3.8, 1.5, '#FFFFFFAD');
  oval(ctx, x, y + 28, 11, 11, CREAM, EDGE);
}

function highlight(ctx: Ctx2D, i: number, selected: boolean, t: number): void {
  const { x, y } = seats[i], color = selected ? '#EB466B' : '#088F83';
  const pulse = REDUCED ? 0 : Math.sin(t * 5);
  ctx.beginPath(); ctx.arc(x, y + 4, 35, 0, Math.PI * 2);
  stroke(ctx, '#FFFDEC', 7);
  if (!selected) ctx.setLineDash([8, 5]);
  stroke(ctx, color, 4 + pulse * .7);
  ctx.setLineDash([]);
  for (const side of [-1, 1]) {
    const u = x + side * 35;
    sparkle(ctx, u, y - 17, 9 + pulse, CREAM);
    sparkle(ctx, u, y - 17, 6 + pulse, selected ? '#F9981D' : '#00B498');
  }
}

interface Swap { a: number; b: number; progress: number }

/** 两条相反的弧线分别绕过中点，避免交换时两只团子叠在一起。 */
function passenger(ctx: Ctx2D, kit: GardenKit, wheel: GardenWheel, i: number, t: number, selected: boolean, swap?: Swap): void {
  let { x, y } = seats[i];
  if (swap) {
    const from = seats[i === swap.a ? swap.b : swap.a];
    const p = .5 - .5 * Math.cos(Math.PI * clamp01(swap.progress));
    const dx = x - from.x, dy = y - from.y;
    const offset = Math.sin(p * Math.PI) * 30 / Math.hypot(dx, dy);
    x = from.x + dx * p - dy * offset;
    y = from.y + dy * p + dx * offset;
  } else if (!REDUCED) y += Math.sin(t * 2.4 + i * 1.2) * 1.7;
  ctx.save(); ctx.translate(x, y - 2);
  kit.drawDoll({ typeId: wheel.seats[i], r: 24, fit: 51, blink: t + i }, selected || swap ? 'happy' : 'normal', 'dolls');
  ctx.restore();
}

export function drawWheelStage(ctx: Ctx2D, kit: GardenKit, wheel: GardenWheel, theme: number, t: number,
  selected: number, hint: readonly number[] | null, swap: Swap | null): void {
  ctx.save();
  ctx.drawStaticGraphics('party-wheel-' + theme, () => stage(ctx, kit, theme));
  if (hint) for (const i of hint) if (i !== selected) highlight(ctx, i, false, t);
  if (selected >= 0) highlight(ctx, selected, true, t);
  const moving = !REDUCED && swap && swap.progress < 1 ? swap : null;
  for (let i = 0; i < seats.length; i++) {
    if (moving && (moving.a === i || moving.b === i)) continue;
    passenger(ctx, kit, wheel, i, t, selected === i);
  }
  ctx.drawStaticGraphics('party-baskets', () => {
    for (let i = 0; i < seats.length; i++) basket(ctx, i);
  });
  for (const [i, s] of seats.entries()) kit.label(String(i + 1), s.x, s.y + 28, { size: 14, weight: 900 });
  if (wheel.target) {
    const { x, y } = seats[wheel.target.seat];
    kit.starPath(x + 25, y + 24, 12, .6);
    paint(ctx, wheel.targetMet ? '#80E2BE' : '#FFDA68', EDGE);
  }
  if (moving) {
    passenger(ctx, kit, wheel, moving.a, t, false, moving);
    passenger(ctx, kit, wheel, moving.b, t, false, moving);
  }
  ctx.restore();
}
