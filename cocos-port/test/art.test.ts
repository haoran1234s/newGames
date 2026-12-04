import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('new element and chapter pond sticker sprites exist on disk with valid .meta files', () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  const required = [
    'items/lotus-leaf', 'items/gift-box', 'items/twin-bow', 'items/firefly',
    'items/morph-star', 'items/morph-star-warn', 'items/order-star', 'items/hook-card',
    'pond/sticker-beach', 'pond/sticker-creek', 'pond/sticker-lotus', 'pond/sticker-ice',
    'pond/sticker-vortex', 'pond/sticker-night', 'pond/sticker-pier', 'pond/sticker-tide',
    'pond/sticker-star', 'pond/sticker-carnival',
    'pond/tint-creek', 'pond/tint-lotus', 'pond/tint-ice', 'pond/tint-vortex',
    'pond/tint-night', 'pond/tint-pier', 'pond/tint-tide', 'pond/tint-star', 'pond/tint-carnival',
  ];
  for (const name of required) {
    const entry = manifest.sprites[name];
    assert.ok(entry, `manifest 缺少精灵 ${name}`);
    const pngUrl = new URL(`../assets/game-art/art/${entry.file}`, import.meta.url);
    const metaUrl = new URL(`../assets/game-art/art/${entry.file}.meta`, import.meta.url);
    assert.ok(existsSync(pngUrl), `缺少 PNG 文件: ${entry.file}`);
    assert.ok(existsSync(metaUrl), `缺少 Cocos meta 文件: ${entry.file}.meta`);
    const meta = JSON.parse(readFileSync(metaUrl, 'utf8'));
    assert.equal(meta.importer, 'image');
    assert.equal(meta.userData?.type, 'sprite-frame');
  }
});

test('art opens the game-art bundle before loading every manifest sprite', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  const mock = `
    export class JsonAsset {}
    export class SpriteFrame {}
    export const calls = [];
    export const resources = {};
    export const assetManager = {
      loadBundle(name, callback) {
        calls.push(name);
        callback(null, {
          load(path, type, done) {
            calls.push(path);
            done(null, type === JsonAsset ? { json: ${JSON.stringify(manifest)} } : { path });
          },
        });
      },
    };
  `;
  const mockUrl = 'data:text/javascript;base64,' + Buffer.from(mock).toString('base64');
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      return specifier === 'cc'
        ? { url: mockUrl, shortCircuit: true }
        : nextResolve(specifier, context);
    },
  });
  try {
    const { Art } = await import('../assets/scripts/view/art.ts');
    const { calls } = await import(mockUrl);
    const art = new Art();
    const progress: number[] = [];
    await art.load(p => progress.push(p));
    assert.deepEqual(calls.slice(0, 2), ['game-art', 'art/manifest']);
    const sprites = Object.entries(manifest.sprites) as [string, { file: string }][];
    assert.deepEqual(calls.slice(2), sprites.map(([, meta]) => `art/${meta.file.replace(/\.png$/, '')}/spriteFrame`));
    assert.equal(art.scale, manifest.scale);
    assert.equal(art.refR, manifest.refR);
    assert.equal(progress.length, sprites.length);
    assert.equal(progress.at(-1), 1);
    for (const [name, meta] of sprites) {
      assert.deepEqual(art.meta(name), meta);
      assert.ok(art.frame(name));
    }
  } finally {
    hook.deregister();
  }
});
