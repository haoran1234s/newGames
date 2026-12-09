/**
 * Task 5 单元测试：排行榜契约、本地模拟实现（core/ranking.ts）与每日挑战公平榜联动
 * 运行：node --test test/ranking.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClawGame, MemoryStorage, seededRandom, CONFIG, CHAPTER_LEVELS,
  type PropId,
} from '../assets/scripts/core/game-core.ts';
import {
  LocalFriendBoardHost, LocalSimRankingProvider, WEEKLY_TIER_NAMES, isoWeekId, randomProfileName, simulateGlobalBoard,
  type RankEntry,
} from '../assets/scripts/core/ranking.ts';

const FRAME = 1 / 60;
const pump = (g: ClawGame, sec: number) =>
  Array.from({ length: Math.ceil(sec / FRAME) }).forEach(() => g.step(FRAME));

test('随机昵称沿用模拟榜风格，换资料后各模拟榜刷新本人昵称、头像', async () => {
  const name = randomProfileName(undefined, () => 0);
  assert.equal(name, '星光火龙果');
  assert.notEqual(randomProfileName(name, () => 0), name);
  assert.ok(Array.from(randomProfileName(undefined, () => 0.9999)).length <= 12);
  const storage = new MemoryStorage();
  const friends = new LocalFriendBoardHost(storage);
  const now = new Date(2026, 11, 2, 12).getTime();
  const daily = new LocalSimRankingProvider(storage, () => '2026-12-02', () => now);
  await friends.submitFriendProgress(11, 25);
  await daily.submitDailyScore('2026-12-02', 2000, 18, 'time', true);
  await daily.addWeeklyPoints(isoWeekId('2026-12-02'), 10, 'level');
  daily.setSelfProfile(name, 'sheep');
  friends.setSelfProfile(name, 'sheep');
  assert.equal(friends.getSimEntries().find(e => e.isSelf)?.name, name);
  assert.equal((await daily.getDailyBoard('2026-12-02')).find(e => e.isSelf)?.name, name);
  assert.equal((await daily.getWeeklyLeague(isoWeekId('2026-12-02'))).entries.find(e => e.isSelf)?.name, name);
  assert.equal(simulateGlobalBoard(20, name).rows.find(e => e.isSelf)?.name, name);
  assert.equal(friends.getSimEntries().find(e => e.isSelf)?.avatarDoll, 'sheep');
  assert.equal((await daily.getDailyBoard('2026-12-02')).find(e => e.isSelf)?.avatarDoll, 'sheep');
  assert.equal((await daily.getWeeklyLeague(isoWeekId('2026-12-02'))).entries.find(e => e.isSelf)?.avatarDoll, 'sheep');
  assert.equal(simulateGlobalBoard(20, name, 'sheep').rows.find(e => e.isSelf)?.avatarId, 'sheep');
});

/* ===================== 1. 日榜 noProp 覆盖防伪与同分排序 ===================== */

