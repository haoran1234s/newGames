/** 事件名和字段要与微信后台配置一致，见 cocos-port/ANALYTICS.md。 */
export type TrackEvent = 'level_start' | 'level_end' | 'prop_use' | 'revive' | 'ad_show' | 'ad_done' | 'share' | 'garden_action';
export type TrackData = Record<string, string | number>;
export type Track = (event: TrackEvent, data: TrackData) => void;

interface ReportPlatform {
  reportEvent?(eventId: string, data: TrackData): void;
}

/** 非微信环境或低版本基础库没有 reportEvent，上报失败也不能影响游戏。 */
export function createTracker(platform = (globalThis as { wx?: ReportPlatform }).wx): Track {
  return (event, data) => {
    try { platform?.reportEvent?.(event, data); } catch { /* 丢一条数据即可 */ }
  };
}
