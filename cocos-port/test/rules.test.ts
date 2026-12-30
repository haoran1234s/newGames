/**
 * 章节规则单元测试：规则表、传送带、冰面、夜晚、双钩
 * 运行：node --test test/   （Node 24 直接执行 TypeScript）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, CONFIG, LEVELS, LEVEL_RULES, RULE_CFG, RULE_IDS, DOLL_IDS,
  CHAPTER_LEVELS, CHAPTER_BLUEPRINTS, RULE_PAIR_BLACKLIST,
  ruleLv, type GameEvent, type LevelRule, type ItemId, type LotusLeaf,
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

/** 按帧推进 sec 秒（倒计时保持充足，避免超时打断） */
const pump = (g: ClawGame, sec: number) => Array.from({ length: Math.ceil(sec / FRAME) }).forEach(() => {
  g.timeLeft = Math.max(g.timeLeft, 30);
  g.step(FRAME);
});

/** 用指定规则开一关 */
function startRule(g: ClawGame, idx: number, rules: LevelRule[]) {
  g.forceMod = null;
  g.forceRule = rules;
  g.startLevel(idx);
}

/** 新建一只定身物品 */
function still(id: ItemId, x: number, y: number, r = 18) {
  const it = new PondItem(id, x, y, r);
  it.driftAmp = 0;
  return it;
}

/** 每款团子总数都是 3 的倍数 */
const tripled = (g: ClawGame) => DOLL_IDS.every(id => g.items.filter(it => it.typeId === id).length % 3 === 0);

/* ================================ 规则表 ================================ */

test('规则表：第 1 章没有规则，第 2~7 章各一条锯齿波强度、Boss 开变化，第 8~10 章组合无黑名单', () => {
  assert.equal(LEVEL_RULES.length, LEVELS.length);
  LEVEL_RULES.slice(0, CHAPTER_LEVELS).forEach((rs, i) => assert.equal(rs.length, 0, `第 ${i + 1} 关没有规则`));
  RULE_IDS.forEach((id, k) => {
    const start = (k + 1) * CHAPTER_LEVELS;
    const ch = LEVEL_RULES.slice(start, start + CHAPTER_LEVELS);
    assert.ok(ch.every(rs => rs.length === 1 && rs[0].id === id), `第 ${k + 2} 章全是 ${id}`);
    assert.equal(ch[0][0].lv, 1);
    assert.equal(ch[4][0].lv, 2);
    assert.equal(ch[5][0].lv, 1);
    assert.equal(ch[8][0].lv, 3);
    assert.equal(ch[9][0].lv, 3);
    assert.deepEqual(ch.map(rs => rs[0].boss), [false, false, false, false, false, false, false, false, false, true]);
  });
  // 第 8 章：单规则；第 9~10 章：不含黑名单
  const ch8 = LEVEL_RULES.slice(7 * CHAPTER_LEVELS, 8 * CHAPTER_LEVELS);
  assert.ok(ch8.every(rs => rs.length === 1 && CHAPTER_BLUEPRINTS[7].rules.includes(rs[0].id)));
  const ch9to10 = LEVEL_RULES.slice(8 * CHAPTER_LEVELS, 10 * CHAPTER_LEVELS);
  assert.ok(ch9to10.every(rs => rs.length >= 1 && rs.length <= 2));
  assert.ok(ch9to10.every(rs => {
    if (rs.length < 2) return true;
    const ids = rs.map(r => r.id);
    return !RULE_PAIR_BLACKLIST.some(([a, b]) => ids.includes(a) && ids.includes(b));
  }), '第 9~10 章绝不出现黑名单组合');
  assert.equal(LEVEL_RULES[99].some(r => r.boss), true, '第 100 关 Boss 开启规则变化');
});

test('常规章节规则关不出随机词条；每日挑战没有规则、照常出词条', () => {
  const { g } = makeGame(3);
  [10, 12, 24, 38, 52, 69].forEach(i => {
    g.startLevel(i);
    assert.ok(g.rules.length > 0, `第 ${i + 1} 关有规则`);
    assert.equal(g.mod, null, `第 ${i + 1} 关没有词条`);
  });
  g.startDaily();
  assert.equal(g.rules.length, 0, '每日挑战没有规则');
  assert.notEqual(g.mod, null, '每日挑战照常出词条');
});

test('连败保护：规则强度降 1 级、Boss 变化关闭', () => {
  const { g } = makeGame(4);
  const boss = 19;   // 第 20 关：传送带 3 级 + Boss
  g.startLevel(boss);
  assert.deepEqual(g.rules, [{ id: 'belt', lv: 3, boss: true }]);
  g['endFail']('time');
  g.startLevel(boss);
  g['endFail']('time');
  g.startLevel(boss);
  assert.equal(g.eased, true);
  assert.deepEqual(g.rules, [{ id: 'belt', lv: 2, boss: false }]);
});

test('规则卡：本章第一次见到规则时 ruleFirst 为真，记进存档后不再提示', () => {
  const { g, storage } = makeGame(5);
  g.startLevel(10);
  assert.equal(g.ruleFirst, true);
  assert.deepEqual(g.rulesSeen, ['belt']);
  g.startLevel(11);
  assert.equal(g.ruleFirst, false, '同一条规则第二次不再提示');
  // 旧存档 / 坏存档：没有记录时正常初始化
  storage.setItem('tt_rules_seen', '{坏数据');
  assert.deepEqual(g.rulesSeen, []);
});

