/**
 * Cocos 版截图（与 claw-machine-demo/test/shots.js 的 7 个场景一一对应，便于逐张对比）
 * 用法：先构建（node tools/build.js），再起静态服务：
 *       python -m http.server 8323 --directory build/web-mobile
 *       node tools/shots.js
 *       node tools/shots.js --baseline tools/shots-baseline --max-diff 0.02
 * 输出：tools/shots/*.png（优先使用 window.advanceTime 确定性步进，并校验非白屏与页面无报错）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { openPage, sleep } = require('../../claw-machine-demo/test/cdp');

const URL = process.env.SHOT_URL ?? 'http://127.0.0.1:8323/';
const OUT = path.join(__dirname, 'shots');
const ARGS = process.argv.slice(2);
const readArg = (flag) => {
  const idx = ARGS.indexOf(flag);
  if (idx >= 0 && ARGS[idx + 1]) return ARGS[idx + 1];
  const eq = ARGS.find(a => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : null;
};
const BASELINE_DIR = readArg('--baseline') ? path.resolve(readArg('--baseline')) : null;
const MAX_DIFF = Number(readArg('--max-diff') ?? '0.02');
const FORCE_SLEEP = ARGS.includes('--no-advance');

/** 在页面里往槽位放团子（PondItem 构造函数从现有物品上取） */
const PUT = `const PI = __game.items[0].constructor;
  const put = (i, id) => { const it = new PI(id, 0, 0, 20); it.state = 'tray'; __game.tray[i] = it; __game.items.push(it); };`;

