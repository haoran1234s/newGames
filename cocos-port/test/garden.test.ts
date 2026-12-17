/**
 * 团子乐园单元测试：入住、合成、离线产出、闪光组
 * 运行：node --test "test/*.test.ts"
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, GARDEN, GARDEN_COLS, GARDEN_SLOTS,
  type DollId, type GardenDoll, type ItemId,
} from '../assets/scripts/core/game-core.ts';

const HOUR = 3600000;

/** 创建可控时间的游戏实例 */
function makeGame(seed = 1) {
  const storage = new MemoryStorage();
  const clock = { t: 1_000_000 };
  const g = new ClawGame({ random: seededRandom(seed), storage, now: () => clock.t });
  return { g, storage, clock };
}

/** 直接写乐园存档 */
function setGarden(storage: MemoryStorage, slots: (GardenDoll | null)[], basket: GardenDoll[] = [], extra: object = {}) {
  const full = Array.from({ length: GARDEN_SLOTS }, (_, i) => slots[i] ?? null);
  storage.setItem('tt_garden', JSON.stringify({ slots: full, open: full.map(() => true), basket, pending: 0, last: 0, best: {}, fresh: 0, visited: true, ...extra }));
}

/** 直接在槽位放一只团子（不触发结算） */
function putTray(g: ClawGame, i: number, id: ItemId, shiny = false) {
  const it = new PondItem(id, 0, 0, 20);
  it.state = 'tray';
  it.shiny = shiny;
  g.tray[i] = it;
  return it;
}

const d = (id: DollId, tier = 1): GardenDoll => ({ id, tier });
const appearance = (doll: GardenDoll | null) => doll && d(doll.id, doll.tier);

test('第一次进乐园送 3 只见面礼，之后不再送', () => {
  const { g } = makeGame();
  g.goGarden();
  assert.equal(g.scene, 'garden');
  assert.equal(g.gardenBasket.length, GARDEN.gift.n);
  assert.ok(g.gardenCanMerge, '见面礼马上就能合成');
  g.goLevels();
  g.goGarden();
  assert.equal(g.gardenBasket.length, GARDEN.gift.n);
});

test('乐园入口在第 1 关过关后开放', () => {
  const { g, storage } = makeGame();
  assert.equal(g.gardenOpen, false);
  storage.setItem('tt_unlock', '2');
  assert.equal(g.gardenOpen, true);
});

test('乐园小屋标记只给槽内已成对、带回可合成且当前能直接抓到的团子', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat')], [d('cat')]);
  g.startLevel(0);
  g.beginPlay();
  const target = new PondItem('cat', 160, 452, 18);
  g.items = [target];
  putTray(g, 0, 'cat');
  assert.equal(g.gardenMergeTarget(new Set()), null);
  const pairs = new Set<ItemId>(['cat']);
  putTray(g, 1, 'cat');
  assert.equal(g.gardenMergeTarget(pairs), target);
  g.mod = 'fog';
  assert.equal(g.gardenMergeTarget(pairs), null);
  g.mod = null;
  target.frozen = true;
  assert.equal(g.gardenMergeTarget(pairs), null);
  target.frozen = false;
  g.items.push(new PondItem('rock', 160, 320, 18));
  assert.equal(g.gardenMergeTarget(pairs), null);
  g.items.pop();
  g.lotusLeaves.push({ x: 160, y: 452, r: 20, vx: 0, lane: -1, ring: -1, angle: 0 });
  assert.equal(g.gardenMergeTarget(pairs), null);
  g.lotusLeaves.length = 0;
  target.shiny = true;
  assert.equal(g.gardenMergeTarget(pairs), null, '闪光组带回 2 级，不能与 1 级合成');
  setGarden(storage, [d('cat', 2)], [d('cat', 2)]);
  assert.equal(g.gardenMergeTarget(pairs), target);
});

