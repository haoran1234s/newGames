import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { ClawGame, DOLL_IDS, MemoryStorage, PondItem } from '../assets/scripts/core/game-core.ts';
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
const { Renderer, MAP_H } = await import('../assets/scripts/view/renderer.ts').finally(() => hook.deregister());

function makeRenderer(storage: MemoryStorage = new MemoryStorage()) {
  const labels: string[] = [];
  const frames: string[] = [];
  const ctx = new Proxy({
    begin: () => frames.push('begin'),
    end: () => frames.push('end'),
    text: (label: string) => labels.push(label),
  }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  }) as unknown as Ctx2D;
  const game = new ClawGame({ storage });
  const renderer = new Renderer(ctx, game, storage);
  return { ctx, game, renderer, labels, frames };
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
