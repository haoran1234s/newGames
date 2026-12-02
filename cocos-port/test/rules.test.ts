/**
 * 章节规则单元测试：规则表、传送带、冰面、夜晚、双钩
 * 运行：node --test test/   （Node 24 直接执行 TypeScript）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, PondItem, MemoryStorage, seededRandom, CONFIG, LEVELS, LEVEL_RULES, RULE_CFG, RULE_IDS, DOLL_IDS,
  CHAPTER_LEVELS, CHAPTER_BLUEPRINTS, RULE_PAIR_BLACKLIST,
  ruleLv, type GameEvent, type LevelRule, type ItemId,
} from '../assets/scripts/core/game-core.ts';

const FRAME = 1 / 60;

/** 创建带事件记录的游戏实例 */
function makeGame(seed = 1) {
  const events: GameEvent[] = [];
  const storage = new MemoryStorage();
  const g = new ClawGame({ random: seededRandom(seed), storage, emit: e => events.push(e) });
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
