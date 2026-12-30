import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClawGame, CONFIG, ITEMS, MemoryStorage, PondItem, seededRandom, type ItemId } from '../assets/scripts/core/game-core.ts';

function start(level = 7) {
  const g = new ClawGame({ random: seededRandom(401), storage: new MemoryStorage() });
  g.props = { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 };
  g.startLevel(level - 1);
  g.beginPlay();
  return g;
}

function fill(g: ClawGame, ids: ItemId[]) {
  ids.forEach((id, i) => {
    const it = new PondItem(id, 40 + 46 * i, CONFIG.trayY, 16);
    it.state = 'tray';
    it.slotIdx = i;
    g.tray[i] = it;
    g.items.push(it);
  });
}

const full: ItemId[] = ['cat', 'cat', 'rabbit', 'bear', 'shiba', 'strawberry', 'strawberry'];

test('危机中的末钩：无效广告与库存救援都不会扣除，能直接通关时允许最后一棒', () => {
  const g = start();
  fill(g, full);
  g.hooksLeft = 0;
  g.crisisT = 3;
  const before = g.props;
  assert.equal(g.recommendedProp(), null);
  for (const id of ['power', 'shuffle', 'wand', 'undo', 'hammer'] as const) {
    assert.equal(g.canOfferProp(id), false);
    assert.equal(g.useProp(id), false);
  }
  assert.deepEqual(g.props, before);
  g.props = { ...before, wand: 0, undo: 0 };
  assert.equal(g.useAdProp('undo'), false);
  assert.equal(g.useAdProp('wand'), false);
  assert.equal(g.propAdsLeft, 3);
  g.groupsDone = g.level.goal.n - 1;
  assert.equal(g.recommendedProp(), 'wand');
  assert.match(g.propPreview('wand'), /直接通关/);
  assert.ok(g.useAdProp('wand'));
  assert.equal(g.propAdsLeft, 2);
  assert.equal(g.props.wand, 0);
  assert.equal(g.crisisT, 0);
  for (let i = 0; i < 150; i++) g.step(1 / 60);
  assert.equal(g.scene, 'win');
});

test('第 13 关兔兔猫：优先消除有效订单，满槽时仍要腾格', () => {
  const g = start(13);
  fill(g, ['rabbit', 'rabbit', 'cat']);
  assert.equal(g.needsOrder('rabbit'), false);
  assert.equal(g.needsOrder('cat'), true);
  assert.match(g.propPreview('wand'), /订单进度/);
  assert.ok(g.useProp('wand'));
  assert.equal(g.goalProgress().cur, 1);
  assert.equal(g.kindDone.cat, 1);
  assert.equal(g.tray.filter(it => it?.typeId === 'rabbit').length, 2);
  const h = start(13);
  fill(h, ['rabbit', 'rabbit', 'cat', 'bear', 'shiba', 'unicorn', 'bear']);
  h['endFail']('full');
  const before = h.props;
  assert.match(h.revivePreview(), /消一组/);
  assert.ok(h.revive());
  assert.equal(h.goalProgress().cur, 1);
  assert.equal(h.tray.filter(Boolean).length, 6);
  assert.deepEqual(h.props, before);
  assert.equal(h.revive(), false);
});

test('限钩满槽复活至少有 5 钩，无可用组合也会保留对子和暂存区', () => {
  const g = start();
  g.items = [];
  fill(g, full);
  const saved = new PondItem('cat', 50, 480, 16);
  saved.state = 'stash';
  g.items.push(saved);
  g.stash[0] = saved;
  g.hooksLeft = 1;
  g['endFail']('full');
  assert.match(g.revivePreview(), /腾出 3 格/);
  assert.ok(g.revive());
  assert.equal(g.hooksLeft, 5);
  assert.deepEqual(g.tray.filter(Boolean).map(it => it?.typeId), ['cat', 'cat', 'strawberry', 'strawberry']);
  assert.equal(g.stash[0], saved);
  assert.equal(g.items.filter(it => it.state === 'moving').length, 3);
});

