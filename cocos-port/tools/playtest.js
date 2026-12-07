'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');

const VIEWPORT = { width: 390, height: 844, dpr: 1 };
const DESIGN_W = 375, DESIGN_H = 667;
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8];

// This function is also evaluated in the browser, so it only depends on the live game and view.
function readPlay(g, view) {
  const state = {
    scene: g.scene, level: g.levelIdx + 1, timeLeft: g.timeLeft,
    groups: g.groupsDone, score: g.score, stars: g.winStars, failReason: g.failReason,
  };
  if (g.scene !== 'play') return state;
  state.paused = g.paused;
  if (g.intro) return { ...state, intro: view.renderer.introLayout().btn };
  const c = g.claw;
  if (state.paused || c.state !== 'SWING' || g.clearT > 0 || g.crisisT > 0 || g.timeLeft <= 0) return state;

  // Account for the game's own aim assist, then project swimming motion during the hook's descent.
  const aimX = g.aimAssist(c) ?? c.x;
  let hit, closest = Infinity;
  for (const it of g.items) {
    if (it.state !== 'pond') continue;
    const travel = Math.max(0, (it.y - c.y - 26) / 590);
    const dx = Math.abs(it.x + (it.mvx ?? 0) * travel - aimX);
    const reach = it.r + 7;
    if (dx >= reach) continue;
    const entryY = it.y + (it.mvy ?? 0) * travel - Math.sqrt(reach ** 2 - dx ** 2);
    if (entryY < closest) { hit = it; closest = entryY; }
  }
  if (!hit || hit.frozen) return state;

  const held = [...g.tray.filter(Boolean), ...g.items.filter(it => it.state === 'deliver')];
  const same = held.filter(it => it.typeId === hit.typeId).length;
  const kind = hit.type.kind;
  const visible = g.isLit(hit) && !g.inFog(hit);
  // Don't open a new set when the tray is crowded; prioritize finishing sets already started.
  if (visible && (kind === 'star' || (kind === 'wild' && held.length < 6)
      || (kind === 'doll' && (same >= 2
        || (same === 1 && held.length <= 5)
        || (same === 0 && (held.length < 3 || (held.length === 3 && c.swingAge > 1.3))))))) {
    state.drop = true;
  }
  return state;
}

async function until(read, accept, ms, description) {
  const deadline = performance.now() + ms;
  let last;
  do {
    last = await read();
    if (accept(last)) return last;
    await new Promise(resolve => setTimeout(resolve, 25));
  } while (performance.now() < deadline);
  throw new Error(`${description}超时；最后状态：${JSON.stringify(last)}`);
}

function summarize(attempts) {
  return LEVELS.map(level => {
    const rows = attempts.filter(row => row.level === level);
    const wins = rows.filter(row => row.outcome === 'win').length;
    const losses = rows.filter(row => row.outcome === 'fail').length;
    const played = wins + losses;
    return { level, wins, losses, errors: rows.length - played, played, passRate: played ? wins / played : null };
  });
}

/** 优先从 render_game_to_text() 语义按钮取点击中心，旧版本构建缺失时回退给定设计坐标 */
function resolveButtonPoint(snapshot, key, fallback) {
  const btn = snapshot && snapshot.buttons && snapshot.buttons[key];
  if (btn && Number.isFinite(btn.cx) && Number.isFinite(btn.cy)) {
    return { x: btn.cx, y: btn.cy };
  }
  return fallback;
}

