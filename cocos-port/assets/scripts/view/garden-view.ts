/**
 * 团子乐园表现层：小岛园区、合成工坊、金币泡泡，以及选关页右上角的乐园小屋圆章。
 * 规则都在 game-core（tt_garden 存档），这里只管画和手势；团子闲逛、戳一戳等状态纯视觉，不进存档。
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import { LANDMARKS, LANDMARK_LEVELS, landmarkCapacity, SEAS, CONFIG, GARDEN, GARDEN_COLS, GARDEN_ROWS, GARDEN_SLOTS, GARDEN_MAX_TIER, GARDEN_ZONE_IDS, ITEMS } from '../core/game-core';
import type { ClawGame, GardenDoll, GardenMergeStep, GardenOrder, GardenZoneId, ItemId } from '../core/game-core';
import type { Sfx } from './audio';
import { BUILDINGS, gardenPlaces, ROOMS } from './garden-layout';
import type { Seat } from './garden-layout';
import { EVOLUTION } from './garden-evolution';
import { AWAKENING_SECONDS, awakeningPending, awakeningReady, drawAwakening } from './awakening';
import { PAL } from './theme';
import { uiShell } from './ui-shell';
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
  drawRoundBtn(r: Rect, icon: 'home' | 'back' | 'prev' | 'next' | 'pause', key: string): void;
  drawDoll(d: { typeId: ItemId; r: number; blink: number; fit?: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void;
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
const BOARD: Rect = { x: 27.2, y: 305.15, w: 320.6, h: 182.8 };
const SCENE: Rect = { x: 16, y: 126, w: 343, h: 369 };
const INTERIOR: Rect = { x: 16, y: 134, w: 343, h: 200 };
const SUMMARY: Rect = { x: 17, y: 502, w: 341, h: 46 };
const ROOM_PREV = { x: 24, y: 508, w: 95, h: 34 };
const ROOM_NEXT = { ...ROOM_PREV, x: 256 };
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
/** 以相同的占位宽度绘制四阶，给侧尾、王冠和双翼分别留白。 */
const FORM_SCALE = [0, .46, .345, .287, .17];

/** 顶栏：返回 / 图鉴胶囊；草地上方的金币泡泡；篮子；一键合成；去捞团子 */
const BACK: Rect = { x: 19, y: 28, w: 30, h: 30 };
const CODEX_PILL: Rect = { x: 56, y: 24, w: 53, h: 24 };
const GUIDE: Rect = { x: 266, y: 25, w: 53, h: 24 };
/** 微信 16:9 / 18:9 短屏右上胶囊覆盖顶栏时，指南胶囊迁至左侧安全空位（避开返回键、副标题与等级徽章） */
const GUIDE_CAPSULE_SAFE: Rect = { x: 23, y: 66, w: 53, h: 24 };
const COIN_BUBBLE: Rect = { x: 266, y: 98, w: 85, h: 24 };
const HARBOR: Rect = { x: 123, y: 96, w: 129, h: 28 };
const DECOR: Rect[] = [{ x: 39, y: 296, w: 56, h: 29 }, { x: 280, y: 296, w: 56, h: 29 }];
const ORNAMENTS = ['', 'voyage/bloom', 'voyage/shell', 'voyage/gear', 'voyage/stamp'];
const SHOW_ICONS = ['bloom', 'star', '', 'notes', 'cake', 'star', '', 'bloom', 'snow', 'lantern'];
const BUILD: Rect = { x: 86, y: 373, w: 203, h: 35 };
const PREV: Rect = { x: 39, y: 372, w: 40, h: 37 };
const NEXT: Rect = { x: 296, y: 372, w: 40, h: 37 };
const landmarkRect = (i: number): Rect => ({ x: 31 + i % 5 * 63, y: 426 + Math.floor(i / 5) * 78, w: 60, h: 74 });
const BASKET: Rect = { x: 16, y: 504, w: 162, h: 38 };
const MERGE_BTN: Button = { x: 188, y: 504, w: 171, h: 38, label: '一键合成' };
const PLAY_BTN: Button = { x: 38, y: 615, w: 299, h: 38, label: '去捞团子' };
const STUDIO_PLAY = { x: 26, y: 600, w: 323, h: 43, label: PLAY_BTN.label };
const STUDIO_COIN = { x: 266, y: 67, w: 90, h: 23 };
const ORDER_ROW: Rect = { x: 16, y: 219, w: 343, h: 49 };
const tabs = (y: number): Button[] => ['地图', '工坊', '公寓', '摆设施']
  .map((label, i) => ({ x: 25 + i * 82, y, w: 75, h: 24, label }));