test('乐园小屋标记计算本局已消除的同级团子和实际入篮顺序', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat')]);
  g.startLevel(0);
  g.beginPlay();
  const target = new PondItem('cat', 160, 320, 18);
  g.items = [target];
  const pairs = new Set<ItemId>(['cat']);
  putTray(g, 0, 'cat'); putTray(g, 1, 'cat');
  assert.equal(g.gardenMergeTarget(pairs), null);
  putTray(g, 2, 'cat');
  g.resolveTray();
  putTray(g, 0, 'cat'); putTray(g, 1, 'cat');
  assert.equal(g.gardenMergeTarget(pairs), target);
  const basket = Array(GARDEN.basketCap - 1).fill(d('bear'));
  setGarden(storage, [d('cat')], basket);
  assert.equal(g.gardenMergeTarget(pairs), null, '最后一个空位已被本局先消除的团子占用');
  putTray(g, 0, 'cat', true);
  setGarden(storage, [d('cat', 2), d('cat', 2)], basket);
  assert.equal(g.gardenMergeTarget(pairs), target, '槽内有闪光，整组以 2 级优先入篮');
  setGarden(storage, [d('cat', 2), d('cat', 2)], [...basket, d('bear')]);
  assert.equal(g.gardenMergeTarget(pairs), null, '篮子满了会折金币');
});

test('过关带回全部凑三的团子；闪光组带回 2 级', () => {
  const { g } = makeGame();
  g.startLevel(0);
  putTray(g, 0, 'cat'); putTray(g, 1, 'cat'); putTray(g, 2, 'cat');
  g.resolveTray();
  putTray(g, 0, 'bear', true); putTray(g, 1, 'bear', true); putTray(g, 2, 'bear', true);
  g.resolveTray();
  g['endWin']();
  assert.deepEqual(g.lastCatch.map(x => `${x.id}${x.tier}`).sort(), ['bear2', 'cat1']);
  assert.equal(g.gardenBasket.length, 2);
  assert.equal(g.gardenBest('cat'), 1, '带回 1 级团子立刻同步图鉴最高等级');
  assert.equal(g.gardenBest('bear'), 2, '闪光组带回 2 级团子立刻同步图鉴最高等级');
  assert.equal(g.gardenFresh, 2);
  assert.equal(g.takeFlyCatch().length, 2);
  assert.equal(g.takeFlyCatch().length, 0, '飞入动画只取一次');
});

test('失败后放弃只带回一半（至少 1 只），优先留等级高的', () => {
  const { g } = makeGame();
  g.startLevel(0);
  (['cat', 'rabbit', 'bear'] as DollId[]).forEach((id, k) => {
    [0, 1, 2].forEach(i => putTray(g, i, id, k === 2));
    g.resolveTray();
  });
  assert.deepEqual(g.catchPreview(), { all: 3, kept: 1 });
  g['endFail']('time');
  g.goLevels();
  assert.deepEqual(g.gardenBasket.map(appearance), [d('bear', 2)]);
});

test('结算纪录：失败预览不落盘，复活后通关只入账一次，重玩比较同关纪录', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat')]);
  g.startLevel(0);
  g.beginPlay();
  [0, 1, 2].forEach(i => putTray(g, i, 'cat'));
  g.resolveTray();
  g.preciseCount = 2;
  g.hooksUsed = 4;
  g['endFail']('time');
  assert.match(g.resultGardenText, /可带回 1 只/);
  assert.equal(g.personalBest.precise, 0);
  assert.equal(g.gardenBasket.length, 0);
  assert.ok(g.revive());
  assert.equal(g.resultGardenText, '');
  assert.equal(g.preciseCount, 2);
  g['endWin']();
  assert.match(g.resultGardenText, /再集 1 只/);
  assert.equal(g.gardenBasket.length, 1);
  assert.deepEqual(g.personalBest, { score: g.winScore, combo: 1, precise: 2, hooks: 4, caught: 1 });
  const again = new ClawGame({ storage });
  again.startLevel(0);
  again.hooksUsed = 3;
  again.preciseCount = 3;
  [0, 1, 2].forEach(i => putTray(again, i, 'cat'));
  again.resolveTray();
  again['endWin']();
  assert.match(again.resultGardenText, /去乐园合成/);
  assert.match(again.resultRecordText, /本关新纪录/);
  assert.equal(again.personalBest.hooks, 3);
  again.startLevel(1);
  assert.equal(again.personalBest.hooks, 0);
});

