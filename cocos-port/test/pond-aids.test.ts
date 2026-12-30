import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, CONFIG, MemoryStorage, PondItem, seededRandom,
  type GameEvent, type ItemId, type LevelRule,
} from '../assets/scripts/core/game-core.ts';

function game(rules: LevelRule[] = [], level = 0) {
  const events: GameEvent[] = [];
  const g = new ClawGame({ storage: new MemoryStorage(), random: seededRandom(401), emit: e => events.push(e) });
  g.props = { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 };
  g.forceRule = rules;
  g.forceMod = null;
  g.startLevel(level);
  return { g, events };
}

function still(id: ItemId, x = 187, y = 340) {
  const it = new PondItem(id, x, y, 20, seededRandom(11));
  it.driftAmp = 0;
  return it;
}

function hold(g: ClawGame, ...ids: ItemId[]) {
  ids.forEach((id, i) => {
    const it = still(id);
    it.state = 'tray';
    it.slotIdx = i;
    g.tray[i] = it;
  });
}

function pump(g: ClawGame, seconds: number) {
  for (let frame = 0; frame < Math.ceil(seconds * 60); frame++) g.step(1 / 60);
}

test('强力抓沿提示连线取到对子缺的第三只，避开普通障碍，手动精准次数不变', () => {
  for (const id of ['rock', 'puffer', 'bubble'] as const) {
    const { g, events } = game();
    hold(g, 'cat', 'cat');
    const target = still('cat', 218, 420);
    const obs = still(id, 212, 276);
    g.items = [obs, still('bear', 210, 332), target];
    assert.ok(g.useProp('power'));
    assert.equal(g.powerTarget(g.claw), target);
    assert.equal(g.aimHint(g.claw), target);
    assert.ok(g.tap());
    pump(g, 2);
    assert.equal(g.powerLeft, CONFIG.powerHooks - 1);
    assert.equal(g.preciseCount, 0);
    assert.equal(g.groupsDone, 1);
    assert.equal(obs.state, 'pond');
    assert.ok(events.some(e => e.type === 'hookHit' && e.item === target));
  }
});

test('强力抓只吸附范围内的目标，空钩和时钟星不扣次数，荷叶和冰封仍拦截', () => {
  const { g } = game();
  hold(g, 'cat', 'cat');
  g.items = [still('cat', 290, 310), still('puffer')];
  assert.ok(g.useProp('power'));
  assert.equal(g.powerTarget(g.claw), null);
  assert.ok(g.tap());
  pump(g, 2);
  assert.equal(g.powerLeft, 3);
  assert.equal(g.tray.filter(Boolean).length, 2);
  const star = still('star');
  g.items = [star];
  g.claw.x = 187;
  assert.ok(g.tap());
  pump(g, 2);
  assert.equal(g.powerLeft, 3);
  assert.ok(!g.items.includes(star));
  const ice = still('cat', 188, 284);
  ice.frozen = true;
  g.items = [ice, still('cat', 190, 410)];
  g.claw.x = 187;
  g.lotusLeaves = [{ x: 188, y: 270, r: 34, vx: 0, lane: -1, ring: -1, angle: 0 }];
  assert.equal(g.powerTarget(g.claw), null);
  assert.ok(g.tap());
  pump(g, 2);
  assert.equal(g.lotusLeaves.length, 0);
  assert.equal(g.powerLeft, 3);
  g.claw.x = 187;
  assert.ok(g.tap());
  pump(g, 2);
  assert.equal(ice.frozen, false);
  assert.equal(g.powerLeft, 3);
});

test('双钩共享最后一次强力抓，先出钩的锁定不被另一侧提前消耗', () => {
  const { g } = game([{ id: 'twin', lv: 1, boss: false }], 20);
  const [left, right] = g.claws;
  hold(g, 'cat', 'cat', 'bear', 'bear');
  g.items = [still('cat', left.cx + 28, 435), still('bear', right.cx + 30, 275)];
  g.powerLeft = 1;
  assert.ok(g.tap(left.cx));
  assert.equal(g.powerTarget(right), null);
  assert.ok(g.tap(right.cx));
  pump(g, 2);
  assert.equal(g.powerLeft, 0);
  assert.equal(g.kindDone.cat, 1);
  assert.equal(g.kindDone.bear, undefined);
});

test('未交付订单的目标优先被强力抓和洗牌选中，普通池塘落位后静止 5 秒', () => {
  const { g } = game([], 12);
  const id = g.level.goal.order![0].id;
  const target = still(id, 205, 456);
  target.driftAmp = 8;
  const distractor = still('bear', 186, 291);
  const other = still('shiba', 145, 318);
  g.items = [distractor, other, target, still('puffer')];
  assert.ok(g.useProp('power'));
  assert.equal(g.powerTarget(g.claw), target);
  assert.ok(g.useProp('shuffle'));
  assert.equal(g.useProp('shuffle'), false);
  pump(g, CONFIG.moveTime + 0.1);
  const { x, y } = target;
  assert.ok(y < distractor.y && y < other.y);
  pump(g, 4.5);
  assert.deepEqual([target.x, target.y], [x, y]);
  pump(g, 1.3);
  assert.notDeepEqual([target.x, target.y], [x, y]);
});