test('日榜 noProp 覆盖防伪：高分覆写不继承旧局金星，反向纯手打可获得金星，同分比 subScore', async () => {
  const storage = new MemoryStorage();
  const provider = new LocalSimRankingProvider(storage, () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12));

  // 场景 A：先纯手打 2000 分，再砸道具 3000 分 → 3000 分且 noProp === false
  await provider.submitDailyScore('2026-12-02', 2000, 18, 'time', true);
  let board = await provider.getDailyBoard('2026-12-02');
  let self = board.find(e => e.isSelf);
  assert.equal(self?.score, 2000);
  assert.equal(self?.noProp, true);

  await provider.submitDailyScore('2026-12-02', 3000, 10, 'time', false);
  board = await provider.getDailyBoard('2026-12-02');
  self = board.find(e => e.isSelf);
  assert.equal(self?.score, 3000);
  assert.equal(self?.subScore, 10);
  assert.equal(self?.noProp, false, '高分那局用了道具，不可继承旧局纯手打金星');

  // 场景 B（另一天）：先砸道具 2000 分，再纯手打 3000 分 → 3000 分且 noProp === true
  await provider.submitDailyScore('2026-12-03', 2000, 20, 'time', false);
  await provider.submitDailyScore('2026-12-03', 3000, 12, 'time', true);
  let board3 = await provider.getDailyBoard('2026-12-03');
  let self3 = board3.find(e => e.isSelf);
  assert.equal(self3?.score, 3000);
  assert.equal(self3?.noProp, true);

  // 场景 C：同分按 subScore 较高者优先，低 subScore 不覆盖
  await provider.submitDailyScore('2026-12-03', 3000, 19, 'time', false);
  board3 = await provider.getDailyBoard('2026-12-03');
  self3 = board3.find(e => e.isSelf);
  assert.equal(self3?.subScore, 19, '同分时较高 subScore 必须覆盖');
  assert.equal(self3?.noProp, false);

  await provider.submitDailyScore('2026-12-03', 3000, 8, 'time', true);
  board3 = await provider.getDailyBoard('2026-12-03');
  self3 = board3.find(e => e.isSelf);
  assert.equal(self3?.subScore, 19, '同分时较低 subScore 不可覆盖');

  // 榜单整体降序且同分按 subScore 降序
  for (let i = 1; i < board3.length; i++) {
    const prev = board3[i - 1];
    const curr = board3[i];
    assert.ok(
      prev.score > curr.score || (prev.score === curr.score && (prev.subScore ?? 0) >= (curr.subScore ?? 0)),
      '日榜必须按 score 降序、同分按 subScore 降序排列',
    );
  }
});

/* ====================== 2. 昨日日榜三档领奖与防重 ====================== */

test('昨日日榜三档领奖（80+邮戳 / 50 / 25）与重复领奖返回 null', async () => {
  // 档 1：第 1~3 名 → 80 金币 + 邮戳标记
  const s1 = new MemoryStorage();
  const p1 = new LocalSimRankingProvider(s1, () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12));
  await p1.submitDailyScore('2026-12-01', 9999, 30, 'time', true);
  // 今日成绩不可提前领奖
  await p1.submitDailyScore('2026-12-02', 9999, 30, 'time', true);
  assert.equal(await p1.claimDailyReward('2026-12-02'), null, '当天尚未结束不可领奖');

  const claim1 = await p1.getUnclaimedDailyReward('2026-12-02');
  assert.ok(claim1 && claim1.day === '2026-12-01' && claim1.rank <= 3);
  assert.equal(claim1.reward.coins, 80);
  assert.ok(claim1.reward.badgeId, '前 3 名奖励应包含邮戳标记 badgeId');
  const r1 = await p1.claimDailyReward('2026-12-01');
  assert.equal(r1?.coins, 80);
  assert.equal(await p1.claimDailyReward('2026-12-01'), null, '重复领奖必须返回 null');
  assert.equal(await p1.getUnclaimedDailyReward('2026-12-02'), null, '已领完后不再提示未领');

  // 档 2 & 档 3：按昨日榜单第 5 名区间与第 12+ 名区间验证 50 与 25 金币
  const refBoard = await new LocalSimRankingProvider(
    new MemoryStorage(), () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12),
  ).getDailyBoard('2026-12-01');
  assert.equal(refBoard.length, 20, '日榜参照人数应为 20');

  const midScore = refBoard[5].score + 1;
  const s2 = new MemoryStorage();
  const p2 = new LocalSimRankingProvider(s2, () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12));
  await p2.submitDailyScore('2026-12-01', midScore, 15, 'time', false);
  const claim2 = await p2.getUnclaimedDailyReward('2026-12-02');
  assert.ok(claim2 && claim2.rank >= 4 && claim2.rank <= 10, `期望第 4~10 名，实际 ${claim2?.rank}`);
  assert.equal(claim2.reward.coins, 50);

  const s3 = new MemoryStorage();
  const p3 = new LocalSimRankingProvider(s3, () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12));
  await p3.submitDailyScore('2026-12-01', 10, 1, 'time', false);
  const claim3 = await p3.getUnclaimedDailyReward('2026-12-02');
  assert.ok(claim3 && claim3.rank >= 11, `期望第 11+ 名，实际 ${claim3?.rank}`);
  assert.equal(claim3.reward.coins, 25);
});

