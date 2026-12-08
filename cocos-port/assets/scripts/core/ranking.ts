/**
 * 排行榜核心契约与一期本地模拟实现（零 Cocos 依赖、零运行时相对导入）
 *
 * 架构边界（1A + 2A）：
 *  - FriendBoardHost：好友进度榜沙箱宿主（一期 LocalFriendBoardHost 模拟 6 位邻居；二期微信挂载 SharedCanvas / 抖音原生列表）
 *  - RankingProvider：每日挑战公平榜 & 30 人手账周赛数据契约（一期 LocalSimRankingProvider；二期接微信云开发 / 抖音云托管）
 *
 * 写法约束：不使用 enum / namespace / 构造函数参数属性，仅保留 import type，确保 Node 24 类型擦除与 Cocos 3.8.8 双端兼容。
 */
import type { DollId, KVStorage, PropId } from './game-core';

export type RankBoardType = 'friends' | 'daily' | 'weekly' | 'global';
export interface GlobalBoard {
  rows: Array<{ name: string; score: number; rank: number; isSelf: boolean; avatarId?: DollId }>;
  self: { score: number; rank: number; name?: string } | null;
}
export type WeeklyTier = 0 | 1 | 2 | 3 | 4;

export const WEEKLY_TIER_NAMES: readonly string[] = [
  '纸胶带学徒',
  '贴纸收藏家',
  '奶油手账师',
  '星光主理人',
  '团子大魔王',
];

export interface RankEntry {
  uid: string;
  name: string;
  avatarDoll: DollId;
  avatarUrl?: string;
  score: number;
  subScore?: number;
  subScoreType?: 'time' | 'hooks';
  noProp?: boolean;
  isSelf?: boolean;
  isBot?: boolean;
}

export interface RankReward {
  coins: number;
  prop?: PropId;
  propCount?: number;
  badgeId?: string;
  title: string;
}

export interface DailyRewardClaim {
  day: string;
  rank: number;
  reward: RankReward;
}

export interface WeeklyLeagueState {
  weekId: string;
  tier: WeeklyTier;
  crowns: number;
  entries: RankEntry[];
  selfRank: number;
  pendingSettle?: {
    prevWeekId: string;
    prevRank: number;
    promoted: boolean;
    reward: RankReward;
  };
}

/** 好友榜沙箱宿主（1A：一期主域模拟渲染，二期微信开放数据域 / 抖音原生排行） */
export interface FriendBoardHost {
  readonly mode: 'local-sim' | 'wx-open-data' | 'tt-im-rank';
  submitFriendProgress(levelReached: number, totalStars: number): Promise<void>;
  showBoard(slot: 'tab' | 'win-surpass', rect: { x: number; y: number; w: number; h: number }): void;
  hideBoard(): void;
  scrollBoard?(dy: number): boolean;
  getSimEntries?(): RankEntry[] | null;
}

/** 每日挑战榜 & 手账周赛数据服务契约 */
export interface RankingProvider {
  readonly mode: 'local-sim' | 'wx-cloud' | 'tt-cloud';
  getDailyBoard(day: string): Promise<RankEntry[]>;
  submitDailyScore(
    day: string,
    score: number,
    subScore: number,
    subScoreType: 'time' | 'hooks',
    noProp: boolean,
  ): Promise<void>;
  getUnclaimedDailyReward(today: string): Promise<DailyRewardClaim | null>;
  claimDailyReward(day: string): Promise<RankReward | null>;
  getWeeklyLeague(weekId: string): Promise<WeeklyLeagueState>;
  addWeeklyPoints(weekId: string, delta: number, reason: 'level' | 'star' | 'daily'): Promise<void>;
  claimWeeklyReward(prevWeekId: string): Promise<RankReward | null>;
}

/* ============================ 自包含确定性工具 ============================ */

const DAY_MS = 86400000;
const WEEK_MS = 7 * DAY_MS;
const FRIEND_RANK_KEY = 'tt_rank_friends_v1';
const RANK_STORE_KEY = 'tt_rank_v1';

