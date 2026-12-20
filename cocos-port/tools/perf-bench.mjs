// Node 24. Serve build/web-mobile on localhost:8324. No Creator rebuild.
// node tools/perf-bench.mjs 1 10 15 99 — set PERF_BASE=4ab34d0 to reproduce after commit.
// Compare source variants with the same live Cocos engine, game assets and fixed 60 Hz steps.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { openPage, sleep } from '../../claw-machine-demo/test/cdp.js';

const base = process.env.PERF_BASE || 'HEAD';
function source(file, head) {
  const path = `assets/scripts/${file}.ts`;
  const raw = head ? execFileSync('git', ['show', '--end-of-options', `${base}:./${path}`], { encoding: 'utf8', cwd: new URL('../', import.meta.url) })
    : readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  // Bind imported dependencies to the debug build's SystemJS modules.
  return stripTypeScriptTypes(raw, { mode: 'transform' }).replace(/^import (\{.*\}) from '([^']+)';/gm,
    (_, names, spec) => `const ${names} = ${spec === '../core/game-core' ? 'core' : `await System.import('${spec === 'cc' ? 'cc' : 'chunks:///_virtual/' + spec.split('/').pop() + '.ts'}')`};`)
    .replace(/^export \{.*\};/gm, '').replace(/^export /gm, '');
}

async function bench(level) {
  const cc = await System.import('cc');
  const oldRandom = Math.random;
  const cases = [];
  try {
    for (const { core, Renderer, Ctx2D } of window.variants) {
      Math.random = core.seededRandom(88);
      const root = new cc.Node('bench');
      root.layer = cc.Layers.Enum.UI_2D;
      root.setParent(__view.node);
      const ctx = new Ctx2D(root, __view.art, 375, 667);
      const game = new core.ClawGame({ random: core.seededRandom(13) });
      const renderer = new Renderer(ctx, game);
      game.startLevel(level - 1);
      game.beginPlay();
      const random = core.seededRandom(91);
      function step() {
        game.update(1 / 60, 1 / 60);
        renderer.update(1 / 60, 1 / 60);
        renderer.render();
      }
      cases.push({ root, ctx, game, renderer, random, step, times: [] });
    }
    // Warm up both paths and alternate order to reduce JIT / GC and thermal bias.
    for (let batch = -4; batch < 12; batch++) {
      for (let i = 0; i < 2; i++) {
        const c = cases[(i + batch) & 1];
        Math.random = c.random;
        const start = performance.now();
        for (let f = 0; f < 60; f++) c.step();
        if (batch >= 0) c.times.push((performance.now() - start) / 60);
        if (c.renderer.renderErrors.size || c.game.scene !== 'play') throw Error([...c.renderer.renderErrors].join(';') || c.game.scene);
      }
      const snapshot = ({ game, ctx }) => JSON.stringify([game.items.map(it => [it.typeId, it.x, it.y]),
        ctx.spritePool.items.slice(0, ctx.spritePool.used).map(({ s, tr }) => [s.spriteFrame?.name, tr, s.color.a]),
        ctx.labelPool.items.slice(0, ctx.labelPool.used).map(({ l, tr }) => [l.string, tr])]);
      if (snapshot(cases[0]) !== snapshot(cases[1])) throw Error(`Scene mismatch on batch ${batch}`);
      // Compare the actual Cocos 3.8.8 Graphics submission data outside the timed region.
      const meshes = ({ ctx }) => ctx.order.flatMap(n => n.getComponent(cc.Graphics)?.impl?._renderDataList ?? []);
      const [before, after] = cases.map(meshes);
      if (!before.length || before.length !== after.length) throw Error(`Graphics count mismatch on batch ${batch}`);
      for (let i = 0; i < before.length; i++) {
        const a = before[i], b = after[i];
        if (a.vertexStart !== b.vertexStart || a.indexStart !== b.indexStart ||
            !a.vData.subarray(0, a.vertexStart * 8).every((v, j) => v === b.vData[j]) ||
            !a.iData.subarray(0, a.indexStart).every((v, j) => v === b.iData[j])) {
          throw Error(`Mesh ${i} mismatch on batch ${batch}`);
        }
      }
    }
    const results = cases.map(({ game, times, ctx, step, random }, i) => {
      // Count new mesh identities in a separate sample, not during the benchmark.
      Math.random = random;
      const seen = new WeakSet();
      let fresh = 0;
      for (let f = 0; f <= 60; f++) {
        if (f) step();
        for (const n of ctx.order) for (const mesh of n.getComponent(cc.Graphics)?.impl?._renderDataList ?? []) {
          if (f && !seen.has(mesh)) fresh++;
          seen.add(mesh);
        }
      }
      times.sort((a, b) => a - b);
      return { level, items: game.items.length, roamers: game.items.filter(it => it.isRoamer()).length, variant: i ? 'worktree' : 'baseline',
        medianMs: +((times[5] + times[6]) / 2).toFixed(4), meanMs: +(times.reduce((a,b) => a+b) / times.length).toFixed(4),
        gfx: ctx.gfxPool.used + ctx.persistentGfx.size, sprites: ctx.spritePool.used, newMeshesPerFrame: +(fresh / 60).toFixed(2) };
    });
    // Let the real render loop submit a few frames too: a reused mesh must still be uploaded.
    Math.random = oldRandom;
    const work = cases[1];
    for (let f = 0; f < 3; f++) {
      work.step();
      await new Promise(resolve => cc.director.once(cc.Director.EVENT_AFTER_DRAW, resolve));
      let uploaded = 0;
      for (const n of work.ctx.order) {
        const g = n.getComponent(cc.Graphics);
        if (!g || !g.impl._renderDataList.length) continue;
        const mesh = g.impl._renderDataList[0];
        if (!mesh.indexStart) continue;
        const ia = g.model.subModels[0]?.inputAssembler;
        if (mesh.lastFilledVertex !== mesh.vertexStart || ia?.indexCount !== mesh.indexStart) {
          throw Error(`Upload mismatch: ${n.name} frame ${f}`);
        }
        uploaded++;
      }
      if (!uploaded) throw Error('No Graphics submissions');
    }
    return results;
  } finally {
    Math.random = oldRandom;
    for (const c of cases) { c.ctx.releaseTextBatch(); c.root.destroy(); }
  }
}

const page = await openPage('http://127.0.0.1:8324/', { dpr: 1, port: 9345 });
try {
  console.log(`Baseline: ${base} | 4 warm-up + 12 measured batches of 60 steps; ms per step`);
  for (let i = 0; i < 100 && !await page.evaluate(`globalThis.__game?.scene==='menu' && !__view.loading`); i++) await sleep(150);
  await page.evaluate('__view.setTestFrozen(true); window.variants = []; void 0');
  for (const head of [true, false]) {
    await page.evaluate(`(async()=>{
      const core = (()=>{${source('core/game-core', head)}\nreturn { ClawGame, seededRandom };})();
      Object.assign(core, Object.fromEntries(Object.entries(await System.import('chunks:///_virtual/game-core.ts')).filter(([name]) => !(name in core))));
      const Ctx2D = await (async()=>{${source('view/ctx2d', head)}\nreturn Ctx2D;})();
      const Renderer = await (async()=>{${source('view/renderer', head)}\nreturn Renderer;})();
      window.variants.push({ core, Renderer, Ctx2D });
    })()`);
  }
  for (const level of process.argv.slice(2).map(Number)) {
    if (!Number.isInteger(level) || level < 1) throw Error('Invalid level');
    console.table(await page.evaluate(`(${bench})(${level})`));
  }
} finally { page.close(); }
