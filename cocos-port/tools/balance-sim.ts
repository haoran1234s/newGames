/**
 * 关卡平衡模拟：用两种机器人自动游玩全部关卡，输出胜率 / 失败原因 / 星级 / 连击与狂热占比。
 * 改关卡数值或核心规则前后各跑一次，对比胜率曲线是否落在目标区间。
 *
 * 用法（Node 24 直接运行 TypeScript）：
 *   node tools/balance-sim.ts                      两种机器人，各 200 局
 *   node tools/balance-sim.ts --runs 100           每关局数
 *   node tools/balance-sim.ts --bot careful        只跑谨慎型（careful / casual / both）
 *   node tools/balance-sim.ts --levels 9-15        只跑第 9~15 关
 *   node tools/balance-sim.ts --set comboWindow=6  临时覆盖 CONFIG 里的数值调参（可写多个，逗号分隔）
 *   node tools/balance-sim.ts --mod fog            每局固定用某条词条（tide / current / school / golden / fog / none），不写则按规则随机
 *   node tools/balance-sim.ts --rset belt.speed=20/28/36  临时覆盖规则调参（分级参数用 / 分隔三级）
 *   node tools/balance-sim.ts --rule belt --lv 2   每局固定用某条章节规则及强度（belt / ice / night / twin / none），加 --boss 开 Boss 变化；不写则按关卡配置
 *   node tools/balance-sim.ts --rule belt:3+night:2  多条规则叠加（冒号后是强度）
 *
 * 机器人都不使用道具、不复活，得到的是「裸难度」。它们不等于真人：数值只当相对标尺用。
 *   node tools/balance-sim.ts --lag 0-0.1          谨慎型的反应延迟区间（秒），默认 0.18-0.32（真人手机端典型值）
 *
 *  - careful 谨慎型：预判此刻放钩会钩到什么，只钩槽里已有的款（槽还宽松时也收新款，订单关只收订单上还缺的款）；
 *            迷雾里的团子看不清，只在槽很空时才肯赌一把；
 *            每钩之间至少想 0.9 秒（节奏约 2.3 秒一钩，接近真人）；
 *            决定出手后要过一段反应延迟才真正按下，这段时间钩子还在摆（默认 180~320ms）
 *  - casual  随手点：钩子回到原位后随机等 0.15~1.4 秒就放钩
 */
import { ClawGame, MemoryStorage, seededRandom, LEVELS, LEVEL_RULES, DOLL_IDS, CONFIG, MODS, RULES, RULE_IDS, RULE_CFG } from '../assets/scripts/core/game-core.ts';
import type { PondItem, LevelDef, ModId, ClawState, LevelRule, RuleId } from '../assets/scripts/core/game-core.ts';

type Bot = 'careful' | 'casual';

/** 单局结果 */
interface RunResult {
  win: boolean;
  reason: string;
  stars: number;
  leftRatio: number;
  merges: number;
  comboMerges: number;
  fever: boolean;
  /** 失败局是否「差一点」（离目标 ≤2 组，分数关 ≥80%，连击关差 1 连） */
  near: boolean;
}

/** 谨慎型机器人目标胜率区间（与 tasks/plan.md 的 B2 一致） */
const targetOf = (i: number, lv: LevelDef): [number, number] => {
  if (i < 3) return [0.9, 1];
  if (i < 8) return [0.75, 0.85];
  if (lv.kind === 'boss') return [0.45, 0.55];
  if (lv.kind === 'breather') return [0.8, 1];
  return [0.6, 0.7];
};

const FRAME = 1 / 60;
/** 谨慎型机器人每钩之间的最短思考时间（秒） */
const THINK = 0.9;
const argOf = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? fallback : fallback;
};
const RUNS = Number(argOf('runs', '200'));
const BOTS: Bot[] = argOf('bot', 'both') === 'both' ? ['careful', 'casual'] : [argOf('bot', 'careful') as Bot];
const [LV_FROM, LV_TO] = argOf('levels', `1-${LEVELS.length}`).split('-').map(Number);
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
/** 预测此刻放钩会命中的物品（忽略下落期间物品的位移，相当于人的预判误差） */
function predict(g: ClawGame, c: ClawState): PondItem | null {
  const { x } = c;
  return g.items.reduce<{ it: PondItem | null; y: number }>((best, it) => {
    if (it.state !== 'pond') return best;
    const reach = it.r + 7;
    const dx = Math.abs(it.x - x);
    if (dx >= reach) return best;
    const hitY = it.y - Math.sqrt(reach * reach - dx * dx);
    return hitY < best.y ? { it, y: hitY } : best;
  }, { it: null, y: Infinity }).it;
}