/* ================= 3. 周赛 30 人分组、防刷、温和 NPC、只升不降 ================= */

test('周赛：isoWeekId、30 人分组、温和线性 NPC 封顶、防刷、跨周晋级与永不掉段、满段位连冠', async () => {
  assert.equal(WEEKLY_TIER_NAMES.length, 5);
  assert.equal(isoWeekId('2026-12-02'), '2026-W49');
  assert.equal(isoWeekId('2026-12-08'), '2026-W50');
  assert.equal(isoWeekId('2025-12-29'), '2026-W01');

  const storage = new MemoryStorage();
  let today = '2026-12-02';
  let now = Date.UTC(2026, 11, 2, 10); // 周三
  const provider = new LocalSimRankingProvider(storage, () => today, () => now);
  const w1 = isoWeekId(today);

  // 同日每日挑战周赛分只计一次
  await provider.addWeeklyPoints(w1, 15, 'daily');
  await provider.addWeeklyPoints(w1, 15, 'daily');
  const s1Mid = await provider.getWeeklyLeague(w1);
  assert.equal(s1Mid.entries.length, 30);
  assert.equal(s1Mid.entries.filter(e => e.isBot).length, 29);
  assert.equal(s1Mid.entries.find(e => e.isSelf)?.score, 15, '同日每日挑战周赛分不可重复累加');

  // 温和 NPC 校验：同周推进时间，NPC 线性增长且不受玩家加分影响（不偷塔反超）
  const npcMapMid = new Map(s1Mid.entries.filter(e => !e.isSelf).map(e => [e.uid, e.score]));
  await provider.addWeeklyPoints(w1, 200, 'level');
  const s1AfterPlayerBoost = await provider.getWeeklyLeague(w1);
  for (const e of s1AfterPlayerBoost.entries.filter(x => !x.isSelf)) {
    assert.equal(e.score, npcMapMid.get(e.uid), 'NPC 绝不能因玩家加分而突击涨分');
  }
  now = Date.UTC(2026, 11, 6, 22); // 周日接近结束
  const s1End = await provider.getWeeklyLeague(w1);
  for (const e of s1End.entries.filter(x => !x.isSelf)) {
    assert.ok(e.score >= (npcMapMid.get(e.uid) ?? 0), 'NPC 分数应随周内时间温和单调递增');
    assert.ok(e.score <= 350, `NPC 分数应合理封顶，实际 ${e.score}`);
  }

  // 再补分确保稳进前 8 名并跨周到 w2
  await provider.addWeeklyPoints(w1, 100, 'level'); // total = 315
  now = Date.UTC(2026, 11, 8, 10);
  today = '2026-12-08';
  const w2 = isoWeekId(today);
  const s2 = await provider.getWeeklyLeague(w2);
  assert.equal(s2.pendingSettle?.prevWeekId, w1);
  assert.equal(s2.pendingSettle?.promoted, true);
  const rew1 = await provider.claimWeeklyReward(w1);
  assert.ok(rew1 && rew1.coins >= 60 && rew1.coins <= 180);
  assert.ok(rew1.prop && (rew1.propCount ?? 0) >= 1 && (rew1.propCount ?? 0) <= 2);
  assert.ok(rew1.badgeId, '晋级奖励应包含段位称号 badgeId');
  assert.equal(await provider.claimWeeklyReward(w1), null, '周赛奖励不可重复领取');
  assert.equal((await provider.getWeeklyLeague(w2)).tier, 1);

  // 第 2 周 0 分跨到第 3 周：只升不降
  now = Date.UTC(2026, 11, 15, 10);
  today = '2026-12-15';
  const w3 = isoWeekId(today);
  const s3 = await provider.getWeeklyLeague(w3);
  assert.equal(s3.tier, 1, '周赛必须只升不降，0 分也不掉段');

  // 升至满段位 tier = 4 且前 3 名跨周：crowns += 1
  const dates = ['2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05', '2027-01-12'];
  const msList = [
    Date.UTC(2026, 11, 15, 10),
    Date.UTC(2026, 11, 22, 10),
    Date.UTC(2026, 11, 29, 10),
    Date.UTC(2027, 0, 5, 10),
    Date.UTC(2027, 0, 12, 10),
  ];
  // 依次从 tier 1 → 2 → 3 → 4
  for (let i = 0; i < 3; i++) {
    today = dates[i];
    now = msList[i];
    const wi = isoWeekId(today);
    await provider.addWeeklyPoints(wi, 350, 'level');
    today = dates[i + 1];
    now = msList[i + 1];
    await provider.claimWeeklyReward(wi);
  }
  const atMax = await provider.getWeeklyLeague(isoWeekId(dates[3]));
  assert.equal(atMax.tier, 4);
  assert.equal(atMax.crowns, 0);

  // 在 tier = 4 拿到前 3 名并跨周到 dates[4]
  const wMax = isoWeekId(dates[3]);
  await provider.addWeeklyPoints(wMax, 400, 'level');
  today = dates[4];
  now = msList[4];
  const wAfterMax = isoWeekId(dates[4]);
  const sAfterMax = await provider.getWeeklyLeague(wAfterMax);
  assert.ok(sAfterMax.pendingSettle && sAfterMax.pendingSettle.prevRank <= 3);
  await provider.claimWeeklyReward(wMax);
  const settledMax = await provider.getWeeklyLeague(wAfterMax);
  assert.equal(settledMax.tier, 4);
  assert.equal(settledMax.crowns, 1, '满段位前 3 名跨周结算应累加荣耀连冠 crowns');
});

