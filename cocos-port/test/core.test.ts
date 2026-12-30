/**
 * 玩法核心单元测试（迁移自 claw-machine-demo/test/smoke.js，并补充确定性测试）
 * 运行：node --test test/   （Node 24 直接执行 TypeScript）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, CONFIG, LEVELS, DOLL_IDS, ITEMS, MODS, MOD_IDS,
  PROPS, PROP_IDS, SIGN_REWARDS, BOOSTS, ECONOMY, STICKERS_PER_PAGE, STICKER_STARS, stashX,
  CHAPTER_LEVELS, CHAPTER_ROSTERS, INITIAL_LEVEL_COUNT, SHAKE_MAX, rosterOf, newDollsOf, minColorDiff, COLOR_DIFF_MIN,
  type GameEvent, type ItemId, type ModId,
} from '../assets/scripts/core/game-core.ts';

const FRAME = 1 / 60;

/** 创建带事件记录的游戏实例 */
function makeGame(seed = 1) {
  const events: GameEvent[] = [];
  const storage = new MemoryStorage();
  const g = new ClawGame({ random: seededRandom(seed), storage, emit: e => events.push(e) });
  g.props = { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 };   // 新存档背包为空，用例自带一套道具
  return { g, events, storage };
}

/** 按帧推进 sec 秒 */
const pump = (g: ClawGame, sec: number) => Array.from({ length: Math.ceil(sec / FRAME) }).forEach(() => g.step(FRAME));

/** 模拟真人游玩：等钩子回到原位 → 随机等待 → 点击，直到关卡结束或达到钩数上限 */
function autoplay(g: ClawGame, rng: () => number, maxDrops: number) {
  let drops = 0;
  let staleSlip = 0;
  while (g.scene === 'play' && drops < maxDrops) {
    let guard = 0;
    while (g.scene === 'play' && g.claw.state !== 'SWING' && guard++ < 800) pump(g, 0.05);
    if (g.claw.state === 'SWING' && g.claw.slipAtY !== null) staleSlip++;
    if (g.scene !== 'play') break;
    pump(g, 0.15 + rng() * 1.25);
    if (g.scene !== 'play') break;
    g.tap();
    drops++;
    pump(g, 0.3);
  }
  pump(g, 0.5);
  return { drops, staleSlip };
}

/** 直接在槽位放一只团子（不触发结算） */
function putTray(g: ClawGame, i: number, id: ItemId) {
  const it = new PondItem(id, 0, 0, 20);
  it.state = 'tray';
  g.tray[i] = it;
  return it;
}

test('首次开局有三只浅水小猫且正中能直接抓，通关后恢复自由漫游', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { g } = makeGame(seed);
    g.startLevel(0);
    assert.equal(g.items.filter(it => it.typeId === 'cat' && it.pauseT > 4 && it.y < 300).length, 3);
    assert.ok(g.tap());
    for (let i = 0; i < 45 && g.claw.state === 'DROP'; i++) g.step(FRAME);
    assert.equal(g.claw.grabbed?.typeId, 'cat');
    g.unlock = 2;
    g.startLevel(0);
    assert.ok(g.items.every(it => it.pauseT < 4));
  }
});

test('第七关第一次失败后重试增加一只彩虹，保留 20 钩', () => {
  const { g } = makeGame();
  g.startLevel(6);
  const count = g.level.wilds;
  g['endFail']('full');
  g.startLevel(6);
  assert.equal(g.level.wilds, count + 1);
  assert.equal(g.hooksMax, 20);
});

test('第 1 关初始化：19 个物品、45 秒、进入游戏场景', () => {
  const { g } = makeGame();
  g.startLevel(0);
  assert.equal(g.scene, 'play');
  assert.equal(g.items.length, 19);
  assert.equal(g.timeLeft, 45);
  assert.ok(g.items.every(it => it.x >= CONFIG.pond.x0 && it.x <= CONFIG.pond.x1), '物品都在池塘内');
});

test('随机游玩：链路完整，能自然消除，且不残留滑落标记', () => {
  const { g, events } = makeGame(7);
  g.startLevel(0);
  const { drops, staleSlip } = autoplay(g, seededRandom(99), 80);
  const hits = events.filter(e => e.type === 'hookHit').length;
  const arrivals = events.filter(e => e.type === 'slotKick').length;
  assert.ok(g.scene === 'win' || g.scene === 'fail', `结束于 ${g.scene}`);
  assert.ok(drops > 0);
  assert.ok(hits >= 5, `命中 ${hits}`);
  assert.ok(arrivals >= 3, `入槽 ${arrivals}`);
  assert.ok(g.groupsDone >= 1, `消除 ${g.groupsDone} 组`);
  assert.equal(staleSlip, 0);
});

test('同一随机种子结果完全一致（可复现）', () => {
  const run = () => {
    const { g } = makeGame(2024);
    g.startLevel(3);
    autoplay(g, seededRandom(5), 40);
    return { scene: g.scene, score: g.score, groups: g.groupsDone, time: g.timeLeft.toFixed(4) };
  };
  assert.deepEqual(run(), run());
});

test('满槽复活：免费消一组，保留剩余团子并续 10 秒，每局只能一次', () => {
  const { g } = makeGame();
  g.startLevel(0);
  ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'bear', 'shiba'].forEach((id, i) => putTray(g, i, id as ItemId));
  const inventory = g.props;
  g['endFail']('full');
  assert.equal(g.scene, 'fail');
  const before = g.timeLeft;
  assert.equal(g.revive(), true);
  assert.equal(g.scene, 'play');
  assert.equal(g.tray.filter(Boolean).length, 5);
  assert.equal(g.groupsDone, 1);
  assert.deepEqual(g.props, inventory);
  assert.equal(g.timeLeft, before + 10);
  g['endFail']('time');
  assert.equal(g.revive(), false, '第二次复活被拒绝');
});

test('三消结算：同款凑三、万能补对', () => {
  const { g, events } = makeGame();
  g.startLevel(0);
  g.checkGoal = () => {};   // 隔离关卡目标判定
  putTray(g, 0, 'cat'); putTray(g, 1, 'cat');
  const c3 = new PondItem('cat', 0, 0, 20); c3.slotIdx = 2;
  g.trayArrive(c3);
  assert.equal(g.groupsDone, 1);
  assert.ok(g.tray.every(s => s === null));
  assert.equal(g.score, 100);
  assert.ok(events.some(e => e.type === 'merge' && e.pts.length === 3), '发出吸拢动画事件');

  g.comboT = 0;   // 连击时间窗已过，不叠加倍率
  putTray(g, 0, 'rabbit'); putTray(g, 1, 'rabbit'); putTray(g, 2, 'wild');
  assert.equal(g.resolveTray(), 1, '兔子×2 + 万能');
  assert.equal(g.score, 200);
});

test('槽满且无法消除 → 先进入危机时刻，超时才失败', () => {
  const { g } = makeGame();
  g.startLevel(0);
  ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'bear'].forEach((id, i) => putTray(g, i, id as ItemId));
  const last = new PondItem('strawberry', 0, 0, 20); last.slotIdx = 6;
  g.trayArrive(last);
  assert.equal(g.scene, 'play');
  assert.ok(g.crisisT > 0, '进入危机时刻');
  const t0 = g.timeLeft;
  g.tap();
  assert.equal(g.claw.state, 'SWING', '危机时刻不能放钩');
  assert.equal(g.useProp('shuffle'), false, '危机时刻只能用魔法棒');
  pump(g, 1);
  assert.equal(g.timeLeft, t0, '危机时刻倒计时冻结');
  pump(g, CONFIG.crisisTime);
  assert.equal(g.scene, 'fail');
  assert.equal(g.failReason, 'full');
});

test('危机时刻用魔法棒腾出格子 → 解除危机继续游戏', () => {
  const { g } = makeGame();
  g.startLevel(0);
  g.checkGoal = () => {};
  ['cat', 'cat', 'rabbit', 'rabbit', 'bear', 'bear'].forEach((id, i) => putTray(g, i, id as ItemId));
  const last = new PondItem('strawberry', 0, 0, 20); last.slotIdx = 6;
  g.trayArrive(last);
  assert.ok(g.crisisT > 0);
  assert.equal(g.useProp('wand'), true);
  assert.equal(g.crisisT, 0);
  assert.equal(g.scene, 'play');
  assert.ok(g.tray.filter(s => s === null).length >= 2, '至少腾出 2 格');
  pump(g, CONFIG.crisisTime + 0.5);
  assert.equal(g.scene, 'play', '解除后不会再因危机超时判负');
});

test('河豚爆炸：移除自身、推开邻近物品、触发顿帧', () => {
  const { g } = makeGame();
  g.startLevel(0);
  const pf = new PondItem('puffer', 150, 300, 20);
  const near = new PondItem('cat', 160, 310, 20);
  g.items = [pf, near];
  g['explodeAt'](pf);
  assert.ok(!g.items.includes(pf));
  assert.ok(near.ax !== 160 || near.ay !== 310);
  assert.equal(g.hitStop, 0.1);
  assert.equal(g.shake, 14);
});

test('道具栏魔法棒可用性不必每帧选优排序，结果与完整计划一致', t => {
  const { g } = makeGame(27);
  const plan = t.mock.method(g, 'wandPlan');
  for (const level of [0, 14, 58, 98]) {
    g.startLevel(level);
    while (g.items.length) {
      const expected = !!g['wandPlan'](false);
      plan.mock.resetCalls();
      assert.equal(g.canWand(), expected);
      assert.equal(plan.mock.callCount(), 0);
      g.items.pop();
    }
  }
  const twin = new PondItem('cat', 180, 320, 20);
  twin.twinPair = true;
  g.items = [twin];
  g.tray[0] = new PondItem('cat', 120, 320, 20);
  assert.equal(g.canWand(), true);
  twin.morphId = 'rabbit';
  assert.equal(g.canWand(), false);
});

test('团子软分离：重叠的两只慢慢挪开，不会被弹飞', () => {
  const { g } = makeGame();
  g.startLevel(0);
  const a = new PondItem('cat', 180, 320, 20);
  const b = new PondItem('cat', 182, 320, 20);
  g.items = [a, b];
  g['separateRoamers'](FRAME);
  const d1 = Math.hypot(b.ax - a.ax, b.ay - a.ay);
  assert.ok(d1 > 2 && d1 < 6, `单帧只推开一点（实际间距 ${d1.toFixed(2)}）`);
  assert.equal(a.mvx, 0, '软分离不改速度');
  for (let i = 0; i < 120; i++) g['separateRoamers'](FRAME);
  const d2 = Math.hypot(b.ax - a.ax, b.ay - a.ay);
  assert.ok(Math.abs(d2 - 40 * CONFIG.separateGap) < 0.5, `最终停在允许间距（实际 ${d2.toFixed(2)}）`);
});

test('团子撞墙：发出 wallBump 事件，法线指向池内', () => {
  const { g, events } = makeGame();
  g.startLevel(0);
  const P = CONFIG.pond;
  const a = new PondItem('cat', P.x0 + 30, (P.y0 + P.y1) / 2, 20);
  Object.assign(a, { mvx: -60, mvy: 0, pauseT: 0, hasWaypoint: true, wpX: P.x0 - 100, wpY: a.ay });
  g.items = [a];
  events.length = 0;
  for (let i = 0; i < 30; i++) g['updateItems'](FRAME);
  const bump = events.find(e => e.type === 'wallBump');
  assert.ok(bump && bump.type === 'wallBump' && bump.nx === 1 && bump.ny === 0 && bump.spd >= CONFIG.wallBumpMinSpd);
});

test('石头 +10 分并中断连击，时钟星 +5 秒，均不残留', () => {
  const { g } = makeGame();
  g.startLevel(0);
  const rock = new PondItem('rock', 0, 0, 22);
  const star = new PondItem('star', 0, 0, 14);
  g.items = [rock, star];
  g.combo = 3;
  const t0 = g.timeLeft;
  g['deliverItem'](rock);
  g['deliverItem'](star);
  assert.equal(g.score, 10);
  assert.equal(g.combo, 0);
  assert.equal(g.timeLeft, t0 + 5);
  assert.equal(g.items.length, 0);
});

test('过关星级：保存最高星级，解锁下一关并持久化', () => {
  const { g, storage } = makeGame();
  g.startLevel(0);
  g.timeLeft = 40;
  g['endWin']();
  assert.equal(g.scene, 'win');
  assert.equal(g.winStars, 3);
  assert.equal(g.winScore, 400);
  assert.equal(g.unlock, 2);
  assert.equal(g.stars[0], 3);
  assert.equal(storage.getItem('tt_unlock'), '2', '写入存储');

  g.startLevel(0);
  g.timeLeft = 1;
  g.maxCombo = 5;
  g['endWin']();
  assert.equal(g.winStars, 1, '连击不再额外加星');
  assert.equal(g.stars[0], 3, '重玩不会降低已记录的最高星级');
});

test('过关星级：只看本局开局限时的剩余占比，门槛含等号', () => {
  const examples = [
    [3, CONFIG.starTimeRatio3Early],
    [4, CONFIG.starTimeRatio3],
    [10, CONFIG.starTimeRatio3Boss],
    [61, CONFIG.starTimeRatio3Twin],
    [70, CONFIG.starTimeRatio3TwinBoss],
  ];
  for (const [level, threeStarRatio] of examples) {
    for (const [ratio, expected] of [
      [0, 1],
      [CONFIG.starTimeRatio2 - 0.001, 1],
      [CONFIG.starTimeRatio2, 2],
      [threeStarRatio - 0.001, 2],
      [threeStarRatio, 3],
    ]) {
      const { g } = makeGame();
      g.startLevel(level - 1, { time: true });
      g.timeLeft = g.level.time * ratio;
      g['endWin']();
      assert.equal(g.winStars, expected, `第 ${level} 关剩余 ${ratio * 100}%`);
    }
  }
});

test('滑落标记残留（确定性复现）：回到原位后必须清除', () => {
  const { g } = makeGame();
  g.startLevel(0);
  const cat = new PondItem('cat', 187, 200, 18);
  cat.driftAmp = 0;
  g.items = [cat];
  // 随机数固定为 0：必判滑落，滑落高度 = 闭合高度 - 60，高于待机位置
  g['rng'] = () => 0;
  Object.assign(g.claw, { swingT: 0, x: 187, state: 'DROP' });
  let guard = 0;
  while (g.claw.state !== 'SWING' && guard++ < 400) pump(g, 0.02);
  assert.equal(g.claw.state, 'SWING');
  assert.equal(g.claw.slipAtY, null);
  pump(g, 0.6);   // 等飞入槽位的动画结束
  assert.equal(g.tray[0], cat, '团子正常入槽（没有滑落）');
});

