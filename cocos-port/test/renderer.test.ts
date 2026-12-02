import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { ClawGame, CONFIG, DOLL_IDS, MemoryStorage, PondItem, RULE_IDS } from '../assets/scripts/core/game-core.ts';
import type { Ctx2D } from '../assets/scripts/view/ctx2d.ts';
import { createMapLayout } from '../assets/scripts/view/map-layout.ts';

const mockCocos = 'data:text/javascript,' + encodeURIComponent(`
  export class Color {
    static fromHEX() {}
    clone() { return this; }
  }
  export class Vec3 {}
`);
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cc') return { url: mockCocos, shortCircuit: true };
    if (specifier.startsWith('.') && !specifier.endsWith('.ts')) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && url.includes('/assets/scripts/view/') && url.endsWith('.ts')) {
      return {
        format: 'module',
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }),
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
const [{ Renderer, MAP_H, PREP_BOOST, BTN }, { RULE_COLOR }] = await Promise.all([
  import('../assets/scripts/view/renderer.ts'),
  import('../assets/scripts/view/rule-view.ts'),
]).finally(() => hook.deregister());

function makeRenderer(storage: MemoryStorage = new MemoryStorage()) {
  const labels: string[] = [];
  const frames: string[] = [];
  const dashes: number[][] = [];
  const ctx = new Proxy({
    begin: () => frames.push('begin'),
    end: () => frames.push('end'),
    text: (label: string) => labels.push(label),
    setLineDash: (d: number[]) => dashes.push([...d]),
  }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  }) as unknown as Ctx2D;
  const game = new ClawGame({ storage });
  const renderer = new Renderer(ctx, game, storage);
  return { ctx, game, renderer, labels, frames, dashes };
}

class WeChatStorage extends MemoryStorage {
  override getItem(key: string): string { return super.getItem(key) ?? ''; }
}

test('main menu shows the current game name', () => {
  const { renderer, labels } = makeRenderer();
  renderer.render();
  assert.ok(labels.includes('团子抓抓乐'));
});

for (const [name, storage] of [['standard', new MemoryStorage()], ['WeChat', new WeChatStorage()]] as const) {
  test(`level select draws the first chapter and continue button on fresh ${name} storage`, () => {
    const { game, renderer, labels, frames } = makeRenderer(storage);
    game.goLevels();
    renderer.update(1 / 60, 1 / 60);
    renderer.render();
    assert.ok(labels.includes('第 1 章 · 新手浅滩'));
    assert.ok(labels.includes('继续闯关 · 第 1 关'));
    assert.deepEqual(frames, ['begin', 'end']);
  });
}

test('level select still focuses the latest unlocked chapter when progress is saved', () => {
  const storage = new WeChatStorage();
  storage.setItem('tt_unlock', '6');
  const { game, renderer, labels } = makeRenderer(storage);
  game.goLevels();
  renderer.update(1 / 60, 1 / 60);
  renderer.render();
  assert.equal(renderer.page, 1);
  assert.ok(labels.includes('继续闯关 · 第 6 关'));
});

test('render finalizes every frame and reports each draw error with its stack once', t => {
  const { ctx, game, renderer, frames } = makeRenderer();
  game.goLevels();
  renderer.update(1 / 60, 1 / 60);
  const report = t.mock.method(console, 'error', () => {});
  const first = new Error('chapter draw failed');
  const second = new Error('different draw failure');
  for (const error of [first, second, new Error(first.message)]) {
    ctx.text = () => { throw error; };
    assert.doesNotThrow(() => renderer.render());
  }
  assert.deepEqual(frames, ['begin', 'end', 'begin', 'end', 'begin', 'end']);
  assert.equal(report.mock.callCount(), 2);
  assert.ok(report.mock.calls[0].arguments.includes(first.stack));
  assert.ok(report.mock.calls[1].arguments.includes(second.stack));
});

test('reel and bonus ticks run from gameplay-event timers, not frame updates', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { game, renderer } = makeRenderer();
  const play = t.mock.method(renderer.sfx, 'play', () => {});
  game.startLevel(0);
  game.intro = false;
  game.claw.state = 'RISE';
  game.claw.grabbed = new PondItem(DOLL_IDS[0], 100, 300, 10);
  renderer.update(0.05, 0.05);
  assert.equal(play.mock.callCount(), 0);

  renderer.onEvent({ type: 'sfx', name: 'grab' });
  t.mock.timers.tick(50 + 35 * game.claw.grabbed.type.weight + 1);
  assert.deepEqual(play.mock.calls.map(call => call.arguments[0]), ['grab', 'reel', 'reel']);
  game.claw.state = 'IDLE';
  game.clearT = 1.3;
  game.timeLeft = 10;
  renderer.onEvent({ type: 'clear' });
  t.mock.timers.tick(200);
  assert.deepEqual(play.mock.calls.at(-1)?.arguments, ['bonusTick', 0]);
  renderer.stopRecurringSfx();
  const count = play.mock.callCount();
  t.mock.timers.tick(1000);
  assert.equal(play.mock.callCount(), count);
});

