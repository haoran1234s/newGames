/**
 * 团子捞捞乐 · 玩法核心（与渲染无关）
 *
 * 从 claw-machine-demo/index.html 原样移植的游戏逻辑：钩子状态机、7 格槽位凑三消除、
 * 障碍物/道具、闯关目标与进度存储。不依赖 Cocos（不 import 'cc'），因此：
 *  - Node 24 可直接运行（类型擦除），用于单元测试
 *  - Cocos 工程中原样使用，表现层通过 emit 事件播放音效、粒子、飘字、震动
 *
 * 写法约束：不使用 enum / namespace / 构造函数参数属性（Node 类型擦除不支持）；单文件无相对导入。
 * 坐标系：与原型一致，逻辑分辨率 375×667，原点左上、y 向下（表现层自行转换）。
 */

/* ================================ 配置 ================================ */

/** 池塘矩形区域 */
export interface PondRect { x0: number; x1: number; y0: number; y1: number }

/** 手感调参（数值与原型完全一致） */
export const CONFIG = {
  W: 375, H: 667,
  railY: 110,                // 钩子滑轨高度
  clawHomeY: 142,            // 钩子待机高度
  clawSwingAmplitude: 140,   // 摆动幅度 px
  clawDropSpeed: 540,        // 下落速度 px/s
  clawRiseBase: 400,         // 上升基准速度（实际速度 = 该值 / 物品重量）
  closeAnimTime: 0.18,       // 闭合动画秒数
  hookLen: 26,               // 钩尖到爪头的距离（碰撞点偏移）
  pond: { x0: 22, x1: 353, y0: 248, y1: 512 } as PondRect,
  trayY: 626,                // 槽位中心高度
  traySlots: 7,              // 槽位数
  slotW: 46,                 // 单槽宽度
  slipBase: 0,               // 滑落概率基数（0 = 暂关闭滑落机制，后续需要再恢复）
  deliverTime: 0.36,         // 物品飞入槽位动画秒数
  moveTime: 0.45,            // 洗牌移动动画秒数
  powerRiseMult: 2.5,        // 强力抓拉升速度倍率
  powerHooks: 3,             // 每次强力抓生效次数
  powerReach: 14,            // 强力抓额外判定半径 px
  magnetReach: 0,            // 同款磁吸：槽里已成对时，池中同款与万能团子的额外判定半径 px（0 = 关闭；开 9 时普通关胜率约 +10 个百分点，已关）
  stunTime: 1.0,             // 河豚爆炸眩晕秒数
  roamSpeedMin: 26,          // 团子最小巡航速度 px/s
  roamSpeedMax: 48,          // 团子最大巡航速度 px/s
  roamArriveDist: 12,        // 到达航点判定半径 px
  roamTurnRate: 2.8,         // 转向平滑插值速率
  // —— 以下为 Cocos 版新增规则的调参（原型没有） ——
  comboWindow: 7,            // 连击时间窗：上一次消除后多少秒内再消除算连击
  comboMultMax: 5,           // 连击计分倍率上限
  feverCombo: 3,             // 连击达到该值进入狂热
  feverTime: 7,              // 狂热持续秒数
  feverExtend: 1.5,          // 狂热中每次消除延长的秒数（不超过 feverTime）
  feverSpeed: 1.4,           // 狂热中钩子下落 / 拉升速度倍率
  feverScoreMult: 2,         // 狂热中得分倍率
  crisisTime: 3,             // 槽满危机时刻秒数（期间可用魔法棒自救）
  clearTime: 1.6,            // 达成目标后的庆祝收尾秒数
  assistFrom: 4,             // 槽内达到该只数后，池中同款与万能团子偏向浅水区
  starTimeRatio: 0.3,        // 「时间」星：过关时剩余时间占比下限
  starTrayPeak: 5,           // 「稳槽」星：全程槽内最多只数上限
  starCombo: 3,              // 「连击」星：最高连击下限
  streakEaseFrom: 2,         // 同一关连败达到该次数后放宽难度
  streakGiftFrom: 3,         // 同一关连败达到该次数后开局送 1 个魔法棒
  streakTimeBonus: 8,        // 连败保护加时秒数
  stashSlots: 3,             // 「挪一挪」暂存区格数
  stashY: 488,               // 暂存区格子中心 y（池塘底部，道具栏上方）
  winStreakMax: 3,           // 开局连胜奖励最多按几连胜算
  winStreakTime: 5,          // 连胜 2 起开局加的秒数
  boostTime: 10,             // 局前准备卡「加时」秒数
  // —— 局内词条（每局随机一条） ——
  modFromLevel: 9,           // 第几关起出现词条
  tidePeriod: 12,            // 涨潮：一个涨落周期秒数
  tideUpTime: 5,             // 涨潮：每个周期末尾团子集体浮在浅水区的秒数
  currentSpeed: 34,          // 暗流：最大水平流速 px/s
  currentPeriod: 9,          // 暗流：左右摆一个来回的秒数
  schoolRadius: 80,          // 结伴：同款团子围着集合点活动的半径 px（越小越扎堆、越容易连消）
  schoolRetarget: 6,         // 结伴：每隔多少秒换一次集合点
  goldenScoreMult: 2,        // 金色时刻：金光团子消除得分倍率
  goldenTime: 2,             // 金色时刻：金光团子每消除一组加的秒数
  fogDepth: 0.56,            // 迷雾：从池塘高度的这个比例往下看不清
};

/* ============================== 物品与关卡 ============================== */

export type ItemKind = 'doll' | 'rock' | 'puffer' | 'star' | 'wild';
export type Rarity = 'common' | 'rare' | 'legend';
export type DollId = 'cat' | 'rabbit' | 'bear' | 'strawberry' | 'shiba' | 'unicorn';
export type ItemId = DollId | 'rock' | 'puffer' | 'star' | 'wild';

/** 物品类型定义 */
export interface ItemType {
  kind: ItemKind;
  name: string;
  weight: number;
  rarity?: Rarity;
  score?: number;
  slippery?: number;
}

/** 物品类型注册表 */
export const ITEMS: Record<ItemId, ItemType> = {
  cat:        { kind: 'doll', name: '奶猫团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  rabbit:     { kind: 'doll', name: '灰灰兔团',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  bear:       { kind: 'doll', name: '云朵熊团',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  strawberry: { kind: 'doll', name: '草莓兔团',   rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  shiba:      { kind: 'doll', name: '柴犬元宝',   rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  unicorn:    { kind: 'doll', name: '彩虹独角兽', rarity: 'legend', score: 500, weight: 1.55, slippery: 0 },
  rock:       { kind: 'rock',   name: '石头',     weight: 2.6, score: 10 },
  puffer:     { kind: 'puffer', name: '炸弹团子', weight: 1.0 },
  star:       { kind: 'star',   name: '时钟星',   weight: 0.8 },
  wild:       { kind: 'wild',   name: '万能团子', weight: 1.0, score: 150 },
};

/** 可凑三的团子 id（不含万能） */
export const DOLL_IDS = (Object.keys(ITEMS) as ItemId[]).filter(k => ITEMS[k].kind === 'doll') as DollId[];

/** 局内道具 ID */
export type PropId = 'power' | 'shuffle' | 'undo' | 'wand' | 'hammer';

/** 局内道具遍历顺序 */
export const PROP_IDS: PropId[] = ['power', 'shuffle', 'undo', 'wand', 'hammer'];

/** 道具配置定义 */
export interface PropDef {
  name: string;
  price: number;
  desc: string;
}

/** 道具注册表 */
export const PROPS: Record<PropId, PropDef> = {
  power:   { name: '强力抓', price: 60,  desc: '3 钩范围大、拉升更快' },
  shuffle: { name: '洗牌',   price: 80,  desc: '槽里同款团子浮到最上层' },
  undo:    { name: '挪一挪', price: 90,  desc: '槽里前 3 只挪到暂存区，点它放回' },
  wand:    { name: '魔法棒', price: 120, desc: '自动凑齐一组并消除' },
  hammer:  { name: '清障锤', price: 80,  desc: '敲碎全部石头和炸弹团子' },
};

/** 经济与初始背包常量 */
export const ECONOMY = {
  startCoins: 200,
  startProps: { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 } as Record<PropId, number>,
  shopDiscounts: [0.5, 0.7, 0.8, 1],
};

/** 局前准备卡可选的金币加成 */
export type BoostId = 'time' | 'wild';

/** 局前加成遍历顺序 */
export const BOOST_IDS: BoostId[] = ['time', 'wild'];

/** 局前加成注册表 */
export const BOOSTS: Record<BoostId, PropDef> = {
  time: { name: `加时 +${CONFIG.boostTime} 秒`, price: 40, desc: '这局限时更宽裕' },
  wild: { name: '万能团子 +1', price: 60, desc: '池里多放 1 只万能团子' },
};

/** 关后商店单条商品报价 */
export interface ShopOffer {
  id: PropId;
  price: number;
  sold: boolean;
}

/** 小卖部入口：win = 过关后的随机折扣货架（每条限购 1 个）；hub = 选关页的常驻原价货架（可重复买） */
export type ShopFrom = 'win' | 'hub';

/** 每日签到单日奖励（金币与道具可以同时有） */
export interface SignReward { coins?: number; prop?: PropId }

/** 每日签到 7 天奖励表：累计签到，漏签不清零，签满一轮后从第 1 天重新开始 */
export const SIGN_REWARDS: SignReward[] = [
  { coins: 50 }, { prop: 'power' }, { coins: 80 }, { prop: 'shuffle' },
  { coins: 120 }, { prop: 'hammer' }, { coins: 150, prop: 'wand' },
];

/** 签到奖励的文字说明（如「金币 +150、魔法棒 ×1」） */
export function signRewardText(r: SignReward): string {
  return [
    ...(r.coins ? [`金币 +${r.coins}`] : []),
    ...(r.prop ? [`${PROPS[r.prop].name} ×1`] : []),
  ].join('、');
}

/** 局内词条 ID */
export type ModId = 'tide' | 'current' | 'school' | 'golden' | 'fog';

/** 词条遍历顺序 */
export const MOD_IDS: ModId[] = ['tide', 'current', 'school', 'golden', 'fog'];

/** 词条定义：gentle = 不会让这一局变难（连败保护与喘息关只出这类） */
export interface ModDef {
  name: string;
  desc: string;
  gentle: boolean;
}

/** 词条注册表 */
export const MODS: Record<ModId, ModDef> = {
  tide:    { name: '涨潮',     desc: '每隔一会儿，团子会一起浮上浅水区', gentle: false },
  current: { name: '暗流',     desc: '水流带着大家左右漂，放钩要算提前量', gentle: false },
  school:  { name: '结伴',     desc: '同款团子喜欢凑在一起游',           gentle: true },
  golden:  { name: '金色时刻', desc: '金光团子双倍分，消除还加 2 秒',     gentle: true },
  fog:     { name: '迷雾',     desc: '深水区起雾了，钩上来才知道是谁',   gentle: false },
};

/** 订单行：指定款要消除几组 */
export interface OrderLine { id: DollId; n: number }

/**
 * 关卡目标：
 *  - groups 消除 n 组；score 拿到 n 分
 *  - order  订单：指定的几款各消除若干组，共 n 组（order 明细在每局开始时按本局配比生成）
 *  - combo  打出 n 连击（连击时间窗内连着消除 n 次）
 */
export interface LevelGoal { type: 'groups' | 'score' | 'order' | 'combo'; n: number; order?: OrderLine[] }

/** 关卡配置 */
export interface LevelDef {
  goal: LevelGoal;
  time: number;
  swing: number;
  tip?: string;
  /** 关卡类型：Boss 关 / 喘息关（缺省为普通关） */
  kind?: 'boss' | 'breather';
  dolls: Partial<Record<DollId, number>>;
  rocks: number;
  puffers: number;
  stars: number;
  wilds: number;
}

/*
 * 设计原则：
 *  - 每关池塘过关后至少还能富余 2 组完整团子；分数关不靠连击也能达标
 *  - 团子款数是主难度旋钮（7 格槽位装不下太多款），摆速 / 障碍只做章节递进
 *  - 数值用 tools/balance-sim.ts 校准，谨慎型机器人目标胜率：
 *    1~3 关 ≥90%，4~8 关 75%~85%，之后普通关 60%~70%、喘息关 ≥80%、Boss 关 45%~55%
 *  - 关卡里的 dolls 只是配比模板：每局开始时由 rollDolls 随机出具体款式与数量
 */
type DollSet = Partial<Record<DollId, number>>;
/** 团子配比模板（每款数量都是 3 的倍数） */
const SET3: DollSet = { cat: 6, rabbit: 6, bear: 6 };
const SET3_BERRY: DollSet = { cat: 6, rabbit: 6, strawberry: 6 };
const SET4: DollSet = { cat: 6, rabbit: 6, bear: 6, strawberry: 6 };
const SET5: DollSet = { cat: 6, rabbit: 6, bear: 3, strawberry: 6, shiba: 3 };
const SET5_EASY: DollSet = { cat: 6, rabbit: 6, bear: 6, strawberry: 6, shiba: 3 };
const SET5_UNICORN: DollSet = { cat: 6, rabbit: 6, strawberry: 6, shiba: 3, unicorn: 3 };
const SET6: DollSet = { cat: 6, rabbit: 3, bear: 3, strawberry: 6, shiba: 6, unicorn: 3 };

/** 配比随机化时单款团子最多几组 */
const MAX_GROUPS_PER_KIND = 3;
const RARITIES: Rarity[] = ['common', 'rare', 'legend'];

/** 用指定随机源打乱数组（返回新数组） */
function shuffled<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  a.forEach((_, i) => {
    const j = i + Math.floor(rng() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  });
  return a;
}

/**
 * 按配比模板随机出本局的团子配比：每个稀有度的款数与总组数不变（所以总分、富余组数都不变），
 * 具体是哪几款、每款几组每局随机；每款数量恒为 3 的倍数。
 */
export function rollDolls(tpl: DollSet, rng: Rng): DollSet {
  return RARITIES.reduce<DollSet>((out, rarity) => {
    const pool = DOLL_IDS.filter(id => ITEMS[id].rarity === rarity);
    const kinds = pool.filter(id => (tpl[id] ?? 0) > 0).length;
    if (kinds === 0) return out;
    const groups = pool.reduce((sum, id) => sum + Math.floor((tpl[id] ?? 0) / 3), 0);
    // 随机挑 kinds 款，每款先给 1 组，余下的逐组随机分给还没到上限的款
    const picked = shuffled(pool, rng).slice(0, kinds);
    const counts = picked.map(() => 1);
    Array.from({ length: groups - kinds }).forEach(() => {
      const open = counts.map((c, i) => (c < MAX_GROUPS_PER_KIND ? i : -1)).filter(i => i >= 0);
      const cand = open.length ? open : counts.map((_, i) => i);
      counts[cand[Math.floor(rng() * cand.length)]]++;
    });
    return picked.reduce<DollSet>((d, id, i) => ({ ...d, [id]: counts[i] * 3 }), out);
  }, {});
}

/** 订单最多几行（HUD 一行放得下的数量） */
const ORDER_LINES = 3;

/**
 * 按本局配比生成订单：随机挑最多 3 款，把 total 组分给它们。
 * 每款先各给 1 组，再优先加给「还能留 1 组富余」的款，实在不够才把某一款用满。
 */
export function makeOrder(dolls: DollSet, total: number, rng: Rng): OrderLine[] {
  const groupsOf = (id: DollId) => Math.floor((dolls[id] ?? 0) / 3);
  const ids = shuffled(DOLL_IDS.filter(id => groupsOf(id) > 0), rng);
  const fits = (pick: DollId[]) => pick.reduce((sum, id) => sum + groupsOf(id), 0) >= total;
  // 随机挑的 3 款装不下 total 组时，改挑组数最多的 3 款
  const pick = fits(ids.slice(0, ORDER_LINES))
    ? ids.slice(0, ORDER_LINES)
    : [...ids].sort((a, b) => groupsOf(b) - groupsOf(a)).slice(0, ORDER_LINES);
  const lines: OrderLine[] = pick.map(id => ({ id, n: 0 }));
  Array.from({ length: total }).forEach(() => {
    const empty = lines.filter(l => l.n === 0);
    const soft = lines.filter(l => l.n < Math.max(1, groupsOf(l.id) - 1));
    const hard = lines.filter(l => l.n < groupsOf(l.id));
    const cand = empty.length ? empty : soft.length ? soft : hard;
    if (cand.length) cand[Math.floor(rng() * cand.length)].n++;
  });
  return lines.filter(l => l.n > 0);
}

const BASE_LEVELS: LevelDef[] = [
  { goal: { type: 'groups', n: 3 },  time: 45, swing: 1.5,
    dolls: SET3, rocks: 0, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 3 },  time: 50, swing: 1.55, tip: '新朋友：石头很重，拉上来很慢',
    dolls: SET3, rocks: 2, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 4 },  time: 62, swing: 1.6, tip: '7 秒内连着消除就是连击，x3 进入狂热',
    dolls: SET3_BERRY, rocks: 1, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'score', n: 700 }, time: 52, swing: 1.65, tip: '小心红色炸弹团子，钩到会爆炸',
    dolls: SET4, rocks: 2, puffers: 1, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 4 },  time: 52, swing: 1.7, tip: '团子变成 5 款了，槽位要省着用',
    dolls: SET5_EASY, rocks: 2, puffers: 1, stars: 1, wilds: 0 },
  { goal: { type: 'score', n: 800 }, time: 56, swing: 1.75, tip: '独角兽超值 500 分，但很重哦',
    dolls: SET5_UNICORN, rocks: 3, puffers: 1, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 5 },  time: 58, swing: 1.8, tip: '彩虹团子可以替代任意一只',
    dolls: SET5_EASY, rocks: 3, puffers: 1, stars: 1, wilds: 1 },
  { goal: { type: 'score', n: 1000 }, time: 60, swing: 1.9, tip: '最终考验：全员出动',
    dolls: SET6, rocks: 3, puffers: 2, stars: 1, wilds: 2 },
];