/* ================================ 传送带 ================================ */

test('传送带：物品都排在水道上，沿水道流动，流出一侧后从另一侧回来', () => {
  const { g } = makeGame(11);
  startRule(g, 7, [{ id: 'belt', lv: 2, boss: false }]);
  const lanes = g.beltLanes;
  assert.equal(lanes.length, ruleLv({ id: 'belt', lv: 2, boss: false }, RULE_CFG.belt.lanes));
  assert.ok(g.items.every(it => it.lane >= 0 && it.lane < lanes.length), '每只都在水道上');
  assert.ok(tripled(g));
  const it = g.items[0];
  const dir = g.beltDirs[it.lane];
  const x0 = it.ax;
  pump(g, 0.5);
  if (it.state === 'pond') {
    const moved = it.ax - x0;
    // 没有绕圈时，位移方向和水道流向一致
    if (Math.abs(moved) < 100) assert.ok(Math.sign(moved) === dir, '沿水道流向移动');
  }
  // 推进足够久，物品始终在水道一圈的范围内
  pump(g, 12);
  const { x0: lo } = g['beltLoop'] as { x0: number; len: number };
  const { len } = g['beltLoop'] as { x0: number; len: number };
  assert.ok(g.items.filter(x => x.state === 'pond').every(x => x.ax >= lo - 1e-6 && x.ax <= lo + len + 1e-6), '不越出一圈');
});

test('传送带：最上层水道按强度留出空隙', () => {
  const rule: LevelRule = { id: 'belt', lv: 3, boss: false };
  const { g } = makeGame(12);
  startRule(g, 8, [rule]);
  const { len } = g['beltLoop'] as { x0: number; len: number };
  const top = g.items.filter(it => it.lane === 0).map(it => it.ax).sort((a, b) => a - b);
  assert.ok(top.length >= 2);
  // 相邻（含首尾绕一圈）的最大间距应至少有一个空隙那么宽
  const gaps = top.map((x, i) => (i === 0 ? top[0] + len - top[top.length - 1] : x - top[i - 1]));
  assert.ok(Math.max(...gaps) >= RULE_CFG.belt.gapW, `最大间距 ${Math.max(...gaps).toFixed(1)} 够一个空隙`);
});

test('传送带 Boss：每隔 flipEvery 秒所有水道反向，反向前先预警', () => {
  const { g, events } = makeGame(13);
  startRule(g, 9, [{ id: 'belt', lv: 3, boss: true }]);
  const before = [...g.beltDirs];
  pump(g, RULE_CFG.belt.flipEvery - RULE_CFG.belt.flipWarn + 0.1);
  assert.ok(events.some(e => e.type === 'rule' && e.fx === 'beltWarn'), '先预警');
  assert.deepEqual(g.beltDirs, before, '预警时还没反向');
  pump(g, RULE_CFG.belt.flipWarn);
  assert.deepEqual(g.beltDirs, before.map(d => -d), '到点后全部反向');
});

test('传送带：上浮辅助让槽里需要的款换到上一条水道', () => {
  const { g } = makeGame(14);
  startRule(g, 7, [{ id: 'belt', lv: 2, boss: false }]);
  const deep = g.items.find(it => it.type.kind === 'doll' && it.lane === g.beltLanes.length - 1)!;
  // 让池里只剩它一只，水道上没有阻挡
  g.items = [deep];
  deep.lift = 1;
  pump(g, 0.2);
  assert.ok(deep.lane < g.beltLanes.length - 1, '需要的团子往上一条水道挪');
});

/* ================================ 冰面 ================================ */

/** 让钩子在 x 处从待机高度下落，直到它离开下落状态（或超过帧数） */
function dropAt(g: ClawGame, x: number, maxSec = 1.2) {
  Object.assign(g.claw, { x, y: CONFIG.clawHomeY, state: 'DROP', swingT: 0, aimX: null, brushed: [] });
  let guard = 0;
  while (g.claw.state === 'DROP' && guard++ < maxSec / FRAME) g.step(FRAME);
}

test('冰面：正中命中照常被抓，擦边碰到的被推开滑走、不被抓', () => {
  const { g, events } = makeGame(21);
  startRule(g, 10, [{ id: 'ice', lv: 1, boss: false }]);
  const target = still('cat', 187, 420);
  const side = still('rock', 187 + 18 + 7 + 8, 330, 18);   // 钩尖水平距离落在擦边带里
  g.items = [side, target];
  dropAt(g, 187);
  assert.equal(g.claw.grabbed, target, '正下方的团子被抓');
  assert.equal(side.state, 'pond', '擦边的石头没被抓');
  assert.ok(side.sx > 0, '石头被往远离钩子的一侧推');
  assert.ok(events.some(e => e.type === 'rule' && e.fx === 'iceKick'));
  // 同一次下落同一只只推一次
  assert.equal(g.claw.brushed.filter(it => it === side).length, 1);
});

