import type { GardenLife, GardenStyle } from '../core/garden-life';
import type { Ctx2D } from './ctx2d';
import { gardenPanel } from './garden-skin';
import { card, MID, type Box, type JournalUI } from './journal-ui';
import { PAL } from './theme';
import { rounded } from './ui-shell';

const THEMES = ['晴天', '樱花', '星夜'] as const;
const PIECES = [
  ['留空', ''], ['郁金香', 'voyage/bud'], ['小灯笼', 'voyage/lantern'],
  ['星星', 'voyage/star'], ['彩旗', 'voyage/flag'],
] as const;
// 坐标相对于 375 × 398 的岛图，避开六个地名牌、桥头入口、住户和拾取点。
const SPOTS = [
  { name: '西草坪', x: 19, y: 156 },
  { name: '东树下', x: 347, y: 152 },
  { name: '南岸', x: 215, y: 347 },
];
const PREVIEW = card(50, 86, 275, 292);
const spotIn = (b: Box, i: number) => ({
  x: b.x + b.w * SPOTS[i].x / 375,
  y: b.y + b.h * SPOTS[i].y / 398,
});

function oval(ctx: Ctx2D, x: number, y: number, w: number, h: number, color: string, tilt = 0): void {
  ctx.beginPath(); ctx.ellipse(x, y, w, h, tilt, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.fill();
}

function bloom(ctx: Ctx2D, x: number, y: number, size: number): void {
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * .4;
    oval(ctx, x + size * .6 * Math.sin(angle), y - size * .6 * Math.cos(angle),
      size * .42, size * .58, i % 2 ? '#FFF7F8' : '#FFD6E3', angle);
  }
  oval(ctx, x, y, size * .32, size * .32, '#FAAB4F');
}

function glint(ctx: Ctx2D, x: number, y: number, size: number): void {
  oval(ctx, x, y, size * 1.8, size * 1.8, '#FFE29630');
  oval(ctx, x, y, size, size * .25, '#FFF3AC');
  oval(ctx, x, y, size * .23, size, '#FFFDE6');
}

/** 底图、设施绘制完再贴季节色，后绘的团子和界面仍保留原色。 */
export function tintPark(ctx: Ctx2D, box: Box, theme: number): void {
  if (theme !== 1 && theme !== 2) return;
  const { x, y, w, h } = box;
  ctx.drawStaticGraphics(`season-${theme}-${x}-${y}-${w}-${h}`, () => {
    const cherry = theme === 1;
    rounded(ctx, x, y, w, h, w * .032, cherry ? '#FF87A840' : '#24247490');
    ctx.translate(x, y); ctx.scale(w / 375, h / 398);
    for (const side of [0, 1]) {
      ctx.save();
      if (side) { ctx.translate(375, 0); ctx.scale(-1, 1); }
      if (cherry) {
        for (const [cx, cy, r] of [[17, 31, 17], [30, 19, 15], [50, 12, 11], [17, 368, 17], [36, 382, 16]]) {
          oval(ctx, cx, cy, r, r, '#FFA9BD');
          oval(ctx, cx, cy - 3, r * .92, r * .84, '#FFC5D2');
          bloom(ctx, cx + 2, cy - 1, r * .53);
        }
      } else {
        ctx.beginPath(); ctx.moveTo(2, 11); ctx.quadraticCurveTo(63, 61, 123, 0);
        ctx.lineWidth = 1.2; ctx.strokeStyle = '#643F5D'; ctx.stroke();
        for (let j = 0; j < 7; j++) {
          const t = (j + .45) / 7;
          const cx = 2 + 122 * t - t * t, cy = 14 + 100 * t - 111 * t * t;
          oval(ctx, cx, cy, 7.5, 7.5, '#FFCD5C40');
          oval(ctx, cx, cy, 3, 3.9, j % 2 ? '#FFF1A3' : '#FFD4A4');
          oval(ctx, cx, cy - .8, 1.4, 1.8, '#FFFFEE');
        }
      }
      ctx.restore();
    }
    for (let i = 0; i < 28; i++) {
      const cx = 9 + i * 91 % 355, cy = 22 + i * 137 % 357;
      if (cherry) oval(ctx, cx, cy, 1.7, 3.9, i % 2 ? '#FFADC8' : '#FFF0F3', .7 + i * .53);
      else glint(ctx, cx, cy, i % 3 === 0 ? 4 : 2);
    }
  });
}

