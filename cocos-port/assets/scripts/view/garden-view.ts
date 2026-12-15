/**
 * 团子乐园表现层：小岛园区、合成工坊、金币泡泡，以及选关页右上角的乐园小屋圆章。
 * 规则都在 game-core（tt_garden 存档），这里只管画和手势；团子闲逛、戳一戳等状态纯视觉，不进存档。
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { LANDMARKS, LANDMARK_LEVELS, landmarkCapacity, SEAS, CONFIG, GARDEN, GARDEN_COLS, GARDEN_ROWS, GARDEN_SLOTS, GARDEN_MAX_TIER, GARDEN_ZONE_IDS, ITEMS } from '../core/game-core';
import type { ClawGame, GardenDoll, GardenMergeStep, GardenOrder, GardenZoneId, ItemId } from '../core/game-core';
import type { Sfx } from './audio';
import { PAL } from './theme';
import { rounded, uiShell } from './ui-shell';
import { clamp, clamp01, easeOutCubic, easeOutBack, spring, rand, REDUCED } from './ease';

/** 矩形 */
interface Rect { x: number; y: number; w: number; h: number }
/** 按钮 */
interface Button extends Rect { label: string }

/** 乐园视图要用到的 Renderer 绘制工具（由 Renderer 实现） */
export interface GardenKit {
  readonly sfx: Sfx;
  drawWelcomeSign(x: number, y: number): void;
  card(x: number, y: number, w: number, h: number, r: number, fill?: string, shadowY?: number): void;
  label(text: string, x: number, y: number, o?: TextOpts): void;
  fillStroke(fill: string, lw?: number): void;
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
const MAP: Rect = { x: 20, y: 132, w: 335, h: 248 };
const BOARD: Rect = { x: 103, y: 453, w: 168, h: 100 };
const WORKSHOP_PANEL: Rect = { x: 20, y: 402, w: 335, h: 159 };
const ZONE_PANEL: Rect = { x: 18, y: 130, w: 339, h: 468 };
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
// 预留水手领、冠尖和羽翼的外沿，避免在工坊、多人巡游和图鉴中盖住相邻团子。
const TIER_SPAN = [1, 2.2, 2.45, 2.7, 3.55];
const TIER_ART = ['', '', 'garden-tier/sailor', 'garden-tier/crown', 'garden-tier/regalia'];

/** 顶栏：返回 / 图鉴胶囊；草地上方的金币泡泡；篮子；一键合成；去捞团子 */
const BACK: Rect = { x: 19, y: 28, w: 30, h: 30 };
const CODEX_PILL: Rect = { x: 56, y: 24, w: 53, h: 24 };
const GUIDE: Rect = { x: 266, y: 25, w: 53, h: 24 };
/** 微信 16:9 / 18:9 短屏右上胶囊覆盖顶栏时，指南胶囊迁至左侧安全空位（避开返回键、副标题与等级徽章） */
const GUIDE_CAPSULE_SAFE: Rect = { x: 23, y: 66, w: 53, h: 24 };
const COIN_BUBBLE: Rect = { x: 266, y: 98, w: 85, h: 24 };
const BASKET: Rect = { x: 26, y: 459, w: 72, h: 24 };
const MERGE_BTN: Button = { x: 277, y: 517, w: 69, h: 24, label: '一键合成' };
const HARBOR: Rect = { x: 123, y: 96, w: 129, h: 28 };
const DECOR: Rect[] = [{ x: 39, y: 296, w: 56, h: 29 }, { x: 280, y: 296, w: 56, h: 29 }];
const ORNAMENTS = ['', 'voyage/bloom', 'voyage/shell', 'voyage/gear', 'voyage/stamp'];
const SHOW_ICONS = ['bloom', 'star', '', 'notes', 'cake', 'star', '', 'bloom', 'snow', 'lantern'];
const BUILD: Rect = { x: 86, y: 373, w: 203, h: 35 };
const PREV: Rect = { x: 39, y: 372, w: 40, h: 37 };
const NEXT: Rect = { x: 296, y: 372, w: 40, h: 37 };
const landmarkRect = (i: number): Rect => ({ x: 31 + i % 5 * 63, y: 426 + Math.floor(i / 5) * 78, w: 60, h: 74 });
const PLAY_BTN: Button = { x: 38, y: 615, w: 299, h: 38, label: '去捞团子' };
const ORDER_ROW: Rect = { x: 32, y: 428, w: 311, h: 20 };
const tabs = (y: number): Button[] => ['地图', '工坊', '公寓', '摆设施']
  .map((label, i) => ({ x: 25 + i * 82, y, w: 75, h: 24, label }));
const TABS = tabs(366), ZONE_TABS = tabs(552);
const ZONES: Record<GardenZoneId, { x: number; y: number; w: number; h: number; color: string }> = {
  mushroom: { x: 63, y: 148, w: 84, h: 60, color: PAL.lavender },
  spring: { x: 195, y: 148, w: 84, h: 54, color: PAL.mint },
  dessert: { x: 91, y: 209, w: 84, h: 43, color: PAL.butter },
  apartment: { x: 209, y: 203, w: 84, h: 44, color: PAL.lavender },
  strawberry: { x: 203, y: 258, w: 84, h: 68, color: PAL.blush },
};
const WORKSHOP: Rect = { x: 49, y: 266, w: 114, h: 80 };
const FLOOR_PAGE: Rect = { x: 26, y: 516, w: 323, h: 25 };
const UNLOCK_BUTTON: Rect = { x: 55, y: 424, w: 265, h: 43 };
const RESIDENCE_ROW: Rect = { x: 49, y: 260, w: 277, h: 24 };
const RESIDENCE_CLOSE: Rect = { x: 305, y: 187, w: 29, h: 29 };
const FLOOR_NAMES = ['卧室', '甜品店', '游戏房', '音乐室', '屋顶花园'];
const FLOOR_COLORS = [PAL.blush, '#F5D4B4', PAL.mint, PAL.lavender, '#D0E8CC'];
/** 选关页右上角的乐园小屋圆章（金币胶囊正下方） */
const GARDEN_HOUSE: Rect = { x: 297, y: 139, w: 42, h: 42 };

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
  private landmark = 0;
  private candidate = 0;
  private builtAt = -1;
  private page: 'harbor' | 'map' | 'workshop' | 'zone' | 'guide' = 'map';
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
  private trialT = 0;
  private trialOffered = false;
  /** 选关页：飞进小屋的团子、小屋挤压计时 */
  private flights: Flight[] = [];
  house = GARDEN_HOUSE;
  private screenTop = 0;
  private screenBottom = CONFIG.H;
  private capsuleBottom: number | null = null;

  setScreenBounds({ topOffset, screenTop, screenBottom }: { topOffset: number; screenTop: number; screenBottom: number }): void {
    this.house = { ...GARDEN_HOUSE, y: GARDEN_HOUSE.y + topOffset };
    this.screenTop = screenTop;
    this.screenBottom = screenBottom;
  }

  /** 同步微信右上胶囊底边位置，用于自动避让乐园顶栏「指南」胶囊 */
  setCapsuleBottom(capsuleBottom: number | null): void {
    this.capsuleBottom = capsuleBottom;
  }

  private get guideRect(): Rect {
    return this.capsuleBottom !== null && this.capsuleBottom + 6 > GUIDE.y ? GUIDE_CAPSULE_SAFE : GUIDE;
  }
  private houseKick = 9;
  private t = 0;

