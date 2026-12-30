import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { ClawGame, CONFIG, DOLL_IDS, MemoryStorage, MODS, PondItem, RULE_CFG, RULE_IDS, ruleLv, seededRandom, slotX } from '../assets/scripts/core/game-core.ts';
import { LocalFriendBoardHost, LocalSimRankingProvider, WEEKLY_TIER_NAMES, isoWeekId, type FriendBoardHost, type RankingProvider } from '../assets/scripts/core/ranking.ts';
import type { Ctx2D } from '../assets/scripts/view/ctx2d.ts';
import { RewardedVideo } from '../assets/scripts/core/rewarded-video.ts';
import { createMapLayout, MAP_STEP, CHAPTER_H } from '../assets/scripts/view/map-layout.ts';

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
  export class Sprite { node = new Node(); static SizeMode = { CUSTOM: 0 }; static Type = { SIMPLE: 0, SLICED: 1 }; }
  export class UITransform {}
  export class UIOpacity { opacity = 255; }
  export class SpriteFrame {}
  export class ImageAsset {}
  export class Texture2D {}
  export class Rect {}
  export class Size {}
  export class JsonAsset {}
  export class AudioClip {}
  export class AudioSource {}
  export const Layers = { Enum: { UI_2D: 0 } };
  export const Mask = { Type: { GRAPHICS_RECT: 0 } };
  export const assetManager = { getBundle: () => null, loadBundle: () => {} };
  export const resources = {};
  export const input = { on() {}, off() {} };
  export const Input = { EventType: { TOUCH_START: 'ts', TOUCH_MOVE: 'tm', TOUCH_END: 'te', TOUCH_CANCEL: 'tc' } };
  export class EventTouch {}
  export const sys = { localStorage: new Map(), platform: 'WEB', Platform: { WECHAT_GAME: 'WECHAT_GAME' }, getSafeAreaRect: () => ({ x: 0, y: 0, width: 375, height: 667 }) };
  export const game = { on() {}, off() {}, frameRate: 60 };
  export const Game = { EVENT_HIDE: 'hide', EVENT_SHOW: 'show' };
  export const view = { on() {}, off() {}, getScaleY: () => 1, getDevicePixelRatio: () => 1, getFrameSize: () => ({ width: 375, height: 667 }) };
  export const dynamicAtlasManager = { atlasCount: 0, reset() {} };
