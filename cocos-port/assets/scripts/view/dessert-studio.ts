import { ITEMS, type ClawGame } from '../core/game-core';
import type { IslandPlay } from '../core/island-play';
import type { Ctx2D } from './ctx2d';
import { gardenPanel } from './garden-skin';
import { MID, card, type JournalUI } from './journal-ui';
import { address } from './resident-book';
import { PAL } from './theme';
import { rounded } from './ui-shell';

const BASE = ['蛋糕', '布丁杯', '脆皮挞'];
const CREAM = ['香草', '抹茶', '可可'];
export const TOP = ['草莓', '蓝莓', '曲奇'];
const FROSTING = ['#FFFDF2', '#BDDF92', '#BD805B'];
const SPECIAL: Record<number, string> = { 0: '草莓云朵糕', 13: '森林蓝莓雪', 26: '可可星屑挞' };
const COCOA = '#884B32';
const PAGE_SIZE = 6;
type Resident = ClawGame['gardenResidents'][number];

/** 三个选项按基底、奶油、配料编码。食谱册用原编号重绘，不保存截图。 */
function recipeName(id: number): string {
  return SPECIAL[id] ?? TOP[id % 3] + CREAM[Math.floor(id / 3) % 3] + BASE[Math.floor(id / 9)];
}

function pastry(ctx: Ctx2D, id: number, x: number, y: number, scale: number): void {
  const base = Math.floor(id / 9), top = id % 3, cream = FROSTING[Math.floor(id / 3) % 3];
  const paint = (color: string, border = 1.6) => {
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    if (border) { ctx.strokeStyle = COCOA; ctx.lineWidth = border; ctx.stroke(); }
  };
  const oval = (cx: number, cy: number, rx: number, ry: number, color: string, border = 0, tilt = 0) => {
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, tilt, 0, Math.PI * 2); paint(color, border);
  };
  ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  oval(0, 36, 71, 14, '#AB68472F');
  oval(0, 31, 72, 14, '#98D5C9', 1.6);
  oval(0, 27, 73, 14, '#FFFCED', 1.6);
  oval(0, 29, 55, 9, '#E9B47885');
  if (base === 0) {
    rounded(ctx, -48, -10, 96, 40, 9, '#FFCE79', COCOA, 1.7);
    rounded(ctx, -47, 9, 94, 11, 3, '#FF8791');
    rounded(ctx, -47, 10, 94, 6, 2, '#FFF7E8');
    for (let i = 0; i < 8; i++) oval(-40 + i * 11, 23 + i % 2 * 2, 1.6, 1.5, '#DD924B');
  } else if (base === 1) {
    rounded(ctx, -25, 29, 50, 6, 3, '#B2E3DE', COCOA, 1.4);
    ctx.beginPath(); ctx.moveTo(-43, -9); ctx.lineTo(-34, 20);
    ctx.quadraticCurveTo(-31, 30, -20, 30); ctx.lineTo(20, 30);
    ctx.quadraticCurveTo(31, 30, 34, 20); ctx.lineTo(43, -9); paint('#D8F3EF');
    ctx.beginPath(); ctx.moveTo(-37, -6); ctx.lineTo(-30, 18);
    ctx.quadraticCurveTo(-28, 25, -17, 25); ctx.lineTo(17, 25);
    ctx.quadraticCurveTo(28, 25, 30, 18); ctx.lineTo(37, -6); paint('#FFDA72', 0);
    rounded(ctx, -28, 1, 5, 16, 2.5, '#FFF9DB');
    rounded(ctx, -19, 5, 3, 8, 1.5, '#FFF9DB');
  } else {
    ctx.beginPath(); ctx.moveTo(-56, -1); ctx.lineTo(-43, 25);
    ctx.quadraticCurveTo(0, 37, 43, 25); ctx.lineTo(56, -1); paint('#F4AB57');
    for (let i = -4; i <= 4; i++) {
      ctx.beginPath(); ctx.moveTo(i * 11, 5); ctx.lineTo(i * 9, 24 - Math.abs(i));
      ctx.strokeStyle = '#C6743D'; ctx.lineWidth = 3; ctx.stroke();
    }
    rounded(ctx, -57, -6, 114, 13, 6, '#FFDB86', COCOA, 1.6);
  }
  const r = [50, 44, 50][base];
  // 挤花的下沿与底座相接，三种奶油共用同一条流线。
  ctx.beginPath(); ctx.moveTo(-r, -5);
  ctx.bezierCurveTo(-r, -31, -12, -22, -4, -46);
  ctx.bezierCurveTo(6, -31, r, -28, r, -5);
  for (let k = 0; k < 5; k++) {
    const u = r - k * r * .4;
    ctx.quadraticCurveTo(u - r * .2, k % 2 ? 12 : 7, u - r * .4, -5);
  }
  paint(cream);
  oval(-25, -13, 10, 3, '#FFFFFFB8', 0, -.36);
  for (const [u,v] of [[-14,-9],[13,-7],[30,-12],[1,-18]]) oval(u, v, 2.4, 1.25, '#ED8F93', 0, .59);
  if (top === 0) {
    ctx.beginPath(); ctx.moveTo(0, -21);
    ctx.bezierCurveTo(-38, -43, -10, -64, 0, -54);
    ctx.bezierCurveTo(11, -64, 38, -43, 0, -21); paint('#FF6979');
    for (const [u, v] of [[-10,-43],[0,-47],[9,-41],[-3,-35],[4,-31]]) oval(u, v, 1.3, 2, '#FFE3AF');
    for (const d of [-1, 1]) oval(d * 6, -56, 9, 4, '#89C577', 1.15, d * -.46);
  } else if (top === 1) {
    oval(-12, -50, 11, 5, '#A3D584', 1.2, .62);
    for (const [u, v] of [[4,-48],[-10,-34],[13,-31]]) {
      oval(u, v, 11, 11, '#8876C8', 1.5);
      oval(u - 4, v - 5, 3.5, 2, '#DDD5FF', 0, -.45);
      oval(u + 3, v + 2, 3.4, 3, '#5F4B9D');
    }
  } else {
    oval(-10, -43, 17, 17, '#F6BA69', 1.6);
    oval(12, -35, 15, 15, '#FFCF7A', 1.6);
    for (const [u, v] of [[-18,-50],[-6,-51],[-13,-40],[-19,-35],[6,-41],[19,-39],[11,-29]]) {
      oval(u, v, 2.6, 2.8, COCOA);
    }
  }
  ctx.restore();
}

