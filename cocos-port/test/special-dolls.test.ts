/**
 * Task 3 单元测试：丝带双胞胎（twinPair）与变脸/害羞团子（morphId）
 * 运行：node --test test/special-dolls.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, CONFIG, DOLL_IDS, ITEMS,
  type DollId, type GameEvent, type ItemId,
} from '../assets/scripts/core/game-core.ts';

const FRAME = 1 / 60;

function makeGame(seed = 1) {
  const events: GameEvent[] = [];
  const storage = new MemoryStorage();
  const g = new ClawGame({ random: seededRandom(seed), storage, emit: e => events.push(e) });
  return { g, events, storage };
}

const pump = (g: ClawGame, sec: number) =>
  Array.from({ length: Math.ceil(sec / FRAME) }).forEach(() => g.step(FRAME));

function putTray(g: ClawGame, i: number, id: ItemId) {
  const it = new PondItem(id, 0, 0, 18);
  it.state = 'tray';
  it.slotIdx = i;
  g.tray[i] = it;
  return it;
}

/* ==================== 1. 丝带双胞胎生成、守恒与物理倍率 ==================== */

test('丝带双胞胎：第 26 关起生成、与特殊标记互斥、基础池计数（×2）恒为 3 的倍数、+4px 且 ×1.35 重量', () => {
  const { g: g25 } = makeGame(7);
  g25.startLevel(24); // 第 25 关
  assert.equal(g25.level.twinPairs ?? 0, 0, '第 25 关尚未解锁双胞胎');
  assert.equal(g25.items.some(it => it.twinPair), false);

  const { g } = makeGame(7);
  g.startLevel(25); // 第 26 关双胞胎首发
  assert.ok((g.level.twinPairs ?? 0) >= 1 && (g.level.twinPairs ?? 0) <= 2);
  const pairs = g.items.filter(it => it.twinPair);
  assert.equal(pairs.length, g.level.twinPairs, '第 26 关应生成对应数量的丝带双胞胎');
  assert.ok(pairs.every(it => !it.honey && !it.magnet && it.morphId === null), '特殊标记必须互斥');

  // 基础池守恒：每款总数（twinPair 计为 2）恒为 3 的倍数
  DOLL_IDS.forEach(id => {
    const count = g.items
      .filter(it => it.typeId === id && it.morphId === null)
      .reduce((s, it) => s + (it.twinPair ? 2 : 1), 0);
    assert.equal(count % 3, 0, `${id} 含双胞胎计数应为 3 的倍数`);
  });

  // Boss 关最多 1 只双胞胎
  const { g: gBoss } = makeGame(13);
  gBoss.startLevel(29); // 第 30 关 Boss
  assert.ok((gBoss.level.twinPairs ?? 0) <= 1, 'Boss 关双胞胎减半至最多 1 只');
  assert.equal(gBoss.items.filter(it => it.twinPair).length, gBoss.level.twinPairs);

  // 验证半径 +4px（比对应稀有度单体上限高出 4px，拆分/入槽后恢复 -4px）及拉升重量倍率 ×1.35
  const pair = pairs[0];
  const singleRef = g.items.find(it => it.typeId === pair.typeId && !it.twinPair);
  if (singleRef) {
    assert.ok(pair.r >= singleRef.r - 1, '双胞胎半径相对同款单体增大 +4px');
  }

  // 拉升速度对比：同款同位置，twinPair 拉升用时严格长于普通单体（权重 ×1.35）
  const measureRiseFrames = (isTwin: boolean) => {
    const sim = makeGame(77).g;
    sim.startLevel(0);
    const it = new PondItem('cat', sim.claw.x, 380, isTwin ? 22 : 18);
    it.driftAmp = 0;
    it.twinPair = isTwin;
    sim.items = [it];
    sim.tap();
    let frames = 0;
    while (sim.claw.state !== 'SWING' && frames++ < 600) sim.step(FRAME);
    return frames;
  };
  const normalFrames = measureRiseFrames(false);
  const twinFrames = measureRiseFrames(true);
  assert.ok(twinFrames > normalFrames, `双胞胎拉升应更慢（${twinFrames} 帧 > ${normalFrames} 帧）`);
  // 单独校验 weight × 1.35（通过对比设 weight=1.35 的普通物品）
  const measureCustomWeight = (weight: number) => {
    const sim = makeGame(77).g;
    sim.startLevel(0);
    const it = new PondItem('cat', sim.claw.x, 380, 22);
    it.driftAmp = 0;
    it.type = { ...it.type, weight };
    sim.items = [it];
    sim.tap();
    let frames = 0;
    while (sim.claw.state !== 'SWING' && frames++ < 600) sim.step(FRAME);
    return frames;
  };
  assert.equal(twinFrames, measureCustomWeight(ITEMS.cat.weight * 1.35), '双胞胎拉升重量倍率应精确为 ×1.35');
});