test('冰面：炸弹被擦到不爆炸，只滑走；滑动物品撞到别的物品会把速度传过去', () => {
  const { g, events } = makeGame(22);
  startRule(g, 10, [{ id: 'ice', lv: 1, boss: false }]);
  const bomb = still('puffer', 187 + 18 + 7 + 8, 330, 18);
  g.items = [bomb];
  dropAt(g, 187);
  assert.equal(bomb.state, 'pond', '炸弹还在');
  assert.ok(!events.some(e => e.type === 'sfx' && e.name === 'explode'), '没有爆炸');
  assert.ok(bomb.sliding, '炸弹在滑');

  const a = still('cat', 150, 400);
  const b = still('rabbit', 190, 400);
  g.items = [a, b];
  a.sx = 260;
  pump(g, 0.3);
  assert.ok(b.sx > 0 || b.ax > 190, '被撞的团子获得速度');
});

test('冰面：滑动按摩擦减速，停下后恢复漫游且不越界', () => {
  const { g } = makeGame(23);
  startRule(g, 10, [{ id: 'ice', lv: 2, boss: false }]);
  const it = still('cat', 200, 380);
  it.driftAmp = 10;
  g.items = [it];
  it.sx = 300;
  pump(g, 3);
  assert.equal(it.sliding, false, '最终停下');
  const P = CONFIG.pond;
  assert.ok(it.ax >= P.x0 + it.r && it.ax <= P.x1 - it.r, '碰壁反弹不越界');
});

test('冰面 Boss：一整组团子被冻住；钩到只碎冰不被抓，被撞到 / 清障锤也能碎冰', () => {
  const { g, events } = makeGame(24);
  startRule(g, 14, [{ id: 'ice', lv: 3, boss: true }]);
  const frozen = g.items.filter(it => it.frozen);
  assert.equal(frozen.length, RULE_CFG.ice.frozen);
  assert.equal(new Set(frozen.map(it => it.typeId)).size, 1, '冻住的是同一款');
  assert.ok(tripled(g));

  const ice = still('cat', 187, 400);
  ice.frozen = true;
  g.items = [ice];
  dropAt(g, 187);
  assert.equal(ice.frozen, false, '钩子碰到就碎冰');
  assert.equal(ice.state, 'pond', '这一钩没把它抓上来');
  assert.ok(events.some(e => e.type === 'rule' && e.fx === 'iceBreak'));

  const ice2 = still('cat', 230, 400);
  ice2.frozen = true;
  const hitter = still('rock', 180, 400, 18);
  g.items = [hitter, ice2];
  hitter.sx = 280;
  pump(g, 0.4);
  assert.equal(ice2.frozen, false, '被滑过来的东西撞到也碎冰');

  const ice3 = still('cat', 200, 420);
  ice3.frozen = true;
  g.items = [ice3];
  assert.equal(g.hasObstacles(), true, '有冰块时清障锤可用');
  assert.equal(g.useProp('hammer'), true);
  assert.equal(ice3.frozen, false, '清障锤敲碎冰块');
  assert.equal(ice3.state, 'pond', '团子本身不被敲掉');
});

/* ================================ 夜晚 ================================ */

test('夜晚：光柱内、自己闪光、萤火虫照亮、槽里差一只的款看得见，其余看不见', () => {
  const rule: LevelRule = { id: 'night', lv: 2, boss: false };
  const { g } = makeGame(31);
  startRule(g, 16, [rule]);
  g.lightT = 0;
  const beam = ruleLv(rule, RULE_CFG.night.beam);
  g.claw.x = 100;
  const near = still('cat', 100 + beam - 10, 400);
  const far = still('rabbit', 300, 400);
  g.items = [near, far];
  // 找一个 far 不在闪光的时刻
  g.pondT = 0;
  while (g.flashOn(far)) g.pondT += 0.05;
  assert.equal(g.isLit(near), true, '光柱内看得见');
  assert.equal(g.isLit(far), false, '光柱外不闪光时看不见');
  // 闪光
  while (!g.flashOn(far)) g.pondT += 0.05;
  assert.equal(g.isLit(far), true, '闪光时看得见');
  while (g.flashOn(far)) g.pondT += 0.05;
  // 萤火虫照亮
  g.lightT = 2;
  assert.equal(g.isLit(far), true, '萤火虫照亮时都看得见');
  g.lightT = 0;
  // 槽里差一只
  const t1 = new PondItem('rabbit', 0, 0, 20); t1.state = 'tray'; g.tray[0] = t1;
  const t2 = new PondItem('rabbit', 0, 0, 20); t2.state = 'tray'; g.tray[1] = t2;
  assert.equal(g.isLit(far), true, '槽里差一只的款在黑暗里也亮');
});

test('夜晚：萤火虫按强度生成，抓上来不进槽、照亮全池；Boss 关炸弹不闪光', () => {
  const rule: LevelRule = { id: 'night', lv: 1, boss: false };
  const { g } = makeGame(32);
  startRule(g, 16, [rule]);
  assert.equal(g.items.filter(it => it.typeId === 'firefly').length, ruleLv(rule, RULE_CFG.night.fireflies));
  g.lightT = 0;
  const fly = g.items.find(it => it.typeId === 'firefly')!;
  fly.state = 'hooked';
  g['deliverItem'](fly);
  assert.equal(fly.state, 'gone');
  assert.ok(g.tray.every(s => s === null), '萤火虫不进槽');
  assert.equal(g.lightT, ruleLv(rule, RULE_CFG.night.lightTime));

  const boss = makeGame(33);
  startRule(boss.g, 19, [{ id: 'night', lv: 3, boss: true }]);
  const bomb = still('puffer', 300, 400);
  boss.g.items = [bomb];
  const flashes = Array.from({ length: 200 }, (_, k) => { boss.g.pondT = k * 0.05; return boss.g.flashOn(bomb); });
  assert.ok(flashes.every(f => !f), 'Boss 关炸弹从不闪光');
});

