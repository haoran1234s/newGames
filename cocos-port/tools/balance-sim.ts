/**
 * 关卡平衡模拟：用两种机器人自动游玩全部关卡，输出胜率 / 失败原因 / 星级 / 连击与狂热占比。
 * 改关卡数值或核心规则前后各跑一次，对比胜率曲线是否落在目标区间。
 *
 * 用法（Node 24 直接运行 TypeScript）：
 *   node tools/balance-sim.ts                      两种机器人，各 200 局
 *   node tools/balance-sim.ts --runs 100           每关局数
 *   node tools/balance-sim.ts --bot careful        只跑谨慎型（careful / casual / both）
 *   node tools/balance-sim.ts --levels 1-130        只跑第 1~130 关（支持 100+ 无限关）
 *   node tools/balance-sim.ts --set comboWindow=6  临时覆盖 CONFIG 里的数值调参（可写多个，逗号分隔）
 *   node tools/balance-sim.ts --mod fog            每局固定用某条词条（tide / current / school / golden / fog / none），不写则按规则随机
 *   node tools/balance-sim.ts --rset belt.speed=20/28/36  临时覆盖规则调参（分级参数用 / 分隔三级）
 *   node tools/balance-sim.ts --rule belt --lv 2   每局固定用某条章节规则及强度（belt / lotus / ice / vortex / night / twin / none），加 --boss 开 Boss 变化；不写则按关卡配置
 *   node tools/balance-sim.ts --rule belt:3+night:2  多条规则叠加（冒号后是强度）
 *
 * 默认不使用道具、不复活。机器人不等于真人，数值只当相对标尺用。
 *   node tools/balance-sim.ts --bot careful --levels 1-100 --runs 20 --revive   首败复活一次，分开统计
 *   node tools/balance-sim.ts --bot careful --levels 1-100 --runs 10 --props    逐一道具与无道具对照
 *   node tools/balance-sim.ts --lag 0-0.1          谨慎型的反应延迟区间（秒），默认 0.18-0.32（真人手机端典型值）
 *
 *  - careful 谨慎型：预判此刻放钩会钩到什么（含荷叶拦截与漩涡提前量），只钩槽里已有的款（槽还宽松时也收新款，订单关只收订单上还缺的款）；
 *            限钩关提高门槛并优先金钩牌/双胞胎/凑三钩，寻宝关优先大礼盒与上方遮挡，荷叶遮挡时主动掀叶，变脸仅在锁定匹配且非预警时出手；
 *            迷雾与夜晚看不清时只在槽很空时才肯赌一把；
 *            每钩之间至少想 0.9 秒（节奏约 2.3 秒一钩，接近真人）；
 *            决定出手后要过一段反应延迟才真正按下，这段时间钩子还在摆（默认 180~320ms）
 *  - casual  随手点：钩子回到原位后随机等 0.15~1.4 秒就放钩
 */
import {
  ClawGame, MemoryStorage, seededRandom, getLevelDef, rulesForLevel, INITIAL_LEVEL_COUNT,
  DOLL_IDS, CONFIG, MODS, RULES, RULE_IDS, RULE_CFG, ruleLv, PROPS, PROP_IDS, type PropId,
} from '../assets/scripts/core/game-core.ts';
import type { PondItem, LevelDef, ModId, ClawState, LevelRule, RuleId, LotusLeaf } from '../assets/scripts/core/game-core.ts';

type Bot = 'careful' | 'casual';

/** 单局结果 */
interface RunResult {
  propUsed: boolean;
  revived?: { reason: string; near: boolean; lastGroup: boolean };
  timeout: boolean;
  win: boolean;
  reason: string;
  stars: number;
  leftRatio: number;
  merges: number;
  comboMerges: number;
  fever: boolean;
  /** 失败局是否「差一点」（离目标 ≤2 组，分数关 ≥80%，连击关差 1 连，寻宝关差 1 个） */
  near: boolean;
}

/** 谨慎型机器人目标胜率区间（Spec 5.2 四档锯齿波） */
const targetOf = (i: number, lv: LevelDef): [number, number] => {
  if (i < 10) {
    if (i < 3) return [0.92, 1.0];
    if (i < 6) return [0.82, 0.90];
    if (i < 9) return [0.75, 0.85];
    return [0.65, 0.75];
  }
  if (lv.kind === 'breather') return [0.85, 0.95];
  if (lv.kind === 'hard') return [0.52, 0.62];
  if (lv.kind === 'boss') return [0.45, 0.53];
  return [0.62, 0.78];
};

