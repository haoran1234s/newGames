import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { ClawGame, MemoryStorage } from '../assets/scripts/core/game-core.ts';
import type { Ctx2D } from '../assets/scripts/view/ctx2d.ts';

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
const { Renderer } = await import('../assets/scripts/view/renderer.ts').finally(() => hook.deregister());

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