test('夜晚：抓取判定不看可见度（看不见的照样抓得到）', () => {
  const { g } = makeGame(34);
  startRule(g, 17, [{ id: 'night', lv: 3, boss: false }]);
  g.lightT = 0;
  const cat = still('cat', 187, 420);
  g.items = [cat];
  dropAt(g, 187);
  assert.equal(g.claw.grabbed, cat);
});

/* ================================ 双钩 ================================ */

test('双钩：开局两个钩子各管半边、反相摆动；单钩关只有一个钩子', () => {
  const { g } = makeGame(41);
  startRule(g, 20, [{ id: 'twin', lv: 1, boss: false }]);
  assert.equal(g.claws.length, 2);
  const [l, r] = g.claws;
  assert.ok(l.cx < CONFIG.W / 2 && r.cx > CONFIG.W / 2);
  pump(g, 0.3);
  // 反相：左钩往外摆的时候右钩也往外摆（离各自中心的偏移方向相反）
  assert.ok(Math.sign(l.x - l.cx) === -Math.sign(r.x - r.cx) || Math.abs(l.x - l.cx) < 1);
  startRule(g, 3, []);
  assert.equal(g.claws.length, 1);
});

test('双钩：点左半屏放左钩、右半屏放右钩；忙着的钩子不响应', () => {
  const { g } = makeGame(42);
  startRule(g, 20, [{ id: 'twin', lv: 1, boss: false }]);
  g.items = [];
  const [l, r] = g.claws;
  g.tap(50);
  assert.equal(l.state, 'DROP');
  assert.equal(r.state, 'SWING');
  g.tap(60);
  assert.equal(l.state, 'DROP', '左钩已经在下落，再点左边不响应');
  g.tap(320);
  assert.equal(r.state, 'DROP', '右钩独立放下');
});

test('双钩：两只同时拉上来按顺序进不同的槽格；任一钩子在忙时，时间到也等它结算', () => {
  const { g } = makeGame(43);
  startRule(g, 20, [{ id: 'twin', lv: 1, boss: false }]);
  const a = still('cat', 0, 0); a.state = 'hooked';
  const b = still('rabbit', 0, 0); b.state = 'hooked';
  g.items = [a, b];
  g['deliverItem'](a, g.claws[0]);
  g['deliverItem'](b, g.claws[1]);
  assert.notEqual(a.slotIdx, b.slotIdx, '不会抢同一格');

  const { g: h } = makeGame(44);
  startRule(h, 20, [{ id: 'twin', lv: 1, boss: false }]);
  h.items = [];
  h.claws[1].state = 'RISE';
  h.claws[1].y = 400;
  h.timeLeft = 0.01;
  h.step(FRAME);
  assert.equal(h.scene, 'play', '右钩还在拉升，时间到也不立刻判负');
});

test('双钩：炸弹只让被炸的那个钩子眩晕', () => {
  const { g } = makeGame(45);
  startRule(g, 20, [{ id: 'twin', lv: 1, boss: false }]);
  const [l, r] = g.claws;
  const bomb = still('puffer', l.cx, 330);
  g.items = [bomb];
  Object.assign(l, { x: l.cx, y: CONFIG.clawHomeY, state: 'DROP', aimX: null });
  let guard = 0;
  while (l.state === 'DROP' && guard++ < 120) g.step(FRAME);
  assert.equal(l.state, 'STUN');
  assert.equal(r.state, 'SWING', '右钩不受影响');
});

test('双钩 Boss：定时交换位置，交换途中不能放钩，之后按新位置分配点击', () => {
  const { g, events } = makeGame(46);
  startRule(g, 24, [{ id: 'twin', lv: 3, boss: true }]);
  g.items = [];
  const [first, second] = g.claws;
  const leftBefore = first.cx;
  pump(g, RULE_CFG.twin.swapEvery + 0.05);
  assert.ok(events.some(e => e.type === 'rule' && e.fx === 'twinSwap'));
  assert.notEqual(first.cx, leftBefore, '两个钩子交换了摆动中心');
  assert.ok(g.twinSwapK < 1, '正在交换');
  g.tap(50);
  assert.ok(g.claws.every(c => c.state === 'SWING'), '交换途中点击不放钩');
  pump(g, RULE_CFG.twin.swapTime + 0.1);
  g.tap(50);
  // 现在左半边是原来的右钩
  assert.equal(second.state, 'DROP', '点左边放的是换到左边的那个钩子');
});

