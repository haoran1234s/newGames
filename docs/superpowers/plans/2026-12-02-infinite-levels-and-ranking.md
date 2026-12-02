# 团子抓抓乐 · 100+ 无限关演进与排行榜体系（一期）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `cocos-port/` 从 30 关定长原型升级为 1~100 关 10 章锯齿波精排 + 101~∞ 确定性无限巡回引擎，补齐限钩模式、寻宝目标、荷叶/漩涡规则、双胞胎/变脸团子、局前精准虚线、虚拟滚动地图、活页贴纸册及三层排行榜前端壳与平台解耦契约，并全部通过 `balance-sim.ts` 胜率门禁与全量单测。

**Architecture:** 逻辑层保留零 Cocos 依赖与 Node 24 直接运行特性：`game-core.ts` 承载无限关引擎、新目标/规则/互动团子与 `tt_schema_v = '2'` 存档迁移；新增 `core/ranking.ts` 封装 `FriendBoardHost`（1A 开放数据域槽位抽象）与 `RankingProvider`（日榜/周赛接口及本地温和模拟实现）。表现层严控 `renderer.ts` 体积：荷叶/漩涡绘制写入 `view/rule-view.ts`，三 Tab 排行榜与周赛结算独立为 `view/rank-view.ts`，`renderer.ts` 改为视口虚拟窗口渲染选关地图。

**Tech Stack:** TypeScript 5 / Cocos Creator 3.8.8 / Node 24 (`node --test` 原生 TS 运行与 `tools/balance-sim.ts`) / WebAudio 合成音效 / 自定义 `Ctx2D` 渲染层。