test('连击复活：恢复最高连击并给足观察时间，再次出钩前可自行结束保护', () => {
  const g = start(17);
  g.maxCombo = 2;
  g.combo = g.comboT = g.timeLeft = 0;
  g['endFail']('time');
  assert.match(g.revivePreview(), /续 2 连/);
  assert.ok(g.revive());
  assert.equal(g.combo, 2);
  for (let i = 0; i < 179; i++) g.step(1 / 60);
  assert.equal(g.timeLeft, 15);
  assert.equal(g.comboT, CONFIG.comboWindow);
  for (let i = 0; i < 6; i++) g.step(1 / 60);
  assert.equal(g.reviveReadyT, 0);
  assert.ok(g.timeLeft < 15 && g.comboT < CONFIG.comboWindow);
  assert.ok(g.useProp('wand'));
  assert.equal(g.combo, 3);
  assert.ok(g.clearT > 0);
});

test('智能暂存：两对保留，凑齐后从暂存区自动回收，满槽也能结算', () => {
  const g = start();
  g.items = [];
  fill(g, full);
  g.crisisT = 3;
  assert.ok(g.useProp('undo'));
  assert.deepEqual(g.stash.map(it => it?.typeId), ['rabbit', 'bear', 'shiba']);
  assert.deepEqual(g.tray.slice(0, 4).map(it => it?.typeId), ['cat', 'cat', 'strawberry', 'strawberry']);
  for (const id of ['unicorn', 'rabbit', 'rabbit'] as const) {
    const it = new PondItem(id, 160, 300, 20);
    it.slotIdx = g.tray.indexOf(null);
    g.items.push(it);
    g.trayArrive(it);
  }
  assert.equal(g.stash[0], null);
  assert.equal(g.groupsDone, 1);
  assert.equal(g.crisisT, 0);
  assert.equal(g.items.filter(it => it.typeId === 'rabbit').length, 0);
});

test('分数关末钩魔法棒按连击和闪光收益预判，不能把历史最高连击当作当前连击', () => {
  const g = start(4);
  g.items = [];
  fill(g, full);
  const cat = new PondItem('cat', 120, 300, 20);
  cat.shiny = true;
  g.items.push(cat);
  g.timeLeft = 0;
  g.combo = 1;
  g.comboT = 2;
  g.score = g.level.goal.n - (ITEMS.cat.score ?? 0) * 4;
  g['endFail']('full');
  assert.equal(g.rescueProp(), 'wand');
  assert.ok(g.useProp('wand'));
  assert.ok(g.clearT > 0);
  const h = start(17);
  fill(h, full);
  h.maxCombo = 2;
  h.timeLeft = 0;
  h['endFail']('full');
  assert.equal(h.rescueProp(), null);
  assert.ok(h.revive());
  assert.equal(h.combo, 3);
  assert.ok(h.clearT > 0);
});

test('局内广告每局三次，背包优先，商店、复活独立且重开重置', () => {
  const g = start(10);
  assert.equal(g.useAdProp('wand'), false);
  assert.equal(g.adReward('wand'), null);
  assert.ok(g.useProp('wand'));
  assert.equal(g.propAdsLeft, 3);
  for (let i = 0; i < 3; i++) assert.ok(g.useAdProp('wand'));
  assert.equal(g.groupsDone, 4);
  assert.equal(g.propAdsLeft, 0);
  assert.equal(g.canOfferProp('wand'), false);
  assert.equal(g.useAdProp('wand'), false);
  assert.ok(g.useProp('power'));
  g['endFail']('time');
  assert.ok(g.revive());
  assert.equal(g.propAdsLeft, 0);
  g.startLevel(9);
  assert.equal(g.propAdsLeft, 3);
  assert.equal(g.reviveReadyT, 0);
});