test('双钩：每个钩子各自走反应补偿，强力抓次数共用', () => {
  const { g } = makeGame(47);
  startRule(g, 20, [{ id: 'twin', lv: 1, boss: false }]);
  const cat = still('cat', g.claws[1].cx, 420);
  g.items = [cat];
  g.powerLeft = 1;
  const r = g.claws[1];
  Object.assign(r, { x: r.cx, y: CONFIG.clawHomeY, state: 'DROP', aimX: null });
  let guard = 0;
  while (r.state !== 'SWING' && guard++ < 600) g.step(FRAME);
  assert.equal(g.powerLeft, 0, '右钩用掉了共用的强力抓次数');
});

/* ================================ 荷叶遮掩 ================================ */

/** 新建一片荷叶 */
function makeLeaf(x: number, y: number, r = RULE_CFG.lotus.radius, extra: Partial<LotusLeaf> = {}): LotusLeaf {
  return { x, y, r, vx: 0, lane: -1, ring: -1, angle: 0, ...extra };
}

test('荷叶：遮盖中心与边缘内炸弹免疫爆炸和抓取，下钩触及完整圆即掀飞、短弹回且限钩关不耗钩', () => {
  const { g, events } = makeGame(51);
  // 第 24 关 (idx=23) 是 Ch.3 p=3 限钩荷叶关（或用 forceRule 搭配 hookLimit）
  startRule(g, 6, [{ id: 'lotus', lv: 1, boss: false }]);
  assert.equal(g.isHookLimited, true, '第 7 关作为限钩底座启用限钩');
  const hooksBefore = g.hooksLeft;

  const leaf: LotusLeaf = makeLeaf(187, 400, RULE_CFG.lotus.radius);
  const centerBomb = still('puffer', 187, 400, 18);
  const edgeBomb = still('puffer', 187 + 34, 400, 18);   // 距叶心 34 <= 36，仍在荷叶遮盖内，抓取圈外探至 187+34+25
  const coveredRock = still('rock', 187 - 30, 400, 18);
  g.lotusLeaves = [leaf];
  g.items = [centerBomb, edgeBomb, coveredRock];
  assert.equal(g.isCovered(centerBomb), true);
  assert.equal(g.isCovered(edgeBomb), true);
  assert.equal(g.isCovered(coveredRock), true);

  // 1) 钩子落向边缘外探但未触及荷叶的 x=187+42：被遮盖炸弹完全免疫，空钩到底
  Object.assign(g.claw, { x: 187 + 42, y: CONFIG.clawHomeY, state: 'SWING', swingT: 0 });
  g.claw.x = 187 + 42;
  g.tap();
  assert.equal(g.hooksLeft, hooksBefore - 1, '放钩先扣 1 钩');
  let guard = 0;
  while (g.claw.state !== 'SWING' && guard++ < 400) g.step(FRAME);
  assert.equal(edgeBomb.state, 'pond', '边缘被遮盖的炸弹未触叶前绝对免疫');
  assert.ok(!events.some(e => e.type === 'sfx' && e.name === 'explode'), '未爆炸');
  assert.equal(g.lotusLeaves.length, 1, '未碰到荷叶不掀飞');

  // 2) 钩子触及荷叶边缘内（x=187+32，距中心 32 <= 36）：掀飞荷叶、短弹回(~0.22s)、不炸、且限钩返还本钩
  const hooksBeforeFlip = g.hooksLeft;
  g.claw.x = 187 + 32;
  g.claw.y = CONFIG.clawHomeY;
  g.claw.state = 'SWING';
  g.tap();
  assert.equal(g.hooksLeft, hooksBeforeFlip - 1);
  guard = 0;
  while (g.claw.state === 'DROP' && guard++ < 200) g.step(FRAME);
  assert.equal(g.lotusLeaves.length, 0, '触及荷叶完整遮盖圆立即掀飞移除');
  assert.ok(events.some(e => e.type === 'rule' && e.fx === 'lotusFlip'), '发射 lotusFlip 规则事件');
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'lotusFlip'), '发射 lotusFlip 音效事件');
  assert.equal(g.hooksLeft, hooksBeforeFlip, '限钩关掀叶调用 refundHook 返还本钩');
  assert.equal(edgeBomb.state, 'pond', '掀叶当钩不引爆叶下炸弹');
  assert.ok(!events.some(e => e.type === 'sfx' && e.name === 'explode'), '掀叶当钩无爆炸');
  // 验证短弹回 ~0.22s 回到 SWING
  pump(g, 0.28);
  assert.equal(g.claw.state, 'SWING', '掀叶后钩子在 ~0.22s 短弹回并恢复摆动');

  // 3) 荷叶已掀开，isCovered 为假，再次下钩正中炸弹才会爆炸
  assert.equal(g.isCovered(centerBomb), false);
  g.claw.x = 187;
  g.claw.y = CONFIG.clawHomeY;
  g.tap();
  guard = 0;
  while (g.claw.state === 'DROP' && guard++ < 200) g.step(FRAME);
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'explode'), '掀叶后炸弹恢复正常碰撞');
});