/** 槽内 + 正飞向槽位的各款数量 */
function held(g: ClawGame): Map<string, number> {
  const ids = [
    ...g.tray.filter((it): it is PondItem => !!it).map(it => it.typeId),
    ...g.items.filter(it => it.state === 'deliver').map(it => it.typeId),
  ];
  return ids.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<string, number>());
}

/** 谨慎型：这一钩值不值得放 */
function worthHooking(g: ClawGame, it: PondItem, waited: number, seen: Map<PondItem, number>): boolean {
  const { kind } = it.type;
  const h = held(g);
  const n = [...h.values()].reduce((a, b) => a + b, 0);
  // 夜里看不见、最近 2 秒也没见过：和迷雾一样，槽很空才赌一把
  const dark = !g.isLit(it) && g.pondT - (seen.get(it) ?? -9) > 2;
  if (dark) return n <= 2 || (waited > THINK + 3 && n <= 4);
  if (kind === 'firefly') return g.lightT <= 0 && n >= 2;
  if (kind === 'star' || kind === 'wild') return true;
  if (kind !== 'doll' || it.frozen) return false;
  // 迷雾里看不清是哪一款：槽很空才赌一把，或者等太久了
  if (g.inFog(it)) return n <= 2 || (waited > THINK + 3 && n <= 4);
  // 订单关：新款只收订单上还缺的
  const { goal } = g.level;
  const useful = goal.type !== 'order'
    || (goal.order ?? []).some(l => l.id === it.typeId && (g.kindDone[l.id] ?? 0) < l.n);
  return h.has(it.typeId) || (useful && h.size < 3 && n <= 3) || (waited > THINK + 3 && n <= 5);
}

/** 跑一局 */
function runOne(level: number, seed: number, bot: Bot): RunResult {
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
  /** 每个钩子各自的等待 / 出手计时（双钩时两只手各管一个） */
  const hand = g.claws.map(() => ({ waited: 0, pending: -1, casualWait: 0.15 + rng() * 1.25 }));
  /** 夜晚：每只物品最后一次看得见的时间（机器人的记忆） */
  const seen = new Map<PondItem, number>();
  const night = g.rules.some(r => r.id === 'night');
  let guard = 0;
  // 逐帧推进（模拟需要性能，这里用 while 循环）
  while (g.scene === 'play' && guard++ < 60 * 300) {
    if (night) g.items.forEach(it => { if (it.state === 'pond' && g.isLit(it)) seen.set(it, g.pondT); });
    g.claws.forEach((c, i) => {
      const h = hand[i];
      if (c.state !== 'SWING' || g.crisisT > 0 || g.clearT > 0) { h.waited = 0; h.pending = -1; return; }
      h.waited += FRAME;
      // 双钩：另一个钩子正在干活、槽里只剩 1 个空位时，这个钩子先等等
      const busy = g.claws.filter(o => o !== c && o.state !== 'SWING').length;
      const free = g.tray.filter(s => !s).length - g.items.filter(it => it.state === 'deliver').length;
      if (busy > 0 && free <= 2) { h.pending = -1; return; }
      if (bot === 'casual') {
        if (h.waited >= h.casualWait) { g.tap(c.cx); h.waited = 0; h.casualWait = 0.15 + rng() * 1.25; }
      } else if (h.pending >= 0) {
        h.pending -= FRAME;
        if (h.pending < 0) { g.tap(c.cx); h.waited = 0; }
      } else if (h.waited >= THINK) {
        const it = predict(g, c);
        if (it && worthHooking(g, it, h.waited, seen)) h.pending = LAG_MIN + rng() * (LAG_MAX - LAG_MIN);
      }
    });
    g.step(FRAME);
  }
  const win = g.scene === 'win';
  return {
    win, reason: g.failReason, stars: win ? g.winStars : 0,
    leftRatio: win ? g.timeLeft / g.level.time : 0, merges, comboMerges, fever,
    near: !win && g.failGap().near,
  };
}