test('周赛跨多周未结算按最早周顺序返回，且逆序领奖绝不掉段', async () => {
  // 1) 跨两周未结算：getWeeklyLeague(w3) 应优先返回最早未结算周 w1
  const s1 = new MemoryStorage();
  let today = '2026-12-02';
  let now = Date.UTC(2026, 11, 2, 10);
  const p1 = new LocalSimRankingProvider(s1, () => today, () => now);
  const w1 = isoWeekId('2026-12-02');
  await p1.addWeeklyPoints(w1, 350, 'level');

  today = '2026-12-08';
  now = Date.UTC(2026, 11, 8, 10);
  const w2 = isoWeekId('2026-12-08');
  await p1.addWeeklyPoints(w2, 350, 'level');

  today = '2026-12-15';
  now = Date.UTC(2026, 11, 15, 10);
  const w3 = isoWeekId('2026-12-15');
  const s3First = await p1.getWeeklyLeague(w3);
  assert.equal(s3First.pendingSettle?.prevWeekId, w1, '跨多周未领奖必须优先结算最早周 w1');
  await p1.claimWeeklyReward(w1);
  assert.equal((await p1.getWeeklyLeague(w3)).tier, 1);

  const s3Second = await p1.getWeeklyLeague(w3);
  assert.equal(s3Second.pendingSettle?.prevWeekId, w2, '领完 w1 后应继续结算 w2');
  await p1.claimWeeklyReward(w2);
  assert.equal((await p1.getWeeklyLeague(w3)).tier, 2, '依次结算两周应顺利升至 tier 2');

  // 2) 逆序领奖单调性：先领较新更高段位周，再补领更早低段位周，绝不回退 tier
  const s2 = new MemoryStorage();
  s2.setItem('tt_rank_v1', JSON.stringify({
    tier: 1,
    crowns: 0,
    daily: {},
    weekly: {
      '2026-W47': { score: 350, tier: 0, dailyDays: [], claimed: false },
      '2026-W48': { score: 350, tier: 1, dailyDays: [], claimed: false },
      '2026-W49': { score: 100, tier: 1, dailyDays: [], claimed: false },
    },
  }));
  const p2 = new LocalSimRankingProvider(s2, () => '2026-12-08', () => Date.UTC(2026, 11, 8, 10));
  await p2.claimWeeklyReward('2026-W48'); // tier 1 晋级 → tier 2
  assert.equal((await p2.getWeeklyLeague('2026-W50')).tier, 2);
  await p2.claimWeeklyReward('2026-W47'); // 再补领 tier 0 旧周 → 不可把 tier 2 覆盖回 tier 1
  const afterReverse = await p2.getWeeklyLeague('2026-W50');
  assert.equal(afterReverse.tier, 2, '逆序补领早期低段位周奖励绝不可导致掉段');
  const saved = JSON.parse(s2.getItem('tt_rank_v1') ?? '{}') as { weekly?: Record<string, { tier?: number }> };
  assert.equal(saved.weekly?.['2026-W49']?.tier, 2, '后续未结算周的段位标记不可被旧周低段位覆写回退');
});

