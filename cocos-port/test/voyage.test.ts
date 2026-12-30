import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAMPAIGN_COUNT, chapterName, ClawGame, CONFIG, DOLL_IDS, GATE_Y, getLevelDef,
  MemoryStorage, PondItem, rulesForLevel, seededRandom, voyageFor,
} from '../assets/scripts/core/game-core.ts';
import { mergeSaves } from '../assets/scripts/core/cloud-save.ts';

function start(level: number) {
  const game = new ClawGame({ storage: new MemoryStorage(), random: seededRandom(7) });
  game.props = { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 };
  game.startLevel(level - 1);
  return game;
}

function tick(g: ClawGame, seconds: number) {
  for (let i = 0; i < Math.ceil(seconds * 60); i++) g.step(1 / 60);
}

test('50 章主线和无限远航使用独立的确定性配置', () => {
  assert.equal(CAMPAIGN_COUNT, 500);
  assert.equal(new Set(Array.from({ length: 50 }, (_, i) => chapterName(i))).size, 50);
  assert.equal(chapterName(10), '风铃邮港');
  assert.equal(chapterName(49), '团子归家夜');
  assert.equal(chapterName(50), '远航 · 1');
  const bosses = new Set();
  for (let i = 100; i < 500; i++) {
    const lv = getLevelDef(i);
    assert.ok(voyageFor(i) && lv.feature);
    assert.deepEqual(getLevelDef(i), lv);
    assert.deepEqual(rulesForLevel(i), rulesForLevel(i));
    if (i % 10 === 9) bosses.add(lv.goal.type);
    assert.ok((lv.hookLimit || lv.time) > 0);
  }
  assert.equal(bosses.size, 4);
  for (const i of [500, 509, 950, 10000]) {
    assert.equal(voyageFor(i), undefined);
    assert.equal(getLevelDef(i).feature, undefined);
    assert.deepEqual(getLevelDef(i), getLevelDef(i));
    assert.deepEqual(rulesForLevel(i), rulesForLevel(i));
  }
});

test('邮闸边界、交替开闸、暂停、闭闸退款与开闸正常扣钩', () => {
  const g = start(104);
  assert.deepEqual([0, .99, 1, 1.99, 2, 4.99, 5].map(t => g.gateState(50, t)),
    ['closed', 'closed', 'warn', 'warn', 'open', 'open', 'closed']);
  g.items = [];
  const hooks = g.hooksLeft;
  assert.ok(g.tap());
  assert.equal(g.hooksLeft, hooks - 1);
  assert.ok(g.pause());
  tick(g, 3);
  assert.equal(g.modT, 0);
  g.resume();
  tick(g, 1);
  assert.equal(g.hooksLeft, hooks);
  assert.ok(g.claw.y + CONFIG.hookLen < GATE_Y);
  tick(g, 1.2);
  assert.ok(g.tap());
  tick(g, 1.5);
  assert.equal(g.hooksLeft, hooks - 1);
  g.startLevel(106);
  assert.equal(g.gateState(90, 0), 'warn');
  assert.equal(g.gateState(290, 0), 'open');
  assert.equal(g.gateState(290, 2.5), 'warn');
  assert.deepEqual(g.items.filter(it => it.typeId === 'treasure').map(it => it.x), [94, 281]);
  for (const level of [101, 106]) {
    g.startLevel(level - 1);
    assert.equal(g.gateState(90, .5), 'open');
  }
});

test('贝壳按组、花苞按不同款开锁，追光独立于钩子，齿轮三钩换位', () => {
  const g = start(151);
  assert.ok(g.cargoLocked);
  g.groupsDone = 1;
  assert.equal(g.cargoLocked, false);
  g.startLevel(354);
  g.groupsDone = 3;
  g.kindDone = { cat: 3 };
  assert.ok(g.cargoLocked);
  g.kindDone.rabbit = 1;
  assert.equal(g.cargoLocked, false);
  g.startLevel(250);
  const x = g.beamX;
  g.modT = 1;
  assert.notEqual(g.beamX, x);
  assert.notEqual(g.beamX, g.claw.x);
  g.startLevel(300);
  g.items = [];
  const before = g.gearX;
  for (let i = 0; i < 3; i++) {
    assert.equal(g.gearLeft, 3 - i);
    assert.ok(g.tap());
    tick(g, 2);
  }
  assert.notEqual(g.gearX, before);
  assert.equal(g.gearLeft, 3);
});

