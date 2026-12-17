/** 微信公众平台的激励视频广告单元 ID。留空时沿用演示模式，配置后任何播放失败都不会退回演示奖励。 */
export const REWARDED_VIDEO_AD_UNIT_ID: string = '';
export type RewardedVideoResult = 'completed' | 'demo' | 'cancelled' | 'failed';

type CloseListener = (result?: { isEnded?: boolean }) => void;
interface VideoAd {
  show(): Promise<unknown>;
  load(): Promise<unknown>;
  onClose(listener: CloseListener): void;
  offClose(listener: CloseListener): void;
  onError(listener: () => void): void;
  offError(listener: () => void): void;
  destroy?(): void;
}

interface VideoPlatform {
  createRewardedVideoAd?(options: { adUnitId: string; multiton: boolean; disableFallbackSharePage: boolean }): VideoAd;
}

/** 一次观看只结算一次。重复点击单独返回失败，避免两个奖励等待同一个完成回调。 */
export class RewardedVideo {
  private readonly adUnitId: string;
  private readonly platform?: VideoPlatform;
  private ad?: VideoAd;
  private pending?: (result: RewardedVideoResult) => void;
  private disposed = false;

  constructor(adUnitId = REWARDED_VIDEO_AD_UNIT_ID, platform = (globalThis as { wx?: VideoPlatform }).wx) {
    this.adUnitId = adUnitId.trim();
    this.platform = platform;
  }

  get demo(): boolean { return !this.adUnitId; }

  show(): Promise<RewardedVideoResult> {
    if (this.disposed || this.pending) return Promise.resolve('failed');
    if (this.demo) {
      return new Promise(resolve => {
        this.pending = resolve;
        void Promise.resolve().then(() => {
          if (this.pending === resolve) {
            this.pending = undefined;
            resolve('demo');
          }
        });
      });
    }
    let ad: VideoAd | undefined;
    try {
      ad = this.ad ?? this.platform?.createRewardedVideoAd?.({
        adUnitId: this.adUnitId, multiton: true, disableFallbackSharePage: true,
      });
    } catch { return Promise.resolve('failed'); }
    if (!ad) return Promise.resolve('failed');
    this.ad = ad;
    return this.play(ad);
  }

  private play(ad: VideoAd): Promise<RewardedVideoResult> {
    return new Promise(resolve => {
      const close: CloseListener = result => finish(result?.isEnded === true ? 'completed' : 'cancelled');
      const fail = () => finish('failed');
      // 只限制加载和展示等待时间，玩家观看期间不设倒计时。
      const timer = setTimeout(fail, 15000);
      const finish = (result: RewardedVideoResult) => {
        if (this.pending !== finish) return;
        this.pending = undefined;
        clearTimeout(timer);
        try { ad.offClose(close); } catch { /* 旧客户端可能已经销毁实例 */ }
        try { ad.offError(fail); } catch { /* 仍然结算本次请求 */ }
        if (result === 'failed') this.releaseAd();
        resolve(result);
      };
      this.pending = finish;
      const present = async () => {
        ad.onClose(close);
        ad.onError(fail);
        try {
          await ad.show();
        } catch {
          // 自动拉取失败时手动重新拉取一次。已退出的场景不能再弹出视频。
          if (this.pending !== finish) return;
          await ad.load();
          if (this.pending !== finish) return;
          await ad.show();
        }
        clearTimeout(timer);
      };
      void present().catch(fail);
    });
  }

  private releaseAd(): void {
    try { this.ad?.destroy?.(); } catch { /* 微信已回收时仍需解除本地引用 */ }
    this.ad = undefined;
  }

  dispose(): void {
    this.disposed = true;
    this.pending?.('cancelled');
    this.pending = undefined;
    this.releaseAd();
  }
}
