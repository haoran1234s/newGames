import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('航海预渲染精灵按需加载，方形画布和 Cocos 采样区域一致', () => {
  const base = new URL('../assets/game-art/art/', import.meta.url);
  const { sprites } = JSON.parse(readFileSync(new URL('manifest.json', base), 'utf8'));
  const names = ['gear', 'bloom', 'shell', 'stamp', 'mail', 'carriage',
    'cake', 'key', 'lantern', 'notes', 'pearl', 'snow', 'star', 'wreath',
    'honey', 'jelly', 'block', 'plane', 'bud', 'sprout', 'flag', 'rim'];
  for (const id of ['cat', 'bear', 'rabbit']) {
    for (const face of ['normal', 'happy', 'blink', 'shock']) names.push(id + '-' + face);
  }
  for (let i = 0; i < 10; i++) names.push('island-' + i);
  const ids = new Set<string>();
  for (const name of names) {
    const { file, w, h } = sprites['voyage/' + name];
    assert.match(file, /^shells\/voyage-/);
    const png = readFileSync(new URL(file, base));
    assert.equal(png.readUInt32BE(16), w);
    assert.equal(png.readUInt32BE(20), h);
    const meta = JSON.parse(readFileSync(new URL(file + '.meta', base), 'utf8'));
    const frame = meta.subMetas.f9941.userData;
    assert.deepEqual(frame.vertices.uv, [0, h, w, h, 0, 0, w, 0], name);
    assert.deepEqual(frame.vertices.maxPos, [w / 2, h / 2, 0], name);
    assert.ok(!ids.has(meta.uuid), name);
    ids.add(meta.uuid);
  }
});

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
    'bg/home-island', 'ui/home-claw-loading', 'ui/home-logo', 'ui/home-ribbon',
    'ui/home-balloon', 'ui/home-kitten', 'ui/home-bunny', 'ui/home-berry', 'ui/home-tiger', 'ui/home-donut',
    'ui/home-load-dock', 'ui/home-load-fill', 'ui/home-drop-paw',
    'ui/home-cta-btn', 'ui/home-prog-pill', 'ui/home-star-3d',
    'ui/home-mute-on', 'ui/home-mute-off',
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

  const startupDir = new URL('../assets/resources/home-loading/', import.meta.url);
  const images = readdirSync(startupDir).filter(name => !name.startsWith('.') && !name.endsWith('.meta'));
  const expectedStartup = [
    'home-sky.png', 'home-clouds.png',
    'home-island.jpg', 'home-claw-loading.png', 'home-logo.png', 'home-ribbon.png',
    'home-balloon.png', 'home-kitten.png', 'home-bunny.png', 'home-berry.png', 'home-tiger.png', 'home-donut.png',
    'home-load-dock.png', 'home-load-fill.png', 'home-drop-paw.png',
    'home-cta-btn.png', 'home-prog-pill.png', 'home-star-3d.png',
    'home-mute-on.png', 'home-mute-off.png',
  ];
  assert.deepEqual(images.sort(), expectedStartup.sort());
  let totalStartupBytes = 0;
  for (const file of images) {
    const meta = JSON.parse(readFileSync(new URL(`${file}.meta`, startupDir), 'utf8'));
    const frame = meta.subMetas.f9941.userData;
    if (file === 'home-island.jpg') assert.deepEqual([frame.rawWidth, frame.rawHeight], [750, 1334]);
    totalStartupBytes += statSync(new URL(file, startupDir)).size;
  }
  assert.ok(totalStartupBytes < 220 * 1024, `启动精灵总大小须小于 220KB，当前 ${(totalStartupBytes / 1024).toFixed(1)}KB`);
  for (const file of ['../assets/resources/home-loading/home-island.jpg',
    '../build-templates/web-mobile/tuanzi-first-screen.jpg', '../build-templates/wechatgame/tuanzi-first-screen.jpg']) {
    const jpg = readFileSync(new URL(file, import.meta.url));
    const sof = Math.max(jpg.indexOf(Buffer.from([0xff, 0xc0])), jpg.indexOf(Buffer.from([0xff, 0xc2])));
    assert.ok(sof > 0, file);
    assert.deepEqual([jpg.readUInt16BE(sof + 7), jpg.readUInt16BE(sof + 5)], [750, 1334]);
  }
});

