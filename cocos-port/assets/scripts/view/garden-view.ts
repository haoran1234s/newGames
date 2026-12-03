/**
 * 团子乐园表现层：小岛园区、合成工坊、金币泡泡，以及选关页右上角的乐园小屋圆章。
 * 规则都在 game-core（tt_garden 存档），这里只管画和手势；团子闲逛、戳一戳等状态纯视觉，不进存档。
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { CONFIG, GARDEN, GARDEN_COLS, GARDEN_ROWS, GARDEN_SLOTS, GARDEN_MAX_TIER, GARDEN_ZONE_IDS, ITEMS } from '../core/game-core';
import type { ClawGame, GardenDoll, GardenMergeStep, GardenOrder, GardenZoneId, ItemId } from '../core/game-core';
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
  showToast(text: string): void;
  /** 飘一行字（如 +1 金币） */
  floatText(x: number, y: number, text: string, color: string, size: number): void;
}

/* ------------------------------ 布局 ------------------------------ */
const W = CONFIG.W;
const MAP: Rect = { x: 12, y: 96, w: W - 24, h: 273 };
const BOARD: Rect = { x: 20, y: 447, w: W - 40, h: 119 };
const CELL_W = BOARD.w / GARDEN_COLS;
const CELL_H = BOARD.h / GARDEN_ROWS;
/** 第 i 个落脚点的中心 */
const slotCenter = (i: number): { x: number; y: number } => ({
  x: BOARD.x + CELL_W * (i % GARDEN_COLS + 0.5),
  y: BOARD.y + CELL_H * (Math.floor(i / GARDEN_COLS) + 0.5) + 1,
});
/** 屏幕坐标落在第几格（不在草地上为 -1） */
const cellAt = (x: number, y: number): number => {
  const g = BOARD;
  if (x < g.x || x > g.x + g.w || y < g.y || y > g.y + g.h) return -1;
  const c = clamp(Math.floor((x - g.x) / CELL_W), 0, GARDEN_COLS - 1);
  const r = clamp(Math.floor((y - g.y) / CELL_H), 0, GARDEN_ROWS - 1);
  return r * GARDEN_COLS + c;
};
/** 团子显示半径（等级越高越大） */
const TIER_SCALE = [1, 1, 1.12, 1.25, 1.4];
const dollR = (tier: number) => 20 * TIER_SCALE[clamp(tier, 1, GARDEN_MAX_TIER)];

/** 顶栏：返回 / 图鉴胶囊；草地上方的金币泡泡；篮子；一键合成；去捞团子 */
const BACK: Rect = { x: 14, y: 12, w: 33, h: 33 };
const BACK_MAP: Rect = { x: 15, y: 13, w: 86, h: 31 };
const CODEX_PILL: Rect = { x: 53, y: 14, w: 55, h: 29 };
const GUIDE: Rect = { x: 115, y: 14, w: 49, h: 29 };
const COIN_BUBBLE: Rect = { x: 276, y: 64, w: 83, h: 24 };
const BASKET: Rect = { x: 20, y: 570, w: 160, h: 32 };
const MERGE_BTN: Button = { x: 192, y: 570, w: 162, h: 32, label: '一键合成' };
const PLAY_BTN: Button = { x: 15, y: 613, w: W - 30, h: 40, label: '去捞团子' };
const ORDER_ROW: Rect = { x: 20, y: 416, w: W - 40, h: 25 };
const TABS = [
  { x: 22, y: 374, w: 77, h: 24, label: '地图' },
  { x: 108, y: 374, w: 77, h: 24, label: '工坊' },
  { x: 194, y: 374, w: 77, h: 24, label: '公寓' },
  { x: 280, y: 374, w: 73, h: 24, label: '摆设施' },
];
const ZONES: Record<GardenZoneId, { x: number; y: number; w: number; h: number; color: string }> = {
  mushroom: { x: 40, y: 124, w: 136, h: 42, color: PAL.lavender },
  spring: { x: 205, y: 123, w: 131, h: 42, color: PAL.mint },
  dessert: { x: 45, y: 172, w: 119, h: 74, color: PAL.butter },
  apartment: { x: 210, y: 173, w: 114, h: 83, color: PAL.lavender },
  strawberry: { x: 198, y: 262, w: 132, h: 83, color: PAL.blush },
};
const WORKSHOP: Rect = { x: 49, y: 266, w: 114, h: 80 };
const FACILITY_LIST: Rect = { x: 22, y: 436, w: 331, h: 35 };
const FLOOR_BUTTON: Rect = { x: 71, y: 154, w: 233, h: 32 };
const FLOOR_PAGE: Rect = { x: 27, y: 550, w: 321, h: 31 };
const UNLOCK_BUTTON: Rect = { x: 73, y: 484, w: 229, h: 35 };
const RESIDENCE_ROW: Rect = { x: 43, y: 243, w: 289, h: 39 };
const FLOOR_NAMES = ['卧室', '甜品店', '游戏房', '音乐室', '屋顶花园'];
/** 选关页右上角的乐园小屋圆章（金币胶囊正下方） */
const GARDEN_HOUSE: Rect = { x: W - 70, y: 62, w: 56, h: 56 };

