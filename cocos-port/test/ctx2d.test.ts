import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

const mockCocos = 'data:text/javascript,' + encodeURIComponent(`
  export class Color {
    constructor(r = 255, g = 255, b = 255, a = 255) { this.r = r; this.g = g; this.b = b; this.a = a; }
    static fromHEX(out, h) { return out; }
    clone() { return new Color(this.r, this.g, this.b, this.a); }
    set(r, g, b, a) { this.r = r; this.g = g; this.b = b; this.a = a; return this; }
    equals(o) { return !!o && this.r === o.r && this.g === o.g && this.b === o.b && this.a === o.a; }
  }
  export class Vec3 { set() { return this; } }
  export class UITransform {
    anchorX = 0.5; anchorY = 0.5; width = 0; height = 0;
    setAnchorPoint(x, y) { this.anchorX = x; this.anchorY = y; }
    setContentSize(w, h) { this.width = w; this.height = h; }
  }
  export class UIOpacity {
    opacity = 255;
  }
  export class Node {
    layer = 0; active = true; parent = null; angle = 0; destroyed = false;
    _comps = [];
    constructor(name = '') { this.name = name; }
    addComponent(C) { const c = new C(); c.node = this; this._comps.push(c); return c; }
    getComponent(C) { return this._comps.find(c => c instanceof C); }
    setParent(p) { this.parent = p; }
    getSiblingIndex() { return 0; }
    setSiblingIndex() {}
    setPosition(...xyz) { this.position = xyz; }
    setScale(...xyz) { this.scale = xyz; }
    destroy() { this.destroyed = true; }
  }
  export class Graphics {
    node = null; clears = 0; fills = 0;
    clear() { this.clears++; }
    moveTo() {}
    lineTo() {}
    close() {}
    fill() { this.fills++; }
  }
  export class Sprite {
    static SizeMode = { CUSTOM: 0 };
    static Type = { SIMPLE: 0, SLICED: 1 };
    node = null; spriteFrame = null; sizeMode = 0; trim = false;
    _color = new Color();
    get color() { return this._color; }
    set color(c) { this._color = c.clone(); }
  }
  export class Label {
    static Overflow = { NONE: 0, CLAMP: 1, SHRINK: 2, RESIZE_HEIGHT: 3 };
    static CacheMode = { NONE: 0, BITMAP: 1, CHAR: 2 };
    static HorizontalAlign = { LEFT: 0, CENTER: 1, RIGHT: 2 };
    static VerticalAlign = { TOP: 0, CENTER: 1, BOTTOM: 2 };
    node = null;
    useSystemFont = true;
    fontFamily = '';
    overflow = 0;
    cacheMode = 0;
    fontSize = 40;
    lineHeight = 40;
    isBold = false;
    horizontalAlign = 0;
    verticalAlign = 0;
    enableOutline = false;
    outlineWidth = 0;
    _string = '';
    _color = new Color();
    _outlineColor = new Color();
    writes = { string: 0, color: 0, fontSize: 0, outlineColor: 0, cacheMode: 0, destroyRenderData: 0, updateRenderData: 0 };
    get string() { return this._string; }
    set string(v) { this.writes.string++; this._string = v; }
    get color() { return this._color; }
    set color(c) { this.writes.color++; this._color = c.clone(); }
    get outlineColor() { return this._outlineColor; }
    set outlineColor(c) { this.writes.outlineColor++; this._outlineColor = c.clone(); }
    destroyRenderData() { this.writes.destroyRenderData++; }
    updateRenderData() { this.writes.updateRenderData++; }
  }
  export class Mask { static Type = { GRAPHICS_RECT: 0 }; type = 0; }
  export const Layers = { Enum: { UI_2D: 0 } };
  export class SpriteFrame {}
  export class Texture2D {}
  export class Rect {}
  export class Size {}
  export const view = { getScaleX: () => 1 };
  export const dynamicAtlasManager = {
    atlasCount: 0,
    resets: 0,
    reset() { this.resets++; this.atlasCount = 0; },
  };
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
    if (url.startsWith('file:') && url.includes('/assets/scripts/') && url.endsWith('.ts')) {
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

const [{ Ctx2D }, { FONT_FAMILY }, cc] = await Promise.all([
  import('../assets/scripts/view/ctx2d.ts'),
  import('../assets/scripts/view/theme.ts'),
  import('cc'),
]).finally(() => hook.deregister());

test('Ctx2D.text 统一使用 CacheMode.BITMAP、居中基线、1.32x 行高、跳过空串且静态帧零冗余写入', () => {
  const root = new cc.Node('root');
  const art = { frame: () => null, meta: () => undefined, scale: 3 };
  const ctx = new Ctx2D(root, art, 375, 667, FONT_FAMILY);

  ctx.begin();
  ctx.text('', 10, 10, { size: 14 });
  ctx.text('团子抓抓乐', 180, 100, { size: 28, weight: 800, color: '#5A3D31' });
  ctx.text('+240', 180, 160, { size: 16, weight: 800, color: '#FFD873', outline: '#5A3D31' });
  ctx.end();

  const pool = (ctx as unknown as { labelPool: { items: Array<{ l: InstanceType<typeof cc.Label> }> } }).labelPool.items;
  assert.equal(pool.length, 2, '空字符串不应占用 Label 节点');
  const [plain, outlined] = pool.map(p => p.l);

  assert.equal(plain.cacheMode, cc.Label.CacheMode.BITMAP, '普通文字使用 CacheMode.BITMAP，兼顾动态图集合批与避开 CHAR 1024 图集溢出');
  assert.equal(outlined.cacheMode, cc.Label.CacheMode.BITMAP);
  assert.equal(plain.isBold, true);
  assert.equal(plain.verticalAlign, cc.Label.VerticalAlign.CENTER);
  assert.equal(plain.lineHeight, Math.ceil(28 * 1.32));
  assert.equal(outlined.enableOutline, true);
  assert.equal(outlined.lineHeight, Math.ceil(16 * 1.32));

  const w1Plain = { ...plain.writes };
  const w1Outlined = { ...outlined.writes };

  // 第二帧绘制完全相同的静态文字：不应重复触发 string / color / outlineColor 写入
  ctx.begin();
  ctx.text('团子抓抓乐', 180, 100, { size: 28, weight: 800, color: '#5A3D31' });
  ctx.text('+240', 180, 160, { size: 16, weight: 800, color: '#FFD873', outline: '#5A3D31' });
  ctx.end();

  assert.deepEqual(plain.writes, w1Plain, '静态帧复用普通 Label 不应冗余写入属性');
  assert.deepEqual(outlined.writes, w1Outlined, '静态帧复用描边 Label 不应冗余写入属性');
});

test('Ctx2D stretches only sliced shell middles and resets pooled sprites to simple', () => {
  const root = new cc.Node('root');
  const frame = new cc.SpriteFrame();
  const art = {
    frame: () => frame,
    meta: (name: string) => ({ file: 'x.png', w: 186, h: 300, anchorX: .5, anchorY: .5, left: 0, top: 0,
      ...(name === 'shell' ? { sliceX: 92 } : name === 'board' ? { w: 750, h: 1334, rasterScale: 2 } : {}) }),
    scale: 3,
  };
  const ctx = new Ctx2D(root, art, 375, 667, FONT_FAMILY);
  ctx.begin();
  assert.equal(ctx.slicedSprite('doll', 363, 150), false);
  assert.equal(ctx.slicedSprite('shell', 363, 150), true);
  const { spritePool } = ctx as unknown as { spritePool: { items: Array<{ s: InstanceType<typeof cc.Sprite>; ut: InstanceType<typeof cc.UITransform> }> } };
  const { s, ut } = spritePool.items[0];
  assert.equal(s.type, cc.Sprite.Type.SLICED);
  assert.equal(ut.width, 726);
  assert.equal(ut.height, 300);
  assert.deepEqual(s.node.scale, [.5, .5, 1]);
  ctx.end();
  ctx.begin();
  ctx.sprite('doll');
  assert.equal(s.type, cc.Sprite.Type.SIMPLE);
  ctx.spriteAt('board');
  assert.equal(spritePool.items[1].ut.width, 375);
  assert.equal(spritePool.items[1].ut.height, 667);
  ctx.sprite('board');
  assert.equal(spritePool.items[2].ut.width, 375);
  ctx.spriteSized('board', 90, 60);
  assert.equal(spritePool.items[3].ut.width, 90);
  assert.equal(spritePool.items[3].ut.height, 60);
  ctx.end();
});

test('Ctx2D.releaseUnusedGraphics 回收闲置 Label/Sprite/Clip/Graphics 并在多张动态图集时压缩重排', () => {
  const root = new cc.Node('root');
  const frame = new cc.SpriteFrame();
  const art = {
    frame: () => frame,
    meta: () => ({ file: 'x.png', w: 30, h: 30, anchorX: 0.5, anchorY: 0.5, left: 0, top: 0 }),
    scale: 1,
  };
  const ctx = new Ctx2D(root, art, 375, 667, FONT_FAMILY);

  // 第一帧：较重场景（3 个 Label + 2 个 Sprite + 1 个 Clip）
  ctx.begin();
  ctx.pushClip(0, 0, 100, 100);
  ctx.sprite('a');
  ctx.sprite('b');
  ctx.text('行 1', 50, 20);
  ctx.text('行 2', 50, 40);
  ctx.text('行 3', 50, 60);
  ctx.popClip();
  ctx.end();

  const internal = ctx as unknown as {
    labelPool: { items: Array<{ l: InstanceType<typeof cc.Label> }> };
    spritePool: { items: Array<{ s: InstanceType<typeof cc.Sprite> }> };
    clipPool: { items: Array<{ n: InstanceType<typeof cc.Node> }> };
  };
  const droppedLabel = internal.labelPool.items[1].l;
  const droppedSprite = internal.spritePool.items[1].s;
  const droppedClip = internal.clipPool.items[0].n;

  // 第二帧：回到轻场景（1 个 Label + 1 个 Sprite + 0 个 Clip）
  ctx.begin();
  ctx.sprite('a');
  ctx.text('行 1', 50, 20);
  ctx.end();

  cc.dynamicAtlasManager.atlasCount = 3;
  cc.dynamicAtlasManager.resets = 0;
  ctx.releaseUnusedGraphics();

  assert.equal(internal.labelPool.items.length, 1);
  assert.equal(internal.spritePool.items.length, 1);
  assert.equal(internal.clipPool.items.length, 0);
  assert.equal(droppedLabel.writes.destroyRenderData, 1);
  assert.equal(droppedLabel.node.destroyed, true);
  assert.equal(droppedSprite.spriteFrame, null);
  assert.equal(droppedSprite.node.destroyed, true);
  assert.equal(droppedClip.destroyed, true);
  assert.equal(cc.dynamicAtlasManager.resets, 1);
  assert.equal(internal.labelPool.items[0].l.writes.updateRenderData, 1);
});

test('动态 Graphics 复用单块 CPU 网格，切页与不兼容布局仍完整清理', () => {
  const ctx = new Ctx2D(new cc.Node('root'), { frame: () => null, meta: () => undefined, scale: 1 }, 375, 667);
  const frame = (draw = true) => { ctx.begin(); if (draw) ctx.fillRect(0, 0, 10, 10); ctx.end(); };
  frame();
  const g = ctx['gfxPool'].items[0];
  const mesh = { vData: new Float32Array(1024), iData: new Uint16Array(512),
    lastFilledVertex: 4, reset() { this.lastFilledVertex = 0; } };
  const list = [mesh];
  const impl = { _renderDataList: list };
  Object.assign(g, { impl });
  let clears = 0;
  g.clear = () => { clears++; list.length = 0; };
  frame();
  assert.equal(clears, 1, '依然需要引擎清空路径和 GPU 提交计数');
  assert.equal(list[0], mesh);
  assert.equal(mesh.lastFilledVertex, 0, '即使顶点数相同也必须重新上传');
  frame(false);
  assert.equal(list.length, 0, '隐藏后不持有旧场景的缓冲区');
  list.push(mesh, mesh);
  frame();
  assert.equal(list.length, 0, '多块网格走原生清理');
  list.push({ ...mesh, vData: new Float32Array(1024 * 1024) });
  frame();
  assert.equal(list.length, 0, '异常峰值不驻留');
});

test('Ctx2D reuses static geometry until the key changes or its slot is reused', () => {
  const ctx = new Ctx2D(new cc.Node('root'), { frame: () => null, meta: () => undefined, scale: 1 }, 375, 667);
  const { gfxPool } = ctx as unknown as { gfxPool: { items: InstanceType<typeof cc.Graphics>[] } };
  const rect = () => ctx.fillRect(10, 10, 20, 20);
  const frame = (draw: () => void) => { ctx.begin(); draw(); ctx.end(); };
  let draws = 0;
  const cached = (key = 'terrain') => ctx.drawStaticGraphics(key, () => { draws++; rect(); });

  frame(cached);
  frame(cached);
  assert.equal(draws, 1);
  assert.equal(gfxPool.items[0].fills, 1);
  assert.equal(gfxPool.items[0].clears, 1);
  frame(() => cached('built-facility'));
  assert.equal(draws, 2);
  frame(rect);
  frame(() => cached('built-facility'));
  assert.equal(draws, 3);
  frame(() => { ctx.translate(1, 0); cached('built-facility'); });
  assert.equal(draws, 4);
  frame(() => cached('built-facility'));
  assert.equal(draws, 5);
  frame(() => {});
  ctx.releaseUnusedGraphics();
  assert.equal(gfxPool.items.length, 0);
});

test('FONT_FAMILY 为多词字体名添加引号以兼容小游戏与 Web Canvas2D', () => {
  assert.ok(FONT_FAMILY.includes('"PingFang SC"'));
  assert.ok(FONT_FAMILY.includes('"HarmonyOS Sans SC"'));
  assert.ok(FONT_FAMILY.includes('"Microsoft YaHei"'));
  assert.ok(FONT_FAMILY.endsWith('sans-serif'));
});

test('moving cached graphics reuses the mesh and clears its transform when the slot is reused', () => {
  const ctx = new Ctx2D(new cc.Node('root'), { frame: () => null, meta: () => undefined, scale: 1 }, 375, 667);
  const { gfxPool } = ctx as unknown as { gfxPool: { items: InstanceType<typeof cc.Graphics>[] } };
  const rect = () => ctx.fillRect(10, 10, 20, 20);
  ctx.begin();
  ctx.drawStaticGraphics('rope', rect, 0, 10, 1, 25);
  ctx.end();
  const gfx = gfxPool.items[0];
  assert.deepEqual(gfx.node.position, [0, -10, 0]);
  assert.deepEqual(gfx.node.scale, [1, 25, 1]);

  ctx.begin();
  ctx.drawStaticGraphics('rope', rect, 4, 5, 1, 40, Math.PI / 4);
  ctx.end();
  assert.equal(gfx.fills, 1);
  assert.deepEqual(gfx.node.position, [4, -5, 0]);
  assert.equal(gfx.node.angle, -45);

  ctx.begin();
  rect();
  ctx.end();
  assert.deepEqual(gfx.node.position, [0, 0, 0]);
  assert.deepEqual(gfx.node.scale, [1, 1, 1]);
  assert.equal(gfx.node.angle, 0);
});

test('Ctx2D.text 透明度走 UIOpacity 零重绘，插队动态文案不挤位不触发静态 Label 重建', () => {
  const root = new cc.Node('root');
  const art = { frame: () => null, meta: () => undefined, scale: 3 };
  const ctx = new Ctx2D(root, art, 375, 667, FONT_FAMILY);

  // 第 1 帧：静态 HUD 文案 + 一条描边飘字
  ctx.begin();
  ctx.text('第', 52, 52, { size: 10, color: '#5A3D31' });
  ctx.text('强力抓', 52, 600, { size: 11, color: '#5A3D31' });
  ctx.text('+240', 180, 260, { size: 16, weight: 800, color: '#FFD873', outline: '#FFF8E8' });
  ctx.end();

  const pool = (ctx as unknown as {
    labelPool: { items: Array<{ l: InstanceType<typeof cc.Label>; op: InstanceType<typeof cc.UIOpacity> }> };
  }).labelPool.items;
  const staticA = pool.find(item => item.l.string === '第')!;
  const staticB = pool.find(item => item.l.string === '强力抓')!;
  const floatItem = pool.find(item => item.l.string === '+240')!;
  assert.equal(floatItem.op.opacity, 255);
  const floatWrites = { ...floatItem.l.writes };
  const staticAWrites = { ...staticA.l.writes };
  const staticBWrites = { ...staticB.l.writes };

  // 第 2 帧：飘字淡出，只改 UIOpacity，不重写 Label.color / outlineColor / string
  ctx.begin();
  ctx.text('第', 52, 52, { size: 10, color: '#5A3D31' });
  ctx.text('强力抓', 52, 600, { size: 11, color: '#5A3D31' });
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.text('+240', 180, 240, { size: 16, weight: 800, color: '#FFD873', outline: '#FFF8E8' });
  ctx.restore();
  ctx.end();

  assert.equal(floatItem.op.opacity, Math.round(0.45 * 255));
  assert.deepEqual(floatItem.l.writes, floatWrites, '淡出阶段只更新 UIOpacity，不应触发 Label 纹理重建');

  // 第 3 帧：在静态文案之前插入一条新动态文案，原有静态 Label 按内容稳定命中，不发生连锁错位重写
  ctx.begin();
  ctx.text('连击 x3', 180, 180, { size: 14, color: '#E85A71' });
  ctx.text('第', 52, 52, { size: 10, color: '#5A3D31' });
  ctx.text('强力抓', 52, 600, { size: 11, color: '#5A3D31' });
  ctx.end();

  assert.deepEqual(staticA.l.writes, staticAWrites, '前置插入新文案不应挤掉既有静态 Label');
  assert.deepEqual(staticB.l.writes, staticBWrites, '后续静态 Label 也不应发生错位重绘');
});

test('drawStaticGraphics(persistent=true) 免疫上游动态节点挤位并直接折叠震屏平移；同文本不同样式 Label 互不抢槽', () => {
  const ctx = new Ctx2D(new cc.Node('root'), { frame: () => null, meta: () => undefined, scale: 1 }, 375, 667);
  let draws = 0;
  const drawHud = () => ctx.drawStaticGraphics('hud-persistent', () => { draws++; ctx.fillRect(0, 0, 100, 30); }, 0, 0, 1, 1, 0, true);

  // 第 1 帧：无前置动态矢量
  ctx.begin();
  drawHud();
  ctx.end();
  assert.equal(draws, 1);

  // 第 2 帧：前置插入动态矢量 + 模拟震屏纯平移 ctx.translate(4, -3)
  ctx.begin();
  ctx.fillRect(10, 10, 8, 8);
  ctx.save();
  ctx.translate(4, -3);
  drawHud();
  ctx.restore();
  ctx.end();
  assert.equal(draws, 1, 'persistent 静态矢量应免疫前置动态 Graphics 与纯平移变换，零重建');

  const pGfx = (ctx as unknown as { persistentGfx: Map<string, { g: InstanceType<typeof cc.Graphics> }> }).persistentGfx.get('hud-persistent')!.g;
  assert.deepEqual(pGfx.node.position, [4, 3, 0], '震屏纯平移应直接折叠到持久节点坐标');

  // 同文案不同字号/颜色的两个 Label 应分配到独立槽位，连续渲染互不重写
  ctx.begin();
  ctx.text('1', 20, 20, { size: 12, color: '#5A3D31' });
  ctx.text('1', 80, 20, { size: 22, color: '#E85A71' });
  ctx.end();
  const pool = (ctx as unknown as {
    labelPool: { items: Array<{ l: InstanceType<typeof cc.Label> }> };
  }).labelPool.items.filter(item => item.l.string === '1');
  assert.equal(pool.length, 2, '同文案不同样式应各自持有独立 Label');
  const w0 = { ...pool[0].l.writes };
  const w1 = { ...pool[1].l.writes };
  ctx.begin();
  ctx.text('1', 80, 20, { size: 22, color: '#E85A71' });
  ctx.text('1', 20, 20, { size: 12, color: '#5A3D31' });
  ctx.end();
  assert.deepEqual(pool[0].l.writes, w0, '顺序交换后小字号 Label 不得被大字号样式污染');
  assert.deepEqual(pool[1].l.writes, w1, '顺序交换后大字号 Label 不得被小字号样式污染');
});
