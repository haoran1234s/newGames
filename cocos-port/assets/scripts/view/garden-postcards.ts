import type { GardenZoneId } from '../core/game-core';
import type { Ctx2D } from './ctx2d';
import { PAL } from './theme';
import { rounded } from './ui-shell';

const cocoa = '#825036';
const wood = '#DB9764';
const pink = '#FF92A2';

function stroke(ctx: Ctx2D, width = 1.4, color = cocoa): void {
  ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke();
}

function paint(ctx: Ctx2D, fill: string, width = 1.4): void {
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  if (width) stroke(ctx, width);
}

function oval(ctx: Ctx2D, x: number, y: number, rx: number, ry: number, fill: string, width = 1.4): void {
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); paint(ctx, fill, width);
}

function swing(ctx: Ctx2D): void {
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(24 + side * 12, 9); ctx.lineTo(24 + side * 18, 41);
    stroke(ctx, 4.8); stroke(ctx, 2.2, wood);
    ctx.beginPath(); ctx.moveTo(24 + side * 8, 10); ctx.lineTo(24 + side * 9, 33);
    stroke(ctx);
  }
  rounded(ctx, 10, 6, 28, 5, 2, pink, cocoa, 1.5);
  rounded(ctx, 13, 31, 22, 6, 2.5, pink, cocoa, 1.5);
  rounded(ctx, 15, 32, 13, 1.6, .8, '#FFCED1');
  oval(ctx, 6, 22, 3.6, 2.5, '#A9D775', 1.1);
  oval(ctx, 12, 26, 3.6, 2.5, '#A9D775', 1.1);
}

function wheel(ctx: Ctx2D): void {
  oval(ctx, 24, 21, 15, 15, '#FFF8DF');
  ctx.beginPath(); ctx.moveTo(14, 41); ctx.lineTo(24, 17); ctx.lineTo(34, 41);
  stroke(ctx, 4); stroke(ctx, 2, wood);
  const cabins = [pink, PAL.lavender, PAL.blush, PAL.mint, PAL.blush, PAL.lavender];
  cabins.forEach((color, i) => {
    const a = i * Math.PI / 3, x = 24 + Math.sin(a) * 15, y = 21 - Math.cos(a) * 15;
    ctx.beginPath(); ctx.moveTo(24, 21); ctx.lineTo(x, y); stroke(ctx, 1.2, '#C38456');
    oval(ctx, x, y, 5.7, 4.7, color);
    oval(ctx, x, y + 1.4, 4.4, 2.1, PAL.paper, 0);
  });
  oval(ctx, 24, 21, 4.3, 4.3, PAL.gold);
  rounded(ctx, 11, 40, 26, 5, 2.5, PAL.lavender, cocoa, 1.4);
}

function picnic(ctx: Ctx2D): void {
  ctx.beginPath(); ctx.moveTo(8, 20); ctx.quadraticCurveTo(9, 17, 12, 17);
  ctx.lineTo(36, 17); ctx.quadraticCurveTo(39, 17, 40, 20);
  ctx.lineTo(45, 35); ctx.quadraticCurveTo(46, 39, 41, 39);
  ctx.lineTo(7, 39); ctx.quadraticCurveTo(2, 39, 3, 35);
  paint(ctx, '#FFF1DB');
  ctx.beginPath();
  for (const dx of [-11, 0, 11]) {
    ctx.moveTo(24 + dx, 18); ctx.lineTo(24 + dx * 1.32, 38);
  }
  ctx.moveTo(9, 23); ctx.lineTo(39, 23); ctx.moveTo(6, 33); ctx.lineTo(42, 33);
  stroke(ctx, 4.4, '#FF8A9780');
  ctx.beginPath(); ctx.moveTo(24, 29);
  ctx.bezierCurveTo(7, 18, 15, 9, 24, 13);
  ctx.bezierCurveTo(33, 9, 41, 18, 24, 29);
  paint(ctx, '#FF7D8C');
  oval(ctx, 24, 12, 5, 2.5, '#96CF7B', 1);
  oval(ctx, 20, 17, 1.7, 1.2, PAL.paper, 0);
}