test('滑落机制已关闭：无强力抓且 rng=0 时全部团子（含火龙果）均不滑落', () => {
  for (const id of DOLL_IDS) {
    const { g, events } = makeGame();
    g.startLevel(0);
    g.powerLeft = 0;
    const doll = new PondItem(id, 187, 360, 22);
    doll.driftAmp = 0;
    g.items = [doll];
    g['rng'] = () => 0;
    Object.assign(g.claw, { swingT: 0, x: 187, state: 'DROP' });
    let guard = 0;
    while (g.claw.state !== 'SWING' && guard++ < 400) pump(g, 0.02);
    assert.equal(g.claw.slipAtY, null, `${id} 不应产生滑落点`);
    pump(g, 0.6);
    assert.equal(g.slipBanner, 0, `${id} 不应触发滑落横幅`);
    assert.equal(events.some(e => e.type === 'sfx' && e.name === 'slip'), false, `${id} 不应播放滑落音效`);
    assert.equal(g.tray[0], doll, `${id} 应正常入槽`);
  }
});

test('100 关全量校验（富余 >= 2 组）与第 9/20/100 关试跑', () => {
  assert.equal(LEVELS.length, INITIAL_LEVEL_COUNT);
  LEVELS.forEach((lv, i) => {
    const { g } = makeGame(i + 100);
    g.startLevel(i);
    // 订单干扰关在订单外多 1 组；丝带双胞胎 2 合 1、变脸团子额外追加
    const expected = Object.values(g.level.dolls).reduce((a, b) => a + (b ?? 0), 0)
      + lv.rocks + lv.puffers + lv.stars + lv.wilds + (lv.bubbles ?? 0) + fireflies(g)
      + (lv.goal.type === 'rescue' ? lv.goal.n : 0)
      - g.items.filter(it => it.twinPair).length
      + g.items.filter(it => it.morphId !== null).length;
    assert.equal(g.items.length, expected, `第 ${i + 1} 关物品数`);
  });
  const { g } = makeGame(8);
  g.startLevel(7);
  autoplay(g, seededRandom(3), 100);
  assert.ok(g.scene === 'win' || g.scene === 'fail');
});

test('新存档：初始金币 200 且背包为空', () => {
  const g = new ClawGame({ storage: new MemoryStorage() });
  assert.equal(g.coins, 200);
  assert.deepEqual(g.props, { power: 0, shuffle: 0, undo: 0, wand: 0, hammer: 0 });
});

class WeChatEmptyStorage extends MemoryStorage {
  override getItem(key: string): string { return super.getItem(key) ?? ''; }
}

test('微信新存档：第 1 关发放初始金币，重进不补发', () => {
  const storage = new WeChatEmptyStorage();
  const g = new ClawGame({ storage });
  assert.equal(g.unlock, 1);
  assert.deepEqual(g.stars, {});
  g.startLevel(0);
  assert.equal(g.coins, 200);
  assert.deepEqual(g.props, ECONOMY.startProps);
  assert.equal(storage.getItem('tt_init2'), '1');

  g.coins = 0;
  g.props = { ...g.props, power: 0 };
  const reopened = new ClawGame({ storage });
  assert.equal(reopened.coins, 0);
  assert.equal(reopened.props.power, 0);
});

test('微信旧存档迁移：保留已存的零金币', () => {
  const storage = new WeChatEmptyStorage();
  storage.setItem('tt_coins', '0');
  const g = new ClawGame({ storage });
  assert.equal(g.coins, 0);
  assert.deepEqual(g.props, ECONOMY.startProps);
});

test('读到损坏的星级存档时显示零颗星', () => {
  const storage = new WeChatEmptyStorage();
  const g = new ClawGame({ storage });
  for (const bad of ['null', '[3]', '{']) {
    storage.setItem('tt_stars', bad);
    assert.deepEqual(g.stars, {});
    assert.equal(g.chapterStars(0), 0);
  }
});

test('微信新存档：槽快满时按实际可用性推荐暂存，避免固定提示遮住推荐', () => {
  const storage = new WeChatEmptyStorage();
  const events: GameEvent[] = [];
  const g = new ClawGame({ storage, emit: e => events.push(e) });
  g.props = { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 };
  g.startLevel(0);
  (['cat', 'rabbit', 'bear', 'shiba'] as const).forEach((id, i) => putTray(g, i, id));
  for (const [slot, id] of [[4, 'strawberry'], [5, 'unicorn']] as const) {
    const item = new PondItem(id, 0, 0, 20);
    item.slotIdx = slot;
    g.trayArrive(item);
  }
  assert.equal(g.recommendedProp(), 'undo');
  assert.equal(events.filter(e => e.type === 'toast' && e.text === '槽快满了，试试魔法棒').length, 0);
  g.props = { ...g.props, undo: 0 };
  g.propAdsLeft = 0;
  assert.equal(g.recommendedProp(), 'wand');
});

test('强力抓：消耗次数、正常入槽且判定范围扩大', () => {
  const { g } = makeGame();
  g.startLevel(0);
  const unicorn = new PondItem('unicorn', 187, 360, 22);
  unicorn.driftAmp = 0;
  g.items = [unicorn];
  g['rng'] = () => 0;
  assert.equal(g.useProp('power'), true);
  assert.equal(g.powerLeft, 3);
  Object.assign(g.claw, { swingT: 0, x: 187, state: 'DROP' });
  let guard = 0;
  while (g.claw.state !== 'SWING' && guard++ < 400) pump(g, 0.02);
  assert.equal(g.claw.state, 'SWING');
  assert.equal(g.powerLeft, 2);
  pump(g, 0.6);
  assert.equal(g.tray[0], unicorn, '火龙果未滑落，成功入槽');

  // 判定范围扩大断言
  const g1 = makeGame(2);
  g1.g.startLevel(0);
  const cat1 = new PondItem('cat', 187 + 18 + 7 + 8, 300, 18);
  cat1.driftAmp = 0;
  g1.g.items = [cat1];
  Object.assign(g1.g.claw, { swingT: 0, x: 187, state: 'DROP' });
  let guard1 = 0;
  while (g1.g.claw.state !== 'SWING' && guard1++ < 400) pump(g1.g, 0.02);
  assert.equal(g1.events.some(e => e.type === 'hookHit'), false, '无强力抓时够不到边缘团子');

  const g2 = makeGame(2);
  g2.g.startLevel(0);
  const cat2 = new PondItem('cat', 187 + 18 + 7 + 8, 300, 18);
  cat2.driftAmp = 0;
  g2.g.items = [cat2];
  assert.equal(g2.g.useProp('power'), true);
  Object.assign(g2.g.claw, { swingT: 0, x: 187, state: 'DROP' });
  let guard2 = 0;
  while (g2.g.claw.state !== 'SWING' && guard2++ < 400) pump(g2.g, 0.02);
  assert.equal(g2.events.some(e => e.type === 'hookHit'), true, '开启强力抓后顺利抓中边缘团子');
});

/** 把钩尖放到 (x, tipY) 并做一次命中判定，返回会被抓到的物品 */
function collideAt(g: ClawGame, x: number, tipY: number) {
  Object.assign(g.claw, { x, y: tipY - CONFIG.hookLen });
  return (g as unknown as { hookCollide(c: unknown): PondItem | null }).hookCollide(g.claw);
}

/** 本局萤火虫只数（夜晚规则额外放进池里的） */
const fireflies = (g: ClawGame) => g.items.filter(it => it.typeId === 'firefly').length;

/** 新建一只定身物品 */
function still(id: ItemId, x: number, y: number, r: number) {
  const it = new PondItem(id, x, y, r);
  it.driftAmp = 0;
  return it;
}

test('命中判定：同时碰到多只时取离钩尖最近的，而不是数组里排在前面的', () => {
  const { g } = makeGame();
  g.startLevel(0);
  // 钩尖同时落在石头和团子的判定圈里，石头排在数组前面但离钩尖更远
  const rock = still('rock', 207, 360, 22);
  const cat = still('cat', 190, 360, 18);
  g.items = [rock, cat];
  assert.equal(collideAt(g, 187, 360), cat, '抓到离钩尖最近的团子');
});

test('同款磁吸：默认关闭；开启后槽里已成对时，池中同款判定半径变大且优先于更近的其它物品', () => {
  // 默认关闭（magnetReach = 0）：槽里成对也够不到边缘同款
  assert.equal(CONFIG.magnetReach, 0);
  const off = makeGame();
  off.g.startLevel(0);
  putTray(off.g, 0, 'cat'); putTray(off.g, 1, 'cat');
  off.g.items = [still('cat', 187 + 30, 300, 18)];
  assert.equal(collideAt(off.g, 187, 300), null, '磁吸关闭时没有额外判定半径');

  // 以下临时开启磁吸，验证逻辑本身
  const cfg = CONFIG as { magnetReach: number };
  cfg.magnetReach = 9;
  try {
  // 边缘团子：距钩尖 18+7+5，无磁吸够不到
  const a = makeGame();
  a.g.startLevel(0);
  putTray(a.g, 0, 'cat');
  a.g.items = [still('cat', 187 + 30, 300, 18)];
  assert.equal(collideAt(a.g, 187, 300), null, '槽里只有 1 只同款时没有磁吸');

  const b = makeGame();
  b.g.startLevel(0);
  putTray(b.g, 0, 'cat'); putTray(b.g, 1, 'cat');
  const cat = still('cat', 187 + 30, 300, 18);
  b.g.items = [cat];
  assert.equal(collideAt(b.g, 187, 300), cat, '槽里成对后够得到边缘同款');

  // 同时碰到：更近的石头和稍远的同款 → 优先同款
  const c = makeGame();
  c.g.startLevel(0);
  putTray(c.g, 0, 'cat'); putTray(c.g, 1, 'cat');
  const rock = still('rock', 192, 360, 22);
  const cat2 = still('cat', 172, 360, 18);
  c.g.items = [rock, cat2];
  assert.equal(collideAt(c.g, 187, 360), cat2, '同款优先于更近的石头');
  } finally {
    cfg.magnetReach = 0;
  }
});

test('洗牌：槽内同款团子浮到最上层，障碍物沉到底部', () => {
  const { g } = makeGame(6);
  g.startLevel(3);   // 第 4 关：含草莓团子与石头
  putTray(g, 0, 'strawberry');
  assert.equal(g.useProp('shuffle'), true);
  pump(g, 0.6);
  const P = CONFIG.pond;
  assert.ok(g.items.every(it => it.state === 'pond'), '洗牌后全部回到 pond 状态');
  assert.ok(
    g.items.filter(it => it.typeId === 'strawberry').every(it => it.ay <= P.y0 + 100 + 1),
    '草莓团子全部浮到上层',
  );
  assert.ok(
    g.items.filter(it => it.typeId === 'rock').every(it => it.ay >= P.y1 - 44 - 1),
    '石头全部沉到池底',
  );
});

test('魔法棒：优先补齐槽内最多款，空槽时消除池中最多款', () => {
  const { g } = makeGame(9);
  g.startLevel(0);
  g.checkGoal = () => {};
  putTray(g, 0, 'cat');
  putTray(g, 1, 'cat');
  const c0 = g.items.filter(it => it.state === 'pond' && it.typeId === 'cat').length;
  assert.equal(g.useProp('wand'), true);
  assert.equal(g.groupsDone, 1);
  assert.equal(g.tray[0], null);
  assert.equal(g.tray[1], null);
  assert.equal(g.items.filter(it => it.state === 'pond' && it.typeId === 'cat').length, c0 - 1);
  assert.equal(g.props.wand, 0);

  g.props = { ...g.props, wand: 1 };
  assert.equal(g.useProp('wand'), true);
  assert.equal(g.groupsDone, 2);
});

test('清障锤：一键清除所有石头和河豚，无障碍时不可用', () => {
  const { g } = makeGame(11);
  g.startLevel(1);
  assert.equal(g.useProp('hammer'), true);
  assert.equal(g.items.some(it => it.typeId === 'rock' || it.typeId === 'puffer'), false);
  assert.equal(g.useProp('hammer'), false);
});

test('道具可用性 propReady：与 useProp 的生效条件一致，危机时刻只有魔法棒可用', () => {
  const { g } = makeGame(60);
  g.startLevel(3);   // 第 4 关有石头和炸弹
  assert.deepEqual(['power', 'shuffle', 'wand', 'hammer'].map(id => g.propReady(id as 'power')), [true, true, true, true]);
  g.useProp('power');
  assert.equal(g.propReady('power'), false, '强力抓生效中不能再用');
  g.useProp('hammer');
  assert.equal(g.propReady('hammer'), false, '障碍清空后清障锤不可用');
  g.crisisT = CONFIG.crisisTime;
  assert.equal(g.propReady('shuffle'), false, '危机时刻洗牌不可用');
  assert.equal(g.propReady('wand'), true, '危机时刻魔法棒可用');
  g.crisisT = 0;
  g.items = g.items.filter(it => it.type.kind !== 'doll' && it.type.kind !== 'wild');
  assert.equal(g.propReady('wand'), false, '池里没有团子时魔法棒不可用');
  assert.equal(g.propReady('shuffle'), false);
});

test('满槽失败可用魔法棒救场，超时失败不可用魔法棒', () => {
  const { g } = makeGame();
  g.startLevel(3);
  ['cat', 'cat', 'rabbit', 'bear', 'strawberry', 'shiba', 'rabbit'].forEach((id, i) => putTray(g, i, id as ItemId));
  g['endFail']('full');
  assert.equal(g.scene, 'fail');
  assert.equal(g.useProp('wand'), true);
  assert.equal(g.scene, 'play');
  assert.ok(g.tray.filter(s => s === null).length >= 2, '救场后至少腾出 2 个空槽');

  g['endFail']('time');
  assert.equal(g.useProp('wand'), false);
});

test('过关经济与小卖部：奖励金币、3 条不重复报价、购买与余额校验', () => {
  const { g, events } = makeGame(12);
  g.startLevel(0);
  g.timeLeft = 40;
  const coinsBefore = g.coins;
  g['endWin']();
  assert.equal(g.coins, coinsBefore + g.winCoins);
  assert.equal(g.shopOffers.length, 3);
  assert.equal(new Set(g.shopOffers.map(o => o.id)).size, 3, '小卖部 3 个报价道具互不重复');
  g.goShop();
  assert.equal(g.scene, 'shop');
  const firstOffer = g.shopOffers[0];
  const countBefore = g.props[firstOffer.id];
  const coinsBeforeBuy = g.coins;
  assert.equal(g.buyOffer(0), true);
  assert.equal(g.coins, coinsBeforeBuy - firstOffer.price);
  assert.equal(g.props[firstOffer.id], countBefore + 1);
  assert.equal(g.buyOffer(0), false, '已购报价不能重复购买');

  g.coins = 0;
  const eventCount = events.length;
  assert.equal(g.buyOffer(1), false, '金币不足时购买失败');
  assert.ok(events.slice(eventCount).some(e => e.type === 'sfx' && e.name === 'gardenNo'));
});