const TABS = tabs(554).map((b, i) => ({ ...b, x: 20 + i * 85, w: 79, h: 32 }));
const ZONE_TABS = tabs(560);
const ZONES: Record<GardenZoneId, Rect & { color: string; labelX: number; labelY: number }> = {
  mushroom: { x: 30, y: 135, w: 129, h: 115, color: PAL.lavender, labelX: 91, labelY: 233 },
  spring: { x: 228, y: 138, w: 119, h: 113, color: PAL.mint, labelX: 289, labelY: 233 },
  dessert: { x: 206, y: 368, w: 145, h: 111, color: PAL.butter, labelX: 275, labelY: 458 },
  apartment: { x: 206, y: 256, w: 146, h: 106, color: PAL.paper, labelX: 273, labelY: 348 },
  strawberry: { x: 30, y: 256, w: 147, h: 111, color: PAL.blush, labelX: 103, labelY: 348 },
};
const MAP_RESIDENTS: Record<GardenZoneId, [number, number]> = {
  mushroom: [40, 82], spring: [266, 57], strawberry: [69, 196], apartment: [293, 195], dessert: [201, 302],
};
const WORKSHOP: Rect = { x: 30, y: 373, w: 118, h: 104 };
const FLOOR_PAGE: Rect = { x: 36, y: 456, w: 303, h: 30 };
const UNLOCK_BUTTON: Rect = { x: 55, y: 424, w: 265, h: 43 };
const RESIDENCE_ROW: Rect = { x: 49, y: 260, w: 277, h: 24 };
const RESIDENCE_CLOSE: Rect = { x: 305, y: 187, w: 29, h: 29 };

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
  private page: 'harbor' | 'map' | 'workshop' | 'zone' | 'room' | 'guide' = 'map';
  private zone: GardenZoneId = 'strawberry';
  private floorPage = 0;
  private room = 0;
  private floor = 0;
  private focus = -1;
  private selected = -1;
  private flowers: Flower[] = [];
  private flowerAcc = 0;
  private readonly labels: Parameters<GardenKit['label']>[] = [];
  /** 只回放核心已经结算的步骤，不持有或修改存档对象。 */
  private chain: GardenMergeStep[] = [];
  private chainT = 0;
  private stageWait = 0;
  private stageMode: 'loading' | 'ready' | 'fallback' = 'loading';
  private scorePlaying = false;
  private chainN = 0;
  private result: GardenMergeStep | null = null;
  private resultT = 0;
  /** 进入乐园后的计时（团子依次弹出） */
  private enterT = 9;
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
    if (this.evolving) return 132;
    return this.page === 'workshop' && this.selected < 0 ? 188 : 594;
  }

  /* ============================== 生命周期 ============================== */
  /** 进入乐园：团子依次弹出 */
  enter(): void {
    this.pets = Array.from({ length: GARDEN_SLOTS }, newPet);
    this.drag = null;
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
    this.page = 'map';
    this.focus = -1;
    this.selected = -1;
    this.resetStage();
    this.chain = [];
    this.result = null;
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

    this.resultT = Math.max(0, this.resultT - raw);
    if (this.evolving) {
      if (this.stageMode === 'loading') {
        const step = this.chain[this.chainN];
        this.stageWait += raw;
        if (awakeningReady(this.ctx, step.id)) {
          this.stageMode = 'ready';
          if (step.tier === 4) this.scorePlaying = this.kit.sfx.playAwakening();
        } else if (this.stageWait < .65 && awakeningPending(this.ctx, step.id)) {
          return;
        } else this.stageMode = 'fallback';
      }
      const duration = this.stepDuration();
      const before = this.chainT;
      this.chainT += raw;
      if (!this.scorePlaying && before < duration * .36 && this.chainT >= duration * .36) {
        const step = this.chain[this.chainN];
        this.kit.sfx.play(step.tier === 4 ? 'shiny' : 'gardenPlace');
      }
      if (this.chainT >= duration) {
        if (this.chainN + 1 === this.chain.length) this.finishEvolution();
        else {
          this.resetStage();
          this.chainT = 0;
          this.chainN++;
          this.kit.sfx.play('gardenMerge', this.chain[this.chainN].tier);
        }
      }
    }

    // 小岛路边随机冒小花 / 露珠（最多 3 个）
    this.flowerAcc += raw;
    if (this.flowerAcc >= 30 && this.flowers.length < 3) {
      this.flowerAcc = rand(0, 6);
      const flower = [[181, 166], [196, 277], [175, 375], [172, 453]].find(([x, y]) => !this.flowers.some(f => f.x === x && f.y === y));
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
  get evolving(): boolean { return this.chain.length > 0; }
  private get playRect(): Button { return this.page === 'workshop' ? STUDIO_PLAY : PLAY_BTN; }
  private get coinRect(): Rect {
    if (this.page !== 'workshop') return COIN_BUBBLE;
    // 高胶囊会覆盖右上第二行，此时指南、静音和金币入口均移到胶囊左侧。
    const bottom = this.capsuleBottom;
    if (bottom === null || bottom + 6 <= 28) return STUDIO_COIN;
    return { ...STUDIO_COIN, x: bottom + 6 > 64 ? 197 : 244, w: 76 };
  }

  get controls(): Record<string, Rect & { label: string }> {
    const { game } = this;
    const controls: Record<string, Rect & { label: string }> = {};
    const add = (key: string, rect: Rect, label: string) => { controls[key] = { ...rect, label }; };
    if (this.evolving) {
      add('gardenSkip', { x: 0, y: 0, w: W, h: CONFIG.H }, '跳过进化动画');
      return controls;
    }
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
    add('gardenPlay', this.playRect, PLAY_BTN.label);
    if (game.gardenCoins > 0) add('gardenCoin', this.coinRect, '+' + game.gardenCoins + ' 领取');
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
    (this.page === 'workshop' ? TABS : ZONE_TABS).forEach((tab, i) =>
      add(['gardenMap', 'gardenWorkshop', 'gardenApartment', 'gardenFacilities'][i], tab, tab.label));
    if (this.page === 'room') {
      const z = game.gardenZone(this.zone);
      this.roomResidents(z).forEach((d, i) => {
        add('gardenSeat_' + i, this.seatCard(i), ITEMS[d.id].name);
        add('gardenResident_' + i, this.seatRect(ROOMS[this.room].seats[i], true), ITEMS[d.id].name);
      });
      if (this.zone === 'apartment') {
        if (this.floor > 0) add('gardenRoomPrev', ROOM_PREV, this.floorName(this.floor - 1));
        if (this.floor + 1 < z.floors) add('gardenRoomNext', ROOM_NEXT, this.floorName(this.floor + 1));
      }
      return controls;
    }
    if (zonePage) {
      const z = game.gardenZone(this.zone), cfg = GARDEN.zones[this.zone];
      if (!z.open) add('gardenUnlock', UNLOCK_BUTTON, cfg.cost + ' 金币 · 解锁');
      else if (this.zone === 'apartment') {
        const last = Math.floor((z.floors - 1) / 5);
        this.floors(z.floors).forEach(({ level, rect }) => add('gardenFloor_' + level, rect, this.floorName(level)));
        if (last === this.floorPage) add('gardenBuild', SUMMARY, this.floorLabel(z));
        const half = { ...FLOOR_PAGE, w: FLOOR_PAGE.w / 2 };
        if (this.floorPage > 0) add('gardenFloorPrev', half, '上一组楼层');
        if (this.floorPage < last) add('gardenFloorNext', { ...half, x: half.x + half.w }, '下一组楼层');
      } else {
        cfg.facilities.forEach((f, i) => add('gardenFacility_' + i, this.facilityCard(i), f.name));
        for (const b of BUILDINGS[this.zone] ?? []) {
          if (z.facilities.includes(b.facility)) add('gardenBuilding_' + b.room,
            { x: SCENE.x + b.x, y: SCENE.y + b.y, w: b.w, h: b.h }, ROOMS[b.room].name);
        }
        const places = gardenPlaces(this.zone, z.facilities);
        z.residents.forEach((d, i) => {
          if (places[i]?.room === -1) add('gardenResident_' + i, this.seatRect(places[i].seat, false), ITEMS[d.id].name);
        });
      }
      return controls;
    }
    if (this.page === 'map') {
      GARDEN_ZONE_IDS.forEach(id => add('gardenZone_' + id, ZONES[id], GARDEN.zones[id].name));
      add('gardenWorkshopIsland', WORKSHOP, '合成工坊');
      add('gardenSummary', SUMMARY, '去工坊');
      return controls;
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
    if (this.evolving) { this.finishEvolution(); return; }
    this.resultT = 0;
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
      else if (this.page === 'room') { this.page = 'zone'; this.focus = -1; }
      else this.page = 'map';
      return;
    }
    if (game.gardenCoins > 0 && press('gardenCoin', this.coinRect, true)) { this.collect(); return; }
    if (press('gardenPlay', this.playRect)) {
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
    const tab = (this.page === 'workshop' ? TABS : ZONE_TABS).findIndex(r => hit(x, y, r));
    if (tab === 0) { this.page = 'map'; return; }
    if (tab === 1) { this.page = 'workshop'; return; }
    if (tab === 2) { this.openZone('apartment'); return; }
    if (tab === 3) { this.openZone(this.zone === 'apartment' ? 'strawberry' : this.zone); return; }
    if (this.page === 'zone' || this.page === 'room') { this.touchZone(x, y); return; }
    if (this.page === 'map') {
      const zone = GARDEN_ZONE_IDS.find(id => hit(x, y, ZONES[id]));
      if (zone) { this.openZone(zone); return; }
      if (hit(x, y, WORKSHOP) || hit(x, y, SUMMARY)) { this.page = 'workshop'; return; }
      const fi = this.flowers.findIndex(f => (x - f.x) ** 2 + (y - f.y) ** 2 < 12 ** 2);
      if (fi >= 0) {
        const [f] = this.flowers.splice(fi, 1);
        game.gardenPickFlower();
        kit.burst(f.x, f.y, [PAL.blush, PAL.butter, PAL.paper], 5, 'dot', 180);
        kit.floatText(f.x, f.y - 14, '+1', PAL.scoreInk, 14);
        return;
      }
      return;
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
    const controls = this.controls;
    // 同一份矩形用于手势、调试输出和房间导航，不能点穿到购买按钮。
    const key = Object.keys(controls).find(k => hit(x, y, controls[k]));
    if (!key) return;
    const index = Number(key.split('_')[1]);
    if (key.startsWith('gardenResident_') || key.startsWith('gardenSeat_')) {
      this.focus = index;
      if (this.page === 'zone') {
        const place = gardenPlaces(this.zone, z.facilities)[index];
        this.kit.showToast(ITEMS[z.residents[index].id].name + ' · ' + place.seat[2]);
      }
    } else if (key === 'gardenUnlock') {
      const ok = game.gardenUnlockZone(this.zone);
      this.feedback(ok ? '新园区开放啦！' : '金币不足', ok);
    } else if (key === 'gardenBuild') {
      const ok = game.gardenBuildFloor();
      if (ok) this.floorPage = Math.floor(z.floors / 5);
      this.feedback(ok ? '新楼层落成！' : '金币不足', ok);
    } else if (key === 'gardenFloorPrev' || key === 'gardenFloorNext') {
      this.floorPage += key === 'gardenFloorPrev' ? -1 : 1;
    } else if (key.startsWith('gardenFloor_')) this.openRoom(index);
    else if (key === 'gardenRoomPrev' || key === 'gardenRoomNext') this.openRoom(this.floor + (key === 'gardenRoomPrev' ? -1 : 1));
    else if (key.startsWith('gardenBuilding_')) this.openRoom(index);
    else if (key.startsWith('gardenFacility_')) {
      if (!z.facilities.includes(index)) {
        const ok = game.gardenBuyFacility(this.zone, index);
        this.focus = -1;
        this.feedback(ok ? this.facilityReceipt(GARDEN.zones[this.zone].facilities[index].name) : '金币不足', ok);
      } else {
        const building = BUILDINGS[this.zone]?.find(b => b.facility === index);
        if (building) this.openRoom(building.room);
        else this.kit.showToast(GARDEN.zones[this.zone].facilities[index].name + ' · 已摆放');
      }
    }
  }

  private openZone(id: GardenZoneId): void {
    this.zone = id;
    this.focus = -1;
    this.floorPage = id === 'apartment' ? Math.max(0, Math.floor((this.game.gardenZone(id).floors - 1) / 5)) : 0;
    this.page = 'zone';
  }

  private openRoom(index: number): void {
    this.focus = -1;
    if (this.zone === 'apartment') {
      this.floor = index;
      this.floorPage = Math.floor(index / 5);
      this.room = index % 5;
    } else this.room = index;
    this.page = 'room';
  }

  private roomResidents(z: ReturnType<ClawGame['gardenZone']>) {
    if (this.zone === 'apartment') return z.residents.slice(this.floor * 4, this.floor * 4 + 4);
    const places = gardenPlaces(this.zone, z.facilities);
    return z.residents.filter((_, i) => places[i]?.room === this.room);
  }

  private seatCard(i: number): Rect {
    return { x: 20 + i % 2 * 172, y: 371 + Math.floor(i / 2) * 63, w: 163, h: 52 };
  }

  private seatRect([x, y]: Seat, inside: boolean): Rect {
    const rect = inside ? INTERIOR : SCENE, k = inside ? rect.w / 480 : 1;
    return { x: rect.x + x * k - 18, y: rect.y + y * k - 18, w: 36, h: 36 };
  }

  private facilityCard(i: number): Rect {
    const w = (SUMMARY.w + 8) / GARDEN.zones[this.zone].facilities.length;
    return { ...SUMMARY, x: SUMMARY.x + i * w, w: w - 8 };
  }

  private floorName(level: number): string { return '第 ' + (level + 1) + ' 层 · ' + ROOMS[level % 5].name; }

  private floors(count: number) {
    const first = this.floorPage * 5;
    const length = Math.min(5, Math.max(0, count - first));
    const height = Math.floor(270 / Math.max(1, length));
    return Array.from({ length }, (_, i) => ({
      level: first + i, rect: { x: 43, y: 454 - (i + 1) * height, w: 289, h: height - 3 },
    }));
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
        this.startEvolution([step]);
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
    this.kit.sfx.play('gardenMerge', steps[0].tier);
    this.startEvolution(steps);
  }

  private resetStage(): void {
    if (this.scorePlaying) this.kit.sfx.stopAwakening();
    this.scorePlaying = false;
    this.stageWait = 0;
    this.stageMode = 'loading';
  }

  private startEvolution(steps: GardenMergeStep[]): void {
    this.resetStage();
    this.chain = steps;
    this.chainT = this.chainN = 0;
    if (REDUCED) this.finishEvolution();
  }

  private stepDuration(): number {
    const tier = this.chain[this.chainN].tier;
    if (this.chainN + 1 < this.chain.length && tier < 4) return this.chain.length > 5 ? .48 : .82;
    if (tier === 4 && this.stageMode !== 'fallback') return AWAKENING_SECONDS;
    return tier === 4 ? 2.8 : tier === 3 ? 2.15 : 1.65;
  }

  private finishEvolution(): void {
    const { kit } = this;
    const step = this.chain[this.chain.length - 1];
    this.resetStage();
    this.chain = [];
    this.result = step;
    this.resultT = 2.1;
    const pos = step.slot >= 0 ? slotCenter(step.slot) : { x: BASKET.x + 36, y: BASKET.y + 20 };
    if (step.slot >= 0) {
      const p = this.pets[step.slot];
      p.pop = 0; p.happy = 1.2;
    }
    if (REDUCED) return;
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
    const cx = this.coinRect.x + this.coinRect.w / 2, cy = this.coinRect.y + this.coinRect.h / 2;
    this.kit.burst(cx, cy, [PAL.gold, PAL.goldDeep, '#FFFFFF'], 14, 'star', 120);
    this.kit.addRing(cx, cy, 50, PAL.gold, 3.5);
    this.kit.floatText(cx, cy - 12, `+${n} 金币`, PAL.scoreInk, 16);
  }

  /* ============================== 绘制：乐园 ============================== */
  draw(): void {
    const { game, kit } = this;
    this.labels.length = 0;
    // 等待高清图层时维持工坊底图，防止先闪出旧版星空。
    if (this.evolving && (this.stageMode !== 'loading' || awakeningReady(this.ctx, this.chain[this.chainN].id))) {
      this.drawEvolution();
      return;
    }
    const studio = this.page === 'workshop';
    const title = this.page === 'harbor' ? '航海地标' : this.page === 'room' ? ROOMS[this.room].name : this.page === 'zone' ? GARDEN.zones[this.zone].name : this.page === 'workshop' ? '合成工坊' : this.page === 'guide' ? '玩法循环' : '团子小岛';
    const paper = studio && this.ctx.hasSprite('studio/paper');
    if (paper) this.ctx.spriteAt('studio/paper');
    else uiShell(this.ctx, 'collection-page', { x: 12, y: 12, w: 351, h: 641 }, 20, PAL.cream, 0);
    kit.drawRoundBtn(BACK, 'back', 'gardenBack');
    this.pill(CODEX_PILL, '图鉴', PAL.mint);
    this.pill(this.guideRect, '指南', PAL.honey);
    const compact = studio && this.guideRect === GUIDE_CAPSULE_SAFE;
    const level = compact ? { x: 117, y: 67, w: 73, h: 23 } : { x: studio ? 19 : 23, y: studio ? 67 : 98, w: 80, h: 23 };
    this.pill(level, '乐园 Lv.' + game.gardenLevel, PAL.mint);
    this.label(title, W / 2, studio ? 39 : 47, { size: 22, weight: 900 });
    const zone = this.page === 'zone' ? game.gardenZone(this.zone) : null;
    const subtitle = this.page === 'harbor' ? SEAS[this.landmark] + ' · ' + LANDMARKS[this.landmark] :
      this.page === 'room' ? (this.zone === 'apartment' ? '公寓第 ' + (this.floor + 1) + ' 层' : GARDEN.zones[this.zone].name) :
      this.page === 'map' ? '点地标进入园区' :
      studio ? this.drag?.moved ? '合成预览' : this.resultT > 0 ? '合成成功！' : '明星团子展示台' :
      this.page === 'guide' ? '从池塘到小岛，一起收集新伙伴' :
      !zone?.open ? '解锁后可安排入住' : this.zone === 'apartment' ? '点楼层查看住户' :
      '园区容量 ' + zone.residents.length + '/' + zone.capacity;
    if (!compact) this.label(subtitle, W / 2, 78, { size: studio ? 12 : 11, weight: 800, color: PAL.ink2 });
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
    if (coins > 0) this.pill(this.coinRect, '+' + coins + ' 领取', PAL.butter);

    if (this.page === 'map' || this.page === 'workshop') {
      const canMerge = game.gardenCanMerge;
      const { slots, basket } = game.gardenBoard;
      const order = game.gardenOrder;
      const match = slots.some(d => d?.id === order.id && d.tier === order.tier);
      if (this.page === 'map') this.drawIsland(canMerge || basket.length > 0 || match);
      else {
        this.drawShowcase();
        this.drawWorkshop(canMerge, match);
      }
    } else if (this.page === 'zone' || this.page === 'room') {
      if (this.page === 'room') this.drawRoom();
      else this.drawZone();
      this.navigation(this.zone === 'apartment' ? 2 : 3, ZONE_TABS);
    } else if (this.page === 'harbor') this.drawHarbor();
    else this.drawGuide();
    if (paper) this.label(PLAY_BTN.label, W / 2, 622, { size: 16, weight: 900 });
    else this.button(this.playRect, 'gardenPlay', 'garden-play', 15);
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
    const order = game.gardenOrder;
    const dragged = this.drag?.moved ? slots[this.drag.from] : null;
    const over = this.drag?.moved ? cellAt(this.drag.x, this.drag.y) : -1;
    const paper = ctx.hasSprite('studio/paper');
    if (!paper) {
      kit.card(16, 219, 343, 49, 11, PAL.paper);
      kit.card(16, 281, 343, 213, 14, '#F6DFBE');
      kit.card(16, 504, 162, 38, 13, PAL.butter);
    }
    this.miniDoll(order, 47, 244, .73);
    this.label('订单 · Lv.' + order.tier + ' ' + ITEMS[order.id].name, 74, 235, { size: 12, weight: 900, align: 'left' });
    this.label('奖励  ' + this.rewardLabel(order.reward), 74, 254, { size: 11, color: PAL.ink2, weight: 800, align: 'left' });
    if (match) this.pill({ x: 248, y: 227, w: 101, h: 33 }, '交付 1 只', PAL.coral, 13);
    else this.label('还差 1 只', 296, 243, { size: 12, weight: 800, color: PAL.ink2 });
    const opened = this.resultT > 0 ? this.result?.opened : undefined;
    const hint = dragged ? '拖到同款同级的团子上' : opened !== undefined ? '已开新格 · 点团子可入住' : '同款同级，三只合成一只';
    this.label(hint, 31, 296, { size: 11.5, weight: 900, align: 'left' });
    this.label(opened !== undefined ? '已开放 ' + open.filter(Boolean).length + ' / ' + GARDEN_SLOTS : '草丛旁合成可开格',
      345, 296, { size: 10.5, color: PAL.ink2, weight: 800, align: 'right' });
    slots.forEach((d, i) => {
      const p = slotCenter(i);
      const target = dragged && i !== this.drag?.from && d?.id === dragged.id && d.tier === dragged.tier && d.tier < GARDEN_MAX_TIER;
      const cell = !open[i] ? (i % 4 ? 'grass' : 'flower') : target || over === i || opened === i ? 'target' : d ? 'slot' : 'empty';
      if (paper) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.sprite('studio/' + cell); ctx.restore();
      } else this.shapeRect(p.x - 21, p.y - 21, 42, 42, 8, open[i] ? PAL.paper : PAL.mint, 1);
    });
    slots.forEach((d, i) => { if (d && i !== this.drag?.from) this.drawPet(d, i); });
    this.label('篮子  ' + basket.length + ' / ' + GARDEN.basketCap, paper ? 127 : 96, 523, { size: 12, weight: 900 });
    if (basket.length && slots.some((d, i) => !d && open[i])) kit.redDot(BASKET.x + BASKET.w - 8, BASKET.y + 5);
    if (paper) {
      ctx.save(); ctx.translate(274, 525);
      const k = kit.btnScale('gardenMerge');
      ctx.scale(k, k); ctx.sprite(canMerge ? 'studio/merge' : 'studio/idle'); ctx.restore();
      this.label(MERGE_BTN.label, 273, 523, { size: 15, weight: 900, color: canMerge ? PAL.ink : PAL.ink2 });
      TABS.forEach(b => this.label(b.label, b.x + b.w / 2, 570, { size: 12, weight: 900 }));
    } else {
      this.button(MERGE_BTN, 'gardenMerge', canMerge ? 'garden-tab-active' : 'garden-tab', 15, canMerge);
      this.navigation(1);
    }
  }

  private drawDraggedDoll(): void {
    if (!this.drag) return;
    const { ctx, game } = this;
    const { x, y, moved, from } = this.drag;
    const doll = game.gardenBoard.slots[from];
    if (!doll) return;
    const p = moved ? { x, y } : this.petPos(from);
    ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1.04, 1.04);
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


  private miniDoll(d: GardenDoll, x: number, y: number, scale: number, phase = 0): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    this.drawTierDoll(d, 'normal', this.t + phase);
    ctx.restore();
  }

  private navigation(active: number, buttons = TABS): void {
    buttons.forEach((b, i) => this.button(b, '', i === active ? 'garden-tab-active' : 'garden-tab', 10));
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

  private artwork(name: string, rect = SCENE): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
    ctx.spriteSized('park/' + name, rect.w, rect.h);
    ctx.restore();
  }

  private drawIsland(workshopReady: boolean): void {
    const { game, kit } = this;
    this.artwork('map');
    const parade = game.landmarkBuilt(9);
    const aboard = game.landmarkStaff(9);
    const passengers = parade && aboard.length ? game.gardenResidents.filter(r => aboard.includes(r.key)) : [];
    if (parade) {
      // 沿外圈道路巡游，园区路牌留在最上层。
      const angle = REDUCED ? Math.PI / 2 : this.t * .42;
      const x = 188 + 89 * Math.cos(angle);
      const y = 313 + 69 * Math.sin(angle);
      if (this.ctx.hasSprite('voyage/island-9')) this.sprite('voyage/island-9', x, y - 8, .98);
      else this.shapeRect(x - 23, y - 12, 46, 13, 5, PAL.coral);
      passengers.forEach(({ doll }, i) => {
        const px = x + (i - (passengers.length - 1) / 2) * 15;
        this.miniDoll(doll, px, y - 18, .33, i);
      });
    }
    let occupied = 0, capacity = 0;
    for (const id of GARDEN_ZONE_IDS) {
      const z = game.gardenZone(id), r = ZONES[id];
      occupied += z.residents.length;
      capacity += z.capacity;
      const name = GARDEN.zones[id].name;
      const width = z.open ? 87 : 104;
      this.pill({ x: r.labelX - width / 2, y: r.labelY - 12, w: width, h: 24 },
        z.open ? name : name + ' · 未开放', z.open ? r.color : PAL.track, z.open ? 12 : 10);
      const home = z.residents.find(d => !passengers.some(p => p.doll === d));
      if (home) {
        const [x, y] = MAP_RESIDENTS[id];
        this.resident(home, x + SCENE.x, y + SCENE.y, 23, false);
      }
    }
    this.pill({ x: 144, y: 464, w: 88, h: 20 }, occupied + ' / ' + capacity + ' 位', PAL.mint, 11);
    this.pill({ x: 47, y: 436, w: 86, h: 24 }, '合成工坊', PAL.honey, 12);
    if (workshopReady) kit.redDot(130, 436);
    this.flowers.forEach(f => this.drawFlower(f));
    const order = game.gardenOrder;
    kit.card(SUMMARY.x, SUMMARY.y, SUMMARY.w, SUMMARY.h, 13, PAL.paper, 2);
    this.resident({ id: order.id, tier: order.tier }, 42, 526, 28, false);
    this.label('订单 · Lv' + order.tier + ' ' + ITEMS[order.id].name, 65, 516, { size: 11, align: 'left', weight: 900 });
    this.label('奖励 ' + this.rewardLabel(order.reward), 65, 535, { size: 10, align: 'left', color: PAL.ink2 });
    this.pill({ x: 224, y: 509, w: 125, h: 32 }, '篮子 ' + game.gardenBoard.basket.length + ' · 去工坊', PAL.blush, 12);
    this.navigation(0, ZONE_TABS);
  }


  private sprite(name: string, x: number, y: number, scale: number, alpha = 1): void {
    const { ctx } = this;
    ctx.save(); ctx.translate(x, y); ctx.globalAlpha *= alpha;
    ctx.sprite(name, { scale });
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
      if (passengers.length > 1) ctx.scale(.8, .8);
      this.drawTierDoll(doll, post && walking > .95 ? 'happy' : 'normal', t + j);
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
    const { game, kit } = this;
    const cx = W / 2;
    if (!this.ctx.hasSprite('studio/paper')) kit.card(16, 101, 343, 106, 13, PAL.paper);
    const d = this.drag?.moved ? game.gardenBoard.slots[this.drag.from] : null;
    if (d && d.tier < GARDEN_MAX_TIER) {
      const { slots, basket } = game.gardenBoard;
      const same = (p: GardenDoll | null) => p?.id === d.id && p.tier === d.tier;
      const count = slots.filter(same).length + basket.filter(same).length;
      kit.card(72, 127, 231, 59, 13, PAL.paper);
      for (let i = 0; i < 3; i++) {
        const x = 99 + 42 * i;
        if (i < count) this.miniDoll(d, x, 156, .7, i);
        else this.pill({ x: x - 13, y: 143, w: 26, h: 26 }, '?', PAL.butter, 14);
        if (i < 2) this.label('+', x + 21, 156, { size: 12, weight: 900 });
      }
      this.line([206, 156, 230, 156, 223, 149, 230, 156, 223, 163], PAL.line, 2);
      this.miniDoll({ id: d.id, tier: d.tier + 1 }, 264, 156, 1.05);
      return;
    }
    const hero = d ?? (this.resultT > 0 ? this.result : null);
    if (hero) {
      this.miniDoll(hero, cx, 146, 1.53);
      this.pill({ x: 108, y: 177, w: 159, h: 23 }, 'Lv.' + hero.tier + ' ' + this.formName(hero), PAL.butter, 12);
      return;
    }
    const stars = game.gardenShowcase;
    if (!stars.length) this.label('捞到的团子会登上表演台', cx, 155, { size: 13, weight: 800 });
    stars.forEach((star, i) => {
      const x = cx + (i - (stars.length - 1) / 2) * 51;
      const y = 156 + (REDUCED ? 0 : Math.sin(this.t * 2.1 + i) * 3);
      this.miniDoll(star, x, y, 1.02, i);
    });
  }

  private formName(d: GardenDoll): string {
    const [mark, legend] = EVOLUTION[d.id];
    return d.tier === 4 ? legend : d.tier === 3 ? '加冕' + ITEMS[d.id].name : mark;
  }

  /** 让传说形态的双翼也收在座位范围内。 */
  private resident(d: GardenDoll, x: number, y: number, diameter: number, focused: boolean): void {
    if (focused) this.oval(x, y, diameter / 2 + 3, diameter / 2 + 3, PAL.butter, 1.5);
    this.miniDoll(d, x, y, diameter / 48, x * .09);
  }

  private drawZone(): void {
    const { game, kit } = this, id = this.zone, z = game.gardenZone(id), cfg = GARDEN.zones[id];
    this.artwork(id);
    if (!z.open) {
      if (id === 'apartment') {
        this.artwork('room-0', { x: 51, y: 215, w: 273, h: 159 });
      } else {
        this.ctx.save();
        this.ctx.globalAlpha = 0.5;
        cfg.facilities.forEach((_, i) => this.artwork(id + '-' + i));
        this.ctx.restore();
      }
      this.pill({ x: 135, y: 157, w: 105, h: 30 }, '未开放', PAL.butter, 14);
      this.button({ ...UNLOCK_BUTTON, label: cfg.cost + ' 金币 · 解锁' }, '', 'garden-unlock', 18, true);
      return;
    }
    if (id === 'apartment') { this.drawApartment(z); return; }
    for (const index of z.facilities) this.artwork(id + '-' + index);
    const places = gardenPlaces(id, z.facilities);
    const residents = z.residents;
    for (const building of BUILDINGS[id] ?? []) {
      if (!z.facilities.includes(building.facility)) continue;
      const n = residents.filter((_, i) => places[i]?.room === building.room).length;
      this.pill({ x: SCENE.x + building.x + building.w / 2 - 42, y: SCENE.y + building.y + 6, w: 84, h: 23 },
        '进入 ' + n + '/4  ›', PAL.paper, 11);
    }
    residents.forEach((d, i) => {
      const p = places[i];
      if (!p || p.room !== -1) return;
      const [sx, sy] = p.seat, x = SCENE.x + sx, y = SCENE.y + sy;
      const bathing = id === 'spring' && z.facilities.includes(0) && i < 4;
      const size = id === 'strawberry' && residents.length > 6 ? 30 : 38;
      if (bathing) this.oval(x, y + 15, 29, 6, '#AEE2DE', 0);
      this.resident(d, x, y, size, i === this.focus);
      if (bathing) {
        this.shapeRect(x - 9, y - 21, 18, 6, 2, PAL.paper, 1);
        this.line([x - 13, y + 16, x - 5, y + 14, x + 5, y + 17, x + 13, y + 15], PAL.paper, 2);
      }
    });
    cfg.facilities.forEach((f, i) => {
      const r = this.facilityCard(i), placed = z.facilities.includes(i);
      const canVisit = BUILDINGS[id]?.some(b => b.facility === i);
      kit.card(r.x, r.y, r.w, r.h, 11, placed ? PAL.paper : game.coins >= f.cost ? PAL.blush : PAL.butter, 2);
      this.label(f.name, r.x + r.w / 2, r.y + 13, { size: 12, weight: 900 });
      const hint = placed ? (canVisit ? '已摆放 · 进入 ›' : '✓ 已摆放') : f.cost + ' 金币 · 摆放 +' + f.capacity + '位';
      this.label(hint, r.x + r.w / 2, r.y + 32, { size: 10, weight: 700, color: placed ? '#33786B' : PAL.ink });
    });
  }

  private drawApartment(z: ReturnType<ClawGame['gardenZone']>): void {
    this.shapeRect(43, 184, 289, 268, 5, PAL.cream);
    const rows = this.floors(z.floors);
    for (const { level, rect } of rows) {
      const { x, y, w, h } = rect;
      this.shapeRect(x, y, w, h, 5, FLOOR_COLORS[level % 5]);
      const dolls = z.residents.slice(level * 4, level * 4 + 4);
      if (rows.length <= 2) {
        const single = rows.length === 1;
        const width = single ? 276 : 192;
        const left = single ? W / 2 : x + 47, top = single ? y + 23 : y + 44;
        this.label(this.floorName(level), left, top, { size: single ? 15 : 10, weight: 900 });
        this.label(dolls.length + ' / 4 位', left, top + 21, { size: 11 });
        this.label('查看房间 ›', left, single ? y + h - 21 : top + 43, { size: 12, weight: 800 });
        this.drawInterior(level % 5, dolls, {
          x: x + w - width - 6, y: single ? y + 58 : y + 10, w: width, h: width * 280 / 480,
        });
        continue;
      }
      const cy = y + h / 2;
      this.label(this.floorName(level), x + 6, cy - 9, { size: 10, weight: 900, align: 'left' });
      this.label(dolls.length + ' / 4 位  ›', x + 8, cy + 10, { size: 10, align: 'left' });
      for (let i = 0; i < 4; i++) {
        const cx = x + 114 + i * 49;
        this.shapeRect(cx - 20, cy - 20, 40, 40, 8, PAL.paper, 1);
        if (dolls[i]) this.resident(dolls[i], cx, cy, 31, false);
        this.shapeRect(cx - 21, cy + 17, 42, 5, 2, PAL.honey, 1);
      }
    }
    const last = Math.floor((z.floors - 1) / 5);
    if (last === this.floorPage) {
      const affordable = this.game.coins >= z.floorCost;
      this.button({ ...SUMMARY, label: this.floorLabel(z) }, '', affordable ? 'garden-unlock' : 'garden-floor', 16, affordable);
    }
    if (last > 0) this.pill(FLOOR_PAGE, '‹    ' + (this.floorPage * 5 + 1) + '—' +
      Math.min(z.floors, this.floorPage * 5 + 5) + ' 层 · ' + z.residents.length + '/' + z.capacity + ' 位    ›', PAL.paper, 12);
  }

  private drawInterior(room: number, residents: readonly GardenDoll[], rect: Rect, focus = -1): void {
    this.artwork('room-' + room, rect);
    const k = rect.w / 480;
    residents.forEach((d, i) => {
      const [x, y] = ROOMS[room].seats[i];
      this.resident(d, rect.x + x * k, rect.y + y * k, 46 * k, i === focus);
    });
  }

  private drawRoom(): void {
    const room = ROOMS[this.room], residents = this.roomResidents(this.game.gardenZone(this.zone));
    this.drawInterior(this.room, residents, INTERIOR, this.focus);
    this.label('点团子或名字，查看它的位置', W / 2, 352, { size: 12, weight: 800 });
    room.seats.forEach((seat, i) => {
      const r = this.seatCard(i), d = residents[i], focused = !!d && this.focus === i;
      this.kit.card(r.x, r.y, r.w, r.h, 11, focused ? PAL.blush : d ? PAL.paper : PAL.track, 2);
      this.label(d ? ITEMS[d.id].name : '空位', r.x + 10, r.y + 17, { size: 12, align: 'left', weight: 900 });
      this.label(seat[2], r.x + 10, r.y + 36, { size: 11, align: 'left', color: PAL.ink2 });
      if (!d) return;
      this.label('Lv.' + d.tier, r.x + r.w - 10, r.y + 25, { size: 11, align: 'right' });
    });
    if (this.zone === 'apartment') {
      if (this.floor > 0) this.pill(ROOM_PREV, '‹ 第 ' + this.floor + ' 层', PAL.honey, 12);
      if (this.floor + 1 < this.game.gardenZone(this.zone).floors) this.pill(ROOM_NEXT, '第 ' + (this.floor + 2) + ' 层 ›', PAL.honey, 12);
    }
    this.label('已入住 ' + residents.length + ' / 4', W / 2, 525, { size: 12, weight: 800 });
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
    ctx.scale(0.79 * s * (1 + q), 0.79 * s * (1 - q));
    this.drawTierDoll(d, p.happy > 0 ? 'happy' : 'normal', p.blink);
    ctx.restore();
  }

  /** 图层坐标来自四阶手账，脸部单独绘制以保留眨眼、拖动和开心表情。 */
  drawTierDoll(d: GardenDoll, face: 'normal' | 'happy' | 'shock', blink: number, reveal = 1): void {
    const { ctx, kit } = this;
    const { id, tier } = d;
    const prefix = 'evo/' + id + '-';
    if (tier === 1 || !ctx.hasSprite(prefix + 'cheek')) {
      kit.drawDoll({ typeId: id, r: 20, blink, fit: 46 }, face, 'dolls');
      // 纹样仍在加载时保留等级提示，避免同款不同阶混淆。
      if (tier > 1) {
        this.oval(15, -15, 8, 8, PAL.butter, 1);
        kit.label(String(tier), 15, -15, { size: 11, weight: 900 });
      }
      return;
    }
    const k = FORM_SCALE[tier];
    ctx.save();
    ctx.scale(k, k);
    const unfold = easeOutBack(clamp01(reveal));
    if (tier === 4) {
      ctx.save();
      ctx.scale(.12 + .88 * unfold, .45 + .55 * unfold);
      ctx.spriteAt(prefix + 'legend');
      ctx.restore();
    }
    if (tier >= 3) ctx.spriteAt(prefix + 'cape');
    if (id !== 'rabbit') ctx.spriteAt(prefix + 'bud');
    kit.drawDoll({ typeId: id, r: 20, blink, fit: 100 }, face, 'dolls');
    ctx.save();
    ctx.globalAlpha *= clamp01(reveal * 3);
    ctx.spriteAt(prefix + 'cheek');
    if (tier >= 3) {
      if (tier === 3) ctx.translate(0, -35 * (1 - unfold));
      ctx.spriteAt(prefix + 'crown');
    }
    ctx.restore();
    ctx.restore();
  }

  private drawEvolution(): void {
    const { ctx, kit } = this;
    const step = this.chain[this.chainN];
    const next = this.chain[this.chainN + 1];
    if (next) awakeningReady(ctx, next.id);
    if (this.stageMode !== 'fallback' && awakeningReady(ctx, step.id)) {
      const progress = this.chain.length > 1 ? '连锁 ' + (this.chainN + 1) + ' / ' + this.chain.length + '   ·   ' : '';
      drawAwakening(ctx, kit, step, this.chainT / this.stepDuration() * AWAKENING_SECONDS,
        this.formName(step), progress, this.screenTop, this.screenBottom);
      return;
    }
    // 素材包不可用时保留轻量演出，仍可立即跳过。
    const { id, tier } = step;
    const accent = EVOLUTION[id][2];
    const t = clamp01(this.chainT / this.stepDuration());
    const pull = clamp01(t / .36);
    const reveal = clamp01((t - .36) / .24);
    const cx = W / 2, cy = 296;
    const gold = '#FFDB76', cream = '#FFF9E8';
    // 旧形态汇聚时就申请本次进化所需的整套配饰。
    const crest = 'evo/' + id + '-crest';
    ctx.hasSprite(crest);
    ctx.fillStyle = '#211841';
    ctx.fillRect(0, this.screenTop, W, this.screenBottom - this.screenTop);
    const sprite = (key: string, x: number, y: number, size: number, angle = 0, alpha = 1) => {
      ctx.save();
      ctx.translate(x, y); ctx.rotate(angle);
      ctx.globalAlpha = clamp01(alpha);
      ctx.sprite('studio/' + key, { scale: size });
      ctx.restore();
    };
    sprite('sky', cx, CONFIG.H / 2, 1);
    const halo = .62 + .38 * easeOutCubic(pull);
    sprite('halo', cx, cy, halo, 3.4 * pull + t * 1.1, .84);
    sprite('halo', cx, cy, halo * .78, -4 * pull - t * 1.3, .45);
    sprite('light', cx, cy, .65 + .43 * pull, 0, .5 + .2 * Math.sin(t * 12));
    // 三枚专属印记跟随旧形态向内旋转，进化后重新落到外圈。
    const stamp = (x: number, y: number, size: number, alpha = 1) => {
      ctx.save(); ctx.translate(x, y); ctx.globalAlpha = alpha;
      ctx.spriteSized(crest, size, size); ctx.restore();
    };
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + i * Math.PI * 2 / 3 + pull * pull * 3.8 + reveal * 1.45;
      const r = 146 * (1 - pull ** 5 + easeOutCubic(reveal));
      stamp(cx + r * Math.cos(a), cy + r * Math.sin(a), 33, .85);
    }
    const dust = tier * 8;
    for (let i = 0; i < dust; i++) {
      const angle = i * 2.4 + t * (i % 2 ? .9 : -.75);
      const phase = (i * .618 + t * 1.4) % 1;
      const r = pull < 1 ? 160 * (1 - phase) : 48 + 160 * phase;
      const x = cx + Math.cos(angle) * r, y = cy + Math.sin(angle) * r;
      ctx.save();
      ctx.globalAlpha = Math.sin(phase * Math.PI);
      kit.starPath(x, y, 2 + i % 6, .32);
      ctx.fillStyle = [gold, accent, cream][i % 3]; ctx.fill();
      ctx.restore();
    }
    if (pull < 1) {
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + i * Math.PI * 2 / 3 + pull * pull * 3.8;
        const r = 102 * (1 - pull ** 3);
        this.miniDoll({ id, tier: tier - 1 }, cx + r * Math.cos(a), cy + r * Math.sin(a), 1.7 - pull ** 4, i);
      }
    } else {
      const scale = [0, 0, 4.6, 5.2, 5.85][tier] * (.16 + .84 * easeOutBack(reveal));
      ctx.save();
      ctx.translate(cx, cy + Math.sin(t * 14) * 3);
      ctx.scale(scale, scale);
      this.drawTierDoll(step, 'normal', 1, reveal);
      ctx.restore();
      sprite('halo', cx, cy, .4 + 1.4 * reveal, -t, 1 - reveal);
    }
    const flash = clamp01(1 - Math.abs(t - .36) / .11);
    if (flash > 0) {
      sprite('light', cx, cy, 1.5, 0, flash);
      stamp(cx, cy, 148 * flash, flash);
    }
    kit.label('团 子 进 化 手 账', cx, 53, { size: 14, weight: 900, color: cream });
    kit.label('Lv.' + tier + ' · ' + GARDEN.tierNames[tier], cx, 91, { size: 26, weight: 900, color: gold });
    if (t > .45) {
      const y = 502 + 32 * (1 - easeOutBack(clamp01((t - .45) / .17)));
      if (ctx.hasSprite('studio/banner')) sprite('banner', cx, y, 1);
      else kit.card(cx - 122, y - 25, 244, 50, 10, cream);
      stamp(cx - 97, y, 29);
      stamp(cx + 97, y, 29);
      kit.label(this.formName(step), cx, y, { size: 24, weight: 900, color: PAL.ink });
      kit.label(GARDEN.tierNames[tier] + '形态已收录', cx, 554, { size: 14, weight: 900, color: cream });
    }
    for (let i = 1; i <= tier; i++) {
      const x = cx + (i - (tier + 1) / 2) * 59;
      const current = i === tier;
      this.oval(x, 606, current ? 25 : 21, current ? 25 : 21, current ? gold : cream, 1);
      if (current && pull < 1) kit.label('?', x, 606, { size: 19, weight: 900 });
      else this.miniDoll({ id, tier: i }, x, 606, current ? .95 : .76, i);
    }
    const progress = this.chain.length > 1 ? '连锁 ' + (this.chainN + 1) + ' / ' + this.chain.length + '   ·   ' : '';
    kit.label(progress + '轻触跳过', cx, 648, { size: 11, weight: 800, color: cream });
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
    ctx.sprite('ui/home-icon-garden', { scale: .61 });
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
    if (fresh) {
      const bobY = REDUCED ? 0 : Math.sin(this.t * 6) * 1.5;
      const bw = 56, bh = 18;
      const ty = r.y + r.h + 1 + bobY;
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
