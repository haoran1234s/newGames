/**
 * Task 2 单元测试：正交限钩模式（hookLimit）、寻宝目标（rescue）与局前精准虚线（aim）
 * 运行：node --test test/modes.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, CONFIG, LEVELS,
  ITEMS, BOOSTS, BOOST_IDS, CHAPTER_LEVELS, getLevelDef,
  type GameEvent, type ItemId, type PropId,
} from '../assets/scripts/core/game-core.ts';

const FRAME = 1 / 60;

function makeGame(seed = 1) {
  const events: GameEvent[] = [];
  const storage = new MemoryStorage();
  const g = new ClawGame({ random: seededRandom(seed), storage, emit: e => events.push(e) });
  g.props = { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 };   // 新存档背包为空，用例自带一套道具
  return { g, events, storage };
}

const pump = (g: ClawGame, sec: number) =>
  Array.from({ length: Math.ceil(sec / FRAME) }).forEach(() => g.step(FRAME));

function putTray(g: ClawGame, i: number, id: ItemId) {
  const it = new PondItem(id, 0, 0, 20);
  it.state = 'tray';
  g.tray[i] = it;
  return it;
}

function elimOnce(g: ClawGame, id: ItemId) {
  putTray(g, 0, id);
  putTray(g, 1, id);
  const it = new PondItem(id, 0, 0, 20);
  it.slotIdx = 2;
  g.trayArrive(it);
}

/* ======================== 1. 限钩模式基础 ======================== */

test('限钩教学关（Ch.1 第 7 关 idx=6）：不因超时失败，放钩扣钩、时钟星+2钩不入槽、refundHook返还1钩', () => {
  const { g } = makeGame(101);
  g.startLevel(6);
  assert.equal(g.isHookLimited, true);
  assert.ok((g.level.hookLimit ?? 0) > 0);
  assert.equal(g.hooksMax, g.level.hookLimit);
  assert.equal(g.hooksLeft, g.hooksMax);

  // 推进超过 level.time（远超 10 秒）不会因超时失败
  pump(g, g.level.time + 15);
  assert.equal(g.scene, 'play', '限钩关推进超过关卡时间也不应超时失败');

  // 每次有效 tap() 放钩扣 1 钩；钩子忙时再次 tap() 不扣钩
  g.items = [];
  const beforeTap = g.hooksLeft;
  assert.equal(g.tap(), true);
  assert.equal(g.hooksLeft, beforeTap - 1);
  assert.equal(g.tap(), false, '钩子忙时不放钩也不扣钩');
  assert.equal(g.hooksLeft, beforeTap - 1);

  // 等回到 SWING
  while (g.claw.state !== 'SWING') pump(g, 0.05);

  // 抓到 star（金钩牌）立刻 hooksLeft += 2 且不占 7 格槽
  const star = new PondItem('star', 187, 320, 13);
  star.driftAmp = 0;
  g.items = [star];
  const beforeStar = g.hooksLeft;
  Object.assign(g.claw, { state: 'DROP', x: 187, y: CONFIG.clawHomeY, aimX: null });
  let guard = 0;
  while (g.claw.state !== 'SWING' && guard++ < 400) g.step(FRAME);
  assert.equal(g.hooksLeft, beforeStar + 2, '限钩关抓到 star 立刻 +2 钩');
  assert.ok(g.tray.every(s => s === null), 'star 不占 7 格槽');
  assert.equal(star.state, 'gone');

  // refundHook() 返还 1 钩（非限钩关无效）
  const beforeRefund = g.hooksLeft;
  g.refundHook();
  assert.equal(g.hooksLeft, beforeRefund + 1);

  const normal = makeGame(102).g;
  normal.startLevel(0);
  assert.equal(normal.isHookLimited, false);
  const normalHooks = normal.hooksLeft;
  normal.refundHook();
  assert.equal(normal.hooksLeft, normalHooks, '非限钩关 refundHook 不改 hooksLeft');
});

/* =================== 2. 限钩模式折算、星级与复活 =================== */