const FRAME = 1 / 60;
/** 谨慎型机器人每钩之间的最短思考时间（秒） */
const THINK = 0.9;
const argOf = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? fallback : fallback;
};
const RUNS = Number(argOf('runs', '200'));
const REVIVE = process.argv.includes('--revive');
const COMPARE_PROPS = process.argv.includes('--props');
if (REVIVE && COMPARE_PROPS) throw new Error('请分别运行复活模拟和道具对照');
const BOTS: Bot[] = argOf('bot', 'both') === 'both' ? ['careful', 'casual'] : [argOf('bot', 'careful') as Bot];
const [LV_FROM, LV_TO] = argOf('levels', `1-${INITIAL_LEVEL_COUNT}`).split('-').map(Number);
if (!(LV_FROM >= 1 && LV_TO >= LV_FROM)) throw new Error(`--levels 参数无效：${argOf('levels', '')}`);
/** 谨慎型反应延迟区间 [下限, 上限]（秒） */
const [LAG_MIN, LAG_MAX] = argOf('lag', '0.18-0.32').split('-').map(Number);
if (!(LAG_MIN >= 0 && LAG_MAX >= LAG_MIN)) throw new Error(`--lag 参数无效：${argOf('lag', '')}`);
const MOD_ARG = argOf('mod', '');
if (MOD_ARG && MOD_ARG !== 'none' && !(MOD_ARG in MODS)) throw new Error(`--mod 参数无效：${MOD_ARG}`);
/** 固定词条：undefined = 按规则随机，null = 不要词条 */
const FORCE_MOD: ModId | null | undefined = !MOD_ARG ? undefined : MOD_ARG === 'none' ? null : MOD_ARG as ModId;
const RULE_ARG = argOf('rule', '');
/**
 * 固定章节规则：undefined = 按关卡配置，[] = 不要规则。
 * 写法：--rule belt --lv 2 [--boss]；多条叠加写 --rule belt:3+night:2（冒号后是强度，不写取 --lv）
 */
const FORCE_RULE: LevelRule[] | undefined = !RULE_ARG ? undefined : RULE_ARG === 'none' ? []
  : RULE_ARG.split('+').map(part => {
    const [id, lv] = part.split(':');
    if (!RULE_IDS.includes(id as RuleId)) throw new Error(`--rule 参数无效：${part}`);
    return { id: id as RuleId, lv: Number(lv ?? argOf('lv', '1')), boss: process.argv.includes('--boss') };
  });
// 临时覆盖数值调参，例如 --set comboWindow=6,feverCombo=4
argOf('set', '').split(',').filter(Boolean).forEach(kv => {
  const [k, v] = kv.split('=');
  if (!(k in CONFIG) || !Number.isFinite(Number(v))) throw new Error(`--set 参数无效：${kv}`);
  (CONFIG as unknown as Record<string, number>)[k] = Number(v);
  console.log(`覆盖 CONFIG.${k} = ${v}`);
});