**Spec:** [2026-12-02-infinite-levels-and-ranking-design.md](file:///E:/projects/newGames/docs/superpowers/specs/2026-12-02-infinite-levels-and-ranking-design.md)

## Global Constraints

- 核心逻辑文件（`assets/scripts/core/game-core.ts`、`assets/scripts/core/ranking.ts`）严禁 `import 'cc'`，严禁使用 `enum` / `namespace` / 构造函数参数属性，确保 `node --test test/` 在 Node 24 类型擦除下直接运行。
- 同屏团子款数上限 `≤ 6`，`CIE Lab ΔE ≥ 20` 防撞色算法保持不变；摆动速度上限 `swing ≤ 2.15`；普通关障碍总数 `≤ 7`、Boss 关 `≤ 9`；每关基础池富余 `≥ 2` 组。
- 规则叠加严守白名单，硬编码黑名单禁止：`belt + night`、`twin + night`、`vortex + twin`、`belt + vortex`。
- 底部局内道具栏保持 5 格不扩容；局前准备卡 `BOOSTS` 扩至 3 格（`time` / `wild` / `aim`）。
- 视觉严守 `DESIGN.md` 奶油手账规范（暖白底 `#FFF6E9`、2px `#6B4A3A` 描边、珊瑚唯一行动色 `#FF7A8A`、禁白字压珊瑚、正文对比度 ≥ 4.5:1）。
- 一期按方案 1 + 1A + 2A 执行：好友榜通过 `FriendBoardHost` 固定槽位渲染（不做地图实名好友贴纸）；`cosmetics` 仅做解锁存档与徽章/称号展示（不做全局换框渲染与乐园自由摆件）。
- Git 提交使用简体中文 `<type>: <描述>`；每个 Task 完成后 `cd cocos-port && node --test test/` 必须全绿。

## Review Focus

- **老存档 30 关满星迁移**：旧版 6 页（每页 5 关）`tt_stickers.claimed = [0..5]` 升级到每页 10 关时，若原样保留会导致老玩家首次打通第 31~60 关时页 `3..5` 永远领不到整页奖励；必须在迁移时按 `Math.floor(oldPage / 2)` 去重收敛至 `[0..2]`（归属 Task 1）。
- **丝带双胞胎 6/7 格满槽边界**：槽仅剩 1 空位时拉起双胞胎，若槽中已有同款或万能可凑三，必须允许直接 `1+2` 即时爆消；若不能凑三，第 1 只填第 7 格触发槽满危机、第 2 只解结变单体 `falling` 掉回池塘，绝不能吞掉第 2 只或跳过危机（归属 Task 3）。
- **变脸团子数学守恒与魔法棒隔离**：若变脸团子从基础 3 的倍数池扣除，或被 `wandPlan()` / `pullOrphans()` 选中未锁定实体，会破坏每款 3 的倍数导致死局；必须作为基础池之外的纯额外红利位生成，且魔法棒/万能团子忽略未锁定的变脸团子（归属 Task 3）。
- **荷叶遮盖边缘误炸与限钩关掀叶扣钩**：若荷叶判定半径小于遮盖半径，钩子会在掀叶前引爆叶下未知炸弹；若掀叶扣除钩数，限钩关探索成本过高；必须让 `isCovered(it)` 物品在掀叶前完全免疫抓取与爆炸，触及完整遮盖圆即掀飞且限钩关返还本钩（归属 Task 4）。
- **日榜「纯手打金星」防伪与周赛防刷**：若以历史 `noPropBest > 0` 给主榜贴金星，会出现“纯手打低分 + 砸道具高分 = 高分带金星”漏洞；若每日挑战同日可反复计周赛分，可无限刷榜；必须按最高分那局是否未用道具/加成/复活决定金星，且每日挑战每天仅首次通关计 15 周赛分（归属 Task 5）。

---

## File Structure

| 路径（均相对于 `cocos-port/`） | 职责与变更 |
| :--- | :--- |
| `assets/scripts/core/game-core.ts` | 无限关 `getLevelDef(idx)` 与 10 章蓝图/白名单、老存档迁移 `tt_schema_v = '2'`、Boss 首通大奖与 `tt_cosmetics`、`hookLimit` 正交限钩模式、`rescue` 寻宝目标、`aim` 局前加成、`twinPair` / `morphId` 团子、`lotus` / `vortex` 规则、每日挑战池筛选 |
| `assets/scripts/core/ranking.ts`（新建） | 零 `cc` 依赖的 `RankingProvider` / `FriendBoardHost` 契约与 `LocalSimRankingProvider` / `LocalFriendBoardHost`（含 6 邻居、日榜领奖、30 人只升不降周赛） |
| `assets/scripts/view/rule-view.ts` | 新增 `lotus` 荷叶遮掩（叶脉、微抖色角、掀飞粒子）与 `vortex` 漩涡轨道水纹/反转预警及新规则卡动画 |
| `assets/scripts/view/rank-view.ts`（新建） | 三 Tab 排行榜弹窗（Tab 1 调 `FriendBoardHost` 槽位、Tab 2 日榜+挑战预览+领奖、Tab 3 30 人周赛+段位徽章+跨周结算）与结算页超越条 |
| `assets/scripts/view/renderer.ts` | 虚拟窗口选关地图（`CHAPTER_SIZE = 10` + 10 章主题 + 困难关标牌 + 动态高度）、活页贴纸册、局内限钩/寻宝/双胞胎/变脸/瞄准虚线绘制、`'rank'` 场景路由与奖杯入口 |
| `assets/scripts/view/game-view.ts` | 接入 `LocalSimRankingProvider` / `LocalFriendBoardHost`、奖杯/每日挑战跳转 `'rank'`、去除 `LEVELS.length` 进关截断、动态 `resizeMap` |
| `assets/scripts/view/audio.ts` & `audio-catalog.ts` | 新增掀荷叶、漩涡预警、双胞胎入槽、变脸叮咚、寻宝拉起、段位晋级 WebAudio 音效 |
| `tools/balance-sim.ts` | 扩展 `careful` 机器人支持新目标/规则/团子，升级 4 档锯齿波胜率标尺，支持 `1-100` 与 `101-130` 批量验证 |
| `test/infinite-levels.test.ts`（新建） | 无限关确定性、10 章蓝图、白名单黑名单、数值天花板、老存档迁移、Boss 首通大奖单测 |
| `test/modes.test.ts`（新建） | 限钩模式正交化、时间系折算、寻宝目标、`aim` 局前加成、`usedAnyAid` 判定单测 |
| `test/special-dolls.test.ts`（新建） | 双胞胎 6/7 格爆消与拆分、变脸团子纯额外红利位与锁定/魔法棒隔离单测 |
| `test/ranking.test.ts`（新建） | `FriendBoardHost`、`noProp` 最高分覆盖、每日领奖、30 人周赛防刷/只升不降/温和 NPC 封顶单测 |
| `test/rules.test.ts`、`test/core.test.ts`、`test/renderer.test.ts`、`test/map-layout.test.ts` | 补充荷叶/漩涡规则单测，同步 10 关/章与动态地图布局断言 |

---

### Task 1: 存档迁移（`tt_schema_v = '2'`）、10 章蓝图与 100→∞ 无限关生成器

**Files:**
- Modify: `cocos-port/assets/scripts/core/game-core.ts:345-360, 425-760, 1245-1435, 1748-2065, 2910-2960`
- Modify: `cocos-port/test/core.test.ts`, `cocos-port/test/rules.test.ts`
- Test: `cocos-port/test/infinite-levels.test.ts`

**Interfaces:**
- Consumes: 现有 `DOLL_IDS`, `ITEMS`, `rollDolls`, `hashStr`, `seededRandom`, `KVStorage`, `ClawGame`
- Produces:
  - `export const CHAPTER_LEVELS = 10;`
  - `export const INITIAL_LEVEL_COUNT = 100;`
  - `export const STICKER_STARS = [6, 12, 18, 24, 30];`
  - `export type RuleId = 'belt' | 'lotus' | 'ice' | 'vortex' | 'night' | 'twin';`（Task 1 先完成类型与 `RULES` 静态元数据注册，Task 4 实现 `lotus`/`vortex` 运行时逻辑）
  - `export type LevelKind = 'normal' | 'breather' | 'hard' | 'boss';`
  - `export interface ChapterBlueprint { id: number; name: string; rules: RuleId[]; pairRules?: [RuleId, RuleId][]; themeKey: string; mascot: DollId; }`
  - `export const CHAPTER_BLUEPRINTS: ChapterBlueprint[];`
  - `export const RULE_PAIR_WHITELIST: readonly [RuleId, RuleId][];`
  - `export const RULE_PAIR_BLACKLIST: readonly [RuleId, RuleId][];`
  - `export function getLevelDef(idx: number): LevelDef;`
  - `export function rulesForLevel(idx: number): LevelRule[];`
  - `export const LEVELS: LevelDef[];`（前 100 关兼容视图）
  - `export interface CosmeticsRec { badges: string[]; titles: string[]; stampCount: number; }`
  - `ClawGame.visibleStickerPages: number`, `ClawGame.cosmetics: CosmeticsRec`, `ClawGame.winBossBonus: { coins: number; prop: PropId; propCount: number; badgeId?: string } | null`

- [ ] **Step 1: 编写无限关、数值天花板、白名单、Boss 首通大奖与老存档迁移失败测试**

创建 `cocos-port/test/infinite-levels.test.ts`，覆盖：
```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, MemoryStorage, CHAPTER_LEVELS, CHAPTER_ROSTERS, INITIAL_LEVEL_COUNT,
  STICKER_STARS, LEVELS, RULE_PAIR_BLACKLIST, getLevelDef, rulesForLevel, ITEMS, DOLL_IDS,
} from '../assets/scripts/core/game-core.ts';

test('10 章团子名单覆盖全部 39 款且每章满足 3普/2稀/1传', () => {
  assert.equal(CHAPTER_LEVELS, 10);
  assert.equal(CHAPTER_ROSTERS.length, 10);
  const covered = new Set(CHAPTER_ROSTERS.flat());
  assert.equal(covered.size, DOLL_IDS.length);
  CHAPTER_ROSTERS.forEach((roster, ch) => {
    const count = (r: string) => roster.filter(id => ITEMS[id].rarity === r).length;
    assert.ok(count('common') >= 3 && count('rare') >= 2 && count('legend') >= 1, `第 ${ch + 1} 章稀有度不足`);
  });
});

test('getLevelDef 确定性覆盖 1~500 关、守住四条数值红线与规则黑名单', () => {
  assert.equal(LEVELS.length, INITIAL_LEVEL_COUNT);
  for (const idx of [0, 9, 49, 99, 100, 237, 499]) {
    assert.deepEqual(getLevelDef(idx), getLevelDef(idx), `idx=${idx} 必须确定性一致`);
  }
  for (let idx = 0; idx < 500; idx++) {
    const lv = getLevelDef(idx);
    const rules = rulesForLevel(idx);
    assert.ok(Object.keys(lv.dolls).length <= 6, `idx=${idx} 款数超上限`);
    assert.ok(lv.swing <= 2.15, `idx=${idx} 摆速超上限`);
    const obs = lv.rocks + lv.puffers + (lv.bubbles ?? 0);
    assert.ok(obs <= (lv.kind === 'boss' ? 9 : 7), `idx=${idx} 障碍超上限`);
    if (rules.length === 2) {
      const ids = rules.map(r => r.id);
      const banned = RULE_PAIR_BLACKLIST.some(([a, b]) => ids.includes(a) && ids.includes(b));
      assert.equal(banned, false, `idx=${idx} 命中黑名单规则组合: ${ids.join('+')}`);
    }
  }
});

test('老存档 30 关满星升级迁移：保留资产并把 claimed=[0..5] 收敛到 [0..2]', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_init2', '1');
  storage.setItem('tt_unlock', '30');
  storage.setItem('tt_coins', '320');
  storage.setItem('tt_stars', JSON.stringify(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i, 3]))));
  storage.setItem('tt_stickers', JSON.stringify({ bought: [2, 17, 29], claimed: [0, 1, 2, 3, 4, 5] }));
  const g = new ClawGame({ storage });
  assert.equal(storage.getItem('tt_schema_v'), '2');
  assert.equal(g.unlock, 30);
  assert.equal(g.coins, 320);
  assert.deepEqual(STICKER_STARS, [6, 12, 18, 24, 30]);
  assert.equal(g.pageClaimed(0), true);
  assert.equal(g.pageClaimed(2), true);
  assert.equal(g.pageClaimed(3), false, '新版 Ch.4 (31~40关) 迁移后不可误标已领');
  assert.equal(g.pageClaimed(5), false, '新版 Ch.6 (51~60关) 迁移后不可误标已领');
  assert.equal(g.stickerOwned(29), true, '旧版已购贴纸必须保留');
});

test('无限解锁与章节 Boss 首通大奖（含第 100 关纪念邮戳，二通不重复领）', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '100');
  const g = new ClawGame({ storage });
  g.startLevel(99);
  const coinsBefore = g.coins;
  g.groupsDone = 99;
  g.checkGoal();
  assert.equal(g.unlock, 101, '通关第 100 关必须解锁第 101 关');
  assert.equal(g.nextLevelIdx, 100);
  assert.ok(g.winBossBonus && g.winBossBonus.coins >= 280 && g.winBossBonus.badgeId === 'stamp_100');
  assert.ok(g.cosmetics.badges.includes('stamp_100'));
  assert.ok(g.coins >= coinsBefore + 280);
  // 再次通关第 100 关不再发首通 Boss 大奖
  g.startLevel(99);
  g.groupsDone = 99;
  g.checkGoal();
  assert.equal(g.winBossBonus, null);
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `cd cocos-port && node --test test/infinite-levels.test.ts`
Expected: FAIL（`getLevelDef`、`rulesForLevel`、`INITIAL_LEVEL_COUNT`、`RULE_PAIR_BLACKLIST` 未导出）。

- [ ] **Step 3: 在 `cocos-port/assets/scripts/core/game-core.ts` 实现无限关引擎、10 章蓝图、老存档迁移与 Boss 首通大奖**

要点：
- 将 `CHAPTER_LEVELS` 改为 `10`，`STICKER_STARS` 改为 `[6, 12, 18, 24, 30]`，把 `DOLL_IDS` 全部 39 款均匀重排进 10 章 `CHAPTER_ROSTERS`（每章 3~4 款首发，保证 ≥3 普 2 稀 1 传，保留 `rosterOf(idx)` 对 `idx >= 100` 按 `ch % 10` 巡回）。
- 定义 `HANDCRAFTED_LEVELS`（1~10 关新手心流）、`CHAPTER_BLUEPRINTS`（10 章主题与主打规则）、`RULE_PAIR_WHITELIST` 与 `RULE_PAIR_BLACKLIST`；同步将 `RuleId` 扩展为 6 条并注册 `RULES.lotus` / `RULES.vortex` 静态文案，使 Task 1 编译与测试零类型错误；`getLevelDef(idx)` 与 `rulesForLevel(idx)` 支持任意 `idx >= 0`（Ch.2~Ch.10 严格走 Spec 5.2 锯齿波，`idx >= 100` 按 `seededRandom(hashStr('level-v2-' + idx))` 确定性生成并套用四条数值红线）。
- 连败保护升级：连败 3 次开局送对症道具（障碍总数 `>= 4` 或有荷叶/冰封时送 `hammer`，否则送 `wand`），补充对应单测断言。
- 保留 `LEVELS = Array.from({ length: INITIAL_LEVEL_COUNT }, (_, i) => getLevelDef(i))` 与 `LEVEL_RULES = Array.from({ length: INITIAL_LEVEL_COUNT }, (_, i) => rulesForLevel(i))`；移除 `unlock` 与 `nextLevelIdx` 的 `LEVELS.length` 截断；贴纸册改为动态 `visibleStickerPages = Math.max(10, Math.ceil(this.unlock / CHAPTER_LEVELS))`。
- 在 `ClawGame` 构造函数中执行 `migrateStorage()`：若 `tt_schema_v !== '2'`，将已有 `tt_stickers.claimed` 按 `[...new Set(claimed.map(p => Math.floor(p / 2)))]` 收敛，保留 `bought` 与其他全部存档键，写入 `tt_schema_v = '2'`。
- 在 `endWin()` 中：当 `!this.daily && this.level.kind === 'boss'` 且 `tt_boss_claimed` 未含当前 `levelIdx` 时，发放首通大奖（常规章 Boss：`+80 金币` + 轮换基础道具 `×1`；`levelIdx === 99` 额外 `+200 金币` + `wand ×2` + 解锁 `stamp_100` 写入 `tt_cosmetics`），并记录 `winBossBonus`。
- 同步更新 `test/core.test.ts` 与 `test/rules.test.ts` 中写死 30 关 / 每章 5 关的旧测试断言以适配 10 关/章新结构（保留原有 4 条规则逻辑测试不删减）。

- [ ] **Step 4: 运行全量单测验证通过**

Run: `cd cocos-port && node --test test/`
Expected: 全部测试文件 PASS。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/assets/scripts/core/game-core.ts cocos-port/test/infinite-levels.test.ts cocos-port/test/core.test.ts cocos-port/test/rules.test.ts
git commit -m "feat: 实现 100+ 无限关引擎、10 章锯齿波蓝图与老存档迁移"
```

---

### Task 2: 正交限钩模式（`hookLimit`）、寻宝目标（`rescue`）与局前精准虚线（`aim`）

**Files:**
- Modify: `cocos-port/assets/scripts/core/game-core.ts:110-188, 362-375, 520-555, 1045-1055, 1120-1200, 1780-1855, 2045-2170, 2480-2640, 2720-2970, 3085-3305`
- Test: `cocos-port/test/modes.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `getLevelDef`, `LevelDef`, `ClawGame`
- Produces:
  - `ItemKind` 新增 `'treasure'`，`ItemId` / `ITEMS` 新增 `treasure: { kind: 'treasure', name: '大礼盒', weight: 1.85, score: 300 }`
  - `LevelGoal.type`: `'groups' | 'score' | 'order' | 'combo' | 'rescue'`
  - `LevelDef.hookLimit?: number`
  - `FailReason`: `'' | 'full' | 'time' | 'hooks'`
  - `BoostId`: `'time' | 'wild' | 'aim'`（`BOOSTS.aim = { name: '精准虚线', price: 50, desc: '前 5 钩显示落点虚线' }`）
  - `ClawGame` 新增状态：`isHookLimited: boolean`, `hooksLeft: number`, `hooksMax: number`, `rescueDone: number`, `aimGuideLeft: number`, `usedAnyAid: boolean`
  - `ClawGame.refundHook(): void`（供 Task 4 掀荷叶返还钩数调用）

- [ ] **Step 1: 编写限钩模式折算、寻宝拉起、局前 `aim` 与 `usedAnyAid` 失败测试**

创建 `cocos-port/test/modes.test.ts`，覆盖：
```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClawGame, PondItem, MemoryStorage, seededRandom, BOOSTS, BOOST_IDS } from '../assets/scripts/core/game-core.ts';