test('辅助瞄准保留正下方的团子，只在开贝或开花后吸附货物', () => {
  for (const level of [151, 351]) {
    for (const unlocked of [false, true]) {
      const g = start(level);
      const claw = g.claw;
      claw.swingT = 0;
      claw.x = claw.cx;
      claw.swingAge = CONFIG.aimGrace;
      const doll = new PondItem('cat', claw.x, 280, 16, seededRandom(1));
      const cargo = new PondItem('treasure', claw.x - 41, 440, 24, seededRandom(2));
      g.items = [doll, cargo];
      if (unlocked) {
        g.groupsDone = 1;
        g.kindDone.cat = 1;
      }
      assert.equal(g.cargoLocked, !unlocked);
      assert.ok(g.tap());
      assert.equal(claw.aimX, null, '即使货物已解锁，也不能抢走正下方的团子');
      g.items = [cargo];
      assert.equal(g['aimAssist'](claw), unlocked ? cargo.x : null);
    }
  }
});

test('最后一钩满槽时，魔法棒只有能同时结清两批订单才可救场', () => {
  const g = start(124);
  const first = g.level.goal.order!;
  const second = g.level.stages![0].goal.order!;
  const missing = first[0].id;
  for (const line of first) g.kindDone[line.id] = line.n;
  g.kindDone[missing] = first[0].n - 1;
  const ids = [missing, missing, ...DOLL_IDS.filter(id => id !== missing).slice(0, CONFIG.traySlots - 2)];
  const rng = seededRandom(2);
  g.items = ids.map((id, i) => {
    const doll = new PondItem(id, 42 + 46 * i, CONFIG.trayY, 16, rng);
    doll.state = 'tray';
    doll.slotIdx = i;
    g.tray[i] = doll;
    return doll;
  });
  g.items.push(new PondItem(missing, 160, 340, 16, rng));
  g.hooksLeft = 0;
  g['endFail']('full');
  const before = g.props.wand;
  assert.equal(g.rescueProp(), null);
  assert.equal(g.useProp('wand'), false);
  assert.equal(g.props.wand, before);
  for (const line of second) g.kindDone[line.id] = line.n;
  assert.equal(g.rescueProp(), 'wand');
  assert.ok(g.useProp('wand'));
  tick(g, 3);
  assert.equal(g.scene, 'win');
  assert.equal(g.props.wand, before - 1);
});

test('分批订单承认提前完成的第二批，首批结束不提前结算', () => {
  const g = start(201);
  const second = g.level.stages![0].goal;
  for (const line of second.order!) g.kindDone[line.id] = line.n;
  g.checkGoal();
  assert.equal(g.clearT, 0);
  for (const line of g.level.goal.order!) g.kindDone[line.id] = line.n;
  g.checkGoal();
  tick(g, .7);
  assert.equal(g.stage, 1);
  assert.equal(g.scene, 'play');
  tick(g, 2);
  assert.equal(g.scene, 'win');
});

