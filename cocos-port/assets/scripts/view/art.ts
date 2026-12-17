/**
 * 素材库：读取 game-art 包内的 art/manifest.json，并按完整路径加载全部 SpriteFrame
 * （不同目录下有同名文件，如 dolls/cat-normal 与 dolls-tray/cat-normal，因此不能按文件名索引）
 */
import { assetManager, ImageAsset, JsonAsset, resources, SpriteFrame } from 'cc';
import type { Asset, AssetManager } from 'cc';
import type { ArtSource, SpriteMeta } from './ctx2d';

interface Manifest { scale: number; refR: number; sprites: Record<string, SpriteMeta> }

const HOME_PAPER = 'ui/home-paper';
const HOME_EDGES = ['home-sky', 'home-clouds'];
// 启动页和首页复用主包内的两片背景，交接时不释放仍在使用的纹理。
function loadHomeEdges(done: (name: string, frame: SpriteFrame) => void): Promise<void[]> {
  return Promise.all(HOME_EDGES.map(name => new Promise<void>(resolve => {
    resources.load('home-loading/' + name + '/spriteFrame', SpriteFrame, (err, frame) => {
      if (!err && frame) done('bg/' + name, frame);
      resolve();
    });
  })));
}
const homePaper: SpriteMeta = {
  file: 'home-paper', w: 1125, h: 2001, anchorX: .5, anchorY: .5, left: 0, top: 0,
};
const loadHomePaper = (done: (frame: SpriteFrame) => void, settled?: () => void): void => {
  resources.load('home-paper/spriteFrame', SpriteFrame, (err, frame) => {
    if (!err && frame) done(frame);
    settled?.();
  });
};

function loadBundle(): Promise<AssetManager.Bundle> {
  return new Promise((res, rej) => assetManager.loadBundle('game-art', (err, bundle) => (err ? rej(err) : res(bundle))));
}

function loadAsset<T extends Asset>(bundle: AssetManager.Bundle, path: string, type: new () => T): Promise<T> {
  return new Promise((res, rej) => bundle.load(path, type, (e: Error | null, a: T) => (e ? rej(e) : res(a))));
}

/** 带重试的资源加载：Cocos 底层已含下载重试，外层额外补 1 次退避重试（600ms）避免等待过长 */
async function loadWithRetry<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch {
    await new Promise(resolve => setTimeout(resolve, 600));
    return load();
  }
}

export class Art implements ArtSource {
  scale = 3;
  refR = 20;
  private metas: Record<string, SpriteMeta> = {};
  private frames = new Map<string, SpriteFrame>();
  private bundle?: AssetManager.Bundle;
  private groupByName = new Map<string, string>();
  private shellGroups = new Map<string, string[]>();
  private shellPages = new Map<string, SpriteFrame[]>();
  private pendingShellPages = new Set<string>();
  private attemptedShellPages = new Set<string>();
  private visibleShellPages = new Set<string>();
  private drawnShellPages = new Set<string>();
  private shellRetryAfter = new Map<string, number>();
  onShellReady?: () => void;

  /** 加载 manifest 与全部素材；onProgress 回调 0..1 */
  async load(onProgress?: (p: number) => void): Promise<void> {
    const bundle = await loadWithRetry(loadBundle);
    this.bundle = bundle;
    const json = (await loadWithRetry(() => loadAsset(bundle, 'art/manifest', JsonAsset))).json as unknown as Manifest;
    this.scale = json.scale;
    this.refR = json.refR;
    this.metas = json.sprites;
    const names = Object.keys(this.metas).filter(name => {
      const file = this.metas[name].file;
      if (!file.startsWith('shells/')) return true;
      // 地图每幅场景单独驻留，不能跟随通用按钮一次解码全部章节。
      const group = file.startsWith('shells/map-scenes/') ? file
        : name.startsWith('awakening/face-') ? name
        : name.startsWith('awakening/cat-') || name.startsWith('awakening/wing') ? 'awakening-cat'
        : name.startsWith('evo/') ? name.slice(0, name.lastIndexOf('-'))
        : name.startsWith('park/room-') ? name : file.split('/', 3)[1];
      this.groupByName.set(name, group);
      const entries = this.shellGroups.get(group);
      if (entries) entries.push(name);
      else this.shellGroups.set(group, [name]);
      return false;
    });
    let done = 0;
    await Promise.all([...names.map(async name => {
      // file 形如 atlas/dolls/cat-normal.png → 资源路径 art/atlas/dolls/cat-normal/spriteFrame
      const file = this.metas[name].file.replace(/\.png$/, '');
      const frame = await loadWithRetry(() => loadAsset(bundle, `art/${file}/spriteFrame`, SpriteFrame));
      this.frames.set(name, frame);
      onProgress?.(++done / names.length);
    }), new Promise<void>(resolve => loadHomePaper(frame => this.frames.set(HOME_PAPER, frame), resolve)),
    loadHomeEdges((name, frame) => this.frames.set(name, frame))]);
  }

