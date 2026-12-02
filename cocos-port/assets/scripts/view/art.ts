/**
 * 素材库：读取 game-art 包内的 art/manifest.json，并按完整路径加载全部 SpriteFrame
 * （不同目录下有同名文件，如 dolls/cat-normal 与 dolls-tray/cat-normal，因此不能按文件名索引）
 */
import { assetManager, JsonAsset, SpriteFrame } from 'cc';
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