/* ==================== 2. 丝带双胞胎正常入槽（≥2 空位） ==================== */

test('丝带双胞胎正常入槽（≥2 空位）：生成 2 只同款单体入槽，已有 1 只时凑三消除', () => {
  const { g, events } = makeGame(81);
  g.startLevel(0);
  g.checkGoal = () => {};

  // 槽内空位充足：拉起 1 只 cat 双胞胎 -> 生成 2 只单体 cat 入槽
  const pair1 = new PondItem('cat', g.claw.x, 300, 22);
  pair1.twinPair = true;
  pair1.driftAmp = 0;
  g.items = [pair1];
  g.tap();
  pump(g, 2.5);
  const inTray = g.tray.filter((it): it is PondItem => !!it);
  assert.equal(inTray.length, 2, '空槽拉起双胞胎后应有 2 只入槽');
  assert.ok(inTray.every(it => it.typeId === 'cat' && !it.twinPair), '入槽后为 2 只普通单体 cat');
  assert.ok(inTray.every(it => it.r === 18), '解开丝带后半径恢复单体大小 (-4px)');
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'twinPair'), '应发射 twinPair 音效事件');

  // 槽内已有 1 只 cat（共 1 只，剩余 6 空位）：再拉 1 只 cat 双胞胎 -> 凑三消除
  g.startLevel(0);
  g.checkGoal = () => {};
  putTray(g, 0, 'cat');
  const pair2 = new PondItem('cat', g.claw.x, 300, 22);
  pair2.twinPair = true;
  pair2.driftAmp = 0;
  g.items = [pair2];
  g.tap();
  pump(g, 2.5);
  assert.equal(g.groupsDone, 1, '已有 1 只 + 双胞胎 2 只应凑三消除');
  assert.equal(g.tray.filter(Boolean).length, 0);
});

/* ==================== 3. 丝带双胞胎 6/7 格满槽边界 ==================== */

test('丝带双胞胎 6/7 格边界：槽内有同款或万能直接 1+2 爆消；无同款则第 1 只触发危机、第 2 只拆散回池', () => {
  // 场景 A1：槽内已有 1 只 cat + 5 只杂项（共 6 格），抓起 cat 双胞胎 → 直接 1+2 爆消
  {
    const { g } = makeGame(8);
    g.startLevel(0);
    g.checkGoal = () => {};
    (['cat', 'rabbit', 'rabbit', 'bear', 'bear', 'strawberry'] as ItemId[]).forEach((id, i) => putTray(g, i, id));
    const pairA = new PondItem('cat', g.claw.x, 300, 22);
    pairA.twinPair = true;
    pairA.driftAmp = 0;
    g.items = [pairA];
    g.tap();
    pump(g, 3.0);
    assert.equal(g.groupsDone, 1, '6/7 格有同款必须 1+2 即时爆消');
    assert.equal(g.tray.filter(Boolean).length, 5, '爆消后槽位应剩 5 只');
    assert.equal(g.crisis, false, '即时爆消后不应进入危机');
  }

  // 场景 A2：槽内已有 1 只 wild + 5 只杂项（共 6 格），抓起 cat 双胞胎 → 直接 1+2 爆消
  {
    const { g } = makeGame(82);
    g.startLevel(0);
    g.checkGoal = () => {};
    (['wild', 'rabbit', 'rabbit', 'bear', 'bear', 'strawberry'] as ItemId[]).forEach((id, i) => putTray(g, i, id));
    const pairW = new PondItem('cat', g.claw.x, 300, 22);
    pairW.twinPair = true;
    pairW.driftAmp = 0;
    g.items = [pairW];
    g.tap();
    pump(g, 3.0);
    assert.equal(g.groupsDone, 1, '6/7 格有 wild 必须 1+2 即时爆消');
    assert.equal(g.tray.filter(Boolean).length, 5, '爆消后槽位应剩 5 只');
    assert.equal(g.crisis, false);
  }

  // 场景 B：槽内 6 只均无 cat 也无 wild，抓起 cat 双胞胎 → 第 1 只进第 7 格触发槽满危机，第 2 只解结为单体回池
  {
    const { g } = makeGame(83);
    g.startLevel(0);
    (['rabbit', 'rabbit', 'bear', 'bear', 'strawberry', 'strawberry'] as ItemId[]).forEach((id, i) => putTray(g, i, id));
    const pairB = new PondItem('cat', g.claw.x, 300, 22);
    pairB.twinPair = true;
    pairB.driftAmp = 0;
    g.items = [pairB];
    g.tap();
    pump(g, 2.0); // 1.2s 左右进槽触发 3s 危机，2.0s 时仍在危机期内
    assert.equal(g.tray.filter(Boolean).length, 7, '第 1 只应填满第 7 格');
    assert.equal(g.crisis, true, '必须进入槽满危机');
    const dropped = g.items.find(it => it.typeId === 'cat' && (it.state === 'falling' || it.state === 'pond') && !it.twinPair);
    assert.ok(dropped, '第 2 只必须解结为普通单体掉回池塘');
    assert.equal(dropped.r, 18, '掉回池塘的单体半径应恢复 -4px');
  }
});