// 临时覆盖规则调参，例如 --rset belt.speed=20/28/36,ice.brush=18/16/14（分级参数用 / 分隔三级）
argOf('rset', '').split(',').filter(Boolean).forEach(kv => {
  const [path, v] = kv.split('=');
  const [rid, key] = path.split('.');
  const group = (RULE_CFG as unknown as Record<string, Record<string, unknown>>)[rid];
  if (!group || !(key in group)) throw new Error(`--rset 参数无效：${kv}`);
  group[key] = v.includes('/') ? v.split('/').map(Number) : Number(v);
  console.log(`覆盖 RULE_CFG.${path} = ${v}`);
});
/** 预测目标：优先判断沿竖线先撞荷叶（含传送带/漩涡下落提前量），否则取最上方未被荷叶遮住的可抓取物品 */
function predictItemPos(g: ClawGame, it: PondItem): { x: number; y: number } {
  const dropT = Math.max(0.08, (it.y - (CONFIG.clawHomeY + CONFIG.hookLen)) / CONFIG.clawDropSpeed);
  const vortex = g.rule('vortex');
  if (vortex && it.vortexRing >= 0) {
    const spd = ruleLv(vortex, it.vortexRing === 1 ? RULE_CFG.vortex.innerSpd : RULE_CFG.vortex.outerSpd) * g.vortexDir;
    const ang = it.vortexAngle + spd * dropT;
    const { cx, cy, outerRx, outerRy, innerRx, innerRy } = RULE_CFG.vortex;
    const rx = it.vortexRing === 1 ? innerRx : outerRx;
    const ry = it.vortexRing === 1 ? innerRy : outerRy;
    return { x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry };
  }
  const belt = g.rule('belt');
  if (belt && it.lane >= 0) {
    const P = CONFIG.pond, m = RULE_CFG.belt.margin;
    const x0 = P.x0 - m, len = P.x1 - P.x0 + m * 2;
    const v = ruleLv(belt, RULE_CFG.belt.speed) * (g.beltDirs[it.lane] ?? 1);
    return { x: x0 + (((it.x - x0 + v * dropT) % len) + len) % len, y: it.y };
  }
  return { x: it.x, y: it.y };
}

function predictLeafPos(g: ClawGame, leaf: LotusLeaf): { x: number; y: number } {
  const dropT = Math.max(0.05, (leaf.y - (CONFIG.clawHomeY + CONFIG.hookLen)) / CONFIG.clawDropSpeed);
  const vortex = g.rule('vortex');
  if (vortex && leaf.ring >= 0) {
    const spd = ruleLv(vortex, RULE_CFG.vortex.outerSpd) * g.vortexDir;
    const ang = leaf.angle + spd * dropT;
    const { cx, cy, outerRx, outerRy } = RULE_CFG.vortex;
    return { x: cx + Math.cos(ang) * outerRx, y: cy + Math.sin(ang) * outerRy };
  }
  const belt = g.rule('belt');
  if (belt && leaf.lane >= 0) {
    const P = CONFIG.pond, m = RULE_CFG.belt.margin;
    const x0 = P.x0 - m, len = P.x1 - P.x0 + m * 2;
    const v = ruleLv(belt, RULE_CFG.belt.speed) * (g.beltDirs[leaf.lane] ?? 1);
    return { x: x0 + (((leaf.x - x0 + v * dropT) % len) + len) % len, y: leaf.y };
  }
  return { x: leaf.x, y: leaf.y };
}

/** 预测此刻放钩最先命中的目标（物品或荷叶） */
function predict(g: ClawGame, c: ClawState): { it: PondItem | null; leaf: LotusLeaf | null } {
  const { x } = c;
  const bestItem = g.items.reduce<{ it: PondItem | null; y: number }>((best, it) => {
    if (it.state !== 'pond' || g.isCovered(it)) return best;
    const pos = predictItemPos(g, it);
    const reach = it.r + 7 + (g.powerLeft > 0 && !ClawGame.isObstacle(it) ? CONFIG.powerReach : 0);
    const dx = Math.abs(pos.x - x);
    if (dx >= reach) return best;
    const hitY = pos.y - Math.sqrt(reach * reach - dx * dx);
    return hitY < best.y ? { it, y: hitY } : best;
  }, { it: null, y: Infinity });

  const bestLeaf = g.lotusLeaves.reduce<{ leaf: LotusLeaf | null; y: number }>((best, leaf) => {
    const pos = predictLeafPos(g, leaf);
    const dx = Math.abs(pos.x - x);
    if (dx > leaf.r) return best;
    const hitY = pos.y - Math.sqrt(Math.max(0, leaf.r * leaf.r - dx * dx));
    return hitY < best.y ? { leaf, y: hitY } : best;
  }, { leaf: null, y: Infinity });

  if (bestLeaf.leaf && bestLeaf.y <= bestItem.y) return { it: null, leaf: bestLeaf.leaf };
  return { it: bestItem.it, leaf: null };
}

/** 槽内 + 正飞向槽位 + 正被钩起的各款数量 */
function held(g: ClawGame): Map<string, number> {
  const ids = [
    ...g.tray.filter((it): it is PondItem => !!it).map(it => it.typeId),
    ...g.items.filter(it => it.state === 'deliver').map(it => it.typeId),
    ...g.items.filter(it => it.state === 'hooked' && (it.type.kind === 'doll' || it.type.kind === 'wild')).flatMap(it => (it.twinPair ? [it.typeId, it.typeId] : [it.typeId])),
  ];
  return ids.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<string, number>());
}