/** 第 i 关的规则简写（如「传送2B」= 传送带 2 级 + Boss 变化），按 --rule 固定时显示固定的规则 */
const ruleTag = (i: number): string => {
  const rs = FORCE_RULE ?? LEVEL_RULES[i] ?? [];
  const t = rs.map(r => `${RULES[r.id].name.slice(0, 2)}${r.lv}${r.boss ? 'B' : ''}`).join('+') || '-';
  return t.padEnd(8, ' ');
};
const pct = (n: number, d: number) => `${Math.round((n / Math.max(1, d)) * 100)}%`.padStart(4);
const avg = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '-');

BOTS.forEach(bot => {
  const modName = FORCE_MOD === undefined ? '词条随机' : FORCE_MOD === null ? '无词条' : `词条固定「${MODS[FORCE_MOD].name}」`;
  const ruleName = FORCE_RULE === undefined ? '' : FORCE_RULE.length === 0 ? ' · 无章节规则'
    : ` · 规则固定「${FORCE_RULE.map(r => `${RULES[r.id].name}${r.lv} 级`).join(' + ')}」${FORCE_RULE.some(r => r.boss) ? ' + Boss' : ''}`;
  const lagName = bot === 'careful' ? ` · 反应 ${Math.round(LAG_MIN * 1000)}~${Math.round(LAG_MAX * 1000)}ms` : '';
  console.log(`\n== ${bot === 'careful' ? '谨慎型' : '随手点'}机器人 · 每关 ${RUNS} 局 · 无道具无复活 · ${modName}${ruleName}${lagName} ==`);
  console.log('关 | 规则     | 类型 | 目标   | 限时 | 款 | 石/炸/钟/万 | 胜率 | 槽满 | 超时 | 均星 | 剩时 | 连击≥2 | 狂热局 | 差一点' + (bot === 'careful' ? ' | 目标区间' : ''));
  const rows = LEVELS.map((lv, i) => ({ lv, i })).filter(({ i }) => i + 1 >= LV_FROM && i + 1 <= LV_TO);
  const offTarget = rows.filter(({ lv, i }) => {
    const rs = Array.from({ length: RUNS }, (_, k) => runOne(i, k + 1 + i * 1000, bot));
    const wins = rs.filter(r => r.win);
    const merges = rs.reduce((a, r) => a + r.merges, 0);
    const comboMerges = rs.reduce((a, r) => a + r.comboMerges, 0);
    const rate = wins.length / RUNS;
    const [lo, hi] = targetOf(i, lv);
    const inBand = rate >= lo - 0.03 && rate <= hi + 0.03;
    const types = DOLL_IDS.filter(id => (lv.dolls[id] ?? 0) > 0).length;
    const goalNames = { groups: `${lv.goal.n}组`, score: `${lv.goal.n}分`, order: `订单${lv.goal.n}`, combo: `连击${lv.goal.n}` };
    const goal = goalNames[lv.goal.type].padEnd(6);
    const kind = lv.kind === 'boss' ? 'Boss' : lv.kind === 'breather' ? '喘息' : '普通';
    console.log(
      `${String(i + 1).padStart(2)} | ${ruleTag(i)} | ${kind} | ${goal} | ${lv.time}s | ${types}  | ${lv.rocks}/${lv.puffers}/${lv.stars}/${lv.wilds}     | `
      + `${pct(wins.length, RUNS)} | ${pct(rs.filter(r => r.reason === 'full').length, RUNS)} | ${pct(rs.filter(r => r.reason === 'time').length, RUNS)} | `
      + `${avg(wins.map(r => r.stars))}  | ${pct(wins.reduce((a, r) => a + r.leftRatio, 0), wins.length)} | ${pct(comboMerges, merges)}   | ${pct(rs.filter(r => r.fever).length, RUNS)}   | ${pct(rs.filter(r => r.near).length, RUNS - wins.length)}`
      + (bot === 'careful' ? `   | ${Math.round(lo * 100)}~${Math.round(hi * 100)}% ${inBand ? '✓' : '✗'}` : ''),
    );
    return !inBand;
  });
  if (bot === 'careful') {
    console.log(offTarget.length
      ? `偏离目标区间（±3%）的关卡：${offTarget.map(({ i }) => i + 1).join('、')}`
      : '全部关卡落在目标区间内');
  }
});