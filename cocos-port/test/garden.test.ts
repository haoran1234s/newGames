/**
 * 团子乐园单元测试：入住、合成、离线产出、闪光组
 * 运行：node --test "test/*.test.ts"
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, GARDEN, GARDEN_SLOTS,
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
  storage.setItem('tt_garden', JSON.stringify({ slots: full, basket, pending: 0, last: 0, best: {}, fresh: 0, visited: true, ...extra }));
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
  assert.deepEqual(g.gardenBasket, [d('bear', 2)]);
});

test('拖拽合成：同款同级凑够 3 只（含篮子里的）合成高一级，落在目标格', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat'), d('cat')], [d('cat')]);
  g.goGarden();
  const step = g.gardenMerge(0, 1);
  assert.deepEqual(step, { id: 'cat', tier: 2, slot: 1 });
  assert.equal(g.gardenSlots[0], null);
  assert.deepEqual(g.gardenSlots[1], d('cat', 2));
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
  assert.deepEqual(g.gardenSlots.filter(Boolean), [d('rabbit', 3)]);
  assert.equal(g.shinyUnlocked('rabbit'), true);
});

test('一键合成后结果放回草地，草地满时留在篮子里', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [], [d('cat'), d('cat'), d('cat')]);
  g.goGarden();
  // 见面礼不再送（visited = true）
  g.gardenMergeAll();
  assert.deepEqual(g.gardenSlots[0], d('cat', 2));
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
  assert.deepEqual(g.gardenSlots[1], d('bear'));
  setGarden(storage, Array(GARDEN_SLOTS).fill(d('cat')), [d('bear')]);
  assert.equal(g.gardenPlace(), -1);
  assert.equal(g.gardenBasket.length, 1);
});

test('换位置：目标格有团子就互换', () => {
  const { g, storage } = makeGame();
  setGarden(storage, [d('cat'), d('bear')]);
  g.goGarden();
  assert.ok(g.gardenMove(0, 1));
  assert.deepEqual(g.gardenSlots.slice(0, 2), [d('bear'), d('cat')]);
  assert.ok(g.gardenMove(0, 5));
  assert.deepEqual(g.gardenSlots[5], d('bear'));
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
