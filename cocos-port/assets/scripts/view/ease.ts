/**
 * 表现层共用的缓动与数学小工具（renderer 与 garden-view 共用）
 */

/** 把 v 限制在 [a, b] */
export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
/** 把 t 限制在 [0, 1] */
export const clamp01 = (t: number): number => clamp(t, 0, 1);
/** 三次缓出 */
export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;
/** 回弹缓出（略微冲过 1 再回来） */
export const easeOutBack = (t: number): number => { const c = 1.70158; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };
/** 阻尼弹簧：t 为事件发生后的秒数，返回偏移量（静止超过 1.5 秒早退免算指数三角函数） */
export const spring = (t: number, amp = 0.25): number => (t < 0 || t > 1.5 ? 0 : amp * Math.exp(-7 * t) * Math.cos(22 * t));
/** [a, b) 均匀随机（纯视觉用，不影响玩法随机源） */
export const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/** 系统「减少动态效果」 */
export const REDUCED = ((): boolean => {
  try {
    const mm = (globalThis as unknown as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
    return mm?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch { return false; }
})();