test('限钩模式折算：2连胜+2钩、连败2次+4钩、准备卡time+3钩并置usedAnyAid、金色时刻+1钩', () => {
  // 2 连胜开局 +2 钩
  const { g } = makeGame(103);
  g.startLevel(6);
  const baseHooks = g.hooksMax;

  // 通过实际通关 1 次、2 次累计连胜（避免中途重开触发 abandonRun 清零连胜）
  (g as unknown as { endWin(): void }).endWin();
  g.startLevel(6);
  assert.equal(g.hooksMax, baseHooks, '1 连胜不加钩');

  (g as unknown as { endWin(): void }).endWin();
  g.startLevel(6);
  assert.equal(g.hooksMax, baseHooks + 2, '2 连胜起开局 +2 钩');
  assert.equal(g.hooksLeft, baseHooks + 2);

  // 连败 2 次开局 +4 钩
  const gLose = makeGame(104).g;
  gLose.startLevel(6);
  (gLose as unknown as { endFail(r: string): void }).endFail('hooks');
  gLose.startLevel(6);
  assert.equal(gLose.hooksMax, baseHooks, '连败 1 次不加钩');
  (gLose as unknown as { endFail(r: string): void }).endFail('hooks');
  gLose.startLevel(6);
  assert.equal(gLose.eased, true);
  assert.equal(gLose.hooksMax, baseHooks + 4, '同一关连败 2 次开局 +4 钩');
  assert.equal(gLose.hooksLeft, baseHooks + 4);

  // 局前准备卡 time: true 在限钩关 +3 钩且置 usedAnyAid = true
  const gPrep = makeGame(105).g;
  gPrep.coins = BOOSTS.time.price;
  gPrep.openPrep(6);
  assert.equal(gPrep.togglePrepBoost('time'), true);
  gPrep.confirmPrep();
  assert.equal(gPrep.hooksMax, baseHooks + 3, '准备卡 time 在限钩关 +3 钩');
  assert.equal(gPrep.hooksLeft, baseHooks + 3);
  assert.equal(gPrep.usedAnyAid, true);

  // golden 金色时刻在限钩关每消一组金光团子 +1 钩
  const gGold = makeGame(106).g;
  gGold.forceMod = 'golden';
  gGold.startLevel(6);
  gGold.checkGoal = () => {};
  const goldId = gGold.goldenId!;
  const otherId = (Object.keys(gGold.level.dolls) as ItemId[]).find(id => id !== goldId && (gGold.level.dolls[id as keyof typeof gGold.level.dolls] ?? 0) > 0)!;
  const h0 = gGold.hooksLeft;
  elimOnce(gGold, goldId);
  assert.equal(gGold.hooksLeft, h0 + 1, '金光团子消除 +1 钩');
  elimOnce(gGold, otherId);
  assert.equal(gGold.hooksLeft, h0 + 1, '非金光团子消除不加钩');
});

test('限钩模式结算：剩余钩数奖励分 hooksLeft*40，三星评定按剩余钩数占比（普通25% / Boss18%）', () => {
  // 普通限钩关：1 星 (<10%)、2 星 (>=10%)、3 星 (>=25%)
  for (const [ratio, expectedStars] of [
    [0, 1],
    [0.099, 1],
    [0.10, 2],
    [0.249, 2],
    [0.25, 3],
  ]) {
    const { g } = makeGame(107);
    g.startLevel(6);
    g.score = 500;
    g.hooksMax = 20;
    g.hooksLeft = Math.round(g.hooksMax * ratio * 1000) / 1000;
    // 对边界 0.099 / 0.249 等非整数，用小数直接测比率阈值；整数测奖励分
    (g as unknown as { endWin(): void }).endWin();
    assert.equal(g.winStars, expectedStars, `普通限钩关剩余比例 ${ratio} 应为 ${expectedStars} 星`);
  }

  // 剩余钩数奖励分 = hooksLeft * 40
  const { g: gScore } = makeGame(108);
  gScore.startLevel(6);
  gScore.score = 1200;
  gScore.hooksLeft = 7;
  (gScore as unknown as { endWin(): void }).endWin();
  assert.equal(gScore.winScore, 1200 + 7 * 40, '剩余钩数奖励分 = hooksLeft * 40');

  // Boss 限钩关：>= 18% 为 3 星
  for (const [ratio, expectedStars] of [
    [0.179, 2],
    [0.18, 3],
  ]) {
    const { g } = makeGame(109);
    g.startLevel(6);
    g.level.kind = 'boss';
    g.hooksMax = 20;
    g.hooksLeft = g.hooksMax * ratio;
    (g as unknown as { endWin(): void }).endWin();
    assert.equal(g.winStars, expectedStars, `Boss 限钩关剩余比例 ${ratio} 应为 ${expectedStars} 星`);
  }
});