  private shellGroup(name: string): string | undefined {
    return this.groupByName.get(name);
  }

  frame(name: string): SpriteFrame | null {
    const group = this.shellGroup(name);
    if (group) this.drawnShellPages.add(group);
    return this.frames.get(name) ?? null;
  }

  isPending(name: string): boolean {
    const group = this.shellGroup(name);
    if (!group || this.frames.has(name)) return false;
    return this.pendingShellPages.has(group) || this.drawnShellPages.has(group) || this.visibleShellPages.has(group);
  }

  endFrame(): void {
    const previous = this.visibleShellPages;
    this.visibleShellPages = this.drawnShellPages;
    this.drawnShellPages = previous;
    this.drawnShellPages.clear();
    const now = Date.now();
    for (const group of this.attemptedShellPages) {
      if (this.visibleShellPages.has(group)) continue;
      this.attemptedShellPages.delete(group);
      this.shellRetryAfter.delete(group);
      this.releaseShellPage(group);
    }
    for (const group of this.visibleShellPages) {
      if (this.attemptedShellPages.has(group) || this.pendingShellPages.has(group)) continue;
      const retryAfter = this.shellRetryAfter.get(group);
      if (retryAfter !== undefined && now < retryAfter) continue;
      this.shellRetryAfter.delete(group);
      this.attemptedShellPages.add(group);
      this.pendingShellPages.add(group);
      void this.loadShellPage(group);
    }
  }

  releaseShells(): void {
    this.visibleShellPages.clear();
    this.drawnShellPages.clear();
    this.attemptedShellPages.clear();
    this.shellRetryAfter.clear();
    for (const group of this.shellPages.keys()) this.releaseShellPage(group);
    this.onShellReady = undefined;
  }

  private releaseShellPage(group: string): void {
    const page = this.shellPages.get(group);
    if (!page) return;
    for (const name of this.shellGroups.get(group)!) this.frames.delete(name);
    for (const frame of page) frame.decRef();
    this.shellPages.delete(group);
  }

  private async loadShellPage(group: string): Promise<void> {
    const names = this.shellGroups.get(group)!;
    const page = await Promise.all(names.map(async name => {
      try {
        const path = this.metas[name].file.replace(/\.(png|jpg)$/, '');
        const frame = await loadAsset(this.bundle!, `art/${path}/spriteFrame`, SpriteFrame);
        frame.addRef();
        return frame;
      } catch { return null; }
    }));
    this.pendingShellPages.delete(group);
    const failed = page.some(frame => !frame);
    if (!this.visibleShellPages.has(group) || failed) {
      for (const frame of page) frame?.decRef();
      // 弱网加载失败时移除已尝试标记并延迟重试，避免停留在当前页永久缺失装饰壳
      if (failed) {
        this.attemptedShellPages.delete(group);
        this.shellRetryAfter.set(group, Date.now() + 2000);
      }
      return;
    }
    this.attemptedShellPages.add(group);
    const loaded = page as SpriteFrame[];
    this.shellPages.set(group, loaded);
    names.forEach((name, i) => this.frames.set(name, loaded[i]));
    this.onShellReady?.();
  }

  meta(name: string): SpriteMeta | undefined { return name === HOME_PAPER ? homePaper : this.metas[name]; }

  loadShareImage(name: 'ui/home-logo' | 'dolls/cat-happy'): Promise<ImageAsset> | undefined {
    if (name === 'ui/home-logo') {
      return new Promise((resolve, reject) => resources.load('home-loading/home-logo', ImageAsset,
        (error, image) => error ? reject(error) : resolve(image)));
    }
    if (this.bundle) return loadAsset(this.bundle, 'art/screen/share-cat', ImageAsset);
  }
}

