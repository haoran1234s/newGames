/**
 * 素材库：读取 game-art 包内的 art/manifest.json，并按完整路径加载全部 SpriteFrame
 * （不同目录下有同名文件，如 dolls/cat-normal 与 dolls-tray/cat-normal，因此不能按文件名索引）
 */
import { assetManager, JsonAsset, resources, SpriteFrame } from 'cc';
import type { Asset, AssetManager } from 'cc';
import type { ArtSource, SpriteMeta } from './ctx2d';

interface Manifest { scale: number; refR: number; sprites: Record<string, SpriteMeta> }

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

  /** 加载 manifest 与全部素材；onProgress 回调 0..1 */
  async load(onProgress?: (p: number) => void): Promise<void> {
    const bundle = await loadWithRetry(loadBundle);
    const json = (await loadWithRetry(() => loadAsset(bundle, 'art/manifest', JsonAsset))).json as unknown as Manifest;
    this.scale = json.scale;
    this.refR = json.refR;
    this.metas = json.sprites;
    const names = Object.keys(this.metas);
    let done = 0;
    await Promise.all(names.map(async name => {
      // file 形如 atlas/dolls/cat-normal.png → 资源路径 art/atlas/dolls/cat-normal/spriteFrame
      const file = this.metas[name].file.replace(/\.png$/, '');
      const frame = await loadWithRetry(() => loadAsset(bundle, `art/${file}/spriteFrame`, SpriteFrame));
      this.frames.set(name, frame);
      onProgress?.(++done / names.length);
    }));
  }

  frame(name: string): SpriteFrame | null { return this.frames.get(name) ?? null; }
  meta(name: string): SpriteMeta | undefined { return this.metas[name]; }
}

const STARTUP_SPRITES: Record<string, SpriteMeta> = {
  'claw/arm-left': { file: 'arm-left', w: 76, h: 133, anchorX: 0.37, anchorY: 0.808, left: 0, top: 0 },
  'claw/arm-right': { file: 'arm-right', w: 76, h: 133, anchorX: 0.63, anchorY: 0.808, left: 0, top: 0 },
  'ui/menu-cat-happy': { file: 'menu-cat-happy', w: 362, h: 348, anchorX: 0.4992, anchorY: 0.4652, left: 0, top: 0 },
  'ui/menu-rabbit-normal': { file: 'menu-rabbit-normal', w: 212, h: 234, anchorX: 0.4915, anchorY: 0.3872, left: 0, top: 0 },
  'ui/menu-bear-normal': { file: 'menu-bear-normal', w: 203, h: 186, anchorX: 0.4912, anchorY: 0.4892, left: 0, top: 0 },
};

export class StartupArt implements ArtSource {
  readonly scale = 3;
  private readonly frames = new Map<string, SpriteFrame>();
  private active = true;

  load(): void {
    for (const name in STARTUP_SPRITES) {
      const path = `home-loading/${STARTUP_SPRITES[name].file}/spriteFrame`;
      resources.load(path, SpriteFrame, (err, frame) => {
        if (err) return;
        if (!this.active) {
          resources.release(path, SpriteFrame);
          return;
        }
        this.frames.set(name, frame);
      });
    }
  }

  release(): void {
    this.active = false;
    for (const name of this.frames.keys()) {
      resources.release(`home-loading/${STARTUP_SPRITES[name].file}/spriteFrame`, SpriteFrame);
    }
    this.frames.clear();
  }

  frame(name: string): SpriteFrame | null { return this.frames.get(name) ?? null; }
  meta(name: string): SpriteMeta | undefined { return STARTUP_SPRITES[name]; }
}