test('邮港尾关共用时间，复活保留邮戳阶段，重玩只发一次奖励', () => {
  const g = start(110);
  for (let run = 0; run < 2; run++) {
    if (run) g.startLevel(109);
    assert.equal(g.stage, 0);
    g.rescueDone = 2;
    g.timeLeft = 7;
    g.checkGoal();
    tick(g, .7);
    assert.equal(g.level.cargo, '邮戳');
    assert.equal(g.rescueDone, 0);
    assert.ok(g.timeLeft <= 7 && g.timeLeft > 6);
    if (!run) {
      assert.equal(g.landmarkAvailable(2), false);
      tick(g, 8);
      assert.equal(g.scene, 'fail');
      assert.ok(g.revive());
      assert.equal(g.stage, 1);
    }
    g.rescueDone = 1;
    g.checkGoal();
    tick(g, 2);
    assert.equal(g.scene, 'win');
    assert.equal(!!g.winBossBonus, run === 0);
    assert.equal(g.portStamps, 10);
    assert.ok(g.landmarkAvailable(2));
  }
});

test('归家夜等待在途钩回收，分三段切换邮闸与双钩，通关发巡游票', () => {
  const g = start(500);
  g.items = [];
  assert.ok(g.tap());
  g.groupsDone = 2;
  g.checkGoal();
  assert.equal(g.tap(), false);
  tick(g, 1);
  assert.equal(g.stage, 1);
  assert.equal(g.level.cargo, '请帖');
  assert.ok(g.hasGate);
  assert.equal(g.claws.length, 1);
  g.rescueDone = 1;
  g.checkGoal();
  tick(g, 1);
  assert.equal(g.stage, 2);
  assert.equal(g.hasGate, false);
  assert.equal(g.claws.length, 2);
  assert.equal(g.level.cargo, '灯笼');
  assert.equal(g.landmarkAvailable(9), false);
  g.rescueDone = 2;
  g.checkGoal();
  tick(g, 2);
  assert.equal(g.unlock, 501);
  assert.ok(g.landmarkAvailable(9));
  g.goGarden();
  assert.equal(g.cosmetics.badges.filter(b => b === 'parade_500').length, 1);
});

test('旧存档补图纸，邮差只引用居民，云端合并保留建筑和最新派职', () => {
  const storage = new MemoryStorage();
  const residents = ['cat', 'bear', 'rabbit', 'cat'].map(id => ({ id, tier: 1 }));
  storage.setItem('tt_garden', JSON.stringify({ zones: { strawberry: { residents } }, visited: true }));
  storage.setItem('tt_unlock', '110');
  const g = new ClawGame({ storage });
  g.goGarden();
  assert.equal(g.portStamps, 9);
  assert.equal(g.buildLandmark(2), false);
  g.unlock = 501;
  assert.ok(g.buildLandmark(2));
  assert.equal(g.buildLandmark(2), false);
  const rate = g.gardenRate;
  const keys = g.gardenResidents.map(r => r.key);
  assert.equal(g.assignResident(2, 'missing'), false);
  assert.ok(g.assignResident(2, keys[0]));
  assert.deepEqual(g.landmarkPhoto(2), ['cat']);
  g.cycleDecor(2, 0);
  g.cycleDecor(2, 1);
  g.cycleDecor(2, 1);
  const old = storage.getItem('tt_garden')!;
  assert.ok(g.buildLandmark(9));
  for (const key of keys) assert.ok(g.assignResident(9, key));
  assert.deepEqual(g.landmarkStaff(9), keys.slice(1));
  assert.equal(g.gardenRate, rate);
  const merged = mergeSaves(
    { modified: 1, values: { tt_garden: old } },
    { modified: 2, values: { tt_garden: JSON.stringify({ landmarks: [9], staff: { 2: [], 9: keys.slice(1) } }) } },
  );
  storage.setItem('tt_garden', merged.values.tt_garden!);
  const restored = new ClawGame({ storage });
  assert.ok(restored.landmarkBuilt(2) && restored.landmarkBuilt(9));
  assert.deepEqual(restored.landmarkStaff(2), []);
  assert.deepEqual(restored.landmarkPhoto(2), ['cat']);
  assert.equal(restored.landmarkDecor(2, 0), 1);
  assert.equal(restored.landmarkDecor(2, 1), 2);
  assert.deepEqual(restored.landmarkStaff(9), keys.slice(1));
  assert.equal(restored.gardenResidents.length, residents.length);
});
