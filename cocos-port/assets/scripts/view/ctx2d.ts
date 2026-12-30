/**
 * Canvas 2D 兼容层：在 Cocos Graphics / Sprite / Label 之上实现原型用到的 Canvas 2D 子集，
 * 让 claw-machine-demo/index.html 的绘制代码几乎原样移植，保证画面 1:1。
 *
 * 实现方式（立即模式 → 节点池）：
 *  - 每帧 begin() 后按原型顺序调用绘制 API，end() 时回收未使用的节点
 *  - 矢量路径在 JS 侧按当前变换矩阵展平成折线，再交给 Graphics 填充/描边（因此支持虚线、任意变换）
 *  - 精灵、文字各用节点池，按调用顺序排列兄弟节点，保证与原型的画家算法一致的遮挡关系
 *  - 坐标统一使用原型坐标（左上原点、y 向下），输出时换算为 Cocos 坐标
 *
 * 不支持：渐变（原型里的渐变都已导出为精灵）、clip（改用 pushClip 矩形遮罩）
 */
import { Node, Graphics, Sprite, Label, UITransform, UIOpacity, Layers, Color, Mask, SpriteFrame, Texture2D, Rect, Size, view, dynamicAtlasManager } from 'cc';

/** manifest.json 中单个素材的描述 */
export interface SpriteMeta {
  file: string; w: number; h: number; anchorX: number; anchorY: number;
  left: number; top: number; refR?: number; refSize?: number; displayR?: number;
  sliceX?: number;
  rasterScale?: number;
}

/** 素材查询接口 */
export interface ArtSource {
  frame(name: string): SpriteFrame | null;
  meta(name: string): SpriteMeta | undefined;
  readonly scale: number;
  endFrame?(): void;
  isPending?(name: string): boolean;
}

/** 仿射矩阵 [a, b, c, d, e, f]：x' = a·x + c·y + e，y' = b·x + d·y + f */
type Mat = [number, number, number, number, number, number];

interface DrawState {
  m: Mat;
  alpha: number;
  fill: string;
  stroke: string;
  lineWidth: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'miter' | 'round' | 'bevel';
  dash: number[];
}

/** Cocos 3.8.8 JS Graphics 的 CPU 网格；其他实现回退到原生 clear。 */
interface GraphicsMesh {
  vData: Float32Array;
  iData: Uint16Array;
  reset(): void;
}

/** 仅在马上重绘的动态槽位保留常规大小的缓冲区，隐藏和销毁仍完整释放。 */
function clearForRedraw(g: Graphics): void {
  const impl = (g as unknown as { impl?: { _renderDataList?: GraphicsMesh[] } }).impl;
  const list = impl?._renderDataList;
  const mesh = Array.isArray(list) && list.length === 1 ? list[0] : null;
  if (!list || !mesh || typeof mesh.reset !== 'function' || !(mesh.vData instanceof Float32Array)
      || !(mesh.iData instanceof Uint16Array) || mesh.vData.byteLength + mesh.iData.byteLength > 1024 * 1024) {
    g.clear();
    return;
  }
  // Impl.clear 会逐块丢弃网格并新建两块 typed array，下一笔又要从头扩容。
  // 暂取出单块网格，让引擎照常清路径和 IA 计数。reset 同时归零 lastFilledVertex，
  // 保证本帧顶点数与上帧相同时引擎仍上传新数据。
  mesh.reset();
  list.pop();
  try { g.clear(); } finally { list.push(mesh); }
}

/** 子路径：屏幕坐标点序列（原型坐标系） */
interface SubPath { pts: number[]; closed: boolean }

/** 文字参数（与原型 label() 一致） */
export interface TextOpts {
  size?: number; weight?: number; color?: string;
  align?: 'left' | 'center' | 'right'; outline?: string | null;
}

export interface TextRun {
  text: string; x: number; y: number; options: TextOpts;
}

/** 精灵参数 */
export interface SpriteOpts {
  /** 额外的统一缩放（如 实际半径 / 基准半径） */
  scale?: number;
}

const TAU = Math.PI * 2;

/* ------------------------------ 颜色解析 ------------------------------ */
const colorCache = new Map<string, [number, number, number, number]>();
/** 解析 #RGB / #RRGGBB / #RRGGBBAA / rgba(r,g,b,a) 为 0..255 的 RGBA */
function parseColor(s: string): [number, number, number, number] {
  const hit = colorCache.get(s);
  if (hit) return hit;
  let out: [number, number, number, number] = [0, 0, 0, 255];
  if (s.startsWith('#')) {
    const h = s.length === 4 ? s.slice(1).split('').map(ch => ch + ch).join('') : s.slice(1);
    out = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16),
      h.length >= 8 ? parseInt(h.slice(6, 8), 16) : 255];
  } else {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const [r, g, b, a = '1'] = m[1].split(',').map(v => v.trim());
      out = [+r, +g, +b, Math.round(parseFloat(a) * 255)];
    }
  }
  if (colorCache.size >= 256) colorCache.clear();
  colorCache.set(s, out);
  return out;
}

const tmpColor = new Color();
/** 转为 cc.Color（返回共享临时对象，调用方须立即通过 setter 赋值） */
function ccColor(s: string, alpha: number): Color {
  const [r, g, b, a] = parseColor(s);
  return tmpColor.set(r, g, b, Math.round(a * alpha));
}

/** 节点池项接口：缓存上次写入的变换值，避免每帧重复 setPosition/angle/setScale 触发引擎标脏 */
interface CachedTransform { x: number; y: number; sx: number; sy: number; ang: number }
interface SpriteSlot { s: Sprite; ut: UITransform; tr: CachedTransform }
interface LabelSlot {
  l: Label; ut: UITransform; op: UIOpacity; tr: CachedTransform;
  fontSize: number; bold: boolean; color: string; outline: string; align: string;
}
interface ClipSlot { n: Node; ut: UITransform; tr: CachedTransform }
interface TextAtlasEntry {
  runs: readonly TextRun[]; scale: number;
  texture: Texture2D; entries: { frame: SpriteFrame; w: number; h: number }[];
}
interface PersistentGfxSlot { g: Graphics; ut: UITransform; tr: CachedTransform; lastFrame: number }

