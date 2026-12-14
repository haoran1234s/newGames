/**
 * 无限关引擎、10 章蓝图、锯齿波红线、老存档迁移与 Boss 首通大奖单测
 * 运行：node --test test/infinite-levels.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, MemoryStorage, seededRandom, CONFIG,
  CHAPTER_LEVELS, CHAPTER_ROSTERS, CHAPTER_BLUEPRINTS, INITIAL_LEVEL_COUNT,
  STICKER_STARS, STICKER_PAGES, LEVELS, LEVEL_RULES,
  RULE_PAIR_WHITELIST, RULE_PAIR_BLACKLIST,
  DOLL_IDS, ITEMS, MODS,
  getLevelDef, rulesForLevel, rosterOf, newDollsOf,
  type DollId,
} from '../assets/scripts/core/game-core.ts';

const FRAME = 1 / 60;
const pump = (g: ClawGame, sec: number) =>
  Array.from({ length: Math.ceil(sec / FRAME) }).forEach(() => g.step(FRAME));

test('流水小湾前段腾出空间学习水道，后段保留障碍密度', () => {
  assert.equal(getLevelDef(10).honey, 1);
  assert.deepEqual([11, 12, 13, 14].map(i => {
    const lv = getLevelDef(i);
    return lv.rocks + lv.puffers;
  }), [1, 2, 2, 3]);
});

test('第 101 关起，章内固定位置也会轮换分数、订单、限钩与寻宝', () => {
  const chapters = Array.from({ length: 16 }, (_, i) => 100 + i * CHAPTER_LEVELS);
  assert.deepEqual(new Set(chapters.map(i => getLevelDef(i + 2).goal.type)), new Set(['order', 'score', 'groups']));
  assert.deepEqual(new Set(chapters.map(i => getLevelDef(i + 3).goal.type)), new Set(['groups', 'order', 'rescue']));
});

test('10 章团子名单覆盖全部 39 款、每章 3~4 首发且满足 3普/2稀/1传', () => {
  assert.equal(CHAPTER_LEVELS, 10);
  assert.equal(CHAPTER_ROSTERS.length, 10);
  assert.equal(CHAPTER_BLUEPRINTS.length, 10);

  const covered = new Set(CHAPTER_ROSTERS.flat());
  assert.equal(covered.size, DOLL_IDS.length);
  assert.deepEqual([...DOLL_IDS].filter(id => !covered.has(id)), []);

  const expectedNames = [
    '新手浅滩', '流水小湾', '荷叶莲池', '冰糖湖', '甜心漩涡',
    '萤火夜潭', '双子码头', '潮汐游园', '星河秘境', '团子嘉年华',
  ];
  assert.deepEqual(CHAPTER_BLUEPRINTS.map(bp => bp.name), expectedNames);

  CHAPTER_ROSTERS.forEach((roster, ch) => {
    const count = (r: string) => roster.filter(id => ITEMS[id].rarity === r).length;
    assert.ok(count('common') >= 3 && count('rare') >= 2 && count('legend') >= 1, `第 ${ch + 1} 章稀有度不足`);
    assert.equal(new Set(roster).size, roster.length, `第 ${ch + 1} 章名单有重复`);
    if (ch === 0) {
      assert.equal(roster.length, 6, '第 1 章保留 6 款基础团子');
    } else {
      assert.ok(roster.length >= 8 && roster.length <= 10, `第 ${ch + 1} 章名单应为 8~10 款 (${roster.length})`);
      const fresh = newDollsOf(ch * CHAPTER_LEVELS);
      assert.ok(fresh.length >= 3 && fresh.length <= 4, `第 ${ch + 1} 章首发应为 3~4 款 (${fresh.length})`);
      assert.ok(fresh.includes(CHAPTER_BLUEPRINTS[ch].mascot), `第 ${ch + 1} 章吉祥物应为本章首发`);
    }
  });

  // 101 关起 rosterOf 按 10 章循环
  assert.deepEqual(rosterOf(100), CHAPTER_ROSTERS[0]);
  assert.deepEqual(rosterOf(115), CHAPTER_ROSTERS[1]);
  assert.deepEqual(rosterOf(299), CHAPTER_ROSTERS[9]);
  assert.deepEqual(newDollsOf(100), []);
});

test('getLevelDef 与 rulesForLevel 确定性覆盖 1~500 关，严守四条红线与规则黑白名单', () => {
  assert.equal(INITIAL_LEVEL_COUNT, 100);
  assert.equal(LEVELS.length, 100);
  assert.equal(LEVEL_RULES.length, 100);

  for (const idx of [0, 9, 49, 99, 100, 237, 499]) {
    assert.deepEqual(getLevelDef(idx), getLevelDef(idx), `idx=${idx} 关卡定义必须确定性一致`);
    assert.deepEqual(rulesForLevel(idx), rulesForLevel(idx), `idx=${idx} 规则列表必须确定性一致`);
  }

  // 白名单与黑名单互斥
  for (const [a, b] of RULE_PAIR_WHITELIST) {
    const inBlack = RULE_PAIR_BLACKLIST.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    assert.equal(inBlack, false, `白名单组合 ${a}+${b} 不能出现在黑名单`);
  }

  for (let idx = 0; idx < 500; idx++) {
    const lv = getLevelDef(idx);
    const rules = rulesForLevel(idx);
    const kinds = Object.keys(lv.dolls).filter(k => (lv.dolls[k as DollId] ?? 0) > 0);
    assert.ok(kinds.length >= 3 && kinds.length <= 6, `idx=${idx} 款数超范围 (${kinds.length})`);
    assert.ok(lv.swing <= 2.15, `idx=${idx} 摆速超上限 (${lv.swing})`);
    const obs = lv.rocks + lv.puffers + (lv.bubbles ?? 0);
    assert.ok(obs <= (lv.kind === 'boss' ? 9 : 7), `idx=${idx} 障碍超上限 (${obs})`);

    const totalGroups = DOLL_IDS.reduce((s, id) => s + Math.floor((lv.dolls[id] ?? 0) / 3), 0);
    const totalScore = DOLL_IDS.reduce((s, id) => s + Math.floor((lv.dolls[id] ?? 0) / 3) * (ITEMS[id].score ?? 0), 0);
    if (lv.goal.type !== 'score') {
      assert.ok(totalGroups >= lv.goal.n + 2, `idx=${idx} 富余组数不足 (${totalGroups} < ${lv.goal.n + 2})`);
    } else {
      assert.ok(totalScore * (totalGroups - 2) / totalGroups >= lv.goal.n, `idx=${idx} 扣 2 组后分数不足`);
    }

    if (rules.length === 2) {
      const ids = rules.map(r => r.id);
      const banned = RULE_PAIR_BLACKLIST.some(([a, b]) => ids.includes(a) && ids.includes(b));
      assert.equal(banned, false, `idx=${idx} 命中黑名单组合: ${ids.join('+')}`);
      const allowed = RULE_PAIR_WHITELIST.some(([a, b]) => ids.includes(a) && ids.includes(b));
      assert.equal(allowed, true, `idx=${idx} 双规则组合不在白名单: ${ids.join('+')}`);
    }
  }
});

test('Ch.2~Ch.10 锯齿波节拍、Ch.8 轻词条与 p=5 回血友好词条校验', () => {
  for (let ch = 1; ch < 10; ch++) {
    const base = ch * CHAPTER_LEVELS;
    const lv3 = getLevelDef(base + 3);
    const lv7 = getLevelDef(base + 7);
    assert.equal(lv3.kind, undefined, `ch=${ch + 1} p=3`);
    assert.equal(getLevelDef(base + 0).kind, 'breather', `ch=${ch + 1} p=0`);
    assert.equal(getLevelDef(base + 1).goal.type, 'score', `ch=${ch + 1} p=1`);
    assert.equal(getLevelDef(base + 2).goal.type, 'order', `ch=${ch + 1} p=2`);
    if (ch % 2 === 1) {
      assert.equal(lv3.goal.type, 'rescue', `ch=${ch + 1} p=3 寻宝`);
      assert.ok((lv7.hookLimit ?? 0) > 0, `ch=${ch + 1} p=7 限钩`);
    } else {
      assert.ok((lv3.hookLimit ?? 0) > 0, `ch=${ch + 1} p=3 限钩`);
      assert.equal(lv7.goal.type, 'rescue', `ch=${ch + 1} p=7 寻宝`);
    }
    assert.equal(getLevelDef(base + 4).kind, 'hard', `ch=${ch + 1} p=4`);
    assert.equal(getLevelDef(base + 5).kind, 'breather', `ch=${ch + 1} p=5`);
    assert.equal(lv7.kind, undefined, `ch=${ch + 1} p=7`);
    assert.equal(getLevelDef(base + 8).kind, 'hard', `ch=${ch + 1} p=8`);
    assert.equal(getLevelDef(base + 9).kind, 'boss', `ch=${ch + 1} p=9`);
    assert.equal(rulesForLevel(base + 9).some(r => r.boss), true, `ch=${ch + 1} Boss 开启规则 Boss 变化`);
  }

  // p=5 携带友好词条，Ch.8 携带单规则+轻词条，其余有章节规则的关 mod === null
  const g = new ClawGame({ random: seededRandom(7), storage: new MemoryStorage() });
  g.startLevel(15); // Ch.2 p=5
  assert.ok(g.mod && MODS[g.mod].gentle, `Ch.2 p=5 应带友好词条（实际 ${g.mod}）`);
  g.startLevel(71); // Ch.8 p=1
  assert.equal(g.rules.length, 1, 'Ch.8 为单规则');
  assert.ok(g.mod !== null, 'Ch.8 应携带轻词条');
  g.startLevel(22); // Ch.3 p=2 (lotus)
  assert.equal(g.mod, null, 'Ch.3 常规规则关不出随机词条');
});

test('老存档 30 关满星升级迁移：保留资产、claimed=[0..5] 收敛到 [0..2] 且幂等', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_init2', '1');
  storage.setItem('tt_unlock', '30');
  storage.setItem('tt_coins', '320');
  storage.setItem('tt_piggy', '180');
  storage.setItem('tt_stars', JSON.stringify(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i, 3]))));
  storage.setItem('tt_stickers', JSON.stringify({ bought: [2, 17, 29], claimed: [0, 1, 2, 3, 4, 5] }));

  const g = new ClawGame({ storage });
  assert.equal(storage.getItem('tt_schema_v'), '2');
  assert.equal(g.unlock, 30);
  assert.equal(g.coins, 320);
  assert.equal(g.piggy, 180);
  assert.equal(STICKER_PAGES, 10);
  assert.deepEqual(STICKER_STARS, [6, 12, 18, 24, 30]);
  assert.equal(g.pageClaimed(0), true);
  assert.equal(g.pageClaimed(1), true);
  assert.equal(g.pageClaimed(2), true);
  assert.equal(g.pageClaimed(3), false, '新版 Ch.4 (31~40关) 迁移后不可误标已领');
  assert.equal(g.pageClaimed(5), false, '新版 Ch.6 (51~60关) 迁移后不可误标已领');
  assert.equal(g.stickerOwned(29), true, '旧版已购贴纸必须保留');

  // 幂等性：再次实例化不会二次收敛 claimed
  const g2 = new ClawGame({ storage });
  assert.equal(g2.pageClaimed(2), true);
  assert.equal(g2.pageClaimed(3), false);
});

test('无限解锁与章节 Boss 首通大奖（常规章 Boss + 第 100 关纪念邮戳，二通不重复领）', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '20');
  const g = new ClawGame({ random: seededRandom(11), storage });

  // 1) 常规章 Boss：第 20 关 (idx = 19)
  g.startLevel(19);
  const coinsBefore20 = g.coins;
  g.groupsDone = 99;
  g.checkGoal();
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.scene, 'win');
  assert.equal(g.unlock, 21);
  assert.ok(g.winBossBonus, '常规章 Boss 首通应发放 Boss 大奖');
  assert.equal(g.winBossBonus.coins, 80);
  assert.equal(g.winBossBonus.propCount, 1);
  assert.ok(g.coins >= coinsBefore20 + g.winCoins + 80);

  // 再次通关第 20 关不重复领
  g.startLevel(19);
  g.groupsDone = 99;
  g.checkGoal();
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.winBossBonus, null, '第 20 关二通不可重复领 Boss 大奖');

  // 2) 第 100 关庆典 Boss (idx = 99)
  storage.setItem('tt_unlock', '100');
  g.startLevel(99);
  const coinsBefore100 = g.coins;
  const wandsBefore100 = g.props.wand;
  g.groupsDone = 99;
  g.checkGoal();
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.unlock, 101, '通关第 100 关必须解锁第 101 关');
  assert.equal(g.nextLevelIdx, 100);
  assert.equal(g.visibleStickerPages, 11, '解锁第 101 关后贴纸册动态展开到第 11 页');
  assert.ok(g.winBossBonus && g.winBossBonus.coins >= 280 && g.winBossBonus.badgeId === 'stamp_100');
  assert.ok(g.winBossBonus.propCount >= 2 && g.winBossBonus.prop === 'wand');
  assert.ok(g.cosmetics.badges.includes('stamp_100'));
  assert.ok(g.coins >= coinsBefore100 + g.winCoins + 280);
  assert.ok(g.props.wand >= wandsBefore100 + 2);

  // 再次通关第 100 关不重复领
  g.startLevel(99);
  g.groupsDone = 99;
  g.checkGoal();
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.winBossBonus, null, '第 100 关二通不可重复领纪念大奖');

  // 第 101 关可正常开打与继续解锁 102
  g.startLevel(100);
  assert.equal(g.scene, 'play');
  assert.equal(g.level.goal.type, 'rescue');
  g.rescueDone = 1;
  g.checkGoal();
  pump(g, CONFIG.clearTime + 0.1);
  assert.equal(g.unlock, 102);
});

test('连败 3 次对症送道具：多障碍/荷叶/冰封送 hammer，其余送 wand', () => {
  // 1) 障碍总数 >= 4 的关卡（Ch.2 Boss idx=19: rocks+puffers >= 4）→ 送 hammer
  const g1 = new ClawGame({ random: seededRandom(12), storage: new MemoryStorage() });
  const lvHeavy = 19;
  const hammer0 = g1.props.hammer;
  const wand0 = g1.props.wand;
  for (let k = 0; k < 3; k++) {
    g1.startLevel(lvHeavy);
    (g1 as unknown as { endFail(r: string): void }).endFail('time');
  }
  g1.startLevel(lvHeavy);
  assert.equal(g1.props.hammer, hammer0 + 1, '多障碍关卡连败 3 次应送清障锤');
  assert.equal(g1.props.wand, wand0);

  // 2) 荷叶关（Ch.3 idx=20, 即使障碍 < 4）→ 送 hammer
  const g2 = new ClawGame({ random: seededRandom(13), storage: new MemoryStorage() });
  const lvLotus = 20;
  const hammer20 = g2.props.hammer;
  for (let k = 0; k < 3; k++) {
    g2.startLevel(lvLotus);
    (g2 as unknown as { endFail(r: string): void }).endFail('time');
  }
  g2.startLevel(lvLotus);
  assert.equal(g2.props.hammer, hammer20 + 1, '荷叶关连败 3 次应送清障锤');

  // 3) 常规少障碍关卡（Ch.1 idx=4: rocks=2, puffers=1, 无荷叶/冰封）→ 送 wand
  const g3 = new ClawGame({ random: seededRandom(14), storage: new MemoryStorage() });
  const lvLight = 4;
  const hammer30 = g3.props.hammer;
  const wand30 = g3.props.wand;
  for (let k = 0; k < 3; k++) {
    g3.startLevel(lvLight);
    (g3 as unknown as { endFail(r: string): void }).endFail('time');
  }
  g3.startLevel(lvLight);
  assert.equal(g3.props.wand, wand30 + 1, '轻障碍关卡连败 3 次应送魔法棒');
  assert.equal(g3.props.hammer, hammer30);
});
