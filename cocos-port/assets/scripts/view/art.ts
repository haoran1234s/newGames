/**
 * 素材库：读取 game-art 包内的 art/manifest.json，并按完整路径加载全部 SpriteFrame
 * （不同目录下有同名文件，如 dolls/cat-normal 与 dolls-tray/cat-normal，因此不能按文件名索引）
 */
import { assetManager, ImageAsset, JsonAsset, resources, SpriteFrame } from 'cc';
import type { Asset, AssetManager } from 'cc';
import type { ArtSource, SpriteMeta } from './ctx2d';

interface Manifest { scale: number; refR: number; sprites: Record<string, SpriteMeta> }

const HOME_PAPER = 'ui/home-paper';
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
      const group = file.split('/', 3)[1];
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
    }), new Promise<void>(resolve => loadHomePaper(frame => this.frames.set(HOME_PAPER, frame), resolve))]);
  }

  private shellGroup(name: string): string | undefined {
    return this.groupByName.get(name);
  }

  frame(name: string): SpriteFrame | null {
    const group = this.shellGroup(name);
    if (group) this.drawnShellPages.add(group);
    return this.frames.get(name) ?? null;
  }

  endFrame(): void {
    const previous = this.visibleShellPages;
    this.visibleShellPages = this.drawnShellPages;
    this.drawnShellPages = previous;
    this.drawnShellPages.clear();
    for (const group of this.attemptedShellPages) {
      if (this.visibleShellPages.has(group)) continue;
      this.attemptedShellPages.delete(group);
      this.releaseShellPage(group);
    }
    for (const group of this.visibleShellPages) {
      if (this.attemptedShellPages.has(group) || this.pendingShellPages.has(group)) continue;
      this.attemptedShellPages.add(group);
      this.pendingShellPages.add(group);
      void this.loadShellPage(group);
    }
  }

  releaseShells(): void {
    this.visibleShellPages.clear();
    this.drawnShellPages.clear();
    this.attemptedShellPages.clear();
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
        const path = this.metas[name].file.replace(/\.png$/, '');
        const frame = await loadAsset(this.bundle!, `art/${path}/spriteFrame`, SpriteFrame);
        frame.addRef();
        return frame;
      } catch { return null; }
    }));
    this.pendingShellPages.delete(group);
    if (!this.visibleShellPages.has(group) || page.some(frame => !frame)) {
      for (const frame of page) frame?.decRef();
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
  'ui/shell-load': { file: 'shell-load', w: 626, h: 138, anchorX: .5, anchorY: .5, left: 0, top: 0 },
  'ui/shell-retry': { file: 'shell-retry', w: 578, h: 164, anchorX: .5, anchorY: .5, left: 0, top: 0 },
  'ui/load-fill': { file: 'load-fill', w: 474, h: 56, anchorX: .5, anchorY: .5, left: 0, top: 0 },
  'ui/home-logo': { file: 'home-logo', w: 653, h: 256, anchorX: 0.5, anchorY: 0.5, left: 0, top: 0 },
  'ui/home-rail': { file: 'home-rail', w: 672, h: 77, anchorX: 0.5, anchorY: 0.5, left: 0, top: 0 },
  'ui/home-cloud': { file: 'home-cloud', w: 294, h: 198, anchorX: 0.5, anchorY: 0.5, left: 0, top: 0 },
  'ui/home-arm-left': { file: 'home-arm-left', w: 145, h: 220, anchorX: 0.7769, anchorY: 0.9341, left: 0, top: 0 },
  'ui/home-arm-right': { file: 'home-arm-right', w: 145, h: 219, anchorX: 0.2163, anchorY: 0.9335, left: 0, top: 0 },
  'ui/home-pond': { file: 'home-pond', w: 778, h: 436, anchorX: 0.5, anchorY: 0.5, left: 0, top: 0 },
  'ui/home-pond-front': { file: 'home-pond-front', w: 778, h: 241, anchorX: 0.5, anchorY: 0.9046, left: 0, top: 0 },
  'ui/home-drop-paw': { file: 'home-drop-paw', w: 125, h: 147, anchorX: 0.5, anchorY: 0.5, left: 0, top: 0 },
  'ui/home-rabbit-wade': { file: 'home-rabbit-wade', w: 250, h: 228, anchorX: 0.5, anchorY: 0.4781, left: 0, top: 0 },
  'ui/home-bear-wade': { file: 'home-bear-wade', w: 239, h: 178, anchorX: 0.5, anchorY: 0.4663, left: 0, top: 0 },
  'ui/home-cat-wade': { file: 'home-cat-wade', w: 424, h: 333, anchorX: 0.5, anchorY: 0.4715, left: 0, top: 0 },
  'ui/home-cat-lift': { file: 'home-cat-lift', w: 366, h: 352, anchorX: 0.5, anchorY: 0.4654, left: 0, top: 0 },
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
      if (name === HOME_PAPER) continue;
      resources.release(`home-loading/${STARTUP_SPRITES[name].file}/spriteFrame`, SpriteFrame);
    }
    this.frames.clear();
  }

  frame(name: string): SpriteFrame | null { return this.frames.get(name) ?? null; }
  meta(name: string): SpriteMeta | undefined { return name === HOME_PAPER ? homePaper : STARTUP_SPRITES[name]; }
}
