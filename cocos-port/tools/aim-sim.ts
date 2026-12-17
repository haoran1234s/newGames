/**
 * 首章定向抓取对照。每局先选一个实际出场的款，看到爪子对准后延迟 11～19 帧点击一次。
 * 先测不依赖提示的抓取，再固定 200 毫秒反应时间，比较原高亮和新预告。只用于相对调参。
 * node tools/aim-sim.ts
 */
import { ClawGame, MemoryStorage, seededRandom, type PondItem } from '../assets/scripts/core/game-core.ts';

function firstVisible(game: ClawGame, x: number): PondItem | null {
  let top: PondItem | null = null;
  let firstY = Infinity;
  for (const it of game.items) {
    const dx = it.x - x;
    const reach = it.r + 7;
    if (Math.abs(dx) >= reach) continue;
    const y = it.y - Math.sqrt(reach * reach - dx * dx);
    if (y < firstY) { firstY = y; top = it; }
  }
  return top && !game.inFog(top) ? top : null;
}

const trials = 1000;
function setup(i: number) {
  const game = new ClawGame({ storage: new MemoryStorage(), random: seededRandom(i * 113) });
  game.startLevel((i - 1) % 10);
  game.beginPlay();
  const kinds = Object.keys(game.level.dolls);
  const target = kinds[Math.floor(seededRandom(i * 7919)() * kinds.length)];
  for (let frame = 0; frame < 30; frame++) game.step(1 / 60);
  return { game, target };
}

function drop(game: ClawGame, delay: number) {
  for (let f = 0; f < delay; f++) game.step(1 / 60);
  if (!game.tap()) throw new Error('未能放钩');
  for (let f = 0; f < 75 && game.claw.state === 'DROP'; f++) game.step(1 / 60);
  return game.claw.grabbed?.typeId;
}

let hit = 0, wrong = 0, timeout = 0, deep = 0, crowded = 0, objects = 0;
for (let i = 1; i <= trials; i++) {
  const { game, target } = setup(i);
  // 在同一个时刻采样，避免等待时间长的场次权重过大。
  for (const a of game.items) {
    objects++;
    if (game.items.some(b => a !== b && Math.hypot(a.x - b.x, a.y - b.y) < 0.75 * (a.r + b.r))) crowded++;
  }
  for (let x = 48; x <= 327; x += 5) {
    const it = firstVisible(game, x);
    if (it?.isRoamer() && it.y >= 390) { deep++; break; }
  }
  let ready = false;
  for (let frame = 0; frame < 330; frame++) {
    const it = firstVisible(game, game.claw.x);
    if (it?.typeId === target && Math.abs(it.x - game.claw.x) < it.r) { ready = true; break; }
    game.step(1 / 60);
  }
  if (!ready) { timeout++; continue; }
  const caught = drop(game, 11 + i % 9);
  if (caught === target) hit++;
  else if (caught) wrong++;
}
const pct = (n: number, total: number) => (n * 100 / total).toFixed(1) + '%';
console.log(`首章 ${trials} 局，出钩 ${trials - timeout} 次，6 秒内无机会 ${timeout} 局`);
console.log(`命中指定款 ${pct(hit, trials - timeout)}，抓到其他物品 ${pct(wrong, trials - timeout)}`);
console.log(`开局半秒存在深水路线 ${pct(deep, trials)}，明显重叠的物品 ${pct(crowded, objects)}`);

// 同一批开局和目标。各组只对看到提示的场次出钩，另列全样本成功率以免漏掉无提示场次。
for (const mode of ['原高亮', '提前提示']) {
  let shots = 0, hits = 0;
  for (let i = 1; i <= trials; i++) {
    const { game, target } = setup(i);
    for (let frame = 0; frame < 330; frame++) {
      let ready: boolean;
      if (mode === '原高亮') {
        const it = firstVisible(game, game.claw.x);
        ready = it?.typeId === target && Math.abs(it.x - game.claw.x) <= it.r / 2;
      } else {
        const cue = game.aimCue(game.claw);
        ready = cue?.item.typeId === target && (cue.early || cue.strength === 1);
      }
      if (ready) {
        shots++;
        if (drop(game, 12) === target) hits++;
        break;
      }
      game.step(1 / 60);
    }
  }
  console.log(`${mode}后 200 毫秒，命中 ${hits}/${shots} 钩（${pct(hits, shots)}），全样本成功率 ${pct(hits, trials)}`);
}