  constructor(private readonly ctx: Ctx2D, private readonly game: ClawGame, private readonly kit: GardenKit) {}

  toastY(text: string): number {
    if (this.page === 'zone' && this.zone !== 'apartment') {
      const i = GARDEN.zones[this.zone].facilities.findIndex(f => text === this.facilityReceipt(f.name));
      if (i >= 0) {
        const row = this.facilityCard(i);
        return row.y + row.h / 2;
      }
    }
    const order = this.game.gardenOrder;
    const hasOrderPill = this.game.gardenBoard.slots.some(d => d?.id === order.id && d.tier === order.tier);
    return this.page === 'workshop' && this.selected < 0 && !hasOrderPill ? MAP.y + MAP.h - 40 : 594;
  }

  /* ============================== 生命周期 ============================== */
  /** 进入乐园：团子依次弹出 */
  enter(): void {
    this.pets = Array.from({ length: GARDEN_SLOTS }, newPet);
    this.drag = null;
    this.page = 'map';
    this.landmark = 0;
    // 有多张待用图纸时优先展示最新一张，全部建成后展示最新地标。
    for (let i = LANDMARKS.length - 1; i >= 0; i--) {
      if (!this.game.landmarkAvailable(i)) continue;
      if (!this.game.landmarkBuilt(i)) {
        this.landmark = i;
        break;
      }
      this.landmark = Math.max(i, this.landmark);
    }
    this.candidate = 0;
    this.selected = -1;
    this.chain = [];
    this.flowers = [];
    this.flowerAcc = 18;   // 进来十几秒就冒第一朵花
    this.enterT = 0;
    this.trialT = 0;
    this.trialOffered = this.game.gardenBest('cat') >= 2;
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
    this.trialT = Math.max(0, this.trialT - raw);
    this.houseKick += raw;
    // 飞进小屋：到达时小屋挤压回弹 + 仅停留在选关页时发声（避免离开选关后播幽灵音）
    let write = 0;
    for (let i = 0; i < this.flights.length; i++) {
      const f = this.flights[i];
      const before = f.t;
      f.t += raw;
      if (before < 0.6 && f.t >= 0.6) {
        this.houseKick = 0;
        if (this.game.scene === 'levels') {
          this.kit.sfx.play('deposit');
          const r = this.house;
          this.kit.burst(r.x + r.w / 2, r.y + r.h / 2, [PAL.gold, PAL.coral, '#FFFFFF'], 4, 'star', 260);
        }
      }
      if (f.t < 0.6) this.flights[write++] = f;
    }
    this.flights.length = write;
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
      const flower = [[180, 184], [191, 240], [179, 300], [183, 327]].find(([x, y]) => !this.flowers.some(f => f.x === x && f.y === y));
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

  get residenceOpen(): boolean { return this.selected >= 0; }

  get controls(): Record<string, Rect & { label: string }> {
    const { game } = this;
    const controls: Record<string, Rect & { label: string }> = {};
    const add = (key: string, rect: Rect, label: string) => { controls[key] = { ...rect, label }; };
    if (this.residenceOpen) {
      add('gardenResidenceClose', RESIDENCE_CLOSE, '关闭');
      GARDEN_ZONE_IDS.forEach((id, i) => {
        const z = game.gardenZone(id);
        if (z.open && z.residents.length < z.capacity) add('gardenResidence_' + id, this.residenceRow(i), GARDEN.zones[id].name);
      });
      return controls;
    }
    add('gardenBack', BACK, '返回');
    add('gardenCodex', CODEX_PILL, '图鉴');
    add('gardenGuide', this.guideRect, '指南');
    add('gardenPlay', PLAY_BTN, PLAY_BTN.label);
    if (game.gardenCoins > 0) add('gardenCoin', COIN_BUBBLE, '+' + game.gardenCoins + ' 领取');
    if (this.page === 'guide') return controls;
    if (this.page === 'harbor') {
      LANDMARKS.forEach((name, i) => add('landmark' + i, landmarkRect(i), name));
      if (game.landmarkBuilt(this.landmark) && game.gardenResidents.length > 1) {
        add('residentPrev', PREV, '上一个居民');
        add('residentNext', NEXT, '下一个居民');
      }
      if (game.landmarkBuilt(this.landmark)) {
        DECOR.forEach((rect, side) => add('gardenDecor' + side, rect, side ? '换右饰' : '换左饰'));
      }
      add('gardenBuildLandmark', BUILD, this.landmarkAction());
      return controls;
    }
    if (this.page === 'map') add('gardenHarbor', HARBOR, '航海地标');
    const zonePage = this.page === 'zone';
    (zonePage ? ZONE_TABS : TABS).forEach((tab, i) =>
      add(['gardenMap', 'gardenWorkshop', 'gardenApartment', 'gardenFacilities'][i], tab, tab.label));
    if (zonePage) {
      const z = game.gardenZone(this.zone), cfg = GARDEN.zones[this.zone];
      if (!z.open) add('gardenUnlock', UNLOCK_BUTTON, cfg.cost + ' 金币 · 解锁');
      else if (this.zone === 'apartment') {
        const last = Math.floor((z.floors - 1) / 5);
        if (last === this.floorPage) add('gardenBuild', this.floorButton(z.floors), this.floorLabel(z));
        const half = { ...FLOOR_PAGE, w: FLOOR_PAGE.w / 2 };
        if (this.floorPage > 0) add('gardenFloorPrev', half, '上一组楼层');
        if (this.floorPage < last) add('gardenFloorNext', { ...half, x: half.x + half.w }, '下一组楼层');
      } else cfg.facilities.forEach((f, i) => {
        if (!z.facilities.includes(i)) add('gardenFacility_' + i, this.facilityCard(i), f.name);
      });
      return controls;
    }
    if (this.page === 'map') {
      GARDEN_ZONE_IDS.forEach(id => add('gardenZone_' + id, ZONES[id], GARDEN.zones[id].name));
      add('gardenWorkshopIsland', WORKSHOP, '合成工坊');
    }
    const { basket, slots } = game.gardenBoard;
    add('gardenBasket', BASKET, '篮子  ' + basket.length);
    add('gardenMerge', MERGE_BTN, MERGE_BTN.label);
    add('gardenOrder', ORDER_ROW, '订单：Lv' + game.gardenOrder.tier + ' ' + ITEMS[game.gardenOrder.id].name);
    slots.forEach((d, i) => {
      if (!d) return;
      const { x, y } = slotCenter(i);
      add('gardenDoll_' + i, { x: x - CELL_W / 2, y: y - CELL_H / 2 - 1, w: CELL_W, h: CELL_H }, ITEMS[d.id].name);
    });
    return controls;
  }

  /** 手指按下：按在团子上就开始拖；其它是按钮 */
  touchStart(x: number, y: number, touchId?: number): void {
    const { game, kit } = this;
    if (this.drag) return;
    const press = (key: string, r: Rect, silent = false) => {
      if (!hit(x, y, r)) return false;
      kit.pressBtn(key, r.x + r.w / 2, r.y + r.h / 2, silent);
      return true;
    };
    if (this.selected >= 0) {
      if (hit(x, y, RESIDENCE_CLOSE)) { this.selected = -1; return; }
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
    if (press('gardenBack', BACK)) {
      if (this.page === 'map') game.leaveHubSubscene();
      else this.page = 'map';
      return;
    }
    if (game.gardenCoins > 0 && press('gardenCoin', COIN_BUBBLE, true)) { this.collect(); return; }
    if (press('gardenPlay', PLAY_BTN)) {
      if (this.onPlay) this.onPlay();
      else game.goLevels();
      return;
    }
    if (press('gardenCodex', CODEX_PILL)) { game.goCodex(); return; }
    if (press('gardenGuide', this.guideRect)) { this.page = 'guide'; return; }
    if (this.page === 'guide') return;
    if (this.page === 'map' && press('gardenHarbor', HARBOR)) {
      this.page = 'harbor';
      this.builtAt = -1;
      return;
    }
    if (this.page === 'harbor') {
      const i = LANDMARKS.findIndex((_, i) => hit(x, y, landmarkRect(i)));
      if (i >= 0) { this.landmark = i; this.candidate = 0; this.builtAt = -1; return; }
      const side = DECOR.findIndex(rect => hit(x, y, rect));
      if ((side === 0 || side === 1) && game.landmarkBuilt(this.landmark)) {
        game.cycleDecor(this.landmark, side);
        kit.sfx.play('tap');
        return;
      }
      const residents = game.gardenResidents;
      if (game.landmarkBuilt(this.landmark) && residents.length > 1 && (hit(x, y, PREV) || hit(x, y, NEXT))) {
        this.candidate = (this.candidate + (hit(x, y, NEXT) ? 1 : -1) + residents.length) % residents.length;
      } else if (press('gardenBuildLandmark', BUILD)) {
        if (!game.landmarkAvailable(this.landmark)) this.feedback(this.landmarkAction(), false);
        else if (!game.landmarkBuilt(this.landmark)) {
          if (game.buildLandmark(this.landmark)) {
            this.builtAt = this.t;
            this.feedback(LANDMARKS[this.landmark] + '落成啦', true);
            if (!REDUCED) kit.burst(187, 217, [PAL.gold, PAL.mint, PAL.coral], 20, 'star', 240);
          }
        } else if (!residents.length) this.page = 'workshop';
        else {
          const key = residents[this.candidate % residents.length].key;
          const wasAssigned = game.landmarkStaff(this.landmark).includes(key);
          if (game.assignResident(this.landmark, key)) this.feedback(wasAssigned ? '回家休息啦' : '出发啦！合影已贴入第 ' + LANDMARK_LEVELS[this.landmark] / 10 + ' 页', true);
        }
      }
      return;
    }
    const tab = (this.page === 'zone' ? ZONE_TABS : TABS).findIndex(r => hit(x, y, r));
    if (tab === 0) { this.page = 'map'; return; }
    if (tab === 1) { this.page = 'workshop'; return; }
    if (tab === 2) { this.openZone('apartment'); return; }
    if (tab === 3) { this.openZone(this.zone === 'apartment' ? 'strawberry' : this.zone); return; }
    if (this.page === 'zone') { this.touchZone(x, y); return; }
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
      if (this.floorPage === Math.floor((z.floors - 1) / 5) && hit(x, y, this.floorButton(z.floors))) {
        const ok = game.gardenBuildFloor();
        if (ok) this.floorPage = Math.floor(z.floors / 5);
        this.feedback(ok ? '新楼层落成！' : '金币不足', ok);
      } else if (hit(x, y, FLOOR_PAGE)) {
        this.floorPage = clamp(this.floorPage + (x < W / 2 ? -1 : 1), 0, Math.floor((z.floors - 1) / 5));
      }
    } else {
      const { facilities } = GARDEN.zones[this.zone];
      const index = facilities.findIndex((_, i) => hit(x, y, this.facilityCard(i)));
      if (index >= 0 && !z.facilities.includes(index)) {
        const ok = game.gardenBuyFacility(this.zone, index);
        this.feedback(ok ? this.facilityReceipt(facilities[index].name) : '金币不足', ok);
      }
    }
  }

  private openZone(id: GardenZoneId): void {
    this.zone = id;
    this.floorPage = id === 'apartment' ? Math.max(0, Math.floor((this.game.gardenZone(id).floors - 1) / 5)) : 0;
    this.page = 'zone';
  }

  private facilityCard(i: number): Rect {
    return { x: 35, y: 376 + i * 49, w: 305, h: 43 };
  }

  private floorHeight(floors: number): number {
    return Math.min(132, Math.floor(287 / Math.min(5, Math.max(1, floors - this.floorPage * 5))));
  }

  private floorButton(floors: number): Rect {
    return { x: 55, y: floors === 1 ? 428 : 468, w: 265, h: 43 };
  }
  private floorLabel(z: ReturnType<ClawGame['gardenZone']>): string {
    return `盖第 ${z.floors + 1} 层 · ${z.floorCost} 金币`;
  }
  private facilityReceipt(name: string): string { return `摆好了${name}！`; }
  private residenceRow(i: number): Rect { return { ...RESIDENCE_ROW, y: RESIDENCE_ROW.y + i * 37 }; }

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
    if (!this.trialOffered && step.id === 'cat' && step.tier === 2 && this.page === 'map') {
      this.trialOffered = true;
      this.trialT = 3;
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
    const title = this.page === 'harbor' ? '航海地标' : this.page === 'zone' ? GARDEN.zones[this.zone].name : this.page === 'workshop' ? '合成工坊' : this.page === 'guide' ? '玩法循环' : '团子小岛';
    uiShell(this.ctx, 'collection-page', { x: 12, y: 12, w: 351, h: 641 }, 20, PAL.cream, 0);
    kit.drawRoundBtn(BACK, 'back', 'gardenBack');
    this.pill(CODEX_PILL, '图鉴', PAL.mint);
    this.pill(this.guideRect, '指南', PAL.honey);
    this.pill({ x: 23, y: 98, w: 79, h: 24 }, '乐园 Lv.' + game.gardenLevel, PAL.mint);
    this.label(title, W / 2, 47, { size: 22, weight: 900 });
    const subtitle = this.page === 'harbor' ? SEAS[this.landmark] + ' · ' + LANDMARKS[this.landmark] :
      this.page === 'map' ? '在岛上游园，在工坊合成开地块' :
      this.page === 'workshop' ? '明星团子在台上表演，订单奖励带回小岛' :
      this.page === 'guide' ? '从池塘到小岛，一起收集新伙伴' :
      this.zone === 'apartment' ? '岛上的主题公寓，一层可多住四只' : '摆上喜欢的设施，团子就有地方玩';
    // 高胶囊下静音章与指南同排，副标题从左侧两个按钮之后开始。
    const compact = this.capsuleBottom !== null && this.capsuleBottom + 6 > 64;
    this.label(subtitle, compact ? 226 : W / 2, 78, { size: 11, weight: 800, color: PAL.ink2 });
    const coins = game.gardenCoins;
    if (this.page === 'map' || this.page === 'harbor') {
      const text = this.page === 'map' ? '航海地标'
        : this.landmark === 9 && game.cosmetics.badges.includes('parade_500') ? '巡游纪念票 · 500'
        : this.landmark === 2 ? '邮局邮戳 ' + game.portStamps + ' / 10'
        : game.landmarkPhoto(this.landmark).length ? '合影 · 第 ' + LANDMARK_LEVELS[this.landmark] / 10 + ' 页'
        : '第 ' + LANDMARK_LEVELS[this.landmark] + ' 关图纸';
      this.pill(HARBOR, text, PAL.butter, 12);
      if (this.page === 'map' && LANDMARKS.some((_, i) => !game.landmarkBuilt(i) && game.landmarkAvailable(i))) kit.redDot(246, 98);
    }
    if (this.page === 'zone') kit.drawCoinPill(coins > 0 ? 259 : 351, 110, game.coins);
    if (coins > 0) this.pill(COIN_BUBBLE, '+' + coins + ' 领取', PAL.butter);

    if (this.page === 'map' || this.page === 'workshop') {
      const canMerge = game.gardenCanMerge;
      const { slots, basket } = game.gardenBoard;
      const order = game.gardenOrder;
      const match = slots.some(d => d?.id === order.id && d.tier === order.tier);
      if (this.page === 'map') this.drawIsland(canMerge || basket.length > 0 || match);
      else this.drawShowcase();
      this.drawWorkshop(canMerge, match);
    } else if (this.page === 'zone') {
      this.drawZone();
      this.navigation(this.zone === 'apartment' ? 2 : 3, ZONE_TABS);
    } else if (this.page === 'harbor') this.drawHarbor();
    else this.drawGuide();
    this.button(PLAY_BTN, 'gardenPlay', 'garden-play', 15);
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
    uiShell(ctx, 'garden-board', WORKSHOP_PANEL, 16);
    ctx.drawStaticGraphics('garden-board:' + match + ':' + cells.join(','), () => {
      this.shapeRect(ORDER_ROW.x, ORDER_ROW.y, ORDER_ROW.w, ORDER_ROW.h, 8, match ? PAL.mint : PAL.butter, 1);
      for (let i = 0; i < cells.length; i++) {
        const p = slotCenter(i), cell = cells[i];
        this.shapeRect(p.x - CELL_W / 2 + 1.5, p.y - CELL_H / 2 + 0.5, CELL_W - 3, CELL_H - 3, 4,
          cell === 'locked' ? '#BFD9BB' : cell === 'target' ? PAL.blush : PAL.paper, 0.85);
        if (cell === 'locked') {
          this.tuft(p.x, p.y + 3);
        }
      }
    });
    this.label('合成工坊', 35, 417, { size: 11, weight: 900, align: 'left' });
    this.label('草丛旁合成可开格', 341, 417, { size: 10, weight: 800, align: 'right' });
    this.label(match ? '交付 · ' + this.rewardLabel(order.reward) : this.rewardLabel(order.reward), 332, 438, { size: 10, weight: 800, align: 'right' });
    this.label('订单：Lv' + order.tier + ' ' + ITEMS[order.id].name, 43, 438, { size: 10, weight: 800, align: 'left' });
    slots.forEach((d, i) => { if (d && i !== this.drag?.from) this.drawPet(d, i); });
    this.pill(BASKET, '篮子  ' + basket.length, PAL.butter, 11);
    if (basket.length && slots.some((d, i) => !d && open[i])) kit.redDot(BASKET.x + BASKET.w - 12, BASKET.y + 7);
    this.button(MERGE_BTN, 'gardenMerge', canMerge ? 'garden-tab-active' : 'garden-tab', 11, canMerge);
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

  private tuft(x: number, y: number): void {
    this.line([x - 5, y, x - 3, y - 3, x, y, x + 1, y - 5, x + 4, y - 1], '#739D76', 1.25);
  }

  private miniDoll(d: GardenDoll, x: number, y: number, scale: number, phase = 0, maxSpan = 66 * scale): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    this.drawTierDoll(d, 'normal', this.t + phase, maxSpan / scale);
    ctx.restore();
  }

  private navigation(active: number, buttons = TABS): void {
    buttons.forEach((b, i) => this.button(b, '', i === active ? 'garden-tab-active' : 'garden-tab', 11));
  }

  private button(b: Button, key: string, shell: string, size: number, primary = false): void {
    const { ctx, kit } = this;
    const scale = key ? kit.btnScale(key) : 1;
    const x = b.x + b.w / 2, y = b.y + b.h / 2;
    ctx.save();
    if (scale !== 1) { ctx.translate(x, y); ctx.scale(scale, scale); ctx.translate(-x, -y); }
    const { x: bx, y: by, w, h } = b;
    uiShell(ctx, shell, { x: bx, y: by, w, h }, h / 2, primary ? PAL.coral : PAL.paper, 2);
    ctx.restore();
    this.label(b.label, x, y, { size, weight: 800 });
  }

  private drawIslandTerrain(zones: readonly ReturnType<ClawGame['gardenZone']>[], baked: boolean): void {
    const { ctx } = this;
    if (!baked) {
      this.oval(188, 263, 141, 90, PAL.honey);
      this.oval(188, 253, 141, 90, '#C5DDB1');
      ctx.beginPath(); ctx.ellipse(188, 253, 89, 57, 0, 0, 7);
      ctx.strokeStyle = '#FFF0C7'; ctx.lineWidth = 16; ctx.stroke();
    }
    for (const [index, id] of GARDEN_ZONE_IDS.entries()) {
      const r = ZONES[id], z = zones[index], mid = r.x + r.w / 2;
      if (z.open && id === 'apartment') {
        const floors = Math.min(z.floors, 5);
        ctx.save();
        ctx.translate(mid, r.y + 21);
        ctx.scale(1, 19 / (13 * floors + 6));
        this.towerIcon(0, 0, floors);
        ctx.restore();
      }
      else if (z.open && z.facilities.length) z.facilities.forEach((f, i) =>
        this.facility(id, f, r.x + (i + 1) * r.w / (z.facilities.length + 1), r.y + 21, 0.43));
    }
  }

  private drawIsland(workshopReady: boolean): void {
    const { ctx, game, kit } = this;
    const zones = GARDEN_ZONE_IDS.map(id => game.gardenZone(id));
    const parade = game.landmarkBuilt(9);
    const aboard = game.landmarkStaff(9);
    const passengers = parade && aboard.length ? game.gardenResidents.filter(r => aboard.includes(r.key)) : [];
    uiShell(ctx, 'garden-map', MAP, 18, PAL.mint);
    const terrainKey = zones.map(z => z.open ? z.floors + ':' + z.facilities.join(',') : '-').join('/');
    const baked = ctx.hasSprite('ui/shell-garden-map');
    ctx.drawStaticGraphics('garden-island:' + baked + ':' + terrainKey, () => this.drawIslandTerrain(zones, baked));
    const [occupied, capacity] = zones.reduce(([n, cap], z) => [n + z.residents.length, cap + z.capacity], [0, 0]);
    this.pill({ x: 258, y: 335, w: 81, h: 19 }, occupied + ' / ' + capacity + ' 位', PAL.mint);
    this.sprite('pond/sticker-lotus', 83, 285, .72);
    this.sprite('ui/home-pond', 132, 314, .35);
    for (const [index, id] of GARDEN_ZONE_IDS.entries()) {
      const { residents, open } = zones[index], r = ZONES[id];
      if (!open || (!zones[index].facilities.length && id !== 'apartment')) {
        const icon = id === 'mushroom' ? 'dolls/mushroom-normal' : id === 'spring' ? 'pond/sticker-lotus' : 'ui/home-icon-garden';
        this.sprite(icon, r.x + r.w / 2, r.y + (id === 'strawberry' ? 26 : 13), id === 'strawberry' ? .72 : .49, open ? 1 : .68);
      }
      if (!open) continue;
      const atHome = passengers.length ? residents.filter(d => !passengers.some(p => p.doll === d)) : residents;
      this.drawResidents(atHome, r.x + 13, r.y + r.h - 30, r.w - 26, 4, 0.38);
    }
    this.flowers.forEach(f => this.drawFlower(f));
    if (parade) {
      // 沿外圈道路巡游，园区路牌留在最上层。
      const angle = REDUCED ? Math.PI / 2 : this.t * .42;
      const x = 188 + 89 * Math.cos(angle);
      const y = 253 + 57 * Math.sin(angle);
      if (ctx.hasSprite('voyage/island-9')) this.sprite('voyage/island-9', x, y - 8, .98);
      else this.shapeRect(x - 23, y - 12, 46, 13, 5, PAL.coral);
      passengers.forEach(({ doll }, i) => {
        const px = x + (i - (passengers.length - 1) / 2) * 15;
        this.miniDoll(doll, px, y - 18, .36, i, 17);
      });
    }
    kit.drawWelcomeSign(206, 346);
    if (this.trialT > 0) {
      this.facility('strawberry', 0, 245, 302, .8, { id: 'cat', tier: 2 });
    }
    for (const [index, id] of GARDEN_ZONE_IDS.entries()) {
      const r = ZONES[id], z = zones[index], cfg = GARDEN.zones[id];
      this.pill({ x: r.x, y: r.y + r.h - 20, w: r.w, h: 20 }, cfg.name, z.open ? r.color : PAL.honey, 11);
    }
    this.pill({ x: WORKSHOP.x, y: 326, w: WORKSHOP.w, h: 20 }, '合成工坊', PAL.lavender);
    if (workshopReady) kit.redDot(153, 328);
    this.navigation(0);
  }

  private sprite(name: string, x: number, y: number, scale: number, alpha = 1): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.globalAlpha *= alpha;
    ctx.sprite(name, { scale });
    ctx.restore();
  }