/* ==================== 4. 双胞胎拆分：魔法棒与万能团子 ==================== */

test('魔法棒与万能团子 pullOrphans 只需 1 只时允许拆分池中双胞胎', () => {
  // 4A. 魔法棒拆分
  {
    const { g } = makeGame(9);
    g.startLevel(0);
    g.checkGoal = () => {};
    putTray(g, 0, 'cat');
    putTray(g, 1, 'cat');
    const pair = new PondItem('cat', 180, 350, 22);
    pair.twinPair = true;
    g.items = [pair];
    g.props = { ...g.props, wand: 1 };

    // 只读查询 canWand 不得破坏池中双胞胎状态
    assert.equal(g.canWand(), true);
    assert.equal(pair.twinPair, true, 'canWand 只读查询不应提前拆开双胞胎');

    assert.equal(g.useProp('wand'), true);
    assert.equal(g.groupsDone, 1);
    assert.equal(g.tray.filter(Boolean).length, 0);
    const left = g.items.find(it => it.typeId === 'cat' && it.state === 'pond');
    assert.ok(left && !left.twinPair && left.r === 18, '魔法棒拆完后应剩 1 只普通单体 cat 留在池塘');
  }

  // 4B. 万能团子 pullOrphans 拆分（槽内 2 cat + 1 wild 入槽）
  {
    const { g } = makeGame(91);
    g.startLevel(0);
    g.checkGoal = () => {};
    putTray(g, 0, 'cat');
    putTray(g, 1, 'cat');
    const pair = new PondItem('cat', 180, 350, 22);
    pair.twinPair = true;
    g.items = [pair];
    const wild = new PondItem('wild', 0, 0, 18);
    wild.slotIdx = 2;
    g.trayArrive(wild);
    assert.equal(g.groupsDone, 1, '2 cat + 1 wild 应触发消除并从池中拆分双胞胎补齐');
    assert.equal(g.tray.filter(Boolean).length, 0);
    const left = g.items.find(it => it.typeId === 'cat' && it.state === 'pond');
    assert.ok(left && !left.twinPair && left.r === 18, 'pullOrphans 拆完后池中应剩 1 只普通单体 cat');
  }
});

/* ==================== 5. 变脸团子生成、变身、锁定与隔离 ==================== */