export class DessertStudio {
  private recipe = 0;
  private page: 'kitchen' | 'guests' | 'book' = 'kitchen';
  private cursor = 0;
  private picking = 0;
  private selected: string[] = [];
  private receipt = '';

  constructor(private readonly play: IslandPlay, private readonly game: ClawGame,
    private readonly onBake: (topping: number) => boolean) {}

  open(guests?: string[]): void {
    this.recipe = this.cursor = this.picking = 0;
    this.page = 'kitchen';
    this.selected = guests ?? this.game.gardenResidents.slice(0, 2).map(person => person.key);
    this.receipt = '';
  }

  /** 返回伙伴页时沿用操作台上当前的两位试吃伙伴，换人后不再退回进入前的搭档。 */
  get tastingTeam(): string[] | undefined {
    const people = this.guests();
    return people.length === 2 ? people.map(p => p.key) : undefined;
  }
  newDay(): void { this.receipt = ''; }

  back(): boolean {
    if (this.page === 'kitchen') return false;
    this.page = 'kitchen';
    return true;
  }

  private guests(): Resident[] {
    const people = this.game.gardenResidents;
    const chosen = this.selected.map(key => people.find(p => p.key === key)).filter((p): p is Resident => !!p);
    // 云端换档后不沿用已离开的住户编号。
    return chosen.concat(people.filter(p => !this.selected.includes(p.key))).slice(0, 2);
  }