test('限钩模式复活：耗尽续 5 钩，满槽免费消一组并保留高于保底值的剩余钩数', () => {
  // 1) 钩数耗尽 → 等最后一钩落地后才失败；revive() 续 +5 钩且 usedAnyAid = true
  const { g } = makeGame(110);
  g.startLevel(6);
  g.items = [];
  g.hooksLeft = 1;
  assert.equal(g.tap(), true);
  assert.equal(g.hooksLeft, 0);
  assert.equal(g.scene, 'play', '刚放钩还在下落中不提前失败');
  g.step(FRAME);
  assert.equal(g.scene, 'play', '钩子仍在忙碌时不判负');
  while (g.claw.state !== 'SWING') g.step(FRAME);
  // 回到 SWING 后无忙碌钩/投递/危机/庆祝 → 失败
  pump(g, 0.05);
  assert.equal(g.scene, 'fail');
  assert.equal(g.failReason, 'hooks');
  assert.equal(g.usedAnyAid, false);

  assert.equal(g.revive(), true);
  assert.equal(g.scene, 'play');
  assert.equal(g.hooksLeft, 5, 'hooks 失败复活续 +5 钩');
  assert.equal(g.usedAnyAid, true);

  // 2) 危机时刻即使 hooksLeft === 0 也不直接判 hooks 失败，超时才判 full
  const gCrisis = makeGame(111).g;
  gCrisis.startLevel(6);
  ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'bear', 'strawberry'].forEach((id, i) => putTray(gCrisis, i, id as ItemId));
  gCrisis.hooksLeft = 0;
  gCrisis.crisisT = CONFIG.crisisTime;
  pump(gCrisis, 0.5);
  assert.equal(gCrisis.scene, 'play', '危机时刻不跳 hooks 失败');
  pump(gCrisis, CONFIG.crisisTime);
  assert.equal(gCrisis.scene, 'fail');
  assert.equal(gCrisis.failReason, 'full');

  // 3) 高于保底值时保留现有钩数。
  const gFull = makeGame(112).g;
  gFull.startLevel(6);
  ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'bear', 'strawberry'].forEach((id, i) => putTray(gFull, i, id as ItemId));
  gFull.hooksLeft = 6;
  (gFull as unknown as { endFail(r: string): void }).endFail('full');
  assert.equal(gFull.failReason, 'full');
  assert.equal(gFull.revive(), true);
  assert.equal(gFull.scene, 'play');
  assert.equal(gFull.tray.filter(Boolean).length, 5);
  assert.equal(gFull.groupsDone, 1);
  assert.equal(gFull.hooksLeft, 6, 'full 失败复活不加钩');
  assert.equal(gFull.usedAnyAid, true);
});

/* ===================== 3. 寻宝目标 (rescue) ===================== */

test('寻宝目标（Ch.2 第 14 关 idx=13）：深水区生成 treasure，拉顶计进度+300分不入槽，支持进度/差距与正交叠加', () => {
  assert.deepEqual(ITEMS.treasure, { kind: 'treasure', name: '大礼盒', weight: 1.85, score: 300 });

  const { g } = makeGame(201);
  g.startLevel(13);
  assert.equal(g.level.goal.type, 'rescue', '第 14 关 (idx=13) 为首次寻宝关');
  const treasures = g.items.filter(it => it.typeId === 'treasure');
  assert.equal(treasures.length, g.level.goal.n, '池塘生成 goal.n 只 treasure');
  assert.ok(treasures.every(it => it.y >= 420), `treasure 必须生成在深水区 y>=420（实际 ${treasures.map(t => t.y.toFixed(1)).join(',')}）`);

  // 清障锤不能敲掉 treasure
  assert.equal(g.useProp('hammer'), true);
  assert.equal(g.items.filter(it => it.typeId === 'treasure').length, g.level.goal.n, '清障锤不销毁大礼盒');

  // 钩中第 1 只拉到顶：rescueDone += 1、score += 300、不进 7 格槽
  const t0 = treasures[0];
  t0.lane = -1;
  t0.driftAmp = 0;
  t0.x = 187; t0.y = 450; t0.ax = 187; t0.ay = 450;
  g.items = [t0, ...treasures.slice(1)];
  const scoreBefore = g.score;
  Object.assign(g.claw, { state: 'DROP', x: 187, y: CONFIG.clawHomeY, aimX: null });
  let guard = 0;
  while (g.claw.state !== 'SWING' && guard++ < 800) g.step(FRAME);
  assert.equal(g.rescueDone, 1);
  assert.equal(g.score, scoreBefore + 300);
  assert.ok(g.tray.every(s => s === null), '大礼盒不进入 7 格槽');
  assert.equal(g.goalProgress().cur, 1);
  assert.equal(g.goalProgress().n, g.level.goal.n);

  // failGap() 反映寻宝进度
  const gap = g.failGap();
  assert.equal(gap.cur, 1);
  assert.equal(gap.n, g.level.goal.n);
  assert.equal(gap.gap, g.level.goal.n - 1);
  assert.ok(gap.text.includes(`${g.goalProgress().n - 1}`), gap.text);

  // 其余 treasure 拉到顶 → 达标进入过关收尾并结算 win
  for (const rem of treasures.slice(1)) {
    rem.lane = -1;
    rem.driftAmp = 0;
    rem.x = 187; rem.y = 450; rem.ax = 187; rem.ay = 450;
    Object.assign(g.claw, { state: 'DROP', x: 187, y: CONFIG.clawHomeY, aimX: null });
    let gd = 0;
    while (g.claw.state !== 'SWING' && g.clearT <= 0 && gd++ < 800) g.step(FRAME);
  }
  assert.equal(g.rescueDone, g.level.goal.n);
  assert.ok(g.clearT > 0, '寻宝全部完成进入庆祝收尾');
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.scene, 'win');
});