test('荷叶：清障锤吹散全部荷叶；魔法棒/磁铁/蜂蜜/pullOrphans 不穿透荷叶；冰面滑动物可掀叶', () => {
  // 1) 清障锤吹散全部荷叶（即便池中没有其它障碍物也可用）
  {
    const { g, events } = makeGame(52);
    startRule(g, 20, [{ id: 'lotus', lv: 1, boss: false }]);
    g.items = [still('cat', 187, 400)];
    g.lotusLeaves = [makeLeaf(120, 340), makeLeaf(187, 400), makeLeaf(260, 360)];
    g.props = { ...g.props, hammer: 1 };
    assert.equal(g.hasObstacles(), true, '有荷叶时 hasObstacles 返回 true');
    assert.equal(g.propReady('hammer'), true, '有荷叶时清障锤可用');
    assert.equal(g.useProp('hammer'), true);
    assert.equal(g.lotusLeaves.length, 0, '清障锤一次吹散全部荷叶');
    assert.ok(events.some(e => e.type === 'rule' && e.fx === 'lotusFlip'));
  }

  // 2) 魔法棒 / pullOrphans 跳过 isCovered 的团子
  {
    const { g } = makeGame(53);
    startRule(g, 20, [{ id: 'lotus', lv: 1, boss: false }]);
    const t1 = still('cat', 0, 0); t1.state = 'tray'; t1.slotIdx = 0; g.tray[0] = t1;
    const t2 = still('cat', 0, 0); t2.state = 'tray'; t2.slotIdx = 1; g.tray[1] = t2;
    const coveredCat = still('cat', 187, 400);
    g.items = [coveredCat];
    g.lotusLeaves = [makeLeaf(187, 400)];
    g.props = { ...g.props, wand: 1 };
    assert.equal(g.useProp('wand'), false, '池中匹配团子被荷叶遮住时魔法棒不可选中');

    // pullOrphans: 2 万能 + 1 cat 在槽，池中 cat 被荷叶遮住 -> 不吸走叶下 cat
    const w1 = still('wild', 0, 0); w1.state = 'tray'; w1.slotIdx = 2; g.tray[2] = w1;
    const w2 = still('wild', 0, 0); w2.state = 'tray'; w2.slotIdx = 3; g.tray[3] = w2;
    g.tray[1] = null; // 槽里现在 1 cat + 2 wild
    g['resolveTray']();
    assert.equal(coveredCat.state, 'pond', 'pullOrphans 必须跳过叶下团子');
  }

  // 3) magnetPull 与 honeyBuddy 跳过 isCovered 的团子
  {
    const { g } = makeGame(54);
    startRule(g, 20, [{ id: 'lotus', lv: 1, boss: false }]);
    const leader = still('cat', 187, 310);
    leader.magnet = true;
    leader.honey = true;
    const coveredMate = still('cat', 215, 360); // 距 leader 57.3px (< honeyRadius 62)，中心被荷叶盖住
    const freeMate = still('cat', 100, 420);
    g.items = [leader, coveredMate, freeMate];
    g.lotusLeaves = [makeLeaf(215, 360)];
    assert.equal(g.isCovered(leader), false, 'leader 未被荷叶遮住');
    assert.equal(g.isCovered(coveredMate), true, 'coveredMate 被荷叶遮住');
    dropAt(g, 187);
    assert.equal(coveredMate.state, 'pond', 'magnetPull 跳过叶下团子');
    assert.equal(freeMate.state, 'moving', '未被遮盖的同款会被磁铁吸往浅水区');
    pump(g, 0.25); // 等待 CLOSE 结束触发 honeyBuddy
    assert.equal(g.claw.buddy, null, 'honeyBuddy 不粘走叶下团子');
    assert.equal(coveredMate.state, 'pond', '叶下团子仍留在原地');
  }

  // 4) firstHitAt 与 aimAssist 跳过被荷叶遮挡或被荷叶挡住的团子
  {
    const { g } = makeGame(541);
    startRule(g, 20, [{ id: 'lotus', lv: 1, boss: false }]);
    const coveredCat = still('cat', 187, 360);
    const blockedUnder = still('cat', 187, 450); // 虽在叶外，但正上方有荷叶挡路
    g.items = [coveredCat, blockedUnder];
    g.lotusLeaves = [makeLeaf(187, 360)];
    assert.equal(g['firstHitAt'](187), null, 'firstHitAt 跳过被荷叶遮挡及被荷叶挡路的物品');
    Object.assign(g.claw, { x: 195, y: CONFIG.clawHomeY, state: 'SWING', swingT: 0.08, swingAge: 0.1 });
    assert.equal(g['aimAssist'](g.claw), null, 'aimAssist 不瞄准叶下隐藏团子');
  }

  // 5) 冰面 + 荷叶：滑动物品撞到荷叶可掀飞荷叶，且未掀前叶下物品不受撞击
  {
    const { g, events } = makeGame(55);
    startRule(g, 20, [{ id: 'lotus', lv: 1, boss: false }, { id: 'ice', lv: 1, boss: false }]);
    const slider = still('rock', 120, 400);
    const underDoll = still('cat', 210, 400);
    g.items = [slider, underDoll];
    g.lotusLeaves = [makeLeaf(200, 400)];
    slider.sx = 300;
    pump(g, 0.3);
    assert.equal(g.lotusLeaves.length, 0, '冰面滑动物撞到荷叶将其掀飞');
    assert.ok(events.some(e => e.type === 'rule' && e.fx === 'lotusFlip'));
  }
});

