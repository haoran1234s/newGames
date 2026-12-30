/** 乐园专用的纸张、路牌和糖果按钮。只画底饰，文字与触控共用 GardenView 的布局。 */
import type { Ctx2D } from './ctx2d';
import { DESIGN_W, PAL } from './theme';
import { rounded } from './ui-shell';

interface Box { x: number; y: number; w: number; h: number }

function edge(ctx: Ctx2D, color: string, width: number): void {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

function dot(ctx: Ctx2D, x: number, y: number, rx: number, ry: number, color: string, tilt = 0): void {
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.fill();
}

/** 顶棚延伸至长屏上边缘，波浪下沿留出第二排胶囊的位置。 */
export function gardenAwning(ctx: Ctx2D, top: number, titleWidth: number, titleY?: number): void {
  const w = DESIGN_W, mid = w / 2;
  const journal = titleY !== undefined;
  ctx.drawStaticGraphics(`garden-awning-${top}-${titleWidth}-${titleY}`, () => {
    const count = journal ? 8 : 11;
    const base = journal ? 56 : 54;
    ctx.beginPath(); ctx.moveTo(-2, top - 2); ctx.lineTo(-2, base);
    const span = (w + 4) / count;
    for (let i = 0; i < count; i++) {
      ctx.quadraticCurveTo((i + .5) * span - 2, base + 16, (i + 1) * span - 2, base);
    }
    ctx.lineTo(w + 2, top - 2); ctx.closePath();
    ctx.fillStyle = '#FFFAF0'; ctx.fill(); edge(ctx, '#DAA27D', 1.5);
    ctx.beginPath();
    for (let x = -54 + 14 * Math.floor(top / 14); x < w; x += 14) {
      ctx.moveTo(x, 53); ctx.lineTo(x + 55 - top, top - 2);
    }
    edge(ctx, '#FDEEDC', 5);
    if (titleY !== undefined) {
      ctx.translate(mid, titleY);
      for (const side of [-1, 1]) {
        const x = side * (titleWidth / 2 + 18);
        dot(ctx, x, 0, 5.2, 10.5, '#AEDC89', side * .53);
        edge(ctx, '#608B43', 1.5);
        dot(ctx, x - side * 8, 4, 3.6, 7.1, '#D6EE9B', -side * .61);
        edge(ctx, '#608B43', 1.35);
      }
      ctx.translate(0, (titleY > 25 ? 54 : 50) - titleY); ctx.rotate(-.018);
      rounded(ctx, -48, -9, 96, 18, 3, '#A9E2CF', '#65A79D', 1);
      rounded(ctx, -45, -7.5, 90, 1.4, .7, '#E7FEF6');
      return;
    }
    for (const side of [-1, 1]) {
      const x = mid + side * (titleWidth / 2 + 15);
      dot(ctx, x, 37, 3.6, 7.1, '#AEDC89', side * .58);
      edge(ctx, '#609359', 1.2);
      dot(ctx, x - side * 6, 41, 2.5, 4.2, '#CDEBA0', -side * .64);
      edge(ctx, '#609359', 1.1);
    }
  });
}

export function gardenPanel(ctx: Ctx2D, box: Box, fill: string, radius: number, depth = 2): void {
  const { x, y, w, h } = box;
  rounded(ctx, x, y + depth, w, h, radius, '#E6BA94', '#9E674A', 1);
  rounded(ctx, x, y, w, h, radius, fill, '#905B42', 1.25);
  ctx.roundRect(x + 1.7, y + 1.7, w - 3.4, h - 3.4, radius - 1.7);
  edge(ctx, '#FFFFFFBA', 1);
}

export function gardenSign(ctx: Ctx2D, box: Box, color: string): void {
  gardenPanel(ctx, box, color, box.h / 2, 1.7);
  for (const x of [box.x + 7, box.x + box.w - 7]) {
    dot(ctx, x, box.y + box.h / 2, 1.55, 1.55, '#BB7C52');
    dot(ctx, x - .4, box.y + box.h / 2 - .5, .65, .65, '#FFF7D8');
  }
}

export function gardenNote(ctx: Ctx2D, box: Box): void {
  gardenPanel(ctx, box, '#FFF9ED', 12, 2.5);
  ctx.roundRect(box.x + 4, box.y + 4, box.w - 8, box.h - 8, 9);
  ctx.setLineDash([3, 3]); edge(ctx, '#E7B485', .8); ctx.setLineDash([]);
}

/** 沿原画河道加荷叶和碎光，留出桥面与可采集物的位置。 */
export function islandWater(ctx: Ctx2D, { x, y, w, h }: Box): void {
  ctx.drawStaticGraphics('garden-river', () => {
    ctx.translate(x, y); ctx.scale(w / 343, h / 369);
    for (const [u, v] of [[176, 86], [194, 168], [126, 258], [171, 330]]) {
      dot(ctx, u, v + 1, 10, 5, '#58958D55');
      ctx.beginPath(); ctx.moveTo(u, v);
      ctx.ellipse(u, v, 9, 5, -.22, .45, 5.86); ctx.closePath();
      ctx.fillStyle = '#9ACF86'; ctx.fill(); edge(ctx, '#609567', .85);
      dot(ctx, u - 2, v - 2, 3, .85, '#DFF4BB', -.22);
      dot(ctx, u + 10, v + 5, 4, 2.6, '#C8E892', .3); edge(ctx, '#609567', .75);
    }
    for (const [u, v] of [[173, 20], [198, 108], [202, 140], [170, 204], [149, 248], [150, 323]]) {
      dot(ctx, u, v, 1, 4.4, '#FFFDE8');
      dot(ctx, u, v, 3.7, .95, '#FFFDE8');
      dot(ctx, u + 6, v + 4, 1, 1, '#FFFDE8');
      dot(ctx, u - 6, v + 8, 5, .8, '#FFFFFFA0');
    }
  });
}

/** 彩旗在设施后，空场和摆满的花园共用一层。 */
export function strawberryFlags(ctx: Ctx2D, { x, y, w }: Box): void {
  ctx.drawStaticGraphics('garden-flags', () => {
    ctx.translate(x, y);
    ctx.beginPath(); ctx.moveTo(7, 2); ctx.quadraticCurveTo(w / 2, 42, w - 7, 2);
    edge(ctx, '#99644B', 1.1);
    const colors = ['#FF99A6', '#FFDD86', '#9DE1D5', '#FFF9E4'];
    for (let i = 0; i < 13; i++) {
      const t = (i + .5) / 13;
      ctx.save(); ctx.translate(7 + t * (w - 14), 2 + 80 * t * (1 - t)); ctx.rotate(.24 * (1 - 2 * t));
      ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(0, 12); ctx.lineTo(7, 0); ctx.closePath();
      ctx.fillStyle = colors[i % colors.length]; ctx.fill(); edge(ctx, '#A56F54', .85);
      ctx.restore();
    }
  });
}

/** 地图图钉、工坊锤子、公寓、设施花盆。图形固定在页签左侧，不另增点击入口。 */
function tabIcon(ctx: Ctx2D, i: number, x: number, y: number): void {
  ctx.save(); ctx.translate(x, y); ctx.lineJoin = 'round';
  if (i === 0) {
    dot(ctx, 0, 5, 7, 2.5, '#91CDA4'); edge(ctx, PAL.line, 1);
    ctx.beginPath(); ctx.moveTo(0, 5);
    ctx.bezierCurveTo(-2, 3, -5.3, 0, -5.3, -3);
    ctx.arc(0, -3, 5.3, Math.PI, Math.PI * 2);
    ctx.bezierCurveTo(5.3, 0, 2, 3, 0, 5);
    ctx.fillStyle = PAL.coral; ctx.fill(); edge(ctx, PAL.line, 1.1);
    dot(ctx, 0, -3, 2, 2, PAL.paper);
  } else if (i === 1) {
    ctx.rotate(.68);
    rounded(ctx, -2, -4, 4, 13, 1.8, '#F9AE69', PAL.line, 1.1);
    rounded(ctx, -6, -7, 12, 6, 2, '#B1CBDD', PAL.line, 1.1);
    rounded(ctx, -5, -6, 7, 1.3, .6, PAL.paper);
  } else if (i === 2) {
    rounded(ctx, -6, -6, 12, 13, 1.5, '#FFE0A2', PAL.line, 1.1);
    rounded(ctx, -7.5, -7.5, 15, 3.5, 1.5, '#FF958B', PAL.line, 1);
    for (const dx of [-4, 1]) rounded(ctx, dx, -2, 3, 3, .6, PAL.mint, PAL.line, .85);
    rounded(ctx, -2, 3, 4, 4, .6, '#CA8963', PAL.line, .9);
  } else {
    dot(ctx, -3, -1, 4.6, 2.6, '#9DCD82', .6); edge(ctx, PAL.line, 1);
    dot(ctx, 3, -4, 3, 5, '#AEDE85', .7); edge(ctx, PAL.line, 1);
    rounded(ctx, -5, 1, 10, 6, 2, '#F8A68D', PAL.line, 1);
    rounded(ctx, -6.5, 0, 13, 3, 1.4, '#FFC3AB', PAL.line, 1);
  }
  ctx.restore();
}

export function gardenTabs(ctx: Ctx2D, buttons: readonly Box[], active: number): void {
  const first = buttons[0];
  ctx.drawStaticGraphics(`garden-tabs-${first.y}-${active}`, () => {
    buttons.forEach((b, i) => {
      gardenPanel(ctx, b, i === active ? '#ACEDDB' : '#FFECCB', b.h / 2, 1.6);
      tabIcon(ctx, i, b.x + (i === 3 ? 14 : 18), b.y + b.h / 2);
    });
  });
}

export function gardenPlayButton(ctx: Ctx2D, box: Box): void {
  const { x, y, w, h } = box;
  ctx.drawStaticGraphics(`garden-play-${y}`, () => {
    const r = h / 2;
    rounded(ctx, x, y + 3, w, h, r, '#DC5968', '#934636', 1.6);
    rounded(ctx, x, y, w, h, r, '#FF748A', '#A3414C', 1.6);
    rounded(ctx, x + 2, y + 2, w - 4, h - 5, r - 2, '#FF8FA4', '#FFE3D8', 1.2);
    rounded(ctx, x + 5, y + 3, w - 10, r, r / 2, '#FF9FB1');
    rounded(ctx, x + 9, y + 3.5, w - 18, r * .56, r / 3, '#FFACB9');
    dot(ctx, x + 15, y + 8, 6, 2.3, '#FFF8ED', -.45);
    dot(ctx, x + w - 11, y + h - 10, 3.5, 1.8, '#FFE9D7', -.69);
    const cx = x + w / 2 - 48, cy = y + r;
    dot(ctx, cx, cy + 3, 7.3, 5.8, '#F55E77'); edge(ctx, '#FFF9EF', 1.7);
    for (const side of [-1, 1]) {
      dot(ctx, cx + side * 3.1, cy - 6.1, 2.45, 3.25, '#F55E77', side * .15);
      edge(ctx, '#FFF9EF', 1.45);
      dot(ctx, cx + side * 8.3, cy - 2.5, 2.1, 2.7, '#F55E77', side * .55);
      edge(ctx, '#FFF9EF', 1.45);
    }
  });
}

/** 大号糖果按钮的左右半圆用曲线绘制，避免放大后出现折角。 */
function capsule(ctx: Ctx2D, x: number, y: number, w: number, h: number, fill: string, border?: string, line = 1): void {
  const r = h / 2, left = x + r, right = x + w - r, k = r * .5523;
  ctx.beginPath();
  ctx.moveTo(left, y); ctx.lineTo(right, y);
  ctx.bezierCurveTo(right + k, y, x + w, y + r - k, x + w, y + r);
  ctx.bezierCurveTo(x + w, y + r + k, right + k, y + h, right, y + h);
  ctx.lineTo(left, y + h);
  ctx.bezierCurveTo(left - k, y + h, x, y + r + k, x, y + r);
  ctx.bezierCurveTo(x, y + r - k, left - k, y, left, y);
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  if (border) edge(ctx, border, line);
}

function paw(ctx: Ctx2D, x: number, y: number, scale: number, fill: string, border?: string): void {
  ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
  const pad = (px: number, py: number, w: number, h: number, tilt = 0) => {
    ctx.save(); ctx.translate(px, py); ctx.rotate(tilt);
    ctx.beginPath(); ctx.moveTo(-w, 0);
    ctx.bezierCurveTo(-w, -1.34 * h, w, -1.34 * h, w, 0);
    ctx.bezierCurveTo(w, 1.34 * h, -w, 1.34 * h, -w, 0);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    if (border) edge(ctx, border, 1.8);
    ctx.restore();
  };
  pad(0, 4, 8.3, 6.6);
  for (const side of [-1, 1]) {
    pad(side * 3.7, -6.6, 2.9, 3.6, side * .14);
    pad(side * 9.6, -2.3, 2.4, 3.1, side * .55);
  }
  ctx.restore();
}

export function coinSticker(ctx: Ctx2D, x: number, y: number, w: number): void {
  gardenPanel(ctx, { x, y, w, h: 25 }, '#FFF1CC', 13);
  const cx = x + 12, cy = y + 12;
  dot(ctx, cx, cy, 13.5, 13.5, '#E8982F'); edge(ctx, '#90552F', 1.4);
  dot(ctx, cx, cy - 1, 11.8, 11.8, '#FFDA62'); edge(ctx, '#FFF59B', .9);
  paw(ctx, cx, cy - 1, .71, '#EA9824');
  dot(ctx, cx - 8, cy - 8, 1.5, 3, '#FFFBD4', .67);
}

export function orderTicket(ctx: Ctx2D, box: Box): void {
  gardenNote(ctx, box);
  const cy = box.y + box.h / 2;
  ctx.beginPath(); ctx.moveTo(85, cy - 25); ctx.lineTo(85, cy + 25);
  ctx.setLineDash([4, 3]); edge(ctx, '#C28962', 1.25); ctx.setLineDash([]);
  const x = 248;
  rounded(ctx, x, cy - 18, 109, 37, 8, '#FFA8AE', '#C46060', 1.2);
  rounded(ctx, x + 2, cy - 16, 105, 32, 7, '#FFBEC0', '#FFF7E4', 1);
  for (const u of [x, x + 109]) dot(ctx, u, cy, 3.5, 4, '#FFF9ED');
}

/** 大页签用单独的册子图标，工坊内原有的横排页签不变。 */
export function journalTabs(ctx: Ctx2D, buttons: readonly Box[], active: number, bottom: number): void {
  ctx.drawStaticGraphics(`journal-nav-${active}-${bottom}`, () => {
    rounded(ctx, -2, 608, DESIGN_W + 4, bottom - 581, 24, '#FFF3DB', '#D89E76', 1.4);
    buttons.forEach((b, i) => {
      const mid = b.x + b.w / 2;
      const chosen = active === i;
      capsule(ctx, b.x, b.y + 2, b.w, b.h, chosen ? '#7ACFB3' : '#E8B785', '#AC714F', 1.2);
      capsule(ctx, b.x, b.y, b.w, b.h, chosen ? '#AAE7D2' : '#FFE6B9', chosen ? '#577251' : '#975F41', 1.3);
      capsule(ctx, b.x + 1.8, b.y + 1.8, b.w - 3.6, b.h - 4.6, '#FFFFFF18', '#FFF9EA', 1);
      capsule(ctx, b.x + 6, b.y + 3, b.w - 12, 22, '#FFFFFF35');
      ctx.save(); ctx.translate(mid, b.y + 10);
      if (i === 0) {
        ctx.rotate(-.15);
        rounded(ctx, -14, -6, 27, 15, 2, '#FFEDBD', PAL.line, 1.3);
        rounded(ctx, -12, -4, 9, 11, 1, '#9ECF74');
        rounded(ctx, 0, -4, 11, 11, 1, '#B9DF7D');
        ctx.beginPath(); ctx.moveTo(-10, 4); ctx.lineTo(-3, .5); ctx.lineTo(5, 5);
        edge(ctx, '#FFF5CD', 2);
        ctx.translate(7, -2); ctx.rotate(.15); ctx.scale(1.1, 1.1);
        tabIcon(ctx, 0, 0, 0);
      } else if (i === 3) {
        ctx.rotate(.2);
        rounded(ctx, -12, -9, 24, 20, 4, '#FFC1AC', PAL.line, 1.4);
        rounded(ctx, -10, 5, 21, 4, 1.5, '#FFF6D7', PAL.line, 1);
        rounded(ctx, -12, -11, 24, 17, 3, PAL.coral, PAL.line, 1.25);
        paw(ctx, 0, -2, .52, '#FFF4DF');
      } else {
        ctx.scale(1.55, 1.55); tabIcon(ctx, i, 0, 0);
      }
      ctx.restore();
    });
  });
}

export function pinkButton(ctx: Ctx2D, box: Box): void {
  const { x, y, w, h } = box, r = h / 2;
  ctx.drawStaticGraphics('journal-play-' + y + '-' + w, () => {
    capsule(ctx, x, y + 5, w, h, '#D9AC8380');
    capsule(ctx, x, y + 2.5, w, h, '#DB5D66', '#904339', 1.5);
    capsule(ctx, x, y, w, h, '#FF9CAD', '#B54654', 1.8);
    capsule(ctx, x + 2, y + 2, w - 4, h - 4, '#FF7287', '#FFE7DC', 1.5);
    for (let i = 0; i < 7; i++) {
      const k = i * 2;
      capsule(ctx, x + 4 + k, y + 4, w - 8 - 2 * k, h - 10 - 4 * i, '#FFF9FA16');
    }
    dot(ctx, x + 18, y + 9, 7, 2.5, '#FFF9ED', -.5);
    dot(ctx, x + 29, y + 6, 2, 1.65, '#FFF5DE');
    dot(ctx, x + w - 14, y + h - 12, 4.8, 1.65, '#FFE9D7', -.69);
    const px = x + w / 2 - 65;
    paw(ctx, px, y + r + 2, 1.3, '#D94A6090');
    paw(ctx, px, y + r, 1.3, '#FF7381', '#FFFAEC');
  });
}

export function windowFrame(ctx: Ctx2D, cx: number, cy: number): void {
  rounded(ctx, cx - 21, cy - 20, 42, 40, 15, '#FFF4D2', '#855940', 1.1);
  rounded(ctx, cx - 18, cy - 17, 36, 36, 13, '#BCE9E8', '#95613F', 1);
  rounded(ctx, cx - 22, cy + 13, 44, 8, 4, '#FFDBA5', '#86503A', 1);
}

export function guideBinding(ctx: Ctx2D): void {
  ctx.drawStaticGraphics('garden-notebook', () => {
    gardenNote(ctx, { x: 20, y: 116, w: 343, h: 471 });
    for (let i = 0; i < 6; i++) {
      const y = 159 + 62 * i;
      dot(ctx, 34, y, 5, 5, '#B78B61');
      ctx.beginPath(); ctx.moveTo(9, y + 3); ctx.bezierCurveTo(7, y - 9, 35, y - 10, 34, y);
      edge(ctx, '#805331', 6.8); edge(ctx, '#F9BE68', 4.6); edge(ctx, '#FFF0B7', 1.4);
      ctx.beginPath(); ctx.moveTo(45, y + 30); ctx.lineTo(344, y + 30);
      ctx.setLineDash([4, 3]); edge(ctx, '#D7AB7C', .85); ctx.setLineDash([]);
    }
  });
}