const AVATAR_DOLLS: readonly DollId[] = [
  'rabbit', 'bear', 'strawberry', 'shiba', 'sheep', 'unicorn',
  'blueberry', 'cheese', 'pig', 'avocado', 'corn', 'tomato',
  'donut', 'cookie', 'tangyuan', 'matcha', 'persimmon', 'lotus',
  'pumpkin', 'kiwi', 'melon', 'pineapple', 'chocolate', 'watermelon',
];

const NPC_NAMES: readonly string[] = [
  '奶油小熊', '草莓布丁', '抹茶麻薯', '蜜桃汽水', '芋泥波波', '焦糖曲奇',
  '芝士泡芙', '柠檬苏打', '栗子蛋糕', '豆沙汤圆', '西柚气泡', '海盐脆饼',
  '蓝莓松饼', '椰奶冻糕', '黑糖珍珠', '樱花糯米', '蜂蜜松露', '芒果千层',
  '南瓜奶昔', '红豆鲷鱼', '香草可丽', '杨枝甘露', '苹果肉桂', '杏仁豆腐',
  '柿子大福', '葡萄冰沙', '玉米浓汤', '土豆泥泥', '西瓜冰砖', '牛油果酱',
  '番茄蛋挞', '小猫爪爪', '云朵棉花糖', '橘子汽水', '榛果可可',
];

const FRIEND_NEIGHBORS: ReadonlyArray<{ uid: string; name: string; avatarDoll: DollId }> = [
  { uid: 'friend-1', name: '阿桃手账本', avatarDoll: 'rabbit' },
  { uid: 'friend-2', name: '奶盖波波',   avatarDoll: 'bear' },
  { uid: 'friend-3', name: '酥酥草莓',   avatarDoll: 'strawberry' },
  { uid: 'friend-4', name: '柴犬丸子',   avatarDoll: 'shiba' },
  { uid: 'friend-5', name: '软绵绵羊',   avatarDoll: 'sheep' },
  { uid: 'friend-6', name: '星光火龙果', avatarDoll: 'unicorn' },
];

const PROFILE_NAME_PARTS = [
  ['星光', '酥酥', '奶盖', '焦糖', '软绵绵', '柴犬', '暖呼呼的', '迷路的', '追月亮的', '今晚追月亮的'],
  ['火龙果', '草莓', '波波', '羊', '丸子', '海盐芝士', '小熊', '云朵', '蘑菇', '汽水'],
];

export function randomProfileName(previous?: string, random = Math.random): string {
  const [prefixes, subjects] = PROFILE_NAME_PARTS;
  const names = prefixes.flatMap(prefix => subjects.map(subject => prefix + subject)).filter(name => name !== previous);
  return names[Math.floor(random() * names.length)];
}

export function simulateGlobalBoard(bestScore: number, selfName = '我', avatarId: DollId = 'cat'): GlobalBoard {
  const rows = FRIEND_NEIGHBORS.map((neighbor, i) => ({
    name: neighbor.name, score: 5200 - i * 640, rank: 0, isSelf: false, avatarId: neighbor.avatarDoll,
  }));
  rows.push({ name: selfName, score: bestScore, rank: 0, isSelf: true, avatarId });
  rows.sort((a, b) => b.score - a.score);
  rows.forEach((entry, i) => { entry.rank = i > 0 && rows[i - 1].score === entry.score ? rows[i - 1].rank : i + 1; });
  const { score, rank } = rows.find(row => row.isSelf)!;
  return { rows, self: { score, rank } };
}

