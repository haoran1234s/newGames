/** 每章关卡数（与 game-core 的 CHAPTER_LEVELS 同步） */
export const CHAPTER_SIZE = 10;
/** 默认基础章节数（前 10 章 = 100 关） */
export const BASE_CHAPTERS = 10;
/** 地图排版：相邻两关的竖向间距 / 每章额外留给章节横幅的高度 / 地图顶部与底部留白 */
export const MAP_GAP = 96;
export const MAP_HEADER = 170;
export const MAP_TOP_PAD = 190;
export const MAP_BOTTOM_PAD = 200;
/** 每章在地图上的高度 */
export const CHAPTER_H = CHAPTER_SIZE * MAP_GAP + MAP_HEADER;
/** 默认 10 章总高度（兼容旧 MAP_H 引用） */
export const MAP_H = MAP_TOP_PAD + BASE_CHAPTERS * CHAPTER_H + MAP_BOTTOM_PAD;

/** 根据当前解锁关数计算可见章节数（至少 10 章，进入新章前多展示 1 章预告） */
export function visibleChaptersForUnlock(unlock: number): number {
  const safeUnlock = Number.isFinite(unlock) ? Math.max(1, Math.floor(unlock)) : 1;
  return Math.max(BASE_CHAPTERS, Math.ceil(safeUnlock / CHAPTER_SIZE) + 1);
}

/** 按章节数计算整张地图总高度 */
export function mapHeightForChapters(chapters: number): number {
  const count = Math.max(BASE_CHAPTERS, Math.floor(chapters));
  return MAP_TOP_PAD + count * CHAPTER_H + MAP_BOTTOM_PAD;
}

/** 根据当前解锁关数计算整张地图总高度 */
export function calcMapHeight(unlock: number): number {
  return mapHeightForChapters(visibleChaptersForUnlock(unlock));
}

interface Bounds { left: number; right: number; top: number; bottom: number }

export function placeMapMascot(x: number, y: number, r: number, width: number, obstacles: readonly Bounds[]) {
  const towardCenter = x < width / 2 ? 1 : -1;
  const side = towardCenter * (r + 48);
  for (const [dx, dy] of [[0, 0], [side, 0], [-side, 0], [side, 40], [-side, 40]]) {
    const cx = x + dx, cy = y - r - 28 + dy;
    const left = cx - 34, right = cx + 34;
    const top = cy - 60, bottom = cy + 25;
    if (left < 4 || right > width - 4) continue;
    if (!obstacles.some(o => left < o.right && right > o.left && top < o.bottom && bottom > o.top)) {
      return { x: cx, y: cy };
    }
  }
  return null;
}

export function createMapLayout(
  designHeight: number, mapHeight: number,
  screenTop = 0, screenBottom = designHeight,
  safeTop = screenTop, safeBottom = screenBottom, capsuleBottom = screenTop,
) {
  const topOffset = Math.max(screenTop, safeTop, capsuleBottom - 16);
  const bottomOffset = Math.min(screenBottom, safeBottom) - designHeight + 15;
  const viewTop = 92 + topOffset;
  const footerTop = 518 + bottomOffset;
  const minScroll = -topOffset;
  return {
    screenTop, screenBottom, topOffset, bottomOffset, viewTop, footerTop,
    minScroll, maxScroll: Math.max(minScroll, mapHeight - designHeight - bottomOffset),
    centerY: designHeight * 0.5 + (topOffset + bottomOffset) * 0.5,
    focusY: designHeight * 0.55 + topOffset * 0.45 + bottomOffset * 0.55,
  };
}