test('荷叶 Boss 再生与双规则联动（lotus+vortex 公转、lotus+belt 水道流、twin+lotus 双钩）', () => {
  // 1) Boss 关每 14s 补 2 片新荷叶，上限 maxLeaves = 5
  {
    const { g, events } = makeGame(56);
    startRule(g, 29, [{ id: 'lotus', lv: 3, boss: true }]);
    assert.equal(g.lotusLeaves.length, RULE_CFG.lotus.maxLeaves);
    g.lotusLeaves = [];
    pump(g, RULE_CFG.lotus.bossEvery - 0.1);
    assert.equal(g.lotusLeaves.length, 0, '未到 14s 不补叶');
    pump(g, 0.2);
    assert.equal(g.lotusLeaves.length, RULE_CFG.lotus.bossAdd, '满 14s 自动补出 2 片新荷叶');
    assert.ok(events.some(e => e.type === 'rule' && e.fx === 'lotusSpawn'), '发射 lotusSpawn 事件');

    // 上限保护：当前 4 片时再过 14s 最多补到 5 片
    g.lotusLeaves.push(makeLeaf(120, 320), makeLeaf(240, 320));
    assert.equal(g.lotusLeaves.length, 4);
    pump(g, RULE_CFG.lotus.bossEvery);
    assert.equal(g.lotusLeaves.length, RULE_CFG.lotus.maxLeaves, '总数不超过 maxLeaves = 5');
  }

  // 2) lotus + vortex：荷叶挂在外圈轨道随水流公转
  {
    const { g } = makeGame(57);
    const vortexRule: LevelRule = { id: 'vortex', lv: 2, boss: false };
    startRule(g, 80, [{ id: 'lotus', lv: 1, boss: false }, vortexRule]);
    assert.equal(g.lotusLeaves.length, 3);
    assert.ok(g.lotusLeaves.every(l => l.ring === 0), 'lotus+vortex 下荷叶全部挂在外圈轨道');
    const a0 = g.lotusLeaves[0].angle;
    pump(g, 1.0);
    const expectedSpd = ruleLv(vortexRule, RULE_CFG.vortex.outerSpd);
    const dAngle = g.lotusLeaves[0].angle - a0;
    assert.ok(Math.abs(dAngle - expectedSpd) < 0.08, `荷叶角速度应跟随外圈 (${dAngle.toFixed(3)} vs ${expectedSpd})`);
    const { cx, cy, outerRx, outerRy } = RULE_CFG.vortex;
    const ex = cx + Math.cos(g.lotusLeaves[0].angle) * outerRx;
    const ey = cy + Math.sin(g.lotusLeaves[0].angle) * outerRy;
    assert.ok(Math.hypot(g.lotusLeaves[0].x - ex, g.lotusLeaves[0].y - ey) < 1, '荷叶坐标严格落在外圈椭圆上');
  }

  // 3) lotus + belt：荷叶随上层水道 (lane === 0) 同步流动
  {
    const { g } = makeGame(58);
    const beltRule: LevelRule = { id: 'belt', lv: 2, boss: true };
    startRule(g, 81, [{ id: 'lotus', lv: 1, boss: false }, beltRule]);
    assert.ok(g.lotusLeaves.every(l => l.lane === 0), 'lotus+belt 下荷叶全部绑定上层水道 lane=0');
    const leaf = g.lotusLeaves[0];
    const xBefore = leaf.x;
    const dirBefore = g.beltDirs[0];
    pump(g, 0.5);
    const moved = leaf.x - xBefore;
    if (Math.abs(moved) < 120) {
      assert.equal(Math.sign(moved), dirBefore, '荷叶沿上层水道方向流动');
    }
    assert.equal(leaf.y, g.beltLanes[0], '荷叶垂直对齐上层水道中心');
  }

  // 4) twin + lotus：左钩掀左半区荷叶短弹回时，右钩照常独立运行
  {
    const { g } = makeGame(59);
    startRule(g, 82, [{ id: 'twin', lv: 1, boss: false }, { id: 'lotus', lv: 1, boss: false }]);
    g.items = [];
    const [l, r] = g.claws;
    g.lotusLeaves = [makeLeaf(l.cx, 350)];
    l.x = l.cx;
    g.tap(50);
    let guard = 0;
    while (l.state === 'DROP' && guard++ < 120) g.step(FRAME);
    assert.equal(g.lotusLeaves.length, 0, '左钩掀开左半区荷叶');
    assert.equal(r.state, 'SWING', '右钩不受影响');
  }
});

/* ================================ 漩涡池塘 ================================ */