test('settled menu and level select retain their frame, but input and animation redraw', () => {
  const { game, renderer, ctx, frames } = makeRenderer();
  let trims = 0;
  ctx.releaseUnusedGraphics = () => { trims++; };
  const advance = (n: number) => {
    for (let i = 0; i < n; i++) {
      renderer.update(0.05, 0.05);
      renderer.renderIfNeeded();
    }
  };

  advance(15);
  assert.equal(renderer.isIdle, true);
  const menuFrames = frames.length;
  advance(20);
  assert.equal(frames.length, menuFrames);

  game.goLevels();
  advance(15);
  assert.ok(frames.length > menuFrames);
  assert.equal(renderer.isIdle, true);
  const mapFrames = frames.length;
  advance(20);
  assert.equal(frames.length, mapFrames);
  assert.equal(trims, 2);

  renderer.setMapLayout(createMapLayout(667, MAP_H, -73, 740));
  advance(1);
  assert.equal(frames.length, mapFrames + 2);
  assert.equal(renderer.isIdle, true);

  renderer.beginMapDrag();
  renderer.dragMap(200);
  advance(1);
  assert.equal(frames.length, mapFrames + 4);
  assert.equal(renderer.isIdle, false);
  renderer.endMapDrag(-800);
  advance(60);
  assert.equal(renderer.isIdle, true);
  const scrollFrames = frames.length;
  renderer.sfx.setMuted(true);
  advance(1);
  assert.equal(frames.length, scrollFrames + 2);

  game.startLevel(0);
  advance(2);
  assert.equal(renderer.isIdle, false);
  assert.equal(frames.length, scrollFrames + 6);
});

test('准备卡 3 项加成矩形互不重叠且与开始/返回按钮零遮挡', () => {
  const b0 = PREP_BOOST(0);
  const b1 = PREP_BOOST(1);
  const b2 = PREP_BOOST(2);
  assert.ok(b0.y + b0.h < b1.y, 'PREP_BOOST(0) 与 PREP_BOOST(1) 不应重叠');
  assert.ok(b1.y + b1.h < b2.y, 'PREP_BOOST(1) 与 PREP_BOOST(2) 不应重叠');
  assert.ok(b2.y + b2.h < BTN.prepStart.y, 'PREP_BOOST(2) 不得与 BTN.prepStart 重叠');
  assert.ok(BTN.prepStart.y + BTN.prepStart.h < BTN.prepClose.y, 'BTN.prepStart 不得与 BTN.prepClose 重叠');
});

test('局前准备卡在限钩关动态展示加钩文案与连胜钩数奖励', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_winstreak', '2');
  const { game, renderer, labels } = makeRenderer(storage);
  game.openPrep(6);
  renderer.update(1 / 60, 1 / 60);
  renderer.render();
  assert.ok(labels.includes('加钩 +3 钩'));
  assert.ok(labels.includes('这局可用钩数更宽裕'));
  assert.ok(labels.includes('强力抓 2 钩、+2 钩'));
  assert.ok(!labels.includes('加时 +10 秒'));
});

