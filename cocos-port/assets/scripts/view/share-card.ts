import { FONT_FAMILY, PAL } from './theme';

export interface ShareCard {
  title: string;
  tag: string;
  value: string;
  caption: string;
  detail: string;
  accent: 'coral' | 'mint' | 'lavender' | 'butter';
}

interface ShareMessage { title: string; imageUrl?: string }
interface ShareCanvas {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
  toTempFilePathSync?: (options: { fileType: 'png' }) => string;
  toTempFilePath?: (options: {
    fileType: 'png';
    success: (res: { tempFilePath: string }) => void;
    fail: () => void;
  }) => void;
}
interface NativeShare {
  shareAppMessage?: (message: ShareMessage) => void;
}
interface WeChatShare extends NativeShare {
  createOffscreenCanvas?: (options: { type: '2d'; width: number; height: number }) => ShareCanvas;
  createCanvas?: () => ShareCanvas;
  showShareMenu?: (options: { menus: ['shareAppMessage'] }) => void;
  onShareAppMessage?: (callback: () => ShareMessage) => void;
  offShareAppMessage?: (callback: () => ShareMessage) => void;
}
interface ShareEnvironment {
  wx?: WeChatShare;
  tt?: NativeShare;
  document?: Document;
}

const W = 500, H = 400;
const accents = { coral: PAL.blush, mint: PAL.mint, lavender: PAL.lavender, butter: PAL.butter };
export type ShareArtwork = (name: 'ui/home-logo' | 'dolls/cat-happy') => {
  image: CanvasImageSource; x: number; y: number; width: number; height: number;
} | null;