async function run() {
  const { values } = parseArgs({ options: {
    url: { type: 'string', default: 'http://127.0.0.1:8323/' },
    attempts: { type: 'string', default: '3' },
    out: { type: 'string' },
    'min-pass-rate': { type: 'string' },
  } });
  const url = new URL(values.url);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('--url 只支持 HTTP(S)');
  const count = Number(values.attempts);
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('--attempts 必须是正整数');
  const minRate = values['min-pass-rate'] === undefined ? 0 : Number(values['min-pass-rate']);
  if (!Number.isFinite(minRate) || minRate < 0 || minRate > 1) throw new Error('--min-pass-rate 必须在 0 到 1 之间');
  const startedAt = new Date().toISOString();
  const out = path.resolve(values.out ?? path.join(__dirname, 'playtest-results', startedAt.replace(/:/g, '-')));
  await fs.mkdir(out, { recursive: true });
  // Avoid overwriting a previous run's evidence.
  const report = path.join(out, 'report.json');
  await fs.writeFile(report, '{}\n', { flag: 'wx' });
  console.log(`截图与报告：${out}`);

  if (process.platform === 'linux') process.env.EDGE_PATH ??= 'google-chrome';
  const { openPage } = require('../../claw-machine-demo/test/cdp');
  const page = await openPage(url.href, VIEWPORT);
  const waitFor = (expr, desc) => until(() => page.evaluate(expr), Boolean, 60_000, desc);
  const read = () => page.evaluate(`(${readPlay})(__game, __view)`);
  const tap = async (x, y) => {
    const { width, height } = VIEWPORT;
    const k = Math.min(width / DESIGN_W, height / DESIGN_H);
    const point = { x: (width - DESIGN_W * k) / 2 + x * k, y: (height - DESIGN_H * k) / 2 + y * k };
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const readSnap = () => page.evaluate('typeof globalThis.render_game_to_text === "function" ? JSON.parse(globalThis.render_game_to_text()) : null');
  const tapButton = async (key, fallback) => {
    const pt = resolveButtonPoint(await readSnap(), key, fallback);
    await tap(pt.x, pt.y);
  };
  const screenshot = async file => {
    const shot = await page.send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(path.join(out, file), Buffer.from(shot.result.data, 'base64'));
    return file;
  };
  const booted = `!globalThis.__playtestPreviousPage && globalThis.__game?.scene === 'menu'
    && !document.querySelector('#boot-overlay:not(.boot-hide)')`;
  const attempts = [];
  const save = () => fs.writeFile(report, JSON.stringify({ url: url.href, startedAt, attemptsPerLevel: count,
    levels: summarize(attempts), attempts }, null, 2) + '\n');
  try {
    await waitFor(booted, '等待游戏启动');
    for (const level of LEVELS) {
      for (let attempt = 1; attempt <= count; attempt++) {
        const prefix = `level-${level}-run-${attempt}`;
        const row = { level, attempt, taps: 0 };
        try {
          // Only seed the unlock in the helper's isolated browser profile; no in-game state is set.
          await page.evaluate(`localStorage.clear(); localStorage.setItem('tt_unlock', '${level}'); globalThis.__playtestPreviousPage = true`);
          await page.send('Page.reload');
          await waitFor(booted, '重载新存档');
          await tapButton('start', { x: 187.5, y: 457 });
          await waitFor("__game.scene === 'levels'", '进入选关');
          await tapButton('hubPlay', { x: 123, y: 554 });
          if (level > 1) {
            await waitFor(`__game.scene === 'prep' && __game.prepIdx + 1 === ${level}`, '进入准备卡');
            await tapButton('prepStart', { x: 187.5, y: 443 });
          }
          const start = await until(read, s => s.scene === 'play' && s.level === level && s.intro,
            5_000, '进入目标关卡');
          if (attempt === 1) row.introScreenshot = await screenshot(`level-${level}-intro.png`);
          const { x, y, w, h } = start.intro;
          await tapButton('introStart', { x: x + w / 2, y: y + h / 2 });
          await until(read, s => s.scene === 'play' && !s.intro, 5_000, '关闭开局说明');
          const dropPt = resolveButtonPoint(await readSnap(), 'pondTap', { x: 187.5, y: 400 });
          const end = await until(async () => {
            const s = await read();
            if (s.paused || !['play', 'win', 'fail'].includes(s.scene) || s.level !== level) {
              throw new Error(`游戏意外暂停或离开关卡：${JSON.stringify(s)}`);
            }
            if (s.drop) { await tap(dropPt.x, dropPt.y); row.taps++; }
            return s;
          }, s => s.scene !== 'play', 180_000, '等待游戏结算');
          // Let the result panel's entrance animation finish before capturing it.
          await new Promise(resolve => setTimeout(resolve, 750));
          Object.assign(row, {
            outcome: end.scene, timeLeft: end.timeLeft, groups: end.groups, score: end.score,
            stars: end.scene === 'win' ? end.stars : 0, failReason: end.scene === 'fail' ? end.failReason : null,
          });
          row.screenshot = await screenshot(`${prefix}-${end.scene}.png`);
        } catch (error) {
          row.outcome = 'error';
          row.error = error.message;
          try { row.screenshot = await screenshot(`${prefix}-error.png`); } catch { /* browser may have disconnected */ }
        }
        attempts.push(row);
        await save();
        console.log(`第 ${level} 关 · 第 ${attempt} 局：${row.outcome} · ${row.taps} 次点击${row.failReason ? ` · ${row.failReason}` : ''}${row.error ? ` · ${row.error}` : ''}`);
      }
    }
  } finally {
    page.close();
  }
  for (const r of summarize(attempts)) {
    const rate = r.passRate === null ? '—' : `${(100 * r.passRate).toFixed(1)}%`;
    console.log(`第 ${r.level} 关：${r.wins}/${r.played} 过关（${rate}），${r.errors} 局异常`);
    if (r.errors || (r.passRate ?? 0) < minRate) process.exitCode = 1;
  }
}

if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { readPlay, summarize, resolveButtonPoint };