/* ================= 4. 每日挑战选关池、dailyPreview、lastWinDelta & grantRankReward ================= */

test('每日挑战选关池排除夜晚/双钩/变脸并保留限钩与寻宝，dailyPreview 与 startDaily 一致', () => {
  const storage = new MemoryStorage();
  const seenGoals = new Set<string>();
  let seenHookLimited = false;

  for (let d = 1; d <= 30; d++) {
    const day = `2026-12-${String(d).padStart(2, '0')}`;
    const g = new ClawGame({ storage, today: () => day, random: seededRandom(d) });
    const preview = g.dailyPreview();
    assert.equal(preview.day, day);
    assert.equal(preview.best, 0);
    assert.equal(preview.noPropBest, 0);
    assert.equal(preview.wins, 0);

    const ch = Math.floor(preview.levelIdx / CHAPTER_LEVELS);
    assert.notEqual(ch, 5, `${day} 每日挑战选关池必须排除 Ch.6 夜晚章节`);
    assert.notEqual(ch, 6, `${day} 每日挑战选关池必须排除 Ch.7 双钩章节`);

    g.startDaily();
    assert.equal(g.levelIdx, preview.levelIdx);
    assert.equal(g.mod, preview.mod, `${day} dailyPreview.mod 必须与 startDaily 一致`);
    assert.deepEqual(g.level.goal, preview.goal, `${day} dailyPreview.goal 必须与 startDaily 一致`);
    assert.equal(g.level.hookLimit, preview.hookLimit);
    assert.equal(g.rules.length, 0, `${day} 每日挑战必须剥离章节规则`);
    assert.equal(g.items.some(it => it.morphId !== null), false, `${day} 每日挑战不出变脸团子`);
    assert.equal(g.level.morphs ?? 0, 0);

    seenGoals.add(g.level.goal.type);
    if (g.isHookLimited) seenHookLimited = true;
  }
  assert.ok(seenGoals.has('rescue'), '每日挑战选关池应允许寻宝目标');
  assert.ok(seenHookLimited, '每日挑战选关池应允许限钩模式');
});