test('100 关全量校验（富余 >= 2 组、锯齿波节奏）与第 9/20/100 关试跑', () => {
  assert.equal(LEVELS.length, INITIAL_LEVEL_COUNT);
  LEVELS.forEach((lv, i) => {
    const { g } = makeGame(i + 100);
    g.startLevel(i);
    const dollTotal = DOLL_IDS.reduce((sum, id) => sum + (g.level.dolls[id] ?? 0), 0);
    const totalGroups = DOLL_IDS.reduce((sum, id) => sum + Math.floor((lv.dolls[id] ?? 0) / 3), 0);
    const totalScore = DOLL_IDS.reduce((sum, id) => sum + Math.floor((lv.dolls[id] ?? 0) / 3) * (ITEMS[id].score ?? 0), 0);
    const expected = dollTotal + lv.rocks + lv.puffers + lv.stars + lv.wilds + (lv.bubbles ?? 0) + fireflies(g)
      + (lv.goal.type === 'rescue' ? lv.goal.n : 0)
      - g.items.filter(it => it.twinPair).length
      + g.items.filter(it => it.morphId !== null).length;
    assert.equal(g.items.length, expected, `第 ${i + 1} 关物品数`);
    assert.ok(g.items.length <= 50, `第 ${i + 1} 关物品总数 <= 50`);
    assert.ok(lv.time >= 45 && lv.time <= 70, `第 ${i + 1} 关限时在 45~70 秒 (${lv.time})`);
    assert.ok(
      DOLL_IDS.every(id => (lv.dolls[id] ?? 0) % 3 === 0),
      `第 ${i + 1} 关每款团子数量都是 3 的倍数`,
    );
    assert.ok(
      g.items.every(it => it.y >= CONFIG.pond.y0 && it.y <= CONFIG.pond.y1),
      `第 ${i + 1} 关所有物品在池塘高度内`,
    );
    if (lv.goal.type !== 'score') {
      assert.ok(totalGroups >= lv.goal.n + 2, `第 ${i + 1} 关组数富余 >= 2 (${totalGroups} >= ${lv.goal.n + 2})`);
    } else {
      assert.ok(
        totalScore * (totalGroups - 2) / totalGroups >= lv.goal.n,
        `第 ${i + 1} 关扣 2 组后得分仍达标 (${totalScore * (totalGroups - 2) / totalGroups} >= ${lv.goal.n})`,
      );
    }
  });
  // 关卡节奏：逢 10 是 Boss 关，Ch.2 起每章 p=0/5 是喘息关、p=4/8 是困难关
  LEVELS.forEach((lv, i) => {
    const n = i + 1;
    const p = i % CHAPTER_LEVELS;
    const expected = n >= 10 && p === 9 ? 'boss'
      : n >= 11 && (p === 0 || p === 5) ? 'breather'
      : n >= 11 && (p === 4 || p === 8) ? 'hard'
      : undefined;
    assert.equal(lv.kind, expected, `第 ${n} 关类型`);
  });
  [8, 19, 99].forEach(idx => {
    const { g } = makeGame(idx + 50);
    g.startLevel(idx);
    autoplay(g, seededRandom(idx + 7), 120);
    assert.ok(g.scene === 'win' || g.scene === 'fail', `第 ${idx + 1} 关正常结算: ${g.scene}`);
  });
});

test('团子全地图随机活动：覆盖四个象限及浅/深水区且不越界', () => {
  const { g } = makeGame(42);
  g.forceRule = [];
  g.startLevel(7); // 第 8 关包含普通、稀有、传说与万能团子
  const P = CONFIG.pond;
  const midX = (P.x0 + P.x1) / 2;
  const midY = (P.y0 + P.y1) / 2;
  const roamers = g.items.filter(it => it.isRoamer());
  assert.ok(roamers.length > 0, '存在可漫游团子');

  const initPos = new Map(roamers.map(it => [it, { x: it.x, y: it.y }]));
  const maxDisp = new Map(roamers.map(it => [it, 0]));
  const quadrants = new Map<PondItem, Set<number>>(roamers.map(it => [it, new Set()]));
  const allQuadrants = new Set<number>();
  let reachedShallow = false;
  let reachedDeep = false;

  // 推进 60 秒并采样记录轨迹
  const steps = Math.round(60 / FRAME);
  for (let s = 0; s < steps; s++) {
    g.timeLeft = 90; // 避免倒计时触发失败中断漫游采样
    g.step(FRAME);
    for (const it of roamers) {
      assert.ok(
        it.x >= P.x0 + it.r - 1e-6 && it.x <= P.x1 - it.r + 1e-6 &&
        it.y >= P.y0 + it.r - 1e-6 && it.y <= P.y1 - it.r + 1e-6,
        `${it.typeId} 坐标未越界 (${it.x.toFixed(1)}, ${it.y.toFixed(1)})`,
      );
      const start = initPos.get(it)!;
      const d = Math.hypot(it.x - start.x, it.y - start.y);
      if (d > maxDisp.get(it)!) maxDisp.set(it, d);
      const q = (it.x >= midX ? 1 : 0) + (it.y >= midY ? 2 : 0);
      quadrants.get(it)!.add(q);
      allQuadrants.add(q);
      if (it.y < P.y0 + 70) reachedShallow = true;
      if (it.y > P.y1 - 70) reachedDeep = true;
    }
  }

  for (const it of roamers) {
    assert.ok(maxDisp.get(it)! > 80, `${it.typeId} 最大位移 ${maxDisp.get(it)!.toFixed(1)} > 80`);
    assert.ok(quadrants.get(it)!.size >= 2, `${it.typeId} 至少跨越 2 个象限`);
  }
  assert.equal(allQuadrants.size, 4, '全体团子覆盖池塘全部 4 个象限');
  assert.ok(reachedShallow, '团子可达浅水区');
  assert.ok(reachedDeep, '团子可达深水区');
});

test('障碍物保持原地小幅漂浮且 driftAmp=0 兼容定身', () => {
  const { g } = makeGame(77);
  g.forceRule = [];
  g.startLevel(7); // 含石头、河豚、时钟星
  const fixedObs = g.items.filter(it => !it.isRoamer());
  assert.ok(fixedObs.length > 0, '存在非漫游障碍物/时钟星');
  const obsInit = new Map(fixedObs.map(it => [it, { ax: it.ax, ay: it.ay }]));

  const frozenDoll = new PondItem('cat', 180, 350, 18, seededRandom(1));
  frozenDoll.driftAmp = 0;
  g.items.push(frozenDoll);

  for (let s = 0; s < Math.round(10 / FRAME); s++) {
    g.timeLeft = 90;
    g.step(FRAME);
    for (const it of fixedObs) {
      const origin = obsInit.get(it)!;
      assert.ok(Math.hypot(it.x - origin.ax, it.y - origin.ay) <= 20, `${it.typeId} 停留在初始锚点附近`);
    }
    assert.equal(frozenDoll.x, 180, 'driftAmp=0 时 x 保持静止');
    assert.equal(frozenDoll.y, 350, 'driftAmp=0 时 y 保持静止');
  }
});

test('投递途中无落位声，落稳、成对与三消分别只响一次', () => {
  const { g, events } = makeGame(12);
  g.startLevel(0);
  g.beginPlay();
  const cats = g.items.filter(it => it.typeId === 'cat');
  for (let i = 0; i < 3; i++) {
    const it = cats[i];
    it.state = 'hooked';
    Object.assign(g.claw, { state: 'RISE', grabbed: it, y: CONFIG.clawHomeY });
    const tones = () => events.filter(e => e.type === 'sfx' && (e.name === 'deposit' || e.name === 'pairHint'));
    events.length = 0;
    g.step(FRAME);
    assert.equal(it.state, 'deliver');
    assert.equal(tones().length, 0);
    pump(g, CONFIG.deliverTime);
    assert.deepEqual(tones(), [{ type: 'sfx', name: i === 1 ? 'pairHint' : 'deposit', arg: i === 1 ? it.slotIdx : i === 2 ? 1 : 0 }]);
  }
});

test('凑对提示音效与魔法棒消除来源事件正确触发', () => {
  const { g, events } = makeGame(13);
  g.startLevel(0);
  g.checkGoal = () => {};
  putTray(g, 0, 'cat');
  const second = new PondItem('cat', 0, 0, 20);
  second.slotIdx = 1;
  g.trayArrive(second);
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'pairHint' && e.arg === 1), '槽内凑齐 2 只同款时发出 pairHint 音效');

  assert.equal(g.useProp('wand'), true);
  assert.ok(events.some(e => e.type === 'merge' && e.source === 'wand'), '魔法棒消除携带 source=wand 元数据');
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'wand'), '魔法棒触发专属音效');
});

/* ====================== 尴尬局面保护 / 连击 / 狂热 / 连败保护 ====================== */

/** 把池塘里一只指定款的团子直接放进槽位（它仍留在 items 中） */
function moveToTray(g: ClawGame, i: number, id: ItemId) {
  const it = g.items.find(x => x.state === 'pond' && x.typeId === id)!;
  it.state = 'tray';
  g.tray[i] = it;
  return it;
}

/** 槽内放两只同款，再让第三只入槽触发一次消除 */
function elimOnce(g: ClawGame, id: ItemId) {
  putTray(g, 0, id); putTray(g, 1, id);
  const it = new PondItem(id, 0, 0, 20);
  it.slotIdx = 2;
  g.trayArrive(it);
}

test('万能补对顺带吸走池中一只同款，不留凑不齐的孤儿', () => {
  const { g, events } = makeGame(21);
  g.startLevel(0);
  g.checkGoal = () => {};
  const cats = g.items.filter(it => it.typeId === 'cat').length;
  moveToTray(g, 0, 'cat'); moveToTray(g, 1, 'cat');
  putTray(g, 2, 'wild');
  assert.equal(g.resolveTray(), 1);
  assert.equal(g.items.filter(it => it.typeId === 'cat').length, cats - 3, '消 2 只 + 吸走池里 1 只，剩下的仍是 3 的倍数');
  assert.ok(events.some(e => e.type === 'merge' && e.pts.length === 4), '吸拢动画包含池中那只');
});

test('超时复活：保留原槽团子和数量，准备期间爪子摆动，出钩立即恢复计时', () => {
  const { g } = makeGame(22);
  g.startLevel(0);
  const total = g.items.length;
  ['cat', 'rabbit', 'bear'].forEach((id, i) => moveToTray(g, i, id as ItemId));
  const tray = g.tray.slice();
  g.timeLeft = 0;
  g['endFail']('time');
  assert.equal(g.revive(), true);
  const x = g.claw.x;
  pump(g, 0.6);
  assert.equal(g.items.length, total, '物品总数不变');
  assert.deepEqual(g.tray, tray);
  assert.notEqual(g.claw.x, x);
  assert.equal(g.timeLeft, 15);
  assert.ok(g.tap());
  assert.equal(g.reviveReadyT, 0);
  pump(g, 0.1);
  assert.ok(g.timeLeft < 15);
});

test('最后一钩保护：时间到时已钩住的团子照常结算', () => {
  const { g } = makeGame(3);
  g.startLevel(0);
  moveToTray(g, 0, 'cat'); moveToTray(g, 1, 'cat');
  g.groupsDone = g.level.goal.n - 1;
  const last = g.items.find(it => it.state === 'pond' && it.typeId === 'cat')!;
  last.state = 'hooked';
  Object.assign(g.claw, { state: 'RISE', grabbed: last, y: 300 });
  g.timeLeft = 0.2;
  pump(g, 0.3);
  assert.equal(g.scene, 'play', '时间到但这一钩还没结算，不判负');
  assert.equal(g.overtime, true);
  pump(g, 3);
  assert.equal(g.scene, 'win', '最后一钩凑齐目标 → 过关');
});

test('时间到且钩子空闲 → 超时失败', () => {
  const { g } = makeGame(4);
  g.startLevel(0);
  g.timeLeft = 0.05;
  pump(g, 0.2);
  assert.equal(g.scene, 'fail');
  assert.equal(g.failReason, 'time');
});

test('连击时间窗：窗口内再消除倍率递增，超时清零', () => {
  const { g } = makeGame(31);
  g.startLevel(0);
  g.checkGoal = () => {};
  elimOnce(g, 'cat');
  assert.equal(g.combo, 1);
  assert.equal(g.score, 100);
  pump(g, CONFIG.comboWindow - 1);
  elimOnce(g, 'rabbit');
  assert.equal(g.combo, 2);
  assert.equal(g.score, 300, '连击 x2 得 200');
  assert.equal(g.maxCombo, 2);
  pump(g, CONFIG.comboWindow + 0.2);
  assert.equal(g.combo, 0, '超过时间窗连击清零');
  elimOnce(g, 'bear');
  assert.equal(g.combo, 1);
  assert.equal(g.score, 400);
});

test('狂热模式：连击达到阈值进入，得分翻倍、钩子加速，结束后连击清零', () => {
  const { g, events } = makeGame(32);
  g.startLevel(0);
  g.checkGoal = () => {};
  elimOnce(g, 'cat');
  elimOnce(g, 'rabbit');
  assert.equal(g.feverT, 0);
  elimOnce(g, 'bear');
  assert.equal(g.combo, CONFIG.feverCombo);
  assert.ok(g.feverT > 0, '连击达到阈值进入狂热');
  assert.ok(events.some(e => e.type === 'fever' && e.on));
  const before = g.score;
  elimOnce(g, 'cat');
  assert.equal(g.score - before, 100 * 4 * CONFIG.feverScoreMult, '狂热中 x4 连击再翻倍');

  g.items = [];
  // 已加速到满速的下落：每帧位移应为狂热下落速度
  const cruise = CONFIG.clawDropSpeed * CONFIG.motionPeak * CONFIG.feverSpeed;
  Object.assign(g.claw, { state: 'DROP', y: CONFIG.clawHomeY, vy: cruise });
  g.step(FRAME);
  assert.ok(
    Math.abs(g.claw.y - CONFIG.clawHomeY - cruise * FRAME) < 1e-6,
    '狂热中钩子下落更快',
  );

  pump(g, CONFIG.feverTime + 0.5);
  assert.equal(g.feverT, 0);
  assert.equal(g.combo, 0, '狂热结束连击清零');
  assert.ok(events.some(e => e.type === 'fever' && !e.on));
});

test('过关收尾：达成目标后先庆祝再结算，期间不能放钩', () => {
  const { g, events } = makeGame(33);
  g.startLevel(0);
  g.groupsDone = g.level.goal.n - 1;
  elimOnce(g, 'cat');
  assert.equal(g.scene, 'play');
  assert.ok(g.clearT > 0, '进入庆祝收尾');
  assert.ok(events.some(e => e.type === 'clear'));
  g.tap();
  assert.equal(g.claw.state, 'SWING', '收尾期间不能放钩');
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.scene, 'win');
});