function cart(ctx: Ctx2D): void {
  rounded(ctx, 7, 15, 34, 17, 2, '#D1F1F0', cocoa, 1.5);
  for (const x of [16, 31]) {
    ctx.beginPath(); ctx.moveTo(x - 3.4, 24); ctx.lineTo(x + 3.4, 24); ctx.lineTo(x, 31);
    paint(ctx, PAL.honey, 1);
    oval(ctx, x, 24, 3.8, 3.8, x === 16 ? PAL.blush : PAL.butter, 1);
  }
  rounded(ctx, 5, 29, 38, 10, 3, PAL.mint, cocoa, 1.6);
  for (const x of [13, 35]) {
    oval(ctx, x, 40, 5, 5, wood); oval(ctx, x, 40, 2, 2, PAL.cream, 0);
  }
  for (let i = 0; i < 5; i++) rounded(ctx, 4 + i * 8, 10, 8, 10, 3, i % 2 ? PAL.paper : pink, cocoa, 1.1);
  ctx.beginPath(); ctx.moveTo(24, 14);
  ctx.bezierCurveTo(8, 4, 21, 0, 24, 5); ctx.bezierCurveTo(27, 0, 40, 4, 24, 14);
  paint(ctx, PAL.blush);
}

function house(ctx: Ctx2D, mushroom: boolean): void {
  rounded(ctx, 7, 19, 34, 23, 3, '#FFE4AA', cocoa, 1.6);
  rounded(ctx, 19, 28, 10, 14, 4.5, wood, cocoa, 1.3);
  for (const x of [10, 31]) rounded(ctx, x, 28, 7, 8, 3, PAL.mint, cocoa, 1.1);
  if (mushroom) {
    ctx.beginPath(); ctx.moveTo(3, 21);
    ctx.bezierCurveTo(3, -2, 45, -2, 45, 21);
    ctx.quadraticCurveTo(43, 25, 24, 23); ctx.quadraticCurveTo(5, 25, 3, 21);
    paint(ctx, '#C9A3EC');
    oval(ctx, 12, 16, 3, 2.5, PAL.paper, 0);
    oval(ctx, 24, 10, 4.5, 3.2, PAL.paper, 0);
    oval(ctx, 36, 15, 3, 2.5, PAL.paper, 0);
  } else {
    ctx.beginPath(); ctx.moveTo(3, 20); ctx.lineTo(14, 8); ctx.lineTo(34, 8); ctx.lineTo(45, 20);
    paint(ctx, wood);
    ctx.beginPath(); ctx.moveTo(3, 20);
    for (const x of [3, 17, 31]) ctx.quadraticCurveTo(x + 7, 29, x + 14, 20);
    paint(ctx, PAL.cream);
    oval(ctx, 24, 10, 7, 7, PAL.butter);
    for (const x of [21, 27]) oval(ctx, x, 9, 1, 1, cocoa, 0);
    oval(ctx, 24, 13, 1, 1, cocoa, 0);
  }
}

function spring(ctx: Ctx2D): void {
  oval(ctx, 24, 29, 20, 10, '#89DDDA');
  oval(ctx, 23, 29, 6, 1, PAL.paper, 0);
  for (const side of [-1, 1]) {
    oval(ctx, 24 + side * 13, 22, 6, 4.5, '#E9C6A6');
    oval(ctx, 24 + side * 18, 29, 4.7, 5.5, '#FFE1C4');
    oval(ctx, 24 + side * 11, 36, 8, 5, '#E9C6A6');
  }
  oval(ctx, 24, 39, 5, 3, '#FFDBBA');
  for (const x of [18, 24, 30]) {
    ctx.beginPath(); ctx.moveTo(x, 20);
    ctx.bezierCurveTo(x + 6, 14, x - 6, 12, x, 6); stroke(ctx, 2);
  }
}

/** 设施顺序对应 GARDEN.zones，48 × 48 画布含描边留白。 */
const illustrations: Record<GardenZoneId, ((ctx: Ctx2D) => void)[]> = {
  strawberry: [swing, wheel, picnic], dessert: [cart, ctx => house(ctx, false)],
  mushroom: [ctx => house(ctx, true)], spring: [spring], apartment: [],
};

export function facilityIcon(ctx: Ctx2D, zone: GardenZoneId, index: number, cx: number, cy: number, size: number): void {
  const draw = illustrations[zone][index];
  if (!draw || size <= 0) return;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2); ctx.scale(size / 48, size / 48);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  draw(ctx);
  ctx.restore();
}