const hit = (x: number, y: number, r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** 棋盘上一只团子的视觉状态 */
interface Pet {
  ox: number; oy: number;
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
  ox: 0, oy: 0, sq: 9,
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
  private page: 'map' | 'workshop' | 'zone' | 'guide' = 'map';
  private zone: GardenZoneId = 'strawberry';
  private floorPage = 0;
  private selected = -1;
  private flowers: Flower[] = [];
  private flowerAcc = 0;
  private readonly labels: Parameters<GardenKit['label']>[] = [];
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
    this.page = 'map';
    this.selected = -1;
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

    const { slots } = this.game.gardenBoard;
    this.pets.forEach((p, i) => {
      p.sq += raw; p.pop += raw; p.blink += raw;
      p.pokeIdle += raw;
      if (p.pokeIdle > 1.1) p.pokeN = 0;
      p.happy = Math.max(0, p.happy - raw);
      if (!slots[i] || this.drag?.from === i) return;
      const k = Math.max(0, 1 - raw * 9);
      p.ox *= k; p.oy *= k;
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

    // 小岛路边随机冒小花 / 露珠（最多 3 个）
    this.flowerAcc += raw;
    if (this.flowerAcc >= 30 && this.flowers.length < 3) {
      this.flowerAcc = rand(0, 6);
      const flower = [[180, 184], [173, 240], [179, 300], [183, 327]].find(([x, y]) => !this.flowers.some(f => f.x === x && f.y === y));
      if (flower) this.flowers.push({ x: flower[0], y: flower[1], t: 0, kind: Math.random() < 0.6 ? 'flower' : 'dew' });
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
    if (this.drag) return;
    const press = (key: string, r: Rect, silent = false) => {
      if (!hit(x, y, r)) return false;
      kit.pressBtn(key, r.x + r.w / 2, r.y + r.h / 2, silent);
      return true;
    };
    if (press('gardenBack', this.page === 'map' ? BACK : BACK_MAP)) {
      if (this.selected >= 0) this.selected = -1;
      else if (this.page === 'map') game.goLevels();
      else this.page = 'map';
      return;
    }
    if (game.gardenCoins > 0 && press('gardenCoin', COIN_BUBBLE, true)) { this.collect(); return; }
    if (press('gardenPlay', PLAY_BTN)) {
      if (this.onPlay) this.onPlay();
      else game.goLevels();
      return;
    }
    if (this.selected >= 0) {
      const slot = this.selected;
      this.selected = -1;
      for (const [i, id] of GARDEN_ZONE_IDS.entries()) {
        if (!hit(x, y, this.residenceRow(i))) continue;
        const moved = game.gardenHouseDoll(slot, id);
        this.feedback(moved ? '已入住' + GARDEN.zones[moved].name : '园区未开放或已经住满', !!moved);
        return;
      }
      return;
    }
    if (this.page === 'zone') { this.touchZone(x, y); return; }
    if (this.page === 'guide') return;
    if (this.page === 'map' && press('gardenCodex', CODEX_PILL)) { game.goCodex(); return; }
    if (this.page === 'map' && press('gardenGuide', GUIDE)) { this.page = 'guide'; return; }
    const tab = TABS.findIndex(r => hit(x, y, r));
    if (tab === 0) { this.page = 'map'; return; }
    if (tab === 1) { this.page = 'workshop'; return; }
    if (tab === 2) { this.openZone('apartment'); return; }
    if (tab === 3) { this.openZone(this.zone === 'apartment' ? 'strawberry' : this.zone); return; }
    if (this.page === 'map') {
      const zone = GARDEN_ZONE_IDS.find(id => hit(x, y, ZONES[id]));
      if (zone) { this.openZone(zone); return; }
      if (hit(x, y, WORKSHOP)) { this.page = 'workshop'; return; }
      const fi = this.flowers.findIndex(f => (x - f.x) ** 2 + (y - f.y) ** 2 < 12 ** 2);
      if (fi >= 0) {
        const [f] = this.flowers.splice(fi, 1);
        game.gardenPickFlower();
        kit.burst(f.x, f.y, [PAL.blush, PAL.butter, PAL.paper], 5, 'dot', 180);
        kit.floatText(f.x, f.y - 14, '+1', PAL.scoreInk, 14);
        return;
      }
    }
    if (hit(x, y, ORDER_ROW)) {
      const order = game.gardenOrder;
      const slot = game.gardenBoard.slots.findIndex(d => d?.id === order.id && d.tier === order.tier);
      const reward = game.gardenDeliverOrder(slot);
      this.feedback(reward ? '已交付 · ' + this.rewardLabel(reward) : '先把订单团子放进棋盘', !!reward);
      return;
    }
    if (press('gardenBasket', BASKET, true)) { this.place(); return; }
    if (press('gardenMerge', MERGE_BTN, true)) { this.mergeAll(); return; }
    const idx = cellAt(x, y);
    if (idx >= 0 && game.gardenBoard.slots[idx]) this.drag = { from: idx, x, y, sx: x, sy: y, moved: false, touchId };
  }

  private touchZone(x: number, y: number): void {
    const { game } = this;
    const z = game.gardenZone(this.zone);
    if (!z.open) {
      if (hit(x, y, UNLOCK_BUTTON)) {
        const ok = game.gardenUnlockZone(this.zone);
        this.feedback(ok ? '新园区开放啦！' : '金币不足', ok);
      }
    } else if (this.zone === 'apartment') {
      if (hit(x, y, FLOOR_BUTTON)) {
        const ok = game.gardenBuildFloor();
        if (ok) this.floorPage = Math.floor(z.floors / 5);
        this.feedback(ok ? '新楼层落成！' : '金币不足', ok);
      } else if (hit(x, y, FLOOR_PAGE)) {
        this.floorPage = clamp(this.floorPage + (x < W / 2 ? -1 : 1), 0, Math.floor((z.floors - 1) / 5));
      }
    } else {
      const index = Math.floor((y - FACILITY_LIST.y) / 43);
      const facility = GARDEN.zones[this.zone].facilities[index];
      if (facility && hit(x, y, this.facilityRow(index)) && !z.facilities.includes(index)) {
        const ok = game.gardenBuyFacility(this.zone, index);
        this.feedback(ok ? '摆好了' + facility.name + '！' : '金币不足', ok);
      }
    }
  }

  private openZone(id: GardenZoneId): void {
    this.zone = id;
    this.floorPage = 0;
    this.page = 'zone';
  }

  private facilityRow(i: number): Rect { return { ...FACILITY_LIST, y: FACILITY_LIST.y + i * 43 }; }
  private residenceRow(i: number): Rect { return { ...RESIDENCE_ROW, y: RESIDENCE_ROW.y + i * 43 }; }

  private feedback(text: string, ok: boolean): void {
    this.kit.sfx.play(ok ? 'gardenPlace' : 'gardenNo');
    this.kit.showToast(text);
  }

  /** 手指移动：拖着团子走（仅响应同一根手指） */
  touchMove(x: number, y: number, touchId?: number): void {
    const d = this.drag;
    if (!d || (touchId !== undefined && d.touchId !== undefined && d.touchId !== touchId)) return;
    d.x = x;
    d.y = y;
    if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 8) d.moved = true;
  }

  /** 取消拖拽（切后台 / 系统打断触摸）：把团子温和放回原位，不触发戳一戳或合成 */
  touchCancel(touchId?: number): void {
    const d = this.drag;
    if (!d || (touchId !== undefined && d.touchId !== undefined && d.touchId !== touchId)) return;
    this.drag = null;
    const p = this.pets[d.from];
    if (p) p.sq = 0;
  }

  /** 手指抬起：没拖动 = 戳一下；拖到同款身上 = 合成；拖到别处 = 换位置 */
  touchEnd(touchId?: number): void {
    const d = this.drag;
    if (!d || (touchId !== undefined && d.touchId !== undefined && d.touchId !== touchId)) return;
    this.drag = null;
    const { game, kit } = this;
    if (!d.moved) {
      this.poke(d.from);
      this.selected = d.from;
      return;
    }
    const to = cellAt(d.x, d.y);
    const { slots } = game.gardenBoard;
    const a = slots[d.from], b = to >= 0 ? slots[to] : null;
    // 落点相对新格子的偏移，让团子从松手的位置落下去（看起来是被放下的）
    const land = (i: number) => {
      const c = slotCenter(i);
      const q = this.pets[i];
      q.ox = clamp(d.x - c.x, -9, 9); q.oy = clamp(d.y - c.y, -7, 7);
      q.sq = 0;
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
    p.ox = clamp(BASKET.x + 36 - c.x, -70, 70); p.oy = clamp(BASKET.y + 20 - c.y, 0, 75);
    p.pop = 0; p.sq = 0.05;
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
      p.pop = 0; p.happy = 1.2;
    }
    if (n > 0) kit.sfx.play('gardenMerge', step.tier);
    if (step.opened !== undefined) {
      const p = slotCenter(step.opened);
      kit.floatText(p.x, p.y - 14, '开新格！', PAL.timeInk, 11);
    }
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
    const { game, kit } = this;
    this.labels.length = 0;
    const title = this.page === 'zone' ? GARDEN.zones[this.zone].name : this.page === 'workshop' ? '合成工坊' : this.page === 'guide' ? '玩法循环' : '团子小岛';
    if (this.page === 'map') {
      kit.drawRoundBtn(BACK, 'back', 'gardenBack');
      this.pill(CODEX_PILL, '图鉴', PAL.paper);
      this.pill(GUIDE, '玩法', PAL.paper);
    } else this.pill(BACK_MAP, '‹  回到小岛', PAL.paper);
    kit.drawCoinPill(W - 126, 29, game.coins);
    this.pill({ x: W - 120, y: 15, w: 65, h: 27 }, '乐园 Lv.' + game.gardenLevel, PAL.mint);
    this.label(title, 16, 70, { size: 26, weight: 900, align: 'left' });
    const rate = Math.round(game.gardenRate * 10) / 10;
    this.label(rate ? '每小时 ' + rate + ' 金币 · 最多攒 ' + GARDEN.capHours + ' 小时' : '捞团子、摆设施，让乐园慢慢长大', 18, 88, { size: 9, weight: 700, color: PAL.ink2, align: 'left' });
    const coins = game.gardenCoins;
    if (coins > 0) this.pill(COIN_BUBBLE, '+' + coins + ' 领取', PAL.butter);

    if (this.page === 'map' || this.page === 'workshop') {
      const canMerge = game.gardenCanMerge;
      const { slots, basket } = game.gardenBoard;
      const order = game.gardenOrder;
      const match = slots.some(d => d?.id === order.id && d.tier === order.tier);
      if (this.page === 'map') this.drawIsland(canMerge || basket.length > 0 || match);
      else this.drawShowcase();
      this.drawWorkshop(canMerge, match);
    } else if (this.page === 'zone') this.drawZone();
    else this.drawGuide();
    kit.drawButton(PLAY_BTN, true, 'gardenPlay');
    this.flushLabels();
    this.drawDraggedDoll();
    if (this.selected >= 0) {
      this.drawResidence();
      this.flushLabels();
    }
  }

  private label(...args: Parameters<GardenKit['label']>): void {
    this.labels.push(args);
  }

  private flushLabels(): void {
    for (const args of this.labels) this.kit.label(...args);
    this.labels.length = 0;
  }

  private pill(r: Rect, text: string, color: string, size = 10): void {
    this.kit.card(r.x, r.y, r.w, r.h, r.h / 2, color, 1);
    this.label(text, r.x + r.w / 2, r.y + r.h / 2 + 0.5, { size, weight: 800 });
  }

  private rewardLabel(reward: GardenOrder['reward']): string {
    if (reward.kind === 'facility') return GARDEN.zones[reward.zone].facilities[reward.facility].name;
    if (reward.kind === 'zone') return '解锁' + GARDEN.zones[reward.zone].name;
    return '+' + reward.coins + ' 金币';
  }

  private drawWorkshop(canMerge: boolean, match: boolean): void {
    const { ctx, game, kit } = this;
    const { slots, open, basket } = game.gardenBoard;
    const order = game.gardenOrder, dragged = this.drag && slots[this.drag.from];
    const over = this.drag?.moved ? cellAt(this.drag.x, this.drag.y) : -1;
    const cells = slots.map((d, i) => {
      if (!open[i]) return 'locked';
      const matching = this.drag?.moved && d && dragged && d.id === dragged.id && d.tier === dragged.tier && d.tier < GARDEN_MAX_TIER;
      return matching || over === i ? 'target' : 'open';
    });
    ctx.drawStaticGraphics('garden-board:' + cells.join(','), () => {
      kit.card(12, 400, 351, 205, 15, '#F9EBD7', 2);
      kit.card(ORDER_ROW.x, ORDER_ROW.y, ORDER_ROW.w, ORDER_ROW.h, 9, PAL.paper, 1);
      for (let i = 0; i < cells.length; i++) {
        const p = slotCenter(i), cell = cells[i];
        this.shapeRect(p.x - CELL_W / 2 + 1.5, p.y - CELL_H / 2 + 0.5, CELL_W - 3, CELL_H - 3, 4,
          cell === 'locked' ? '#D6E6C0' : cell === 'target' ? PAL.blush : PAL.paper, 0.85);
        if (cell === 'locked') {
          this.lock(p.x + 4, p.y - 1);
          this.tuft(p.x - 11, p.y + 7);
        }
      }
    });
    this.label('合成工坊', 23, 409, { size: 10, weight: 900, align: 'left' });
    this.label('草丛旁合成可开格', 350, 409, { size: 9, weight: 800, align: 'right' });
    this.pill({ x: 222, y: 419, w: 126, h: 19 }, (match ? '交付领：' : '奖励：') + this.rewardLabel(order.reward), match ? PAL.mint : PAL.cream, 9);
    this.label('订单：Lv' + order.tier + ' ' + ITEMS[order.id].name, 52, 429, { size: 10, weight: 800, align: 'left' });
    this.miniDoll({ id: order.id, tier: order.tier }, 36, 429, 0.36);
    slots.forEach((d, i) => { if (d && i !== this.drag?.from) this.drawPet(d, i); });
    const basketLabel = basket.length ? '篮子 ' + basket.length + ' 只 · 放入' : '篮子空空';
    kit.card(BASKET.x, BASKET.y, BASKET.w, BASKET.h, 15, PAL.paper, 1);
    ctx.save(); ctx.translate(BASKET.x + 18, BASKET.y + 17); ctx.scale(0.42, 0.42);
    this.drawBasket(0, 0, basket[0] ?? null);
    ctx.restore();
    this.label(basketLabel, BASKET.x + 37, BASKET.y + 16, { size: 11, weight: 800, align: 'left' });
    if (basket.length && slots.some((d, i) => !d && open[i])) kit.redDot(BASKET.x + BASKET.w - 12, BASKET.y + 7);
    kit.drawButton(MERGE_BTN, canMerge, 'gardenMerge');
  }

  private drawDraggedDoll(): void {
    if (!this.drag) return;
    const { ctx, game } = this;
    const { x, y, moved, from } = this.drag;
    const doll = game.gardenBoard.slots[from];
    if (!doll) return;
    const p = moved ? { x, y } : this.petPos(from);
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(0.56, 0.56);
    this.drawTierDoll(doll, moved ? 'shock' : 'happy', this.pets[from].blink);
    ctx.restore();
  }

  private shapeRect(x: number, y: number, w: number, h: number, r: number, color: string, line = 1.5): void {
    this.ctx.roundRect(x, y, w, h, r);
    this.kit.fillStroke(color, line);
  }

  private oval(x: number, y: number, w: number, h: number, color: string, line = 1.35): void {
    const { ctx, kit } = this;
    ctx.beginPath(); ctx.ellipse(x, y, w, h, 0, 0, 7);
    if (line) kit.fillStroke(color, line);
    else { ctx.fillStyle = color; ctx.fill(); }
  }

  private line(points: readonly number[], color: string = PAL.line, width = 1.5): void {
    const { ctx } = this;
    ctx.beginPath(); ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  }

  private lock(x: number, y: number): void {
    const { ctx } = this;
    ctx.beginPath(); ctx.arc(x, y - 2, 3, Math.PI, 2 * Math.PI);
    ctx.strokeStyle = PAL.line; ctx.lineWidth = 1; ctx.stroke();
    this.shapeRect(x - 4.5, y - 2, 9, 7, 2, PAL.honey, 1);
  }

  private tuft(x: number, y: number): void {
    this.line([x - 5, y, x - 3, y - 3, x, y, x + 1, y - 5, x + 4, y - 1], '#739D76', 1.25);
  }

  private miniDoll(d: GardenDoll, x: number, y: number, scale: number, phase = 0): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    this.drawTierDoll(d, 'normal', this.t + phase);
    ctx.restore();
  }

  private navigation(active: number): void {
    for (let i = 0; i < TABS.length; i++) this.pill(TABS[i], TABS[i].label, i === active ? PAL.mint : PAL.paper);
  }

  private drawIslandTerrain(zones: readonly ReturnType<ClawGame['gardenZone']>[]): void {
    const { ctx, kit } = this;
    kit.card(MAP.x, MAP.y, MAP.w, MAP.h, 19, '#D8EFEA', 3);
    for (let i = 0; i < 8; i++) {
      const x = i % 2 ? 340 : 31, y = 118 + i * 31;
      this.line([x - 5, y, x, y + 2, x + 5, y], '#96C8C2', 1.1);
    }
    for (const depth of [6, 0]) {
      ctx.save(); ctx.translate(0, depth);
      ctx.beginPath(); ctx.moveTo(180, 107);
      ctx.bezierCurveTo(227, 95, 291, 117, 306, 160);
      ctx.bezierCurveTo(326, 183, 310, 215, 332, 237);
      ctx.bezierCurveTo(349, 272, 307, 298, 313, 320);
      ctx.bezierCurveTo(325, 355, 251, 361, 197, 354);
      ctx.bezierCurveTo(138, 352, 74, 367, 53, 338);
      ctx.bezierCurveTo(40, 318, 62, 291, 45, 263);
      ctx.bezierCurveTo(21, 233, 55, 199, 59, 170);
      ctx.bezierCurveTo(61, 128, 125, 122, 180, 107);
      ctx.closePath(); kit.fillStroke(depth ? PAL.honey : '#DCEBC1', 1.8); ctx.restore();
    }
    const road = (color: string, w: number) => {
      ctx.beginPath(); ctx.moveTo(189, 350);
      ctx.bezierCurveTo(252, 318, 132, 284, 183, 243);
      ctx.bezierCurveTo(234, 202, 157, 184, 199, 116);
      ctx.moveTo(182, 244); ctx.quadraticCurveTo(137, 219, 108, 223);
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
    };
    road('#C69F76', 14); road('#FCE7B8', 11);
    ctx.setLineDash([2, 5]); road('#9A7357', 1.25); ctx.setLineDash([]);
    for (const [x, y] of [[66, 171], [51, 244], [173, 204], [305, 183], [322, 268], [161, 342], [302, 353]]) this.tree(x, y, 0.68);
    for (const [index, id] of GARDEN_ZONE_IDS.entries()) {
      const r = ZONES[id], z = zones[index], mid = r.x + r.w / 2;
      if (!z.open) {
        this.cloud(mid, r.y + 15);
        if (id === 'apartment') this.towerIcon(mid, r.y + 54, 0);
      } else {
        this.oval(mid, r.y + r.h - 18, r.w * 0.42, 11, r.color);
        if (id === 'apartment') this.towerIcon(mid, r.y + 60, z.floors);
        else if (id === 'spring') this.oval(mid, r.y + 18, 28, 12, PAL.mintDeep);
        else if (id === 'mushroom') this.tree(mid, r.y + 17, 0.64, PAL.lavender);
        else {
          const n = z.facilities.length;
          if (n) z.facilities.forEach((index, i) => this.facility(id, index, r.x + (i + 1) * r.w / (n + 1), r.y + r.h - 17, n > 2 ? 0.53 : 0.75));
          else { this.tree(mid - 19, r.y + r.h - 20, 0.7, r.color); this.facility(id, -1, mid + 12, r.y + r.h - 16, 0.66); }
        }
      }
    }
    this.building(105, 325, PAL.lavender, true);
  }

  private drawIsland(workshopReady: boolean): void {
    const { ctx, game, kit } = this;
    const zones = GARDEN_ZONE_IDS.map(id => game.gardenZone(id));
    const terrainKey = zones.map(z => z.open ? z.floors + ':' + z.facilities.join(',') : '-').join('/');
    ctx.drawStaticGraphics('garden-island:' + terrainKey, () => this.drawIslandTerrain(zones));
    for (const [index, id] of GARDEN_ZONE_IDS.entries()) {
      const { residents, open } = zones[index], r = ZONES[id];
      if (open) this.drawResidents(residents, r.x + 13, r.y + r.h - 27, r.w - 26, 5, 0.38);
    }
    this.flowers.forEach(f => this.drawFlower(f));
    for (const [index, id] of GARDEN_ZONE_IDS.entries()) {
      const r = ZONES[id], z = zones[index], cfg = GARDEN.zones[id];
      const text = !z.open ? '解锁' + cfg.name + ' · ' + cfg.cost + '金' : cfg.name + '  ' + (id === 'apartment' ? z.floors + '层' : z.residents.length + '/' + z.capacity);
      this.pill({ x: r.x, y: r.y + r.h - 20, w: r.w, h: 20 }, text, z.open ? r.color : PAL.paper, 9.5);
    }
    this.pill({ x: WORKSHOP.x, y: 326, w: WORKSHOP.w, h: 20 }, '合成工坊', PAL.lavender);
    if (workshopReady) kit.redDot(153, 328);
    this.navigation(0);
  }

  private tree(x: number, y: number, scale: number, color: string = PAL.mintDeep): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    this.shapeRect(-3, -20, 6, 20, 2, PAL.honey);
    this.oval(0, -24, 18, 15, color);
    this.line([-8, -24, -5, -26, -2, -24, 1, -26, 4, -24], PAL.paper, 1.2);
    ctx.restore();
  }

  private cloud(x: number, y: number): void {
    const { ctx, kit } = this;
    ctx.beginPath(); ctx.moveTo(x - 39, y + 8);
    ctx.quadraticCurveTo(x - 48, y - 4, x - 29, y - 6);
    ctx.quadraticCurveTo(x - 26, y - 22, x - 10, y - 16);
    ctx.quadraticCurveTo(x, y - 33, x + 15, y - 18);
    ctx.quadraticCurveTo(x + 32, y - 19, x + 30, y - 7);
    ctx.quadraticCurveTo(x + 49, y - 6, x + 40, y + 8);
    ctx.closePath(); kit.fillStroke(PAL.paper, 1.25);
  }

  private building(x: number, y: number, roof: string, workshop = false): void {
    const { ctx, kit } = this;
    this.shapeRect(x - 22, y - 31, 44, 31, 3, PAL.cream);
    ctx.beginPath(); ctx.moveTo(x - 28, y - 31); ctx.lineTo(x, y - 51); ctx.lineTo(x + 28, y - 31); ctx.closePath();
    kit.fillStroke(roof, 1.8);
    this.shapeRect(x - 8, y - 21, 16, 21, 6, workshop ? PAL.honey : PAL.mint);
    this.shapeRect(x - 17, y - 23, 7, 7, 2, PAL.mint);
    this.shapeRect(x + 10, y - 23, 7, 7, 2, PAL.mint);
  }

  private towerIcon(x: number, y: number, floors: number): void {
    const visible = Math.max(1, Math.min(floors, 5));
    this.shapeRect(x - 24, y - 13 * visible - 2, 48, 13 * visible + 2, 4, PAL.honey);
    for (let i = 0; i < visible; i++) {
      const cy = y - 13 * (i + 1) + 1;
      this.shapeRect(x - 21, cy, 42, 11, 2, [PAL.blush, PAL.butter, PAL.mint, PAL.lavender, PAL.mintDeep][i], 0.95);
      this.shapeRect(x - 13, cy + 3, 8, 5, 1, PAL.paper, 0.75);
      this.shapeRect(x + 2, cy + 3, 13, 5, 1, PAL.paper, 0.75);
    }
    this.shapeRect(x - 26, y - 13 * visible - 6, 52, 5, 2, PAL.coral);
  }

  private facility(zone: GardenZoneId, index: number, x: number, y: number, scale: number): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    if (zone === 'strawberry' && index === 0) {
      this.line([-26, 0, -16, -45, 18, -45, 26, 0], PAL.line, 3);
      this.line([-11, -43, -11, -11, 10, -11, 10, -43], PAL.line, 1.5);
      this.shapeRect(-14, -14, 28, 5, 2, PAL.coral);
    } else if (zone === 'strawberry' && index === 1) {
      this.line([-17, 0, 0, -29, 17, 0], PAL.line, 3);
      this.oval(0, -31, 22, 22, PAL.paper, 2);
      for (const [dx, dy] of [[0, -20], [18, 9], [-18, 9]]) {
        this.line([0, -31, dx, dy - 31], PAL.line, 1);
        this.shapeRect(dx - 6, dy - 34, 12, 8, 3, dy < 0 ? PAL.coral : dx > 0 ? PAL.mint : PAL.lavender, 1);
      }
      this.oval(0, -31, 4, 4, PAL.gold);
    } else if (zone === 'strawberry' || index < 0) {
      this.line([-16, -13, -16, 0], PAL.line, 2); this.line([16, -13, 16, 0], PAL.line, 2);
      this.shapeRect(-20, -21, 40, 14, 3, PAL.honey);
      this.shapeRect(-22, -8, 44, 6, 3, PAL.butter);
    } else if (zone === 'dessert' && index === 0) {
      this.shapeRect(-24, -38, 48, 38, 5, PAL.cream);
      this.shapeRect(-15, -28, 30, 15, 2, PAL.honey);
      for (let i = 0; i < 6; i++) this.shapeRect(-27 + 9 * i, -41, 9, 12, 2, i % 2 ? PAL.cream : PAL.coral, 1);
      this.oval(17, -1, 6, 6, PAL.honey);
    } else if (zone === 'spring') {
      this.oval(0, -9, 32, 13, PAL.mintDeep);
      this.oval(0, -11, 27, 9, '#D8EFEA');
      this.line([-17, -11, -11, -8, -5, -11], '#75B5AC', 1.4);
    } else this.building(0, 0, zone === 'mushroom' ? PAL.lavender : PAL.coral);
    ctx.restore();
  }

  private drawResidents(dolls: ReadonlyArray<Readonly<GardenDoll>>, x: number, y: number, width: number, max: number, scale: number): void {
    const n = Math.min(dolls.length, max);
    for (let i = 0; i < n; i++) {
      const phase = i * 1.21;
      const dx = REDUCED ? 0 : Math.sin(this.t * 1.08 + phase) * 4;
      const dy = REDUCED ? 0 : Math.cos(this.t * 0.67 + phase) * 2;
      const { ctx, kit } = this, d = dolls[i];
      ctx.save(); ctx.translate(x + width * (i + 0.5) / n + dx, y + dy);
      kit.drawDoll({ typeId: d.id, r: dollR(d.tier) * scale, blink: this.t + phase }, 'normal', 'dolls');
      ctx.restore();
    }
  }

  private drawShowcase(): void {
    const { ctx, game, kit } = this;
    kit.card(MAP.x, MAP.y, MAP.w, MAP.h, 20, '#D8EFEA', 3);
    this.cloud(85, 154); this.cloud(299, 151);
    this.oval(W / 2, 280, 156, 61, '#DCEBC1');
    this.tree(49, 273, 1.05); this.tree(323, 285, 1.12);
    this.facility('dessert', 0, 85, 255, 0.95);
    this.facility('strawberry', 1, 278, 259, 1.06);
    this.oval(W / 2, 302, 114, 27, PAL.honey, 1.75);
    this.oval(W / 2, 296, 114, 26, PAL.butter, 1.55);
    for (const [x, y] of [[120, 214], [174, 187], [228, 217]]) {
      ctx.beginPath(); kit.starPath(x, y, 5); kit.fillStroke(PAL.gold, 1);
    }
    this.pill({ x: 29, y: 108, w: 105, h: 24 }, '明星表演台', PAL.paper, 11);
    const stars = game.gardenShowcase;
    const n = stars.length;
    if (!n) this.label('捞到的团子会登上表演台', W / 2, 292, { size: 12, weight: 800 });
    for (let i = 0; i < n; i++) {
      const d = stars[i], x = W / 2 + (i - (n - 1) / 2) * 46;
      const y = 281 + (REDUCED ? 0 : Math.sin(this.t * 2.1 + i) * 3);
      this.miniDoll(d, x, y, 0.83, i);
    }
    this.pill({ x: 119, y: 333, w: 137, h: 21 }, '表演团子 ' + n + ' / 4', PAL.blush);
    this.navigation(1);
  }

  private drawZone(): void {
    const { game, kit } = this, id = this.zone, z = game.gardenZone(id), cfg = GARDEN.zones[id];
    kit.card(12, 96, 351, 506, 19, z.open ? '#E3F0D9' : '#D8EFEA', 3);
    if (!z.open) {
      this.cloud(108, 200); this.cloud(265, 206); this.cloud(187, 166);
      this.oval(W / 2, 335, 114, 53, '#DCEBC1');
      if (id === 'apartment') this.towerIcon(W / 2, 326, 5);
      else if (id === 'spring') this.facility(id, 0, W / 2, 343, 1.55);
      else this.building(W / 2, 324, ZONES[id].color);
      this.label(cfg.name + '尚未开放', W / 2, 420, { size: 16, weight: 900 });
      this.pill(UNLOCK_BUTTON, cfg.cost + ' 金币 · 解锁' + cfg.name, game.coins >= cfg.cost ? PAL.butter : PAL.track, 13);
      return;
    }
    this.pill({ x: 26, y: 107, w: 133, h: 25 }, z.residents.length + ' / ' + z.capacity + ' 位邻居', PAL.mint, 11);
    if (id === 'apartment') { this.drawApartment(z); return; }
    this.pill({ x: 216, y: 107, w: 133, h: 25 }, '园区 Lv.' + (1 + z.facilities.length), ZONES[id].color, 11);
    const { ctx } = this;
    const patches = [[88, 282], [255, 258], [241, 354], [84, 354]];
    const occupancy = z.residents.length / z.capacity;
    ctx.drawStaticGraphics('garden-zone:' + id + ':' + occupancy + ':' + z.facilities.join(','), () => {
      this.shapeRect(28, 142, 319, 8, 4, PAL.track, 1);
      if (occupancy > 0) {
        const width = Math.min(317, Math.max(4, 317 * occupancy));
        ctx.roundRect(29, 143, width, 6, 3); ctx.fillStyle = PAL.mintDeep; ctx.fill();
      }
      this.tree(48, 260, 0.9); this.tree(325, 267, 0.9); this.tree(323, 357, 0.86);
      ctx.beginPath(); ctx.moveTo(33, 379); ctx.bezierCurveTo(208, 415, 110, 238, 343, 219);
      ctx.strokeStyle = PAL.honey; ctx.lineWidth = 17; ctx.stroke();
      this.oval(84, 354, 53, 16, PAL.butter);
      this.facility(id, -1, 84, 349, 0.85);
      z.facilities.forEach((index, i) => {
        const [x, y] = patches[i];
        this.oval(x, y, 57, 17, ZONES[id].color);
        this.facility(id, index, x, y - 1, 1.15);
      });
    });
    this.drawResidents(z.residents, 41, 346, 84, GARDEN.baseCapacity, 0.47);
    let offset = GARDEN.baseCapacity;
    z.facilities.forEach((index, i) => {
      const [x, y] = patches[i], cap = cfg.facilities[index].capacity;
      this.drawResidents(z.residents.slice(offset, offset + cap), x - 45, y - 6, 90, cap, 0.51);
      offset += cap;
    });
    kit.card(14, 398, 347, 203, 15, PAL.paper, 1);
    this.label('摆设施', 26, 419, { size: 16, weight: 900, align: 'left' });
    this.label('空地 ' + GARDEN.baseCapacity + ' 位＋设施容量', 347, 420, { size: 9, weight: 800, align: 'right', color: PAL.ink2 });
    cfg.facilities.forEach((f, i) => {
      const r = this.facilityRow(i), owned = z.facilities.includes(i);
      kit.card(r.x, r.y, r.w, r.h, 10, owned ? PAL.mint : PAL.cream, 1);
      this.label(f.name + '  ·  +' + f.capacity + '位', r.x + 13, r.y + r.h / 2, { size: 12, weight: 800, align: 'left' });
      this.pill({ x: 235, y: r.y + 6, w: 108, h: 23 }, owned ? '已摆放' : f.cost + ' 金币 · 摆放', owned ? PAL.paper : PAL.butter, 10);
    });
  }

  private drawApartment(z: ReturnType<ClawGame['gardenZone']>): void {
    const { kit } = this;
    this.pill(FLOOR_BUTTON, z.floorCost + ' 金币 · 盖第' + (z.floors + 1) + '层   +4位', PAL.butter, 12);
    const first = this.floorPage * 5, last = Math.min(first + 5, z.floors);
    for (let level = first; level < last; level++) {
      const y = 478 - (level - first) * 69, color = [PAL.blush, PAL.honey, PAL.mint, PAL.lavender, '#DCEBC1'][level % 5];
      kit.card(53, y, 269, 61, 7, color, 2);
      this.shapeRect(69, y + 27, 39, 24, 4, PAL.paper, 1.1);
      this.line([88.5, y + 27, 88.5, y + 51], PAL.line, 1);
      this.line([69, y + 39, 108, y + 39], PAL.line, 1);
      this.drawResidents(z.residents.slice(level * GARDEN.floorCapacity, (level + 1) * GARDEN.floorCapacity),
        122, y + 42, 179, GARDEN.floorCapacity, 0.62);
      this.label('第' + (level + 1) + '层  ' + FLOOR_NAMES[level % FLOOR_NAMES.length], 68, y + 13, { size: 11, weight: 900, align: 'left' });
    }
    this.pill(FLOOR_PAGE, '‹     ' + (first + 1) + '—' + last + '层 ／ 共' + z.floors + '层     ›', PAL.paper, 11);
  }

  private drawGuide(): void {
    const { kit } = this;
    kit.card(12, 96, 351, 506, 19, '#FAEDD9', 3);
    const rows = [
      ['去池塘捞团子', '同款凑三，带回一只伙伴'],
      ['团子进工坊', '点篮子放上棋盘'],
      ['合成或交订单', '同款同级三合一，草丛旁可开格'],
      ['获得建设奖励', '订单送设施、园区开放或金币'],
      ['增加容量、产金币', '入住、摆设施、盖楼'],
      ['继续扩建小岛', '用金币开园区或盖楼，再去池塘'],
    ];
    rows.forEach(([title, detail], i) => {
      const y = 117 + i * 61;
      kit.card(27, y, 321, 49, 12, [PAL.mint, PAL.butter, PAL.blush, PAL.lavender][i % 4], 1);
      this.pill({ x: 37, y: y + 13, w: 29, h: 22 }, String(i + 1), PAL.paper);
      this.label(title, 77, y + 16, { size: 13, weight: 900, align: 'left' });
      this.label(detail, 77, y + 34, { size: 10, weight: 700, align: 'left' });
      if (i < rows.length - 1) this.line([187, y + 50, 187, y + 58, 184, y + 55, 187, y + 58, 190, y + 55], PAL.line, 1.2);
    });
    this.pill({ x: 53, y: 496, w: 269, h: 24 }, '回池塘，再捞一轮团子', PAL.paper, 11);
    this.label('建议顺序 · 不必按天等待', W / 2, 537, { size: 10, weight: 800 });
    this.label('草莓花园 → 广场／公寓 → 温泉湖／蘑菇林', W / 2, 564, { size: 10, weight: 800 });
  }

  private drawResidence(): void {
    const { ctx, kit, game } = this, d = game.gardenBoard.slots[this.selected];
    if (!d) return;
    ctx.fillStyle = '#6B4A3A60'; ctx.fillRect(0, 95, W, 513);
    kit.card(29, 183, 317, 303, 18, PAL.paper, 4);
    this.label('入住小岛', W / 2, 209, { size: 19, weight: 900 });
    this.label('选择园区 · 入住后产金币，不参与合成', W / 2, 227, { size: 10, weight: 700 });
    this.miniDoll(d, 71, 214, 0.55);
    this.label('×', 321, 211, { size: 18, weight: 800 });
    GARDEN_ZONE_IDS.forEach((id, i) => {
      const z = game.gardenZone(id);
      const status = !z.open ? '未开放' : z.residents.length >= z.capacity ? '已住满' : z.residents.length + '/' + z.capacity + ' 位';
      this.pill(this.residenceRow(i), GARDEN.zones[id].name + '   ·   ' + status,
        z.open && z.residents.length < z.capacity ? ZONES[id].color : PAL.track, 12);
    });
  }

  /** 棋盘上的一只团子：入场弹出、被戳挤压 */
  private drawPet(d: GardenDoll, i: number): void {
    const { ctx } = this;
    const p = this.pets[i];
    const pos = this.petPos(i);
    // 进乐园时依次弹出；合成 / 放下时从小到大弹出
    const enter = REDUCED ? 1 : easeOutBack(clamp01((this.enterT - i * 0.04) / 0.3));
    const pop = REDUCED || p.pop >= 0.45 ? 1 : 0.4 + 0.6 * easeOutBack(clamp01(p.pop / 0.45));
    const s = enter * pop;
    if (s <= 0.01) return;
    const q = REDUCED ? 0 : spring(p.sq, 0.2);
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.scale(0.46 * s * (1 + q), 0.46 * s * (1 - q));
    this.drawTierDoll(d, p.happy > 0 ? 'happy' : 'normal', p.blink);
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
    const [best] = game.gardenShowcase;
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
    // 小标签：首次开放时直接把小屋正下方标签升级为亮黄「开张啦!」，完全留在右侧按钮栏内，
    // 绝不侵占左侧地图路径（顶部关卡「消 6 组」）、顶部章节胶囊或下方排行圆章
    if (fresh) {
      const bobY = REDUCED ? 0 : Math.sin(this.t * 6) * 1.5;
      const bw = 56, bh = 18;
      const ty = r.y + r.h + 1 + bobY;
      kit.card(cx - bw / 2, ty, bw, bh, 9, PAL.butter, 2);
      kit.label('开张啦!', cx, ty + bh / 2 + 0.5, { size: 10.5, weight: 800, color: PAL.btnInk });
    } else {
      kit.card(cx - 20, r.y + r.h + 1, 40, 17, 8.5, PAL.paper, 2);
      kit.label('乐园', cx, r.y + r.h + 9.5, { size: 10.5, weight: 800 });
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
