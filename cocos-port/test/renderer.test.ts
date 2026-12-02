import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { ClawGame, CONFIG, DOLL_IDS, MemoryStorage, PondItem, RULE_IDS, seededRandom } from '../assets/scripts/core/game-core.ts';
import { LocalFriendBoardHost, LocalSimRankingProvider, WEEKLY_TIER_NAMES, isoWeekId, type FriendBoardHost } from '../assets/scripts/core/ranking.ts';
import type { Ctx2D } from '../assets/scripts/view/ctx2d.ts';
import { createMapLayout } from '../assets/scripts/view/map-layout.ts';

const mockCocos = 'data:text/javascript,' + encodeURIComponent(`
  export class Color {
    static fromHEX() {}
    clone() { return this; }
    set() { return this; }
  }
  export class Vec3 {
    set() { return this; }
  }
  export const _decorator = { ccclass: () => (cls) => cls };
  export class Component { isValid = true; node = new Node(); }
  export class Node { layer = 0; active = true; isValid = true; addComponent(C) { return new C(); } addChild() {} setParent() {} getSiblingIndex() { return 0; } setSiblingIndex() {} destroy() {} }
  export class Label { string = ''; color = null; }
  export class Graphics { node = new Node(); clear() {} }
  export class Sprite { node = new Node(); static SizeMode = { CUSTOM: 0 }; }
  export class UITransform {}
  export class SpriteFrame {}
  export class JsonAsset {}
  export class AudioClip {}
  export class AudioSource {}
  export const Layers = { Enum: { UI_2D: 0 } };
  export const Mask = { Type: { GRAPHICS_RECT: 0 } };
  export const assetManager = { getBundle: () => null, loadBundle: () => {} };
  export const input = { on() {}, off() {} };
  export const Input = { EventType: { TOUCH_START: 'ts', TOUCH_MOVE: 'tm', TOUCH_END: 'te', TOUCH_CANCEL: 'tc' } };
  export class EventTouch {}
  export const sys = { localStorage: new Map(), platform: 'WEB', Platform: { WECHAT_GAME: 'WECHAT_GAME' }, getSafeAreaRect: () => ({ x: 0, y: 0, width: 375, height: 667 }) };
  export const game = { on() {}, off() {}, frameRate: 60 };
  export const Game = { EVENT_HIDE: 'hide', EVENT_SHOW: 'show' };
  export const view = { on() {}, off() {}, getScaleY: () => 1, getDevicePixelRatio: () => 1, getFrameSize: () => ({ width: 375, height: 667 }) };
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
      const raw = readFileSync(new URL(url), 'utf8').replace(/@ccclass\([^)]*\)\s*/g, '');
      return {
        format: 'module',
        source: stripTypeScriptTypes(raw, { mode: 'transform' }),
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
const [
  { Renderer, MAP_H, CHAPTER_SIZE, RANK_BTN, PREP_BOOST, BTN },
  { RULE_COLOR },
  { DAILY_CLAIM_BTN, DAILY_PLAY_BTN, FRIEND_TAB_RECT, RANK_TABS, WEEKLY_CLAIM_BTN },
  { GameView },
] = await Promise.all([
  import('../assets/scripts/view/renderer.ts'),
  import('../assets/scripts/view/rule-view.ts'),
  import('../assets/scripts/view/rank-view.ts'),
  import('../assets/scripts/view/game-view.ts'),
]).finally(() => hook.deregister());

function makeRenderer(
  storage: MemoryStorage = new MemoryStorage(),
  opts?: {
    today?: () => string;
    now?: () => number;
    ranking?: LocalSimRankingProvider;
    friendHost?: FriendBoardHost;
  },
) {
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
  const game = new ClawGame({ storage, today: opts?.today, now: opts?.now, random: seededRandom(1) });
  const ranking = opts?.ranking ?? new LocalSimRankingProvider(storage, opts?.today ?? (() => game.dailyRec.day), opts?.now);
  const friendHost = opts?.friendHost ?? new LocalFriendBoardHost(storage);
  const renderer = new Renderer(ctx, game, storage, undefined, false, ranking, friendHost);
  return { ctx, game, renderer, ranking, friendHost, labels, frames, dashes };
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
  storage.setItem('tt_unlock', '11');
  const { game, renderer, labels } = makeRenderer(storage);
  game.goLevels();
  renderer.update(1 / 60, 1 / 60);
  renderer.render();
  assert.equal(renderer.page, 1);
  assert.ok(labels.includes('继续闯关 · 第 11 关'));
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

test('虚拟滚动地图：CHAPTER_SIZE=10，unlock=350 时动态增高且仅绘制 <=3 章视口窗口', t => {
  assert.equal(CHAPTER_SIZE, 10);
  const report = t.mock.method(console, 'error', () => {});
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '350');
  const { game, renderer, labels } = makeRenderer(storage);

  assert.ok(renderer.mapHeight() > MAP_H, 'unlock=350（36 章）动态地图高度必须大于 10 章默认高度');
  game.goLevels();
  renderer.update(0.6, 0.6);
  const [startCh, endCh] = renderer.visibleChapterRange();
  assert.ok(endCh >= startCh, 'visibleChapterRange 区间必须有序');
  assert.ok(endCh - startCh + 1 <= 3, `虚拟视口窗口跨度不得超过 3 章，实际 [${startCh}, ${endCh}]`);

  renderer.render();
  assert.equal(report.mock.callCount(), 0);
  assert.ok(labels.includes('继续闯关 · 第 350 关'));
  assert.ok(!labels.includes('第 1 章 · 新手浅滩'), '滚到第 35 章时第 1 章不得进入渲染窗口');
  assert.ok(labels.some(l => l.includes('· II') || l.includes('· IV') || l.includes('· III')), '11+ 章标题应带季次后缀');
  assert.ok(labels.includes('排行'), '选关页应绘制常驻奖杯排行按钮');
  assert.ok(RANK_BTN.w > 0 && RANK_BTN.h > 0);
});

test('选关页含 hard 困难关标牌、10 章主题及 hitLevelAt 无限关命中无异常', t => {
  const report = t.mock.method(console, 'error', () => {});
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '115');
  const { game, renderer, labels } = makeRenderer(storage);
  game.goLevels();
  renderer.update(0.6, 0.6);

  // 逐章聚焦 0..9 章含 hard 关（idx = ch*10 + 4），验证 10 章主题及困难关标牌都能无错渲染
  for (let ch = 1; ch < 10; ch++) {
    labels.length = 0;
    renderer.focusLevel(ch * 10 + 4, false);
    renderer.render();
    assert.ok(labels.some(l => l.startsWith('困难 · ')), `第 ${ch + 1} 章应渲染困难关标牌`);
  }

  // 验证第 115 关（idx=114，超出 LEVELS.length=100）仍可命中
  renderer.focusLevel(114, false);
  renderer.render();
  const node115 = renderer.nodeOnScreen(114);
  assert.equal(renderer.hitLevelAt(node115.x, node115.y), 114, '100+ 关必须支持精确点击命中');
  assert.equal(report.mock.callCount(), 0);
});

test('活页贴纸册在 unlock=115 时可翻到第 11~12 页且无渲染异常', t => {
  const report = t.mock.method(console, 'error', () => {});
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '115');
  const { game, renderer, labels } = makeRenderer(storage);
  assert.equal(game.visibleStickerPages, 12);

  game.goStickers();
  renderer.update(0.3, 0.3);
  let steps = 0;
  while (renderer.turnStickerPage(1)) steps++;
  assert.equal(steps, 11);
  assert.equal(renderer.stickerPg, 11);
  assert.equal(renderer.turnStickerPage(1), false);

  labels.length = 0;
  renderer.update(0.3, 0.3);
  renderer.render();
  assert.ok(labels.includes('第 12 页 · 流水小湾 · II'));
  assert.equal(report.mock.callCount(), 0);
});

test('RankView 三层排行榜：Tab 1 好友槽位/二期留白、Tab 2 昨日领奖与单位区分、Tab 3 锁定/30人晋级/跨周领奖音效', async t => {
  const report = t.mock.method(console, 'error', () => {});
  let today = '2026-12-02';
  let now = Date.UTC(2026, 11, 2, 12);
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '10');
  const ranking = new LocalSimRankingProvider(storage, () => today, () => now);
  const friendHost = new LocalFriendBoardHost(storage);
  const { game, renderer, labels, dashes } = makeRenderer(storage, {
    today: () => today,
    now: () => now,
    ranking,
    friendHost,
  });

  // 先预置昨日日榜成绩，确保存在昨日可领奖 + 红点
  await ranking.submitDailyScore('2026-12-01', 9999, 25, 'time', true);
  await ranking.submitDailyScore('2026-12-02', 4200, 7, 'hooks', true);
  await friendHost.submitFriendProgress(10, 24);
  await renderer.rank.refresh();
  assert.equal(renderer.rank.hasRedDot, true, '有未领昨日日榜奖时 hasRedDot 必须为 true');

  // Tab 1 好友榜
  game.goRank('friends');
  renderer.update(0.1, 0.1);
  renderer.render();
  assert.equal(friendHost.activeSlot?.slot, 'tab');
  assert.deepEqual(friendHost.activeSlot?.rect, FRIEND_TAB_RECT);
  assert.ok(labels.includes('阿桃手账本'));
  assert.ok(labels.some(l => l.includes('第 10 关 · ★ 24')));

  // Tab 2 每日挑战：预览、昨日领奖条、hooks 与 time 单位区分、纯手打金星、点击领奖
  const tapTab = (tab: 'friends' | 'daily' | 'weekly') => {
    const r = RANK_TABS.find(x => x.tab === tab)!.rect;
    assert.equal(renderer.rank.onTap(r.x + r.w / 2, r.y + r.h / 2), true);
  };
  tapTab('daily');
  assert.equal(game.rankTab, 'daily');
  assert.equal(friendHost.activeSlot, null, '离开 Tab 1 时应隐藏好友榜槽位');
  labels.length = 0;
  renderer.update(0.1, 0.1);
  renderer.render();
  assert.ok(labels.includes('立即挑战'));
  assert.ok(labels.some(l => l.includes('领取昨日第')));
  assert.ok(labels.includes('余7钩'), 'subScoreType === hooks 时必须渲染 余7钩');
  assert.ok(labels.some(l => /^余\d+秒$/.test(l)), 'subScoreType === time 时必须渲染 余X秒');
  assert.ok(labels.includes('纯手打'), 'noProp === true 时必须渲染纯手打金星标记');

  const coinsBeforeDaily = game.coins;
  assert.equal(renderer.rank.onTap(DAILY_CLAIM_BTN.x + 20, DAILY_CLAIM_BTN.y + 10), true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(game.coins >= coinsBeforeDaily + 80, '点击昨日领奖条后应到账 80 金币');

  // Tab 3 周赛（unlock=10 锁定提示）
  tapTab('weekly');
  labels.length = 0;
  renderer.update(0.1, 0.1);
  renderer.render();
  assert.ok(labels.includes('通过第 10 关解锁手账周赛'));

  // 解锁第 11 关 + 上周跨周待领奖
  const prevDay = '2026-11-25';
  await ranking.addWeeklyPoints(isoWeekId(prevDay), 320, 'level');
  game.unlock = 15;
  await renderer.rank.refresh();
  assert.equal(renderer.rank.hasRedDot, true, '有上周未领周赛结算时 hasRedDot 必须为 true');

  const playSpy = t.mock.method(renderer.sfx, 'play', () => {});
  labels.length = 0;
  dashes.length = 0;
  renderer.update(0.1, 0.1);
  renderer.render();
  assert.ok(labels.includes(WEEKLY_TIER_NAMES[0]));
  assert.ok(labels.includes('前 8 名晋级 · 永不掉段'));
  assert.ok(dashes.some(d => d.length >= 2), '第 8 名下方必须画晋级虚线');
  assert.ok(labels.some(l => l.includes('上周第')));

  // 支持列表滑动
  renderer.rank.onDrag(-160);
  renderer.render();

  const coinsBeforeWeekly = game.coins;
  assert.equal(renderer.rank.onTap(WEEKLY_CLAIM_BTN.x + 20, WEEKLY_CLAIM_BTN.y + 10), true);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(game.coins > coinsBeforeWeekly, '领取跨周结算应调用 grantRankReward 发放金币');
  assert.ok(game.cosmetics.titles.length > 0, '晋级后应把段位称号写入 cosmetics.titles');
  assert.ok(playSpy.mock.calls.some(c => c.arguments[0] === 'rankUp'), '领取周赛结算必须播放 rankUp 音效');

  // 二期宿主模式（getSimEntries 返回 null）：仅调用 showBoard 留空位，不崩溃
  const phase2Host: FriendBoardHost = {
    mode: 'wx-open-data',
    async submitFriendProgress() {},
    showBoard() {},
    hideBoard() {},
    getSimEntries: () => null,
  };
  const p2 = makeRenderer(storage, { friendHost: phase2Host });
  p2.game.goRank('friends');
  await p2.renderer.rank.refresh();
  assert.doesNotThrow(() => p2.renderer.render());
  assert.equal(report.mock.callCount(), 0);
});

test('GameView 闭环：选关点每日挑战→Tab2→立即挑战、RANK_BTN→Tab1、101+无上限入关及过关自动上报', async () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '115');
  const game = new ClawGame({ storage, random: seededRandom(2) });
  const ranking = new LocalSimRankingProvider(storage, () => game.dailyRec.day);
  const friendHost = new LocalFriendBoardHost(storage);
  const labels: string[] = [];
  const ctx = new Proxy({
    begin() {},
    end() {},
    text: (s: string) => labels.push(s),
    setLineDash() {},
  }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  }) as unknown as Ctx2D;
  const renderer = new Renderer(ctx, game, storage, undefined, false, ranking, friendHost);

  const gv = new GameView() as unknown as {
    game: ClawGame;
    renderer: Renderer;
    ranking: LocalSimRankingProvider;
    friendHost: LocalFriendBoardHost;
    onTouch(e: { getID(): number; getUILocation(): { x: number; y: number } }): void;
    update(dt: number): void;
    enterLevel(idx: number): void;
  };
  gv.game = game;
  gv.renderer = renderer;
  gv.ranking = ranking;
  gv.friendHost = friendHost;
  renderer.garden.onPlay = () => gv.enterLevel(Math.max(0, game.unlock - 1));

  const tapAt = (x: number, y: number) => gv.onTouch({
    getID: () => 1,
    getUILocation: () => ({ x, y: CONFIG.H - y }),
  });

  // 1) 选关点每日挑战 -> scene === 'rank' & rankTab === 'daily'
  game.goLevels();
  renderer.update(0.05, 0.05);
  const dailyBtn = renderer.mapControls.daily;
  tapAt(dailyBtn.x + dailyBtn.w / 2, dailyBtn.y + dailyBtn.h / 2);
  assert.equal(game.scene, 'rank');
  assert.equal(game.rankTab, 'daily');

  // 2) Tab 2 点「立即挑战」 -> scene === 'play' & daily === true
  tapAt(DAILY_PLAY_BTN.x + DAILY_PLAY_BTN.w / 2, DAILY_PLAY_BTN.y + DAILY_PLAY_BTN.h / 2);
  assert.equal(game.scene, 'play');
  assert.equal(game.daily, true);

  // 3) 选关点奖杯圆章 RANK_BTN -> scene === 'rank' & rankTab === 'friends'
  game.goLevels();
  renderer.update(0.05, 0.05);
  const rankBtn = renderer.mapControls.rank;
  tapAt(rankBtn.x + rankBtn.w / 2, rankBtn.y + rankBtn.h / 2);
  assert.equal(game.scene, 'rank');
  assert.equal(game.rankTab, 'friends');

  // 4) 移除 LEVELS.length 100 关上限：乐园「去捞团子」与选关「继续闯关」都可进入第 115 关（idx=114）
  game.goLevels();
  renderer.garden.onPlay();
  assert.equal(game.scene === 'prep' ? game.prepIdx : game.levelIdx, 114);

  // 5) 过关后 GameView.update 自动上报 lastWinDelta 至日榜、好友榜与周赛榜
  game.startDaily();
  game.score = 2600;
  game.timeLeft = 14;
  (game as unknown as { endWin(): void }).endWin();
  assert.equal(game.scene, 'win');
  gv.update(1 / 60);
  await new Promise(resolve => setTimeout(resolve, 0));
  const dailyBoard = await ranking.getDailyBoard(game.dailyRec.day);
  const selfDaily = dailyBoard.find(e => e.isSelf);
  assert.ok(selfDaily && selfDaily.score >= 2600, '过关后必须自动提交每日挑战成绩');
  const league = await ranking.getWeeklyLeague(isoWeekId(game.dailyRec.day));
  assert.ok((league.entries.find(e => e.isSelf)?.score ?? 0) >= 15, '过关后必须自动累计周赛积分');
});

test('结算页展示第 100 关纪念邮戳 winBossBonus 及好友超越槽位 drawWinSurpass', async t => {
  const report = t.mock.method(console, 'error', () => {});
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '100');
  const { game, renderer, friendHost, labels } = makeRenderer(storage);
  await friendHost.submitFriendProgress(101, 260);

  game.startLevel(99);
  game.groupsDone = 99;
  game.checkGoal();
  for (let i = 0; i < Math.ceil((CONFIG.clearTime + 0.1) * 60); i++) game.step(1 / 60);
  assert.equal(game.scene, 'win');
  assert.equal(game.winBossBonus?.badgeId, 'stamp_100');

  labels.length = 0;
  renderer.update(0.8, 0.8);
  renderer.render();
  assert.ok(labels.some(l => l.includes('百关纪念邮戳')), '百关首通结算页必须展示百关纪念邮戳');
  assert.equal(friendHost.activeSlot?.slot, 'win-surpass', '结算页必须挂载 win-surpass 好友超越槽位');
  assert.ok(labels.some(l => l.includes('超越 @') || l.includes('已超过 @')), '一期结算页应渲染好友超越便签条');
  assert.equal(report.mock.callCount(), 0);
});