test('限钩模式：不随时间流逝超时，放钩扣 1、金钩牌 +2、结算每剩 1 钩 +40 分', () => {
  const g = new ClawGame({ random: seededRandom(1), storage: new MemoryStorage() });
  g.startLevel(6); // Ch.1 第 7 关为限钩教学关
  assert.equal(g.isHookLimited, true);
  assert.ok(g.hooksLeft > 0);
  const startHooks = g.hooksLeft;
  for (let i = 0; i < 600; i++) g.step(1 / 60); // 10s 过去不超时
  assert.equal(g.scene, 'play');
  g.tap();
  assert.equal(g.hooksLeft, startHooks - 1);
  // 抓到 star（金钩牌）立刻 +2 钩且不入槽
  const star = new PondItem('star', g.claw.x, 320, 12);
  star.driftAmp = 0;
  g.items = [star];
  g.claw.state = 'SWING';
  g.tap();
  for (let i = 0; i < 120; i++) g.step(1 / 60);
  assert.equal(g.hooksLeft, startHooks, '扣 1 后金钩牌 +2，最终比初值少 0');
  assert.equal(g.tray.filter(Boolean).length, 0);
});

test('限钩模式复活与时间系折算：槽满复活不加钩，钩尽复活 +5 钩；局前 time 转 +3 钩；连胜 +2 钩', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_winstreak', '2');
  const g = new ClawGame({ random: seededRandom(2), storage });
  g.startLevel(6);
  const withStreak = g.hooksLeft;
  g.startLevel(6, { time: true });
  assert.equal(g.hooksLeft, withStreak + 3);
  assert.equal(g.usedAnyAid, true);
  // 钩尽失败与复活 +5 钩
  g.hooksLeft = 0;
  g.step(1 / 60);
  assert.equal(g.scene, 'fail');
  assert.equal(g.failReason, 'hooks');
  assert.equal(g.revive(), true);
  assert.equal(g.scene, 'play');
  assert.equal(g.hooksLeft, 5);
});

test('寻宝目标：大礼盒拉顶直接计入目标 +300 分且不占 7 格槽，并可与限钩叠加', () => {
  const g = new ClawGame({ random: seededRandom(3), storage: new MemoryStorage() });
  g.startLevel(13); // Ch.2 第 14 关首次寻宝关
  assert.equal(g.level.goal.type, 'rescue');
  const box = g.items.find(it => it.typeId === 'treasure');
  assert.ok(box, '池底必须生成 treasure');
  assert.ok(box.y >= 420);
  // 模拟将礼盒摆到钩子正下方并拉起
  box.x = g.claw.x; box.ax = g.claw.x; box.y = 300; box.ay = 300; box.driftAmp = 0;
  g.items = [box];
  g.tap();
  for (let i = 0; i < 300; i++) g.step(1 / 60);
  assert.equal(g.rescueDone, 1);
  assert.equal(g.tray.filter(Boolean).length, 0);
  assert.ok(g.score >= 300);
});