const emptyTransform = (): CachedTransform => ({ x: NaN, y: NaN, sx: NaN, sy: NaN, ang: NaN });

/* ------------------------------ 节点池 ------------------------------ */
/** 按种类复用节点；每帧按调用顺序取用 */
class Pool<T> {
  items: T[] = [];
  used = 0;
  constructor(readonly create: () => T) {}
  take(): T {
    if (this.used >= this.items.length) this.items.push(this.create());
    return this.items[this.used++];
  }
  reset(): void { this.used = 0; }
  forUsed(visit: (item: T) => void): void {
    for (let i = 0; i < this.used; i++) visit(this.items[i]);
  }
  forUnused(visit: (item: T) => void): void {
    for (let i = this.used; i < this.items.length; i++) visit(this.items[i]);
  }
  releaseUnused(release: (item: T) => void): void {
    this.forUnused(release);
    this.items.length = this.used;
  }
}

/**
 * Canvas 2D 兼容上下文
 */
export class Ctx2D {
  /** 设计分辨率（原型坐标 → Cocos 坐标换算用） */
  readonly W: number;
  readonly H: number;
  private readonly root: Node;
  private readonly art: ArtSource;

  private st: DrawState;
  private stack: DrawState[] = [];
  private stackLen = 0;
  private path: SubPath[] = [];
  private pathLen = 0;
  private cur: SubPath | null = null;
  private dashBuf: number[] = [];
  private dashSegBuf: number[] = [];

  /** 本帧按顺序排列的节点（决定遮挡关系） */
  private order: Node[] = [];
  private prevOrder: Node[] = [];
  private readonly siblingCounts = new Map<Node, number>();
  /** 当前父节点栈（pushClip 时进入遮罩节点） */
  private parents: Node[] = [];
  /** 当前可继续追加矢量的 Graphics（被精灵/文字打断后需要新开一个） */
  private activeGfx: Graphics | null = null;
  private readonly staticGeometry = new WeakMap<Graphics, string>();
  private readonly transformedGraphics = new WeakSet<Graphics>();
  private readonly gfxTransforms = new WeakMap<Graphics, UITransform>();
  private readonly persistentGfx = new Map<string, PersistentGfxSlot>();
  private frameSeq = 0;
  private readonly textAtlases = new Map<string, TextAtlasEntry>();
  private readonly textBatchUsed = new Set<string>();

  private gfxPool: Pool<Graphics>;
  private spritePool: Pool<SpriteSlot>;
  private labelPool: Pool<LabelSlot>;
  private clipPool: Pool<ClipSlot>;

  constructor(root: Node, art: ArtSource, W: number, H: number, private readonly fontFamily = 'sans-serif') {
    this.root = root;
    this.art = art;
    this.W = W; this.H = H;
    this.st = Ctx2D.defaultState();
    const mk = (name: string) => {
      const n = new Node(name);
      n.layer = Layers.Enum.UI_2D;
      const ut = n.addComponent(UITransform);
      return { n, ut };
    };
    this.gfxPool = new Pool(() => {
      const { n, ut } = mk('gfx');
      const g = n.addComponent(Graphics);
      this.gfxTransforms.set(g, ut);
      return g;
    });
    this.spritePool = new Pool(() => {
      const { n, ut } = mk('sprite');
      const s = n.addComponent(Sprite);
      s.sizeMode = Sprite.SizeMode.CUSTOM;
      s.trim = false;
      return { s, ut, tr: emptyTransform() };
    });
    this.labelPool = new Pool(() => {
      const { n, ut } = mk('label');
      const l = n.addComponent(Label);
      const op = n.addComponent(UIOpacity);
      op.opacity = 255;
      l.useSystemFont = true;
      l.fontFamily = fontFamily;
      l.overflow = Label.Overflow.NONE;
      // 统一使用 CacheMode.BITMAP：完整支持 isBold、描边与原生 DPR 清晰度，避开 CHAR 1024 图集溢出；
      // 微信端高频静态文字组额外通过多键 drawTextBatch 合并纹理降 Draw Call。
      l.cacheMode = Label.CacheMode.BITMAP;
      l.fontSize = 14;
      l.lineHeight = 19;
      l.horizontalAlign = Label.HorizontalAlign.CENTER;
      l.verticalAlign = Label.VerticalAlign.CENTER;
      return { l, ut, op, tr: emptyTransform(), fontSize: 14, bold: false, color: '', outline: '', align: 'center' };
    });
    this.clipPool = new Pool(() => {
      const { n, ut } = mk('clip');
      const mask = n.addComponent(Mask);
      mask.type = Mask.Type.GRAPHICS_RECT;
      return { n, ut, tr: emptyTransform() };
    });
  }

  private static defaultState(): DrawState {
    return {
      m: [1, 0, 0, 1, 0, 0], alpha: 1, fill: '#000000', stroke: '#000000',
      lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', dash: [],
    };
  }

  private static copyState(dst: DrawState, src: DrawState): void {
    const dm = dst.m, sm = src.m;
    dm[0] = sm[0]; dm[1] = sm[1]; dm[2] = sm[2]; dm[3] = sm[3]; dm[4] = sm[4]; dm[5] = sm[5];
    dst.alpha = src.alpha;
    dst.fill = src.fill;
    dst.stroke = src.stroke;
    dst.lineWidth = src.lineWidth;
    dst.lineCap = src.lineCap;
    dst.lineJoin = src.lineJoin;
    const dd = dst.dash, sd = src.dash;
    dd.length = sd.length;
    for (let i = 0; i < sd.length; i++) dd[i] = sd[i];
  }

