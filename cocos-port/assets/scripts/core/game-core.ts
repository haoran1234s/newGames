/**
 * 团子抓抓乐 · 玩法核心（与渲染无关）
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
import type { TrackData, TrackEvent } from './analytics';

export interface PondRect { x0: number; x1: number; y0: number; y1: number }

/** 手感调参（数值与原型完全一致） */
export const CONFIG = {
  W: 375, H: 667,
  railY: 110,                // 钩子滑轨高度
  clawHomeY: 142,            // 钩子待机高度
  clawSwingAmplitude: 140,   // 摆动幅度 px
  swingPace: 0.68,           // 单钩减缓横摆，双钩本身行程短，沿用章节速度
  introSwingPace: 0.56,      // 首章先让玩家熟悉落点和移动提前量
  clawDropSpeed: 540,        // 下落速度 px/s
  clawRiseBase: 400,         // 上升基准速度（实际速度 = 该值 / 物品重量）
  closeAnimTime: 0.18,       // 闭合动画秒数
  // —— 钩子运动曲线（起步加速 / 入水阻力 / 到顶缓停；速度都朝目标值指数逼近） ——
  // 调到每钩往返总时长与旧版匀速基本持平（浅水略慢 2~3%，深水略快 3~5%），平衡不变
  motionPeak: 1.15,          // 巡航速度相对 clawDropSpeed / clawRiseBase 的倍率（补回起步与缓停损失的时间）
  dropStart: 0.6,            // 放钩瞬间的初速度占下落速度的比例
  dropAccel: 22,             // 下落加速快慢（逼近速率 1/s，越大越快到满速）
  dropWaterDrag: 0.82,       // 钩尖入水那一刻速度乘以该值，随后重新加速
  riseEmptyStart: 0.6,       // 空钩返回时的初速度占上升速度的比例（抓到物品时从 0 起步，像被拽住）
  riseAccel: 22,             // 上升加速快慢（实际 = 该值 / √重量，越重起步越慢）
  riseBrakeDist: 24,         // 离待机高度多少 px 内开始减速
  riseBrakeMin: 0.5,         // 到顶减速的最低速度比例
  hookLen: 26,               // 钩尖到爪头的距离（碰撞点偏移）
  pond: { x0: 22, x1: 353, y0: 242, y1: 512 } as PondRect,
  trayY: 566,                // 槽位中心高度（池塘下方，道具栏在它下面贴屏幕底部）
  traySlots: 7,              // 槽位数
  slotW: 46,                 // 单槽宽度
  slipBase: 0,               // 滑落概率基数（0 = 暂关闭滑落机制，后续需要再恢复）
  deliverTime: 0.36,         // 物品飞入槽位动画秒数
  moveTime: 0.45,            // 洗牌移动动画秒数
  powerRiseMult: 2.5,        // 强力抓拉升速度倍率
  powerHooks: 3,             // 每次强力抓生效次数
  powerReach: 14,            // 强力抓额外判定半径 px
  shuffleHold: 5,            // 洗牌落位后保持有利布局，下一次洗牌重新计算
  shuffleHooks: 2,           // 提前放出两钩后恢复正常游动
  hammerGuard: 5,            // 清障后暂缓生成新障碍
  magnetReach: 0,            // 同款磁吸：槽里已成对时，池中同款与万能团子的额外判定半径 px（0 = 关闭；开 9 时普通关胜率约 +10 个百分点，已关）
  aimGrace: 0.18,            // 仅在没有直接瞄准目标时，回看最近一小段摆动（秒）
  aimLead: 0.12,             // 提前淡显即将对准的目标（秒），不改变落钩位置
  preciseRatio: 0.32,        // 手动命中团子中心左右各约三分之一半径
  preciseScore: 30,          // 连续三次精准的额外分数，不叠加狂热或消除倍率
  quickRiseMult: 1.6,        // 连续五次精准后，下一钩回收提速
  challengeCoins: 5,         // 普通关达成可选挑战并通关，随过关奖励一次结清
  aimSlide: 900,             // 反应补偿：下落途中钩子横移到吸附落点的速度 px/s（入水前就位）
  stunTime: 1.0,             // 河豚爆炸眩晕秒数
  roamSpeedMin: 26,          // 团子最小巡航速度 px/s
  roamSpeedMax: 44,          // 团子最大巡航速度 px/s
  roamArriveDist: 12,        // 到达航点判定半径 px
  roamTurnRate: 2.8,         // 转向平滑插值速率
  separateGap: 0.76,         // 漫游团子靠近时逐渐分开，保留少量重叠
  separateRate: 3,           // 团子软分离：每秒最多推开 (允许距离 × 该值) px，越小越柔
  wallBumpMinSpd: 14,        // 碰壁 Q 弹：撞墙速度低于该值 px/s 不触发表现（贴墙蹭动不抖）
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
  // 星级：过关保底 1 星，更高星级看结算时的剩余时间占比（限钩关看剩余钩数占比）
  starTimeRatio2: 0.10,
  starTimeRatio3: 0.50,
  starEarlyLevels: 3,
  starTimeRatio3Early: 0.40,
  starTimeRatio3Boss: 0.25,
  starTimeRatio3Twin: 0.80,
  starTimeRatio3TwinBoss: 0.60,
  starHookRatio2: 0.10,
  starHookRatio3: 0.25,
  starHookRatio3Boss: 0.18,
  streakEaseFrom: 2,         // 同一关连败达到该次数后放宽难度
  streakGiftFrom: 3,         // 同一关连败达到该次数后开局送 1 个对症道具
  streakTimeBonus: 8,        // 连败保护加时秒数
  streakHookBonus: 4,        // 连败保护限钩关加钩数
  stashSlots: 3,             // 「挪一挪」暂存区格数
  stashY: 488,               // 暂存区格子中心 y（池塘底部，槽位上方）
  winStreakMax: 3,           // 开局连胜奖励最多按几连胜算
  winStreakTime: 5,          // 连胜 2 起开局加的秒数
  winStreakHooks: 2,         // 连胜 2 起限钩关开局加的钩数
  boostTime: 10,             // 局前准备卡「加时」秒数
  boostHooks: 3,             // 局前准备卡「加时」在限钩关加的钩数
  boostAimHooks: 5,          // 局前准备卡「精准虚线」生效钩数
  starHooks: 2,              // 限钩关抓到时钟星（金钩牌）加的钩数
  reviveHooks: 5,            // 限钩关钩数耗尽复活续的钩数
  reviveTime: 15,
  reviveFullTime: 10,
  reviveReady: 3,            // 复活后观察时间，首次出钩提前结束
  propAdsPerRun: 3,          // 仅计局内广告直接使用的道具，复活、背包和商店另计
  hookBonusScore: 40,        // 限钩关过关剩余每钩奖励分
  // —— 局内词条（每局随机一条） ——
  modFromLevel: 9,           // 第几关起出现词条
  teachTime: 8,              // 道具引导：道具栏按钮闪圈持续秒数
  tidePeriod: 12,            // 涨潮：一个涨落周期秒数
  tideUpTime: 5,             // 涨潮：每个周期末尾团子集体浮在浅水区的秒数
  currentSpeed: 34,          // 暗流：最大水平流速 px/s
  currentPeriod: 9,          // 暗流：左右摆一个来回的秒数
  schoolRadius: 80,          // 结伴：同款团子围着集合点活动的半径 px（越小越扎堆、越容易连消）
  schoolRetarget: 6,         // 结伴：每隔多少秒换一次集合点
  goldenScoreMult: 2,        // 金色时刻：金光团子消除得分倍率
  goldenTime: 2,             // 金色时刻：金光团子每消除一组加的秒数
  goldenHooks: 1,            // 金色时刻：限钩关金光团子每消除一组加的钩数
  fogDepth: 0.56,            // 迷雾：从池塘高度的这个比例往下看不清
  // —— 第二期：物理连锁团子与订单干扰 ——
  honeyRadius: 62,           // 蜂蜜团子：钩上来时粘住这个距离内最近的一只团子（中心距 px）
  honeyWeight: 0.6,          // 蜂蜜团子：粘上的那只按这个比例算进拉升重量
  magnetPull: 2,             // 磁铁团子：抓起时把池里最近的几只同款吸到浅水区
  bubbleStun: 0.35,          // 弹弹泡：钩子被弹回去的秒数（比炸弹的眩晕短）
  bubblePush: 26,            // 弹弹泡：被钩子碰到后自己被弹开的距离 px
  // —— 第三期：收集与留存 ——
  piggyCap: 600,             // 存钱罐容量（金币）
  piggyRate: 0.5,            // 每次过关把过关金币的这个比例额外存进存钱罐
  piggyOpenMin: 200,         // 存钱罐攒到多少才能打开
  dailyReward: 100,          // 每日挑战当天首次过关奖励金币
  dailyRetryCoins: 20,       // 每日挑战当天再次过关奖励金币
};

/* ============================== 物品与关卡 ============================== */

export type ItemKind = 'doll' | 'rock' | 'puffer' | 'star' | 'wild' | 'bubble' | 'firefly' | 'treasure';
export type Rarity = 'common' | 'rare' | 'legend';
export type DollId = 'cat' | 'rabbit' | 'bear' | 'strawberry' | 'shiba' | 'unicorn'
  // 第 2 章起按章节登场的团子（见 CHAPTER_ROSTERS）
  | 'sheep' | 'mouse' | 'blueberry' | 'cheese'
  | 'pig' | 'potato' | 'avocado' | 'octopus' | 'corn' | 'chocolate' | 'tomato' | 'watermelon'
  | 'onion' | 'carrot' | 'cucumber' | 'eggplant' | 'donut' | 'cookie' | 'pineapple' | 'pomegranate'
  | 'tangyuan' | 'matcha' | 'persimmon' | 'mushroom' | 'octopus2' | 'durian' | 'melon'
  | 'lotus' | 'pumpkin' | 'broccoli' | 'kiwi' | 'chestnut' | 'coconut';
export type ItemId = DollId | 'rock' | 'puffer' | 'star' | 'wild' | 'bubble' | 'firefly' | 'treasure';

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
  cat:        { kind: 'doll', name: '小猫团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  rabbit:     { kind: 'doll', name: '小兔团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  bear:       { kind: 'doll', name: '小熊团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  strawberry: { kind: 'doll', name: '草莓团子',   rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  shiba:      { kind: 'doll', name: '小虎团子',   rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  unicorn:    { kind: 'doll', name: '火龙果团子', rarity: 'legend', score: 500, weight: 1.55, slippery: 0 },
  // 第 2 章
  sheep:      { kind: 'doll', name: '小羊团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  mouse:      { kind: 'doll', name: '老鼠团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  blueberry:  { kind: 'doll', name: '蓝莓团子',   rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  cheese:     { kind: 'doll', name: '奶酪团子',   rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  // 第 3 章
  pig:        { kind: 'doll', name: '小猪团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  potato:     { kind: 'doll', name: '土豆团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  avocado:    { kind: 'doll', name: '牛油果团子', rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  octopus:    { kind: 'doll', name: '小章鱼团子', rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  corn:       { kind: 'doll', name: '玉米团子',   rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  chocolate:  { kind: 'doll', name: '巧克力团子', rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  tomato:     { kind: 'doll', name: '西红柿团子', rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  watermelon: { kind: 'doll', name: '西瓜团子',   rarity: 'legend', score: 500, weight: 1.55, slippery: 0 },
  // 第 4 章
  onion:      { kind: 'doll', name: '洋葱团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  carrot:     { kind: 'doll', name: '胡萝卜团子', rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  cucumber:   { kind: 'doll', name: '黄瓜团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  eggplant:   { kind: 'doll', name: '茄子团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  donut:      { kind: 'doll', name: '甜甜圈团子', rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  cookie:     { kind: 'doll', name: '曲奇团子',   rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  pineapple:  { kind: 'doll', name: '菠萝团子',   rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  pomegranate:{ kind: 'doll', name: '石榴团子',   rarity: 'legend', score: 500, weight: 1.55, slippery: 0 },
  // 第 5 章
  tangyuan:   { kind: 'doll', name: '汤圆团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  matcha:     { kind: 'doll', name: '抹茶团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  persimmon:  { kind: 'doll', name: '柿子团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  mushroom:   { kind: 'doll', name: '香菇团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  durian:     { kind: 'doll', name: '榴莲团子',   rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  melon:      { kind: 'doll', name: '哈密瓜团子', rarity: 'legend', score: 500, weight: 1.55, slippery: 0 },
  // 第 6 章
  lotus:      { kind: 'doll', name: '莲藕团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  pumpkin:    { kind: 'doll', name: '南瓜团子',   rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  broccoli:   { kind: 'doll', name: '西蓝花团子', rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  kiwi:       { kind: 'doll', name: '猕猴桃团子', rarity: 'common', score: 100, weight: 1.0,  slippery: 0 },
  octopus2:   { kind: 'doll', name: '红章鱼团子', rarity: 'rare',   score: 200, weight: 1.2,  slippery: 0 },
  chestnut:   { kind: 'doll', name: '板栗团子',   rarity: 'rare',   score: 200, weight: 1.3,  slippery: 0 },
  coconut:    { kind: 'doll', name: '椰子团子',   rarity: 'legend', score: 500, weight: 1.55, slippery: 0 },
  rock:      { kind: 'rock',   name: '石头',     weight: 2.6, score: 10 },
  puffer:     { kind: 'puffer', name: '炸弹团子', weight: 1.0 },
  star:       { kind: 'star',   name: '时钟星',   weight: 0.8 },
  wild:       { kind: 'wild',   name: '万能团子', weight: 1.0, score: 150 },
  bubble:     { kind: 'bubble', name: '弹弹泡',   weight: 1.0 },
  firefly:    { kind: 'firefly', name: '萤火虫',  weight: 0.8 },
  treasure:   { kind: 'treasure', name: '大礼盒', weight: 1.85, score: 300 },
};

/** 可凑三的团子 id（不含万能） */
export const DOLL_IDS = (Object.keys(ITEMS) as ItemId[]).filter(k => ITEMS[k].kind === 'doll') as DollId[];

/**
 * 团子主体色：全部取自当前 IP 贴图主体平均色。
 * 用途：表现层的复活 / 消除粒子颜色，以及开局抽团子时避开撞色
 */
export const DOLL_COLOR: Record<DollId, string> = {
  cat: '#FABE7A', rabbit: '#FAF5F3', bear: '#F7BDC4', strawberry: '#F4BEC3', shiba: '#F8C29C', unicorn: '#F199A4',
  pig: '#E2BFB8', sheep: '#DBD0CB', mouse: '#D4C1C0', octopus: '#BCAFC9', blueberry: '#7079A1', cheese: '#E7C07D',
  potato: '#D8AF93', avocado: '#D0D3A3', onion: '#DED1D2', octopus2: '#E3897B', eggplant: '#8F729E', corn: '#E3C454',
  watermelon: '#A29263', persimmon: '#E38054', kiwi: '#AFB874', tangyuan: '#E2DBDA', chocolate: '#AC7461',
  pomegranate: '#E79B9C', donut: '#E5CCC5', durian: '#D3C29D', carrot: '#E49261', cucumber: '#B4C484',
  broccoli: '#D2D6B7', chestnut: '#936358', tomato: '#DB6048', mushroom: '#C0A397', pineapple: '#DDAE5B',
  pumpkin: '#E39956', lotus: '#E0D4C9', cookie: '#DDAA8B', coconut: '#BB9D8A', matcha: '#CECFB0', melon: '#E4C9A2',
};

/** #RRGGBB → CIE Lab（D65），用于按人眼感知算色差 */
function hexToLab(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92));
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
  const fy = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
  const fz = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const DOLL_LAB = Object.fromEntries(DOLL_IDS.map(id => [id, hexToLab(DOLL_COLOR[id])])) as Record<DollId, [number, number, number]>;

/** 两款团子主体色的色差（CIE76 ΔE，越小越像；20 以下同屏就容易看混） */
export const dollColorDiff = (a: DollId, b: DollId): number =>
  Math.hypot(...DOLL_LAB[a].map((v, i) => v - DOLL_LAB[b][i]));

/** 一组团子里最接近的两款的色差（不足 2 款时为 Infinity） */
export const minColorDiff = (ids: DollId[]): number =>
  ids.reduce((m, a, i) => ids.slice(i + 1).reduce((mm, b) => Math.min(mm, dollColorDiff(a, b)), m), Infinity);

/** 同屏团子两两色差的目标下限（章节名单凑不到时退而取能做到的最大值） */
export const COLOR_DIFF_MIN = 20;

/** 从 arr 里取 k 个的全部组合（保持原顺序） */
function combosOf<T>(arr: T[], k: number): T[][] {
  if (k === 0) return [[]];
  return arr.flatMap((x, i) => combosOf(arr.slice(i + 1), k - 1).map(c => [x, ...c]));
}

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
  power:   { name: '超级强力抓', price: 60, desc: '3 抓优先吸附目标，避开普通障碍' },
  shuffle: { name: '幸运洗牌', price: 80, desc: '让需要的团子浮到前排' },
  undo:    { name: '智能暂存', price: 90, desc: '优先保留对子，凑齐自动消除' },
  wand:    { name: '超级魔法棒', price: 90, desc: '自动消一组，优先完成目标' },
  hammer:  { name: '全屏清障', price: 60, desc: '清除障碍、冰块和荷叶，目标上浮' },
};

interface WandPlan {
  id: DollId;
  trayIdxs: number[];
  pondItems: PondItem[];
  splitItem: PondItem | null;
}

/**
 * 前几关的道具引导：关卡下标 → 这关开局介绍的道具（和这关登场的机制对上）。
 * 每个道具只引导一次；玩家自己先用过的道具不再引导
 */
export const PROP_TEACH: Partial<Record<number, PropId>> = {
  1: 'hammer',    // 第 2 关：石头登场
  2: 'power',     // 第 3 关：连击，抓得快才连得上
  3: 'shuffle',   // 第 4 关：炸弹团子，把要的团子翻上来
  4: 'undo',      // 第 5 关：5 款团子，槽位紧张
  5: 'wand',      // 第 6 关：最后一个救场道具
};

/* ============================ 订单客人（原型） ============================ */
export type GuestReward = 'time' | 'wild' | 'back';
export interface Guest { id: DollId; reward: GuestReward }
/** 只在少数几关试玩：两位客人各要一款团子，先凑齐谁的就拿谁的奖励 */
export const GUESTS = {
  levels: [3, 5, 7, 8],   // 第 4、6、8、9 关
  patience: 14,
  gap: 4,
  time: 8,
  hooks: 2,
  back: 2,
};

/** 经济与初始背包常量 */
export const ECONOMY = {
  startCoins: 200,
  /** 开局背包是空的：每种道具在 PROP_TEACH 介绍到它时送 1 个 */
  startProps: { power: 0, shuffle: 0, undo: 0, wand: 0, hammer: 0 } as Record<PropId, number>,
  shopDiscounts: [0.5, 0.7, 0.8, 1],
  /** 没攒够星星时，用金币换一张贴纸 */
  stickerPrice: 80,
  /** 贴满一整页的奖励 */
  pageReward: { prop: 'wand' as PropId, n: 2 },
};

/* ============================ 团子乐园 ============================ */
/** 乐园里一只团子：款式 + 等级（1~4） */
export interface GardenDoll { id: DollId; tier: number }
/** 合成树只跟随现存团子，最多三层。每层的三只材料同款、低一级，首个编号也是结果编号。 */
interface GardenMaterial { uid: string; inputs?: readonly GardenMaterial[] }
export interface GardenMember extends GardenDoll, GardenMaterial { moves: number }
interface GardenResident extends GardenMember { bed: number }

function moved(doll: GardenMember): GardenMember {
  return { ...doll, moves: doll.moves + 1 };
}

export const GARDEN_COLS = 7;
export const GARDEN_ROWS = 4;
export const GARDEN_SLOTS = GARDEN_COLS * GARDEN_ROWS;
const GARDEN_START_COLS = 4;
/** 团子最高等级 */
export const GARDEN_MAX_TIER = 4;

/** 乐园规则与数值（改数值后用 tools/balance-sim.ts 看过关金币，保证产出不冲垮道具定价） */
export const GARDEN = {
  /** 门口篮子容量（新团子先进篮子） */
  basketCap: 40,
  /** 篮子也满了：每只按「等级 × 这个数」换成金币 */
  overflowCoins: 5,
  /** 每只团子每小时产的金币（下标 = 等级，普通款） */
  rates: [0, 1, 4, 15, 50],
  /** 稀有度产出倍率 */
  rarityMult: { common: 1, rare: 1.5, legend: 2 } as Record<Rarity, number>,
  /** 离线产出最多攒几小时 */
  capHours: 8,
  /** 某款第一次合到这个等级，池塘里开始刷这款的闪光组 */
  shinyFrom: 3,
  /** 已解锁闪光的款，每组团子变成闪光组的概率 */
  shinyChance: 0.25,
  /** 闪光组消除得分倍率 */
  shinyScoreMult: 2,
  /** 失败时带回的比例（向下取整，至少 1 只） */
  failKeep: 0.5,
  /** 第一次进乐园的见面礼：3 只同款，保证马上能完成第一次合成 */
  gift: { id: 'cat' as DollId, n: 3 },
  /** 各等级名字后缀（下标 = 等级） */
  tierNames: ['', '初遇', '初醒', '加冕', '传说'],
  baseCapacity: 4,
  floorCapacity: 4,
  floorBaseCost: 200,
  floorCostStep: 100,
  orderCoins: 150,
  zones: {
    strawberry: { name: '草莓花园', cost: 0, facilities: [
      { name: '藤蔓秋千', cost: 120, capacity: 4 },
      { name: '云朵摩天轮', cost: 480, capacity: 4 },
      { name: '野餐角', cost: 180, capacity: 4 },
    ] },
    dessert: { name: '甜点广场', cost: 300, facilities: [
      { name: '冰淇淋车', cost: 240, capacity: 4 },
      { name: '饼干屋', cost: 300, capacity: 4 },
    ] },
    apartment: { name: '团子公寓', cost: 600, facilities: [] },
    mushroom: { name: '蘑菇林', cost: 500, facilities: [
      { name: '蘑菇小屋', cost: 300, capacity: 4 },
    ] },
    spring: { name: '温泉湖', cost: 2000, facilities: [
      { name: '温泉池', cost: 480, capacity: 4 },
    ] },
  },
};

export type GardenZoneId = keyof typeof GARDEN.zones;
export const GARDEN_ZONE_IDS = Object.keys(GARDEN.zones) as GardenZoneId[];
interface GardenZone {
  open: boolean;
  facilities: number[];
  floors: number;
  residents: GardenResident[];
}

// 名单保持紧凑，空床不占一条居民记录。按床号排序后优先填最前面的空位。
function moveIn(residents: GardenResident[], doll: GardenMember): GardenResident[] {
  const gap = residents.findIndex((r, i) => r.bed !== i);
  const bed = gap < 0 ? residents.length : gap;
  return [...residents.slice(0, bed), { ...moved(doll), bed }, ...residents.slice(bed)];
}
export type GardenReward = { kind: 'facility'; zone: GardenZoneId; facility: number }
  | { kind: 'zone'; zone: GardenZoneId } | { kind: 'coins'; coins: number };
export interface GardenOrder { id: DollId; tier: number; reward: GardenReward }

const defaultGardenCells = () => Array.from({ length: GARDEN_SLOTS }, (_, i) => i % GARDEN_COLS < GARDEN_START_COLS);

function gardenCapacity(id: GardenZoneId, zone: GardenZone): number {
  if (!zone.open) return 0;
  return id === 'apartment' ? zone.floors * GARDEN.floorCapacity : GARDEN.baseCapacity +
    zone.facilities.reduce((sum, i) => sum + GARDEN.zones[id].facilities[i].capacity, 0);
}

/** 这只团子在乐园里每小时产多少金币 */
export function gardenRateOf(d: GardenDoll): number {
  return GARDEN.rates[d.tier] * GARDEN.rarityMult[ITEMS[d.id].rarity ?? 'common'];
}

/** 一次合成的结果（表现层按 step 顺序逐个播放）：slot = 结果落在草地第几格，-1 表示落在篮子里 */
export interface GardenMergeStep { id: DollId; tier: number; slot: number; opened?: number }

/** 一组能合成的 3 只团子：款式、等级与各自的位置（slot = 草地格，basket = 篮子下标，不在那里的为 -1） */
interface MergeGroup { id: DollId; tier: number; at: { slot: number; basket: number }[] }

/** 乐园存档 */
interface GardenRec {
  landmarks: number[];
  /** 按团子编号保存派职，房号变化后仍能找到同一位居民。 */
  staff: Record<number, string[]>;
  /** 每个来源已发放的最大序号。已发号但不在库存中的团子已合成或交付。 */
  issued: Record<string, number>;
  decor: Record<number, [number, number]>;
  photos: Record<number, DollId[]>;
  /** 工坊棋盘；旧存档的 16 格依序迁入左四列 */
  slots: (GardenMember | null)[];
  open: boolean[];
  zones: Record<GardenZoneId, GardenZone>;
  ordersDone: number;
  order: { id: DollId; tier: number } | null;
  /** 门口篮子（草地满了才往这里放） */
  basket: GardenMember[];
  /** 已产出还没领的金币（保留小数） */
  pending: number;
  /** 上一次结算产出的时间戳（毫秒，0 = 还没结算过） */
  last: number;
  /** 每款达到过的最高等级（图鉴与闪光解锁用） */
  best: Partial<Record<DollId, number>>;
  /** 上次进乐园以后新住进来的只数（选关页小屋上的 +N） */
  fresh: number;
  /** 是否已经进过乐园（第一次进送见面礼） */
  visited: boolean;
}

function validGardenDoll(d: GardenDoll | null | undefined): d is GardenDoll {
  return !!d && DOLL_IDS.includes(d.id) && Number.isInteger(d.tier) && d.tier >= 1 && d.tier <= GARDEN_MAX_TIER;
}

interface GardenPosition { doll: GardenMember; zone?: GardenZoneId; seat?: number; slot?: number; refund?: boolean }

function gardenSerial(uid: string): [string, number] {
  const match = /^(gift|catch-[a-z0-9]+):([1-9]\d*)$/.exec(uid);
  return match && Number.isSafeInteger(Number(match[2])) ? [match[1], Number(match[2])] : [uid, 1];
}

function furtherAlong(candidate: GardenPosition, current: GardenPosition): boolean {
  if (candidate.doll.tier !== current.doll.tier) return candidate.doll.tier > current.doll.tier;
  if (!!candidate.refund !== !!current.refund) return !candidate.refund;
  // 入住优先于工坊换位，最终能否保留床位仍由合档后的园区容量决定。
  if (!!candidate.zone !== !!current.zone) return !!candidate.zone;
  return candidate.doll.moves > current.doll.moves;
}

function validMaterials(result: GardenMaterial, tier: number, issued: GardenRec['issued'], seen = new Set<string>()): boolean {
  const inputs = result.inputs;
  if (tier <= 1 || !Array.isArray(inputs) || inputs.length !== 3 || inputs[0]?.uid !== result.uid) return false;
  for (const input of inputs) {
    if (typeof input?.uid !== 'string' || !input.uid.trim()) return false;
    const [source, serial] = gardenSerial(input.uid);
    if (!(issued[source] >= serial)) return false;
    if (input.inputs !== undefined) {
      if (!validMaterials(input, tier - 1, issued, seen)) return false;
    } else {
      if (seen.has(input.uid)) return false;
      seen.add(input.uid);
    }
  }
  return true;
}

/** 先在各自的存档里解析旧房号，避免把一台设备上的派职绑到另一台的同款团子。 */
function gardenPositions(raw: Partial<GardenRec>) {
  const positions = new Map<string, GardenPosition>();
  const keys = new Map<string, string>();
  const issued: GardenRec['issued'] = Object.create(null);
  for (const [source, n] of Object.entries(raw.issued ?? {})) {
    if (Number.isSafeInteger(n) && n > 0) issued[source] = n;
  }
  function add(d: GardenMember | null, place: string, index: number, location: Omit<GardenPosition, 'doll'>) {
    if (!validGardenDoll(d)) return;
    // 旧档首次迁移以原位置区分同款同级。混合版本中旧格可能已被新团子复用。
    let uid = d.uid;
    if (typeof uid !== 'string' || !uid.trim()) {
      const base = ['old', place, index, d.id, d.tier].join('-');
      uid = base;
      let suffix = 0;
      while (issued[uid]) uid = base + '-' + (++suffix);
    }
    const moves = Number.isSafeInteger(d.moves) && d.moves > 0 ? d.moves : 0;
    const [source, serial] = gardenSerial(uid);
    issued[source] = Math.max(issued[source] ?? 0, serial);
    if (location.zone) keys.set(place + '/' + index + '/' + d.id, uid);
    const doll: GardenMember = { id: d.id, tier: d.tier, uid, moves };
    if (d.inputs && validMaterials(d, d.tier, issued)) doll.inputs = d.inputs;
    const pos = { ...location, doll };
    const prev = positions.get(uid);
    if (!prev || furtherAlong(pos, prev)) positions.set(uid, pos);
  }
  for (const zone of GARDEN_ZONE_IDS) {
    const residents = raw.zones?.[zone]?.residents;
    if (Array.isArray(residents)) residents.forEach((d, i) => add(d, zone, i, { zone, seat: d?.bed ?? i }));
  }
  const slots = Array.isArray(raw.slots) ? raw.slots : [];
  const legacy = !Array.isArray(raw.open) && slots.length <= GARDEN_START_COLS * GARDEN_ROWS;
  const open = defaultGardenCells().map((v, i) => v || raw.open?.[i] === true);
  slots.slice(0, GARDEN_SLOTS).forEach((d, i) => {
    const slot = legacy ? Math.floor(i / GARDEN_START_COLS) * GARDEN_COLS + i % GARDEN_START_COLS : i;
    if (validGardenDoll(d)) open[slot] = true;
    add(d, 'slot', slot, { slot });
  });
  if (Array.isArray(raw.basket)) raw.basket.forEach((d, i) => add(d, 'basket', i, {}));
  const staff: GardenRec['staff'] = {};
  for (let i = 0; i < LANDMARKS.length; i++) {
    const refs = raw.staff?.[i];
    if (Array.isArray(refs)) staff[i] = refs.map(k => keys.get(k) ?? k);
  }
  return { positions, issued, open, staff };
}

type GardenInventorySource = ReturnType<typeof gardenPositions>;

function knowsMember(source: GardenInventorySource, uid: string): boolean {
  const [origin, serial] = gardenSerial(uid);
  return source.issued[origin] >= serial;
}

/** 无编号旧档只能推断移动。先按原位置匹配，剩余同款同级逐只配对，保留较大数量。 */
function matchLegacyMoves(latest: GardenInventorySource, old: GardenInventorySource) {
  const unmatched = new Map<string, string[]>();
  for (const [uid, { doll }] of latest.positions) {
    if (!uid.startsWith('old-') || knowsMember(old, uid) || latest.positions.get(uid)?.refund) continue;
    const key = doll.id + ':' + doll.tier;
    const group = unmatched.get(key) ?? [];
    group.push(uid);
    unmatched.set(key, group);
  }
  const aliases = new Map<string, string>();
  for (const [uid, pos] of old.positions) {
    if (!uid.startsWith('old-') || knowsMember(latest, uid) || pos.refund) continue;
    const match = unmatched.get(pos.doll.id + ':' + pos.doll.tier)?.pop();
    if (!match) continue;
    aliases.set(uid, match);
    old.positions.delete(uid);
    old.positions.set(match, { ...pos, doll: { ...pos.doll, uid: match } });
    old.issued[match] = 1;
  }
  for (const [index, refs] of Object.entries(old.staff)) {
    old.staff[Number(index)] = refs.map(uid => aliases.get(uid) ?? uid);
  }
}

/** 合档前把材料还原到各自抓回时的等级，按子合成在前的顺序记下重放步骤。 */
function expandMerges(source: GardenInventorySource) {
  const original = Array.from(source.positions.values());
  const steps: GardenPosition[] = [];
  function expand(pos: GardenPosition) {
    const { id, tier, uid, inputs } = pos.doll;
    if (!inputs) {
      source.positions.set(uid, pos);
      return;
    }
    for (const input of inputs) {
      expand({ doll: { ...input, id, tier: tier - 1, moves: 0 }, refund: true });
    }
    steps.push(pos);
  }
  for (const pos of original) {
    if (pos.doll.inputs) expand(pos);
  }
  // 两端都展开后，positions 也包含已记录的合成材料。补旧档时不能把它们再次分给另一只团子。
  function restoreMergeHistory(otherSteps: GardenPosition[]) {
    for (const { doll } of otherSteps) {
      const match = source.positions.get(doll.uid);
      if (!match || match.refund || match.doll.id !== doll.id || match.doll.tier !== doll.tier) continue;
      const consumed = (item: GardenMaterial): boolean => item.inputs
        ? item.inputs.every(consumed)
        : item.uid === doll.uid || (knowsMember(source, item.uid) && !source.positions.has(item.uid));
      if (!doll.inputs?.every(consumed)) continue;
      match.doll.inputs = doll.inputs;
      expand(match);
    }
  }
  return { original, steps, restoreMergeHistory };
}

/** 新档先合。材料被占用时整步跳过，独立完成的子合成和剩余材料原级退回。 */
function replayMerges(positions: Map<string, GardenPosition>, steps: GardenPosition[]) {
  const sameInputs = (a: GardenMaterial, b: GardenMaterial): boolean =>
    a.uid === b.uid && (a.inputs === b.inputs || !!a.inputs && !!b.inputs &&
      a.inputs.every((child, i) => sameInputs(child, b.inputs![i])));
  for (const step of steps) {
    const result = step.doll;
    const current = positions.get(result.uid);
    if (current && sameInputs(current.doll, result)) {
      if (furtherAlong(step, current)) positions.set(result.uid, step);
      continue;
    }
    const inputs = result.inputs!;
    const available = inputs.every(input => {
      const d = positions.get(input.uid)?.doll;
      return d && d.id === result.id && d.tier === result.tier - 1 && sameInputs(d, input);
    });
    if (!available) continue;
    for (const input of inputs) if (input.uid !== result.uid) positions.delete(input.uid);
    positions.set(result.uid, step);
  }
}

interface InventoryChange { spent: number; balance: number; deliveryOnly: boolean }

/** 按三合一折算为一级数量。只比较双方都见过的编号，完整合成的净变化为零。 */
function inventoryChanges(source: GardenInventorySource, other: GardenInventorySource) {
  const changes = new Map<DollId, InventoryChange>();
  const units = (tier: number) => 3 ** (tier - 1);
  for (const [uid, { doll }] of other.positions) {
    if (!knowsMember(source, uid)) continue;
    const current = source.positions.get(uid)?.doll;
    if (current && current.tier <= doll.tier) continue;
    const change = changes.get(doll.id) ?? { spent: 0, balance: 0, deliveryOnly: true };
    if (current) {
      change.balance += units(current.tier) - units(doll.tier);
      change.deliveryOnly = false;
    } else {
      change.spent++;
      change.balance -= units(doll.tier);
      if (doll.tier !== 2 && doll.tier !== 3) change.deliveryOnly = false;
    }
    changes.set(doll.id, change);
  }
  return changes;
}

/** 本地读档和跨设备合并共用容量、去重、派职校验。 */
export function gardenInventory(newest: Partial<GardenRec>, older?: Partial<GardenRec>) {
  const latest = gardenPositions(newest);
  const { positions, issued, open, staff } = latest;
  if (older) {
    const old = gardenPositions(older);
    const latestMerges = expandMerges(latest);
    const oldMerges = expandMerges(old);
    latestMerges.restoreMergeHistory(oldMerges.steps);
    oldMerges.restoreMergeHistory(latestMerges.steps);
    matchLegacyMoves(latest, old);
    // 只有两端的材料无法分别对账时才整组选择，避免同款的独立操作互相回滚。
    const changedNew = inventoryChanges(latest, old);
    const changedOld = inventoryChanges(old, latest);
    const orderLead = (older.ordersDone ?? 0) - (newest.ordersDone ?? 0);
    const conflict = new Map<DollId, 'old' | 'new'>();
    for (const [id, a] of changedOld) {
      const b = changedNew.get(id);
      if (!b) continue;
      if (a.balance === 0 && b.balance === 0) continue;
      if (a.balance === 0 && b.deliveryOnly && b.spent <= -orderLead) continue;
      if (b.balance === 0 && a.deliveryOnly && a.spent <= orderLead) continue;
      const preferOld = orderLead > 0 || (orderLead === 0 && a.spent > b.spent);
      conflict.set(id, preferOld ? 'old' : 'new');
    }
    for (const [uid, { doll }] of positions) {
      if (conflict.get(doll.id) !== 'new' && knowsMember(old, uid) && !old.positions.has(uid)) positions.delete(uid);
    }
    for (const [uid, pos] of old.positions) {
      const current = positions.get(uid);
      const winner = conflict.get(pos.doll.id);
      if (!current && knowsMember(latest, uid) && winner !== 'old') continue;
      if (winner && current && pos.doll.tier !== current.doll.tier) {
        if (winner === 'old') positions.set(uid, pos);
        continue;
      }
      if (!current || furtherAlong(pos, current)) {
        // 先给较新存档中保留原位的团子分房。
        positions.delete(uid);
        positions.set(uid, pos);
      }
    }
    replayMerges(positions, [...latestMerges.steps, ...oldMerges.steps]);
    // 合成结果复用第一只材料的编号，不能沿用材料在 Map 中的分房顺序。
    // 仅将最终采用的旧档位置按原顺序排到新档之后。
    for (const pos of oldMerges.original) {
      const uid = pos.doll.uid;
      if (positions.get(uid) !== pos) continue;
      positions.delete(uid);
      positions.set(uid, pos);
    }
    for (const [source, n] of Object.entries(old.issued)) issued[source] = Math.max(issued[source] ?? 0, n);
    old.open.forEach((v, i) => { if (v) open[i] = true; });
    for (const [index, refs] of Object.entries(old.staff)) staff[Number(index)] ??= refs;
  }

  const zones = {} as GardenRec['zones'];
  for (const id of GARDEN_ZONE_IDS) {
    const a = newest.zones?.[id], b = older?.zones?.[id];
    const unlocked = id === 'strawberry' || a?.open === true || b?.open === true;
    const facilities = [a, b].flatMap(z => Array.isArray(z?.facilities) ? z.facilities : []);
    const floors = [a?.floors, b?.floors].filter((n): n is number => Number.isSafeInteger(n));
    zones[id] = {
      open: unlocked,
      facilities: unlocked ? Array.from(new Set(facilities.filter(i =>
        Number.isInteger(i) && i >= 0 && i < GARDEN.zones[id].facilities.length))) : [],
      floors: unlocked && id === 'apartment' ? Math.max(1, ...floors) : 0,
      residents: [],
    };
  }
  const slots: GardenRec['slots'] = Array(GARDEN_SLOTS).fill(null);
  const basket: GardenMember[] = [];
  const displaced: GardenMember[] = [];
  const housed = new Set<string>();
  for (const { doll, zone, slot, refund, seat } of positions.values()) {
    if (refund) displaced.push(doll);
    else if (zone) {
      const z = zones[zone];
      if (z.residents.length < gardenCapacity(zone, z)) {
        z.residents.push({ ...doll, bed: seat ?? -1 });
        housed.add(doll.uid);
      } else displaced.push(doll);
    } else if (slot !== undefined) {
      if (!slots[slot]) slots[slot] = doll;
      else displaced.push(doll);
    } else basket.push(doll);
  }
  // 两端占用同一床时先保留胜出者，再为冲突者补空位，不能挤走其他楼层的住户。
  for (const id of GARDEN_ZONE_IDS) {
    const zone = zones[id], capacity = gardenCapacity(id, zone);
    const used = new Set<number>();
    for (const r of zone.residents) {
      if (!Number.isSafeInteger(r.bed) || r.bed < 0 || r.bed >= capacity || used.has(r.bed)) r.bed = -1;
      else used.add(r.bed);
    }
    let free = 0;
    for (const r of zone.residents) if (r.bed < 0) {
      while (used.has(free)) free++;
      r.bed = free++;
    }
    zone.residents.sort((a, b) => a.bed - b.bed);
  }
  // 先保留原工坊位置。同步退回时即使篮子已满也保留团子。
  for (const doll of displaced) {
    const free = slots.findIndex((d, i) => !d && open[i]);
    if (free >= 0) slots[free] = moved(doll);
    else basket.push(moved(doll));
  }
  for (const [index, refs] of Object.entries(staff)) {
    staff[Number(index)] = Array.from(new Set(refs.filter(uid => housed.has(uid)))).slice(0, landmarkCapacity(Number(index)));
  }
  return { slots, basket, open, zones, staff, issued };
}

/* ============================ 手账贴纸册 ============================ */
/** 每章关卡数（从第 11 关起每 10 关一章，支持无限关） */
export const CHAPTER_LEVELS = 10;
/** 初始精排关卡总数（1~100 关，兼作每日挑战候选池） */
export const INITIAL_LEVEL_COUNT = 100;
export const DAILY_UNLOCK_LEVEL = 5;
/** 每页贴纸数（一页对应一章 10 关） */
export const STICKERS_PER_PAGE = 5;
/** 贴纸册初始页数（第 11 章起随进度动态展开） */
export const STICKER_PAGES = 10;
/** 一页里第 k 张贴纸需要本章累计多少颗星星（每章 10 关满分 30 星） */
export const STICKER_STARS = [6, 12, 18, 24, 30];

/** 贴纸册存档：用金币换来的贴纸、已领奖的页 */
interface StickerRec { bought: number[]; claimed: number[] }
/** 荣誉与外观记录（徽章 / 头衔 / 邮戳数） */
export interface CosmeticsRec { badges: string[]; titles: string[]; stampCount: number }
/** 关卡个人纪录仅存本机。最少钩数为 0 表示尚未通关。 */
interface PersonalBest { score: number; combo: number; precise: number; hooks: number; caught: number }
/** 每日挑战存档：最近一次挑战的日期、当天最高分、当天过关次数及公平榜记录 */
export interface DailyRec {
  day: string;
  best: number;
  wins: number;
  noPropBest?: number;
  bestSub?: number;
  bestSubType?: 'time' | 'hooks';
  bestNoProp?: boolean;
  weeklyScored?: boolean;
}

/** 字符串散列（每日挑战用日期生成随机种子） */
export function hashStr(str: string): number {
  return Array.from(str).reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261);
}

/** 局前准备卡可选的金币加成 */
export type BoostId = 'time' | 'wild' | 'aim';

/** 局前加成遍历顺序 */
export const BOOST_IDS: BoostId[] = ['time', 'wild', 'aim'];

/** 局前加成注册表 */
export const BOOSTS: Record<BoostId, PropDef> = {
  time: { name: `加时 +${CONFIG.boostTime} 秒`, price: 40, desc: '这局限时更宽裕' },
  wild: { name: '万能团子 +1', price: 60, desc: '池里多放 1 只万能团子' },
  aim:  { name: '精准虚线', price: 50, desc: '前 5 钩显示落点虚线' },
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

/* ============================ 章节规则 ============================ */
/** 章节规则 ID：传送带 / 荷叶遮掩 / 冰面 / 漩涡池塘 / 夜晚 / 双钩 */
export type RuleId = 'belt' | 'lotus' | 'ice' | 'vortex' | 'night' | 'twin';

/** 规则遍历顺序（也是第 2~7 章的登场顺序） */
export const RULE_IDS: RuleId[] = ['belt', 'lotus', 'ice', 'vortex', 'night', 'twin'];

/** 一关生效的一条规则：id 规则，lv 强度 1~3，boss 是否开启 Boss 变化 */
export interface LevelRule { id: RuleId; lv: number; boss: boolean }

/** 规则说明文字：name 名称，desc 一句话玩法，teach 第一次见到时的提示，bossDesc Boss 变化说明 */
export interface RuleDef { name: string; desc: string; teach: string; bossDesc: string }

/** 规则注册表 */
export const RULES: Record<RuleId, RuleDef> = {
  belt:   { name: '传送带', desc: '团子沿水道流动，上层有空隙才抓得到下层', teach: '看准上层的空隙再放钩', bossDesc: '每隔几秒水道一起反向' },
  lotus:  { name: '荷叶',   desc: '漂浮荷叶会遮住下方团子，先下钩掀开荷叶再抓', teach: '先用钩子掀开荷叶，不会扣钩哦', bossDesc: '每隔几秒水面会飘入新荷叶' },
  ice:    { name: '冰面',   desc: '钩子擦边碰到的东西会被推开滑走',     teach: '擦着石头边放钩，能把它推开', bossDesc: '有一组团子被冻住，碰一下才碎冰' },
  vortex: { name: '漩涡',   desc: '团子沿内外椭圆轨道绕圈公转，方向相反', teach: '预判团子转到的位置再放钩', bossDesc: '每隔几秒漩涡反向旋转' },
  night:  { name: '夜晚',   desc: '只看得见钩子下的光柱，团子会定时闪光', teach: '抓到萤火虫能照亮整个池塘', bossDesc: '炸弹团子不再闪光' },
  twin:   { name: '双钩',   desc: '点左半屏放左钩，点右半屏放右钩',     teach: '两钩能同时下水，槽里记得留空位', bossDesc: '每 20 秒两个钩子交换位置' },
};

/**
 * 规则调参：数组按强度 1~3 取值（用 ruleLv 读取）。改数值后用 tools/balance-sim.ts --rule 复核胜率。
 * 与 CONFIG 分开放，CONFIG 只放标量，模拟工具的 --set 才能覆盖
 */
export const RULE_CFG = {
  belt: {
    lanes: [3, 3, 3],        // 水道条数（2 条时每条太挤，下层几乎抓不到，模拟胜率掉到 55% 以下）
    speed: [28, 38, 56],     // 流速 px/s
    gaps: [3, 2, 1],         // 最上层水道保证留出的空隙个数
    gapW: 58,                // 每个空隙的长度 px（团子中心间距）
    margin: 30,              // 水道在池塘左右两侧外延的长度 px（团子从这里流出再从另一侧流回）
    bob: 3,                  // 团子在水道里上下浮动的幅度 px
    flipEvery: 8,            // Boss 变化：每隔多少秒水道一起反向
    flipWarn: 1,             // Boss 变化：反向前多少秒预警
  },
  lotus: {
    leaves: [3, 3, 5],       // 荷叶数量
    radius: 34,              // 荷叶遮盖半径 px
    driftSpd: 14,            // 水平漂浮速度 px/s
    bounceTime: 0.22,        // 掀叶后短距回弹秒数
    bossEvery: 20,           // Boss 变化：补叶周期秒数
    bossAdd: 2,              // Boss 变化：每次补叶数量
    maxLeaves: 5,            // 池中荷叶数量上限
  },
  ice: {
    brush: [16, 14, 12],     // 擦边带宽 px：钩尖水平距离在抓取半径外这么宽的一圈里，算擦边推开
    kick: [160, 200, 240],   // 擦边推出速度 px/s（再除以物品重量）
    friction: [260, 200, 150], // 冰面摩擦减速 px/s²
    turnMul: 0.4,            // 冰面上团子转向变慢的倍率（游起来会滑过头）
    transfer: 0.7,           // 滑动物品撞到别的物品时传过去的速度比例
    frozen: 3,               // Boss 变化：冻住几只团子（整组）
  },
  vortex: {
    cx: 187.5,               // 漩涡中心 x
    cy: 380,                 // 漩涡中心 y
    outerRx: 132, outerRy: 98,
    innerRx: 66, innerRy: 50,
    outerSpd: [0.20, 0.27, 0.34],
    innerSpd: [-0.28, -0.38, -0.48],
    flipEvery: 12,           // Boss 变化：反转周期秒数
    flipWarn: 1,             // Boss 变化：反转预警秒数
  },
  night: {
    beam: [60, 46, 36],      // 光柱半宽 px
    flashEvery: [3.5, 5, 6.5], // 团子闪光周期秒数（万能团子、时钟星按 0.6 倍）
    flashTime: 0.9,          // 每次闪光亮多久
    fireflies: [2, 2, 2],    // 萤火虫个数
    lightTime: [6, 4.5, 4],  // 抓到萤火虫照亮全池的秒数
    openLight: 2,            // 本章第 1 关开局先亮几秒，让玩家看清池塘
  },
  twin: {
    centers: [104, 271],     // 左右钩的摆动中心 x
    amp: 78,                 // 摆动幅度 px（两钩在中间几乎无缝衔接，正中团子两边都够得着）
    swingMul: [0.8, 0.88, 0.95], // 摆速倍率（相对本关 swing）
    rightMul: [1, 1, 1.08],  // 右钩额外的摆速倍率
    swap: true,              // Boss 变化开关：两钩定时交换位置
    swapEvery: 20,           // Boss 变化：每隔多少秒交换一次
    swapTime: 1,             // Boss 变化：交换时沿滑轨滑过去的秒数（期间不能放钩）
    goalPlus: 0,             // 组数关目标加几组（双钩出手快）
    timeMinus: 4,            // 限时减几秒
  },
};

/** 按规则强度取一个分级参数 */
export const ruleLv = (rule: LevelRule, arr: number[]): number => arr[Math.max(1, Math.min(arr.length, rule.lv)) - 1];

/** 允许的双规则安全白名单 */
export const RULE_PAIR_WHITELIST: readonly [RuleId, RuleId][] = [
  ['ice', 'night'],
  ['lotus', 'vortex'],
  ['lotus', 'ice'],
  ['twin', 'ice'],
  ['twin', 'lotus'],
  ['belt', 'lotus'],
];

/** 硬编码禁止的双规则黑名单（运动模型冲突或视野/操作双重过载） */
export const RULE_PAIR_BLACKLIST: readonly [RuleId, RuleId][] = [
  ['belt', 'night'],
  ['twin', 'night'],
  ['vortex', 'twin'],
  ['belt', 'vortex'],
];

/** 第 8 章（潮汐游园）单规则 + 轻词条允许搭配表 */
const CH8_RULE_MODS: Partial<Record<RuleId, ModId>> = {
  ice: 'tide',
  lotus: 'golden',
  vortex: 'school',
  belt: 'golden',
  twin: 'school',
};

/** 章节蓝图定义 */
export interface ChapterBlueprint {
  id: number;
  name: string;
  rules: RuleId[];
  pairRules?: [RuleId, RuleId][];
  themeKey: string;
  mascot: DollId;
}

/** 10 章全景蓝图（1~100 关） */
export const CHAPTER_BLUEPRINTS: ChapterBlueprint[] = [
  { id: 1,  name: '新手浅滩',   rules: [],                                             themeKey: 'beach',    mascot: 'cat' },
  { id: 2,  name: '流水小湾',   rules: ['belt'],                                       themeKey: 'creek',    mascot: 'sheep' },
  { id: 3,  name: '荷叶莲池',   rules: ['lotus'],                                      themeKey: 'lotus',    mascot: 'lotus' },
  { id: 4,  name: '冰糖湖',     rules: ['ice'],                                        themeKey: 'ice',      mascot: 'tangyuan' },
  { id: 5,  name: '甜心漩涡',   rules: ['vortex'],                                     themeKey: 'vortex',   mascot: 'cookie' },
  { id: 6,  name: '萤火夜潭',   rules: ['night'],                                      themeKey: 'night',    mascot: 'pumpkin' },
  { id: 7,  name: '双子码头',   rules: ['twin'],                                       themeKey: 'pier',     mascot: 'mouse' },
  { id: 8,  name: '潮汐游园',   rules: ['lotus', 'ice', 'vortex', 'belt', 'twin'],     themeKey: 'tide',     mascot: 'matcha' },
  {
    id: 9, name: '星河秘境',
    rules: ['ice', 'night', 'lotus', 'vortex', 'twin', 'belt'],
    pairRules: [['ice', 'night'], ['lotus', 'vortex'], ['lotus', 'ice'], ['twin', 'ice'], ['twin', 'lotus'], ['belt', 'lotus']],
    themeKey: 'star', mascot: 'persimmon',
  },
  {
    id: 10, name: '团子嘉年华',
    rules: ['belt', 'lotus', 'ice', 'vortex', 'night', 'twin'],
    pairRules: [['ice', 'night'], ['lotus', 'vortex'], ['lotus', 'ice'], ['twin', 'ice'], ['twin', 'lotus'], ['belt', 'lotus']],
    themeKey: 'carnival', mascot: 'cheese',
  },
];


/** 前十章兼作每日挑战的固定候选集。主线长度独立于它和远航随机序列。 */
export const SEAS = ['初见群岛', '星灯群岛', '潮汐邮路', '琉璃珊瑚海', '蜜糖工坊', '月光剧场', '发条玩具湾', '云上花市', '极光观测站', '庆典归航'];
export const LANDMARK_LEVELS = [50, 100, 110, 200, 250, 300, 350, 400, 450, 500];
export function landmarkCapacity(index: number): number {
  return index === 9 ? 3 : 1;
}
export const LANDMARKS = ['迎宾拱门', '百关灯塔', '海风邮局', '贝壳音乐台', '糖果铺', '露天影院', '发条列车', '云朵温室', '星图观测台', '巡游花车'];
export const CAMPAIGN_COUNT = SEAS.length * 50;
export type Feature = 'gate' | 'shell' | 'batch' | 'light' | 'gear' | 'bloom' | 'relay' | 'finale';
interface VoyageChapter {
  name: string;
  theme: number;
  feature: Feature;
  rule: RuleId;
  cargo: string;
  finale: LevelGoal['type'];
  /** 第 4、5、8、9、10 站的预算。限钩关计钩，其余计秒。邮港单独编排。 */
  budgets?: [number, number, number, number, number];
}

export const VOYAGE_CHAPTERS: VoyageChapter[] = [
  { name: '风铃邮港', theme: 6, feature: 'gate', rule: 'belt', cargo: '信件', finale: 'rescue' },
  { name: '漂流信湾', theme: 1, feature: 'gate', rule: 'belt', cargo: '信件', finale: 'rescue', budgets: [20, 51, 20, 50, 72] },
  { name: '贝壳印房', theme: 0, feature: 'batch', rule: 'ice', cargo: '印章', finale: 'order', budgets: [26, 57, 21, 59, 56] },
  { name: '雨帆栈桥', theme: 7, feature: 'gate', rule: 'lotus', cargo: '信件', finale: 'order', budgets: [21, 61, 22, 47, 57] },
  { name: '鲸尾灯塔', theme: 8, feature: 'gate', rule: 'belt', cargo: '灯芯', finale: 'rescue', budgets: [19, 60, 23, 66, 65] },
  { name: '水晶浅礁', theme: 2, feature: 'shell', rule: 'ice', cargo: '珍珠', finale: 'rescue', budgets: [20, 56, 22, 60, 58] },
  { name: '汽泡花园', theme: 7, feature: 'shell', rule: 'belt', cargo: '珍珠', finale: 'order', budgets: [22, 66, 22, 49, 72] },
  { name: '珍珠阶梯', theme: 3, feature: 'shell', rule: 'lotus', cargo: '珍珠', finale: 'rescue', budgets: [24, 53, 24, 59, 51] },
  { name: '珊瑚乐坊', theme: 8, feature: 'shell', rule: 'ice', cargo: '音符', finale: 'combo', budgets: [19, 61, 22, 47, 40] },
  { name: '海底剧场', theme: 9, feature: 'shell', rule: 'twin', cargo: '八音盒', finale: 'rescue', budgets: [21, 38, 26, 39, 38] },
  { name: '莓果烘房', theme: 4, feature: 'batch', rule: 'belt', cargo: '点心', finale: 'order', budgets: [20, 57, 22, 62, 52] },
  { name: '蜂蜜巷', theme: 0, feature: 'batch', rule: 'lotus', cargo: '蜂蜜', finale: 'groups', budgets: [20, 62, 22, 62, 57] },
  { name: '焦糖滑道', theme: 3, feature: 'batch', rule: 'ice', cargo: '果冻', finale: 'order', budgets: [26, 56, 22, 58, 59] },
  { name: '布丁车站', theme: 6, feature: 'batch', rule: 'belt', cargo: '蛋糕', finale: 'order', budgets: [21, 66, 18, 41, 53] },
  { name: '云顶茶会', theme: 9, feature: 'batch', rule: 'twin', cargo: '蛋糕', finale: 'rescue', budgets: [24, 37, 22, 37, 35] },
  { name: '暮色入口', theme: 5, feature: 'light', rule: 'night', cargo: '门票', finale: 'groups', budgets: [23, 45, 26, 62, 51] },
  { name: '萤火座席', theme: 8, feature: 'light', rule: 'night', cargo: '门票', finale: 'rescue', budgets: [24, 50, 26, 62, 62] },
  { name: '幕布小径', theme: 5, feature: 'gate', rule: 'lotus', cargo: '门票', finale: 'order', budgets: [24, 66, 22, 59, 60] },
  { name: '星尘舞池', theme: 9, feature: 'light', rule: 'night', cargo: '星星', finale: 'combo', budgets: [23, 46, 21, 62, 42] },
  { name: '满月穹顶', theme: 5, feature: 'light', rule: 'night', cargo: '门票', finale: 'rescue', budgets: [24, 47, 26, 65, 65] },
  { name: '积木船坞', theme: 6, feature: 'gear', rule: 'ice', cargo: '积木', finale: 'rescue', budgets: [20, 22, 22, 26, 22] },
  { name: '摇摆齿轮', theme: 4, feature: 'gear', rule: 'belt', cargo: '发条', finale: 'groups', budgets: [20, 24, 20, 46, 23] },
  { name: '纸飞机场', theme: 7, feature: 'gear', rule: 'lotus', cargo: '飞机', finale: 'rescue', budgets: [24, 20, 22, 23, 20] },
  { name: '发条仓库', theme: 6, feature: 'gear', rule: 'ice', cargo: '钥匙', finale: 'order', budgets: [22, 22, 21, 43, 26] },
  { name: '玩具总站', theme: 9, feature: 'gear', rule: 'belt', cargo: '钥匙', finale: 'rescue', budgets: [18, 18, 21, 24, 20] },
  { name: '蒲公英渡口', theme: 2, feature: 'bloom', rule: 'lotus', cargo: '花苞', finale: 'order', budgets: [22, 53, 21, 64, 59] },
  { name: '风车苗圃', theme: 1, feature: 'bloom', rule: 'belt', cargo: '幼苗', finale: 'groups', budgets: [20, 62, 22, 52, 50] },
  { name: '雨露回廊', theme: 2, feature: 'bloom', rule: 'ice', cargo: '露珠', finale: 'rescue', budgets: [24, 58, 24, 60, 54] },
  { name: '晚香花街', theme: 5, feature: 'bloom', rule: 'night', cargo: '花灯', finale: 'combo', budgets: [22, 61, 22, 62, 46] },
  { name: '浮空花园', theme: 8, feature: 'bloom', rule: 'twin', cargo: '花冠', finale: 'rescue', budgets: [24, 35, 26, 40, 36] },
  { name: '雪糕浮桥', theme: 3, feature: 'relay', rule: 'ice', cargo: '雪花', finale: 'rescue', budgets: [22, 43, 21, 62, 49] },
  { name: '长夜营地', theme: 5, feature: 'light', rule: 'night', cargo: '营灯', finale: 'order', budgets: [23, 47, 26, 62, 65] },
  { name: '北风转盘', theme: 4, feature: 'gear', rule: 'ice', cargo: '礼盒', finale: 'rescue', budgets: [24, 22, 24, 24, 22] },
  { name: '双星码头', theme: 6, feature: 'relay', rule: 'twin', cargo: '星星', finale: 'order', budgets: [20, 62, 26, 66, 35] },
  { name: '极光山巅', theme: 8, feature: 'relay', rule: 'night', cargo: '星图', finale: 'rescue', budgets: [21, 43, 24, 56, 52] },
  { name: '邮船回港', theme: 1, feature: 'gate', rule: 'belt', cargo: '信件', finale: 'rescue', budgets: [18, 61, 21, 56, 69] },
  { name: '甜点长街', theme: 4, feature: 'batch', rule: 'ice', cargo: '点心', finale: 'order', budgets: [21, 60, 20, 55, 58] },
  { name: '繁花夜市', theme: 2, feature: 'bloom', rule: 'lotus', cargo: '花环', finale: 'rescue', budgets: [24, 53, 22, 58, 52] },
  { name: '双星彩排', theme: 6, feature: 'relay', rule: 'twin', cargo: '彩旗', finale: 'rescue', budgets: [22, 62, 26, 55, 31] },
  { name: '团子归家夜', theme: 9, feature: 'finale', rule: 'twin', cargo: '灯笼', finale: 'rescue', budgets: [22, 35, 24, 43, 80] },
];

export function voyageFor(idx: number): VoyageChapter | undefined {
  if (idx < INITIAL_LEVEL_COUNT || idx >= CAMPAIGN_COUNT) return undefined;
  return VOYAGE_CHAPTERS[Math.floor((idx - INITIAL_LEVEL_COUNT) / CHAPTER_LEVELS)];
}

export function themeIndex(idx: number): number {
  return voyageFor(idx)?.theme ?? Math.floor(idx / CHAPTER_LEVELS) % CHAPTER_BLUEPRINTS.length;
}

export function chapterName(ch: number): string {
  const idx = ch * CHAPTER_LEVELS;
  if (idx >= CAMPAIGN_COUNT) return '远航 · ' + (ch + 1 - CAMPAIGN_COUNT / CHAPTER_LEVELS);
  return voyageFor(idx)?.name ?? CHAPTER_BLUEPRINTS[ch].name;
}

export const FEATURE_TIP: Record<Feature, string> = {
  gate: '浮标升起后开闸，趁空隙抓深处',
  shell: '先消团子，贝壳张开再抓宝物',
  batch: '分两批交货，提前收集也算数',
  light: '跟随移动光圈，抓萤火虫照亮全场',
  gear: '每三钩齿轮换位，看准深水缺口',
  bloom: '消除不同款团子，花开后再抓宝物',
  relay: '先消团子点亮星图，再收集宝物',
  finale: '消两组团子，抓请帖，再用双钩点灯',
};

/** 判断两条规则是否命中黑名单（无视顺序） */
function isBlacklistedPair(a: RuleId, b: RuleId): boolean {
  return RULE_PAIR_BLACKLIST.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/** 根据关卡下标生成本关章节规则（支持 0..∞ 无限关，Ch.1 无规则） */
export function rulesForLevel(idx: number): LevelRule[] {
  const ch = Math.floor(idx / CHAPTER_LEVELS);
  const p = idx % CHAPTER_LEVELS;
  if (ch === 0) return [];

  // 章内锯齿波规则强度：p=0/1/2/5 → lv1；p=3 → lv1~2；p=4/6 → lv2；p=7 → lv2~3；p=8/9 → lv3
  const lv = p <= 2 || p === 5 ? 1
    : p === 3 ? (ch >= 4 ? 2 : 1)
    : p === 4 || p === 6 ? 2
    : p === 7 ? (ch >= 5 ? 3 : 2)
    : 3;
  const boss = p === 9;

  // Ch.2~Ch.7：每章固定主打 1 条规则
  if (ch >= 1 && ch <= 6) {
    return [{ id: CHAPTER_BLUEPRINTS[ch].rules[0], lv, boss }];
  }

  // Ch.8（潮汐游园）：单规则 + 轻词条轮换
  if (ch === 7) {
    const pool = CHAPTER_BLUEPRINTS[7].rules;
    const id = pool[p % pool.length];
    return [{ id, lv, boss }];
  }

  // Ch.9（星河秘境）：全章按安全白名单双规则轮换
  if (ch === 8) {
    const pairs = CHAPTER_BLUEPRINTS[8].pairRules ?? RULE_PAIR_WHITELIST;
    const [a, b] = pairs[p % pairs.length];
    if (isBlacklistedPair(a, b)) return [{ id: a, lv, boss }];
    const secLv = p === 9 ? 2 : lv;
    return [{ id: a, lv, boss }, { id: b, lv: secLv, boss: false }];
  }

  // Ch.10（团子嘉年华）：百关巡礼，前段单规则，后段及百关 Boss 使用安全白名单双规则
  if (ch === 9) {
    if (p === 0 || p === 1 || p === 2 || p === 5) {
      const pool = CHAPTER_BLUEPRINTS[9].rules;
      return [{ id: pool[(p * 2) % pool.length], lv, boss: false }];
    }
    const pairs = CHAPTER_BLUEPRINTS[9].pairRules ?? RULE_PAIR_WHITELIST;
    const pairIdx = p === 9 ? 0 : p % pairs.length;
    const [a, b] = pairs[pairIdx];
    if (isBlacklistedPair(a, b)) return [{ id: a, lv, boss }];
    return [{ id: a, lv, boss }, { id: b, lv: p === 9 ? 2 : lv, boss: false }];
  }

  const chapter = voyageFor(idx);
  if (chapter) {
    if (idx === 499 || (idx < 110 && p !== 8)) return [];
    if (idx === 179 || idx === 479) return [{ id: 'lotus', lv: 2, boss: false }];
    if (idx === 488) return [{ id: 'lotus', lv: 3, boss: false }];
    // 教学只展示新机关；追光本身需要夜幕。
    if (idx === 491) return [{ id: 'night', lv: 2, boss: false }];
    if (chapter.feature !== 'light' && (p === 0 || p === 5)) return [];
    return [{ id: chapter.rule, lv: boss ? 3 : lv, boss }];
  }

  // 第 501 关起保留原索引的确定性无限巡回
  const rng = seededRandom(hashStr(`rules-v2-${idx}`));
  if (p === 0 || p === 5) {
    const id = RULE_IDS[Math.floor(rng() * RULE_IDS.length)];
    return [{ id, lv: 1, boss: false }];
  }
  const usePair = p === 9 || rng() < 0.55;
  if (!usePair) {
    const id = RULE_IDS[Math.floor(rng() * RULE_IDS.length)];
    return [{ id, lv, boss }];
  }
  const [a, b] = RULE_PAIR_WHITELIST[Math.floor(rng() * RULE_PAIR_WHITELIST.length)];
  if (isBlacklistedPair(a, b)) return [{ id: a, lv, boss }];
  return [{ id: a, lv, boss }, { id: b, lv: p === 9 ? 2 : Math.max(1, lv - (p >= 6 ? 1 : 0)), boss: false }];
}

/** 订单行：指定款要消除几组 */
export interface OrderLine { id: DollId; n: number }

/**
 * 关卡目标：
 *  - groups 消除 n 组；score 拿到 n 分
 *  - order  订单：指定的几款各消除若干组，共 n 组（order 明细在每局开始时按本局配比生成）
 *  - combo  打出 n 连击（连击时间窗内连着消除 n 次）
 *  - rescue 寻宝：把深水区 n 只大礼盒钩上来
 */
export interface LevelGoal { type: 'groups' | 'score' | 'order' | 'combo' | 'rescue'; n: number; order?: OrderLine[] }

/** 关卡类型（缺省表示普通关） */
export type LevelKind = 'normal' | 'breather' | 'hard' | 'boss';

/** 关卡配置 */
export interface LevelDef {
  feature?: Feature;
  cargo?: string;
  /** 结算前顺序接力，后续阶段共享剩余预算。 */
  stages?: { goal: LevelGoal; cargo: string; twin?: boolean }[];
  goal: LevelGoal;
  time: number;
  /** 限钩模式总钩数（与关卡目标正交；未设置表示普通限时关） */
  hookLimit?: number;
  swing: number;
  tip?: string;
  /** 关卡类型：Boss 关 / 困难关 / 喘息关（缺省为普通关） */
  kind?: LevelKind;
  dolls: Partial<Record<DollId, number>>;
  rocks: number;
  puffers: number;
  stars: number;
  wilds: number;
  /** 弹弹泡个数：钩子碰到会被弹回去（不占槽位，清障锤能敲掉） */
  bubbles?: number;
  /** 蜂蜜团子只数：钩上来时粘住旁边一只一起上来 */
  honey?: number;
  /** 磁铁团子只数：抓起时把池里最近的同款吸到浅水区 */
  magnets?: number;
  /** 丝带双胞胎个数：池内单实体（半径 +4px、重量 ×1.35），入槽结算为 2 只同款 */
  twinPairs?: number;
  /** 变脸/害羞团子个数：基础 3 倍数池外额外红利位，定时切换两套形态 */
  morphs?: number;
  /** 订单干扰：订单外的团子多 1 组，平时偏爱浅水区（槽位吃紧时仍以上浮辅助为准） */
  distract?: boolean;
  /** 本局生效的章节规则（由 buildLevel 按 LEVEL_RULES 填入；LEVELS 模板里不写） */
  rules?: LevelRule[];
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
const SET5_BOSS: DollSet = { cat: 6, rabbit: 6, bear: 3, strawberry: 6, shiba: 6 };
const SET5_RESCUE: DollSet = { cat: 6, rabbit: 3, bear: 3, strawberry: 3, shiba: 3 };
/** 初次打捞保留四款、五组，给深水目标留出可见的下钩路线。 */
const SET4_RESCUE: DollSet = { cat: 6, rabbit: 3, bear: 3, strawberry: 3 };
const SET6_SCORE: DollSet = { cat: 3, rabbit: 3, bear: 3, strawberry: 6, shiba: 9, unicorn: 6 };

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
 * 10 章团子名单（每 10 关一章）：均匀铺排全部 39 款团子。
 * 第 1 章 6 款基础团子；第 2~10 章每章 8~10 款（含 3~4 款本章首发 + 4~6 款老面孔），
 * 保证每章至少 3 款普通、2 款稀有、1 款传说，且每章抽满 6 款均满足 CIE Lab ΔE >= 20 防撞色。
 */
export const CHAPTER_ROSTERS: DollId[][] = [
  ['cat', 'rabbit', 'bear', 'strawberry', 'shiba', 'unicorn'],
  ['cat', 'rabbit', 'strawberry', 'unicorn', 'sheep', 'blueberry', 'avocado', 'tomato'],
  ['cat', 'rabbit', 'blueberry', 'tomato', 'lotus', 'pig', 'octopus', 'watermelon'],
  ['cat', 'shiba', 'blueberry', 'tomato', 'tangyuan', 'cucumber', 'donut', 'pomegranate'],
  ['cat', 'pig', 'cucumber', 'tomato', 'donut', 'watermelon', 'carrot', 'cookie', 'chocolate', 'melon'],
  ['bear', 'sheep', 'blueberry', 'tomato', 'unicorn', 'pumpkin', 'eggplant', 'corn', 'chestnut'],
  ['cat', 'rabbit', 'octopus', 'chestnut', 'unicorn', 'melon', 'mouse', 'potato', 'pineapple', 'coconut'],
  ['bear', 'lotus', 'pumpkin', 'shiba', 'blueberry', 'tomato', 'unicorn', 'matcha', 'kiwi', 'durian'],
  ['rabbit', 'cucumber', 'blueberry', 'corn', 'unicorn', 'onion', 'persimmon', 'octopus2'],
  ['cat', 'sheep', 'lotus', 'persimmon', 'blueberry', 'octopus2', 'unicorn', 'broccoli', 'mushroom', 'cheese'],
];
/** 关卡所在章节（团子名单从第 101 关起按 10 章巡回） */
const chapterOfLevel = (idx: number): number => Math.floor(idx / CHAPTER_LEVELS) % CHAPTER_ROSTERS.length;
/** 第 idx 关可以出现的团子 */
export const rosterOf = (idx: number): DollId[] => CHAPTER_ROSTERS[chapterOfLevel(idx)];
/** 第 idx 关所在章节新登场的团子（101 关起不再有新登场款） */
export const newDollsOf = (idx: number): DollId[] => {
  const ch = Math.floor(idx / CHAPTER_LEVELS);
  if (ch >= CHAPTER_ROSTERS.length) return [];
  const seen = CHAPTER_ROSTERS.slice(0, ch).flat();
  return CHAPTER_ROSTERS[ch].filter(id => !seen.includes(id));
};

/**
 * 按配比模板随机出本局的团子配比：每个稀有度的款数与总组数不变（所以总分、富余组数都不变），
 * 具体是哪几款、每款几组每局随机；每款数量恒为 3 的倍数。
 * roster 限定可选的团子（本章名单），prefer 里的款优先入选（章节头两关让新团子先露面）。
 */
function dollRolls(tpl: DollSet, roster: DollId[], prefer: DollId[]) {
  // 每个稀有度要几款、几组，以及本章名单里这个稀有度的候选
  const tiers = RARITIES.map(rarity => {
    const tier = DOLL_IDS.filter(id => ITEMS[id].rarity === rarity);
    return {
      kinds: tier.filter(id => (tpl[id] ?? 0) > 0).length,
      groups: tier.reduce((sum, id) => sum + Math.floor((tpl[id] ?? 0) / 3), 0),
      pool: roster.filter(id => ITEMS[id].rarity === rarity),
    };
  }).filter(t => t.kinds > 0);
  // 拼出整局的全部款式组合（每章名单 ≤10 款，最多几百种，直接枚举）
  const full = tiers.reduce<DollId[][][]>(
    (acc, { kinds, pool }) => acc.flatMap(a => combosOf(pool, kinds).map(c => [...a, c])), [[]]);
  // 1) 同屏避免撞色：只留两两色差都达标的组合；一个都没有就留最分得清的那几种
  const scored = full.map(c => ({ c, d: minColorDiff(c.flat()), p: c.flat().filter(id => prefer.includes(id)).length }));
  const best = Math.max(...scored.map(s => s.d));
  const apart = scored.filter(s => s.d >= Math.min(COLOR_DIFF_MIN, best - 1e-6));
  // 2) 在不撞色的前提下，优先款（本章新团子）放得越多越好，再从中随机挑一组
  const most = Math.max(...apart.map(s => s.p));
  return { tiers, good: apart.filter(s => s.p === most) };
}

export function rollDolls(tpl: DollSet, rng: Rng, roster: DollId[] = DOLL_IDS, prefer: DollId[] = []): DollSet {
  const { tiers, good } = dollRolls(tpl, roster, prefer);
  const chosen = good[Math.floor(rng() * good.length)].c;
  return tiers.reduce<DollSet>((out, { kinds, groups }, ti) => {
    // 每款先给 1 组，余下的逐组随机分给还没到上限的款
    const picked = chosen[ti];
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

/** Ch.1 手调教学关卡（第 1~10 关，新手心流保护期；第 7 关为限钩教学关） */
export const HANDCRAFTED_LEVELS: LevelDef[] = [
  { goal: { type: 'groups', n: 3 },  time: 45, swing: 1.5,
    dolls: SET3, rocks: 0, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 3 },  time: 50, swing: 1.55, tip: '新朋友：石头很重，拉上来很慢',
    dolls: SET3, rocks: 2, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'groups', n: 4 },  time: 62, swing: 1.6, tip: '7 秒内连着消除就是连击，x3 进入狂热',
    dolls: SET3_BERRY, rocks: 1, puffers: 0, stars: 1, wilds: 0 },
  { goal: { type: 'score', n: 700 }, time: 52, swing: 1.65, tip: '小心红色炸弹团子，钩到会爆炸',
    dolls: SET4, rocks: 2, puffers: 1, stars: 1, wilds: 1 },
  { goal: { type: 'groups', n: 4 },  time: 55, swing: 1.7, tip: '团子变成 5 款了，槽位要省着用',
    dolls: SET5, rocks: 2, puffers: 1, stars: 1, wilds: 3 },
  { goal: { type: 'score', n: 800 }, time: 58, swing: 1.75, tip: '火龙果超值 500 分，但很重哦',
    dolls: SET5_UNICORN, rocks: 2, puffers: 1, stars: 1, wilds: 3 },
  { goal: { type: 'groups', n: 4 },  time: 58, hookLimit: 20, swing: 1.8, tip: '不限时，先补成对的团子，彩虹能当第三只',
    dolls: SET5, rocks: 2, puffers: 1, stars: 1, wilds: 2 },
  { goal: { type: 'score', n: 1000 }, time: 62, swing: 1.85, tip: '流水小湾在前方，瞄准高分团子',
    dolls: SET5_UNICORN, rocks: 3, puffers: 2, stars: 1, wilds: 3 },
  { goal: { type: 'groups', n: 5 },  time: 60, swing: 1.72, tip: '先找出团子间的空隙，试试抓深处的同款',
    dolls: SET4, rocks: 2, puffers: 1, stars: 1, wilds: 2 },
  { goal: { type: 'groups', n: 6 },  time: 64, swing: 1.92, kind: 'boss', tip: '先抓槽中已有的款，彩虹能补成第三只',
    dolls: SET5_BOSS, rocks: 3, puffers: 2, stars: 2, wilds: 3 },
];

/** 订单关的订单总组数 / 连击关要打出的连击数 */
const ORDER_GOAL = 4;
const COMBO_GOAL = 3;

/** 夹紧障碍物总数上限（普通关 <= 7，Boss 关 <= 9） */
function capObstacles(rocks: number, puffers: number, bubbles: number, boss: boolean): { rocks: number; puffers: number; bubbles: number } {
  const limit = boss ? 9 : 7;
  let r = rocks, p = puffers, b = bubbles;
  while (r + p + b > limit) {
    if (b > 1) b--;
    else if (p > 1) p--;
    else if (r > 0) r--;
    else if (b > 0) b--;
    else break;
  }
  return { rocks: r, puffers: p, bubbles: b };
}

/** 风铃邮港，先教等闸，再叠加订单、限钩和水道。 */
const PORT: [LevelGoal['type'], number, number, number, string][] = [
  ['rescue', 1, 55, 0, '闸门常开，抓起深水里的信封'],
  ['rescue', 2, 60, 0, '浮标抬起后响铃，开闸持续三秒'],
  ['groups', 4, 55, 0, '闭闸时先凑对，开闸后抓彩虹'],
  ['rescue', 2, 55, 19, '碰到闭闸退还一钩，可以慢慢等'],
  ['order', 4, 47, 0, '深水区的订单，等绿灯再出手'],
  ['rescue', 2, 55, 0, '常开闸，抓起两份靠岸礼物'],
  ['rescue', 2, 61, 0, '两岸交替开闸，左右各取一封'],
  ['order', 4, 60, 22, '先清浅层，再等开闸交付订单'],
  ['rescue', 3, 57, 0, '看准流水空隙，取回三封信'],
  ['rescue', 2, 60, 0, '先取两封信，再捞邮戳建邮局'],
];

function portLevel(pos: number): LevelDef {
  const [type, n, time, hookLimit, tip] = PORT[pos];
  return {
    feature: 'gate', cargo: pos === 5 ? '礼盒' : '信件', goal: { type, n }, time, hookLimit, tip,
    kind: pos === 9 ? 'boss' : pos === 4 || pos === 8 ? 'hard' : pos % 5 === 0 ? 'breather' : undefined,
    dolls: { ...(pos === 0 ? SET4_RESCUE : type === 'rescue' ? SET5_RESCUE : SET5) }, swing: 1.62 + pos * .04,
    rocks: pos % 5 === 0 ? 0 : 1, puffers: pos < 3 ? 0 : 1, stars: 1, wilds: 2,
    stages: pos === 9 ? [{ goal: { type: 'rescue', n: 1 }, cargo: '邮戳' }] : undefined,
  };
}

/** 各章以教学、限钩、难关和章末作锚点。其余站轮换目标，按机关控制障碍与预算。 */
function voyageLevel(idx: number, chapter: VoyageChapter): LevelDef {
  const pos = idx % CHAPTER_LEVELS;
  if (!chapter.budgets) return portLevel(pos);
  const variant = Math.floor(idx / CHAPTER_LEVELS) % 5;
  const boss = pos === 9;
  const easy = pos === 0 || pos === 5;
  const hard = pos === 4 || pos === 8;
  const feature = chapter.feature === 'finale' && !boss
    ? (['gate', 'light', 'batch', 'gear', 'bloom', 'shell', 'batch', 'gate', 'relay'] as Feature[])[pos]
    : chapter.feature;
  const lessons: Record<Feature, LevelGoal['type']> = {
    gate: 'rescue', shell: 'rescue', batch: 'order', light: 'groups',
    gear: 'rescue', bloom: 'rescue', relay: 'groups', finale: 'groups',
  };
  const rota: LevelGoal['type'][] = ['order', 'groups', 'rescue', 'score', 'combo'];
  const types: LevelGoal['type'][] = [
    lessons[feature], rota[variant], variant % 2 ? 'order' : 'score',
    (['rescue', 'groups', 'order'] as const)[variant % 3], lessons[feature],
    variant % 2 ? 'score' : 'groups', rota[(variant + 2) % 5], variant % 2 ? 'groups' : 'rescue',
    variant % 2 ? 'score' : 'order', chapter.finale,
  ];
  const type = idx === 267 ? 'rescue' : types[pos];
  const counts = {
    groups: easy ? 4 : boss ? 6 : 5, score: easy ? 900 : hard ? 1500 : 1200,
    order: easy ? 3 : hard || boss ? 5 : 4, combo: 3, rescue: easy ? 1 : hard || boss || pos === 7 ? 3 : 2,
  };
  const limited = pos === 3 || pos === 7 || (feature === 'gear' && type !== 'score' && type !== 'combo');
  const lv: LevelDef = {
    feature, cargo: chapter.cargo, goal: { type, n: counts[type] },
    kind: boss ? 'boss' : easy ? 'breather' : hard ? 'hard' : undefined,
    swing: 1.72 + variant * .035 + (hard || boss ? .23 : easy ? 0 : .12),
    dolls: { ...(type === 'score' ? SET6_SCORE : type === 'rescue' ? SET5_RESCUE : easy ? SET4 : SET5_BOSS) },
    time: boss ? 68 : hard ? 62 : easy ? 51 : 58,
    hookLimit: limited ? (pos === 7 || boss ? 26 : 24) : undefined,
    rocks: easy ? 1 : 2, puffers: easy ? 0 : hard || boss ? 2 : 1, bubbles: variant === 1 ? 2 : 0,
    magnets: pos === 1 ? 2 : 0, honey: pos === 6 ? 1 : 0, twinPairs: pos === 5 ? 1 : 0,
    stars: 1, wilds: easy || type === 'combo' ? 2 : 1, tip: FEATURE_TIP[feature],
  };
  if (easy && type === 'rescue' && !limited) {
    lv.dolls = { ...SET4_RESCUE };
    lv.time = 57;
  }
  // 休整关与双钩积分关的失败主要来自满槽，减少同时出现的款式。
  if (type === 'score' && (easy || (!hard && chapter.rule === 'twin'))) {
    lv.dolls = { ...SET5_UNICORN, cat: 3, unicorn: 6 };
  }
  if (type === 'order' && chapter.rule === 'belt' && pos === 2) {
    lv.wilds = 2;
    if (limited) lv.hookLimit = 27;
    else lv.time = 65;
  }
  if (feature === 'batch' && type === 'order') {
    lv.goal.n = easy ? 3 : 4;
    lv.tip = '先交第一批，再补第二批，提前凑齐也算';
  }
  if ((feature === 'relay' || feature === 'batch') && type === 'rescue') {
    lv.goal = { type: feature === 'batch' ? 'order' : 'groups', n: 2 };
    lv.stages = [{ goal: { type: 'rescue', n: 2 }, cargo: chapter.cargo }];
  }
  // 遮挡和深水目标同时存在时，少取一件，比反复延长倒计时更利于规划。
  if (type === 'rescue' && (chapter.rule === 'lotus' || idx === 114 || idx === 269)) {
    lv.goal.n = Math.min(2, lv.goal.n);
    lv.rocks = 1;
    lv.puffers = 1;
  }
  // 幕布小径首次叠加荷叶和闸门，只需取回一张票。
  if (idx === 271) lv.goal.n = 1;
  if (type === 'order' && (chapter.rule === 'lotus' || chapter.rule === 'night' || idx === 348)) {
    lv.goal.n = Math.min(4, lv.goal.n);
    lv.time += 6;
    lv.wilds = 2;
  }
  if (idx === 149) {
    lv.goal.n = 2;
    lv.cargo = '信件';
    lv.tip = '等绿灯取回两封信，再捞灯芯';
    lv.stages = [{ goal: { type: 'rescue', n: 1 }, cargo: '灯芯' }];
  }
  // 章末的一次性接力，复用原池中的团子与订单计数。
  if ([159, 199, 309, 349, 399, 429, 459].includes(idx)) {
    lv.goal.n = 2;
    lv.stages = [{ goal: { type: 'rescue', n: 1 }, cargo: chapter.cargo }];
  }
  if (idx === 499) {
    lv.dolls = { ...SET6 };
    lv.goal = { type: 'groups', n: 2 };
    lv.stages = [
      { goal: { type: 'rescue', n: 1 }, cargo: '请帖' },
      { goal: { type: 'rescue', n: 2 }, cargo: '灯笼', twin: true },
    ];
  }
  const anchor = [3, 4, 7, 8, 9].indexOf(pos);
  const budget = chapter.budgets[anchor];
  if (budget !== undefined) {
    if (limited) lv.hookLimit = budget;
    else lv.time = budget;
  }
  // 追光下用两张门票保留找目标的余量。
  if (idx === 267) lv.goal.n = 2;
  // 双钩的并行抓取会同时增加连击机会和满槽风险。
  if (chapter.rule === 'twin' && type === 'combo' && feature !== 'light' && !boss) lv.time = 27;
  if (idx === 396 || idx === 438) lv.wilds = 2;
  if (idx === 262) lv.time = 68;
  // 萤火座席的休整关在暗场多给一次补对机会。
  if (idx === 265) lv.wilds = 3;
  // 齿轮的空钩可换位，普通关按打捞和消组分别控制可用钩数。
  if (feature === 'gear' && (pos === 1 || pos === 6) && limited) {
    if (type === 'rescue') lv.hookLimit = 21;
    if (type === 'groups') lv.hookLimit = 19;
  }
  if (lv.stages && !['finale', 'gate'].includes(feature)) {
    lv.tip = (lv.goal.type === 'order' ? '先交订单，再取回' : lv.goal.type === 'groups' ? '先消团子，再取回' : '分两轮打捞') + chapter.cargo;
  } else if (!lv.stages && (
    ((feature === 'bloom' || feature === 'shell') && type !== 'rescue') ||
    (feature === 'batch' && type !== 'order') || feature === 'relay'
  )) {
    lv.tip = type === 'score' ? '连续消除可以提高得分' : '优先消除槽里已有的款式';
  }
  return lv;
}

/** 单关数值微调：在模板上做最小改动，让模拟胜率落进目标区间（由 tools/balance-sim.ts 验证） */
export interface LevelTune {
  time?: number;
  hooks?: number;
  wilds?: number;
  /** 少一款团子，数量按三只一组分给其他款，总组数不变 */
  fewerKind?: boolean;
  goal?: number;
  obstacles?: number;
}

export const LEVEL_TUNE: Partial<Record<number, LevelTune>> = {
  6: { goal: -1 }, // 第 7 关
  12: { goal: -1, wilds: 3 }, // 第 13 关
  13: { time: 12, wilds: 1 }, // 第 14 关
  14: { fewerKind: true, wilds: 1 }, // 第 15 关
  17: { fewerKind: true }, // 第 18 关
  18: { obstacles: -2 }, // 第 19 关
  19: { fewerKind: true, wilds: 1 }, // 第 20 关
  21: { wilds: 2, time: 7 }, // 第 22 关
  22: { fewerKind: true, wilds: 2 }, // 第 23 关
  23: { fewerKind: true, hooks: 4 }, // 第 24 关
  24: { fewerKind: true, time: 12, wilds: 2 }, // 第 25 关
  26: { fewerKind: true }, // 第 27 关
  27: { fewerKind: true }, // 第 28 关
  28: { fewerKind: true, wilds: 2, time: 7 }, // 第 29 关
  29: { goal: -1 }, // 第 30 关
  31: { wilds: 2 }, // 第 32 关
  33: { time: 12 }, // 第 34 关
  34: { time: 12, wilds: 1 }, // 第 35 关
  38: { time: 18 }, // 第 39 关
  39: { time: 11 }, // 第 40 关
  44: { fewerKind: true, wilds: 1 }, // 第 45 关
  48: { fewerKind: true, wilds: 1 }, // 第 49 关
  49: { fewerKind: true, wilds: 1 }, // 第 50 关
  51: { wilds: 2 }, // 第 52 关
  52: { fewerKind: true }, // 第 53 关
  53: { time: 10, wilds: 1 }, // 第 54 关
  54: { fewerKind: true, time: 12, obstacles: -2 }, // 第 55 关
  58: { fewerKind: true, goal: -1, wilds: 1, time: 12, obstacles: -2 }, // 第 59 关
  59: { goal: -1, time: 12 }, // 第 60 关
  69: { wilds: 1 }, // 第 70 关
  71: { time: 17, wilds: 3 }, // 第 72 关
  77: { hooks: 2 }, // 第 78 关
  78: { wilds: 1 }, // 第 79 关
  82: { wilds: 3, obstacles: -2 }, // 第 83 关
  86: { wilds: 1 }, // 第 87 关
  88: { goal: -1, time: 8 }, // 第 89 关
  89: { fewerKind: true }, // 第 90 关
  92: { goal: -1, wilds: 2, time: 5 }, // 第 93 关
  94: { time: 6 }, // 第 95 关
  96: { fewerKind: true, wilds: 1 }, // 第 97 关
  98: { fewerKind: true, goal: -1, wilds: 1, time: 12, obstacles: -2 }, // 第 99 关
  99: { fewerKind: true, time: 6 }, // 第 100 关
};

function tuneLevel(lv: LevelDef, t: LevelTune): LevelDef {
  const dolls = { ...lv.dolls };
  const ids = DOLL_IDS.filter(id => dolls[id]);
  if (t.fewerKind && ids.length > 3) {
    const drop = [...ids].sort((a, b) => (dolls[a] ?? 0) - (dolls[b] ?? 0) || ITEMS[b].weight - ITEMS[a].weight)[0];
    const rest = ids.filter(id => id !== drop);
    Array.from({ length: Math.ceil((dolls[drop] ?? 0) / 3) }).forEach((_, i) => {
      const id = rest[i % rest.length];
      dolls[id] = (dolls[id] ?? 0) + 3;
    });
    delete dolls[drop];
  }
  let less = -(t.obstacles ?? 0);
  let { rocks, puffers } = lv;
  let bubbles = lv.bubbles;
  while (less > 0 && rocks + puffers + (bubbles ?? 0) > 0) {
    if (bubbles) bubbles--;
    else if (puffers > rocks || !rocks) puffers--;
    else rocks--;
    less--;
  }
  const hookLimited = (lv.hookLimit ?? 0) > 0;
  return {
    ...lv, dolls, rocks, puffers, ...(bubbles !== undefined ? { bubbles } : {}),
    time: lv.time + (hookLimited ? 0 : t.time ?? 0),
    ...(hookLimited ? { hookLimit: (lv.hookLimit ?? 0) + (t.hooks ?? 0) } : {}),
    wilds: lv.wilds + (t.wilds ?? 0),
    goal: t.goal && lv.goal.type !== 'combo' ? { ...lv.goal, n: lv.goal.n + t.goal } : lv.goal,
  };
}

export function getLevelDef(idx: number): LevelDef {
  const tune = LEVEL_TUNE[idx];
  return tune ? tuneLevel(templateLevel(idx), tune) : templateLevel(idx);
}

function templateLevel(idx: number): LevelDef {
  const chapter = voyageFor(idx);
  if (chapter) return voyageLevel(idx, chapter);
  if (idx < HANDCRAFTED_LEVELS.length) {
    const h = HANDCRAFTED_LEVELS[idx];
    return { ...h, goal: { ...h.goal }, dolls: { ...h.dolls } };
  }
  const n = idx + 1;
  const ch = Math.floor(idx / CHAPTER_LEVELS);
  const p = idx % CHAPTER_LEVELS;
  const isEndless = idx >= CAMPAIGN_COUNT;
  const rng = isEndless ? seededRandom(hashStr(`level-v2-${idx}`)) : null;

  const chProg = Math.min(4, Math.floor((ch - 1) / 2));
  const isBoss = p === 9;
  const isBreather = p === 0 || p === 5;
  const isHard = p === 4 || p === 8;

  const rules = rulesForLevel(idx);
  const hasVortex = rules.some(r => r.id === 'vortex');
  const hasLotus = rules.some(r => r.id === 'lotus');
  const hasTwin = rules.some(r => r.id === 'twin');
  const hasIce = rules.some(r => r.id === 'ice');
  const hasBelt = rules.some(r => r.id === 'belt');
  const hasNight = rules.some(r => r.id === 'night');

  const rawSwing = 1.78 + Math.min(0.26, (ch - 1) * 0.028) + p * 0.008
    + (isBreather ? -0.05 : isHard ? 0.02 : isBoss ? 0.04 : 0)
    + (hasVortex ? -0.10 : 0)
    + (rng ? (rng() - 0.5) * 0.04 : 0);
  const swing = Math.min(2.15, +rawSwing.toFixed(2));

  const baseRocks = isBreather ? Math.min(2, 1 + Math.floor(chProg / 2))
    : isBoss ? Math.min(5, 3 + Math.floor(chProg / 2))
    : isHard ? Math.min(4, 2 + Math.ceil(chProg / 2))
    : Math.min(4, 2 + Math.floor(chProg / 2));
  const basePuffers = isBreather ? (chProg >= 2 ? 1 : 0)
    : isBoss ? Math.min(3, 1 + Math.ceil(chProg / 2))
    : isHard ? Math.min(2, 1 + Math.floor(chProg / 2))
    : Math.min(2, 1 + Math.floor(chProg / 3));
  const baseBubbles = n >= 22 && !isBreather ? (isBoss && chProg >= 3 ? 2 : 1) : 0;
  const beltTutorial = ch === 1 && p < 4;
  const obs = capObstacles(beltTutorial && !isBreather ? baseRocks - 1 : baseRocks,
    beltTutorial && p === 1 ? 0 : basePuffers, baseBubbles, isBoss);

  const stars = ch >= 3 ? 2 : 1;
  const honey = n >= 11 ? (isBoss || n === 11 ? 1 : 2) : 0;
  const magnets = n >= 41 && !isBoss ? 2 : 0;
  const twinPairs = n >= 26 ? (isBoss ? 1 : 2) : 0;
  const morphs = n >= 52 ? (isBoss ? 1 : isHard ? 1 : 2) : 0;

  const tips: Record<number, string> = {
    11: '蜂蜜团子会粘住旁边一只一起上来',
    13: '订单关：只有订单上的团子才算数',
    14: '寻宝关：把深水区的大礼盒钩上来，不占槽位',
    17: '连击关：7 秒内连着消除才算连击',
    22: '小心弹弹泡，钩子碰到会被弹回去',
    26: '丝带双胞胎：一钩拉起两只同款团子',
    41: '磁铁团子：抓起时把同款吸上来',
    43: '订单外的团子爱往上游，别被骗了',
    52: '变脸团子：会定时变身，钩中瞬间锁定形态',
  };
  const tip = tips[n] ?? (isBoss ? 'Boss 关：抓紧节奏突破强敌' : isBreather ? '喘口气：这关轻松一点' : undefined);
  const shared = {
    swing,
    ...obs,
    stars,
    honey,
    magnets,
    twinPairs,
    morphs,
    ...(tip ? { tip } : {}),
  };

  if (p === 0) {
    return { ...shared, goal: { type: 'groups', n: 5 }, time: 50, kind: 'breather', dolls: SET4, wilds: ch >= 8 ? 1 : 2 };
  }
  if (p === 1) {
    const useVortexSet = hasVortex;
    const useSixLow = ch < 4 && !useVortexSet && hasIce;
    const dolls = (ch >= 4 && !useVortexSet) || useSixLow ? SET6 : SET5_UNICORN;
    const scoreGoal = ch >= 4 && !useVortexSet ? 1300 : useSixLow ? 1200 : 1100;
    const baseTime = hasTwin && hasLotus ? 52 : ch >= 4 && !useVortexSet ? 53 : useVortexSet ? (hasLotus ? 56 : ch >= 6 ? 51 : 48) : 45;
    return { ...shared, goal: { type: 'score', n: scoreGoal }, time: idx === 21 ? 48 : baseTime, dolls, wilds: hasTwin && hasLotus ? 2 : 1 };
  }
  if (p === 2) {
    if (rng && rng() < 0.35) {
      return {
        ...shared, goal: { type: 'score', n: hasTwin ? 1100 : 1300 }, time: 56,
        dolls: hasTwin ? SET5_UNICORN : SET6, wilds: 1,
      };
    }
    const beltLotusDistract = n >= 42 && hasBelt && hasLotus;
    const t = n >= 42 ? (hasLotus || hasVortex ? 67 : 65) : (hasVortex ? 64 : 61);
    return {
      ...shared, goal: { type: 'order', n: ORDER_GOAL }, time: t, dolls: SET5,
      wilds: beltLotusDistract ? 2 : n >= 42 ? 1 : 0,
      ...(n >= 42 && !beltLotusDistract ? { distract: true } : {}),
    };
  }
  if (p === 3) {
    const rescueObs = { ...obs, rocks: Math.min(obs.rocks, 2), bubbles: Math.min(obs.bubbles, 1) };
    // Ch.2 第 14 关 (idx=13) 首次寻宝；偶数索引章轮换限钩，奇数索引章出寻宝
    const format = rng ? Math.floor(rng() * 3) : ch % 2 === 1 ? 0 : ch >= 4 && ch % 4 === 0 ? 1 : 2;
    if (format === 0) {
      const nRescue = ch >= 5 ? 3 : 2;
      const t = nRescue === 2 ? (hasBelt ? 53 : hasIce ? 57 : 54) : hasTwin ? 50 : (hasLotus || hasBelt ? 57 : 60);
      const dolls = idx === 13 || nRescue === 3 ? SET5_RESCUE : SET5;
      return { ...shared, ...rescueObs, goal: { type: 'rescue', n: nRescue }, time: t, dolls, wilds: 1 };
    }
    if (format === 1) {
      return { ...shared, goal: { type: 'order', n: ORDER_GOAL }, time: 62, hookLimit: hasVortex ? 18 : 20, dolls: SET5, wilds: 1 };
    }
    return { ...shared, goal: { type: 'groups', n: 5 }, time: 60, hookLimit: 22, dolls: ch >= 3 ? SET6 : SET5, wilds: 1 };
  }
  if (p === 4) {
    const useOrder = rng ? rng() < 0.5 : ch % 2 === 1;
    if (useOrder) {
      const t = hasTwin ? (hasLotus ? 46 : 52)
        : hasIce && hasLotus ? 62
        : hasIce && hasNight ? 59
        : hasIce ? (ch < 5 ? 51 : 55)
        : hasVortex ? 66
        : hasLotus ? 59
        : ch < 8 && !hasBelt ? 56 : 59;
      return {
        ...shared, goal: { type: 'order', n: 5 }, time: t, kind: 'hard', dolls: SET6, wilds: hasTwin ? 0 : 1,
      };
    }
    const g6Wilds = ch >= 10 && (hasIce || (hasTwin && !hasLotus)) ? 0 : 1;
    return { ...shared, goal: { type: 'groups', n: 6 }, time: hasVortex ? 60 : hasIce || hasTwin ? 53 : 56, kind: 'hard', dolls: SET6, wilds: g6Wilds };
  }
  if (p === 5) {
    const useScore = rng ? rng() < 0.45 : ch % 2 === 0;
    if (useScore) {
      return { ...shared, goal: { type: 'score', n: 1000 }, time: 50, kind: 'breather', dolls: SET5_UNICORN, wilds: 2 };
    }
    return { ...shared, goal: { type: 'groups', n: 5 }, time: 50, kind: 'breather', dolls: SET4, wilds: 2 };
  }
  if (p === 6) {
    const useOrder = rng ? rng() < 0.5 : ch % 2 === 0;
    if (useOrder) {
      const t = hasTwin ? 50 : hasVortex ? 62 : 61;
      return { ...shared, goal: { type: 'order', n: ORDER_GOAL }, time: t, dolls: hasTwin ? SET5 : SET5_EASY, wilds: hasTwin ? 0 : 1 };
    }
    return { ...shared, goal: { type: 'combo', n: COMBO_GOAL }, time: hasIce ? 56 : 61, dolls: hasIce ? SET6 : SET5_UNICORN, wilds: 2 };
  }
  if (p === 7) {
    const rescueObs = { ...obs, rocks: Math.min(obs.rocks, 2), bubbles: Math.min(obs.bubbles, 1) };
    // 高阶轮换：限钩、寻宝与「寻宝 + 限钩」正交叠加（钩数按最低理论钩数额外留足 >= 25% 容错）
    if (ch % 2 === 1) {
      if (ch === 1 || ch % 4 === 1) {
        const hl = hasLotus && hasVortex ? 24 : 22;
        return { ...shared, goal: { type: 'groups', n: 5 }, time: 60, hookLimit: hl, dolls: hasLotus && hasVortex ? SET5_EASY : SET6, wilds: 1 };
      }
      const nRescue = ch >= 5 ? 3 : 2;
      const hl = nRescue === 2 ? 17 : hasVortex && !hasLotus ? 16 : (hasTwin || (hasIce && ch >= 10) ? 24 : hasLotus && hasVortex ? 18 : 19);
      return { ...shared, ...rescueObs, goal: { type: 'rescue', n: nRescue }, time: 62, hookLimit: hl, dolls: SET5_RESCUE, wilds: 1 };
    }
    const nRescue = ch >= 4 ? 3 : 2;
    const hookLimit = ch >= 4 ? (hasVortex && !hasLotus ? 16 : hasTwin || (hasIce && ch >= 10) ? 24 : 18) : undefined;
    const t = nRescue === 2 ? 58 : hasTwin && !hookLimit ? 52 : 62;
    return { ...shared, ...rescueObs, goal: { type: 'rescue', n: nRescue }, time: t, ...(hookLimit ? { hookLimit } : {}), dolls: SET5_RESCUE, wilds: 1 };
  }
  if (p === 8) {
    const useOrder = rng ? rng() < 0.45 : ch % 2 === 0;
    if (useOrder) {
      const t = hasTwin ? (hasLotus ? 46 : 52)
        : hasIce && hasLotus ? 62
        : hasIce && hasNight ? 59
        : hasIce ? (ch < 5 ? 51 : 55)
        : hasVortex ? 66
        : hasLotus ? (idx === 28 ? 63 : 59)
        : ch < 8 && !hasBelt ? 56 : 59;
      return {
        ...shared, goal: { type: 'order', n: 5 }, time: t, kind: 'hard', dolls: SET6, wilds: hasTwin ? 0 : 1,
      };
    }
    return { ...shared, goal: { type: 'score', n: ch === 7 ? 1840 : 1800 }, time: ch === 7 || (hasIce && !hasLotus && !hasBelt) ? 45 : hasVortex ? 54 : 46, kind: 'hard', dolls: SET6_SCORE, wilds: 1 };
  }
  // p === 9: Boss 关
  const bossDolls = (hasVortex || (hasLotus && !hasIce)) && !hasTwin ? SET5_BOSS : SET6;
  const bossWilds = idx === 29 ? 2 : hasLotus && hasVortex ? 2 : hasVortex || (hasLotus && !hasTwin) || (hasTwin && !hasIce) ? 1 : 0;
  const bossTime = hasLotus && hasVortex ? 68
    : hasLotus && hasBelt ? 62
    : hasLotus && hasIce ? 60
    : hasLotus ? 62
    : hasIce ? 59
    : hasVortex ? 57
    : hasTwin ? 61
    : 58;
  const bossObs = hasLotus && hasVortex
    ? { ...obs, rocks: Math.min(obs.rocks, 3), puffers: Math.min(obs.puffers, 2), bubbles: Math.min(obs.bubbles, 1) }
    : obs;
  return { ...shared, ...bossObs, goal: { type: 'groups', n: 7 }, time: bossTime, kind: 'boss', dolls: bossDolls, wilds: bossWilds };
}

/** 前 100 关配置兼容视图（101+ 关直接调用 getLevelDef） */
export const LEVELS: LevelDef[] = Array.from({ length: INITIAL_LEVEL_COUNT }, (_, i) => getLevelDef(i));

/** 前 100 关章节规则兼容视图（101+ 关直接调用 rulesForLevel） */
export const LEVEL_RULES: LevelRule[][] = Array.from({ length: INITIAL_LEVEL_COUNT }, (_, i) => rulesForLevel(i));

/** 错开稀有度分层，普通团子充分使用中层，避免全挤在水面。 */
const SPAWN_BANDS: Record<string, [number, number]> = {
  common: [257, 410], rare: [354, 474], legend: [424, 488],
  rock: [340, 488], puffer: [295, 443], star: [259, 398], wild: [367, 470], bubble: [280, 460], firefly: [300, 470],
  treasure: [430, 492],
};
/** 各类物品半径区间 */
const SIZE_RANGE: Record<string, [number, number]> = {
  common: [16, 20], rare: [17, 22], legend: [22, 25],
  rock: [18, 22], puffer: [16, 20], star: [12, 13], wild: [17, 20], bubble: [17, 21], firefly: [12, 13],
  treasure: [24, 26],
};
/** 传送带：各类物品进各条水道的权重（下标 = 上 / 中 / 下；越稀有越偏深处） */
const BELT_LANE_PREF: Record<string, number[]> = {
  common: [5, 3, 2], rare: [2, 4, 4], legend: [0, 3, 7],
  rock: [0, 1, 9], puffer: [1, 4, 5], star: [5, 3, 2], wild: [3, 4, 3], bubble: [2, 4, 4], firefly: [3, 4, 3],
  treasure: [0, 2, 8],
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
  /** 蜂蜜团子：钩上来时粘住旁边一只一起上来 */
  honey = false;
  /** 磁铁团子：抓起时把池里最近的同款吸到浅水区 */
  magnet = false;
  /** 丝带双胞胎：池中作为单实体（半径 +4px、重量 ×1.35），入槽结算为 2 只同款 */
  twinPair = false;
  /** 变脸/害羞团子：另一套伪装形态（null = 普通团子或已锁定形态） */
  morphId: DollId | null = null;
  /** 变脸计时器（秒） */
  morphT = 0;
  /** 变脸抖动预警（3.4s..4.0s 为 true） */
  morphWarn = false;
  /** 闪光团子：这款在乐园里合到 3 级后才会出现，消除得分翻倍、带回 2 级团子 */
  shiny = false;
  /** 传送带：所在水道（-1 = 不在水道上，按原来的方式漫游） */
  lane = -1;
  /** 漩涡：所在轨道（-1 = 不在漩涡中，0 = 外圈，1 = 内圈）与当前轨道角（弧度） */
  vortexRing = -1;
  vortexAngle = 0;
  /** 冰面：被擦边推开后的滑动速度 px/s（都为 0 = 没在滑） */
  sx = 0; sy = 0;
  /** 冰面 Boss：被冻在冰块里（钩子碰到或被撞到只碎冰） */
  frozen = false;
  /** 夜晚：自己闪光的相位（秒）。由 phase 推出，不额外消耗随机数，保证没有规则的关卡随机序列不变 */
  flashPhase: number;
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
    this.flashPhase = this.phase * 1.7;
  }

  /** 冰面滑动中 */
  get sliding(): boolean { return this.sx !== 0 || this.sy !== 0; }

  /** 物品实际物理拉升重量（丝带双胞胎 ×1.35） */
  get liftWeight(): number { return this.type.weight * (this.twinPair ? 1.35 : 1); }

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

  /** 每帧更新全图漫游轨迹（非漫游物品退化为原地漂浮）；turnMul 为转向速率倍率（冰面上变慢，游起来会滑过头） */
  /**
   * 每帧更新全图漫游轨迹（非漫游物品退化为原地漂浮）；turnMul 为转向速率倍率（冰面上变慢，游起来会滑过头）。
   * 返回本帧撞墙信息（墙面法线 + 撞击速度），没撞墙返回 null；只用于表现，不改变原有反弹逻辑
   */
  roam(dt: number, t: number, pond: PondRect, turnMul = 1): WallBump | null {
    if (this.driftAmp <= 0) {
      this.x = this.ax;
      this.y = this.ay;
      return null;
    }
    if (!this.isRoamer()) {
      this.drift(t);
      return null;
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
        const arrive = Math.min(1, Math.max(0.3, dist / 54));
        const spd = this.swimSpd * arrive;
        const dvx = (dx / dist) * spd;
        const dvy = (dy / dist) * spd;
        const steer = 1 - Math.exp(-dt * CONFIG.roamTurnRate * turnMul);
        this.mvx += (dvx - this.mvx) * steer;
        this.mvy += (dvy - this.mvy) * steer;
      }
    }

    this.ax += this.mvx * dt;
    this.ay += this.mvy * dt;
    // 碰壁：夹回边界并反向减速；记下撞得最狠的那面墙给表现层做 Q 弹
    let bump: WallBump | null = null;
    const hit = (nx: number, ny: number, spd: number): void => {
      if (spd >= CONFIG.wallBumpMinSpd && spd > (bump?.spd ?? 0)) bump = { nx, ny, spd };
    };
    if (this.ax < x0) { hit(1, 0, -this.mvx); this.ax = x0; this.mvx = Math.abs(this.mvx) * 0.5; }
    else if (this.ax > x1) { hit(-1, 0, this.mvx); this.ax = x1; this.mvx = -Math.abs(this.mvx) * 0.5; }
    if (this.ay < y0) { hit(0, 1, -this.mvy); this.ay = y0; this.mvy = Math.abs(this.mvy) * 0.5; }
    else if (this.ay > y1) { hit(0, -1, this.mvy); this.ay = y1; this.mvy = -Math.abs(this.mvy) * 0.5; }

    const bobX = Math.sin(t * this.driftSpd + this.phase) * 2.5;
    const bobY = Math.sin(t * this.driftSpd * 1.3 + this.phase * 2) * 2.5;
    this.x = Math.max(pond.x0 + this.r, Math.min(pond.x1 - this.r, this.ax + bobX));
    this.y = Math.max(pond.y0 + this.r, Math.min(pond.y1 - this.r, this.ay + bobY));
    return bump;
  }
}

/** 团子撞墙信息：墙面法线（指向池内）与撞击速度 px/s */
export interface WallBump { nx: number; ny: number; spd: number }

/** 荷叶遮掩：漂浮在水面的荷叶（radius 遮盖半径内的池中物品免疫抓取与碰撞） */
export interface LotusLeaf { x: number; y: number; r: number; vx: number; lane: number; ring: number; angle: number }

export type ClawStateName = 'SWING' | 'DROP' | 'CLOSE' | 'RISE' | 'STUN';

/** 钩子状态 */
export interface ClawState {
  state: ClawStateName;
  swingT: number; x: number; y: number;
  /** 竖直速度大小 px/s（下落与上升都记正值，用于起步加速与到顶缓停） */
  vy: number;
  /** 掀飞荷叶时的短距快速回弹速度 px/s（0 = 走常规拉升曲线） */
  reboundSpd: number;
  /** 爪臂张开度 1=全开 0=闭合 */
  openAngle: number; closeT: number;
  grabbed: PondItem | null;
  /** 预设滑落高度（null = 本钩不滑落） */
  slipAtY: number | null;
  accuracy: number; stunT: number;
  /** 命中瞬间物品相对钩子中心的水平偏移 px（表现层按偏心方向施加真实摆锤扭矩） */
  grabOffset: number;
  /** 记录本钩命中时的连抓档位，避免闭合期间被另一只钩覆盖。 */
  hitStreak: number;
  /** 夹中时就定下收起旋律，普通连抓封顶五档，6 / 7 分别是精准加分和快收奖励。 */
  grabTone: number;
  quickRise: boolean;
  /** 即将滑落时颤抖 */
  tremble: boolean;
  /** 本钩是否处于强力钩强化中 */
  powered: boolean;
  /** 下落期间预留一次强力抓，双钩不能同时锁定同一个目标。 */
  powerLock: PondItem | null;
  /** 被蜂蜜团子粘着一起上来的另一只（没有为 null） */
  buddy: PondItem | null;
  /** 反应补偿吸附的落点 x（下落途中横移过去；null = 原地下落） */
  aimX: number | null;
  /** 本次摆动已持续的秒数（反应补偿只回看这段轨迹，不跨越上一钩） */
  swingAge: number;
  /** 摆动中心 x / 摆幅 px / 摆速倍率（双钩各管半个池塘） */
  cx: number; amp: number; speedMul: number;
  /** 下落前的水平摆动方向（1 = 向右，-1 = 向左），恢复摆动时保持原方向不突跳 */
  swingDir: 1 | -1;
  /** 放钩输入缓冲剩余秒数（收钩临近到顶或眩晕尾声提前点屏幕时自动顺滑续钩） */
  tapBuffer: number;
  /** 冰面：本次下落已经擦边推开过的物品（同一只不重复推；回到摆动时清空） */
  brushed: PondItem[];
}

/** 新建一个待机的钩子 */
function newClaw(cx = CONFIG.W / 2, amp = CONFIG.clawSwingAmplitude, speedMul = 1, swingT = 0): ClawState {
  return {
    state: 'SWING', swingT, x: cx + Math.sin(swingT) * amp, y: CONFIG.clawHomeY, vy: 0, reboundSpd: 0,
    openAngle: 1, closeT: 0, grabbed: null, slipAtY: null, accuracy: 0, stunT: 0, grabOffset: 0, tremble: false, powered: false, buddy: null,
    powerLock: null, aimX: null, swingAge: 0, cx, amp, speedMul, hitStreak: 0, grabTone: 0, quickRise: false,
    swingDir: Math.cos(swingT) >= 0 ? 1 : -1, tapBuffer: 0, brushed: [],
  };
}

/** 规则特效事件的种类（表现层播粒子与音效） */
export type RuleFx = 'beltWarn' | 'beltFlip' | 'lotusFlip' | 'lotusSpawn' | 'iceKick' | 'iceHit' | 'iceBreak' | 'vortexWarn' | 'vortexFlip' | 'firefly' | 'twinSwap';

/* ================================ 事件 ================================ */

export type SfxName = 'drop' | 'clamp' | 'grab' | 'miss' | 'deposit' | 'eliminate' | 'slip' | 'explode'
  | 'star' | 'tick' | 'win' | 'fail' | 'rock' | 'splash' | 'starPop'
  | 'tap' | 'coin' | 'power' | 'shuffle' | 'wand' | 'hammer' | 'rescue' | 'pairHint' | 'progressHit'
  | 'crisis' | 'feverOn' | 'feverOff' | 'clear' | 'stash' | 'unstash'
  | 'boing' | 'honey' | 'magnet' | 'piggy' | 'sticker' | 'gardenMerge' | 'gardenPlace' | 'gardenNo' | 'shiny'
  | 'beltWarn' | 'lotusFlip' | 'iceKick' | 'iceClink' | 'iceBreak' | 'vortexWarn' | 'firefly' | 'twinSwap'
  | 'twinPair' | 'morph' | 'rankUp';

/** 槽位消除时的单只团子 */
export interface MergePoint { x: number; y: number; item: PondItem }

/**
 * 逻辑 → 表现层事件。颜色/字号等视觉细节由表现层按 preset / style 决定，核心只描述「发生了什么」
 */
export type GameEvent =
  | { type: 'sfx'; name: SfxName; arg?: number }
  | { type: 'buzz'; ms: number }
  | { type: 'burst'; preset: 'puffer' | 'clock' | 'land' | 'winConfetti' | 'winHearts' | 'revive' | 'hammer' | 'wand' | 'bubble' | 'honey'; x: number; y: number; item?: PondItem }
  | { type: 'ring'; preset: 'puffer' | 'clock' | 'hammer' | 'magnet' | 'bubble'; x: number; y: number }
  | { type: 'ripple'; x: number; y: number }
  /** 团子撞墙：沿墙面法线 (nx, ny) 挤扁回弹，spd 为撞击速度 */
  | { type: 'wallBump'; item: PondItem; nx: number; ny: number; spd: number }
  | { type: 'text'; style: 'score' | 'scoreBig' | 'combo' | 'rock' | 'time' | 'boom'; x: number; y: number; text: string }
  | { type: 'hookHit'; item: PondItem; precise: boolean; streak: number; preciseStreak: number }
  | { type: 'slotKick'; idx: number }
  /** rescue 表示最后一格凑三或解除满槽危机，first 表示本局第一次消除。 */
  | { type: 'merge'; pts: MergePoint[]; cx: number; cy: number; mult: number; gained?: number; source?: 'match' | 'wand'; fever?: boolean; golden?: boolean; shiny?: boolean; rescue?: boolean; first?: boolean }
  | { type: 'fever'; on: boolean }
  | { type: 'tide'; on: boolean }
  | { type: 'crisis'; on: boolean }
  | { type: 'clear' }
  | { type: 'toast'; text: string }
  | { type: 'prop'; id: PropId }
  | { type: 'rule'; fx: RuleFx; x: number; y: number }
  | { type: 'scene'; scene: SceneName };

export type SceneName = 'menu' | 'levels' | 'prep' | 'play' | 'win' | 'fail' | 'shop' | 'codex' | 'sign' | 'stickers' | 'piggy' | 'garden' | 'rank';
export type FailReason = '' | 'full' | 'time' | 'hooks';
type SideGoal = 'precise' | 'combo' | 'rare' | 'clean';
interface AimCue { item: PondItem; early: boolean; strength: number }

function isRareDoll(it: PondItem): boolean {
  return it.type.kind === 'doll' && (it.type.rarity === 'rare' || it.type.rarity === 'legend');
}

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

/** 屏幕震动 Trauma 上限（与炸弹满档对齐，表现层按 trauma² 平方曲线映射位移） */
export const SHAKE_MAX = 14;

export interface GameOptions {
  random?: Rng;
  storage?: KVStorage;
  /** 事件回调（表现层订阅） */
  emit?: (e: GameEvent) => void;
  /** 返回今天的日期（YYYY-MM-DD），每日签到用；缺省取本地时区，测试可注入 */
  today?: () => string;
  /** 调起平台分享或保存网页分享卡。缺省没有分享能力 */
  share?: (title: string) => boolean | 'saved';
  /** 返回当前时间戳（毫秒），乐园离线产出用；缺省取 Date.now，测试可注入 */
  now?: () => number;
  /** 开局先弹关卡说明弹框，玩家点「开始」后才计时（界面层开启；测试与模拟缺省关闭，开局即开打） */
  intro?: boolean;
  /** 数据埋点。缺省不上报 */
  track?: (event: TrackEvent, data: TrackData) => void;
}

/** 游戏逻辑主体 */
export const GATE_Y = 390;
export class ClawGame {
  scene: SceneName = 'menu';
  levelIdx = 0;
  score = 0;
  combo = 0;
  preciseCount = 0;
  preciseStreak = 0;
  quickRiseReady = false;
  sideGoal: SideGoal | null = null;
  /** 正在等待的订单客人（没有客人为空数组） */
  guests: Guest[] = [];
  /** 当前这批客人还愿意等的秒数 */
  guestT = 0;
  private guestWait = 0;
  private guestRound = 0;
  private rareCaught = 0;
  winChallengeCoins = 0;
  missCount = 0;
  catchStreak = 0;
  groupsDone = 0;
  /** 本关各款团子已消除的组数（订单目标用） */
  kindDone: Partial<Record<DollId, number>> = {};
  maxCombo = 1;
  timeLeft = 0;
  lastTickSec = -1;
  /** 本局是否为限钩模式（与关卡目标正交） */
  isHookLimited = false;
  /** 限钩模式剩余钩数 */
  hooksLeft = 0;
  /** 限钩模式本局开局总钩数（三星判定分母） */
  hooksMax = 0;
  /** 寻宝目标已打捞的大礼盒数 */
  rescueDone = 0;
  stage = 0;
  private gearHooks = 0;

  get beamX(): number {
    return this.level.feature === 'light' ? CONFIG.W / 2 + 122 * Math.sin(this.modT * 1.25) : this.claw.x;
  }

  get hasNextStage(): boolean {
    return this.stage < (this.level.stages?.length ?? 0);
  }

  get hasGate(): boolean {
    return this.level.feature === 'gate' || (this.level.feature === 'finale' && this.stage === 1);
  }

  gateState(x: number, time = this.modT): 'open' | 'warn' | 'closed' {
    if (!this.hasGate || this.levelIdx === 100 || this.levelIdx === 105) return 'open';
    const offset = this.levelIdx === 106 && x >= CONFIG.W / 2 ? 2.5 : 0;
    const t = (time + offset) % 5;
    if (this.levelIdx === 106) return t < 1.5 ? 'warn' : 'open';
    if (t < 1) return 'closed';
    if (t < 2) return 'warn';
    return 'open';
  }

  get gearX(): number {
    return [84, 187.5, 291][Math.floor(this.gearHooks / 3) % 3];
  }

  get gearLeft(): number { return 3 - this.gearHooks % 3; }

  get bloomCount(): number { return Object.keys(this.kindDone).length; }

  get cargoLocked(): boolean {
    const lv = this.level;
    if (lv.goal.type !== 'rescue') return false;
    if (lv.feature === 'bloom') return this.bloomCount < Math.min(2, lv.goal.n);
    if (lv.feature === 'shell') return this.groupsDone < Math.min(2, lv.goal.n);
    return false;
  }

  private returnBlocked(c: ClawState, text: string): void {
    this.refundHook();
    c.state = 'RISE';
    c.vy = CONFIG.clawRiseBase;
    c.reboundSpd = CONFIG.clawRiseBase * 1.5;
    c.aimX = null;
    this.emit({ type: 'text', style: 'time', x: c.x, y: c.y, text });
    this.sfx('tap');
  }

  /** 已经收完所有在途物品才切换目标。订单跨批共用 kindDone，寻宝单独计数。 */
  private advanceStage(): void {
    const next = this.active.stages![this.stage++];
    this.active = { ...this.active, goal: next.goal, cargo: next.cargo };
    this.rescueDone = 0;
    this.modT = 0;
    if (this.level.feature === 'finale') {
      this.items = this.items.filter(it => it.state === 'pond');
      this.tray.fill(null);
      this.stash.fill(null);
    }
    if (next.twin) {
      this.active.rules = [{ id: 'twin', lv: 1, boss: false }];
      this.setupClaws(this.active);
    }
    if (next.goal.type === 'rescue') {
      for (let i = 0; i < next.goal.n; i++) {
        const x = next.goal.n === 1 ? CONFIG.W / 2 : 94 + 187 * i;
        this.items.push(new PondItem('treasure', x, 448, 24, this.rng));
      }
      if (this.beltLanes.length) this.placeOnBelt();
    }
    this.emit({ type: 'toast', text: next.goal.type === 'order' ? '第二批订单到啦' : '接力 · 取回' + next.cargo });
    this.sfx('progressHit');
    this.checkGoal();
  }

  /** 局前「精准虚线」剩余生效钩数 */
  aimGuideLeft = 0;
  /** 本局是否使用过局前加成、局内道具或复活（供日榜 noProp 判定） */
  usedAnyAid = false;
  reviveUsed = false;
  reviveReadyT = 0;
  propAdsLeft: number = CONFIG.propAdsPerRun;
  private consecutiveMisses = 0;
  failReason: FailReason = '';
  winStars = 0;
  winScore = 0;
  /** 实际放出的钩数，含双钩、退钩与复活前的钩子。 */
  hooksUsed = 0;
  resultRecordText = '';
  resultGardenText = '';
  private recordDay = '';
  /** 本关过关奖励金币数 */
  winCoins = 0;
  /** 本关过关额外存进存钱罐的金币 */
  winPiggy = 0;
  /** 本关章节 Boss 首通额外大奖（非首通或非 Boss 关为 null） */
  winBossBonus: { coins: number; prop: PropId; propCount: number; badgeId?: string } | null = null;
  /** 最近一次过关的排行榜增量（供表现层上报好友榜 / 每日榜 / 周赛榜） */
  lastWinDelta: {
    daily: boolean;
    day: string;
    levelIdx: number;
    score: number;
    firstClear: boolean;
    newStars: number;
    dailyFirstWin: boolean;
    noProp: boolean;
    subScore: number;
    subScoreType: 'time' | 'hooks';
    weeklyDelta: number;
  } | null = null;
  /** 排行榜当前选中页签 */
  rankTab: 'friends' | 'daily' | 'weekly' | 'global' = 'friends';
  /** 当前这局是不是每日挑战 */
  daily = false;
  items: PondItem[] = [];
  tray: (PondItem | null)[] = Array(CONFIG.traySlots).fill(null);
  /** 「挪一挪」暂存区（点暂存区的团子放回槽里） */
  stash: (PondItem | null)[] = Array(CONFIG.stashSlots).fill(null);
  /** 局前准备卡：要开的关卡、来源场景与已勾选的加成 */
  prepIdx = 0;
  prepFrom: 'levels' | 'fail' = 'levels';
  prepPicks: Record<BoostId, boolean> = { time: false, wild: false, aim: false };
  /** 本局开局生效的连胜档位（0 = 没有连胜奖励） */
  streakBonus = 0;
  /** 强力抓剩余生效次数 */
  powerLeft = 0;
  private shuffleT = 0;
  private shuffleHooksLeft = 0;
  private hammerGuardT = 0;
  /** 连击时间窗剩余秒数（归零则连击清零） */
  comboT = 0;
  /** 狂热模式剩余秒数 */
  feverT = 0;
  /** 槽满危机时刻剩余秒数（> 0 时钩子与倒计时冻结） */
  crisisT = 0;
  /** 是否处于槽满危机时刻 */
  get crisis(): boolean { return this.crisisT > 0; }
  /** 达成目标后的庆祝收尾剩余秒数（> 0 时不再接受放钩） */
  clearT = 0;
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
  /** 开局说明弹框是否还开着（开着时逻辑整体冻结：倒计时、钩子、团子都不动，点「开始」后才开打） */
  intro = false;
  /** 开局说明弹框上的额外提示（连胜奖励、连败送道具、闪光组；没有为空串） */
  introNote = '';
  /** 屏幕震动量 / 滑落横幅 */
  shake = 0;
  slipBanner = 0;
  /** 本局开局引导的道具（没有为 null） */
  teachProp: PropId | null = null;
  /** 道具栏上引导闪圈的剩余秒数（用掉该道具后立即停） */
  teachT = 0;
  /** 池塘全局时间（驱动漂移） */
  pondT = 0;
  /** 顿帧剩余秒数：期间逻辑时间放慢到 8% */
  hitStop = 0;
  /** 本局的钩子（平时 1 个；双钩规则下左右 2 个，claws[0] 是左钩） */
  claws: ClawState[] = [newClaw()];
  /** 第一个钩子（单钩关卡就是唯一的钩子；表现层和测试沿用这个入口） */
  get claw(): ClawState { return this.claws[0]; }

  /* ---------------------------- 章节规则状态 ---------------------------- */
  /** 调试 / 模拟用：指定之后每局的规则（undefined = 按关卡配置，[] = 不要规则） */
  forceRule: LevelRule[] | undefined = undefined;
  /** 传送带：本局水道中心 y（没有传送带时为空） */
  beltLanes: number[] = [];
  /** 传送带：每条水道的流向（1 = 向右，-1 = 向左） */
  beltDirs: number[] = [];
  /** 传送带 Boss：距离下次反向的秒数 */
  beltFlipT = 0;
  /** 荷叶遮掩：当前池面漂浮的荷叶列表；Boss 补叶倒计时 */
  lotusLeaves: LotusLeaf[] = [];
  lotusSpawnT = 0;
  /** 漩涡池塘：公转方向倍率（1 = 默认，-1 = 反转）与 Boss 反转倒计时 */
  vortexDir: 1 | -1 = 1;
  vortexFlipT = 0;
  /** 夜晚：萤火虫照亮全池的剩余秒数 */
  lightT = 0;
  /** 双钩 Boss：距离下次交换的秒数 / 交换动画进度（< 1 表示正在交换） */
  twinSwapT = 0;
  twinSwapK = 1;
  /** 是否本章第一次见到这条规则（开局弹框显示规则卡、池塘里画教学提示） */
  ruleFirst = false;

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
  /** 平时用的随机源（每日挑战期间 rng 换成当天种子，结束后换回） */
  private baseRng: Rng;
  private storage: KVStorage;
  private emitFn: (e: GameEvent) => void;
  private todayFn: () => string;
  private shareFn: NonNullable<GameOptions['share']>;
  private trackFn: NonNullable<GameOptions['track']>;
  /** 本局实际进行的秒数（暂停和说明弹框不计），限钩关也适用 */
  private runSec = 0;
  private nowFn: () => number;
  /** 是否启用开局说明弹框 */
  private introOn: boolean;
  /** 本局凑三带回乐园的团子（过关全部带回；失败或中途退出带回一半） */
  private runCatch: GardenDoll[] = [];
  /** 上一次结算带回乐园的团子（结算面板与选关页飞入动画用） */
  lastCatch: GardenDoll[] = [];
  /** 本局池塘里出现了闪光组的款（开局提示卡用） */
  shinyIds: DollId[] = [];

  constructor(opts: GameOptions = {}) {
    this.rng = opts.random ?? Math.random;
    this.baseRng = this.rng;
    this.shareFn = opts.share ?? (() => false);
    this.storage = opts.storage ?? new MemoryStorage();
    this.emitFn = opts.emit ?? (() => {});
    this.trackFn = opts.track ?? (() => {});
    this.todayFn = opts.today ?? localToday;
    this.nowFn = opts.now ?? (() => Date.now());
    this.introOn = opts.intro ?? false;
    // 新版本背包迁移/首启初始化：老存档保留金币并重置为四件套初始道具
    if (!this.storage.getItem('tt_init2')) {
      if (!this.storage.getItem('tt_coins')) this.coins = ECONOMY.startCoins;
      this.props = { ...ECONOMY.startProps };
      this.storage.setItem('tt_init2', '1');
    }
    // 升级至 v2 存档结构（10 关/章、无限关与荣誉记录），保证幂等迁移
    if (this.storage.getItem('tt_schema_v') !== '2') {
      this.migrateStorage();
    }
  }

  /** 存档迁移至 v2：将旧版 5 关一页的贴纸 claimed 页码按 floor(p / 2) 去重收敛，保留全部资产与已购贴纸 */
  private migrateStorage(): void {
    const rawStickers = this.storage.getItem('tt_stickers');
    if (rawStickers) {
      try {
        const parsed = JSON.parse(rawStickers) as Partial<StickerRec> | null;
        if (parsed && typeof parsed === 'object') {
          const bought = Array.isArray(parsed.bought)
            ? parsed.bought.filter((id): id is number => typeof id === 'number' && Number.isFinite(id))
            : [];
          const claimed = Array.isArray(parsed.claimed)
            ? Array.from(new Set(
              parsed.claimed
                .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p >= 0)
                .map(p => Math.floor(p / 2)),
            ))
            : [];
          this.storage.setItem('tt_stickers', JSON.stringify({ bought, claimed }));
        }
      } catch {
        // 损坏数据不破坏，交由 stickerRec 读取时兜底
      }
    }
    this.storage.setItem('tt_schema_v', '2');
  }

  /* ------------------------------ 工具 ------------------------------ */
  private rand(a: number, b: number): number { return a + this.rng() * (b - a); }
  private emit(e: GameEvent): void { this.emitFn(e); }
  private runData(): TrackData {
    return { level: this.levelIdx + 1, daily: this.daily ? 1 : 0 };
  }
  private trackLevelEnd(result: 'win' | 'fail' | 'quit'): void {
    const { cur, n } = this.goalProgress();
    this.trackFn('level_end', {
      ...this.runData(), result, reason: result === 'fail' ? this.failReason : '',
      sec: Math.round(this.runSec), goal: this.level.goal.type, left: Math.max(0, n - cur),
      revived: this.reviveUsed ? 1 : 0, aided: this.usedAnyAid ? 1 : 0,
    });
  }
  private trackGarden(action: string): void { this.trackFn('garden_action', { action }); }
  private sfx(name: SfxName, arg?: number): void { this.emit({ type: 'sfx', name, arg }); }
  private buzz(ms: number): void { this.emit({ type: 'buzz', ms }); }
  private setScene(scene: SceneName): void {
    this.scene = scene;
    if (scene === 'play') {
      this.resultRecordText = '';
      this.resultGardenText = '';
    }
    this.paused = false;   // 切换场景一律解除暂停（重开本关 / 返回选关都走这里）
    this.intro = false;    // 开局说明弹框由 startLevel 在切到 play 之后再打开
    this.emit({ type: 'scene', scene });
  }

  /* ------------------------------ 进度 ------------------------------ */
  /** 已解锁关卡数（至少 1） */
  get unlock(): number {
    const n = parseInt(this.storage.getItem('tt_unlock') ?? '', 10);
    return Number.isFinite(n) ? Math.max(1, n) : 1;
  }
  set unlock(v: number) { this.storage.setItem('tt_unlock', String(v)); }
  get bestClearScore(): number {
    const score = Number(this.storage.getItem('tt_cloud_best_score') || 0);
    return Number.isSafeInteger(score) ? Math.max(0, score) : 0;
  }

  private get recordKey(): string {
    return this.daily ? 'tt_personal_daily' : `tt_personal_level_${this.levelIdx}`;
  }
  /** 每日挑战仅保留一天，独立于正式排行榜的通关成绩。 */
  get personalBest(): PersonalBest {
    const best: PersonalBest = { score: 0, combo: 0, precise: 0, hooks: 0, caught: 0 };
    try {
      const raw = JSON.parse(this.storage.getItem(this.recordKey) || 'null');
      if (!raw || (this.daily && raw.day !== this.recordDay)) return best;
      for (const key of Object.keys(best) as (keyof PersonalBest)[]) {
        if (Number.isSafeInteger(raw[key]) && raw[key] > 0) best[key] = raw[key];
      }
    } catch { /* 旧记录损坏时从本局重新累计 */ }
    return best;
  }

  /** 失败时仍可复活或用道具救场，只预览本局表现；确认放弃才写入。 */
  private updateRecords(won: boolean, caught: number, preview = false): void {
    const prev = this.personalBest;
    const best = {
      score: Math.max(prev.score, this.score),
      combo: Math.max(prev.combo, this.maxCombo),
      precise: Math.max(prev.precise, this.preciseCount),
      hooks: won && this.hooksUsed > 0 ? Math.min(prev.hooks || this.hooksUsed, this.hooksUsed) : prev.hooks,
      caught: Math.max(prev.caught, caught),
    };
    const improvements = [
      best.score > prev.score && prev.score > 0 && `${best.score} 分`,
      best.precise > prev.precise && prev.precise > 0 && `精准 ${best.precise} 次`,
      best.combo > prev.combo && prev.combo > 0 && `${best.combo} 连击`,
      best.hooks < prev.hooks && `${best.hooks} 钩通关`,
      !preview && best.caught > prev.caught && prev.caught > 0 && `带回 ${caught} 只`,
    ].filter(Boolean);
    const gap = prev.score - this.score;
    if (improvements.length) {
      const title = this.daily ? '今日新纪录' : '本关新纪录';
      this.resultRecordText = `${title} · ${improvements[0]}${improvements.length > 1 ? ` 等 ${improvements.length} 项` : ''}`;
    } else if (gap > 0 && gap <= prev.score * 0.2) {
      this.resultRecordText = `距${this.daily ? '今日' : '本关'}最佳还差 ${gap} 分`;
    } else {
      const detail = this.maxCombo > 1 ? `${this.maxCombo} 连击` : `下钩 ${this.hooksUsed} 次`;
      this.resultRecordText = this.preciseCount ? `精准 ${this.preciseCount} 次 · ${detail}` : detail;
    }
    if (preview || (this.daily && this.recordDay !== this.todayFn())) return;
    this.storage.setItem(this.recordKey, JSON.stringify(this.daily ? { ...best, day: this.recordDay } : best));
  }
  private starsCache?: { raw: string | null; val: Record<number, number> };
  private propsCache?: { raw: string | null; val: Record<PropId, number> };
  private propSeenCache?: { raw: string | null; val: PropId[] };
  private rulesSeenCache?: { raw: string | null; val: RuleId[] };
  private streakCache?: { raw: string | null; val: StreakRec };
  private signCache?: { raw: string | null; val: SignRec };
  private cosmeticsCache?: { raw: string | null; val: CosmeticsRec };
  private bossClaimedCache?: { raw: string | null; val: number[] };
  private stickerRecCache?: { raw: string | null; val: StickerRec };
  private dailyRecCache?: { raw: string | null; today: string; val: DailyRec };

  /** 各关最高星级（按原始 JSON 串缓存，消除热路径重复 JSON.parse） */
  get stars(): Record<number, number> {
    const saved = this.storage.getItem('tt_stars');
    if (this.starsCache && this.starsCache.raw === saved) return this.starsCache.val;
    let val: Record<number, number> = {};
    try {
      const raw = JSON.parse(saved || '{}');
      val = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch { val = {}; }
    this.starsCache = { raw: saved, val };
    return val;
  }
  set stars(v: Record<number, number>) {
    const s = JSON.stringify(v);
    this.storage.setItem('tt_stars', s);
    this.starsCache = { raw: s, val: { ...v } };
  }
  /** 当前金币数 */
  get coins(): number {
    const n = parseInt(this.storage.getItem('tt_coins') ?? '0', 10);
    return Number.isFinite(n) ? n : 0;
  }
  set coins(v: number) { this.storage.setItem('tt_coins', String(Math.max(0, Math.floor(v)))); }
  /** 背包道具数量（v2 五件套；老存档没有的道具按 0 计） */
  get props(): Record<PropId, number> {
    const saved = this.storage.getItem('tt_props2');
    if (this.propsCache && this.propsCache.raw === saved) return this.propsCache.val;
    let val: Record<PropId, number>;
    try {
      const raw = JSON.parse(saved || '{}') as Partial<Record<PropId, number>>;
      val = {
        power: raw.power ?? 0,
        shuffle: raw.shuffle ?? 0,
        undo: raw.undo ?? 0,
        wand: raw.wand ?? 0,
        hammer: raw.hammer ?? 0,
      };
    } catch {
      val = { power: 0, shuffle: 0, undo: 0, wand: 0, hammer: 0 };
    }
    this.propsCache = { raw: saved, val };
    return val;
  }
  set props(v: Record<PropId, number>) {
    const normalized: Record<PropId, number> = {
      power: v.power ?? 0, shuffle: v.shuffle ?? 0, undo: v.undo ?? 0, wand: v.wand ?? 0, hammer: v.hammer ?? 0,
    };
    const s = JSON.stringify(normalized);
    this.storage.setItem('tt_props2', s);
    this.propsCache = { raw: s, val: normalized };
  }
  /** 已经认识的道具（引导过或自己用过），这些不再做开局引导 */
  get propSeen(): PropId[] {
    const saved = this.storage.getItem('tt_propSeen');
    if (this.propSeenCache && this.propSeenCache.raw === saved) return this.propSeenCache.val;
    let val: PropId[] = [];
    try {
      const raw = JSON.parse(saved || '[]') as unknown;
      val = Array.isArray(raw) ? raw.filter((id): id is PropId => PROP_IDS.includes(id as PropId)) : [];
    } catch { val = []; }
    this.propSeenCache = { raw: saved, val };
    return val;
  }
  /** 记下一个已认识的道具 */
  private markPropSeen(id: PropId): void {
    const seen = this.propSeen;
    if (!seen.includes(id)) {
      const next = [...seen, id];
      const s = JSON.stringify(next);
      this.storage.setItem('tt_propSeen', s);
      this.propSeenCache = { raw: s, val: next };
    }
  }
  /** 已经见过的章节规则（第一次见到时开局弹框显示规则卡） */
  get rulesSeen(): RuleId[] {
    const saved = this.storage.getItem('tt_rules_seen');
    if (this.rulesSeenCache && this.rulesSeenCache.raw === saved) return this.rulesSeenCache.val;
    let val: RuleId[] = [];
    try {
      const raw = JSON.parse(saved || '[]') as unknown;
      val = Array.isArray(raw) ? raw.filter((id): id is RuleId => RULE_IDS.includes(id as RuleId)) : [];
    } catch { val = []; }
    this.rulesSeenCache = { raw: saved, val };
    return val;
  }
  /** 记下见过的规则 */
  private markRulesSeen(ids: RuleId[]): void {
    const seen = this.rulesSeen;
    const add = ids.filter(id => !seen.includes(id));
    if (add.length) {
      const next = [...seen, ...add];
      const s = JSON.stringify(next);
      this.storage.setItem('tt_rules_seen', s);
      this.rulesSeenCache = { raw: s, val: next };
    }
  }
  /** 同一关的连败记录 */
  private get streak(): StreakRec {
    const saved = this.storage.getItem('tt_streak');
    if (this.streakCache && this.streakCache.raw === saved) return this.streakCache.val;
    let val: StreakRec;
    try {
      const raw = JSON.parse(saved || 'null') as Partial<StreakRec> | null;
      val = { lv: raw?.lv ?? -1, n: raw?.n ?? 0, gift: raw?.gift ?? false };
    } catch {
      val = { lv: -1, n: 0, gift: false };
    }
    this.streakCache = { raw: saved, val };
    return val;
  }
  private set streak(v: StreakRec) {
    const s = JSON.stringify(v);
    this.storage.setItem('tt_streak', s);
    this.streakCache = { raw: s, val: { ...v } };
  }
  /** 当前连胜局数（开局连胜奖励用） */
  get winStreak(): number {
    const n = parseInt(this.storage.getItem('tt_winstreak') ?? '0', 10);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }
  private set winStreak(v: number) { this.storage.setItem('tt_winstreak', String(Math.max(0, Math.floor(v)))); }
  /** 某个连胜局数对应的开局奖励（档位封顶 winStreakMax） */
  static streakReward(streak: number): { tier: number; power: number; time: number; wild: number; hooks: number } {
    const tier = Math.min(Math.max(0, streak), CONFIG.winStreakMax);
    return {
      tier,
      power: tier,
      time: tier >= 2 ? CONFIG.winStreakTime : 0,
      wild: tier >= 3 ? 1 : 0,
      hooks: tier >= 2 ? CONFIG.winStreakHooks : 0,
    };
  }
  /** 开局连胜奖励的文字说明（如「强力抓 2 钩、+5 秒」；没有连胜时为空串） */
  static streakRewardText(streak: number, hookLimited = false): string {
    const { power, time, wild, hooks } = ClawGame.streakReward(streak);
    return [
      power > 0 ? `强力抓 ${power} 钩` : '',
      hookLimited ? (hooks > 0 ? `+${hooks} 钩` : '') : (time > 0 ? `+${time} 秒` : ''),
      wild > 0 ? `万能团子 +${wild}` : '',
    ].filter(Boolean).join('、');
  }
  /** 放弃没打完的一局：连胜清零；这局凑三的团子带回一半进乐园 */
  private abandonRun(): void {
    if (this.scene === 'play') this.trackLevelEnd('quit');
    const failed = this.scene === 'fail' || (this.scene === 'prep' && this.prepFrom === 'fail');
    if (failed || this.runCatch.length) {
      this.flushCatch(GARDEN.failKeep);
      if (failed) this.updateRecords(false, this.lastCatch.length);
    }
    if (this.runOpen && this.winStreak > 0) this.winStreak = 0;
    this.runOpen = false;
  }
  /** 签到记录 */
  private get sign(): SignRec {
    const saved = this.storage.getItem('tt_sign');
    if (this.signCache && this.signCache.raw === saved) return this.signCache.val;
    let val: SignRec;
    try {
      const raw = JSON.parse(saved || 'null') as Partial<SignRec> | null;
      val = { n: raw?.n ?? 0, day: raw?.day ?? '' };
    } catch {
      val = { n: 0, day: '' };
    }
    this.signCache = { raw: saved, val };
    return val;
  }
  private set sign(v: SignRec) {
    const s = JSON.stringify(v);
    this.storage.setItem('tt_sign', s);
    this.signCache = { raw: s, val: { ...v } };
  }
  /** 存钱罐里的金币 */
  get piggy(): number {
    const n = parseInt(this.storage.getItem('tt_piggy') ?? '0', 10);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }
  private set piggy(v: number) { this.storage.setItem('tt_piggy', String(Math.max(0, Math.min(CONFIG.piggyCap, Math.floor(v))))); }
  /** 存钱罐能不能打开了 */
  get piggyReady(): boolean { return this.piggy >= CONFIG.piggyOpenMin; }
  /** 荣誉与外观存档（徽章 / 头衔 / 邮戳数） */
  get cosmetics(): CosmeticsRec {
    const saved = this.storage.getItem('tt_cosmetics');
    if (this.cosmeticsCache && this.cosmeticsCache.raw === saved) return this.cosmeticsCache.val;
    let val: CosmeticsRec;
    try {
      const raw = JSON.parse(saved || 'null') as Partial<CosmeticsRec> | null;
      val = {
        badges: Array.isArray(raw?.badges) ? raw.badges.filter((s): s is string => typeof s === 'string') : [],
        titles: Array.isArray(raw?.titles) ? raw.titles.filter((s): s is string => typeof s === 'string') : [],
        stampCount: typeof raw?.stampCount === 'number' && Number.isFinite(raw.stampCount) ? Math.max(0, raw.stampCount) : 0,
      };
    } catch {
      val = { badges: [], titles: [], stampCount: 0 };
    }
    this.cosmeticsCache = { raw: saved, val };
    return val;
  }
  set cosmetics(v: CosmeticsRec) {
    const s = JSON.stringify(v);
    this.storage.setItem('tt_cosmetics', s);
    this.cosmeticsCache = { raw: s, val: { badges: [...v.badges], titles: [...v.titles], stampCount: v.stampCount } };
  }
  /** 已领取首通大奖的章节 Boss 下标 */
  private get bossClaimed(): number[] {
    const saved = this.storage.getItem('tt_boss_claimed');
    if (this.bossClaimedCache && this.bossClaimedCache.raw === saved) return this.bossClaimedCache.val;
    let val: number[] = [];
    try {
      const raw = JSON.parse(saved || '[]') as unknown;
      val = Array.isArray(raw) ? raw.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [];
    } catch { val = []; }
    this.bossClaimedCache = { raw: saved, val };
    return val;
  }
  private set bossClaimed(v: number[]) {
    const s = JSON.stringify(v);
    this.storage.setItem('tt_boss_claimed', s);
    this.bossClaimedCache = { raw: s, val: [...v] };
  }
  /** 贴纸册存档 */
  private get stickerRec(): StickerRec {
    const saved = this.storage.getItem('tt_stickers');
    if (this.stickerRecCache && this.stickerRecCache.raw === saved) return this.stickerRecCache.val;
    let val: StickerRec;
    try {
      const raw = JSON.parse(saved || 'null') as Partial<StickerRec> | null;
      val = { bought: raw?.bought ?? [], claimed: raw?.claimed ?? [] };
    } catch {
      val = { bought: [], claimed: [] };
    }
    this.stickerRecCache = { raw: saved, val };
    return val;
  }
  private set stickerRec(v: StickerRec) {
    const s = JSON.stringify(v);
    this.storage.setItem('tt_stickers', s);
    this.stickerRecCache = { raw: s, val: { bought: [...v.bought], claimed: [...v.claimed] } };
  }
  /** 贴纸册当前可见总页数（10 页起随进度动态展开活页） */
  get visibleStickerPages(): number {
    return Math.max(STICKER_PAGES, Math.ceil(this.unlock / CHAPTER_LEVELS));
  }
  /** 第 page 章累计星星（每章 10 关） */
  chapterStars(page: number): number {
    const stars = this.stars;
    const base = page * CHAPTER_LEVELS;
    let total = 0;
    for (let k = 0; k < CHAPTER_LEVELS; k++) total += stars[base + k] ?? 0;
    return total;
  }
  /** 贴纸 id（page * 5 + k）是否已拥有：本章星星够了，或用金币换过 */
  stickerOwned(id: number): boolean {
    const page = Math.floor(id / STICKERS_PER_PAGE);
    const k = id % STICKERS_PER_PAGE;
    return this.chapterStars(page) >= STICKER_STARS[k] || this.stickerRec.bought.indexOf(id) >= 0;
  }
  /** 一页是否贴满 */
  pageDone(page: number): boolean {
    const base = page * STICKERS_PER_PAGE;
    for (let k = 0; k < STICKERS_PER_PAGE; k++) {
      if (!this.stickerOwned(base + k)) return false;
    }
    return true;
  }
  /** 这页的整页奖励是否已领 */
  pageClaimed(page: number): boolean { return this.stickerRec.claimed.indexOf(page) >= 0; }
  /** 有没有贴满但还没领奖的页（选关页底栏红点） */
  get stickerClaimable(): boolean {
    const pages = this.visibleStickerPages;
    for (let p = 0; p < pages; p++) {
      if (this.pageDone(p) && !this.pageClaimed(p)) return true;
    }
    return false;
  }
  /** 已拥有的贴纸总数 */
  get stickerCount(): number {
    const total = this.visibleStickerPages * STICKERS_PER_PAGE;
    let owned = 0;
    for (let id = 0; id < total; id++) if (this.stickerOwned(id)) owned++;
    return owned;
  }
  /** 每日挑战存档（日期不是今天时视为今天还没打） */
  get dailyRec(): DailyRec {
    const today = this.todayFn();
    const saved = this.storage.getItem('tt_daily');
    if (this.dailyRecCache && this.dailyRecCache.raw === saved && this.dailyRecCache.today === today) {
      return this.dailyRecCache.val;
    }
    let val: DailyRec = { day: today, best: 0, wins: 0 };
    try {
      const raw = JSON.parse(saved || 'null') as Partial<DailyRec> | null;
      if (raw?.day === today) {
        const rec: DailyRec = { day: today, best: raw.best ?? 0, wins: raw.wins ?? 0 };
        if (typeof raw.noPropBest === 'number' && Number.isFinite(raw.noPropBest)) rec.noPropBest = raw.noPropBest;
        if (typeof raw.bestSub === 'number' && Number.isFinite(raw.bestSub)) rec.bestSub = raw.bestSub;
        if (raw.bestSubType === 'time' || raw.bestSubType === 'hooks') rec.bestSubType = raw.bestSubType;
        if (typeof raw.bestNoProp === 'boolean') rec.bestNoProp = raw.bestNoProp;
        if (typeof raw.weeklyScored === 'boolean') rec.weeklyScored = raw.weeklyScored;
        val = rec;
      }
    } catch { /* 损坏 JSON 回退空记录 */ }
    this.dailyRecCache = { raw: saved, today, val };
    return val;
  }
  private set dailyRec(v: DailyRec) {
    const s = JSON.stringify(v);
    this.storage.setItem('tt_daily', s);
    this.dailyRecCache = { raw: s, today: v.day, val: { ...v } };
  }
  /* ------------------------------ 团子乐园 ------------------------------ */
  private gardenCache?: { raw: string | null; rec: GardenRec };
  private gardenShowcaseCache?: { rec: GardenRec; dolls: ReadonlyArray<Readonly<GardenDoll>> };

  /** 乐园存档（缺字段时按空乐园补齐） */
  private get garden(): GardenRec {
    const raw = this.storage.getItem('tt_garden');
    if (this.gardenCache && this.gardenCache.raw === raw) return this.gardenCache.rec;
    const rec = this.readGarden(raw);
    this.gardenCache = { raw, rec };
    return rec;
  }

  private readGarden(saved: string | null): GardenRec {
    let raw: Partial<GardenRec>;
    try {
      raw = JSON.parse(saved || '{}') ?? {};
    } catch {
      raw = {};
    }
    const number = (n: number | undefined) => typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : 0;
    const inventory = gardenInventory(raw);
    const landmarks = Array.isArray(raw.landmarks)
      ? Array.from(new Set(raw.landmarks.filter(i => Number.isInteger(i) && i >= 0 && i < LANDMARKS.length)))
      : [];
    const decor: GardenRec['decor'] = {};
    const photos: GardenRec['photos'] = {};
    const decorId = (n: number) => Number.isInteger(n) && n > 0 && n <= 4 ? n : 0;
    for (const index of Object.keys(inventory.staff)) {
      if (!landmarks.includes(Number(index))) delete inventory.staff[Number(index)];
    }
    for (const i of landmarks) {
      const pair = raw.decor?.[i];
      if (Array.isArray(pair)) decor[i] = [decorId(pair[0]), decorId(pair[1])];
      const photo = raw.photos?.[i];
      if (Array.isArray(photo)) photos[i] = photo.filter(id => DOLL_IDS.includes(id)).slice(0, 3);
    }
    return {
      ...inventory, landmarks, decor, photos,
      pending: number(raw.pending),
      last: number(raw.last),
      best: raw.best ?? {},
      fresh: number(raw.fresh),
      visited: raw.visited === true,
      ordersDone: Math.floor(number(raw.ordersDone)),
      order: validGardenDoll(raw.order) && (raw.order.tier === 2 || raw.order.tier === 3) ? raw.order : null,
    };
  }
  private set garden(rec: GardenRec) {
    const raw = JSON.stringify(rec);
    this.storage.setItem('tt_garden', raw);
    this.gardenCache = { raw, rec };
  }

  /** 工坊棋盘（只读副本） */
  get gardenSlots(): (GardenMember | null)[] { return this.garden.slots.map(d => d ? { ...d } : null); }
  /** 门口篮子（只读副本） */
  get gardenBasket(): GardenMember[] { return this.garden.basket.map(d => ({ ...d })); }
  /** 上次进乐园以后新住进来的只数 */
  get gardenFresh(): number { return this.garden.fresh; }
  /** 乐园入口是否已开放：第 1 关过关后（或已经进过乐园） */
  get gardenOpen(): boolean { return this.unlock >= 2 || this.garden.visited; }
  /** 是否还没进过乐园（选关页小屋的首次引导用） */
  get gardenNew(): boolean { return !this.garden.visited; }
  /** 某款团子达到过的最高等级（0 = 还没有） */
  gardenBest(id: DollId): number { return this.garden.best[id] ?? 0; }
  /** 这款团子的闪光组是否已解锁 */
  shinyUnlocked(id: DollId): boolean { return this.gardenBest(id) >= GARDEN.shinyFrom; }
  /** 工坊和入住小岛的团子都产金币（篮子里的不产） */
  get gardenRate(): number { return this.gardenRateOfRecord(this.garden); }
  private gardenRateOfRecord(rec: GardenRec): number {
    let rate = 0;
    for (const d of rec.slots) if (d) rate += gardenRateOf(d);
    for (const id of GARDEN_ZONE_IDS) for (const d of rec.zones[id].residents) rate += gardenRateOf(d);
    return rate;
  }
  /** 此刻可以领的金币（含上次结算后到现在新产的，封顶 capHours 小时的产量） */
  get gardenCoins(): number { return Math.floor(this.settled(this.garden).pending); }
  /** 有没有能合成的团子（草地 + 篮子里同款同级凑够 3 只） */
  get gardenCanMerge(): boolean { return this.mergeGroup(this.garden) !== null; }

  get gardenBoard(): { readonly slots: ReadonlyArray<Readonly<GardenMember> | null>; readonly open: readonly boolean[]; readonly basket: ReadonlyArray<Readonly<GardenMember>> } {
    return this.garden;
  }

  gardenZone(id: GardenZoneId): { open: boolean; capacity: number; residents: ReadonlyArray<Readonly<GardenResident>>; facilities: readonly number[]; floors: number; floorCost: number } {
    const z = this.garden.zones[id];
    return { ...z, capacity: gardenCapacity(id, z), floorCost: GARDEN.floorBaseCost + Math.max(0, z.floors - 1) * GARDEN.floorCostStep };
  }

  /** 图纸直接从历次首通推导。读旧存档和多设备同步都无需补发或扣费。 */
  landmarkAvailable(index: number): boolean {
    const level = LANDMARK_LEVELS[index];
    return !!level && (this.unlock > level || (this.stars[level - 1] ?? 0) > 0);
  }

  get portStamps(): number {
    const stars = this.stars;
    const cleared = this.unlock - 1;
    let stamps = 0;
    for (let i = 100; i < 110; i++) if (cleared > i || stars[i] > 0) stamps++;
    return stamps;
  }

  landmarkBuilt(index: number): boolean { return this.garden.landmarks.includes(index); }

  buildLandmark(index: number): boolean {
    if (this.scene !== 'garden' || !this.landmarkAvailable(index) || this.landmarkBuilt(index)) return false;
    const rec = this.garden;
    this.garden = { ...rec, landmarks: [...rec.landmarks, index] };
    this.sfx('rescue');
    return true;
  }

  get gardenResidents() {
    const rec = this.garden;
    return GARDEN_ZONE_IDS.flatMap(id => rec.zones[id].residents.map(doll =>
      ({ key: doll.uid, doll, zone: id, slot: doll.bed })));
  }

  landmarkStaff(index: number): readonly string[] {
    return this.garden.staff[index] ?? [];
  }

  landmarkPhoto(index: number): readonly DollId[] { return this.garden.photos[index] ?? []; }

  landmarkDecor(index: number, side: 0 | 1): number {
    return this.garden.decor[index]?.[side] ?? 0;
  }

  cycleDecor(index: number, side: 0 | 1): void {
    if (this.scene !== 'garden' || !this.landmarkBuilt(index)) return;
    // 海域内每过一章新增一种装饰，0 代表收起。
    const chapters = Math.floor((this.unlock - 1 - LANDMARK_LEVELS[index]) / CHAPTER_LEVELS);
    const count = index === 9 ? 4 : Math.min(4, Math.max(1, chapters + 1));
    const rec = this.garden;
    const pair: [number, number] = [this.landmarkDecor(index, 0), this.landmarkDecor(index, 1)];
    pair[side] = (pair[side] + 1) % (count + 1);
    this.garden = { ...rec, decor: { ...rec.decor, [index]: pair } };
  }

  assignResident(index: number, key: string): boolean {
    if (this.scene !== 'garden' || !this.landmarkBuilt(index) || !this.gardenResidents.some(r => r.key === key)) return false;
    const rec = this.garden;
    const old = this.landmarkStaff(index);
    const keys = old.includes(key) ? old.filter(k => k !== key) : [...old, key].slice(-landmarkCapacity(index));
    // 保留最后一张合影，卸任、换岗不会让已收藏的合影消失。
    const photo = this.gardenResidents.filter(r => keys.includes(r.key)).map(r => r.doll.id);
    const photos = photo.length ? { ...rec.photos, [index]: photo } : rec.photos;
    this.garden = { ...rec, staff: { ...rec.staff, [index]: keys }, photos };
    return true;
  }

  get gardenLevel(): number {
    const rec = this.garden;
    let points = 0;
    for (const id of GARDEN_ZONE_IDS) {
      const z = rec.zones[id];
      points += z.residents.length + z.facilities.length + z.floors;
    }
    return 1 + Math.floor(points / 5);
  }

  get gardenShowcase(): ReadonlyArray<Readonly<GardenDoll>> {
    const rec = this.garden;
    if (this.gardenShowcaseCache?.rec === rec) return this.gardenShowcaseCache.dolls;
    const dolls: GardenDoll[] = [];
    const consider = (d: GardenDoll | null) => {
      if (!d || (dolls.length === 4 && dolls[3].tier >= d.tier)) return;
      const at = dolls.findIndex(other => other.tier < d.tier);
      dolls.splice(at < 0 ? dolls.length : at, 0, d);
      if (dolls.length > 4) dolls.pop();
    };
    rec.slots.forEach(consider);
    rec.basket.forEach(consider);
    for (const id of GARDEN_ZONE_IDS) rec.zones[id].residents.forEach(consider);
    this.gardenShowcaseCache = { rec, dolls };
    return dolls;
  }

  gardenUnlockZone(id: GardenZoneId): boolean {
    if (this.scene !== 'garden') return false;
    const rec = this.garden, z = rec.zones[id], cost = GARDEN.zones[id]?.cost;
    if (!z || z.open || cost === undefined || this.coins < cost) return false;
    this.coins -= cost;
    this.garden = this.unlockGardenZone(rec, id);
    this.trackGarden('unlock_zone');
    return true;
  }

  private unlockGardenZone(rec: GardenRec, id: GardenZoneId): GardenRec {
    return { ...rec, zones: { ...rec.zones,
      [id]: { ...rec.zones[id], open: true, floors: id === 'apartment' ? 1 : 0 } } };
  }

  gardenBuyFacility(id: GardenZoneId, index: number): boolean {
    if (this.scene !== 'garden') return false;
    const rec = this.garden, z = rec.zones[id], facility = GARDEN.zones[id]?.facilities[index];
    if (!z?.open || !facility || z.facilities.includes(index) || this.coins < facility.cost) return false;
    this.coins -= facility.cost;
    this.garden = this.grantGardenFacility(rec, id, index);
    this.trackGarden('buy_facility');
    return true;
  }

  private grantGardenFacility(rec: GardenRec, id: GardenZoneId, index: number): GardenRec {
    const z = rec.zones[id];
    return { ...rec, zones: { ...rec.zones, [id]: { ...z, facilities: [...z.facilities, index] } } };
  }

  gardenBuildFloor(): boolean {
    if (this.scene !== 'garden') return false;
    const rec = this.garden, z = rec.zones.apartment;
    const cost = GARDEN.floorBaseCost + Math.max(0, z.floors - 1) * GARDEN.floorCostStep;
    if (!z.open || this.coins < cost) return false;
    this.coins -= cost;
    this.garden = { ...rec, zones: { ...rec.zones, apartment: { ...z, floors: z.floors + 1 } } };
    this.trackGarden('build_floor');
    return true;
  }

  gardenHouseDoll(slot: number, preferred?: GardenZoneId): GardenZoneId | null {
    if (this.scene !== 'garden') return null;
    const rec = this.garden, d = rec.slots[slot];
    if (!d || !rec.open[slot]) return null;
    const id = (preferred ? [preferred] : GARDEN_ZONE_IDS).find(id => {
      const z = rec.zones[id];
      return z && z.residents.length < gardenCapacity(id, z);
    });
    if (!id) return null;
    const z = rec.zones[id];
    this.garden = { ...this.settled(rec), slots: rec.slots.map((d, i) => i === slot ? null : d),
      zones: { ...rec.zones, [id]: { ...z, residents: moveIn(z.residents, d) } } };
    this.trackGarden('house');
    return id;
  }

  /** 居民以编号迁居或交换床位。搬家不改变产速、材料树、派职和离线结算时间。 */
  gardenRelocate(uid: string, dest: GardenZoneId, otherUid?: string): boolean {
    if (this.scene !== 'garden' || !GARDEN_ZONE_IDS.includes(dest) || uid === otherUid) return false;
    const rec = this.garden, target = rec.zones[dest];
    if (!target.open) return false;
    const from = this.gardenResidents.find(r => r.key === uid);
    if (!from) return false;
    const origin = rec.zones[from.zone];
    const source = [...origin.residents];
    const sourceIndex = source.findIndex(r => r.uid === uid);
    let residents = from.zone === dest ? source : [...target.residents];
    if (otherUid !== undefined) {
      const index = residents.findIndex(d => d.uid === otherUid);
      if (index < 0) return false;
      const other = residents[index];
      source[sourceIndex] = { ...moved(other), bed: from.slot };
      residents[index] = { ...moved(from.doll), bed: other.bed };
    } else {
      if (from.zone === dest || residents.length >= gardenCapacity(dest, target)) return false;
      source.splice(sourceIndex, 1);
      residents = moveIn(residents, from.doll);
    }
    const zones = { ...rec.zones, [from.zone]: { ...origin, residents: source } };
    zones[dest] = { ...target, residents };
    this.garden = { ...rec, zones };
    return true;
  }

  private campaignDolls(): Set<DollId> {
    const catchable = new Set<DollId>();
    const unlocked = Math.min(this.unlock, INITIAL_LEVEL_COUNT + CHAPTER_LEVELS * CHAPTER_ROSTERS.length);
    for (let idx = 0; idx < unlocked; idx++) {
      const fresh = idx % CHAPTER_LEVELS < 2 ? newDollsOf(idx) : [];
      const { good } = dollRolls(getLevelDef(idx).dolls, rosterOf(idx), fresh);
      for (const roll of good) for (const ids of roll.c) for (const id of ids) catchable.add(id);
      if (catchable.size === DOLL_IDS.length) break;
    }
    return catchable;
  }

  private makeGardenOrder(rec: GardenRec, catchable = this.campaignDolls()): NonNullable<GardenRec['order']> {
    const known = DOLL_IDS.filter(id => catchable.has(id) && (rec.best[id] ?? 0) >= 1);
    const id = known.length > 0 ? known[rec.ordersDone % known.length] :
      catchable.has(GARDEN.gift.id) ? GARDEN.gift.id : catchable.values().next().value ?? GARDEN.gift.id;
    return { id, tier: (rec.best[id] ?? 0) >= 3 && rec.ordersDone > 0 ? 3 : 2 };
  }

  private orderReward(rec: GardenRec): GardenReward {
    const reward = rec.ordersDone % 3;
    if (reward === 0) {
      for (const zone of GARDEN_ZONE_IDS) {
        const z = rec.zones[zone];
        if (!z.open) continue;
        const facility = GARDEN.zones[zone].facilities.findIndex((_, i) => !z.facilities.includes(i));
        if (facility >= 0) return { kind: 'facility', zone, facility };
      }
    }
    if (reward === 1) {
      const zone = GARDEN_ZONE_IDS.find(id => !rec.zones[id].open);
      if (zone) return { kind: 'zone', zone };
    }
    return { kind: 'coins', coins: GARDEN.orderCoins };
  }

  get gardenOrder(): GardenOrder {
    const rec = this.garden;
    return { ...(rec.order ?? this.makeGardenOrder(rec)), reward: this.orderReward(rec) };
  }

  gardenDeliverOrder(slot: number): GardenReward | null {
    if (this.scene !== 'garden') return null;
    const rec = this.garden, d = rec.slots[slot], order = rec.order ?? this.makeGardenOrder(rec);
    if (!d || !rec.open[slot] || d.id !== order.id || d.tier !== order.tier) return null;
    const reward = this.orderReward(rec);
    let next = { ...this.settled(rec), slots: rec.slots.map((d, i) => i === slot ? null : d), ordersDone: rec.ordersDone + 1 };
    if (reward.kind === 'facility') next = this.grantGardenFacility(next, reward.zone, reward.facility);
    else if (reward.kind === 'zone') next = this.unlockGardenZone(next, reward.zone);
    else this.coins += reward.coins;
    this.garden = { ...next, order: this.makeGardenOrder(next) };
    this.trackGarden('deliver_order');
    return reward;
  }

  /** 结算离线产出：把上次结算到现在的产量加进 pending（不写存档，返回新记录） */
  private settled(rec: GardenRec): GardenRec {
    const now = this.nowFn();
    if (rec.last <= 0) return { ...rec, last: now };
    const rate = this.gardenRateOfRecord(rec);
    const hours = Math.max(0, now - rec.last) / 3600000;
    const cap = rate * GARDEN.capHours;
    // 已经超过上限就不再涨，但也不扣（合成后产量变低时，已攒的照样能领）
    const pending = rec.pending >= cap ? rec.pending : Math.min(cap, rec.pending + rate * hours);
    return { ...rec, pending, last: now };
  }

  /** 找一组能合成的团子（同款同级 3 只，优先等级低的），返回它们的位置；没有则为 null */
  private mergeGroup(rec: GardenRec): MergeGroup | null {
    type Pos = { slot: number; basket: number; d: GardenMember };
    const all: Pos[] = [
      ...rec.slots.map((d, i) => ({ slot: i, basket: -1, d })).filter((p): p is Pos => !!p.d),
      ...rec.basket.map((d, i) => ({ slot: -1, basket: i, d })),
    ].filter(p => p.d.tier < GARDEN_MAX_TIER);
    const groups = all.reduce((m, p) => {
      const key = `${p.d.tier}:${p.d.id}`;
      return m.set(key, [...(m.get(key) ?? []), p]);
    }, new Map<string, Pos[]>());
    const hit = Array.from(groups.values()).filter(g => g.length >= 3).sort((a, b) => a[0].d.tier - b[0].d.tier)[0];
    if (!hit) return null;
    // 草地上的优先参与合成（腾出篮子），结果落在草地上
    const at = [...hit].sort((a, b) => Number(b.slot >= 0) - Number(a.slot >= 0)).slice(0, 3);
    return { id: hit[0].d.id, tier: hit[0].d.tier, at: at.map(({ slot, basket }) => ({ slot, basket })) };
  }

  /** 把一组 3 只合成高一级：rec 原地不变，返回新记录与这一步的结果 */
  private applyMerge(rec: GardenRec, g: MergeGroup, target?: number): { rec: GardenRec; step: GardenMergeStep } {
    const slotIdxs = g.at.filter(p => p.slot >= 0).map(p => p.slot);
    const basketIdxs = g.at.filter(p => p.basket >= 0).map(p => p.basket);
    const dest = target !== undefined && slotIdxs.indexOf(target) >= 0 ? target
      : slotIdxs[0] ?? rec.slots.findIndex((d, i) => !d && rec.open[i]);
    const tier = g.tier + 1;
    // 相同三只在两台设备上合成时，保留同一只的编号并升星。
    const inputs = g.at.map(p => p.slot >= 0 ? rec.slots[p.slot]! : rec.basket[p.basket]);
    inputs.sort((a, b) => a.uid < b.uid ? -1 : 1);
    const materials = inputs.map(({ uid, inputs }) => ({ uid, inputs }));
    const made = { ...moved(inputs[0]), tier, inputs: materials };
    const slots = rec.slots.map((d, i) => (i === dest ? made : slotIdxs.indexOf(i) >= 0 ? null : d));
    const basket = [...rec.basket.filter((_, i) => basketIdxs.indexOf(i) < 0), ...(dest < 0 ? [made] : [])];
    const best = { ...rec.best, [g.id]: Math.max(rec.best[g.id] ?? 0, tier) };
    const opened = dest < 0 ? -1 : rec.open.findIndex((isOpen, i) => !isOpen &&
      Math.abs(i % GARDEN_COLS - dest % GARDEN_COLS) + Math.abs(Math.floor(i / GARDEN_COLS) - Math.floor(dest / GARDEN_COLS)) === 1);
    const open = opened < 0 ? rec.open : rec.open.map((v, i) => v || i === opened);
    const step = opened < 0 ? { id: g.id, tier, slot: dest } : { id: g.id, tier, slot: dest, opened };
    return { rec: { ...rec, slots, open, basket, best }, step };
  }

  /** 合成后的提示：第一次合到某个等级、解锁闪光 */
  private mergeToast(before: GardenRec, steps: GardenMergeStep[]): void {
    const unlocked = DOLL_IDS.filter(id => (before.best[id] ?? 0) < GARDEN.shinyFrom && steps.some(s => s.id === id && s.tier >= GARDEN.shinyFrom));
    if (unlocked.length > 0) {
      this.emit({ type: 'toast', text: `解锁闪光${unlocked.map(id => ITEMS[id].name).join('、')}：池塘里会出现闪光组啦` });
      this.sfx('shiny');
    }
  }

  // 每次启动独立发号，避免两台设备离线时从同一存档发出相同编号。
  private readonly gardenSource = 'catch-' + Date.now().toString(36) + Math.random().toString(36).slice(2);

  /** 把带回来的团子放进乐园：先进篮子并同步图鉴最高等级；篮子满了换成金币 */
  private addToGarden(dolls: GardenDoll[]): GardenDoll[] {
    if (dolls.length === 0) return [];
    const rec = this.garden;
    const room = Math.max(0, GARDEN.basketCap - rec.basket.length);
    const issued = { ...rec.issued };
    let serial = issued[this.gardenSource] ?? 0;
    const kept = dolls.slice(0, room).map(d => ({ ...d, uid: this.gardenSource + ':' + (++serial), moves: 0 }));
    if (kept.length) issued[this.gardenSource] = serial;
    const extra = dolls.slice(room).reduce((sum, d) => sum + d.tier * GARDEN.overflowCoins, 0);
    const best = { ...rec.best };
    dolls.forEach(d => { best[d.id] = Math.max(best[d.id] ?? 0, d.tier); });
    this.garden = { ...rec, issued, basket: [...rec.basket, ...kept], best, fresh: rec.fresh + kept.length };
    if (extra > 0) {
      this.coins += extra;
      this.emit({ type: 'toast', text: `乐园篮子满啦，多出来的团子换成 ${extra} 金币` });
    }
    return kept;
  }

  /** 本局带回的团子结算进乐园（keep = 带回比例；失败 / 中途退出至少带回 1 只） */
  private flushCatch(keep: number): void {
    const all = this.runCatch;
    this.runCatch = [];
    if (all.length === 0) return;
    const n = keep >= 1 ? all.length : Math.max(1, Math.floor(all.length * keep));
    // 带不全时优先留下等级高的（闪光组带回的 2 级团子）
    const kept = [...all].sort((a, b) => b.tier - a.tier).slice(0, n);
    this.lastCatch = this.addToGarden(kept);
    this.flyCatch = [...this.flyCatch, ...this.lastCatch];
  }

  /** 槽里差一只就能消、过关带回后又能凑三合成。只标一只当前有通路的同款。 */
  gardenMergeTarget(pairs: ReadonlySet<ItemId>): PondItem | null {
    if (!pairs.size || this.scene !== 'play' || this.intro || this.paused || this.clearT > 0 || this.crisisT > 0
      || this.twinSwapK < 1 || this.runBudgetExhausted || this.hookBusy() || !this.tray.includes(null) || !this.gardenOpen) return null;
    const rec = this.garden;
    const room = GARDEN.basketCap - rec.basket.length;
    if (room <= 0) return null;
    for (const it of this.items) {
      const id = it.typeId;
      if (it.state !== 'pond' || !pairs.has(id) || it.type.kind !== 'doll' || it.morphWarn
        || !this.canAimAt(it) || this.isCovered(it)) continue;
      if (it.y > GATE_Y && (this.gateState(it.x) !== 'open'
        || (this.level.feature === 'gear' && Math.abs(it.x - this.gearX) <= 33))) continue;
      const tier = it.shiny || this.tray.some(d => d?.typeId === id && d.shiny) ? 2 : 1;
      // 结算时闪光组先入篮，同级按消除先后入篮；排在这一只前面的组必须能装下。
      let ahead = 0, same = 0;
      for (const d of this.runCatch) {
        if (d.tier >= tier) ahead++;
        if (d.id === id && d.tier === tier) same++;
      }
      if (ahead >= room) continue;
      for (const d of rec.slots) if (d?.id === id && d.tier === tier) same++;
      for (const d of rec.basket) if (d.id === id && d.tier === tier) same++;
      if (same % 3 === 2 && this.firstHitAt(it.x) === it) return it;
    }
    return null;
  }

  /** 只推荐这局实际带回的款，统计同级的草地和篮子成员。 */
  private gardenResult(total: number): string {
    const count = this.lastCatch.length;
    if (count < total) return `带回 ${count} 只 · 另有 ${total - count} 只换成金币`;
    if (!count) return '';
    const rec = this.garden;
    const members = [...rec.slots, ...rec.basket];
    let next = '';
    for (const { id, tier } of this.lastCatch) {
      if (tier >= GARDEN_MAX_TIER) continue;
      const n = members.filter(d => d?.id === id && d.tier === tier).length;
      const name = ITEMS[id].name;
      const unlock = tier + 1 === GARDEN.shinyFrom && (rec.best[id] ?? 0) < GARDEN.shinyFrom;
      if (n >= 3) return unlock ? `去乐园合成，解锁闪光${name}` : `${name}凑齐啦，去乐园合成 ${tier + 1} 级`;
      if (n === 2 && !next) next = `再集 1 只 ${tier} 级${name}就能合成啦`;
    }
    return next || `带回 ${count} 只团子，已放入乐园篮子`;
  }
  /** 本局目前凑到的团子数，以及按 keep 比例结算时能带回几只（失败面板预览用） */
  catchPreview(keep = GARDEN.failKeep): { all: number; kept: number } {
    const all = this.runCatch.length;
    return { all, kept: all === 0 ? 0 : keep >= 1 ? all : Math.max(1, Math.floor(all * keep)) };
  }
  /** 等着在选关页飞进小屋的团子（表现层取走后清空） */
  private flyCatch: GardenDoll[] = [];
  /** 表现层取走要飞进小屋的团子 */
  takeFlyCatch(): GardenDoll[] {
    const out = this.flyCatch;
    this.flyCatch = [];
    return out;
  }

  /** 进入乐园：结算离线产出；第一次进来送见面礼（记录来源页以便原路返回） */
  goGarden(): void {
    if (this.scene !== 'garden') this.trackGarden('open');
    if (this.landmarkAvailable(9) && !this.cosmetics.badges.includes('parade_500')) {
      const cos = this.cosmetics;
      this.cosmetics = { ...cos, badges: [...cos.badges, 'parade_500'] };
    }
    if (this.scene === 'menu' || this.scene === 'levels') this.hubReturnScene = this.scene;
    const rec = this.garden;
    const gift = rec.visited ? [] : Array.from({ length: GARDEN.gift.n }, (_, i) =>
      ({ id: GARDEN.gift.id, tier: 1, uid: 'gift:' + (i + 1), moves: 0 }));
    const issued = rec.visited ? rec.issued : { ...rec.issued, gift: GARDEN.gift.n };
    const catchable = this.campaignDolls();
    const order = rec.order && catchable.has(rec.order.id) ? rec.order : this.makeGardenOrder(rec, catchable);
    // 待领取数可按 last 实时推算。只浏览时不让本机旧存档获得新的修改时间。
    if (!rec.visited || !rec.last || rec.fresh || order !== rec.order) {
      this.garden = { ...this.settled(rec), issued, basket: [...rec.basket, ...gift], fresh: 0, visited: true, order };
    }
    this.setScene('garden');
  }

  /** 点篮子：把篮子里第一只放到草地第一个空位，返回落脚点（草地满 / 篮子空时返回 -1） */
  gardenPlace(): number {
    if (this.scene !== 'garden') return -1;
    const rec = this.settled(this.garden);
    const [first, ...rest] = rec.basket;
    if (!first) return -1;
    const slot = rec.slots.findIndex((d, i) => d === null && rec.open[i]);
    if (slot < 0) {
      this.emit({ type: 'toast', text: '工坊站满啦，先合成腾点地方' });
      this.sfx('gardenNo');
      return -1;
    }
    this.garden = { ...rec, slots: rec.slots.map((d, i) => (i === slot ? moved(first) : d)), basket: rest };
    this.sfx('gardenPlace');
    this.trackGarden('place');
    return slot;
  }

  /** 拖动团子换位置（目标格有团子就互换） */
  gardenMove(from: number, to: number): boolean {
    if (this.scene !== 'garden' || from === to) return false;
    const rec = this.garden;
    if (!rec.slots[from] || !rec.open[from] || !rec.open[to]) return false;
    const slots = [...rec.slots];
    slots[to] = moved(rec.slots[from]);
    slots[from] = rec.slots[to] ? moved(rec.slots[to]) : null;
    this.garden = { ...rec, slots };
    return true;
  }

  /**
   * 拖一只团子到另一只同款同级团子身上：草地或篮子里还有第 3 只就合成，结果落在被拖到的那一格。
   * 凑不齐或款式 / 等级不同时返回 null（表现层让两只弹开）
   */
  gardenMerge(from: number, to: number): GardenMergeStep | null {
    if (this.scene !== 'garden' || from === to) return null;
    const rec = this.settled(this.garden);
    const a = rec.slots[from], b = rec.slots[to];
    if (!a || !b || !rec.open[from] || !rec.open[to] || a.id !== b.id || a.tier !== b.tier || a.tier >= GARDEN_MAX_TIER) return null;
    // 被拖的两只必须参与，第 3 只先在草地上找，再到篮子里找
    const same = (d: GardenDoll | null) => !!d && d.id === a.id && d.tier === a.tier;
    const slot3 = rec.slots.findIndex((d, i) => i !== from && i !== to && same(d));
    const basket3 = slot3 >= 0 ? -1 : rec.basket.findIndex(same);
    const third = slot3 >= 0 ? { slot: slot3, basket: -1 } : basket3 >= 0 ? { slot: -1, basket: basket3 } : null;
    if (!third) {
      this.sfx('gardenNo');
      this.emit({ type: 'toast', text: `还差 1 只${ITEMS[a.id].name}` });
      return null;
    }
    const g = { id: a.id, tier: a.tier, at: [{ slot: from, basket: -1 }, { slot: to, basket: -1 }, third] };
    const { rec: next, step } = this.applyMerge(rec, g, to);
    this.garden = next;
    this.sfx('gardenMerge', step.tier);
    this.mergeToast(rec, [step]);
    this.trackGarden('merge');
    return step;
  }

  /** 一键合成：把能合的全部合完（含连锁），返回每一步的结果 */
  gardenMergeAll(): GardenMergeStep[] {
    if (this.scene !== 'garden') return [];
    const start = this.settled(this.garden);
    const run = (rec: GardenRec, steps: GardenMergeStep[]): { rec: GardenRec; steps: GardenMergeStep[] } => {
      const g = this.mergeGroup(rec);
      if (!g) return { rec, steps };
      const r = this.applyMerge(rec, g);
      return run(r.rec, [...steps, r.step]);
    };
    const { rec, steps } = run(start, []);
    if (steps.length === 0) {
      this.emit({ type: 'toast', text: '还没有能合成的团子，去池塘多捞几只吧' });
      return [];
    }
    // 结果落在篮子里的，草地有空位就顺手放出来
    const free = rec.slots.map((d, i) => (d || !rec.open[i] ? -1 : i)).filter(i => i >= 0);
    const fromBasket = rec.basket.slice(0, free.length).map(moved);
    const placed = { ...rec, slots: rec.slots.map((d, i) => d ?? fromBasket[free.indexOf(i)] ?? null), basket: rec.basket.slice(fromBasket.length) };
    this.garden = placed;
    this.mergeToast(start, steps);
    this.trackGarden('merge_all');
    return steps;
  }

  /** 点掉草地上冒出来的小花 / 露珠：+1 金币 */
  gardenPickFlower(): number {
    if (this.scene !== 'garden') return 0;
    this.coins += 1;
    this.sfx('coin');
    return 1;
  }

  /** 领取乐园攒下的金币，返回领了多少 */
  gardenCollect(): number {
    if (this.scene !== 'garden') return 0;
    const rec = this.settled(this.garden);
    const n = Math.floor(rec.pending);
    if (n <= 0) return 0;
    this.garden = { ...rec, pending: rec.pending - n };
    this.coins += n;
    this.sfx('piggy');
    this.trackGarden('collect');
    return n;
  }

  /** 今天的每日挑战用哪一关做模板（同一天所有人一样：第 9~100 关里排除夜晚/双钩章与含变脸团子的普通关） */
  dailyLevelIdx(): number {
    const pool = LEVELS
      .map((lv, i) => ({ lv, i }))
      .filter(({ lv, i }) => {
        if (i < 8 || (lv.kind && lv.kind !== 'normal')) return false;
        const ch = Math.floor(i / CHAPTER_LEVELS);
        if (ch === 5 || ch === 6) return false;
        if ((lv.morphs ?? 0) > 0) return false;
        if (rulesForLevel(i).some(r => r.id === 'night' || r.id === 'twin')) return false;
        return true;
      })
      .map(({ i }) => i);
    return pool[hashStr(this.todayFn()) % pool.length];
  }
  /** 今日每日挑战预览摘要（不改变当前状态，供排行榜 Tab 2 预览今日词条与目标） */
  dailyPreview(): {
    day: string;
    levelIdx: number;
    goal: LevelGoal;
    hookLimit?: number;
    mod: ModId | null;
    best: number;
    noPropBest: number;
    wins: number;
  } {
    const day = this.todayFn();
    const rec = this.dailyRec;
    const probe = new ClawGame({ today: () => day });
    probe.forceMod = this.forceMod;
    probe.startDaily();
    const goal: LevelGoal = {
      ...probe.level.goal,
      ...(probe.level.goal.order ? { order: probe.level.goal.order.map(l => ({ ...l })) } : {}),
    };
    return {
      day,
      levelIdx: probe.levelIdx,
      goal,
      ...(probe.level.hookLimit !== undefined ? { hookLimit: probe.level.hookLimit } : {}),
      mod: probe.mod,
      best: rec.best,
      noPropBest: rec.noPropBest ?? 0,
      wins: rec.wins,
    };
  }
  get dailyUnlocked(): boolean { return this.unlock >= DAILY_UNLOCK_LEVEL; }
  get dualRuleIntro(): boolean { return this.levelIdx === 8 * CHAPTER_LEVELS && this.rules.length === 2; }
  /** 当前这局的名字（HUD / 暂停卡 / 结算面板用） */
  get levelLabel(): string { return this.daily ? '每日挑战' : `第 ${this.levelIdx + 1} 关`; }

  /** 今天是否还没签到 */
  get canSign(): boolean { return this.sign.day !== this.todayFn(); }
  /** 本轮已签到天数（0~7）：签满一轮后，到下一个可签到的日子才归零重新开始 */
  get signDays(): number {
    const { n } = this.sign;
    return n >= SIGN_REWARDS.length && this.canSign ? 0 : Math.min(n, SIGN_REWARDS.length);
  }

  /** 本局生效的关卡定义（团子配比每局随机，连败保护可能再放宽） */
  get level(): LevelDef { return this.active; }
  get threeStarTimeRatio(): number {
    if (this.levelIdx < CONFIG.starEarlyLevels) return CONFIG.starTimeRatio3Early;
    const boss = this.level.kind === 'boss';
    if (this.rule('twin')) return boss ? CONFIG.starTimeRatio3TwinBoss : CONFIG.starTimeRatio3Twin;
    return boss ? CONFIG.starTimeRatio3Boss : CONFIG.starTimeRatio3;
  }
  /** 本局生效的章节规则 */
  get rules(): LevelRule[] { return this.active.rules ?? []; }
  /** 本局有没有某条规则（有则返回它） */
  rule(id: RuleId): LevelRule | undefined { return this.rules.find(r => r.id === id); }
  /** 夜晚：这只物品此刻看不看得见（光柱内 / 自己在闪光 / 萤火虫照亮 / 槽里差一只的款）；没有夜晚规则时都看得见 */
  isLit(it: PondItem): boolean {
    const night = this.rule('night');
    if (!night || it.state !== 'pond' || this.lightT > 0) return true;
    const beam = ruleLv(night, RULE_CFG.night.beam);
    if (Math.abs(it.x - this.beamX) < beam + it.r * 0.5) return true;
    if (this.claws.length > 1 && Math.abs(it.x - this.claws[1].x) < beam + it.r * 0.5) return true;
    if (this.flashOn(it)) return true;
    return this.magnetTypes().has(it.typeId);
  }
  /** 夜晚：这只物品此刻是否在自己闪光（Boss 关炸弹不闪；萤火虫一直亮） */
  flashOn(it: PondItem): boolean {
    const night = this.rule('night');
    if (!night) return false;
    const k = it.type.kind;
    if (k === 'firefly') return true;
    if (k === 'puffer' && night.boss) return false;
    if (k === 'rock' || k === 'bubble') return false;
    const every = ruleLv(night, RULE_CFG.night.flashEvery) * (k === 'wild' || k === 'star' ? 0.6 : 1);
    return (this.pondT + it.flashPhase) % every < RULE_CFG.night.flashTime;
  }
  /** 夜晚：此刻全池被照亮的程度 0~1（萤火虫照亮时为 1，最后 0.6 秒渐暗） */
  get lightK(): number { return Math.min(1, this.lightT / 0.6); }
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
  /** 限钩模式（或时间到）下正在等最后一钩结算 */
  get overtime(): boolean {
    return this.scene === 'play' && (this.isHookLimited ? this.hooksLeft <= 0 : this.timeLeft <= 0) && this.clearT <= 0;
  }
  /** 返还 1 钩（供掀荷叶等不扣钩的规则调用；仅限钩关生效） */
  refundHook(): void {
    if (this.isHookLimited) this.hooksLeft += 1;
  }
  /** 商店下一关索引（支持无限递增） */
  get nextLevelIdx(): number { return this.levelIdx + 1; }
  /** 池塘中是否存在可洗牌团子或万能团子 */
  hasPondDolls(): boolean {
    return this.items.some(it => it.state === 'pond' && (it.type.kind === 'doll' || it.type.kind === 'wild'));
  }
  /** 荷叶：这只物品是否正被池面任一荷叶遮住（距离叶心 <= 遮盖半径） */
  isCovered(it: PondItem): boolean {
    return it.state === 'pond'
      && this.lotusLeaves.some(leaf => Math.hypot(it.x - leaf.x, it.y - leaf.y) <= leaf.r);
  }
  /** 池塘中是否存在石头、炸弹团子、弹弹泡、冰封或荷叶这类障碍物（清障锤可用） */
  hasObstacles(): boolean {
    return this.lotusLeaves.length > 0
      || this.items.some(it => it.state === 'pond' && (ClawGame.isObstacle(it) || it.frozen));
  }
  /** 是否为清障锤能敲掉、洗牌时沉底的障碍物 */
  static isObstacle(it: PondItem): boolean {
    const { kind } = it.type;
    return kind === 'rock' || kind === 'puffer' || kind === 'bubble';
  }
  /** 当前是否处于满槽危机或满槽失败救场态（槽确实已满时，魔法棒必须至少腾出 1 格槽位，不能只消池塘） */
  private get needsTrayRelief(): boolean {
    return (this.crisisT > 0 || (this.scene === 'fail' && this.failReason === 'full'))
      && this.tray.every(Boolean);
  }
  /** 当前剩余时间或剩余钩数是否已归零（归零后若救场不能直接通关，回局下一帧就会立刻判负） */
  private get runBudgetExhausted(): boolean {
    return this.isHookLimited ? this.hooksLeft <= 0 : this.timeLeft <= 0;
  }
  needsOrder(id: ItemId): boolean {
    const { goal } = this.level;
    return goal.type === 'order' && !!goal.order?.some(l => l.id === id && (this.kindDone[l.id] ?? 0) < l.n);
  }

  isAidTarget(it: PondItem): boolean {
    if (it.state !== 'pond' || it.morphWarn) return false;
    if (it.type.kind === 'treasure') return this.level.goal.type === 'rescue' && !this.cargoLocked;
    if (it.type.kind === 'wild') return true;
    if (it.type.kind !== 'doll') return false;
    if (this.needsOrder(it.typeId)) return true;
    let count = it.twinPair ? 2 : 1;
    for (const t of this.tray) if (t && (t.typeId === it.typeId || t.typeId === 'wild')) count++;
    return count >= 3;
  }

  private wandPoints(plan: WandPlan): number {
    const shiny = plan.trayIdxs.some(i => this.tray[i]?.shiny)
      || plan.pondItems.some(it => it.shiny) || !!plan.splitItem?.shiny;
    return this.mergeScore(ITEMS[plan.id].score ?? 0, this.comboT > 0 ? this.combo + 1 : 1, plan.id === this.goldenId, shiny);
  }

  /** 估算本次魔法棒消除能否立刻完成本关目标 */
  private wandWouldClear(plan: WandPlan): boolean {
    const { goal } = this.level;
    if (goal.type === 'order') {
      // 跨批共享消除计数；后续仍需打捞或交货时不能消耗最后一棒。
      const complete = (batch: LevelGoal) => batch.type === 'order' && !!batch.order?.length
        && batch.order.every(l => (this.kindDone[l.id] ?? 0) + (l.id === plan.id ? 1 : 0) >= l.n);
      const remaining = this.level.stages?.slice(this.stage) ?? [];
      return complete(goal) && remaining.every(next => complete(next.goal));
    }
    if (this.hasNextStage) return false;
    if (goal.type === 'groups') return this.groupsDone + 1 >= goal.n;
    if (goal.type === 'combo') return (this.comboT > 0 ? this.combo + 1 : 1) >= goal.n;
    if (goal.type === 'score') return this.score + this.wandPoints(plan) >= goal.n;
    return false;
  }
  private readonly wandCounts = new Map<ItemId, number>();

  /** 道具栏每帧只问能不能凑三，真正使用、预览和救场才需要排序选最优组合。 */
  canWand(): boolean {
    const requireTray = this.needsTrayRelief;
    if (requireTray || this.runBudgetExhausted) {
      const plan = this.wandPlan(requireTray);
      return !!plan && (!this.runBudgetExhausted || this.wandWouldClear(plan));
    }
    const counts = this.wandCounts;
    counts.clear();
    for (const it of this.tray) {
      if (it) counts.set(it.typeId, (counts.get(it.typeId) ?? 0) + 1);
    }
    // 与 wandPlan 一样，至少有一只同类池中候选才算可用。
    for (const it of this.items) {
      if (!this.wandCandidate(it)) continue;
      const units = (counts.get(it.typeId) ?? 0) + (it.twinPair ? 2 : 1);
      if (units >= 3) return true;
      counts.set(it.typeId, units);
    }
    return false;
  }
  /** 能腾出格子、在槽满危机时刻和满槽失败面板上救场的道具 */
  static isRescueProp(id: PropId): boolean { return id === 'wand' || id === 'undo'; }
  /** 当前能否「挪一挪」：槽里有团子且暂存区有空格 */
  canStash(): boolean {
    return this.tray.some(Boolean) && this.stash.some(s => s === null);
  }
  /** 失败页仅推荐已有库存，危机期间可另外选择广告救援。 */
  rescueProp(): PropId | null {
    if (this.scene !== 'fail' || this.failReason !== 'full') return null;
    const inv = this.props;
    if (inv.wand > 0 && this.propReady('wand')) return 'wand';
    return inv.undo > 0 && this.propReady('undo') ? 'undo' : null;
  }
  /** 失败时离目标还差多少：gap = 还差几组 / 几分 / 几个，near = 是否「差一点」（≤2 组，分数关 ≥80%，连击关差 1 连，寻宝关差 1 个） */
  failGap(): { cur: number; n: number; gap: number; near: boolean; text: string } {
    const { goal } = this.level;
    const prog = this.goalProgress();
    const { n } = prog;
    // 连击关的进度用本局最高连击（失败时当前连击多半已断）
    const cur = goal.type === 'combo' ? Math.min(this.maxCombo, n) : prog.cur;
    const gap = n - cur;
    const near = goal.type === 'score' ? cur >= n * 0.8
      : goal.type === 'combo' || goal.type === 'rescue' ? gap <= 1
      : gap <= 2;
    const text = goal.type === 'score' ? `${cur} / ${n} 分 · 只差 ${gap} 分`
      : goal.type === 'combo' ? `最高连击 x${cur} / x${n} · 只差 ${gap} 连`
      : goal.type === 'rescue' ? `已寻宝 ${cur} / ${n} 个 · 只差 ${gap} 个`
      : `进度 ${cur} / ${n} · 只差 ${gap} 组`;
    return { cur, n, gap, near, text };
  }
  /** 危机倒计时和失败面板共用同一判定。资源耗尽后只允许能立即通关的一棒。 */
  propReady(id: PropId): boolean {
    if (this.clearT > 0) return false;
    if (this.scene !== 'play' && !(this.scene === 'fail' && this.failReason === 'full')) return false;
    if ((this.crisis || this.scene === 'fail') && !ClawGame.isRescueProp(id)) return false;
    if (id === 'wand') return this.canWand();
    if (this.runBudgetExhausted) return false;
    if (id === 'power') return this.powerLeft <= 0 && this.items.some(it =>
      it.state === 'pond' && !it.frozen && !this.isCovered(it)
      && (it.type.kind === 'doll' || it.type.kind === 'wild' || (it.type.kind === 'treasure' && !this.cargoLocked)));
    if (id === 'shuffle') return this.hasPondDolls() && !this.items.some(it => it.state === 'moving');
    if (id === 'undo') return this.canStash();
    // 洗牌中的障碍暂离池面，等它们落位后再允许清障，以免只清除荷叶。
    return this.shuffleT <= CONFIG.shuffleHold && this.hasObstacles();
  }

  canOfferProp(id: PropId): boolean {
    return this.propReady(id) && (this.props[id] > 0 || (this.scene === 'play' && this.propAdsLeft > 0));
  }

  propPreview(id: PropId): string {
    if (id === 'undo') return `腾出 ${Math.min(this.tray.filter(Boolean).length, this.stash.filter(x => !x).length)} 格，凑齐自动消除`;
    if (id === 'wand') {
      const plan = this.wandPlan(this.needsTrayRelief);
      if (!plan) return '暂无可消除的组合';
      const name = ITEMS[plan.id].name;
      if (this.wandWouldClear(plan)) return `消除${name}，直接通关`;
      if (this.needsOrder(plan.id)) return `消除${name}，订单进度 +1`;
      if (this.level.goal.type === 'score') return `消除${name}，+${this.wandPoints(plan)} 分`;
      return plan.trayIdxs.length ? `消除${name}，腾出 ${plan.trayIdxs.length} 格` : `消除一组${name}`;
    }
    if (id === 'hammer') return `清除 ${this.obstacleCount()} 个障碍，目标上浮`;
    return PROPS[id].desc;
  }

  private obstacleCount(): number {
    return this.lotusLeaves.length + this.items.filter(it => it.state === 'pond' && (ClawGame.isObstacle(it) || it.frozen)).length;
  }

  recommendedProp(): PropId | null {
    if (this.scene !== 'play' || this.paused || this.intro || this.clearT > 0 || this.reviveReadyT > 0) return null;
    if (this.crisis) {
      const inv = this.props;
      const options: PropId[] = ['wand', 'undo'];
      return options.find(id => inv[id] > 0 && this.propReady(id)) ?? options.find(id => this.canOfferProp(id)) ?? null;
    }
    const { cur, n } = this.goalProgress();
    if (this.level.goal.type !== 'rescue' && (n - cur <= 1 || this.level.goal.type === 'score')) {
      const plan = this.wandPlan();
      if (plan && this.wandWouldClear(plan) && this.canOfferProp('wand')) return 'wand';
    }
    if (this.tray.filter(Boolean).length >= CONFIG.traySlots - 1) {
      if (this.canOfferProp('undo')) return 'undo';
      if (this.canOfferProp('wand') && this.wandPlan()?.trayIdxs.length) return 'wand';
    }
    if (this.consecutiveMisses >= 2 && this.canOfferProp('power')) return 'power';
    if (this.obstacleCount() >= 4 && this.canOfferProp('hammer')) return 'hammer';
    const buried = this.items.filter(it => this.isAidTarget(it) && (this.isCovered(it)
      || this.items.some(other => other !== it && other.state === 'pond' && other.y < it.y && Math.abs(other.x - it.x) < other.r)));
    if (buried.some(it => this.isCovered(it)) && this.canOfferProp('hammer')) return 'hammer';
    return buried.length >= 2 && this.canOfferProp('shuffle') ? 'shuffle' : null;
  }

  /* ------------------------------ 场景 ------------------------------ */
  goMenu(): void { this.abandonRun(); this.setScene('menu'); }
  goLevels(): void { this.abandonRun(); this.setScene('levels'); }
  /** 第 idx 关进关前是否先弹局前准备卡（第 1 关是教学关，直接开） */
  needsPrep(idx: number): boolean { return idx > 0; }
  /** 打开第 idx 关的局前准备卡（从失败面板进入时不立即清零连胜，点返回还能回到失败面板复活） */
  openPrep(idx: number): void {
    this.prepFrom = this.scene === 'fail' ? 'fail' : 'levels';
    if (this.prepFrom !== 'fail') this.abandonRun();
    this.prepIdx = idx;
    this.prepPicks = { time: false, wild: false, aim: false };
    this.setScene('prep');
  }
  /** 关闭局前准备卡：从失败面板来的回到失败面板保留复活机会，其余回选关页 */
  closePrep(): void {
    if (this.scene !== 'prep') return;
    if (this.prepFrom === 'fail') this.setScene('fail');
    else this.goLevels();
  }
  /** 准备卡上勾选 / 取消一项加成（金币不够时不让勾） */
  togglePrepBoost(id: BoostId): boolean {
    if (this.scene !== 'prep') return false;
    const on = !this.prepPicks[id];
    if (on && this.prepCost() + BOOSTS[id].price > this.coins) {
      this.sfx('gardenNo');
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
  /** 准备卡「开始」：扣金币并带着加成开局；无新增教学/词条/提示的常规关直接开打，省去二次弹窗 */
  confirmPrep(): void {
    if (this.scene !== 'prep') return;
    const cost = this.prepCost();
    const ok = cost <= this.coins;
    if (ok) this.coins -= cost;
    this.startLevel(this.prepIdx, ok ? this.prepPicks : { time: false, wild: false, aim: false });
    const hasNewInfo = this.ruleFirst || this.dualRuleIntro || !!this.teachProp || !!this.mod || !!this.introNote
      || this.levelIdx % CHAPTER_LEVELS === 0 || !!this.level.tip || this.level.goal.type === 'order';
    if (this.intro && !hasNewInfo) {
      this.intro = false;
      if (this.sideGoal) this.emit({ type: 'toast', text: this.challengeText });
    }
  }
  /** 进入关后小卖部（货架是过关时生成的随机折扣报价） */
  goShop(): void {
    this.shopFrom = 'win';
    this.setScene('shop');
  }
  /** 从选关页进入常驻小卖部：五种道具原价上架、可重复购买；免费广告每天限 1 次 */
  openShop(): void {
    this.shopFrom = 'hub';
    this.shopOffers = PROP_IDS.map(id => ({ id, price: PROPS[id].price, sold: false }));
    this.shopAdUsed = this.storage.getItem('tt_shop_ad_day') === this.todayFn();
    this.setScene('shop');
  }
  /** 大厅子页（乐园 / 签到 / 排行榜）是从首页还是选关大厅打开的，返回时原路回到入口页 */
  hubReturnScene: 'menu' | 'levels' = 'levels';
  /** 离开大厅子页并回到进入前的大厅（首页或选关页） */
  leaveHubSubscene(): void {
    if (this.hubReturnScene === 'menu') this.goMenu();
    else this.goLevels();
  }
  /** 图鉴是从哪里打开的（返回时回到那里） */
  codexFrom: 'levels' | 'garden' = 'levels';
  /** 进入团子图鉴（从乐园进来的，返回时回乐园） */
  goCodex(): void {
    this.codexFrom = this.scene === 'garden' ? 'garden' : 'levels';
    this.setScene('codex');
  }
  /** 离开图鉴 */
  leaveCodex(): void {
    if (this.codexFrom === 'garden') this.setScene('garden');
    else this.goLevels();
  }
  /** 打开每日签到（从首页或选关页打开，盖在当前背景上） */
  goSign(): void {
    if (this.scene === 'menu' || this.scene === 'levels') this.hubReturnScene = this.scene;
    this.setScene('sign');
  }
  /** 打开手账贴纸册 */
  goStickers(): void { this.setScene('stickers'); }
  /** 打开存钱罐（盖在选关页上的卡片） */
  goPiggy(): void { this.setScene('piggy'); }
  /** 打开排行榜（Tab 1 好友 / Tab 2 每日 / Tab 3 周赛） */
  goRank(tab: ClawGame['rankTab'] = 'friends'): void {
    if (this.scene === 'menu' || this.scene === 'levels') this.hubReturnScene = this.scene;
    if (this.scene === 'play') this.abandonRun();
    this.rankTab = tab;
    this.setScene('rank');
  }
  /** 发放排行榜奖励（日榜 / 周赛结算）：累加金币、道具与邮戳/称号徽章；silent 为 true 时不发音效事件（由调用方独占播 rankUp） */
  grantRankReward(reward: {
    coins: number;
    prop?: PropId;
    propCount?: number;
    badgeId?: string;
    title?: string;
    isDailyStamp?: boolean;
  }, silent = false): void {
    const coins = Number.isFinite(reward.coins) ? Math.max(0, Math.floor(reward.coins)) : 0;
    if (coins > 0) this.coins += coins;
    if (reward.prop) {
      const count = reward.propCount === undefined ? 1 : Math.max(0, Math.floor(reward.propCount));
      if (count > 0) {
        const inv = this.props;
        this.props = { ...inv, [reward.prop]: (inv[reward.prop] ?? 0) + count };
      }
    }
    const addStamp = !!reward.isDailyStamp || (!!reward.badgeId && reward.badgeId.includes('stamp'));
    if (reward.badgeId || addStamp) {
      const cos = this.cosmetics;
      const isNewBadge = !reward.badgeId || !cos.badges.includes(reward.badgeId);
      const badges = reward.badgeId && isNewBadge
        ? [...cos.badges, reward.badgeId]
        : cos.badges;
      const isTierTitle = !!reward.badgeId
        && (reward.badgeId.startsWith('tier_') || reward.badgeId === 'weekly_crown')
        && !!reward.title;
      const titles = isTierTitle && reward.title && !cos.titles.includes(reward.title)
        ? [...cos.titles, reward.title]
        : cos.titles;
      this.cosmetics = {
        ...cos,
        badges,
        titles,
        stampCount: cos.stampCount + (addStamp && isNewBadge ? 1 : 0),
      };
    }
    if (!silent) this.sfx(reward.badgeId ? 'rescue' : 'coin');
  }

  /** 贴纸册：没攒够星星的贴纸用金币换 */
  buySticker(id: number): boolean {
    if (this.scene !== 'stickers' || id < 0 || id >= this.visibleStickerPages * STICKERS_PER_PAGE || this.stickerOwned(id)) return false;
    if (this.coins < ECONOMY.stickerPrice) {
      this.emit({ type: 'toast', text: '金币不够啦，去攒点星星吧' });
      return false;
    }
    this.coins -= ECONOMY.stickerPrice;
    const rec = this.stickerRec;
    this.stickerRec = { ...rec, bought: [...rec.bought, id] };
    this.sfx('sticker');
    return true;
  }

  /** 贴纸册：领取贴满一整页的奖励（每页一次） */
  claimPage(page: number): boolean {
    if (this.scene !== 'stickers' || page < 0 || page >= this.visibleStickerPages || !this.pageDone(page) || this.pageClaimed(page)) return false;
    const { prop, n } = ECONOMY.pageReward;
    const inv = this.props;
    this.props = { ...inv, [prop]: inv[prop] + n };
    const rec = this.stickerRec;
    this.stickerRec = { ...rec, claimed: [...rec.claimed, page] };
    this.sfx('rescue');
    this.emit({ type: 'toast', text: `贴满一页：${PROPS[prop].name} ×${n}` });
    return true;
  }

  /** 存钱罐：攒够后看广告打开（演示版直接打开），金币全部到账 */
  openPiggy(demo = true): boolean {
    if (this.scene !== 'piggy') return false;
    const n = this.piggy;
    if (n < CONFIG.piggyOpenMin) {
      this.emit({ type: 'toast', text: `攒到 ${CONFIG.piggyOpenMin} 金币才能打开` });
      return false;
    }
    this.coins += n;
    this.piggy = 0;
    this.sfx('piggy');
    this.emit({ type: 'toast', text: `${demo ? '演示：' : ''}看完广告，存钱罐 ${n} 金币到账` });
    return true;
  }

  get shareHelpRewardAvailable(): boolean {
    return this.storage.getItem('tt_share') !== this.todayFn();
  }

  /** 失败面板「分享求助」：调起平台分享，每天第一次分享送 1 个智能暂存 */
  shareHelp(): boolean {
    if (this.scene !== 'fail') return false;
    const title = `我在${this.levelLabel}卡住了，${this.failGap().text}，快来帮我捞团子！`;
    const shared = this.shareFn(title);
    const today = this.todayFn();
    const first = this.storage.getItem('tt_share') !== today;
    if (first) {
      this.storage.setItem('tt_share', today);
      const inv = this.props;
      this.props = { ...inv, undo: inv.undo + 1 };
    }
    this.sfx('coin');
    this.emit({
      type: 'toast',
      text: `${shared === 'saved' ? '已保存分享卡' : shared ? '已打开分享' : '演示：已分享'}${first ? '，送你 1 个智能暂存' : '（每天只送一次道具）'}`,
    });
    return true;
  }

  /** 开始今天的每日挑战：同一天所有人用同一个随机种子打同一关（不弹准备卡、没有连胜奖励和连败保护） */
  startDaily(): void {
    const idx = this.dailyLevelIdx();
    this.startLevel(idx, {}, seededRandom(hashStr(`daily-${this.todayFn()}`)));
  }

  /** 重开这一局（每日挑战重开还是今天的挑战） */
  restart(): void {
    if (this.daily) this.startDaily();
    else this.startLevel(this.levelIdx);
  }

  /** 本局的章节规则：每日挑战不带规则；连败保护时强度降 1 级、关掉 Boss 变化 */
  private rulesFor(idx: number): LevelRule[] {
    const raw = this.forceRule ?? (this.daily ? [] : rulesForLevel(idx));
    return this.eased ? raw.map(r => ({ ...r, lv: Math.max(1, r.lv - 1), boss: false })) : raw.map(r => ({ ...r }));
  }

  /** 双钩：组数关目标加几组、限时减几秒（双钩出手快） */
  private withTwin(lv: LevelDef): LevelDef {
    const twin = lv.rules?.find(r => r.id === 'twin');
    if (!twin) return lv;
    const { goalPlus, timeMinus } = RULE_CFG.twin;
    const goal: LevelGoal = lv.goal.type === 'groups' ? { ...lv.goal, n: lv.goal.n + goalPlus } : lv.goal;
    return { ...lv, goal, time: lv.time - timeMinus };
  }

  /** 生成本局生效的关卡：随机出团子配比；同一关连败后加时并去掉一款团子 */
  private buildLevel(idx: number): LevelDef {
    // 只从本章名单里抽；章节头两关优先让本章新团子露面
    const fresh = idx % CHAPTER_LEVELS < 2 ? newDollsOf(idx) : [];
    const { lv, n } = this.streak;
    this.eased = !this.daily && lv === idx && n >= CONFIG.streakEaseFrom;
    const rules = this.rulesFor(idx);
    const rawTpl = getLevelDef(idx);
    const tpl = this.daily ? { ...rawTpl, morphs: 0 } : rawTpl;
    const base: LevelDef = this.withTwin({
      ...tpl, dolls: rollDolls(tpl.dolls, this.rng, rosterOf(idx), fresh),
      ...(rules.length ? { rules } : {}),
    });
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
    const hookLimited = (base.hookLimit ?? 0) > 0;
    const tip = hookLimited
      ? (canDrop ? `别灰心，这局多 ${CONFIG.streakHookBonus} 钩、少一款团子` : `别灰心，这局多给 ${CONFIG.streakHookBonus} 钩`)
      : (canDrop ? `别灰心，这局多 ${CONFIG.streakTimeBonus} 秒、少一款团子` : `别灰心，这局多给 ${CONFIG.streakTimeBonus} 秒`);
    return {
      ...base, dolls, goal, tip,
      time: base.time + CONFIG.streakTimeBonus,
      ...(hookLimited ? { hookLimit: (base.hookLimit ?? 0) + CONFIG.streakHookBonus } : {}),
    };
  }

  /** 订单关：按本局配比生成订单明细 */
  private withOrder(lv: LevelDef): LevelDef {
    if (lv.goal.type !== 'order') return lv;
    const order = makeOrder(lv.dolls, lv.goal.n, this.rng);
    if (lv.feature === 'batch' && order.length > 1 && !lv.stages) {
      const cut = Math.ceil(order.length / 2);
      const batch = (lines: OrderLine[]): LevelGoal => ({
        type: 'order', order: lines, n: lines.reduce((sum, line) => sum + line.n, 0),
      });
      return { ...lv, goal: batch(order.slice(0, cut)), stages: [{ goal: batch(order.slice(cut)), cargo: '第二批' }] };
    }
    const goal: LevelGoal = { type: 'order', n: order.reduce((sum, l) => sum + l.n, 0), order };
    if (!lv.distract) return { ...lv, goal };
    // 订单干扰：订单外的某一款多 1 组（每款仍是 3 的倍数，且不超过单款上限）
    const outside = DOLL_IDS.filter(id => (lv.dolls[id] ?? 0) > 0 && (lv.dolls[id] ?? 0) < MAX_GROUPS_PER_KIND * 3
      && !order.some(l => l.id === id));
    const extra = outside[Math.floor(this.rng() * outside.length)];
    return extra ? { ...lv, goal, dolls: { ...lv.dolls, [extra]: (lv.dolls[extra] ?? 0) + 3 } } : { ...lv, goal };
  }

  /** 订单干扰关里，这只是不是订单外的团子（平时偏爱浅水区） */
  private isDistractor(it: PondItem): boolean {
    const { goal, distract } = this.level;
    return !!distract && it.type.kind === 'doll' && !(goal.order ?? []).some(l => l.id === it.typeId);
  }

  /** 抽本局词条：Ch.8 轻搭配与章内 p=5 回血关允许携带友好词条，其余有章节规则的关不出随机词条 */
  private pickMod(idx: number, lv: LevelDef): ModId | null {
    if (this.forceMod !== undefined) return this.forceMod;
    if (this.daily) return MOD_IDS[Math.floor(this.rng() * MOD_IDS.length)];   // 每日挑战不看上一局，保证同一天词条一致
    if (lv.feature || idx + 1 < CONFIG.modFromLevel) return null;
    const ch = Math.floor(idx / CHAPTER_LEVELS);
    const p = idx % CHAPTER_LEVELS;
    if (lv.rules?.length) {
      if (ch === 7) {
        const paired = CH8_RULE_MODS[lv.rules[0].id] ?? 'golden';
        if (!this.eased && lv.kind !== 'breather') return paired;
        if (MODS[paired].gentle) return paired;
        const gentle = MOD_IDS.filter(id => MODS[id].gentle);
        return gentle[Math.floor(this.rng() * gentle.length)];
      }
      if (p === 5) {
        const gentle = MOD_IDS.filter(id => MODS[id].gentle);
        const cand = gentle.filter(id => id !== this.lastMod);
        const pool = cand.length ? cand : gentle;
        return pool[Math.floor(this.rng() * pool.length)];
      }
      return null;   // 其余有章节规则的关不再抽随机词条，免得规则过载
    }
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
      : goal.type === 'rescue' ? this.rescueDone
      : (goal.order ?? []).reduce((sum, l) => sum + Math.min(l.n, this.kindDone[l.id] ?? 0), 0);
    return { cur: Math.min(cur, goal.n), n: goal.n };
  }

  /** 每次开局选一项可以在本关完成的小挑战，不消耗关卡随机序列。 */
  private chooseSideGoal(): SideGoal | null {
    if (this.daily) return null;
    const options: SideGoal[] = ['precise'];
    const goal = this.level.goal;
    if (goal.type !== 'combo' && goal.type !== 'rescue' && (goal.type !== 'groups' || goal.n >= 3)) options.push('combo');
    if (this.items.filter(isRareDoll).length >= 2) {
      options.push('rare');
    }
    if (!this.usedAnyAid) options.push('clean');
    const prev = this.sideGoal ? options.indexOf(this.sideGoal) : -1;
    return options[prev < 0 ? this.levelIdx % options.length : (prev + 1) % options.length];
  }

  get challengeDone(): boolean {
    switch (this.sideGoal) {
      case 'precise': return this.preciseCount >= 3;
      case 'combo': return this.maxCombo >= 3;
      case 'rare': return this.rareCaught >= 2;
      case 'clean': return !this.usedAnyAid && this.scene === 'win';
      default: return false;
    }
  }

  get challengeText(): string {
    let goal: string;
    switch (this.sideGoal) {
      case 'precise': goal = `精准抓取 ${Math.min(this.preciseCount, 3)}/3`; break;
      case 'combo': goal = `最高连击 ${Math.min(this.maxCombo, 3)}/3`; break;
      case 'rare': goal = `抓稀有或传说团子 ${Math.min(this.rareCaught, 2)}/2`; break;
      case 'clean': goal = '不用道具、不复活'; break;
      default: return '';
    }
    if (this.sideGoal === 'clean' && this.usedAnyAid) return '本局已用助力，正常通关仍有奖励';
    return `${this.challengeDone ? '已达成' : '可选'} · ${goal} · 通关多得 ${CONFIG.challengeCoins} 币`;
  }

  /** 开始第 idx 关（0 起） */
  startLevel(idx: number, boosts: Partial<Record<BoostId, boolean>> = {}, dailyRng?: Rng): void {
    // 上一局没打完就开新局（重开 / 失败后放弃）= 连胜中断
    this.abandonRun();
    this.levelIdx = idx;
    // 每日挑战：这一局整局用当天的种子，所有人开局一样；普通关换回平时的随机源
    this.daily = !!dailyRng;
    this.recordDay = this.daily ? this.todayFn() : '';
    this.hooksUsed = 0;
    this.rng = dailyRng ?? this.baseRng;
    const base = this.withOrder(this.buildLevel(idx));
    const retryWild = !this.daily && idx === 6 && this.streak.lv === idx && this.streak.n > 0 && !this.eased;
    // 开局连胜奖励 + 局前准备卡加成：加时（限钩关折算加钩）、多放万能团子、精准虚线；每日挑战人人一样，不吃连胜
    const bonus = ClawGame.streakReward(this.daily ? 0 : this.winStreak);
    this.streakBonus = bonus.tier;
    const hookLimited = (base.hookLimit ?? 0) > 0;
    const hookLimit = hookLimited ? (base.hookLimit ?? 0) + bonus.hooks + (boosts.time ? CONFIG.boostHooks : 0) : undefined;
    const lv: LevelDef = {
      ...base,
      time: base.time + bonus.time + (boosts.time ? CONFIG.boostTime : 0),
      wilds: base.wilds + bonus.wild + (boosts.wild ? 1 : 0) + (retryWild ? 1 : 0),
      ...(hookLimit !== undefined ? { hookLimit } : {}),
    };
    this.active = lv;
    this.stage = 0;
    this.gearHooks = 0;
    this.isHookLimited = hookLimited;
    this.hooksMax = hookLimit ?? 0;
    this.hooksLeft = this.hooksMax;
    this.rescueDone = 0;
    this.aimGuideLeft = boosts.aim ? CONFIG.boostAimHooks : 0;
    this.usedAnyAid = BOOST_IDS.some(id => !!boosts[id]);
    this.runOpen = !this.daily;   // 每日挑战不影响连胜
    this.comboT = 0; this.feverT = 0; this.crisisT = 0; this.clearT = 0;
    this.failCounted = false;
    this.score = 0; this.combo = 0; this.groupsDone = 0; this.kindDone = {}; this.maxCombo = 0;
    this.preciseCount = 0;
    this.preciseStreak = 0;
    this.missCount = 0;
    this.quickRiseReady = false;
    this.rareCaught = 0;
    this.winChallengeCoins = 0;
    this.catchStreak = 0;
    this.timeLeft = lv.time; this.lastTickSec = Math.ceil(lv.time);
    this.reviveUsed = false; this.failReason = '';
    this.reviveReadyT = 0;
    this.propAdsLeft = CONFIG.propAdsPerRun;
    this.consecutiveMisses = 0;
    this.winBossBonus = null;
    this.lastWinDelta = null;
    this.items = []; this.tray = Array(CONFIG.traySlots).fill(null);
    this.stash = Array(CONFIG.stashSlots).fill(null);
    this.runCatch = []; this.lastCatch = [];
    this.powerLeft = bonus.power;
    this.shuffleT = 0;
    this.shuffleHooksLeft = 0;
    this.hammerGuardT = 0;
    this.shake = 0;
    this.slipBanner = 0;
    this.hitStop = 0;
    this.setupClaws(lv);
    this.setupBelt();
    this.lotusLeaves = [];
    this.lotusSpawnT = 0;
    this.vortexDir = 1;
    this.vortexFlipT = 0;
    this.lightT = 0;

    // 生成物品：位置随机采样 + 碰撞排斥（传送带关改为按水道排队，见 placeOnBelt）
    const P = CONFIG.pond;
    // 首章先让每款都露面，随机一款留在深水。只约束初始位置，开局后自然游动。
    const roster = (Object.keys(lv.dolls) as DollId[]).filter(id => lv.dolls[id]);
    const opening = !this.daily && idx < CHAPTER_LEVELS && !this.rules.length ? shuffled(roster, this.rng) : [];
    // 首关未通关时，浅水摆三只小猫，另外两款也留在摆动路径上。
    const tutorial = idx === 0 && this.unlock === 1 && opening.length === 3 && (lv.dolls.cat ?? 0) >= 3;
    if (tutorial) {
      opening.splice(opening.indexOf('cat'), 1);
      opening.splice(0, 0, 'cat');
      opening.splice(2, 0, 'cat');
      opening.push('cat');
    }
    const deepSlot = tutorial ? 1 : opening.length ? Math.floor(this.rng() * opening.length) : -1;
    const laneWidth = (P.x1 - P.x0 - 24) / Math.max(1, opening.length);
    const deepX = P.x0 + 12 + (deepSlot + 0.5) * laneWidth;
    for (const [i, id] of opening.entries()) {
      const [r0, r1] = SIZE_RANGE[ITEMS[id].rarity!];
      const x = P.x0 + 12 + (i + 0.5) * laneWidth + this.rand(-4, 4);
      const y = i === deepSlot ? this.rand(406, 448) : this.rand(274, 297);
      const item = new PondItem(id, x, y, this.rand(r0, r1), this.rng);
      if (tutorial && id === 'cat') item.pauseT = 4.5;
      this.items.push(item);
    }
    const spawnOne = (typeId: ItemId, bandKey: string): PondItem => {
      const [y0, y1] = SPAWN_BANDS[bandKey];
      const [r0, r1] = SIZE_RANGE[bandKey];
      const r = this.rand(r0, r1);
      // 拥挤时保留最宽松的候选点，避免最后一次随机回退把另一只团子完全盖住。
      let bestGap = -Infinity;
      let bestX = 0, bestY = 0;
      for (let attempt = 0; attempt < 60; attempt++) {
        const x = this.rand(P.x0 + r + 4, P.x1 - r - 4);
        const y = this.rand(Math.max(y0, P.y0 + r + 4), Math.min(y1, P.y1 - r - 4));
        let gap = opening.length && y < 450 ? Math.abs(x - deepX) - r - 18 : Infinity;
        for (const other of this.items) {
          gap = Math.min(gap, Math.sqrt(dist2(x, y, other.ax, other.ay)) - r - other.r);
          if (gap <= bestGap) break;
        }
        if (gap > bestGap) { bestGap = gap; bestX = x; bestY = y; }
        if (bestGap >= 10) break;
      }
      const item = new PondItem(typeId, bestX, bestY, r, this.rng);
      this.items.push(item);
      return item;
    };
    roster.forEach(typeId => {
      const placed = opening.filter(id => id === typeId).length;
      for (let i = placed; i < (lv.dolls[typeId] ?? 0); i++) spawnOne(typeId, ITEMS[typeId].rarity!);
    });
    const night = lv.rules?.find(r => r.id === 'night');
    const extras: [ItemId, number][] = [
      ['rock', lv.rocks], ['puffer', lv.puffers], ['star', lv.stars], ['wild', lv.wilds], ['bubble', lv.bubbles ?? 0],
      ['firefly', night ? ruleLv(night, RULE_CFG.night.fireflies) : 0],
      ['treasure', lv.goal.type === 'rescue' ? lv.goal.n : 0],
    ];
    extras.forEach(([id, n]) => Array.from({ length: n }).forEach(() => spawnOne(id, id)));
    if (lv.feature === 'gate') {
      for (const it of this.items) {
        if (it.typeId === 'treasure') it.ay = it.y = Math.max(450, it.ay);
      }
    }
    if (idx === 106) {
      this.items.filter(it => it.typeId === 'treasure').forEach((it, i) => { it.x = it.ax = 94 + 187 * i; });
    }
    if (idx === 102) {
      this.items.filter(it => it.typeId === 'wild').forEach(it => { it.ay = it.y = 456; });
    }
    // 蜂蜜 / 磁铁 / 丝带双胞胎 / 变脸互相排斥（单只最多带 1 个特殊标记）
    const plain = shuffled(this.items.filter(it => it.type.kind === 'doll'), this.rng);
    plain.slice(0, lv.honey ?? 0).forEach(it => { it.honey = true; });
    plain.slice(lv.honey ?? 0, (lv.honey ?? 0) + (lv.magnets ?? 0)).forEach(it => { it.magnet = true; });
    // 丝带双胞胎：将同款未带特殊标记的每 2 只合并为 1 只 twinPair（半径 +4px），守恒保持基础池 3 的倍数
    const twinGoal = lv.twinPairs ?? 0;
    if (twinGoal > 0) {
      const order = shuffled(DOLL_IDS.filter(id => (lv.dolls[id] ?? 0) >= 2), this.rng);
      let made = 0;
      let guard = 0;
      while (made < twinGoal && guard++ < 20) {
        const avail = order.filter(id =>
          this.items.filter(it => it.typeId === id && !it.honey && !it.magnet && !it.twinPair).length >= 2);
        if (avail.length === 0) break;
        const freshKind = avail.find(id => !this.items.some(it => it.typeId === id && it.twinPair));
        const pickId = freshKind ?? avail[Math.floor(this.rng() * avail.length)];
        const pair = this.items.filter(it => it.typeId === pickId && !it.honey && !it.magnet && !it.twinPair).slice(0, 2);
        if (pair.length < 2) break;
        const [keep, drop] = pair;
        keep.twinPair = true;
        keep.r += 4;
        keep.ax = Math.max(P.x0 + keep.r + 4, Math.min(P.x1 - keep.r - 4, keep.ax));
        keep.ay = Math.max(P.y0 + keep.r + 4, Math.min(P.y1 - keep.r - 4, keep.ay));
        keep.x = keep.ax; keep.y = keep.ay;
        this.items = this.items.filter(it => it !== drop);
        made++;
      }
    }
    // 变脸团子：作为基础 3 倍数池外的纯额外红利位追加，挑 2 款本局出场款作为主/副形态
    const morphGoal = lv.morphs ?? 0;
    const activeKinds = DOLL_IDS.filter(id => (lv.dolls[id] ?? 0) > 0);
    if (morphGoal > 0 && activeKinds.length >= 2) {
      for (let k = 0; k < morphGoal; k++) {
        const [primary, secondary] = shuffled(activeKinds, this.rng).slice(0, 2);
        const it = spawnOne(primary, ITEMS[primary].rarity as string);
        it.morphId = secondary;
        it.morphT = k === 0 ? 0 : this.rand(1.0, 2.0);
      }
    }
    this.markShiny();
    if (this.beltLanes.length) this.placeOnBelt();
    this.setupVortex();
    this.setupLotus();
    this.markFrozen();
    // 规则卡：本章第一次见到这条规则（看过就记下；每日挑战没有规则）
    const ruleIds = this.rules.map(r => r.id);
    this.ruleFirst = ruleIds.some(id => !this.rulesSeen.includes(id));
    this.markRulesSeen(ruleIds);
    if (night && this.ruleFirst) this.lightT = RULE_CFG.night.openLight;

    // 局内词条
    this.mod = this.pickMod(idx, lv);
    if (this.mod) this.lastMod = this.mod;
    this.modT = 0; this.tideWas = false; this.schoolT = CONFIG.schoolRetarget;
    this.blockedPairs.clear();
    const kinds = DOLL_IDS.filter(id => (lv.dolls[id] ?? 0) > 0);
    this.goldenId = this.mod === 'golden' ? kinds[Math.floor(this.rng() * kinds.length)] : null;
    if (this.mod === 'school') this.retargetSchools();
    // 道具引导：前几关各介绍一个还没认识的道具，开局说明弹框多一行说明，道具栏上对应按钮闪一阵
    const teach = this.daily ? undefined : PROP_TEACH[idx];
    this.teachProp = teach && !this.propSeen.includes(teach) ? teach : null;
    this.teachT = 0;
    if (this.teachProp) {
      this.markPropSeen(this.teachProp);
      this.teachT = CONFIG.teachTime;
      const bag = this.props;
      this.props = { ...bag, [this.teachProp]: bag[this.teachProp] + 1 };
    }
    this.refreshAssist();   // 订单干扰：订单外的团子一开局就往浅水区游
    this.sideGoal = this.chooseSideGoal();
    this.setupGuests();

    this.setScene('play');
    this.intro = this.introOn;
    // 开局额外提示：连败保护第二档对症送 1 个道具（多障碍/荷叶/冰封送清障锤，其余送魔法棒）> 连胜奖励 > 闪光组；每日挑战都没有
    const s = this.streak;
    const gift = !this.daily && s.lv === idx && s.n >= CONFIG.streakGiftFrom && !s.gift;
    let giftProp: PropId | null = null;
    if (gift) {
      const obsCount = lv.rocks + lv.puffers + (lv.bubbles ?? 0);
      const hasLotusOrFrozen = !!this.rule('lotus') || this.items.some(it => it.frozen);
      giftProp = obsCount >= 4 || hasLotusOrFrozen ? 'hammer' : 'wand';
      const inv = this.props;
      this.props = { ...inv, [giftProp]: inv[giftProp] + 1 };
      this.streak = { ...s, gift: true };
    }
    this.introNote = this.daily ? ''
      : retryWild ? '多了一只彩虹团子，抓它能帮你凑三'
      : giftProp ? `送你 1 个${PROPS[giftProp].name}，加油`
      : bonus.tier > 0 ? `${this.winStreak} 连胜奖励：${ClawGame.streakRewardText(this.winStreak, this.isHookLimited)}`
      : this.shinyIds.length > 0 ? `闪光${this.shinyIds.map(id => ITEMS[id].name).join('、')}出现了！`
      : this.guests.length ? '客人来了：先凑齐谁要的团子，就拿谁的奖励'
      : '';
    // 有说明弹框时提示写在弹框里；没有弹框（测试 / 模拟）时照旧弹 toast
    if (this.introNote && !this.intro) this.emit({ type: 'toast', text: this.introNote });
    if (this.shinyIds.length > 0) this.sfx('shiny');
    this.runSec = 0;
    this.trackFn('level_start', { ...this.runData(), kind: this.level.kind ?? '' });
  }

  /** 关掉开局说明弹框，正式开打（倒计时从这一刻才开始走） */
  beginPlay(): void {
    if (this.scene !== 'play' || !this.intro) return;
    this.intro = false;
  }

  /**
   * 闪光组：乐园里合到 3 级的款，池里每 3 只一组按概率整组变闪光（同组一起闪，保证凑得齐）。
   * 用平时的随机源判定，不打乱每日挑战的种子序列；每日挑战人人一样，不出闪光
   */
  private markShiny(): void {
    this.shinyIds = [];
    if (this.daily) return;
    DOLL_IDS.filter(id => this.shinyUnlocked(id)).forEach(id => {
      const mates = this.items.filter(it => it.typeId === id && !it.twinPair && it.morphId === null);
      const groups = Array.from({ length: Math.floor(mates.length / 3) }, (_, k) => mates.slice(k * 3, k * 3 + 3));
      const hit = groups.filter(() => this.baseRng() < GARDEN.shinyChance);
      hit.forEach(g => g.forEach(it => { it.shiny = true; }));
      if (hit.length > 0) this.shinyIds = [...this.shinyIds, id];
    });
  }

  /** 钩子是否正在干活（下落 / 闭合 / 拉升）或有团子正飞向槽位 */
  private hookBusy(): boolean {
    return this.claws.some(c => c.state === 'DROP' || c.state === 'CLOSE' || c.state === 'RISE')
      || this.items.some(it => it.state === 'deliver');
  }

  /* ------------------------------ 章节规则 ------------------------------ */
  /** 开局摆好钩子：双钩规则下左右两个钩子反相摆动，否则一个钩子在正中 */
  private setupClaws(lv: LevelDef): void {
    const twin = lv.rules?.find(r => r.id === 'twin');
    this.twinSwapK = 1;
    if (!twin) {
      const pace = this.levelIdx < CHAPTER_LEVELS && !this.daily ? CONFIG.introSwingPace : CONFIG.swingPace;
      this.claws = [newClaw(CONFIG.W / 2, CONFIG.clawSwingAmplitude, pace)];
      return;
    }
    const { centers, amp, swingMul, rightMul } = RULE_CFG.twin;
    const mul = ruleLv(twin, swingMul);
    this.claws = [
      newClaw(centers[0], amp, mul, 0),
      newClaw(centers[1], amp, mul * ruleLv(twin, rightMul), Math.PI),
    ];
    this.twinSwapT = RULE_CFG.twin.swapEvery;
    this.twinSwapK = 1;
  }

  /** 传送带：按强度定水道条数和初始流向（上 → 中 ← 下 →） */
  private setupBelt(): void {
    const belt = this.rule('belt');
    if (!belt) {
      this.beltLanes = []; this.beltDirs = [];
      return;
    }
    const n = ruleLv(belt, RULE_CFG.belt.lanes);
    this.beltLanes = n >= 3 ? [292, 380, 468] : [314, 446];
    this.beltDirs = this.beltLanes.map((_, i) => (i % 2 ? -1 : 1));
    this.beltFlipT = RULE_CFG.belt.flipEvery;
  }

  /** 传送带一圈的长度（池塘宽 + 两侧外延） */
  private get beltLoop(): { x0: number; len: number } {
    const P = CONFIG.pond, m = RULE_CFG.belt.margin;
    return { x0: P.x0 - m, len: P.x1 - P.x0 + m * 2 };
  }

  /**
   * 传送带开局排队：物品按稀有度权重分进各条水道（好东西偏深处），每条水道里等间距排开；
   * 最上层水道按强度留出 gaps 个空隙，空隙下方的下层团子才抓得到
   */
  private placeOnBelt(): void {
    const belt = this.rule('belt');
    if (!belt) return;
    const lanes = this.beltLanes.length;
    const pond = this.items.filter(it => it.state === 'pond');
    const buckets: PondItem[][] = this.beltLanes.map(() => []);
    // 加权分配：按权重算每条水道当前的「欠账」，谁欠得多先进谁；寻宝礼盒固定留在深水区最底水道
    pond.forEach(it => {
      if (it.type.kind === 'treasure') {
        buckets[lanes - 1].push(it);
        return;
      }
      const key = it.type.kind === 'doll' ? it.type.rarity ?? 'common' : it.typeId;
      const pref = (BELT_LANE_PREF[key] ?? [1, 1, 1]).slice(0, 3);
      const w = lanes === 2 ? [pref[0] + pref[1] * 0.5, pref[2] + pref[1] * 0.5] : pref;
      const total = w.reduce((a, b) => a + b, 0) || 1;
      const pick = w
        .map((wi, i) => ({ i, score: (wi / total) * (pond.length / lanes) - buckets[i].length + this.rng() * 0.8 }))
        .sort((a, b) => b.score - a.score)[0].i;
      buckets[pick].push(it);
    });
    // 每条水道最多放得下的只数（留出空隙后）：上层放不下的往下挪，最下层放不下的往上挪（不挪走深水区大礼盒）
    const { x0, len } = this.beltLoop;
    const gap = RULE_CFG.belt.gapW;
    const cap = (i: number) => Math.floor((len - (i === 0 ? ruleLv(belt, RULE_CFG.belt.gaps) * gap : 0)) / 34);
    // 上层水道最多放平均数（上层太满就几乎没有空隙够到下层），多的往最下层匀
    const avg = Math.ceil(pond.length / lanes);
    if (buckets[0].length > avg) buckets[lanes - 1].push(...buckets[0].splice(avg));
    // 每条放不下的挪到下一条（最下层的挪回最上层，上层的容量已经扣掉空隙）
    buckets.forEach((b, i) => {
      const limit = cap(i);
      if (b.length <= limit) return;
      const keepTreasures = b.filter(it => it.type.kind === 'treasure');
      const movable = b.filter(it => it.type.kind !== 'treasure');
      const keepMovable = Math.max(0, limit - keepTreasures.length);
      const over = movable.splice(keepMovable);
      buckets[i] = [...keepTreasures, ...movable];
      buckets[(i + 1) % lanes].push(...over);
    });
    buckets.forEach((b, i) => {
      const items = shuffled(b, this.rng);
      const gaps = i === 0 ? ruleLv(belt, RULE_CFG.belt.gaps) : 0;
      // 一圈分成 items.length + gaps 份，空隙占的份额更宽
      const unit = len / Math.max(1, items.length + gaps * (gap / 34));
      const slots = Array.from({ length: items.length + gaps }, (_, k) => k);
      // 空隙均匀插在队列里
      const gapAt = new Set(Array.from({ length: gaps }, (_, g) => Math.floor(((g + 0.5) * slots.length) / Math.max(1, gaps))));
      const start = this.rng() * len;
      let pos = start, k = 0;
      slots.forEach(s => {
        if (gapAt.has(s)) { pos += unit * (gap / 34); return; }
        const it = items[k++];
        if (!it) return;
        it.lane = i;
        it.ax = x0 + (((pos % len) + len) % len);
        it.ay = this.beltLanes[i];
        it.x = it.ax; it.y = it.ay;
        pos += unit;
      });
    });
  }

  /** 传送带：给一只回到池里的物品就近分配一条水道 */
  private joinBelt(it: PondItem): void {
    if (!this.beltLanes.length) return;
    const lane = this.beltLanes
      .map((y, i) => ({ i, d: Math.abs(y - it.ay) }))
      .sort((a, b) => a.d - b.d)[0].i;
    it.lane = lane;   // y 由 updateBeltItem 平滑滑到水道中心
  }

  /** 漩涡：根据轨道（0=外圈，1=内圈）与角度计算椭圆轨道坐标 */
  private vortexPos(ring: number, angle: number): { x: number; y: number } {
    const { cx, cy, outerRx, outerRy, innerRx, innerRy } = RULE_CFG.vortex;
    const rx = ring === 1 ? innerRx : outerRx;
    const ry = ring === 1 ? innerRy : outerRy;
    return { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry };
  }

  /** 漩涡开局布阵：普通团子/石头/炸弹优先外圈，稀有/传说/万能/寻宝优先内圈，各环等角间距排列 */
  private setupVortex(): void {
    const vortex = this.rule('vortex');
    this.vortexDir = 1;
    this.vortexFlipT = vortex ? RULE_CFG.vortex.flipEvery : 0;
    if (!vortex) return;
    const pond = this.items.filter(it => it.state === 'pond');
    const innerPri = (it: PondItem): number => {
      if (it.type.kind === 'treasure') return 4;
      if (it.type.kind === 'wild') return 3;
      if (it.type.kind === 'doll' && it.type.rarity === 'legend') return 2;
      if (it.type.kind === 'doll' && it.type.rarity === 'rare') return 1;
      return 0;
    };
    const innerCand = shuffled(pond.filter(it => innerPri(it) > 0), this.rng)
      .sort((a, b) => innerPri(b) - innerPri(a));
    const innerCap = Math.max(8, Math.min(12, Math.ceil(pond.length * 0.45)));
    const inner = innerCand.slice(0, innerCap);
    const innerSet = new Set(inner);
    const outer = shuffled(pond.filter(it => !innerSet.has(it)), this.rng);
    const placeRing = (group: PondItem[], ring: number) => {
      if (group.length === 0) return;
      const base = this.rand(0, Math.PI * 2);
      group.forEach((it, i) => {
        const ang = base + (Math.PI * 2 * i) / group.length;
        const pos = this.vortexPos(ring, ang);
        it.vortexRing = ring;
        it.vortexAngle = ang;
        it.ax = pos.x; it.ay = pos.y;
        it.x = pos.x; it.y = pos.y;
      });
    };
    placeRing(outer, 0);
    placeRing(inner, 1);
  }

  /** 漩涡：按角速度推进轨道角并计算新坐标（供物品与荷叶共用） */
  private vortexStep(ring: number, angle: number, dt: number): { angle: number; x: number; y: number } {
    const vortex = this.rule('vortex');
    if (!vortex) return { angle, ...this.vortexPos(ring, angle) };
    const spd = ruleLv(vortex, ring === 1 ? RULE_CFG.vortex.innerSpd : RULE_CFG.vortex.outerSpd) * this.vortexDir;
    const next = angle + spd * dt * this.shufflePace;
    return { angle: next, ...this.vortexPos(ring, next) };
  }

  /** 漩涡：推进单个在轨物品的公转角度并同步坐标 */
  private updateVortexItem(it: PondItem, dt: number): void {
    if (it.vortexRing < 0) return;
    const { angle, x, y } = this.vortexStep(it.vortexRing, it.vortexAngle, dt);
    it.vortexAngle = angle;
    it.ax = x; it.ay = y;
    it.x = x; it.y = y;
  }

  /** 漩涡：让落回池塘或复活飞回的物品按就近位置重新挂入轨道 */
  private joinVortex(it: PondItem): void {
    const vortex = this.rule('vortex');
    if (!vortex) return;
    const { cx, cy, outerRx, outerRy, innerRx, innerRy } = RULE_CFG.vortex;
    const dOuter = Math.abs(Math.hypot((it.ax - cx) / outerRx, (it.ay - cy) / outerRy) - 1);
    const dInner = Math.abs(Math.hypot((it.ax - cx) / innerRx, (it.ay - cy) / innerRy) - 1);
    const ring = it.vortexRing >= 0 ? it.vortexRing : (dInner < dOuter ? 1 : 0);
    const rx = ring === 1 ? innerRx : outerRx;
    const ry = ring === 1 ? innerRy : outerRy;
    it.vortexRing = ring;
    it.vortexAngle = Math.atan2((it.ay - cy) / ry, (it.ax - cx) / rx);
    const pos = this.vortexPos(ring, it.vortexAngle);
    it.ax = pos.x; it.ay = pos.y;
    it.x = pos.x; it.y = pos.y;
  }

  /** 荷叶：开局铺叶（lotus+vortex 挂外圈，lotus+belt 随上层水道，单规则水池慢漂） */
  private setupLotus(): void {
    const lotus = this.rule('lotus');
    this.lotusLeaves = [];
    this.lotusSpawnT = lotus?.boss ? RULE_CFG.lotus.bossEvery : 0;
    if (!lotus) return;
    const n = ruleLv(lotus, RULE_CFG.lotus.leaves);
    const r = RULE_CFG.lotus.radius;
    const P = CONFIG.pond;
    if (this.rule('vortex')) {
      const vn = Math.min(n, 3);
      const base = this.rand(0, Math.PI * 2);
      for (let i = 0; i < vn; i++) {
        const angle = base + (Math.PI * 2 * i) / vn;
        const pos = this.vortexPos(0, angle);
        this.lotusLeaves.push({ x: pos.x, y: pos.y, r, vx: 0, lane: -1, ring: 0, angle });
      }
      return;
    }
    if (this.beltLanes.length > 0) {
      const { x0, len } = this.beltLoop;
      const belt = this.rule('belt');
      const vx = belt ? ruleLv(belt, RULE_CFG.belt.speed) * (this.beltDirs[0] ?? 1) : 0;
      const y = this.beltLanes[0];
      const wrapDist = (a: number, b: number) => {
        const d = Math.abs(a - b) % len;
        return Math.min(d, len - d);
      };
      const lane0 = shuffled(this.items.filter(it => it.state === 'pond' && it.lane === 0), this.rng);
      const pickedX: number[] = [];
      lane0.forEach(it => {
        if (pickedX.length >= n) return;
        if (pickedX.every(px => wrapDist(px, it.ax) >= r * 1.6)) pickedX.push(it.ax);
      });
      const base = this.rand(0, len);
      for (let i = 0; pickedX.length < n && i < n * 4; i++) {
        const cx = x0 + (((base + (len * i) / Math.max(n, 1)) % len) + len) % len;
        if (pickedX.every(px => wrapDist(px, cx) >= r * 1.6)) pickedX.push(cx);
      }
      while (pickedX.length < n) {
        pickedX.push(x0 + (((base + (len * pickedX.length) / n) % len) + len) % len);
      }
      pickedX.forEach(x => {
        this.lotusLeaves.push({ x, y, r, vx, lane: 0, ring: -1, angle: 0 });
      });
      return;
    }
    const candidates = shuffled(this.items.filter(it => it.state === 'pond'), this.rng);
    const xMin = P.x0 + r + 4, xMax = P.x1 - r - 4;
    const yMin = P.y0 + r + 4, yMax = P.y1 - r - 4;
    const clampLeaf = (x: number, y: number): [number, number] => [
      Math.max(xMin, Math.min(xMax, x)),
      Math.max(yMin, Math.min(yMax, y)),
    ];
    const fits = (x: number, y: number) =>
      this.lotusLeaves.every(l => dist2(x, y, l.x, l.y) >= (r * 1.8) ** 2);
    for (let i = 0; i < n; i++) {
      let spot: [number, number] | null = null;
      for (const it of candidates) {
        const [cx, cy] = clampLeaf(it.ax, it.ay);
        if (fits(cx, cy)) { spot = [cx, cy]; break; }
      }
      if (!spot) {
        for (let k = 0; k < 40; k++) {
          const cx = this.rand(xMin, xMax);
          const cy = this.rand(yMin, yMax);
          if (fits(cx, cy)) { spot = [cx, cy]; break; }
        }
      }
      const [lx, ly] = spot ?? [this.rand(xMin, xMax), this.rand(yMin, yMax)];
      const dir = i % 2 === 0 ? 1 : -1;
      this.lotusLeaves.push({ x: lx, y: ly, r, vx: dir * RULE_CFG.lotus.driftSpd, lane: -1, ring: -1, angle: 0 });
    }
  }

  /** 荷叶 Boss：每隔周期从边缘补出新荷叶（池中总数不超过 maxLeaves） */
  private spawnBossLotus(): void {
    const cap = this.rule('vortex') ? Math.min(3, RULE_CFG.lotus.maxLeaves) : RULE_CFG.lotus.maxLeaves;
    const room = Math.max(0, cap - this.lotusLeaves.length);
    const add = Math.min(RULE_CFG.lotus.bossAdd, room);
    if (add <= 0) return;
    const r = RULE_CFG.lotus.radius;
    const P = CONFIG.pond;
    for (let i = 0; i < add; i++) {
      let leaf: LotusLeaf;
      if (this.rule('vortex')) {
        let bestAng = this.rand(0, Math.PI * 2);
        let bestSep = -1;
        for (let k = 0; k < 12; k++) {
          const ang = (Math.PI * 2 * k) / 12 + this.rand(-0.1, 0.1);
          const sep = this.lotusLeaves.reduce((m, l) => {
            const d = Math.abs(Math.atan2(Math.sin(ang - l.angle), Math.cos(ang - l.angle)));
            return Math.min(m, d);
          }, Math.PI);
          if (sep > bestSep) { bestSep = sep; bestAng = ang; }
        }
        const pos = this.vortexPos(0, bestAng);
        leaf = { x: pos.x, y: pos.y, r, vx: 0, lane: -1, ring: 0, angle: bestAng };
      } else if (this.beltLanes.length > 0) {
        const { x0, len } = this.beltLoop;
        const belt = this.rule('belt');
        const dir = this.beltDirs[0] ?? 1;
        const vx = belt ? ruleLv(belt, RULE_CFG.belt.speed) * dir : 0;
        const entryX = dir >= 0 ? x0 + i * (r * 2.1) : x0 + len - i * (r * 2.1);
        const x = x0 + (((entryX - x0) % len) + len) % len;
        leaf = { x, y: this.beltLanes[0], r, vx, lane: 0, ring: -1, angle: 0 };
      } else {
        const fromLeft = this.lotusLeaves.length % 2 === 0;
        const x = fromLeft ? P.x0 + r + 4 : P.x1 - r - 4;
        const y = this.rand(P.y0 + r + 8, P.y1 - r - 8);
        const vx = (fromLeft ? 1 : -1) * RULE_CFG.lotus.driftSpd;
        leaf = { x, y, r, vx, lane: -1, ring: -1, angle: 0 };
      }
      this.lotusLeaves.push(leaf);
      this.emit({ type: 'rule', fx: 'lotusSpawn', x: leaf.x, y: leaf.y });
    }
  }

  /** 荷叶：检测钩尖下落片段 [tipBefore, tipY] 是否进入任一荷叶完整遮盖圆（<= leaf.r）；未命中返回 -1 */
  private lotusCollide(c: ClawState, tipBefore = c.y + CONFIG.hookLen): number {
    if (this.lotusLeaves.length === 0) return -1;
    const tipY = c.y + CONFIG.hookLen;
    const y0 = Math.min(tipBefore, tipY);
    const y1 = Math.max(tipBefore, tipY);
    let bestIdx = -1;
    let bestY = Infinity;
    this.lotusLeaves.forEach((leaf, idx) => {
      const cy = Math.max(y0, Math.min(y1, leaf.y));
      if (Math.hypot(c.x - leaf.x, cy - leaf.y) <= leaf.r) {
        const enterY = leaf.y - Math.sqrt(Math.max(0, leaf.r * leaf.r - (c.x - leaf.x) ** 2));
        if (enterY < bestY) { bestY = enterY; bestIdx = idx; }
      }
    });
    return bestIdx;
  }

  /** 荷叶：掀飞第 idx 片荷叶；若由钩子触发则短弹回（~0.22s）并在限钩关返还本钩 */
  private flipLotus(idx: number, claw?: ClawState): void {
    if (idx < 0 || idx >= this.lotusLeaves.length) return;
    const [leaf] = this.lotusLeaves.splice(idx, 1);
    this.emit({ type: 'rule', fx: 'lotusFlip', x: leaf.x, y: leaf.y });
    this.sfx('lotusFlip');
    this.buzz(15);
    if (claw) {
      this.refundHook();
      const dist = Math.max(0, claw.y - CONFIG.clawHomeY);
      const spd = Math.max(CONFIG.clawRiseBase * CONFIG.motionPeak, dist / RULE_CFG.lotus.bounceTime);
      claw.state = 'RISE';
      claw.vy = spd;
      claw.reboundSpd = spd;
      claw.aimX = null;
      claw.openAngle = 1;
    }
  }

  /** 冰面 Boss：挑一款团子冻住一整组（3 只），保证碎冰后还能凑齐 */
  private markFrozen(): void {
    const ice = this.rule('ice');
    if (!ice?.boss) return;
    const kinds = DOLL_IDS.filter(id =>
      this.items.filter(it => it.typeId === id && it.morphId === null && !it.twinPair).length >= 3);
    const id = kinds[Math.floor(this.rng() * kinds.length)];
    if (!id) return;
    this.items.filter(it => it.typeId === id && it.morphId === null && !it.twinPair)
      .slice(0, RULE_CFG.ice.frozen).forEach(it => { it.frozen = true; });
  }

  /** 冰面：碎冰（钩子碰到 / 被滑过来的东西撞到 / 清障锤） */
  private breakIce(it: PondItem): void {
    if (!it.frozen) return;
    it.frozen = false;
    this.emit({ type: 'rule', fx: 'iceBreak', x: it.x, y: it.y });
    this.sfx('iceBreak');
    this.buzz(20);
  }

  /** 冰面：下落途中擦边碰到的物品被推开滑走（不被抓）；炸弹被擦到也不爆 */
  private iceBrush(c: ClawState): void {
    const ice = this.rule('ice');
    if (!ice) return;
    const tipY = c.y + CONFIG.hookLen;
    const kick = ruleLv(ice, RULE_CFG.ice.kick);
    this.items
      .filter(it => it.state === 'pond' && !this.isCovered(it) && !c.brushed.includes(it))
      .forEach(it => {
        // 按水平距离判断：正下方（会被抓的范围）不算擦边；强力抓仅扩大正向物品判定，障碍保持原判定
        const itemReach = this.powerAvailable(c) && !ClawGame.isObstacle(it) ? CONFIG.powerReach : 0;
        const grab = it.r + 7 + itemReach;
        const band = ruleLv(ice, RULE_CFG.ice.brush) + itemReach;
        const dx = Math.abs(it.x - c.x);
        if (dx < grab || dx >= grab + band || tipY < it.y - it.r * 0.6 || tipY > it.y + it.r) return;
        c.brushed.push(it);
        if (it.frozen) { this.breakIce(it); return; }
        // 往远离钩子的一侧推，稍微带一点往下
        const dir = Math.sign(it.x - c.x) || (this.rng() < 0.5 ? -1 : 1);
        const spd = kick / it.liftWeight;
        it.sx = dir * spd;
        it.sy = spd * 0.18;
        it.pauseT = 0;
        this.emit({ type: 'rule', fx: 'iceKick', x: it.x, y: it.y });
        this.sfx('iceKick');
      });
  }

  /** 冰面：滑动中的物品按摩擦减速、碰壁反弹、撞到别的物品把速度传过去 */
  private updateSlide(it: PondItem, dt: number): void {
    const ice = this.rule('ice');
    const P = CONFIG.pond;
    const fr = ice ? ruleLv(ice, RULE_CFG.ice.friction) : 400;
    const spd = Math.hypot(it.sx, it.sy);
    const next = Math.max(0, spd - fr * dt);
    if (next < 8) {
      it.sx = 0; it.sy = 0;
      it.resetRoam(P, 0.2, 0.5);
      if (it.vortexRing >= 0) { it.vortexRing = -1; this.joinVortex(it); }
      return;
    }
    it.sx *= next / spd; it.sy *= next / spd;
    it.ax += it.sx * dt; it.ay += it.sy * dt;
    const x0 = P.x0 + it.r + 4, x1 = P.x1 - it.r - 4, y0 = P.y0 + it.r + 4, y1 = P.y1 - it.r - 4;
    if (it.ax < x0) { it.ax = x0; it.sx = Math.abs(it.sx) * 0.5; }
    if (it.ax > x1) { it.ax = x1; it.sx = -Math.abs(it.sx) * 0.5; }
    if (it.ay < y0) { it.ay = y0; it.sy = Math.abs(it.sy) * 0.5; }
    if (it.ay > y1) { it.ay = y1; it.sy = -Math.abs(it.sy) * 0.5; }
    it.x = it.ax; it.y = it.ay;
    // 冰面 + 荷叶：滑动物品撞到荷叶可顺带掀飞荷叶
    const leafIdx = this.lotusLeaves.findIndex(leaf => Math.hypot(it.x - leaf.x, it.y - leaf.y) <= leaf.r);
    if (leafIdx >= 0) this.flipLotus(leafIdx);
    // 撞到别的物品：把一部分速度传过去（跳过被荷叶遮住的物品；同一帧只撞第一个碰到的）
    const hit = this.items.find(o => o !== it && o.state === 'pond' && !this.isCovered(o)
      && dist2(o.ax, o.ay, it.ax, it.ay) < (o.r + it.r) ** 2);
    if (!hit) return;
    if (hit.frozen) {
      this.breakIce(hit);
    } else {
      const k = RULE_CFG.ice.transfer / hit.liftWeight;
      hit.sx += it.sx * k; hit.sy += it.sy * k;
      hit.pauseT = 0;
    }
    it.sx *= 1 - RULE_CFG.ice.transfer; it.sy *= 1 - RULE_CFG.ice.transfer;
    // 推开一点，避免下一帧还重叠
    const d = Math.sqrt(dist2(hit.ax, hit.ay, it.ax, it.ay)) || 1;
    const push = (hit.r + it.r - d) + 1;
    it.ax -= ((hit.ax - it.ax) / d) * push; it.ay -= ((hit.ay - it.ay) / d) * push;
    this.emit({ type: 'rule', fx: 'iceHit', x: (it.x + hit.x) / 2, y: (it.y + hit.y) / 2 });
    this.sfx('iceClink');
  }

  /** 传送带：沿水道匀速流动，流出一侧后从另一侧回来；水道中心线上下轻轻浮动 */
  private updateBeltItem(it: PondItem): void {
    const { x0, len } = this.beltLoop;
    const belt = this.rule('belt');
    if (!belt) return;
    const v = ruleLv(belt, RULE_CFG.belt.speed) * (this.beltDirs[it.lane] ?? 1) * this.shufflePace;
    it.ax = x0 + (((it.ax - x0 + v * this.beltDt) % len) + len) % len;
    // 上浮辅助：槽里正需要的款，上一条水道在它这个位置有空当就挤上去；不需要的往下一条沉
    const to = it.lift > 0 ? it.lane - 1 : it.lift < 0 ? it.lane + 1 : -1;
    if (this.shuffleT <= 0 && to >= 0 && to < this.beltLanes.length && this.beltRoomAt(to, it)) it.lane = to;
    // 换水道时 y 平滑滑过去，不瞬移
    const ty = this.beltLanes[it.lane];
    it.ay += (ty - it.ay) * Math.min(1, this.beltDt * 6);
    it.x = it.ax;
    it.y = it.ay + Math.sin(this.pondT * it.driftSpd * 1.6 + it.phase) * RULE_CFG.belt.bob;
  }

  /** 传送带：第 lane 条水道在 it 的位置附近有没有空当（前后各留一个身位） */
  private beltRoomAt(lane: number, it: PondItem): boolean {
    return !this.items.some(o => o !== it && o.state === 'pond' && o.lane === lane
      && Math.abs(o.ax - it.ax) < o.r + it.r + 8);
  }
  /** 传送带这一帧的 dt（updateItems 里设置） */
  private beltDt = 0;

  /** 规则的计时：传送带 Boss 反向、漩涡 Boss 反向、荷叶漂浮与 Boss 补叶、萤火虫照亮倒计时、双钩 Boss 交换 */
  private updateRules(dt: number): void {
    this.shuffleT = Math.max(0, this.shuffleT - dt);
    this.hammerGuardT = Math.max(0, this.hammerGuardT - dt);
    this.lightT = Math.max(0, this.lightT - dt);
    const belt = this.rule('belt');
    if (belt?.boss) {
      const before = this.beltFlipT;
      this.beltFlipT -= dt;
      const warn = RULE_CFG.belt.flipWarn;
      if (before > warn && this.beltFlipT <= warn) {
        this.emit({ type: 'rule', fx: 'beltWarn', x: CONFIG.W / 2, y: CONFIG.pond.y0 });
        this.sfx('beltWarn');
      }
      if (this.beltFlipT <= 0) {
        this.beltFlipT += RULE_CFG.belt.flipEvery;
        this.beltDirs = this.beltDirs.map(d => -d);
        this.emit({ type: 'rule', fx: 'beltFlip', x: CONFIG.W / 2, y: CONFIG.pond.y0 });
      }
    }
    const vortex = this.rule('vortex');
    if (vortex?.boss) {
      const before = this.vortexFlipT;
      this.vortexFlipT -= dt;
      const warn = RULE_CFG.vortex.flipWarn;
      if (before > warn + 1e-9 && this.vortexFlipT <= warn + 1e-9) {
        this.emit({ type: 'rule', fx: 'vortexWarn', x: RULE_CFG.vortex.cx, y: RULE_CFG.vortex.cy });
        this.sfx('vortexWarn');
      }
      if (this.vortexFlipT <= 1e-9) {
        this.vortexFlipT += RULE_CFG.vortex.flipEvery;
        this.vortexDir = this.vortexDir === 1 ? -1 : 1;
        this.emit({ type: 'rule', fx: 'vortexFlip', x: RULE_CFG.vortex.cx, y: RULE_CFG.vortex.cy });
      }
    }
    const lotus = this.rule('lotus');
    if (this.lotusLeaves.length > 0) {
      const P = CONFIG.pond;
      this.lotusLeaves.forEach(leaf => {
        if (leaf.ring >= 0 && vortex) {
          const { angle, x, y } = this.vortexStep(leaf.ring, leaf.angle, dt);
          leaf.angle = angle;
          leaf.x = x;
          leaf.y = y;
        } else if (leaf.lane >= 0 && this.beltLanes.length && belt) {
          const { x0, len } = this.beltLoop;
          const v = ruleLv(belt, RULE_CFG.belt.speed) * (this.beltDirs[leaf.lane] ?? 1) * this.shufflePace;
          leaf.vx = v;
          leaf.x = x0 + (((leaf.x - x0 + v * dt) % len) + len) % len;
          leaf.y = this.beltLanes[leaf.lane];
        } else {
          leaf.x += leaf.vx * dt * this.shufflePace;
          const xMin = P.x0 + leaf.r + 4;
          const xMax = P.x1 - leaf.r - 4;
          if (leaf.x < xMin) { leaf.x = xMin; leaf.vx = Math.abs(leaf.vx); }
          else if (leaf.x > xMax) { leaf.x = xMax; leaf.vx = -Math.abs(leaf.vx); }
        }
      });
    }
    if (lotus?.boss && this.hammerGuardT <= 0) {
      this.lotusSpawnT -= dt;
      if (this.lotusSpawnT <= 1e-9) {
        this.lotusSpawnT += RULE_CFG.lotus.bossEvery;
        this.spawnBossLotus();
      }
    }
    const twin = this.rule('twin');
    if (twin?.boss && RULE_CFG.twin.swap && this.claws.length === 2) {
      if (this.twinSwapK < 1) {
        this.twinSwapK = Math.min(1, this.twinSwapK + dt / RULE_CFG.twin.swapTime);
      } else {
        this.twinSwapT = Math.max(0, this.twinSwapT - dt);
        // 两个钩子都在摆的时候才交换（不打断正在干活的钩子）
        if (this.twinSwapT <= 0 && this.claws.every(c => c.state === 'SWING')) {
          this.twinSwapT = RULE_CFG.twin.swapEvery;
          this.twinSwapK = 0;
          const [a, b] = this.claws;
          [a.cx, b.cx] = [b.cx, a.cx];
          this.emit({ type: 'rule', fx: 'twinSwap', x: CONFIG.W / 2, y: CONFIG.railY });
          this.sfx('twinSwap');
        }
      }
    }
  }

  /** 双钩：点击位置对应的钩子（交换中两个都不响应；单钩时就是唯一的钩子） */
  private clawAt(x?: number): ClawState | null {
    if (this.claws.length === 1) return this.claws[0];
    if (this.twinSwapK < 1) return null;
    const left = (x ?? CONFIG.W / 2) < CONFIG.W / 2;
    return [...this.claws].sort((a, b) => (left ? a.cx - b.cx : b.cx - a.cx))[0];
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
      const lift = on ? ((it.type.kind === 'wild' || wanted.indexOf(it.typeId) >= 0) ? 1 : -1)
        : tide || this.isDistractor(it) ? 1 : 0;
      if (lift === it.lift) return;
      it.lift = lift;
      if (lift > 0 && it.state === 'pond') {   // 需要的团子立刻改道上浮
        it.pauseT = 0;
        it.pickWaypoint(CONFIG.pond, 0);
      }
    });
  }

  private blockedPairs = new Map<ItemId, number>();

  /** 首章一对同款持续没有直线路径时，只调整一只团子的航点，不改变出钩方向。 */
  private easeBlockedPairs(): void {
    const pairs = this.magnetTypes();
    for (const id of this.blockedPairs.keys()) if (!pairs.has(id)) this.blockedPairs.delete(id);
    for (const id of pairs) {
      const targets = this.items.filter(it => it.state === 'pond' && it.typeId === id && this.canAimAt(it));
      if (!targets.length || targets.some(it => this.firstHitAt(it.x) === it)) {
        this.blockedPairs.delete(id);
        continue;
      }
      const since = this.blockedPairs.get(id);
      if (since === undefined) this.blockedPairs.set(id, this.modT);
      else if (this.modT - since >= 2) {
        const it = targets.reduce((a, b) => a.y < b.y ? a : b);
        let best = -Infinity;
        for (let x = 52; x <= 324; x += 16) {
          let gap = 70;
          for (const other of this.items) {
            if (other !== it && other.state === 'pond' && other.y < it.y + 30) {
              gap = Math.min(gap, Math.abs(other.x - x) - other.r);
            }
          }
          const score = gap - Math.abs(it.x - x) * .15;
          if (score > best) { best = score; it.wpX = x; }
        }
        it.wpY = CONFIG.pond.y0 + it.r + 8;
        it.hasWaypoint = true;
        it.pauseT = 0;
        this.blockedPairs.set(id, this.modT);
      }
    }
  }

  /** 暂停本局（过关收尾期间胜负已定，不再暂停）。中途重开 / 退出不算失败，不计入连败保护 */
  pause(): boolean {
    if (this.scene !== 'play' || this.clearT > 0 || this.paused || this.intro) return false;   // 说明弹框开着时本来就不计时
    this.paused = true;
    return true;
  }
  /** 继续本局 */
  resume(): void { this.paused = false; }

  /** 立即释放指定钩子 */
  private launchClaw(c: ClawState): void {
    c.powerLock = this.powerTarget(c);
    if (this.shuffleT > 0 && --this.shuffleHooksLeft <= 0) this.shuffleT = 0;
    this.reviveReadyT = 0;
    this.hooksUsed++;
    if (this.isHookLimited) {
      this.hooksLeft = Math.max(0, this.hooksLeft - 1);
      if (this.hooksLeft === 0) this.emit({ type: 'toast', text: '最后一钩！' });
    }
    if (this.aimGuideLeft > 0) this.aimGuideLeft -= 1;
    c.swingDir = Math.cos(c.swingT) >= 0 ? 1 : -1;
    c.tapBuffer = 0;
    c.reboundSpd = 0;
    c.state = 'DROP';
    c.quickRise = this.quickRiseReady;
    this.quickRiseReady = false;
    c.vy = CONFIG.clawDropSpeed * CONFIG.dropStart;
    c.aimX = c.powerLock?.x ?? this.aimAssist(c);
    this.sfx('drop', this.claws.length > 1 ? Math.round(c.x) : undefined);
  }

  /**
   * 玩家点击（游戏中 = 放钩；暂停、开局说明弹框、时间/钩数耗尽、危机时刻、过关收尾期间不响应）。
   * 若钩子临近收完（距待机高度 <= 42px）或眩晕尾声（<= 120ms），自动记入 120ms 输入缓冲，回到摆动立即顺滑放钩。
   * 返回 true 表示本次点击立即放出了钩子。
   */
  tap(x?: number): boolean {
    if (this.paused || this.intro) return false;
    const depleted = this.isHookLimited ? this.hooksLeft <= 0 : this.timeLeft <= 0;
    if (this.scene !== 'play' || depleted || this.crisisT > 0 || this.clearT > 0) return false;
    // 双钩：点左半屏放左钩、点右半屏放右钩；对应的钩子在忙就不响应（临近收尾记入缓冲）
    const c = this.clawAt(x);
    if (!c) return false;
    if (c.state === 'SWING') {
      if (this.shuffleT > CONFIG.shuffleHold) {
        c.tapBuffer = 0.12;
        return false;
      }
      this.launchClaw(c);
      return true;
    }
    const nearReady = (c.state === 'RISE' && c.y - CONFIG.clawHomeY <= 42)
      || (c.state === 'STUN' && c.stunT <= 0.12 && c.y - CONFIG.clawHomeY <= 42);
    if (nearReady) c.tapBuffer = 0.12;
    return false;
  }

  private dropTimeTo(y: number): number {
    const speed = CONFIG.clawDropSpeed * CONFIG.motionPeak * (this.feverT > 0 ? CONFIG.feverSpeed : 1);
    const distance = y - CONFIG.clawHomeY - CONFIG.hookLen;
    return Math.max(0, distance / speed) + (1 - CONFIG.dropStart) / CONFIG.dropAccel;
  }

  /** 高频查询复用临时坐标，调用方只读当前结果，不保留引用。 */
  private readonly aimPoint = { x: 0, y: 0 };

  /** 只用于瞄准提示。以到达物品上沿的时间估计位置，不推进物理、航点或随机数。 */
  private aimPosition(it: PondItem, lead: number): { x: number; y: number } {
    const t = lead + this.dropTimeTo(it.y - this.hookReach(it));
    const belt = it.lane >= 0 && this.rule('belt');
    if (belt) {
      const dt = belt.boss && this.beltFlipT < t ? 2 * this.beltFlipT - t : t;
      const v = ruleLv(belt, RULE_CFG.belt.speed) * (this.beltDirs[it.lane] ?? 1) * this.shufflePace;
      this.aimPoint.x = it.x + v * dt;
      this.aimPoint.y = it.y;
      return this.aimPoint;
    }
    if (it.vortexRing >= 0) {
      const dt = this.rule('vortex')?.boss && this.vortexFlipT < t ? 2 * this.vortexFlipT - t : t;
      return this.vortexStep(it.vortexRing, it.vortexAngle, dt);
    }
    if (this.shuffleT > 0 || it.frozen || it.sliding || it.driftAmp <= 0 || !it.isRoamer()) return it;
    const p = CONFIG.pond;
    const dt = it.pauseT > 0 ? (1 - Math.exp(-6 * t)) / 6 : t;
    this.aimPoint.x = Math.max(p.x0 + it.r, Math.min(p.x1 - it.r, it.x + it.mvx * dt + this.currentV * t));
    this.aimPoint.y = Math.max(p.y0 + it.r, Math.min(p.y1 - it.r, it.y + it.mvy * dt));
    return this.aimPoint;
  }

  /** 未传提前量时按实际位置算碰撞，保留原有放钩与辅助判定。 */
  private firstHitAt(x: number, lead?: number): PondItem | null {
    let top: PondItem | null = null;
    let firstY = Infinity;
    for (const it of this.items) {
      if (it.state !== 'pond') continue;
      const reach = this.hookReach(it);
      const pos = lead === undefined ? it : this.aimPosition(it, lead);
      const dx = x - pos.x;
      if (Math.abs(dx) >= reach || this.isCovered(it)) continue;
      const y = pos.y - Math.sqrt(reach * reach - dx * dx);
      if (y < firstY) { firstY = y; top = it; }
    }
    for (const leaf of this.lotusLeaves) {
      const dx = leaf.x - x;
      if (Math.abs(dx) <= leaf.r && leaf.y - Math.sqrt(leaf.r * leaf.r - dx * dx) <= firstY) return null;
    }
    return top;
  }

  private hookReach(it: PondItem, power = this.powerLeft > 0): number {
    return it.r + 7 + (power && !ClawGame.isObstacle(it) ? CONFIG.powerReach : 0);
  }

  private powerAvailable(c: ClawState): boolean {
    return this.powerLeft > 0 && (this.powerLeft > 1
      || !this.claws.some(other => other !== c && other.state === 'DROP' && other.powerLock));
  }

  /** 洗牌期间水道与漩涡减速但不脱轨，荷叶和预瞄使用相同速度。 */
  private get shufflePace(): number { return this.shuffleT > 0 ? 0.2 : 1; }

  /** 优先在池面中部留出一条抓取路线，避开荷叶和其他浅水物品。 */
  private surfaceSpot(target?: PondItem): { x: number; y: number; angle: number } {
    const vortex = this.rule('vortex');
    const gated = target?.type.kind === 'treasure' && (this.hasGate || this.level.feature === 'gear');
    let best = { x: CONFIG.W / 2, y: CONFIG.pond.y0 + 28, angle: -Math.PI / 2 };
    let bestScore = -Infinity;
    for (let k = -9; k <= 9; k++) {
      const angle = -Math.PI / 2 + k * 0.115;
      const { x, y: surfaceY } = vortex ? this.vortexPos(0, angle)
        : { x: CONFIG.W / 2 + k * 14, y: this.beltLanes[0] ?? CONFIG.pond.y0 + 28 };
      if (!this.claws.some(c => Math.abs(c.cx - x) <= c.amp)) continue;
      const y = gated ? GATE_Y + target.r + 7 + CONFIG.powerReach + 8 : surfaceY;
      let score = -Math.abs(k);
      if (gated && this.level.feature === 'gear' && Math.abs(x - this.gearX) <= 33) score -= 1000;
      for (const leaf of this.lotusLeaves) {
        if (leaf.y - leaf.r <= y && Math.abs(leaf.x - x) <= leaf.r + 8) score -= 1000;
      }
      if (target) {
        for (const other of this.items) {
          if (other === target || other.state !== 'pond') continue;
          if (other.y <= y && Math.abs(other.x - x) <= this.hookReach(other)) score -= 300;
          else if (Math.hypot(x - other.x, y - other.y) < target.r + other.r + 4) score -= 100;
        }
      }
      if (score > bestScore) { bestScore = score; best = { x, y, angle }; }
    }
    return best;
  }

  /** 清障或复活时帮助玩家看到一只可用的目标。闸门和齿轮下方的礼盒仍要择机下钩。 */
  surfaceRescueTarget(): void {
    const target = this.items.filter(it => it.state === 'pond' && !it.frozen && !it.morphWarn
      && (it.isRoamer() || (it.type.kind === 'treasure' && !this.cargoLocked)))
      .sort((a, b) => this.aidPriority(b) - this.aidPriority(a))[0];
    if (!target) return;
    const { x, y, angle } = this.surfaceSpot(target);
    target.x = target.ax = x;
    target.y = target.ay = y;
    target.sx = target.sy = target.mvx = target.mvy = 0;
    if (this.rule('vortex')) {
      target.vortexRing = 0;
      target.vortexAngle = angle;
    } else if (this.beltLanes.length) this.joinBelt(target);
    else if (target.isRoamer()) target.resetRoam(CONFIG.pond, 1.2, 1.8);
    this.emit({ type: 'ring', preset: 'magnet', x, y: target.y });
  }

  /** 限定在玩家指向的强力范围内，先考虑本关目标，再考虑能否立刻凑三。 */
  private aidPriority(it: PondItem): number {
    if (it.type.kind === 'treasure') return this.isAidTarget(it) ? 12 : 0;
    if (!it.isRoamer() || it.frozen || it.morphWarn) return 0;
    const wild = it.type.kind === 'wild';
    const held = this.tray.filter(x => x && (x.typeId === it.typeId || x.type.kind === 'wild')).length;
    const match = wild ? this.magnetTypes().size > 0 || (held > 0 && this.tray.some(x => x?.type.kind === 'doll'))
      : held + (it.twinPair ? 2 : 1) >= 3;
    const relief = match && this.tray.filter(Boolean).length >= CONFIG.traySlots - 1;
    const pairing = match ? 3 : held || wild ? 1 : 0;
    return (this.needsOrder(it.typeId) ? 4 : 0) + (relief ? 7 : pairing);
  }

  /** 瞄准光圈和出钩共用。下落途中只跟踪原目标，不按新经过的团子改向。 */
  powerTarget(c: ClawState): PondItem | null {
    if (!this.powerAvailable(c)) return null;
    if (c.state === 'DROP') return c.powerLock?.state === 'pond' ? c.powerLock : null;
    if (c.state !== 'SWING' || this.scene !== 'play' || this.paused || this.intro
      || this.crisisT > 0 || this.clearT > 0 || this.twinSwapK < 1 || this.runBudgetExhausted) return null;
    let best: PondItem | null = null;
    let bestScore = 0;
    for (const it of this.items) {
      if (it.state !== 'pond' || Math.abs(c.x - it.x) >= this.hookReach(it)
        || !this.canAimAt(it) || this.isCovered(it) || this.claws.some(other => other.powerLock === it)) continue;
      const rank = this.aidPriority(it);
      if (!rank) continue;
      const x = Math.max(c.cx - c.amp, Math.min(c.cx + c.amp, it.x));
      if (it.y > GATE_Y && (this.gateState(x, this.modT + this.dropTimeTo(GATE_Y)) !== 'open'
        || (this.level.feature === 'gear' && Math.abs(x - this.gearX) <= 33))) continue;
      if (this.lotusLeaves.some(l => l.y <= it.y && Math.abs(l.x - x) <= l.r)) continue;
      if (this.items.some(other => other.frozen && other.state === 'pond' && other.y < it.y
        && Math.abs(other.x - x) < this.hookReach(other))) continue;
      const score = rank * CONFIG.H - Math.hypot(it.x - c.x, it.y - c.y);
      if (score > bestScore) { best = it; bestScore = score; }
    }
    return best;
  }

  private canAimAt(it: PondItem | null): it is PondItem {
    return !!it && !ClawGame.isObstacle(it) && !it.frozen && !this.inFog(it) && this.isLit(it)
      && !(it.typeId === 'treasure' && this.cargoLocked);
  }

  /** 每只爪子只亮一个目标。当前对准优先，其次预告即将进入中心的目标。 */
  aimCue(claw: ClawState): AimCue | null {
    if (claw.state !== 'SWING' || this.scene !== 'play' || this.paused || this.intro
      || this.crisisT > 0 || this.clearT > 0 || this.twinSwapK < 1
      || this.runBudgetExhausted) return null;
    const locked = this.powerTarget(claw);
    if (locked) return { item: locked, early: false, strength: 1 };
    const now = this.aimAt(claw.x, 0);
    if (now?.strength === 1 || CONFIG.aimLead <= 0) return now;
    const nextX = this.swingX(claw, claw.swingT + this.level.swing * claw.speedMul * CONFIG.aimLead);
    const next = this.aimAt(nextX, CONFIG.aimLead);
    if (next?.strength === 1) return { item: next.item, early: true, strength: 0.42 };
    return now;
  }

  private aimAt(x: number, lead: number): AimCue | null {
    const it = this.firstHitAt(x, lead);
    if (!this.canAimAt(it) || it.morphWarn) return null;
    const pos = this.aimPosition(it, lead);
    if (pos.y > GATE_Y && ((this.hasGate && (this.gateState(x) !== 'open'
      || this.gateState(x, this.modT + lead + this.dropTimeTo(GATE_Y)) !== 'open'))
      || (this.level.feature === 'gear' && Math.abs(x - this.gearX) <= 33))) return null;
    const off = Math.abs(pos.x - x) / it.r;
    if (off >= 1) return null;
    return { item: it, early: false, strength: Math.min(1, 2 * (1 - off)) };
  }

  aimHint(claw: ClawState): PondItem | null {
    return this.aimCue(claw)?.item ?? null;
  }

  /** 钩子 c 摆到 swingT 相位时的 x */
  private swingX(c: ClawState, swingT: number): number {
    return c.cx + Math.sin(swingT) * c.amp;
  }

  /** 钩子 c 按当前位置与下落前摆动方向反推相位（恢复摆动时不瞬移也不强行折返向右） */
  private resyncSwing(c: ClawState): void {
    const a = Math.asin(Math.max(-1, Math.min(1, (c.x - c.cx) / c.amp)));
    c.swingT = c.swingDir >= 0 ? a : Math.PI - a;
  }

  /** 优先沿玩家选择的路线下钩。只有错过目标时才回看，不按槽位或订单改抓其他款。 */
  private aimAssist(claw: ClawState): number | null {
    const look = Math.min(CONFIG.aimGrace, claw.swingAge);
    if (look <= 0) return null;
    const now = this.firstHitAt(claw.x);
    if (now && (now.frozen || !ClawGame.isObstacle(now))) return null;
    if (!now && this.lotusLeaves.some(l => Math.abs(l.x - claw.x) <= l.r)) return null;
    // 冰面关：玩家刻意瞄准障碍擦边带（正下方没有目标物品）时，不拉偏它的擦边轨迹
    const ice = this.rule('ice');
    if (ice && !now) {
      const band = ruleLv(ice, RULE_CFG.ice.brush);
      const brushingObs = this.items.some(it => it.state === 'pond' && !this.isCovered(it) && (ClawGame.isObstacle(it) || it.frozen)
        && Math.abs(it.x - claw.x) >= it.r + 7 && Math.abs(it.x - claw.x) < it.r + 7 + band);
      if (brushingObs) return null;
    }
    const steps = Math.ceil(look / 0.01);
    for (let k = 1; k <= steps; k++) {
      const x = this.swingX(claw, claw.swingT - this.level.swing * claw.speedMul * look * k / steps);
      const it = this.firstHitAt(x);
      if (!this.canAimAt(it)) continue;
      if (Math.abs(claw.x - it.x) > it.r + 18) continue;
      const center = Math.max(claw.cx - claw.amp, Math.min(claw.cx + claw.amp, it.x));
      return this.firstHitAt(center) === it ? center : x;
    }
    return null;
  }

  revivePreview(): string {
    const full = this.failReason === 'full';
    const budget = this.isHookLimited
      ? (full ? `保底 ${Math.max(CONFIG.reviveHooks, this.hooksLeft)} 钩` : `+${CONFIG.reviveHooks} 钩`)
      : `+${full ? CONFIG.reviveFullTime : CONFIG.reviveTime} 秒`;
    const help = full ? (this.wandPlan(true) ? '消一组' : '腾出 3 格') : '保留团子';
    const combo = this.level.goal.type === 'combo' && this.maxCombo > 0 ? ` · 续 ${this.maxCombo} 连` : '';
    return `${help} · ${budget}${combo}`;
  }

  /** 每局一次。仅满槽需要腾格，保留其他已抓团子和暂存区。 */
  revive(): boolean {
    if (this.scene !== 'fail' || this.reviveUsed) return false;
    this.reviveUsed = true;
    this.usedAnyAid = true;
    this.trackFn('revive', { ...this.runData(), reason: this.failReason });
    const full = this.failReason === 'full';
    const plan = full ? this.wandPlan(true) : null;
    const benefit = this.revivePreview();
    this.failReason = '';
    const P = CONFIG.pond;
    const sendToPond = (it: PondItem, fx: number, fy: number) => {
      it.state = 'moving';
      it.dt = 0;
      it.lane = -1;
      it.vortexRing = -1;
      it.fromX = fx;
      it.fromY = fy;
      it.x = fx;
      it.y = fy;
      it.tx = this.rand(P.x0 + it.r + 4, P.x1 - it.r - 4);
      const [y0, y1] = it.type.kind === 'treasure' ? SPAWN_BANDS.treasure : [P.y0 + it.r + 20, P.y1 - it.r - 20];
      it.ty = this.rand(y0, y1);
      if (this.items.indexOf(it) < 0) this.items.push(it);
    };
    if (full && !plan) {
      for (const it of this.lowPriorityDolls(3)) {
        const i = this.tray.indexOf(it);
        this.tray[i] = null;
        this.emit({ type: 'burst', preset: 'revive', x: slotX(i), y: CONFIG.trayY, item: it });
        sendToPond(it, slotX(i), CONFIG.trayY);
      }
    }
    this.twinSwapK = 1;
    // 复位所有钩子，避免满槽/双钩中途失败复活后残留被抓、眩晕或飞行中的物品
    this.claws.forEach(c => {
      if (c.grabbed) { sendToPond(c.grabbed, c.grabbed.x, c.grabbed.y); c.grabbed = null; }
      if (c.buddy) { sendToPond(c.buddy, c.buddy.x, c.buddy.y); c.buddy = null; }
      Object.assign(c, {
        state: 'SWING', y: CONFIG.clawHomeY, vy: 0, reboundSpd: 0, openAngle: 1, closeT: 0,
        slipAtY: null, stunT: 0, grabOffset: 0, tremble: false, powered: false, quickRise: false,
        powerLock: null, aimX: null, swingAge: 0, tapBuffer: 0, brushed: [],
      });
      this.resyncSwing(c);
    });
    this.items.forEach(it => {
      if (it.state === 'deliver' || it.state === 'falling' || it.state === 'hooked') {
        sendToPond(it, it.x, it.y);
      }
    });
    if (this.isHookLimited) this.hooksLeft = Math.max(CONFIG.reviveHooks, this.hooksLeft);
    else this.timeLeft += full ? CONFIG.reviveFullTime : CONFIG.reviveTime;
    this.lastTickSec = Math.ceil(this.timeLeft);
    this.combo = this.level.goal.type === 'combo' ? this.maxCombo : 0;
    this.comboT = this.combo ? CONFIG.comboWindow : 0;
    this.feverT = 0;
    this.crisisT = 0;
    this.catchStreak = 0;
    this.preciseStreak = 0;
    this.consecutiveMisses = 0;
    this.setScene('play');
    if (plan) this.castWand(plan);
    if (this.clearT <= 0) {
      this.reviveReadyT = CONFIG.reviveReady;
      if (this.level.goal.type === 'order' || this.level.goal.type === 'rescue') this.surfaceRescueTarget();
      this.emit({ type: 'toast', text: `复活成功！${benefit}` });
    }
    this.sfx('rescue');
    this.refreshAssist();
    return true;
  }

  /** 优先移开非订单的单只，保留能补齐的对子和万能团子。相同价值沿用槽位顺序。 */
  private lowPriorityDolls(limit: number): PondItem[] {
    const held = this.tray.filter((it): it is PondItem => !!it);
    const value = (it: PondItem) => {
      if (it.type.kind === 'wild') return 100;
      const pair = held.some(other => other !== it && other.typeId === it.typeId);
      const available = this.items.some(x => x.state === 'pond' && x.typeId === it.typeId && !x.frozen && !this.isCovered(x));
      return (pair ? 10 : 0) + (this.needsOrder(it.typeId) ? 5 : 0) + Number(available);
    };
    const chosen = [...held].sort((a, b) => value(a) - value(b)).slice(0, limit);
    return held.filter(it => chosen.includes(it));
  }

  private stashSmart(): void {
    const free = this.stash.map((s, i) => (s === null ? i : -1)).filter(i => i >= 0);
    const moved = this.lowPriorityDolls(free.length);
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
    // 重映射正在飞向槽位的团子目标格，防止左移压缩后落地覆写已有团子
    const used = new Set<number>(this.tray.map((it, i) => (it ? i : -1)).filter(i => i >= 0));
    this.items.forEach(it => {
      if (it.state !== 'deliver') return;
      if (!used.has(it.slotIdx)) { used.add(it.slotIdx); return; }
      const next = Array.from({ length: CONFIG.traySlots }, (_, i) => i).find(i => !used.has(i));
      if (next !== undefined) {
        it.slotIdx = next;
        used.add(next);
      } else {
        it.state = 'falling'; it.vx = this.rand(-90, 90); it.vy = -50;
      }
    });
    this.sfx('stash');
    this.emit({ type: 'toast', text: `成功腾出 ${moved.length} 格！` });
    this.buzz(15);
  }

  /** 点暂存区第 i 格：把团子放回槽里第一个空格（槽满或没有团子时不动） */
  unstash(i: number): boolean {
    if (this.scene !== 'play' || this.paused || this.intro || this.clearT > 0) return false;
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

  /** 从已排序的候选实体中挑出目标只数的凑三素材（优先不拆分双胞胎；仅缺 1 只或只有双胞胎时返回待拆对象） */
  private pickPondUnits(candidates: PondItem[], target: number): { items: PondItem[]; split: PondItem | null } {
    const singles = candidates.filter(it => !it.twinPair);
    const twins = candidates.filter(it => it.twinPair);
    if (target === 1) {
      if (singles.length >= 1) return { items: [singles[0]], split: null };
      if (twins.length >= 1) return { items: [], split: twins[0] };
      return { items: [], split: null };
    }
    if (target === 2) {
      if (singles.length >= 2) return { items: singles.slice(0, 2), split: null };
      if (twins.length >= 1) return { items: [twins[0]], split: null };
      if (singles.length >= 1) return { items: [singles[0]], split: null };
      return { items: [], split: null };
    }
    if (singles.length >= 3) return { items: singles.slice(0, 3), split: null };
    if (singles.length >= 1 && twins.length >= 1) return { items: [singles[0], twins[0]], split: null };
    if (twins.length >= 2) return { items: [twins[0]], split: twins[1] };
    if (twins.length === 1) return { items: [twins[0]], split: null };
    return { items: singles.slice(0, 2), split: null };
  }

  /** 拆分池中的丝带双胞胎：原实体解结变为普通单体留在池塘，返回分离出的 1 只单体用于消除 */
  private splitTwin(pair: PondItem): PondItem {
    pair.twinPair = false;
    pair.r = Math.max(12, pair.r - 4);
    const single = new PondItem(pair.typeId, pair.x, pair.y, pair.r, this.rng);
    single.shiny = pair.shiny;
    return single;
  }

  private wandCandidate(it: PondItem): boolean {
    return it.state === 'pond' && it.type.kind === 'doll' && it.morphId === null && !this.isCovered(it);
  }

  /** 与实际结算共用分数。满槽时排除不能腾格的方案。 */
  private wandPlan(requireTray = false): WandPlan | null {
    const byId = new Map<DollId, PondItem[]>();
    for (const it of this.items) {
      if (!this.wandCandidate(it)) continue;
      const id = it.typeId as DollId;
      const group = byId.get(id);
      if (group) group.push(it);
      else byId.set(id, [it]);
    }
    let best: WandPlan | null = null;
    let bestRank = -1;
    for (const id of DOLL_IDS) {
      const pond = byId.get(id);
      if (!pond) continue;
      const trayIdxs: number[] = [];
      this.tray.forEach((it, i) => { if (it?.typeId === id && trayIdxs.length < 3) trayIdxs.push(i); });
      if (requireTray && !trayIdxs.length) continue;
      const units = pond.reduce((n, it) => n + (it.twinPair ? 2 : 1), 0);
      const need = 3 - trayIdxs.length;
      if (units < need) continue;
      pond.sort((a, b) => Number(a.frozen) - Number(b.frozen) || Number(a.twinPair) - Number(b.twinPair) || a.y - b.y);
      const pick = need ? this.pickPondUnits(pond, need) : { items: [], split: null };
      const plan = { id, trayIdxs, pondItems: pick.items, splitItem: pick.split };
      const rank = (this.wandWouldClear(plan) ? 1000 : 0) + (this.needsOrder(id) ? 500 : 0)
        + trayIdxs.length * 100 + (trayIdxs.length ? 0 : Math.min(99, units));
      if (rank > bestRank) { bestRank = rank; best = plan; }
    }
    return best;
  }

  /** 复活赠送的消除只执行组合，不走道具扣费流程。 */
  private castWand(plan: WandPlan): void {
    plan.pondItems.forEach(it => { if (it.frozen) this.breakIce(it); });
    if (plan.splitItem?.frozen) this.breakIce(plan.splitItem);
    const extra = [...plan.pondItems, ...(plan.splitItem ? [this.splitTwin(plan.splitItem)] : [])];
    this.eliminate(plan.trayIdxs, ITEMS[plan.id].score ?? 0, extra, 'wand');
    this.sfx('wand');
  }

  /** 看完局内广告直接兑现道具，不向背包临时写入赠品。 */
  useAdProp(id: PropId): boolean {
    if (this.scene !== 'play' || this.props[id] > 0 || this.propAdsLeft <= 0) return false;
    return this.applyProp(id, true);
  }

  useProp(id: PropId): boolean {
    return this.applyProp(id, false);
  }

  private applyProp(id: PropId, fromAd: boolean): boolean {
    if (this.paused || this.intro || !this.propReady(id)) return false;
    const inv = this.props;
    if (!fromAd && inv[id] <= 0) return false;
    const plan = id === 'wand' ? this.wandPlan(this.needsTrayRelief) : null;
    if (id === 'wand' && !plan) return false;

    if (this.scene === 'fail') {
      this.failReason = '';
      this.setScene('play');
    }

    if (id === 'power') {
      this.powerLeft = CONFIG.powerHooks;
      this.sfx('power');
      this.emit({ type: 'toast', text: `强力抓已准备 ×${this.powerLeft}` });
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
      const isWanted = (it: PondItem) => it.isRoamer() && (this.isAidTarget(it) || targetIds.includes(it.typeId as DollId));
      const isObs = (it: PondItem) => ClawGame.isObstacle(it);
      const isTreasure = (it: PondItem) => it.type.kind === 'treasure';
      const wanted = pondItems.filter(isWanted).sort((a, b) => this.aidPriority(b) - this.aidPriority(a)
        || Number(a.frozen) - Number(b.frozen));
      const obstacles = pondItems.filter(isObs);
      const treasures = pondItems.filter(isTreasure);
      const others = pondItems.filter(it => !isWanted(it) && !isObs(it) && !isTreasure(it));
      if (this.rule('vortex')) {
        // 漩涡洗牌：槽内已有款的同款切到外圈，其余（寻宝礼盒保留内圈）按轨道容量重排角度
        const innerCap = Math.min(12, Math.floor(pondItems.length * 0.4));
        const innerCandidates = [...treasures, ...shuffled(others, this.rng)];
        const innerGroup = innerCandidates.slice(0, Math.min(innerCandidates.length, Math.max(treasures.length, innerCap)));
        const innerSet = new Set(innerGroup);
        const outerGroup = [...wanted, ...shuffled(others.filter(it => !innerSet.has(it)), this.rng), ...obstacles];
        const assignOrbit = (group: PondItem[], ring: number) => {
          if (group.length === 0) return;
          const base = ring === 0 ? this.surfaceSpot().angle : this.rand(0, Math.PI * 2);
          group.forEach((it, idx) => {
            // 从最浅处左右交替排开，把障碍放到外圈下半部。
            const offset = Math.ceil(idx / 2) * (idx % 2 === 0 ? -1 : 1);
            const ang = base + (Math.PI * 2 * offset) / group.length;
            const pos = this.vortexPos(ring, ang);
            it.vortexRing = ring;
            it.vortexAngle = ang;
            it.state = 'moving';
            it.dt = 0;
            it.fromX = it.x;
            it.fromY = it.y;
            it.tx = pos.x;
            it.ty = pos.y;
          });
        };
        assignOrbit(outerGroup, 0);
        assignOrbit(innerGroup, 1);
      } else {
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
        const first = wanted.shift();
        if (first) {
          const { x, y } = this.surfaceSpot();
          Object.assign(first, { state: 'moving', dt: 0, fromX: first.x, fromY: first.y, tx: x, ty: y });
          placed.push({ x, y, r: first.r });
        }
        placeBand(wanted, [P.y0 + 60, P.y0 + 100]);
        placeBand(others, [P.y0 + 100, P.y1 - 62]);
        placeBand(treasures, SPAWN_BANDS.treasure);
        placeBand(obstacles, [P.y1 - 44, P.y1 - 22]);
      }
      this.shuffleT = CONFIG.moveTime + CONFIG.shuffleHold;
      this.shuffleHooksLeft = CONFIG.shuffleHooks;
      this.sfx('shuffle');
      this.emit({ type: 'toast', text: `重新排好啦，布局保持 ${CONFIG.shuffleHold} 秒或 ${CONFIG.shuffleHooks} 钩` });
      this.addShake(4.5);
    } else if (id === 'undo') {
      this.stashSmart();
    } else if (id === 'wand' && plan) {
      const order = this.needsOrder(plan.id);
      this.castWand(plan);
      this.emit({ type: 'toast', text: order ? '订单进度 +1！' : `成功消除一组${ITEMS[plan.id].name}！` });
    } else if (id === 'hammer') {
      const cleared = this.obstacleCount();
      // 荷叶遮掩：清障锤一次吹散池中全部荷叶，随后清理障碍与冰块
      this.lotusLeaves.forEach(leaf => {
        this.emit({ type: 'rule', fx: 'lotusFlip', x: leaf.x, y: leaf.y });
        this.emit({ type: 'burst', preset: 'hammer', x: leaf.x, y: leaf.y });
      });
      this.lotusLeaves = [];
      const obstacles = this.items.filter(it => it.state === 'pond' && ClawGame.isObstacle(it));
      obstacles.forEach(it => {
        this.emit({ type: 'burst', preset: 'hammer', x: it.x, y: it.y });
        this.emit({ type: 'ring', preset: 'hammer', x: it.x, y: it.y });
        this.emit({ type: 'text', style: 'boom', x: it.x, y: it.y - 20, text: '咚！' });
        it.state = 'gone';
      });
      this.items = this.items.filter(x => x.state !== 'gone');
      // 冰面 Boss：清障锤顺带敲碎冰块
      this.items.filter(it => it.state === 'pond' && it.frozen).forEach(it => this.breakIce(it));
      this.hammerGuardT = CONFIG.hammerGuard;
      this.surfaceRescueTarget();
      this.emit({ type: 'toast', text: `清除了 ${cleared} 个障碍！` });
      this.addShake(11.5);
      this.hitStop = Math.max(this.hitStop, 0.08);
      this.buzz(40);
      this.sfx('hammer');
    }

    if (fromAd) this.propAdsLeft--;
    else {
      inv[id]--;
      this.props = inv;
    }
    this.usedAnyAid = true;
    this.markPropSeen(id);
    this.trackFn('prop_use', { ...this.runData(), prop: id, source: fromAd ? 'ad' : 'bag' });
    if (this.teachProp === id) this.teachT = 0;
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
      this.sfx('gardenNo');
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

  /** 商店广告只发库存，局内广告只能通过 useAdProp 立即生效。 */
  adReward(id?: PropId, demo = true): PropId | null {
    if (this.scene !== 'shop' || this.shopAdUsed) return null;
    const picked = id ?? PROP_IDS[Math.floor(this.rng() * PROP_IDS.length)];
    const inv = this.props;
    inv[picked] = (inv[picked] ?? 0) + 1;
    this.props = inv;
    this.shopAdUsed = true;
    if (this.shopFrom === 'hub') this.storage.setItem('tt_shop_ad_day', this.todayFn());
    this.sfx('star');
    this.emit({ type: 'toast', text: `${demo ? '演示：' : ''}看完广告获得 1 个${PROPS[picked].name}` });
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
    const ratio = this.isHookLimited
      ? this.hooksLeft / Math.max(1, this.hooksMax)
      : this.timeLeft / this.level.time;
    const threeStarRatio = this.isHookLimited
      ? (this.level.kind === 'boss' ? CONFIG.starHookRatio3Boss : CONFIG.starHookRatio3)
      : this.threeStarTimeRatio;
    const twoStarRatio = this.isHookLimited ? CONFIG.starHookRatio2 : CONFIG.starTimeRatio2;
    this.winStars = ratio >= threeStarRatio ? 3 : ratio >= twoStarRatio ? 2 : 1;
    this.winScore = this.score + (this.isHookLimited ? Math.max(0, this.hooksLeft) * CONFIG.hookBonusScore : Math.floor(this.timeLeft) * 10);
    if (Number.isSafeInteger(this.winScore) && this.winScore > this.bestClearScore) {
      this.storage.setItem('tt_cloud_best_score', String(Math.min(this.winScore, 1_000_000_000)));
    }
    this.score = this.winScore;
    this.winBossBonus = null;
    const day = this.todayFn();
    const noProp = !this.usedAnyAid;
    const subScoreType: 'time' | 'hooks' = this.isHookLimited ? 'hooks' : 'time';
    const subScore = this.isHookLimited ? Math.max(0, this.hooksLeft) : Math.max(0, Math.floor(this.timeLeft));
    let firstClear = false;
    let newStars = 0;
    let dailyFirstWin = false;
    let weeklyDelta = 0;

    if (this.daily) {
      // 每日挑战：不动关卡进度与连胜；当天第一次过关奖励多，之后只给一点
      const rec = this.dailyRec;
      dailyFirstWin = rec.wins === 0;
      weeklyDelta = dailyFirstWin && !rec.weeklyScored ? 15 : 0;
      this.winCoins = dailyFirstWin ? CONFIG.dailyReward : CONFIG.dailyRetryCoins;
      const noPropBest = noProp ? Math.max(rec.noPropBest ?? 0, this.winScore) : rec.noPropBest;
      const prevSub = rec.bestSub ?? -1;
      const isBetterBest = rec.wins === 0
        || this.winScore > rec.best
        || (this.winScore === rec.best && subScore > prevSub)
        || (this.winScore === rec.best && subScore === prevSub && noProp && !rec.bestNoProp);
      this.dailyRec = {
        ...rec,
        best: isBetterBest ? this.winScore : rec.best,
        wins: rec.wins + 1,
        ...(noPropBest !== undefined ? { noPropBest } : {}),
        bestSub: isBetterBest ? subScore : rec.bestSub,
        bestSubType: isBetterBest ? subScoreType : rec.bestSubType,
        bestNoProp: isBetterBest ? noProp : rec.bestNoProp,
        weeklyScored: true,
      };
    } else {
      this.streak = { lv: -1, n: 0, gift: false };
      this.winStreak = this.winStreak + 1;
      this.runOpen = false;
      this.unlock = Math.max(this.unlock, this.levelIdx + 2);
      const stars = this.stars;
      const prevStars = stars[this.levelIdx] ?? 0;
      firstClear = prevStars === 0;
      newStars = Math.max(0, this.winStars - prevStars);
      weeklyDelta = (firstClear ? 10 : 0) + newStars * 3;
      stars[this.levelIdx] = Math.max(prevStars, this.winStars);
      this.stars = stars;
      const achieved = this.sideGoal === 'clean' ? noProp : this.challengeDone;
      this.winChallengeCoins = achieved ? CONFIG.challengeCoins : 0;
      this.winCoins = 20 + this.winStars * 15 + Math.floor(this.winScore / 100) + this.winChallengeCoins;
      // 章节 Boss 首通大奖（每章第 10 关仅首通 1 次；第 100 关额外发百关纪念邮戳与大奖）
      const claimed = this.bossClaimed;
      if (this.level.kind === 'boss' && !claimed.includes(this.levelIdx)) {
        const ch = Math.floor(this.levelIdx / CHAPTER_LEVELS);
        const is100 = this.levelIdx === 99;
        const prop: PropId = is100 ? 'wand' : PROP_IDS[ch % PROP_IDS.length];
        const propCount = is100 ? 3 : 1;
        const bonusCoins = is100 ? 280 : 80;
        const badgeId = is100 ? 'stamp_100' : this.levelIdx === CAMPAIGN_COUNT - 1 ? 'parade_500' : undefined;
        this.coins += bonusCoins;
        const inv = this.props;
        this.props = { ...inv, [prop]: inv[prop] + propCount };
        if (badgeId) {
          const cos = this.cosmetics;
          const badges = cos.badges.includes(badgeId) ? cos.badges : [...cos.badges, badgeId];
          this.cosmetics = { ...cos, badges, stampCount: cos.stampCount + (is100 ? 1 : 0) };
        }
        this.bossClaimed = [...claimed, this.levelIdx];
        this.winBossBonus = { coins: bonusCoins, prop, propCount, ...(badgeId ? { badgeId } : {}) };
      }
    }
    this.lastWinDelta = {
      daily: this.daily,
      day,
      levelIdx: this.levelIdx,
      score: this.winScore,
      firstClear,
      newStars,
      dailyFirstWin,
      noProp,
      subScore,
      subScoreType,
      weeklyDelta,
    };
    this.coins += this.winCoins;
    const total = this.runCatch.length;
    this.flushCatch(1);
    this.updateRecords(true, this.lastCatch.length);
    this.resultGardenText = this.gardenResult(total);
    if (!this.daily && firstClear && this.levelIdx === 0 && this.gardenNew) {
      this.resultGardenText = '去乐园领 3 只小猫，试试合成  ›';
    }
    // 存钱罐：过关金币的一部分另外存起来（满了就不再涨）
    const before = this.piggy;
    this.piggy = before + Math.floor(this.winCoins * CONFIG.piggyRate);
    this.winPiggy = this.piggy - before;
    const pool = [...PROP_IDS];
    const picks = Array.from({ length: 3 }, () => pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
    this.shopOffers = picks.map(id => ({
      id,
      price: Math.round(PROPS[id].price * ECONOMY.shopDiscounts[Math.floor(this.rng() * 4)]),
      sold: false,
    }));
    this.shopAdUsed = false;
    this.trackLevelEnd('win');
    this.setScene('win');
    this.sfx('win');
    this.emit({ type: 'burst', preset: 'winConfetti', x: CONFIG.W / 2, y: 200 });
    this.emit({ type: 'burst', preset: 'winHearts', x: CONFIG.W / 2, y: 200 });
  }

  private endFail(reason: FailReason): void {
    if (this.scene !== 'play') return;   // 防止与过关判定同帧冲突
    this.failReason = reason;
    this.lastWinDelta = null;
    const { kept, all } = this.catchPreview();
    const room = Math.max(0, GARDEN.basketCap - this.garden.basket.length);
    this.updateRecords(false, Math.min(room, kept), true);
    this.resultGardenText = kept > room ? `本局可带回 ${room} 只 · 另有 ${kept - room} 只换金币`
      : kept ? `本局已收集 ${all} 只，结束时可带回 ${kept} 只` : '';
    this.crisisT = 0;
    if (!this.failCounted && !this.daily) {   // 每局只记一次连败（每日挑战不算）
      this.failCounted = true;
      const s = this.streak;
      this.streak = s.lv === this.levelIdx ? { ...s, n: s.n + 1 } : { lv: this.levelIdx, n: 1, gift: false };
    }
    this.trackLevelEnd('fail');
    this.setScene('fail');
    this.sfx('fail');
  }

  /** 从池塘/暂存区吸走指定数量的同款孤儿，配合万能团子消除以维持 3 倍数守恒 */
  private pullOrphans(id: DollId, count: number): PondItem[] {
    const order: Record<string, number> = { pond: 0, moving: 1, falling: 2, stash: 3 };
    const others = this.items
      .filter(it => it.typeId === id && it.morphId === null && !this.isCovered(it)
        && (it.state === 'pond' || it.state === 'moving' || it.state === 'falling' || it.state === 'stash'))
      .sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9));
    const pick = this.pickPondUnits(others, count);
    pick.items.forEach(it => {
      if (it.state === 'stash') {
        const si = this.stash.indexOf(it);
        if (si >= 0) this.stash[si] = null;
      }
    });
    return [...pick.items, ...(pick.split ? [this.splitTwin(pick.split)] : [])];
  }

  /* ------------------------------ 槽位 ------------------------------ */
  /** 入槽后消除结算，返回消除组数（支持同款三消、1 万能+2 同款、2 万能+1 同款、3 万能直接消） */
  resolveTray(): number {
    const indicesOf = (id: ItemId) => this.tray.map((it, i) => (it && it.typeId === id ? i : -1)).filter(i => i >= 0);
    const wildPriority = (id: DollId): number => {
      let score = 0;
      const orderNeed = this.level.goal.type === 'order'
        && (this.level.goal.order ?? []).some(l => l.id === id && (this.kindDone[l.id] ?? 0) < l.n);
      if (orderNeed) score += 100;
      if (id === this.goldenId) score += 20;
      if (this.tray.some(it => it?.typeId === id && it.shiny)) score += 10;
      return score;
    };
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
      const wildIdxs = indicesOf('wild');
      // 2) 1 万能 + 2 同款（优先未完成订单 / 金光 / 闪光）
      if (wildIdxs.length >= 1) {
        const pairs = DOLL_IDS.filter(id => indicesOf(id).length === 2)
          .sort((a, b) => wildPriority(b) - wildPriority(a));
        if (pairs.length > 0) {
          const pair = pairs[0];
          const extra = this.pullOrphans(pair, 1);
          this.eliminate([...indicesOf(pair), wildIdxs[0]], ITEMS[pair].score ?? 0, extra);
          groups++; again = true; continue;
        }
      }
      // 3) 2 万能 + 1 同款（顺带吸走 2 只同款孤儿，保持每款总数仍是 3 的倍数）
      if (wildIdxs.length >= 2) {
        const singles = DOLL_IDS.filter(id => indicesOf(id).length === 1)
          .sort((a, b) => wildPriority(b) - wildPriority(a));
        if (singles.length > 0) {
          const one = singles[0];
          const extra = this.pullOrphans(one, 2);
          this.eliminate([...indicesOf(one), wildIdxs[0], wildIdxs[1]], ITEMS[one].score ?? 0, extra);
          groups++; again = true; continue;
        }
      }
      // 4) 3 万能直接消除
      if (wildIdxs.length >= 3) {
        this.eliminate(wildIdxs.slice(0, 3), ITEMS.wild.score ?? 150);
        groups++; again = true;
      }
    }
    return groups + this.resolveStash();
  }

  /** 暂存区只在能立即凑三时参与结算，不占用在途投递预留的格子。 */
  private resolveStash(): number {
    if (!this.stash.some(Boolean) || this.clearT > 0) return 0;
    const held = this.tray.filter((it): it is PondItem => !!it);
    const saved = this.stash.filter((it): it is PondItem => !!it);
    const wilds = [...held, ...saved].filter(it => it.typeId === 'wild');
    const kinds = Array.from(new Set([...held, ...saved].filter(it => it.type.kind === 'doll').map(it => it.typeId as DollId)));
    kinds.sort((a, b) => Number(this.needsOrder(b)) - Number(this.needsOrder(a)));
    for (const id of kinds) {
      const same = [...held, ...saved].filter(it => it.typeId === id);
      if (same.length + wilds.length < 3) continue;
      const group = [...same, ...wilds].slice(0, 3);
      const stashItems = group.filter(it => saved.includes(it));
      if (!stashItems.length || !group.some(it => held.includes(it))) continue;
      for (const it of stashItems) {
        this.stash[this.stash.indexOf(it)] = null;
        it.state = 'tray';   // 避免万能补对时重复吸走本次已经选中的暂存团子
      }
      const idxs = group.map(it => this.tray.indexOf(it)).filter(i => i >= 0);
      const missing = group.filter(it => it.typeId === 'wild').length;
      const extra = missing ? [...stashItems, ...this.pullOrphans(id, missing)] : stashItems;
      this.eliminate(idxs, ITEMS[id].score ?? 0, extra);
      this.emit({ type: 'toast', text: '暂存团子凑齐啦！' });
      return 1 + this.resolveStash();
    }
    return 0;
  }

  /** 进入狂热模式 */
  private startFever(): void {
    this.feverT = CONFIG.feverTime;
    // 狂热音在表现层等吸拢爆裂时再播，若同次消除已经过关则让出主旋律。
    this.emit({ type: 'fever', on: true });
    this.buzz(40);
  }

  private mergeScore(base: number, combo: number, golden: boolean, shiny: boolean): number {
    return base * Math.min(combo, CONFIG.comboMultMax) * (this.feverT > 0 ? CONFIG.feverScoreMult : 1)
      * (golden ? CONFIG.goldenScoreMult : 1) * (shiny ? GARDEN.shinyScoreMult : 1);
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
    // 闪光组：这组里有闪光团子就算闪光（得分翻倍、带回 2 级团子）
    const shiny = [...idxs.map(i => this.tray[i]), ...extra].some(it => !!it?.shiny);
    const gained = this.mergeScore(baseScore, mult, golden, shiny);
    const locked = this.cargoLocked;
    this.score += gained;
    if (kind) {
      this.kindDone[kind] = (this.kindDone[kind] ?? 0) + 1;
      this.runCatch = [...this.runCatch, { id: kind, tier: shiny ? 2 : 1 }];
    }
    const first = this.groupsDone === 0;
    const rescue = this.crisisT > 0 || (source === 'match' && this.tray.every(Boolean));
    this.groupsDone++;
    if (locked && !this.cargoLocked) this.emit({ type: 'toast', text: this.level.feature === 'shell' ? '贝壳开启！' : '花苞绽放！' });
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
    this.emit({ type: 'merge', pts, cx, cy: CONFIG.trayY - 4, mult, gained, source, fever, golden, shiny, rescue, first });
    if (golden) {   // 金色时刻：金光团子额外加时（限钩关加 1 钩）
      if (this.isHookLimited) {
        this.hooksLeft += CONFIG.goldenHooks;
        this.emit({ type: 'text', style: 'time', x: cx, y: CONFIG.trayY - 66, text: `+${CONFIG.goldenHooks} 钩` });
      } else {
        this.timeLeft += CONFIG.goldenTime;
        this.emit({ type: 'text', style: 'time', x: cx, y: CONFIG.trayY - 66, text: `+${CONFIG.goldenTime} 秒` });
      }
    }
    // 连击数并进得分飘字同一行（单独一行会压住道具栏）
    const comboTag = mult > 1 ? ` ${fever ? '狂热' : '连击'}x${mult}` : '';
    this.emit({ type: 'text', style: mult > 1 || fever ? 'scoreBig' : 'score', x: cx, y: CONFIG.trayY - 42, text: `+${gained}${comboTag}` });
    if (fever) this.feverT = Math.min(CONFIG.feverTime, this.feverT + CONFIG.feverExtend);
    else if (mult >= CONFIG.feverCombo) this.startFever();
    if (kind) this.serveGuest(kind);
    this.checkGoal();
  }

  private setupGuests(): void {
    this.guestRound = 0;
    this.guestWait = 0;
    this.guests = [];
    this.guestT = 0;
    if (!this.daily && GUESTS.levels.includes(this.levelIdx)) this.callGuests();
  }

  /** 场上（含槽位和暂存）这一款还有几只 */
  private remaining(id: DollId): number {
    // 构建是 loose 模式，[...set] 会编译错，这里用 forEach 遍历
    let n = 0;
    new Set([...this.items, ...this.tray, ...this.stash]).forEach(it => {
      if (it && it.state !== 'gone' && it.typeId === id) n += it.twinPair ? 2 : 1;
    });
    return n;
  }

  /** 换一批客人。按轮次挑款式，不消耗关卡随机序列 */
  private callGuests(): void {
    const kinds = DOLL_IDS.filter(id => this.remaining(id) >= 3);
    if (kinds.length < 2) { this.guests = []; return; }
    const rewards: [GuestReward, GuestReward][] = [['time', 'wild'], ['wild', 'back'], ['back', 'time']];
    const k = this.levelIdx + this.guestRound * 2;
    const pair = rewards[this.guestRound % rewards.length];
    this.guests = [0, 1].map(i => ({ id: kinds[(k + i) % kinds.length], reward: pair[i] }));
    this.guestT = GUESTS.patience;
    this.guestRound++;
  }

  private dismissGuests(): void {
    this.guests = [];
    this.guestT = 0;
    this.guestWait = GUESTS.gap;
  }

  private stepGuests(dt: number): void {
    if (this.crisisT > 0 || this.clearT > 0) return;
    if (this.guests.length) {
      this.guestT -= dt;
      if (this.guestT <= 0 || this.guests.some(g => this.remaining(g.id) < 3)) this.dismissGuests();
    } else if (this.guestWait > 0) {
      this.guestWait -= dt;
      if (this.guestWait <= 0) this.callGuests();
    }
  }

  guestRewardText(reward: GuestReward): string {
    if (reward === 'time') return this.isHookLimited ? `+${GUESTS.hooks} 钩` : `+${GUESTS.time} 秒`;
    return reward === 'wild' ? '彩虹团子' : `退回 ${GUESTS.back} 只`;
  }

  private serveGuest(id: DollId): void {
    const guest = this.guests.find(g => g.id === id);
    if (!guest) return;
    this.dismissGuests();
    let reward = guest.reward;
    if (reward === 'back') {
      // 只退单张的团子；总数不变，每款仍是 3 的倍数
      const count = (t: ItemId) => this.tray.filter(it => it?.typeId === t).length;
      const singles = this.tray.filter((it): it is PondItem => !!it && it.type.kind === 'doll' && count(it.typeId) === 1)
        .slice(0, GUESTS.back);
      if (!singles.length) reward = 'time';
      for (const it of singles) {
        const i = this.tray.indexOf(it);
        this.tray[i] = null;
        if (!this.items.includes(it)) this.items.push(it);
        it.x = slotX(i); it.y = CONFIG.trayY;
        it.state = 'falling'; it.vx = 0; it.vy = -50;
      }
    }
    if (reward === 'time') {
      if (this.isHookLimited) this.hooksLeft += GUESTS.hooks;
      else this.timeLeft += GUESTS.time;
    } else if (reward === 'wild') {
      const wild = new PondItem('wild', CONFIG.W / 2, CONFIG.pond.y0 + 30, 19, this.rng);
      wild.state = 'falling';
      this.items.push(wild);
    }
    this.sfx('coin');
    this.emit({ type: 'toast', text: `客人很满意：${this.guestRewardText(reward)}` });
  }

  /** 检查关卡目标是否达成：达成后先进入庆祝收尾，结束时再结算 */
  checkGoal(): void {
    const { cur, n } = this.goalProgress();
    if (cur >= n && this.scene === 'play' && this.clearT <= 0) {
      this.clearT = CONFIG.clearTime;
      this.reviveReadyT = 0;
      this.crisisT = 0;
      // 过关收尾时把正在下落的钩子直接拉回，避免庆祝期间误撞炸弹
      this.claws.forEach(c => {
        c.tapBuffer = 0;
        if (c.state === 'DROP') {
          if (this.hasNextStage) this.refundHook();
          c.state = 'RISE';
          c.vy = CONFIG.clawRiseBase * CONFIG.riseEmptyStart;
          c.reboundSpd = 0;
          c.aimX = null;
        }
      });
      if (this.hasNextStage) {
        this.clearT = .55;
        this.sfx('progressHit');
        return;
      }
      this.emit({ type: 'clear' });
      this.sfx('clear');
    }
  }

  /* ------------------------------ 钩子 ------------------------------ */
  /** 下落中的碰撞检测：先检测是否触及荷叶遮盖圆（触及则掀叶返还本钩并弹回），再检测未遮挡物品 */
  private hookCollide(c: ClawState): PondItem | null {
    const leafIdx = this.lotusCollide(c);
    if (leafIdx >= 0) {
      this.flipLotus(leafIdx, c);
      return null;
    }
    const { x, y } = c;
    const tipY = y + CONFIG.hookLen;
    const power = this.powerAvailable(c);
    const lock = power && c.powerLock?.state === 'pond' ? c.powerLock : null;
    const reserved = this.claws.length > 1 ? this.claws.find(other => other !== c)?.powerLock : null;
    // 磁吸关闭时也不做同款优先，只按离钩尖远近取
    const magnet = CONFIG.magnetReach > 0 ? this.magnetTypes() : new Set<ItemId>();
    /** 是否享受同款磁吸（槽里已成对的款，以及有对子时的万能团子） */
    const isMagnet = (it: PondItem) => magnet.has(it.typeId) || (magnet.size > 0 && it.type.kind === 'wild');
    // 同一帧可能同时碰到好几只：同款优先，其次取离钩尖最近的，避免按数组顺序误抓旁边的团子或石头；荷叶下物品完全免疫
    return this.items
      .filter(it => it.state === 'pond' && it !== reserved && !this.isCovered(it) && (!power || !ClawGame.isObstacle(it))
        && (!lock || it === lock || it.frozen))
      .map(it => ({ it, d2: dist2(x, tipY, it.x, it.y), magnet: isMagnet(it) }))
      .filter(({ it, d2, magnet: m }) => d2 < (this.hookReach(it, power) + (m ? CONFIG.magnetReach : 0)) ** 2)
      .sort((a, b) => Number(b.magnet) - Number(a.magnet) || a.d2 - b.d2)[0]?.it ?? null;
  }

  /** 槽里已有 2 只的款（再抓 1 只就能消除），这些款在池中享受磁吸判定 */
  private magnetTypes(): Set<ItemId> {
    const counts = this.tray
      .filter((it): it is PondItem => !!it && it.type.kind === 'doll')
      .reduce((m, it) => m.set(it.typeId, (m.get(it.typeId) ?? 0) + 1), new Map<ItemId, number>());
    return new Set(Array.from(counts).filter(([, n]) => n === 2).map(([id]) => id));
  }

  /** 命中物品后的分流处理 */
  private onHookHit(claw: ClawState, it: PondItem): void {
    if (it.typeId === 'treasure' && this.cargoLocked) {
      this.returnBlocked(claw, this.level.feature === 'shell' ? '先消除开贝' : '先消不同款');
      return;
    }
    if (it.frozen) {   // 冰封团子：只碎冰，这一钩算空钩
      this.breakIce(it);
      claw.state = 'RISE';
      claw.vy = CONFIG.clawRiseBase * CONFIG.riseEmptyStart;
      this.sfx('miss');
      return;
    }
    if (it.type.kind === 'puffer') {
      this.explodeAt(it);
      claw.state = 'STUN'; claw.stunT = CONFIG.stunTime;
      claw.openAngle = 1;
      return;
    }
    if (it.type.kind === 'bubble') {
      this.bounceOff(claw, it);
      return;
    }
    if (it.morphId !== null) {
      it.morphId = null;
      it.morphWarn = false;
    }
    if (it.magnet) this.magnetPull(it);
    claw.state = 'CLOSE'; claw.closeT = 0;
    claw.grabbed = it; it.state = 'hooked';
    claw.powered = this.powerAvailable(claw) && (it.isRoamer() || it.type.kind === 'treasure');
    if (claw.powered) this.powerLeft--;
    claw.grabOffset = it.x - claw.x;
    claw.accuracy = Math.max(0, 1 - Math.abs(claw.grabOffset) / (it.r + 20));
    // 双钩按实际夹中顺序累计，一钩带回的同伴不重复计数。
    this.catchStreak = it.isRoamer() ? this.catchStreak + 1 : 0;
    this.consecutiveMisses = 0;
    claw.hitStreak = this.catchStreak;
    claw.grabTone = Math.min(5, this.catchStreak);
    const precise = it.isRoamer() && claw.aimX === null && Math.abs(claw.grabOffset) <= it.r * CONFIG.preciseRatio;
    this.preciseStreak = precise ? this.preciseStreak + 1 : 0;
    if (precise) this.preciseCount++;
    // 每五次为一轮。奖励只给下一次实际出钩，双钩共用且不消耗道具。
    if (this.preciseStreak % 5 === 3) {
      claw.grabTone = 6;
      this.score += CONFIG.preciseScore;
      if (this.level.goal.type === 'score') this.checkGoal();
    } else if (precise && this.preciseStreak % 5 === 0) {
      claw.grabTone = 7;
      this.quickRiseReady = true;
    }
    this.sfx('clamp', precise ? 1 : undefined);
    // 手感：顿帧 + 闪白 + 挤压回弹（表现层处理 hookHit）+ 短震
    this.emit({ type: 'hookHit', item: it, precise, streak: this.catchStreak, preciseStreak: this.preciseStreak });
    this.hitStop = Math.max(this.hitStop, 0.06);
    this.buzz(15);
  }

  /** 弹弹泡：钩子被弹回去（短暂眩晕），泡泡自己被顶开一段 */
  private bounceOff(claw: ClawState, bubble: PondItem): void {
    claw.state = 'STUN'; claw.stunT = CONFIG.bubbleStun;
    claw.openAngle = 1;
    const P = CONFIG.pond;
    const dir = bubble.x >= claw.x ? 1 : -1;
    bubble.ax = Math.max(P.x0 + bubble.r, Math.min(P.x1 - bubble.r, bubble.ax + dir * CONFIG.bubblePush));
    bubble.ay = Math.min(P.y1 - bubble.r, bubble.ay + CONFIG.bubblePush * 0.5);
    this.emit({ type: 'burst', preset: 'bubble', x: bubble.x, y: bubble.y, item: bubble });
    this.emit({ type: 'ring', preset: 'bubble', x: bubble.x, y: bubble.y });
    this.emit({ type: 'text', style: 'boom', x: bubble.x, y: bubble.y - 22, text: '啵～' });
    this.sfx('boing');
    this.buzz(20);
    this.addShake(4.5);
  }

  /** 磁铁团子被钩住：把池里离它最近的几只同款吸到浅水区（跳过冰封与荷叶遮挡；漩涡关吸到外圈 12 点钟位） */
  private magnetPull(it: PondItem): void {
    const P = CONFIG.pond;
    const mates = this.items
      .filter(x => x !== it && x.state === 'pond' && !x.frozen && !this.isCovered(x) && x.typeId === it.typeId)
      .sort((a, b) => dist2(a.x, a.y, it.x, it.y) - dist2(b.x, b.y, it.x, it.y))
      .slice(0, CONFIG.magnetPull);
    const vortex = this.rule('vortex');
    mates.forEach((m, i) => {
      if (vortex) {
        const ang = -Math.PI / 2 + (i - (mates.length - 1) / 2) * 0.22;
        const pos = this.vortexPos(0, ang);
        m.vortexRing = 0;
        m.vortexAngle = ang;
        Object.assign(m, {
          state: 'moving', dt: 0, fromX: m.x, fromY: m.y,
          tx: pos.x, ty: pos.y,
        });
      } else {
        Object.assign(m, {
          state: 'moving', dt: 0, fromX: m.x, fromY: m.y,
          tx: Math.max(P.x0 + m.r + 4, Math.min(P.x1 - m.r - 4, m.x)), ty: this.rand(P.y0 + 24, P.y0 + 74),
        });
      }
    });
    this.emit({ type: 'ring', preset: 'magnet', x: it.x, y: it.y });
    if (mates.length) this.sfx('magnet');
  }

  /** 蜂蜜团子闭合时：粘住离它最近的一只团子（或万能团子）一起上来（跳过冰封与荷叶遮挡） */
  private honeyBuddy(it: PondItem): PondItem | null {
    const r2 = CONFIG.honeyRadius ** 2;
    const near = this.items
      .filter(x => x !== it && x.state === 'pond' && !x.frozen && !this.isCovered(x) && x.isRoamer() && dist2(x.x, x.y, it.x, it.y) < r2)
      .sort((a, b) => dist2(a.x, a.y, it.x, it.y) - dist2(b.x, b.y, it.x, it.y))[0];
    if (!near) return null;
    near.state = 'hooked';
    if (near.morphId !== null) {
      near.morphId = null;
      near.morphWarn = false;
    }
    this.emit({ type: 'burst', preset: 'honey', x: (near.x + it.x) / 2, y: (near.y + it.y) / 2 });
    this.sfx('honey');
    return near;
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
    this.addShake(SHAKE_MAX);
    this.sfx('explode', Math.round(puffer.x));
  }

  /** 物品被拉到顶后的分流：进槽 / 丢弃石头 / 加时间 */
  private deliverItem(it: PondItem, claw: ClawState = this.claw): void {
    const { kind } = it.type;
    if (kind === 'firefly') {   // 萤火虫：不进槽，照亮整个池塘一阵
      const night = this.rule('night');
      this.lightT = night ? ruleLv(night, RULE_CFG.night.lightTime) : 4;
      this.emit({ type: 'rule', fx: 'firefly', x: claw.x, y: claw.y + 30 });
      this.emit({ type: 'text', style: 'time', x: claw.x, y: claw.y + 40, text: '照亮池塘！' });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('firefly');
      return;
    }
    if (kind === 'rock') {
      this.score += 10;
      const brokeCombo = this.feverT <= 0 && this.combo > 0;
      this.emit({ type: 'text', style: 'rock', x: claw.x, y: claw.y + 40, text: brokeCombo ? '+10 石头 · 连击中断' : '+10 只是块石头' });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('rock');
      if (this.feverT <= 0) { this.combo = 0; this.comboT = 0; }   // 抓石头中断连击（狂热中不打断）
      return;
    }
    if (kind === 'star') {
      if (this.isHookLimited) {
        this.hooksLeft += CONFIG.starHooks;
        this.emit({ type: 'text', style: 'time', x: claw.x, y: claw.y + 40, text: `+${CONFIG.starHooks} 钩` });
      } else {
        this.timeLeft += 5;
        this.emit({ type: 'text', style: 'time', x: claw.x, y: claw.y + 40, text: '+5 秒' });
      }
      this.emit({ type: 'burst', preset: 'clock', x: claw.x, y: claw.y + 30 });
      this.emit({ type: 'ring', preset: 'clock', x: claw.x, y: claw.y + 30 });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('star');
      return;
    }
    if (kind === 'treasure') {
      const gained = it.type.score ?? 300;
      this.score += gained;
      this.rescueDone += 1;
      this.emit({ type: 'text', style: 'scoreBig', x: claw.x, y: claw.y + 40, text: `+${gained} ${this.level.cargo ?? '寻宝'}` });
      this.emit({ type: 'burst', preset: 'clock', x: claw.x, y: claw.y + 30 });
      this.emit({ type: 'ring', preset: 'clock', x: claw.x, y: claw.y + 30 });
      it.state = 'gone';
      this.items = this.items.filter(x => x !== it);
      this.sfx('rescue');
      this.checkGoal();
      return;
    }
    // 选空格时排除已有团子正在飞去的格子；优先落到槽里同款团子相邻空位，视觉更整齐
    const pickSlot = (id: ItemId, exclude: number[] = []): number => {
      const flying = [...this.items.filter(x => x.state === 'deliver').map(x => x.slotIdx), ...exclude];
      const free = this.tray
        .map((s, i) => (s === null && flying.indexOf(i) < 0 ? i : -1))
        .filter(i => i >= 0);
      const adjacent = free.find(i =>
        (i > 0 && (this.tray[i - 1]?.typeId === id || exclude.includes(i - 1)))
        || (i + 1 < CONFIG.traySlots && (this.tray[i + 1]?.typeId === id || exclude.includes(i + 1))));
      return adjacent ?? free[0] ?? -1;
    };
    const flying = this.items.filter(x => x.state === 'deliver').map(x => x.slotIdx);
    const freeSlots = this.tray
      .map((s, i) => (s === null && flying.indexOf(i) < 0 ? i : -1))
      .filter(i => i >= 0);
    if (it.twinPair) {
      if (freeSlots.length === 0) {
        it.state = 'falling';
        it.vx = this.rand(-90, 90);
        it.vy = -50;
        return;
      }
      it.twinPair = false;
      it.r = Math.max(12, it.r - 4);
      const twin2 = new PondItem(it.typeId, it.x, it.y, it.r, this.rng);
      twin2.shiny = it.shiny;
      this.sfx('twinPair');
      if (freeSlots.length === 1) {
        const sameIdx = this.tray.findIndex(s => s?.typeId === it.typeId);
        const wildIdx = sameIdx >= 0 ? -1 : this.tray.findIndex(s => s?.typeId === 'wild');
        const matchIdx = sameIdx >= 0 ? sameIdx : wildIdx;
        if (matchIdx >= 0) {
          it.x -= 8;
          twin2.x += 8;
          if (isRareDoll(it)) this.rareCaught += 2;
          // 借槽内万能消除双胞胎时，同步从池中吸走 1 只同款孤儿以保持 3 倍数守恒
          const extra = sameIdx < 0 ? [it, twin2, ...this.pullOrphans(it.typeId as DollId, 1)] : [it, twin2];
          this.eliminate([matchIdx], ITEMS[it.typeId].score ?? 0, extra);
          if (this.crisisT > 0 && this.tray.filter(Boolean).length < CONFIG.traySlots) {
            this.crisisT = 0;
            this.emit({ type: 'crisis', on: false });
            this.sfx('rescue');
          }
          this.refreshAssist();
          return;
        }
        const slotIdx = freeSlots[0];
        it.state = 'deliver';
        it.dt = 0; it.fromX = it.x; it.fromY = it.y; it.slotIdx = slotIdx;
        twin2.state = 'falling';
        twin2.vx = this.rand(-90, 90);
        twin2.vy = -50;
        this.items.push(twin2);
        return;
      }
      this.items.push(twin2);
      const slot1 = pickSlot(it.typeId);
      const slot2 = pickSlot(it.typeId, [slot1]);
      it.state = 'deliver';
      it.dt = 0; it.fromX = it.x - 8; it.fromY = it.y; it.slotIdx = slot1;
      twin2.state = 'deliver';
      twin2.dt = 0; twin2.fromX = it.x + 8; twin2.fromY = it.y; twin2.slotIdx = slot2;
      return;
    }
    const slotIdx = pickSlot(it.typeId);
    if (slotIdx < 0) {   // 没有可用格子：掉回池塘（不销毁，保持每款数量是 3 的倍数）
      it.state = 'falling';
      it.vx = this.rand(-90, 90);
      it.vy = -50;
      return;
    }
    it.state = 'deliver';
    it.dt = 0; it.fromX = it.x; it.fromY = it.y; it.slotIdx = slotIdx;
  }

  /** 投递动画结束 → 入槽结算 */
  trayArrive(it: PondItem): void {
    // 实际入槽才算收集，避免空位被占、掉回池塘的团子被反复计入。
    if (isRareDoll(it)) this.rareCaught++;
    this.tray[it.slotIdx] = it;
    it.state = 'tray';
    this.emit({ type: 'slotKick', idx: it.slotIdx });
    this.buzz(8);
    const groups = this.resolveTray();
    const filled = this.tray.filter(Boolean).length;
    // 危机时刻里若有飞行团子落地并凑三消空出格子 → 立刻解除危机
    if (this.crisisT > 0 && filled < CONFIG.traySlots) {
      this.crisisT = 0;
      this.emit({ type: 'crisis', on: false });
      this.sfx('rescue');
    }
    if (this.scene === 'play') {
      // 落稳时只播一个落点音。成对用提示铃，三消给稍后的爆裂声留空间。
      const pair = !groups && it.typeId !== 'wild' && this.tray.filter(s => s?.typeId === it.typeId).length === 2;
      if (pair) this.sfx('pairHint', it.slotIdx);
      else this.sfx('deposit', groups > 0 ? 1 : 0);
    }
    // 槽满且消不掉：不直接判负，先进入危机时刻，留出用魔法棒自救的时间
    if (this.scene === 'play' && this.clearT <= 0 && this.crisisT <= 0 && filled >= CONFIG.traySlots) {
      this.crisisT = CONFIG.crisisTime;
      this.emit({ type: 'crisis', on: true });
      this.sfx('crisis');
      this.buzz(50);
    }
    this.refreshAssist();
  }

  /* ------------------------------ 主循环 ------------------------------ */
  /** 叠加屏幕震动 Trauma（封顶 SHAKE_MAX，供核心事件与表现层消除共用） */
  addShake(amount: number): void {
    if (!(amount > 0)) return;
    this.shake = Math.min(SHAKE_MAX, this.shake + amount);
  }

  /** 按真实帧间隔推进：处理顿帧缩放后调用 update */
  step(rawDt: number): void {
    const raw = Math.min(rawDt, 0.05);
    const dt = this.hitStop > 0 ? raw * 0.08 : raw;
    this.hitStop = Math.max(0, this.hitStop - raw);
    this.update(dt, raw);
  }

  /** 逻辑更新（dt 已含顿帧缩放；rawDt 为未缩放真实帧间隔，用于顿帧时仍平滑衰减震屏） */
  update(dt: number, rawDt = dt): void {
    this.pondT += dt;
    this.shake = Math.max(0, this.shake - rawDt * 26);
    this.slipBanner = Math.max(0, this.slipBanner - dt);
    // 暂停或开局说明弹框开着：逻辑整体冻结
    if (this.scene !== 'play' || this.paused || this.intro) return;

    this.runSec += rawDt;
    this.teachT = Math.max(0, this.teachT - dt);
    this.stepGuests(dt);
    // 整池重排时没有可抓目标。先完成动画，再处理这段时间内的出钩请求。
    if (this.shuffleT > CONFIG.shuffleHold) {
      this.shuffleT = Math.max(CONFIG.shuffleHold, this.shuffleT - dt);
      this.updateItems(dt);
      return;
    }
    // 过关庆祝收尾：不再计时，钩子把手上的活干完，结束后进结算
    if (this.clearT > 0) {
      // 最后一帧仍保持收尾锁，避免在途投递重复触发过关或消费缓冲点击。
      this.updateClaw(dt);
      this.updateItems(dt);
      if (this.clearT > dt) this.clearT -= dt;
      else if (!this.hookBusy()) {
        this.clearT = 0;
        if (this.hasNextStage) this.advanceStage();
        else this.endWin();
      }
      return;
    }
    // 给玩家观察新局面的时间，出钩时立即解除保护。
    if (this.reviveReadyT > 0) {
      this.reviveReadyT = Math.max(0, this.reviveReadyT - rawDt);
      this.updateClaw(dt);
      this.updateItems(dt);
      return;
    }
    // 槽满危机时刻：钩子与倒计时冻结，只等玩家救场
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
    if (this.hasGate && (this.gateState(0) !== this.gateState(0, this.modT + dt)
      || this.gateState(CONFIG.W) !== this.gateState(CONFIG.W, this.modT + dt))) {
      this.sfx('progressHit');
    }
    this.modT += dt;
    if (!this.daily && this.levelIdx < CHAPTER_LEVELS && !this.rules.length
      && Math.floor(this.modT * 4) !== Math.floor((this.modT - dt) * 4)) this.easeBlockedPairs();
    if (this.tideUp !== this.tideWas) {
      this.tideWas = this.tideUp;
      this.refreshAssist();
      this.emit({ type: 'tide', on: this.tideWas });
    }
    if (this.mod === 'school') {
      this.schoolT -= dt;
      if (this.schoolT <= 0) { this.schoolT = CONFIG.schoolRetarget; this.retargetSchools(); }
    }
    this.updateRules(dt);
    if (this.feverT > 0) {
      this.feverT -= dt;
      if (this.feverT <= 0) {   // 狂热结束：连击清零，重新攒
        this.feverT = 0; this.combo = 0; this.comboT = 0;
        this.emit({ type: 'fever', on: false });
        this.sfx('feverOff');
      }
    } else if (this.comboT > 0 && !this.items.some(it => it.state === 'deliver')) {
      // 有团子正在飞向槽位时暂停衰减连击窗，避免眼看要消掉却在飞行 0.35 秒里断连
      this.comboT -= dt;
      if (this.comboT <= 0) { this.comboT = 0; this.combo = 0; }
    }
    if (this.isHookLimited) {
      // 限钩模式：不按时间失败；钩数耗尽且无忙碌钩/投递/危机/庆祝时才判 hooks 失败
      if (this.hooksLeft <= 0 && !this.hookBusy()) { this.endFail('hooks'); return; }
    } else {
      if (this.timeLeft > 0) {
        this.timeLeft = Math.max(0, this.timeLeft - dt);
        const sec = Math.ceil(this.timeLeft);
        if (sec !== this.lastTickSec) {
          const dropped = sec < this.lastTickSec;
          this.lastTickSec = sec;
          // 只有倒计时向下跳秒时才播嘀嗒，避免时钟星/金光加时误触发紧迫音
          if (dropped && sec <= 10 && sec > 0) this.sfx('tick', sec);
        }
        if (this.timeLeft <= 0 && this.hookBusy()) this.emit({ type: 'toast', text: '最后一钩！' });
      }
      // 时间到：进行中的这一钩（下落 / 闭合 / 拉升 / 飞向槽位）结算完再判负
      if (this.timeLeft <= 0 && !this.hookBusy()) { this.endFail('time'); return; }
    }

    this.updateClaw(dt);
    this.updateItems(dt);
  }

  /** 推进所有钩子（双钩时两个钩子各走各的状态机） */
  private updateClaw(dt: number): void {
    this.claws.forEach((c, i) => {
      const wasDropping = c.state === 'DROP';
      this.updateOneClaw(c, i, dt);
      if (wasDropping && c.state !== 'DROP') c.powerLock = null;
      if (wasDropping && c.state !== 'DROP' && c.state !== 'CLOSE' && !c.reboundSpd) {
        this.catchStreak = 0;
        this.preciseStreak = 0;
      }
      if (wasDropping && c.state !== 'DROP' && this.level.feature === 'gear') this.gearHooks++;
    });
  }

  /** 推进一个钩子的状态机：摆动 → 下落 → 闭合 → 拉升（或眩晕）→ 摆动 */
  private updateOneClaw(claw: ClawState, idx: number, dt: number): void {
    const feverSpeed = this.feverT > 0 ? CONFIG.feverSpeed : 1;
    if (claw.tapBuffer > 0) claw.tapBuffer = Math.max(0, claw.tapBuffer - dt);
    switch (claw.state) {
      case 'SWING': {
        claw.brushed = [];
        if (this.twinSwapK < 1) {
          // 双钩交换位置：沿滑轨滑向新的摆动中心，到了以后从中心反相重新开摆
          claw.x += (claw.cx - claw.x) * Math.min(1, dt * 7);
          claw.swingT = idx === 0 ? 0 : Math.PI;
          claw.swingDir = idx === 0 ? 1 : -1;
          claw.swingAge = 0;
          claw.tapBuffer = 0;
        } else {
          claw.swingT += dt * this.level.swing * claw.speedMul;
          claw.swingAge += dt;
          claw.x = this.swingX(claw, claw.swingT);
          // 消费 120ms 放钩输入缓冲：回到摆动立即顺滑放钩
          const hasBudget = this.isHookLimited ? this.hooksLeft > 0 : this.timeLeft > 0;
          if (claw.tapBuffer > 0 && hasBudget && this.crisisT <= 0 && this.clearT <= 0) {
            claw.y = CONFIG.clawHomeY;
            this.launchClaw(claw);
            break;
          }
        }
        claw.y = CONFIG.clawHomeY;
        claw.openAngle = Math.min(1, claw.openAngle + dt * 3);
        break;
      }
      case 'DROP': {
        // 起步加速逼近满速；钩尖入水那一刻被水拖慢一下再重新加速
        const top = CONFIG.clawDropSpeed * CONFIG.motionPeak * feverSpeed;
        claw.vy += (top - claw.vy) * (1 - Math.exp(-CONFIG.dropAccel * dt));
        const tipBefore = claw.y + CONFIG.hookLen;
        claw.y += claw.vy * dt;
        if (tipBefore < CONFIG.pond.y0 && claw.y + CONFIG.hookLen >= CONFIG.pond.y0) claw.vy *= CONFIG.dropWaterDrag;
        if (claw.powerLock) {
          const target = this.powerTarget(claw);
          if (target && !this.isCovered(target)) {
            claw.aimX = Math.max(claw.cx - claw.amp, Math.min(claw.cx + claw.amp, target.x));
          } else {
            claw.powerLock = null;
          }
        }
        // 反应补偿：边落边横移到吸附落点（入水前就能就位）
        if (claw.aimX !== null) {
          const d = claw.aimX - claw.x;
          const s = CONFIG.aimSlide * dt;
          claw.x = Math.abs(d) <= s ? claw.aimX : claw.x + Math.sign(d) * s;
        }
        if (tipBefore < GATE_Y && claw.y + CONFIG.hookLen >= GATE_Y) {
          if (this.hasGate && this.gateState(claw.x) !== 'open') {
            this.returnBlocked(claw, this.isHookLimited ? '闭闸 · 退一钩' : '等绿灯再抓');
            break;
          }
          if (this.level.feature === 'gear' && Math.abs(claw.x - this.gearX) <= 33) {
            this.returnBlocked(claw, '齿轮挡住了');
            break;
          }
        }
        // 荷叶遮掩：优先检查下落片段是否进入任一荷叶遮盖圆，命中立即掀飞并短弹回
        const leafIdx = this.lotusCollide(claw, tipBefore);
        if (leafIdx >= 0) {
          this.flipLotus(leafIdx, claw);
          break;
        }
        this.iceBrush(claw);
        const hit = this.hookCollide(claw);
        if (hit) this.onHookHit(claw, hit);
        else if (claw.y + CONFIG.hookLen >= CONFIG.pond.y1 + 10) {
          claw.state = 'RISE';   // 空钩到底，直接返回
          this.missCount++;
          this.consecutiveMisses++;
          claw.vy = CONFIG.clawRiseBase * CONFIG.riseEmptyStart;
          claw.reboundSpd = 0;
          this.sfx('miss');
        }
        break;
      }
      case 'CLOSE': {
        claw.closeT += dt;
        claw.openAngle = Math.max(0, 1 - claw.closeT / CONFIG.closeAnimTime);
        // 闭合时把偏心命中的团子平滑收进爪心，避免拉升首帧瞬移
        if (claw.grabbed) {
          const k = 1 - Math.exp(-16 * dt);
          const targetY = claw.y + CONFIG.hookLen + claw.grabbed.r * 0.4;
          claw.grabbed.x += (claw.x - claw.grabbed.x) * k;
          claw.grabbed.y += (targetY - claw.grabbed.y) * k;
        }
        if (claw.closeT >= CONFIG.closeAnimTime) {
          // 滑落判定：强力钩生效时跳过滑落；抓时钟星与萤火虫不白白消耗强力次数
          const it = claw.grabbed;
          claw.slipAtY = null;
          claw.buddy = it?.honey ? this.honeyBuddy(it) : null;
          if (!claw.powered && CONFIG.slipBase > 0 && it && it.type.slippery) {
            const slipChance = CONFIG.slipBase * it.type.slippery * (1 - claw.accuracy) + 0.05 * it.type.weight;
            const at = this.rng() < slipChance ? claw.y - this.rand(60, 200) : null;
            claw.slipAtY = at !== null && at > CONFIG.clawHomeY ? at : null;
          }
          claw.state = 'RISE';
          claw.vy = 0;   // 抓着东西从静止起步，像被拽住一下
          this.sfx('grab', claw.grabTone);
          const liftWeight = (it ? it.liftWeight : 1) + (claw.buddy ? claw.buddy.liftWeight * CONFIG.honeyWeight : 0);
          this.buzz(Math.min(35, Math.round(10 + liftWeight * 10)));
          this.addShake(Math.min(7.5, 4.2 + liftWeight * 1.1));
        }
        break;
      }
      case 'RISE': {
        if (claw.reboundSpd > 0) {
          // 荷叶短弹回：恒速快速退回待机高度（~0.22s）
          claw.y -= claw.reboundSpd * dt;
        } else {
          // 蜂蜜粘上来的那只按比例算进重量
          const w = claw.powered ? 1
            : (claw.grabbed ? claw.grabbed.liftWeight : 1) + (claw.buddy ? claw.buddy.liftWeight * CONFIG.honeyWeight : 0);
          // 即将滑落：减速到 30% 并颤抖
          claw.tremble = claw.slipAtY !== null && claw.y - claw.slipAtY < 50;
          const speedMult = (claw.powered ? CONFIG.powerRiseMult : 1) * (claw.tremble ? 0.3 : 1)
            * (claw.quickRise ? CONFIG.quickRiseMult : 1) * feverSpeed;
          // 速度按重量逼近目标（越重起步越慢），离待机高度很近时缓停
          const top = (CONFIG.clawRiseBase * CONFIG.motionPeak / w) * speedMult;
          claw.vy += (top - claw.vy) * (1 - Math.exp(-(CONFIG.riseAccel / Math.sqrt(w)) * dt));
          const brake = Math.max(CONFIG.riseBrakeMin, Math.min(1, (claw.y - CONFIG.clawHomeY) / CONFIG.riseBrakeDist));
          claw.y -= claw.vy * brake * dt;
        }
        if (claw.grabbed) {
          claw.grabbed.x = claw.x;
          claw.grabbed.y = claw.y + CONFIG.hookLen + claw.grabbed.r * 0.4;
          if (claw.buddy) {   // 粘着的那只挂在下面偏一侧
            claw.buddy.x = claw.x + claw.grabbed.r * 0.55;
            claw.buddy.y = claw.grabbed.y + claw.grabbed.r + claw.buddy.r * 0.7;
          }
          if (claw.slipAtY !== null && claw.y <= claw.slipAtY) {
            const d = claw.grabbed;
            d.state = 'falling'; d.vx = this.rand(-90, 90); d.vy = -50;
            if (claw.buddy) Object.assign(claw.buddy, { state: 'falling', vx: this.rand(-90, 90), vy: -50 });
            claw.grabbed = null; claw.buddy = null; claw.slipAtY = null;
            claw.openAngle = 0.5; claw.tremble = false;
            this.sfx('slip');
            this.buzz(40);
            this.slipBanner = 1.6;   // 激励视频点位：看广告稳住钩子
          }
        }
        if (claw.y <= CONFIG.clawHomeY) {
          claw.y = CONFIG.clawHomeY;
          claw.slipAtY = null; claw.tremble = false; claw.powered = false; claw.quickRise = false;
          if (claw.grabbed) {
            const it = claw.grabbed;
            const buddy = claw.buddy;
            claw.grabbed = null;
            claw.buddy = null;
            this.deliverItem(it, claw);
            // 粘上来的那只也进槽：槽里没空位时掉回池塘（可能是好事，也可能把槽塞满）
            if (buddy) this.deliverItem(buddy, claw);
          }
          claw.state = 'SWING';
          claw.vy = 0;
          claw.reboundSpd = 0;
          claw.grabOffset = 0;
          claw.aimX = null;
          claw.swingAge = 0;
          this.resyncSwing(claw);
        }
        break;
      }
      case 'STUN': {
        claw.stunT -= dt;
        claw.y = Math.max(CONFIG.clawHomeY, claw.y - CONFIG.clawRiseBase * 1.8 * dt);
        if (claw.stunT <= 0) {
          claw.stunT = 0;
          // 深水撞弹弹泡/炸弹时眩晕结束若还没回到水面顶部，转空钩平滑拉回，避免瞬移到顶
          if (claw.y > CONFIG.clawHomeY + 1) {
            claw.state = 'RISE';
            claw.vy = CONFIG.clawRiseBase * CONFIG.riseEmptyStart;
            claw.aimX = null;
          } else {
            Object.assign(claw, { state: 'SWING', y: CONFIG.clawHomeY, aimX: null, swingAge: 0 });
            this.resyncSwing(claw);
          }
        }
        break;
      }
    }
  }

  private updateItems(dt: number): void {
    const P = CONFIG.pond;
    const flow = this.currentV * dt;   // 暗流：池里所有物品的锚点一起横移
    const turnMul = this.rule('ice') ? RULE_CFG.ice.turnMul : 1;
    this.beltDt = dt;
    // 遍历快照：入槽结算可能替换 this.items
    [...this.items].forEach(it => {
      if (it.state === 'pond') {
        if (it.lane >= 0 && this.beltLanes.length) this.updateBeltItem(it);   // 传送带：沿水道流动
        else if (it.sliding) this.updateSlide(it, dt);                         // 冰面：被推开后滑行
        else if (it.frozen) {
          // 冰封团子定在冰块里不主动游动，只随暗流轻移
          if (flow !== 0) it.ax = Math.max(P.x0 + it.r + 4, Math.min(P.x1 - it.r - 4, it.ax + flow));
          it.x = it.ax; it.y = it.ay;
        } else if (it.vortexRing >= 0 && this.rule('vortex')) {                // 漩涡：沿内外椭圆轨道公转
          this.updateVortexItem(it, dt);
        } else if (this.shuffleT <= 0) {
          if (flow !== 0) it.ax = Math.max(P.x0 + it.r + 4, Math.min(P.x1 - it.r - 4, it.ax + flow));
          const bump = it.roam(dt, this.pondT, P, turnMul);
          if (bump) this.emit({ type: 'wallBump', item: it, ...bump });
        }
        if (it.morphId !== null) {
          it.morphT += dt;
          if (it.morphT + 1e-9 >= 4.0) {
            it.morphT = Math.max(0, it.morphT - 4.0);
            const prev = it.typeId as DollId;
            it.typeId = it.morphId;
            it.morphId = prev;
            it.type = ITEMS[it.typeId];
            it.morphWarn = it.morphT + 1e-9 >= 3.4;
            this.sfx('morph');
            this.refreshAssist();
          } else {
            it.morphWarn = it.morphT + 1e-9 >= 3.4;
          }
        }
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
          it.sx = 0; it.sy = 0;
          if (it.isRoamer()) it.resetRoam(P, 0.9, 1.5);
          this.joinBelt(it);
          if (it.vortexRing < 0) this.joinVortex(it);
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
          it.sx = 0; it.sy = 0;
          if (it.isRoamer()) it.resetRoam(P, 0.3, 0.7);
          this.joinBelt(it);
          it.vortexRing = -1;
          this.joinVortex(it);
          this.emit({ type: 'burst', preset: 'land', x: it.x, y: it.y });
          this.emit({ type: 'ripple', x: it.x, y: it.y });
        }
      }
      it.blink += dt;
    });
    if (this.shuffleT <= 0) this.separateRoamers(dt);
  }

  /**
   * 团子软分离：两只自由漫游的团子靠得太近时，沿连线把锚点各推开一点。
   * 每帧推开量有上限，表现为慢慢挪开，不改速度、不连锁弹射，轨迹仍然好预判。
   * 传送带、冰面滑行、冰冻中的团子不参与（它们有各自的运动规则）
   */
  private separateRoamers(dt: number): void {
    const P = CONFIG.pond;
    const free = this.items.filter(it =>
      it.state === 'pond' && it.isRoamer() && it.driftAmp > 0 && it.lane < 0 && it.vortexRing < 0 && !it.sliding && !it.frozen);
    // 保留逐对推开顺序，不为每一只团子复制剩余的候选数组。
    for (let i = 0; i < free.length; i++) {
      const a = free[i];
      for (let j = i + 1; j < free.length; j++) {
        const b = free[j];
        const minD = (a.r + b.r) * CONFIG.separateGap;
        const dx = b.ax - a.ax, dy = b.ay - a.ay;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        const d = Math.sqrt(d2);
        // 完全重合时按水平方向推开
        const nx = d > 0.001 ? dx / d : 1, ny = d > 0.001 ? dy / d : 0;
        const push = Math.min((minD - d) / 2, minD * CONFIG.separateRate * dt);
        a.ax = Math.max(P.x0 + a.r + 4, Math.min(P.x1 - a.r - 4, a.ax - nx * push));
        a.ay = Math.max(P.y0 + a.r + 4, Math.min(P.y1 - a.r - 4, a.ay - ny * push));
        b.ax = Math.max(P.x0 + b.r + 4, Math.min(P.x1 - b.r - 4, b.ax + nx * push));
        b.ay = Math.max(P.y0 + b.r + 4, Math.min(P.y1 - b.r - 4, b.ay + ny * push));
      }
    }
  }
}