const STARTUP_SPRITES: Record<string, SpriteMeta> = {
  'bg/home-island': { file: 'home-island', w: 1125, h: 2001, anchorX: 0, anchorY: 1, left: 0, top: 0 },
  'ui/home-claw-loading': { file: 'home-claw-loading', w: 228, h: 360, anchorX: 0.5, anchorY: 0.5, left: -38, top: -60 },
  'ui/home-balloon': { file: 'home-balloon', w: 186, h: 240, anchorX: 0.5, anchorY: 0.5, left: -31, top: -40 },
  'ui/home-kitten': { file: 'home-kitten', w: 135, h: 126, anchorX: 0.5, anchorY: 0.5, left: -22.5, top: -21 },
  'ui/home-bunny': { file: 'home-bunny', w: 174, h: 186, anchorX: 0.5, anchorY: 0.5, left: -29, top: -31 },
  'ui/home-berry': { file: 'home-berry', w: 174, h: 186, anchorX: 0.5, anchorY: 0.5, left: -29, top: -31 },
  'ui/home-tiger': { file: 'home-tiger', w: 174, h: 186, anchorX: 0.5, anchorY: 0.5, left: -29, top: -31 },
  'ui/home-donut': { file: 'home-donut', w: 174, h: 186, anchorX: 0.5, anchorY: 0.5, left: -29, top: -31 },
  'ui/home-logo': { file: 'home-logo', w: 975, h: 327, anchorX: 0.5, anchorY: 0.5, left: -162.5, top: -54.5 },
  'ui/home-ribbon': { file: 'home-ribbon', w: 726, h: 120, anchorX: 0.5, anchorY: 0.5, left: -121, top: -20 },
  'ui/home-load-dock': { file: 'home-load-dock', w: 1083, h: 354, anchorX: 0.5, anchorY: 0.5, left: -180.5, top: -59 },
  'ui/home-load-fill': { file: 'home-load-fill', w: 684, h: 57, anchorX: 0.5, anchorY: 0.5, left: -114, top: -9.5 },
  'ui/home-drop-paw': { file: 'home-drop-paw', w: 125, h: 147, anchorX: 0.5, anchorY: 0.5, left: 0, top: 0 },
  'ui/home-cta-btn': { file: 'home-cta-btn', w: 945, h: 318, anchorX: 0.5, anchorY: 0.5, left: -157.5, top: -53 },
  'ui/home-prog-pill': { file: 'home-prog-pill', w: 591, h: 135, anchorX: 0.5, anchorY: 0.5, left: -98.5, top: -22.5 },
  'ui/home-star-3d': { file: 'home-star-3d', w: 39, h: 36, anchorX: 0.5, anchorY: 0.5, left: -6.5, top: -6 },
  'ui/home-mute-on': { file: 'home-mute-on', w: 135, h: 153, anchorX: 0.5, anchorY: 0.5, left: -22.5, top: -25.5 },
  'ui/home-mute-off': { file: 'home-mute-off', w: 135, h: 153, anchorX: 0.5, anchorY: 0.5, left: -22.5, top: -25.5 },
};

export class StartupArt implements ArtSource {
  readonly scale = 3;
  private readonly frames = new Map<string, SpriteFrame>();
  private active = true;

  load(onUpdate?: () => void): void {
    loadHomePaper(frame => {
      if (!this.active) return;
      this.frames.set(HOME_PAPER, frame);
      onUpdate?.();
    });
    void loadHomeEdges((name, frame) => {
      if (!this.active) return;
      this.frames.set(name, frame);
      onUpdate?.();
    });
    for (const name in STARTUP_SPRITES) {
      const path = `home-loading/${STARTUP_SPRITES[name].file}/spriteFrame`;
      resources.load(path, SpriteFrame, (err, frame) => {
        if (err) return;
        if (!this.active) {
          resources.release(path, SpriteFrame);
          return;
        }
        this.frames.set(name, frame);
        onUpdate?.();
      });
    }
  }

  release(): void {
    this.active = false;
    for (const name of this.frames.keys()) {
      if (name === HOME_PAPER || !STARTUP_SPRITES[name]) continue;
      resources.release(`home-loading/${STARTUP_SPRITES[name].file}/spriteFrame`, SpriteFrame);
    }
    this.frames.clear();
  }

  frame(name: string): SpriteFrame | null { return this.frames.get(name) ?? null; }
  meta(name: string): SpriteMeta | undefined { return name === HOME_PAPER ? homePaper : STARTUP_SPRITES[name]; }
}
