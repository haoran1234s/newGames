import { FONT_FAMILY, PAL } from './theme';
import { isWheelDay } from '../core/garden-wheel';

/** 邀请只传当日题目与对方自报的通关步数，不带账号数据，也不用于结算。 */
export interface WheelInvite { day: string; moves: number }

export interface ShareCard {
  title: string;
  tag: string;
  value: string;
  caption: string;
  detail: string;
  accent: 'coral' | 'mint' | 'lavender' | 'butter';
  wheel?: WheelInvite;
  visitToken?: string;
}

interface ShareMessage { title: string; imageUrl?: string; query?: string }
interface LaunchOptions { query?: Record<string, unknown> }
type ShowListener = (options: LaunchOptions) => void;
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
  getLaunchOptionsSync?: () => LaunchOptions;
  onShow?: (listener: ShowListener) => void;
  offShow?: (listener: ShowListener) => void;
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

export function wheelCard({ day, moves }: WheelInvite): ShareCard {
  const value = moves + ' 步';
  return {
    title: `${day.slice(5)} 摩天轮同游 · 我用 ${value}排好了座位，你有更妙的排法吗？`,
    tag: '摩天轮同游 · 好友挑战',
    value,
    caption: '你有更妙的排法吗？',
    detail: day + ' · 团子乐园 → 摩天轮同游',
    accent: 'mint',
    wheel: { day, moves },
  };
}

function readInvite(query?: LaunchOptions['query']): WheelInvite | null {
  const day = query?.wheelDay, raw = query?.wheelMoves;
  if (!isWheelDay(day) || typeof raw !== 'string' || !/^[1-9]\d{0,5}$/.test(raw)) return null;
  return { day, moves: Number(raw) };
}

/** 冷启动取一次，热启动只看本次前台事件，普通切后台不重放旧邀请。 */
export function listenWheelInvites(receive: (invite: WheelInvite) => void, visit?: (token: string) => void): () => void {
  const wx = (globalThis as ShareEnvironment).wx;
  if (!wx) return () => {};
  let active = true;
  const show: ShowListener = options => {
    if (!active) return;
    const token = options?.query?.islandVisit;
    if (typeof token === 'string' && /^[0-9a-f]{32}$/.test(token) && visit) {
      visit(token);
      return;
    }
    const invite = readInvite(options?.query);
    if (invite) receive(invite);
  };
  let launch: LaunchOptions | undefined;
  try { launch = wx.getLaunchOptionsSync?.(); } catch { /* 仍可接收后续邀请 */ }
  if (launch) show(launch);
  try { wx.onShow?.(show); } catch { /* 部分预览环境不支持前台监听 */ }
  return () => {
    if (!active) return;
    active = false;
    try { wx.offShow?.(show); } catch { /* 已停用回调，不再处理邀请 */ }
  };
}

function sharePayload(card: ShareCard, imageUrl?: string, wechat = true): ShareMessage {
  const message: ShareMessage = { title: card.title };
  if (imageUrl) message.imageUrl = imageUrl;
  if (wechat && card.visitToken && /^[0-9a-f]{32}$/.test(card.visitToken)) {
    message.query = 'islandVisit=' + card.visitToken;
  } else if (wechat && card.wheel) {
    const { day, moves } = card.wheel;
    if (isWheelDay(day) && Number.isInteger(moves) && moves > 0 && moves <= 999999) {
      message.query = `wheelDay=${day}&wheelMoves=${moves}`;
    }
  }
  return message;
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
  label(card.wheel ? '排好座位只用了' : '团子抓抓乐', 54, 199, 24);
  label(card.value.replace(/^#/, ''), 53, 251, 53, PAL.btnInk, 240);
  label(card.caption, 55, 292, 19, PAL.ink, 240);
  if (card.wheel) {
    // 用卡片自身的绘图上下文画摩天轮，即使猫咪贴图还没加载也能看出挑战主题。
    const cx = 378, cy = 236, radius = 56;
    ctx.strokeStyle = PAL.line;
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(cx - 37, 303); ctx.lineTo(cx, cy); ctx.lineTo(cx + 37, 303); ctx.stroke();
    box(cx - 43, 300, 86, 8, 4, PAL.line);
    box(cx - radius, cy - radius, radius * 2, radius * 2, radius, '#FFF5D8');
    ctx.lineWidth = 3; ctx.stroke();
    const colors = [PAL.blush, PAL.mint, PAL.butter, PAL.lavender];
    const seats = 6;
    for (let i = 0; i < seats; i++) {
      const angle = i * 2 * Math.PI / seats;
      const x = cx + Math.sin(angle) * radius, y = cy - Math.cos(angle) * radius;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
      box(x - 12, y - 9, 24, 18, 7, colors[i % colors.length]); ctx.stroke();
      box(x - 7, y - 5, 14, 7, 3, PAL.paper);
    }
    if (!sprite('dolls/cat-happy', cx - 31, cy - 30, 62, 60)) {
      box(cx - 18, cy - 18, 36, 36, 18, PAL.gold); ctx.stroke();
    }
    // 细小闪光用路径，避免系统字体缺少星形字形。
    for (const [sx, sy] of [[444, 181], [303, 217], [446, 287]]) {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4, r = i % 2 ? 2.8 : 8;
        const x = sx + r * Math.cos(angle), y = sy + r * Math.sin(angle);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.fillStyle = PAL.goldDeep; ctx.fill();
    }
  } else {
    sprite('dolls/cat-happy', 322, 199, 119, 114);
    ctx.textAlign = 'center';
    label('✦', 432, 199, 23, PAL.goldDeep);
    label('✦', 311, 221, 19, PAL.goldDeep);
    label('✧', 438, 294, 18, PAL.goldDeep);
  }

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

  /** 玩家发起分享时回调，用于埋点 */
  onTrack?: (channel: 'button' | 'menu') => void;

  attachMenu(current: () => ShareCard): void {
    const { wx } = this.env;
    if (!wx?.onShareAppMessage) return;
    const callback = () => {
      this.onTrack?.('menu');
      const card = current();
      const key = JSON.stringify(card);
      const path = this.cached?.key === key ? this.cached.path : this.syncImage(this.canvas(card, true));
      if (path) this.cached = { key, path };
      return sharePayload(card, path);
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
    this.onTrack?.('button');
    const { wx, tt, document } = this.env;
    const api = wx?.shareAppMessage ? wx : tt;
    const shareMessage = api?.shareAppMessage?.bind(api);
    if (shareMessage) {
      if (this.busy) return true;
      const key = JSON.stringify(card);
      const send = (path?: string) => {
        if (this.disposed) return false;
        try {
          shareMessage(sharePayload(card, path, api === wx));
          if (path) this.cached = { key, path };
          return true;
        } catch {
          try {
            if (path) {
              this.cached = null;
              shareMessage(sharePayload(card));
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