const SCENES = [
  // forceMod = null：前 12 个场景不要随机词条，保证截图可复现
  { name: '1-menu', wait: 700, setup: `localStorage.clear(); __game.forceMod = null; __game.goMenu();` },
  { name: '2-levels', wait: 600, setup: `
      localStorage.setItem('tt_unlock', '5');
      localStorage.setItem('tt_coins', '260');
      localStorage.setItem('tt_stars', JSON.stringify({ 0: 3, 1: 2, 2: 3, 3: 1 }));
      __game.goLevels();` },
  { name: '3-play-tutorial', wait: 900, setup: `__view.startLevel(0);` },
  { name: '4-play-mid', wait: 1600, setup: `
      __view.startLevel(5); __game.beginPlay(); ${PUT}
      put(0, 'cat'); put(1, 'cat'); put(2, 'shiba');
      __game.combo = 2; __game.comboT = 5; __game.score = 860;
      Object.assign(__game.claw, { state: 'DROP', x: 150, y: 200 });` },
  { name: '5-play-danger', wait: 1200, setup: `
      __view.startLevel(7); __game.beginPlay(); ${PUT}
      ['rabbit', 'rabbit', 'bear', 'unicorn', 'wild', 'strawberry'].forEach((id, i) => put(i, id));
      __game.timeLeft = 8.4;` },
  { name: '6-win', wait: 1800, setup: `
      __view.startLevel(2); Object.assign(__game, { groupsDone: 6, maxCombo: 3, score: 1450, timeLeft: 50 });
      __game.endWin();` },
  { name: '7-fail', wait: 900, setup: `
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 }));
      __view.startLevel(3); ${PUT}
      ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'shiba', 'strawberry'].forEach((id, i) => put(i, id));
      __game.endFail('full');` },
  { name: '8-shop', wait: 700, setup: `
      localStorage.setItem('tt_coins', '240');
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 }));
      __view.startLevel(0); __game.timeLeft = 40;
      __game['endWin'](); __game.goShop();` },
  { name: '9-props', wait: 900, setup: `
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 }));
      __view.startLevel(4); __game.beginPlay(); ${PUT}
      ['cat', 'rabbit', 'bear', 'shiba', 'strawberry'].forEach((id, i) => put(i, id));
      __game.useProp('power');` },
  { name: '10-fever', wait: 1000, setup: `
      __view.startLevel(8); __game.beginPlay(); ${PUT}
      put(0, 'cat'); put(1, 'cat'); put(2, 'shiba');
      Object.assign(__game, { combo: 3, comboT: 7, feverT: 6, score: 1200, groupsDone: 3 });` },
  { name: '11-crisis', wait: 900, setup: `
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 }));
      __view.startLevel(3); __game.beginPlay(); ${PUT}
      ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'bear', 'strawberry'].forEach((id, i) => put(i, id));
      __game.crisisT = 3;` },
  { name: '12-clear', wait: 800, setup: `
      __view.startLevel(2); __game.beginPlay();
      Object.assign(__game, { groupsDone: 4, score: 700, timeLeft: 31, clearT: 1.6 });` },
  { name: '13-order', wait: 900, setup: `
      __view.startLevel(12); __game.beginPlay(); ${PUT}
      const first = __game.level.goal.order[0];
      __game.kindDone[first.id] = first.n; __game.score = 300;
      put(0, __game.level.goal.order[1].id); put(1, 'wild');` },
  { name: '14-combo', wait: 900, setup: `
      __view.startLevel(13); __game.beginPlay(); ${PUT}
      put(0, 'cat'); put(1, 'cat');
      Object.assign(__game, { combo: 2, comboT: 5, score: 500, groupsDone: 2 });` },
  { name: '15-mod-fog', wait: 1000, setup: `__game.forceMod = 'fog'; __view.startLevel(8);` },
  { name: '16-mod-current', wait: 900, setup: `
      __game.forceMod = 'current'; __view.startLevel(9); __game.beginPlay(); __game.modT = 1.6;` },
  { name: '17-mod-golden', wait: 900, setup: `
      __game.forceMod = 'golden'; __view.startLevel(12); __game.beginPlay();` },
  { name: '18-mod-tide', wait: 2600, setup: `
      __game.forceMod = 'tide'; __view.startLevel(8); __game.beginPlay(); __game.modT = 7.2;` },
  { name: '19-mod-school', wait: 5000, setup: `
      __game.forceMod = 'school'; __view.startLevel(8); __game.beginPlay(); __game.forceMod = undefined;` },
  { name: '20-prop-popup', wait: 500, setup: `
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 }));
      __view.startLevel(4); __game.beginPlay(); ${PUT}
      put(0, 'cat'); put(1, 'cat');
      __view.renderer.openPropPopup('wand', __game.props.wand);` },
  { name: '21-pause', wait: 700, setup: `
      __view.startLevel(5); __game.beginPlay(); ${PUT}
      put(0, 'cat'); put(1, 'cat'); __game.score = 300; __game.timeLeft = 38;
      __game.pause();` },
  // 从对局回选关页会翻到刚玩的那一章：先开第 12 关，再回去，截到第 3 章
  { name: '22-levels-ch3', wait: 700, setup: `
      localStorage.setItem('tt_unlock', '13');
      localStorage.setItem('tt_coins', '260');
      localStorage.setItem('tt_stars', JSON.stringify({ 0: 3, 1: 2, 2: 3, 3: 1, 4: 3, 5: 2, 6: 3, 7: 2, 8: 1, 9: 3, 10: 3, 11: 2 }));
      localStorage.removeItem('tt_sign');
      __view.startLevel(11); __game.goLevels();` },
  { name: '23-hub-shop', wait: 600, setup: `__game.openShop();` },
  { name: '24-codex', wait: 900, setup: `__game.goCodex();` },
  { name: '25-sign', wait: 800, setup: `
      localStorage.setItem('tt_sign', JSON.stringify({ n: 2, day: '2000-01-01' }));
      __game.goLevels(); __game.goSign();` },
  // 竞品对标第一期（连胜记录在开局 / 回选关后再写，否则会被「放弃上一局」清零）
  { name: '26-stash', wait: 900, setup: `
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 }));
      __view.startLevel(4); __game.beginPlay(); ${PUT}
      ['cat', 'rabbit', 'bear', 'shiba', 'cat'].forEach((id, i) => put(i, id));
      __game.useProp('undo');` },
  { name: '27-fail-gap', wait: 900, setup: `
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 1, wand: 0, hammer: 1 }));
      __view.startLevel(5); ${PUT}
      localStorage.setItem('tt_winstreak', '2');
      __game.score = Math.floor(__game.level.goal.n * 0.85);
      ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'shiba', 'strawberry'].forEach((id, i) => put(i, id));
      __game.endFail('full');` },
  { name: '28-prep', wait: 800, setup: `
      localStorage.setItem('tt_coins', '260');
      localStorage.setItem('tt_unlock', '13');
      __game.goLevels(); localStorage.setItem('tt_winstreak', '3');
      __game.openPrep(6); __game.togglePrepBoost('time');` },
  // 第二期：蜂蜜 / 磁铁团子、弹弹泡、订单干扰（第 22 关）
  { name: '29-phase2', wait: 900, setup: `
      __game.forceMod = null; __view.startLevel(21); __game.beginPlay();
      const PI = __game.items[0].constructor;
      const add = (id, x, y, k) => { const it = new PI(id, x, y, 19); it.driftAmp = 0; if (k) it[k] = true; __game.items.push(it); return it; };
      add('cat', 120, 300, 'honey'); add('bear', 250, 310, 'magnet'); add('bubble', 190, 400);` },
  { name: '30-honey-hook', wait: 400, setup: `
      __view.startLevel(10); __game.beginPlay();
      const PI = __game.items[0].constructor;
      __game.items = __game.items.filter(it => it.type.kind !== 'doll' || it.y > 400);
      const h = new PI('cat', 187, 300, 19); h.honey = true; h.driftAmp = 0; __game.items.push(h);
      const m = new PI('rabbit', 212, 312, 19); m.driftAmp = 0; __game.items.push(m);
      Object.assign(__game.claw, { x: 187, y: 142, state: 'DROP' });` },
  { name: '31-codex2', wait: 900, setup: `__game.goCodex();` },
  // 第三期：贴纸册 / 存钱罐 / 每日挑战 / 分享求助
  { name: '32-levels-hub', wait: 700, setup: `
      localStorage.setItem('tt_unlock', '12'); localStorage.setItem('tt_piggy', '320');
      localStorage.setItem('tt_stars', JSON.stringify({ 0: 3, 1: 3, 2: 3, 3: 3, 4: 3, 5: 2 }));
      __game.goLevels();` },
  { name: '33-stickers', wait: 900, setup: `
      localStorage.setItem('tt_stars', JSON.stringify({ 0: 3, 1: 3, 2: 2, 3: 1, 4: 1 }));
      localStorage.setItem('tt_coins', '260'); __game.goStickers();` },
  { name: '34-piggy', wait: 800, setup: `localStorage.setItem('tt_piggy', '320'); __game.goLevels(); __game.goPiggy();` },
  { name: '35-daily', wait: 900, setup: `__view.startDaily();` },
  { name: '36-fail-share', wait: 900, setup: `
      __view.startLevel(9); ${PUT}
      ['cat', 'rabbit', 'bear', 'cat', 'rabbit', 'shiba', 'strawberry'].forEach((id, i) => put(i, id));
      __game.endFail('full');` },
  // 章节规则：规则卡（第一次见到）、传送带 / 冰面 / 夜晚 / 双钩、Boss 变化、选关页规则胶囊
  { name: '37-rule-card', wait: 900, setup: `
      localStorage.removeItem('tt_rules_seen'); __game.forceRule = undefined; __view.startLevel(5);` },
  { name: '38-rule-belt', wait: 1400, setup: `
      __game.forceRule = undefined; __view.startLevel(7); __game.beginPlay();` },
  { name: '39-rule-belt-boss', wait: 900, setup: `
      __game.forceRule = undefined; __view.startLevel(9); __game.beginPlay(); __game.beltFlipT = 1.1;` },
  { name: '40-rule-ice', wait: 1100, setup: `
      __game.forceRule = undefined; __view.startLevel(14); __game.beginPlay();
      const rock = __game.items.find(it => it.type.kind === 'rock');
      if (rock) { rock.sx = 220; rock.sy = 30; }` },
  { name: '41-rule-night', wait: 1200, setup: `
      __game.forceRule = undefined; __view.startLevel(17); __game.beginPlay(); __game.lightT = 0;` },
  { name: '42-rule-night-lit', wait: 500, setup: `
      __game.forceRule = undefined; __view.startLevel(17); __game.beginPlay(); __game.lightT = 3;` },
  { name: '43-rule-twin', wait: 900, setup: `
      __game.forceRule = undefined; __view.startLevel(22); __game.beginPlay();
      Object.assign(__game.claws[0], { state: 'DROP', y: 230 });` },
  { name: '44-rule-final', wait: 1200, setup: `
      __game.forceRule = undefined; __view.startLevel(29); __game.beginPlay(); __game.lightT = 0;` },
  { name: '45-levels-rules', wait: 900, setup: `
      localStorage.setItem('tt_unlock', '17'); __game.forceRule = undefined; __game.goLevels();` },
  { name: '46-garden', wait: 1100, setup: `
      const cat = { id: 'cat', tier: 1 }, rabbit = { id: 'rabbit', tier: 1 };
      const slots = [cat, { id: 'cat', tier: 2 }, cat, cat, rabbit, rabbit, rabbit, ...Array(9).fill(null)];
      localStorage.setItem('tt_coins', '1860');
      localStorage.setItem('tt_garden', JSON.stringify({
        slots, basket: [cat], pending: 40, last: 0, best: { cat: 2 }, fresh: 0, visited: true,
      }));
      __game.goGarden();` },
  { name: '47-garden-zone', wait: 700, islandOnly: true, setup: `
      __view.renderer.garden.openZone('strawberry');` },
  { name: '48-garden-apartment', wait: 700, islandOnly: true, setup: `
      __game.gardenUnlockZone('apartment');
      __game.gardenBuildFloor();
      __view.renderer.garden.openZone('apartment');` },
];