test('连败保护：连败 2 次加时少一款，连败 3 次送魔法棒且只送一次，过关后重置', () => {
  const { g } = makeGame(34);
  const lvIdx = 4;
  const base = LEVELS[lvIdx];
  g.startLevel(lvIdx);
  g['endFail']('time');
  g.startLevel(lvIdx);
  assert.equal(g.eased, false, '只败 1 次不放宽');
  g['endFail']('time');
  g.startLevel(lvIdx);
  assert.equal(g.eased, true, '连败 2 次后放宽');
  assert.equal(g.level.time, base.time + CONFIG.streakTimeBonus);
  assert.equal(Object.keys(g.level.dolls).length, Object.keys(base.dolls).length - 1, '少一款团子');
  assert.equal(g.props.wand, 1, '连败 2 次还不送道具');
  g['endFail']('time');
  g.startLevel(lvIdx);
  assert.equal(g.props.wand, 2, '连败 3 次开局送 1 个魔法棒');
  g['endFail']('time');
  g.startLevel(lvIdx);
  assert.equal(g.props.wand, 2, '同一轮连败只送一次');
  g['endWin']();
  g.startLevel(lvIdx);
  assert.equal(g.eased, false, '过关后连败清零');
  assert.equal(g.level.time, base.time);
  assert.equal(Object.keys(g.level.dolls).length, Object.keys(base.dolls).length, '恢复原款数');
});

test('配比随机化：每局款式与数量不同，但各稀有度的款数与总组数不变', () => {
  const tierOf = (dolls: Partial<Record<string, number>>) => ['common', 'rare', 'legend'].map(r => {
    const ids = DOLL_IDS.filter(id => ITEMS[id].rarity === r && (dolls[id] ?? 0) > 0);
    return { kinds: ids.length, groups: ids.reduce((sum, id) => sum + (dolls[id] ?? 0) / 3, 0) };
  });
  LEVELS.forEach((lv, i) => {
    const seen = new Set<string>();
    Array.from({ length: 12 }, (_, k) => k).forEach(k => {
      const { g } = makeGame(i * 100 + k);
      g.startLevel(i);
      const dolls = g.level.dolls;
      // 订单干扰关在订单外多 1 组：总组数比模板多 1，款数不变
      const got = tierOf(dolls), want = tierOf(lv.dolls);
      const extra = got.reduce((a, t) => a + t.groups, 0) - want.reduce((a, t) => a + t.groups, 0);
      assert.equal(extra, lv.distract ? 1 : 0, `第 ${i + 1} 关总组数`);
      if (!lv.distract) assert.deepEqual(got, want, `第 ${i + 1} 关各稀有度的款数与组数`);
      else assert.deepEqual(got.map(t => t.kinds), want.map(t => t.kinds), `第 ${i + 1} 关各稀有度的款数`);
      assert.ok(DOLL_IDS.every(id => (dolls[id] ?? 0) % 3 === 0 && (dolls[id] ?? 0) <= 9), `第 ${i + 1} 关每款 3 的倍数且不超过 9 只`);
      DOLL_IDS.forEach(id => {
        const count = g.items
          .filter(it => it.typeId === id && it.morphId === null)
          .reduce((s, it) => s + (it.twinPair ? 2 : 1), 0);
        assert.equal(count, dolls[id] ?? 0);
      });
      seen.add(JSON.stringify(DOLL_IDS.map(id => dolls[id] ?? 0)));
    });
    assert.ok(seen.size >= 2, `第 ${i + 1} 关 12 局里至少出现 2 种配比（实际 ${seen.size}）`);
  });
});

test('上浮辅助：槽内达到 4 只时池中同款偏向浅水区，槽位宽松后恢复', () => {
  const { g } = makeGame(35);
  g.startLevel(0);
  g.checkGoal = () => {};
  const P = CONFIG.pond;
  ['cat', 'cat', 'rabbit'].forEach((id, i) => moveToTray(g, i, id as ItemId));
  const fourth = g.items.find(it => it.state === 'pond' && it.typeId === 'rabbit')!;
  fourth.slotIdx = 3;
  g.trayArrive(fourth);
  const pond = g.items.filter(it => it.state === 'pond' && it.isRoamer());
  const wanted = pond.filter(it => it.typeId === 'cat' || it.typeId === 'rabbit');
  assert.ok(wanted.length > 0 && wanted.every(it => it.lift === 1), '槽里有的款上浮');
  assert.ok(wanted.every(it => it.wpY < (P.y0 + P.y1) / 2), '上浮团子的航点在浅水区');
  assert.ok(pond.filter(it => it.typeId === 'bear').every(it => it.lift === -1), '其余款下沉');

  const third = g.items.find(it => it.state === 'pond' && it.typeId === 'cat')!;
  third.slotIdx = 4;
  g.trayArrive(third);
  assert.equal(g.tray.filter(Boolean).length, 2);
  assert.ok(g.items.filter(it => it.isRoamer()).every(it => it.lift === 0), '槽位宽松后恢复全图漫游');
});

test('两只团子同时在飞时不会抢同一个槽位', () => {
  const { g } = makeGame(36);
  g.startLevel(0);
  const [a, b] = g.items.filter(it => it.typeId === 'cat');
  a.state = 'hooked';
  g['deliverItem'](a);
  b.state = 'hooked';
  g['deliverItem'](b);
  assert.notEqual(a.slotIdx, b.slotIdx);
});

/* ====================== 新鲜感：订单 / 连击目标与局内词条 ====================== */

/** 开一关并固定词条（null = 不要词条），避免随机词条干扰断言 */
function startWith(g: ClawGame, idx: number, mod: ModId | null = null) {
  g.forceMod = mod;
  g.forceRule = [];
  g.startLevel(idx);
}

test('订单目标：每局按配比生成订单，只有订单上的款才推进进度', () => {
  const idx = LEVELS.findIndex(lv => lv.goal.type === 'order');
  assert.ok(idx >= 8, '订单关出现在第 9 关之后');
  Array.from({ length: 20 }, (_, k) => k).forEach(k => {
    const { g } = makeGame(500 + k);
    startWith(g, idx);
    const { goal, dolls } = g.level;
    const order = goal.order ?? [];
    assert.ok(order.length >= 2 && order.length <= 3, `订单 2~3 行（实际 ${order.length}）`);
    assert.equal(order.reduce((sum, l) => sum + l.n, 0), goal.n);
    assert.equal(goal.n, LEVELS[idx].goal.n, '订单总组数与关卡配置一致');
    assert.ok(order.every(l => l.n >= 1 && l.n <= (dolls[l.id] ?? 0) / 3), '每行不超过该款本局的组数');
    assert.equal(new Set(order.map(l => l.id)).size, order.length, '订单各行款式不重复');
  });

  const { g } = makeGame(41);
  startWith(g, idx);
  const order = g.level.goal.order!;
  const other = DOLL_IDS.find(id => (g.level.dolls[id] ?? 0) > 0 && !order.some(l => l.id === id))!;
  elimOnce(g, other);
  assert.equal(g.goalProgress().cur, 0, '订单外的款不算进度');
  assert.equal(g.clearT, 0);
  // 同一款超额消除也只按订单数量计
  Array.from({ length: order[0].n + 1 }).forEach(() => elimOnce(g, order[0].id));
  assert.equal(g.goalProgress().cur, order[0].n);
  order.slice(1).forEach(l => Array.from({ length: l.n }).forEach(() => elimOnce(g, l.id)));
  assert.ok(g.clearT > 0, '订单全部完成 → 进入过关收尾');
});

test('连击目标：时间窗内连着消除到指定连击才过关，断了要重来', () => {
  const idx = LEVELS.findIndex(lv => lv.goal.type === 'combo');
  assert.ok(idx >= 8);
  const { g } = makeGame(42);
  startWith(g, idx);
  const need = g.level.goal.n;
  Array.from({ length: need - 1 }).forEach(() => elimOnce(g, 'cat'));
  assert.equal(g.goalProgress().cur, need - 1);
  assert.equal(g.clearT, 0);
  pump(g, CONFIG.comboWindow + 0.2);
  assert.equal(g.goalProgress().cur, 0, '连击断了进度归零');
  Array.from({ length: need }).forEach(() => elimOnce(g, 'rabbit'));
  assert.ok(g.clearT > 0, '打出指定连击 → 进入过关收尾');
});

test('词条：第 9 关起每局随机一条且不连续重复，喘息关与连败保护只出温和词条', () => {
  const { g } = makeGame(43);
  g.forceRule = [];   // 闯关第 6 关起有章节规则、不出词条；这里只测词条本身的抽法
  Array.from({ length: 8 }, (_, i) => i).forEach(i => {
    g.startLevel(i);
    assert.equal(g.mod, null, `第 ${i + 1} 关没有词条`);
  });
  const seen = new Set<ModId>();
  let prev: ModId | null = null;
  Array.from({ length: 40 }).forEach(() => {
    g.startLevel(8);
    assert.ok(g.mod && MOD_IDS.includes(g.mod));
    assert.notEqual(g.mod, prev, '不与上一局相同');
    prev = g.mod;
    seen.add(g.mod!);
  });
  assert.equal(seen.size, MOD_IDS.length, '40 局里五条词条都出现过');

  const breather = LEVELS.findIndex(lv => lv.kind === 'breather');
  Array.from({ length: 12 }).forEach(() => {
    g.startLevel(breather);
    assert.ok(MODS[g.mod!].gentle, `喘息关词条应温和（实际 ${g.mod}）`);
  });
  g.startLevel(8); g['endFail']('time');
  g.startLevel(8); g['endFail']('time');
  Array.from({ length: 6 }).forEach(() => {
    g.startLevel(8);
    assert.equal(g.eased, true);
    assert.ok(MODS[g.mod!].gentle, `连败保护局词条应温和（实际 ${g.mod}）`);
    g['endFail']('time');
  });
});

test('涨潮：周期末尾团子集体浮向浅水区，退潮后恢复', () => {
  const { g, events } = makeGame(44);
  startWith(g, 8, 'tide');
  const roamers = () => g.items.filter(it => it.state === 'pond' && it.isRoamer());
  pump(g, CONFIG.tidePeriod - CONFIG.tideUpTime - 0.5);
  assert.equal(g.tideUp, false);
  assert.ok(roamers().every(it => it.lift === 0));
  pump(g, 1);
  assert.equal(g.tideUp, true);
  assert.ok(roamers().every(it => it.lift === 1), '涨潮时全部上浮');
  assert.ok(events.some(e => e.type === 'tide' && e.on));
  pump(g, CONFIG.tideUpTime);
  assert.equal(g.tideUp, false);
  assert.ok(roamers().every(it => it.lift === 0), '退潮后恢复全图漫游');
  assert.ok(events.some(e => e.type === 'tide' && !e.on));
});

test('暗流：池里的物品被水流带着横移，且不越界', () => {
  const { g } = makeGame(45);
  startWith(g, 8, 'current');
  const P = CONFIG.pond;
  const still = g.items.filter(it => !it.isRoamer() && it.ax < P.x1 - 90);
  assert.ok(still.length > 0);
  const before = still.map(it => it.ax);
  pump(g, CONFIG.currentPeriod / 4);   // 前四分之一周期水流一直向右
  assert.ok(g.currentV > 0);
  still.forEach((it, i) => assert.ok(it.ax - before[i] > 20, `障碍物被带着向右漂（${(it.ax - before[i]).toFixed(1)}px）`));
  pump(g, CONFIG.currentPeriod * 2);
  assert.ok(g.items.every(it => it.state !== 'pond' || (it.ax >= P.x0 + it.r && it.ax <= P.x1 - it.r)), '不越界');

  const calm = makeGame(45);
  startWith(calm.g, 8);
  assert.equal(calm.g.currentV, 0, '没有暗流时流速为 0');
});

test('结伴：同款团子共用集合点，航点落在集合点附近，并定时换地方', () => {
  const { g } = makeGame(46);
  startWith(g, 8, 'school');
  const R = CONFIG.schoolRadius;
  const kinds = DOLL_IDS.filter(id => (g.level.dolls[id] ?? 0) > 0);
  kinds.forEach(id => {
    const mates = g.items.filter(it => it.typeId === id);
    assert.ok(mates.every(it => it.homeR === R && it.homeX === mates[0].homeX && it.homeY === mates[0].homeY), `${id} 共用集合点`);
  });
  pump(g, 1);
  g.items.filter(it => it.type.kind === 'doll' && it.state === 'pond').forEach(it => {
    assert.ok(Math.abs(it.wpX - it.homeX) <= R + 1e-6 && Math.abs(it.wpY - it.homeY) <= R + 1e-6, '航点在集合点附近');
  });
  const homes = kinds.map(id => g.items.find(it => it.typeId === id)!.homeX);
  pump(g, CONFIG.schoolRetarget);
  assert.ok(kinds.some((id, i) => g.items.find(it => it.typeId === id)!.homeX !== homes[i]), '集合点会更换');
});

test('金色时刻：金光团子消除得双倍分并加时，其它款不受影响', () => {
  const { g, events } = makeGame(47);
  startWith(g, 8, 'golden');
  g.guests = [];   // 本例只看金色时刻的加时
  g.checkGoal = () => {};
  const gold = g.goldenId!;
  assert.ok((g.level.dolls[gold] ?? 0) > 0, '金光款来自本局配比');
  const t0 = g.timeLeft;
  elimOnce(g, gold);
  assert.equal(g.score, (ITEMS[gold].score ?? 0) * CONFIG.goldenScoreMult);
  assert.equal(g.timeLeft, t0 + CONFIG.goldenTime);
  assert.ok(events.some(e => e.type === 'merge' && e.golden));
  g.comboT = 0;
  const other = DOLL_IDS.find(id => id !== gold && (g.level.dolls[id] ?? 0) > 0)!;
  const before = g.score;
  elimOnce(g, other);
  assert.equal(g.score - before, ITEMS[other].score ?? 0);
  assert.equal(g.timeLeft, t0 + CONFIG.goldenTime);
});

test('迷雾：只有深水区、还在池里的团子算看不清', () => {
  const { g } = makeGame(48);
  startWith(g, 8, 'fog');
  const fogY = g.fogY!;
  assert.ok(fogY > CONFIG.pond.y0 && fogY < CONFIG.pond.y1);
  const it = g.items.find(x => x.type.kind === 'doll')!;
  it.y = fogY + 10;
  assert.equal(g.inFog(it), true);
  it.y = fogY - 10;
  assert.equal(g.inFog(it), false);
  it.y = fogY + 10; it.state = 'hooked';
  assert.equal(g.inFog(it), false, '钩起来就看得见了');

  const clear = makeGame(48);
  startWith(clear.g, 8);
  assert.equal(clear.g.fogY, null);
});

