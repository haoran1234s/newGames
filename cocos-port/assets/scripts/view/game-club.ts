/**
 * 游戏圈入口：微信原生按钮浮在画布之上，只能整体创建 / 销毁。
 * 调用方每帧给出应显示的位置（不该显示时给 null），这里只在位置或屏幕变化时重建。
 */
export interface ClubRect { x: number; y: number; w: number; h: number }
export interface ClubScreen { width: number; height: number; scale: number; designW: number; designH: number }
export interface ClubColors { fill: string; border: string; text: string }

interface NativeButton { destroy(): void }
export interface ClubHost {
  createGameClubButton?: (options: {
    type: 'text';
    text: string;
    icon: 'green';
    style: Record<string, string | number>;
  }) => NativeButton;
}

export class GameClubEntry {
  private button?: NativeButton;
  private key = '';
  private readonly host: () => ClubHost | undefined;
  private readonly colors: ClubColors;

  constructor(host: () => ClubHost | undefined, colors: ClubColors) {
    this.host = host;
    this.colors = colors;
  }

  sync(rect: ClubRect | null, screen: ClubScreen | null): void {
    const wx = this.host();
    const ready = rect && screen && screen.scale > 0 && screen.width > 0 && screen.height > 0;
    if (!ready || !wx?.createGameClubButton) {
      this.hide();
      return;
    }
    const { width, height, scale, designW, designH } = screen;
    const key = [rect.x, rect.y, rect.w, rect.h, width, height, scale].join();
    if (key === this.key) return;
    this.hide();
    // 创建失败也记住 key，避免每帧重试。
    this.key = key;
    try {
      this.button = wx.createGameClubButton({
        type: 'text',
        text: '游戏圈',
        icon: 'green',
        style: {
          left: (width - designW * scale) / 2 + rect.x * scale,
          top: (height - designH * scale) / 2 + rect.y * scale,
          width: rect.w * scale,
          height: rect.h * scale,
          lineHeight: rect.h * scale,
          fontSize: Math.round(11 * scale),
          textAlign: 'center',
          color: this.colors.text,
          backgroundColor: this.colors.fill,
          borderColor: this.colors.border,
          borderWidth: 1,
          borderRadius: rect.h * scale * 0.4,
        },
      });
    } catch { this.button = undefined; }
  }

  hide(): void {
    const button = this.button;
    this.button = undefined;
    this.key = '';
    try { button?.destroy(); } catch { /* 原生层已回收 */ }
  }
}