/** 判断物品是否在当前某个未完成订单上 */
function isOrderUseful(g: ClawGame, typeId: string, h: Map<string, number>): boolean {
  const { goal } = g.level;
  if (goal.type !== 'order') return true;
  const line = (goal.order ?? []).find(l => l.id === typeId);
  if (!line) return false;
  const doneGroups = g.kindDone[line.id] ?? 0;
  const heldGroups = Math.floor((h.get(typeId) ?? 0) / 3);
  return doneGroups + heldGroups < line.n && (h.get(typeId) ?? 0) < (line.n - doneGroups) * 3;
}

/** 物品是否正阻塞在某只寻宝大礼盒正上方 */
function blocksTreasure(g: ClawGame, it: PondItem): boolean {
  return g.items.some(t =>
    t.state === 'pond' && t.type.kind === 'treasure' && t.y > it.y
    && Math.abs(t.x - it.x) < it.r + t.r + 4);
}

/** 谨慎型：荷叶挡路时值不值得主动下钩掀叶 */
function worthFlippingLotus(g: ClawGame, leaf: LotusLeaf, waited: number): boolean {
  const h = held(g);
  const { goal } = g.level;
  const coveredItems = g.items.filter(it => it.state === 'pond' && Math.hypot(it.x - leaf.x, it.y - leaf.y) <= leaf.r);
  const blocksCol = g.items.some(it => it.state === 'pond' && Math.abs(it.x - leaf.x) < leaf.r + it.r && it.y > leaf.y);
  if (coveredItems.length === 0 && !blocksCol) return false;
  if (goal.type === 'rescue') {
    const need = Math.max(0, goal.n - g.rescueDone);
    const uncoveredTreasures = g.items.filter(it => it.state === 'pond' && it.type.kind === 'treasure' && !g.isCovered(it)).length;
    if (uncoveredTreasures < need) return true;
    if (coveredItems.some(it => it.type.kind === 'treasure')) return true;
  }
  if (coveredItems.some(it => it.type.kind === 'doll' && h.has(it.typeId))) return true;
  const visibleUseful = g.items.filter(it => {
    if (it.state !== 'pond' || g.isCovered(it) || !g.isLit(it) || g.inFog(it)) return false;
    if (it.type.kind === 'star' || it.type.kind === 'wild') return true;
    if (it.type.kind === 'treasure') return goal.type === 'rescue';
    if (it.type.kind !== 'doll' || it.frozen || it.morphId !== null) return false;
    return h.has(it.typeId) || (goal.type === 'order' && isOrderUseful(g, it.typeId, h));
  }).length;
  if (visibleUseful < 2 || (coveredItems.length >= 2 && waited > THINK + 0.25)) return true;
  if (g.isHookLimited) return waited > THINK + 0.3;
  return waited > THINK + 0.6;
}