test('失败后重开会记录表现，未过关不计最少钩，日挑战和主线互相隔离', () => {
  let day = '2026-12-17';
  const g = new ClawGame({ storage: new MemoryStorage(), today: () => day });
  g.startLevel(0);
  g.preciseCount = 4;
  g.hooksUsed = 6;
  g['endFail']('time');
  g.startLevel(0);
  assert.equal(g.personalBest.precise, 4);
  assert.equal(g.personalBest.hooks, 0);
  g.startLevel(0, {}, seededRandom(1));
  assert.equal(g.personalBest.precise, 0);
  g.preciseCount = 2;
  g['endWin']();
  assert.equal(g.personalBest.precise, 2);
  day = '2026-12-18';
  g.startLevel(0, {}, seededRandom(2));
  assert.equal(g.personalBest.precise, 0);
});

test('拖拽合成：同款同级凑够 3 只（含篮子里的）合成高一级，落在目标格', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat'), d('cat')], [d('cat')]);
  g.goGarden();
  const step = g.gardenMerge(0, 1);
  assert.deepEqual(step, { id: 'cat', tier: 2, slot: 1 });
  assert.equal(g.gardenSlots[0], null);
  assert.deepEqual(appearance(g.gardenSlots[1]), d('cat', 2));
  assert.equal(g.gardenBasket.length, 0);
  assert.equal(g.gardenBest('cat'), 2);
});

test('拖拽合成失败：款式不同、等级不同、只有 2 只时不改存档', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat'), d('rabbit'), d('cat', 2), d('cat')]);
  g.goGarden();
  const before = JSON.stringify(g.gardenSlots);
  assert.equal(g.gardenMerge(0, 1), null);
  assert.equal(g.gardenMerge(0, 2), null);
  assert.equal(g.gardenMerge(0, 3), null, '草地和篮子里没有第 3 只');
  assert.equal(JSON.stringify(g.gardenSlots), before);
});

test('一键合成连锁：9 只 1 级 → 1 只 3 级，并解锁闪光', () => {
  const { g, storage } = makeGame();
  setGarden(storage, Array(9).fill(d('rabbit')));
  g.goGarden();
  assert.equal(g.shinyUnlocked('rabbit'), false);
  const steps = g.gardenMergeAll();
  assert.deepEqual(steps.map(s => s.tier), [2, 2, 2, 3]);
  assert.deepEqual(g.gardenSlots.filter(Boolean).map(appearance), [d('rabbit', 3)]);
  assert.equal(g.shinyUnlocked('rabbit'), true);
});

test('一键合成后结果放回草地，草地满时留在篮子里', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [], [d('cat'), d('cat'), d('cat')]);
  g.goGarden();
  // 见面礼不再送（visited = true）
  g.gardenMergeAll();
  assert.deepEqual(appearance(g.gardenSlots[0]), d('cat', 2));
  assert.equal(g.gardenBasket.length, 0);
});

test('4 级是最高等级，不再合成', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat', 4), d('cat', 4), d('cat', 4)]);
  g.goGarden();
  assert.equal(g.gardenCanMerge, false);
  assert.equal(g.gardenMerge(0, 1), null);
});

test('放团子：篮子 → 草地第一个空位；草地满了不放', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat')], [d('bear'), d('rabbit')]);
  g.goGarden();
  assert.equal(g.gardenPlace(), 1);
  assert.deepEqual(appearance(g.gardenSlots[1]), d('bear'));
  setGarden(storage, Array(GARDEN_SLOTS).fill(d('cat')), [d('bear')]);
  assert.equal(g.gardenPlace(), -1);
  assert.equal(g.gardenBasket.length, 1);
});