  private resetState(): void {
    const m = this.st.m;
    m[0] = 1; m[1] = 0; m[2] = 0; m[3] = 1; m[4] = 0; m[5] = 0;
    this.st.alpha = 1;
    this.st.fill = '#000000';
    this.st.stroke = '#000000';
    this.st.lineWidth = 1;
    this.st.lineCap = 'butt';
    this.st.lineJoin = 'miter';
    this.st.dash.length = 0;
  }

  /* ============================ 帧生命周期 ============================ */
  /** 开始一帧 */
  begin(): void {
    this.frameSeq++;
    this.gfxPool.reset();
    this.spritePool.reset();
    this.labelPool.reset();
    this.clipPool.reset();
    this.textBatchUsed.clear();
    this.order.length = 0;
    this.parents.length = 0;
    this.parents.push(this.root);
    this.activeGfx = null;
    this.resetState();
    this.stackLen = 0;
    this.pathLen = 0;
    this.cur = null;
  }

  /** 结束一帧：隐藏未用节点，按调用顺序排列兄弟节点（顺序不变时 O(N) 跳过引擎数组搬移） */
  end(): void {
    this.gfxPool.forUnused(g => {
      if (g.node.active) {
        g.clear();
        this.staticGeometry.delete(g);
        g.node.active = false;
      }
    });
    for (const [key, entry] of this.persistentGfx) {
      if (entry.lastFrame < this.frameSeq) {
        if (entry.g.node.active) entry.g.node.active = false;
        // 超过 180 帧（~3 秒）未复用的历史静态缓存节点立即释放，避免 2.25 MB Graphics GPU Buffer 滞留
        if (this.frameSeq - entry.lastFrame > 180) {
          entry.g.clear();
          entry.g.node.destroy();
          this.persistentGfx.delete(key);
        }
      }
    }
    this.spritePool.forUnused(({ s }) => {
      if (s.node.active) s.node.active = false;
      if (s.spriteFrame !== null) s.spriteFrame = null;
    });
    this.labelPool.forUnused(({ l }) => { if (l.node.active) l.node.active = false; });
    this.clipPool.forUnused(({ n }) => { if (n.active) n.active = false; });

    // 快路径：所有节点都直挂 root 且相对顺序与上帧完全一致时，直接跳过 setSiblingIndex 遍历
    const order = this.order;
    const prev = this.prevOrder;
    let sameOrder = order.length === prev.length;
    if (sameOrder) {
      for (let i = 0; i < order.length; i++) {
        if (order[i] !== prev[i] || order[i].parent !== this.root) { sameOrder = false; break; }
      }
    }
    if (!sameOrder) {
      const counters = this.siblingCounts;
      for (let i = 0; i < order.length; i++) {
        const n = order[i];
        const parent = n.parent as Node;
        const idx = counters.get(parent) ?? 0;
        counters.set(parent, idx + 1);
        if (n.getSiblingIndex() !== idx) n.setSiblingIndex(idx);
      }
      counters.clear();
      prev.length = order.length;
      for (let i = 0; i < order.length; i++) prev[i] = order[i];
    }
    this.art.endFrame?.();
  }

  /** 切页或页面稳定后释放上一场景剩余的矢量、精灵、文字、静态缓存与遮罩节点，并压缩多张动态图集 */
  releaseUnusedGraphics(): void {
    this.gfxPool.releaseUnused(g => g.node.destroy());
    for (const [key, entry] of this.persistentGfx) {
      if (entry.lastFrame < this.frameSeq) {
        entry.g.clear();
        entry.g.node.destroy();
        this.persistentGfx.delete(key);
      }
    }
    for (const key of Array.from(this.textAtlases.keys())) {
      if (!this.textBatchUsed.has(key)) this.releaseTextBatch(key);
    }
    this.spritePool.releaseUnused(({ s }) => {
      s.spriteFrame = null;
      s.node.destroy();
    });
    this.labelPool.releaseUnused(({ l }) => {
      l.string = '';
      (l as unknown as { destroyRenderData?: () => void }).destroyRenderData?.();
      l.node.destroy();
    });
    this.clipPool.releaseUnused(({ n }) => n.destroy());
    const dam = dynamicAtlasManager as unknown as { atlasCount?: number; reset?: () => void } | undefined;
    if (dam && typeof dam.atlasCount === 'number' && dam.atlasCount > 1 && typeof dam.reset === 'function') {
      dam.reset();
      this.labelPool.forUsed(({ l }) => {
        (l as unknown as { updateRenderData?: (force?: boolean) => void }).updateRenderData?.(true);
      });
    }
    this.order.length = 0;
    this.prevOrder.length = 0;
    this.path.length = 0;
    this.pathLen = 0;
    this.cur = null;
    this.stack.length = this.stackLen;
  }

  /** 把节点挂到当前父节点并登记顺序 */
  private attach(n: Node): void {
    const parent = this.parents[this.parents.length - 1];
    if (n.parent !== parent) n.setParent(parent);
    n.active = true;
    this.order.push(n);
  }

  /* ============================ 状态与变换 ============================ */
  save(): void {
    let slot = this.stack[this.stackLen];
    if (!slot) {
      slot = Ctx2D.defaultState();
      this.stack[this.stackLen] = slot;
    }
    Ctx2D.copyState(slot, this.st);
    this.stackLen++;
  }
  restore(): void {
    if (this.stackLen > 0) {
      Ctx2D.copyState(this.st, this.stack[--this.stackLen]);
    } else {
      this.resetState();
    }
  }