function drawCard(canvas: ShareCanvas, card: ShareCard, artwork?: ShareArtwork): boolean {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const box = (x: number, y: number, w: number, h: number, r: number, color: string | CanvasGradient) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  const label = (s: string, x: number, y: number, size: number, color: string = PAL.ink, maxW = 414) => {
    ctx.font = `bold ${size}px ${FONT_FAMILY}`;
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(s, x, y, maxW);
  };
  const gradient = (y: number, h: number, top: string, bottom: string) => {
    const fill = ctx.createLinearGradient(0, y, 0, y + h);
    fill.addColorStop(0, top);
    fill.addColorStop(1, bottom);
    return fill;
  };
  const sprite = (name: Parameters<ShareArtwork>[0], x: number, y: number, width: number, height: number) => {
    try {
      const source = artwork?.(name);
      if (!source) return false;
      ctx.drawImage(source.image, source.x, source.y, source.width, source.height, x, y, width, height);
      return true;
    } catch { return false; }
  };

  const accent = accents[card.accent];
  ctx.textAlign = 'left';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = gradient(0, H, PAL.paper, '#F3DFC1');
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.globalAlpha = .42;
  ctx.strokeStyle = '#F5D7CD';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let x = -H; x < W; x += 13) {
    ctx.moveTo(x, H); ctx.lineTo(x + H, 0);
  }
  ctx.stroke();
  ctx.restore();
  if (!sprite('ui/home-logo', 123, 15, 254, 100)) {
    ctx.textAlign = 'center';
    label('团子抓抓乐', W / 2, 62, 35);
  }
  ctx.save();
  ctx.shadowColor = '#6B4A3A55';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  box(21, 121, 458, 259, 29, PAL.line);
  ctx.restore();
  box(23, 123, 454, 252, 27, accent);
  box(26, 126, 448, 246, 25, gradient(126, 246, '#FFF7E5', accent));
  ctx.strokeStyle = '#FFF9EB';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  box(34, 134, 432, 228, 23, '#BC916E');
  box(36, 136, 428, 224, 21, gradient(136, 224, PAL.paper, '#F9E8CE'));
  ctx.strokeStyle = '#FFFDF7';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = `bold 15px ${FONT_FAMILY}`;
  const chipW = Math.min(198, Math.max(86, ctx.measureText(card.tag).width + 28));
  box(53, 149, chipW + 2, 26, 13, '#B88B69');
  box(54, 150, chipW, 24, 12, gradient(150, 24, '#FFFDF4', accent));
  ctx.textAlign = 'center';
  label(card.tag, 54 + chipW / 2, 162, 15, PAL.ink, chipW - 20);
  ctx.textAlign = 'left';
  label('团子抓抓乐', 54, 199, 24);
  label(card.value.replace(/^#/, ''), 53, 251, 53, PAL.btnInk, 240);
  label(card.caption, 55, 292, 19, PAL.ink, 240);
  sprite('dolls/cat-happy', 322, 199, 119, 114);
  ctx.textAlign = 'center';
  label('✦', 432, 199, 23, PAL.goldDeep);
  label('✦', 311, 221, 19, PAL.goldDeep);
  label('✧', 438, 294, 18, PAL.goldDeep);

  ctx.beginPath(); ctx.moveTo(54, 318); ctx.lineTo(447, 318);
  ctx.strokeStyle = '#E2C4A4'; ctx.lineWidth = 1; ctx.stroke();
  ctx.textAlign = 'left';
  label(card.detail, 54, 340, 14, PAL.ink2, 390);
  return true;
}

export class ShareCards {
  private cached: { key: string; path: string } | null = null;
  private busy = false;
  private disposed = false;
  private menuCallback: (() => ShareMessage) | null = null;

  constructor(private readonly env: ShareEnvironment = globalThis, private artwork?: ShareArtwork) {}

  setArtwork(artwork: ShareArtwork): void {
    this.artwork = artwork;
    this.cached = null;
  }

  private canvas(card: ShareCard, syncOnly = false): ShareCanvas | undefined {
    const wx = this.env.wx;
    for (const make of [
      () => wx?.createOffscreenCanvas?.({ type: '2d', width: W, height: H }),
      () => wx?.createCanvas?.(),
    ]) {
      try {
        const canvas = make();
        if (canvas && (canvas.toTempFilePathSync || (!syncOnly && canvas.toTempFilePath)) && drawCard(canvas, card, this.artwork)) {
          return canvas;
        }
      } catch { /* Some runtimes don't expose a compatible offscreen canvas. */ }
    }
  }

  private syncImage(canvas: ShareCanvas | undefined): string | undefined {
    try { return canvas?.toTempFilePathSync?.({ fileType: 'png' }) || undefined; }
    catch { return undefined; }
  }

  attachMenu(current: () => ShareCard): void {
    const { wx } = this.env;
    if (!wx?.onShareAppMessage) return;
    const callback = () => {
      const card = current();
      const key = JSON.stringify(card);
      const path = this.cached?.key === key ? this.cached.path : this.syncImage(this.canvas(card, true));
      if (path) this.cached = { key, path };
      return path ? { title: card.title, imageUrl: path } : { title: card.title };
    };
    try {
      wx.onShareAppMessage(callback);
      this.menuCallback = callback;
      wx.showShareMenu?.({ menus: ['shareAppMessage'] });
    } catch { /* Native menu support varies by base library. */ }
  }

  dispose(): void {
    this.disposed = true;
    if (this.menuCallback) {
      try { this.env.wx?.offShareAppMessage?.(this.menuCallback); } catch { /* Optional native API. */ }
    }
    this.menuCallback = null;
    this.cached = null;
    this.artwork = undefined;
  }

  share(card: ShareCard, feedback?: (text: string) => void): boolean | 'saved' {
    if (this.disposed) return false;
    const { wx, tt, document } = this.env;
    const api = wx?.shareAppMessage ? wx : tt;
    const shareMessage = api?.shareAppMessage?.bind(api);
    if (shareMessage) {
      if (this.busy) return true;
      const key = JSON.stringify(card);
      const send = (path?: string) => {
        if (this.disposed) return false;
        try {
          shareMessage(path ? { title: card.title, imageUrl: path } : { title: card.title });
          if (path) this.cached = { key, path };
          return true;
        } catch {
          try {
            if (path) {
              this.cached = null;
              shareMessage({ title: card.title });
              return true;
            }
          } catch { /* Native share is unavailable. */ }
          feedback?.('暂时无法分享，请稍后再试');
          return false;
        }
      };
      if (api !== wx) return send();
      if (this.cached?.key === key) return send(this.cached.path);
      const canvas = this.canvas(card);
      const path = this.syncImage(canvas);
      if (path || !canvas?.toTempFilePath) return send(path);
      this.busy = true;
      const finish = (tempPath?: string) => {
        this.busy = false;
        send(tempPath);
      };
      try {
        canvas.toTempFilePath({
          fileType: 'png', success: res => finish(res.tempFilePath), fail: () => finish(),
        });
        return true;
      } catch {
        this.busy = false;
        return send();
      }
    }
    if (document) {
      try {
        const canvas = document.createElement('canvas');
        if (drawCard(canvas, card, this.artwork)) {
          const link = document.createElement('a');
          link.download = '团子抓抓乐-分享卡.png';
          link.href = canvas.toDataURL('image/png');
          link.click();
          feedback?.('分享卡已保存，可发给朋友');
          return 'saved';
        }
      } catch { /* Web preview may not have canvas or downloads. */ }
    }
    feedback?.('当前环境暂不支持分享');
    return false;
  }
}
