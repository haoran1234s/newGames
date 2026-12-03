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
  export class Node {
    layer = 0; active = true; parent = null; angle = 0;
    _comps = [];
    constructor(name = '') { this.name = name; }
    addComponent(C) { const c = new C(); c.node = this; this._comps.push(c); return c; }
    setParent(p) { this.parent = p; }
    getSiblingIndex() { return 0; }
    setSiblingIndex() {}
    setPosition() {}
    setScale() {}
    destroy() {}
  }
  export class Graphics { node = null; clear() {} }
  export class Sprite {
    static SizeMode = { CUSTOM: 0 };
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
    writes = { string: 0, color: 0, fontSize: 0, outlineColor: 0, cacheMode: 0 };
    get string() { return this._string; }
    set string(v) { this.writes.string++; this._string = v; }
    get color() { return this._color; }
    set color(c) { this.writes.color++; this._color = c.clone(); }
    get outlineColor() { return this._outlineColor; }
    set outlineColor(c) { this.writes.outlineColor++; this._outlineColor = c.clone(); }
  }
  export class Mask { static Type = { GRAPHICS_RECT: 0 }; type = 0; }
  export const Layers = { Enum: { UI_2D: 0 } };
  export class SpriteFrame {}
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

test('Ctx2D.text 统一使用 CacheMode.NONE、居中基线、1.32x 行高、跳过空串且静态帧零冗余写入', () => {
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

  assert.equal(plain.cacheMode, cc.Label.CacheMode.NONE, '无描边文字也必须使用 CacheMode.NONE，避免 CHAR 1024 图集溢出丢字');
  assert.equal(outlined.cacheMode, cc.Label.CacheMode.NONE);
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

test('FONT_FAMILY 为多词字体名添加引号以兼容小游戏与 Web Canvas2D', () => {
  assert.ok(FONT_FAMILY.includes('"PingFang SC"'));
  assert.ok(FONT_FAMILY.includes('"HarmonyOS Sans SC"'));
  assert.ok(FONT_FAMILY.includes('"Microsoft YaHei"'));
  assert.ok(FONT_FAMILY.endsWith('sans-serif'));
});