(async () => {
  const { analyzeScreenshotPng, diffPngBuffers } = await import('./check-sprites.mjs');
  fs.mkdirSync(OUT, { recursive: true });
  const page = await openPage(URL);
  let failures = 0;
  let hasAdvance = false;
  try {
    // 等引擎启动、素材加载完成
    // 线上首次加载可能较慢（国内访问 GitHub Pages），最多等 60 秒
    for (let i = 0; i < 240; i++) {
      if (await page.evaluate('!!globalThis.__game')) break;
      await sleep(250);
    }
    hasAdvance = !FORCE_SLEEP && await page.evaluate('typeof globalThis.advanceTime === "function"');
    await page.evaluate(`(() => {
      globalThis.__shotErrors = [];
      window.addEventListener('error', e => globalThis.__shotErrors.push(String(e.message || e.error || 'error')));
      window.addEventListener('unhandledrejection', e => globalThis.__shotErrors.push(String(e.reason || 'rejection')));
      if (${JSON.stringify(hasAdvance)} && typeof globalThis.setTestFrozen === 'function') globalThis.setTestFrozen(true);
    })()`);
    console.log(`截图推进模式：${hasAdvance ? 'advanceTime 确定性步进' : '实时 sleep 回退'}`);

    for (const sc of SCENES) {
      if (sc.islandOnly && !(await page.evaluate('typeof __game.gardenZone === "function"'))) continue;
      try {
        await page.evaluate(`(() => { globalThis.__shotErrors.length = 0; ${sc.setup} })()`);
      } catch (e) {
        console.error(`✗ ${sc.name} setup 报错:`, e.message);
        failures++;
        continue;
      }
      if (hasAdvance) {
        await page.evaluate(`globalThis.advanceTime(${sc.wait})`);
        // 等 2 个渲染帧让 WebGL 交换链将最新画面提交到屏幕缓冲（期间 testFrozen 锁定逻辑时间不漂移）
        await page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      } else {
        await sleep(sc.wait);
      }
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      const pngBuf = Buffer.from(shot.result.data, 'base64');
      fs.writeFileSync(path.join(OUT, `${sc.name}.png`), pngBuf);

      const dc = await page.evaluate('globalThis.cc?.director?.root?.device?.numDrawCalls ?? -1');
      const errs = await page.evaluate('globalThis.__shotErrors.splice(0)');
      const scan = analyzeScreenshotPng(pngBuf);
      const tags = [`draw calls: ${dc}`];
      let sceneFailed = false;
      if (!scan.nonBlank) {
        tags.push(`空白/纯色告警(lumaRange=${scan.lumaRange}, colors=${scan.colorBuckets})`);
        sceneFailed = true;
      }
      if (errs.length) {
        tags.push(`页面报错(${errs.length}): ${errs[0]}`);
        sceneFailed = true;
      }
      if (BASELINE_DIR) {
        const baseFile = path.join(BASELINE_DIR, `${sc.name}.png`);
        if (fs.existsSync(baseFile)) {
          const diff = diffPngBuffers(pngBuf, fs.readFileSync(baseFile));
          const pct = (diff.diffRatio * 100).toFixed(2) + '%';
          tags.push(`diff: ${pct}`);
          if (diff.sizeMismatch || diff.diffRatio > MAX_DIFF) {
            tags.push(`超出阈值 ${(MAX_DIFF * 100).toFixed(2)}%`);
            sceneFailed = true;
          }
        } else {
          tags.push('无基线');
        }
      }
      if (sceneFailed) {
        failures++;
        console.error(`✗ ${sc.name}.png  ${tags.join(' | ')}`);
      } else {
        console.log(`✓ ${sc.name}.png  ${tags.join(' | ')}`);
      }
    }
  } finally {
    if (hasAdvance) {
      try { await page.evaluate('globalThis.setTestFrozen?.(false)'); } catch { /* 忽略关闭态 */ }
    }
    page.close();
  }
  if (failures > 0) {
    console.error(`\n❌ 截图回归失败 ${failures} 项`);
    process.exit(1);
  }
})().catch(e => { console.error(e); process.exit(1); });