test('SceneName rank/goRank、lastWinDelta 计分与防刷、noPropBest 独立记录及 grantRankReward', () => {
  const storage = new MemoryStorage();
  let day = '2026-12-02';
  const g = new ClawGame({ storage, today: () => day, random: seededRandom(42) });

  // 1) goRank 场景路由
  g.goRank('weekly');
  assert.equal(g.scene, 'rank');
  assert.equal(g.rankTab, 'weekly');
  g.goRank();
  assert.equal(g.scene, 'rank');
  assert.equal(g.rankTab, 'friends');

  // 2) 主线首次 3 星通关 → weeklyDelta === 19 (10 + 3*3)
  g.startLevel(0);
  g.score = 1000;
  g.timeLeft = g.level.time; // 100% 剩余 → 3 星
  (g as unknown as { endWin(): void }).endWin();
  assert.ok(g.lastWinDelta);
  assert.equal(g.lastWinDelta.daily, false);
  assert.equal(g.lastWinDelta.firstClear, true);
  assert.equal(g.lastWinDelta.newStars, 3);
  assert.equal(g.lastWinDelta.weeklyDelta, 19);

  // 3) 同一关先 2 星再刷 3 星 → 第二次 weeklyDelta === 3
  g.startLevel(1);
  g.score = 800;
  g.timeLeft = g.level.time * (CONFIG.starTimeRatio2 + 0.02); // 2 星
  (g as unknown as { endWin(): void }).endWin();
  assert.equal(g.winStars, 2);
  assert.equal(g.lastWinDelta?.firstClear, true);
  assert.equal(g.lastWinDelta?.newStars, 2);
  assert.equal(g.lastWinDelta?.weeklyDelta, 16);

  g.startLevel(1);
  g.score = 1200;
  g.timeLeft = g.level.time; // 3 星
  (g as unknown as { endWin(): void }).endWin();
  assert.equal(g.winStars, 3);
  assert.equal(g.lastWinDelta?.firstClear, false);
  assert.equal(g.lastWinDelta?.newStars, 1);
  assert.equal(g.lastWinDelta?.weeklyDelta, 3);

  // 4) 每日挑战首通 weeklyDelta === 15，同日二通 weeklyDelta === 0，且 noPropBest 独立防伪
  g.startDaily();
  g.score = 1500;
  g.timeLeft = 12;
  (g as unknown as { endWin(): void }).endWin();
  assert.equal(g.lastWinDelta?.daily, true);
  assert.equal(g.lastWinDelta?.dailyFirstWin, true);
  assert.equal(g.lastWinDelta?.noProp, true);
  assert.equal(g.lastWinDelta?.weeklyDelta, 15);
  assert.equal(g.dailyRec.bestNoProp, true);
  const cleanScore = g.winScore;
  assert.equal(g.dailyRec.noPropBest, cleanScore);

  // 同日用道具刷新高分
  g.startDaily();
  g.usedAnyAid = true;
  g.score = 4000;
  g.timeLeft = 10;
  (g as unknown as { endWin(): void }).endWin();
  assert.equal(g.lastWinDelta?.dailyFirstWin, false);
  assert.equal(g.lastWinDelta?.noProp, false);
  assert.equal(g.lastWinDelta?.weeklyDelta, 0, '每日挑战同日二通不可重复计周赛分');
  assert.equal(g.dailyRec.best, g.winScore);
  assert.equal(g.dailyRec.bestNoProp, false, '最高分那局用了道具，bestNoProp 必须为 false');
  assert.equal(g.dailyRec.noPropBest, cleanScore, 'noPropBest 必须独立保留纯手打最高分');
  assert.equal(g.dailyRec.weeklyScored, true);

  // 5) grantRankReward 累加金币、道具与 cosmetics.badges / stampCount，且徽章不重复、段位称号写入 titles
  const coinsBefore = g.coins;
  const wandBefore = g.props.wand;
  const stampsBefore = g.cosmetics.stampCount;
  g.grantRankReward({
    coins: 80,
    prop: 'wand' as PropId,
    propCount: 2,
    badgeId: 'daily_stamp_2026-12-01',
    isDailyStamp: true,
  });
  assert.equal(g.coins, coinsBefore + 80);
  assert.equal(g.props.wand, wandBefore + 2);
  assert.ok(g.cosmetics.badges.includes('daily_stamp_2026-12-01'));
  assert.equal(g.cosmetics.stampCount, stampsBefore + 1);
  // 重复下发同一 badgeId 的日榜邮戳不得重复累加 stampCount
  g.grantRankReward({
    coins: 0,
    badgeId: 'daily_stamp_2026-12-01',
    isDailyStamp: true,
  });
  assert.equal(g.cosmetics.stampCount, stampsBefore + 1);

  // 周赛段位奖励不重复写 badgeId 且不误增邮戳数，同时记录段位 title
  g.grantRankReward({
    coins: 100,
    prop: 'wand' as PropId,
    propCount: 1,
    badgeId: 'tier_1',
    title: '贴纸收藏家',
  });
  g.grantRankReward({
    coins: 0,
    badgeId: 'tier_1',
    title: '贴纸收藏家',
  });
  assert.equal(g.cosmetics.badges.filter(b => b === 'tier_1').length, 1);
  assert.equal(g.cosmetics.titles.filter(t => t === '贴纸收藏家').length, 1);
  assert.equal(g.cosmetics.stampCount, stampsBefore + 1);

  // 周赛满段位连冠奖励（weekly_crown）也必须持久化头衔至 cosmetics.titles（且不重复、不增邮戳）
  g.grantRankReward({
    coins: 180,
    prop: 'wand' as PropId,
    propCount: 2,
    badgeId: 'weekly_crown',
    title: `${WEEKLY_TIER_NAMES[4]}·荣耀连冠`,
  });
  g.grantRankReward({
    coins: 0,
    badgeId: 'weekly_crown',
    title: `${WEEKLY_TIER_NAMES[4]}·荣耀连冠`,
  });
  assert.ok(g.cosmetics.badges.includes('weekly_crown'));
  assert.equal(
    g.cosmetics.titles.filter(t => t === `${WEEKLY_TIER_NAMES[4]}·荣耀连冠`).length,
    1,
    'weekly_crown 荣耀连冠头衔必须写入 cosmetics.titles 且去重',
  );
  assert.equal(g.cosmetics.stampCount, stampsBefore + 1);

  // dailyPreview 不污染当前游戏场景与状态
  g.goLevels();
  const prevScene = g.scene;
  const preview2 = g.dailyPreview();
  assert.equal(g.scene, prevScene);
  assert.equal(preview2.wins, 2);
  assert.equal(preview2.noPropBest, cleanScore);

  // 换天重置 dailyRec
  day = '2026-12-03';
  assert.equal(g.dailyRec.wins, 0);
  assert.equal(g.dailyRec.noPropBest ?? 0, 0);
});

