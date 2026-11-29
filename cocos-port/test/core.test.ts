/**
 * 玩法核心单元测试（迁移自 claw-machine-demo/test/smoke.js，并补充确定性测试）
 * 运行：node --test test/   （Node 24 直接执行 TypeScript）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, CONFIG, LEVELS, DOLL_IDS, ITEMS,
  type GameEvent, type ItemId,
} from '../assets/scripts/core/game-core.ts';

const FRAME = 1 / 60;

/** 创建带事件记录的游戏实例 */
function makeGame(seed = 1) {
  const events: GameEvent[] = [];
  const storage = new MemoryStorage();
  const g = new ClawGame({ random: seededRandom(seed), storage, emit: e => events.push(e) });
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

test('复活：清空槽位、续 10 秒、回到游戏，且每关只能一次', () => {
  const { g } = makeGame();
  g.startLevel(0);
  ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'bear', 'cat'].forEach((id, i) => putTray(g, i, id as ItemId));
  g['endFail']('full');
  assert.equal(g.scene, 'fail');
  const before = g.timeLeft;
  assert.equal(g.revive(), true);
  assert.equal(g.scene, 'play');
  assert.ok(g.tray.every(s => s === null));
  assert.equal(g.timeLeft, before + 10);
  g['endFail']('time');
  assert.equal(g.revive(), false, '第二次复活被拒绝');
});

test('三消结算：同款凑三、万能补对、连击倍率', () => {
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

  putTray(g, 0, 'rabbit'); putTray(g, 1, 'rabbit'); putTray(g, 2, 'wild');
  assert.equal(g.resolveTray(), 1, '兔子×2 + 万能');
  assert.equal(g.score, 200);

  g.combo = 2;
  g.tray.fill(null);
  putTray(g, 0, 'bear'); putTray(g, 1, 'bear');
  const b3 = new PondItem('bear', 0, 0, 20); b3.slotIdx = 2;
  g.trayArrive(b3);
  assert.equal(g.score, 500, '连击 x3 得 300');
  assert.equal(g.maxCombo, 3);
});

