import { FONT_FAMILY, PAL } from './theme';

export interface ShareCard {
  title: string;
  tag: string;
  value: string;
  caption: string;
  detail: string;
  accent: 'coral' | 'mint' | 'lavender';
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
const accents = { coral: PAL.blush, mint: PAL.mint, lavender: PAL.lavender };

function drawCard(canvas: ShareCanvas, card: ShareCard): boolean {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const box = (x: number, y: number, w: number, h: number, r: number, color: string) => {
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
  const oval = (x: number, y: number, rx: number, ry: number, fill: string) => {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill; ctx.fill();
  };

  const accent = accents[card.accent];
  ctx.clearRect(0, 0, W, H);
  box(0, 0, W, H, 0, accent);
  box(23, 27, 454, 354, 30, PAL.shadow);
  box(20, 20, 460, 354, 30, PAL.paper);
  box(45, 48, 170, 32, 16, accent);
  ctx.textAlign = 'center';
  label(card.tag, 130, 65, 19);
  ctx.textAlign = 'left';
  label('团子抓抓乐', 45, 112, 30);
  label(card.value, 43, 203, 73, PAL.btnInk, 272);
  label(card.caption, 47, 259, 23);

  // A little die-cut dumpling sticker in the empty side of the score area.
  oval(388, 260, 57, 7, PAL.track);
  oval(387, 205, 57, 49, PAL.line);
  oval(387, 202, 54, 47, accent);
  oval(372, 201, 3.4, 4.8, PAL.ink);
  oval(401, 201, 3.4, 4.8, PAL.ink);
  oval(361, 212, 6.5, 3.2, PAL.coral);
  oval(412, 212, 6.5, 3.2, PAL.coral);
  ctx.beginPath(); ctx.arc(387, 206, 7, 0.12, Math.PI - 0.12);
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 2.8; ctx.lineCap = 'round'; ctx.stroke();
  ctx.textAlign = 'center';
  label('✦', 442, 144, 29, PAL.goldDeep);
  label('✧', 333, 239, 22, PAL.goldDeep);

  ctx.beginPath(); ctx.moveTo(47, 293); ctx.lineTo(453, 293);
  ctx.setLineDash([4, 7]); ctx.strokeStyle = PAL.honey; ctx.lineWidth = 2; ctx.stroke();
  ctx.setLineDash([]);
  ctx.textAlign = 'left';
  label(card.detail, 47, 330, 20, PAL.ink2);
  return true;
}

export class ShareCards {
  private cached: { key: string; path: string } | null = null;
  private busy = false;
  private disposed = false;
  private menuCallback: (() => ShareMessage) | null = null;

  constructor(private readonly env: ShareEnvironment = globalThis) {}

  private canvas(card: ShareCard, syncOnly = false): ShareCanvas | undefined {
    const wx = this.env.wx;
    for (const make of [
      () => wx?.createOffscreenCanvas?.({ type: '2d', width: W, height: H }),
      () => wx?.createCanvas?.(),
    ]) {
      try {
        const canvas = make();
        if (canvas && (canvas.toTempFilePathSync || (!syncOnly && canvas.toTempFilePath)) && drawCard(canvas, card)) {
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
  }

  share(card: ShareCard, feedback?: (text: string) => void): boolean | 'saved' {
    if (this.disposed) return false;
    const { wx, tt, document } = this.env;
    const api = wx?.shareAppMessage ? wx : tt;
    if (api?.shareAppMessage) {
      if (this.busy) return true;
      const key = JSON.stringify(card);
      const send = (path?: string) => {
        if (this.disposed) return false;
        if (path) this.cached = { key, path };
        try {
          api.shareAppMessage(path ? { title: card.title, imageUrl: path } : { title: card.title });
          return true;
        } catch {
          try {
            if (path) {
              api.shareAppMessage({ title: card.title });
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
        if (drawCard(canvas, card)) {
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