test('换位置：目标格有团子就互换', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat'), d('bear')]);
  g.goGarden();
  assert.ok(g.gardenMove(0, 1));
  assert.deepEqual(g.gardenSlots.slice(0, 2).map(appearance), [d('bear'), d('cat')]);
  assert.ok(g.gardenMove(0, 5));
  assert.deepEqual(appearance(g.gardenSlots[5]), d('bear'));
});

test('离线产出：按等级与稀有度计算，只算草地，封顶 8 小时', () => {
  const { g, storage, clock } = makeGame();
  // 普通 2 级（4/时）+ 稀有 1 级（1.5/时），篮子里的 4 级不产
  setGarden(storage, [d('cat', 2), d('strawberry', 1)], [d('bear', 4)]);
  g.goGarden();
  assert.equal(g.gardenRate, 5.5);
  clock.t += 2 * HOUR;
  assert.equal(g.gardenCoins, 11);
  clock.t += 100 * HOUR;
  assert.equal(g.gardenCoins, 5.5 * GARDEN.capHours);
  const coins = g.coins;
  assert.equal(g.gardenCollect(), 44);
  assert.equal(g.coins, coins + 44);
  assert.equal(g.gardenCoins, 0);
});

test('篮子满了，多出来的团子换成金币', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [], Array(GARDEN.basketCap).fill(d('cat')));
  g.startLevel(0);
  [0, 1, 2].forEach(i => putTray(g, i, 'bear'));
  g.resolveTray();
  const coins = g.coins;
  g['endWin']();
  assert.equal(g.gardenBasket.length, GARDEN.basketCap);
  assert.equal(g.coins - coins, g.winCoins + GARDEN.overflowCoins);
  assert.equal(g.personalBest.caught, 0);
  assert.equal(g.takeFlyCatch().length, 0);
  assert.match(g.resultGardenText, /换成金币/);
});

test('闪光组：解锁前从不出现；解锁后整组出现，得分翻倍', () => {
  const { g, storage } = makeGame(7);
  Array.from({ length: 20 }).forEach(() => {
    g.startLevel(0);
    assert.ok(g.items.every(it => !it.shiny));
  });
  setGarden(storage, [], [], { best: { cat: 3, rabbit: 3, bear: 3 } });
  const seen = Array.from({ length: 30 }).reduce<number>((n) => {
    g.startLevel(0);
    // 闪光的款，闪光团子数一定是 3 的倍数
    (['cat', 'rabbit', 'bear'] as DollId[]).forEach(id => {
      assert.equal(g.items.filter(it => it.typeId === id && it.shiny).length % 3, 0);
    });
    return n + g.items.filter(it => it.shiny).length;
  }, 0);
  assert.ok(seen > 0, '30 局里应出现过闪光组');
  g.startLevel(0);
  putTray(g, 0, 'cat', true); putTray(g, 1, 'cat', true); putTray(g, 2, 'cat', true);
  g.resolveTray();
  assert.equal(g.score, 100 * GARDEN.shinyScoreMult);
});

test('每日挑战不出闪光组', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [], [], { best: { cat: 3, rabbit: 3, bear: 3, strawberry: 3, shiba: 3, unicorn: 3 } });
  Array.from({ length: 10 }).forEach(() => {
    g.startDaily();
    assert.ok(g.items.every(it => !it.shiny));
  });
});

test('坏存档按空乐园处理', () => {
  const { g, storage } = makeGame();
  storage.setItem('tt_garden', '{坏了');
  assert.equal(g.gardenSlots.length, GARDEN_SLOTS);
  storage.setItem('tt_garden', JSON.stringify({ slots: [{ id: 'dragon', tier: 1 }], basket: [{ id: 'cat', tier: 0 }] }));
  assert.ok(g.gardenSlots.every(x => x === null));
  assert.equal(g.gardenBasket.length, 0);
});

