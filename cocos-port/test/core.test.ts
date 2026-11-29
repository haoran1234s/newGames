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

test('过关星级三项：时间 / 稳槽 / 连击各一颗，保底 1 星，解锁下一关并持久化', () => {
  const { g, storage } = makeGame();
  g.startLevel(0);
  g.timeLeft = 40;
  g['endWin']();
  assert.equal(g.scene, 'win');
  assert.deepEqual(g.winCrit, [true, true, false], '时间够、槽没满过、没打出连击');
  assert.equal(g.winStars, 2);
  assert.equal(g.winScore, 400);
  assert.equal(g.unlock, 2);
  assert.equal(g.stars[0], 2);
  assert.equal(storage.getItem('tt_unlock'), '2', '写入存储');

  const a = makeGame();
  a.g.startLevel(0);
  a.g.timeLeft = 40; a.g.maxCombo = CONFIG.starCombo;
  a.g['endWin']();
  assert.equal(a.g.winStars, 3, '三项全达成');

  const b = makeGame();
  b.g.startLevel(0);
  b.g.timeLeft = 1; b.g.peakTray = CONFIG.starTrayPeak + 1;
  b.g['endWin']();
  assert.deepEqual(b.g.winCrit, [false, false, false]);
  assert.equal(b.g.winStars, 1, '一项都没达成也保底 1 星');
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
  g.startLevel(3);   // 第 4 关：含草莓兔团与石头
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
      DOLL_IDS.every(id => (lv.dolls[id] ?? 0) % 3 === 0),
      `第 ${i + 1} 关每款团子数量都是 3 的倍数`,
    );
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
  // 关卡节奏：逢 0 是 Boss 关，Boss 之后一关是喘息关（第 11 关起）
  LEVELS.forEach((lv, i) => {
    const n = i + 1;
    const expected = n >= 9 && n % 5 === 0 ? 'boss' : n >= 11 && n % 5 === 1 ? 'breather' : undefined;
    assert.equal(lv.kind, expected, `第 ${n} 关类型`);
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
  moveToTray(g, 0, 'cat'); moveToTray(g, 1, 'cat');
  putTray(g, 2, 'wild');
  assert.equal(g.resolveTray(), 1);
  assert.equal(g.items.filter(it => it.typeId === 'cat').length, 3, '6 只猫：消 2 只 + 吸走 1 只，剩 3 只');
  assert.ok(events.some(e => e.type === 'merge' && e.pts.length === 4), '吸拢动画包含池中那只');
});

test('复活：槽内团子跳回池塘而不是消失', () => {
  const { g } = makeGame(22);
  g.startLevel(0);
  const total = g.items.length;
  ['cat', 'rabbit', 'bear'].forEach((id, i) => moveToTray(g, i, id as ItemId));
  g['endFail']('full');
  assert.equal(g.revive(), true);
  pump(g, 0.6);
  assert.equal(g.items.length, total, '物品总数不变');
  assert.ok(g.items.every(it => it.state === 'pond'), '全部回到池塘');
});

test('最后一钩保护：时间到时已钩住的团子照常结算', () => {
  const { g } = makeGame(3);
  g.startLevel(0);
  g.tutorT = 0;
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
  Object.assign(g.claw, { state: 'DROP', y: CONFIG.clawHomeY });
  g.step(FRAME);
  assert.ok(
    Math.abs(g.claw.y - CONFIG.clawHomeY - CONFIG.clawDropSpeed * CONFIG.feverSpeed * FRAME) < 1e-6,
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
  assert.equal(g.level, base);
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