  translate(x: number, y: number): void {
    const m = this.st.m;
    m[4] += m[0] * x + m[2] * y;
    m[5] += m[1] * x + m[3] * y;
  }
  rotate(r: number): void {
    const [a, b, c, d] = this.st.m;
    const cs = Math.cos(r), sn = Math.sin(r);
    this.st.m[0] = a * cs + c * sn; this.st.m[1] = b * cs + d * sn;
    this.st.m[2] = c * cs - a * sn; this.st.m[3] = d * cs - b * sn;
  }
  scale(sx: number, sy: number): void {
    const m = this.st.m;
    m[0] *= sx; m[1] *= sx; m[2] *= sy; m[3] *= sy;
  }

  get globalAlpha(): number { return this.st.alpha; }
  set globalAlpha(v: number) { this.st.alpha = v; }
  set fillStyle(v: string) { this.st.fill = v; }
  set strokeStyle(v: string) { this.st.stroke = v; }
  set lineWidth(v: number) { this.st.lineWidth = v; }
  set lineCap(v: 'butt' | 'round' | 'square') { this.st.lineCap = v; }
  set lineJoin(v: 'miter' | 'round' | 'bevel') { this.st.lineJoin = v; }
  setLineDash(d: number[]): void {
    const dst = this.st.dash;
    dst.length = d.length;
    for (let i = 0; i < d.length; i++) dst[i] = d[i];
  }

  /** 当前矩阵的平均缩放（线宽、采样精度用） */
  private matScale(): number {
    const m = this.st.m;
    return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  }

  /* ============================== 路径 ============================== */
  beginPath(): void { this.pathLen = 0; this.cur = null; }

  /** 当前点与子路径起点（变换前坐标），曲线从当前点出发 */
  private lastX = 0;
  private lastY = 0;
  private startX = 0;
  private startY = 0;