test('旧 4×4 存档迁到工坊左四列，保留团子、篮子、已攒金币和图鉴', () => {
  const { g, storage, clock } = makeGame();
  const slots = Array.from({ length: 16 }, (_, i) => d(i < 8 ? 'cat' : 'bear', i % 4 + 1));
  storage.setItem('tt_garden', JSON.stringify({
    slots, basket: [d('rabbit', 3)], best: { rabbit: 3 }, pending: 12.5, last: clock.t, fresh: 2, visited: true,
  }));
  assert.equal(g.gardenNew, false);
  assert.equal(g.gardenFresh, 2);
  assert.equal(g.gardenCoins, 12);
  assert.equal(g.gardenBest('rabbit'), 3);
  assert.equal(g.gardenBoard.open.filter(Boolean).length, 16);
  assert.deepEqual(g.gardenBoard.slots.filter(Boolean).map(appearance), slots);
  assert.deepEqual(appearance(g.gardenSlots[GARDEN_COLS]), slots[4]);
  assert.equal(g.gardenSlots[4], null);
  g.goGarden();
  assert.deepEqual(g.gardenBasket.map(appearance), [d('rabbit', 3)]);
  assert.equal(g.gardenCollect(), 12);
  assert.equal(JSON.parse(storage.getItem('tt_garden')!).pending, 0.5);
});

test('工坊只能在开放格操作，靠草丛合成只解锁相邻且最靠前的一格', () => {
  const { g, storage } = makeGame();
  const open = Array.from({ length: GARDEN_SLOTS }, (_, i) => i % GARDEN_COLS < 4);
  setGarden(storage, [d('cat'), null, d('cat'), d('cat')], [], { open });
  g.goGarden();
  assert.equal(g.gardenPlace(), -1);
  assert.equal(g.gardenMove(0, 4), false);
  assert.equal(g.gardenMerge(0, 4), null);
  assert.deepEqual(g.gardenMerge(0, 3), { ...d('cat', 2), slot: 3, opened: 4 });
  assert.equal(g.gardenBoard.open[4], true);
  assert.equal(g.gardenBoard.open[5], false);
  assert.equal(g.gardenBoard.open[11], false);
  assert.equal(g.gardenBoard.open.filter(Boolean).length, 17);
});

test('一键合成的篮子结果仍能放进开放格，但不会绕过草丛', () => {
  const { g, storage } = makeGame();
  const open = Array.from({ length: GARDEN_SLOTS }, (_, i) => i % GARDEN_COLS < 4);
  const slots = open.map((allowed, i) => allowed && i !== 3 ? d('bear', 4) : null);
  setGarden(storage, slots, [d('cat'), d('cat'), d('cat')], { open });
  g.goGarden();
  assert.deepEqual(g.gardenMergeAll(), [{ ...d('cat', 2), slot: 3, opened: 4 }]);
  assert.deepEqual(appearance(g.gardenSlots[3]), d('cat', 2));
  assert.equal(g.gardenSlots[4], null);
  assert.equal(g.gardenSlots[5], null);
});

test('入住只搬走工坊里的团子，入住满员后需要摆设施扩容', () => {
  const { g, storage } = makeGame();
  setGarden(storage, Array.from({ length: 5 }, () => d('cat', 2)));
  assert.equal(g.gardenHouseDoll(0), null);
  g.goGarden();
  assert.equal(g.gardenZone('strawberry').capacity, 4);
  for (let i = 0; i < 4; i++) assert.equal(g.gardenHouseDoll(i), 'strawberry');
  assert.equal(g.gardenHouseDoll(4), null);
  assert.equal(g.gardenHouseDoll(4, 'dessert'), null);
  assert.equal(g.gardenCanMerge, false);
  g.coins = 119;
  assert.equal(g.gardenBuyFacility('strawberry', 0), false);
  assert.equal(g.gardenBuyFacility('dessert', 0), false);
  g.coins = 120;
  assert.equal(g.gardenBuyFacility('strawberry', -1), false);
  assert.equal(g.gardenBuyFacility('strawberry', 0), true);
  assert.equal(g.gardenBuyFacility('strawberry', 0), false);
  assert.equal(g.coins, 0);
  assert.equal(g.gardenZone('strawberry').capacity, 8);
  assert.equal(g.gardenHouseDoll(4, 'strawberry'), 'strawberry');
  assert.equal(g.gardenZone('strawberry').residents.length, 5);
  assert.equal(g.gardenLevel, 2);
});