test('槽满且无法消除 → 失败', () => {
  const { g } = makeGame();
  g.startLevel(0);
  ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'bear'].forEach((id, i) => putTray(g, i, id as ItemId));
  const last = new PondItem('strawberry', 0, 0, 20); last.slotIdx = 6;
  g.trayArrive(last);
  assert.equal(g.scene, 'fail');
  assert.equal(g.failReason, 'full');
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

test('过关：剩余时间充足得 3 星，解锁下一关并持久化星级', () => {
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
});

test('滑落标记残留（确定性复现）：回到原位后必须清除', () => {
  const { g } = makeGame();
  g.startLevel(0);
  g.tutorT = 0;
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

test('滑落机制已关闭：无强力抓且 rng=0 时全部团子（含独角兽）均不滑落', () => {
  for (const id of DOLL_IDS) {
    const { g, events } = makeGame();
    g.startLevel(0);
    g.tutorT = 0;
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

test('每一关都能生成且物品不越界，第 8 关压测无异常', () => {
  LEVELS.forEach((lv, i) => {
    const { g } = makeGame(i + 10);
    g.startLevel(i);
    const expected = Object.values(lv.dolls).reduce((a, b) => a + (b ?? 0), 0) + lv.rocks + lv.puffers + lv.stars + lv.wilds;
    assert.equal(g.items.length, expected, `第 ${i + 1} 关物品数`);
  });
  const { g } = makeGame(8);
  g.startLevel(7);
  autoplay(g, seededRandom(3), 100);
  assert.ok(g.scene === 'win' || g.scene === 'fail');
});

test('新存档：初始金币 200 且四件套道具数量正确', () => {
  const { g } = makeGame();
  assert.equal(g.coins, 200);
  assert.deepEqual(g.props, { power: 2, shuffle: 2, wand: 1, hammer: 1 });
});

test('强力抓：消耗次数、正常入槽且判定范围扩大', () => {
  const { g } = makeGame();
  g.startLevel(0);
  g.tutorT = 0;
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
  assert.equal(g.tray[0], unicorn, '独角兽未滑落，成功入槽');

  // 判定范围扩大断言
  const g1 = makeGame(2);
  g1.g.startLevel(0);
  g1.g.tutorT = 0;
  const cat1 = new PondItem('cat', 187 + 18 + 7 + 8, 300, 18);
  cat1.driftAmp = 0;
  g1.g.items = [cat1];
  Object.assign(g1.g.claw, { swingT: 0, x: 187, state: 'DROP' });
  let guard1 = 0;
  while (g1.g.claw.state !== 'SWING' && guard1++ < 400) pump(g1.g, 0.02);
  assert.equal(g1.events.some(e => e.type === 'hookHit'), false, '无强力抓时够不到边缘团子');

  const g2 = makeGame(2);
  g2.g.startLevel(0);
  g2.g.tutorT = 0;
  const cat2 = new PondItem('cat', 187 + 18 + 7 + 8, 300, 18);
  cat2.driftAmp = 0;
  g2.g.items = [cat2];
  assert.equal(g2.g.useProp('power'), true);
  Object.assign(g2.g.claw, { swingT: 0, x: 187, state: 'DROP' });
  let guard2 = 0;
  while (g2.g.claw.state !== 'SWING' && guard2++ < 400) pump(g2.g, 0.02);
  assert.equal(g2.events.some(e => e.type === 'hookHit'), true, '开启强力抓后顺利抓中边缘团子');
});

test('洗牌：槽内同款团子浮到最上层，障碍物沉到底部', () => {
  const { g } = makeGame(6);
  g.startLevel(1);
  putTray(g, 0, 'strawberry');
  assert.equal(g.useProp('shuffle'), true);
  pump(g, 0.6);
  const P = CONFIG.pond;
  assert.ok(g.items.every(it => it.state === 'pond'), '洗牌后全部回到 pond 状态');
  assert.ok(
    g.items.filter(it => it.typeId === 'strawberry').every(it => it.ay <= P.y0 + 100 + 1),
    '草莓兔团全部浮到上层',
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
  const { g } = makeGame(12);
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
  assert.equal(g.buyOffer(1), false, '金币不足时购买失败');
});

test('30 关全量校验（富余 >= 2 组）与第 9/15/30 关试跑', () => {
  assert.equal(LEVELS.length, 30);
  LEVELS.forEach((lv, i) => {
    const { g } = makeGame(i + 100);
    g.startLevel(i);
    const dollTotal = DOLL_IDS.reduce((sum, id) => sum + (lv.dolls[id] ?? 0), 0);
    const totalGroups = DOLL_IDS.reduce((sum, id) => sum + Math.floor((lv.dolls[id] ?? 0) / 3), 0);
    const totalScore = DOLL_IDS.reduce((sum, id) => sum + Math.floor((lv.dolls[id] ?? 0) / 3) * (ITEMS[id].score ?? 0), 0);
    const expected = dollTotal + lv.rocks + lv.puffers + lv.stars + lv.wilds;
    assert.equal(g.items.length, expected, `第 ${i + 1} 关物品数`);
    assert.ok(g.items.length <= 50, `第 ${i + 1} 关物品总数 <= 50`);
    assert.ok(lv.time >= 45 && lv.time <= 70, `第 ${i + 1} 关限时在 45~70 秒 (${lv.time})`);
    assert.ok(
      g.items.every(it => it.y >= CONFIG.pond.y0 && it.y <= CONFIG.pond.y1),
      `第 ${i + 1} 关所有物品在池塘高度内`,
    );
    if (lv.goal.type === 'groups') {
      assert.ok(totalGroups >= lv.goal.n + 2, `第 ${i + 1} 关组数富余 >= 2 (${totalGroups} >= ${lv.goal.n + 2})`);
    } else {
      assert.ok(
        totalScore * (totalGroups - 2) / totalGroups >= lv.goal.n,
        `第 ${i + 1} 关扣 2 组后得分仍达标 (${totalScore * (totalGroups - 2) / totalGroups} >= ${lv.goal.n})`,
      );
    }
  });
  [8, 14, 29].forEach(idx => {
    const { g } = makeGame(idx + 50);
    g.startLevel(idx);
    autoplay(g, seededRandom(idx + 7), 120);
    assert.ok(g.scene === 'win' || g.scene === 'fail', `第 ${idx + 1} 关正常结算: ${g.scene}`);
  });
});

test('团子全地图随机活动：覆盖四个象限及浅/深水区且不越界', () => {
  const { g } = makeGame(42);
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