test('暂停：倒计时与钩子冻结，不能放钩和用道具，继续后恢复；过关收尾时不能暂停', () => {
  const { g } = makeGame(3);
  g.startLevel(1);
  pump(g, 1);
  assert.equal(g.pause(), true);
  assert.equal(g.pause(), false, '已经暂停时再暂停无效');
  const { timeLeft } = g;
  const clawX = g.claw.x;
  pump(g, 2);
  assert.equal(g.timeLeft, timeLeft, '暂停时倒计时不走');
  assert.equal(g.claw.x, clawX, '暂停时钩子不摆');
  g.tap();
  assert.equal(g.claw.state, 'SWING', '暂停时不能放钩');
  assert.equal(g.useProp('power'), false, '暂停时不能用道具');
  assert.equal(g.powerLeft, 0);

  g.resume();
  pump(g, 1);
  assert.ok(g.timeLeft < timeLeft, '继续后倒计时恢复');
  g.tap();
  assert.equal(g.claw.state, 'DROP', '继续后可以放钩');

  g.clearT = 1;
  assert.equal(g.pause(), false, '过关收尾期间不能暂停');
});

test('暂停后重开或返回选关：解除暂停，且不计入连败保护', () => {
  const { g } = makeGame(4);
  const wandBefore = g.props.wand;
  Array.from({ length: 4 }).forEach(() => {
    g.startLevel(4);
    assert.equal(g.pause(), true);
    g.startLevel(4);
    assert.equal(g.paused, false, '重开本关后解除暂停');
    assert.equal(g.scene, 'play');
    assert.equal(g.pause(), true);
    g.goLevels();
    assert.equal(g.paused, false, '返回选关后解除暂停');
    assert.equal(g.scene, 'levels');
  });
  g.startLevel(4);
  assert.equal(g.eased, false, '中途退出不触发连败保护');
  assert.equal(g.props.wand, wandBefore, '中途退出不会送魔法棒');
});

test('常驻小卖部：五种道具原价上架、可重复购买，关后折扣货架不受影响', () => {
  const { g, events } = makeGame(5);
  g.goLevels();
  g.openShop();
  assert.equal(g.scene, 'shop');
  assert.equal(g.shopFrom, 'hub');
  assert.deepEqual(g.shopOffers.map(o => o.id), PROP_IDS);
  g.shopOffers.forEach(o => assert.equal(o.price, PROPS[o.id].price, '常驻货架是原价'));

  const { id, price } = g.shopOffers[0];
  const countBefore = g.props[id];
  const coinsBefore = g.coins;
  assert.equal(g.buyOffer(0), true);
  assert.equal(g.buyOffer(0), true, '常驻货架可以重复购买');
  assert.equal(g.props[id], countBefore + 2);
  assert.equal(g.coins, coinsBefore - price * 2);
  assert.equal(g.shopOffers[0].sold, false);
  assert.ok(events.some(e => e.type === 'toast' && e.text.includes(PROPS[id].name)), '购买成功有提示');
  g.coins = 0;
  assert.equal(g.buyOffer(1), false, '金币不足时购买失败');

  g.startLevel(0);
  g.timeLeft = 40;
  g['endWin']();
  g.goShop();
  assert.equal(g.shopFrom, 'win');
  assert.equal(g.shopOffers.length, 3, '关后小卖部仍是 3 条随机报价');
  g.coins = 999;
  assert.equal(g.buyOffer(0), true);
  assert.equal(g.buyOffer(0), false, '关后报价每条限购 1 个');
});

test('每日签到：每天一次，累计 7 天一轮，漏签不清零，签满后重新开始，记录可持久化', () => {
  let day = '2026-01-01';
  const storage = new MemoryStorage();
  const g = new ClawGame({ random: seededRandom(1), storage, today: () => day });
  assert.equal(g.canSign, true);
  assert.equal(g.signDays, 0);
  const coinsBefore = g.coins;
  assert.deepEqual(g.claimSign(), SIGN_REWARDS[0]);
  assert.equal(g.coins, coinsBefore + (SIGN_REWARDS[0].coins ?? 0));
  assert.equal(g.canSign, false);
  assert.equal(g.claimSign(), null, '同一天不能重复签到');
  assert.equal(g.signDays, 1);

  day = '2026-01-05';   // 漏签 3 天：不清零，接着领第 2 天
  const powerBefore = g.props.power;
  assert.deepEqual(g.claimSign(), SIGN_REWARDS[1]);
  assert.equal(g.props.power, powerBefore + 1);
  assert.equal(g.signDays, 2);

  ['2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09', '2026-01-10'].forEach((d, i) => {
    day = d;
    assert.deepEqual(g.claimSign(), SIGN_REWARDS[i + 2]);
  });
  assert.equal(g.signDays, 7, '签满当天显示 7 天全部已领');
  assert.equal(g.canSign, false);

  day = '2026-01-11';
  assert.equal(g.signDays, 0, '下一个可签到的日子开始新一轮');
  assert.deepEqual(g.claimSign(), SIGN_REWARDS[0]);
  assert.equal(g.signDays, 1);

  const g2 = new ClawGame({ storage, today: () => day });
  assert.equal(g2.canSign, false, '签到记录持久化');
  assert.equal(g2.signDays, 1);
});

test('图鉴与签到场景：进入后可以回到选关页', () => {
  const { g } = makeGame(6);
  g.goCodex();
  assert.equal(g.scene, 'codex');
  g.goLevels();
  g.goSign();
  assert.equal(g.scene, 'sign');
  g.goLevels();
  assert.equal(g.scene, 'levels');
});

/* ======================= 竞品对标第一期 ======================= */

test('智能暂存：优先移开单只，剩下的往前靠，支持手动放回', () => {
  const { g } = makeGame(11);
  g.startLevel(4);
  g.items = [];
  ['cat', 'cat', 'bear', 'rabbit', 'rabbit'].forEach((id, i) => putTray(g, i, id as ItemId));
  g.props = { ...g.props, undo: 1 };
  assert.equal(g.propReady('undo'), true);
  assert.equal(g.useProp('undo'), true);
  assert.deepEqual(g.stash.map(it => it?.typeId), ['cat', 'cat', 'bear']);
  assert.ok(g.stash.every(it => it?.state === 'stash'));
  assert.deepEqual(g.tray.slice(0, 2).map(it => it?.typeId), ['rabbit', 'rabbit'], '剩下的团子靠左');
  assert.equal(g.tray.filter(Boolean).length, 2);
  assert.equal(g.propReady('undo'), false, '暂存区满了不能再挪');
  assert.equal(g.stash[0]?.x, stashX(0));

  // 放回两只小猫 + 槽里再来一只 → 凑三消除
  assert.equal(g.unstash(0), true);
  assert.equal(g.stash[0], null);
  assert.equal(g.tray[2]?.typeId, 'cat');
  assert.equal(g.unstash(1), true);
  putTray(g, 4, 'cat');
  g.resolveTray();
  assert.equal(g.groupsDone, 1);
  assert.equal(g.unstash(0), false, '空格点了没反应');
});

test('挪一挪：危机时刻可用并解除危机；满槽失败面板上也能救场', () => {
  const { g, events } = makeGame(12);
  g.startLevel(4);
  g.items = [];
  const ids: ItemId[] = ['cat', 'bear', 'rabbit', 'strawberry', 'shiba', 'cat', 'bear'];
  ids.forEach((id, i) => putTray(g, i, id));
  g.crisisT = CONFIG.crisisTime;
  g.props = { ...g.props, undo: 2, wand: 0, power: 1 };
  assert.equal(g.propReady('power'), false, '危机时刻强力抓置灰');
  assert.equal(g.propReady('undo'), true, '危机时刻挪一挪可用');
  assert.equal(g.useProp('undo'), true);
  assert.equal(g.crisisT, 0, '腾出格子后解除危机');
  assert.ok(events.some(e => e.type === 'crisis' && !e.on));

  // 满槽失败面板
  g.stash = Array(CONFIG.stashSlots).fill(null);
  ids.forEach((id, i) => putTray(g, i, id));
  g.scene = 'play';
  g['endFail']('full');
  assert.equal(g.rescueProp(), 'undo', '没有魔法棒时用挪一挪救场');
  assert.equal(g.useProp('undo'), true);
  assert.equal(g.scene, 'play');
});

test('智能暂存：复活保留暂存区团子，开新关清空暂存区', () => {
  const { g } = makeGame(13);
  g.startLevel(4);
  const before = g.items.length;
  const it = g.items.find(x => x.type.kind === 'doll') as PondItem;
  it.state = 'stash';
  g.stash[1] = it;
  g.scene = 'play';
  g['endFail']('time');
  assert.equal(g.revive(), true);
  assert.equal(g.stash[1], it);
  assert.equal(it.state, 'stash');
  assert.equal(g.items.length, before, '团子总数不变');
  g.startLevel(4);
  assert.ok(g.stash.every(s => s === null));
});

test('失败差距：组数关写「只差 X 组」，分数关按 80% 判定差一点', () => {
  const { g } = makeGame(14);
  const groupsIdx = LEVELS.findIndex((lv, i) => i > 0 && lv.goal.type === 'groups');
  g.startLevel(groupsIdx);
  const { n } = g.goalProgress();
  g.groupsDone = n - 2;
  const gap = g.failGap();
  assert.equal(gap.gap, 2);
  assert.equal(gap.near, true);
  assert.ok(gap.text.includes('只差 2 组'));
  g.groupsDone = 0;
  assert.equal(g.failGap().near, n <= 2);

  const scoreIdx = LEVELS.findIndex(lv => lv.goal.type === 'score');
  g.startLevel(scoreIdx);
  const sn = g.goalProgress().n;
  g.score = Math.ceil(sn * 0.8);
  assert.equal(g.failGap().near, true);
  assert.ok(g.failGap().text.includes('分'));
  g.score = Math.floor(sn * 0.5);
  assert.equal(g.failGap().near, false);
});

test('开局连胜：1/2/3 连胜分别送强力抓、加时、万能团子；失败后放弃或中途重开清零，复活后过关不中断', () => {
  const { g } = makeGame(15);
  const idx = 5;
  const baseWilds = (() => { g.startLevel(idx); return g.level.wilds; })();
  g.goLevels();
  const win = () => { g.startLevel(idx); g.timeLeft = 30; g['endWin'](); };
  win();
  assert.equal(g.winStreak, 1);
  g.startLevel(idx);
  assert.equal(g.powerLeft, 1, '1 连胜送 1 钩强力抓');
  g.timeLeft = 30; g['endWin']();
  const t0 = (() => { const h = makeGame(15).g; h.startLevel(idx); return h.level.time; })();
  g.startLevel(idx);
  assert.equal(g.powerLeft, 2);
  assert.equal(g.level.time, t0 + CONFIG.winStreakTime, '2 连胜起 +5 秒');
  g.timeLeft = 30; g['endWin']();
  g.startLevel(idx);
  assert.equal(g.powerLeft, 3);
  assert.equal(g.level.wilds, baseWilds + 1, '3 连胜起多 1 只万能团子');

  // 复活后过关不中断
  g['endFail']('time');
  g.revive();
  g.timeLeft = 30; g['endWin']();
  assert.equal(g.winStreak, 4);

  // 中途重开 = 中断
  g.startLevel(idx);
  g.startLevel(idx);
  assert.equal(g.winStreak, 0, '中途重开连胜清零');
  assert.equal(g.powerLeft, 0, '重开那局按 0 连胜，没有开局奖励');
});

test('开局连胜：失败后从失败面板返回选关清零，过关后返回选关不清零', () => {
  const { g } = makeGame(16);
  g.startLevel(3); g.timeLeft = 30; g['endWin']();
  g.goLevels();
  assert.equal(g.winStreak, 1, '过关后回选关不算放弃');
  g.startLevel(3);
  g['endFail']('full');
  assert.equal(g.winStreak, 1, '刚失败时还没清零（还能复活）');
  g.goLevels();
  assert.equal(g.winStreak, 0);
});

test('局前准备卡：勾选加成扣金币、加时与多放万能团子，金币不够不让勾', () => {
  const { g, events } = makeGame(17);
  const idx = 6;
  const ref = makeGame(17).g;
  ref.startLevel(idx);
  g.coins = BOOSTS.time.price + BOOSTS.wild.price;
  assert.equal(g.needsPrep(0), false, '第 1 关不弹准备卡');
  assert.equal(g.needsPrep(idx), true);
  g.openPrep(idx);
  assert.equal(g.scene, 'prep');
  assert.equal(g.togglePrepBoost('time'), true);
  assert.equal(g.togglePrepBoost('wild'), true);
  assert.equal(g.prepCost(), BOOSTS.time.price + BOOSTS.wild.price);
  g.confirmPrep();
  assert.equal(g.scene, 'play');
  assert.equal(g.coins, 0);
  assert.equal(g.level.time, ref.level.time + CONFIG.boostTime);
  assert.equal(g.level.wilds, ref.level.wilds + 1);
  assert.equal(g.items.filter(it => it.typeId === 'wild').length, ref.items.filter(it => it.typeId === 'wild').length + 1);

  g.openPrep(idx);
  assert.equal(g.togglePrepBoost('time'), false, '金币不够');
  assert.ok(events.some(e => e.type === 'toast' && e.text.includes('金币不够')));
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'gardenNo'));
  g.confirmPrep();
  assert.equal(g.level.time, ref.level.time);
});

/* ======================= 竞品对标第二期：物理连锁团子与订单干扰 ======================= */

/** 把钩子放在 x 处直接开始下落（跳过摆动） */
function dropAt(g: ClawGame, x: number) {
  Object.assign(g.claw, { x, y: CONFIG.clawHomeY, state: 'DROP', swingT: 0 });
}

test('弹弹泡：钩子碰到被弹回（短暂眩晕、不占槽），泡泡被顶开；清障锤能敲掉', () => {
  const { g, events } = makeGame(201);
  g.startLevel(0);
  const bubble = still('bubble', 187, 320, 18);
  g.items = [bubble];
  dropAt(g, 187);
  let guard = 0;
  while (g.claw.state === 'DROP' && guard++ < 200) g.step(FRAME);
  assert.equal(g.claw.state, 'STUN', '碰到弹弹泡后钩子被弹回');
  assert.ok(g.claw.stunT <= CONFIG.bubbleStun + 1e-9 && g.claw.stunT > 0, '眩晕比炸弹短');
  assert.equal(bubble.state, 'pond', '泡泡留在池里');
  assert.notEqual(bubble.ax, 187, '泡泡被顶开');
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'boing'));
  assert.equal(g.tray.filter(Boolean).length, 0, '不占槽位');
  assert.equal(g.hasObstacles(), true, '弹弹泡算障碍');
  assert.equal(g.useProp('hammer'), true);
  assert.equal(g.items.some(it => it.typeId === 'bubble'), false, '清障锤敲掉弹弹泡');
});