  moveTo(x: number, y: number): void {
    const m = this.st.m;
    let sub = this.path[this.pathLen];
    if (!sub) {
      sub = { pts: [], closed: false };
      this.path[this.pathLen] = sub;
    }
    sub.pts.length = 0;
    sub.pts.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
    sub.closed = false;
    this.pathLen++;
    this.cur = sub;
    this.lastX = x; this.lastY = y;
    this.startX = x; this.startY = y;
  }
  lineTo(x: number, y: number): void {
    if (!this.cur) { this.moveTo(x, y); return; }
    const m = this.st.m;
    const px = m[0] * x + m[2] * y + m[4];
    const py = m[1] * x + m[3] * y + m[5];
    const pts = this.cur.pts;
    const len = pts.length;
    if (len >= 2 && Math.abs(px - pts[len - 2]) < 1e-3 && Math.abs(py - pts[len - 1]) < 1e-3) {
      this.lastX = x; this.lastY = y;
      return;
    }
    pts.push(px, py);
    this.lastX = x; this.lastY = y;
  }
  /** 闭合子路径，当前点回到起点（Canvas 语义） */
  closePath(): void {
    if (!this.cur) return;
    this.cur.closed = true;
    this.cur = null;
    this.lastX = this.startX;
    this.lastY = this.startY;
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    const x0 = this.lastX, y0 = this.lastY;
    const n = this.segments(Math.hypot(cx - x0, cy - y0) + Math.hypot(x - cx, y - cy));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      this.lineTo(u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y);
    }
  }
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    const x0 = this.lastX, y0 = this.lastY;
    const n = this.segments(Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      this.lineTo(
        u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
        u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y);
    }
  }
  /** 椭圆弧（arc 的通用形式）；a0→a1 顺时针（屏幕坐标），ccw 为逆时针 */
  ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw = false): void {
    let sweep = a1 - a0;
    if (!ccw && sweep < 0) sweep = (sweep % TAU) + TAU;
    if (ccw && sweep > 0) sweep = (sweep % TAU) - TAU;
    if (Math.abs(sweep) > TAU) sweep = Math.sign(sweep) * TAU;
    const radius = Math.max(rx, ry) * this.matScale();
    const step = 2 * Math.acos(1 - Math.min(1, 0.45 / Math.max(radius, 0.45)));
    const n = Math.max(4, Math.min(40, Math.ceil(Math.abs(sweep) / step)));
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const ex0 = Math.cos(a0) * rx, ey0 = Math.sin(a0) * ry;
    const sx = cx + ex0 * cr - ey0 * sr;
    const sy = cy + ex0 * sr + ey0 * cr;
    // Canvas 语义：若已有当前子路径，从当前点连线到弧起点；否则新开子路径
    if (this.cur) this.lineTo(sx, sy); else this.moveTo(sx, sy);
    for (let i = 1; i <= n; i++) {
      const a = a0 + sweep * i / n;
      const ex = Math.cos(a) * rx, ey = Math.sin(a) * ry;
      this.lineTo(cx + ex * cr - ey * sr, cy + ex * sr + ey * cr);
    }
  }
  arc(cx: number, cy: number, r: number, a0: number, a1: number, ccw = false): void {
    this.ellipse(cx, cy, r, r, 0, a0, a1, ccw);
  }
  /** 曲线采样段数：按屏幕长度约 3.5px 一段（兼顾平滑度与小游戏顶点开销） */
  private segments(len: number): number {
    return Math.max(2, Math.min(36, Math.ceil(len * this.matScale() / 3.5)));
  }

  /** 原型 roundRect：四角用 90° 圆弧（等价于原型 arcTo 实现），避开胶囊形零长度边导致的描边毛刺 */
  roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    this.beginPath();
    if (rr <= 1e-3) {
      this.moveTo(x, y);
      this.lineTo(x + w, y);
      this.lineTo(x + w, y + h);
      this.lineTo(x, y + h);
      this.closePath();
      return;
    }
    this.moveTo(x + rr, y);
    if (w > rr * 2 + 1e-3) this.lineTo(x + w - rr, y);
    this.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
    if (h > rr * 2 + 1e-3) this.lineTo(x + w, y + h - rr);
    this.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
    if (w > rr * 2 + 1e-3) this.lineTo(x + rr, y + h);
    this.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
    if (h > rr * 2 + 1e-3) this.lineTo(x, y + rr);
    this.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5);
    this.closePath();
  }

  /* ============================== 绘制 ============================== */
  private applyTransform(n: Node, tr: CachedTransform, x: number, y: number, sx: number, sy: number, ang: number): void {
    if (tr.x !== x || tr.y !== y) {
      n.setPosition(x, y, 0);
      tr.x = x; tr.y = y;
    }
    if (tr.ang !== ang) {
      n.angle = ang;
      tr.ang = ang;
    }
    if (tr.sx !== sx || tr.sy !== sy) {
      n.setScale(sx, sy, 1);
      tr.sx = sx; tr.sy = sy;
    }
  }

  /** 若已有动态矢量批，短小的静态装饰优先追加，避免额外 Graphics 节点和绘制调用。 */
  get hasOpenGraphics(): boolean { return this.activeGfx !== null; }

  /** 缓存一段纯矢量绘制；persistent=true 时按键独立固定槽位并折叠纯平移（如震屏），彻底免疫上游动态特效槽位错位 */
  drawStaticGraphics(key: string, draw: () => void, dx = 0, dy = 0, sx = 1, sy = 1, rotation = 0, persistent = false): void {
    const [a, b, c, d, x, y] = this.st.m;
    const transformed = dx !== 0 || dy !== 0 || sx !== 1 || sy !== 1 || rotation !== 0;
    const pureTranslate = a === 1 && !b && !c && d === 1 && this.st.alpha === 1;
    if (persistent && pureTranslate) {
      let slot = this.persistentGfx.get(key);
      let needDraw = false;
      if (!slot) {
        const n = new Node('gfxStatic');
        n.layer = Layers.Enum.UI_2D;
        const ut = n.addComponent(UITransform);
        ut.setContentSize(this.W, this.H);
        const g = n.addComponent(Graphics);
        slot = { g, ut, tr: emptyTransform(), lastFrame: 0 };
        this.persistentGfx.set(key, slot);
        needDraw = true;
      }
      slot.lastFrame = this.frameSeq;
      if (slot.ut.width !== this.W || slot.ut.height !== this.H) slot.ut.setContentSize(this.W, this.H);
      this.applyTransform(slot.g.node, slot.tr, x + dx, -(y + dy), sx, sy, -rotation * 180 / Math.PI);
      this.attach(slot.g.node);
      if (!needDraw) {
        this.activeGfx = null;
        return;
      }
      try {
        slot.g.clear();
        this.activeGfx = slot.g;
        this.save();
        this.resetState();
        try { draw(); } finally { this.restore(); }
      } catch (err) {
        slot.g.node.destroy();
        this.persistentGfx.delete(key);
        throw err;
      } finally {
        this.activeGfx = null;
      }
      return;
    }
    if (a !== 1 || b || c || d !== 1 || x || y || this.st.alpha !== 1) {
      this.save();
      try {
        if (transformed) {
          this.translate(this.W / 2 + dx, this.H / 2 + dy);
          this.rotate(rotation);
          this.scale(sx, sy);
          this.translate(-this.W / 2, -this.H / 2);
        }
        draw();
      } finally { this.restore(); }
      return;
    }
    const g = this.takeGraphics(transformed);
    if (transformed) {
      g.node.setPosition(dx, -dy, 0);
      g.node.setScale(sx, sy, 1);
      g.node.angle = -rotation * 180 / Math.PI;
      this.transformedGraphics.add(g);
    }
    try {
      if (this.staticGeometry.get(g) === key) return;
      this.staticGeometry.delete(g);
      g.clear();
      this.activeGfx = g;
      this.save();
      try { draw(); } finally { this.restore(); }
      this.staticGeometry.set(g, key);
    } finally {
      this.activeGfx = null;
    }
  }

  private takeGraphics(keepTransform = false): Graphics {
    const g = this.gfxPool.take();
    if (!keepTransform && this.transformedGraphics.delete(g)) {
      g.node.setPosition(0, 0, 0);
      g.node.setScale(1, 1, 1);
      g.node.angle = 0;
    }
    const ut = this.gfxTransforms.get(g) ?? (g.node.getComponent(UITransform) as UITransform);
    if (ut && (ut.width !== this.W || ut.height !== this.H)) ut.setContentSize(this.W, this.H);
    this.attach(g.node);
    return g;
  }

  /** 取当前可追加的 Graphics；被精灵/文字打断后新开一个，保证遮挡顺序 */
  private gfx(): Graphics {
    if (!this.activeGfx) {
      const g = this.takeGraphics();
      this.staticGeometry.delete(g);
      clearForRedraw(g);
      this.activeGfx = g;
    }
    return this.activeGfx;
  }

  /** 把子路径（原型屏幕坐标）写入 Graphics；闭合时去掉与起点重合的尾点，让 close() 干净封口 */
  private emit(g: Graphics, pts: number[], closed: boolean): void {
    let end = pts.length;
    if (closed && end >= 6 && Math.abs(pts[end - 2] - pts[0]) < 1e-3 && Math.abs(pts[end - 1] - pts[1]) < 1e-3) {
      end -= 2;
    }
    g.moveTo(pts[0] - this.W / 2, this.H / 2 - pts[1]);
    for (let i = 2; i < end; i += 2) g.lineTo(pts[i] - this.W / 2, this.H / 2 - pts[i + 1]);
    if (closed) g.close();
  }

  fill(): void {
    let hasSub = false;
    for (let i = 0; i < this.pathLen; i++) {
      if (this.path[i].pts.length >= 6) { hasSub = true; break; }
    }
    if (!hasSub) return;
    const g = this.gfx();
    for (let i = 0; i < this.pathLen; i++) {
      const p = this.path[i];
      if (p.pts.length >= 6) this.emit(g, p.pts, true);
    }
    g.fillColor = ccColor(this.st.fill, this.st.alpha);
    g.fill();
  }

  stroke(): void {
    let hasSub = false;
    for (let i = 0; i < this.pathLen; i++) {
      if (this.path[i].pts.length >= 4) { hasSub = true; break; }
    }
    if (!hasSub) return;
    const g = this.gfx();
    const scale = this.matScale();
    g.lineWidth = this.st.lineWidth * scale;
    g.lineCap = this.st.lineCap === 'round' ? Graphics.LineCap.ROUND
      : this.st.lineCap === 'square' ? Graphics.LineCap.SQUARE : Graphics.LineCap.BUTT;
    g.lineJoin = this.st.lineJoin === 'round' ? Graphics.LineJoin.ROUND
      : this.st.lineJoin === 'bevel' ? Graphics.LineJoin.BEVEL : Graphics.LineJoin.MITER;
    g.strokeColor = ccColor(this.st.stroke, this.st.alpha);
    const srcDash = this.st.dash;
    const dash = this.dashBuf;
    dash.length = srcDash.length;
    for (let i = 0; i < srcDash.length; i++) dash[i] = srcDash[i] * scale;
    for (let i = 0; i < this.pathLen; i++) {
      const p = this.path[i];
      if (p.pts.length < 4) continue;
      if (dash.length) {
        this.emitDashed(g, p.pts, p.closed, dash);
      } else {
        this.emit(g, p.pts, p.closed);
      }
    }
    g.stroke();
  }

  /** 虚线：沿折线按 dash 数组切段（零临时数组与闭包分配） */
  private emitDashed(g: Graphics, pts: number[], closed: boolean, dash: number[]): void {
    const seg = this.dashSegBuf;
    const count = pts.length;
    const edges = closed ? count : count - 2;
    let di = 0, left = dash[0], on = true;
    seg.length = 2;
    seg[0] = pts[0]; seg[1] = pts[1];
    for (let i = 0; i < edges; i += 2) {
      let x0 = pts[i], y0 = pts[i + 1];
      const ni = i + 2 < count ? i + 2 : 0;
      const x1 = pts[ni], y1 = pts[ni + 1];
      let len = Math.hypot(x1 - x0, y1 - y0);
      while (len > 0) {
        const step = Math.min(left, len);
        const k = step / len;
        x0 += (x1 - x0) * k; y0 += (y1 - y0) * k;
        seg.push(x0, y0);
        len -= step; left -= step;
        if (left <= 1e-6) {
          if (on && seg.length >= 4) this.emit(g, seg, false);
          on = !on; di = (di + 1) % dash.length; left = dash[di];
          seg.length = 2;
          seg[0] = x0; seg[1] = y0;
        }
      }
    }
    if (on && seg.length >= 4) this.emit(g, seg, false);
    seg.length = 0;
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.beginPath();
    this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h);
    this.closePath();
    this.fill();
  }

  /* ============================ 精灵 / 文字 ============================ */
  /**
   * 在当前变换原点绘制素材（等价于原型在 translate 后调用的绘制函数）
   * 素材锚点 = 原绘制原点，因此位置、旋转、缩放直接取当前矩阵
   */
  sprite(name: string, opts: SpriteOpts = {}): void {
    const meta = this.art.meta(name);
    const frame = this.art.frame(name);
    if (!meta || !frame) return;
    const k = (opts.scale ?? 1) / (meta.rasterScale ?? this.art.scale);
    this.spriteFrame(frame, meta.w * k, meta.h * k, meta.anchorX, meta.anchorY);
  }

  spriteSized(name: string, width: number, height: number): void {
    const frame = this.art.frame(name);
    if (frame) this.spriteFrame(frame, width, height);
  }

  /** 与手账原稿的 SVG image 一致，按长边等比居中。 */
  spriteFit(name: string, size: number): void {
    const meta = this.art.meta(name);
    if (!meta) return;
    const k = size / Math.max(meta.w, meta.h);
    this.spriteSized(name, meta.w * k, meta.h * k);
  }

  hasSprite(name: string): boolean { return !!this.art.frame(name); }
  isSpritePending(name: string): boolean { return this.art.isPending?.(name) ?? false; }

  slicedSprite(name: string, width: number, height: number): boolean {
    const meta = this.art.meta(name), frame = this.art.frame(name);
    if (!meta?.sliceX || !frame) return false;
    this.save();
    const rasterScale = meta.rasterScale ?? 2;
    this.scale(1 / rasterScale, height / meta.h);
    this.spriteFrame(frame, width * rasterScale, meta.h, .5, .5, true);
    this.restore();
    return true;
  }

  spriteFrame(frame: SpriteFrame, width: number, height: number, anchorX = 0.5, anchorY = 0.5, sliced = false): void {
    this.activeGfx = null;
    const slot = this.spritePool.take();
    const { s, ut, tr } = slot;
    if (s.spriteFrame !== frame) s.spriteFrame = frame;
    const type = sliced ? Sprite.Type.SLICED : Sprite.Type.SIMPLE;
    if (s.type !== type) s.type = type;
    const n = s.node;
    if (ut.width !== width || ut.height !== height) ut.setContentSize(width, height);
    if (ut.anchorX !== anchorX || ut.anchorY !== anchorY) ut.setAnchorPoint(anchorX, anchorY);
    this.placeNode(n, tr);
    const sc = ccColor('#FFFFFF', this.st.alpha);
    if (!s.color.equals(sc)) s.color = sc;
    this.attach(n);
  }

  /** screen 类素材：left/top 为原型坐标左上角 */
  spriteAt(name: string): void {
    const meta = this.art.meta(name);
    if (!meta) return;
    this.save();
    this.translate(meta.left, meta.top);
    this.spriteTopLeft(name);
    this.restore();
  }
  private spriteTopLeft(name: string): void {
    const meta = this.art.meta(name) as SpriteMeta;
    const frame = this.art.frame(name);
    if (!frame) return;
    const scale = meta.rasterScale ?? this.art.scale;
    this.spriteFrame(frame, meta.w / scale, meta.h / scale, 0, 1);
  }

  /** 用当前矩阵设置节点位置/旋转/缩放（带相等短路避免每帧无效标脏） */
  private placeNode(n: Node, tr: CachedTransform): void {
    const [a, b, c, d, e, f] = this.st.m;
    if (b === 0 && c === 0 && a > 0) {
      this.applyTransform(n, tr, e - this.W / 2, this.H / 2 - f, a, d, 0);
      return;
    }
    const sx = Math.hypot(a, b);
    const det = a * d - b * c;
    const sy = det < 0 ? -Math.hypot(c, d) : Math.hypot(c, d);
    const rot = Math.atan2(b, a);
    this.applyTransform(n, tr, e - this.W / 2, this.H / 2 - f, sx, sy, -rot * 180 / Math.PI);
  }

  /** 零闭包稳定取 Label 槽位：按「文本 + 字号 + 粗细 + 颜色 + 描边 + 对齐」完整签名命中，杜绝同字异样式撞车重绘 */
  private takeLabel(text: string, fontSize: number, bold: boolean, color: string, outline: string, align: string): LabelSlot {
    const pool = this.labelPool;
    const items = pool.items;
    const used = pool.used;
    const len = items.length;
    let idleIdx = -1;
    for (let i = used; i < len; i++) {
      const it = items[i];
      if (it.l.string === text && it.fontSize === fontSize && it.bold === bold
        && it.color === color && it.outline === outline && it.align === align) {
        if (i !== used) { items[i] = items[used]; items[used] = it; }
        return items[pool.used++];
      }
      if (idleIdx < 0 && !it.l.node.active) idleIdx = i;
    }
    if (idleIdx >= 0) {
      const it = items[idleIdx];
      if (idleIdx !== used) { items[idleIdx] = items[used]; items[used] = it; }
      return items[pool.used++];
    }
    if (len < 40 && used < len) {
      const it = pool.create();
      items.push(items[used]);
      items[used] = it;
      return items[pool.used++];
    }
    return pool.take();
  }

  /** 文字（对应原型 label()），基线居中；按文本+样式稳定复用节点并用 UIOpacity 承载淡出透明度，消除小游戏每帧 Canvas 重绘 */
  text(str: string, x: number, y: number, o: TextOpts = {}): void {
    const text = str == null ? '' : String(str);
    if (!text) return;
    this.activeGfx = null;
    const fontSize = Math.max(9, Math.round(o.size ?? 14));
    const bold = (o.weight ?? 700) >= 600;
    const color = o.color ?? '#000000';
    const outline = o.outline ?? '';
    const align = o.align ?? 'center';
    const slot = this.takeLabel(text, fontSize, bold, color, outline, align);
    this.styleLabel(slot.l, slot.ut, text, o, this.st.alpha, slot.op);
    slot.fontSize = fontSize; slot.bold = bold; slot.color = color; slot.outline = outline; slot.align = align;
    this.save();
    this.translate(x, y);
    this.placeNode(slot.l.node, slot.tr);
    this.restore();
    this.attach(slot.l.node);
  }

  private styleLabel(l: Label, ut: UITransform, text: string, o: TextOpts, alpha: number, op?: UIOpacity): void {
    const { size = 14, weight = 700, color = '#000000', align = 'center', outline = null } = o;
    const fontSize = Math.max(9, Math.round(size));
    const lineHeight = Math.ceil(fontSize * 1.32);
    if (l.string !== text) l.string = text;
    if (l.fontSize !== fontSize) l.fontSize = fontSize;
    if (l.lineHeight !== lineHeight) l.lineHeight = lineHeight;
    // 与浏览器一致：系统中文字体只有常规/粗体两档，font-weight ≥ 600 时选用粗体
    const bold = weight >= 600;
    if (l.isBold !== bold) l.isBold = bold;
    const hAlign = align === 'left'
      ? Label.HorizontalAlign.LEFT
      : align === 'right'
        ? Label.HorizontalAlign.RIGHT
        : Label.HorizontalAlign.CENTER;
    if (l.horizontalAlign !== hAlign) l.horizontalAlign = hAlign;
    if (l.verticalAlign !== Label.VerticalAlign.CENTER) l.verticalAlign = Label.VerticalAlign.CENTER;
    const colorAlpha = op ? 1 : alpha;
    const tc = ccColor(color, colorAlpha);
    if (!l.color.equals(tc)) l.color = tc;
    if (outline) {
      if (!l.enableOutline) l.enableOutline = true;
      // 原型描边宽度为 max(3, size·0.28)，以字形边缘为中心，外露一半
      const ow = Math.max(3, fontSize * 0.28) / 2;
      if (l.outlineWidth !== ow) l.outlineWidth = ow;
      const oc = ccColor(outline, colorAlpha);
      if (!l.outlineColor.equals(oc)) l.outlineColor = oc;
    } else if (l.enableOutline) {
      l.enableOutline = false;
    }
    if (op) {
      const nextOpacity = Math.max(0, Math.min(255, Math.round(alpha * 255)));
      if (op.opacity !== nextOpacity) op.opacity = nextOpacity;
    }
    const ax = align === 'left' ? 0 : align === 'right' ? 1 : 0.5;
    if (ut.anchorX !== ax || ut.anchorY !== 0.5) ut.setAnchorPoint(ax, 0.5);
  }

  /** 同一组静态文字复用 TTF 画布字形，支持多 cacheKey 共存；在微信禁用全局动态图集时仍按单纹理合批。 */
  drawTextBatch(runs: readonly TextRun[], cacheKey = 'default'): void {
    if (!runs.length) return;
    const scale = view.getScaleX();
    this.textBatchUsed.add(cacheKey);
    let atlas = this.textAtlases.get(cacheKey);
    if (!atlas || atlas.runs !== runs || atlas.scale !== scale) {
      this.releaseTextBatch(cacheKey);
      atlas = this.createTextAtlas(runs, scale);
      if (atlas) this.textAtlases.set(cacheKey, atlas);
    }
    if (!atlas) {
      for (let i = 0; i < runs.length; i++) {
        const { text, x, y, options } = runs[i];
        this.text(text, x, y, options);
      }
      return;
    }
    this.activeGfx = null;
    const sc = ccColor('#FFFFFF', this.st.alpha);
    for (let i = 0; i < runs.length; i++) {
      const { x, y, options } = runs[i];
      const { frame, w, h } = atlas.entries[i];
      const slot = this.spritePool.take();
      const { s, ut, tr } = slot;
      if (s.spriteFrame !== frame) s.spriteFrame = frame;
      // 复用池化 Sprite 时务必重置为 SIMPLE，避免被此前 slicedSprite 的 SLICED 状态拉伸畸变
      if (s.type !== Sprite.Type.SIMPLE) s.type = Sprite.Type.SIMPLE;
      if (ut.width !== w || ut.height !== h) ut.setContentSize(w, h);
      const ax = options.align === 'left' ? 0 : options.align === 'right' ? 1 : 0.5;
      if (ut.anchorX !== ax || ut.anchorY !== 0.5) ut.setAnchorPoint(ax, 0.5);
      if (!s.color.equals(sc)) s.color = sc;
      this.save();
      this.translate(x, y);
      this.placeNode(s.node, tr);
      this.restore();
      this.attach(s.node);
    }
  }

  private createTextAtlas(runs: readonly TextRun[], scale: number): TextAtlasEntry | undefined {
    if (typeof document === 'undefined' || !runs.length) return;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    const sources = runs.map(({ text, options }) => {
      const node = new Node('textBatchSource');
      const ut = node.addComponent(UITransform);
      const label = node.addComponent(Label);
      label.fontFamily = this.fontFamily;
      label.overflow = Label.Overflow.NONE;
      this.styleLabel(label, ut, text, options, 1);
      label.updateRenderData(true);
      return { node, label, canvas: label.assemblerData?.canvas, w: ut.width, h: ut.height };
    });
    try {
      if (sources.some(source => !source.canvas?.width || !source.canvas.height)) return;
      canvas.width = Math.max(...sources.map(source => source.canvas!.width)) + 2;
      canvas.height = sources.reduce((height, source) => height + source.canvas!.height + 2, 0);
      let y = 1;
      const rects = sources.map(({ canvas: source }) => {
        context.drawImage(source!, 1, y);
        const rect = new Rect(1, y, source!.width, source!.height);
        y += source!.height + 2;
        return rect;
      });
      const texture = new Texture2D();
      texture.reset({ width: canvas.width, height: canvas.height });
      texture.uploadData(canvas);
      const entries = sources.map(({ w, h }, i) => {
        const frame = new SpriteFrame();
        const rect = rects[i];
        frame.reset({ texture, rect, originalSize: new Size(rect.width, rect.height) });
        frame.packable = false;
        return { frame, w, h };
      });
      return { runs, scale, texture, entries };
    } finally {
      // 未挂场景树的离屏 Label 销毁时引擎不会触发 onDestroy，须显式释放 renderData 与 canvas 池引用
      for (const { node, label } of sources) {
        (label as unknown as { destroyRenderData?: () => void }).destroyRenderData?.();
        (label as unknown as { assemblerData?: { reset?: () => void } }).assemblerData?.reset?.();
        node.destroy();
      }
    }
  }

  releaseTextBatch(cacheKey?: string): void {
    if (cacheKey !== undefined) {
      const atlas = this.textAtlases.get(cacheKey);
      if (!atlas) return;
      for (const { frame } of atlas.entries) frame.destroy();
      atlas.texture.destroy();
      this.textAtlases.delete(cacheKey);
      this.textBatchUsed.delete(cacheKey);
      return;
    }
    for (const atlas of this.textAtlases.values()) {
      for (const { frame } of atlas.entries) frame.destroy();
      atlas.texture.destroy();
    }
    this.textAtlases.clear();
    this.textBatchUsed.clear();
  }

  /* ============================== 裁剪 ============================== */
  /** 矩形遮罩：之后的绘制都放进遮罩节点，直到 popClip（同步当前平移矩阵，震屏时不错位） */
  pushClip(x: number, y: number, w: number, h: number): void {
    this.activeGfx = null;
    const { n, ut, tr } = this.clipPool.take();
    if (ut.width !== w || ut.height !== h) ut.setContentSize(w, h);
    // 遮罩按 UITransform 锚点绘制矩形（见引擎 mask.ts _updateGraphics）：
    // 节点留在原点，用锚点把矩形放到 (x + tx, y + ty, w, h)，这样遮罩内子节点坐标与外部完全一致
    const cx = x + this.st.m[4], cy = y + this.st.m[5];
    const ax = (this.W / 2 - cx) / w, ay = (cy + h - this.H / 2) / h;
    if (ut.anchorX !== ax || ut.anchorY !== ay) ut.setAnchorPoint(ax, ay);
    this.applyTransform(n, tr, 0, 0, 1, 1, 0);
    this.attach(n);
    this.parents.push(n);
  }
  popClip(): void {
    this.activeGfx = null;
    if (this.parents.length > 1) this.parents.pop();
  }
}