  private serve(ui: JournalUI): void {
    const [a, b] = this.guests();
    const added = this.play.bake(this.recipe);
    const prefix = added ? SPECIAL[this.recipe] ? '发现特调！新食谱已收录' : '新食谱已收录' : '又做了一份';
    if (a && b) {
      const closer = this.play.meet(a.key, b.key, 'dessert');
      this.receipt = prefix + (closer ? '  ·  伙伴好感 +1' : '  ·  伙伴好感 ' + this.play.bond(a.key, b.key));
    } else this.receipt = prefix + '  ·  吉祥物也喜欢！';
    if (this.onBake(this.recipe % 3)) this.receipt = '心愿达成，收到了今日邮票！  ·  ' + (added ? '食谱 +1' : '试吃成功');
    ui.cheer(MID, 178);
  }

  draw(ui: JournalUI): void {
    if (this.page === 'book') return this.book(ui);
    if (this.page === 'guests') return this.list(ui);
    const id = this.recipe, people = this.guests();
    ui.note(card(12, 83, 351, 183));
    if (ui.paint) ui.ctx.drawStaticGraphics('sweet-hero-' + id, () => {
      rounded(ui.ctx, 21, 94, 333, 136, 12, '#FDE6DF');
      for (let x = 35; x < 347; x += 27) rounded(ui.ctx, x, 94, 12, 136, 3, '#FFFFFF51');
      rounded(ui.ctx, 21, 196, 333, 34, 9, '#FAD6A0');
      pastry(ui.ctx, id, MID, 168, 1.12);
    });
    const special = SPECIAL[id] && !this.play.recipes.includes(id);
    ui.text(special ? '神秘特调  ·  做好后揭晓' : (SPECIAL[id] ? '特调  ·  ' : '') + recipeName(id), MID, 247, 16);
    const rows = [
      ['基底', 'dessertBase', BASE, 9], ['奶油', 'dessertCream', CREAM, 3], ['配料', 'dessertTop', TOP, 1],
    ] as const;
    rows.forEach(([caption, key, names, step], i) => {
      const y = 282 + 52 * i, picked = Math.floor(id / step) % 3;
      ui.text(caption, 33, y + 20, 13, PAL.ink2);
      names.forEach((name, j) => {
        ui.button(key + j, card(59 + 103 * j, y, 97, 40), (picked === j ? '✓ ' : '') + name, () => {
          this.recipe = id + (j - picked) * step;
          this.receipt = '';
        }, picked === j ? [PAL.butter, PAL.mint, PAL.blush][i] : PAL.paper, 14);
      });
    });
    ui.text('试吃伙伴', MID, 455, 14);
    for (let i = 0; i < 2; i++) {
      const guest = people[i], fallback = i && people[0]?.doll.id !== 'rabbit' ? 'rabbit' : 'cat';
      const doll = guest?.doll.id ?? fallback, box = card(14 + i * 177, 474, 170, 48);
      ui.face(doll, i ? 309 : 66, 167, 58, !!this.receipt);
      if (ui.paint) gardenPanel(ui.ctx, box, PAL.paper, 14);
      ui.face(doll, box.x + 25, box.y + 24, 31);
      ui.text(guest ? ITEMS[doll].name : '吉祥物', box.x + 46, box.y + 24, 13, PAL.ink, 'left');
      if (people.length === 2) {
        ui.text('换 ›', box.x + 147, box.y + 24, 12, PAL.timeInk);
        ui.region('dessertGuest' + i, box, '更换' + ITEMS[doll].name, () => {
          this.selected = people.map(p => p.key);
          this.picking = i; this.cursor = 0; this.page = 'guests';
        });
      }
    }
    const info = people.length < 2 ? '两位居民一起试吃可以增进好感' : '同一对伙伴每天试吃可增加一次好感';
    ui.text(this.receipt || info, MID, 549, 13, this.receipt ? PAL.timeInk : PAL.ink2);
    ui.button('dessertBook', card(14, 580, 148, 49), '食谱册  ' + this.play.recipes.length + '/27', () => {
      this.cursor = Math.floor(this.recipe / 9); this.page = 'book';
    }, PAL.mint, 14);
    ui.button('dessertBake', card(172, 580, 189, 49), '做好请大家吃', () => this.serve(ui), PAL.blush, 16);
  }