`);
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cc') return { url: mockCocos, shortCircuit: true };
    if (specifier === './ease' && context.parentURL?.endsWith('.ts?reduced-motion')) {
      const ease = new URL('./ease.ts', context.parentURL);
      const source = `export * from ${JSON.stringify(ease.href)}; export const REDUCED = true;`;
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    }
    if (specifier.startsWith('.') && !specifier.split('?')[0].endsWith('.ts')) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && url.includes('/assets/scripts/view/') && new URL(url).pathname.endsWith('.ts')) {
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
  { Renderer, MAP_H, CHAPTER_SIZE, RANK_BTN, PREP_BOOST, PROP_BTN, PROP_POPUP, PROFILE_BTN, profileAvatarCell, BTN, CHAPTER_PALETTE, POND_THEMES, STASH_SLOT },
  { RULE_COLOR },
  { DAILY_CLAIM_BTN, DAILY_PLAY_BTN, FRIEND_TAB_RECT, RANK_RETRY_BTN, RANK_SHARE_BTN, RANK_TABS, WEEKLY_CLAIM_BTN },
  { GameView },
  { ShareCards },
  { HomeLoadingState, HomeView, HOME_HANDOFF_TIME, HOME_MUTE, HOME_RELEASE_TIME, HOME_RETRY, HOME_SHORTCUTS, HOME_START_TIME },
  { Renderer: ReducedMotionRenderer },
  { HomeView: ReducedHomeView },
] = await Promise.all([
  import('../assets/scripts/view/renderer.ts'),
  import('../assets/scripts/view/rule-view.ts'),
  import('../assets/scripts/view/rank-view.ts'),
  import('../assets/scripts/view/game-view.ts'),
  import('../assets/scripts/view/share-card.ts'),
  import('../assets/scripts/view/home-view.ts'),
  import('../assets/scripts/view/renderer.ts?reduced-motion'),
  import('../assets/scripts/view/home-view.ts?reduced-motion'),
]).finally(() => hook.deregister());

function makeRenderer(
  storage: MemoryStorage = new MemoryStorage(),
  opts?: {
    today?: () => string;
    now?: () => number;
    ranking?: RankingProvider;
    friendHost?: FriendBoardHost;
    wireEvents?: boolean;
    rendererType?: typeof Renderer;
  },
) {
  const labels: string[] = [];
  const frames: string[] = [];
  const dashes: number[][] = [];
  const sprites: string[] = [];
  const ctx = new Proxy({
    begin: () => frames.push('begin'),
    end: () => frames.push('end'),
    text: (label: string) => labels.push(label),
    drawTextBatch: (runs: { text: string }[]) => labels.push(...runs.map(run => run.text)),
    sprite: (name: string) => sprites.push(name),
    spriteSized: (name: string) => sprites.push(name),
    spriteFit: (name: string) => sprites.push(name),
    spriteAt: (name: string) => sprites.push(name),
    hasOpenGraphics: false,
    drawStaticGraphics: (_key: string, draw?: () => void) => { draw?.(); },
    setLineDash: (d: number[]) => dashes.push([...d]),
  }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  }) as unknown as Ctx2D;
  let rendererRef: InstanceType<typeof Renderer> | null = null;
  const game = new ClawGame({
    storage,
    today: opts?.today,
    now: opts?.now,
    random: seededRandom(1),
    emit: opts?.wireEvents ? e => rendererRef?.onEvent(e) : undefined,
  });
  const ranking = opts?.ranking ?? new LocalSimRankingProvider(storage, opts?.today ?? (() => game.dailyRec.day), opts?.now);
  const friendHost = opts?.friendHost ?? new LocalFriendBoardHost(storage);
  const RendererType = opts?.rendererType ?? Renderer;
  const renderer = new RendererType(ctx, game, storage, undefined, false, ranking, friendHost);
  rendererRef = renderer;
  return { ctx, game, renderer, ranking, friendHost, labels, frames, dashes, sprites };
}

class WeChatStorage extends MemoryStorage {
  override getItem(key: string): string { return super.getItem(key) ?? ''; }
}

function tapGarden(garden: InstanceType<typeof Renderer>['garden'], key: string) {
  const r = garden.controls[key];
  assert.ok(r, key);
  garden.touchStart(r.x + r.w / 2, r.y + r.h / 2, 1);
  garden.touchEnd(1);
}

type ControlRect = { x: number; y: number; w: number; h: number };
function overlap(a: ControlRect, b: ControlRect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 让三位团子住进草莓花园，地图上的后期入口随之开放。 */
function seedResidents(storage: { getItem(k: string): string | null; setItem(k: string, v: string): void }, count = 3) {
  const rec = JSON.parse(storage.getItem('tt_garden') ?? '{}');
  const residents = Array.from({ length: count }, (_, i) => ({ uid: 'seed' + i, id: 'cat', tier: 1, bed: i }));
  storage.setItem('tt_garden', JSON.stringify({ ...rec, visited: true,
    zones: { ...rec.zones, strawberry: { open: true, facilities: [], floors: 0, residents } } }));
}

function checkGardenHeader(renderer: InstanceType<typeof Renderer>, bottom: number) {
  const mute = renderer.muteRect, controls = renderer.garden.controls;
  const capsule = { x: 277, y: bottom - 32, w: 91, h: 32 };
  assert.ok(mute && mute.x + mute.w <= CONFIG.W / 2 && mute.y < CONFIG.H / 4, '静音按钮在乐园左上方');
  assert.ok(controls.gardenBack && controls.gardenPlay);
  assert.ok(!overlap(mute, capsule), '静音按钮避开微信胶囊');
  for (const [key, rect] of Object.entries(controls)) {
    assert.ok(!overlap(rect, capsule), `${key} 避开微信胶囊`);
    assert.ok(!overlap(rect, mute), `${key} 避开静音按钮`);
  }
}

test('我的信息在 Web 可改名和切换已解锁头像，资料同步到模拟好友榜', async t => {
  const storage = new MemoryStorage();
  storage.setItem('tt_garden', JSON.stringify({ best: { shiba: 2, strawberry: 3 } }));
  const { game, renderer, ranking, friendHost, labels } = makeRenderer(storage);
  const view = new GameView() as unknown as {
    game: ClawGame; renderer: InstanceType<typeof Renderer>;
    ranking: RankingProvider; simFriends: FriendBoardHost; friendHost: FriendBoardHost;
    onTouch(e: { getUILocation(): { x: number; y: number } }): void;
    renderGameToText(): string;
  };
  Object.assign(view, { game, renderer, ranking, simFriends: friendHost, friendHost });
  const tap = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) =>
    view.onTouch({ getUILocation: () => ({ x: x + w / 2, y: CONFIG.H - y - h / 2 }) });
  renderer.profile = { nickname: '软糯的抹茶团子', avatar: null, avatarId: 'cat', starterAvatarId: 'cat', nameSource: 'random' };
  tap(PROFILE_BTN.home);
  renderer.render();
  assert.ok(labels.includes('我的信息') && labels.includes('软糯的抹茶团子'));
  assert.ok(!JSON.parse(view.renderGameToText()).buttons.start);
  const name = '今晚追月亮的海盐芝士团子';
  const originalPrompt = globalThis.prompt;
  try {
    globalThis.prompt = () => name;
    tap(PROFILE_BTN.edit);
  } finally { globalThis.prompt = originalPrompt; }
  assert.equal(renderer.profile.nickname, name);
  tap(PROFILE_BTN.avatar);
  renderer.render();
  assert.ok(labels.includes('更换头像') && labels.includes('未解锁') && labels.includes('使用中'));
  const { buttons } = JSON.parse(view.renderGameToText());
  tap(buttons.profileAvatarNext);
  assert.equal(renderer.profileAvatarPage, 1);
  assert.equal(JSON.parse(view.renderGameToText()).buttons.avatar_strawberry, undefined);
  tap(JSON.parse(view.renderGameToText()).buttons.profileAvatarPrev);
  assert.equal(renderer.profileAvatarPage, 0);
  assert.ok(buttons.avatar_strawberry);
  assert.ok(!buttons.avatar_shiba);
  tap(profileAvatarCell(DOLL_IDS.indexOf('shiba')));
  assert.equal(renderer.profile.avatarId, 'cat');
  tap(buttons.avatar_strawberry);
  assert.equal(renderer.profile.avatarId, 'strawberry');
  assert.equal(renderer.profileAvatarPicker, false);
  assert.equal(game.gardenBest('cat'), 0);
  tap(PROFILE_BTN.avatar);
  const starterButton = JSON.parse(view.renderGameToText()).buttons.avatar_cat;
  assert.ok(starterButton, '初始头像未达到 3 级也应可以换回');
  tap(starterButton);
  assert.equal(renderer.profile.avatarId, 'cat');
  tap(PROFILE_BTN.avatar);
  tap(buttons.avatar_strawberry);
  const drawDoll = t.mock.method(renderer, 'drawDoll');
  renderer.render();
  assert.ok(drawDoll.mock.calls.some(c => c.arguments[0]?.typeId === 'strawberry' && c.arguments[0]?.r === 23));
  tap(PROFILE_BTN.close);
  assert.equal(renderer.profileOpen, false);
  await friendHost.submitFriendProgress(100, 300);
  game.goRank('friends');
  await renderer.rank.refresh();
  labels.length = 0;
  renderer.rank.render();
  assert.ok(labels.includes(`${name}（我）`));
  assert.ok(drawDoll.mock.calls.some(c => c.arguments[0]?.typeId === 'strawberry' && c.arguments[1] === 'happy' && c.arguments[0]?.r === 12));
});

test('map tickets follow the mockup route and retain their distinct hit targets, stars, and locks', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '3');
  storage.setItem('tt_stars', '{"0":3,"1":2}');
  const { ctx, game, renderer, labels, sprites } = makeRenderer(storage);
  ctx.hasSprite = name => name.startsWith('map/');
  game.goLevels();
  renderer.update(0.6, 0.6);
  renderer.focusLevel(2);
  const fills: string[] = [];
  ctx.fill = () => { fills.push(ctx.fillStyle); };
  renderer.render();
  const tickets = Array.from({ length: 5 }, (_, i) => renderer.nodeOnScreen(i));
  assert.deepEqual(tickets.map(({ x, y }) => [x, y]), [[211, 420], [137, 357], [111, 294], [216, 231], [153, 168]]);
  const [passed, , current, locked] = tickets;
  assert.deepEqual([passed.state, current.state, locked.state], ['passed', 'current', 'locked']);
  assert.ok(current.w > locked.w && locked.w > passed.w);
  assert.equal(renderer.hitLevelAt(passed.x + passed.w / 2 - 2, passed.y), 0, 'tap the edge of the passed ticket');
  assert.equal(renderer.hitLevelAt(current.x - current.w / 2 + 2, current.y - current.h / 2 + 2), 2);
  assert.equal(renderer.hitLevelAt(locked.x, locked.y), 3, 'locked tickets still route to the unlock hint');
  assert.equal(renderer.hitLevelAt(current.x + current.w / 2 + 30, current.y), -1, 'route decoration is not tappable');
  assert.ok(['1', '第 3 关', '5', '继续闯关 · 第 3 关'].every(text => labels.includes(text)));
  assert.equal(labels.filter(text => text === '5').length, 2, '总星数和第五关各显示一次');
  for (const key of ['stars', 'scene-1', 'passed', 'ivory', 'active', 'lock', 'continue', 'daily',
    'shop', 'stickers', 'piggy', 'codex', 'sign']) assert.ok(sprites.includes(`map/${key}`), key);
  assert.ok(sprites.lastIndexOf('map/ivory') < sprites.indexOf('dolls/cat-normal'), 'ticket shells are drawn before ticket art');
  assert.ok(fills.includes('#FFD873') && fills.includes('#F1E6D6'));
  assert.ok(!renderer.showMapCurBtn);
  renderer.focusLevel(10);
  renderer.render();
  assert.ok(renderer.showMapCurBtn && labels.includes('回到当前关') && labels.includes('流水小湾'));
});

test('主线双向拖过 500 关：逐关命中、路线连续、每章只预读相邻场景，首尾不越界', () => {
  const { game, renderer, ctx, sprites, dashes } = makeRenderer();
  const ends: number[][] = [];
  ctx.drawStaticGraphics = (key, draw, dx = 0, dy = 0) => {
    if (!key.startsWith('map-trail-')) return;
    ctx.bezierCurveTo = (_ax, _ay, _bx, _by, x, y) => { ends.push([x + dx, y + dy]); };
    draw();
    ctx.bezierCurveTo = () => {};
  };
  const requested = new Set<string>();
  ctx.hasSprite = name => {
    if (name.startsWith('map/scene-')) requested.add(name);
    return true;
  };
  game.goLevels();
  renderer.update(.6, .6);
  const layout = createMapLayout(667, MAP_H);
  const controls = structuredClone(renderer.mapControls);
  renderer.beginMapDrag();
  for (const dir of [1, -1]) {
    for (let n = 0; n < 500; n++) {
      const i = dir > 0 ? n : 499 - n;
      renderer.dragMap(layout.centerY - renderer.nodeOnScreen(i).y);
      const node = renderer.nodeOnScreen(i);
      assert.equal(renderer.hitLevelAt(node.x, node.y), i);
      assert.equal(node.state, i === 0 ? 'current' : 'locked');
      if (i) assert.equal(renderer.nodeOnScreen(i - 1).y - node.y, MAP_STEP);
      const chapter = Math.floor(i / CHAPTER_SIZE);
      assert.equal(renderer.page, chapter);
      requested.clear();
      sprites.length = ends.length = dashes.length = 0;
      renderer.render();
      assert.ok(sprites.includes(`map/scene-${chapter + 1}`));
      assert.ok(dashes.some(d => d.length === 2));
      assert.equal(ends.filter(([x, y]) => x === node.x && y === node.y).length, i === 0 ? 0 : 1);
      if (i === 499) assert.ok(ends.every(([, y]) => y >= node.y), '最后一关以上不画点线');
      assert.ok(requested.size <= 3 && [...requested].every(name =>
        Math.abs(Number(name.split('-')[1]) - chapter - 1) <= 1));
    }
    renderer.dragMap(dir * MAP_H);
    assert.equal(renderer.scroll, dir > 0 ? layout.minScroll : layout.maxScroll);
    assert.deepEqual(renderer.mapControls, controls);
  }
  renderer.endMapDrag();
  assert.equal(game.unlock, 1);
});

test('微信短屏和长屏聚焦当前关时，团子与票面留在手账内且不挡固定入口', () => {
  const { game, renderer } = makeRenderer();
  game.goLevels();
  renderer.update(.6, .6);
  for (const layout of [
    createMapLayout(667, MAP_H, 0, 667, 20, 667, 58),
    createMapLayout(667, MAP_H, -73, 740, -18, 707, 9),
  ]) {
    renderer.setMapLayout(layout);
    for (let i = 0; i < 500; i++) {
      game.unlock = i + 1;
      renderer.focusLevel(i);
      const { x, y, w, h } = renderer.nodeOnScreen(i);
      assert.ok(y - 41 >= layout.viewTop && y + h / 2 <= layout.footerTop);
      assert.ok(x - 63 >= 22 && x + w / 2 < renderer.mapControls.rank.x);
      assert.equal(renderer.hitLevelAt(x, y), i);
      assert.equal(renderer.page, Math.floor(i / CHAPTER_SIZE));
    }
  }
});

test('跨章双向渐变，快速拖过未载入场景保留上帧背景；减少动效无渐变或惯性', () => {
  for (const rendererType of [Renderer, ReducedMotionRenderer]) {
    const { game, renderer, ctx, sprites } = makeRenderer(undefined, { rendererType });
    game.goLevels();
    renderer.update(.6, .6);
    const scene = () => {
      sprites.length = 0;
      renderer.render();
      return sprites.filter(name => name.startsWith('map/scene-'));
    };
    ctx.hasSprite = () => true;
    renderer.beginMapDrag();
    renderer.dragMap(createMapLayout(667, MAP_H).centerY - renderer.nodeOnScreen(10).y - MAP_STEP / 2);
    for (const d of [1, -2]) {
      renderer.dragMap(d);
      assert.deepEqual(scene(), rendererType === Renderer ? ['map/scene-1', 'map/scene-2'] :
        [d > 0 ? 'map/scene-2' : 'map/scene-1']);
    }
    ctx.hasSprite = name => name === 'map/scene-1';
    renderer.dragMap(10 * CHAPTER_H);
    assert.deepEqual(scene(), ['map/scene-1']);
    ctx.hasSprite = () => true;
    assert.ok(scene().includes('map/scene-11'));
    for (const v of [900, -900]) {
      renderer.beginMapDrag();
      renderer.endMapDrag(v);
      const before = renderer.scroll;
      renderer.update(.016, .016);
      if (rendererType === Renderer) assert.ok((before - renderer.scroll) * v > 0);
      else assert.equal(renderer.scroll, before);
    }
    renderer.focusCurrent();
    for (let n = 0; n < 90; n++) renderer.update(.016, .016);
    assert.equal(renderer.scroll, createMapLayout(667, MAP_H).maxScroll);
  }
});

test('地图触摸：副指不抢拖动，抬手位移、按停和取消都不进关', () => {
  const { game, renderer } = makeRenderer();
  game.unlock = 31;
  game.goLevels();
  renderer.update(.6, .6);
  const touch = (x: number, y: number, id = 1) => ({ getID: () => id, getUILocation: () => ({ x, y: 667 - y }) });
  const view = Object.assign(new GameView(), { game, renderer }) as unknown as
    Record<'onTouch' | 'onTouchMove' | 'onTouchEnd' | 'onTouchCancel', (e: ReturnType<typeof touch>) => void>;
  const before = renderer.scroll;
  view.onTouch(touch(170, 212));
  view.onTouch(touch(150, 220, 2));
  view.onTouchMove(touch(150, 355, 2));
  assert.equal(renderer.scroll, before);
  view.onTouchMove(touch(170, 292));
  assert.equal(renderer.scroll, before - 80);
  view.onTouchCancel(touch(170, 292));
  renderer.update(.016, .016);
  assert.equal(renderer.scroll, before - 80);
  renderer.focusLevel(30);
  const n = renderer.nodeOnScreen(30);
  view.onTouch(touch(n.x, n.y + 30));
  view.onTouchEnd(touch(n.x, n.y));
  assert.equal(game.scene, 'levels');
  assert.equal(renderer.scroll, before + 30);
  const tap = touch(n.x, n.y - 30);
  view.onTouch(tap);
  view.onTouchEnd(tap);
  assert.equal(game.scene, 'levels');
  view.onTouch(tap);
  view.onTouchEnd(tap);
  assert.notEqual(game.scene, 'levels');
});

test('每日挑战在第 5 关解锁，排行榜入口不能绕过锁定', t => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '4');
  const { game, renderer, labels } = makeRenderer(storage);
  game.goRank('daily');
  renderer.render();
  assert.ok(labels.includes('第 5 关解锁'));
  const tapPlay = () => renderer.rank.onTap(DAILY_PLAY_BTN.x + 2, DAILY_PLAY_BTN.y + 2);
  const audio = t.mock.method(renderer.sfx, 'play');
  tapPlay();
  assert.equal(game.scene, 'rank');
  assert.deepEqual(audio.mock.calls.map(call => call.arguments[0]), ['gardenNo']);
  storage.setItem('tt_unlock', '5');
  tapPlay();
  assert.equal(game.scene, 'play');
  assert.equal(game.daily, true);
});

test('地图只在点到锁关节点时播放拒绝音，空白不响', t => {
  const { game, renderer } = makeRenderer();
  game.goLevels();
  const view = new GameView() as unknown as {
    game: ClawGame; renderer: InstanceType<typeof Renderer>; tapMapLevel(x: number, y: number): void;
  };
  view.game = game;
  view.renderer = renderer;
  const sound = t.mock.method(renderer.sfx, 'play');
  const locked = renderer.nodeOnScreen(game.unlock);
  view.tapMapLevel(locked.x, locked.y);
  view.tapMapLevel(0, locked.y);
  assert.deepEqual(sound.mock.calls.map(call => call.arguments[0]), ['gardenNo']);
});

test('暂停不补播，单消和二连有对应人声，同档轮换并保留连击数', t => {
  const { game, renderer } = makeRenderer();
  const effect = t.mock.method(renderer.sfx, 'play');
  const voice = t.mock.method(renderer.sfx, 'voice', () => true);
  game.startLevel(4);
  const merge = (mult: number) => renderer.onEvent({
    type: 'merge', pts: [], cx: 180, cy: 520, mult, first: false,
  });
  const animate = () => { for (let i = 0; i < 25; i++) renderer.update(0.05, 0.05); };
  merge(3);
  assert.equal(game.pause(), true);
  animate();
  assert.equal(effect.mock.calls.length, 0);
  assert.equal(voice.mock.calls.length, 0);
  game.resume();
  animate();
  assert.equal(effect.mock.calls.length, 0, '恢复不补播已跳过的反馈');
  for (const [mult, keys] of [[1, ['good', 'nice', 'cool']], [2, ['great', 'wonderful']],
    [3, ['excellent', 'fantastic']], [4, ['amazing', 'awesome']], [6, ['unbelievable', 'unstoppable']]] as const) {
    const before = voice.mock.callCount();
    for (let n = 0; n < 2; n++) {
      merge(mult);
      for (let i = 0; i < 9; i++) renderer.update(.05, .05);
      const key = voice.mock.calls.at(-1)?.arguments[0];
      assert.ok(keys.some(k => k === key));
      assert.equal(renderer['praise']?.en, key?.toUpperCase() + '!');
      if (mult > 1) assert.equal(renderer['praise']?.text, `连击 ×${mult}`);
      animate();
    }
    assert.equal(voice.mock.callCount(), before + 2);
    assert.notEqual(voice.mock.calls[before].arguments[0], voice.mock.calls[before + 1].arguments[0]);
  }
  assert.ok(!effect.mock.calls.some(call => call.arguments[0] === 'praise'));
});

test('精准、加时与过关按实际奖励播报，过关不被同帧精准覆盖', t => {
  const { game, renderer } = makeRenderer();
  t.after(() => renderer.stopRecurringSfx());
  const voice = t.mock.method(renderer.sfx, 'voice', () => true);
  game.startLevel(0);
  const hook = (n: number) => renderer.onEvent({ type: 'hookHit', item: game.items[0], precise: true, streak: n, preciseStreak: n });
  const advance = () => { for (let i = 0; i < 25; i++) renderer.update(.05, .05); };
  for (const n of [1, 2, 3, 4, 5]) { hook(n); advance(); }
  renderer.onEvent({ type: 'sfx', name: 'star' });
  advance();
  game.clearT = CONFIG.clearTime;
  renderer.onEvent({ type: 'clear' });
  hook(3);
  advance();
  assert.deepEqual(voice.mock.calls.map(call => call.arguments[0]), ['nice', 'excellent', 'amazing', 'cool', 'welldone']);
});

test('首次人声未加载时改播盖章音，不消耗下一次人声冷却', t => {
  const { game, renderer } = makeRenderer();
  const effect = t.mock.method(renderer.sfx, 'play');
  const voice = t.mock.method(renderer.sfx, 'voice', () => true);
  voice.mock.mockImplementationOnce(() => false);
  game.startLevel(4);
  for (const mult of [1, 2]) {
    renderer.onEvent({ type: 'merge', pts: [], cx: 180, cy: 520, mult });
    for (let i = 0; i < 10; i++) renderer.update(.05, .05);
  }
  assert.equal(voice.mock.callCount(), 2);
  assert.deepEqual(effect.mock.calls.filter(call => call.arguments[0] === 'praise').map(call => call.arguments[1]), [1]);
});

test('最后一格凑三时只播一次救场印章和专属音效，狂热优先', t => {
  for (const fever of [false, true]) {
    const { game, renderer, labels, sprites } = makeRenderer(undefined, { wireEvents: true });
    game.startLevel(4);
    game.beginPlay();
    renderer.update(0.02, 0.02);
    const effect = t.mock.method(renderer.sfx, 'play');
    if (fever) {
      game.combo = CONFIG.feverCombo - 1;
      game.comboT = CONFIG.comboWindow;
    }
    const ids = ['cat', 'cat', 'bear', 'bear', 'rabbit', 'strawberry', 'cat'] as const;
    for (const [i, id] of ids.entries()) {
      const it = new PondItem(id, 0, 0, 18);
      it.slotIdx = i;
      game.trayArrive(it);
    }
    for (let i = 0; i < 12; i++) renderer.update(0.05, 0.05);
    renderer.render();
    assert.equal(labels.filter(s => s === '漂亮救场！').length, fever ? 0 : 1);
    assert.equal(effect.mock.calls.filter(call => call.arguments[0] === 'praisePhew').length, fever ? 0 : 1);
    assert.ok(sprites.includes('dolls-tray/rabbit-happy'));
    if (fever) assert.ok(labels.includes('狂热时刻！'));
  }
});

test('失败卡给出一条具体建议，保留连胜告知、进度和复活说明', () => {
  for (const [reason, misses, tip] of [
    ['full', 3, '先补槽里成对的团子，凑三就能腾出空位'],
    ['hooks', 1, `抓到金钩牌能多出 ${CONFIG.starHooks} 钩`],
    ['time', 3, '试试在团子两侧亮起弧线时出钩'],
    ['time', 0, `连消 ${CONFIG.feverCombo} 组进入狂热，爪子收放更快`],
  ] as const) {
    const storage = new MemoryStorage();
    storage.setItem('tt_winstreak', '2');
    const { game, renderer, labels } = makeRenderer(storage);
    game.startLevel(reason === 'hooks' ? 6 : 4);
    game.beginPlay();
    game.hooksUsed = 12;
    game.missCount = misses;
    game['endFail'](reason);
    renderer.update(0.5, 0.5);
    renderer.render();
    assert.ok(labels.includes(tip), tip);
    assert.ok(labels.includes(game.failGap().text));
    assert.ok(labels.some(s => s.includes('2 连胜，放弃就会中断')));
    assert.ok(labels.some(s => s.startsWith('看广告')));
  }
});

test('最后一钩消除但未达成目标：进入失败结算后仍播放消除反馈', t => {
  const { game, renderer } = makeRenderer(undefined, { wireEvents: true });
  game.startLevel(6);
  game.intro = false;
  assert.equal(game.isHookLimited, true);
  game.hooksLeft = 0;
  const [first, second, last] = game.items.filter(it => it.typeId === 'cat');
  [first, second].forEach((it, i) => {
    it.state = 'tray';
    game.tray[i] = it;
  });
  last.state = 'hooked';
  Object.assign(game.claw, { state: 'RISE', grabbed: last, y: 300 });
  const effect = t.mock.method(renderer.sfx, 'play');
  const sounds = () => effect.mock.calls.map(call => call.arguments[0]);
  for (let i = 0; i < 120 && game.scene === 'play'; i++) {
    game.update(1 / 60);
    renderer.update(1 / 60, 1 / 60);
  }
  assert.equal(game.groupsDone, 1);
  assert.equal(game.scene, 'fail');
  assert.equal(game.failReason, 'hooks');
  assert.equal(game.paused, false);
  assert.ok(!sounds().includes('eliminate'), '结算开始早于消除动画的声音');
  for (let i = 0; i < 60; i++) renderer.update(1 / 60, 1 / 60);
  assert.equal(sounds().filter(name => name === 'eliminate').length, 1);
});

test('首次双规则关在两条规则都见过后仍显示联动提示', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_rules_seen', JSON.stringify(['ice', 'night']));
  const { game, renderer } = makeRenderer(storage);
  game.startLevel(80);
  assert.equal(game.ruleFirst, false);
  assert.ok(renderer.introLayout().rows.some(row => row.head === '双规则 · 首次联动'));
  game.startLevel(81);
  assert.ok(!renderer.introLayout().rows.some(row => row.head === '双规则 · 首次联动'));
});

test('模拟榜分享入口生成当前玩家卡；微信菜单与按钮复用同一张临时图片', async () => {
  const { game, renderer, friendHost, labels } = makeRenderer();
  game.goRank('friends');
  await friendHost.submitFriendProgress(24, 51);
  const sent: { title: string; imageUrl?: string }[] = [];
  const drawn: string[] = [];
  const images: CanvasImageSource[] = [];
  const logo = {} as CanvasImageSource;
  const cat = {} as CanvasImageSource;
  const ctx = new Proxy({
    fillText: (s: string) => drawn.push(s),
    drawImage: (img: CanvasImageSource) => images.push(img),
    measureText: (s: string) => ({ width: s.length * 16 }),
    createLinearGradient: () => ({ addColorStop() {} }),
  }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  }) as unknown as CanvasRenderingContext2D;
  let menu: (() => { title: string; imageUrl?: string }) | undefined;
  let imageVersion = 1;
  const share = new ShareCards({ wx: {
    createOffscreenCanvas: () => ({
      width: 0, height: 0, getContext: () => ctx, toTempFilePathSync: () => 'wxfile://card' + imageVersion + '.png',
    }),
    shareAppMessage: message => {
      if (imageVersion === 2 && message.imageUrl === 'wxfile://card1.png') throw new Error('expired');
      sent.push(message);
    },
    onShareAppMessage: callback => { menu = callback; },
    offShareAppMessage: () => { menu = undefined; },
  } }, name => ({ image: name === 'ui/home-logo' ? logo : cat, x: 20, y: 12, width: 250, height: 100 }));
  share.attachMenu(() => renderer.rank.shareCard());
  renderer.rank.onShare = card => share.share(card);
  renderer.render();
  assert.ok(labels.includes('本地模拟榜') && labels.includes('分享卡'));
  assert.deepEqual(drawn, [], '不在绘制普通排行榜帧时生成分享图片');
  const view = Object.assign(new GameView(), { game, renderer });
  const button = JSON.parse(view.renderGameToText()).buttons.rankShare;
  assert.equal(button.y, RANK_SHARE_BTN.y);
  renderer.rank.onTap(button.cx, button.cy);
  assert.match(sent[0].title, /模拟榜第 \d+ 名/);
  assert.equal(sent[0].imageUrl, 'wxfile://card1.png');
  assert.ok(drawn.includes('已解锁关卡 24 · 本地模拟排名'));
  assert.deepEqual(images, [logo, cat]);
  const calls = drawn.length;
  assert.deepEqual(menu?.(), sent[0]);
  assert.equal(drawn.length, calls);
  imageVersion = 2;
  share.share(renderer.rank.shareCard());
  assert.deepEqual(sent[1], { title: sent[0].title }, '临时文件失效时回退为文字');
  share.share(renderer.rank.shareCard());
  assert.equal(sent[2].imageUrl, 'wxfile://card2.png', '下一次分享重新生成图片');
  share.dispose();
  assert.equal(menu, undefined);
});

test('Weekly share shows how to unlock the tab until level 10 is cleared', async t => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '10');
  const { game, renderer, labels } = makeRenderer(storage);
  game.goRank('weekly');
  await renderer.rank.refresh();
  const share = t.mock.fn((card: ReturnType<typeof renderer.rank.shareCard>) => card);
  renderer.rank.onShare = share;
  const tapShare = () => renderer.rank.onTap(RANK_SHARE_BTN.x + 4, RANK_SHARE_BTN.y + 4);

  renderer.rank.render();
  assert.ok(labels.includes('分享卡'));
  assert.equal(tapShare(), true);
  const locked = share.mock.calls[0].arguments[0];
  assert.equal(locked.tag, '手账周赛 · 未解锁');
  assert.equal(locked.value, '10');
  assert.equal(locked.caption, '当前解锁关卡');
  assert.equal(locked.detail, '通过第 10 关解锁手账周赛');
  assert.ok(labels.includes(locked.detail));

  game.unlock = 11;
  assert.equal(tapShare(), true);
  const unlocked = share.mock.calls[1].arguments[0];
  assert.match(unlocked.value, /^#\d+$/);
  assert.equal(unlocked.tag, '手账周赛 · 模拟榜');
});

test('全服榜无配置、查询为空或失败时显示本人模拟排名，真实结果可替换模拟榜', async () => {
  const storage = new MemoryStorage();
  const { game, renderer, labels } = makeRenderer(storage);
  game.startLevel(0);
  game.score = 1200;
  game.timeLeft = 0;
  (game as unknown as { endWin(): void }).endWin();
  assert.equal(game.bestClearScore, 1200);
  assert.equal(new ClawGame({ storage }).bestClearScore, 1200);
  game.goRank('global');
  await renderer.rank.refresh();
  renderer.rank.render();
  assert.ok(labels.includes('本地模拟榜'));
  assert.ok(labels.some(label => label.endsWith('最高得分 1200')));
  assert.equal(renderer.rank.shareCard().tag, '全服榜 · 模拟榜');
  labels.length = 0;
  renderer.rank.loadGlobal = async () => ({
    rows: [
      { name: '玩家 ABC123', score: 7000, rank: 1, isSelf: false },
      { name: '玩家 DEF456', score: 7000, rank: 1, isSelf: false },
    ],
    self: { score: 1200, rank: 32 },
  });
  await renderer.rank.refresh();
  renderer.rank.render();
  assert.ok(labels.includes('我的排名：第 32 名 · 最高得分 1200'));
  assert.equal(labels.filter(label => label === '1').length, 2);
  assert.equal(renderer.rank.shareCard().value, '#32');
  assert.ok(!labels.includes('本地模拟榜'));
  for (const emptyOrFailed of [
    async () => ({ rows: [], self: null }),
    async () => { throw new Error('offline'); },
  ]) {
    labels.length = 0;
    renderer.rank.loadGlobal = emptyOrFailed;
    await renderer.rank.refresh();
    renderer.rank.render();
    assert.ok(labels.includes('本地模拟榜'));
    assert.ok(labels.some(label => label.endsWith('最高得分 1200')));
    assert.equal(renderer.rank.shareCard().tag, '全服榜 · 模拟榜');
  }
  assert.ok(labels.includes('加载失败，点击重试'));
  renderer.rank.loadGlobal = async () => ({ rows: [{ name: '恢复', score: 7000, rank: 1, isSelf: false }], self: null });
  assert.equal(renderer.rank.onTap(RANK_RETRY_BTN.x + 2, RANK_RETRY_BTN.y + 2), true);
  await Promise.resolve();
  labels.length = 0;
  renderer.rank.render();
  assert.ok(labels.includes('恢复'));
  assert.ok(!labels.includes('加载失败，点击重试'));
});

test('平台不能生成图片时仍分享文字；网页无 API 时给出提示', () => {
  const sent: { title: string; imageUrl?: string }[] = [];
  const { renderer } = makeRenderer();
  const card = renderer.rank.shareCard();
  const share = new ShareCards({
    wx: { createCanvas: () => { throw new Error('not supported'); }, shareAppMessage: msg => sent.push(msg) },
  });
  assert.equal(share.share(card), true);
  assert.deepEqual(sent, [{ title: card.title }]);
  const notes: string[] = [];
  assert.equal(new ShareCards({}).share(card, text => notes.push(text)), false);
  assert.deepEqual(notes, ['当前环境暂不支持分享']);
});

test('main menu shows the current game name', () => {
  const { renderer, labels } = makeRenderer();
  renderer.render();
  assert.ok(labels.includes('团子抓抓乐'));
});

test('home draws the floating-island scene with single CTA, top-left mute badge, and opens levels after its cue', () => {
  const { game, renderer, labels, sprites } = makeRenderer();
  renderer.setHomeMuteTop(48);
  assert.equal(renderer.muteRect?.x, HOME_MUTE.x);
  assert.equal(renderer.muteRect?.y, 26);
  renderer.render();
  assert.ok(labels.includes('开始游戏'));
  assert.equal(HOME_SHORTCUTS.length, 0);
  assert.ok(sprites.includes('bg/home-island'));
  assert.ok(sprites.includes('ui/home-logo'));
  assert.ok(sprites.includes('ui/home-ribbon'));
  assert.ok(sprites.includes('ui/home-cta-btn'));
  assert.ok(sprites.includes('ui/home-prog-pill'));
  assert.equal(renderer.beginHomeStart(), true);
  renderer.advanceHome(HOME_START_TIME * 0.75);
  assert.equal(game.scene, 'menu');
  assert.equal(renderer.beginHomeStart(), true);
  renderer.advanceHome(HOME_START_TIME * 0.25 + 0.001);
  assert.equal(game.scene, 'levels');
});

test('home retains menu backdrop for sign modal and returns to menu when hub subscenes close', () => {
  const storage = new MemoryStorage();
  const { game, renderer, labels, sprites } = makeRenderer(storage);
  assert.equal(HOME_SHORTCUTS.length, 0);
  assert.equal(game.gardenOpen, false);

  // 从首页打开签到：背景仍保持首页浮岛（不闪切选关页），关闭后原路回到首页
  game.goSign();
  assert.equal(game.hubReturnScene, 'menu');
  assert.equal(renderer.muteRect?.y, HOME_MUTE.y);
  sprites.length = 0;
  labels.length = 0;
  renderer.render();
  assert.ok(sprites.includes('bg/home-island'), '首页打开签到弹窗时应保留首页浮岛背景');
  assert.ok(labels.includes('每日签到'));
  game.leaveHubSubscene();
  assert.equal(game.scene, 'menu');

  // 从首页打开排行榜，返回后原路回首页
  game.goRank('friends');
  assert.equal(game.hubReturnScene, 'menu');
  renderer.leaveRank();
  assert.equal(game.scene, 'menu');

  // 通关第 1 关开放乐园后，从首页进乐园点返回也原路回首页；从选关页进乐园点返回仍回选关页
  game.unlock = 2;
  assert.equal(game.gardenOpen, true);
  game.goGarden();
  tapGarden(renderer.garden, 'gardenBack');
  assert.equal(game.scene, 'menu');

  game.goLevels();
  game.goGarden();
  tapGarden(renderer.garden, 'gardenBack');
  assert.equal(game.scene, 'levels');
});

test('home renders top-left macaron mute sprite when loaded and moves its fallback badge cleanly', t => {
  const { ctx, renderer, sprites } = makeRenderer();
  const geometry = t.mock.method(ctx, 'drawStaticGraphics');
  renderer.render();
  renderer.setHomeMuteTop(48);
  renderer.render();
  renderer.sfx.toggleMute();
  renderer.render();
  const badges = geometry.mock.calls.filter(call => String(call.arguments[0]).startsWith('home-mute-'));
  assert.deepEqual(badges.map(call => call.arguments[0]), ['home-mute-on', 'home-mute-on', 'home-mute-off']);
  assert.equal(badges[0].arguments[1], badges[1].arguments[1]);
  assert.equal(Number(badges[1].arguments[3]) - Number(badges[0].arguments[3]), 26 - HOME_MUTE.y);
  assert.equal(renderer.muteRect?.y, 26);
  assert.ok(renderer.profileHomeButton.y >= 633);
  renderer.setHomeMuteTop(136);
  assert.equal(renderer.muteRect?.y, 34);
  ctx.hasSprite = name => name.startsWith('ui/home-mute-');
  sprites.length = 0;
  renderer.render();
  assert.ok(sprites.includes('ui/home-mute-off'));
  renderer.setHomeMuteTop(null);
  assert.equal(renderer.muteRect?.y, HOME_MUTE.y);
});

test('loading draws from initial progress, advances monotonically, and hands off only once at 100%', () => {
  const { ctx, labels, sprites } = makeRenderer();
  const loading = new HomeLoadingState();
  const artwork = new HomeView(ctx);
  artwork.drawLoading(loading, 1, 0);
  assert.ok(labels.includes('0%'));
  assert.ok(sprites.includes('bg/home-island'));
  assert.ok(sprites.includes('ui/home-claw-loading'));
  assert.ok(sprites.includes('ui/home-load-dock'));
  assert.ok(sprites.includes('ui/home-drop-paw'));
  loading.progress(0.6);
  assert.equal(loading.tick(1), false);
  loading.progress(0.2);
  assert.equal(loading.displayed, 0.6);
  artwork.drawLoading(loading, 1, 0, undefined, 26);
  assert.ok(sprites.includes('ui/home-load-fill'));
  loading.finish();
  assert.equal(loading.tick(HOME_RELEASE_TIME / 2), false);
  assert.equal(loading.handoff, -1);
  assert.ok(loading.displayed < 1);
  assert.equal(loading.tick(HOME_RELEASE_TIME / 2), false);
  artwork.drawLoading(loading, 1, 0);
  assert.ok(labels.includes('100%'));
  assert.equal(loading.tick(HOME_HANDOFF_TIME / 2), false);
  loading.finish();
  assert.equal(loading.tick(HOME_HANDOFF_TIME / 2), true);
});

test('晴空热气球在进度停滞与首页空闲时持续运动，交接不重置相位，减少动态效果时静止', () => {
  const { ctx, game, renderer } = makeRenderer();
  const loading = new HomeLoadingState(0.3);
  const home = new HomeView(ctx);
  const positions = new Map<string, number[]>();
  let position: number[] = [];
  ctx.translate = (x, y) => { position = [x, y]; };
  ctx.sprite = name => { if (!positions.has(name)) positions.set(name, position); };
  function sample(draw: () => void) {
    positions.clear();
    draw();
    return ['balloon', 'claw-loading', 'kitten', 'bunny', 'tiger', 'donut', 'berry'].map(name => {
      const point = positions.get(`ui/home-${name}`);
      assert.ok(point, name);
      return point;
    });
  }
  const frame = () => sample(() => renderer.drawHomeHandoff(loading, home));
  const initial = frame();
  loading.tick(0.75);
  frame().forEach((point, i) => assert.notDeepEqual(point, initial[i]));
  assert.equal(loading.displayed, 0.3);
  loading.tick(3.25);
  assert.deepEqual(frame(), initial);
  loading.finish();
  loading.tick(HOME_RELEASE_TIME);
  loading.tick(HOME_HANDOFF_TIME - 0.01);
  const last = frame();
  assert.equal(loading.tick(0.01), true);
  assert.deepEqual(sample(() => renderer.render()), last);
  for (let i = 0; i < 30; i++) {
    game.step(1 / 30);
    renderer.advanceHome(1 / 30);
    renderer.update(1 / 30, 1 / 30);
    renderer.renderIfNeeded();
  }
  game.step(1 / 30);
  renderer.advanceHome(1 / 30);
  sample(() => renderer.renderIfNeeded()).forEach((point, i) => assert.notDeepEqual(point, last[i]));
  const reduced = new ReducedHomeView(ctx);
  const still = (time: number) => {
    positions.clear();
    reduced.drawMenu(time, 1, 0, -1);
    return new Map(positions);
  };
  assert.deepEqual(still(0), still(1));
});

test('failed loading does not complete, hides percentage, and renders retry CTA', () => {
  const { ctx, labels, sprites } = makeRenderer();
  const loading = new HomeLoadingState();
  loading.fail();
  loading.progress(0.7);
  loading.finish();
  assert.equal(loading.tick(2), false);
  assert.equal(loading.target, 0);
  assert.equal(loading.release, -1);
  assert.equal(loading.handoff, -1);
  new HomeView(ctx).drawLoading(loading, 1, 0);
  assert.ok(labels.includes('游戏素材加载失败，请检查网络后重试'));
  assert.ok(labels.includes(HOME_RETRY.label));
  assert.ok(sprites.includes('bg/home-island'));
  assert.ok(sprites.includes('ui/home-claw-loading'));
  assert.ok(!labels.some(label => label.endsWith('%')));
});

test('loading and gameplay cover tall-screen edges without enlarging gameplay artwork', () => {
  const { ctx, game, renderer, sprites } = makeRenderer();
  const bounds = { screenTop: -73, screenBottom: 740 };
  const home = new HomeView(ctx);
  ctx.hasSprite = name => name.startsWith('bg/home-') || name === 'ui/shell-play-board-beach';
  const sized = ctx.spriteSized;
  const edges: [string, number, number][] = [];
  ctx.spriteSized = (key, w, h) => { edges.push([key, w, h]); };
  for (const extra of [0, 42, 73, 83, 110, 180]) {
    edges.length = 0;
    home.setScreenBounds({ screenTop: -extra, screenBottom: 667 + extra });
    home.drawLoading(new HomeLoadingState(), 1, 0);
    assert.deepEqual(edges.map(e => e[0]), extra ? ['bg/home-sky', 'bg/home-clouds'] : []);
    for (const [, w, h] of edges) {
      assert.ok(h >= extra + 12 && w >= 375);
      assert.ok(Math.abs(w / h - 84 / 35) < 1e-6);
    }
    assert.ok(sprites.includes('bg/home-island'));
  }
  ctx.spriteSized = sized;

  const bleed: number[][] = [];
  ctx.drawStaticGraphics = (key, draw) => {
    if (!key.startsWith('paper-bleed-')) return;
    const fillRect = ctx.fillRect;
    ctx.fillRect = (x, y, w, h) => bleed.push([x, y, w, h]);
    draw();
    ctx.fillRect = fillRect;
  };
  game.startLevel(0);
  renderer.render();
  assert.deepEqual(bleed, []);
  renderer.setMapLayout(createMapLayout(667, MAP_H, bounds.screenTop, bounds.screenBottom));
  sprites.length = 0;
  renderer.render();
  assert.deepEqual(bleed, [[0, -73, 375, 83], [0, 657, 375, 83]]);
  assert.deepEqual(sprites.filter(name => name.startsWith('ui/shell-play-')), ['ui/shell-play-board-beach']);
});

test('each tall scene submits its full backdrop and existing modal scrims', () => {
  const { W, H } = CONFIG;
  const top = -73, bottom = H + 73;
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  const cases = {
    menu: 'bg/home-island', sign: 'bg/home-island',
    levels: 'map/scene-1', prep: 'map/scene-1', piggy: 'map/scene-1',
    play: 'gameplay', win: 'gameplay', fail: 'gameplay',
    garden: 'bg/paper', rank: 'ui/shell-rank-backdrop',
    codex: 'ui/shell-collection-codex-board', stickers: 'ui/shell-collection-album-board',
    shop: 'ui/shell-collection-shop-board',
  } satisfies Record<ClawGame['scene'], string>;

  const check = (
    scene: ClawGame['scene'], backdrop: string, options: {
      setup?: (game: ClawGame, renderer: Renderer) => void;
      scrim?: 'full' | 'settled';
      fallback?: boolean;
    } = {},
  ) => {
    const { ctx, game, renderer } = makeRenderer();
    game.startLevel(0);
    game.intro = false;
    game.scene = scene;
    game.hubReturnScene = 'menu';
    game.shopFrom = 'hub';
    if (scene === 'win') renderer.skipWinAnimation();
    options.setup?.(game, renderer);
    renderer.setMapLayout(createMapLayout(H, MAP_H, top, bottom));
    const rects: number[][] = [];
    const surfaces: number[][] = [];
    let x = 0, y = 0;
    const stack: number[][] = [];
    ctx.save = () => { stack.push([x, y]); };
    ctx.restore = () => { [x, y] = stack.pop()!; };
    ctx.translate = (dx, dy) => { x += dx; y += dy; };
    ctx.fillRect = (left, t, w, h) => { rects.push([x + left, y + t, w, h]); };
    ctx.drawStaticGraphics = (_key, draw) => { draw(); };
    ctx.hasSprite = name => !options.fallback || name !== backdrop;
    ctx.sprite = name => {
      if (name !== backdrop) return;
      const { w, h, rasterScale } = manifest.sprites[name];
      const width = w / rasterScale - 28, height = h / rasterScale - 28;
      surfaces.push([x - width / 2, y - height / 2, width, height]);
    };
    ctx.spriteSized = (name, w, h) => {
      if (name === backdrop || name === 'bg/home-sky' || name === 'bg/home-clouds' || (options.fallback && name === 'bg/paper'))
        surfaces.push([x - w / 2, y - h / 2, w, h]);
    };
    ctx.spriteAt = name => {
      if (name === 'bg/home-island' && name === backdrop) {
        const { left, top, w, h } = manifest.sprites[name];
        surfaces.push([x + left, y + top, w / manifest.scale, h / manifest.scale]);
      }
    };
    renderer.render();
    const full = [0, top, W, bottom - top];
    if (backdrop === 'gameplay') {
      assert.ok(rects.some(r => r.join() === [0, top, W, 10 - top].join()), scene);
      assert.ok(rects.some(r => r.join() === [0, H - 10, W, bottom - H + 10].join()), scene);
    } else if (backdrop === 'bg/home-island') {
      const edge = W * 35 / 84;
      assert.deepEqual(surfaces, [[0, 0, W, H], [0, 12 - edge, W, edge], [0, H - 12, W, edge]], scene);
    } else if (backdrop === 'map/scene-1') {
      const { viewTop, footerTop } = createMapLayout(H, MAP_H, top, bottom);
      assert.ok(rects.some(r => r.join() === full.join()), '手账条纹铺满长屏');
      assert.deepEqual(surfaces, options.fallback ? [] : [[21.5, viewTop, 332, footerTop - viewTop]], scene);
    } else if (options.fallback && backdrop === 'ui/shell-rank-backdrop') {
      assert.ok(rects.some(r => r.join() === full.join()), scene);
    } else {
      assert.equal(surfaces.length, 1, scene);
      const [left, t, w, h] = surfaces[0];
      assert.ok(left <= 0 && left + w >= W && t <= top && t + h >= bottom, scene);
    }
    if (options.scrim === 'full') {
      const count = rects.filter(r => r.join() === full.join()).length;
      assert.equal(count, backdrop === 'map/scene-1' ? 2 : 1, `${scene} scrim`);
    } else if (options.scrim === 'settled') {
      assert.ok(rects.some(r => r.join() === [0, top, W, -top].join()));
      assert.ok(rects.some(r => r.join() === [0, H, W, bottom - H].join()));
    }
  };

  for (const scene of Object.keys(cases) as Array<keyof typeof cases>) {
    const scrim = scene === 'win' ? 'settled' :
      scene === 'sign' || scene === 'fail' || scene === 'prep' || scene === 'piggy' ? 'full' : undefined;
    check(scene, cases[scene], { scrim });
  }
  check('menu', cases.menu, {
    setup: (_game, renderer) => {
      renderer.profile = { nickname: '测试玩家', avatar: null, avatarId: 'cat', starterAvatarId: 'cat', nameSource: 'random' };
      renderer.profileOpen = true;
    },
    scrim: 'full',
  });
  check('sign', cases.levels, { setup: game => { game.hubReturnScene = 'levels'; }, scrim: 'full' });
  check('levels', cases.levels, { fallback: true });
  check('shop', 'ui/shell-collection-shop-board', { setup: game => { game.shopFrom = 'win'; } });
  check('play', 'gameplay', { setup: game => { game.paused = true; }, scrim: 'full' });
  check('play', 'gameplay', { setup: (_game, renderer) => { renderer.openPropPopup('power', 1); }, scrim: 'full' });
  check('codex', cases.codex, { fallback: true });
  check('rank', cases.rank, { fallback: true });
});

test('WeChat capsule and tall-screen safe spaces keep interactive controls unobstructed on all pages', () => {
  const { game, renderer } = makeRenderer();
  const overlapsCapsule = (r: { x: number; y: number; w: number; h: number }, capBottom: number) =>
    r.x + r.w > 277 && r.x < 368 && r.y < capBottom && r.y + r.h > capBottom - 32;

  // 1) 16:9 微信短屏（胶囊位于 x: 277..368, y: 26..58）：小卖部/图鉴/贴纸册/乐园/排行榜顶栏控件均完全避让胶囊
  const capShort = 58;
  renderer.setHomeMuteTop(capShort);
  renderer.setMapLayout(createMapLayout(667, MAP_H, 0, 667, 20, 667, capShort));
  for (const scene of ['shop', 'codex', 'stickers', 'garden', 'rank'] as const) {
    game.scene = scene;
    const mute = renderer.muteRect;
    assert.ok(mute, `${scene} mute button present`);
    assert.equal(overlapsCapsule(mute, capShort), false, `${scene} mute clears short-screen WeChat capsule`);
  }
  game.scene = 'garden';
  checkGardenHeader(renderer, capShort);

  // 2) iPhone 全面屏（screenTop=-73, screenBottom=740, safeTop=-17, safeBottom=708, capsuleBottom=9）：
  // 首页静音章上提至灵动岛下方，资料按钮避开 Home 指示条，乐园顶栏各入口仍可独立点击。
  const capTall = 9;
  renderer.setMapLayout(createMapLayout(667, MAP_H, -73, 740, -17, 708, capTall));
  renderer.setHomeMuteTop(capTall);
  game.scene = 'menu';
  const homeMute = renderer.muteRect!;
  assert.ok(homeMute.y >= -17 + 6 && homeMute.y < 0, 'tall-screen home mute aligns with capsule below Dynamic Island');
  const prof = renderer.profileHomeButton;
  assert.ok(prof.y > PROFILE_BTN.home.y && prof.y + prof.h < 708 - 16, 'profile button breathes cleanly above Home Indicator');
  game.scene = 'garden';
  checkGardenHeader(renderer, capTall);
});

test('loading morphs the dock smoothly into the single hero CTA and progress pill at handoff endpoint', () => {
  const { ctx, labels, sprites } = makeRenderer();
  const loading = new HomeLoadingState(0.3);
  assert.equal(loading.displayed, 0.3);
  const artwork = new HomeView(ctx);
  loading.finish();
  loading.tick(HOME_RELEASE_TIME);
  const almostDone = HOME_HANDOFF_TIME - 0.01;
  assert.equal(loading.tick(almostDone), false);
  assert.ok(loading.handoff < 1);

  artwork.drawLoading(loading, 12, 8);
  assert.ok(labels.includes('开始游戏'));
  assert.ok(sprites.includes('ui/home-cta-btn'));
  assert.ok(sprites.includes('ui/home-star-3d'));
  assert.ok(labels.includes('已解锁 第 12 关') && labels.includes('8'));
  assert.equal(loading.tick(0.02), true);
});

test('loading celebrates completion with island cheer sparkles before settling into the home state', t => {
  const { ctx, labels, sprites } = makeRenderer();
  const geometry = t.mock.method(ctx, 'drawStaticGraphics');
  const loading = new HomeLoadingState();
  const artwork = new HomeView(ctx);
  artwork.drawLoading(loading, 1, 0);
  assert.ok(!geometry.mock.calls.some(call => call.arguments[0] === 'loading-cheer'));
  assert.ok(sprites.includes('ui/home-claw-loading'));
  loading.finish();
  loading.tick(HOME_RELEASE_TIME);
  sprites.length = 0;
  loading.tick(HOME_HANDOFF_TIME * 0.15);
  artwork.drawLoading(loading, 1, 0);
  assert.ok(labels.includes('100%'));
  assert.ok(sprites.includes('bg/home-island'));
  assert.ok(geometry.mock.calls.some(call => call.arguments[0] === 'loading-cheer'));
  labels.length = 0;
  sprites.length = 0;
  loading.tick(HOME_HANDOFF_TIME * 0.65);
  artwork.drawLoading(loading, 1, 0);
  assert.ok(sprites.includes('bg/home-island'));
  assert.ok(sprites.includes('ui/home-cta-btn'));
  assert.ok(labels.includes('开始游戏'));
  assert.ok(labels.includes('第 1 章 · 治愈浮岛开启啦'));
});

test('乐园地图展示订单，独立工坊支持合成与入住，园区保留购买、盖楼和指南', () => {
  const storage = new WeChatStorage();
  const { game, renderer, labels } = makeRenderer(storage);
  game.goGarden();
  renderer.update(1 / 60, 1 / 60);
  const garden = renderer.garden;
  const view = Object.assign(new GameView(), { game, renderer });
  const buttons = () => JSON.parse(view.renderGameToText()).buttons;
  const tap = (x: number, y: number) => { garden.touchStart(x, y, 1); garden.touchEnd(1); };
  const tapButton = (name: string) => { const { cx, cy } = buttons()[name]; tap(cx, cy); };
  const draw = (...expected: string[]) => {
    labels.length = 0;
    garden.draw();
    for (const name of expected) assert.ok(labels.includes(name), name);
  };
  draw('团子小岛', '合成工坊', '去合成', '0 / 4 位');
  assert.equal(buttons().gardenBasket, undefined);
  assert.ok(labels.some(text => text.startsWith('订单 · Lv')));
  // 地图上的空白处不能误触工坊或消耗篮子里的团子。
  const workshop = garden.controls.gardenWorkshopIsland;
  tap(workshop.x - 2, workshop.y + workshop.h / 2);
  assert.ok(buttons().gardenSummary);
  assert.equal(game.gardenBasket.length, 3);
  const coins = game.coins;
  storage.setItem('tt_garden', JSON.stringify({ ...JSON.parse(storage.getItem('tt_garden')!), pending: 24 }));
  draw('+24 领取');
  tapButton('gardenCoin');
  assert.equal(game.coins, coins + 24);
  assert.equal(buttons().gardenCoin, undefined);
  tapButton('gardenSummary');
  draw('草丛旁合成可开格', '篮子  3 / 40');
  tapButton('gardenBasket');
  tapButton('gardenDoll_0');
  draw('入住小岛', '草莓花园   ·   0/4 位');
  assert.equal(buttons().mute, undefined);
  assert.equal(buttons().gardenPlay, undefined);
  tapButton('gardenResidenceClose');
  assert.ok(buttons().gardenPlay);
  tapButton('gardenDoll_0');
  tapButton('gardenResidence_strawberry');
  assert.equal(game.gardenZone('strawberry').residents.length, 1);
  // 首位居民入住会弹出庆祝卡，收起后继续原流程。
  draw('第一位居民入住啦！');
  tapButton('gardenCelebrateClose');
  tapButton('gardenMap');
  tapButton('gardenZone_strawberry');
  draw('草莓花园', '摆设施', '园区容量 1/4');
  game.coins = 0;
  tapButton('gardenFacility_0');
  assert.equal(game.gardenZone('strawberry').capacity, 4);
  game.coins = 1000;
  tapButton('gardenFacility_0');
  assert.equal(game.gardenZone('strawberry').capacity, 8);
  renderer.render();
  assert.ok(labels.includes('摆好了藤蔓秋千！'));
  tapButton('gardenApartment');
  draw('团子公寓', '未开放');
  tapButton('gardenUnlock');
  assert.equal(game.gardenZone('apartment').floors, 1);
  garden.update(.5);
  tapButton('gardenBuild');
  draw('第 2 层 · 甜品店');
  tapButton('gardenMap');
  tapButton('gardenZone_apartment');
  draw('团子公寓', '第 2 层 · 甜品店');
  tapButton('gardenBack');
  tapButton('gardenWorkshopIsland');
  draw('合成工坊', '明星团子展示台');
  tapButton('gardenGuide');
  draw('玩法循环', '增加容量、产金币');
});

test('乐园地图、园区和房间的主按钮在四个页签上方，图鉴关闭后回到原页', () => {
  const { game, renderer, view, tapRect, labels } = makePropView();
  game.goGarden();
  game.coins = 1000;
  assert.ok(game.gardenUnlockZone('apartment'));
  const frame = () => renderer.update(1 / 60, 1 / 60);
  frame();
  const garden = renderer.garden;
  const checkNavigation = (title: string) => {
    labels.length = 0;
    garden.draw();
    assert.ok(labels.includes(title), title);
    const c = garden.controls;
    const tabs = [c.gardenMap, c.gardenWorkshop, c.gardenApartment, c.gardenCodex];
    assert.deepEqual(tabs.map(b => b.label), ['地图', '工坊', '公寓', '图鉴']);
    if (title === '团子小岛') assert.equal(c.gardenFacilities, undefined);
    else assert.ok(c.gardenFacilities && !overlap(c.gardenFacilities, c.gardenPlay));
    tabs.forEach((b, i) => {
      assert.ok(c.gardenPlay.y + c.gardenPlay.h <= b.y && b.y + b.h <= CONFIG.H, b.label);
      if (c.gardenFacilities) assert.ok(!overlap(c.gardenFacilities, b), `摆设施与${b.label}分别可点`);
      if (i > 0) assert.ok(tabs[i - 1].x + tabs[i - 1].w <= b.x, b.label);
    });
  };
  checkNavigation('团子小岛');
  tapRect(garden.controls.gardenZone_strawberry);
  checkNavigation('草莓花园');
  tapRect(garden.controls.gardenApartment);
  checkNavigation('团子公寓');
  tapRect(garden.controls.gardenFloor_0);
  checkNavigation('卧室');
  tapRect(garden.controls.gardenCodex);
  frame();
  assert.equal(game.scene, 'codex');
  assert.equal(game.codexFrom, 'garden');
  tapRect(JSON.parse(view.renderGameToText()).buttons.codexBack);
  frame();
  assert.equal(game.scene, 'garden');
  checkNavigation('卧室');
  tapRect(garden.controls.gardenBack);
  assert.ok(garden.controls.gardenFloor_0);
});

test('小岛日记支持答错重试、跨日拍照与邀请常住，旧照片可回看，主线和工坊不受影响', () => {
  let day = '2026-12-22';
  const store = new WeChatStorage();
  const { game, renderer, labels } = makeRenderer(store, { today: () => day });
  game.goGarden();
  renderer.update(.01, .01);
  const { garden } = renderer;
  const stable = () => ['tt_garden','tt_garden_wheel','tt_daily','tt_coins','tt_props2','tt_unlock','tt_stars','tt_winstreak','tt_rank_v1']
    .map(key => store.getItem(key));
  const before = stable();
  const tap = (key: string) => {
    tapGarden(garden, key);
    labels.length = 0;
    garden.draw();
  };
  tap('gardenLife');
  assert.equal(garden.controls.gardenPlay, undefined);
  assert.equal(garden.controls.gardenWorkshop, undefined);
  tap('lifeAlbum');
  assert.ok(garden.controls.lifeVisit);
  tap('lifeVisit');
  const { life } = garden.journal;
  const first = life.visit(['strawberry']);
  assert.equal(first.id, 'rabbit');
  assert.equal(garden.controls.lifeChoice1.label, '送一枚花环');
  tap('lifeChoice1');
  assert.ok(labels.includes(first.hint));
  assert.equal(garden.controls.lifePhoto, undefined);
  tap('lifeChoice0');
  assert.ok(labels.includes(first.story));
  tap('lifePhoto');
  assert.equal(life.trust(first.id), 1);
  assert.equal(garden.controls.lifePhoto, undefined);
  assert.equal(garden.controls.lifeInvite, undefined);
  tap('lifeHome'); tap('lifeVisit');
  assert.ok(garden.controls.lifePhotos);
  day = '2026-12-23';
  renderer.update(.02, .02);
  assert.equal(garden.journal.state.event?.day, day);
  assert.ok(garden.controls.lifeChoice0 && garden.controls.lifeChoice1);
  tap('lifeChoice0');
  if (!garden.controls.lifePhoto) tap('lifeChoice1');
  tap('lifePhoto'); tap('lifeInvite');
  assert.deepEqual(life.guests, [first.id]);
  assert.equal(garden.controls.lifeInvite, undefined);
  tap('lifePhotos');
  assert.equal(life.photos.length, 2);
  assert.ok(labels.includes(life.photos[0].story));
  tap('lifeOlder');
  assert.ok(labels.includes(first.story));
  tap('lifeNewer');
  assert.ok(labels.includes(life.photos[0].story));
  tap('gardenBack'); tap('gardenBack'); tap('gardenZone_strawberry');
  assert.ok(labels.some(label => label.endsWith('嘉宾')));
  assert.equal(game.gardenResidents.length, 0);
  assert.deepEqual(stable(), before);
  tap('gardenWorkshop');
  assert.ok(garden.controls.gardenMerge && garden.controls.gardenBasket);
  assert.equal(garden.controls.gardenLife, undefined);
});

test('居民手册按真实住户换位和搬家，保留岗位、住户编号、等级与工坊物品', () => {
  const store = new MemoryStorage();
  store.setItem('tt_garden', JSON.stringify({
    visited: true, landmarks: [0], slots: [{ id: 'pig', tier: 2 }], basket: [{ id: 'rabbit', tier: 1 }],
    zones: {
      strawberry: { open: true, residents: [{ id: 'cat', tier: 3 }] },
      apartment: { open: true, floors: 1, residents: ['bear', 'sheep', 'pig', 'rabbit'].map(id => ({ id, tier: 2 })) },
    },
  }));
  const { game, renderer } = makeRenderer(store);
  game.goGarden();
  renderer.update(.01, .01);
  const { garden } = renderer;
  const tap = (key: string) => tapGarden(garden, key);
  const [cat, bear] = game.gardenResidents;
  assert.ok(game.assignResident(0, cat.key));
  const stable = () => ({
    slots: game.gardenBoard.slots, basket: game.gardenBoard.basket, open: game.gardenBoard.open,
    rate: game.gardenRate, coins: game.coins, staff: game.landmarkStaff(0),
    residents: game.gardenResidents.map(r => [r.key, r.doll.id, r.doll.tier].join('/')).sort(),
  });
  const before = stable();
  tap('gardenLife'); tap('lifeResidents'); tap('resident_0');
  assert.equal(garden.controls.move_apartment, undefined);
  assert.equal(garden.controls.move_spring, undefined);
  tap('swap_apartment'); tap('resident_0');
  assert.equal(game.gardenZone('apartment').residents[0].uid, cat.key);
  assert.equal(game.gardenZone('strawberry').residents[0].uid, bear.key);
  tap('resident_1'); tap('move_strawberry');
  assert.equal(game.gardenZone('strawberry').residents[1].uid, cat.key);
  assert.deepEqual(stable(), before);
});

test('已摆放的秋千、摩天轮、野餐角和温泉可重复互动，不扣款或改变团子库存', t => {
  const store = new MemoryStorage();
  const residents = DOLL_IDS.slice(0, 10).map(id => ({ id, tier: 1 }));
  store.setItem('tt_garden', JSON.stringify({
    visited: true, basket: [{ id: 'cat', tier: 2 }], zones: {
      strawberry: { open: true, facilities: [0, 1, 2], residents },
      spring: { open: true, facilities: [0], residents: [{ id: 'bear', tier: 2 }] },
    },
  }));
  const { game, renderer, labels, sprites } = makeRenderer(store);
  game.goGarden();
  renderer.update(.01, .01);
  const { garden } = renderer;
  const burst = t.mock.method(renderer, 'burst', () => {});
  const before = [game.coins, store.getItem('tt_garden'), store.getItem('tt_garden_wheel')];
  for (const [zone, actions] of [['strawberry', ['荡秋千', '转一圈', '来野餐']], ['spring', ['泡个温泉']]] as const) {
    tapGarden(garden, 'gardenZone_' + zone);
    actions.forEach((action, i) => {
      for (let times = 0; times < 2; times++) {
        const count = burst.mock.callCount();
        tapGarden(garden, 'gardenFacility_' + i);
        garden.update(.5);
        labels.length = sprites.length = 0;
        garden.draw();
        assert.ok(labels.includes(action), action);
        assert.ok(burst.mock.callCount() > count);
        assert.equal(garden.party.active, false);
        assert.ok(sprites.includes('park/' + zone + '-' + i));
        assert.deepEqual([game.coins, store.getItem('tt_garden'), store.getItem('tt_garden_wheel')], before);
      }
    });
    tapGarden(garden, 'gardenMap');
  }
});

test('微信短屏上日记、访客选择和居民管理的按钮均在屏内，避开静音、胶囊与其他入口', () => {
  for (const bottom of [58, 70]) {
    const store = new MemoryStorage();
    store.setItem('tt_garden', JSON.stringify({ visited: true, pending: 42, zones: {
      strawberry: { open: true, residents: [{ id: 'cat', tier: 1 }, { id: 'rabbit', tier: 2 }] },
      apartment: { open: true, floors: 1, residents: [{ id: 'sheep', tier: 1 }] },
    } }));
    const { game, renderer } = makeRenderer(store);
    renderer.setHomeMuteTop(bottom);
    renderer.setMapLayout(createMapLayout(667, MAP_H, 0, 667, 20, 667, bottom));
    game.goGarden();
    renderer.update(.01, .01);
    const { garden } = renderer;
    for (const step of ['', 'gardenLife', 'lifeVisit', 'lifeHome', 'lifeResidents', 'resident_0', 'swap_apartment']) {
      if (step) tapGarden(garden, step);
      garden.draw();
      const targets = { ...garden.controls, mute: renderer.muteRect!, capsule: { x: 277, y: bottom - 32, w: 91, h: 32 } };
      const entries = Object.entries(targets);
      entries.forEach(([key, b], i) => {
        assert.ok(b.x >= 0 && b.x + b.w <= CONFIG.W && b.y >= 20 && b.y + b.h <= CONFIG.H, key);
        for (const [other, rect] of entries.slice(i + 1)) assert.ok(!overlap(b, rect), step + ': ' + key + '/' + other);
      });
    }
  }
});

test('同游只交换独立座次，重复通关、练习与好友来信不影响主线和乐园库存', () => {
  let day = '2026-12-22';
  const store = new MemoryStorage();
  const { game, renderer, labels } = makeRenderer(store, { today: () => day });
  const { garden } = renderer, { party } = garden;
  const tap = (name: string) => tapGarden(garden, name);
  const sent: Array<{ day: string; moves: number }> = [];
  party.onShare = result => sent.push(result);
  game.startLevel(2);
  const original = [game.scene, game.timeLeft, game.hooksLeft, game.score, game.unlock, game.coins];
  party.invite({ day, moves: 4 });
  assert.equal(party.active, false);
  assert.deepEqual([game.scene, game.timeLeft, game.hooksLeft, game.score, game.unlock, game.coins], original);
  game.goLevels();
  game.goGarden();
  renderer.update(.01, .01);
  const stable = () => ['tt_daily','tt_garden','tt_coins','tt_props2','tt_unlock','tt_stars','tt_winstreak','tt_rank_v1']
    .map(k => store.getItem(k));
  const before = stable();
  assert.equal(garden.controls.gardenWheel.label, '好友邀约');
  tap('gardenWheel');
  assert.equal(party.state?.rival, 4);
  assert.equal(garden.controls.gardenPlay, undefined);
  assert.equal(garden.controls.gardenWorkshop, undefined);
  assert.equal(garden.controls.wheelShare, undefined);
  assert.equal(Object.keys(garden.controls).filter(k => k.startsWith('wheelSeat')).length, 6);
  const initial = party.state?.seats;
  tap('wheelSeat0'); tap('wheelSeat0');
  assert.equal(party.state?.moves, 0);
  tap('wheelSeat0'); tap('wheelSeat2');
  assert.equal(party.state?.moves, 1);
  renderer.update(.4, .4);
  assert.notDeepEqual(party.state?.seats, initial);
  tap('wheelUndo');
  assert.deepEqual(party.state?.seats, initial);
  tap('wheelAlbum'); tap('wheelTheme2');
  assert.equal(party.state?.theme, 0);
  tap('wheelReturn');
  const solve = () => {
    for (let i = 0; i < 4 && party.state?.mode === 'play'; i++) {
      tap('wheelHint');
      const [a, b] = party.state!.hint!;
      tap('wheelSeat' + a); tap('wheelSeat' + b);
      renderer.update(.4, .4);
    }
    garden.draw();
    assert.equal(party.state?.mode, 'result');
    assert.ok(party.state?.wishes.every(w => w.met));
  };
  solve();
  assert.ok(labels.some(s => s.includes('比好友少用')));
  assert.equal(sent.length, 0);
  assert.equal(party.state?.stamps, 1);
  assert.equal(party.state?.theme, 1);
  tap('wheelShare');
  assert.deepEqual(sent, [{ day, moves: party.state!.moves }]);
  const book = store.getItem('tt_garden_wheel');
  tap('wheelAgain');
  assert.deepEqual(party.state?.seats, initial);
  solve();
  assert.equal(store.getItem('tt_garden_wheel'), book);
  tap('wheelPractice');
  assert.equal(party.state?.practice, 1);
  assert.equal(party.state?.rival, null);
  solve();
  assert.equal(garden.controls.wheelShare, undefined);
  assert.equal(party.result, null);
  assert.equal(store.getItem('tt_garden_wheel'), book);
  tap('wheelDaily');
  assert.deepEqual(party.state?.seats, initial);
  party.invite({ day, moves: 7 });
  assert.equal(party.state?.rival, 4, '不会切掉当前同游');
  day = '2026-12-23';
  solve();
  assert.equal(party.result, null, '过期题不生成当天的挑战邀请');
  tap('gardenBack'); tap('gardenWheel');
  assert.equal(party.state?.day, day);
  assert.equal(party.state?.rival, null);
  assert.deepEqual(stable(), before);
  tap('gardenBack');
  assert.ok(garden.controls.gardenWorkshop);
});

test('同游误退保留邀约和座次，无提示金星与每周挑战独立记入纪念册', async () => {
  const { GardenWheel, readWheelBook } = await import('../assets/scripts/core/garden-wheel.ts');
  let day = '2026-12-25';
  const storage = new MemoryStorage();
  seedResidents(storage);
  const boot = () => {
    const { game, renderer, labels } = makeRenderer(storage, { today: () => day });
    game.goGarden();
    renderer.update(.01, .01);
    const { garden } = renderer;
    const tap = (...keys: string[]) => {
      keys.forEach(key => tapGarden(garden, key));
      labels.length = 0;
      garden.draw();
    };
    return { tap, garden, party: garden.party, labels };
  };
  const { tap, party, garden, labels } = boot();
  const before = storage.getItem('tt_garden');
  const book = () => readWheelBook(storage.getItem('tt_garden_wheel'));
  party.invite({ day, moves: 4 });
  tap('gardenWheel', 'wheelSeat0', 'wheelSeat1');
  const seats = party.state!.seats;
  tap('gardenBack', 'gardenWheel');
  assert.deepEqual(party.state!.seats, seats);
  assert.equal(party.state!.rival, 4);
  tap('wheelWeekly', 'wheelSeat0', 'wheelSeat1', 'wheelDaily');
  assert.deepEqual(party.state!.seats, seats);
  tap('wheelWeekly');
  assert.equal(party.state!.moves, 1);
  assert.equal(party.state!.week, '2026-12-21');
  assert.equal(party.state!.rival, null);
  assert.ok(labels.some(s => s.includes('号星星座')));
  tap('wheelReset', 'wheelHint');
  // 用另一盘生成操作序列，验证玩家自己操作的局面不会误判为使用提示。
  const solve = (mode: number | 'weekly') => {
    const reference = new GardenWheel(day, mode);
    for (let i = 0; i < 5 && !reference.done; i++) {
      const [a, b] = reference.hint();
      reference.swap(a, b);
      tap('wheelSeat' + a, 'wheelSeat' + b);
    }
    assert.equal(party.state!.mode, 'result');
    return reference.moves;
  };
  const weeklyMoves = solve('weekly');
  assert.equal(book().weekly?.['2026-12-21'], weeklyMoves);
  assert.equal(book().weeklySolo, undefined);
  assert.deepEqual(book().stamps, []);
  assert.equal(garden.controls.wheelShare, undefined);
  tap('wheelAgain');
  solve('weekly');
  assert.equal(book().weeklySolo?.['2026-12-21'], weeklyMoves);
  tap('wheelDaily', 'wheelReset');
  const best = solve(0);
  assert.equal(book().solo?.[day], best);
  tap('wheelAgain', 'wheelSeat0', 'wheelSeat1', 'wheelSeat0', 'wheelSeat1', 'wheelHint');
  solve(0);
  assert.equal(party.state!.moves, best + 2);
  assert.equal(party.result?.moves, best);
  tap('gardenBack', 'gardenWheel');
  assert.ok(garden.controls.wheelShare && garden.controls.wheelPractice);
  assert.equal(party.state!.moves, best);
  assert.equal(storage.getItem('tt_garden'), before);
  const again = boot();
  const sent: unknown[] = [];
  again.party.onShare = result => sent.push(result);
  again.tap('gardenWheel', 'wheelShare');
  assert.deepEqual(sent, [{ day, moves: best }]);
  assert.equal(again.party.state!.rival, 4);
  day = '2026-12-28';
  assert.equal(again.garden.controls.wheelShare, undefined);
  again.tap('gardenBack', 'gardenWheel');
  assert.equal(again.party.state!.rival, null);
  assert.equal(again.party.state!.mode, 'play');
  again.tap('wheelWeekly');
  assert.equal(again.party.state!.week, day);
  assert.equal(again.party.state!.mode, 'play');
});

test('同游画面和纪念册避开微信胶囊，指引可由主视图的触屏入口完成', () => {
  const { game, renderer, tapRect, view, storage } = makePropView();
  seedResidents(storage);
  game.goGarden();
  renderer.update(.01, .01);
  const { garden } = renderer;
  tapRect(garden.controls.gardenWheel);
  for (const bottom of [9, 58, 70, 82]) {
    renderer.setHomeMuteTop(bottom);
    for (let i = 0; i < 2; i++) {
      const cap = { x: 277, y: bottom - 32, w: 91, h: 32 };
      const targets = [...Object.values(garden.controls), renderer.muteRect!];
      for (const [index, rect] of targets.entries()) {
        assert.ok(!overlap(rect, cap));
        assert.ok(targets.slice(index + 1).every(next => !overlap(rect, next)));
      }
      tapRect(garden.controls.wheelAlbum);
    }
  }
  tapRect(garden.controls.wheelHint);
  const { wheelParty } = JSON.parse(view.renderGameToText());
  assert.equal(wheelParty.hint.length, 2);
  for (const i of wheelParty.hint) tapRect(garden.controls['wheelSeat' + i]);
  assert.equal(garden.party.state?.moves, 1);
  tapRect(garden.controls.wheelReset);
  assert.equal(garden.party.state?.moves, 0);
});

test('工坊短屏与高胶囊布局下，金币入口不遮挡静音、指南和微信胶囊', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_garden', JSON.stringify({ visited: true, pending: 24 }));
  const { renderer, game, labels } = makeRenderer(storage);
  game.goGarden();
  renderer.garden.enter();
  tapGarden(renderer.garden, 'gardenWorkshop');
  assert.ok(renderer.garden.controls.gardenMerge);
  for (const bottom of [9, 58, 70]) {
    renderer.setHomeMuteTop(bottom);
    labels.length = 0;
    renderer.garden.draw();
    assert.ok(labels.some(label => label.startsWith('乐园 Lv.')));
    const { gardenCoin: coin, gardenGuide } = renderer.garden.controls;
    for (const rect of [renderer.muteRect!, gardenGuide, { x: 277, y: bottom - 32, w: 91, h: 32 }]) {
      assert.ok(coin.x + coin.w <= rect.x || rect.x + rect.w <= coin.x ||
        coin.y + coin.h <= rect.y || rect.y + rect.h <= coin.y);
    }
  }
});

test('工坊四阶按原画分层，39 款均使用自己的印记、披风和传说图层', () => {
  const { renderer, sprites, ctx } = makeRenderer();
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  ctx.hasSprite = name => !!manifest.sprites[name];
  ctx.spriteFit = name => { sprites.push(name); };
  assert.equal(DOLL_IDS.length, 39);
  for (const id of DOLL_IDS) {
    assert.ok(manifest.sprites['evo/' + id + '-crest']);
    for (let tier = 1; tier <= 4; tier++) {
      sprites.length = 0;
      renderer.garden.drawTierDoll({ id, tier }, 'normal', 1);
      const layers = [
        ...(tier === 4 ? ['legend'] : []),
        ...(tier >= 3 ? ['cape'] : []),
        ...(tier >= 2 && id !== 'rabbit' ? ['bud'] : []),
        'face',
        ...(tier >= 2 ? ['cheek'] : []),
        ...(tier >= 3 ? ['crown'] : []),
      ].map(key => key === 'face' ? 'dolls/' + id + '-normal' : 'evo/' + id + '-' + key);
      assert.deepEqual(sprites.filter(key => !key.startsWith('fx/')), layers);
      // PNG 的原生及降采样尺寸由 art.test.ts 统一校验。
      for (const name of layers) assert.ok(manifest.sprites[name], name);
    }
  }
});

test('39 款团子三种升级都能完整收录，传说动作和轨迹各不相同', () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  const actions = new Set<string>(), paths = new Set<string>();
  for (const id of DOLL_IDS) {
    for (const tier of [1, 2, 3]) {
      const storage = new MemoryStorage();
      const d = { id, tier };
      storage.setItem('tt_garden', JSON.stringify({ visited: true, slots: [d, d], basket: [d] }));
      const { renderer, game, ctx, labels, sprites } = makeRenderer(storage);
      const g = renderer.garden;
      ctx.hasSprite = name => !!manifest.sprites[name];
      game.goGarden();
      g.enter();
      tapGarden(g, 'gardenWorkshop');
      g.update(2);
      g.touchStart(50, 329, 7);
      g.touchMove(96, 329, 7);
      g.touchEnd(7);
      const saved = storage.getItem('tt_garden');
      assert.equal(game.gardenBest(id), tier + 1);
      const duration = [0, 1.65, 2.15, 9.6][tier];
      const xy: number[] = [];
      ctx.translate = (x, y) => { xy.push(x,y); };
      let prev = 0;
      for (const mark of [.8, 2.2, 4.3, 5.58, 6.1, 8, 8.9]) {
        g.update((mark-prev)*duration/9.6);
        prev = mark;
        labels.length = 0;
        g.draw();
        if (mark === 5.58 && tier === 3) actions.add(labels.find(l => /^\S \S \S \S$/.test(l))!);
        if (mark === 6.1 && tier === 3) paths.add(JSON.stringify(xy));
      }
      assert.ok(xy.every(Number.isFinite));
      assert.ok(sprites.includes('awakening/seal'));
      assert.ok(sprites.includes(id === 'cat' ? 'awakening/cat-1' : 'awakening/face-' + id));
      for (const key of sprites) assert.ok(manifest.sprites[key], key);
      g.update(duration*.1);
      assert.equal(g.evolving, false);
      assert.equal(storage.getItem('tt_garden'), saved);
    }
  }
  assert.equal(actions.size, 39);
  assert.equal(paths.size, 39);
});

test('工坊拖动从篮子补第三只，动画期间存档可重读，跳过不会点穿或重复结算', () => {
  const storage = new WeChatStorage();
  const cat = { id: 'cat', tier: 3 };
  storage.setItem('tt_garden', JSON.stringify({ visited: true, slots: [cat, cat], basket: [cat], best: { cat: 3 } }));
  const { renderer, game, ctx, labels, sprites } = makeRenderer(storage);
  ctx.hasSprite = () => true;
  game.goGarden();
  const g = renderer.garden;
  g.enter();
  tapGarden(g, 'gardenWorkshop');
  g.update(2);
  g.touchStart(50, 329, 7);
  g.touchMove(96, 329, 7);
  g.draw();
  assert.ok(labels.includes('合成预览'));
  assert.ok(sprites.includes('studio/target'));
  g.touchEnd(7);
  assert.ok(g.evolving);
  assert.deepEqual(Object.keys(g.controls), ['gardenSkip']);
  assert.equal(renderer.muteRect, null);
  const settled = storage.getItem('tt_garden');
  const saved = makeRenderer(storage).game;
  assert.equal(saved.gardenBest('cat'), 4);
  const merged = saved.gardenSlots[1]!;
  assert.equal(merged.id, 'cat');
  assert.equal(merged.tier, 4);
  assert.equal(new Set(merged.inputs?.map(input => input.uid)).size, 3);
  g.update(1.9);
  g.draw();
  assert.ok(sprites.includes('awakening/dial1'));
  g.update(6.9);
  g.draw();
  assert.ok(labels.includes('日曜巡星猫'));
  assert.ok(sprites.includes('awakening/wing1'));
  assert.ok(sprites.includes('awakening/seal'));
  g.touchStart(180, 622);
  assert.equal(game.scene, 'garden');
  assert.equal(g.evolving, false);
  g.draw();
  assert.ok(labels.includes('合成成功！'));
  assert.equal(storage.getItem('tt_garden'), settled);
});

test('舞台先到、团子稍后就绪时仍能播放高清演出，超时则使用原演出', () => {
  for (const delayed of [true, false]) {
    const storage = new MemoryStorage();
    const d = { id: 'rabbit', tier: 3 };
    storage.setItem('tt_garden', JSON.stringify({ visited: true, slots: [d, d], basket: [d] }));
    const { renderer, game, ctx, sprites } = makeRenderer(storage);
    const g = renderer.garden;
    let loaded = false;
    ctx.hasSprite = name => name !== 'awakening/face-rabbit' || loaded;
    ctx.isSpritePending = name => name === 'awakening/face-rabbit' && !loaded;
    game.goGarden();
    g.enter();
    tapGarden(g, 'gardenWorkshop');
    g.update(2);
    g.touchStart(50, 329, 7);
    g.touchMove(96, 329, 7);
    g.touchEnd(7);
    g.update(.15);
    g.draw();
    assert.ok(!sprites.includes('studio/halo'));
    loaded = delayed;
    g.update(.6);
    g.draw();
    assert.ok(sprites.includes(loaded ? 'awakening/face-rabbit' : 'studio/halo'));
    g.touchStart(180, 622);
    assert.equal(g.evolving, false);
  }
});

test('一键合成按步骤演出，播放完毕与整段跳过的存档一致', () => {
  for (const skip of [false, true]) {
    const storage = new MemoryStorage();
    storage.setItem('tt_garden', JSON.stringify({ visited: true, basket: Array(9).fill({ id: 'rabbit', tier: 1 }) }));
    const { game, renderer, labels } = makeRenderer(storage);
    game.goGarden();
    const g = renderer.garden;
    g.enter();
    tapGarden(g, 'gardenWorkshop');
    g.touchStart(273, 523);
    const saved = storage.getItem('tt_garden');
    assert.equal(game.gardenBest('rabbit'), 3);
    assert.ok(g.evolving);
    if (skip) g.touchStart(273, 523);
    else {
      for (let frame = 0; frame < 180 && g.evolving; frame++) {
        g.update(1 / 30);
        g.draw();
      }
      assert.ok(labels.includes('紫耳月牙'));
      assert.ok(labels.includes('Lv.3 · 加冕'));
    }
    assert.equal(g.evolving, false);
    assert.equal(storage.getItem('tt_garden'), saved);
    assert.equal(game.gardenSlots.filter(Boolean).length, 1);
  }
});

for (const [name, storage] of [['standard', new MemoryStorage()], ['WeChat', new WeChatStorage()]] as const) {
  test(`level select draws the first chapter and continue button on fresh ${name} storage`, () => {
    const { game, renderer, labels, frames } = makeRenderer(storage);
    game.goLevels();
    renderer.update(1 / 60, 1 / 60);
    renderer.render();
    assert.ok(labels.includes('新手浅滩'));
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
  t.mock.timers.tick(109);
  assert.deepEqual(play.mock.calls.map(call => call.arguments[0]), ['grab']);
  t.mock.timers.tick(1);
  t.mock.timers.tick(50 + 35 * game.claw.grabbed.type.weight + 1);
  assert.deepEqual(play.mock.calls.map(call => call.arguments[0]), ['grab', 'reel', 'reel']);
  assert.ok(game.pause());
  renderer.update(0.05, 0.05);
  t.mock.timers.tick(400);
  assert.equal(play.mock.callCount(), 3);
  game.resume();
  renderer.update(0.05, 0.05);
  t.mock.timers.tick(110);
  assert.equal(play.mock.callCount(), 4);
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

test('三连达标时过关旋律优先，未过关时狂热起音与爆裂同步且不会重复打拍', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const clear of [true, false]) {
    const { game, renderer } = makeRenderer(undefined, { wireEvents: true });
    game.startLevel(0);
    game.beginPlay();
    const play = t.mock.method(renderer.sfx, 'play', () => {});
    const names = () => play.mock.calls.map(call => call.arguments[0]);
    const voice = t.mock.method(renderer.sfx, 'voice', () => true);
    game.groupsDone = clear ? game.level.goal.n - 1 : 0;
    game.combo = CONFIG.feverCombo - 1;
    game.comboT = CONFIG.comboWindow;
    const cats = game.items.filter(it => it.typeId === 'cat');
    cats.slice(0, 3).forEach((it, i) => { it.slotIdx = i; game.trayArrive(it); });
    assert.equal(names().includes('clear'), clear);
    assert.ok(!names().includes('feverOn'));
    for (let i = 0; i < 22; i++) renderer.update(0.05, 0.05);
    assert.equal(names().filter(name => name === 'feverOn').length, clear ? 0 : 1);
    assert.deepEqual(voice.mock.calls.map(c => c.arguments[0]), [clear ? 'welldone' : 'fever']);
    assert.equal(names().filter(name => name === 'progressHit').length, clear ? 0 : 1);
    assert.ok(!names().includes('eliminate'));
    assert.ok(!names().includes('feverBeat'));
    renderer.stopRecurringSfx();
  }
});

test('短时间连续消除只播一句普通鼓励，救场仍有独立反馈', t => {
  const { game, renderer } = makeRenderer();
  const voice = t.mock.method(renderer.sfx, 'voice', () => true);
  game.startLevel(4);
  const burst = (rescue: boolean) => {
    renderer.onEvent({ type: 'merge', pts: [], cx: 180, cy: 520, mult: 4, rescue, source: 'match' });
    for (let i = 0; i < 15; i++) renderer.update(0.05, 0.05);
  };
  burst(false);
  burst(false);
  assert.equal(voice.mock.callCount(), 1);
  burst(true);
  assert.equal(voice.mock.callCount(), 2);
  assert.equal(voice.mock.calls.at(-1)?.arguments[0], 'phew');
});

test('过关、狂热和救场人声带高等级并无视冷却，精准抓取按档位且不延迟', t => {
  const { game, renderer } = makeRenderer();
  const voice = t.mock.method(renderer.sfx, 'voice', () => true);
  game.startLevel(4);
  const say = (key: string) => {
    renderer['praiseVoiceCooldown'] = 1;
    return renderer['encourage'](key, true);
  };
  for (const key of ['fever', 'welldone', 'justintime', 'phew']) assert.equal(say(key), true);
  assert.deepEqual(voice.mock.calls.map(call => (call.arguments as unknown as [string, { rank: number }])[1].rank),
    [11, 12, 12, 10]);
  renderer.resetLevelFx();
  renderer.onEvent({ type: 'hookHit', item: game.items[0], precise: true, streak: 1, preciseStreak: 1 });
  assert.deepEqual(voice.mock.calls.at(-1)?.arguments, ['nice', { rank: 1, delay: 0 }]);
});

test('印章落章的人声延迟 0.16 秒起播', t => {
  const { game, renderer } = makeRenderer();
  const voice = t.mock.method(renderer.sfx, 'voice', () => true);
  game.startLevel(4);
  renderer.onEvent({ type: 'merge', pts: [], cx: 180, cy: 520, mult: 2 });
  for (let i = 0; i < 9; i++) renderer.update(.05, .05);
  assert.deepEqual((voice.mock.calls[0].arguments as unknown[])[1], { rank: 2, delay: 0.16 });
});

test('狂热中人声被拒时仍播盖章音，播出时跳过', t => {
  for (const spoken of [false, true]) {
    const { game, renderer } = makeRenderer();
    const effect = t.mock.method(renderer.sfx, 'play', () => {});
    t.mock.method(renderer.sfx, 'voice', () => spoken);
    game.startLevel(4);
    game.feverT = 5;
    renderer.onEvent({ type: 'merge', pts: [], cx: 180, cy: 520, mult: 4 });
    for (let i = 0; i < 9; i++) renderer.update(.05, .05);
    assert.deepEqual(effect.mock.calls.filter(call => call.arguments[0] === 'praise').map(call => call.arguments[1]),
      spoken ? [] : [4]);
  }
});

test('上一句仍在播时更高档夸奖无视冷却，同档、更低档和播完后不算更高档', t => {
  const { game, renderer } = makeRenderer();
  const voice = t.mock.method(renderer.sfx, 'voice', () => true);
  let speaking = true;
  t.mock.getter(renderer.sfx, 'speaking', () => speaking);
  game.startLevel(4);
  const merge = (mult: number) => {
    renderer.onEvent({ type: 'merge', pts: [], cx: 180, cy: 520, mult });
    for (let i = 0; i < 9; i++) renderer.update(.05, .05);
  };
  merge(2);
  merge(4);
  assert.equal(voice.mock.callCount(), 2, '冷却内的高档位仍能播出');
  assert.deepEqual((voice.mock.calls[1].arguments as unknown[])[1], { rank: 4, delay: 0.16 });
  merge(4);
  merge(2);
  assert.equal(voice.mock.callCount(), 2);
  speaking = false;
  renderer['praiseVoiceCooldown'] = 9;
  merge(5);
  assert.equal(voice.mock.callCount(), 2, '上一句已播完，更高档也受冷却限制');
});

test('道具弹框打开时棘轮静音，关闭后自动恢复', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { game, renderer } = makeRenderer();
  t.after(() => renderer.stopRecurringSfx());
  const play = t.mock.method(renderer.sfx, 'play', () => {});
  game.startLevel(0);
  game.intro = false;
  game.claw.state = 'RISE';
  game.claw.grabbed = new PondItem(DOLL_IDS[0], 100, 300, 10);
  renderer.onEvent({ type: 'sfx', name: 'grab' });
  renderer.openPropPopup('power', 1);
  play.mock.resetCalls();
  for (let i = 0; i < 10; i++) t.mock.timers.tick(200);
  assert.equal(play.mock.callCount(), 0);
  renderer.closePropPopup();
  t.mock.timers.tick(200);
  assert.equal(play.mock.calls[0]?.arguments[0], 'reel');
});

test('过关收尾时切后台再回来，结算计数音接着响', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { game, renderer } = makeRenderer();
  t.after(() => renderer.stopRecurringSfx());
  const play = t.mock.method(renderer.sfx, 'play', () => {});
  const view = new GameView() as unknown as { game: ClawGame; renderer: typeof renderer; onShow(): void };
  view.game = game;
  view.renderer = renderer;
  game.startLevel(0);
  game.intro = false;
  game.clearT = 1.3;
  game.timeLeft = 10;
  renderer.onEvent({ type: 'clear' });
  t.mock.timers.tick(200);
  renderer.stopRecurringSfx();
  play.mock.resetCalls();
  view.onShow();
  view.onShow();
  t.mock.timers.tick(70);
  assert.deepEqual(play.mock.calls.map(call => call.arguments), [['bonusTick', 1]]);
});

test('切回前台时为拉升中的爪子恢复棘轮声', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { game, renderer } = makeRenderer();
  t.after(() => renderer.stopRecurringSfx());
  const play = t.mock.method(renderer.sfx, 'play', () => {});
  game.startLevel(0);
  game.intro = false;
  game.claw.state = 'RISE';
  game.claw.grabbed = new PondItem(DOLL_IDS[0], 100, 300, 10);
  renderer.stopRecurringSfx();
  renderer.resumeRecurringSfx();
  t.mock.timers.tick(110);
  assert.deepEqual(play.mock.calls.map(call => call.arguments[0]), ['reel']);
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

test('prep mockup price follows the selected boost and intro uses the approved start bounds', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_coins', '380');
  const { game, renderer, labels } = makeRenderer(storage, { rendererType: ReducedMotionRenderer });
  game.openPrep(4);
  renderer.update(0.6, 0.6);
  renderer.render();
  assert.ok(labels.includes('开始'));
  assert.ok(game.togglePrepBoost('wild'));
  labels.length = 0;
  renderer.render();
  assert.ok(labels.includes('开始（花 60 币）'));
  game.confirmPrep();
  assert.equal(game.coins, 320);

  game.startLevel(0);
  game.intro = true;
  renderer.update(0.6, 0.6);
  labels.length = 0;
  renderer.render();
  const { top, h, btn } = renderer.introLayout();
  assert.deepEqual({ top, h, btn }, { top: 139, h: 388, btn: { x: 57, y: 421, w: 261, h: 49, label: '开始' } });
  assert.ok(labels.includes('怎么玩') && labels.includes('准备好了再点，点了才开始计时'));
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
    assert.ok(labels.includes('限钩 20 钩'), '开局说明卡应显示限钩总数');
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
    assert.ok(labels.includes(`精准虚线 ×${CONFIG.boostAimHooks}`), '滑轨旁应显示精准虚线剩余钩数角标');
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
    renderer.skipWinAnimation();
    renderer.render();
    assert.ok(labels.includes('闯关成功'));
    assert.ok(!labels.some(l => l.startsWith('剩余钩数 ')), '限钩结算不再展示星级门槛');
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
      assert.ok(labels.includes(`1 / ${game.level.goal.n}`), '寻宝 HUD 应展示大礼盒进度');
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

test('虚拟滚动地图：第 350 关只绘制主线地图的 <=3 章视口窗口', t => {
  assert.equal(CHAPTER_SIZE, 10);
  const report = t.mock.method(console, 'error', () => {});
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '350');
  const { game, renderer, labels } = makeRenderer(storage);

  assert.equal(renderer.mapHeight(), MAP_H);
  game.goLevels();
  renderer.update(0.6, 0.6);
  const [startCh, endCh] = renderer.visibleChapterRange();
  assert.ok(endCh >= startCh, 'visibleChapterRange 区间必须有序');
  assert.ok(endCh - startCh + 1 <= 3, `虚拟视口窗口跨度不得超过 3 章，实际 [${startCh}, ${endCh}]`);

  renderer.render();
  assert.equal(report.mock.callCount(), 0);
  assert.ok(labels.includes('继续闯关 · 第 350 关'));
  assert.ok(!labels.includes('新手浅滩'), '滚到第 35 章时第 1 章不得进入渲染窗口');
  assert.ok(labels.includes('玩具总站'), '第 35 章使用正式主线名称');
  assert.ok(renderer.mapControls.rank.w > 0, '选关页应保留常驻奖杯排行入口');
  assert.ok(RANK_BTN.w > 0 && RANK_BTN.h > 0);
});

test('选关页保留章节主题及 hitLevelAt 无限关命中', t => {
  const report = t.mock.method(console, 'error', () => {});
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '115');
  const { game, renderer, labels } = makeRenderer(storage);
  game.goLevels();
  renderer.update(0.6, 0.6);

  // 逐章将困难关设为当前关，保持章节主题与当前票面编号
  for (let ch = 0; ch < 50; ch++) {
    labels.length = 0;
    game.unlock = ch * 10 + 5;
    renderer.focusLevel(ch * 10 + 4, false);
    renderer.render();
    assert.ok(labels.includes(`第 ${ch * 10 + 5} 关`), `第 ${ch + 1} 章应渲染当前关票`);
  }

  // 验证第 115 关（idx=114，超出 LEVELS.length=100）仍可命中
  game.unlock = 115;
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
  assert.ok(labels.includes('第 12 页 · 漂流信湾'));
  assert.equal(report.mock.callCount(), 0);
});

test('RankView 三层排行榜：Tab 1 好友槽位/二期留白、Tab 2 昨日领奖与单位区分、Tab 3 锁定/30人晋级/跨周领奖音效', async t => {
  const errors: unknown[][] = [];
  const error = console.error.bind(console);
  t.mock.method(console, 'error', (...args: unknown[]) => {
    if (String(args[0]).startsWith('绘制失败 (')) errors.push(args);
    else error(...args);
  });
  let today = '2026-12-03';
  let now = Date.UTC(2026, 11, 3, 12);
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '10');
  const ranking = new LocalSimRankingProvider(storage, () => today, () => now);
  const friendHost = new LocalFriendBoardHost(storage);
  const { ctx, game, renderer, labels, dashes, sprites } = makeRenderer(storage, {
    today: () => today,
    now: () => now,
    ranking,
    friendHost,
  });
  ctx.hasSprite = name => name === 'ui/shell-rank-claim';

  // 先预置昨日日榜成绩，确保存在昨日可领奖 + 红点（2026-12-03 为非限钩日，同时验证 hooks 与 time 单位区分）
  await ranking.submitDailyScore('2026-12-01', 9999, 25, 'time', true);
  await ranking.submitDailyScore('2026-12-03', 6500, 7, 'hooks', true);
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
  assert.ok(sprites.includes('ui/shell-rank-claim'));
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
  sprites.length = 0;
  renderer.update(0.1, 0.1);
  renderer.render();
  assert.ok(labels.includes(WEEKLY_TIER_NAMES[0]));
  assert.ok(labels.includes('前 8 名晋级 · 永不掉段'));
  assert.ok(dashes.some(d => d.length >= 2), '第 8 名下方必须画晋级虚线');
  assert.ok(labels.some(l => l.includes('上周第')));
  assert.ok(sprites.includes('ui/shell-rank-claim'));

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
  assert.deepEqual(errors, []);
});

test('rank lists batch row cards, avatars, and rank labels within the clip', async t => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '20');
  const { game, renderer } = makeRenderer(storage, { today: () => '2026-12-02' });
  const order: string[] = [];
  const card = renderer.card.bind(renderer);
  const label = renderer.label.bind(renderer);
  t.mock.method(renderer, 'card', (...args: Parameters<typeof card>) => {
    if (args[0] === 33 && (args[3] === 44 || args[3] === 34)) order.push('card');
    card(...args);
  });
  t.mock.method(renderer, 'drawDoll', () => order.push('avatar'));
  t.mock.method(renderer, 'label', (...args: Parameters<typeof label>) => {
    if (/^[1-9]\d*$/.test(args[0]) && args[1] === 45) order.push('rank');
    label(...args);
  });

  for (const tab of ['friends', 'daily', 'weekly'] as const) {
    game.goRank(tab);
    await renderer.rank.refresh();
    order.length = 0;
    renderer.rank.render();
    const rows = order.filter(layer => layer === 'card').length;
    assert.ok(rows > 1, tab);
    assert.deepEqual(order, ['card', 'avatar', 'rank'].flatMap(layer => Array(rows).fill(layer)), tab);
  }
});

function makePropView() {
  const storage = new MemoryStorage();
  const scene = makeRenderer(storage);
  const { game, renderer } = scene;
  game.forceMod = null;
  game.props = { power: 2, shuffle: 2, undo: 1, wand: 1, hammer: 1 };
  game.startLevel(4);
  const view = new GameView() as unknown as {
    game: ClawGame;
    renderer: InstanceType<typeof Renderer>;
    update(dt: number): void;
    renderGameToText(): string;
    onTouch(e: { getID(): number; getUILocation(): { x: number; y: number } }): void;
  };
  view.game = game;
  view.renderer = renderer;
  const tap = (x: number, y: number) => view.onTouch({
    getID: () => 1,
    getUILocation: () => ({ x, y: CONFIG.H - y }),
  });
  const tapRect = (r: { x: number; y: number; w: number; h: number }) => tap(r.x + r.w / 2, r.y + r.h / 2);
  return { ...scene, storage, view, tap, tapRect };
}

test('首关首通可由结算页直达乐园并获得合成材料', () => {
  const { game, renderer, tapRect } = makePropView();
  game.startLevel(0);
  game['endWin']();
  renderer.update(.5, .5);
  renderer.skipWinAnimation();
  const b = renderer.winGardenButton;
  assert.ok(b);
  tapRect(b);
  assert.equal(game.scene, 'garden');
  assert.ok(game.gardenCanMerge);
  game.startLevel(0);
  game['endWin']();
  assert.equal(renderer.winGardenButton, null);
});

test('the active stash handles its pockets before the drop zone', () => {
  const { game, tap, tapRect } = makePropView();
  game.startLevel(6);
  game.beginPlay();
  const hooks = game.hooksLeft;
  assert.ok(hooks > 0 && game.isHookLimited);
  const doll = new PondItem('cat', 0, 0, 20);
  game.stash[0] = doll;
  tapRect(STASH_SLOT(1));
  assert.equal(game.hooksLeft, hooks);
  tapRect(STASH_SLOT(0));
  assert.equal(game.stash[0], null);
  assert.equal(game.tray[0], doll);
  assert.equal(game.hooksLeft, hooks);
  tapRect(STASH_SLOT(1));
  assert.equal(game.hooksLeft, hooks - 1);
});

test('tapping unoccupied space drops the claw across the full screen above the toolbar', () => {
  for (const [x, y] of [[0, 0], [375, 65], [187, 340], [187, 542], [187, 584.99]]) {
    const { game, renderer, tap } = makePropView();
    game.startLevel(6);
    game.beginPlay();
    renderer.setHomeMuteTop(42);
    const hooks = game.hooksLeft;
    tap(x, y);
    assert.equal(game.claw.state, 'DROP', `tap at ${x},${y}`);
    tap(x, y);
    assert.equal(game.hooksLeft, hooks - 1, 'a busy claw does not spend another hook');
  }
  const { game, renderer, tap, view } = makePropView();
  assert.deepEqual(JSON.parse(view.renderGameToText()).buttons.pondTap,
    { x: 0, y: 0, w: 375, h: 585, cx: 187.5, cy: 292.5, label: '放钩区域' });
  for (const [x, y] of [[-1, 200], [376, 200], [187, -1], [187, 585], [187, 660]]) tap(x, y);
  assert.equal(game.claw.state, 'SWING');
  tap(renderer.playPauseHit.x + 3, renderer.playPauseHit.y + 3);
  assert.equal(game.paused, true);
  assert.equal(game.claw.state, 'SWING');
  tap(187, 0);
  assert.equal(game.claw.state, 'SWING');
});

test('tapping the future victory mute target during the intro only skips the animation', () => {
  const { game, renderer, tap, view } = makePropView();
  (game as unknown as { endWin(): void }).endWin();
  renderer.update(.05, .05);
  const muted = renderer.sfx.muted;
  assert.equal(JSON.parse(view.renderGameToText()).buttons.mute, undefined);
  tap(317, 170);
  assert.equal(renderer.sfx.muted, muted);
  assert.ok(JSON.parse(view.renderGameToText()).buttons.mute);
  tap(317, 170);
  assert.equal(renderer.sfx.muted, !muted);
});

test('the fixed chapter heading leaves tickets tappable across the top of the scrolling map', () => {
  const { game, renderer } = makeRenderer();
  game.unlock = 20;
  game.goLevels();
  renderer.update(.6, .6);
  const ticket = 16;
  const y = 127 + 49 + 9;
  renderer.dragMap(y - renderer.nodeOnScreen(ticket).y);
  assert.equal(renderer.page, 1);
  const { x } = renderer.nodeOnScreen(ticket);
  assert.ok(renderer.isMapPoint(x, y));
  assert.equal(renderer.hitLevelAt(x, y), ticket);
  assert.equal(renderer.isMapPoint(x, 66), false);
  renderer.dragMap(21);
  assert.equal(renderer.hitLevelAt(x, y + 21), ticket);
});

test('Night and Ice + Night taper the outer mask around the claw and clip it at both pond walls', () => {
  const { game, renderer, ctx } = makeRenderer();
  const left = CONFIG.pond.x0 + 2, right = CONFIG.pond.x1 - 2;
  const top = CONFIG.pond.y0 + 2, bottom = CONFIG.pond.y1 - 2;
  const masks: number[][] = [], paths: number[][][] = [];
  let path: number[][] = [];
  ctx.fillRect = (...rect) => { masks.push(rect); };
  ctx.beginPath = () => { path = []; };
  ctx.moveTo = ctx.lineTo = (x, y) => { path.push([x, y]); };
  ctx.fill = () => { paths.push(path); };
  for (const level of [50, 80]) {
    game.startLevel(level);
    game.lightT = 0;
    const night = game.rule('night');
    assert.ok(night);
    const beam = ruleLv(night, RULE_CFG.night.beam);
    for (const x of [left + 8, (left + right) / 2, right - 8]) {
      masks.length = paths.length = 0;
      game.claws[0].x = x;
      renderer.ruleView.drawNight();
      assert.deepEqual(masks, [[left, top, right - left, bottom - top]]);
      assert.equal(paths.length, 1);
      for (const [y, half] of [[top, beam * .36], [bottom, beam]]) {
        const edge = paths[0].filter(([, py]) => py === y).map(([px]) => px);
        if (x - half > left) assert.ok(edge.includes(x - half));
        if (x + half < right) assert.ok(edge.includes(x + half));
      }
      assert.ok(paths[0].every(([px]) => px >= left && px <= right));
    }
  }
});

test('所有设施组合下满员住户都有独立位置，未建的房间不安排住户', async () => {
  const { gardenPlaces, BUILDINGS } = await import('../assets/scripts/view/garden-layout.ts');
  const { GARDEN } = await import('../assets/scripts/core/game-core.ts');
  for (const zone of ['strawberry', 'spring', 'dessert', 'mushroom'] as const) {
    const facilities = GARDEN.zones[zone].facilities;
    for (let mask = 0; mask < 2 ** facilities.length; mask++) {
      const owned = facilities.map((_, i) => i).filter(i => mask & (1 << i));
      const places = gardenPlaces(zone, owned);
      const capacity = owned.reduce((n, i) => n + facilities[i].capacity, GARDEN.baseCapacity);
      assert.equal(places.length, capacity);
      for (const b of BUILDINGS[zone] ?? []) {
        assert.equal(places.filter(p => p.room === b.room).length, owned.includes(b.facility) ? 4 : 0);
      }
      places.forEach(({ room, seat: [x, y] }, i) => {
        for (const other of places.slice(i + 1)) {
          if (room !== other.room) continue;
          const distance = Math.hypot(x - other.seat[0], y - other.seat[1]);
          assert.ok(distance >= (room === -1 ? 36 : 51), zone + ' 位置过近');
        }
      });
    }
  }
});

test('乐园按存档分配室内外住户，点建筑、名字、团子与返回均不改存档', () => {
  const storage = new WeChatStorage();
  const { game, renderer, labels, sprites } = makeRenderer(storage);
  game.goGarden();
  const save = JSON.parse(storage.getItem('tt_garden')!);
  const residents = Array.from({ length: 24 }, (_, i) => ({ id: DOLL_IDS[i], tier: i % 4 + 1 }));
  save.zones.dessert = { open: true, facilities: [1, 0], residents: residents.slice(0, 12) };
  save.zones.mushroom = { open: true, facilities: [0], residents: residents.slice(0, 3) };
  save.zones.apartment = { open: true, floors: 6, residents: residents.slice(0, 21) };
  storage.setItem('tt_garden', JSON.stringify(save));
  const before = storage.getItem('tt_garden');
  const garden = renderer.garden;
  garden.enter();
  const tap = (key: string) => {
    const r = garden.controls[key];
    assert.ok(r, key);
    garden.touchStart(r.x + r.w / 2, r.y + r.h / 2);
    garden.touchEnd();
    labels.length = sprites.length = 0;
    garden.draw();
  };
  tap('gardenZone_dessert');
  assert.ok(sprites.includes('park/dessert-0') && sprites.includes('park/dessert-1'));
  const readNames = () => Object.entries(garden.controls).filter(([k]) => k.startsWith('gardenResident_')).map(([, c]) => c.label);
  const all = readNames();
  for (const room of [6, 7]) {
    tap('gardenBuilding_' + room);
    assert.ok(sprites.includes('park/room-' + room));
    all.push(...readNames());
    tap('gardenSeat_0');
    tap('gardenResident_3');
    tap('gardenBack');
    assert.ok(labels.includes('甜点广场'));
  }
  assert.equal(all.length, 12);
  assert.equal(new Set(all).size, 12);
  tap('gardenMap');
  tap('gardenZone_mushroom');
  tap('gardenBuilding_5');
  assert.ok(labels.includes('已入住 2 / 4'));
  assert.equal(garden.controls.gardenSeat_2, undefined);
  tap('gardenApartment');
  tap('gardenFloor_5');
  assert.ok(sprites.includes('park/room-0'));
  assert.ok(labels.includes('已入住 1 / 4'));
  assert.equal(garden.controls.gardenRoomNext, undefined);
  for (let i = 4; i >= 0; i--) {
    tap('gardenRoomPrev');
    assert.ok(sprites.includes('park/room-' + i));
    assert.equal(readNames().length, 4);
  }
  assert.equal(garden.controls.gardenRoomPrev, undefined);
  tap('gardenBack');
  tap('gardenFloorNext');
  assert.ok(garden.controls.gardenFloor_5);
  assert.equal(storage.getItem('tt_garden'), before);
});

test('未开放园区和未购买建筑不提供进入按钮，摆放后空房不显示示例住户', () => {
  const { game, renderer, sprites, labels } = makeRenderer(new WeChatStorage());
  game.goGarden();
  game.coins = 1000;
  const garden = renderer.garden;
  garden.enter();
  const tap = (key: string) => {
    const r = garden.controls[key];
    garden.touchStart(r.x + r.w / 2, r.y + r.h / 2);
    garden.touchEnd();
  };
  tap('gardenZone_dessert');
  assert.equal(garden.controls.gardenBuilding_6, undefined);
  tap('gardenUnlock');
  garden.draw();
  assert.ok(!sprites.includes('park/dessert-1'));
  assert.equal(garden.controls.gardenBuilding_6, undefined);
  garden.update(.5);
  tap('gardenFacility_1');
  tap('gardenBuilding_6');
  garden.draw();
  assert.equal(labels.filter(x => x === '空位').length, 4);
  assert.equal(game.coins, 400);
});

test('开园和加盖后连点不触发下一笔消费，过渡后可以再次购买', () => {
  for (const [zone, cost, next, price] of [
    ['spring', 2000, 'gardenFacility_0', 480], ['mushroom', 500, 'gardenFacility_0', 300],
    ['dessert', 300, 'gardenFacility_1', 300], ['apartment', 600, 'gardenBuild', 200],
  ] as const) {
    const { game, renderer } = makeRenderer();
    const g = renderer.garden;
    game.goGarden(); game.coins = 3000; g.enter();
    tapGarden(g, 'gardenZone_' + zone);
    tapGarden(g, 'gardenUnlock');
    g.update(.15);
    tapGarden(g, next);
    assert.equal(game.coins, 3000 - cost);
    g.update(.35);
    tapGarden(g, next);
    assert.equal(game.coins, 3000 - cost - price);
    if (zone === 'apartment') {
      tapGarden(g, next);
      assert.equal(game.gardenZone(zone).floors, 2);
      g.update(.5);
      tapGarden(g, next);
      assert.equal(game.gardenZone(zone).floors, 3);
    }
  }
});

test('garden detail draws residents beyond the first four slots', t => {
  const storage = new WeChatStorage();
  const { game, renderer } = makeRenderer(storage);
  game.goGarden();
  game.coins = 1000;
  assert.ok(game.gardenBuyFacility('strawberry', 0));
  for (const id of ['cat', 'rabbit', 'bear', 'cat', 'rabbit']) {
    const save = JSON.parse(storage.getItem('tt_garden')!);
    save.slots[0] = { id, tier: 1 };
    storage.setItem('tt_garden', JSON.stringify(save));
    assert.equal(game.gardenHouseDoll(0, 'strawberry'), 'strawberry');
  }
  const dolls = t.mock.method(renderer, 'drawDoll', () => {});
  tapGarden(renderer.garden, 'gardenZone_strawberry');
  renderer.garden.draw();
  assert.deepEqual(dolls.mock.calls.map(call => call.arguments[0].typeId), ['cat', 'rabbit', 'bear', 'cat', 'rabbit']);
});

test('道具弹框冻结局面与连击，取消和点遮罩不消耗，也不放钩', () => {
  const { game, renderer, view, tap, tapRect, labels } = makePropView();
  const count = game.props.power;
  game.combo = 1;
  game.comboT = 1;
  tapRect(PROP_BTN(0));
  assert.equal(renderer.propPopup?.id, 'power');
  assert.equal(game.props.power, count);
  renderer.render();
  assert.ok(labels.includes('超级强力抓') && labels.includes(`剩余 ${count} 个`) && labels.includes('使用'));
  assert.ok(labels.includes(game.propPreview('power')));
  const { buttons } = JSON.parse(view.renderGameToText());
  assert.equal(buttons.propPopupConfirm.label, '使用');
  assert.equal(buttons.pondTap, undefined);

  const time = game.timeLeft, x = game.claw.x;
  for (let i = 0; i < 55; i++) view.update(0.05);
  assert.equal(game.timeLeft, time);
  assert.equal(game.comboT, 1);
  assert.equal(game.claw.x, x);
  assert.equal(renderer.propPopup?.id, 'power');
  tap(187, 300);
  assert.equal(renderer.propPopup, null);
  assert.equal(game.claw.state, 'SWING');
  tap(187, 300);
  assert.equal(game.claw.state, 'DROP');
  for (const button of [PROP_POPUP.cancel, PROP_POPUP.close, PROP_BTN(0)]) {
    tapRect(PROP_BTN(0));
    tapRect(button);
    assert.equal(renderer.propPopup, null);
    assert.equal(game.props.power, count);
  }
});

test('空库存看完直接使用，满槽有库存仍一键救场', async () => {
  const { game, renderer, view, tapRect, labels } = makePropView();
  Object.assign(view, { rewardedVideo: new RewardedVideo('') });
  game.props = { ...game.props, power: 0 };
  tapRect(PROP_BTN(0));
  assert.equal(renderer.propPopup?.empty, true);
  renderer.render();
  assert.ok(labels.includes(`本局还可看广告使用 ${game.propAdsLeft} 次`) && labels.includes('看广告并使用'));
  assert.equal(JSON.parse(view.renderGameToText()).buttons.propPopupConfirm.label, '看广告并使用');
  tapRect(PROP_POPUP.confirm);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(renderer.propPopup, null);
  assert.equal(game.propAdsLeft, CONFIG.propAdsPerRun - 1);
  assert.equal(game.props.power, 0);
  assert.equal(game.powerLeft, CONFIG.powerHooks);

  tapRect(PROP_BTN(1));
  assert.equal(renderer.propPopup?.id, 'shuffle');
  const trayDoll = new PondItem('cat', 0, 0, 20);
  trayDoll.state = 'tray';
  game.tray[0] = trayDoll;
  game.items.push(trayDoll);
  game.crisisT = CONFIG.crisisTime;
  view.update(0.016);
  assert.equal(renderer.propPopup, null);
  const undo = game.props.undo;
  tapRect(PROP_BTN(2));
  assert.equal(renderer.propPopup, null);
  assert.equal(game.props.undo, undo - 1);
  assert.equal(game.stash[0], trayDoll);
  assert.equal(game.crisisT, 0);
});

test('激励视频等待时冻结局面及输入，取消或失败不扣次数，完成只结算一次', async () => {
  const { game, view, renderer, tapRect, tap } = makePropView();
  game.props = { ...game.props, power: 0 };
  let starts = 0;
  type Result = 'cancelled' | 'failed' | 'completed';
  let finish!: (result: Result) => void;
  Object.assign(view, { rewardedVideo: {
    demo: false,
    show: () => new Promise<Result>(resolve => { starts++; finish = resolve; }),
    dispose() {},
  } });
  const before = game.timeLeft, initialX = game.claw.x, stock = { ...game.props };
  for (const result of ['cancelled', 'failed', 'completed'] as const) {
    const previous = starts;
    tapRect(PROP_BTN(0));
    tapRect(PROP_POPUP.confirm);
    assert.equal(renderer.propPopup, null);
    tapRect(PROP_BTN(0));
    tapRect(PROP_POPUP.confirm);
    tap(186, 330);
    for (let i = 0; i < 10; i++) view.update(0.05);
    assert.equal(starts, previous + 1);
    assert.equal(game.claw.state, 'SWING');
    assert.equal(game.claw.x, initialX);
    assert.equal(game.timeLeft, before);
    assert.equal(game.powerLeft, 0);
    finish(result);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(game.props, stock);
    assert.equal(game.powerLeft, result === 'completed' ? CONFIG.powerHooks : 0);
    assert.equal(game.propAdsLeft, CONFIG.propAdsPerRun - Number(result === 'completed'));
  }
  view.update(0.05);
  assert.ok(game.timeLeft < before);
});

test('危机中只提示可用的道具，空库存需确认观看并冻结危机倒计时', async () => {
  const { game, renderer, view, tapRect, labels } = makePropView();
  Object.assign(view, { rewardedVideo: new RewardedVideo('') });
  game.props = { ...game.props, wand: 1, undo: 0 };
  game.tray = (['cat', 'cat', 'rabbit', 'rabbit', 'bear', 'bear', 'strawberry'] as const).map(
    (id, slotIdx) => Object.assign(new PondItem(id, 0, 0, 20), { state: 'tray' as const, slotIdx }));
  game.items = [];
  game.crisisT = CONFIG.crisisTime;
  renderer.render();
  assert.ok(labels.some(text => text.startsWith('看广告用智能暂存')));
  tapRect(PROP_BTN(3));
  assert.equal(renderer.propPopup, null);
  tapRect(PROP_BTN(2));
  view.update(0.05);
  assert.equal(renderer.propPopup?.id, 'undo');
  assert.equal(game.crisisT, CONFIG.crisisTime);
  tapRect(PROP_POPUP.cancel);
  assert.equal(game.propAdsLeft, CONFIG.propAdsPerRun);
  game.propAdsLeft = 0;
  tapRect(PROP_BTN(2));
  assert.equal(renderer.propPopup, null);
  labels.length = 0;
  renderer.render();
  assert.ok(labels.includes('本局还有一次复活机会'));
  game.propAdsLeft = 1;
  tapRect(PROP_BTN(2));
  tapRect(PROP_POPUP.confirm);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(game.crisisT, 0);
  assert.equal(game.propAdsLeft, 0);
  assert.equal(game.stash.filter(Boolean).length, 3);
});

test('广告复活前可预览收益，取消仍能重试，准备期间高亮目标且出钩后提示消失', async () => {
  const { game, view, renderer, labels, tapRect, tap, dashes } = makePropView();
  game.items = [new PondItem('wild', 180, 320, 15)];
  game.timeLeft = 0;
  game['endFail']('time');
  renderer.update(0.5, 0.5);
  renderer.render();
  const preview = game.revivePreview();
  assert.ok(labels.includes(preview) && preview.includes(`${CONFIG.reviveTime} 秒`));
  let complete = false;
  Object.assign(view, { rewardedVideo: { show: async () => complete ? 'completed' : 'cancelled' } });
  tapRect(BTN.revive);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(game.reviveUsed, false);
  assert.equal(game.scene, 'fail');
  complete = true;
  tapRect(BTN.revive);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(game.reviveUsed, true);
  assert.equal(game.timeLeft, CONFIG.reviveTime);
  labels.length = dashes.length = 0;
  renderer.render();
  assert.ok(labels.includes(`准备 ${CONFIG.reviveReady} 秒 · 出钩即开始`));
  assert.ok(dashes.some(([a, b]) => a === 4 && b === 3));
  tap(186, 330);
  labels.length = 0;
  renderer.render();
  assert.ok(!labels.some(text => text.includes('出钩即开始')));
});

test('最后一组推荐展示实际可兑现的收益，强力抓连到锁定团子的边缘', () => {
  const { ctx, game, renderer, labels, tapRect } = makePropView();
  game.groupsDone = game.level.goal.n - 1;
  game.tray[0] = new PondItem('cat', 0, 0, 20);
  game.tray[1] = new PondItem('cat', 0, 0, 20);
  const target = new PondItem('cat', game.claw.x, 350, 20);
  game.items = [target];
  renderer.render();
  const preview = game.propPreview('wand');
  assert.ok(preview.includes('直接通关'));
  assert.ok(labels.includes(`魔法棒 · ${preview}`));
  tapRect(PROP_BTN(3));
  renderer.render();
  assert.ok(labels.includes(preview));
  tapRect(PROP_POPUP.cancel);
  tapRect(PROP_BTN(0));
  tapRect(PROP_POPUP.confirm);
  assert.equal(game.powerTarget(game.claw), target);
  const lineEnds: number[][] = [];
  ctx.lineTo = (x, y) => { lineEnds.push([x, y]); };
  renderer.render();
  assert.ok(lineEnds.some(([x, y]) => x === target.x && y === target.y - target.r - 4));
});

test('道具弹框：暂停章随弹框矢量绘制，不另开绘制层', t => {
  const { ctx, renderer, tapRect } = makePropView();
  const popupBatches: string[] = [];
  const buttons: { icon: string; cached: boolean }[] = [];
  let cached = false;
  ctx.hasSprite = name => name === 'ui/shell-play-board-beach';
  const textBatch = t.mock.method(ctx, 'drawTextBatch');
  t.mock.method(renderer, 'drawRoundBtn', (_rect, icon) => {
    buttons.push({ icon, cached });
  });
  t.mock.method(ctx, 'drawStaticGraphics', (key: string, draw: () => void) => {
    const isPopup = key.startsWith('prop-popup-');
    if (isPopup) popupBatches.push(key);
    cached = isPopup;
    draw();
    cached = false;
  });
  tapRect(PROP_BTN(0));
  renderer.render();
  assert.equal(popupBatches.length, 1);
  assert.match(popupBatches[0], /^prop-popup-/);
  assert.deepEqual(buttons, [{ icon: 'pause', cached: true }]);
  assert.equal(textBatch.mock.callCount(), 1);
  assert.equal(textBatch.mock.calls[0].arguments[0].length, 5);
  assert.equal(textBatch.mock.calls[0].arguments[0][4].text, '使用');
  const rows = textBatch.mock.calls[0].arguments[0];
  assert.deepEqual(rows.slice(0, 3).map(r => [r.x, r.y]), [[187.5, 362], [187.5, 449], [187.5, 476]]);
});

test('乐园合成提醒最多标一只可达的同款，冰封后隐藏', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_garden', JSON.stringify({ visited: true, basket: [{ id: 'cat', tier: 1 }, { id: 'cat', tier: 1 }] }));
  const { game, renderer, sprites } = makeRenderer(storage);
  game.startLevel(0);
  game.beginPlay();
  game.items = [new PondItem('cat', 160, 320, 18), new PondItem('cat', 240, 320, 18)];
  for (const i of [0, 1]) {
    const it = new PondItem('cat', 0, 0, 18);
    it.state = 'tray';
    game.tray[i] = it;
  }
  renderer.update(0.1, 0.1);
  renderer.render();
  assert.equal(sprites.filter(s => s === 'ui/home-icon-garden').length, 1);
  game.items.forEach(it => { it.frozen = true; });
  sprites.length = 0;
  renderer.render();
  assert.ok(!sprites.includes('ui/home-icon-garden'));
});

test('小挑战沿用开局、暂停与结算卡，精准奖励有对应反馈', () => {
  const { game, renderer, labels } = makeRenderer(undefined, { wireEvents: true });
  game.startLevel(0);
  game.intro = true;
  renderer.update(0.6, 0.6);
  renderer.render();
  assert.ok(labels.some(label => label.includes('可选 · 精准抓取 0/3')));
  game.beginPlay();
  game.preciseCount = game.preciseStreak = 2;
  const target = new PondItem('cat', game.claw.x, 315, 18);
  target.driftAmp = 0;
  game.items = [target];
  game.tap();
  for (let i = 0; i < 45 && game.claw.state === 'DROP'; i++) game.step(1 / 60);
  renderer.render();
  assert.ok(labels.some(label => label.includes('精准 ×3') && label.includes('+' + CONFIG.preciseScore)));
  game.paused = true;
  renderer.update(0.5, 0.5);
  renderer.render();
  assert.ok(labels.some(label => label.includes('已达成 · 精准抓取 3/3')));
  game.resume();
  game['endWin']();
  renderer.update(0.5, 0.5);
  renderer.skipWinAnimation();
  renderer.render();
  assert.ok(labels.some(label => label.includes('挑战达成') && label.includes('+' + CONFIG.challengeCoins)));
});

test('精准命中显示短提示，配对团子露出笑脸，结算同时展示本局表现与乐园进度', () => {
  const { game, renderer, labels, sprites } = makeRenderer(undefined, { wireEvents: true });
  game.startLevel(0);
  game.beginPlay();
  const target = new PondItem('cat', game.claw.x, 315, 18);
  target.driftAmp = 0;
  game.items = [target];
  renderer.update(0.02, 0.02);
  game.tap();
  for (let i = 0; i < 45 && game.claw.state === 'DROP'; i++) game.step(1 / 60);
  renderer.render();
  assert.ok(labels.includes('精准！'));
  for (let i = 0; i < 120; i++) game.step(1 / 60);
  const mate = new PondItem('cat', 0, 0, 18);
  mate.state = 'tray';
  game.tray[1] = mate;
  sprites.length = 0;
  renderer.render();
  assert.equal(sprites.filter(s => s === 'dolls-tray/cat-happy').length, 2);
  const third = new PondItem('cat', 0, 0, 18);
  third.state = 'tray';
  game.tray[2] = third;
  game.resolveTray();
  game['endFail']('time');
  renderer.update(0.5, 0.5);
  renderer.render();
  assert.ok(labels.includes(game.resultRecordText) && labels.includes(game.resultGardenText));
  assert.ok(game.revive());
  game['endWin']();
  labels.length = 0;
  renderer.update(0.5, 0.5);
  renderer.skipWinAnimation();
  renderer.render();
  assert.ok(labels.includes(game.resultRecordText) && labels.includes(game.resultGardenText));
});

test('gameplay HUD and pause hit target clear the WeChat capsule without a second board sprite', t => {
  const { ctx, game, renderer, tap, sprites } = makePropView();
  game.startLevel(50);
  game.intro = false;
  ctx.hasSprite = name => name === 'ui/shell-play-board-night';
  ctx.roundRect = () => {};
  ctx.translate = () => {};
  const geometry = t.mock.method(ctx, 'roundRect');
  const translations = t.mock.method(ctx, 'translate');
  const standardPause = renderer.playPauseHit;
  const capsuleBottom = 42;
  renderer.setHomeMuteTop(capsuleBottom);
  renderer.render();
  assert.deepEqual(sprites.filter(name => name.startsWith('ui/shell-play-')), ['ui/shell-play-board-night']);
  assert.ok(geometry.mock.calls.some(({ arguments: [x, y, w, h] }) => x === 16 && y === 24 && w === 343 && h === 85));
  const hudScale = renderer.playPauseHit.h / standardPause.h;
  assert.equal(hudScale, 1, 'the HUD stays full-height on the sampled WeChat layout');
  assert.ok(translations.mock.calls.some(({ arguments: [x, y] }) =>
    x === 0 && Math.abs(y + 24 * hudScale - (capsuleBottom + 6)) < 0.01));
  assert.ok(renderer.playPauseHit.y > standardPause.y);
  tap(339, 48);
  assert.equal(game.paused, false);
  assert.equal(game.claw.state, 'DROP');
  const pause = renderer.playPauseHit;
  tap(pause.x + pause.w / 2, pause.y + pause.h / 2);
  assert.equal(game.paused, true);
  renderer.setHomeMuteTop(null);
  assert.deepEqual(renderer.playPauseHit, standardPause);
});

test('局内布局：新池边与槽位分离，空库存显示为 0，飞行落点对齐新槽位', async () => {
  const { PLAY_TAP, TRAY_CENTER_Y, trayCenterX, deliveryOffset } = await import('../assets/scripts/view/play-layout.ts');
  const { ctx, game, renderer, tap, labels, sprites } = makePropView();
  game.props = { power: 2, shuffle: 1, undo: 2, wand: 0, hammer: 1 };
  ctx.hasSprite = () => true;
  const slotXs: number[] = [];
  ctx.roundRect = (x, y) => { if (y === 519) slotXs.push(x); };
  renderer.render();
  assert.deepEqual(sprites.filter(name => name.startsWith('ui/shell-play-')), ['ui/shell-play-board-beach']);
  assert.ok(labels.includes('0') && labels.includes('魔法棒'));
  assert.deepEqual(slotXs, [24, 71, 118, 165, 212, 259, 306]);
  tap(187, PLAY_TAP.y + PLAY_TAP.h + 1);
  assert.equal(game.claw.state, 'SWING');
  tap(187, PLAY_TAP.y + PLAY_TAP.h - 1);
  assert.equal(game.claw.state, 'DROP');
  for (let i = 0; i < CONFIG.traySlots; i++) {
    const [x, y] = deliveryOffset(i, 1);
    assert.equal(slotX(i) + x, trayCenterX(i));
    assert.equal(CONFIG.trayY + y, TRAY_CENTER_Y);
  }
});

test('双钩交换时提示占用规则栏，放钩恢复后才显示下次交换倒计时', () => {
  for (const level of [80, 200, 400]) {
    const { game, renderer, labels } = makeRenderer();
    game.startLevel(level - 1);
    game.beginPlay();
    game.twinSwapT = 0;
    game.update(1 / 60);
    assert.ok(game.twinSwapK < 1);
    if (level !== 80) assert.ok(game.cargoLocked);
    renderer.render();
    assert.ok(labels.includes('双钩交换中'), `第 ${level} 关`);
    assert.ok(!labels.some(text => text.includes('秒后交换')));
    if (level === 80) {
      assert.ok(game.mod);
      assert.ok(labels.includes(MODS[game.mod].name));
    }

    labels.length = 0;
    for (let i = 0; i <= RULE_CFG.twin.swapTime * 60; i++) game.update(1 / 60);
    assert.equal(game.twinSwapK, 1);
    renderer.render();
    assert.ok(!labels.includes('双钩交换中'));
    assert.ok(labels.some(text => text.includes('秒后交换')));
  }
});

test('首页调音浮层与静音章互不遮挡，音乐和音效独立调节，点浮层外不会误开局', () => {
  const { view, game, renderer, tapRect, labels } = makePropView();
  game.goMenu();
  renderer.setHomeMuteTop(46);
  const buttons = () => JSON.parse(view.renderGameToText()).buttons;
  const home = buttons();
  assert.equal(home.audio.y, home.mute.y);
  assert.ok(home.audio.x > home.mute.x + home.mute.w);
  assert.equal(home.music_0, undefined);
  tapRect(home.audio);
  renderer.render();
  assert.ok(labels.includes('音乐') && labels.includes('音效'));
  assert.equal(buttons().start, undefined);
  tapRect(buttons().music_0);
  assert.equal(renderer.sfx.musicVolume, 0);
  assert.equal(renderer.sfx.effectsVolume, 1);
  tapRect(home.mute);
  tapRect(buttons().effects_1);
  assert.equal(renderer.sfx.muted, true);
  assert.equal(renderer.sfx.effectsVolume, 1 / 3);
  renderer.render();
  assert.ok(labels.includes('已静音，点扬声器恢复声音'));
  tapRect(home.mute);
  assert.equal(renderer.sfx.muted, false);
  assert.equal(buttons().effects_1.label, '音效低（当前）');
  assert.equal(buttons().music_0.label, '音乐关（当前）');
  tapRect(home.start);
  renderer.advanceHome(1);
  assert.ok(buttons().start);
  assert.equal(game.scene, 'menu');
  assert.equal(buttons().effects_0, undefined);
});

test('暂停调音沿用静帧，调节后立即刷新，不触发继续、重开或放钩', () => {
  const { view, game, renderer, tapRect, labels } = makePropView();
  const buttons = () => JSON.parse(view.renderGameToText()).buttons;
  game.startLevel(0);
  game.beginPlay();
  assert.equal(buttons().music_1, undefined);
  game.pause();
  renderer.update(0.1, 0);
  tapRect(buttons().music_1);
  assert.equal(renderer.sfx.musicVolume, 1, '防误触时间内不修改音量');
  renderer.update(0.5, 0);
  renderer.renderIfNeeded();
  assert.equal(renderer.isIdle, true);
  const b = buttons();
  assert.ok(b.effects_3.y + b.effects_3.h < b.pauseResume.y);
  tapRect(b.music_2);
  tapRect(b.effects_0);
  assert.equal(renderer.sfx.musicVolume, 2 / 3);
  assert.equal(renderer.sfx.effectsVolume, 0);
  assert.equal(renderer.sfx.muted, false);
  assert.equal(game.paused, true);
  assert.equal(game.hooksUsed, 0);
  labels.length = 0;
  renderer.renderIfNeeded();
  assert.ok(labels.includes('音乐') && labels.includes('音效'));
  assert.equal(renderer.isIdle, true);
  renderer.sfx.setEffectsVolume(1);
  assert.equal(renderer.isIdle, false);
  tapRect(b.pauseResume);
  assert.equal(game.paused, false);
  assert.equal(buttons().effects_0, undefined);
});

test('暂停复用静帧时，小熊眨眼和睁眼分别刷新画面', () => {
  const { game, renderer, sprites } = makeRenderer();
  game.startLevel(0);
  game.beginPlay();
  game.pause();
  const advance = (dt: number) => {
    sprites.length = 0;
    renderer.update(dt, 0);
    renderer.renderIfNeeded();
  };
  advance(0.6);
  assert.ok(sprites.includes('dolls/bear-normal'));
  advance(1);
  assert.equal(sprites.length, 0);
  advance(0.45);
  assert.ok(sprites.includes('dolls/bear-blink'));
  advance(0.1);
  assert.ok(sprites.includes('dolls/bear-normal'));
  assert.ok(!sprites.includes('dolls/bear-blink'));
});

test('分享求助和贴纸奖励按钮跟随实际领取状态', () => {
  let day = '2026-12-14';
  const { game, renderer, labels } = makeRenderer(new MemoryStorage(), { today: () => day });
  game.startLevel(0);
  game.scene = 'fail';
  assert.equal(renderer.failShareLabel, BTN.failShare.label);
  assert.ok(game.shareHelp());
  assert.equal(renderer.failShareLabel, '分享求助');
  renderer.render();
  assert.ok(labels.includes('分享求助'));
  day = '2026-12-15';
  assert.equal(renderer.failShareLabel, BTN.failShare.label);
  game.goStickers();
  assert.equal(renderer.stickerClaimLabel, '集齐贴纸后领取');
  game.stars = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, 3]));
  assert.equal(renderer.stickerClaimLabel, BTN.stickerClaim.label);
  assert.ok(game.claimPage(0));
  renderer.render();
  assert.ok(labels.includes('本页已领取'));
});

test('暂停与失败卡片：按钮命中与新纸卡一致，失败救场显示实际可用的暂存格', () => {
  const { ctx, game, renderer, tap, tapRect, view, sprites } = makePropView();
  ctx.hasSprite = () => true;
  assert.equal(game.pause(), true);
  renderer.update(0.5, 0.5);
  renderer.render();
  assert.deepEqual(sprites.filter(name => name.startsWith('ui/shell-result-')), ['ui/shell-result-pause']);
  const pause = JSON.parse(view.renderGameToText()).buttons;
  assert.deepEqual(pause.pauseResume, { ...BTN.pauseResume, cx: 187.5, cy: 362 });
  assert.deepEqual(pause.mute, { x: 302, y: 167, w: 30, h: 30, cx: 317, cy: 182, label: '静音' });
  const muted = renderer.sfx.muted;
  tapRect(pause.mute);
  assert.equal(renderer.sfx.muted, !muted);
  tap(187, 320);
  assert.equal(game.paused, true);
  tapRect(pause.pauseResume);
  assert.equal(game.paused, false);

  game.props = { power: 0, shuffle: 0, undo: 1, wand: 0, hammer: 0 };
  game.tray[0] = new PondItem('cat', 0, 0, 20);
  game.stash[0] = new PondItem('rabbit', 0, 0, 20);
  (game as unknown as { endFail(reason: 'full'): void }).endFail('full');
  renderer.update(0.5, 0.5);
  renderer.render();
  assert.deepEqual(sprites.filter(name => name.startsWith('ui/shell-result-fail')), ['ui/shell-result-fail-rescue']);
  const fail = JSON.parse(view.renderGameToText()).buttons;
  assert.equal(fail.rescueWand.label, `智能暂存 ×1 · ${game.propPreview('undo')}`);
  assert.equal(fail.revive.label, `看广告复活 · ${game.revivePreview()}`);
  tapRect(fail.rescueWand);
  assert.equal(game.scene, 'play');
  assert.equal(game.props.undo, 0);
});

test('排行榜只提交当前榜单的合成外壳，不再绘制选关票据', () => {
  const { ctx, game, renderer, sprites } = makeRenderer();
  ctx.hasSprite = () => true;
  game.goRank('friends');
  renderer.render();
  assert.ok(sprites.includes('ui/shell-rank-backdrop'));
  assert.ok(sprites.includes('ui/shell-rank-card-friends'));
  assert.ok(!sprites.some(name => /^ui\/shell-(level-map|level-ticket|rank-tab)/.test(name)));
  sprites.length = 0;
  game.rankTab = 'daily';
  renderer.render();
  assert.ok(sprites.includes('ui/shell-rank-card-daily'));
  assert.ok(!sprites.includes('ui/shell-rank-card-friends'));
});

test('local ranking rows layer the corner badges over portraits and leave the share footer clear', () => {
  const { ctx, game, renderer, labels, sprites } = makeRenderer();
  ctx.hasSprite = () => true;
  renderer.rank.onShare = () => {};
  for (const tab of ['friends', 'global'] as const) {
    sprites.length = labels.length = 0;
    game.goRank(tab);
    renderer.render();
    const firstMedal = sprites.indexOf('ui/shell-rank-medal-gold');
    const portraits = sprites.filter(name => name.startsWith('ui/shell-rank-face-'));
    assert.ok(portraits.length > 3);
    assert.equal(sprites.filter(name => name === 'ui/shell-rank-medal-gold').length, portraits.length);
    assert.ok(sprites.slice(firstMedal).every(name => !name.startsWith('ui/shell-rank-face-')));
    assert.ok(sprites.includes('ui/shell-rank-share'));
    assert.ok(!labels.some(label => /总星数排序|全服前 20|模拟排名 · 不计入/.test(label)));
  }
});

test('小卖部、签到、图鉴、贴纸册和存钱罐的纸卡与操作保持一致', () => {
  const { ctx, game, renderer, view, tapRect, labels, sprites } = makePropView();
  ctx.hasSprite = () => true;
  const buttons = () => JSON.parse(view.renderGameToText()).buttons;
  const render = () => { renderer.update(0.6, 0.6); renderer.render(); };
  game.coins = 380;
  game.openShop();
  render();
  assert.equal(buttons().shop_4.y, 425);
  assert.equal(buttons().shopAd.y, 507);
  tapRect(buttons().shop_0);
  assert.equal(game.coins, 320);
  tapRect(buttons().shopBack);
  renderer.setHomeMuteTop(48);
  game.goSign();
  render();
  assert.ok(renderer.muteRect && renderer.muteRect.y >= 48 &&
    (renderer.muteRect.y + renderer.muteRect.h < 122 || renderer.muteRect.y > 553));
  tapRect(buttons().signClaim);
  assert.equal(game.signDays, 1);
  assert.equal(buttons().signClaim, undefined);
  tapRect(buttons().signClose);
  game.goCodex();
  render();
  assert.ok(labels.includes('？？？'));
  tapRect(buttons().codexNext);
  assert.equal(renderer.codexPg, 1);
  tapRect(buttons().codexBack);
  game.goStickers();
  render();
  tapRect(buttons().sticker_0);
  render();
  assert.ok(labels.includes('再点确认'));
  tapRect(buttons().sticker_0);
  assert.ok(game.stickerOwned(0));
  tapRect(buttons().stickerTopBack);
  game.goPiggy();
  render();
  assert.equal(buttons().piggyOpen.label, '攒到 200 可砸开');
  assert.ok(['shop-board', 'sign-card-0-1', 'codex-board', 'album-board', 'piggy']
    .every(id => sprites.includes(`ui/shell-collection-${id}`)));
  assert.ok(!sprites.some(id => /^ui\/shell-collection-(row-|sign-(65|139)-|page$)/.test(id)));
});

test('短提示使用共用纸卡并避开结算按钮', () => {
  const { ctx, game, renderer, sprites } = makePropView();
  ctx.hasSprite = () => true;
  const notices: { text: string; x: number; y: number }[] = [];
  ctx.text = (text, x, y) => { if (text === '测试提示' || text.startsWith('演示：看完广告获得')) notices.push({ text, x, y }); };
  renderer.showToast('测试提示');
  renderer.render();
  (game as unknown as { endWin(): void }).endWin();
  renderer.update(2.2, 2.2);
  renderer.skipWinAnimation();
  renderer.showToast('测试提示');
  renderer.render();
  game.openShop();
  renderer.showToast('测试提示');
  renderer.render();
  game.shopAdUsed = true;
  renderer.showToast('演示：看完广告获得 1 个强力抓');
  renderer.render();
  assert.deepEqual(notices.map(({ x, y }) => [x, y]), [[187.5, 486], [187.5, 580], [193.5, 564], [193.5, 564]]);
  assert.equal(sprites.filter(id => id === 'ui/shell-result-toast').length, 4);
});

test('garden facility feedback is anchored to the purchased row', () => {
  const { ctx, game, renderer } = makePropView();
  game.coins = 1000;
  game.goGarden();
  renderer.garden.enter();
  const sign = renderer.garden.controls.gardenZone_strawberry;
  renderer.garden.touchStart(sign.x + 4, sign.y + 4);
  const facilities = renderer.garden.controls.gardenFacilities;
  renderer.garden.touchStart(facilities.x + 4, facilities.y + 4);
  const row = renderer.garden.controls.gardenFacility_0;
  assert.ok(row);
  const receiptY: number[] = [];
  ctx.text = (label, _x, y) => { if (label.startsWith('摆好了')) receiptY.push(y); };
  renderer.garden.touchStart(row.x + 4, row.y + 4);
  renderer.render();
  assert.deepEqual(receiptY, [row.y + row.h / 2]);
});

test('the apartment floor button uses pink only when the floor is affordable', () => {
  const { ctx, game, renderer, sprites } = makePropView();
  ctx.hasSprite = () => true;
  game.coins = 1000;
  game.goGarden();
  assert.equal(game.gardenUnlockZone('apartment'), true);
  renderer.garden.enter();
  const tab = renderer.garden.controls.gardenApartment;
  renderer.garden.touchStart(tab.x + tab.w / 2, tab.y + tab.h / 2);
  for (const [coins, shell] of [[0, 'garden-floor'], [game.gardenZone('apartment').floorCost, 'garden-unlock']] as const) {
    game.coins = coins;
    sprites.length = 0;
    renderer.render();
    assert.deepEqual(sprites.filter(id => /^ui\/shell-garden-(floor|unlock)$/.test(id)), ['ui/shell-' + shell]);
  }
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

test('过关按顺序揭晓邮戳、团子、星星和首通奖励，不重复结算', t => {
  const { ctx, game, renderer, labels, sprites } = makeRenderer(undefined, { wireEvents: true });
  ctx.hasSprite = (name: string) => name === 'ui/shell-result-win-settled' || name === 'ui/shell-play-board-beach';
  const play = t.mock.method(renderer.sfx, 'play', () => {});
  game.startLevel(0);
  game.groupsDone = game.level.goal.n;
  game.checkGoal();
  for (let i = 0; i < Math.ceil((CONFIG.clearTime + 0.1) * 60); i++) game.step(1 / 60);
  assert.equal(game.scene, 'win');
  assert.equal(game.winStars, 3);
  const settledCoins = game.coins;
  game.winPiggy = 7;
  game.lastCatch = [{ id: 'cat', tier: 1 }, { id: 'cat', tier: 1 }];
  const drawAfter = (dt: number) => {
    labels.length = 0;
    sprites.length = 0;
    renderer.update(dt, dt);
    renderer.render();
  };
  const stars = () => play.mock.calls.filter(c => c.arguments[0] === 'starPop').map(c => c.arguments[1]);

  drawAfter(0.2);
  assert.ok(labels.includes('通关邮戳'));
  assert.ok(!labels.includes('闯关成功'));
  assert.ok(!labels.includes('本关得分'));
  assert.ok(labels.some(l => l.startsWith('目标')));
  assert.deepEqual(stars(), []);

  drawAfter(0.35);
  assert.ok(labels.includes('闯关成功'));
  assert.ok(!labels.includes('首次通关'));
  assert.ok(!labels.some(l => /^(目标|分数 )|^秒$/.test(l)), '团子入场前应淡出关内 HUD');
  const beforeDolls = sprites.filter(s => /^dolls\/.+-happy$/.test(s)).length;
  drawAfter(0.25);
  assert.equal(sprites.filter(s => /^dolls\/.+-happy$/.test(s)).length, beforeDolls + 3);

  drawAfter(0.2);
  assert.deepEqual(stars(), [0]);
  drawAfter(0.4);
  assert.deepEqual(stars(), [0, 1, 2]);
  assert.ok(!labels.includes('本关得分'));
  assert.ok(!labels.includes('+7'));
  drawAfter(0.25);
  assert.ok(!labels.includes('本关得分'));
  assert.ok(labels.includes('首次通关'));
  assert.ok(labels.includes('+7') && labels.includes('+2'), '存钱罐与带回的团子只显示数量');
  assert.ok(!labels.includes(String(game.winScore)), '得分必须逐步增长');

  drawAfter(0.65);
  assert.ok(labels.includes(String(game.winScore)));
  assert.ok(labels.includes(`+${game.winCoins}`));
  assert.ok(!labels.some(l => /本关得分|剩余时间|最高连击|带回乐园|存钱罐|金币/.test(l)));
  assert.ok(labels.includes('下一关'));
  assert.ok(labels.some(l => l.startsWith('目标')));
  assert.ok(labels.includes(`分数 ${game.winScore}`));
  assert.ok(labels.includes('秒') && labels.includes('强力抓'));
  assert.equal(sprites.filter(s => s === 'ui/shell-play-board-beach').length, 1);
  assert.ok(!sprites.includes('claw/carriage'), '停稳结算复用棋盘，不再重画被卡片遮挡的钩爪和池塘物品');
  assert.deepEqual(sprites.filter(s => s.startsWith('ui/shell-result-win')), ['ui/shell-result-win-settled']);
  assert.equal(game.coins, settledCoins);
  game.lastCatch.push({ id: 'cat', tier: 1 });
  drawAfter(0);
  assert.ok(labels.includes('+3'));
  game.lastCatch = [];
  drawAfter(0);
  assert.ok(labels.includes('+0'));
});

test('减少动态效果时立刻展示结算，仍为每颗获得的星播放音效', t => {
  const { game, renderer, labels } = makeRenderer(undefined, { rendererType: ReducedMotionRenderer });
  const play = t.mock.method(renderer.sfx, 'play', () => {});
  const burst = t.mock.method(renderer, 'burst', () => {});
  game.startLevel(0);
  game.groupsDone = game.level.goal.n;
  game.checkGoal();
  for (let i = 0; i < Math.ceil((CONFIG.clearTime + 0.1) * 60); i++) game.step(1 / 60);
  assert.equal(game.scene, 'win');
  assert.equal(game.winStars, 3);

  renderer.update(0.1, 0.1);
  renderer.render();
  assert.ok(labels.includes('闯关成功'));
  assert.ok(labels.includes('下一关'));
  const stars = () => play.mock.calls.filter(c => c.arguments[0] === 'starPop').map(c => c.arguments[1]);
  assert.deepEqual(stars(), []);
  renderer.update(0.9, 0.9);
  assert.deepEqual(stars(), [0]);
  renderer.update(0.4, 0.4);
  renderer.update(1, 1);
  assert.deepEqual(stars(), [0, 1, 2]);
  assert.equal(burst.mock.callCount(), 0);
});

test('过关空白处点击跳到最后一帧，下一关按钮不必等动画', t => {
  for (const firstTap of ['background', 'next'] as const) {
    const { game, renderer, labels } = makeRenderer();
    const play = t.mock.method(renderer.sfx, 'play', () => {});
    game.startLevel(0);
    game.groupsDone = game.level.goal.n;
    game.checkGoal();
    for (let i = 0; i < Math.ceil((CONFIG.clearTime + 0.1) * 60); i++) game.step(1 / 60);
    assert.equal(game.scene, 'win');
    const view = new GameView() as unknown as {
      game: ClawGame;
      renderer: Renderer;
      onTouch(e: { getUILocation(): { x: number; y: number } }): void;
    };
    view.game = game;
    view.renderer = renderer;
    const tap = (x: number, y: number) => view.onTouch({ getUILocation: () => ({ x, y: CONFIG.H - y }) });
    const tapNext = () => tap(BTN.next.x + BTN.next.w / 2, BTN.next.y + BTN.next.h / 2);

    if (firstTap === 'background') {
      tap(8, 300);
      renderer.update(0.016, 0.016);
      renderer.render();
      assert.equal(game.scene, 'win');
      assert.ok(labels.includes(String(game.winScore)));
      assert.ok(labels.includes('下一关'));
      renderer.update(2.3, 2.3);
      assert.ok(!play.mock.calls.some(c => c.arguments[0] === 'starPop'), '跳过不应叠播三声落星');
    }
    tapNext();
    assert.equal(game.scene, 'shop');
  }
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
  renderer.skipWinAnimation();
  renderer.render();
  assert.ok(labels.some(l => l.includes('百关纪念邮戳')), '百关首通结算页必须展示百关纪念邮戳');
  assert.ok(labels.includes(`+${game.winBossBonus?.coins}`));
  assert.ok(labels.includes(`×${game.winBossBonus?.propCount}`));
  assert.equal(friendHost.activeSlot?.slot, 'win-surpass', '结算页必须挂载 win-surpass 好友超越槽位');
  assert.ok(labels.some(l => l.includes('超越 @') || l.includes('已超过 @')), '一期结算页应渲染好友超越便签条');
  assert.equal(report.mock.callCount(), 0);
});

test('打开排行榜（RANK_BTN / 每日挑战入口）仅触发一次 RankingProvider 查询', async () => {
  const defer = async <T>(p: Promise<T>): Promise<T> => {
    await new Promise(resolve => setTimeout(resolve, 0));
    return p;
  };
  const setupCase = () => {
    const storage = new MemoryStorage();
    storage.setItem('tt_unlock', '20');
    const game = new ClawGame({ storage, random: seededRandom(3) });
    const base = new LocalSimRankingProvider(storage, () => game.dailyRec.day);
    const counts = { daily: 0, unclaimed: 0, weekly: 0 };
    const ranking: RankingProvider = {
      mode: 'local-sim' as const,
      getDailyBoard(day) {
        counts.daily += 1;
        return defer(base.getDailyBoard(day));
      },
      submitDailyScore(day, score, subScore, subScoreType, noProp) {
        return base.submitDailyScore(day, score, subScore, subScoreType, noProp);
      },
      getUnclaimedDailyReward(day) {
        counts.unclaimed += 1;
        return defer(base.getUnclaimedDailyReward(day));
      },
      claimDailyReward(day) {
        return base.claimDailyReward(day);
      },
      getWeeklyLeague(weekId) {
        counts.weekly += 1;
        return defer(base.getWeeklyLeague(weekId));
      },
      addWeeklyPoints(weekId, delta, source) {
        return base.addWeeklyPoints(weekId, delta, source);
      },
      claimWeeklyReward(weekId) {
        return base.claimWeeklyReward(weekId);
      },
    };
    const friendHost = new LocalFriendBoardHost(storage);
    const ctx = new Proxy({ begin() {}, end() {}, text() {}, setLineDash() {} }, {
      get: (target, key) => Reflect.get(target, key) ?? (() => {}),
    }) as unknown as Ctx2D;
    const renderer = new Renderer(ctx, game, storage, undefined, false, ranking, friendHost);
    const gv = new GameView() as unknown as {
      game: ClawGame;
      renderer: Renderer;
      ranking: RankingProvider;
      friendHost: LocalFriendBoardHost;
      onTouch(e: { getID(): number; getUILocation(): { x: number; y: number } }): void;
      update(dt: number): void;
    };
    gv.game = game;
    gv.renderer = renderer;
    gv.ranking = ranking;
    gv.friendHost = friendHost;
    const tapAt = (x: number, y: number) => gv.onTouch({
      getID: () => 1,
      getUILocation: () => ({ x, y: CONFIG.H - y }),
    });
    return { game, renderer, gv, counts, tapAt };
  };

  // 1) 从选关页点 RANK_BTN 进入 Tab 1
  const c1 = setupCase();
  c1.game.goLevels();
  c1.gv.update(1 / 60);
  c1.counts.daily = 0;
  c1.counts.unclaimed = 0;
  c1.counts.weekly = 0;
  c1.tapAt(RANK_BTN.x + RANK_BTN.w / 2, RANK_BTN.y + RANK_BTN.h / 2);
  assert.equal(c1.counts.daily, 0, 'onTouch 内不应提前重复调用 refresh');
  c1.gv.update(1 / 60);
  c1.gv.update(1 / 60);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(c1.counts.daily, 1, '点 RANK_BTN 进榜后 getDailyBoard 只能调用 1 次');
  assert.equal(c1.counts.unclaimed, 1, '点 RANK_BTN 进榜后 getUnclaimedDailyReward 只能调用 1 次');
  assert.equal(c1.counts.weekly, 1, '点 RANK_BTN 进榜后 getWeeklyLeague 只能调用 1 次');

  // 2) 从选关页点「每日挑战」直达 Tab 2（首帧 list 为空且异步在途时仍只触发 1 次查询）
  const c2 = setupCase();
  c2.game.goLevels();
  c2.gv.update(1 / 60);
  c2.counts.daily = 0;
  c2.counts.unclaimed = 0;
  c2.counts.weekly = 0;
  const dailyBtn = c2.renderer.mapControls.daily;
  c2.tapAt(dailyBtn.x + dailyBtn.w / 2, dailyBtn.y + dailyBtn.h / 2);
  assert.equal(c2.counts.daily, 0, 'onTouch 内不应提前重复调用 refresh');
  c2.gv.update(1 / 60);
  c2.gv.update(1 / 60);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(c2.counts.daily, 1, '点每日挑战进榜后 getDailyBoard 只能调用 1 次');
  assert.equal(c2.counts.unclaimed, 1, '点每日挑战进榜后 getUnclaimedDailyReward 只能调用 1 次');
  assert.equal(c2.counts.weekly, 1, '点每日挑战进榜后 getWeeklyLeague 只能调用 1 次');
});

test('RankingProvider 查询失败时不产生未捕获异常并渲染重试提示，点击重试恢复正常', async () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '15');
  const today = () => '2026-12-02';
  const base = new LocalSimRankingProvider(storage, today);
  let shouldFail = true;
  let queryCount = 0;
  const ranking: RankingProvider = {
    mode: 'local-sim' as const,
    async getDailyBoard(day) {
      queryCount += 1;
      if (shouldFail) throw new Error('mock daily board error');
      return base.getDailyBoard(day);
    },
    submitDailyScore: (d, s, sub, t, np) => base.submitDailyScore(d, s, sub, t, np),
    async getUnclaimedDailyReward(day) {
      if (shouldFail) throw new Error('mock unclaimed daily error');
      return base.getUnclaimedDailyReward(day);
    },
    claimDailyReward: d => base.claimDailyReward(d),
    async getWeeklyLeague(weekId) {
      if (shouldFail) throw new Error('mock weekly league error');
      return base.getWeeklyLeague(weekId);
    },
    addWeeklyPoints: (w, d, s) => base.addWeeklyPoints(w, d, s),
    claimWeeklyReward: w => base.claimWeeklyReward(w),
  };

  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown) => { unhandled.push(err); };
  process.on('unhandledRejection', onUnhandled);
  try {
    const { game, renderer, labels } = makeRenderer(storage, { today, ranking });

    // 1) 切入 Tab 2 时 getDailyBoard 拒绝：不产生 unhandledRejection，渲染重试状态且不死循环刷请求
    game.goRank('daily');
    renderer.update(0.1, 0.1);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(unhandled.length, 0, 'refresh 失败不应触发 unhandledRejection');
    const callsAfterFirstFail = queryCount;

    labels.length = 0;
    renderer.render();
    renderer.render();
    assert.equal(queryCount, callsAfterFirstFail, '失败状态下重复 render 不应死循环触发 refresh');
    assert.ok(labels.includes('加载失败，点击重试'), 'Tab 2 失败时应渲染轻量重试提示');
    assert.ok(!labels.includes('今日全服榜加载中…'), 'Tab 2 失败后不应卡死在加载中');

    // 2) 切换到 Tab 3 仍失败：渲染重试提示
    const weeklyTab = RANK_TABS.find(x => x.tab === 'weekly')!.rect;
    assert.equal(renderer.rank.onTap(weeklyTab.x + weeklyTab.w / 2, weeklyTab.y + weeklyTab.h / 2), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(unhandled.length, 0);
    labels.length = 0;
    renderer.render();
    assert.ok(labels.includes('加载失败，点击重试'), 'Tab 3 失败时应渲染轻量重试提示');
    assert.ok(!labels.includes('周赛小组数据加载中…'), 'Tab 3 失败后不应卡死在加载中');

    // 3) 恢复后点击重试卡片 -> 加载成功并恢复周赛与日榜显示
    shouldFail = false;
    const retryX = RANK_RETRY_BTN.x + RANK_RETRY_BTN.w / 2;
    const retryY = RANK_RETRY_BTN.y + RANK_RETRY_BTN.h / 2;
    assert.equal(renderer.rank.isListPoint(retryX, retryY), false, '失败重试按钮区域应允许直接点击而不被列表拖拽吞掉');
    assert.equal(renderer.rank.onTap(retryX, retryY), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(unhandled.length, 0);

    labels.length = 0;
    renderer.update(0.05, 0.05);
    renderer.render();
    assert.ok(!labels.includes('加载失败，点击重试'), '重试成功后应清空加载失败提示');
    assert.ok(labels.includes(WEEKLY_TIER_NAMES[0]), '重试成功后应渲染周赛段位与列表');

    const dailyTab = RANK_TABS.find(x => x.tab === 'daily')!.rect;
    assert.equal(renderer.rank.onTap(dailyTab.x + dailyTab.w / 2, dailyTab.y + dailyTab.h / 2), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    labels.length = 0;
    renderer.render();
    assert.ok(!labels.includes('加载失败，点击重试') && labels.some(l => l.endsWith('分')), '切回 Tab 2 应展示恢复后的日榜条目');
    assert.equal(renderer.rank.onTap(weeklyTab.x + weeklyTab.w / 2, weeklyTab.y + weeklyTab.h / 2), true);
    await new Promise(resolve => setTimeout(resolve, 15));

    // 4) 已有缓存数据时再次 refresh 失败，仍应展示顶部重试提示条并支持点击重试恢复
    shouldFail = true;
    await renderer.rank.refresh();
    labels.length = 0;
    renderer.update(0.05, 0.05);
    renderer.render();
    assert.ok(labels.includes('加载失败，点击重试'), '已有数据时 refresh 失败也应展示重试提示');
    shouldFail = false;
    const retryTopY = renderer.rank.controls.rankRetry.y + 16;
    assert.equal(renderer.rank.isListPoint(188, retryTopY), false, '顶部重试条不应被误判为列表拖拽区');
    assert.equal(renderer.rank.onTap(188, retryTopY), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    labels.length = 0;
    renderer.update(0.05, 0.05);
    renderer.render();
    assert.ok(!labels.includes('加载失败，点击重试'), '点击重试条恢复后应清除失败提示');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('claimDaily 与 claimWeekly 失败时不抛未捕获异常并释放 claiming 锁', async () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '15');
  const today = () => '2026-12-02';
  const base = new LocalSimRankingProvider(storage, today);
  await base.submitDailyScore('2026-12-01', 9800, 22, 'time', true);
  await base.addWeeklyPoints(isoWeekId('2026-11-25'), 320, 'level');

  let failDailyClaim = true;
  let failWeeklyClaim = true;
  const ranking: RankingProvider = {
    mode: 'local-sim' as const,
    getDailyBoard: d => base.getDailyBoard(d),
    submitDailyScore: (d, s, sub, t, np) => base.submitDailyScore(d, s, sub, t, np),
    getUnclaimedDailyReward: d => base.getUnclaimedDailyReward(d),
    async claimDailyReward(day) {
      if (failDailyClaim) throw new Error('claim daily failed');
      return base.claimDailyReward(day);
    },
    getWeeklyLeague: w => base.getWeeklyLeague(w),
    addWeeklyPoints: (w, d, s) => base.addWeeklyPoints(w, d, s),
    async claimWeeklyReward(weekId) {
      if (failWeeklyClaim) throw new Error('claim weekly failed');
      return base.claimWeeklyReward(weekId);
    },
  };

  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown) => { unhandled.push(err); };
  process.on('unhandledRejection', onUnhandled);
  try {
    const { game, renderer, labels } = makeRenderer(storage, { today, ranking });
    await renderer.rank.refresh();
    game.goRank('daily');
    renderer.update(0.05, 0.05);

    // 1) claimDaily 失败
    const coins0 = game.coins;
    assert.equal(renderer.rank.onTap(DAILY_CLAIM_BTN.x + 20, DAILY_CLAIM_BTN.y + 10), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(unhandled.length, 0, 'claimDaily 失败不应触发 unhandledRejection');
    assert.equal(game.coins, coins0);
    labels.length = 0;
    renderer.update(0.02, 0.02);
    renderer.render();
    assert.ok(labels.some(l => l.includes('领取失败')), 'claimDaily 失败应给出轻提示');

    // 恢复后再次点击可成功领取（说明 claiming 锁已释放）
    failDailyClaim = false;
    assert.equal(renderer.rank.onTap(DAILY_CLAIM_BTN.x + 20, DAILY_CLAIM_BTN.y + 10), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.ok(game.coins >= coins0 + 80, 'claiming 锁释放后重试 claimDaily 应成功到账');

    // 2) claimWeekly 失败
    const weeklyTab = RANK_TABS.find(x => x.tab === 'weekly')!.rect;
    assert.equal(renderer.rank.onTap(weeklyTab.x + weeklyTab.w / 2, weeklyTab.y + weeklyTab.h / 2), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    const coins1 = game.coins;
    assert.equal(renderer.rank.onTap(WEEKLY_CLAIM_BTN.x + 20, WEEKLY_CLAIM_BTN.y + 10), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(unhandled.length, 0, 'claimWeekly 失败不应触发 unhandledRejection');
    assert.equal(game.coins, coins1);
    labels.length = 0;
    renderer.update(0.02, 0.02);
    renderer.render();
    assert.ok(labels.some(l => l.includes('领取失败')), 'claimWeekly 失败应给出轻提示');

    // 恢复后再次点击可成功领取（说明 claiming 锁已释放）
    failWeeklyClaim = false;
    assert.equal(renderer.rank.onTap(WEEKLY_CLAIM_BTN.x + 20, WEEKLY_CLAIM_BTN.y + 10), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.ok(game.coins > coins1, 'claiming 锁释放后重试 claimWeekly 应成功到账');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

interface MockSpyCall {
  arguments: unknown[];
}

interface MockTestContext {
  mock: {
    method(
      target: object,
      methodName: string,
      implementation: (...args: unknown[]) => unknown,
    ): { mock: { calls: MockSpyCall[] } };
  };
}

test('C1/I2/I3/I4/I5/I6/I7 回归：限钩复活文案、每日返回选关视口、日榜单位统一、寻宝HUD、周赛音效、对比度溢出与好友宿主去重', async (t: MockTestContext) => {
  // 1) C1: 限钩满槽 0 钩失败复活提示（即使持有 undo 也不退回挪一挪按钮，直接显示续钩复活提示）
  {
    const { game, renderer, labels } = makeRenderer();
    game.startLevel(6);
    game.props = { ...game.props, wand: 0, undo: 1 };
    game.tray[0] = new PondItem('cat', 0, 0, 15);
    game.hooksLeft = 0;
    (game as unknown as { endFail(r: string): void }).endFail('full');
    renderer.update(0.5, 0.5);
    renderer.render();
    assert.ok(
      labels.includes(game.revivePreview()) && game.revivePreview().includes(`${CONFIG.reviveHooks} 钩`),
      '限钩满槽且余钩为 0 时失败面板应提示续钩文案',
    );
  }

  // 2) I2: 低关玩家打完高章每日挑战返回选关页保持在自己解锁章节
  {
    const storage = new MemoryStorage();
    storage.setItem('tt_unlock', '10');
    const { game, renderer } = makeRenderer(storage, { today: () => '2026-12-04' });
    game.goLevels();
    renderer.update(1 / 60, 1 / 60);
    assert.equal(renderer.page, 0);

    game.startDaily();
    assert.ok(Math.floor(game.levelIdx / CHAPTER_SIZE) >= 3, '每日挑战模板应位于高章');
    (game as unknown as { endWin(): void }).endWin();
    renderer.update(1 / 60, 1 / 60);
    game.goLevels();
    renderer.update(1 / 60, 1 / 60);
    assert.equal(renderer.page, 0, '每日挑战过关返回选关页时视口必须停留在解锁章');

    // 从每日挑战局内直接退出回选关页也保持在解锁章
    game.startDaily();
    renderer.update(1 / 60, 1 / 60);
    game.goLevels();
    renderer.update(1 / 60, 1 / 60);
    assert.equal(renderer.page, 0, '每日挑战局内退出回选关页时视口也必须停留在解锁章');
  }

  // 3) I3: 限钩每日挑战日（2026-12-02, hookLimit=22），全榜 21 人统一显示「余X钩」不混用「秒」
  {
    const storage = new MemoryStorage();
    storage.setItem('tt_unlock', '20');
    const today = () => '2026-12-02';
    const ranking = new LocalSimRankingProvider(storage, today);
    const { game, renderer, labels } = makeRenderer(storage, { today, ranking });
    const preview = game.dailyPreview();
    assert.ok((preview.hookLimit ?? 0) > 0, '2026-12-02 应为限钩每日挑战日');
    const maxMapped = Math.max(1, Math.floor((preview.hookLimit ?? 1) * 0.45));
    await ranking.submitDailyScore('2026-12-02', 3600, 6, 'hooks', true);
    game.goRank('daily');
    await renderer.rank.refresh();
    renderer.update(0.3, 0.3);

    labels.length = 0;
    for (let s = 0; s < 12; s++) {
      renderer.render();
      renderer.rank.onDrag(-180);
    }
    const hookLabels = labels.filter(l => /^余\d+钩$/.test(l));
    const secLabels = labels.filter(l => /^余\d+秒$/.test(l));
    assert.ok(hookLabels.length >= 20, `限钩每日日榜应全员以 钩 为单位（实际 ${hookLabels.length}）`);
    assert.equal(secLabels.length, 0, `限钩每日日榜不得出现 秒 单位（实际 ${secLabels.join(',')}）`);
    // 验证模拟 Bot 的映射钩数落在 1..floor(hookLimit * 0.45) 范围内
    const botNums = hookLabels.filter(l => l !== '余6钩').map(l => Number(l.slice(1, -1)));
    assert.ok(botNums.length > 0 && botNums.every(n => n >= 1 && n <= maxMapped), 'Bot 映射余钩应落在 1..0.45*hookLimit');
  }

  // 4) I4: 寻宝 HUD 计数改为 `${cur} / ${n}` 且礼盒图标与左右文案间距 >= 6px
  {
    const storage = new MemoryStorage();
    const game = new ClawGame({ storage, random: seededRandom(1) });
    const labels: string[] = [];
    const translations: Array<[number, number]> = [];
    const ctx = new Proxy({
      begin() {},
      end() {},
      text: (label: string) => labels.push(label),
      translate: (x: number, y: number) => translations.push([x, y]),
      setLineDash() {},
    }, {
      get: (target, key) => Reflect.get(target, key) ?? (() => {}),
    }) as unknown as Ctx2D;
    const renderer = new Renderer(ctx, game, storage);
    game.startLevel(13);
    game.intro = false;
    renderer.update(0.05, 0.05);
    renderer.render();
    const n = game.level.goal.n;
    assert.ok(labels.includes(`0 / ${n}`), '寻宝 HUD 右侧应显示 0 / n');
    assert.ok(!labels.some(l => l.includes('已救')), '寻宝 HUD 不应再带 已救 前缀');
    const boxPos = translations.find(([, y]) => y === 45);
    assert.ok(boxPos, '应绘制 y=45 的迷你礼盒图标');
    const textW = (s: string, size: number) => Array.from(s).reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? size * 1.05 : size * 0.6), 0);
    const leftRightEdge = 93 + textW('目标  打捞大礼盒', 11.5);
    const rightLeftEdge = 257 - textW(`0 / ${n}`, 13);
    assert.ok((boxPos![0] - 5) - leftRightEdge >= 6, '礼盒左边缘与目标文案间距应 >= 6px');
    assert.ok(rightLeftEdge - (boxPos![0] + 5) >= 6, '礼盒右边缘与进度计数间距应 >= 6px');
  }

  // 5) I5: 周赛领奖音效：晋级仅播一次 rankUp；未晋级仅播 coin 且不播 rankUp
  {
    const today = () => '2026-12-02';
    const now = () => Date.UTC(2026, 11, 2, 12);

    // 5a) 晋级领奖：仅播 rankUp（不与 rescue/coin 双响）
    const sPromo = new MemoryStorage();
    sPromo.setItem('tt_unlock', '20');
    const rPromo = new LocalSimRankingProvider(sPromo, today, now);
    await rPromo.addWeeklyPoints(isoWeekId('2026-11-25'), 320, 'level');
    const mPromo = makeRenderer(sPromo, { today, now, ranking: rPromo, wireEvents: true });
    try {
      const spyPromo = t.mock.method(mPromo.renderer.sfx, 'play', () => {});
      mPromo.game.goRank('weekly');
      await mPromo.renderer.rank.refresh();
      assert.equal(mPromo.renderer.rank.onTap(WEEKLY_CLAIM_BTN.x + 20, WEEKLY_CLAIM_BTN.y + 10), true);
      await new Promise(resolve => setTimeout(resolve, 15));
      const promoCalls = spyPromo.mock.calls.map((c: MockSpyCall) => c.arguments[0]);
      assert.deepEqual(promoCalls, ['rankUp'], '周赛晋级领奖应只播放一次 rankUp，不得与 grantRankReward 双响');
    } finally {
      mPromo.renderer.stopRecurringSfx();
      mPromo.renderer.sfx.destroy();
    }

    // 5b) 未晋级领奖（第 >8 名）：仅播 coin，不播 rankUp
    const sStay = new MemoryStorage();
    sStay.setItem('tt_unlock', '20');
    const rStay = new LocalSimRankingProvider(sStay, today, now);
    await rStay.addWeeklyPoints(isoWeekId('2026-11-25'), 10, 'level');
    const mStay = makeRenderer(sStay, { today, now, ranking: rStay, wireEvents: true });
    try {
      const spyStay = t.mock.method(mStay.renderer.sfx, 'play', () => {});
      mStay.game.goRank('weekly');
      await mStay.renderer.rank.refresh();
      assert.equal(mStay.renderer.rank.onTap(WEEKLY_CLAIM_BTN.x + 20, WEEKLY_CLAIM_BTN.y + 10), true);
      await new Promise(resolve => setTimeout(resolve, 15));
      const stayCalls = spyStay.mock.calls.map((c: MockSpyCall) => c.arguments[0]);
      assert.ok(!stayCalls.includes('rankUp'), '未晋级周赛领奖不得播放 rankUp');
      assert.deepEqual(stayCalls, ['coin'], '未晋级周赛领奖应只播放一次 coin');
    } finally {
      mStay.renderer.stopRecurringSfx();
      mStay.renderer.sfx.destroy();
    }
  }

  // 6) I6: rank-view 对比度颜色与满段位长称号缩放不溢出
  {
    const storage = new MemoryStorage();
    storage.setItem('tt_unlock', '110');
    storage.setItem('tt_cosmetics', JSON.stringify({
      badges: ['stamp_100', 'weekly_crown'],
      titles: ['团子大魔王·荣耀连冠'],
      stampCount: 1,
    }));
    const today = () => '2026-12-02';
    const base = new LocalSimRankingProvider(storage, today);
    const longRank: RankingProvider = {
      ...base,
      mode: 'local-sim',
      getDailyBoard: d => base.getDailyBoard(d),
      submitDailyScore: (d, s, sub, ty, np) => base.submitDailyScore(d, s, sub, ty, np),
      getUnclaimedDailyReward: d => base.getUnclaimedDailyReward(d),
      claimDailyReward: d => base.claimDailyReward(d),
      addWeeklyPoints: (w, d, r) => base.addWeeklyPoints(w, d, r),
      claimWeeklyReward: w => base.claimWeeklyReward(w),
      async getWeeklyLeague(weekId) {
        const st = await base.getWeeklyLeague(weekId);
        return { ...st, tier: 4, crowns: 12 };
      },
    };
    const recorded: Array<{ text: string; size: number; color?: string }> = [];
    const game = new ClawGame({ storage, today, random: seededRandom(1) });
    const ctx = new Proxy({
      begin() {},
      end() {},
      text: (label: string, _x: number, _y: number, o?: { size?: number; color?: string }) => {
        recorded.push({ text: label, size: o?.size ?? 14, color: o?.color });
      },
      setLineDash() {},
    }, {
      get: (target, key) => Reflect.get(target, key) ?? (() => {}),
    }) as unknown as Ctx2D;
    const renderer = new Renderer(ctx, game, storage, undefined, false, longRank);
    game.goRank('weekly');
    await renderer.rank.refresh();
    renderer.update(0.3, 0.3);
    renderer.render();

    const promoLine = recorded.find(r => r.text === '▲ 前 8 名晋级线 ▲');
    assert.equal(promoLine?.color, '#C8394F', '晋级线文案应使用高对比 PAL.danger');
    const rank4 = recorded.find(r => r.text === '4');
    assert.equal(rank4?.color, '#4A2E24', '前 8 名徽章数字应使用高对比 PAL.btnInk');
    const titleLine = recorded.find(r => r.text.startsWith('称号：团子大魔王·荣耀连冠'));
    assert.ok(titleLine, '应渲染满段位长称号与连冠邮戳');
    const textW = (s: string, size: number) => Array.from(s).reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? size * 1.05 : size * 0.6), 0);
    assert.ok(textW(titleLine!.text, titleLine!.size) <= 240, '满段位长称号行宽度不可超出卡片右边界');

    // Tab 1 摘要条无邮戳时展示长称号胶囊也不溢出 92px
    storage.setItem('tt_cosmetics', JSON.stringify({
      badges: ['weekly_crown'],
      titles: ['团子大魔王·荣耀连冠'],
      stampCount: 0,
    }));
    recorded.length = 0;
    game.goRank('friends');
    renderer.update(0.3, 0.3);
    renderer.render();
    const pillTitle = recorded.find(r => r.text.startsWith('团子大魔王'));
    assert.ok(pillTitle, '好友榜摘要条应展示长称号胶囊');
    assert.ok(textW(pillTitle!.text, pillTitle!.size) <= 82, 'Tab 1 长称号胶囊不得超出 92px 胶囊安全宽度');
  }

  // 8) 润色回归：限钩压哨夸奖 & HUD >=100 / >=1000 关字号缩档
  {
    const recorded: Array<{ text: string; size: number }> = [];
    const storage = new MemoryStorage();
    storage.setItem('tt_unlock', '1005');
    let rendererRef: InstanceType<typeof Renderer> | null = null;
    const game = new ClawGame({ storage, random: seededRandom(1), emit: e => rendererRef?.onEvent(e) });
    const ctx = new Proxy({
      begin() {},
      end() {},
      text: (label: string, _x: number, _y: number, o?: { size?: number }) => {
        recorded.push({ text: label, size: o?.size ?? 14 });
      },
      setLineDash() {},
    }, {
      get: (target, key) => Reflect.get(target, key) ?? (() => {}),
    }) as unknown as Ctx2D;
    const renderer = new Renderer(ctx, game, storage);
    rendererRef = renderer;
    try {
      game.startLevel(99);
      game.intro = false;
      recorded.length = 0;
      renderer.render();
      assert.equal(recorded.find(r => r.text === '100')?.size, 16, '3 位数关卡号应缩为 16px');

      game.startLevel(999);
      game.intro = false;
      recorded.length = 0;
      renderer.render();
      assert.equal(recorded.find(r => r.text === '1000')?.size, 13, '4 位数关卡号应缩为 13px');

      game.startLevel(6);
      game.intro = false;
      game.hooksLeft = 1;
      game.groupsDone = game.level.goal.n;
      game.checkGoal();
      renderer.update(0.35, 0.35);
      recorded.length = 0;
      renderer.render();
      assert.ok(recorded.some(r => r.text === '压哨过关！'), '限钩关余钩 <= 1 过关应触发压哨过关印章');
    } finally {
      renderer.stopRecurringSfx();
      renderer.sfx.destroy();
    }
  }

  // 7) I7: FriendBoardHost.showBoard / hideBoard 在连续 60fps 渲染中去重，不每帧重复触发
  {
    const storage = new MemoryStorage();
    storage.setItem('tt_unlock', '20');
    const baseHost = new LocalFriendBoardHost(storage);
    let showCalls = 0;
    let hideCalls = 0;
    const spyHost: FriendBoardHost = {
      mode: 'local-sim',
      submitFriendProgress: (lv, st) => baseHost.submitFriendProgress(lv, st),
      showBoard(slot, rect) {
        showCalls += 1;
        baseHost.showBoard(slot, rect);
      },
      hideBoard() {
        hideCalls += 1;
        baseHost.hideBoard();
      },
      getSimEntries: () => baseHost.getSimEntries(),
    };
    const { game, renderer } = makeRenderer(storage, { friendHost: spyHost });
    game.goRank('friends');
    await renderer.rank.refresh();

    // 连续渲染 5 帧 Tab 1：showBoard 只应调用 1 次，hideBoard 0 次
    for (let i = 0; i < 5; i++) {
      renderer.update(1 / 60, 1 / 60);
      renderer.render();
    }
    assert.equal(showCalls, 1, '连续 5 帧渲染 Tab 1 时 showBoard 只应调用 1 次');
    assert.equal(hideCalls, 0);

    // 切到 Tab 2 并连续渲染 5 帧：hideBoard 只应调用 1 次（非 5 次）
    const dailyTab = RANK_TABS.find(x => x.tab === 'daily')!.rect;
    assert.equal(renderer.rank.onTap(dailyTab.x + dailyTab.w / 2, dailyTab.y + dailyTab.h / 2), true);
    for (let i = 0; i < 5; i++) {
      renderer.update(1 / 60, 1 / 60);
      renderer.render();
    }
    assert.equal(hideCalls, 1, '切换到 Tab 2 并连续渲染 5 帧时 hideBoard 只应调用 1 次');

    // 切回 Tab 1 再离开排行榜：各再触发 1 次
    const friendsTab = RANK_TABS.find(x => x.tab === 'friends')!.rect;
    assert.equal(renderer.rank.onTap(friendsTab.x + friendsTab.w / 2, friendsTab.y + friendsTab.h / 2), true);
    renderer.update(1 / 60, 1 / 60);
    renderer.render();
    assert.equal(showCalls, 2);
    game.goLevels();
    renderer.update(1 / 60, 1 / 60);
    assert.equal(hideCalls, 2);
  }
});

test('10 章池塘主题、第 6 章月夜装饰及新元素精灵化渲染校验', t => {
  const report = t.mock.method(console, 'error', () => {});
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));

  assert.equal(POND_THEMES.length, 10, '应包含全部 10 大章节的池塘主题');
  assert.equal(CHAPTER_PALETTE.length, 10);
  assert.equal(POND_THEMES[5].sticker, 'pond/sticker-night', '第 6 章池塘仍使用新月与萤火贴纸');
  for (const theme of POND_THEMES) {
    assert.ok(manifest.sprites[theme.sticker], `池塘主题贴纸 ${theme.sticker} 必须在 manifest 中注册`);
    if (theme.tint) {
      assert.ok(manifest.sprites[theme.tint], `池塘水体渐变精灵 ${theme.tint} 必须在 manifest 中注册`);
    }
  }
  assert.equal(POND_THEMES[0].tint, null, '第 1 章池塘应复用原生 pond/frame，零额外水体过绘');
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '100');
  const { ctx, game, renderer, sprites } = makeRenderer(storage);
  for (let ch = 0; ch < 10; ch++) {
    sprites.length = 0;
    game.startLevel(ch * 10);
    renderer.update(1 / 60, 1 / 60);
    renderer.render();
    assert.ok(
      sprites.includes(POND_THEMES[ch].sticker),
      `第 ${ch + 1} 章池塘应绘制角落贴纸 ${POND_THEMES[ch].sticker}`,
    );
    const board = POND_THEMES[ch].sticker.replace('pond/sticker-', 'ui/shell-play-board-');
    ctx.hasSprite = name => name === board;
    sprites.length = 0;
    renderer.render();
    assert.deepEqual(sprites.filter(name => name.startsWith('ui/shell-play-board-')), [board]);
    assert.equal(manifest.sprites[board].rasterScale, 2);
    assert.equal(manifest.sprites[board].w / manifest.sprites[board].rasterScale, CONFIG.W);
    assert.equal(manifest.sprites[board].h / manifest.sprites[board].rasterScale, CONFIG.H);
    assert.ok(!sprites.includes(POND_THEMES[ch].sticker));
    ctx.hasSprite = () => false;
  }

  // 检验新元素（荷叶、礼盒、双胞胎蝴蝶结、变脸星徽、限钩金钩牌、萤火虫）均走图集精灵渲染
  sprites.length = 0;
  game.startLevel(25); // 含荷叶 / 双胞胎
  const rng = seededRandom(7);
  game.items.push(
    new PondItem('treasure', 120, 360, rng),
    new PondItem('firefly', 180, 360, rng),
  );
  const morphDoll = game.items.find(it => (DOLL_IDS as readonly string[]).includes(it.typeId));
  assert.ok(morphDoll, '关卡内应有普通团子');
  morphDoll.morphId = 'mochi';
  morphDoll.twinPair = true;
  renderer.update(1 / 60, 1 / 60);
  renderer.render();
  assert.ok(sprites.includes('items/gift-box'), '寻宝礼盒应使用 items/gift-box 精灵');
  assert.ok(sprites.includes('items/firefly'), '萤火虫应使用 items/firefly 精灵');
  assert.ok(sprites.includes('items/twin-bow'), '双胞胎蝴蝶结应使用 items/twin-bow 精灵');
  assert.ok(sprites.includes('items/morph-star'), '变脸星徽应使用 items/morph-star 精灵');
  assert.ok(sprites.includes('items/lotus-leaf'), '荷叶应使用 items/lotus-leaf 精灵');

  // 限钩关时钟星使用 items/hook-card 精灵
  sprites.length = 0;
  game.startLevel(6); // Ch.1 第 7 关限钩教学关
  game.items.push(new PondItem('star', 200, 380, rng));
  renderer.update(1 / 60, 1 / 60);
  renderer.render();
  assert.ok(sprites.includes('items/hook-card'), '限钩关加钩牌应使用 items/hook-card 精灵');

  assert.equal(report.mock.callCount(), 0);
});

test('表现层震屏采用确定性 Trauma 平方正弦曲线，归零后无偏移残留', () => {
  const prePaperTranslates: [number, number][] = [];
  let sawPaper = false;
  const ctx = new Proxy({
    begin: () => { sawPaper = false; prePaperTranslates.length = 0; },
    end: () => {},
    hasSprite: (name: string) => name === 'ui/shell-play-board-beach',
    spriteAt: (name: string) => { if (name === 'ui/shell-play-board-beach') sawPaper = true; },
    translate: (x: number, y: number) => { if (!sawPaper) prePaperTranslates.push([x, y]); },
  }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  }) as unknown as Ctx2D;
  const storage = new MemoryStorage();
  const game = new ClawGame({ storage, random: seededRandom(1) });
  const ranking = new LocalSimRankingProvider(storage, () => game.dailyRec.day);
  const friendHost = new LocalFriendBoardHost(storage);
  const renderer = new Renderer(ctx, game, storage, undefined, false, ranking, friendHost);
  game.startLevel(0);

  // 轻震 vs 满震：按 trauma² 平方曲线，满震振幅远大于轻震，且同一状态下连续渲染确定一致（非每帧随机白噪）
  game.addShake(4.5);
  renderer.render();
  assert.equal(prePaperTranslates.length, 1, '有震动时背景绘制前应施加一次画面偏移');
  const lightFirst = prePaperTranslates[0];
  renderer.render();
  assert.deepEqual(prePaperTranslates[0], lightFirst, '未推进时间时同一相位应输出确定性偏移而非随机抖动');

  game.shake = 14;
  renderer.render();
  assert.equal(prePaperTranslates.length, 1);
  const heavyFirst = prePaperTranslates[0];
  const lightMag = Math.hypot(lightFirst[0], lightFirst[1]);
  const heavyMag = Math.hypot(heavyFirst[0], heavyFirst[1]);
  assert.ok(heavyMag > lightMag * 6, `满震振幅(${heavyMag.toFixed(2)})应按平方曲线远大于轻震(${lightMag.toFixed(2)})`);

  // 推进时间并衰减归零：背景绘制前不再施加任何画面位移
  for (let i = 0; i < 40; i++) {
    game.step(1 / 60);
    renderer.update(1 / 60, 1 / 60);
  }
  assert.equal(game.shake, 0);
  renderer.render();
  assert.equal(prePaperTranslates.length, 0, '震屏归零后背景前不应再施加任何画面位移');
});

test('GameView.advanceTime 与 renderGameToText：支持冻结确定性步进并输出各场景语义按钮', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '5');
  storage.setItem('tt_coins', '200');
  const { game, renderer } = makeRenderer(storage);
  const view = new GameView();
  Object.assign(view as unknown as Record<string, unknown>, { game, renderer });

  // 菜单场景：仅暴露单主按钮「开始游戏」与左上角静音圆章，不含重复快捷入口
  game.goMenu();
  const menuSnap = JSON.parse(view.renderGameToText());
  assert.equal(menuSnap.scene, 'menu');
  assert.equal(menuSnap.coordSystem, '375x667 top-left origin');
  assert.ok(menuSnap.buttons.start && menuSnap.buttons.mute && !menuSnap.buttons.home_sign && !menuSnap.buttons.home_rank);

  // 选关场景：暴露继续闯关、每日挑战与 5 个底栏入口
  game.goLevels();
  const lvSnap = JSON.parse(view.renderGameToText());
  assert.equal(lvSnap.scene, 'levels');
  assert.ok(lvSnap.buttons.hubPlay && lvSnap.buttons.hubDaily && lvSnap.buttons.tab_shop && lvSnap.buttons.tab_sign);

  // 局前准备卡：暴露 3 项加成与开始/返回按钮
  game.openPrep(1);
  const prepSnap = JSON.parse(view.renderGameToText());
  assert.equal(prepSnap.scene, 'prep');
  assert.ok(prepSnap.buttons.prepStart && prepSnap.buttons.prepClose && prepSnap.buttons.boost_time);

  // 对局中：测试冻结后 update 不再推进时间，由 advanceTime 按固定 1/60s 精确推进
  game.startLevel(0);
  const t0 = game.timeLeft;
  view.setTestFrozen(true);
  view.update(0.05);
  assert.equal(game.timeLeft, t0, 'setTestFrozen(true) 期间实时 update 不得推进游戏时间');
  const playSnap = JSON.parse(view.advanceTime(1000));
  assert.equal(playSnap.scene, 'play');
  assert.ok(Math.abs(t0 - playSnap.timeLeft - 1.0) < 0.05, `advanceTime(1000) 应精确推进约 1 秒（剩余 ${playSnap.timeLeft}）`);
  assert.ok(playSnap.buttons.pause && playSnap.buttons.pondTap && playSnap.buttons.prop_wand);

  // 暂停卡片：只暴露暂停三钮而非放钩区
  game.pause();
  const pauseSnap = JSON.parse(view.renderGameToText());
  assert.equal(pauseSnap.paused, true);
  assert.ok(pauseSnap.buttons.pauseResume && pauseSnap.buttons.pauseRetry && pauseSnap.buttons.pauseLevels);
  assert.equal(pauseSnap.buttons.pondTap, undefined);
  view.setTestFrozen(false);
});

test('常态暂停章与关卡规则底图可复用，按压时暂停章保留动态缩放', t => {
  const { ctx, game, renderer } = makeRenderer();
  game.startLevel(14);
  game.beginPlay();
  const keys: string[] = [];
  t.mock.method(ctx, 'drawStaticGraphics', (key: string, draw: () => void) => { keys.push(key); draw(); });
  renderer.render();
  assert.ok(keys.some(k => k.startsWith('play-rule-')));
  assert.ok(keys.some(k => k.startsWith('play-pause-')));
  keys.length = 0;
  t.mock.method(renderer, 'btnScale', k => k === 'pause' ? .94 : 1);
  renderer.render();
  assert.ok(!keys.some(k => k.startsWith('play-pause-')));
  keys.length = 0;
  Object.assign(ctx, { hasOpenGraphics: true });
  renderer.render();
  assert.ok(!keys.some(k => k.startsWith('play-rule-')), '已有动态矢量批时不另开节点');
});

test('对局高频路径：HUD/槽位/道具栏走静态矢量缓存，无光环跳过裁剪，微信端粒子封顶 72', t => {
  const { ctx, game, renderer } = makeRenderer();
  game.startLevel(0);
  game.intro = false;
  // 确保池中仅有普通团子且槽位为空，验证空光环时跳过 Stencil pushClip
  for (const it of game.items) {
    it.shiny = false;
    it.golden = false;
    it.honey = false;
    it.magnet = false;
    it.morphId = null;
    it.pairId = null;
  }
  const staticKeys: string[] = [];
  let pushClipCount = 0;
  t.mock.method(ctx, 'drawStaticGraphics', (key: string, draw?: () => void) => {
    staticKeys.push(key);
    draw?.();
  });
  ctx.pushClip = () => { pushClipCount++; };

  renderer.render();
  assert.ok(staticKeys.some(k => k.startsWith('play-hud-base')), 'HUD 底板应走 drawStaticGraphics 缓存');
  assert.ok(staticKeys.some(k => k.startsWith('play-tray-')), '槽位底格应走 drawStaticGraphics 缓存');
  assert.ok(staticKeys.some(k => k.startsWith('play-propbar-')), '道具栏底卡与图标应走 drawStaticGraphics 缓存');
  assert.equal(pushClipCount, 0, '池中无任何光环团子时不应开启 Stencil pushClip');

  // 验证微信端 preferClips=true 时粒子上限收敛到 72（Web 端仍保持 180）
  const wxStorage = new MemoryStorage();
  const wxGame = new ClawGame({ storage: wxStorage, random: seededRandom(2) });
  const wxRenderer = new Renderer(ctx, wxGame, wxStorage, undefined, true);
  const wxInternal = wxRenderer as unknown as {
    particles: unknown[];
    burst: (x: number, y: number, color: string | string[], n: number, shape?: string) => void;
  };
  wxInternal.burst(180, 300, '#FFD873', 200, 'star');
  assert.equal(wxInternal.particles.length, 72, '微信小游戏模式粒子上限应收敛至 72');
});

test('过关动画未就绪前不误触次级按钮；切后台停止循环音效；高胶囊避让关闭与静音按钮', t => {
  const { game, renderer } = makeRenderer();
  game.startLevel(0);
  game.groupsDone = game.level.goal.n;
  game.checkGoal();
  for (let i = 0; i < Math.ceil((CONFIG.clearTime + 0.1) * 60); i++) game.step(1 / 60);
  assert.equal(game.scene, 'win');
  assert.equal(renderer.winButtonsReady, false, '刚进结算页时次级按钮应处于入场锁定态');

  const view = new GameView() as unknown as {
    game: ClawGame;
    renderer: Renderer;
    onTouch(e: { getUILocation(): { x: number; y: number } }): void;
  };
  view.game = game;
  view.renderer = renderer;
  const tap = (x: number, y: number) => view.onTouch({ getUILocation: () => ({ x, y: CONFIG.H - y }) });

  // 动画未结束前点「返回选关」区域：只跳过结算动画，不误退回选关页
  tap(BTN.winMenu.x + BTN.winMenu.w / 2, BTN.winMenu.y + BTN.winMenu.h / 2);
  assert.equal(game.scene, 'win', '过关动画未完成前点击次级按钮区域应仅跳动画而非误触退出');
  assert.equal(renderer.winButtonsReady, true, '跳过动画后次级按钮立即就绪');

  // 就绪后再点「返回选关」才真正离开结算页
  tap(BTN.winMenu.x + BTN.winMenu.w / 2, BTN.winMenu.y + BTN.winMenu.h / 2);
  assert.equal(game.scene, 'levels');

  // 验证 stopRecurringSfx 会清理待触发的收绳定时器和结算音效状态
  const stopSpy = t.mock.method(renderer, 'stopRecurringSfx');
  renderer.stopRecurringSfx();
  assert.equal(stopSpy.mock.callCount(), 1);

  // 验证高挖孔安卓机（capsuleBottom = 70）下排行榜关闭按钮与乐园静音按钮避让胶囊
  renderer.setHomeMuteTop(70);
  const rankInternal = (renderer as unknown as { rank: { controls: Record<string, { y: number }> } }).rank;
  assert.ok(rankInternal.controls.rankClose.y >= 74, `高胶囊下排行榜关闭按钮应下移避让（实际 y=${rankInternal.controls.rankClose.y}）`);
  game.scene = 'garden';
  checkGardenHeader(renderer, 70);
});

test('乐园每款团子的高阶纹样未加载时仍显示身体和正确星级', () => {
  const { game, renderer, sprites, ctx, labels } = makeRenderer();
  ctx.hasSprite = () => false;
  ctx.spriteFit = name => { sprites.push(name); };
  game.goGarden();
  for (const id of DOLL_IDS) {
    for (let tier = 2; tier <= 4; tier++) {
      sprites.length = labels.length = 0;
      renderer.garden.drawTierDoll({ id, tier }, 'normal', 1);
      assert.ok(sprites.includes('dolls/' + id + '-normal'));
      assert.deepEqual(labels, [String(tier)]);
    }
  }
});

test('图鉴的已解锁团子头像显示乐园最高升星造型', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_garden', JSON.stringify({ best: { cat: 4, bear: 3, rabbit: 2 } }));
  const { game, renderer, ctx, sprites } = makeRenderer(storage);
  ctx.hasSprite = name => name.startsWith('evo/');
  game.goCodex();
  renderer.update(1, 1);
  renderer.render();
  assert.deepEqual(sprites.filter(s => s.startsWith('evo/')).sort(),
    ['evo/bear-bud', 'evo/bear-cape', 'evo/bear-cheek', 'evo/bear-crown',
      'evo/cat-bud', 'evo/cat-cape', 'evo/cat-cheek', 'evo/cat-crown', 'evo/cat-legend', 'evo/rabbit-cheek']);
});

test('地标换人预告按上岗顺序显示原居民，区分同款团子的星级和床位', () => {
  const storage = new MemoryStorage();
  const residents = [1, 4, 2, 3].map(tier => ({ id: 'cat', tier }));
  storage.setItem('tt_garden', JSON.stringify({
    zones: { strawberry: { residents } }, visited: true, landmarks: [2, 9],
  }));
  storage.setItem('tt_unlock', '501');
  const { game, renderer, labels, sprites, ctx } = makeRenderer(storage);
  ctx.hasSprite = name => name.startsWith('ui/shell-garden-');
  game.stars = { 499: 3 };
  game.goGarden();
  renderer.update(1 / 60, 1 / 60);
  const keys = game.gardenResidents.map(r => r.key);
  const garden = renderer.garden;
  const press = (key: string) => {
    const rect = garden.controls[key];
    garden.touchStart(rect.x + rect.w / 2, rect.y + rect.h / 2, 1);
    garden.touchEnd(1);
  };
  press('gardenHarbor');
  for (const index of [2, 9]) {
    press('landmark' + index);
    const initial = index === 2 ? [keys[2]] : [keys[2], keys[0], keys[3]];
    initial.forEach(key => assert.ok(game.assignResident(index, key)));
    press('residentNext');
    labels.length = 0;
    sprites.length = 0;
    garden.draw();
    assert.ok(sprites.includes(index === 2 ? 'ui/shell-garden-harbor' : 'ui/shell-garden-night'));
    assert.ok(labels.some(s => s.includes('将换下草莓花园 3 号小猫团子')));
    assert.equal(garden.controls.gardenBuildLandmark.label, '4 星小猫团子 · ' + (index === 2 ? '接班' : '换人上车'));
    assert.deepEqual(game.landmarkStaff(index), initial);
    press('gardenBuildLandmark');
    assert.deepEqual(game.landmarkStaff(index), [...initial.slice(1), keys[1]]);
    assert.equal(garden.controls.gardenBuildLandmark.label, '4 星小猫团子 · 休息');
  }
});

test('航海地标从乐园主屏进入，建造邮局并让工坊入住的橘猫送信', () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_unlock', '111');
  const { game, renderer, sprites, labels, ctx } = makeRenderer(storage);
  ctx.hasSprite = name => name.startsWith('voyage/');
  game.goGarden();
  renderer.update(1 / 60, 1 / 60);
  const garden = renderer.garden;
  const press = (key: string) => {
    const rect = garden.controls[key];
    assert.ok(rect, key);
    garden.touchStart(rect.x + rect.w / 2, rect.y + rect.h / 2, 1);
    garden.touchEnd(1);
  };
  press('gardenWorkshop');
  press('gardenBasket');
  press('gardenDoll_0');
  press('gardenResidence_strawberry');
  press('gardenCelebrateClose');
  press('gardenMap');
  press('gardenHarbor');
  press('landmark2');
  garden.draw();
  assert.ok(labels.includes('使用图纸 · 建造海风邮局'));
  press('gardenBuildLandmark');
  press('gardenBuildLandmark');
  garden.draw();
  assert.equal(game.landmarkStaff(2).length, 1);
  assert.ok(sprites.includes('voyage/island-2'));
  assert.ok(sprites.includes('voyage/mail'));
  assert.ok(sprites.some(name => name.startsWith('dolls/cat-')));
  press('gardenDecor0');
  assert.equal(game.landmarkDecor(2, 0), 1);
  press('gardenBack');
  assert.ok(garden.controls.gardenHarbor);
  game.goStickers();
  renderer.update(.3, .3);
  for (let i = 0; i < 10; i++) assert.ok(renderer.turnStickerPage(1));
  renderer.update(.3, .3);
  renderer.render();
  assert.ok(labels.includes('合影'));
});

test('风铃邮港使用立体机头和信件，游玩时显示当前闸门状态', t => {
  const report = t.mock.method(console, 'error', () => {});
  const { game, renderer, sprites, labels, ctx } = makeRenderer();
  ctx.hasSprite = name => name.startsWith('voyage/');
  game.startLevel(103);
  renderer.update(1 / 60, 1 / 60);
  renderer.render();
  assert.equal(report.mock.callCount(), 0);
  assert.ok(sprites.includes('voyage/carriage'));
  assert.ok(sprites.includes('voyage/rim'));
  assert.ok(sprites.includes('voyage/mail'));
  assert.ok(labels.some(label => label.includes('风铃邮港') && label.includes('闭闸')));
  game.modT = 2;
  renderer.render();
  assert.ok(labels.some(label => label.includes('风铃邮港') && label.includes('开闸')));
});

test('开贝、齿轮和最终巡游都能从机关预览切换到实物', t => {
  const report = t.mock.method(console, 'error', () => {});
  const { game, renderer, sprites, labels, ctx } = makeRenderer();
  ctx.hasSprite = name => name.startsWith('voyage/');
  const draw = () => {
    sprites.length = 0;
    renderer.update(1 / 60, 1 / 60);
    renderer.render();
  };
  game.startLevel(150);
  draw();
  assert.ok(sprites.includes('voyage/shell'));
  game.groupsDone = 1;
  draw();
  assert.ok(sprites.includes('voyage/pearl'));
  assert.ok(!sprites.includes('voyage/shell'));
  game.startLevel(300);
  draw();
  assert.ok(sprites.includes('voyage/gear'));

  game.startLevel(499);
  game.groupsDone = 2;
  game.checkGoal();
  for (let i = 0; i < 60; i++) game.step(1 / 60);
  game.rescueDone = 1;
  game.checkGoal();
  for (let i = 0; i < 60; i++) game.step(1 / 60);
  draw();
  assert.ok(labels.some(text => text.includes('3/3 段')));
  assert.ok(sprites.includes('voyage/lantern'));
  game.rescueDone = 2;
  game.checkGoal();
  for (let i = 0; i < 120; i++) game.step(1 / 60);
  game.goGarden();
  draw();
  const garden = renderer.garden;
  for (const key of ['gardenHarbor', 'landmark9', 'gardenBuildLandmark']) {
    const rect = garden.controls[key];
    garden.touchStart(rect.x + rect.w / 2, rect.y + rect.h / 2, 1);
    garden.touchEnd(1);
  }
  draw();
  assert.ok(game.landmarkBuilt(9));
  assert.ok(sprites.includes('voyage/island-9'));
  assert.ok(labels.includes('巡游纪念票 · 500'));
  const back = garden.controls.gardenBack;
  garden.touchStart(back.x + 10, back.y + 10, 1);
  garden.touchEnd(1);
  draw();
  assert.ok(garden.controls.gardenHarbor);
  assert.ok(sprites.includes('voyage/island-9'), '花车在乐园主屏巡游');
  assert.equal(report.mock.callCount(), 0);
});

test('第 110、500 关地图同步展示海域地标，进入 501 关后可继续选关', t => {
  const report = t.mock.method(console, 'error', () => {});
  const { game, renderer, sprites, labels, ctx } = makeRenderer();
  ctx.hasSprite = name => name.startsWith('voyage/') || name.startsWith('map/');
  game.goLevels();
  renderer.update(.6, .6);
  for (const [level, island, heading] of [[110, 2, '风铃邮港'], [500, 9, '团子归家夜'], [501, -1, '远航 · 1']] as const) {
    labels.length = sprites.length = 0;
    game.unlock = level;
    renderer.focusLevel(level - 1, false);
    renderer.render();
    const node = renderer.nodeOnScreen(level - 1);
    assert.equal(renderer.hitLevelAt(node.x, node.y), level - 1);
    assert.ok(labels.includes(heading), heading);
    assert.ok(sprites.includes(`map/scene-${Math.ceil(level / 10)}`));
    if (island >= 0) assert.ok(sprites.includes('voyage/island-' + island));
  }
  assert.equal(report.mock.callCount(), 0);
});

test('结算点缀按落点各响一次；减弱动效保留声音，跳过不追播，入罐与零钱二选一', () => {
  function settle(rendererType: typeof Renderer, stars: number, firstClear: boolean, record: string,
    coins: number, piggy: number, skipAt = Infinity) {
    const { game, renderer } = makeRenderer(new MemoryStorage(), { rendererType });
    Object.assign(game, { scene: 'win', winStars: stars, winCoins: coins, winPiggy: piggy,
      resultRecordText: record, lastWinDelta: { firstClear } });
    const calls: string[] = [];
    let ms = 0;
    renderer.sfx.play = (name, arg = 0) => { calls.push(`${ms}:${name}:${arg}`); };
    for (ms = 10; ms <= 3600; ms += 10) {
      if (ms === skipAt) renderer.skipWinAnimation();
      renderer.update((ms === 10 ? .010001 : .01), .01);
    }
    return calls;
  }
  const opening = ['600:winDoll:0', '900:winConfetti:0', '960:starPop:0'];
  const stars = ['1160:starPop:1', '1360:starPop:2'];
  const coins = ['1920:winCoin:0', '2000:winCoin:1', '2070:winCoin:2', '2140:winCoin:3'];
  for (const type of [Renderer, ReducedMotionRenderer]) {
    assert.deepEqual(settle(type, 3, true, '本关新纪录 · 600 分', 100, 5),
      [...opening, ...stars, ...coins, '2200:piggy:1', '2250:winBadge:0']);
    assert.deepEqual(settle(type, 1, false, '距本关最佳还差 20 分', 100, 0),
      [...opening, ...coins, '2200:winCash:0']);
    assert.deepEqual(settle(type, 3, false, '今日新纪录 · 3 连击', 0, 1), [...opening, ...stars, '2250:winBadge:1']);
    assert.deepEqual(settle(type, 3, false, '', 0, 0), [...opening, ...stars, '2250:winBadge:2']);
  }
  assert.deepEqual(settle(Renderer, 3, true, '', 100, 5, 1000), opening);
});

function journalScreen(storage = new MemoryStorage()) {
  const { renderer, game, labels, sprites } = makeRenderer(storage);
  const { garden } = renderer;
  game.goGarden();
  garden.enter();
  const tap = (...keys: string[]) => {
    for (const key of keys) tapGarden(garden, key);
    labels.length = sprites.length = 0;
    garden.draw();
  };
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    tap();
    assert.equal(garden.journal.social.state.busy, false);
  };
  tap('gardenLife');
  return { garden, social: garden.journal.social, labels, sprites, tap, settle };
}

test('小岛装修按景位试摆、取消、保存、重开和恢复默认，不改变乐园库存', () => {
  const storage = new WeChatStorage();
  const original = journalScreen(storage);
  const inventory = storage.getItem('tt_garden');
  const raw = storage.getItem('tt_garden_life');
  original.tap('lifeStyle', 'styleTheme1', 'styleDecor4', 'styleCancel');
  assert.ok(original.garden.controls.lifeStyle);
  assert.equal(storage.getItem('tt_garden_life'), raw);
  original.tap('lifeStyle', 'styleTheme2', 'styleDecor1', 'stylePin1', 'styleDecor2', 'styleSpot2', 'styleDecor3');
  assert.deepEqual(original.garden.journal.life.style, { theme: 0, decor: [0, 0, 0] });
  original.tap('styleSave', 'gardenBack');
  assert.equal(storage.getItem('tt_garden'), inventory);
  for (const piece of ['voyage/bud', 'voyage/lantern', 'voyage/star']) assert.ok(original.sprites.includes(piece), piece);
  const next = journalScreen(storage);
  const saved = { theme: 2, decor: [1, 2, 3] };
  assert.deepEqual(next.garden.journal.life.style, saved);
  next.tap('lifeStyle', 'styleDefault', 'gardenBack');
  assert.deepEqual(next.garden.journal.life.style, saved);
  next.tap('lifeStyle', 'styleDefault', 'styleSave');
  assert.deepEqual(journalScreen(storage).garden.journal.life.style, { theme: 0, decor: [0, 0, 0] });
});

import { VisitExpiredError } from '../assets/scripts/core/wechat-cloud.ts';

type VisitService = NonNullable<ReturnType<typeof journalScreen>['social']['service']>;
function visitService() {
  const token = '0123456789abcdef0123456789abcdef';
  const now = Date.now();
  let expires = 0;
  let scene: Awaited<ReturnType<VisitService['readVisit']>> | undefined;
  const notes: Awaited<ReturnType<VisitService['leaveVisit']>>[] = [];
  function read(key: string) {
    if (!scene || key !== token || !expires) throw new VisitExpiredError();
    return scene;
  }
  const service: VisitService = {
    async createVisit(snapshot) {
      scene = snapshot; expires = now + 72 * 60 * 60 * 1000;
      return { token, expires };
    },
    async readVisit(key) { return read(key); },
    async leaveVisit(key, sticker, guest) {
      const note = { host: read(key).dolls[0], guest, sticker, at: now };
      notes.unshift(note);
      return note;
    },
    async myVisits() { return { notes: [...notes], expires }; },
    async closeVisit() { expires = 0; },
  };
  return { token, service, notes };
}

test('小岛串门由岛主主动分享，访客带居民留言合影，收回邀请仍可翻看合影', async () => {
  const { token, service, notes } = visitService();
  const home = new MemoryStorage(), away = new MemoryStorage();
  for (const [storage, ids] of [[home, ['rabbit']], [away, ['cat', 'bear']]] as const) {
    storage.setItem('tt_garden', JSON.stringify({ visited: true,
      zones: { strawberry: { open: true, residents: ids.map(id => ({ id, tier: 2 })) } } }));
  }
  const host = journalScreen(home), guest = journalScreen(away);
  const before = [home.getItem('tt_garden'), away.getItem('tt_garden')];
  const sent: string[] = [];
  host.social.service = guest.social.service = service;
  host.social.onShare = key => { sent.push(key); guest.social.receive(key); };
  host.tap('lifeStyle', 'styleTheme1', 'styleDecor3', 'styleSave', 'lifeSocial', 'visitMake');
  assert.ok(host.labels.some(t => t.includes('持卡人')));
  host.tap('visitCreate');
  assert.equal(host.social.state.busy, true);
  assert.deepEqual(Object.keys(host.garden.controls), ['gardenBack']);
  await host.settle();
  assert.deepEqual(sent, []);
  assert.deepEqual(await service.readVisit(token), { theme: 1, decor: [3, 0, 0], zones: ['strawberry'], dolls: ['rabbit'] });
  assert.equal(guest.social.pending, false);
  host.tap('visitSend');
  assert.deepEqual(sent, [token]);
  assert.equal(guest.social.pending, true);
  assert.equal(guest.garden.journal.state.page, 'home', '收到邀请不强制跳转');
  guest.tap('lifeSocial', 'visitRead');
  await guest.settle();
  assert.ok(guest.sprites.includes('voyage/star'));
  assert.equal(guest.garden.controls.guest_1.label, '小熊团子');
  guest.tap('guest_1', 'sticker_2');
  assert.equal(notes.length, 0);
  guest.tap('visitLeave');
  await guest.settle();
  assert.equal(guest.social.pending, false);
  assert.equal(guest.social.state.mode, 'photo');
  assert.ok(guest.labels.includes('给你小星星'));
  assert.ok(guest.labels.some(s => s.includes('小兔团子 × 小熊团子')));
  guest.tap('visitDone');
  await service.leaveVisit(token, 1, 'sheep');
  host.tap('gardenBack', 'visitBoard');
  await host.settle();
  assert.equal(host.social.state.notes, 2);
  assert.ok(host.labels.includes('一起吃蛋糕'));
  host.tap('visitOlder');
  assert.ok(host.labels.includes('给你小星星'));
  assert.ok(host.labels.some(s => s.includes('小兔团子 × 小熊团子')));
  host.tap('visitNewer', 'visitRevoke');
  await host.settle();
  assert.equal(host.garden.controls.visitRevoke, undefined);
  assert.ok(host.labels.includes('一起吃蛋糕'));
  guest.social.receive(token);
  guest.tap('visitRead');
  await guest.settle();
  assert.ok(guest.labels.includes('邀请已过期或已收回'));
  assert.equal(guest.garden.controls.visitLeave, undefined);
  assert.equal(guest.social.pending, false);
  guest.tap('gardenBack');
  assert.ok(!guest.labels.includes('收到邀请卡'));
  assert.deepEqual([home.getItem('tt_garden'), away.getItem('tt_garden')], before);
});

test('原卡再次分享保留原岛景，换卡需明确确认，撤回后的卡不能分享', async () => {
  const { token, service } = visitService();
  const { tap, settle, labels, garden, social } = journalScreen();
  const sent: string[] = [];
  social.service = service;
  social.onShare = key => sent.push(key);
  tap('lifeSocial', 'visitMake', 'visitCreate');
  await settle();
  tap('visitSend', 'gardenBack', 'gardenBack', 'lifeStyle', 'styleTheme1', 'styleSave', 'lifeSocial');
  assert.equal(garden.controls.visitMake.label, '继续分享原卡');
  tap('visitMake');
  await settle();
  assert.equal(garden.controls.visitCreate, undefined);
  tap('visitSend', 'visitReplace');
  assert.deepEqual(sent, [token, token]);
  assert.equal((await service.readVisit(token)).theme, 0);
  assert.equal(garden.controls.visitCreate.label, '确认换卡，旧卡失效');
  tap('visitCancel', 'visitMake');
  await settle();
  tap('visitReplace', 'visitCreate');
  await settle();
  assert.equal((await service.readVisit(token)).theme, 1);
  tap('gardenBack');
  await service.closeVisit();
  tap('visitMake');
  await settle();
  assert.ok(labels.includes('邀请已过期或已收回'));
  assert.equal(garden.controls.visitSend, undefined);
  assert.ok(garden.controls.visitCreate);
  assert.ok(!JSON.stringify(social.state).includes(token));
});

test('打开过期卡页面不再提供分享，临时断网保留重试，旧请求不会清除新邀请', async () => {
  const { token, service } = visitService();
  const { tap, settle, garden, social } = journalScreen();
  social.service = { ...service, async createVisit() { return { token, expires: Date.now() - 10 }; } };
  tap('lifeSocial', 'visitMake', 'visitCreate');
  await settle();
  assert.equal(garden.controls.visitSend, undefined);
  tap('gardenBack');
  social.receive(token);
  social.service = { ...service, async readVisit() { throw new Error('暂时连不上小岛，请重试'); } };
  tap('visitRead');
  await settle();
  assert.ok(social.pending && garden.controls.visitRead);
  social.service = service;
  tap('visitRead');
  social.receive('0'.repeat(32));
  await settle();
  assert.ok(social.pending && garden.controls.visitRead);
  tap('visitRead');
  await settle();
  assert.equal(social.pending, false);
});

test('同卡重访直接回看，重复提交不庆祝，留言板注明自己送出的贴纸', async () => {
  const { token, service } = visitService();
  const { tap, settle, garden, social, labels } = journalScreen();
  const photo = { host: 'rabbit', guest: 'cat', sticker: 2, at: Date.now() } as const;
  const scene = { theme: 0, decor: [0, 0, 0], zones: ['strawberry' as const], dolls: ['rabbit' as const] };
  let cheers = 0;
  const kit = garden.journal.kit;
  kit.sfx.play = (name: string) => { if (name === 'sticker') cheers++; return true; };
  social.service = {
    ...service,
    async readVisit() { return { ...scene, photo }; },
    async leaveVisit() { return { ...photo, repeated: true }; },
    async myVisits() { return { notes: [{ ...photo, sent: true }], expires: 0 }; },
  };
  social.receive(token);
  tap('lifeSocial', 'visitRead');
  await settle();
  assert.ok(labels.includes('给你小星星'));
  assert.equal(garden.controls.visitLeave, undefined);
  assert.equal(social.pending, false);
  tap('visitDone', 'visitBoard');
  await settle();
  assert.ok(labels.some(t => t.includes('我送出的贴纸')));
  social.service.readVisit = async () => scene;
  social.receive(token);
  tap('gardenBack', 'visitRead');
  await settle();
  tap('sticker_1', 'visitLeave');
  await settle();
  assert.ok(labels.includes('给你小星星'));
  assert.ok(labels.some(t => t.includes('已在这张卡留言')));
  assert.equal(cheers, 0);
});

test('未接通云服务时只预览；生成中退出后旧响应不会触发分享或覆盖新页面', async () => {
  const screen = journalScreen();
  const { service, token } = visitService();
  const shares: string[] = [];
  screen.social.onShare = key => shares.push(key);
  screen.tap('lifeSocial');
  assert.ok(screen.labels.includes('我的小岛预览'));
  assert.equal(screen.garden.controls.visitMake, undefined);
  assert.equal(screen.garden.controls.visitBoard, undefined);
  let finish!: (value: Awaited<ReturnType<VisitService['createVisit']>>) => void;
  screen.social.service = { ...service, createVisit: () => new Promise(resolve => { finish = resolve; }) };
  screen.tap('visitMake', 'visitCreate');
  assert.equal(screen.social.state.busy, true);
  screen.tap('gardenBack', 'gardenBack', 'lifeStyle');
  finish({ token, expires: 1790000000000 });
  await screen.settle();
  assert.equal(screen.garden.journal.state.page, 'style');
  assert.ok(screen.garden.controls.styleSave);
  screen.tap('styleCancel', 'lifeSocial');
  assert.equal(screen.garden.controls.visitSend, undefined);
  screen.social.service = { ...service, async createVisit() { throw new Error('串门服务暂不可用，请稍后再试'); } };
  screen.tap('visitMake', 'visitCreate');
  await screen.settle();
  assert.ok(screen.labels.includes('串门服务暂不可用，请稍后再试'));
  assert.ok(screen.garden.controls.visitCreate);
  assert.equal(screen.garden.controls.visitSend, undefined);
  assert.deepEqual(shares, []);
});

test('两位团子一起野餐、试吃、寻宝，跨日解锁最佳拍档，搬家后保留关系', () => {
  let day = '2026-12-22';
  const storage = new MemoryStorage();
  storage.setItem('tt_garden', JSON.stringify({ visited: true, zones: {
    strawberry: { open: true, residents: ['cat', 'bear', 'rabbit'].map(id => ({ id, tier: 1 })) },
    apartment: { open: true, floors: 1 }, mushroom: { open: true }, dessert: { open: true },
  } }));
  const { game, renderer, labels } = makeRenderer(storage, { today: () => day });
  game.goGarden();
  renderer.update(.1, .1);
  const { garden } = renderer;
  const { play } = garden.journal;
  const [a,b] = game.gardenResidents.map(r => r.key);
  const tap = (...keys: string[]) => {
    for (const key of keys) tapGarden(garden, key);
    labels.length = 0; garden.draw();
  };
  const original = storage.getItem('tt_garden'), coins = game.coins;
  tap('gardenLife','lifeFriends');
  for (let n = 0; n < 2; n++) {
    day = '2026-12-' + (22 + n);
    renderer.update(.1, .1);
    tap('friendPicnic','friendPicnic');
    assert.equal(play.bond(a,b), 3 * n + 1);
    tap('friendDessert','dessertBase1','dessertCream1','dessertTop1','dessertBake','dessertBake');
    assert.deepEqual(play.recipes, [13]);
    assert.equal(play.bond(a,b), 3 * n + 2);
    tap('dessertBook','dessertRecipe13','gardenBack','friendForest');
    for (let i = 0; i < 6; i++) {
      tap('forestHint');
      const hint = labels.find(s => s.startsWith('去') && s.includes('找找'));
      const spot = Object.entries(garden.controls).find(([key, r]) => key.startsWith('forestSpot') && hint?.includes(r.label));
      assert.ok(spot, hint);
      tap(spot[0]);
      assert.equal(garden.controls[spot[0]], undefined);
    }
    assert.ok(garden.controls.forestAgain);
    assert.equal(play.bond(a,b), 3 * (n + 1));
    tap('gardenBack');
  }
  assert.ok(labels.some(s => s.includes('最佳拍档')));
  assert.deepEqual(play.treasures, [0,1,2,3,4,5]);
  assert.equal(storage.getItem('tt_garden'), original);
  assert.equal(game.coins, coins);
  assert.equal(game.gardenRelocate(b, 'apartment'), true);
  tap('friendRecords','friendPick0');
  assert.equal(play.bond(b,a), 6);
  assert.ok(labels.some(s => s.includes('公寓 1 层')));
  tap('gardenBack', 'gardenBack', 'gardenZone_mushroom', 'gardenLife');
  assert.equal(garden.journal.state.page, 'forest');
  tap('gardenBack','gardenBack','gardenMap','gardenZone_dessert','gardenLife');
  assert.equal(garden.journal.state.page, 'dessert');
});

test('空园可做甜品、找宝物，不生成虚构的伙伴关系', () => {
  const storage = new MemoryStorage();
  const { tap, garden, labels } = journalScreen(storage);
  tap('lifeFriends');
  assert.ok(labels.some(s => s.includes('还差 2 位居民')));
  tap('gardenBack','lifeDessert','dessertBake');
  assert.equal(garden.journal.play.recipes.length, 1);
  assert.equal(garden.journal.play.pairs.length, 0);
  tap('gardenBack','lifeForest');
  assert.ok(garden.controls.forestHint);
  assert.equal(garden.controls.gardenPlay, undefined);
  assert.equal(journalScreen(storage).garden.journal.play.recipes.length, 1);
});

test('新手地图只给一个下一步：去合成、让团子入住、去捞团子', () => {
  const { game, renderer, labels } = makeRenderer();
  game.goGarden();
  renderer.update(.01, .01);
  const { garden } = renderer;
  garden.draw();
  for (const key of ['gardenWheel', 'gardenMail', 'gardenTrail', 'gardenWish', 'gardenHarbor', 'gardenGuide', 'gardenFacilities']) {
    assert.equal(garden.controls[key], undefined, key);
  }
  // 见面礼还在篮子里：主按钮带去工坊。
  assert.equal(garden.controls.gardenTask.label, '去合成');
  assert.ok(labels.includes('吉祥物'));
  tapGarden(garden, 'gardenTask');
  assert.ok(garden.inWorkshop);
  tapGarden(garden, 'gardenBasket');
  tapGarden(garden, 'gardenBack');
  // 篮子放空后，主按钮变成一键入住，首位居民弹庆祝卡。
  for (let i = 0; i < 6 && garden.controls.gardenTask?.label === '去合成'; i++) {
    tapGarden(garden, 'gardenTask');
    tapGarden(garden, game.gardenBoard.basket.length ? 'gardenBasket' : 'gardenMerge');
    tapGarden(garden, 'gardenBack');
  }
  if (garden.controls.gardenTask?.label === '让它入住') {
    tapGarden(garden, 'gardenTask');
    assert.equal(game.gardenResidents.length, 1);
    assert.ok(garden.celebrating);
  } else assert.fail('应出现入住任务：' + garden.controls.gardenTask?.label);
});

test('工坊和篮子都空时地图只剩去捞团子，居民越多开放的入口越多', () => {
  const empty = new MemoryStorage();
  empty.setItem('tt_garden', JSON.stringify({ visited: true }));
  const fresh = makeRenderer(empty);
  fresh.game.goGarden();
  fresh.renderer.update(.01, .01);
  assert.equal(fresh.renderer.garden.controls.gardenTask, undefined);
  assert.equal(fresh.renderer.garden.controls.gardenPlay.label, '去捞团子');
  for (const [count, shown, hidden] of [
    [1, ['gardenTrail', 'gardenWish'], ['gardenMail', 'gardenWheel']],
    [2, ['gardenMail'], ['gardenWheel']],
    [3, ['gardenWheel'], []],
  ] as const) {
    const storage = new MemoryStorage();
    seedResidents(storage, count);
    const scene = makeRenderer(storage);
    scene.game.goGarden();
    scene.renderer.update(.01, .01);
    const c = scene.renderer.garden.controls;
    for (const key of shown) assert.ok(c[key], count + ' ' + key);
    for (const key of hidden) assert.equal(c[key], undefined, count + ' ' + key);
  }
});

test('伙伴页的去工坊安排入住按钮关闭日记并进入工坊', () => {
  const { tap, garden } = journalScreen();
  tap('lifeFriends');
  assert.equal(garden.controls.welcomeStart.label, '去工坊安排入住');
  tap('welcomeStart');
  assert.equal(garden.journal.active, false);
  assert.ok(garden.inWorkshop);
});

test('首位居民入住弹出庆祝卡，首次互动赠送纪念品且不改金币和库存', async () => {
  const { KEEPSAKE_KEY } = await import('../assets/scripts/core/garden-keepsake.ts');
  const storage = new MemoryStorage();
  const { game, renderer, labels } = makeRenderer(storage);
  game.goGarden();
  renderer.update(.01, .01);
  const { garden } = renderer;
  tapGarden(garden, 'gardenWorkshop');
  tapGarden(garden, 'gardenBasket');
  tapGarden(garden, 'gardenDoll_0');
  tapGarden(garden, 'gardenResidence_strawberry');
  assert.ok(garden.celebrating);
  labels.length = 0;
  garden.draw();
  assert.ok(labels.includes('第一位居民入住啦！'));
  // 模态卡只有两个按钮，点空白不会穿透到棋盘。
  assert.deepEqual(Object.keys(garden.controls).sort(), ['gardenCelebrateClose', 'gardenCelebrateGo']);
  garden.touchStart(10, 600, 1); garden.touchEnd(1);
  assert.ok(garden.celebrating);
  garden.update(1);
  tapGarden(garden, 'gardenCelebrateGo');
  assert.equal(garden.celebrating, false);
  assert.ok(garden.controls.gardenResident_0);
  // 第二位入住不再弹庆祝卡。
  tapGarden(garden, 'gardenWorkshop');
  tapGarden(garden, 'gardenBasket');
  tapGarden(garden, 'gardenDoll_0');
  tapGarden(garden, 'gardenResidence_strawberry');
  assert.equal(garden.celebrating, false);
  tapGarden(garden, 'gardenMap');
  tapGarden(garden, 'gardenZone_strawberry');
  const coins = game.coins, inventory = storage.getItem('tt_garden');
  assert.equal(garden.keepsake.value, null);
  tapGarden(garden, 'gardenResident_0');
  const gift = garden.keepsake.value;
  assert.ok(gift);
  assert.equal(gift.day, game.dailyRec.day);
  assert.equal(gift.doll, game.gardenZone('strawberry').residents[0].id);
  const raw = storage.getItem(KEEPSAKE_KEY);
  tapGarden(garden, 'gardenResident_1');
  assert.equal(storage.getItem(KEEPSAKE_KEY), raw, '只送一次');
  assert.equal(game.coins, coins);
  assert.equal(storage.getItem('tt_garden'), inventory);
  // 重开后纪念品仍在。
  assert.deepEqual(makeRenderer(storage).renderer.garden.keepsake.value, gift);
});

test('纪念品存档容错，合并时保留较早的一张且与顺序无关', async () => {
  const { readKeepsake, mergeKeepsakes } = await import('../assets/scripts/core/garden-keepsake.ts');
  assert.equal(readKeepsake('{bad'), null);
  assert.equal(readKeepsake(JSON.stringify({ day: '2026-12-25', doll: 'nope', uid: 'a' })), null);
  const a = JSON.stringify({ day: '2026-12-24', doll: 'cat', uid: 'x' });
  const b = JSON.stringify({ day: '2026-12-25', doll: 'rabbit', uid: 'y' });
  assert.equal(mergeKeepsakes(a, b), a);
  assert.equal(mergeKeepsakes(b, a), a);
  assert.equal(mergeKeepsakes(null, b), b);
  assert.equal(mergeKeepsakes('{bad', null), null);
});

test('地图按时段安排居民串门，信箱、脚印和心愿入口都可点', async () => {
  const { mapPeriod } = await import('../assets/scripts/view/garden-map-life.ts');
  assert.deepEqual([7, 13, 19, 23, 3].map(h => mapPeriod(h).id), ['morning', 'afternoon', 'evening', 'night', 'night']);
  const store = () => {
    const s = new MemoryStorage();
    s.setItem('tt_garden', JSON.stringify({ visited: true, zones: {
      strawberry: { open: true, residents: [{ id: 'cat', tier: 1 }, { id: 'rabbit', tier: 2 }] },
      mushroom: { open: true, residents: [{ id: 'bear', tier: 1 }] },
      spring: { open: true, facilities: [0], residents: [] },
      dessert: { open: true, residents: [] },
    } }));
    return s;
  };
  const frame = (hour: number) => {
    const { game, renderer, sprites, labels } = makeRenderer(store());
    const { garden } = renderer;
    garden.clock = () => new Date(2026, 11, 25, hour);
    game.goGarden();
    garden.enter();
    renderer.update(.01, .01);
    sprites.length = labels.length = 0;
    garden.draw();
    return { garden, sprites, labels };
  };
  const night = frame(23), morning = frame(8), afternoon = frame(15), evening = frame(19);
  assert.ok(night.sprites.includes('voyage/lantern'), '夜里提着灯笼去蘑菇林');
  assert.ok(!morning.sprites.includes('voyage/lantern'));
  assert.ok(morning.sprites.includes('voyage/bloom'), '早晨在花园赏花');
  assert.ok(afternoon.sprites.filter(s => s === 'voyage/cake').length >= 1);
  assert.ok(evening.garden.controls.gardenMail);
  // 有居民时不显示新手引导和吉祥物。
  assert.equal(evening.garden.controls.gardenWelcome, undefined);
  assert.ok(!evening.labels.includes('吉祥物'));
  const { garden } = evening;
  tapGarden(garden, 'gardenMail');
  assert.equal(garden.journal.state.page, 'social');
  tapGarden(garden, 'gardenBack');
  tapGarden(garden, 'gardenBack');
  tapGarden(garden, 'gardenTrail');
  assert.equal(garden.journal.state.page, 'visit');
  tapGarden(garden, 'gardenBack');
  tapGarden(garden, 'gardenBack');
  tapGarden(garden, 'gardenWish');
  assert.equal(garden.journal.state.page, 'wish');
});

test('地图新增入口互不重叠，也不压住园区以外的按钮', () => {
  const storage = new MemoryStorage();
  seedResidents(storage);
  const { game, renderer } = makeRenderer(storage);
  game.goGarden();
  renderer.update(.01, .01);
  const c = renderer.garden.controls;
  const extras = ['gardenMail', 'gardenTrail', 'gardenWish', 'gardenLife', 'gardenWheel'];
  extras.forEach((a, i) => extras.slice(i + 1).forEach(b => assert.ok(!overlap(c[a], c[b]), a + '/' + b)));
  for (const [key, rect] of Object.entries(c)) {
    if (extras.includes(key) || key.startsWith('gardenZone_') || key === 'gardenWorkshopIsland') continue;
    extras.forEach(e => assert.ok(!overlap(c[e], rect), e + '/' + key));
  }
});