test('蜂蜜团子：粘住旁边一只一起上来、两只都进槽，拉升更慢；槽里只剩 1 格时另一只掉回池塘', () => {
  const { g } = makeGame(202);
  g.startLevel(0);
  const honey = still('cat', 187, 330, 18);
  honey.honey = true;
  const mate = still('rabbit', 220, 340, 18);
  const far = still('bear', 60, 460, 18);
  g.items = [honey, mate, far];
  dropAt(g, 187);
  let guard = 0;
  while (g.claw.state !== 'RISE' && guard++ < 300) g.step(FRAME);
  assert.equal(g.claw.buddy, mate, '粘住最近的一只');
  assert.equal(mate.state, 'hooked');
  while (g.claw.state !== 'SWING' && guard++ < 900) g.step(FRAME);
  pump(g, 0.6);
  assert.deepEqual(g.tray.filter(Boolean).map(it => it!.typeId).sort(), ['cat', 'rabbit'], '两只都进槽');
  assert.equal(far.state, 'pond', '远处的不受影响');

  // 槽里只剩 1 格：粘上来的那只掉回池塘，不会凭空消失
  const b = makeGame(203);
  b.g.startLevel(0);
  ['bear', 'strawberry', 'bear', 'strawberry', 'shiba', 'unicorn'].forEach((id, i) => putTray(b.g, i, id as ItemId));
  const h2 = still('cat', 187, 330, 18);
  h2.honey = true;
  const m2 = still('rabbit', 215, 335, 18);
  b.g.items = [...b.g.items.filter(it => it.state === 'tray'), h2, m2];
  dropAt(b.g, 187);
  let gd = 0;
  while (b.g.claw.state !== 'SWING' && gd++ < 1200) b.g.step(FRAME);
  pump(b.g, 1.5);
  assert.equal(h2.state === 'tray' || h2.state === 'gone', true, '蜂蜜团子进槽');
  assert.ok(['pond', 'falling'].includes(m2.state), `另一只掉回池塘（${m2.state}）`);
  assert.ok(b.g.items.includes(m2), '没有凭空消失');
});

test('磁铁团子：被钩住时把池里最近的同款吸到浅水区', () => {
  const { g, events } = makeGame(204);
  g.startLevel(0);
  const mag = still('cat', 187, 320, 18);
  mag.magnet = true;
  const deep1 = still('cat', 80, 480, 18);
  const deep2 = still('cat', 300, 470, 18);
  const other = still('rabbit', 120, 480, 18);
  g.items = [mag, deep1, deep2, other];
  dropAt(g, 187);
  let guard = 0;
  while (g.claw.state === 'DROP' && guard++ < 200) g.step(FRAME);
  assert.equal(g.claw.grabbed, mag);
  assert.equal(deep1.state, 'moving');
  assert.equal(deep2.state, 'moving');
  assert.ok(deep1.ty < CONFIG.pond.y0 + 80 && deep2.ty < CONFIG.pond.y0 + 80, '同款被吸到浅水区');
  assert.equal(other.state, 'pond', '别的款不受影响');
  assert.ok(events.some(e => e.type === 'ring' && e.preset === 'magnet'));
});

test('第二期元素按章节登场，每款团子总数始终是 3 的倍数', () => {
  const at = (n: number) => LEVELS[n - 1];
  assert.equal(at(10).honey ?? 0, 0, '第 10 关还没有蜂蜜');
  assert.ok((at(11).honey ?? 0) > 0, '第 11 关起有蜂蜜团子');
  assert.equal(at(21).bubbles ?? 0, 0);
  assert.ok((at(22).bubbles ?? 0) > 0, '第 22 关起有弹弹泡');
  assert.ok((at(41).magnets ?? 0) > 0, '第 41 关起有磁铁团子');
  assert.equal(at(50).magnets ?? 0, 0, 'Boss 关不出磁铁');
  assert.equal(!!at(23).distract, false);
  assert.equal(!!at(43).distract, true, 'Ch.5 订单关起订单干扰');
  LEVELS.forEach((lv, i) => {
    const { g } = makeGame(i + 300);
    g.startLevel(i);
    DOLL_IDS.forEach(id => {
      const count = g.items
        .filter(it => it.typeId === id && it.morphId === null)
        .reduce((s, it) => s + (it.twinPair ? 2 : 1), 0);
      assert.equal(count % 3, 0, `第 ${i + 1} 关 ${id} 是 3 的倍数`);
    });
    assert.equal(g.items.filter(it => it.honey).length, lv.honey ?? 0, `第 ${i + 1} 关蜂蜜团子数`);
    assert.equal(g.items.filter(it => it.magnet).length, lv.magnets ?? 0, `第 ${i + 1} 关磁铁团子数`);
    assert.equal(g.items.filter(it => it.twinPair).length, lv.twinPairs ?? 0, `第 ${i + 1} 关双胞胎数`);
    assert.equal(g.items.filter(it => it.morphId !== null).length, lv.morphs ?? 0, `第 ${i + 1} 关变脸团子数`);
    assert.equal(
      g.items.some(it => [it.honey, it.magnet, it.twinPair, it.morphId !== null].filter(Boolean).length > 1),
      false,
      '同一只最多带 1 个特殊标记',
    );
  });
});

test('订单干扰：订单外多 1 组，且平时偏爱浅水区；槽位吃紧时让位给上浮辅助', () => {
  const { g } = makeGame(205);
  g.forceMod = null;
  g.startLevel(42);
  const order = g.level.goal.order ?? [];
  const onOrder = (id: ItemId) => order.some(l => l.id === id);
  const dolls = g.items.filter(it => it.type.kind === 'doll');
  assert.ok(dolls.filter(it => !onOrder(it.typeId)).every(it => it.lift === 1), '订单外的团子偏爱浅水区');
  assert.ok(dolls.filter(it => onOrder(it.typeId)).every(it => it.lift === 0), '订单上的团子全图漫游');
});

/* ======================= 竞品对标第三期：收集与留存 ======================= */

/** 指定日期的游戏实例 */
function makeDated(day: string, seed = 1, share?: (t: string) => boolean) {
  const storage = new MemoryStorage();
  let today = day;
  const g = new ClawGame({ random: seededRandom(seed), storage, today: () => today, share });
  return { g, storage, setDay: (d: string) => { today = d; } };
}

test('贴纸册：本章星星够了自动拥有，不够可以花金币换；贴满一页领一次奖励', () => {
  const { g, storage } = makeGame(301);
  storage.setItem('tt_stars', JSON.stringify({ 0: 3, 1: 3, 2: 3, 3: 3 }));   // 第 1 章 12 星
  assert.equal(g.chapterStars(0), 12);
  assert.deepEqual(Array.from({ length: STICKERS_PER_PAGE }, (_, k) => g.stickerOwned(k)), [true, true, false, false, false]);
  g.goStickers();
  assert.equal(g.claimPage(0), false, '没贴满不能领');
  storage.setItem('tt_coins', String(ECONOMY.stickerPrice * 3));
  [2, 3, 4].forEach(id => assert.equal(g.buySticker(id), true));
  assert.equal(g.coins, 0);
  assert.equal(g.buySticker(2), false, '已拥有的不能再买');
  assert.equal(g.buySticker(5), false, '金币不够');
  assert.equal(g.pageDone(0), true);
  assert.equal(g.stickerClaimable, true, '底栏红点');
  const wand = g.props.wand;
  assert.equal(g.claimPage(0), true);
  assert.equal(g.props.wand, wand + ECONOMY.pageReward.n);
  assert.equal(g.claimPage(0), false, '每页只领一次');
  assert.equal(g.stickerClaimable, false);
  assert.equal(g.stickerCount, 5);
  assert.equal(STICKER_STARS[STICKERS_PER_PAGE - 1], 30, '最后一张要满星');
});

test('存钱罐：过关时额外存一部分金币，攒够才能打开，到账后清零，有上限', () => {
  const { g } = makeGame(302);
  g.startLevel(0);
  Object.assign(g, { groupsDone: 3, timeLeft: 30 });
  (g as unknown as { endWin(): void }).endWin();
  assert.equal(g.winPiggy, Math.floor(g.winCoins * CONFIG.piggyRate));
  assert.equal(g.piggy, g.winPiggy);
  g.goPiggy();
  assert.equal(g.openPiggy(), false, '没攒够打不开');
  (g as unknown as { piggy: number }).piggy = CONFIG.piggyCap + 500;
  assert.equal(g.piggy, CONFIG.piggyCap, '不超过上限');
  const coins = g.coins;
  assert.equal(g.piggyReady, true);
  assert.equal(g.openPiggy(), true);
  assert.equal(g.coins, coins + CONFIG.piggyCap);
  assert.equal(g.piggy, 0);
});

test('每日挑战：同一天开局完全一样，换一天不一样；不影响关卡进度与连胜，当天首次过关奖励多', () => {
  const a = makeDated('2026-12-01', 1);
  const b = makeDated('2026-12-01', 99);
  a.g.startDaily();
  b.g.startDaily();
  const snap = (g: ClawGame) => JSON.stringify({ idx: g.levelIdx, mod: g.mod, items: g.items.map(it => [it.typeId, Math.round(it.x), Math.round(it.y)]) });
  assert.equal(snap(a.g), snap(b.g), '同一天不同玩家开局一样');
  assert.equal(a.g.daily, true);
  assert.equal(a.g.levelLabel, '每日挑战');
  assert.ok(a.g.levelIdx >= 8 && !LEVELS[a.g.levelIdx].kind, '用第 9 关以后的普通关做模板');
  const c = makeDated('2026-12-02', 1);
  c.g.startDaily();
  assert.notEqual(snap(c.g), snap(a.g), '换一天不一样');

  const { g, storage } = a;
  storage.setItem('tt_winstreak', '2');
  const unlock = g.unlock;
  Object.assign(g, { groupsDone: 10, score: 5000, timeLeft: 10 });
  g.startDaily();
  assert.equal(g.powerLeft, 0, '每日挑战不吃连胜奖励');
  g.groupsDone = 99; g.score = 99999;
  (g as unknown as { endWin(): void }).endWin();
  assert.equal(g.winCoins, CONFIG.dailyReward, '当天首次过关');
  assert.equal(g.unlock, unlock, '不推进关卡进度');
  assert.equal(g.winStreak, 2, '不影响连胜');
  assert.equal(g.dailyRec.wins, 1);
  assert.ok(g.dailyRec.best > 0);
  g.restart();
  assert.equal(g.daily, true, '重开还是每日挑战');
  (g as unknown as { endWin(): void }).endWin();
  assert.equal(g.winCoins, CONFIG.dailyRetryCoins, '当天再过关只给一点');
  a.setDay('2026-12-03');
  assert.equal(g.dailyRec.wins, 0, '第二天重新计');
  g.startLevel(0);
  assert.equal(g.daily, false, '开普通关退出每日挑战');
});

test('每日挑战失败不计入连败保护；中途退出不清连胜', () => {
  const { g, storage } = makeDated('2026-12-01');
  storage.setItem('tt_winstreak', '3');
  g.startDaily();
  (g as unknown as { endFail(r: string): void }).endFail('full');
  g.goLevels();
  assert.equal(g.winStreak, 3, '连胜保留');
  assert.equal(storage.getItem('tt_streak'), null, '不计连败');
});

test('分享求助：调起平台分享，每天第一次送 1 个挪一挪', () => {
  const titles: string[] = [];
  const { g, setDay } = makeDated('2026-12-01', 1, t => { titles.push(t); return true; });
  g.startLevel(4);
  (g as unknown as { endFail(r: string): void }).endFail('full');
  const undo = g.props.undo;
  assert.equal(g.shareHelp(), true);
  assert.equal(g.props.undo, undo + 1, '首次分享送挪一挪');
  assert.ok(titles[0].includes('第 5 关') && titles[0].includes('只差'), titles[0]);
  g.shareHelp();
  assert.equal(g.props.undo, undo + 1, '当天第二次不送');
  setDay('2026-12-02');
  g.shareHelp();
  assert.equal(g.props.undo, undo + 2, '第二天再送');
  g.startLevel(0);
  assert.equal(g.shareHelp(), false, '只有失败面板能分享');
});

test('章节名单：全部团子都有登场章节，每章名单够 SET6 用且不超过 10 款', () => {
  const all = new Set(CHAPTER_ROSTERS.flat());
  assert.deepEqual([...DOLL_IDS].filter(id => !all.has(id)), [], '每款团子都在某章名单里');
  CHAPTER_ROSTERS.forEach((ids, ch) => {
    const n = (r: string) => ids.filter(id => ITEMS[id].rarity === r).length;
    assert.ok(n('common') >= 3 && n('rare') >= 2 && n('legend') >= 1, `第 ${ch + 1} 章稀有度够用`);
    assert.ok(ids.length <= 10, `第 ${ch + 1} 章名单不超过 10 款`);
    assert.equal(new Set(ids).size, ids.length, `第 ${ch + 1} 章名单无重复`);
  });
});

test('按章节登场：每关只出本章名单里的团子，章节首关新团子优先露面', () => {
  LEVELS.forEach((_, i) => {
    Array.from({ length: 6 }, (_, k) => k).forEach(k => {
      const { g } = makeGame(i * 37 + k);
      g.startLevel(i);
      const kinds = DOLL_IDS.filter(id => (g.level.dolls[id] ?? 0) > 0);
      assert.ok(kinds.every(id => rosterOf(i).includes(id)), `第 ${i + 1} 关只出本章团子`);
      assert.ok(kinds.length >= 3 && kinds.length <= 6, `第 ${i + 1} 关同屏 3~6 款`);
      if (i > 0 && i % CHAPTER_LEVELS === 0) assert.ok(kinds.some(id => newDollsOf(i).includes(id)), `第 ${i + 1} 关有新团子`);
    });
  });
});

test('同屏不撞色：抽出的团子两两色差达到下限，名单凑不到时取能做到的最大值', () => {
  // 第 1 章只有 6 款没有挑选余地；第 2~10 章均可达到 COLOR_DIFF_MIN
  const floorOf = (i: number) => (i < CHAPTER_LEVELS ? 0 : COLOR_DIFF_MIN);
  LEVELS.forEach((_, i) => {
    Array.from({ length: 8 }, (_, k) => k).forEach(k => {
      const { g } = makeGame(i * 53 + k);
      g.startLevel(i);
      const kinds = DOLL_IDS.filter(id => (g.level.dolls[id] ?? 0) > 0);
      const d = minColorDiff(kinds);
      assert.ok(d >= floorOf(i) - 0.1, `第 ${i + 1} 关撞色：${kinds.join(',')} ΔE=${d.toFixed(1)}`);
    });
  });
});

test('道具引导：前几关各介绍一个道具，只引导一次，自己用过的不再引导', () => {
  const { g } = makeGame(3);
  g.startLevel(0);
  assert.equal(g.teachProp, null, '第 1 关不引导道具');
  g.startLevel(1);
  assert.equal(g.teachProp, 'hammer', '第 2 关引导清障锤');
  assert.equal(g.teachT, CONFIG.teachTime);
  assert.ok(g.propSeen.includes('hammer'));
  // 用掉引导的道具后闪圈立即停
  assert.ok(g.useProp('hammer'));
  assert.equal(g.teachT, 0);
  // 重开同一关不再引导
  g.startLevel(1);
  assert.equal(g.teachProp, null, '清障锤只引导一次');
  // 自己先用过强力抓 → 第 3 关不再引导它
  assert.ok(g.useProp('power'));
  g.startLevel(2);
  assert.equal(g.teachProp, null, '用过的强力抓不再引导');
  g.startLevel(3);
  assert.equal(g.teachProp, 'shuffle', '第 4 关引导洗牌');
});