  private flowerBed(x: number, y: number, scale = 1): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    this.line([-7, 0, -9, -7, -9, 0, 0, 0, 1, -10, 1, 0, 8, 0, 10, -5], '#79A46D', 1.1);
    this.oval(-9, -8, 2.3, 2, PAL.coral, 0);
    this.oval(1, -11, 2.6, 2.6, PAL.blush, 0);
    this.oval(10, -6, 2, 2, PAL.lavender, 0);
    ctx.restore();
  }

  private building(x: number, y: number, roof: string): void {
    const { ctx, kit } = this;
    this.shapeRect(x - 22, y - 31, 44, 31, 3, PAL.cream);
    ctx.beginPath(); ctx.moveTo(x - 28, y - 31); ctx.lineTo(x, y - 51); ctx.lineTo(x + 28, y - 31); ctx.closePath();
    kit.fillStroke(roof, 1.8);
    this.shapeRect(x - 8, y - 21, 16, 21, 6, PAL.mint);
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

  private facility(zone: GardenZoneId, index: number, x: number, y: number, scale: number, rider?: GardenDoll): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    const t = !rider || REDUCED ? 0 : this.t;
    if (zone === 'strawberry' && index === 0) {
      this.line([-26, 0, -16, -45, 18, -45, 26, 0], PAL.line, 3);
      this.line([-22, 0, -13, -43, 14, -43, 22, 0], PAL.honey, 2);
      ctx.save();
      ctx.translate(0, -43);
      ctx.rotate(.46 * Math.sin(t * 2.6));
      ctx.translate(0, 43);
      this.line([-11, -43, -11, -11, 10, -11, 10, -43], PAL.line, 1.5);
      if (rider) this.miniDoll(rider, 0, -24, .5);
      this.shapeRect(-14, -14, 28, 5, 2, PAL.coral);
      ctx.restore();
      this.shapeRect(-20, -48, 41, 5, 2, PAL.coral);
      this.flowerBed(-27, -3, 0.8);
      this.flowerBed(28, -3, 0.7);
    } else if (zone === 'strawberry' && index === 1) {
      this.line([-20, 0, 0, -33, 20, 0], PAL.line, 3);
      this.shapeRect(-24, -3, 48, 5, 2, PAL.lavender);
      this.oval(0, -34, 28, 28, PAL.paper, 2.2);
      for (let i = 0; i < 6; i++) {
        const a = Math.PI * (i / 3 - 1 / 3) + t * .6, dx = 28 * Math.cos(a), dy = 28 * Math.sin(a);
        this.line([0, -34, dx, dy - 34], PAL.honey, 1.2);
        if (rider && i === 0) this.miniDoll(rider, dx, dy - 43, .46);
        this.shapeRect(dx - 6, dy - 37, 12, 8, 3, [PAL.coral, PAL.mint, PAL.lavender, PAL.butter][i % 4], 1);
      }
      this.oval(0, -34, 5, 5, PAL.gold);
    } else if (zone === 'strawberry' || index < 0) {
      this.oval(0, -3, 30, 12, PAL.blush, 1);
      this.line([-16, -13, -16, 0], PAL.line, 2); this.line([16, -13, 16, 0], PAL.line, 2);
      this.shapeRect(-20, -21, 40, 14, 3, PAL.honey);
      this.shapeRect(-22, -8, 44, 6, 3, PAL.butter);
      this.line([-16, -16, 16, -16], PAL.paper, 1.2);
    } else if (zone === 'dessert' && index === 0) {
      this.shapeRect(-23, -35, 46, 30, 4, PAL.cream);
      this.shapeRect(-18, -27, 36, 13, 2, PAL.paper);
      for (let i = 0; i < 6; i++) this.shapeRect(-27 + 9 * i, -42, 9, 12, 2, i % 2 ? PAL.cream : PAL.coral, 1);
      this.oval(0, -46, 5, 5, PAL.blush);
      this.shapeRect(-25, -13, 50, 5, 2, PAL.butter);
      this.oval(17, -3, 6, 6, PAL.honey);
      this.oval(17, -3, 2, 2, PAL.paper, 0.8);
    } else if (zone === 'spring') {
      this.oval(0, -9, 32, 13, PAL.mintDeep);
      this.oval(0, -11, 27, 9, '#D8EFEA');
      if (rider) {
        this.miniDoll(rider, 0, -18 + 2 * Math.sin(t * 2), .58);
        this.oval(0, -10, 18, 4, '#D8EFEA', 0);
        for (let j = 0; j < 3; j++) {
          const rise = (t * 12 + 7 * j) % 24;
          this.oval(16 + j * 4, -14 - rise, 3 - rise / 12, 3 - rise / 12, PAL.paper, 0);
        }
      }
      this.line([-17, -11, -11, -8, -5, -11], '#75B5AC', 1.4);
    } else if (zone === 'mushroom') {
      this.shapeRect(-15, -23, 30, 23, 5, PAL.cream);
      this.oval(0, -28, 25, 14, PAL.lavender);
      this.oval(-10, -28, 4, 3, PAL.paper, 0.7);
      this.oval(7, -33, 5, 3, PAL.paper, 0.7);
      this.shapeRect(-5, -13, 10, 13, 4, PAL.honey);
    } else this.building(0, 0, PAL.coral);
    ctx.restore();
  }

  private drawResidents(dolls: ReadonlyArray<Readonly<GardenDoll>>, x: number, y: number, width: number, max: number, scale: number): void {
    const n = Math.min(dolls.length, max);
    for (let i = 0; i < n; i++) {
      const phase = i * 1.21;
      const dx = REDUCED ? 0 : Math.sin(this.t * 1.08 + phase) * 4;
      const dy = REDUCED ? 0 : Math.cos(this.t * 0.67 + phase) * 2;
      this.miniDoll(dolls[i], x + width * (i + 0.5) / n + dx, y + dy, scale, phase, width / n);
    }
  }

  private landmarkAction(): string {
    const i = this.landmark, game = this.game;
    if (!game.landmarkAvailable(i)) return '通关第 ' + LANDMARK_LEVELS[i] + ' 关解锁';
    if (!game.landmarkBuilt(i)) return '使用图纸 · 建造' + LANDMARKS[i];
    const residents = game.gardenResidents;
    if (!residents.length) return '去工坊安排入住';
    const r = residents[this.candidate % residents.length];
    const staff = game.landmarkStaff(i);
    const name = r.doll.tier + ' 星' + ITEMS[r.doll.id].name;
    if (staff.includes(r.key)) return name + ' · 休息';
    if (staff.length >= landmarkCapacity(i)) return name + (i === 9 ? ' · 换人上车' : ' · 接班');
    const job = i === 2 ? '当邮差' : i === 9 ? '登上花车' : '来表演';
    return name + ' · ' + job;
  }

  private drawHarbor(): void {
    const { game, ctx } = this;
    const i = this.landmark, built = game.landmarkBuilt(i);
    const parade = i === 9, post = i === 2;
    const night = parade && game.stars[499] === 3;
    const t = REDUCED ? 0 : this.t;
    const residents = game.gardenResidents;
    const keys = game.landmarkStaff(i);
    const passengers = residents.filter(r => keys.includes(r.key));
    const shell = night ? 'garden-night' : 'garden-harbor';
    uiShell(ctx, shell, { x: 25, y: 136, w: 325, h: 226 }, 22, night ? '#554D89' : '#C1E8ED');
    if (!ctx.hasSprite('ui/shell-' + shell)) {
      this.oval(188, 276, 141, 45, PAL.honey);
      this.oval(188, 266, 141, 45, night ? '#A398CB' : '#A4DFAA');
    }
    if (parade && built) {
      const stops = LANDMARKS.slice(0, 9).map((_, j) => j).filter(j => game.landmarkBuilt(j));
      stops.forEach((j, k) => this.sprite('voyage/island-' + j, 53 + (k + .5) * 268 / stops.length, 178, .62));
    }
    const travelling = built && (parade || i === 6);
    const x = travelling ? 187 + Math.sin(t * .87) * 64 : post ? 132 : 187;
    const y = parade ? 249 : 222;
    const progress = REDUCED || this.builtAt < 0 ? 1 : clamp01((this.t - this.builtAt) / .48);
    const scale = 2.45 * (.7 + .3 * easeOutBack(progress));
    const building = 'voyage/island-' + i;
    this.oval(x, parade ? 293 : 267, 23 * scale, 4 * scale, night ? '#9483C1' : '#94C394', 0);
    if (ctx.hasSprite(building)) this.sprite(building, x, y, scale, built ? 1 : .68);
    else this.building(x, y + 26, PAL.coral);
    if (built && passengers.length) this.drawLandmarkShow(i, x, t);
    if (post && built) {
      this.line([162, 279, 292, 279], '#F8CF93', 12);
      if (game.unlock > 120) {
        this.shapeRect(277, 236, 24, 34, 6, PAL.coral);
        this.line([282, 245, 296, 245], PAL.line, 3);
      }
      this.sprite('voyage/mail', 288, 230, .62);
      if (game.unlock > 130) this.shapeRect(268, 211, 41, 9, 4, PAL.butter);
      if (game.unlock > 140) this.sprite('voyage/carriage', 205 + 48 * Math.sin(t), 289, .74);
      if (game.unlock > 150) {
        this.sprite('voyage/island-4', 77, 249, .77);
        this.line([77, 279, 163, 279], '#F8CF93', 12);
      }
    }
    passengers.forEach(({ doll }, j) => {
      const walking = (1 - Math.cos(t * (game.unlock > 150 ? 1.7 : 1.1))) / 2;
      const origin = game.unlock > 150 ? 82 : 164;
      const dx = post ? origin + walking * (244 - origin) : x + (j - (passengers.length - 1) / 2) * 39;
      const seat = parade ? 228 : i === 6 ? 211 : 262;
      ctx.save(); ctx.translate(dx, seat - Math.abs(Math.sin(t * 4 + j)) * 6);
      this.drawTierDoll(doll, post && walking > .95 ? 'happy' : 'normal', t + j, passengers.length > 1 ? 41 : 64);
      if (post) {
        this.line([-12, -8, 10, 10], '#9A573D', 2);
        this.shapeRect(2, 5, 16, 11, 3, PAL.honey);
        this.sprite('voyage/mail', 9 + Math.max(0, walking - .78) * 161, 5 - Math.max(0, walking - .78) * 111, .44);
      }
      ctx.restore();
    });
    if (built) {
      for (const side of [0, 1] as const) {
        const ornament = ORNAMENTS[game.landmarkDecor(i, side)];
        if (ornament) this.sprite(ornament, side === 0 ? 60 : 314, 267, .8);
        this.pill(DECOR[side], side === 0 ? '换左饰' : '换右饰', PAL.paper, 10);
      }
      for (let k = 0; k < 6; k++) this.sprite('fx/sparkle-gold', 62 + k * 50, 156 + 8 * Math.sin(k + t), .65);
    }
    const r = residents.length ? residents[this.candidate % residents.length] : undefined;
    // assignResident 按派职顺序换下最早加入者，舞台上的排列则按园区和床位。
    const leaving = r && !keys.includes(r.key) && keys.length >= landmarkCapacity(i)
      ? residents.find(resident => resident.key === keys[0]) : undefined;
    const place = r ? GARDEN.zones[r.zone].name + ' ' + (r.slot + 1) + ' 号' : '';
    const status = !built ? (game.landmarkAvailable(i) ? '图纸已收集' : '航线预览')
      : !r ? '先把工坊里的团子安排入住'
      : leaving ? place + ' · 将换下' + GARDEN.zones[leaving.zone].name + ' ' + (leaving.slot + 1) + ' 号' + ITEMS[leaving.doll.id].name
      : place + (parade ? ' · 上车 ' + keys.length + '/' + landmarkCapacity(i) : '');
    this.label(status, 187, 338, { size: Math.min(12, 280 / status.length), weight: 800, color: night ? PAL.paper : PAL.ink });
    if (built && residents.length > 1) {
      this.pill(PREV, '‹', PAL.butter, 21);
      this.pill(NEXT, '›', PAL.butter, 21);
    }
    const available = game.landmarkAvailable(i);
    this.button({ ...BUILD, label: this.landmarkAction() }, 'gardenBuildLandmark',
      available ? 'garden-unlock' : 'garden-play', 13, available);
    LANDMARKS.forEach((name, j) => {
      const box = landmarkRect(j);
      const cx = box.x + box.w / 2;
      const ready = game.landmarkAvailable(j), complete = game.landmarkBuilt(j);
      const color = i === j ? PAL.butter : complete ? PAL.mint : PAL.paper;
      this.kit.card(box.x, box.y, box.w, box.h, 10, color, i === j ? 3 : 1);
      this.sprite('voyage/island-' + j, cx, box.y + 24, .81, ready ? 1 : .47);
      this.label(name, cx, box.y + 50, { size: 10, weight: 800 });
      const caption = complete ? '已建成' : ready ? '可建造' : LANDMARK_LEVELS[j] + ' 关';
      this.label(caption, cx, box.y + 64, { size: 10, weight: 700, color: ready && !complete ? PAL.danger : PAL.line });
    });
  }

  private drawLandmarkShow(index: number, x: number, t: number): void {
    if (index === 6) {
      for (let j = 0; j < 3; j++) {
        const p = (t + j / 3) % 1;
        this.oval(x + 16 + p * 21, 208 - p * 46, 4 + 5 * p, 4 + 5 * p, PAL.paper, 0);
      }
      return;
    }
    if (!SHOW_ICONS[index]) return;
    for (const side of [-1, 1]) {
      const bob = Math.sin(t * 2.4 + side);
      this.sprite('voyage/' + SHOW_ICONS[index], x + side * (76 + 6 * bob), 193 + 16 * bob, .65);
    }
  }

  private drawShowcase(): void {
    const { ctx, game, kit } = this;
    uiShell(ctx, 'garden-stage', MAP, 18, PAL.mint);
    ctx.drawStaticGraphics('garden-showcase', () => {
      this.oval(W / 2, 266, 110, 49, '#F4DBAD', 1.75);
      this.oval(W / 2, 257, 101, 36, '#FFF0C7', 1.35);
      for (const [x, y, r] of [[76, 210, 8], [293, 209, 7], [246, 178, 6], [115, 185, 7]]) {
        ctx.beginPath(); kit.starPath(x, y, r * .7, .3); kit.fillStroke('#FFF0BA', .65);
      }
    });
    const stars = game.gardenShowcase;
    const n = stars.length;
    if (!n) this.label('捞到的团子会登上表演台', W / 2, 263, { size: 13, weight: 800 });
    for (let i = 0; i < n; i++) {
      const d = stars[i], x = W / 2 + (i - (n - 1) / 2) * (n === 4 ? 53 : 61);
      const y = (i === 1 ? 239 : 253) + (REDUCED ? 0 : Math.sin(this.t * 2.1 + i) * 3);
      this.miniDoll(d, x, y, .91, i, n === 4 ? 55 : 65);
    }
    const order = game.gardenOrder;
    if (game.gardenBoard.slots.some(d => d?.id === order.id && d.tier === order.tier))
      this.pill({ x: 107, y: 320, w: 161, h: 24 }, `订单：Lv${order.tier} ${ITEMS[order.id].name}`, PAL.butter);
    this.navigation(1);
  }

  private drawZone(): void {
    const { ctx, game } = this, id = this.zone, z = game.gardenZone(id), cfg = GARDEN.zones[id];
    uiShell(ctx, 'garden-paper', ZONE_PANEL, 24);
    if (!z.open) {
      uiShell(ctx, id === 'apartment' ? 'garden-locked-lavender' : 'garden-locked', { x: 44, y: 161, w: 287, h: 207 }, 18);
      this.sprite('ui/home-icon-garden', W / 2, 244, 1.65);
      this.pill({ x: 130, y: 313, w: 115, h: 24 }, '未开放', '#FFF0C5', 13);
      this.button({ ...UNLOCK_BUTTON, label: cfg.cost + ' 金币 · 解锁' }, '', 'garden-unlock', 20, true);
      return;
    }
    if (id === 'apartment') { this.drawApartment(z); return; }
    uiShell(ctx, 'garden-lawn', { x: 44, y: 156, w: 287, h: 172 }, 17, PAL.mint);
    if (!z.facilities.length) this.sprite('ui/home-icon-garden', W / 2, 223, 1.19);
    // 轮到下一位时，上一位回到队尾。只轮换展示顺序，存档中的住址固定。
    const turn = REDUCED || !z.residents.length ? 0 : Math.floor(this.t / 9) % z.residents.length;
    const queue = turn ? z.residents.slice(turn).concat(z.residents.slice(0, turn)) : z.residents;
    let seated = 0;
    z.facilities.forEach((index, i) => {
      const ride = id === 'spring' || (id === 'strawberry' && index <= 1);
      const rider = ride && seated < queue.length ? queue[seated++] : undefined;
      const x = W / 2 + (i - (z.facilities.length - 1) / 2) * 88;
      this.facility(id, index, x, 251, 1.1, rider);
    });
    const waiting = queue.slice(seated);
    if (waiting.length <= GARDEN.baseCapacity) {
      this.drawResidents(waiting, 114, 280, 147, GARDEN.baseCapacity, .67);
    } else {
      const columns = Math.ceil(waiting.length / 2);
      this.drawResidents(waiting.slice(0, columns), 66, 269, 243, columns, .42);
      this.drawResidents(waiting.slice(columns), 66, 294, 243, columns, .42);
    }
    this.label('园区容量 ' + z.residents.length + '/' + z.capacity, W / 2, 310, { size: 12, weight: 800 });
    this.label('订单也能获得设施', W / 2, 354, { size: 11, weight: 800 });
    cfg.facilities.forEach((f, i) => {
      const r = this.facilityCard(i);
      uiShell(ctx, 'garden-facility-' + i, r, 12, [PAL.mint, PAL.butter, PAL.blush][i], 1);
      this.pill({ x: r.x + 10, y: r.y + 11, w: 20, h: 20 }, String(i + 1), '#FFF2C8');
      this.label(f.name, r.x + 47, r.y + 14, { size: 12, weight: 800, align: 'left' });
      this.label('+' + f.capacity + ' 位容量', r.x + 47, r.y + 31, { size: 10, weight: 700, align: 'left' });
      this.label(z.facilities.includes(i) ? '✓ 已摆放' : f.cost + ' 金币 · 摆放', r.x + r.w - 11, r.y + 22,
        { size: 11, weight: 800, align: 'right' });
    });
  }

  private drawApartment(z: ReturnType<ClawGame['gardenZone']>): void {
    const { ctx, game } = this;
    const first = this.floorPage * 5, last = Math.min(first + 5, z.floors);
    const height = this.floorHeight(z.floors), single = z.floors === 1;
    uiShell(ctx, 'garden-apartment', { x: 42, y: 156, w: 291, h: 302 }, 18, PAL.lavender);
    const top = single ? 168 : 162;
    for (let level = first; level < last; level++) {
      const y = top + (level - first) * height;
      const theme = level % FLOOR_NAMES.length;
      const residents = z.residents.slice(level * GARDEN.floorCapacity, (level + 1) * GARDEN.floorCapacity);
      this.label(`第 ${level + 1} 层 · ${FLOOR_NAMES[theme]}`, W / 2, y + 15, { size: single ? 16 : 12, weight: 800 });
      for (let i = 0; i < GARDEN.floorCapacity; i++) {
        const r = { x: 57 + i * 67, y: y + (single ? 49 : 26), w: 59, h: single ? 94 : height - 29 };
        if (single) uiShell(ctx, 'garden-resident', r, 12, FLOOR_COLORS[theme], 2);
        else this.shapeRect(r.x, r.y, r.w, r.h, 7, FLOOR_COLORS[theme], 1);
        if (residents[i]) this.miniDoll(residents[i], r.x + r.w / 2, r.y + r.h / 2, single ? .85 : .46);
      }
      if (single) this.label(`第 1 层  ·  ${residents.length} / ${GARDEN.floorCapacity} 位`, W / 2, 362, { size: 12, weight: 800 });
      else this.label(residents.length + '/' + GARDEN.floorCapacity, 305, y + 15, { size: 9, weight: 800, align: 'right' });
    }
    if (last === z.floors) {
      const affordable = game.coins >= z.floorCost;
      this.button({ ...this.floorButton(z.floors), label: this.floorLabel(z) },
        '', affordable ? 'garden-unlock' : 'garden-floor', 16, affordable);
      if (single && affordable) this.pill({ x: 136, y: 484, w: 103, h: 24 }, '+' + GARDEN.floorCapacity + ' 位容量', PAL.butter, 11);
    }
    if (z.floors > 5) this.pill(FLOOR_PAGE, `‹      ${first + 1}—${last}层 · ${z.residents.length}/${z.capacity} 位      ›`, PAL.paper, 11);
  }

  private drawGuide(): void {
    uiShell(this.ctx, 'garden-paper', { x: 19, y: 129, w: 337, h: 475 }, 24);
    const rows = [
      ['去池塘捞团子', '同款凑三，带回一只伙伴'],
      ['团子进工坊', '点篮子放上棋盘'],
      ['合成或交订单', '同款同级三合一，草丛旁可开格'],
      ['获得建设奖励', '订单送设施、园区开放或金币'],
      ['增加容量、产金币', '入住、摆设施、盖楼'],
      ['继续扩建小岛', '用金币开园区或盖楼，再去池塘'],
    ];
    rows.forEach(([title, detail], i) => {
      const y = 146 + i * 60;
      uiShell(this.ctx, 'garden-guide-' + i % 4, { x: 35, y, w: 305, h: 51 }, 12);
      this.pill({ x: 46, y: y + 15, w: 20, h: 20 }, String(i + 1), '#FFF2C8');
      this.label(title, 77, y + 16, { size: 13, weight: 900, align: 'left' });
      this.label(detail, 77, y + 34, { size: 10, weight: 700, align: 'left' });
    });
    this.label('每小时 ' + Math.round(this.game.gardenRate * 10) / 10 + ' 金币 · 最多攒 ' + GARDEN.capHours + ' 小时', W / 2, 530, { size: 11, weight: 800 });
    this.label('草莓花园 → 广场／公寓 → 温泉湖／蘑菇林', W / 2, 559, { size: 10, weight: 800 });
  }

  private drawResidence(): void {
    const { ctx, game } = this, d = game.gardenBoard.slots[this.selected];
    if (!d) return;
    ctx.fillStyle = '#38231F8C'; ctx.fillRect(0, this.screenTop, W, this.screenBottom - this.screenTop);
    uiShell(ctx, 'garden-residence', { x: 26, y: 172, w: 323, h: 321 }, 24);
    this.label('入住小岛', W / 2, 212, { size: 24, weight: 900 });
    this.label('选择园区 · 入住后产金币，不参与合成', W / 2, 240, { size: 11, weight: 800 });
    this.miniDoll(d, 70, 218, 0.55);
    this.pill(RESIDENCE_CLOSE, '×', PAL.cream, 17);
    GARDEN_ZONE_IDS.forEach((id, i) => {
      const z = game.gardenZone(id);
      const status = !z.open ? '未开放' : z.residents.length >= z.capacity ? '已住满' : z.residents.length + '/' + z.capacity + ' 位';
      this.pill(this.residenceRow(i), GARDEN.zones[id].name + '   ·   ' + status,
        z.open && z.residents.length >= z.capacity ? PAL.track : [PAL.mint, PAL.butter, PAL.blush, PAL.lavender, '#D9EADC'][i], 12);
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
    ctx.scale(0.40 * s * (1 + q), 0.40 * s * (1 - q));
    this.drawTierDoll(d, p.happy > 0 ? 'happy' : 'normal', p.blink, CELL_W / .40);
    ctx.restore();
  }

  /** 画一只带等级配饰的团子（原点 = 团子中心）；blink = 0 表示闭眼 */
  drawTierDoll(d: GardenDoll, face: 'normal' | 'happy' | 'shock', blink: number, maxSpan = Infinity): void {
    const { ctx, kit } = this;
    const tier = clamp(d.tier, 1, GARDEN_MAX_TIER);
    const r = Math.min(20 * TIER_SCALE[tier], maxSpan / TIER_SPAN[tier]);
    const size = r * 192 / 52;
    const art = TIER_ART[tier];
    const legendary = tier === GARDEN_MAX_TIER;
    if (legendary && ctx.hasSprite('garden-tier/wings')) {
      ctx.spriteSized('garden-tier/wings', size, size);
    } else if (legendary) {
      const k = REDUCED ? 0.5 : 0.5 + 0.5 * Math.sin(this.t * 3);
      ctx.beginPath(); ctx.arc(0, 0, r * (1.28 + k * 0.08), 0, 7);
      ctx.save(); ctx.globalAlpha = 0.28 + k * 0.15; ctx.fillStyle = PAL.gold; ctx.fill(); ctx.restore();
    }
    kit.drawDoll({ typeId: d.id, r, blink: face === 'normal' ? blink : 1 }, face, 'dolls');
    if (art && ctx.hasSprite(art)) ctx.spriteSized(art, size, size);
    else if (tier === 2) this.drawSailor(r);
    else if (tier >= 3) this.drawCrown(r);
    if (legendary && !REDUCED) {
      [0, 1, 2].forEach(k => {
        const a = this.t * 1.4 + k * 2.1;
        ctx.save();
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(this.t * 4 + k);
        kit.starPath(Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.1, r * .12, 0.45);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.restore();
      });
    }
  }

  /** 二级水手领贴图加载期间的简版。 */
  private drawSailor(r: number): void {
    const { kit } = this;
    this.line([-.77 * r, .55 * r, 0, .91 * r, .77 * r, .55 * r], '#20B9C8', .26 * r);
    kit.starPath(0, r * .93, r * .31, .5);
    kit.fillStroke(PAL.gold, 1.2);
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
    rounded(ctx, -18, -18, 36, 36, 18, '#FFFCF4', '#BA9976');
    ctx.sprite('ui/home-icon-garden', { scale: .48 });
    ctx.restore();
    // 红点：篮子里有新团子，或者有能合成的
    if (game.gardenFresh > 0 || game.gardenCanMerge) kit.redDot(r.x + r.w - 6, r.y + 6);
    // 徽章放在小屋正下方，避免覆盖右弯处的关卡。
    const coins = game.gardenCoins;
    if (coins > 0) {
      const by = r.y + 32 + (REDUCED ? 0 : Math.sin(this.t * 2.4) * 2);
      const label = `+${coins}`;
      const bw = Math.min(86, 26 + label.length * 7);
      kit.card(cx - bw / 2, by, bw, 20, 10, PAL.butter, 2);
      kit.iconCoin(cx - bw / 2 + 11, by + 10, 5.5);
      kit.label(label, cx + 7, by + 10.5, { size: Math.min(11, 100 / label.length), weight: 800, color: PAL.btnInk });
    } else if (fresh) {
      const bobY = REDUCED ? 0 : Math.sin(this.t * 6) * 1.5;
      const bw = 56, bh = 18;
      const ty = r.y + 34 + bobY;
      kit.card(cx - bw / 2, ty, bw, bh, 9, PAL.butter, 2);
      kit.label('开张啦!', cx, ty + bh / 2 + 0.5, { size: 10.5, weight: 800, color: PAL.btnInk });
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

  /** 选关页小屋的点击判定（没开放时不响应；含下方金币泡泡） */
  hitHouse(x: number, y: number): boolean {
    if (!this.game.gardenOpen) return false;
    const r = this.house;
    if (hit(x, y, { x: r.x - 4, y: r.y - 4, w: r.w + 8, h: r.h + 8 })) return true;
    const coins = this.game.gardenCoins;
    if (coins > 0 || this.game.gardenNew) {
      const bw = coins > 0 ? Math.min(86, 26 + `+${coins}`.length * 7) : 56;
      if (hit(x, y, { x: r.x + (r.w - bw) / 2 - 4, y: r.y + 28, w: bw + 8, h: 28 })) return true;
    }
    return false;
  }
}