function fnv1a(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619) >>> 0;
  }
  return h;
}

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function localToday(): string {
  const d = new Date();
  const pad = (n: number) => `${n < 10 ? '0' : ''}${n}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDayUtcMs(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  return Number.isFinite(ms) ? ms : null;
}

function isoWeekIdFromMs(utcMs: number): string {
  const d = new Date(utcMs);
  const dayNum = d.getUTCDay() || 7;
  const thursday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - dayNum));
  const isoYear = thursday.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const weekNo = Math.ceil(((thursday.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

/** 计算日期（YYYY-MM-DD）所属的 ISO 8601 周标识（如 '2026-W49'） */
export function isoWeekId(day: string): string {
  const ms = parseDayUtcMs(day);
  return isoWeekIdFromMs(ms ?? Date.now());
}

function weekIdToStartMs(weekId: string): number {
  const m = /^(\d{4})-W(\d{2})$/.exec(weekId);
  if (!m) return Date.now();
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = Date.UTC(year, 0, 4);
  const jan4Day = new Date(jan4).getUTCDay() || 7;
  const week1Monday = jan4 - (jan4Day - 1) * DAY_MS;
  return week1Monday + (week - 1) * WEEK_MS;
}

function pickUniqueNames(count: number, rng: () => number): string[] {
  const pool = [...NPC_NAMES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(pool[i % pool.length]);
  }
  return out;
}

/* ======================== 1A 好友榜本地模拟宿主 ======================== */

interface StoredFriendProgress {
  levelReached: number;
  totalStars: number;
}

/** 一期好友进度榜本地模拟宿主（6 位手账邻居 + 本人，记录槽位显隐状态） */
export class LocalFriendBoardHost implements FriendBoardHost {
  readonly mode = 'local-sim' as const;
  activeSlot: { slot: 'tab' | 'win-surpass'; rect: { x: number; y: number; w: number; h: number } } | null = null;
  private storage: KVStorage;
  private selfName: string;
  private selfDoll: DollId;

  constructor(storage: KVStorage, selfName = '我', selfDoll: DollId = 'cat') {
    this.storage = storage;
    this.selfName = selfName;
    this.selfDoll = selfDoll;
  }

  setSelfProfile(name: string, doll: DollId): void { this.selfName = name; this.selfDoll = doll; }

  private loadProgress(): StoredFriendProgress {
    try {
      const raw = this.storage.getItem(FRIEND_RANK_KEY);
      if (!raw) return { levelReached: 1, totalStars: 0 };
      const parsed = JSON.parse(raw) as Partial<StoredFriendProgress> | null;
      const lv = typeof parsed?.levelReached === 'number' && Number.isFinite(parsed.levelReached)
        ? Math.max(1, Math.floor(parsed.levelReached))
        : 1;
      const stars = typeof parsed?.totalStars === 'number' && Number.isFinite(parsed.totalStars)
        ? Math.max(0, Math.floor(parsed.totalStars))
        : 0;
      return { levelReached: lv, totalStars: stars };
    } catch {
      return { levelReached: 1, totalStars: 0 };
    }
  }

  async submitFriendProgress(levelReached: number, totalStars: number): Promise<void> {
    const rec: StoredFriendProgress = {
      levelReached: Number.isFinite(levelReached) ? Math.max(1, Math.floor(levelReached)) : 1,
      totalStars: Number.isFinite(totalStars) ? Math.max(0, Math.floor(totalStars)) : 0,
    };
    this.storage.setItem(FRIEND_RANK_KEY, JSON.stringify(rec));
  }

  showBoard(slot: 'tab' | 'win-surpass', rect: { x: number; y: number; w: number; h: number }): void {
    this.activeSlot = { slot, rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h } };
  }

  hideBoard(): void {
    this.activeSlot = null;
  }

  getSimEntries(): RankEntry[] {
    const self = this.loadProgress();
    const bracket = Math.floor(Math.max(0, self.levelReached - 1) / 30);
    const levels = bracket === 0
      ? [2, 6, 11, 16, 22, 29]
      : [-5, 2, 8, 15, 22, 29].map(off => Math.max(1, bracket * 30 + off));
    const stars = bracket === 0
      ? [4, 15, 29, 44, 62, 83]
      : levels.map((lv, idx) => Math.max(lv, Math.round(lv * 2.65) + idx));

    const entries: RankEntry[] = FRIEND_NEIGHBORS.map((nb, i) => ({
      uid: nb.uid,
      name: nb.name,
      avatarDoll: nb.avatarDoll,
      score: levels[i],
      subScore: stars[i],
      isBot: true,
    }));
    entries.push({
      uid: 'self',
      name: this.selfName,
      avatarDoll: this.selfDoll,
      score: self.levelReached,
      subScore: self.totalStars,
      isSelf: true,
      isBot: false,
    });
    return entries.sort((a, b) =>
      (b.score - a.score)
      || ((b.subScore ?? 0) - (a.subScore ?? 0))
      || (a.isSelf ? -1 : b.isSelf ? 1 : a.uid.localeCompare(b.uid)),
    );
  }
}

/* ==================== 日榜 & 周赛本地模拟服务 ==================== */

interface StoredDailySelf {
  score: number;
  subScore: number;
  subScoreType: 'time' | 'hooks';
  noProp: boolean;
  claimed?: boolean;
}

interface StoredWeeklyRec {
  score: number;
  tier: WeeklyTier;
  dailyDays: string[];
  claimed?: boolean;
}

interface RankStoreV1 {
  tier: WeeklyTier;
  crowns: number;
  daily: Record<string, StoredDailySelf>;
  weekly: Record<string, StoredWeeklyRec>;
}

const WEEKLY_PROPS: readonly PropId[] = ['power', 'shuffle', 'undo', 'hammer'];

function clampTier(v: unknown): WeeklyTier {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  const n = Math.max(0, Math.min(4, Math.floor(v)));
  return n as WeeklyTier;
}

function dailyRewardForRank(rank: number, day: string): RankReward {
  if (rank <= 3) {
    return {
      coins: 80,
      badgeId: `daily_stamp_${day}`,
      title: `每日挑战第 ${rank} 名`,
    };
  }
  if (rank <= 10) {
    return { coins: 50, title: `每日挑战第 ${rank} 名` };
  }
  return { coins: 25, title: `每日挑战第 ${rank} 名` };
}

function weeklyRewardFor(tier: WeeklyTier, rank: number): RankReward {
  if (tier < 4 && rank <= 8) {
    const nextTier = (tier + 1) as WeeklyTier;
    const tierName = WEEKLY_TIER_NAMES[nextTier];
    const badgeId = `tier_${nextTier}`;
    if (rank <= 3) {
      return {
        coins: Math.min(180, 100 + tier * 20),
        prop: 'wand',
        propCount: tier >= 2 ? 2 : 1,
        badgeId,
        title: tierName,
      };
    }
    return {
      coins: Math.min(180, 80 + tier * 15),
      prop: WEEKLY_PROPS[tier % WEEKLY_PROPS.length],
      propCount: tier >= 3 ? 2 : 1,
      badgeId,
      title: tierName,
    };
  }
  if (tier === 4) {
    if (rank <= 3) {
      return {
        coins: 180,
        prop: 'wand',
        propCount: 2,
        badgeId: 'weekly_crown',
        title: `${WEEKLY_TIER_NAMES[4]}·荣耀连冠`,
      };
    }
    if (rank <= 8) {
      return {
        coins: 140,
        prop: 'wand',
        propCount: 2,
        badgeId: 'tier_4',
        title: WEEKLY_TIER_NAMES[4],
      };
    }
    return {
      coins: 90,
      prop: 'hammer',
      propCount: 1,
      title: WEEKLY_TIER_NAMES[4],
    };
  }
  return {
    coins: Math.min(180, 60 + tier * 10),
    prop: WEEKLY_PROPS[tier % WEEKLY_PROPS.length],
    propCount: 1,
    title: WEEKLY_TIER_NAMES[tier],
  };
}

/** 一期本地/温和模拟排行榜实现（持久化至 tt_rank_v1） */
export class LocalSimRankingProvider implements RankingProvider {
  readonly mode = 'local-sim' as const;
  private storage: KVStorage;
  private todayFn: () => string;
  private nowFn: () => number;
  private selfName: string;
  private selfDoll: DollId;

  constructor(
    storage: KVStorage,
    todayFn: () => string = localToday,
    nowFn: () => number = () => Date.now(),
    selfName = '我',
    selfDoll: DollId = 'cat',
  ) {
    this.storage = storage;
    this.todayFn = todayFn;
    this.nowFn = nowFn;
    this.selfName = selfName;
    this.selfDoll = selfDoll;
  }

  setSelfProfile(name: string, doll: DollId): void { this.selfName = name; this.selfDoll = doll; }

  private loadStore(): RankStoreV1 {
    const empty: RankStoreV1 = { tier: 0, crowns: 0, daily: {}, weekly: {} };
    try {
      const raw = this.storage.getItem(RANK_STORE_KEY);
      if (!raw) return empty;
      const parsed = JSON.parse(raw) as Partial<RankStoreV1> | null;
      if (!parsed || typeof parsed !== 'object') return empty;
      const daily: Record<string, StoredDailySelf> = {};
      if (parsed.daily && typeof parsed.daily === 'object') {
        for (const [day, rec] of Object.entries(parsed.daily)) {
          if (rec && typeof rec === 'object' && typeof rec.score === 'number') {
            daily[day] = {
              score: Math.max(0, Math.floor(rec.score)),
              subScore: typeof rec.subScore === 'number' && Number.isFinite(rec.subScore) ? Math.max(0, rec.subScore) : 0,
              subScoreType: rec.subScoreType === 'hooks' ? 'hooks' : 'time',
              noProp: Boolean(rec.noProp),
              claimed: Boolean(rec.claimed),
            };
          }
        }
      }
      const weekly: Record<string, StoredWeeklyRec> = {};
      if (parsed.weekly && typeof parsed.weekly === 'object') {
        for (const [wk, rec] of Object.entries(parsed.weekly)) {
          if (rec && typeof rec === 'object' && typeof rec.score === 'number') {
            weekly[wk] = {
              score: Math.max(0, Math.floor(rec.score)),
              tier: clampTier(rec.tier),
              dailyDays: Array.isArray(rec.dailyDays) ? rec.dailyDays.filter((s): s is string => typeof s === 'string') : [],
              claimed: Boolean(rec.claimed),
            };
          }
        }
      }
      return {
        tier: clampTier(parsed.tier),
        crowns: typeof parsed.crowns === 'number' && Number.isFinite(parsed.crowns) ? Math.max(0, Math.floor(parsed.crowns)) : 0,
        daily,
        weekly,
      };
    } catch {
      return empty;
    }
  }

  private saveStore(store: RankStoreV1): void {
    this.storage.setItem(RANK_STORE_KEY, JSON.stringify(store));
  }

  private buildDailyBoard(day: string, store: RankStoreV1): RankEntry[] {
    const rng = mulberry32(fnv1a(`daily-board-v1-${day}`));
    const names = pickUniqueNames(20, rng);
    const entries: RankEntry[] = [];
    for (let i = 0; i < 20; i++) {
      const score = 1100 + Math.round((i / 19) * 4200 + rng() * 220);
      const subScore = Math.floor(3 + (i / 19) * 22 + rng() * 6);
      entries.push({
        uid: `daily-bot-${i}`,
        name: names[i],
        avatarDoll: AVATAR_DOLLS[(i + Math.floor(rng() * AVATAR_DOLLS.length)) % AVATAR_DOLLS.length],
        score,
        subScore,
        subScoreType: 'time',
        noProp: i >= 12 ? rng() < 0.65 : rng() < 0.35,
        isBot: true,
      });
    }
    const self = store.daily[day];
    if (self) {
      entries.push({
        uid: 'self',
        name: this.selfName,
        avatarDoll: this.selfDoll,
        score: self.score,
        subScore: self.subScore,
        subScoreType: self.subScoreType,
        noProp: self.noProp,
        isSelf: true,
        isBot: false,
      });
    }
    return entries.sort((a, b) =>
      (b.score - a.score)
      || ((b.subScore ?? 0) - (a.subScore ?? 0))
      || (a.isSelf ? -1 : b.isSelf ? 1 : a.uid.localeCompare(b.uid)),
    );
  }

  async getDailyBoard(day: string): Promise<RankEntry[]> {
    return this.buildDailyBoard(day, this.loadStore());
  }

  async submitDailyScore(
    day: string,
    score: number,
    subScore: number,
    subScoreType: 'time' | 'hooks',
    noProp: boolean,
  ): Promise<void> {
    const cleanScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
    const cleanSub = Number.isFinite(subScore) ? Math.max(0, subScore) : 0;
    const store = this.loadStore();
    const prev = store.daily[day];
    const better = !prev
      || cleanScore > prev.score
      || (cleanScore === prev.score && cleanSub > prev.subScore)
      || (cleanScore === prev.score && cleanSub === prev.subScore && noProp && !prev.noProp);
    if (!better) return;
    store.daily[day] = {
      score: cleanScore,
      subScore: cleanSub,
      subScoreType,
      noProp,
      claimed: prev?.claimed ?? false,
    };
    this.saveStore(store);
  }

  async getUnclaimedDailyReward(today: string): Promise<DailyRewardClaim | null> {
    const store = this.loadStore();
    const candidates = Object.keys(store.daily)
      .filter(day => day < today && !store.daily[day].claimed)
      .sort();
    if (candidates.length === 0) return null;
    const day = candidates[candidates.length - 1];
    const board = this.buildDailyBoard(day, store);
    const idx = board.findIndex(e => e.isSelf);
    if (idx < 0) return null;
    const rank = idx + 1;
    return { day, rank, reward: dailyRewardForRank(rank, day) };
  }

  async claimDailyReward(day: string): Promise<RankReward | null> {
    if (day >= this.todayFn()) return null;
    const store = this.loadStore();
    const rec = store.daily[day];
    if (!rec || rec.claimed) return null;
    const board = this.buildDailyBoard(day, store);
    const idx = board.findIndex(e => e.isSelf);
    if (idx < 0) return null;
    const rank = idx + 1;
    rec.claimed = true;
    this.saveStore(store);
    return dailyRewardForRank(rank, day);
  }

  private buildWeeklyEntries(weekId: string, tier: WeeklyTier, selfScore: number, nowMs: number): RankEntry[] {
    const startMs = weekIdToStartMs(weekId);
    const progress = Math.max(0, Math.min(1, (nowMs - startMs) / WEEK_MS));
    const rng = mulberry32(fnv1a(`weekly-league-v1-${weekId}-t${tier}`));
    const names = pickUniqueNames(29, rng);
    const entries: RankEntry[] = [];
    for (let i = 0; i < 29; i++) {
      const cap = i < 14
        ? Math.round(12 + i * 5 + tier * 8 + rng() * 8)
        : i < 24
          ? Math.round(90 + (i - 14) * 8 + tier * 12 + rng() * 8)
          : Math.round(175 + (i - 24) * 12 + tier * 15 + rng() * 10);
      const start = Math.floor(cap * (0.04 + rng() * 0.1));
      const score = Math.min(cap, Math.floor(start + (cap - start) * progress));
      entries.push({
        uid: `weekly-bot-${i}`,
        name: names[i],
        avatarDoll: AVATAR_DOLLS[(i + Math.floor(rng() * AVATAR_DOLLS.length)) % AVATAR_DOLLS.length],
        score,
        isBot: true,
      });
    }
    entries.push({
      uid: 'self',
      name: this.selfName,
      avatarDoll: this.selfDoll,
      score: selfScore,
      isSelf: true,
      isBot: false,
    });
    return entries.sort((a, b) =>
      (b.score - a.score)
      || (a.isSelf ? -1 : b.isSelf ? 1 : a.uid.localeCompare(b.uid)),
    );
  }

  async getWeeklyLeague(weekId: string): Promise<WeeklyLeagueState> {
    const store = this.loadStore();
    const rec = store.weekly[weekId];
    const activeTier = rec ? rec.tier : store.tier;
    const selfScore = rec ? rec.score : 0;
    const entries = this.buildWeeklyEntries(weekId, activeTier, selfScore, this.nowFn());
    const selfRank = Math.max(1, entries.findIndex(e => e.isSelf) + 1);

    const prevCandidates = Object.keys(store.weekly)
      .filter(wk => wk < weekId && !store.weekly[wk].claimed && store.weekly[wk].score > 0)
      .sort();
    let pendingSettle: WeeklyLeagueState['pendingSettle'];
    if (prevCandidates.length > 0) {
      const prevWeekId = prevCandidates[0];
      const prevRec = store.weekly[prevWeekId];
      const prevEndMs = weekIdToStartMs(prevWeekId) + WEEK_MS;
      const prevEntries = this.buildWeeklyEntries(prevWeekId, prevRec.tier, prevRec.score, prevEndMs);
      const prevRank = Math.max(1, prevEntries.findIndex(e => e.isSelf) + 1);
      pendingSettle = {
        prevWeekId,
        prevRank,
        promoted: prevRec.tier < 4 && prevRank <= 8,
        reward: weeklyRewardFor(prevRec.tier, prevRank),
      };
    }

    return {
      weekId,
      tier: store.tier,
      crowns: store.crowns,
      entries,
      selfRank,
      ...(pendingSettle ? { pendingSettle } : {}),
    };
  }

  async addWeeklyPoints(weekId: string, delta: number, reason: 'level' | 'star' | 'daily'): Promise<void> {
    const pts = Number.isFinite(delta) ? Math.floor(delta) : 0;
    if (pts <= 0) return;
    const store = this.loadStore();
    const rec = store.weekly[weekId] ?? { score: 0, tier: store.tier, dailyDays: [], claimed: false };
    if (reason === 'daily') {
      const today = this.todayFn();
      if (rec.dailyDays.includes(today)) return;
      rec.dailyDays = [...rec.dailyDays, today];
    }
    rec.score += pts;
    store.weekly[weekId] = rec;
    this.saveStore(store);
  }

  async claimWeeklyReward(prevWeekId: string): Promise<RankReward | null> {
    const store = this.loadStore();
    const rec = store.weekly[prevWeekId];
    if (!rec || rec.claimed || rec.score <= 0) return null;
    const prevEndMs = weekIdToStartMs(prevWeekId) + WEEK_MS;
    if (prevWeekId >= isoWeekId(this.todayFn()) && this.nowFn() < prevEndMs) {
      return null;
    }

    const prevEntries = this.buildWeeklyEntries(prevWeekId, rec.tier, rec.score, prevEndMs);
    const prevRank = Math.max(1, prevEntries.findIndex(e => e.isSelf) + 1);
    const reward = weeklyRewardFor(rec.tier, prevRank);

    rec.claimed = true;
    if (rec.tier < 4 && prevRank <= 8) {
      store.tier = Math.max(store.tier, Math.min(4, rec.tier + 1)) as WeeklyTier;
    } else if (rec.tier === 4 && prevRank <= 3) {
      store.crowns += 1;
    }
    // 同步后续未结算周的段位标记，确保前端查询保持最新段位（单调不减）
    for (const wk of Object.keys(store.weekly)) {
      if (wk > prevWeekId && !store.weekly[wk].claimed) {
        store.weekly[wk].tier = Math.max(store.weekly[wk].tier, store.tier) as WeeklyTier;
      }
    }
    this.saveStore(store);
    return reward;
  }
}