test('开局说明弹框：开着时倒计时、钩子都不动，点「开始」后才计时', () => {
  const g = new ClawGame({ random: seededRandom(5), storage: new MemoryStorage(), intro: true });
  g.startLevel(1);
  assert.equal(g.intro, true, '进关先弹说明弹框');
  const t0 = g.timeLeft;
  pump(g, 3);
  assert.equal(g.timeLeft, t0, '弹框开着时倒计时不走');
  g.tap();
  assert.equal(g.claw.state, 'SWING', '弹框开着时点屏幕不放钩');
  assert.equal(g.pause(), false, '弹框开着时不进暂停');
  g.beginPlay();
  assert.equal(g.intro, false);
  pump(g, 1);
  assert.ok(g.timeLeft < t0, '点「开始」后开始计时');
  g.goLevels();
  assert.equal(g.intro, false, '离开对局弹框状态清掉');
});

test('开局提示：有弹框时连胜奖励写进弹框，不弹 toast；没有弹框时照旧弹 toast', () => {
  const withIntro = makeGame(7);
  withIntro.storage.setItem('tt_winstreak', '2');
  const g1 = new ClawGame({ random: seededRandom(7), storage: withIntro.storage, intro: true, emit: e => withIntro.events.push(e) });
  g1.startLevel(2);
  assert.ok(g1.introNote.includes('2 连胜奖励'), g1.introNote);
  assert.ok(!withIntro.events.some(e => e.type === 'toast'), '有弹框时不再弹 toast');
  const { g, events, storage } = makeGame(7);
  storage.setItem('tt_winstreak', '2');
  g.startLevel(2);
  assert.ok(events.some(e => e.type === 'toast' && e.text.includes('连胜奖励')));
});

/* ======================= 反应补偿：放钩吸回刚经过的团子 ======================= */

/** 准备一局可放钩的场景：钩子此刻在正中、已摆动 1 秒，正向摆动中 */
function aimSetup(items: PondItem[]) {
  const { g } = makeGame(301);
  g.startLevel(0);
  g.beginPlay();
  g.items = items;
  Object.assign(g.claw, { state: 'SWING', swingT: 0, x: CONFIG.W / 2, y: CONFIG.clawHomeY, swingAge: 1 });
  return g;
}

test('反应补偿：按下时正下方是石头、团子刚刚摆过，钩子吸回团子并钩上来', () => {
  // 刚才经过了团子的碰撞范围，此刻 x=187.5 已经越过了它。
  const doll = still('cat', 160, 320, 14);
  const g = aimSetup([doll, still('rock', 187, 320, 16)]);
  g.tap();
  assert.equal(g.claw.state, 'DROP');
  assert.equal(g.claw.aimX, 160, '落点对准团子中心');
  let guard = 0;
  while (g.claw.state === 'DROP' && guard++ < 200) g.step(FRAME);
  assert.equal(g.claw.grabbed, doll, '钩到的是团子而不是石头');
  assert.equal(g.preciseCount, 0, '自动补偿不记作手动精准');
});

test('反应补偿：正下方就是团子、刚开始摆动、目标超出回看窗口时都不修正', () => {
  const g1 = aimSetup([still('cat', 187, 320, 14), still('rabbit', 160, 320, 14)]);
  g1.tap();
  assert.equal(g1.claw.aimX, null, '正下方是团子：原地下落');

  const g2 = aimSetup([still('cat', 160, 320, 14)]);
  g2.claw.swingAge = 0;
  g2.tap();
  assert.equal(g2.claw.aimX, null, '刚回到原位就放钩：没有可回看的轨迹');

  const g3 = aimSetup([still('cat', 60, 320, 14)]);
  g3.tap();
  assert.equal(g3.claw.aimX, null, '很久以前经过的团子不吸');
});

test('反应补偿：正下方的新款优先于刚经过的凑三款', () => {
  const pair = still('bear', 160, 320, 14);
  const g = aimSetup([pair, still('cat', 187, 320, 14)]);
  g.tray[0] = new PondItem('bear', 0, 0, 14);
  g.tray[1] = new PondItem('bear', 0, 0, 14);
  g.tap();
  assert.equal(g.claw.aimX, null, '不能为了凑三替玩家改选');
  for (let f = 0; f < 60 && g.claw.state === 'DROP'; f++) g.step(FRAME);
  assert.equal(g.claw.grabbed?.typeId, 'cat');
});

test('可见目标提示尊重深水空隙、荷叶、冰封和迷雾，不为凑三偏航', () => {
  const target = still('cat', 188, 452, 18);
  const g = aimSetup([still('bear', 157, 300, 18), target, still('rabbit', 218, 300, 18)]);
  assert.equal(g.aimHint(g.claw), target);
  target.frozen = true;
  assert.equal(g.aimHint(g.claw), null);
  target.frozen = false;
  g.mod = 'fog';
  assert.equal(g.aimHint(g.claw), null);
  g.mod = null;
  g.lotusLeaves.push({ x: 187, y: 315, r: 19, vx: 0, lane: -1, ring: -1, angle: 0 });
  assert.equal(g.aimHint(g.claw), null);
  g.lotusLeaves.length = 0;
  g.tap();
  assert.equal(g.aimHint(g.claw), null);
  for (let f = 0; f < 60 && g.claw.state === 'DROP'; f++) g.step(FRAME);
  assert.equal(g.claw.grabbed, target);
  assert.equal(g.preciseCount, 1);
});

test('瞄准弧线先淡后亮，提前提示不锁定或改动真实落点', () => {
  const cat = still('cat', 205, 325, 15);
  const g = aimSetup([cat]);
  const cue = g.aimCue(g.claw);
  assert.equal(cue?.item, cat);
  assert.equal(cue?.early, true);
  assert.ok(cue && cue.strength > 0 && cue.strength < 1);
  pump(g, CONFIG.aimLead);
  assert.deepEqual(g.aimCue(g.claw), { item: cat, early: false, strength: 1 });
  const x = g.claw.x;
  assert.ok(g.tap());
  assert.equal(g.claw.aimX, null);
  for (let i = 0; i < 60 && g.claw.state === 'DROP'; i++) g.step(FRAME);
  assert.equal(g.claw.x, x);
  assert.equal(g.claw.grabbed, cat);
});

test('提示按下落时间预判游入和游出的团子，忽略遮挡与变脸预警，查询不移动物品', () => {
  const it = still('cat', 171, 454, 14);
  Object.assign(it, { driftAmp: 2, mvx: 35, mvy: 0, pauseT: 0 });
  const g = aimSetup([it]);
  assert.equal(g.aimCue(g.claw)?.strength, 1);
  assert.equal(it.x, 171);
  it.morphWarn = true;
  assert.equal(g.aimCue(g.claw), null);
  it.morphWarn = false;
  it.mvx = -35;
  assert.equal(g.aimCue(g.claw), null);
  it.mvx = 35;
  g.items.push(still('rock', 187, 290, 18));
  assert.equal(g.aimCue(g.claw), null);
  g.items.pop();
  g.timeLeft = 0;
  assert.equal(g.aimCue(g.claw), null);
});

test('精准只计算手动居中的团子，连抓独立于三消且空钩后清零', () => {
  const { g, events } = makeGame();
  g.startLevel(0);
  g.beginPlay();
  g.items = [];
  for (const dx of [0, 10, -2, 85]) {
    const it = still('cat', 187.5 + dx, 320, 16);
    g.items.push(it);
    Object.assign(g.claw, { swingT: 0, x: 187.5, swingAge: 0 });
    assert.ok(g.tap());
    for (let i = 0; i < 180 && g.claw.state !== 'SWING'; i++) g.step(FRAME);
    pump(g, 0.5);
  }
  assert.equal(g.preciseCount, 2);
  assert.equal(g.preciseStreak, 0);
  assert.equal(g.missCount, 1);
  assert.equal(g.catchStreak, 0);
  assert.equal(g.groupsDone, 1);
  assert.equal(g.hooksUsed, 4);
  assert.deepEqual(events.filter(e => e.type === 'hookHit').map(e => [e.precise, e.streak]),
    [[true, 1], [false, 2], [true, 3]]);
  assert.deepEqual(events.filter(e => e.type === 'sfx' && e.name === 'grab').map(e => e.type === 'sfx' && e.arg), [1, 2, 3]);
  g.startLevel(0);
  assert.equal(g.preciseCount, 0);
  assert.equal(g.hooksUsed, 0);
  assert.equal(g.missCount, 0);
});

test('双钩闭合时分别保留精准奖励旋律，普通连抓封顶五档', () => {
  const { g, events } = makeGame(33);
  g.forceRule = [{ id: 'twin', lv: 1, boss: false }];
  g.startLevel(20);
  g.beginPlay();
  assert.equal(g.claws.length, 2);
  g.items = [];
  for (const [prev, tones] of [[2, [6, 4]], [4, [7, 5]]] as const) {
    events.length = 0;
    g.preciseStreak = g.catchStreak = prev;
    for (const c of g.claws) {
      const doll = still('cat', c.x, 315, 16);
      Object.assign(c, { aimX: null, y: 276 });
      g['onHookHit'](c, doll);
    }
    pump(g, CONFIG.closeAnimTime + 0.12);
    assert.deepEqual(events.filter(e => e.type === 'sfx' && e.name === 'grab').map(e => e.type === 'sfx' && e.arg), tones);
  }
});

test('手动连续精准第三次加分，第五次仅加速下一钩回收，普通命中中断精准', () => {
  const g = aimSetup([]);
  const shoot = (dx: number) => {
    const it = still('cat', 187.5 + dx, 345, 16);
    g.items.push(it);
    Object.assign(g.claw, { swingT: 0, x: 187.5, swingAge: 0 });
    assert.ok(g.tap());
    let rising = 0;
    for (let f = 0; f < 200 && g.claw.state !== 'SWING'; f++) {
      if (g.claw.state === 'RISE') rising++;
      g.step(FRAME);
    }
    pump(g, 0.5);
    return rising;
  };
  const baseline = shoot(0);
  shoot(0);
  assert.equal(g.score, 0);
  shoot(0);
  assert.equal(g.score, CONFIG.preciseScore + ITEMS.cat.score!);
  shoot(0);
  assert.equal(shoot(0), baseline);
  assert.equal(g.quickRiseReady, true);
  assert.ok(shoot(10) < baseline);
  assert.equal(g.quickRiseReady, false);
  assert.equal(g.preciseStreak, 0);
  assert.equal(g.preciseCount, 5);
  assert.equal(g.usedAnyAid, false);
  assert.equal(shoot(0), baseline);
});

test('可选挑战达成后只随过关发币，失败预览不发，复活保留本局进度', () => {
  const { g } = makeGame();
  g.startLevel(0);
  const before = g.coins;
  assert.equal(g.sideGoal, 'precise');
  g.preciseCount = 3;
  assert.equal(g.challengeDone, true);
  g['endFail']('time');
  assert.equal(g.coins, before);
  assert.equal(g.winChallengeCoins, 0);
  assert.ok(g.revive());
  assert.equal(g.challengeDone, true);
  g['endWin']();
  assert.equal(g.winChallengeCoins, CONFIG.challengeCoins);
  assert.equal(g.winCoins, 20 + g.winStars * 15 + Math.floor(g.winScore / 100) + CONFIG.challengeCoins);
  assert.equal(g.coins, before + g.winCoins);
  g.startLevel(0);
  assert.equal(g.sideGoal, 'combo');
  assert.equal(g.challengeDone, false);
  g['endWin']();
  assert.equal(g.scene, 'win');
  assert.equal(g.winChallengeCoins, 0);
});

test('挑战轮换避开不可用的稀有款、开局助力和每日关，使用助力不能领无助力奖励', () => {
  const { g } = makeGame();
  g.startLevel(0);
  g.startLevel(0);
  g.startLevel(0);
  assert.equal(g.sideGoal, 'clean');
  assert.ok(g.useProp('power'));
  g['endWin']();
  assert.equal(g.winChallengeCoins, 0);
  g.startLevel(0);
  g.startLevel(0);
  g.startLevel(0, { aim: true });
  assert.equal(g.sideGoal, 'precise');
  g.startLevel(0, {}, seededRandom(124));
  assert.equal(g.sideGoal, null);
  assert.equal(g.challengeText, '');
  g.preciseCount = 5;
  g['endWin']();
  assert.equal(g.winCoins, CONFIG.dailyReward);
  assert.equal(g.winChallengeCoins, 0);
});

test('收集挑战按实际入槽数计稀有和传说，其他款不凑数', () => {
  const { g } = makeGame();
  g.startLevel(2);
  assert.equal(g.sideGoal, 'rare');
  const arrive = (id: ItemId, slotIdx: number) => {
    const it = still(id, 125, 330, 15);
    it.slotIdx = slotIdx;
    it.state = 'deliver';
    g.trayArrive(it);
  };
  arrive('cat', 0);
  arrive('strawberry', 1);
  assert.equal(g.challengeDone, false);
  arrive('unicorn', 2);
  assert.equal(g.challengeDone, true);
  g['endWin']();
  assert.equal(g.winChallengeCoins, CONFIG.challengeCoins);
});

test('精准加分能触发分数关结算，收完最后一钩才发奖', () => {
  const { g } = makeGame();
  g.startLevel(3);
  g.items = [still('cat', g.claw.x, 330, 16)];
  g.score = g.level.goal.n - CONFIG.preciseScore;
  g.preciseStreak = g.preciseCount = 2;
  assert.ok(g.tap());
  for (let i = 0; i < 60 && g.claw.state === 'DROP'; i++) g.step(FRAME);
  assert.equal(g.score, g.level.goal.n);
  assert.ok(g.clearT > 0);
  assert.equal(g.scene, 'play');
  pump(g, 4);
  assert.equal(g.scene, 'win');
  assert.equal(g.hooksUsed, 1);
});

test('最后一格恰好凑三触发救场，留有空格的普通三消不触发', () => {
  for (const full of [true, false]) {
    const { g, events } = makeGame();
    g.startLevel(0);
    const ids: ItemId[] = ['cat', 'cat', 'cat', 'bear', 'bear', 'rabbit', 'rabbit'];
    if (!full) ids.pop();
    ids.forEach((id, i) => putTray(g, i, id));
    assert.equal(g.resolveTray(), 1);
    assert.equal(events.find(e => e.type === 'merge')?.rescue, full);
  }
});