test('ranking row sprites retain both rounded ends as unsliced cards in the shared atlas', () => {
  const { sprites } = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  for (const height of [34, 44]) for (const variant of ['plain', 'self']) {
    const entry = sprites[`ui/shell-rank-row-${height}-${variant}`];
    assert.match(entry.file, /^shells\/rank\//);
    assert.equal(entry.sliceX, undefined);
    const file = new URL(`../assets/game-art/art/${entry.file}`, import.meta.url);
    const png = readFileSync(file);
    assert.equal(png.readUInt32BE(16), 309 + 28);
    assert.equal(png.readUInt32BE(20), height + 28);
    const { subMetas } = JSON.parse(readFileSync(new URL(file.href + '.meta'), 'utf8'));
    assert.equal(subMetas.f9941.userData.borderLeft, 0);
    assert.equal(subMetas.f9941.userData.borderRight, 0);
  }
});

test('art loads core sprites at boot and retains shell atlas groups only while drawn', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  const mock = `
    export class ImageAsset {}
    export class JsonAsset {}
    export class SpriteFrame {
      refs = 0;
      addRef() { this.refs++; }
      decRef() { this.refs--; }
    }
    export const calls = [];
    export const resources = {
      load(path, type, done) {
        calls.push(path);
        done(null, { path });
      },
    };
    export const assetManager = {
      loadBundle(name, callback) {
        calls.push(name);
        callback(null, {
          load(path, type, done) {
            calls.push(path);
            done(null, type === JsonAsset ? { json: ${JSON.stringify(manifest)} } : new SpriteFrame());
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
    const { Art, StartupArt } = await import('../assets/scripts/view/art.ts');
    const { calls } = await import(mockUrl);
    const startup = new StartupArt();
    startup.load();
    for (const name of ['balloon', 'claw-loading', 'kitten', 'bunny', 'berry', 'tiger', 'donut']) {
      const key = `ui/home-${name}`;
      assert.ok(startup.frame(key));
      assert.deepEqual(startup.meta(key), { ...manifest.sprites[key], file: `home-${name}` });
    }
    calls.length = 0;
    const art = new Art();
    const progress: number[] = [];
    await art.load(p => progress.push(p));
    assert.deepEqual(calls.slice(0, 2), ['game-art', 'art/manifest']);
    const sprites = (Object.entries(manifest.sprites) as [string, { file: string }][])
      .filter(([, meta]) => !meta.file.startsWith('shells/'));
    assert.deepEqual(calls.slice(2), [
      ...sprites.map(([, meta]) => `art/${meta.file.replace(/\.png$/, '')}/spriteFrame`),
      'home-paper/spriteFrame', 'home-loading/home-sky/spriteFrame', 'home-loading/home-clouds/spriteFrame',
    ]);
    for (const edge of ['bg/home-sky', 'bg/home-clouds']) {
      assert.ok(startup.frame(edge));
      assert.ok(art.frame(edge));
    }
    assert.ok(art.frame('ui/home-paper'));
    assert.equal(art.meta('ui/home-paper')?.h, 2001);
    assert.equal(art.scale, manifest.scale);
    assert.equal(art.refR, manifest.refR);
    assert.equal(progress.length, sprites.length);
    assert.equal(progress.at(-1), 1);
    await art.loadShareImage('ui/home-logo');
    await art.loadShareImage('dolls/cat-happy');
    assert.deepEqual(calls.slice(-2), ['home-loading/home-logo', 'art/screen/share-cat']);
    for (const [name, meta] of sprites) {
      assert.deepEqual(art.meta(name), meta);
      assert.ok(art.frame(name));
    }
    assert.equal(art.frame('ui/shell-start'), null);
    const start = calls.length;
    const shellReady = new Promise<void>(resolve => { art.onShellReady = resolve; });
    art.endFrame();
    await shellReady;
    assert.ok(calls.slice(start).every(path => path.startsWith('art/shells/home/')));
    const frame = art.frame('ui/shell-start') as unknown as { refs: number };
    assert.equal(frame.refs, 1);
    art.endFrame();
    art.endFrame();
    assert.equal(frame.refs, 0);
    assert.equal(art.frame('ui/shell-start'), null);
    art.releaseShells();
    assert.ok(!calls.includes('art/screen/pond/frame/spriteFrame'));
    const [beach, ice] = ['beach', 'ice'].map(theme => 'ui/shell-play-board-' + theme);
    for (const [previous, name] of [[null, beach], [beach, ice], [ice, 'park/room-0'], ['park/room-0', 'park/room-1']]) {
      const load = calls.length;
      const ready = new Promise<void>(resolve => { art.onShellReady = resolve; });
      assert.equal(art.frame(name!), null);
      art.endFrame();
      await ready;
      assert.deepEqual(calls.slice(load), [`art/${manifest.sprites[name!].file.replace(/\.png$/, '')}/spriteFrame`]);
      // frame() 会登记下一帧的绘制需求，用 isPending 检查上一页已退出，避免触发回载。
      if (previous) assert.equal(art.isPending(previous), false);
    }
    assert.equal(art.frame(beach), null);
    assert.equal(art.frame(ice), null);
    assert.equal(art.frame('park/room-0'), null);
    assert.ok(art.frame('park/room-1'));
    art.releaseShells();
    const first = calls.length;
    const ready = new Promise<void>(resolve => { art.onShellReady = resolve; });
    assert.equal(art.frame('evo/cat-bud'), null);
    art.endFrame();
    await ready;
    assert.equal(calls.length - first, 6);
    assert.ok(calls.slice(first).every(path => path.startsWith('art/shells/evolution/cat-')));
    const wings = art.frame('evo/cat-legend') as unknown as { refs: number };
    assert.equal(wings.refs, 1);
    art.endFrame();
    art.endFrame();
    assert.equal(wings.refs, 0);
    art.releaseShells();
    for (const i of [4, 50, 51]) {
      const load = calls.length;
      const ready = new Promise<void>(resolve => { art.onShellReady = resolve; });
      assert.equal(art.frame(`map/scene-${i}`), null);
      art.endFrame();
      await ready;
      assert.deepEqual(calls.slice(load), [`art/shells/map-scenes/scene-${i}/spriteFrame`]);
      const scene = art.frame(`map/scene-${i}`) as unknown as { refs: number };
      assert.equal(scene.refs, 1);
      art.endFrame();
      art.endFrame();
      assert.equal(scene.refs, 0);
    }
  } finally {
    hook.deregister();
  }
});

test('清单精灵满足真实尺寸、透明通道与图集上限门禁', async () => {
  const { auditManifest, analyzeScreenshotPng, diffPngBuffers } = await import('../tools/check-sprites.mjs');
  const report = auditManifest();
  assert.ok(report.total >= 474, `清单精灵数应不少于 474（实际 ${report.total}）`);
  assert.equal(
    report.failed.length,
    0,
    `存在未通过素材门禁的精灵：${report.failed.slice(0, 5).map(f => `${f.name}(${f.problems.join(',')})`).join('；')}`,
  );

  // 同时校验截图分析与像素差分工具（用两张真实精灵做同图零差异 / 异图非零差异验证）
  const catBuf = readFileSync(new URL('../assets/game-art/art/atlas/dolls/cat-normal.png', import.meta.url));
  const rabbitBuf = readFileSync(new URL('../assets/game-art/art/atlas/dolls/rabbit-normal.png', import.meta.url));
  const scan = analyzeScreenshotPng(catBuf);
  assert.equal(scan.nonBlank, true, '有效 PNG 不应误判为空白');
  const same = diffPngBuffers(catBuf, catBuf);
  assert.equal(same.diffRatio, 0, '相同 PNG 像素差异率应为 0');
  const diff = diffPngBuffers(catBuf, rabbitBuf);
  assert.ok(diff.diffRatio > 0, '不同 PNG 应检出差异');
});

test('装饰壳按需加载失败后清除已尝试标记并在退避后允许重试', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/game-art/art/manifest.json', import.meta.url), 'utf8'));
  let failRank = true;
  let rankLoads = 0;
  const mock = `
    export class ImageAsset {}
    export class JsonAsset {}
    export class SpriteFrame { refs = 0; addRef() { this.refs++; } decRef() { this.refs--; } }
    export const resources = { load(_p, _t, done) { done(null, new SpriteFrame()); } };
    export const state = { failRank: true, rankLoads: 0 };
    export const assetManager = {
      loadBundle(_name, callback) {
        callback(null, {
          load(path, type, done) {
            if (type === JsonAsset) return done(null, { json: ${JSON.stringify(manifest)} });
            if (path.startsWith('art/shells/rank/')) {
              state.rankLoads++;
              if (state.failRank) return done(new Error('net'));
            }
            done(null, new SpriteFrame());
          },
        });
      },
    };
  `;
  const mockUrl = 'data:text/javascript;base64,' + Buffer.from(mock).toString('base64');
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      return specifier === 'cc' ? { url: mockUrl, shortCircuit: true } : nextResolve(specifier, context);
    },
  });
  const realNow = Date.now;
  let now = 10_000;
  Date.now = () => now;
  try {
    const { Art } = await import(`../assets/scripts/view/art.ts?retry=${Date.now()}`);
    const { state } = await import(mockUrl);
    const art = new Art();
    await art.load();
    assert.equal(art.frame('ui/shell-rank-backdrop'), null);
    assert.equal(art.isPending('ui/shell-rank-backdrop'), true);
    art.endFrame();
    await new Promise(resolve => setTimeout(resolve, 10));
    failRank = false;
    state.failRank = failRank;
    rankLoads = state.rankLoads;
    assert.ok(rankLoads > 0);
    // 退避窗口内不重复发请求
    assert.equal(art.frame('ui/shell-rank-backdrop'), null);
    art.endFrame();
    assert.equal(state.rankLoads, rankLoads);
    // 超过 2000ms 退避后重新发起加载并成功
    now += 2500;
    const ready = new Promise<void>(resolve => { art.onShellReady = resolve; });
    assert.equal(art.frame('ui/shell-rank-backdrop'), null);
    art.endFrame();
    await ready;
    assert.ok(art.frame('ui/shell-rank-backdrop'), '弱网恢复后装饰壳应自动重试成功');
  } finally {
    Date.now = realNow;
    hook.deregister();
  }
});