/** 谨慎型：这一钩值不值得放 */
function worthHooking(g: ClawGame, it: PondItem, waited: number, seen: Map<PondItem, number>): boolean {
  const { kind } = it.type;
  const h = held(g);
  const n = [...h.values()].reduce((a, b) => a + b, 0);
  const trayCounts = g.tray.reduce((m, s) => (s ? m.set(s.typeId, (m.get(s.typeId) ?? 0) + 1) : m), new Map<string, number>());
  const { goal } = g.level;

  if (kind === 'treasure') return goal.type === 'rescue' && !g.cargoLocked;
  if (kind === 'star') return true;

  // 夜里看不见、最近 2 秒也没见过：寻宝关不盲赌团子，限钩模式更保守，常规模式槽很空才赌一把
  const dark = !g.isLit(it) && g.pondT - (seen.get(it) ?? -9) > 2;
  if (dark) {
    if (goal.type === 'rescue') return false;
    if (g.isHookLimited) return n <= 1 && waited > THINK + 3.5;
    return n <= 2 || (waited > THINK + 3 && n <= 4);
  }
  if (kind === 'firefly') {
    if (g.isHookLimited) return g.lightT <= 0 && (goal.type === 'rescue' || n >= 2) && g.hooksLeft >= 7 && waited > THINK + 1.0;
    return g.lightT <= 0 && (goal.type === 'rescue' || n >= 2);
  }
  if (kind === 'wild') {
    if (n >= CONFIG.traySlots) return false;
    if (n === CONFIG.traySlots - 1) {
      const hasPair = [...trayCounts.entries()].some(([id, cnt]) => id !== 'wild' && cnt >= 2);
      const wilds = trayCounts.get('wild') ?? 0;
      return hasPair || wilds >= 2 || (wilds >= 1 && trayCounts.size >= 2);
    }
    if (goal.type === 'rescue') return h.size > 0 && (blocksTreasure(g, it) || [...h.values()].some(c => c >= 2));
    return true;
  }
  if (kind === 'rock') {
    if (goal.type !== 'rescue') return false;
    const rem = Math.max(0, goal.n - g.rescueDone);
    if (rem <= 0 || !blocksTreasure(g, it)) return false;
    if (g.isHookLimited) return g.hooksLeft > rem + 1 && waited > THINK + 0.3;
    return g.timeLeft > 8 && waited > THINK + 0.3;
  }
  if (kind !== 'doll') return false;

  // 冰封团子：一钩只碎冰；非必须时优先挑未冰封，必要时才出手破冰
  if (it.frozen) {
    if (goal.type === 'rescue') return blocksTreasure(g, it) && (!g.isHookLimited || g.hooksLeft > 4);
    if (g.isHookLimited && g.hooksLeft <= 5) return false;
    return h.has(it.typeId) || (goal.type === 'order' && isOrderUseful(g, it.typeId, h)) || waited > THINK + 2.5;
  }

  // 迷雾里看不清是哪一款：寻宝关不盲赌，限钩更谨慎，常规模式槽很空才赌一把
  if (g.inFog(it)) {
    if (goal.type === 'rescue') return false;
    if (g.isHookLimited) return n <= 1 || (waited > THINK + 3.8 && n <= 2);
    return n <= 2 || (waited > THINK + 3 && n <= 4);
  }

  const useful = isOrderUseful(g, it.typeId, h);

  // 变脸团子：仅在当前 typeId 匹配槽中已有款且非预警期时出手
  if (it.morphId !== null) {
    if (it.morphWarn) return false;
    if (!h.has(it.typeId)) return false;
    return goal.type !== 'order' || useful;
  }

  // 丝带双胞胎：6/7 格无同款/万能时回避，有同款/万能时优先 1+2 爆消
  if (it.twinPair) {
    if (n >= CONFIG.traySlots) return false;
    if (n === CONFIG.traySlots - 1) {
      return trayCounts.has(it.typeId) || trayCounts.has('wild');
    }
    if (goal.type === 'rescue') return blocksTreasure(g, it) && (h.has(it.typeId) || (h.size < 2 && n <= 2));
    if (goal.type === 'order' && !useful) return false;
    if (h.has(it.typeId) || h.has('wild')) return true;
    return n <= 3 || (!g.isHookLimited && waited > THINK + 2.5 && n <= 4);
  }

  // 寻宝关普通团子：优先清理阻塞大礼盒的团子并凑齐槽内已拿款消除，避免满槽卡死
  if (goal.type === 'rescue') {
    const blocks = blocksTreasure(g, it);
    const heldCnt = h.get(it.typeId) ?? 0;
    if (heldCnt >= 2) return true;
    if (heldCnt === 1 && (blocks || (!g.isHookLimited && waited > THINK + 0.5))) return true;
    if (blocks && h.size < 3 && n <= 4 && (!g.isHookLimited || g.hooksLeft > (goal.n - g.rescueDone) + 3)) return true;
    if (!g.isHookLimited && h.size < 3 && n <= 3 && waited > THINK + 1.2) return true;
    return false;
  }

  // 限钩模式：提高选钩门槛，拒绝无价值单只新款，优先凑三钩
  if (g.isHookLimited) {
    if (goal.type === 'order' && !useful) return (h.get(it.typeId) ?? 0) >= 2;
    const heldCnt = h.get(it.typeId) ?? 0;
    const pondUnits = g.items
      .filter(x => x.state === 'pond' && x.typeId === it.typeId && x.morphId === null)
      .reduce((s, x) => s + (x.twinPair ? 2 : 1), 0);
    const wildCnt = (h.get('wild') ?? 0) + g.items.filter(x => x.state === 'pond' && x.typeId === 'wild').length;
    if (heldCnt >= 2) return true;
    if (heldCnt === 1) return pondUnits + wildCnt >= 2;
    const remGroups = goal.type === 'groups' ? Math.max(1, goal.n - g.groupsDone) : 3;
    if (pondUnits + wildCnt < 3) return false;
    return (useful && h.size < Math.min(2, remGroups) && n <= 2)
      || (useful && waited > THINK + 3.2 && h.size < 3 && n <= 3);
  }

  // 常规限时关：订单关仅收订单需求款（或清理已误抓成对的废牌）
  if (goal.type === 'order' && !useful) return (h.get(it.typeId) ?? 0) >= 2;
  return h.has(it.typeId) || (useful && h.size < 3 && n <= 3) || (waited > THINK + 3 && n <= 5 && useful);
}

