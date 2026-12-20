// Serve build/web-mobile on localhost:8324, then node tools/perf-profile.mjs 1 10 15 99
import { openPage, sleep } from '../../claw-machine-demo/test/cdp.js';

// Attribute samples to all enclosing functions (inclusive; percentages do not add up).
function report({ nodes, samples, timeDeltas }, frames) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const n of nodes) for (const child of n.children ?? []) byId.get(child).parent = n;
  const totals = new Map();
  let active = 0, step = 0;
  for (let i = 1; i < samples.length; i++) {
    const leaf = byId.get(samples[i]);
    const us = timeDeltas[i];
    if (['(idle)', '(program)'].includes(leaf.callFrame.functionName)) continue;
    active += us;
    const stack = new Set();
    for (let n = leaf; n; n = n.parent) stack.add(n.callFrame.functionName);
    if (!stack.has('stepFrame')) continue;
    step += us;
    for (const name of stack) totals.set(name, (totals.get(name) ?? 0) + us);
  }
  console.log({ samples: samples.length, activeMsPerFrame: active / frames / 1000, stepMsPerFrame: step / frames / 1000 });
  const rows = [...totals].filter(([k, v]) => k && (v >= step * .025 || /separateRoamers|updateItems|drawItemShadows|drawItemsBatched/.test(k)))
    .sort((a, b) => b[1] - a[1]).map(([name, us]) => ({ name, msPerFrame: +(us / frames / 1000).toFixed(3), pctStep: +(us / step * 100).toFixed(1) }));
  console.table(rows);
}

const page = await openPage('http://127.0.0.1:8324/', { dpr: 1, port: 9345 });
try {
  await page.evaluate(`localStorage.setItem('tt_unlock','1')`);
  for (let i = 0; i < 100 && !await page.evaluate(`globalThis.__game?.scene==='menu' && !__view.loading`); i++) await sleep(150);
  const { send, evaluate } = page;
  await send('Profiler.enable');
  await send('Profiler.setSamplingInterval', { interval: 200 });
  await evaluate(`(() => {
    const step = __view.stepFrame;
    __view.stepFrame = function(dt, render) {
      const t = performance.now();
      step.call(this, dt, render);
      if (window.times) times.push(performance.now() - t);
    };
  })()`);
  for (const level of process.argv.slice(2).map(Number)) {
    if (!(Number.isInteger(level) && level >= 1)) throw new Error('Invalid level');
    await evaluate(`__view.startLevel(${level - 1}); __game.beginPlay()`);
    await sleep(2500);
    console.log(await evaluate(`({level:__game.levelIdx+1,scene:__game.scene,items:__game.items.length, sprites:__view.renderer.ctx.spritePool.used, graphics:__view.renderer.ctx.gfxPool.used})`));
    await evaluate('window.times = []; void 0');
    await send('Profiler.start');
    await sleep(5000);
    const { result } = await send('Profiler.stop');
    const times = await evaluate('times.splice(0)');
    times.sort((a, b) => a - b);
    console.log({ frames: times.length, meanMs: times.reduce((a,b) => a+b,0) / times.length, p95Ms: times[Math.floor(times.length * .95)] });
    report(result.profile, times.length);
  }
} finally { page.close(); }