/** 订单关的订单总组数 / 连击关要打出的连击数 */
const ORDER_GOAL = 4;
const COMBO_GOAL = 3;

/**
 * 确定性生成第 9~30 关：每 5 关一个循环 —— 喘息关（逢 1）→ 3 个普通关 → Boss 关（逢 0）。
 * 普通关三种配方轮换（逢 2 订单关 / 逢 3 分数关 / 逢 4 连击关与组数关交替），章节越靠后障碍越多、摆得越快。
 */
function genLevel(n: number): LevelDef {
  const ch = Math.ceil((n - 10) / 5);   // 章节 0~4
  const swing = Math.min(2.2, +(1.8 + ch * 0.08 + ((n - 1) % 5) * 0.015).toFixed(2));
  const rocks = Math.min(5, 2 + ch);
  const puffers = Math.min(3, 1 + Math.floor(ch / 2));
  const stars = ch >= 2 ? 2 : 1;
  if (n % 5 === 0) {
    return { goal: { type: 'groups', n: 7 }, time: 60, swing, kind: 'boss', tip: 'Boss 关：要消 7 组，抓紧时间',
      dolls: SET6, rocks, puffers, stars, wilds: 0 };
  }
  if (n % 5 === 1 && n >= 11) {
    return { goal: { type: 'groups', n: 5 }, time: 56, swing, kind: 'breather', tip: '喘口气：这关轻松一点',
      dolls: SET4, rocks: Math.max(1, rocks - 1), puffers: Math.max(0, puffers - 1), stars, wilds: 2 };
  }
  const tips: Record<number, string> = {
    9: '新章节：卡住了就用下面的道具',
    12: '订单关：只有订单上的团子才算数',
    14: '连击关：7 秒内连着消除才算连击',
  };
  const base = { swing, ...(tips[n] ? { tip: tips[n] } : {}), rocks, puffers, stars };
  if (n === 9) {
    return { ...base, goal: { type: 'groups', n: 6 }, time: 60, dolls: SET5, wilds: 0 };
  }
  if (n % 5 === 2) {
    return { ...base, goal: { type: 'order', n: ORDER_GOAL }, time: 60, dolls: SET5, wilds: 0 };
  }
  if (n % 5 === 3) {
    return { ...base, goal: { type: 'score', n: 1300 }, time: 58, dolls: SET6, wilds: 1 };
  }
  if (ch % 2 === 1) {   // 第 14、24 关：连击关
    return { ...base, goal: { type: 'combo', n: COMBO_GOAL }, time: 60, dolls: SET6, wilds: 2 };
  }
  return { ...base, goal: { type: 'groups', n: 6 }, time: 60, dolls: SET6, wilds: 2 };
}

/** 全 30 关配置（前 8 关教学，后 22 关确定性生成） */
export const LEVELS: LevelDef[] = [
  ...BASE_LEVELS,
  ...Array.from({ length: 22 }, (_, i) => genLevel(i + 9)),
];

/** 按稀有度分层的生成高度区间（适配缩高后的池塘 y1=512） */
const SPAWN_BANDS: Record<string, [number, number]> = {
  common: [257, 371], rare: [367, 474], legend: [434, 488],
  rock: [340, 488], puffer: [295, 443], star: [259, 398], wild: [367, 470],
};
/** 各类物品半径区间 */
const SIZE_RANGE: Record<string, [number, number]> = {
  common: [16, 20], rare: [17, 22], legend: [22, 25],
  rock: [18, 22], puffer: [16, 20], star: [12, 13], wild: [17, 20],
};

/* ================================ 实体 ================================ */

export type ItemState = 'pond' | 'hooked' | 'deliver' | 'moving' | 'falling' | 'tray' | 'stash' | 'gone';
export type Rng = () => number;

/** 池塘中的物品（团子/障碍/道具），带漂浮漂移 */
export class PondItem {
  type: ItemType;
  typeId: ItemId;
  /** 漂浮锚点 */
  ax: number; ay: number;
  x: number; y: number; r: number;
  state: ItemState = 'pond';
  /** 漂浮相位 / 水平漂移幅度 / 漂移速度 */
  phase: number; driftAmp: number; driftSpd: number;
  rot: number;
  /** 眨眼计时（表现层用） */
  blink: number;
  /** 投递/洗牌动画：进度 0..1、起点、目标槽位 */
  dt = 0; fromX = 0; fromY = 0; slotIdx = -1;
  /** 洗牌移动目标坐标 */
  tx = 0; ty = 0;
  /** 滑落抛物线速度 */
  vx = 0; vy = 0;
  /** 全图漫游状态：目标航点、当前速度、巡航速度、到达停留倒计时 */
  wpX = 0; wpY = 0;
  hasWaypoint = false;
  mvx = 0; mvy = 0;
  swimSpd: number;
  pauseT: number;
  /** 漂浮偏好：1 = 偏向浅水区，-1 = 偏向深水区，0 = 全图（槽位吃紧时由游戏设置） */
  lift = 0;
  /** 结伴集合点与活动半径（homeR = 0 表示不结伴，全图漫游） */
  homeX = 0; homeY = 0; homeR = 0;
  private rng: Rng;

  constructor(typeId: ItemId, x: number, y: number, r: number, rng: Rng = Math.random) {
    const rand = (a: number, b: number) => a + rng() * (b - a);
    this.rng = rng;
    this.type = ITEMS[typeId];
    this.typeId = typeId;
    this.ax = x; this.ay = y;
    this.x = x; this.y = y; this.r = r;
    this.phase = rand(0, 6.28);
    this.driftAmp = rand(6, 14);
    this.driftSpd = rand(0.5, 1.1);
    this.rot = rand(-0.3, 0.3);
    this.blink = rand(0, 3);
    this.swimSpd = rand(CONFIG.roamSpeedMin, CONFIG.roamSpeedMax);
    this.pauseT = rand(0, 0.35);
  }

  /** 是否为可全图漫游的团子（普通团子或万能团子） */
  isRoamer(): boolean {
    return this.type.kind === 'doll' || this.type.kind === 'wild';
  }