class WeChatEmptyStorage extends MemoryStorage {
  override getItem(key: string): string { return super.getItem(key) ?? ''; }
}

test('微信空字符串存储兼容：getItem 返回空串时读写排行榜与好友榜均不抛错', async () => {
  const storage = new WeChatEmptyStorage();
  const host = new LocalFriendBoardHost(storage);
  assert.equal((host.getSimEntries() ?? []).length, 7);
  await host.submitFriendProgress(9, 21);
  assert.equal(host.getSimEntries()?.find(e => e.isSelf)?.score, 9);

  const provider = new LocalSimRankingProvider(storage, () => '2026-12-02', () => Date.UTC(2026, 11, 2, 12));
  assert.equal((await provider.getDailyBoard('2026-12-02')).length, 20);
  assert.equal(await provider.getUnclaimedDailyReward('2026-12-02'), null);
  const league = await provider.getWeeklyLeague(isoWeekId('2026-12-02'));
  assert.equal(league.entries.length, 30);
});

/* ================= 5. LocalFriendBoardHost (1A) ================= */

test('LocalFriendBoardHost：6 位确定性邻居 + 本人排序与槽位显隐状态记录', async () => {
  const storage = new MemoryStorage();
  const host = new LocalFriendBoardHost(storage);
  assert.equal(host.mode, 'local-sim');

  await host.submitFriendProgress(15, 40);
  const entries = host.getSimEntries() as RankEntry[];
  assert.equal(entries.length, 7, '应返回 6 邻居 + 本人共 7 条');
  assert.equal(entries.filter(e => e.isSelf).length, 1);
  assert.equal(entries.filter(e => e.isBot).length, 6);
  const self = entries.find(e => e.isSelf);
  assert.equal(self?.score, 15);
  assert.equal(self?.subScore, 40);

  // 按关数降序、同关按总星降序
  for (let i = 1; i < entries.length; i++) {
    const prev = entries[i - 1];
    const curr = entries[i];
    assert.ok(
      prev.score > curr.score || (prev.score === curr.score && (prev.subScore ?? 0) >= (curr.subScore ?? 0)),
      '好友榜必须按关数降序、同关按总星降序排列',
    );
  }

  // showBoard / hideBoard 不抛错并记录状态
  assert.doesNotThrow(() => {
    host.showBoard('tab', { x: 20, y: 120, w: 335, h: 360 });
    host.hideBoard();
    host.showBoard('win-surpass', { x: 40, y: 540, w: 295, h: 52 });
  });
  assert.equal(host.activeSlot?.slot, 'win-surpass');
  host.hideBoard();
  assert.equal(host.activeSlot, null);
});