test('寻宝与限钩正交叠加 + Ch.2+ p=3/p=7 轮换与容错率校验', () => {
  // 校验 Ch.2~Ch.12 中 p=3 / p=7 均出现 rescue 与 hookLimit，且所有限钩关满足 >=25% 容错
  let sawRescue = false;
  let sawHookLimit = false;
  let sawOrthogonalRescueHookLimit = false;

  for (let idx = 0; idx < 150; idx++) {
    const lv = getLevelDef(idx);
    if (lv.goal.type === 'rescue') sawRescue = true;
    if ((lv.hookLimit ?? 0) > 0) {
      sawHookLimit = true;
      const minHooks = lv.goal.type === 'rescue' ? lv.goal.n
        : lv.goal.type === 'groups' || lv.goal.type === 'order' ? lv.goal.n * 3
        : lv.goal.n;
      assert.ok(
        lv.hookLimit! >= Math.ceil(minHooks * 1.25),
        `idx=${idx} 限钩 ${lv.hookLimit} 不足理论最低钩数 ${minHooks} 的 1.25 倍`,
      );
      if (lv.goal.type === 'rescue') sawOrthogonalRescueHookLimit = true;
    }
  }
  assert.ok(sawRescue, '存在寻宝关卡');
  assert.ok(sawHookLimit, '存在限钩关卡');
  assert.ok(sawOrthogonalRescueHookLimit, '存在寻宝与限钩正交叠加关卡');

  // 找一关寻宝+限钩正交叠加关卡实跑验证
  const orthoIdx = LEVELS.findIndex(lv => lv.goal.type === 'rescue' && (lv.hookLimit ?? 0) > 0);
  assert.ok(orthoIdx >= 10, '前 100 关应有寻宝+限钩正交关');
  const { g } = makeGame(202);
  g.startLevel(orthoIdx);
  assert.equal(g.isHookLimited, true);
  assert.equal(g.level.goal.type, 'rescue');
  const treasures = g.items.filter(it => it.typeId === 'treasure');
  assert.equal(treasures.length, g.level.goal.n);
  // 清空挡在礼盒上方的其余物品，隔离验证寻宝+限钩正交抓取流程
  g.items = treasures;
  for (const t of treasures) {
    t.lane = -1;
    t.driftAmp = 0;
    t.x = 187; t.y = 450; t.ax = 187; t.ay = 450;
    assert.equal(g.tap(), true);
    g.claw.x = 187;
    g.claw.aimX = null;
    while (g.claw.state !== 'SWING' && g.clearT <= 0) g.step(FRAME);
  }
  assert.ok(g.clearT > 0);
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.scene, 'win');
});

/* ================= 4. 局前第 3 槽 aim 与 usedAnyAid ================= */