test('洗牌动画中点击不浪费钩数，落位后放钩，第二钩结束布局保护', () => {
  const { g } = game([], 6);
  hold(g, 'cat', 'cat');
  const target = still('cat', 300, 424);
  g.items = [target, still('bear', 76, 280), still('rock')];
  const hooks = g.hooksLeft;
  assert.ok(g.useProp('shuffle'));
  assert.equal(g.tap(), false);
  pump(g, 0.3);
  assert.equal(g.hooksLeft, hooks);
  pump(g, 1.7);
  assert.equal(g.hooksLeft, hooks - 1);
  assert.equal(g.groupsDone, 1);
  assert.ok(g['shuffleT'] > 0);
  assert.ok(g.tap());
  assert.equal(g['shuffleT'], 0);
});

test('洗牌后传送带和漩涡保留原轨迹并减速，重开恢复正常', () => {
  for (const id of ['belt', 'vortex'] as const) {
    const { g } = game([{ id, lv: 2, boss: false }], 20);
    hold(g, 'cat', 'cat');
    const target = still('cat', 250, 400);
    g.items = [target, still('bear', 75, 286), still('rock')];
    assert.ok(g.useProp('shuffle'));
    pump(g, 0.6);
    assert.equal(id === 'belt' ? target.lane : target.vortexRing, 0);
    const x = target.x;
    pump(g, 0.5);
    assert.ok(Math.abs(target.x - x) > 0 && Math.abs(target.x - x) < 6);
    g.startLevel(20);
    assert.equal(g['shuffleT'], 0);
  }
});

test('清障锤清除障碍和荷叶、露出目标，至少 5 秒内不会重新长出荷叶', () => {
  const { g, events } = game([{ id: 'lotus', lv: 2, boss: true }], 20);
  const target = still('cat', 120, 412);
  target.frozen = true;
  g.lotusSpawnT = 0.1;
  g.items = [target, still('rock'), still('bubble'), still('puffer')];
  hold(g, 'cat', 'cat');
  const count = g.lotusLeaves.length + 4;
  assert.ok(g.useProp('hammer'));
  assert.ok(events.some(e => e.type === 'toast' && e.text.includes(`${count} 个障碍`)));
  assert.equal(g.hasObstacles(), false);
  assert.ok(target.y < 300);
  pump(g, 5);
  assert.equal(g.lotusLeaves.length, 0);
  pump(g, 0.4);
  assert.ok(g.lotusLeaves.length > 0);
});

test('重排时不能只敲掉荷叶，仍可使用暂存救场。清完障碍也能开启强力抓', () => {
  const { g } = game([{ id: 'lotus', lv: 1, boss: false }], 20);
  g.items = [still('rock'), still('cat', 66, 430)];
  assert.ok(g.useProp('shuffle'));
  assert.equal(g.propReady('hammer'), false);
  assert.equal(g.useProp('hammer'), false);
  assert.equal(g.props.hammer, 1);
  hold(g, 'bear', 'bear', 'cat', 'rabbit', 'rabbit', 'shiba', 'sheep');
  g.crisisT = CONFIG.crisisTime;
  assert.ok(g.useProp('undo'));
  assert.equal(g.crisisT, 0);
  pump(g, 0.6);
  assert.ok(g.useProp('hammer'));
  assert.equal(g.hasObstacles(), false);
  assert.ok(g.useProp('power'));
});

test('寻宝上浮露出可交付礼盒，保持原实体和待解锁礼盒的约束', () => {
  const { g } = game([], 13);
  const chest = still('treasure', 187, 475);
  g.items = [still('bear', 187, 320), chest];
  g.level.feature = 'shell';
  g.surfaceRescueTarget();
  assert.equal(chest.y, 475);
  g.groupsDone = 2;
  g.surfaceRescueTarget();
  assert.equal(g.items[1], chest);
  assert.ok(chest.y < 300);
  assert.equal(g.rescueDone, 0);
});

test('复活帮忙露出的礼盒仍在闸门下方，不能靠强力抓越过关闭的闸门', () => {
  const { g } = game([], 13);
  const chest = still('treasure', 140, 475);
  g.level.feature = 'gate';
  g.items = [chest];
  g.surfaceRescueTarget();
  g.claw.x = chest.x;
  assert.ok(g.useProp('power'));
  assert.equal(g.gateState(chest.x), 'closed');
  assert.equal(g.powerTarget(g.claw), null);
  assert.ok(g.tap());
  pump(g, 1.8);
  assert.equal(g.rescueDone, 0);
  assert.equal(g.powerLeft, CONFIG.powerHooks);
});