test('反应补偿：迷雾里的团子不吸（不泄露看不清的信息）；回看窗口设为 0 即关闭', () => {
  const g = aimSetup([still('cat', 160, 320, 14), still('rock', 187, 320, 16)]);
  const saved = CONFIG.aimGrace;
  CONFIG.aimGrace = 0;
  g.tap();
  assert.equal(g.claw.aimX, null, '关闭后不修正');
  CONFIG.aimGrace = saved;

  const fog = aimSetup([still('cat', 160, 500, 14), still('rock', 187, 500, 16)]);
  (fog as unknown as { mod: ModId }).mod = 'fog';
  assert.ok(fog.inFog(fog.items[0]), '前提：团子在迷雾里');
  fog.tap();
  assert.equal(fog.claw.aimX, null, '迷雾里的团子不吸');
});

test('抓取物理触感：偏心命中记录偏移、闭合期平滑收进爪心、拉升按重量分级震动', () => {
  const make = (typeId: string) => {
    const { g, events } = makeGame(91);
    const it = still(typeId, 198, 320, 18);
    g.startLevel(1);
    g.items = [it];
    g.claw.x = 187;
    g.claw.aimX = null;
    g.claw.state = 'DROP';
    g.claw.y = 320 - CONFIG.hookLen - 10;
    return { g, it, events };
  };

  // 轻物品（cat weight=0.9）偏右 11px 命中
  const light = make('cat');
  while (light.g.claw.state === 'DROP') light.g.update(0.016);
  assert.equal(light.g.claw.state, 'CLOSE');
  assert.ok(light.g.claw.grabOffset > 5, '偏右命中记录正向 grabOffset');
  const startDx = Math.abs(light.it.x - light.g.claw.x);
  light.g.update(0.06);
  assert.equal(light.g.claw.state, 'CLOSE');
  const midDx = Math.abs(light.it.x - light.g.claw.x);
  assert.ok(midDx < startDx, '闭合过程中团子应平滑收向爪心');

  // 闭合结束进入拉升并记录轻物震动，回到摆动后重置 grabOffset
  light.events.length = 0;
  for (let i = 0; i < 120 && light.g.claw.state !== 'SWING'; i++) light.g.update(0.016);
  assert.equal(light.g.claw.state, 'SWING');
  assert.equal(light.g.claw.grabOffset, 0, '回到摆动后重置 grabOffset');
  const lightBuzz = light.events.find(e => e.type === 'buzz')?.ms;

  // 重物品（rock weight=1.9）拉升震动应更强
  const heavy = make('rock');
  while (heavy.g.claw.state === 'DROP') heavy.g.update(0.016);
  heavy.events.length = 0;
  while (heavy.g.claw.state === 'CLOSE') heavy.g.update(0.016);
  const heavyBuzz = heavy.events.find(e => e.type === 'buzz')?.ms;
  assert.ok(lightBuzz !== undefined && heavyBuzz !== undefined && heavyBuzz > lightBuzz,
    `重物拉升震动(${heavyBuzz})应强于轻物(${lightBuzz})`);
});

/* ======================= 第二波：玩法边界 Bug 与手感回归测试 ======================= */

test('挪一挪与飞行投递并发：压缩槽位时重映射飞行目标格，不覆写已有团子', () => {
  const { g } = makeGame(401);
  g.startLevel(4);
  g.items = [];
  ['cat', 'bear', 'rabbit', 'shiba', 'unicorn'].forEach((id, i) => putTray(g, i, id as ItemId));
  const flying = new PondItem('strawberry', 187, 300, 18);
  flying.state = 'deliver';
  flying.dt = 0.2;
  flying.slotIdx = 1; // 压缩后 1 号格会被 unicorn 占住
  g.items.push(...g.tray.filter((x): x is PondItem => !!x), flying);
  g.props = { ...g.props, undo: 1 };
  assert.equal(g.useProp('undo'), true);
  assert.equal(g.tray[1]?.typeId, 'unicorn');
  assert.ok(flying.slotIdx >= 2 && g.tray[flying.slotIdx] === null, `飞行团子目标格应重映射到空位（实际 ${flying.slotIdx}）`);
  pump(g, 0.5);
  assert.equal(g.tray.filter(Boolean).length, 3, '原有 2 只 + 飞行落地 1 只均保留，无覆写丢失');
});

test('危机时刻飞行团子落地凑三消除：自动解除危机并播 rescue', () => {
  const { g, events } = makeGame(402);
  g.startLevel(4);
  g.checkGoal = () => {};
  g.items = [];
  ['cat', 'cat', 'bear', 'rabbit', 'shiba', 'unicorn'].forEach((id, i) => putTray(g, i, id as ItemId));
  g.crisisT = CONFIG.crisisTime;
  const third = new PondItem('cat', 187, 300, 18);
  third.slotIdx = 6;
  g.items.push(...g.tray.filter((x): x is PondItem => !!x), third);
  g.trayArrive(third);
  assert.equal(g.crisisT, 0, '凑三腾出空位后危机立即解除');
  assert.ok(events.some(e => e.type === 'crisis' && !e.on));
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'rescue'));
});

test('多万能消除：2 万能 + 1 同款（顺带吸 2 只孤儿）与 3 万能直接消除', () => {
  const { g } = makeGame(403);
  g.startLevel(0);
  g.checkGoal = () => {};
  const catsBefore = g.items.filter(it => it.typeId === 'cat').length;
  moveToTray(g, 0, 'cat');
  putTray(g, 1, 'wild');
  putTray(g, 2, 'wild');
  assert.equal(g.resolveTray(), 1, '2 万能 + 1 同款应消除 1 组');
  assert.equal(g.items.filter(it => it.typeId === 'cat').length, catsBefore - 3, '吸走 2 只池中同款保持 3 的倍数');
  putTray(g, 0, 'wild'); putTray(g, 1, 'wild'); putTray(g, 2, 'wild');
  assert.equal(g.resolveTray(), 1, '3 万能可直接消除');
  assert.equal(g.tray.filter(Boolean).length, 0);
});

test('深水眩晕结束转空钩拉回，不瞬移回水面顶部', () => {
  const { g } = makeGame(404);
  g.startLevel(0);
  g.items = [];
  Object.assign(g.claw, { state: 'STUN', stunT: 0.05, y: 460 });
  pump(g, 0.08);
  assert.equal(g.claw.state, 'RISE', '深水眩晕结束应平滑空钩拉回而非瞬移 SWING');
  assert.ok(g.claw.y > CONFIG.clawHomeY + 100);
});

test('保持摆向 + 120ms 放钩输入缓冲 + 强力抓不扩大障碍物判定', () => {
  const { g } = makeGame(405);
  g.startLevel(0);
  g.items = [];
  // 向左摆动（cos(swingT) < 0）时放钩，收钩回摆应继续向左（cos(swingT) <= 0）
  g.claw.swingT = Math.PI * 0.85;
  g.claw.x = g.claw.cx + Math.sin(g.claw.swingT) * g.claw.amp;
  assert.equal(g.tap(), true);
  assert.equal(g.claw.swingDir, -1);
  // 模拟拉升临近到顶提前点放钩（120ms 缓冲）
  Object.assign(g.claw, { state: 'RISE', y: CONFIG.clawHomeY + 20, vy: 400 });
  assert.equal(g.tap(), false, '收钩中不立刻放钩，写入缓冲');
  assert.ok(g.claw.tapBuffer > 0);
  pump(g, 0.15);
  assert.equal(g.claw.state, 'DROP', '到顶后自动消费输入缓冲顺滑放钩');

  // 强力抓不扩大炸弹判定半径
  const bomb = still('puffer', 187 + 18 + 7 + 8, 300, 18);
  g.items = [bomb];
  g.powerLeft = 2;
  assert.equal(collideAt(g, 187, 300), null, '强力抓不扩大炸弹命中半径');
});

test('失败页进准备卡再返回：保留连胜与复活机会；常驻商店免费广告按日限一次', () => {
  const { g, setDay } = makeDated('2026-12-01', 406);
  g.startLevel(3); g.timeLeft = 30; g['endWin']();
  assert.equal(g.winStreak, 1);
  g.startLevel(3);
  g['endFail']('time');
  g.openPrep(3);
  assert.equal(g.scene, 'prep');
  assert.equal(g.winStreak, 1, '刚打开准备卡时不提前清空连胜');
  g.closePrep();
  assert.equal(g.scene, 'fail', '从失败页点返回回到失败页');
  assert.equal(g.winStreak, 1, '退回失败页连胜完好，仍可复活');
  assert.equal(g.revive(), true);

  g.openShop();
  assert.equal(g.shopAdUsed, false);
  assert.ok(g.adReward('power'));
  assert.equal(g.shopAdUsed, true);
  g.openShop();
  assert.equal(g.shopAdUsed, true, '同一天重进常驻商店不能重复白嫖免费广告');
  setDay('2026-12-02');
  g.openShop();
  assert.equal(g.shopAdUsed, false, '次日刷新免费广告次数');
});

test('屏幕震动 Trauma：可累加封顶，且顿帧期间仍按真实时间衰减', () => {
  const { g } = makeGame();
  g.startLevel(0);
  g.addShake(4.5);
  assert.equal(g.shake, 4.5);
  g.addShake(6);
  assert.equal(g.shake, 10.5, '连续触发应累加而非简单覆盖');
  g.addShake(20);
  assert.equal(g.shake, SHAKE_MAX, '超过上限应封顶在 SHAKE_MAX');

  // 顿帧期间 step 推进：逻辑时间缩至 8%，但震屏应按真实帧间隔 rawDt 衰减
  g.hitStop = 0.1;
  const before = g.shake;
  g.step(0.05);
  const dropped = before - g.shake;
  assert.ok(Math.abs(dropped - 0.05 * 26) < 1e-6, `顿帧期应按 rawDt 衰减（实际下降 ${dropped}）`);

  // 传入显式 rawDt 给 update（模拟 GameView 主循环调用）
  const before2 = g.shake;
  g.update(0.05 * 0.08, 0.05);
  assert.ok(Math.abs((before2 - g.shake) - 0.05 * 26) < 1e-6, 'update 第二参数 rawDt 应控制真实衰减');

  // 推进足够时长后彻底归零，不留残余
  pump(g, 0.6);
  assert.equal(g.shake, 0);
});

test('满槽魔法棒拒绝只消池中不腾槽，耗尽救援阻止无效撤回/魔法棒，双胞胎+万能单槽补抓落单团子', () => {
  const { g } = makeGame(412);
  g.startLevel(0);
  g.checkGoal = () => {};
  // 1) 7 槽塞满互不成对的团子，池中额外放 3 只可凑对的 cat：满槽危机下魔法棒不得选 trayIdxs=[] 空放
  const distinctIds: ItemId[] = ['cat', 'rabbit', 'bear', 'strawberry', 'shiba', 'unicorn', 'sheep'];
  g.items = [];
  distinctIds.forEach((id, i) => {
    const it = still(id, 48 + i * 46, CONFIG.trayY);
    it.state = 'tray';
    it.slotIdx = i;
    g.tray[i] = it;
    g.items.push(it);
  });
  // 池里放 3 只 cat，确保不经槽位时存在 pondMatch，但槽位依然满 7 格
  for (let k = 0; k < 3; k++) {
    const it = still('cat', 120 + k * 40, 340);
    g.items.push(it);
  }
  g.crisisT = 1.0;
  // 即使池中有 3 只 cat，因为槽里有 1 只 cat，魔法棒应优先用槽内 cat + 池内 2 只 cat 腾出槽位
  const planWithTray = g.wandPlan(true);
  assert.ok(planWithTray && planWithTray.trayIdxs.length > 0, '满槽时魔法棒必须包含槽内团子以腾出槽位');

  // 若槽内 7 只团子在池中均无同名可配对，而池中另有 3 只完全无关的 tomato：满槽强制腾槽模式必须返回 null
  g.items = g.items.filter(it => it.state === 'tray');
  for (let k = 0; k < 3; k++) g.items.push(still('tomato', 120 + k * 40, 340));
  assert.equal(g.wandPlan(true), null, '满槽且无法腾出任何槽位时 wandPlan(true) 必须返回 null');
  const wandBefore = g.props.wand;
  assert.equal(g.useProp('wand'), false, '满槽危机下不能白扣魔法棒去消池中不腾槽的三只');
  assert.equal(g.props.wand, wandBefore);

  // 2) 满槽失败但同时时间耗尽：rescueProp 与 useProp 阻止无效撤回，且魔法棒不能直接过关时拒绝消费
  g.startLevel(0);
  g.items = [];
  g.tray.fill(null);
  distinctIds.forEach((id, i) => {
    const it = still(id, 48 + i * 46, CONFIG.trayY);
    it.state = 'tray';
    it.slotIdx = i;
    g.tray[i] = it;
    g.items.push(it);
  });
  for (let k = 0; k < 2; k++) g.items.push(still('cat', 140 + k * 40, 340));
  g.timeLeft = 0;
  g.groupsDone = 0;
  g['endFail']('full');
  assert.equal(g.scene, 'fail');
  assert.equal(g.rescueProp(), null, '满槽且时间耗尽、离目标尚远时 rescueProp 不得推荐无效道具');
  assert.equal(g.useProp('undo'), false, '时间耗尽时不能允许无意义的撤回道具救援');
  assert.equal(g.useProp('wand'), false, '时间耗尽且魔法棒不足以直接过关时不能白扣魔法棒');

  // 仅差最后 1 组时，魔法棒可直接清关，应推荐并允许救援通关
  g.groupsDone = g.level.goal.n - 1;
  assert.equal(g.rescueProp(), 'wand', '满槽且时间耗尽但魔法棒能直接完成最后一组目标时应推荐魔法棒救援');
  assert.equal(g.useProp('wand'), true, '满槽且时间耗尽但魔法棒能直接完成最后一组目标时应允许救援');

  // 3) 双胞胎 + 万能只占 1 槽位消除后，若场上仅余 1 只落单同款，pullOrphans 应将其收走维持模 3 守恒
  const { g: g2 } = makeGame(413);
  g2.startLevel(0);
  g2.checkGoal = () => {};
  g2.items = [];
  g2.tray.fill(null);
  const twin = still('cat', 160, 340);
  twin.twinPair = true;
  const orphan = still('cat', 220, 340);
  const wild = still('wild', 48, CONFIG.trayY);
  wild.state = 'tray';
  wild.slotIdx = 0;
  g2.tray[0] = wild;
  // 再填满其余 5 槽（共占 6 槽，只剩 1 空槽），确保触发双胞胎 + 万能 1 槽位消除分支
  const fillers: ItemId[] = ['rabbit', 'bear', 'strawberry', 'shiba', 'unicorn'];
  fillers.forEach((id, idx) => {
    const f = still(id, 48 + (idx + 1) * 46, CONFIG.trayY);
    f.state = 'tray';
    f.slotIdx = idx + 1;
    g2.tray[idx + 1] = f;
    g2.items.push(f);
  });
  g2.items.push(wild, twin, orphan);
  twin.state = 'hooked';
  g2['deliverItem'](twin);
  const remCats = g2.items.filter(it => it.typeId === 'cat' && it.state !== 'gone');
  assert.equal(remCats.length, 0, '双胞胎+万能单槽消除后应同步带走落单同款，不留死局');
});