/** 编辑预览、主岛和串门共用同一景位。静态缓存中只包含矢量，精灵可独立补载。 */
export function decorateIsland(ctx: Ctx2D, box: Box, style: GardenStyle): void {
  tintPark(ctx, box, style.theme);
  const { x, y, w, h } = box;
  if (style.theme) {
    ctx.drawStaticGraphics(`island-light-${style.theme}-${x}-${y}-${w}-${h}`, () => {
      ctx.translate(x, y); ctx.scale(w / 375, h / 398);
      if (style.theme === 1) {
        for (const [u, v] of [[21, 217], [352, 247], [63, 43], [218, 37], [310, 279]]) {
          oval(ctx, u, v, 15, 10, '#F599B4');
          oval(ctx, u + 4, v - 6, 11, 9, '#FFBCCD');
          bloom(ctx, u - 6, v - 1, 7);
          bloom(ctx, u + 5, v + 2, 5);
        }
      } else {
        for (const [u, v] of [[58, 75], [108, 75], [78, 322], [241, 317], [287, 317]]) {
          oval(ctx, u, v, 12, 12, '#FFB4463B');
          oval(ctx, u, v, 4.4, 5, '#FFDF8DBB');
        }
        for (let i = 0; i < 6; i++) {
          rounded(ctx, 257 + i % 3 * 18, 162 + Math.floor(i / 3) * 19, 10, 11, 4, '#FFE397AC');
          const a = Math.PI * i / 3;
          const u = 115 + 31 * Math.cos(a), v = 180 + 29 * Math.sin(a);
          oval(ctx, u, v, 9, 6, '#FFE9964A');
          oval(ctx, u, v, 5, 3, '#FFEFBF');
        }
      }
    });
  }
  style.decor.forEach((piece, i) => {
    const key = PIECES[piece]?.[1];
    if (!key || !SPOTS[i]) return;
    const p = spotIn(box, i), size = Math.min(w / 375, h / 398) * 34;
    oval(ctx, p.x, p.y + size * .39, size * .43, size * .1, '#6A47353D');
    if (style.theme === 2) oval(ctx, p.x, p.y, size * .54, size * .54, '#FFDF6C4F');
    ctx.save(); ctx.translate(p.x, p.y); ctx.spriteFit(key, size); ctx.restore();
  });
}

export class IslandStyle {
  private draft: GardenStyle = { theme: 0, decor: [0, 0, 0] };
  private spot = 0;

  constructor(private readonly life: GardenLife, private readonly close?: () => void) {}

  open(): void { this.draft = this.life.style; this.spot = 0; }

  draw(ui: JournalUI): void {
    const { ctx } = ui;
    ui.note(card(42, 78, 291, 309));
    if (ui.paint) {
      ctx.save(); ctx.translate(MID, PREVIEW.y + PREVIEW.h / 2);
      ctx.spriteSized('park/map', PREVIEW.w, PREVIEW.h); ctx.restore();
      decorateIsland(ctx, PREVIEW, this.draft);
    }
    SPOTS.forEach(({ name }, i) => {
      const p = spotIn(PREVIEW, i), active = this.spot === i;
      ui.region('stylePin' + i, card(p.x - 22, p.y - 22, 44, 44), name, () => { this.spot = i; });
      if (!ui.paint) return;
      const filled = !!this.draft.decor[i];
      if (active || !filled) {
        ctx.beginPath(); ctx.arc(p.x, p.y, 16, 0, Math.PI * 2);
        ctx.fillStyle = filled ? '#FFFFFF33' : active ? '#FFF8DD' : '#FFFDF7CB'; ctx.fill();
        if (!active) ctx.setLineDash([3, 2]);
        ctx.strokeStyle = active ? '#E95D74' : PAL.line; ctx.lineWidth = active ? 2.3 : 1.2; ctx.stroke();
        ctx.setLineDash([]);
      }
      if (!filled) ui.text('+', p.x, p.y, 19, active ? PAL.scoreInk : PAL.ink);
      if (active) {
        const tagX = p.x + (i === 1 ? -37 : 37);
        gardenPanel(ctx, card(tagX - 20, p.y - 10, 40, 20), PAL.blush, 10);
        ui.text(name, tagX, p.y, 11);
      }
    });
    ui.text('主题', 31, 417, 13);
    ui.text('景位', 31, 465, 13);
    THEMES.forEach((theme, i) => {
      ui.button('styleTheme' + i, card(55 + i * 104, 397, 99, 39), theme, () => {
        this.draft.theme = i as GardenStyle['theme'];
      }, i === this.draft.theme ? [PAL.butter, PAL.blush, PAL.lavender][i] : PAL.paper);
      ui.button('styleSpot' + i, card(55 + i * 104, 445, 99, 39), SPOTS[i].name, () => {
        this.spot = i;
      }, this.spot === i ? PAL.mint : PAL.paper, 13);
    });
    PIECES.forEach(([name, key], i) => {
      const b = card(12 + i * 71, 497, 66, 79), cx = b.x + b.w / 2;
      ui.region('styleDecor' + i, b, name, () => { this.draft.decor[this.spot] = i; });
      if (!ui.paint) return;
      gardenPanel(ctx, b, this.draft.decor[this.spot] === i ? '#FFDF94' : PAL.paper, 12);
      if (key) ui.sprite(key, cx, b.y + 28, 41);
      else {
        ctx.beginPath(); ctx.arc(cx, b.y + 27, 13, 0, Math.PI * 2);
        ctx.moveTo(cx - 9, b.y + 36); ctx.lineTo(cx + 9, b.y + 18);
        ctx.lineWidth = 2; ctx.strokeStyle = PAL.ink2; ctx.stroke();
      }
      ui.text(name, cx, b.y + 60, 12);
    });
    ui.text('先选景位和摆件，保存后在小岛上展示', MID, 595, 11, PAL.ink2);
    ui.button('styleDefault', card(12, 610, 99, 42), '恢复默认', () => {
      this.draft = { theme: 0, decor: [0, 0, 0] };
    }, PAL.paper, 13);
    ui.button('styleCancel', card(118, 610, 80, 42), '取消', () => {
      this.open(); this.close?.();
    });
    ui.button('styleSave', card(205, 610, 158, 42), '保存装扮', () => {
      this.life.saveStyle(this.draft);
      ui.cheer(); this.close?.();
    }, PAL.blush, 16);
  }
}