test('局前第 3 槽 aim：配置正确，开局前 5 钩精准虚线递增递减，usedAnyAid 追踪全部助力行为', () => {
  assert.deepEqual(BOOST_IDS, ['time', 'wild', 'aim']);
  assert.deepEqual(BOOSTS.aim, { name: '精准虚线', price: 50, desc: '前 5 钩显示落点虚线' });

  // 不选加成开局：aimGuideLeft === 0, usedAnyAid === false
  const { g } = makeGame(301);
  g.openPrep(3);
  g.confirmPrep();
  assert.equal(g.aimGuideLeft, 0);
  assert.equal(g.usedAnyAid, false);

  // 勾选 aim: true 开局：aimGuideLeft === 5, usedAnyAid === true，每次放钩递减至 0
  const gAim = makeGame(302).g;
  gAim.coins = BOOSTS.aim.price;
  gAim.openPrep(3);
  assert.equal(gAim.togglePrepBoost('aim'), true);
  assert.equal(gAim.prepCost(), 50);
  gAim.confirmPrep();
  assert.equal(gAim.coins, 0);
  assert.equal(gAim.aimGuideLeft, 5);
  assert.equal(gAim.usedAnyAid, true);

  gAim.items = [];
  for (let expected = 4; expected >= 0; expected--) {
    assert.equal(gAim.tap(), true);
    assert.equal(gAim.aimGuideLeft, expected, `第 ${5 - expected} 钩后剩余 aimGuideLeft=${expected}`);
    assert.equal(gAim.tap(), false, '钩子忙时再点不扣 aimGuideLeft');
    assert.equal(gAim.aimGuideLeft, expected);
    while (gAim.claw.state !== 'SWING') pump(gAim, 0.05);
  }
  // 第 6 钩不会变负
  assert.equal(gAim.tap(), true);
  assert.equal(gAim.aimGuideLeft, 0);

  // 使用任一局内道具置 usedAnyAid = true
  for (const propId of ['power', 'shuffle', 'undo', 'wand', 'hammer'] as PropId[]) {
    const gp = makeGame(303).g;
    gp.startLevel(3);
    gp.props = { power: 1, shuffle: 1, undo: 1, wand: 1, hammer: 1 };
    if (propId === 'undo') putTray(gp, 0, 'cat');
    assert.equal(gp.usedAnyAid, false);
    assert.equal(gp.useProp(propId), true, `${propId} 应使用成功`);
    assert.equal(gp.usedAnyAid, true, `使用局内道具 ${propId} 后 usedAnyAid 必须为 true`);
  }

  // 复活也置 usedAnyAid = true；重开无加成局时清零
  const gRev = makeGame(304).g;
  gRev.startLevel(3);
  assert.equal(gRev.usedAnyAid, false);
  (gRev as unknown as { endFail(r: string): void }).endFail('time');
  assert.equal(gRev.revive(), true);
  assert.equal(gRev.usedAnyAid, true);
  gRev.startLevel(3);
  assert.equal(gRev.usedAnyAid, false, '开新局无加成时 usedAnyAid 重置为 false');
});

test('C1 回归：限钩关最后一钩槽满失败后不提示挪一挪，复活续 +5 钩且推进 60 帧保持 play', () => {
  const { g } = makeGame(401);
  g.startLevel(6);
  assert.equal(g.isHookLimited, true);
  g.props = { ...g.props, wand: 0, undo: 2 };

  // 先在槽里放 6 只互不凑三的团子
  (['cat', 'cat', 'rabbit', 'rabbit', 'bear', 'bear'] as ItemId[]).forEach((id, i) => putTray(g, i, id));

  // 池塘只留 1 只不匹配的第 7 只团子在钩子正下方，剩余 1 钩抓起它
  const seventh = new PondItem('strawberry', 187, 320, 20);
  seventh.driftAmp = 0;
  g.items = [seventh];
  g.hooksLeft = 1;
  Object.assign(g.claw, { x: 187, aimX: null, swingDir: 1 });
  assert.equal(g.tap(), true);
  assert.equal(g.hooksLeft, 0);

  // 推进到入槽触发槽满危机
  let guard = 0;
  while (g.crisisT <= 0 && guard++ < 600) g.step(FRAME);
  assert.ok(g.crisisT > 0, '第 7 只入槽后应进入槽满危机时刻');

  // 危机倒计时耗尽 → 判 full 失败
  pump(g, CONFIG.crisisTime + 0.05);
  assert.equal(g.scene, 'fail');
  assert.equal(g.failReason, 'full');
  assert.equal(g.hooksLeft, 0);

  // 余钩为 0 时 rescueProp() 不应返回 'undo'，且不能消耗 undo 回到 0 钩下一帧暴毙
  assert.notEqual(g.rescueProp(), 'undo', '0 钩满槽失败不可提示挪一挪');
  assert.equal(g.rescueProp(), null);
  assert.equal(g.useProp('undo'), false, '0 钩满槽失败不可使用挪一挪');
  assert.equal(g.props.undo, 2, 'undo 道具数量不应被消耗');

  // 池里已无可匹配团子，移走 3 只并续 5 钩。
  assert.equal(g.revive(), true);
  assert.equal(g.scene, 'play');
  assert.equal(g.hooksLeft, CONFIG.reviveHooks);
  assert.equal(g.tray.filter(Boolean).length, 4);
  assert.equal(g.items.filter(it => it.state === 'moving').length, 3);
  Array.from({ length: 60 }).forEach(() => g.step(FRAME));
  assert.equal(g.scene, 'play', '复活后推进 60 帧应保持在 play，不可因 0 钩暴毙');
  assert.equal(g.hooksLeft, 5);
});