  /** 在池塘有效区域内随机挑选下一个漫游航点 */
  pickWaypoint(pond: PondRect, minDist = 60): void {
    const pad = this.r + 4;
    const rawX0 = pond.x0 + pad, rawX1 = pond.x1 - pad;
    const rawY0 = pond.y0 + pad, rawY1 = pond.y1 - pad;
    const x0 = rawX1 < rawX0 ? (pond.x0 + pond.x1) / 2 : rawX0;
    const x1 = rawX1 < rawX0 ? x0 : rawX1;
    const y0 = rawY1 < rawY0 ? (pond.y0 + pond.y1) / 2 : rawY0;
    const y1 = rawY1 < rawY0 ? y0 : rawY1;
    // 上浮 / 下沉偏好：把航点限制在浅水区或深水区
    const mid = y0 + (y1 - y0) * 0.42;
    const wy0 = this.lift < 0 ? mid : y0;
    const wy1 = this.lift > 0 ? mid : y1;
    let tx = x0, ty = wy0;
    if (this.homeR > 0) {
      // 结伴：航点落在集合点附近（仍受浅水 / 深水偏好约束）
      tx = Math.max(x0, Math.min(x1, this.homeX + (this.rng() * 2 - 1) * this.homeR));
      ty = Math.max(wy0, Math.min(wy1, this.homeY + (this.rng() * 2 - 1) * this.homeR));
    } else {
      for (let i = 0; i < 4; i++) {
        tx = x0 + this.rng() * (x1 - x0);
        ty = wy0 + this.rng() * (wy1 - wy0);
        if (dist2(tx, ty, this.ax, this.ay) >= minDist ** 2) break;
      }
    }
    this.wpX = tx;
    this.wpY = ty;
    this.hasWaypoint = true;
  }

  /** 重置漫游状态（洗牌、滑落入水等重新落位时调用） */
  resetRoam(pond: PondRect, pauseMin = 0.25, pauseMax = 0.85): void {
    this.mvx = 0;
    this.mvy = 0;
    this.pauseT = pauseMin + this.rng() * (pauseMax - pauseMin);
    this.pickWaypoint(pond);
  }

  /** 每帧更新漂浮位置（仅 pond 状态） */
  drift(t: number): void {
    this.x = this.ax + Math.sin(t * this.driftSpd + this.phase) * this.driftAmp;
    this.y = this.ay + Math.sin(t * this.driftSpd * 1.3 + this.phase * 2) * 4;
  }

  /** 每帧更新全图漫游轨迹（非漫游物品退化为原地漂浮） */
  roam(dt: number, t: number, pond: PondRect): void {
    if (this.driftAmp <= 0) {
      this.x = this.ax;
      this.y = this.ay;
      return;
    }
    if (!this.isRoamer()) {
      this.drift(t);
      return;
    }
    if (!this.hasWaypoint) this.pickWaypoint(pond);

    const pad = this.r + 4;
    const rawX0 = pond.x0 + pad, rawX1 = pond.x1 - pad;
    const rawY0 = pond.y0 + pad, rawY1 = pond.y1 - pad;
    const x0 = rawX1 < rawX0 ? (pond.x0 + pond.x1) / 2 : rawX0;
    const x1 = rawX1 < rawX0 ? x0 : rawX1;
    const y0 = rawY1 < rawY0 ? (pond.y0 + pond.y1) / 2 : rawY0;
    const y1 = rawY1 < rawY0 ? y0 : rawY1;

    if (this.pauseT > 0) {
      this.pauseT = Math.max(0, this.pauseT - dt);
      const damp = Math.exp(-6 * dt);
      this.mvx *= damp;
      this.mvy *= damp;
    } else {
      const dx = this.wpX - this.ax;
      const dy = this.wpY - this.ay;
      const dist = Math.hypot(dx, dy);
      if (dist < CONFIG.roamArriveDist) {
        this.pauseT = 0.2 + this.rng() * 0.7;
        this.pickWaypoint(pond);
      } else {
        const arrive = Math.min(1, Math.max(0.4, dist / 45));
        const spd = this.swimSpd * arrive;
        const dvx = (dx / dist) * spd;
        const dvy = (dy / dist) * spd;
        const steer = Math.min(1, dt * CONFIG.roamTurnRate);
        this.mvx += (dvx - this.mvx) * steer;
        this.mvy += (dvy - this.mvy) * steer;
      }
    }

    this.ax += this.mvx * dt;
    this.ay += this.mvy * dt;
    if (this.ax < x0) { this.ax = x0; this.mvx = Math.abs(this.mvx) * 0.5; }
    else if (this.ax > x1) { this.ax = x1; this.mvx = -Math.abs(this.mvx) * 0.5; }
    if (this.ay < y0) { this.ay = y0; this.mvy = Math.abs(this.mvy) * 0.5; }
    else if (this.ay > y1) { this.ay = y1; this.mvy = -Math.abs(this.mvy) * 0.5; }

    const bobX = Math.sin(t * this.driftSpd + this.phase) * 2.5;
    const bobY = Math.sin(t * this.driftSpd * 1.3 + this.phase * 2) * 2.5;
    this.x = Math.max(pond.x0 + this.r, Math.min(pond.x1 - this.r, this.ax + bobX));
    this.y = Math.max(pond.y0 + this.r, Math.min(pond.y1 - this.r, this.ay + bobY));
  }
}

export type ClawStateName = 'SWING' | 'DROP' | 'CLOSE' | 'RISE' | 'STUN';

/** 钩子状态 */
export interface ClawState {
  state: ClawStateName;
  swingT: number; x: number; y: number;
  /** 爪臂张开度 1=全开 0=闭合 */
  openAngle: number; closeT: number;
  grabbed: PondItem | null;
  /** 预设滑落高度（null = 本钩不滑落） */
  slipAtY: number | null;
  accuracy: number; stunT: number;
  /** 即将滑落时颤抖 */
  tremble: boolean;
  /** 本钩是否处于强力钩强化中 */
  powered: boolean;
}

/* ================================ 事件 ================================ */

export type SfxName = 'drop' | 'clamp' | 'grab' | 'miss' | 'deposit' | 'eliminate' | 'slip' | 'explode'
  | 'star' | 'tick' | 'win' | 'fail' | 'rock' | 'splash' | 'starPop'
  | 'tap' | 'coin' | 'power' | 'shuffle' | 'wand' | 'hammer' | 'rescue' | 'pairHint' | 'progressHit'
  | 'crisis' | 'feverOn' | 'feverOff' | 'clear' | 'stash' | 'unstash';

/** 槽位消除时的单只团子 */
export interface MergePoint { x: number; y: number; item: PondItem }

/**
 * 逻辑 → 表现层事件。颜色/字号等视觉细节由表现层按 preset / style 决定，核心只描述「发生了什么」
 */
export type GameEvent =
  | { type: 'sfx'; name: SfxName; arg?: number }
  | { type: 'buzz'; ms: number }
  | { type: 'burst'; preset: 'puffer' | 'clock' | 'land' | 'winConfetti' | 'winHearts' | 'revive' | 'hammer' | 'wand'; x: number; y: number; item?: PondItem }
  | { type: 'ring'; preset: 'puffer' | 'clock' | 'hammer'; x: number; y: number }
  | { type: 'ripple'; x: number; y: number }
  | { type: 'text'; style: 'score' | 'scoreBig' | 'combo' | 'rock' | 'time' | 'boom'; x: number; y: number; text: string }
  | { type: 'hookHit'; item: PondItem }
  | { type: 'slotKick'; idx: number }
  | { type: 'merge'; pts: MergePoint[]; cx: number; cy: number; mult: number; gained?: number; source?: 'match' | 'wand'; fever?: boolean; golden?: boolean }
  | { type: 'fever'; on: boolean }
  | { type: 'tide'; on: boolean }
  | { type: 'crisis'; on: boolean }
  | { type: 'clear' }
  | { type: 'toast'; text: string }
  | { type: 'prop'; id: PropId }
  | { type: 'scene'; scene: SceneName };

export type SceneName = 'menu' | 'levels' | 'prep' | 'play' | 'win' | 'fail' | 'shop' | 'codex' | 'sign';
export type FailReason = '' | 'full' | 'time';

/** 同一关的连败记录（连败保护用） */
interface StreakRec { lv: number; n: number; gift: boolean }

/** 签到记录：n = 本轮已签天数，day = 上一次签到的日期（YYYY-MM-DD） */
interface SignRec { n: number; day: string }

/** 键值存储（浏览器 localStorage / Cocos sys.localStorage 均满足） */
export interface KVStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 内存存储（测试用） */
export class MemoryStorage implements KVStorage {
  private m = new Map<string, string>();
  getItem(key: string): string | null { return this.m.get(key) ?? null; }
  setItem(key: string, value: string): void { this.m.set(key, String(value)); }
}