/** 跑一局 */
function runOne(level: number, seed: number, bot: Bot, prop?: PropId): RunResult {
  let propUsed = false;
  const rng = seededRandom(seed * 7919 + 13);
  let merges = 0, comboMerges = 0, fever = false;
  const g = new ClawGame({
    random: seededRandom(seed),
    storage: new MemoryStorage(),
    emit: e => {
      if (e.type === 'merge') { merges++; if (e.mult >= 2) comboMerges++; }
      if (e.type === 'fever' && e.on) fever = true;
    },
  });
  g.forceMod = FORCE_MOD;
  g.forceRule = FORCE_RULE;
  g.startLevel(level);
  if (prop) g.props = { ...g.props, [prop]: 1 };
  /** 每个钩子各自的等待 / 出手计时（双钩时两只手各管一个） */
  const hand = g.claws.map(() => ({ waited: 0, pending: -1, casualWait: 0.15 + rng() * 1.25 }));
  /** 夜晚：每只物品最后一次看得见的时间（机器人的记忆） */
  const seen = new Map<PondItem, number>();
  const night = g.rules.some(r => r.id === 'night');
  let guard = 0;
  // 逐帧推进（模拟需要性能，这里用 while 循环）
  let revived: RunResult['revived'];
  while (guard++ < 60 * 300) {
    if (g.scene !== 'play') {
      if (!REVIVE || g.scene !== 'fail' || revived) break;
      const { near, gap } = g.failGap();
      const lastGroup = gap === 1 && ['groups', 'order'].includes(g.level.goal.type) && !g.hasNextStage;
      revived = { reason: g.failReason, near, lastGroup };
      if (!g.revive()) throw new Error('首次复活失败');
      hand.forEach(h => { h.waited = 0; h.pending = -1; });
    }
    if (prop && !propUsed && !g.crisis && g.clearT <= 0 && g.claws.every(c => c.state === 'SWING')
      && !g.items.some(it => it.state === 'deliver')) {
      const tray = g.tray.filter((it): it is PondItem => !!it).map(it => it.typeId);
      const useNow = prop === 'hammer' ? guard === 1 : prop === 'undo' ? tray.length === 6
        : tray.length >= 4 || new Set(tray).size < tray.length;
      if (useNow && g.propReady(prop)) propUsed = g.useProp(prop);
    }
    if (night) g.items.forEach(it => { if (it.state === 'pond' && g.isLit(it)) seen.set(it, g.pondT); });
    g.claws.forEach((c, i) => {
      const h = hand[i] ?? (hand[i] = { waited: 0, pending: -1, casualWait: .6 });
      if (c.state !== 'SWING' || g.crisisT > 0 || g.clearT > 0) { h.waited = 0; h.pending = -1; return; }
      h.waited += FRAME;
      // 双钩：另一个钩子正在干活或已蓄势出手、槽位剩余不多时，这个钩子先等等
      const busy = g.claws.filter(o => o !== c && o.state !== 'SWING').length
        + hand.filter((o, j) => j !== i && o.pending >= 0).length;
      const free = g.tray.filter(s => !s).length
        - g.items.filter(it => it.state === 'deliver' || (it.state === 'hooked' && (it.type.kind === 'doll' || it.type.kind === 'wild'))).length;
      if (busy > 0 && free <= 2) { h.pending = -1; return; }
      if (bot === 'casual') {
        if (h.waited >= h.casualWait) { g.tap(c.cx); h.waited = 0; h.casualWait = 0.15 + rng() * 1.25; }
      } else if (h.pending >= 0) {
        h.pending -= FRAME;
        if (h.pending < 0) { g.tap(c.cx); h.waited = 0; }
      } else if (h.waited >= THINK) {
        const hit = predict(g, c);
        if ((hit.it && worthHooking(g, hit.it, h.waited, seen))
          || (hit.leaf && worthFlippingLotus(g, hit.leaf, h.waited))) {
          h.pending = LAG_MIN + rng() * (LAG_MAX - LAG_MIN);
        }
      }
    });
    g.step(FRAME);
  }
  const win = g.scene === 'win';
  const leftRatio = win
    ? (g.isHookLimited ? g.hooksLeft / Math.max(1, g.hooksMax) : g.timeLeft / Math.max(1, g.level.time))
    : 0;
  return {
    revived, propUsed, timeout: g.scene === 'play',
    win, reason: g.failReason, stars: win ? g.winStars : 0,
    leftRatio, merges, comboMerges, fever,
    near: !win && g.failGap().near,
  };
}