test('漩涡：按稀有度/种类分配内外圈，推进时间后沿椭圆轨道反相公转，落回物品重新入轨', () => {
  const { g } = makeGame(61);
  const vortexRule: LevelRule = { id: 'vortex', lv: 2, boss: false };
  startRule(g, 41, [vortexRule]);
  const { cx, cy, outerRx, outerRy, innerRx, innerRy } = RULE_CFG.vortex;

  const commons = g.items.filter(it => it.type.kind === 'doll' && it.type.rarity === 'common');
  const rocksAndPuffers = g.items.filter(it => it.type.kind === 'rock' || it.type.kind === 'puffer');
  const raresAndLegends = g.items.filter(it => it.type.kind === 'wild' || it.type.kind === 'treasure' || it.type.rarity === 'legend');

  assert.ok(g.items.every(it => it.vortexRing === 0 || it.vortexRing === 1), '所有物品均分配至漩涡轨道');
  assert.ok(commons.every(it => it.vortexRing === 0), '普通团子优先外圈');
  assert.ok(rocksAndPuffers.every(it => it.vortexRing === 0), '石头与炸弹优先外圈');
  assert.ok(raresAndLegends.every(it => it.vortexRing === 1), '传说/万能/寻宝优先内圈');

  const outerIt = commons[0];
  const innerIt = raresAndLegends[0];
  const oa0 = outerIt.vortexAngle;
  const ia0 = innerIt.vortexAngle;
  pump(g, 1.0);
  const dOuter = outerIt.vortexAngle - oa0;
  const dInner = innerIt.vortexAngle - ia0;
  assert.ok(dOuter > 0 && dInner < 0, `内外圈应反相旋转 (outer=${dOuter.toFixed(3)}, inner=${dInner.toFixed(3)})`);
  assert.ok(Math.abs(dOuter - ruleLv(vortexRule, RULE_CFG.vortex.outerSpd)) < 0.08);
  assert.ok(Math.abs(dInner - ruleLv(vortexRule, RULE_CFG.vortex.innerSpd)) < 0.08);

  assert.ok(Math.hypot(outerIt.x - (cx + Math.cos(outerIt.vortexAngle) * outerRx), outerIt.y - (cy + Math.sin(outerIt.vortexAngle) * outerRy)) < 1);
  assert.ok(Math.hypot(innerIt.x - (cx + Math.cos(innerIt.vortexAngle) * innerRx), innerIt.y - (cy + Math.sin(innerIt.vortexAngle) * innerRy)) < 1);

  // 落回池塘的物品重新入轨
  const falling = still('cat', 200, 480);
  falling.state = 'falling';
  falling.vy = 200;
  g.items.push(falling);
  pump(g, 0.3);
  assert.equal(falling.state, 'pond');
  assert.ok(falling.vortexRing === 0 || falling.vortexRing === 1, '落回池塘后重新入轨');
});

test('漩涡 Boss：每 12s 提前 1s 预警并反转方向；洗牌与磁铁适配轨道', () => {
  const { g, events } = makeGame(62);
  const bossRule: LevelRule = { id: 'vortex', lv: 3, boss: true };
  startRule(g, 49, [bossRule]);
  assert.equal(g.vortexDir, 1);

  pump(g, RULE_CFG.vortex.flipEvery - RULE_CFG.vortex.flipWarn + 0.1);
  assert.ok(events.some(e => e.type === 'rule' && e.fx === 'vortexWarn'), '反转前 1s 发射 vortexWarn');
  assert.ok(events.some(e => e.type === 'sfx' && e.name === 'vortexWarn'), '同时发射 vortexWarn 音效');
  assert.equal(g.vortexDir, 1, '预警时方向尚未翻转');

  pump(g, RULE_CFG.vortex.flipWarn);
  assert.equal(g.vortexDir, -1, '满 12s 后翻转 vortexDir');
  assert.ok(events.some(e => e.type === 'rule' && e.fx === 'vortexFlip'), '发射 vortexFlip 事件');

  const outerIt = g.items.find(it => it.vortexRing === 0)!;
  const angBefore = outerIt.vortexAngle;
  pump(g, 0.5);
  assert.ok(outerIt.vortexAngle < angBefore, '反转后外圈角速度反向');

  // shuffle：槽里已有款的同款优先切到外圈并重排角度
  const targetRare = g.items.find(it => it.type.kind === 'doll' && it.vortexRing === 1)!;
  const trayMatch = still(targetRare.typeId, 0, 0);
  trayMatch.state = 'tray';
  trayMatch.slotIdx = 0;
  g.tray[0] = trayMatch;
  const angleBeforeShuffle = targetRare.vortexAngle;
  g.props = { ...g.props, shuffle: 1 };
  assert.equal(g.useProp('shuffle'), true);
  assert.equal(targetRare.vortexRing, 0, '洗牌后槽内已有款的同款切到外圈');
  assert.notEqual(targetRare.vortexAngle, angleBeforeShuffle, '洗牌重排轨道角度');
  pump(g, 0.6);
  assert.equal(targetRare.state, 'pond');
  assert.equal(targetRare.vortexRing, 0, '洗牌落位后保持在外圈');

  // magnetPull：将最近同款吸到外圈顶部 12 点钟位置 (angle ≈ -PI/2)
  const { g: mg } = makeGame(63);
  startRule(mg, 41, [{ id: 'vortex', lv: 1, boss: false }]);
  const mag = still('unicorn', 187, 330);
  mag.magnet = true;
  mag.vortexRing = 1;
  mag.vortexAngle = -Math.PI / 2;
  const mate = still('unicorn', 187, 430);
  mate.vortexRing = 1;
  mate.vortexAngle = Math.PI / 2;
  mg.items = [mag, mate];
  dropAt(mg, 187);
  assert.equal(mate.state, 'moving');
  assert.equal(mate.vortexRing, 0, '磁铁将同款拉入外圈');
  assert.ok(Math.abs(mate.vortexAngle - (-Math.PI / 2)) < 0.25, `目标角应在 12 点钟 (-PI/2) 附近，实际 ${mate.vortexAngle}`);
  pump(mg, 0.55);
  assert.equal(mate.state, 'pond');
  assert.equal(mate.vortexRing, 0);
});