/** 可复现伪随机（mulberry32），测试与回放用 */
export function seededRandom(seed: number): Rng {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

/** 槽位 i 的中心 x 坐标 */
/** 「挪一挪」暂存区第 i 格中心 x（暂存区横排在池塘底部正中，y = CONFIG.stashY） */
export function stashX(i: number): number {
  return CONFIG.W / 2 + (i - (CONFIG.stashSlots - 1) / 2) * CONFIG.slotW;
}

export function slotX(i: number): number {
  const totalW = CONFIG.traySlots * CONFIG.slotW;
  return (CONFIG.W - totalW) / 2 + i * CONFIG.slotW + CONFIG.slotW / 2;
}

/** 本地时区的今天（YYYY-MM-DD），每日签到用 */
function localToday(): string {
  const d = new Date();
  const pad = (n: number) => `${n < 10 ? '0' : ''}${n}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* ================================ 游戏 ================================ */

export interface GameOptions {
  random?: Rng;
  storage?: KVStorage;
  /** 事件回调（表现层订阅） */
  emit?: (e: GameEvent) => void;
  /** 返回今天的日期（YYYY-MM-DD），每日签到用；缺省取本地时区，测试可注入 */
  today?: () => string;
}

/** 游戏逻辑主体 */
export class ClawGame {
  scene: SceneName = 'menu';
  levelIdx = 0;
  score = 0;
  combo = 0;
  groupsDone = 0;
  /** 本关各款团子已消除的组数（订单目标用） */
  kindDone: Partial<Record<DollId, number>> = {};
  maxCombo = 1;
  timeLeft = 0;
  lastTickSec = -1;
  reviveUsed = false;
  failReason: FailReason = '';
  winStars = 0;
  winScore = 0;
  /** 本关过关奖励金币数 */
  winCoins = 0;
  items: PondItem[] = [];
  tray: (PondItem | null)[] = Array(CONFIG.traySlots).fill(null);
  /** 「挪一挪」暂存区（点暂存区的团子放回槽里） */
  stash: (PondItem | null)[] = Array(CONFIG.stashSlots).fill(null);
  /** 局前准备卡：要开的关卡与已勾选的加成 */
  prepIdx = 0;
  prepPicks: Record<BoostId, boolean> = { time: false, wild: false };
  /** 本局开局生效的连胜档位（0 = 没有连胜奖励） */
  streakBonus = 0;
  /** 强力抓剩余生效次数 */
  powerLeft = 0;
  /** 连击时间窗剩余秒数（归零则连击清零） */
  comboT = 0;
  /** 狂热模式剩余秒数 */
  feverT = 0;
  /** 槽满危机时刻剩余秒数（> 0 时钩子与倒计时冻结） */
  crisisT = 0;
  /** 达成目标后的庆祝收尾剩余秒数（> 0 时不再接受放钩） */
  clearT = 0;
  /** 本关槽内出现过的最多只数（星级用） */
  peakTray = 0;
  /** 过关三项星级条件是否达成：[时间, 稳槽, 连击] */
  winCrit: [boolean, boolean, boolean] = [false, false, false];
  /** 本局是否触发了连败保护（加时、少一款团子） */
  eased = false;
  /** 本局词条（第 9 关起每局随机一条；null = 没有） */
  mod: ModId | null = null;
  /** 调试 / 模拟用：指定之后每局的词条（undefined = 按规则随机，null = 不要词条） */
  forceMod: ModId | null | undefined = undefined;
  /** 金色时刻：本局双倍分的那一款 */
  goldenId: DollId | null = null;
  /** 本局已进行的秒数（驱动涨潮 / 暗流的周期；危机时刻与过关收尾不计） */
  modT = 0;
  /** 本关小卖部随机折扣报价 */
  shopOffers: ShopOffer[] = [];
  /** 本次商店是否已使用看广告领道具 */
  shopAdUsed = false;
  /** 当前小卖部是从哪里进来的（决定货架内容与离开后去哪） */
  shopFrom: ShopFrom = 'win';
  /** 本局是否暂停中（暂停时逻辑整体冻结：倒计时、钩子、连击窗、危机倒计时都不走） */
  paused = false;
  /** 屏幕震动量 / 滑落横幅 / 教学提示剩余时间 */
  shake = 0;
  slipBanner = 0;
  tutorT = 0;
  /** 池塘全局时间（驱动漂移） */
  pondT = 0;
  /** 顿帧剩余秒数：期间逻辑时间放慢到 8% */
  hitStop = 0;
  claw: ClawState = {
    state: 'SWING', swingT: 0, x: CONFIG.W / 2, y: CONFIG.clawHomeY,
    openAngle: 1, closeT: 0, grabbed: null, slipAtY: null, accuracy: 0, stunT: 0, tremble: false, powered: false,
  };

  /** 本局生效的关卡定义 */
  private active: LevelDef = LEVELS[0];
  /** 本局失败是否已计入连败（复活后再失败不重复计） */
  private failCounted = false;
  /** 有一局开了还没过关（中途重开、退出或失败后放弃都会让连胜清零；复活后过关不算中断） */
  private runOpen = false;
  /** 上一局的词条（避免连续两局相同） */
  private lastMod: ModId | null = null;
  /** 上一帧是否在涨潮 / 结伴换集合点倒计时 */
  private tideWas = false;
  private schoolT = 0;
  private rng: Rng;
  private storage: KVStorage;
  private emitFn: (e: GameEvent) => void;
  private todayFn: () => string;

  constructor(opts: GameOptions = {}) {
    this.rng = opts.random ?? Math.random;
    this.storage = opts.storage ?? new MemoryStorage();
    this.emitFn = opts.emit ?? (() => {});
    this.todayFn = opts.today ?? localToday;
    // 新版本背包迁移/首启初始化：老存档保留金币并重置为四件套初始道具
    if (this.storage.getItem('tt_init2') === null) {
      if (this.storage.getItem('tt_coins') === null) this.coins = ECONOMY.startCoins;
      this.props = { ...ECONOMY.startProps };
      this.storage.setItem('tt_init2', '1');
    }
  }

  /* ------------------------------ 工具 ------------------------------ */
  private rand(a: number, b: number): number { return a + this.rng() * (b - a); }
  private emit(e: GameEvent): void { this.emitFn(e); }
  private sfx(name: SfxName, arg?: number): void { this.emit({ type: 'sfx', name, arg }); }
  private buzz(ms: number): void { this.emit({ type: 'buzz', ms }); }
  private setScene(scene: SceneName): void {
    this.scene = scene;
    this.paused = false;   // 切换场景一律解除暂停（重开本关 / 返回选关都走这里）
    this.emit({ type: 'scene', scene });
  }

  /* ------------------------------ 进度 ------------------------------ */
  /** 已解锁关卡数（至少 1） */
  get unlock(): number { return parseInt(this.storage.getItem('tt_unlock') ?? '1', 10); }
  set unlock(v: number) { this.storage.setItem('tt_unlock', String(v)); }
  /** 各关最高星级 */
  get stars(): Record<number, number> {
    try { return JSON.parse(this.storage.getItem('tt_stars') ?? '{}'); } catch { return {}; }
  }
  set stars(v: Record<number, number>) { this.storage.setItem('tt_stars', JSON.stringify(v)); }
  /** 当前金币数 */
  get coins(): number {
    const n = parseInt(this.storage.getItem('tt_coins') ?? '0', 10);
    return Number.isFinite(n) ? n : 0;
  }
  set coins(v: number) { this.storage.setItem('tt_coins', String(Math.max(0, Math.floor(v)))); }
  /** 背包道具数量（v2 五件套；老存档没有的道具按 0 计） */
  get props(): Record<PropId, number> {
    try {
      const raw = JSON.parse(this.storage.getItem('tt_props2') ?? '{}') as Partial<Record<PropId, number>>;
      return {
        power: raw.power ?? 0,
        shuffle: raw.shuffle ?? 0,
        undo: raw.undo ?? 0,
        wand: raw.wand ?? 0,
        hammer: raw.hammer ?? 0,
      };
    } catch {
      return { power: 0, shuffle: 0, undo: 0, wand: 0, hammer: 0 };
    }
  }
  set props(v: Record<PropId, number>) { this.storage.setItem('tt_props2', JSON.stringify(v)); }
  /** 同一关的连败记录 */
  private get streak(): StreakRec {
    try {
      const raw = JSON.parse(this.storage.getItem('tt_streak') ?? 'null') as Partial<StreakRec> | null;
      return { lv: raw?.lv ?? -1, n: raw?.n ?? 0, gift: raw?.gift ?? false };
    } catch {
      return { lv: -1, n: 0, gift: false };
    }
  }
  private set streak(v: StreakRec) { this.storage.setItem('tt_streak', JSON.stringify(v)); }
  /** 当前连胜局数（开局连胜奖励用） */
  get winStreak(): number {
    const n = parseInt(this.storage.getItem('tt_winstreak') ?? '0', 10);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }
  private set winStreak(v: number) { this.storage.setItem('tt_winstreak', String(Math.max(0, Math.floor(v)))); }
  /** 某个连胜局数对应的开局奖励（档位封顶 winStreakMax） */
  static streakReward(streak: number): { tier: number; power: number; time: number; wild: number } {
    const tier = Math.min(Math.max(0, streak), CONFIG.winStreakMax);
    return { tier, power: tier, time: tier >= 2 ? CONFIG.winStreakTime : 0, wild: tier >= 3 ? 1 : 0 };
  }
  /** 开局连胜奖励的文字说明（如「强力抓 2 钩、+5 秒」；没有连胜时为空串） */
  static streakRewardText(streak: number): string {
    const { power, time, wild } = ClawGame.streakReward(streak);
    return [power > 0 ? `强力抓 ${power} 钩` : '', time > 0 ? `+${time} 秒` : '', wild > 0 ? `万能团子 +${wild}` : '']
      .filter(Boolean).join('、');
  }
  /** 放弃没打完的一局：连胜清零 */
  private abandonRun(): void {
    if (this.runOpen && this.winStreak > 0) this.winStreak = 0;
    this.runOpen = false;
  }
  /** 签到记录 */
  private get sign(): SignRec {
    try {
      const raw = JSON.parse(this.storage.getItem('tt_sign') ?? 'null') as Partial<SignRec> | null;
      return { n: raw?.n ?? 0, day: raw?.day ?? '' };
    } catch {
      return { n: 0, day: '' };
    }
  }
  private set sign(v: SignRec) { this.storage.setItem('tt_sign', JSON.stringify(v)); }
  /** 今天是否还没签到 */
  get canSign(): boolean { return this.sign.day !== this.todayFn(); }
  /** 本轮已签到天数（0~7）：签满一轮后，到下一个可签到的日子才归零重新开始 */
  get signDays(): number {
    const { n } = this.sign;
    return n >= SIGN_REWARDS.length && this.canSign ? 0 : Math.min(n, SIGN_REWARDS.length);
  }

  /** 本局生效的关卡定义（团子配比每局随机，连败保护可能再放宽） */
  get level(): LevelDef { return this.active; }
  /** 涨潮中：团子集体浮在浅水区（每个周期的最后 tideUpTime 秒） */
  get tideUp(): boolean {
    return this.mod === 'tide' && this.modT % CONFIG.tidePeriod >= CONFIG.tidePeriod - CONFIG.tideUpTime;
  }
  /** 暗流此刻的水平流速 px/s（正 = 向右；没有暗流时为 0） */
  get currentV(): number {
    return this.mod === 'current' ? Math.sin(this.modT * Math.PI * 2 / CONFIG.currentPeriod) * CONFIG.currentSpeed : 0;
  }
  /** 迷雾分界线的 y 坐标（没有迷雾时为 null） */
  get fogY(): number | null {
    const P = CONFIG.pond;
    return this.mod === 'fog' ? P.y0 + (P.y1 - P.y0) * CONFIG.fogDepth : null;
  }
  /** 这只团子是否藏在迷雾里（看不清是哪一款） */
  inFog(it: PondItem): boolean {
    const y = this.fogY;
    return y !== null && it.state === 'pond' && it.y > y;
  }
  /** 时间已到、正在等最后一钩结算 */
  get overtime(): boolean { return this.scene === 'play' && this.timeLeft <= 0 && this.clearT <= 0; }
  /** 商店下一关索引（已是最后一关时停在当前关） */
  get nextLevelIdx(): number { return this.levelIdx + 1 >= LEVELS.length ? this.levelIdx : this.levelIdx + 1; }
  /** 池塘中是否存在可洗牌团子或万能团子 */
  hasPondDolls(): boolean {
    return this.items.some(it => it.state === 'pond' && (it.type.kind === 'doll' || it.type.kind === 'wild'));
  }
  /** 池塘中是否存在石头或河豚障碍物 */
  hasObstacles(): boolean {
    return this.items.some(it => it.state === 'pond' && (it.type.kind === 'rock' || it.type.kind === 'puffer'));
  }
  /** 当前是否可以使用魔法棒凑出一组消除 */
  canWand(): boolean {
    return this.wandPlan() !== null;
  }
  /** 能腾出格子、在槽满危机时刻和满槽失败面板上救场的道具 */
  static isRescueProp(id: PropId): boolean { return id === 'wand' || id === 'undo'; }
  /** 当前能否「挪一挪」：槽里有团子且暂存区有空格 */
  canStash(): boolean {
    return this.tray.some(Boolean) && this.stash.some(s => s === null);
  }
  /** 满槽失败面板上可用来救场的道具（优先魔法棒；都用不了时为 null） */
  rescueProp(): PropId | null {
    if (this.scene !== 'fail' || this.failReason !== 'full') return null;
    const inv = this.props;
    if (inv.wand > 0 && this.canWand()) return 'wand';
    if (inv.undo > 0 && this.canStash()) return 'undo';
    return null;
  }
  /** 失败时离目标还差多少：gap = 还差几组 / 几分，near = 是否「差一点」（≤2 组，分数关 ≥80%，连击关差 1 连） */
  failGap(): { cur: number; n: number; gap: number; near: boolean; text: string } {
    const { goal } = this.level;
    const prog = this.goalProgress();
    const { n } = prog;
    // 连击关的进度用本局最高连击（失败时当前连击多半已断）
    const cur = goal.type === 'combo' ? Math.min(this.maxCombo, n) : prog.cur;
    const gap = n - cur;
    const near = goal.type === 'score' ? cur >= n * 0.8 : goal.type === 'combo' ? gap <= 1 : gap <= 2;
    const text = goal.type === 'score' ? `${cur} / ${n} 分 · 只差 ${gap} 分`
      : goal.type === 'combo' ? `最高连击 x${cur} / x${n} · 只差 ${gap} 连`
      : `进度 ${cur} / ${n} · 只差 ${gap} 组`;
    return { cur, n, gap, near, text };
  }
  /** 这个道具此刻用了会不会生效（不看背包数量）：界面置灰与防误触二次确认共用 */
  propReady(id: PropId): boolean {
    if (this.crisisT > 0 && !ClawGame.isRescueProp(id)) return false;
    if (id === 'power') return this.powerLeft <= 0;
    if (id === 'shuffle') return this.hasPondDolls();
    if (id === 'undo') return this.canStash();
    if (id === 'wand') return this.canWand();
    return this.hasObstacles();
  }

  /* ------------------------------ 场景 ------------------------------ */
  goMenu(): void { this.abandonRun(); this.setScene('menu'); }
  goLevels(): void { this.abandonRun(); this.setScene('levels'); }
  /** 第 idx 关进关前是否先弹局前准备卡（第 1 关是教学关，直接开） */
  needsPrep(idx: number): boolean { return idx > 0; }
  /** 打开第 idx 关的局前准备卡（从失败面板过来等于放弃上一局，连胜先清零，卡上显示的奖励才准） */
  openPrep(idx: number): void {
    this.abandonRun();
    this.prepIdx = idx;
    this.prepPicks = { time: false, wild: false };
    this.setScene('prep');
  }
  /** 准备卡上勾选 / 取消一项加成（金币不够时不让勾） */
  togglePrepBoost(id: BoostId): boolean {
    if (this.scene !== 'prep') return false;
    const on = !this.prepPicks[id];
    if (on && this.prepCost() + BOOSTS[id].price > this.coins) {
      this.emit({ type: 'toast', text: '金币不够啦' });
      return false;
    }
    this.prepPicks = { ...this.prepPicks, [id]: on };
    this.sfx(on ? 'coin' : 'tap');
    return true;
  }
  /** 准备卡上已勾选加成的总价 */
  prepCost(): number {
    return BOOST_IDS.filter(id => this.prepPicks[id]).reduce((sum, id) => sum + BOOSTS[id].price, 0);
  }
  /** 准备卡「开始」：扣金币并带着加成开局 */
  confirmPrep(): void {
    if (this.scene !== 'prep') return;
    const cost = this.prepCost();
    const ok = cost <= this.coins;
    if (ok) this.coins -= cost;
    this.startLevel(this.prepIdx, ok ? this.prepPicks : { time: false, wild: false });
  }
  /** 进入关后小卖部（货架是过关时生成的随机折扣报价） */
  goShop(): void {
    this.shopFrom = 'win';
    this.setScene('shop');
  }
  /** 从选关页进入常驻小卖部：四种道具原价上架、可重复购买 */
  openShop(): void {
    this.shopFrom = 'hub';
    this.shopOffers = PROP_IDS.map(id => ({ id, price: PROPS[id].price, sold: false }));
    this.shopAdUsed = false;
    this.setScene('shop');
  }
  /** 进入团子图鉴 */
  goCodex(): void { this.setScene('codex'); }
  /** 打开每日签到（盖在选关页上的卡片） */
  goSign(): void { this.setScene('sign'); }

  /** 生成本局生效的关卡：随机出团子配比；同一关连败后加时并去掉一款团子 */
  private buildLevel(idx: number): LevelDef {
    const base: LevelDef = { ...LEVELS[idx], dolls: rollDolls(LEVELS[idx].dolls, this.rng) };
    const { lv, n } = this.streak;
    this.eased = lv === idx && n >= CONFIG.streakEaseFrom;
    if (!this.eased) return base;
    type Dolls = Partial<Record<DollId, number>>;
    const groupsOf = (d: Dolls) => DOLL_IDS.reduce((sum, id) => sum + Math.floor((d[id] ?? 0) / 3), 0);
    const scoreOf = (d: Dolls) => DOLL_IDS.reduce((sum, id) => sum + Math.floor((d[id] ?? 0) / 3) * (ITEMS[id].score ?? 0), 0);
    const ids = DOLL_IDS.filter(id => (base.dolls[id] ?? 0) > 0);
    // 去掉数量最少的一款（数量相同取最重的），至少保留 3 款
    const drop = ids.length > 3
      ? [...ids].sort((a, b) => (base.dolls[a] ?? 0) - (base.dolls[b] ?? 0) || ITEMS[b].weight - ITEMS[a].weight)[0]
      : undefined;
    const trimmed = ids.filter(id => id !== drop).reduce<Dolls>((d, id) => ({ ...d, [id]: base.dolls[id] }), {});
    // 非分数关要保证去掉后仍比目标至少多 1 组，否则只加时
    const canDrop = !!drop && (base.goal.type === 'score' || groupsOf(trimmed) >= base.goal.n + 1);
    const dolls = canDrop ? trimmed : base.dolls;
    const goal: LevelGoal = base.goal.type === 'score'
      ? { type: 'score', n: Math.max(100, Math.floor(base.goal.n * scoreOf(dolls) / Math.max(1, scoreOf(base.dolls)) / 50) * 50) }
      : base.goal;
    const tip = canDrop
      ? `别灰心，这局多 ${CONFIG.streakTimeBonus} 秒、少一款团子`
      : `别灰心，这局多给 ${CONFIG.streakTimeBonus} 秒`;
    return { ...base, dolls, goal, tip, time: base.time + CONFIG.streakTimeBonus };
  }

  /** 订单关：按本局配比生成订单明细 */
  private withOrder(lv: LevelDef): LevelDef {
    if (lv.goal.type !== 'order') return lv;
    const order = makeOrder(lv.dolls, lv.goal.n, this.rng);
    return { ...lv, goal: { type: 'order', n: order.reduce((sum, l) => sum + l.n, 0), order } };
  }

  /** 抽本局词条：连败保护与喘息关只出温和的，且不与上一局相同 */
  private pickMod(idx: number, lv: LevelDef): ModId | null {
    if (this.forceMod !== undefined) return this.forceMod;
    if (idx + 1 < CONFIG.modFromLevel) return null;
    const gentleOnly = this.eased || lv.kind === 'breather';
    const pool = MOD_IDS.filter(id => id !== this.lastMod && (!gentleOnly || MODS[id].gentle));
    return pool[Math.floor(this.rng() * pool.length)];
  }

  /** 结伴：给每款团子换一个集合点，同款往同一处游 */
  private retargetSchools(): void {
    const P = CONFIG.pond;
    DOLL_IDS.forEach(id => {
      const mates = this.items.filter(it => it.typeId === id);
      if (mates.length === 0) return;
      const hx = this.rand(P.x0 + 56, P.x1 - 56);
      const hy = this.rand(P.y0 + 46, P.y1 - 46);
      mates.forEach(it => { it.homeX = hx; it.homeY = hy; it.homeR = CONFIG.schoolRadius; });
    });
  }

  /** 目标进度：cur 当前值，n 目标值（连击关的 cur 是当前连击，断了会归零） */
  goalProgress(): { cur: number; n: number } {
    const { goal } = this.level;
    const cur = goal.type === 'groups' ? this.groupsDone
      : goal.type === 'score' ? this.score
      : goal.type === 'combo' ? this.combo
      : (goal.order ?? []).reduce((sum, l) => sum + Math.min(l.n, this.kindDone[l.id] ?? 0), 0);
    return { cur: Math.min(cur, goal.n), n: goal.n };
  }

  /** 开始第 idx 关（0 起） */
  startLevel(idx: number, boosts: Partial<Record<BoostId, boolean>> = {}): void {
    // 上一局没打完就开新局（重开 / 失败后放弃）= 连胜中断
    this.abandonRun();
    this.levelIdx = idx;
    const base = this.withOrder(this.buildLevel(idx));
    // 开局连胜奖励 + 局前准备卡加成：加时、多放万能团子（万能团子不影响每款 3 的倍数）
    const bonus = ClawGame.streakReward(this.winStreak);
    this.streakBonus = bonus.tier;
    const lv: LevelDef = {
      ...base,
      time: base.time + bonus.time + (boosts.time ? CONFIG.boostTime : 0),
      wilds: base.wilds + bonus.wild + (boosts.wild ? 1 : 0),
    };
    this.active = lv;
    this.runOpen = true;
    this.comboT = 0; this.feverT = 0; this.crisisT = 0; this.clearT = 0;
    this.peakTray = 0; this.failCounted = false;
    this.score = 0; this.combo = 0; this.groupsDone = 0; this.kindDone = {}; this.maxCombo = 1;
    this.timeLeft = lv.time; this.lastTickSec = Math.ceil(lv.time);
    this.reviveUsed = false; this.failReason = '';
    this.items = []; this.tray = Array(CONFIG.traySlots).fill(null);
    this.stash = Array(CONFIG.stashSlots).fill(null);
    this.powerLeft = bonus.power;
    this.slipBanner = 0; this.tutorT = idx === 0 ? 3.5 : (lv.tip ? 3 : 1.6);
    this.hitStop = 0;
    Object.assign(this.claw, { state: 'SWING', grabbed: null, openAngle: 1, slipAtY: null, tremble: false, powered: false });

    // 生成物品：位置随机采样 + 碰撞排斥
    const P = CONFIG.pond;
    const spawnOne = (typeId: ItemId, bandKey: string) => {
      const [y0, y1] = SPAWN_BANDS[bandKey];
      const [r0, r1] = SIZE_RANGE[bandKey];
      const r = this.rand(r0, r1);
      const spot = Array.from({ length: 60 }).reduce<[number, number] | null>((found) => {
        if (found) return found;
        const x = this.rand(P.x0 + r + 4, P.x1 - r - 4);
        const y = this.rand(y0, y1);
        const overlap = this.items.some(it => dist2(x, y, it.ax, it.ay) < (r + it.r + 10) ** 2);
        return overlap ? null : [x, y];
      }, null) ?? [this.rand(P.x0 + r, P.x1 - r), this.rand(y0, y1)];
      this.items.push(new PondItem(typeId, spot[0], spot[1], r, this.rng));
    };
    (Object.keys(lv.dolls) as DollId[]).forEach(typeId => {
      Array.from({ length: lv.dolls[typeId] ?? 0 }).forEach(() => spawnOne(typeId, ITEMS[typeId].rarity as string));
    });
    const extras: [ItemId, number][] = [['rock', lv.rocks], ['puffer', lv.puffers], ['star', lv.stars], ['wild', lv.wilds]];
    extras.forEach(([id, n]) => Array.from({ length: n }).forEach(() => spawnOne(id, id)));

    // 局内词条
    this.mod = this.pickMod(idx, lv);
    if (this.mod) this.lastMod = this.mod;
    this.modT = 0; this.tideWas = false; this.schoolT = CONFIG.schoolRetarget;
    const kinds = DOLL_IDS.filter(id => (lv.dolls[id] ?? 0) > 0);
    this.goldenId = this.mod === 'golden' ? kinds[Math.floor(this.rng() * kinds.length)] : null;
    if (this.mod === 'school') this.retargetSchools();
    if (this.mod) this.tutorT = Math.max(this.tutorT, 3.2);   // 开局提示卡多留一会儿，够看完词条说明

    this.setScene('play');
    // 连败保护第二档：开局送 1 个魔法棒（每轮连败只送一次）
    const s = this.streak;
    if (s.lv === idx && s.n >= CONFIG.streakGiftFrom && !s.gift) {
      const inv = this.props;
      this.props = { ...inv, wand: inv.wand + 1 };
      this.streak = { ...s, gift: true };
      this.emit({ type: 'toast', text: '送你 1 个魔法棒，加油' });
    } else if (bonus.tier > 0) {
      this.emit({ type: 'toast', text: `${this.winStreak} 连胜奖励：${ClawGame.streakRewardText(this.winStreak)}` });
    }
  }

  /** 钩子是否正在干活（下落 / 闭合 / 拉升）或有团子正飞向槽位 */
  private hookBusy(): boolean {
    const s = this.claw.state;
    return s === 'DROP' || s === 'CLOSE' || s === 'RISE' || this.items.some(it => it.state === 'deliver');
  }

  /** 槽位吃紧时让池中同款与万能团子偏向浅水区、其余下沉（槽位变化后调用） */
  private refreshAssist(): void {
    const tide = this.tideUp;   // 涨潮时所有团子都浮上来（槽位吃紧时仍以同款上浮、其余下沉为准）
    const on = this.tray.filter(Boolean).length >= CONFIG.assistFrom;
    const wanted = this.tray
      .filter((it): it is PondItem => !!it && it.type.kind === 'doll')
      .map(it => it.typeId);
    this.items.forEach(it => {
      if (!it.isRoamer()) return;
      const lift = on ? ((it.type.kind === 'wild' || wanted.indexOf(it.typeId) >= 0) ? 1 : -1) : tide ? 1 : 0;
      if (lift === it.lift) return;
      it.lift = lift;
      if (lift > 0 && it.state === 'pond') {   // 需要的团子立刻改道上浮
        it.pauseT = 0;
        it.pickWaypoint(CONFIG.pond, 0);
      }
    });
  }

  /** 暂停本局（过关收尾期间胜负已定，不再暂停）。中途重开 / 退出不算失败，不计入连败保护 */
  pause(): boolean {
    if (this.scene !== 'play' || this.clearT > 0 || this.paused) return false;
    this.paused = true;
    return true;
  }
  /** 继续本局 */
  resume(): void { this.paused = false; }

  /** 玩家点击（游戏中 = 放钩；暂停、时间已到、危机时刻、过关收尾期间不响应） */
  tap(): void {
    if (this.paused) return;
    if (this.scene === 'play' && this.claw.state === 'SWING' && this.timeLeft > 0 && this.crisisT <= 0 && this.clearT <= 0) {
      this.claw.state = 'DROP';
      this.sfx('drop');
    }
  }

  /** 看广告复活：清空槽位 + 续 10 秒（每关限 1 次） */
  revive(): boolean {
    if (this.scene !== 'fail' || this.reviveUsed) return false;
    this.reviveUsed = true;
    const P = CONFIG.pond;
    this.tray.forEach((it, i) => {
      if (it) {
        this.emit({ type: 'burst', preset: 'revive', x: slotX(i), y: CONFIG.trayY, item: it });
        // 团子跳回池塘而不是消失：每款总数保持 3 的倍数，不会留下凑不齐的孤儿
        it.state = 'moving';
        it.dt = 0;
        it.fromX = slotX(i);
        it.fromY = CONFIG.trayY;
        it.x = it.fromX;
        it.y = it.fromY;
        it.tx = this.rand(P.x0 + it.r + 4, P.x1 - it.r - 4);
        it.ty = this.rand(P.y0 + it.r + 20, P.y1 - it.r - 20);
        if (this.items.indexOf(it) < 0) this.items.push(it);
      }
      this.tray[i] = null;
    });
    // 暂存区的团子也跳回池塘（复活等于重整，避免槽外还压着团子）
    this.stash.forEach((it, i) => {
      if (!it) return;
      Object.assign(it, {
        state: 'moving', dt: 0, fromX: stashX(i), fromY: CONFIG.stashY, x: stashX(i), y: CONFIG.stashY,
        tx: this.rand(P.x0 + it.r + 4, P.x1 - it.r - 4), ty: this.rand(P.y0 + it.r + 20, P.y1 - it.r - 20),
      });
      this.stash[i] = null;
    });
    this.timeLeft += 10;
    this.combo = 0; this.comboT = 0; this.feverT = 0; this.crisisT = 0;
    this.setScene('play');
    this.sfx('rescue');
    this.refreshAssist();
    return true;
  }

  /** 「挪一挪」：把槽里最前面的几只（最多填满暂存区空格）挪到暂存区，槽里剩下的往前靠 */
  private stashFront(): void {
    const free = this.stash.map((s, i) => (s === null ? i : -1)).filter(i => i >= 0);
    const moved = this.tray.filter((it): it is PondItem => !!it).slice(0, free.length);
    moved.forEach((it, k) => {
      const si = free[k];
      this.stash[si] = it;
      it.state = 'stash';
      it.slotIdx = si;
      it.x = stashX(si);
      it.y = CONFIG.stashY;
    });
    // 槽位重新排紧：剩下的团子按原顺序靠左
    const rest = this.tray.filter((it): it is PondItem => !!it && moved.indexOf(it) < 0);
    this.tray = Array.from({ length: CONFIG.traySlots }, (_, i) => rest[i] ?? null);
    this.tray.forEach((it, i) => { if (it) it.slotIdx = i; });
    this.sfx('stash');
    this.buzz(15);
  }

  /** 点暂存区第 i 格：把团子放回槽里第一个空格（槽满或没有团子时不动） */
  unstash(i: number): boolean {
    if (this.scene !== 'play' || this.paused || this.clearT > 0) return false;
    const it = this.stash[i];
    if (!it) return false;
    const flying = this.items.filter(x => x.state === 'deliver').map(x => x.slotIdx);
    const slot = this.tray.findIndex((s, k) => s === null && flying.indexOf(k) < 0);
    if (slot < 0) {
      this.emit({ type: 'toast', text: '槽里没有空位了' });
      return false;
    }
    this.stash[i] = null;
    this.tray[slot] = it;
    it.state = 'tray';
    it.slotIdx = slot;
    this.sfx('unstash');
    this.emit({ type: 'slotKick', idx: slot });
    const groups = this.resolveTray();
    const filled = this.tray.filter(Boolean).length;
    this.peakTray = Math.max(this.peakTray, filled);
    // 放回后槽满且消不掉：同样进入危机时刻
    if (groups === 0 && this.scene === 'play' && this.clearT <= 0 && this.crisisT <= 0 && filled >= CONFIG.traySlots) {
      this.crisisT = CONFIG.crisisTime;
      this.emit({ type: 'crisis', on: true });
      this.sfx('crisis');
      this.buzz(50);
    }
    this.refreshAssist();
    return true;
  }

  /** 规划魔法棒可凑齐的一组消除（优先补全槽内数量最多的款，否则取池中最多的款） */
  private wandPlan(): { id: DollId; trayIdxs: number[]; pondItems: PondItem[] } | null {
    const trayIdxsOf = (id: DollId) => this.tray.map((it, i) => (it && it.typeId === id ? i : -1)).filter(i => i >= 0);
    const pondSorted = (id: DollId) => this.items
      .filter(it => it.state === 'pond' && it.typeId === id)
      .sort((a, b) => a.y - b.y);
    const trayOrder = [...DOLL_IDS]
      .map(id => ({ id, idxs: trayIdxsOf(id), ord: DOLL_IDS.indexOf(id) }))
      .filter(x => x.idxs.length > 0)
      .sort((a, b) => b.idxs.length - a.idxs.length || a.ord - b.ord);
    const trayMatch = trayOrder
      .map(e => ({ id: e.id, trayIdxs: e.idxs.slice(0, 3), pond: pondSorted(e.id) }))
      .find(x => x.pond.length >= 3 - x.trayIdxs.length);
    if (trayMatch) {
      const need = 3 - trayMatch.trayIdxs.length;
      return { id: trayMatch.id, trayIdxs: trayMatch.trayIdxs, pondItems: trayMatch.pond.slice(0, need) };
    }
    const pondMatch = [...DOLL_IDS]
      .map(id => ({ id, pond: pondSorted(id), ord: DOLL_IDS.indexOf(id) }))
      .sort((a, b) => b.pond.length - a.pond.length || a.ord - b.ord)
      .find(x => x.pond.length >= 3);
    return pondMatch ? { id: pondMatch.id, trayIdxs: [], pondItems: pondMatch.pond.slice(0, 3) } : null;
  }

  /** 使用局内道具（play 场景可用；满槽失败时可用魔法棒直接消一组救场） */
  useProp(id: PropId): boolean {
    const canRescue = this.scene === 'fail' && this.failReason === 'full' && ClawGame.isRescueProp(id);
    if (this.scene !== 'play' && !canRescue) return false;
    if (this.clearT > 0 || this.paused) return false;
    if (this.crisisT > 0 && !ClawGame.isRescueProp(id)) {
      this.emit({ type: 'toast', text: '槽满啦，只有魔法棒和挪一挪能救场' });
      return false;
    }
    const inv = this.props;
    if ((inv[id] ?? 0) <= 0) {
      this.emit({ type: 'toast', text: '道具不够了' });
      return false;
    }
    let plan: { id: DollId; trayIdxs: number[]; pondItems: PondItem[] } | null = null;
    if (id === 'power') {
      if (this.powerLeft > 0) {
        this.emit({ type: 'toast', text: '强力抓生效中' });
        return false;
      }
    } else if (id === 'shuffle') {
      if (!this.hasPondDolls()) {
        this.emit({ type: 'toast', text: '池塘里没有团子' });
        return false;
      }
    } else if (id === 'undo') {
      if (!this.canStash()) {
        this.emit({ type: 'toast', text: this.tray.some(Boolean) ? '暂存区满啦，先点它放回' : '槽里还没有团子' });
        return false;
      }
    } else if (id === 'wand') {
      plan = this.wandPlan();
      if (!plan) {
        this.emit({ type: 'toast', text: '没有可以凑齐的团子' });
        return false;
      }
    } else if (id === 'hammer') {
      if (!this.hasObstacles()) {
        this.emit({ type: 'toast', text: '池塘里没有障碍物' });
        return false;
      }
    }

    if (this.scene === 'fail') {
      this.failReason = '';
      this.setScene('play');
    }

    if (id === 'power') {
      this.powerLeft = CONFIG.powerHooks;
      this.sfx('power');
    } else if (id === 'shuffle') {
      const pondItems = this.items.filter(it => it.state === 'pond');
      const trayDolls = this.tray
        .filter((it): it is PondItem => !!it && it.type.kind === 'doll')
        .map(it => it.typeId as DollId);
      let targetIds: DollId[] = DOLL_IDS.filter(d => trayDolls.indexOf(d) >= 0);
      if (targetIds.length === 0) {
        const counts = DOLL_IDS
          .map(d => ({ d, n: pondItems.filter(it => it.typeId === d).length, ord: DOLL_IDS.indexOf(d) }))
          .filter(x => x.n > 0)
          .sort((a, b) => b.n - a.n || a.ord - b.ord);
        targetIds = counts.slice(0, 2).map(x => x.d);
      }
      const isWanted = (it: PondItem) => it.type.kind === 'wild' || targetIds.indexOf(it.typeId as DollId) >= 0;
      const isObs = (it: PondItem) => it.type.kind === 'rock' || it.type.kind === 'puffer';
      const wanted = pondItems.filter(isWanted);
      const obstacles = pondItems.filter(isObs);
      const others = pondItems.filter(it => !isWanted(it) && !isObs(it));
      const P = CONFIG.pond;
      const placed: { x: number; y: number; r: number }[] = [];
      const placeBand = (group: PondItem[], [y0, y1]: [number, number]) => {
        group.forEach(it => {
          let fx = this.rand(P.x0 + it.r + 4, P.x1 - it.r - 4);
          let fy = this.rand(y0, y1);
          const spot = Array.from({ length: 40 }).reduce<[number, number] | null>((found) => {
            if (found) return found;
            const cx = this.rand(P.x0 + it.r + 4, P.x1 - it.r - 4);
            const cy = this.rand(y0, y1);
            fx = cx; fy = cy;
            return placed.some(q => dist2(cx, cy, q.x, q.y) < (it.r + q.r + 6) ** 2) ? null : [cx, cy];
          }, null);
          const [tx, ty] = spot ?? [fx, fy];
          placed.push({ x: tx, y: ty, r: it.r });
          it.state = 'moving';
          it.dt = 0;
          it.fromX = it.x;
          it.fromY = it.y;
          it.tx = tx;
          it.ty = ty;
        });
      };
      placeBand(wanted, [P.y0 + 22, P.y0 + 100]);
      placeBand(others, [P.y0 + 100, P.y1 - 62]);
      placeBand(obstacles, [P.y1 - 44, P.y1 - 22]);
      this.sfx('shuffle');
      this.shake = Math.max(this.shake, 3);
    } else if (id === 'undo') {
      this.stashFront();
    } else if (id === 'wand' && plan) {
      this.eliminate(plan.trayIdxs, ITEMS[plan.id].score ?? 0, plan.pondItems, 'wand');
      this.sfx('wand');
    } else if (id === 'hammer') {
      const obstacles = this.items.filter(it => it.state === 'pond' && (it.type.kind === 'rock' || it.type.kind === 'puffer'));
      obstacles.forEach(it => {
        this.emit({ type: 'burst', preset: 'hammer', x: it.x, y: it.y });
        this.emit({ type: 'ring', preset: 'hammer', x: it.x, y: it.y });
        this.emit({ type: 'text', style: 'boom', x: it.x, y: it.y - 20, text: '咚！' });
        it.state = 'gone';
      });
      this.items = this.items.filter(x => x.state !== 'gone');
      this.shake = Math.max(this.shake, 10);
      this.hitStop = Math.max(this.hitStop, 0.08);
      this.buzz(40);
      this.sfx('hammer');
    }

    inv[id] = inv[id] - 1;
    this.props = inv;
    this.emit({ type: 'prop', id });
    // 危机时刻里用魔法棒 / 挪一挪腾出了格子 → 解除危机，继续玩
    if (this.crisisT > 0 && this.tray.some(s => s === null)) {
      this.crisisT = 0;
      this.emit({ type: 'crisis', on: false });
      this.sfx('rescue');
    }
    this.refreshAssist();
    return true;
  }

  /** 在小卖部购买第 i 张报价道具 */
  buyOffer(i: number): boolean {
    if (this.scene !== 'shop') return false;
    const offer = this.shopOffers[i];
    if (!offer || offer.sold) return false;
    if (this.coins < offer.price) {
      this.emit({ type: 'toast', text: '金币不够啦' });
      return false;
    }
    this.coins -= offer.price;
    const inv = this.props;
    inv[offer.id] = (inv[offer.id] ?? 0) + 1;
    this.props = inv;
    // 关后特惠每条限购 1 个；常驻货架可以重复买，用提示代替「已购」章
    if (this.shopFrom === 'win') offer.sold = true;
    else this.emit({ type: 'toast', text: `买到 1 个${PROPS[offer.id].name}` });
    this.sfx('coin');
    return true;
  }

  /** 看广告免费领取 1 个道具（商店限 1 次，局内不限） */
  adReward(id?: PropId): PropId | null {
    if (this.scene === 'shop' && this.shopAdUsed) return null;
    const picked = id ?? PROP_IDS[Math.floor(this.rng() * PROP_IDS.length)];
    const inv = this.props;
    inv[picked] = (inv[picked] ?? 0) + 1;
    this.props = inv;
    if (this.scene === 'shop') this.shopAdUsed = true;
    if (this.crisisT > 0) this.crisisT = CONFIG.crisisTime;   // 危机时刻里领到道具：重新给足使用时间
    this.sfx('star');
    this.emit({ type: 'toast', text: `演示：看完广告获得 1 个${PROPS[picked].name}` });
    return picked;
  }

  /** 每日签到：每天一次，按本轮已签天数发放 SIGN_REWARDS 里对应的奖励 */
  claimSign(): SignReward | null {
    if (!this.canSign) return null;
    const idx = this.signDays;
    const reward = SIGN_REWARDS[idx];
    if (reward.coins) this.coins += reward.coins;
    if (reward.prop) {
      const inv = this.props;
      this.props = { ...inv, [reward.prop]: inv[reward.prop] + 1 };
    }
    this.sign = { n: idx + 1, day: this.todayFn() };
    this.sfx('coin');
    this.emit({ type: 'toast', text: `签到成功：${signRewardText(reward)}` });
    return reward;
  }

  private endWin(): void {
    const lv = this.level;
    // 星级三项各一颗：时间、稳槽、连击；过关保底 1 星
    this.winCrit = [
      this.timeLeft / lv.time >= CONFIG.starTimeRatio,
      this.peakTray <= CONFIG.starTrayPeak,
      this.maxCombo >= CONFIG.starCombo,
    ];
    this.winStars = Math.max(1, this.winCrit.filter(Boolean).length);
    this.streak = { lv: -1, n: 0, gift: false };
    this.winStreak = this.winStreak + 1;
    this.runOpen = false;
    this.winScore = this.score + Math.floor(this.timeLeft) * 10;   // 剩余时间奖励
    this.score = this.winScore;
    this.unlock = Math.max(this.unlock, Math.min(this.levelIdx + 2, LEVELS.length));
    const stars = this.stars;
    stars[this.levelIdx] = Math.max(stars[this.levelIdx] ?? 0, this.winStars);
    this.stars = stars;
    this.winCoins = 20 + this.winStars * 15 + Math.floor(this.winScore / 100);
    this.coins += this.winCoins;
    const pool = [...PROP_IDS];
    const picks = Array.from({ length: 3 }, () => pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
    this.shopOffers = picks.map(id => ({
      id,
      price: Math.round(PROPS[id].price * ECONOMY.shopDiscounts[Math.floor(this.rng() * 4)]),
      sold: false,
    }));
    this.shopAdUsed = false;
    this.setScene('win');
    this.sfx('win');
    this.emit({ type: 'burst', preset: 'winConfetti', x: CONFIG.W / 2, y: 200 });
    this.emit({ type: 'burst', preset: 'winHearts', x: CONFIG.W / 2, y: 200 });
  }

  private endFail(reason: FailReason): void {
    if (this.scene !== 'play') return;   // 防止与过关判定同帧冲突
    this.failReason = reason;
    this.crisisT = 0;
    if (!this.failCounted) {   // 每局只记一次连败
      this.failCounted = true;
      const s = this.streak;
      this.streak = s.lv === this.levelIdx ? { ...s, n: s.n + 1 } : { lv: this.levelIdx, n: 1, gift: false };
    }
    this.setScene('fail');
    this.sfx('fail');
  }

  /* ------------------------------ 槽位 ------------------------------ */
  /** 入槽后消除结算，返回消除组数 */
  resolveTray(): number {
    const indicesOf = (id: ItemId) => this.tray.map((it, i) => (it && it.typeId === id ? i : -1)).filter(i => i >= 0);
    let groups = 0;
    let again = true;
    while (again) {
      again = false;
      // 1) 同款自然凑三
      const triple = DOLL_IDS.find(id => indicesOf(id).length >= 3);
      if (triple) {
        this.eliminate(indicesOf(triple).slice(0, 3), ITEMS[triple].score ?? 0);
        groups++; again = true; continue;
      }
      // 2) 万能团子补对：任意同款一对 + 万能 = 消除
      const wildIdx = this.tray.findIndex(it => it?.typeId === 'wild');
      const pair = wildIdx >= 0 ? DOLL_IDS.find(id => indicesOf(id).length === 2) : undefined;
      if (pair) {
        // 万能补对只消 2 只同款，会让该款总数不再是 3 的倍数：顺带吸走池里一只，避免留下永远凑不齐的孤儿
        const others = this.items.filter(it => it.typeId === pair && it.state !== 'gone' && it.state !== 'tray');
        const orphan = others.length % 3 === 1 ? others.find(it => it.state === 'pond') : undefined;
        this.eliminate([...indicesOf(pair), wildIdx], ITEMS[pair].score ?? 0, orphan ? [orphan] : []);
        groups++; again = true;
      }
    }
    return groups;
  }

  /** 进入狂热模式 */
  private startFever(): void {
    this.feverT = CONFIG.feverTime;
    this.emit({ type: 'fever', on: true });
    this.sfx('feverOn');
    this.buzz(40);
  }

  /** 消除一组：计分（连击倍率 × 狂热倍率）、清槽，并通知表现层做吸拢动画 */
  eliminate(idxs: number[], baseScore: number, extra: PondItem[] = [], source: 'match' | 'wand' = 'match'): void {
    // 连击：上一次消除后 comboWindow 秒内再消除则 +1，否则从 1 重新计
    this.combo = this.comboT > 0 ? this.combo + 1 : 1;
    this.comboT = CONFIG.comboWindow;
    const fever = this.feverT > 0;
    const mult = this.combo;
    const kind = [...idxs.map(i => this.tray[i]), ...extra].find(it => it?.type.kind === 'doll')?.typeId as DollId | undefined;
    const golden = !!kind && kind === this.goldenId;
    const gained = baseScore * Math.min(mult, CONFIG.comboMultMax)
      * (fever ? CONFIG.feverScoreMult : 1) * (golden ? CONFIG.goldenScoreMult : 1);
    this.score += gained;
    if (kind) this.kindDone[kind] = (this.kindDone[kind] ?? 0) + 1;
    this.groupsDone++;
    this.maxCombo = Math.max(this.maxCombo, mult);
    const trayPts: MergePoint[] = idxs
      .filter(i => this.tray[i])
      .map(i => ({ x: slotX(i), y: CONFIG.trayY + 3, item: this.tray[i] as PondItem }));
    const extraPts: MergePoint[] = extra.map(it => ({ x: it.x, y: it.y, item: it }));
    const pts = [...trayPts, ...extraPts];
    const cx = pts.reduce((sum, p) => sum + p.x, 0) / Math.max(1, pts.length);
    pts.forEach(p => { p.item.state = 'gone'; });
    idxs.forEach(i => { this.tray[i] = null; });
    this.items = this.items.filter(x => x.state !== 'gone');
    this.emit({ type: 'merge', pts, cx, cy: CONFIG.trayY - 4, mult, gained, source, fever, golden });
    if (golden) {   // 金色时刻：金光团子额外加时
      this.timeLeft += CONFIG.goldenTime;
      this.emit({ type: 'text', style: 'time', x: cx, y: CONFIG.trayY - 66, text: `+${CONFIG.goldenTime} 秒` });
    }
    // 连击数并进得分飘字同一行（单独一行会压住道具栏）
    const comboTag = mult > 1 ? ` ${fever ? '狂热' : '连击'}x${mult}` : '';
    this.emit({ type: 'text', style: mult > 1 || fever ? 'scoreBig' : 'score', x: cx, y: CONFIG.trayY - 42, text: `+${gained}${comboTag}` });
    if (fever) this.feverT = Math.min(CONFIG.feverTime, this.feverT + CONFIG.feverExtend);
    else if (mult >= CONFIG.feverCombo) this.startFever();
    this.checkGoal();
  }

  /** 检查关卡目标是否达成：达成后先进入庆祝收尾，结束时再结算 */
  checkGoal(): void {
    const { cur, n } = this.goalProgress();
    if (cur >= n && this.scene === 'play' && this.clearT <= 0) {
      this.clearT = CONFIG.clearTime;
      this.crisisT = 0;
      this.emit({ type: 'clear' });
      this.sfx('clear');
    }
  }

  /* ------------------------------ 钩子 ------------------------------ */
  /** 下落中的碰撞检测：钩尖碰到第一个物品即命中 */
  private hookCollide(): PondItem | null {
    const { x, y } = this.claw;
    const tipY = y + CONFIG.hookLen;
    const reach = this.powerLeft > 0 ? CONFIG.powerReach : 0;
    // 磁吸关闭时也不做同款优先，只按离钩尖远近取
    const magnet = CONFIG.magnetReach > 0 ? this.magnetTypes() : new Set<ItemId>();
    /** 是否享受同款磁吸（槽里已成对的款，以及有对子时的万能团子） */
    const isMagnet = (it: PondItem) => magnet.has(it.typeId) || (magnet.size > 0 && it.type.kind === 'wild');
    // 同一帧可能同时碰到好几只：同款优先，其次取离钩尖最近的，避免按数组顺序误抓旁边的团子或石头
    return this.items
      .filter(it => it.state === 'pond')
      .map(it => ({ it, d2: dist2(x, tipY, it.x, it.y), magnet: isMagnet(it) }))
      .filter(({ it, d2, magnet: m }) => d2 < (it.r + 7 + reach + (m ? CONFIG.magnetReach : 0)) ** 2)
      .sort((a, b) => Number(b.magnet) - Number(a.magnet) || a.d2 - b.d2)[0]?.it ?? null;
  }

  /** 槽里已有 2 只的款（再抓 1 只就能消除），这些款在池中享受磁吸判定 */
  private magnetTypes(): Set<ItemId> {
    const counts = this.tray
      .filter((it): it is PondItem => !!it && it.type.kind === 'doll')
      .reduce((m, it) => m.set(it.typeId, (m.get(it.typeId) ?? 0) + 1), new Map<ItemId, number>());
    return new Set([...counts].filter(([, n]) => n === 2).map(([id]) => id));
  }

  /** 命中物品后的分流处理 */
  private onHookHit(it: PondItem): void {
    const claw = this.claw;
    if (it.type.kind === 'puffer') {
      this.explodeAt(it);
      claw.state = 'STUN'; claw.stunT = CONFIG.stunTime;
      claw.openAngle = 1;
      return;
    }
    claw.state = 'CLOSE'; claw.closeT = 0;
    claw.grabbed = it; it.state = 'hooked';
    claw.accuracy = Math.max(0, 1 - Math.abs(it.x - claw.x) / (it.r + 20));
    this.sfx('clamp');
    // 手感：顿帧 + 闪白 + 挤压回弹（表现层处理 hookHit）+ 短震
    this.emit({ type: 'hookHit', item: it });
    this.hitStop = Math.max(this.hitStop, 0.06);
    this.buzz(15);
  }

  /** 炸弹团子爆炸：冲击波推开周围物品锚点 */
  private explodeAt(puffer: PondItem): void {
    puffer.state = 'gone';
    this.items = this.items.filter(x => x !== puffer);
    this.emit({ type: 'burst', preset: 'puffer', x: puffer.x, y: puffer.y, item: puffer });
    this.emit({ type: 'ring', preset: 'puffer', x: puffer.x, y: puffer.y });
    this.emit({ type: 'text', style: 'boom', x: puffer.x, y: puffer.y - 24, text: '砰！' });
    this.hitStop = Math.max(this.hitStop, 0.1);
    this.buzz(60);
    const P = CONFIG.pond;
    this.items.forEach(it => {
      if (it.state !== 'pond') return;
      const d2 = dist2(puffer.x, puffer.y, it.ax, it.ay);
      if (d2 < 130 ** 2) {
        const d = Math.sqrt(d2) || 1;
        const push = (130 - d) * 0.5;
        const nx = (it.ax - puffer.x) / d;
        const ny = (it.ay - puffer.y) / d;
        it.ax += nx * push;
        it.ay += ny * push * 0.6;
        it.ax = Math.max(P.x0 + it.r, Math.min(P.x1 - it.r, it.ax));
        it.ay = Math.max(P.y0 + it.r, Math.min(P.y1 - it.r, it.ay));
        it.x = it.ax;
        it.y = it.ay;
        if (it.isRoamer()) {
          it.mvx = nx * push * 1.4;
          it.mvy = ny * push * 1.0;
          it.pauseT = 0;
          it.pickWaypoint(P);
        }
      }
    });
    this.shake = 14;
    this.sfx('explode', Math.round(puffer.x));
  }

  /** 物品被拉到顶后的分流：进槽 / 丢弃石头 / 加时间 */
  private deliverItem(it: PondItem): void {
    const { kind } = it.type;
    const claw = this.claw;
    if (kind === 'rock') {
      this.score += 10;
      this.emit({ type: 'text', style: 'rock', x: claw.x, y: claw.y + 40, text: '+10 只是块石头' });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('rock');
      if (this.feverT <= 0) { this.combo = 0; this.comboT = 0; }   // 抓石头中断连击（狂热中不打断）
      return;
    }
    if (kind === 'star') {
      this.timeLeft += 5;
      this.emit({ type: 'text', style: 'time', x: claw.x, y: claw.y + 40, text: '+5 秒' });
      this.emit({ type: 'burst', preset: 'clock', x: claw.x, y: claw.y + 30 });
      this.emit({ type: 'ring', preset: 'clock', x: claw.x, y: claw.y + 30 });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('star');
      return;
    }
    // 选空格时排除已有团子正在飞去的格子（狂热加速后两钩间隔可能短于飞行时间）
    const flying = this.items.filter(x => x.state === 'deliver').map(x => x.slotIdx);
    const slotIdx = this.tray.findIndex((s, i) => s === null && flying.indexOf(i) < 0);
    if (slotIdx < 0) {   // 没有可用格子：掉回池塘（不销毁，保持每款数量是 3 的倍数）
      it.state = 'falling';
      it.vx = this.rand(-90, 90);
      it.vy = -50;
      return;
    }
    it.state = 'deliver';
    it.dt = 0; it.fromX = it.x; it.fromY = it.y; it.slotIdx = slotIdx;
    this.sfx('deposit');
  }

  /** 投递动画结束 → 入槽结算 */
  trayArrive(it: PondItem): void {
    this.tray[it.slotIdx] = it;
    it.state = 'tray';
    this.emit({ type: 'slotKick', idx: it.slotIdx });
    this.buzz(8);
    const groups = this.resolveTray();
    const filled = this.tray.filter(Boolean).length;
    this.peakTray = Math.max(this.peakTray, filled);
    if (groups === 0 && this.scene === 'play' && it.typeId !== 'wild') {
      const pairCount = this.tray.filter(s => s && s.typeId === it.typeId).length;
      if (pairCount === 2) this.sfx('pairHint', it.slotIdx);
    }
    // 槽满且消不掉：不直接判负，先进入危机时刻，留出用魔法棒自救的时间
    if (this.scene === 'play' && this.clearT <= 0 && filled >= CONFIG.traySlots) {
      this.crisisT = CONFIG.crisisTime;
      this.emit({ type: 'crisis', on: true });
      this.sfx('crisis');
      this.buzz(50);
    }
    if (this.scene === 'play' && this.tray.filter(Boolean).length >= 5 && this.storage.getItem('tt_hint_props') === null) {
      this.emit({ type: 'toast', text: '槽快满了，试试魔法棒' });
      this.storage.setItem('tt_hint_props', '1');
    }
    this.refreshAssist();
  }

  /* ------------------------------ 主循环 ------------------------------ */
  /** 按真实帧间隔推进：处理顿帧缩放后调用 update */
  step(rawDt: number): void {
    const raw = Math.min(rawDt, 0.05);
    const dt = this.hitStop > 0 ? raw * 0.08 : raw;
    this.hitStop = Math.max(0, this.hitStop - raw);
    this.update(dt);
  }

  /** 逻辑更新（dt 已含顿帧缩放） */
  update(dt: number): void {
    this.pondT += dt;
    this.shake = Math.max(0, this.shake - dt * 30);
    this.slipBanner = Math.max(0, this.slipBanner - dt);
    if (this.scene !== 'play' || this.paused) return;

    this.tutorT = Math.max(0, this.tutorT - dt);
    // 过关庆祝收尾：不再计时，钩子把手上的活干完，结束后进结算
    if (this.clearT > 0) {
      this.clearT -= dt;
      this.updateClaw(dt);
      this.updateItems(dt);
      if (this.clearT <= 0) { this.clearT = 0; this.endWin(); }
      return;
    }
    // 槽满危机时刻：钩子与倒计时冻结，只等玩家用魔法棒自救
    if (this.crisisT > 0) {
      this.crisisT -= dt;
      this.updateItems(dt);
      if (this.crisisT <= 0) {
        this.crisisT = 0;
        this.emit({ type: 'crisis', on: false });
        this.endFail('full');
      }
      return;
    }
    // 词条周期：涨潮起落时刷新团子的浮沉偏好；结伴定时换集合点
    this.modT += dt;
    if (this.tideUp !== this.tideWas) {
      this.tideWas = this.tideUp;
      this.refreshAssist();
      this.emit({ type: 'tide', on: this.tideWas });
    }
    if (this.mod === 'school') {
      this.schoolT -= dt;
      if (this.schoolT <= 0) { this.schoolT = CONFIG.schoolRetarget; this.retargetSchools(); }
    }
    if (this.feverT > 0) {
      this.feverT -= dt;
      if (this.feverT <= 0) {   // 狂热结束：连击清零，重新攒
        this.feverT = 0; this.combo = 0; this.comboT = 0;
        this.emit({ type: 'fever', on: false });
        this.sfx('feverOff');
      }
    } else if (this.comboT > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) { this.comboT = 0; this.combo = 0; }
    }
    if (this.timeLeft > 0) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const sec = Math.ceil(this.timeLeft);
      if (sec !== this.lastTickSec) {
        this.lastTickSec = sec;
        if (sec <= 10 && sec > 0) this.sfx('tick', sec);
      }
      if (this.timeLeft <= 0 && this.hookBusy()) this.emit({ type: 'toast', text: '最后一钩！' });
    }
    // 时间到：进行中的这一钩（下落 / 闭合 / 拉升 / 飞向槽位）结算完再判负
    if (this.timeLeft <= 0 && !this.hookBusy()) { this.endFail('time'); return; }

    this.updateClaw(dt);
    this.updateItems(dt);
  }

  private updateClaw(dt: number): void {
    const claw = this.claw;
    const feverSpeed = this.feverT > 0 ? CONFIG.feverSpeed : 1;
    switch (claw.state) {
      case 'SWING': {
        claw.swingT += dt * this.level.swing;
        claw.x = CONFIG.W / 2 + Math.sin(claw.swingT) * CONFIG.clawSwingAmplitude;
        claw.y = CONFIG.clawHomeY;
        claw.openAngle = Math.min(1, claw.openAngle + dt * 3);
        break;
      }
      case 'DROP': {
        claw.y += CONFIG.clawDropSpeed * feverSpeed * dt;
        const hit = this.hookCollide();
        if (hit) this.onHookHit(hit);
        else if (claw.y + CONFIG.hookLen >= CONFIG.pond.y1 + 10) {
          claw.state = 'RISE';   // 空钩到底，直接返回
          this.sfx('miss');
        }
        break;
      }
      case 'CLOSE': {
        claw.closeT += dt;
        claw.openAngle = Math.max(0, 1 - claw.closeT / CONFIG.closeAnimTime);
        if (claw.closeT >= CONFIG.closeAnimTime) {
          // 滑落判定：强力钩生效时跳过滑落；否则只有滑落高度落在上升路径内才生效
          const it = claw.grabbed;
          claw.slipAtY = null;
          if (it && this.powerLeft > 0) {
            claw.powered = true;
            this.powerLeft--;
          } else if (CONFIG.slipBase > 0 && it && it.type.slippery) {
            const slipChance = CONFIG.slipBase * it.type.slippery * (1 - claw.accuracy) + 0.05 * it.type.weight;
            const at = this.rng() < slipChance ? claw.y - this.rand(60, 200) : null;
            claw.slipAtY = at !== null && at > CONFIG.clawHomeY ? at : null;
          }
          claw.state = 'RISE';
          this.sfx('grab');
          this.shake = Math.max(this.shake, 4);
        }
        break;
      }
      case 'RISE': {
        const w = claw.powered ? 1 : (claw.grabbed ? claw.grabbed.type.weight : 1);
        // 即将滑落：减速到 30% 并颤抖
        claw.tremble = claw.slipAtY !== null && claw.y - claw.slipAtY < 50;
        const speedMult = (claw.powered ? CONFIG.powerRiseMult : 1) * (claw.tremble ? 0.3 : 1) * feverSpeed;
        claw.y -= (CONFIG.clawRiseBase / w) * dt * speedMult;
        if (claw.grabbed) {
          claw.grabbed.x = claw.x;
          claw.grabbed.y = claw.y + CONFIG.hookLen + claw.grabbed.r * 0.4;
          if (claw.slipAtY !== null && claw.y <= claw.slipAtY) {
            const d = claw.grabbed;
            d.state = 'falling'; d.vx = this.rand(-90, 90); d.vy = -50;
            claw.grabbed = null; claw.slipAtY = null;
            claw.openAngle = 0.5; claw.tremble = false;
            this.sfx('slip');
            this.buzz(40);
            this.slipBanner = 1.6;   // 激励视频点位：看广告稳住钩子
          }
        }
        if (claw.y <= CONFIG.clawHomeY) {
          claw.y = CONFIG.clawHomeY;
          claw.slipAtY = null; claw.tremble = false; claw.powered = false;   // 每钩结束清理强化与滑落状态
          if (claw.grabbed) {
            const it = claw.grabbed;
            claw.grabbed = null;
            this.deliverItem(it);
          }
          claw.state = 'SWING';
          claw.swingT = Math.asin(Math.max(-1, Math.min(1, (claw.x - CONFIG.W / 2) / CONFIG.clawSwingAmplitude)));
        }
        break;
      }
      case 'STUN': {
        claw.stunT -= dt;
        claw.y = Math.max(CONFIG.clawHomeY, claw.y - CONFIG.clawRiseBase * 1.8 * dt);
        if (claw.stunT <= 0) claw.state = 'SWING';
        break;
      }
    }
  }

  private updateItems(dt: number): void {
    const P = CONFIG.pond;
    const flow = this.currentV * dt;   // 暗流：池里所有物品的锚点一起横移
    // 遍历快照：入槽结算可能替换 this.items
    [...this.items].forEach(it => {
      if (it.state === 'pond') {
        if (flow !== 0) it.ax = Math.max(P.x0 + it.r + 4, Math.min(P.x1 - it.r - 4, it.ax + flow));
        it.roam(dt, this.pondT, P);
      }
      else if (it.state === 'deliver') {
        it.dt += dt / CONFIG.deliverTime;
        if (it.dt >= 1) this.trayArrive(it);
        else {
          const tx = slotX(it.slotIdx), ty = CONFIG.trayY;
          const t = it.dt, e = t * (2 - t);
          it.x = it.fromX + (tx - it.fromX) * e;
          it.y = it.fromY + (ty - it.fromY) * e - Math.sin(t * Math.PI) * 60;   // 弧线
        }
      } else if (it.state === 'moving') {
        it.dt += dt / CONFIG.moveTime;
        if (it.dt >= 1) {
          it.state = 'pond';
          it.ax = it.tx; it.ay = it.ty;
          it.x = it.tx; it.y = it.ty;
          if (it.isRoamer()) it.resetRoam(P, 0.9, 1.5);
          this.emit({ type: 'ripple', x: it.tx, y: it.ty });
        } else {
          const t = it.dt, e = t * (2 - t);
          it.x = it.fromX + (it.tx - it.fromX) * e;
          it.y = it.fromY + (it.ty - it.fromY) * e - Math.sin(t * Math.PI) * 24;   // 洗牌移动弧线
        }
      } else if (it.state === 'falling') {
        it.vy += 900 * dt;
        it.x += it.vx * dt; it.y += it.vy * dt;
        if (it.y >= P.y1 - it.r) {
          it.ay = P.y1 - it.r - this.rand(0, 30);
          it.ax = Math.max(P.x0 + it.r, Math.min(P.x1 - it.r, it.x));
          it.x = it.ax; it.y = it.ay;
          it.state = 'pond';
          if (it.isRoamer()) it.resetRoam(P, 0.3, 0.7);
          this.emit({ type: 'burst', preset: 'land', x: it.x, y: it.y });
          this.emit({ type: 'ripple', x: it.x, y: it.y });
        }
      }
      it.blink += dt;
    });
  }
}