/** 第 i 关的规则简写（如「传送2B」= 传送带 2 级 + Boss 变化），按 --rule 固定时显示固定的规则 */
const ruleTag = (i: number): string => {
  const rs = FORCE_RULE ?? rulesForLevel(i);
  const t = rs.map(r => `${RULES[r.id].name.slice(0, 2)}${r.lv}${r.boss ? 'B' : ''}`).join('+') || '-';
  return t.padEnd(9, ' ');
};
const pct = (n: number, d: number) => `${Math.round((n / Math.max(1, d)) * 100)}%`.padStart(4);
const avg = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '-');

BOTS.forEach(bot => {
  const modName = FORCE_MOD === undefined ? '词条随机' : FORCE_MOD === null ? '无词条' : `词条固定「${MODS[FORCE_MOD].name}」`;
  const ruleName = FORCE_RULE === undefined ? '' : FORCE_RULE.length === 0 ? ' · 无章节规则'
    : ` · 规则固定「${FORCE_RULE.map(r => `${RULES[r.id].name}${r.lv} 级`).join(' + ')}」${FORCE_RULE.some(r => r.boss) ? ' + Boss' : ''}`;
  const lagName = bot === 'careful' ? ` · 反应 ${Math.round(LAG_MIN * 1000)}~${Math.round(LAG_MAX * 1000)}ms` : '';
  const mode = COMPARE_PROPS ? '单道具对照' : REVIVE ? '首败复活一次' : '无道具无复活';
  console.log(`\n== ${bot === 'careful' ? '谨慎型' : '随手点'}机器人 · 每关 ${RUNS} 局 · ${mode} · ${modName}${ruleName}${lagName} ==`);
  const sample = (prop?: PropId) => {
    const all: RunResult[] = [];
    for (let i = LV_FROM - 1; i < LV_TO; i++) {
      for (let k = 1; k <= RUNS; k++) all.push(runOne(i, k + i * 1000, bot, prop));
    }
    return all;
  };
  if (COMPARE_PROPS) {
    for (const id of [undefined, ...PROP_IDS]) {
      const rs = sample(id);
      const wins = rs.filter(r => r.win).length;
      console.log(`${id ? PROPS[id].name : '无道具'} · 通关 ${wins}/${rs.length}（${(wins * 100 / rs.length).toFixed(1)}%）`
        + ` · 实际使用 ${rs.filter(r => r.propUsed).length} · 模拟超时 ${rs.filter(r => r.timeout).length}`);
    }
    return;
  }
  if (REVIVE) {
    const all = sample();
    const aided = all.filter(r => r.revived);
    console.log(`总局数 ${all.length}，首局直接过关 ${all.filter(r => r.win && !r.revived).length}，模拟超时 ${all.filter(r => r.timeout).length}`);
    const report = (name: string, rows: RunResult[]) => {
      const wins = rows.filter(r => r.win).length;
      if (rows.length) console.log(`${name} ${wins}/${rows.length} · ${(100 * wins / rows.length).toFixed(1)}%`);
    };
    report('复活后通关', aided);
    report('普通残局', aided.filter(r => !r.revived?.near));
    report('差一点', aided.filter(r => r.revived?.near));
    report('时间耗尽', aided.filter(r => r.revived?.reason === 'time'));
    report('超时只差一组', aided.filter(r => r.revived?.reason === 'time' && r.revived.lastGroup));
    report('槽位已满', aided.filter(r => r.revived?.reason === 'full'));
    report('钩数耗尽', aided.filter(r => r.revived?.reason === 'hooks'));
    return;
  }
  console.log(' 关 | 规则      | 类型 | 目标   | 限额 | 款 | 石/炸/钟/万 | 胜率 | 槽满 | 时/钩 | 均星 | 剩比 | 连击≥2 | 狂热局 | 差一点' + (bot === 'careful' ? ' | 目标区间' : ''));
  const rows = Array.from({ length: LV_TO - LV_FROM + 1 }, (_, k) => {
    const i = LV_FROM - 1 + k;
    return { lv: getLevelDef(i), i };
  });
  const stats: { i: number; lv: LevelDef; rate: number; inBand: boolean }[] = [];
  const offTarget = rows.filter(({ lv, i }) => {
    const rs = Array.from({ length: RUNS }, (_, k) => runOne(i, k + 1 + i * 1000, bot));
    const wins = rs.filter(r => r.win);
    const merges = rs.reduce((a, r) => a + r.merges, 0);
    const comboMerges = rs.reduce((a, r) => a + r.comboMerges, 0);
    const rate = wins.length / RUNS;
    const [lo, hi] = targetOf(i, lv);
    const inBand = rate >= lo - 0.03 && rate <= hi + 0.03;
    stats.push({ i, lv, rate, inBand });
    const types = DOLL_IDS.filter(id => (lv.dolls[id] ?? 0) > 0).length;
    const goalNames: Record<LevelDef['goal']['type'], string> = {
      groups: `${lv.goal.n}组`, score: `${lv.goal.n}分`, order: `订单${lv.goal.n}`,
      combo: `连击${lv.goal.n}`, rescue: `寻宝${lv.goal.n}`,
    };
    const goal = goalNames[lv.goal.type].padEnd(6);
    const limitStr = (lv.hookLimit ? `${lv.hookLimit}钩` : `${lv.time}s`).padStart(4);
    const kind = lv.kind === 'boss' ? 'Boss' : lv.kind === 'breather' ? '喘息' : lv.kind === 'hard' ? '困难' : '普通';
    const timeOrHooks = rs.filter(r => r.reason === 'time' || r.reason === 'hooks').length;
    console.log(
      `${String(i + 1).padStart(3)} | ${ruleTag(i)} | ${kind} | ${goal} | ${limitStr} | ${types}  | ${lv.rocks}/${lv.puffers}/${lv.stars}/${lv.wilds}     | `
      + `${pct(wins.length, RUNS)} | ${pct(rs.filter(r => r.reason === 'full').length, RUNS)} | ${pct(timeOrHooks, RUNS)} | `
      + `${avg(wins.map(r => r.stars))}  | ${pct(wins.reduce((a, r) => a + r.leftRatio, 0), wins.length)} | ${pct(comboMerges, merges)}   | ${pct(rs.filter(r => r.fever).length, RUNS)}   | ${pct(rs.filter(r => r.near).length, RUNS - wins.length)}`
      + (bot === 'careful' ? `   | ${Math.round(lo * 100)}~${Math.round(hi * 100)}% ${inBand ? '✓' : '✗'}` : ''),
    );
    return !inBand;
  });
  if (bot === 'careful') {
    const cliffs = stats.filter(s => s.rate < 0.35);
    const minRate = Math.min(...stats.map(s => s.rate));
    const maxRate = Math.max(...stats.map(s => s.rate));
    console.log(`\n汇总：${stats.length} 关 · 最低胜率 ${Math.round(minRate * 100)}% · 最高胜率 ${Math.round(maxRate * 100)}% · 断崖(<35%) ${cliffs.length} 关`);
    console.log(offTarget.length
      ? `偏离目标区间（±3%）的关卡（${offTarget.length}）：${offTarget.map(({ i }) => i + 1).join('、')}`
      : '全部关卡落在目标区间内');
  }
});