  private pager(ui: JournalUI, last: number): void {
    if (this.cursor) ui.button('dessertPrev', card(13, 588, 96, 42), '上一页', () => this.cursor--, PAL.butter);
    ui.button('dessertBack', card(118, 588, 139, 42), '回到操作台', () => this.back(), PAL.mint);
    if (this.cursor < last) ui.button('dessertNext', card(266, 588, 96, 42), '下一页', () => this.cursor++, PAL.butter);
  }

  private list(ui: JournalUI): void {
    const people = this.game.gardenResidents;
    const last = Math.max(0, Math.ceil(people.length / PAGE_SIZE) - 1);
    const start = Math.min(this.cursor, last) * PAGE_SIZE;
    ui.text('邀请第 ' + (this.picking + 1) + ' 位伙伴  ·  ' + (start / PAGE_SIZE + 1) + '/' + (last + 1), MID, 95, 16);
    people.slice(start, start + PAGE_SIZE).forEach((r, i) => {
      const b = card(15, 121 + 75 * i, 345, 62);
      const other = this.selected[1 - this.picking];
      if (ui.paint) gardenPanel(ui.ctx, b, this.selected.includes(r.key) ? '#DFEFE9' : PAL.paper, 13);
      ui.face(r.doll.id, 50, b.y + 31, 42);
      ui.text(ITEMS[r.doll.id].name + '  Lv.' + r.doll.tier, 85, b.y + 20, 14, PAL.ink, 'left');
      ui.text(address(r, this.game), 85, b.y + 42, 12, PAL.ink2, 'left');
      const label = r.key === other ? '交换' : r.key === this.selected[this.picking] ? '已选' : '邀请';
      ui.text(label, 315, b.y + 31, 14, PAL.timeInk);
      ui.region('dessertResident' + i, b, label + ITEMS[r.doll.id].name, () => {
        if (other === r.key) this.selected.reverse();
        else this.selected[this.picking] = r.key;
        this.receipt = ''; this.back();
      });
    });
    this.pager(ui, last);
  }

  private book(ui: JournalUI): void {
    const saved = this.play.recipes;
    ui.text(BASE[this.cursor] + '食谱  ·  ' + saved.length + ' / 27', MID, 99, 18);
    ui.text('点已收录的甜品，带回操作台再做一次', MID, 126, 12, PAL.ink2);
    for (let i = 0; i < 9; i++) {
      const id = this.cursor * 9 + i, known = saved.includes(id);
      const b = card(11 + 120 * (i % 3), 150 + Math.floor(i / 3) * 138, 113, 126);
      const x = b.x + b.w / 2;
      if (ui.paint) ui.ctx.drawStaticGraphics('sweet-book-' + id + '-' + known, () => {
        gardenPanel(ui.ctx, b, known ? PAL.paper : '#F5E9D3', 11);
        if (known) pastry(ui.ctx, id, x, b.y + 49, .64);
      });
      if (known) ui.region('dessertRecipe' + id, b, recipeName(id), () => {
        this.recipe = id; this.receipt = ''; this.back();
      });
      else ui.text('？', x, b.y + 47, 32, '#AF835D');
      ui.text(known ? recipeName(id) : SPECIAL[id] ? '神秘特调' : '待制作', x, b.y + 89, 12);
      ui.text(CREAM[Math.floor(i / 3)] + ' · ' + TOP[i % 3], x, b.y + 109, 11, PAL.ink2);
    }
    this.pager(ui, 2);
  }
}
