/**
 * 团子乐园表现层：草地、闲逛的团子、拖拽合成、篮子、金币泡泡，以及选关页右上角的乐园小屋圆章。
 * 规则都在 game-core（tt_garden 存档），这里只管画和手势；团子闲逛、戳一戳等状态纯视觉，不进存档。
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { CONFIG, DOLL_IDS, GARDEN, GARDEN_SLOTS, GARDEN_MAX_TIER } from '../core/game-core';
import type { ClawGame, GardenDoll, GardenMergeStep, ItemId } from '../core/game-core';
import type { Sfx } from './audio';
import { PAL } from './theme';
import { clamp, clamp01, easeOutCubic, easeOutBack, spring, rand, REDUCED } from './ease';

/** 矩形 */
interface Rect { x: number; y: number; w: number; h: number }
/** 按钮 */
interface Button extends Rect { label: string }

/** 乐园视图要用到的 Renderer 绘制工具（由 Renderer 实现） */
export interface GardenKit {
  readonly sfx: Sfx;
  card(x: number, y: number, w: number, h: number, r: number, fill?: string, shadowY?: number): void;
  label(text: string, x: number, y: number, o?: TextOpts): void;
  fillStroke(fill: string, lw?: number): void;
  washiTape(cx: number, cy: number, w: number, h: number, rot: number, color: string): void;
  drawButton(b: Button, primary?: boolean, kickKey?: string): void;
  drawRoundBtn(r: Rect, icon: 'home' | 'back' | 'prev' | 'next' | 'pause', key: string): void;
  drawDoll(d: { typeId: ItemId; r: number; blink: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void;
  drawCoinPill(rx: number, cy: number, coins: number): void;
  redDot(x: number, y: number): void;
  iconCoin(cx: number, cy: number, r: number): void;
  starPath(cx: number, cy: number, r: number, inner?: number): void;
  burst(x: number, y: number, color: string | string[], n: number, shape?: 'rect' | 'heart' | 'star' | 'dot' | 'shard', gravity?: number): void;
  addRing(x: number, y: number, maxR: number, color: string, width?: number): void;
  btnScale(key: string): number;
  pressBtn(key: string, cx: number, cy: number, silent?: boolean): void;
  /** 飘一行字（如 +1 金币） */
  floatText(x: number, y: number, text: string, color: string, size: number): void;
}

/* ------------------------------ 布局 ------------------------------ */
const W = CONFIG.W;
/** 草地区域与 4 × 4 落脚点格子 */
export const GARDEN_GRASS: Rect = { x: 16, y: 150, w: W - 32, h: 328 };
const COLS = 4;
const CELL_W = GARDEN_GRASS.w / COLS;
const CELL_H = GARDEN_GRASS.h / Math.ceil(GARDEN_SLOTS / COLS);
/** 第 i 个落脚点的中心 */
const slotCenter = (i: number): { x: number; y: number } => ({
  x: GARDEN_GRASS.x + CELL_W * (i % COLS + 0.5),
  y: GARDEN_GRASS.y + CELL_H * (Math.floor(i / COLS) + 0.5) + 6,
});
/** 屏幕坐标落在第几格（不在草地上为 -1） */
const cellAt = (x: number, y: number): number => {
  const g = GARDEN_GRASS;
  if (x < g.x || x > g.x + g.w || y < g.y || y > g.y + g.h) return -1;
  const c = clamp(Math.floor((x - g.x) / CELL_W), 0, COLS - 1);
  const r = clamp(Math.floor((y - g.y) / CELL_H), 0, GARDEN_SLOTS / COLS - 1);
  return r * COLS + c;
};
/** 团子显示半径（等级越高越大） */
const TIER_SCALE = [1, 1, 1.12, 1.25, 1.4];
const dollR = (tier: number) => 20 * TIER_SCALE[clamp(tier, 1, GARDEN_MAX_TIER)];

/** 顶栏：返回 / 图鉴胶囊；草地上方的金币泡泡；篮子；一键合成；去捞团子 */
const BACK: Rect = { x: 13, y: 24, w: 36, h: 36 };
const CODEX_PILL: Rect = { x: 58, y: 29, w: 70, h: 26 };
const COIN_BUBBLE: Rect = { x: W / 2 - 62, y: 112, w: 124, h: 30 };
const BASKET: Rect = { x: 18, y: 488, w: 152, h: 72 };
const MERGE_BTN: Button = { x: 182, y: 496, w: 175, h: 52, label: '一键合成' };
const PLAY_BTN: Button = { x: W / 2 - 120, y: 584, w: 240, h: 52, label: '去捞团子' };
/** 选关页右上角的乐园小屋圆章（金币胶囊正下方） */
const GARDEN_HOUSE: Rect = { x: W - 70, y: 62, w: 56, h: 56 };

const hit = (x: number, y: number, r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** 草地上一只团子的视觉状态（闲逛偏移、蹦跳、打瞌睡、被戳） */
interface Pet {
  ox: number; oy: number; tx: number; ty: number;
  /** 距离下一次换动作的秒数 */
  wait: number;
  /** 蹦跳计时（< 0.5 秒时在跳） */
  hopT: number;
  /** 打瞌睡剩余秒数 */
  sleep: number;
  /** 被戳 / 落地后的挤压回弹计时 */
  sq: number;
  /** 连戳次数与距上次戳的秒数 */
  pokeN: number; pokeIdle: number;
  /** 开心脸剩余秒数 */
  happy: number;
  /** 合成 / 放下后的弹出动画计时 */
  pop: number;
  /** 眨眼相位 */
  blink: number;
}
const newPet = (): Pet => ({
  ox: 0, oy: 0, tx: 0, ty: 0, wait: rand(0.5, 2.5), hopT: 9, sleep: 0, sq: 9,
  pokeN: 0, pokeIdle: 9, happy: 0, pop: 9, blink: rand(0, 3),
});

/** 拖拽中的团子（记录 touchId 防多指串扰） */
interface Drag { from: number; x: number; y: number; sx: number; sy: number; moved: boolean; touchId?: number }
/** 草地上冒出来的小花 / 露珠 */
interface Flower { x: number; y: number; t: number; kind: 'flower' | 'dew' }
/** 选关页上飞进小屋的团子 */
interface Flight { d: GardenDoll; t: number; sx: number; sy: number }

export class GardenView {
  private pets: Pet[] = Array.from({ length: GARDEN_SLOTS }, newPet);
  private drag: Drag | null = null;
  private flowers: Flower[] = [];
  private flowerAcc = 0;
  /** 一键合成的演出队列与间隔计时 */
  private chain: GardenMergeStep[] = [];
  private chainT = 0;
  private chainN = 0;
  /** 进入乐园后的计时（团子依次弹出） */
  private enterT = 9;
  /** 选关页：飞进小屋的团子、小屋挤压计时 */
  private flights: Flight[] = [];
  house = GARDEN_HOUSE;

  setHouseOffset(y: number): void {
    this.house = { ...GARDEN_HOUSE, y: GARDEN_HOUSE.y + y };
  }
  private houseKick = 9;
  private t = 0;

  constructor(private readonly ctx: Ctx2D, private readonly game: ClawGame, private readonly kit: GardenKit) {}

  /* ============================== 生命周期 ============================== */
  /** 进入乐园：团子依次弹出 */
  enter(): void {
    this.pets = Array.from({ length: GARDEN_SLOTS }, newPet);
    this.drag = null;
    this.chain = [];
    this.flowers = [];
    this.flowerAcc = 18;   // 进来十几秒就冒第一朵花
    this.enterT = 0;
  }

  /** 选关页：本局带回的团子从屏幕下方飞进小屋 */
  startFlights(dolls: GardenDoll[]): void {
    this.flights = [...this.flights, ...dolls.slice(0, 10).map((d, i) => ({
      d, t: -0.35 - i * 0.12, sx: W / 2 + rand(-60, 60), sy: 540,
    }))];
  }

  get animatingHouse(): boolean {
    return this.flights.length > 0 || this.houseKick < 0.4;
  }

  update(raw: number): void {
    this.t += raw;
    this.enterT += raw;
    this.houseKick += raw;
    // 飞进小屋：到达时小屋挤压回弹 + 一声轻响
    this.flights.forEach(f => {
      const before = f.t;
      f.t += raw;
      if (before < 0.6 && f.t >= 0.6) {
        this.houseKick = 0;
        this.kit.sfx.play('deposit');
        const r = this.house;
        this.kit.burst(r.x + r.w / 2, r.y + r.h / 2, [PAL.gold, PAL.coral, '#FFFFFF'], 4, 'star', 260);
      }
    });
    this.flights = this.flights.filter(f => f.t < 0.6);
    if (this.game.scene !== 'garden') return;

    const slots = this.game.gardenSlots;
    this.pets.forEach((p, i) => {
      p.sq += raw; p.pop += raw; p.hopT += raw; p.blink += raw;
      p.pokeIdle += raw;
      if (p.pokeIdle > 1.1) p.pokeN = 0;
      p.happy = Math.max(0, p.happy - raw);
      if (!slots[i] || this.drag?.from === i) return;
      if (p.sleep > 0) p.sleep -= raw;
      else p.wait -= raw;
      if (p.wait <= 0 && p.sleep <= 0 && !REDUCED) {
        const roll = Math.random();
        if (roll < 0.6) { p.tx = rand(-14, 14); p.ty = rand(-8, 8); }
        else if (roll < 0.82) p.hopT = 0;
        else p.sleep = rand(4, 7);
        p.wait = rand(1.5, 4);
      }
      const dx = p.tx - p.ox, dy = p.ty - p.oy;
      const d = Math.hypot(dx, dy);
      if (d > 0.3) {
        // 离得远（刚放下 / 刚从篮子飞出来）就快速归位，近了慢慢踱步
        const step = d > 30 ? d * Math.min(1, raw * 7) : Math.min(d, 14 * raw);
        p.ox += dx / d * step; p.oy += dy / d * step;
      }
    });

    // 一键合成：每 0.28 秒放一步，音阶逐级升高
    if (this.chain.length > 0) {
      this.chainT -= raw;
      if (this.chainT <= 0) {
        const [step, ...rest] = this.chain;
        this.chain = rest;
        this.chainT = 0.28;
        this.chainN++;
        this.popMerge(step, this.chainN);
      }
    }

    // 草地上随机冒小花 / 露珠（最多 3 个，避开已被团子占住的位置）
    this.flowerAcc += raw;
    if (this.flowerAcc >= 30 && this.flowers.length < 3) {
      this.flowerAcc = rand(0, 6);
      const g = GARDEN_GRASS;
      let fx = rand(g.x + 18, g.x + g.w - 18), fy = rand(g.y + 14, g.y + g.h - 14);
      for (let tries = 0; tries < 12; tries++) {
        const cx = rand(g.x + 18, g.x + g.w - 18), cy = rand(g.y + 14, g.y + g.h - 14);
        const crowded = this.game.gardenSlots.some((d, i) => {
          if (!d) return false;
          const p = this.petPos(i);
          return Math.hypot(cx - p.x, cy - p.y) < dollR(d.tier) + 18;
        });
        fx = cx; fy = cy;
        if (!crowded) break;
      }
      this.flowers = [...this.flowers, { x: fx, y: fy, t: 0, kind: Math.random() < 0.6 ? 'flower' : 'dew' }];
    }
    this.flowers.forEach(f => { f.t += raw; });
  }

  /* ============================== 手势 ============================== */
  /** 团子此刻的屏幕位置（含闲逛偏移） */
  private petPos(i: number): { x: number; y: number } {
    const c = slotCenter(i), p = this.pets[i];
    return { x: c.x + p.ox, y: c.y + p.oy };
  }

  /** 点击「去捞团子」的回调（由 GameView 注入直接进入当前关，缺省回选关页） */
  onPlay?: () => void;

  /** 手指按下：按在团子上就开始拖；其它是按钮 */
  touchStart(x: number, y: number, touchId?: number): void {
    const { game, kit } = this;
    const slots = game.gardenSlots;
    // 按屏幕下方优先（倒序），点中重叠区域时命中画在前面的团子
    let idx = -1;
    for (let i = slots.length - 1; i >= 0; i--) {
      const d = slots[i];
      if (!d) continue;
      const p = this.petPos(i);
      if ((x - p.x) ** 2 + (y - p.y) ** 2 < (dollR(d.tier) + 10) ** 2) {
        idx = i;
        break;
      }
    }
    if (idx >= 0) {
      this.drag = { from: idx, x, y, sx: x, sy: y, moved: false, touchId };
      return;
    }
    // 小花 / 露珠
    const fi = this.flowers.findIndex(f => (x - f.x) ** 2 + (y - f.y) ** 2 < 18 ** 2);
    if (fi >= 0) {
      const f = this.flowers[fi];
      this.flowers = this.flowers.filter((_, k) => k !== fi);
      game.gardenPickFlower();
      kit.burst(f.x, f.y, f.kind === 'dew' ? ['#BFE9FF', '#FFFFFF', PAL.mintSpark] : [PAL.blush, PAL.butter, '#FFFFFF'], 8, 'dot', 200);
      kit.floatText(f.x, f.y - 14, '+1', PAL.scoreInk, 14);
      return;
    }
    const press = (key: string, r: Rect, silent = false) => {
      if (!hit(x, y, r)) return false;
      kit.pressBtn(key, r.x + r.w / 2, r.y + r.h / 2, silent);
      return true;
    };
    if (press('gardenBack', BACK)) game.goLevels();
    else if (press('gardenCodex', CODEX_PILL)) game.goCodex();
    else if (game.gardenCoins > 0 && press('gardenCoin', COIN_BUBBLE, true)) this.collect();
    else if (press('gardenBasket', BASKET, true)) this.place();
    else if (press('gardenMerge', MERGE_BTN, true)) this.mergeAll();
    else if (press('gardenPlay', PLAY_BTN)) {
      if (this.onPlay) this.onPlay();
      else game.goLevels();
    }
  }

  /** 手指移动：拖着团子走（仅响应同一根手指） */
  touchMove(x: number, y: number, touchId?: number): void {
    const d = this.drag;
    if (!d || (touchId !== undefined && d.touchId !== undefined && d.touchId !== touchId)) return;
    d.x = clamp(x, GARDEN_GRASS.x + 14, GARDEN_GRASS.x + GARDEN_GRASS.w - 14);
    d.y = clamp(y, GARDEN_GRASS.y + 16, GARDEN_GRASS.y + GARDEN_GRASS.h - 6);
    if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 8) d.moved = true;
  }

  /** 取消拖拽（切后台 / 系统打断触摸）：把团子温和放回原位，不触发戳一戳或合成 */
  touchCancel(touchId?: number): void {
    const d = this.drag;
    if (!d || (touchId !== undefined && d.touchId !== undefined && d.touchId !== touchId)) return;
    this.drag = null;
    const p = this.pets[d.from];
    if (p) { p.tx = 0; p.ty = 0; p.sq = 0; }
  }

  /** 手指抬起：没拖动 = 戳一下；拖到同款身上 = 合成；拖到别处 = 换位置 */
  touchEnd(touchId?: number): void {
    const d = this.drag;
    if (!d || (touchId !== undefined && d.touchId !== undefined && d.touchId !== touchId)) return;
    this.drag = null;
    const { game, kit } = this;
    if (!d.moved) {
      this.poke(d.from);
      return;
    }
    // 落点与视觉绘制中心 (d.x, d.y - 10) 对齐，避免边缘松手偏格
    const to = cellAt(d.x, d.y - 10);
    const slots = game.gardenSlots;
    const a = slots[d.from], b = to >= 0 ? slots[to] : null;
    // 落点相对新格子的偏移，让团子从松手的位置落下去（看起来是被放下的）
    const land = (i: number) => {
      const c = slotCenter(i);
      const q = this.pets[i];
      q.ox = clamp(d.x - c.x, -24, 24); q.oy = clamp(d.y - c.y, -20, 20);
      q.tx = 0; q.ty = 0; q.sq = 0; q.sleep = 0;
    };
    if (to < 0 || to === d.from) {
      land(d.from);
      return;
    }
    if (a && b && a.id === b.id && a.tier === b.tier && a.tier < GARDEN_MAX_TIER) {
      const step = game.gardenMerge(d.from, to);
      if (step) {
        this.pets[d.from] = newPet();
        this.popMerge(step, 0);
        return;
      }
      // 凑不齐第 3 只：两只轻碰一下弹开
      land(d.from);
      this.pets[to].sq = 0;
      return;
    }
    if (game.gardenMove(d.from, to)) {
      [this.pets[d.from], this.pets[to]] = [this.pets[to], this.pets[d.from]];
      land(to);
      kit.sfx.play('gardenPlace');
    } else land(d.from);
  }

  /** 戳团子：挤压回弹 + 开心脸，连戳越来越高 */
  private poke(i: number): void {
    const p = this.pets[i];
    p.pokeN = Math.min(5, p.pokeN + 1);
    p.pokeIdle = 0;
    p.sq = 0;
    p.happy = 0.8;
    p.sleep = 0;
    this.kit.sfx.play('poke', p.pokeN);
    const pos = this.petPos(i);
    this.kit.burst(pos.x, pos.y - 10, p.pokeN >= 5 ? [PAL.coral, PAL.gold] : PAL.coral, p.pokeN >= 5 ? 6 : 2, 'heart', 160);
  }

  /** 点篮子：放一只到草地上，从篮子飞过去落地 */
  private place(): void {
    const slot = this.game.gardenPlace();
    if (slot < 0) return;
    const c = slotCenter(slot);
    const p = newPet();
    // 篮子在草地下方（BASKET.y > c.y），竖向起点偏移应为正值才能从篮子飞入草地
    p.ox = clamp(BASKET.x + 36 - c.x, -200, 200); p.oy = clamp(BASKET.y + 20 - c.y, 0, 320);
    p.pop = 0; p.sq = 0.05; p.wait = 1.2;
    this.pets[slot] = p;
  }

  /** 一键合成：逻辑一次合完，演出按步骤逐个播放 */
  private mergeAll(): void {
    const steps = this.game.gardenMergeAll();
    if (steps.length === 0) {
      this.kit.sfx.play('gardenNo');
      return;
    }
    this.chain = steps;
    this.chainT = 0;
    this.chainN = 0;
  }

  /** 一次合成的演出：星芒 + 双环 + 礼花；n > 0 时（连锁）由视图播放音阶 */
  private popMerge(step: GardenMergeStep, n: number): void {
    const { kit } = this;
    const pos = step.slot >= 0 ? slotCenter(step.slot) : { x: BASKET.x + 36, y: BASKET.y + 30 };
    if (step.slot >= 0) {
      const p = this.pets[step.slot];
      p.pop = 0; p.happy = 1.2; p.sleep = 0;
    }
    if (n > 0) kit.sfx.play('gardenMerge', step.tier);
    const big = step.tier >= GARDEN_MAX_TIER;
    kit.addRing(pos.x, pos.y, big ? 70 : 46, PAL.gold, 4);
    kit.addRing(pos.x, pos.y, big ? 50 : 32, PAL.coral, 3);
    kit.burst(pos.x, pos.y, [PAL.gold, PAL.coral, PAL.mintSpark, '#FFFFFF'], big ? 22 : 12, 'star', 300);
    kit.burst(pos.x, pos.y, PAL.coral, big ? 8 : 4, 'heart', 200);
    kit.floatText(pos.x, pos.y - 26, big ? '满级传说！' : `${step.tier} 级升级！`, big ? PAL.coral : PAL.scoreInk, big ? 16 : 13);
  }

  /** 领取金币泡泡：金币星屑与飘字反馈 */
  private collect(): void {
    const n = this.game.gardenCollect();
    if (n <= 0) return;
    const cx = COIN_BUBBLE.x + COIN_BUBBLE.w / 2, cy = COIN_BUBBLE.y + COIN_BUBBLE.h / 2;
    this.kit.burst(cx, cy, [PAL.gold, PAL.goldDeep, '#FFFFFF'], 14, 'star', 120);
    this.kit.addRing(cx, cy, 50, PAL.gold, 3.5);
    this.kit.floatText(cx, cy - 12, `+${n} 金币`, PAL.scoreInk, 16);
  }

  /* ============================== 绘制：乐园 ============================== */
  draw(): void {
    const { ctx, game, kit } = this;
    const slots = game.gardenSlots;
    const basket = game.gardenBasket;
    const coins = game.gardenCoins;
    const canMerge = game.gardenCanMerge;

    // 1) 顶栏
    kit.drawRoundBtn(BACK, 'back', 'gardenBack');
    this.scaled('gardenCodex', CODEX_PILL, () => {
      kit.card(CODEX_PILL.x, CODEX_PILL.y, CODEX_PILL.w, CODEX_PILL.h, 13, PAL.paper, 2);
      ctx.roundRect(CODEX_PILL.x + 10, CODEX_PILL.y + 6, 12, 15, 2);
      kit.fillStroke(PAL.lavender, 1.4);
      kit.label('图鉴', CODEX_PILL.x + 44, CODEX_PILL.y + 13.5, { size: 12, weight: 800 });
    });
    kit.drawCoinPill(W - 58, 42, game.coins);

    // 2) 草地：薄荷底 + 浅色草丛 + 每个落脚点一圈小影子
    const g = GARDEN_GRASS;
    kit.card(g.x, g.y, g.w, g.h, 22, '#D7F0E2', 4);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    [[40, 22], [150, 300], [250, 120], [300, 260], [90, 190], [200, 40]].forEach(([dx, dy]) => {
      ctx.beginPath();
      ctx.moveTo(g.x + dx - 6, g.y + dy + 6); ctx.lineTo(g.x + dx - 2, g.y + dy - 4);
      ctx.lineTo(g.x + dx + 1, g.y + dy + 6); ctx.lineTo(g.x + dx + 4, g.y + dy - 6); ctx.lineTo(g.x + dx + 7, g.y + dy + 6);
      ctx.closePath(); ctx.fill();
    });
    const dragOver = this.drag?.moved ? cellAt(this.drag.x, this.drag.y - 10) : -1;
    const dragDoll = this.drag ? slots[this.drag.from] : null;
    // 拖拽预览：统计同款同级总数，满 3 只时把全部可合成目标标出呼吸金圈
    const matchTotal = this.drag?.moved && dragDoll && dragDoll.tier < GARDEN_MAX_TIER
      ? slots.filter(d => !!d && d.id === dragDoll.id && d.tier === dragDoll.tier).length
        + basket.filter(d => d.id === dragDoll.id && d.tier === dragDoll.tier).length
      : 0;
    slots.forEach((d, i) => {
      const c = slotCenter(i);
      const over = i === dragOver && i !== this.drag?.from;
      const sameKind = this.drag?.moved && i !== this.drag.from && !!d && !!dragDoll
        && d.id === dragDoll.id && d.tier === dragDoll.tier && d.tier < GARDEN_MAX_TIER;
      const canMergeHere = sameKind && matchTotal >= 3;
      ctx.beginPath(); ctx.ellipse(c.x, c.y + 22, over || canMergeHere ? 30 : 24, over || canMergeHere ? 9 : 7, 0, 0, 7);
      ctx.fillStyle = canMergeHere ? PAL.butter : sameKind ? 'rgba(255,232,163,0.6)' : over ? 'rgba(255,255,255,0.75)' : d ? 'rgba(107,74,58,0.13)' : 'rgba(255,255,255,0.5)';
      ctx.fill();
      if (canMergeHere) {
        ctx.lineWidth = over ? 2.6 : 1.8; ctx.strokeStyle = over ? PAL.coral : PAL.goldDeep; ctx.stroke();
      }
    });
    // 小花 / 露珠
    this.flowers.forEach(f => this.drawFlower(f));

    // 3) 团子（按 y 排序，下面的压住上面的；拖着的最后画）
    const order = slots.map((d, i) => ({ d, i })).filter((x): x is { d: GardenDoll; i: number } => !!x.d && x.i !== this.drag?.from)
      .sort((a, b) => slotCenter(a.i).y - slotCenter(b.i).y);
    order.forEach(({ d, i }) => this.drawPet(d, i));

    // 4) 篮子 / 一键合成 / 去捞团子
    const bx = BASKET.x + 74;
    this.scaled('gardenBasket', BASKET, () => {
      kit.card(BASKET.x, BASKET.y, BASKET.w, BASKET.h, 18, PAL.paper, 3);
      this.drawBasket(BASKET.x + 38, BASKET.y + 44, basket[0] ?? null);
      if (basket.length > 0) {
        kit.label(`篮子 ${basket.length} 只`, bx, BASKET.y + 26, { size: 14, weight: 800, align: 'left' });
        kit.label(slots.some(dd => dd === null) ? '点一下放出来' : '草地满啦，先合成', bx, BASKET.y + 48, { size: 10.5, weight: 700, color: PAL.ink2, align: 'left' });
      } else {
        kit.label('篮子空空', bx, BASKET.y + 26, { size: 14, weight: 800, align: 'left' });
        kit.label('去池塘捞团子', bx, BASKET.y + 48, { size: 10.5, weight: 700, color: PAL.ink2, align: 'left' });
      }
    });
    if (basket.length > 0 && slots.some(d => d === null)) kit.redDot(BASKET.x + BASKET.w - 8, BASKET.y + 6);
    kit.drawButton(MERGE_BTN, canMerge, 'gardenMerge');
    if (canMerge) kit.redDot(MERGE_BTN.x + MERGE_BTN.w - 10, MERGE_BTN.y + 6);
    kit.drawButton(PLAY_BTN, true, 'gardenPlay');

    // 5) 金币泡泡（有得领才冒出来，轻轻上下浮）
    if (coins > 0) {
      const bob = REDUCED ? 0 : Math.sin(this.t * 2.4) * 2.5;
      ctx.save();
      ctx.translate(0, bob);
      this.scaled('gardenCoin', COIN_BUBBLE, () => {
        kit.card(COIN_BUBBLE.x, COIN_BUBBLE.y, COIN_BUBBLE.w, COIN_BUBBLE.h, 15, PAL.butter, 3);
        kit.iconCoin(COIN_BUBBLE.x + 18, COIN_BUBBLE.y + 15, 8);
        kit.label(`+${coins} 领取`, COIN_BUBBLE.x + 70, COIN_BUBBLE.y + 16, { size: 14, weight: 800, color: PAL.btnInk });
      });
      ctx.restore();
    }

    // 6) 拖着的团子：带柔和腾空投影、跟手晃动（惊讶脸）
    if (this.drag && dragDoll) {
      const { x, y, moved } = this.drag;
      const pos = moved ? { x, y: y - 10 } : this.petPos(this.drag.from);
      if (moved) {
        ctx.beginPath();
        ctx.ellipse(pos.x, pos.y + dollR(dragDoll.tier) + 12, dollR(dragDoll.tier) * 0.85, 6, 0, 0, 7);
        ctx.fillStyle = 'rgba(107,74,58,0.18)'; ctx.fill();
      }
      ctx.save();
      ctx.translate(pos.x, pos.y);
      if (moved && !REDUCED) ctx.rotate(Math.sin(this.t * 18) * 0.12);
      ctx.scale(1.08, 1.08);
      this.drawTierDoll(dragDoll, moved ? 'shock' : 'happy', this.pets[this.drag.from].blink);
      ctx.restore();
    }

    // 7) 文字
    kit.washiTape(W / 2, 80, 120, 22, -0.03, PAL.mintDeep);
    kit.label('团子乐园', W / 2, 80, { size: 20, weight: 800 });
    kit.label(this.subtitle(), W / 2, 102, { size: 11, weight: 700, color: PAL.ink2 });
    // 打瞌睡的团子头顶 zZ（固定整数字号 + scale，配合 CHAR 字符图集避免字号碎片化）
    order.forEach(({ d, i }) => {
      const p = this.pets[i];
      if (p.sleep <= 0) return;
      const pos = this.petPos(i);
      const k = (this.t * 0.8 + i * 0.3) % 1;
      const sc = 0.78 + k * 0.28;
      ctx.save();
      ctx.globalAlpha = Math.sin(k * Math.PI);
      ctx.translate(pos.x + dollR(d.tier) * 0.7 + k * 8, pos.y - dollR(d.tier) - k * 12);
      ctx.scale(sc, sc);
      kit.label('z', 0, 0, { size: 14, weight: 800, color: PAL.ink2 });
      ctx.restore();
    });
  }

  /** 草地上方那行说明：新手引导优先，其次是每小时产量 */
  private subtitle(): string {
    const { game } = this;
    const slots = game.gardenSlots;
    const neverMerged = DOLL_IDS.every(id => game.gardenBest(id) < 2);
    if (slots.every(d => d === null) && game.gardenBasket.length > 0) return '点左下角的篮子，把团子放到草地上';
    if (neverMerged && game.gardenCanMerge) return '把团子拖到同款身上，凑齐 3 只就合成';
    const rate = game.gardenRate;
    if (rate <= 0) return '草地上的团子会慢慢产金币';
    return `每小时产 ${Math.round(rate * 10) / 10} 金币 · 最多攒 ${GARDEN.capHours} 小时`;
  }

  /** 以按钮中心为原点做按压缩放 */
  private scaled(key: string, r: Rect, draw: () => void): void {
    const { ctx } = this;
    const s = this.kit.btnScale(key);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy);
    draw();
    ctx.restore();
  }

  /** 草地上的一只团子：入场弹出、闲逛、蹦跳、被戳挤压 */
  private drawPet(d: GardenDoll, i: number): void {
    const { ctx } = this;
    const p = this.pets[i];
    const pos = this.petPos(i);
    // 进乐园时依次弹出；合成 / 放下时从小到大弹出
    const enter = REDUCED ? 1 : easeOutBack(clamp01((this.enterT - i * 0.04) / 0.3));
    const pop = REDUCED || p.pop >= 0.45 ? 1 : 0.4 + 0.6 * easeOutBack(clamp01(p.pop / 0.45));
    const s = enter * pop;
    if (s <= 0.01) return;
    const hop = p.hopT < 0.5 && !REDUCED ? Math.sin(p.hopT / 0.5 * Math.PI) * 10 : 0;
    const q = REDUCED ? 0 : spring(p.sq, 0.2);
    const breathe = REDUCED || p.sleep <= 0 ? 0 : Math.sin(this.t * 2) * 0.03;
    ctx.save();
    ctx.translate(pos.x, pos.y - hop);
    ctx.scale(s * (1 + q + breathe), s * (1 - q - breathe));
    const face = p.happy > 0 || p.hopT < 0.5 ? 'happy' : 'normal';
    // 打瞌睡：一直闭眼（借用眨眼帧）
    this.drawTierDoll(d, face, p.sleep > 0 ? 0 : p.blink);
    ctx.restore();
  }

  /** 画一只带等级配饰的团子（原点 = 团子中心）；blink = 0 表示闭眼 */
  drawTierDoll(d: GardenDoll, face: 'normal' | 'happy' | 'shock', blink: number): void {
    const { ctx, kit } = this;
    const r = dollR(d.tier);
    // 4 级：背后一圈呼吸金光
    if (d.tier >= 4) {
      const k = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(this.t * 3);
      ctx.beginPath(); ctx.arc(0, 0, r * (1.28 + k * 0.08), 0, 7);
      ctx.save(); ctx.globalAlpha = 0.28 + k * 0.15; ctx.fillStyle = PAL.gold; ctx.fill(); ctx.restore();
    }
    kit.drawDoll({ typeId: d.id, r, blink: face === 'normal' ? blink : 1 }, face, 'dolls');
    if (d.tier === 2) this.drawBow(r);
    if (d.tier >= 3) this.drawCrown(r);
    if (d.tier >= 4 && !REDUCED) {
      [0, 1, 2].forEach(k => {
        const a = this.t * 1.4 + k * 2.1;
        ctx.save();
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(this.t * 4 + k);
        kit.starPath(Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.1, 3.2, 0.45);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.restore();
      });
    }
  }

  /** 2 级：头顶右侧一个珊瑚色蝴蝶结 */
  private drawBow(r: number): void {
    const { ctx, kit } = this;
    ctx.save();
    ctx.translate(r * 0.5, -r * 0.82);
    ctx.rotate(0.25);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-r * 0.42, -r * 0.24); ctx.lineTo(-r * 0.42, r * 0.24); ctx.closePath();
    kit.fillStroke(PAL.coral, 1.4);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r * 0.42, -r * 0.24); ctx.lineTo(r * 0.42, r * 0.24); ctx.closePath();
    kit.fillStroke(PAL.coral, 1.4);
    ctx.beginPath(); ctx.arc(0, 0, r * 0.11, 0, 7);
    kit.fillStroke(PAL.berry, 1.2);
    ctx.restore();
  }

  /** 3 级起：头顶金皇冠 */
  private drawCrown(r: number): void {
    const { ctx, kit } = this;
    const w = r * 0.95, h = r * 0.48, y0 = -r * 0.78;
    ctx.beginPath();
    ctx.moveTo(-w / 2, y0);
    ctx.lineTo(-w / 2, y0 - h * 0.55);
    ctx.lineTo(-w / 4, y0 - h * 0.2);
    ctx.lineTo(0, y0 - h);
    ctx.lineTo(w / 4, y0 - h * 0.2);
    ctx.lineTo(w / 2, y0 - h * 0.55);
    ctx.lineTo(w / 2, y0);
    ctx.closePath();
    kit.fillStroke(PAL.gold, 1.5);
    ctx.beginPath(); ctx.arc(0, y0 - h * 0.35, r * 0.07, 0, 7);
    ctx.fillStyle = PAL.coral; ctx.fill();
  }

  /** 篮子图标：蜂蜜色编织篮，最上面探出一只团子 */
  private drawBasket(cx: number, cy: number, top: GardenDoll | null): void {
    const { ctx, kit } = this;
    if (top) {
      ctx.save();
      ctx.translate(cx, cy - 14 + (REDUCED ? 0 : Math.sin(this.t * 2.2) * 1.5));
      kit.drawDoll({ typeId: top.id, r: 13, blink: this.t }, 'normal', 'dolls');
      ctx.restore();
    }
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy - 8); ctx.lineTo(cx + 24, cy - 8); ctx.lineTo(cx + 18, cy + 16); ctx.lineTo(cx - 18, cy + 16);
    ctx.closePath();
    kit.fillStroke(PAL.honey, 1.8);
    ctx.beginPath();
    [-12, 0, 12].forEach(dx => { ctx.moveTo(cx + dx, cy - 8); ctx.lineTo(cx + dx * 0.8, cy + 16); });
    ctx.moveTo(cx - 21, cy + 4); ctx.lineTo(cx + 21, cy + 4);
    ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(107,74,58,0.5)'; ctx.stroke();
    ctx.roundRect(cx - 27, cy - 12, 54, 7, 3.5);
    kit.fillStroke(PAL.goldDeep, 1.6);
  }

  /** 小花 / 露珠：冒出来时弹一下，之后轻轻摇 */
  private drawFlower(f: Flower): void {
    const { ctx, kit } = this;
    const s = REDUCED ? 1 : easeOutBack(clamp01(f.t / 0.35));
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.scale(s, s);
    if (!REDUCED) ctx.rotate(Math.sin(this.t * 2 + f.x) * 0.12);
    if (f.kind === 'flower') {
      [0, 1, 2, 3, 4].forEach(k => {
        const a = k * Math.PI * 2 / 5;
        ctx.beginPath(); ctx.arc(Math.cos(a) * 5, Math.sin(a) * 5, 4.2, 0, 7);
        kit.fillStroke(PAL.blush, 1.2);
      });
      ctx.beginPath(); ctx.arc(0, 0, 3.4, 0, 7);
      kit.fillStroke(PAL.butter, 1.2);
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -8); ctx.bezierCurveTo(6, -1, 6, 6, 0, 6); ctx.bezierCurveTo(-6, 6, -6, -1, 0, -8);
      ctx.closePath();
      kit.fillStroke('#BFE9FF', 1.4);
      ctx.beginPath(); ctx.ellipse(-1.8, 1, 1.4, 2.2, 0.3, 0, 7);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
    }
    ctx.restore();
  }

  /* ============================== 绘制：选关页小屋 ============================== */
  /** 选关页右上角的乐园小屋：门口探出最高级的团子；有金币可领冒金币泡泡，有能合成的亮红点 */
  drawHouse(): void {
    const { ctx, game, kit } = this;
    if (!game.gardenOpen) return;
    const r = this.house;
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const fresh = game.gardenNew;
    const kick = REDUCED ? 0 : spring(this.houseKick, 0.18);
    const bounce = fresh && !REDUCED ? Math.abs(Math.sin(this.t * 3)) * -5 : 0;
    const press = kit.btnScale('gardenHouse');
    ctx.save();
    ctx.translate(cx, cy + bounce);
    ctx.scale(press * (1 + kick), press * (1 - kick));
    // 圆章底
    ctx.beginPath(); ctx.arc(0, 3, 27, 0, 7); ctx.fillStyle = PAL.shadow; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, 27, 0, 7);
    kit.fillStroke(fresh ? PAL.butter : PAL.paper, 2);
    // 墙 + 屋顶
    ctx.roundRect(-14, -3, 28, 19, 3);
    kit.fillStroke(PAL.butter, 1.6);
    ctx.beginPath(); ctx.moveTo(-19, -2); ctx.lineTo(0, -19); ctx.lineTo(19, -2); ctx.closePath();
    kit.fillStroke(PAL.coral, 1.6);
    ctx.roundRect(-7, 2, 14, 14, 6);
    ctx.fillStyle = PAL.ink; ctx.fill();
    // 门口探头的团子（最高级的那只；乐园还空着就是小猫），尺寸贴合门拱避免探出墙底
    const all = [...game.gardenSlots.filter((d): d is GardenDoll => !!d), ...game.gardenBasket];
    const best = all.reduce<GardenDoll | null>((m, d) => (!m || d.tier > m.tier ? d : m), null);
    const peek = REDUCED ? 0 : Math.max(0, Math.sin(this.t * 1.3)) * 3.5;
    ctx.save();
    ctx.translate(0, 10 - peek);
    kit.drawDoll({ typeId: best?.id ?? 'cat', r: 6.2, blink: this.t }, 'normal', 'dolls');
    ctx.restore();
    // 门前台阶压住团子底边，视觉上更像从门拱里探出头
    ctx.roundRect(-15, 14.5, 30, 3.5, 1.8);
    kit.fillStroke(PAL.mint, 1.2);
    ctx.restore();
    // 红点：篮子里有新团子，或者有能合成的
    if (game.gardenFresh > 0 || game.gardenCanMerge) kit.redDot(r.x + r.w - 6, r.y + 6);
    // 金币泡泡：贴着小屋左下方浮动，避开顶部章节胶囊（y=68..90）
    const coins = game.gardenCoins;
    if (coins > 0) {
      const by = r.y + 32 + (REDUCED ? 0 : Math.sin(this.t * 2.4) * 2);
      const label = `+${coins}`;
      const bw = 26 + label.length * 7;
      kit.card(r.x - bw - 4, by, bw, 20, 10, PAL.butter, 2);
      kit.iconCoin(r.x - bw + 7, by + 10, 5.5);
      kit.label(label, r.x - bw / 2 + 4, by + 10.5, { size: 11, weight: 800, color: PAL.btnInk });
    }
    // 小标签
    kit.card(cx - 20, r.y + r.h + 1, 40, 17, 8.5, PAL.paper, 2);
    kit.label('乐园', cx, r.y + r.h + 9.5, { size: 10.5, weight: 800 });
    // 第一次开放：气泡放在小屋左下方（y = r.y + 34..58），同时避开顶部章节胶囊（y = r.y + 6..28）与下方排行圆章（y = r.y + 86）
    if (fresh) {
      const bobX = REDUCED ? 0 : Math.sin(this.t * 6) * 2;
      const bw = 122, bh = 24;
      const tx = r.x - bw - 10 + bobX;
      const ty = r.y + 34;
      kit.card(tx, ty, bw, bh, 12, PAL.butter, 2);
      kit.label('团子乐园开张啦', tx + bw / 2, ty + bh / 2 + 0.5, { size: 11.5, weight: 800, color: PAL.btnInk });
      ctx.beginPath();
      ctx.moveTo(tx + bw - 1, ty + bh / 2 - 4.5);
      ctx.lineTo(tx + bw + 7, ty + bh / 2);
      ctx.lineTo(tx + bw - 1, ty + bh / 2 + 4.5);
      ctx.closePath();
      kit.fillStroke(PAL.butter, 1.4);
    }
    // 飞进小屋的团子：从下方弧线飞入，越近越小
    this.flights.forEach(f => {
      if (f.t < 0) return;
      const k = easeOutCubic(clamp01(f.t / 0.6));
      const x = f.sx + (cx - f.sx) * k;
      const y = f.sy + (cy - f.sy) * k - Math.sin(k * Math.PI) * 60;
      ctx.save();
      ctx.translate(x, y);
      const s = 1 - 0.5 * k;
      ctx.scale(s, s);
      this.drawTierDoll(f.d, 'happy', 1);
      ctx.restore();
    });
  }

  /** 选关页小屋的点击判定（没开放时不响应；含左侧金币泡泡） */
  hitHouse(x: number, y: number): boolean {
    if (!this.game.gardenOpen) return false;
    const r = this.house;
    if (hit(x, y, { x: r.x - 4, y: r.y - 4, w: r.w + 8, h: r.h + 22 })) return true;
    const coins = this.game.gardenCoins;
    if (coins > 0) {
      const bw = 26 + `+${coins}`.length * 7;
      if (hit(x, y, { x: r.x - bw - 8, y: r.y + 28, w: bw + 8, h: 28 })) return true;
    }
    return false;
  }
}
