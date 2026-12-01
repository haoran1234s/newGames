import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('art opens the game-art bundle before loading every manifest sprite', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  const mock = `
    export class JsonAsset {}
    export class SpriteFrame {}
    export const calls = [];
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