test('RULE_COLOR 覆盖全部 6 条章节规则', () => {
  for (const id of RULE_IDS) {
    assert.match(RULE_COLOR[id], /^#[0-9A-Fa-f]{6}$/, `RULE_COLOR.${id} 应为标准色值`);
  }
});

test('限钩、寻宝、荷叶、双胞胎、漩涡、变脸与精准瞄准虚线场景均能无错完整渲染', t => {
  const report = t.mock.method(console, 'error', () => {});

  // 1) 限钩关 (idx=6) + 精准瞄准虚线 + 金钩牌 + 金色时刻限钩文案
  {
    const { game, renderer, labels, dashes } = makeRenderer();
    game.forceMod = 'golden';
    game.startLevel(6, { aim: true });
    game.intro = true;
    renderer.update(0.05, 0.05);
    renderer.render();
    assert.ok(labels.includes('限钩 18 钩'), '开局说明卡应显示限钩总数');
    assert.ok(labels.includes('金光团子双倍分，消除还加 1 钩'), '开局说明卡应切换限钩金色时刻文案');
    labels.length = 0;
    dashes.length = 0;

    game.intro = false;
    game.hooksLeft = 3;
    const star = new PondItem('star', 180, 340, 13);
    game.items.push(star);
    renderer.update(0.05, 0.05);
    renderer.render();
    assert.ok(labels.includes('3') && labels.includes('钩'), '限钩 HUD 应显示剩余钩数与钩单位');
    assert.ok(labels.includes(`+${CONFIG.starHooks}钩`), '限钩关 star 应绘制金钩牌');
    assert.ok(labels.includes(`瞄准×${CONFIG.boostAimHooks}`), '滑轨旁应显示精准虚线剩余钩数角标');
    assert.ok(dashes.some(d => d.length >= 2), 'SWING 状态且 aimGuideLeft>0 应绘制瞄准虚线');
    assert.ok(labels.includes(`双倍分 +${CONFIG.goldenHooks} 钩`), '词条标签应显示限钩金色时刻提示');

    // 限钩失败与胜利面板文案
    labels.length = 0;
    (game as unknown as { endFail(r: string): void }).endFail('hooks');
    renderer.update(0.5, 0.5);
    renderer.render();
    assert.ok(labels.includes('钩数用完啦'), '限钩失败面板应显示钩数用完提示');
    labels.length = 0;
    (game as unknown as { endWin(): void }).endWin();
    renderer.update(0.5, 0.5);
    renderer.render();
    assert.ok(labels.some(l => l.startsWith('剩余钩数 ')), '限钩胜利面板应按剩余钩数展示星级门槛');
  }

  // 2) 寻宝关 (idx=13) + 荷叶 (idx=20, 29) + 双胞胎 (idx=25) + 漩涡 (idx=40, 49) + 变脸 (idx=51)
  const cases = [
    { idx: 13, name: '寻宝' },
    { idx: 20, name: '荷叶' },
    { idx: 29, name: '荷叶Boss' },
    { idx: 25, name: '双胞胎' },
    { idx: 40, name: '漩涡' },
    { idx: 49, name: '漩涡Boss' },
    { idx: 51, name: '变脸' },
  ];
  for (const c of cases) {
    const { game, renderer, labels } = makeRenderer();
    game.startLevel(c.idx);
    game.intro = true;
    renderer.update(0.05, 0.05);
    renderer.render();

    game.intro = false;
    if (c.idx === 13) {
      game.rescueDone = 1;
      renderer.update(0.05, 0.05);
      renderer.render();
      assert.ok(labels.includes(`已救 1 / ${game.level.goal.n}`), '寻宝 HUD 应展示大礼盒已救进度');
    } else if (c.idx === 20) {
      assert.match(renderer.ruleView.hint('lotus'), /剩余 \d+ 片荷叶/);
      // 叶下团子在槽里凑对时触发差一虚线环与微抖色点
      const leaf = game.lotusLeaves[0];
      const covered = game.items.find(it => it.state === 'pond' && it.type.kind === 'doll'
        && Math.hypot(it.x - leaf.x, it.y - leaf.y) <= leaf.r) ?? (() => {
        const d = game.items.find(it => it.state === 'pond' && it.type.kind === 'doll')!;
        d.x = leaf.x; d.y = leaf.y;
        return d;
      })();
      game.tray[0] = new PondItem(covered.typeId, 0, 0, 15);
      game.tray[1] = new PondItem(covered.typeId, 0, 0, 15);
      renderer.ruleView.onRuleFx('lotusFlip', 180, 320);
      renderer.ruleView.onRuleFx('lotusSpawn', 120, 340);
    } else if (c.idx === 40) {
      assert.equal(renderer.ruleView.hint('vortex'), '外顺内逆旋转中');
      game.vortexDir = -1;
      assert.equal(renderer.ruleView.hint('vortex'), '外逆内顺旋转中');
    } else if (c.idx === 49) {
      assert.match(renderer.ruleView.hint('vortex'), /\d+ 秒后反转/);
      renderer.ruleView.onRuleFx('vortexWarn', 187.5, 380);
      renderer.ruleView.onRuleFx('vortexFlip', 187.5, 380);
    } else if (c.idx === 51) {
      const morph = game.items.find(it => it.morphId !== null);
      assert.ok(morph, '第 52 关应生成变脸团子');
      morph.morphWarn = true;
    }

    renderer.update(0.05, 0.05);
    renderer.render();
  }

  assert.equal(report.mock.callCount(), 0, '所有新规则与新机制渲染过程中不应产生任何绘制异常');
});

test('荷叶下万能团子在槽内已有 2 只万能团子时正确点亮差一虚线环', () => {
  const { game, renderer, dashes } = makeRenderer();
  game.startLevel(20);
  game.intro = false;
  game.groupsDone = 1; // 关闭首钩教学虚线，确保只测荷叶差一虚线环
  const leaf = game.lotusLeaves[0];
  game.items = [new PondItem('wild', leaf.x, leaf.y, 18)];
  game.tray = Array(CONFIG.traySlots).fill(null);
  game.tray[0] = new PondItem('wild', 0, 0, 15);
  game.tray[1] = new PondItem('wild', 0, 0, 15);
  dashes.length = 0;
  renderer.update(0.05, 0.05);
  renderer.render();
  assert.ok(dashes.some(d => d[0] === 5 && d[1] === 4), '槽内有 2 只 wild 时，荷叶下第 3 只 wild 应点亮差一虚线环');
});