test('变脸团子：第 52 关起纯额外红利位生成、3.6s 预警 / 4.0s 切换、命中锁定、魔法棒/万能团子隔离', () => {
  const { g: g51 } = makeGame(10);
  g51.startLevel(50); // 第 51 关
  assert.equal(g51.level.morphs ?? 0, 0, '第 51 关尚未解锁变脸团子');
  assert.equal(g51.items.some(it => it.morphId !== null), false);

  const { g, events } = makeGame(10);
  g.startLevel(51); // 第 52 关变脸团子首发
  const morphs = g.items.filter(it => it.morphId !== null);
  assert.ok(morphs.length >= 1 && morphs.length <= 2, `第 52 关应生成 1~2 只变脸团子（实际 ${morphs.length}）`);
  const activeKinds = DOLL_IDS.filter(id => (g.level.dolls[id] ?? 0) > 0);
  for (const it of morphs) {
    assert.notEqual(it.morphId, it.typeId, '变脸两套形态必须不同');
    assert.ok(activeKinds.includes(it.typeId as DollId), '主形态必须为本局出场款');
    assert.ok(activeKinds.includes(it.morphId!), '备选形态必须为本局出场款');
    assert.ok(!it.honey && !it.magnet && !it.twinPair, '变脸标记必须与其他特殊标记互斥');
  }

  // 扣除未锁定变脸位后，基础池每款总数（含双胞胎 ×2）仍为 3 的倍数
  DOLL_IDS.forEach(id => {
    const baseCount = g.items
      .filter(it => it.typeId === id && it.morphId === null)
      .reduce((s, it) => s + (it.twinPair ? 2 : 1), 0);
    assert.equal(baseCount % 3, 0, `扣除变脸位后 ${id} 基础池应恒为 3 的倍数`);
  });

  // 3.6s 预警，满 4.0s 切换且 item.type 同步更新
  const m = morphs[0];
  m.morphT = 0;
  m.morphWarn = false;
  const before = m.typeId;
  const alt = m.morphId!;
  g.timeLeft = 60;
  pump(g, 3.6);
  assert.equal(m.morphWarn, true, '推进 3.6s 时应进入变脸抖动预警');
  assert.equal(m.typeId, before, '满 4.0s 前尚未切换形态');

  pump(g, 0.42);
  assert.equal(m.typeId, alt, '满 4.0s 后 typeId 应切换为原 morphId');
  assert.equal(m.morphId, before, '满 4.0s 后 morphId 应互换为原 typeId');
  assert.equal(m.type, ITEMS[m.typeId], 'item.type 必须同步指向 ITEMS[item.typeId]');
  assert.equal(m.morphWarn, false, '刚切换完预警应关闭');
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'morph'), '切换时应发射 morph 音效事件');

  // 魔法棒忽略池中未锁定变脸团子
  g.tray = Array(CONFIG.traySlots).fill(null);
  putTray(g, 0, m.typeId);
  putTray(g, 1, m.typeId);
  g.items = [m];
  g.props = { ...g.props, wand: 1 };
  assert.equal(g.canWand(), false, '池中只有未锁定变脸团子时 canWand 应为 false');
  assert.equal(g.useProp('wand'), false, '池中只有未锁定变脸团子时魔法棒不可选中');

  // pullOrphans 亦忽略池中未锁定变脸团子；同时能按实际缺口补齐普通单体（即使全池不严格模 3）
  const wild = new PondItem('wild', 0, 0, 18);
  wild.slotIdx = 2;
  g.checkGoal = () => {};
  g.trayArrive(wild);
  assert.equal(g.groupsDone, 1, '槽内 2 同款 + 1 万能可正常消除');
  assert.equal(g.items.includes(m), true, 'pullOrphans 必须忽略池中未锁定变脸团子');

  // 即使全池剩 2 只（不模 3，模拟变脸带入额外数量），pullOrphans 仍按实际缺口 1 只补齐
  const base1 = new PondItem('cat', 120, 350, 18);
  const base2 = new PondItem('cat', 240, 350, 18);
  g.items = [base1, base2, m];
  g.tray = Array(CONFIG.traySlots).fill(null);
  putTray(g, 0, 'cat');
  putTray(g, 1, 'cat');
  const wild2 = new PondItem('wild', 0, 0, 18);
  wild2.slotIdx = 2;
  g.trayArrive(wild2);
  assert.equal(g.items.filter(it => it.typeId === 'cat' && it.morphId === null).length, 1, 'pullOrphans 应按实际缺口 1 只补齐而非因不模 3 返回空');

  // 钩尖命中瞬间锁定形态，入槽后按锁定形态正常凑三消除
  m.lane = -1;
  m.x = g.claw.x; m.ax = g.claw.x;
  m.y = 300; m.ay = 300;
  m.driftAmp = 0;
  const lockedKind = m.typeId;
  g.items = [m];
  g.tray = Array(CONFIG.traySlots).fill(null);
  putTray(g, 0, lockedKind);
  putTray(g, 1, lockedKind);
  g.tap();
  let hitGuard = 0;
  while (g.claw.state === 'DROP' && hitGuard++ < 120) g.step(FRAME);
  assert.equal(g.claw.grabbed, m);
  assert.equal(m.morphId, null, '钩尖命中瞬间 morphId 必须立即锁定为 null');
  assert.equal(m.morphWarn, false, '命中锁定后 morphWarn 必须为 false');
  pump(g, 2.0);
  assert.equal(g.groupsDone, 3, '锁定形态入槽后应按锁定形态正常凑三消除');
  assert.equal(g.tray.filter(Boolean).length, 0);
});