test('园区与公寓使用金币解锁，公寓每层加 4 位且下一层更贵', () => {
  const { g } = makeGame();
  g.goGarden();
  g.coins = 299;
  assert.equal(g.gardenUnlockZone('dessert'), false);
  assert.equal(g.gardenBuildFloor(), false);
  g.coins = 1100;
  assert.equal(g.gardenUnlockZone('dessert'), true);
  assert.equal(g.gardenUnlockZone('dessert'), false);
  assert.equal(g.gardenBuyFacility('apartment', 0), false);
  assert.equal(g.gardenUnlockZone('apartment'), true);
  assert.equal(g.gardenZone('apartment').floors, 1);
  assert.equal(g.gardenZone('apartment').capacity, 4);
  assert.equal(g.gardenBuildFloor(), true);
  assert.equal(g.gardenZone('apartment').floors, 2);
  assert.equal(g.gardenZone('apartment').capacity, 8);
  assert.equal(g.gardenZone('apartment').floorCost, 300);
  assert.equal(g.gardenBuildFloor(), false);
  assert.equal(g.coins, 0);
});

test('订单持久化，匹配团子交付后按设施、园区、金币顺序发奖', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat', 2), d('cat', 2), d('cat', 2), d('bear', 2)], [], { best: { cat: 2 } });
  g.goGarden();
  assert.equal(g.gardenDeliverOrder(3), null);
  assert.equal(g.gardenDeliverOrder(20), null);
  assert.deepEqual(g.gardenDeliverOrder(0), { kind: 'facility', zone: 'strawberry', facility: 0 });
  assert.equal(g.gardenSlots[0], null);
  assert.equal(g.gardenZone('strawberry').capacity, 8);
  const reopened = new ClawGame({ storage });
  reopened.goGarden();
  assert.deepEqual(reopened.gardenOrder, g.gardenOrder);
  assert.deepEqual(reopened.gardenDeliverOrder(1), { kind: 'zone', zone: 'dessert' });
  assert.equal(reopened.gardenZone('dessert').open, true);
  const coins = reopened.coins;
  assert.deepEqual(reopened.gardenDeliverOrder(2), { kind: 'coins', coins: GARDEN.orderCoins });
  assert.equal(reopened.coins, coins + GARDEN.orderCoins);
});

test('重开乐园保留已摆放的有效设施并去重', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [], [], { zones: { strawberry: { open: true, facilities: [1, 0, 1, 9], floors: 0, residents: [] } } });
  g.goGarden();
  assert.deepEqual(g.gardenZone('strawberry').facilities, [1, 0]);
  assert.equal(g.gardenZone('strawberry').capacity, 12);
});

test('乐园订单过滤每日挑战独有款，并替换旧存档里困住玩家的订单', () => {
  for (const order of [undefined, { id: 'avocado', tier: 2 }]) {
    const { g, storage } = makeGame();
    setGarden(storage, [d('cat', 2), d('avocado', 2)], [], { best: { cat: 2, avocado: 3 }, ordersDone: 1, order });
    g.goGarden();
    assert.deepEqual(g.gardenOrder, { id: 'cat', tier: 2, reward: { kind: 'zone', zone: 'dessert' } });
    assert.equal(g.gardenDeliverOrder(1), null);
    assert.deepEqual(g.gardenDeliverOrder(0), { kind: 'zone', zone: 'dessert' });
    assert.equal(g.gardenOrder.id, 'cat');
  }
});

test('入住不损失在工坊时已产的金币，之后两处都产且保留 8 小时上限', () => {
  const { g, storage, clock } = makeGame();
  setGarden(storage, [d('cat', 2), d('cat')], [d('bear', 4)]);
  g.goGarden();
  clock.t += HOUR;
  assert.equal(g.gardenHouseDoll(0), 'strawberry');
  assert.equal(g.gardenCoins, 5);
  assert.equal(g.gardenRate, 5);
  clock.t += 12 * HOUR;
  assert.equal(g.gardenCoins, 40);
});