test('局前准备卡第 3 槽 aim（前 5 钩精准虚线）与 usedAnyAid 追踪', () => {
  assert.deepEqual(BOOST_IDS, ['time', 'wild', 'aim']);
  assert.equal(BOOSTS.aim.price, 50);
  const g = new ClawGame({ random: seededRandom(4), storage: new MemoryStorage() });
  g.startLevel(0);
  assert.equal(g.aimGuideLeft, 0);
  assert.equal(g.usedAnyAid, false);
  g.startLevel(0, { aim: true });
  assert.equal(g.aimGuideLeft, 5);
  assert.equal(g.usedAnyAid, true);
  g.tap();
  assert.equal(g.aimGuideLeft, 4);
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `cd cocos-port && node --test test/modes.test.ts`
Expected: FAIL（`isHookLimited`、`hooksLeft`、`BOOSTS.aim`、`treasure` 未定义）。

- [ ] **Step 3: 在 `cocos-port/assets/scripts/core/game-core.ts` 实现限钩、寻宝与 `aim` 逻辑**

要点：
- 扩展 `ITEMS.treasure`、`LevelGoal.type`、`LevelDef.hookLimit`、`FailReason`、`BOOST_IDS` / `BOOSTS.aim`；在 `HANDCRAFTED_LEVELS` 第 7 关（`idx = 6`）配置 `hookLimit`，在 `getLevelDef()` 章内第 4/8 关配置限钩与寻宝轮换（Ch.2 第 14 关起开放寻宝）。
- `startLevel` 初始化：`isHookLimited = (lv.hookLimit ?? 0) > 0`、`hooksMax = lv.hookLimit`（叠加连败保护 `+4`、连胜 ≥2 `+2`、局前 `time` `+3`）、`hooksLeft = hooksMax`、`rescueDone = 0`、`aimGuideLeft = boosts.aim ? 5 : 0`、`usedAnyAid = Boolean(boosts.time || boosts.wild || boosts.aim)`。
- `launchClaw`：限钩关扣 `hooksLeft -= 1`；若 `aimGuideLeft > 0` 则 `aimGuideLeft -= 1`；提供 `refundHook()` 供掀荷叶返还。
- `update`：限钩关不减 `timeLeft`，改为在 `hooksLeft <= 0 && !this.hookBusy() && !this.items.some(i => i.state === 'deliver') && !this.clearing && !this.crisis` 时触发 `endFail('hooks')`。
- `onHookHit` / `deliverItem`：`star` 在限钩关 `+2 钩`（发射 `text` 事件 `+2 钩`）；`treasure` 拉到顶直接 `rescueDone += 1`、`score += 300`、触发礼花与 `checkGoal()`，不进入槽位。
- `golden` 消除在限钩关 `+1 钩`；`endWin()` 剩余奖励分在限钩关按 `hooksLeft * 40`，三星按剩余钩数占比（10% / 25% / Boss 18%）；`useProp` 与 `revive` 均置 `usedAnyAid = true`；`revive()` 对 `failReason === 'hooks'` 续 `+5 钩`、对 `'full'` 只清槽不加钩。

- [ ] **Step 4: 运行全量单测验证通过**

Run: `cd cocos-port && node --test test/`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/assets/scripts/core/game-core.ts cocos-port/test/modes.test.ts
git commit -m "feat: 新增正交限钩模式、寻宝目标与局前精准虚线加成"
```

---

### Task 3: 丝带双胞胎（`twinPair`）与变脸/害羞团子（`morphId`）

**Files:**
- Modify: `cocos-port/assets/scripts/core/game-core.ts:530-555, 780-845, 2060-2175, 2700-2855, 2965-3088, 3135-3330, 3570-3640`
- Test: `cocos-port/test/special-dolls.test.ts`

**Interfaces:**
- Consumes: Task 1 `getLevelDef`, Task 2 `ClawGame`
- Produces:
  - `LevelDef` 新增：`twinPairs?: number`（第 26 关起）、`morphs?: number`（第 52 关起）
  - `PondItem` 新增：`twinPair: boolean`, `morphId: DollId | null`, `morphT: number`, `morphWarn: boolean`
  - `GameEvent` 新增：`{ type: 'sfx'; name: SfxName }` 中的 `'morph'` / `'twinPair'`（或复用事件通知表现层）

- [ ] **Step 1: 编写双胞胎满槽/拆分与变脸团子纯额外红利位/魔法棒隔离失败测试**

创建 `cocos-port/test/special-dolls.test.ts`，覆盖：
```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClawGame, PondItem, MemoryStorage, seededRandom, DOLL_IDS } from '../assets/scripts/core/game-core.ts';

test('丝带双胞胎：生成后基础池每款总数（双胞胎按×2）恒为 3 的倍数', () => {
  const g = new ClawGame({ random: seededRandom(7), storage: new MemoryStorage() });
  g.startLevel(25); // 第 26 关双胞胎首发
  const pairs = g.items.filter(it => it.twinPair);
  assert.ok(pairs.length >= 1, '第 26 关应生成丝带双胞胎');
  assert.ok(pairs.every(it => !it.honey && !it.magnet && !it.morphId), '特殊标记必须互斥');
  DOLL_IDS.forEach(id => {
    const count = g.items
      .filter(it => it.typeId === id && !it.morphId)
      .reduce((s, it) => s + (it.twinPair ? 2 : 1), 0);
    assert.equal(count % 3, 0, `${id} 含双胞胎计数应为 3 的倍数`);
  });
});

test('丝带双胞胎 6/7 格边界：槽内有同款直接 1+2 爆消；无同款则第 1 只进槽触发危机、第 2 只拆散回池', () => {
  const g = new ClawGame({ random: seededRandom(8), storage: new MemoryStorage() });
  g.startLevel(0);
  // 场景 A：槽内已有 1 只 cat + 5 只杂项（共 6 格），抓起 cat 双胞胎 → 直接 1+2 爆消
  const filler: ('rabbit' | 'bear' | 'strawberry')[] = ['rabbit', 'rabbit', 'bear', 'bear', 'strawberry'];
  g.tray = [new PondItem('cat', 0, 0, 18), ...filler.map(id => new PondItem(id, 0, 0, 18)), null];
  const pairA = new PondItem('cat', g.claw.x, 300, 22); pairA.twinPair = true; pairA.driftAmp = 0;
  g.items = [pairA];
  g.tap();
  for (let i = 0; i < 180; i++) g.step(1 / 60);
  assert.equal(g.groupsDone, 1, '6/7 格有同款必须 1+2 即时爆消');
  assert.equal(g.tray.filter(Boolean).length, 5);

  // 场景 B：槽内 6 只均无 cat，抓起 cat 双胞胎 → 第 1 只进第 7 格触发槽满危机，第 2 只变为单体回池
  g.startLevel(0);
  g.tray = ['rabbit', 'rabbit', 'bear', 'bear', 'strawberry', 'strawberry'].map(id => new PondItem(id as 'rabbit', 0, 0, 18)).concat([null]);
  const pairB = new PondItem('cat', g.claw.x, 300, 22); pairB.twinPair = true; pairB.driftAmp = 0;
  g.items = [pairB];
  g.tap();
  for (let i = 0; i < 180; i++) g.step(1 / 60);
  assert.equal(g.tray.filter(Boolean).length, 7);
  assert.equal(g.crisis, true, '必须进入槽满危机');
  const dropped = g.items.find(it => it.typeId === 'cat' && (it.state === 'falling' || it.state === 'pond') && !it.twinPair);
  assert.ok(dropped, '第 2 只必须解结为普通单体掉回池塘');
});

test('魔法棒只需 1 只时允许拆分池中双胞胎', () => {
  const g = new ClawGame({ random: seededRandom(9), storage: new MemoryStorage() });
  g.startLevel(0);
  g.tray = [new PondItem('cat', 0, 0, 18), new PondItem('cat', 0, 0, 18), null, null, null, null, null];
  const pair = new PondItem('cat', 180, 350, 22); pair.twinPair = true;
  g.items = [pair];
  g.props = { ...g.props, wand: 1 };
  assert.equal(g.useProp('wand'), true);
  assert.equal(g.groupsDone, 1);
  const left = g.items.find(it => it.typeId === 'cat' && it.state === 'pond');
  assert.ok(left && !left.twinPair, '拆完后应剩 1 只普通单体 cat 留在池塘');
});

test('变脸团子：纯额外红利位生成、4s 切换、命中即锁定、魔法棒忽略未锁定变脸团子', () => {
  const g = new ClawGame({ random: seededRandom(10), storage: new MemoryStorage() });
  g.startLevel(51); // 第 52 关变脸团子首发
  const morphs = g.items.filter(it => it.morphId !== null);
  assert.ok(morphs.length >= 1 && morphs.length <= 2);
  // 扣除未锁定变脸位后，基础池每款总数仍为 3 的倍数
  DOLL_IDS.forEach(id => {
    const baseCount = g.items
      .filter(it => it.typeId === id && it.morphId === null)
      .reduce((s, it) => s + (it.twinPair ? 2 : 1), 0);
    assert.equal(baseCount % 3, 0, `扣除变脸位后 ${id} 基础池应恒为 3 的倍数`);
  });
  // 4s 后切换形态
  const m = morphs[0];
  const before = m.typeId;
  const alt = m.morphId;
  for (let i = 0; i < 250; i++) { g.timeLeft = 50; g.step(1 / 60); }
  assert.equal(m.typeId, alt);
  assert.equal(m.morphId, before);
  // 魔法棒忽略池中未锁定变脸团子
  g.tray = [new PondItem(m.typeId, 0, 0, 18), new PondItem(m.typeId, 0, 0, 18), null, null, null, null, null];
  g.items = [m];
  g.props = { ...g.props, wand: 1 };
  assert.equal(g.useProp('wand'), false, '池中只有未锁定变脸团子时魔法棒不可选中');
  // 命中瞬间锁定形态
  m.x = g.claw.x; m.ax = g.claw.x; m.y = 300; m.ay = 300; m.driftAmp = 0;
  g.tap();
  for (let i = 0; i < 60; i++) g.step(1 / 60);
  assert.equal(m.morphId, null, '命中后形态必须锁定');
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `cd cocos-port && node --test test/special-dolls.test.ts`
Expected: FAIL（`twinPair` / `morphId` 字段与逻辑未实现）。

- [ ] **Step 3: 在 `cocos-port/assets/scripts/core/game-core.ts` 实现双胞胎与变脸团子**

要点：
- 在 `getLevelDef()` 中按 Spec 5.3 配置 `twinPairs`（第 26 关起 `1~2` 只，Boss 关减半或 1 只）和 `morphs`（第 52 关起 `1~2` 只）。
- 生成阶段：
  - 先按基础 3 的倍数配比生成池中团子；将同款未带特殊标记的每 2 只合并为 1 只 `twinPair = true`（半径 `+4px`，拉升时重量乘 `1.35`），确保 `twinPair / honey / magnet` 互斥；
  - 再从本局已出场的团子款中随机选 2 款作为 `typeId` 与 `morphId`，额外追加 `lv.morphs` 只纯红利变脸团子。
- `deliverItem` / `trayArrive`：当 `it.twinPair` 拉至顶部时：
  - 计算空槽数 `free`。若 `free >= 2`，生成孪生兄弟 `twin2 = new PondItem(it.typeId, it.x, it.y, it.r - 4)` 与 `it`（去除 `twinPair`）一起投递进 2 个空槽；
  - 若 `free === 1`：检查槽内是否已有同款或 `wild` 可与这 2 只凑齐 3 只；若可凑三，直接将槽中已有 1 只 + `it` + `twin2` 触发 `eliminate()` 即时爆消；否则只投递 `it` 占满第 7 格（触发常规 `crisis` 检查），`twin2` 以 `state = 'falling'` 掉回池塘。
- `wandPlan` 与 `resolveTray`（`pullOrphans`）：
  - 池内筛选明确排除 `it.morphId !== null`；
  - 若只需从池中抽 1 只而匹配到 `twinPair` 实体，执行拆分：克隆 1 只单体作为消除件，原实体设 `twinPair = false`、`r -= 4` 留在池塘；
  - `pullOrphans()` 改为按槽内同款差额直接补齐，不再强假设全池数量模 3。
- `updateItems`：推进未锁定变脸团子的 `morphT`，在 `3.4s..4.0s` 置 `morphWarn = true`，满 `4.0s` 互换 `typeId` 与 `morphId`（同步更新 `type = ITEMS[typeId]`）；在 `onHookHit` 命中瞬间置 `it.morphId = null; it.morphWarn = false`。

- [ ] **Step 4: 运行全量单测验证通过**

Run: `cd cocos-port && node --test test/`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/assets/scripts/core/game-core.ts cocos-port/test/special-dolls.test.ts
git commit -m "feat: 实现丝带双胞胎与变脸团子及满槽/拆分边界处理"
```

---

### Task 4: 荷叶遮掩（`lotus`）与漩涡池塘（`vortex`）规则逻辑

**Files:**
- Modify: `cocos-port/assets/scripts/core/game-core.ts:424-518, 760-850, 1008-1020, 1705-1775, 2195-2450, 2700-2855, 3110-3245, 3410-3650`
- Test: `cocos-port/test/rules.test.ts`

**Interfaces:**
- Consumes: Task 1 `rulesForLevel`, Task 2 `refundHook`, Task 3 `PondItem`
- Produces:
  - `RuleId`: `'belt' | 'lotus' | 'ice' | 'vortex' | 'night' | 'twin'`
  - `RULE_IDS`: `['belt', 'lotus', 'ice', 'vortex', 'night', 'twin']`
  - `export interface LotusLeaf { x: number; y: number; r: number; vx: number; lane: number; ring: number; angle: number; }`
  - `RULE_CFG.lotus`: `{ leaves: [3, 4, 5], radius: 36, driftSpd: 14, bounceTime: 0.22, bossEvery: 14, bossAdd: 2, maxLeaves: 5 }`
  - `RULE_CFG.vortex`: `{ cx: 187.5, cy: 380, outerRx: 132, outerRy: 98, innerRx: 66, innerRy: 50, outerSpd: [0.35, 0.48, 0.62], innerSpd: [-0.52, -0.70, -0.88], flipEvery: 12, flipWarn: 1 }`
  - `RuleFx` 新增：`'lotusFlip' | 'lotusSpawn' | 'vortexWarn' | 'vortexFlip'`
  - `ClawGame` 新增：`lotusLeaves: LotusLeaf[]`, `vortexDir: 1 | -1`, `isCovered(it: PondItem): boolean`

- [ ] **Step 1: 在 `cocos-port/test/rules.test.ts` 新增荷叶遮掩与漩涡池塘及双规则联动失败测试**

追加测试用例覆盖：
- **荷叶免疫与掀叶不耗钩**：荷叶半径 `36` 盖住一枚炸弹（包括边缘内），下钩触及荷叶完整圆 → 荷叶掀飞（发射 `lotusFlip`）、炸弹不爆炸、钩子短弹回且在限钩关返还本钩；
- **荷叶道具穿透边界**：`hammer` 一次清空全部 `lotusLeaves`；`wand` / `magnetPull` / `honeyBuddy` 不选中 `isCovered(it)` 的团子；`ice` 滑动物品撞到荷叶可掀飞荷叶；
- **荷叶 Boss 再生与双规则运动**：Boss 关经过 `14s` 补 2 片荷叶（上限 5）；`lotus + vortex` 下荷叶随外圈公转，`lotus + belt` 下荷叶随上层水道移动；
- **漩涡公转与反向**：团子按内外椭圆轨道反向公转（普通/石头偏外圈、稀有/传说/万能/寻宝偏内圈）；Boss 关 `12s` 时 `vortexDir` 反转并发出 `vortexWarn`/`vortexFlip`；`magnetPull` 将同款吸到外圈顶部 12 点钟位置。

- [ ] **Step 2: 运行测试验证失败**

Run: `cd cocos-port && node --test test/rules.test.ts`
Expected: FAIL（`lotus` / `vortex` 规则与 `isCovered` 未实现）。

- [ ] **Step 3: 在 `cocos-port/assets/scripts/core/game-core.ts` 实现 `lotus` 与 `vortex` 规则**

要点：
- 将 `'lotus'` 与 `'vortex'` 加入 `RuleId`、`RULE_IDS`、`RULES`、`RULE_CFG`；同步更新 Task 1 中 Ch.3（荷叶莲池）与 Ch.5（甜心漩涡）的主打规则引用。
- **荷叶 (`lotus`)**：
  - `setupLotus()` 生成 `leaves` 片荷叶（单规则水平慢漂；`lotus+belt` 绑 `lane = 0`；`lotus+vortex` 绑 `ring = 0` 均匀分布角度）；
  - `isCovered(it)`：存在任一 `leaf` 使 `hypot(it.x - leaf.x, it.y - leaf.y) <= leaf.r` 即为真；
  - `hookCollide(c)` 中优先检测钩尖是否命中任一 `leaf`（距离 `<= leaf.r`）：命中即移除该荷叶、发射 `rule: 'lotusFlip'` 与 `sfx: 'lotusFlip'`、将钩子设为短距弹回（`0.22s`），若 `isHookLimited` 调用 `refundHook()`；然后对池中物品碰撞跳过 `isCovered(it)`；
  - `useProp('hammer')` 清空 `lotusLeaves`；`wandPlan` / `magnetPull` / `honeyBuddy` 跳过 `isCovered(it)`；`updateSlide` 检测滑动撞荷叶掀飞；`updateRules` 推进荷叶运动与 Boss `14s` 补叶。
- **漩涡 (`vortex`)**：
  - `PondItem` 增加 `vortexRing = -1`、`vortexAngle = 0`；`setupVortex()` 将普通/石头/炸弹优先分配至外圈 (`ring = 0`)，稀有/传说/万能/寻宝优先内圈 (`ring = 1`)，按角间距均匀分布；
  - `updateRules()` 推进公转坐标与 Boss `12s` 提前 `1s` 预警并翻转 `vortexDir`；
  - `useProp('shuffle')` 重排轨道角度并把槽内已有款切至外圈；`magnetPull` 将最近同款移至外圈 `-Math.PI / 2`（12 点钟）附近。

- [ ] **Step 4: 运行全量单测验证通过**

Run: `cd cocos-port && node --test test/`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/assets/scripts/core/game-core.ts cocos-port/test/rules.test.ts
git commit -m "feat: 实现荷叶遮掩与漩涡池塘章节规则及双规则联动"
```

---

### Task 5: 排行榜核心契约、本地模拟实现（`core/ranking.ts`）与每日挑战联动

**Files:**
- Create: `cocos-port/assets/scripts/core/ranking.ts`
- Modify: `cocos-port/assets/scripts/core/game-core.ts:355-362, 1045-1052, 1420-1435, 1680-1705, 1945-1958, 2912-2955`
- Test: `cocos-port/test/ranking.test.ts`

**Interfaces:**
- Consumes: `KVStorage`, `MemoryStorage`, `DollId`, `PropId`, `hashStr`, `seededRandom`, `ClawGame`
- Produces (`core/ranking.ts`):
  - `export type RankBoardType = 'friends' | 'daily' | 'weekly';`
  - `export type WeeklyTier = 0 | 1 | 2 | 3 | 4;`
  - `export const WEEKLY_TIER_NAMES: readonly string[];`（5 个手账段位名）
  - `export interface RankEntry`, `RankReward`, `DailyRewardClaim`, `WeeklyLeagueState`（精确对齐 Spec 8.2）
  - `export interface FriendBoardHost`, `export interface RankingProvider`（精确对齐 Spec 8.2）
  - `export function isoWeekId(day: string): string;`
  - `export class LocalFriendBoardHost implements FriendBoardHost`
  - `export class LocalSimRankingProvider implements RankingProvider`
- Produces (`game-core.ts`):
  - `SceneName` 新增 `'rank'`
  - `ClawGame.rankTab: RankBoardType`, `ClawGame.goRank(tab?: RankBoardType): void`
  - `ClawGame.lastWinDelta`: `{ firstClear: boolean; newStars: number; dailyFirstWin: boolean; noProp: boolean; subScore: number; subScoreType: 'time' | 'hooks' } | null`
  - `ClawGame.grantRankReward(reward: RankReward): void`（把金币、道具与 `badgeId` 落盘到 `coins` / `props` / `cosmetics`）

- [ ] **Step 1: 编写排行榜契约、`noProp` 覆盖、每日挑战防刷、周赛只升不降与温和 NPC 封顶失败测试**

创建 `cocos-port/test/ranking.test.ts`，覆盖：
```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClawGame, MemoryStorage, seededRandom } from '../assets/scripts/core/game-core.ts';
import { LocalFriendBoardHost, LocalSimRankingProvider, isoWeekId } from '../assets/scripts/core/ranking.ts';

test('日榜 noProp 金星覆盖：先纯手打 2000 分再砸道具 3000 分，榜单 3000 分不带金星', async () => {
  const storage = new MemoryStorage();
  const provider = new LocalSimRankingProvider(storage, () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12));
  await provider.submitDailyScore('2026-12-02', 2000, 18, 'time', true);
  let board = await provider.getDailyBoard('2026-12-02');
  let self = board.find(e => e.isSelf);
  assert.equal(self?.score, 2000);
  assert.equal(self?.noProp, true);

  await provider.submitDailyScore('2026-12-02', 3000, 10, 'time', false);
  board = await provider.getDailyBoard('2026-12-02');
  self = board.find(e => e.isSelf);
  assert.equal(self?.score, 3000);
  assert.equal(self?.noProp, false, '高分那局用了道具，不可继承旧局纯手打金星');
});

test('昨日日榜领奖防重与三档数值', async () => {
  const storage = new MemoryStorage();
  const provider = new LocalSimRankingProvider(storage, () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12));
  await provider.submitDailyScore('2026-12-01', 9999, 30, 'time', true);
  const claim = await provider.getUnclaimedDailyReward('2026-12-02');
  assert.ok(claim && claim.rank <= 3 && claim.reward.coins === 80);
  const r1 = await provider.claimDailyReward('2026-12-01');
  assert.equal(r1?.coins, 80);
  const r2 = await provider.claimDailyReward('2026-12-01');
  assert.equal(r2, null, '重复领奖必须返回 null');
});

test('周赛：30 人分组、每日挑战每天仅首通计 15 分、只升不降且跨周结算晋级', async () => {
  const storage = new MemoryStorage();
  let now = Date.UTC(2026, 11, 2, 10); // 周三
  const provider = new LocalSimRankingProvider(storage, () => '2026-12-02', () => now);
  const w1 = isoWeekId('2026-12-02');
  await provider.addWeeklyPoints(w1, 15, 'daily');
  await provider.addWeeklyPoints(w1, 15, 'daily'); // 同日第二次不重复计分
  const s1 = await provider.getWeeklyLeague(w1);
  assert.equal(s1.entries.length, 30);
  assert.equal(s1.entries.find(e => e.isSelf)?.score, 15, '同日每日挑战周赛分不可重复累加');

  // 加高分确保前 8 晋级，切到下一周验证 pendingSettle 与晋级，随后低分跨周验证永不掉段
  await provider.addWeeklyPoints(w1, 300, 'level');
  now = Date.UTC(2026, 11, 8, 10);
  const w2 = isoWeekId('2026-12-08');
  const s2 = await provider.getWeeklyLeague(w2);
  assert.ok(s2.pendingSettle?.promoted);
  const rew = await provider.claimWeeklyReward(w1);
  assert.ok(rew && rew.coins >= 60);
  assert.equal((await provider.getWeeklyLeague(w2)).tier, 1);

  // 第 2 周 0 分再跨到第 3 周：永不掉段
  now = Date.UTC(2026, 11, 15, 10);
  const w3 = isoWeekId('2026-12-15');
  const s3 = await provider.getWeeklyLeague(w3);
  assert.equal(s3.tier, 1, '周赛必须只升不降');
});

test('每日挑战选关池排除双钩/夜晚/变脸，FriendBoardHost 返回 6 位邻居并排序', async () => {
  const storage = new MemoryStorage();
  for (let d = 1; d <= 30; d++) {
    const day = `2026-12-${String(d).padStart(2, '0')}`;
    const g = new ClawGame({ storage, today: () => day, random: seededRandom(d) });
    g.startDaily();
    assert.equal(g.rules.length, 0, `${day} 每日挑战必须剥离章节规则`);
    assert.equal(g.items.some(it => it.morphId !== null), false, `${day} 每日挑战不出变脸团子`);
  }
  const host = new LocalFriendBoardHost(storage);
  await host.submitFriendProgress(15, 40);
  const list = host.getSimEntries() ?? [];
  assert.equal(list.length, 7); // 6 邻居 + 自己
  assert.ok(list.some(e => e.isSelf && e.score === 15));
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `cd cocos-port && node --test test/ranking.test.ts`
Expected: FAIL（`core/ranking.ts` 不存在）。

- [ ] **Step 3: 实现 `cocos-port/assets/scripts/core/ranking.ts` 并对接 `game-core.ts`**

要点：
- 新建 `assets/scripts/core/ranking.ts`：完整实现 Spec 8.2 的所有类型、`isoWeekId(day)`、`LocalFriendBoardHost`（6 个确定性邻居，分散在玩家进度前后便于触发“即将超越”）、`LocalSimRankingProvider`（持久化至 `tt_rank_v1`；日榜按日期种子生成 20 条参照成绩、最高分覆盖 `noProp`、昨日三档 `80/50/25` 领奖防重；周赛按周种子生成 29 个按周内已过小时线性增长且有上限封顶的 NPC、同日 `'daily'` 去重防刷、只升不降 5 段位与满段位连冠 `crowns`、跨周 `pendingSettle` 与 `claimWeeklyReward`）。
- 更新 `game-core.ts`：
  - `SceneName` 新增 `'rank'`，新增 `rankTab` 与 `goRank(tab = 'friends')`；
  - `dailyLevelIdx()` 从 `0..99` 中筛选不含 `twin`/`night` 原章节且剥离 `rules`、`morphs = 0` 的候选关池（允许限钩与寻宝）；
  - `endWin()` 汇总 `lastWinDelta`（首通标志、新增星数、今日首次每日挑战标志、`noProp = !this.usedAnyAid`、`subScore` 与 `subScoreType`），并在 `tt_daily` 持久化 `noPropBest`、`bestSub`、`bestSubType`、`bestNoProp`；新增 `grantRankReward(reward)` 发金币/道具/徽章。

- [ ] **Step 4: 运行全量单测验证通过**

Run: `cd cocos-port && node --test test/`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/assets/scripts/core/ranking.ts cocos-port/assets/scripts/core/game-core.ts cocos-port/test/ranking.test.ts
git commit -m "feat: 实现排行榜契约与本地模拟服务及每日挑战公平榜联动"
```

---

### Task 6: 新规则与新机制表现层（`rule-view.ts`、`renderer.ts` 局内与局前卡、`audio.ts`）

**Files:**
- Modify: `cocos-port/assets/scripts/view/rule-view.ts`
- Modify: `cocos-port/assets/scripts/view/renderer.ts`（局内 HUD、物品叠加态、瞄准虚线、3 格局前准备卡）
- Modify: `cocos-port/assets/scripts/view/audio.ts`, `cocos-port/assets/scripts/view/audio-catalog.ts`
- Test: `cocos-port/test/renderer.test.ts`, `cocos-port/test/audio.test.ts`

**Interfaces:**
- Consumes: Task 2 `isHookLimited` / `hooksLeft` / `rescueDone` / `aimGuideLeft`, Task 3 `twinPair` / `morphId` / `morphWarn`, Task 4 `lotusLeaves` / `vortexDir` / `isCovered` / `RuleFx`
- Produces:
  - `RULE_COLOR` 扩展 `lotus` 与 `vortex` 配色
  - `RuleView.onRuleFx` 处理 `'lotusFlip' | 'lotusSpawn' | 'vortexWarn' | 'vortexFlip'`
  - `RuleView.drawUnder()` 绘制漩涡双环水流与反向预警箭头；`RuleView.drawOver()` 绘制水面荷叶、叶脉、叶下微抖色角、掀飞叶瓣粒子
  - `PREP_BOOST(i)` 布局支持 3 格局前卡（`time` / `wild` / `aim`，限钩关自动显示「加钩 +3 钩」）
  - 新增音效 `lotusFlip` / `vortexWarn` / `twinPair` / `morph` / `rescue` / `rankUp`

- [ ] **Step 1: 在 `test/renderer.test.ts` 与 `test/audio.test.ts` 补充新表现层与音效的失败测试**

覆盖：
- `RULE_COLOR` 包含全部 6 条 `RuleId`；
- 在限钩关、寻宝关、荷叶关、漩涡关、双胞胎/变脸关、`aimGuideLeft > 0` 以及 3 格准备卡场景下调用 `Renderer.render()` 零报错且无 NaN 坐标；
- `audio-catalog` / `Sfx` 包含并可触发新增 6 个音效名。

- [ ] **Step 2: 运行测试验证失败**

Run: `cd cocos-port && node --test test/renderer.test.ts test/audio.test.ts`
Expected: FAIL（新规则配色、新音效或新状态渲染报错/断言失败）。

- [ ] **Step 3: 实现 `rule-view.ts`、`renderer.ts` 局内/局前适配与 `audio.ts` 音效**

要点：
- `rule-view.ts`：遵循现有零外部图片约定，纯 `Ctx2D` 矢量绘制荷叶（嫩绿填充 + `#6B4A3A` 2px 描边 + 叶脉缺口 + 叶下团子微抖色点/缺一虚线环）和漩涡双椭圆柔和虚线水流与方向箭头，补充荷叶/漩涡规则卡循环动画与教学提示；
- `renderer.ts`：
  - 顶部 HUD：限钩关把时钟胶囊切换为钩子图标 + `剩余 N 钩`（`<=3` 变红脉冲）；寻宝关显示大礼盒进度图标 `已救 / 总数`；
  - 池塘物品：`treasure` 画手账大礼盒；`twinPair` 画并肩两只小团子 + 珊瑚色蝴蝶结；`morphId` 画头顶星星变身徽章与 `morphWarn` 轻抖；`star` 在限钩关画「+2 钩」金钩牌；
  - 瞄准指引：`aimGuideLeft > 0` 且钩子在 `SWING` 状态时，从钩尖向下画细棕虚线与剩余次数小角标；
  - 局前准备卡 `PREP_BOOST` 适配 3 张卡片单列/紧凑排版（不超出卡片高度），限钩关自动把 `time` 文案切换为 `加钩 +3 钩`。
- `audio.ts` / `audio-catalog.ts`：合成 6 个新音效并保持静音开关与 `REDUCED` 兼容。

- [ ] **Step 4: 运行全量单测验证通过**

Run: `cd cocos-port && node --test test/`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/assets/scripts/view/rule-view.ts cocos-port/assets/scripts/view/renderer.ts cocos-port/assets/scripts/view/audio.ts cocos-port/assets/scripts/view/audio-catalog.ts cocos-port/test/renderer.test.ts cocos-port/test/audio.test.ts
git commit -m "feat: 实现荷叶/漩涡规则表现、限钩/寻宝 HUD、双胞胎/变脸渲染与音效"
```

---

### Task 7: 视口虚拟滚动地图、活页贴纸册与排行榜 UI（`rank-view.ts` + `game-view.ts`）

**Files:**
- Create: `cocos-port/assets/scripts/view/rank-view.ts`
- Modify: `cocos-port/assets/scripts/view/renderer.ts:295-405, 595-620, 1495-1620, 3910-4050, 4550-4650`
- Modify: `cocos-port/assets/scripts/view/game-view.ts`
- Modify: `cocos-port/test/map-layout.test.ts`, `cocos-port/test/renderer.test.ts`

**Interfaces:**
- Consumes: Task 1 `CHAPTER_LEVELS = 10` / `CHAPTER_BLUEPRINTS` / `visibleStickerPages` / `winBossBonus` / `cosmetics`, Task 5 `RankingProvider` / `FriendBoardHost` / `RankBoardType` / `goRank` / `lastWinDelta` / `grantRankReward`
- Produces:
  - `export class RankView`（在 `view/rank-view.ts`：`render()`、`onTap(x, y)`、`refresh()`、`drawWinSurpass(y)`、`hasRedDot: boolean`）
  - `Renderer.mapHeight(): number`（按 `Math.max(10, Math.ceil(game.unlock / 10) + 1)` 动态计算，替代定死常量 `MAP_H`）
  - `Renderer.visibleChapterRange(): [number, number]`（返回 `[curCh - 1, curCh + 1]`，只绘制可见窗口）
  - 选关页常驻奖杯圆章 `RANK_BTN`（红点提示未领日榜/周赛奖）

- [ ] **Step 1: 在 `test/map-layout.test.ts` 与 `test/renderer.test.ts` 新增虚拟地图与排行榜 UI 失败测试**

覆盖：
- 当 `unlock = 1`、`unlock = 100`、`unlock = 350` 时：`Renderer.mapHeight()` 随章节动态增长；`visibleChapterRange()` 窗口跨度恒 `<= 3` 章（确认不会绘制全部 35 章节点）；
- `RankView` 在 Tab 1（好友 `FriendBoardHost` 模拟槽位）、Tab 2（日榜 +「立即挑战」+ 昨日领奖按钮）、Tab 3（1~10 关锁定提示 vs ≥11 关 30 人周赛列表与跨周结算领奖）下渲染与点击流转均正常；
- 选关页点击「每日挑战」进入 `scene === 'rank'` 且 `rankTab === 'daily'`；点 Tab 2「立即挑战」后进入 `scene === 'play'` 且 `daily === true`。

- [ ] **Step 2: 运行测试验证失败**

Run: `cd cocos-port && node --test test/map-layout.test.ts test/renderer.test.ts`
Expected: FAIL（`RankView`、`mapHeight()`、`visibleChapterRange()` 未实现）。

- [ ] **Step 3: 实现 `rank-view.ts`、虚拟滚动地图、活页贴纸册与 `game-view.ts` 串联**

要点：
- `renderer.ts`：
  - `CHAPTER_SIZE = 10`，将 `CHAPTERS` 扩充至 10 套完整奶油手账主题（第 11+ 章按巡回季次生成「主题名 · II / III」）；
  - 用 `mapHeight()` 替代固定 `MAP_H`，`drawLevelSelect()` 仅遍历 `visibleChapterRange()` 内的章与节点，为 `kind === 'hard'` 绘制暖琥珀色标牌；顶部加“继续闯关解锁新篇章”云朵提示；
  - 活页贴纸册按 `game.visibleStickerPages` 翻页并展示 `6/12/18/24/30` 星门槛；
  - 选关页绘制常驻奖杯圆章 `RANK_BTN`（带红点），结算页展示 Boss 首通大奖/百关邮戳与调用 `rankView.drawWinSurpass()` 渲染底部“即将超越”固定槽位（1A 预留 `SharedCanvas` 矩形区）。
- `rank-view.ts`（新建）：
  - 实现 3 Tab 手账风格排行榜卡片（复用 `GardenKit` 同类绘制工具注入或独立 `RankKit`），Tab 1 调用 `FriendBoardHost.showBoard('tab', rect)` 并在一期渲染 `getSimEntries()`；Tab 2 顶部放今日词条/目标预览、纯手打最佳与「立即挑战」按钮，下方放昨日奖励一键领取条与 20+1 榜单（带纯手打金星）；Tab 3 1~10 关展示解锁提示，≥11 关展示当前手账段位徽章/称号、30 人列表与跨周结算领奖按钮。
- `game-view.ts`：
  - 实例化 `LocalSimRankingProvider` 与 `LocalFriendBoardHost` 注入 `Renderer`/`RankView`；
  - 监听过关结算事件：按 `game.lastWinDelta` 自动提交 `submitFriendProgress`、`submitDailyScore` 与 `addWeeklyPoints`；
  - 移除 `LEVELS.length` 截断（如 `garden.onPlay` 改为 `this.enterLevel(game.unlock - 1)`）；每次回选关页或过关解锁新章时调用 `resizeMap()` 刷新动态地图高度。

- [ ] **Step 4: 运行全量单测验证通过**

Run: `cd cocos-port && node --test test/`
Expected: 全部 PASS。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/assets/scripts/view/rank-view.ts cocos-port/assets/scripts/view/renderer.ts cocos-port/assets/scripts/view/game-view.ts cocos-port/test/map-layout.test.ts cocos-port/test/renderer.test.ts
git commit -m "feat: 实现虚拟滚动地图、活页贴纸册与三层排行榜界面"
```

---

### Task 8: 平衡模拟工具升级、1~130 关锯齿波校准与全量回归验收

**Files:**
- Modify: `cocos-port/tools/balance-sim.ts`
- Modify: `cocos-port/assets/scripts/core/game-core.ts`（仅校准关卡数值参数与规则参数）
- Modify: `cocos-port/DESIGN.md`（同步 100+ 无限关、新规则/目标/团子与三层排行榜规格说明）

**Interfaces:**
- Consumes: Task 1~5 全部核心逻辑（`getLevelDef` / `rulesForLevel` / `isHookLimited` / `isCovered` / `lotusLeaves` / `vortexDir` / `twinPair` / `morphId`）
- Produces: 1~100 关 + 101~130 关抽样 `balance-sim.ts` 胜率校准报告与通过全量门禁的参数定稿

- [ ] **Step 1: 升级 `cocos-port/tools/balance-sim.ts` 支持无限关区间与新机制机器人决策**

要点：
- 支持任意 `--levels A-B`（通过 `getLevelDef(i)` 驱动，不再受 `LEVELS.length` 限制）和 `--rule lotus|vortex`；
- 升级 `targetOf(i, lv)` 按 Spec 5.2 四档锯齿波校准：Ch.1 新手保护（1~3 ≥92%、4~6 82~90%、7~9 75~85%、10 65~75%）、Ch.2+ `breather` 85~95%、`normal` 65~78%、`hard` 52~62%、`boss` 45~53%；
- 扩展 `careful` 机器人策略：
  - 限钩关提高出手门槛（拒绝无匹配价值单只与空钩，优先金钩牌、双胞胎与凑三钩）；
  - 寻宝关识别上方阻挡物，无阻挡时优先抓 `treasure`，有阻挡时先清通路；
  - 荷叶关检测到荷叶遮盖目标或池内可见有效目标不足时主动掀叶；
  - 漩涡关根据角速度与下落时间估算提前量；
  - 双胞胎在 6/7 格无同款时回避；变脸团子仅在当前形态匹配槽内已有款且未到切换预警末期时出手。

- [ ] **Step 2: 跑全量 `1-100` 关与抽样 `101-130` 关基准模拟**

Run:
```bash
cd cocos-port
node tools/balance-sim.ts --levels 1-100 --runs 150 --bot careful
node tools/balance-sim.ts --levels 101-130 --runs 100 --bot careful
```
记录落出锯齿波区间或 `< 35%` 的异常关卡。

- [ ] **Step 3: 校准 `game-core.ts` 数值参数并重跑模拟直至全部达标**

根据 Step 2 模拟输出微调 `HANDCRAFTED_LEVELS`、`getLevelDef()` 钩数/时间/障碍系数与 `RULE_CFG.lotus` / `RULE_CFG.vortex` 速度参数，重跑 Step 2 命令确认：
- 1~100 关每一章走出清晰锯齿波（偏差控制在目标带 ±3% 内，零死局、零 `< 35%` 断崖关）；
- 101~130 关抽样胜率全部落在目标带 ±3% 内且零崩溃。

- [ ] **Step 4: 全量单测回归、截图回归脚本同步与更新 `cocos-port/DESIGN.md`**

Run: `cd cocos-port && node --test test/`
Expected: 全部测试文件 100% PASS。
若本地已构建 Web 包，在 `cocos-port/tools/shots.js` 补充新场景截图点（限钩 HUD、寻宝大礼盒、荷叶/漩涡、双胞胎/变脸、3 格准备卡、虚拟地图第 100 关、三层排行榜弹窗）并验证输出；同步更新 `cocos-port/DESIGN.md` 中的章节架构、新玩法与排行榜交互记录。

- [ ] **Step 5: Commit**

```bash
git add cocos-port/tools/balance-sim.ts cocos-port/assets/scripts/core/game-core.ts cocos-port/DESIGN.md
git commit -m "chore: 升级平衡模拟工具并完成 1~130 关锯齿波胜率校准"
```
