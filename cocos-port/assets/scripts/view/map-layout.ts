/** 每章关卡数（与 game-core 的 CHAPTER_LEVELS 同步） */
export const CHAPTER_SIZE = 10;
/** 默认基础章节数（前 10 章 = 100 关） */
export const BASE_CHAPTERS = 10;
export const MAP_TOP_PAD = 190;
export const MAP_BOTTOM_PAD = 205;
const TICKET_POSITIONS = [[92, 0], [196, 51], [115, 109], [231, 168], [147, 224]] as const;
const TICKET_GROUP_H = 350;
export const CHAPTER_H = 2 * TICKET_GROUP_H;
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

export function mapNodeAt(index: number, mapHeight: number) {
  const chapter = Math.floor(index / CHAPTER_SIZE);
  const within = index % CHAPTER_SIZE;
  const [x, dy] = TICKET_POSITIONS[within % TICKET_POSITIONS.length];
  return { x, y: mapHeight - MAP_BOTTOM_PAD - chapter * CHAPTER_H -
    Math.floor(within / TICKET_POSITIONS.length) * TICKET_GROUP_H - dy };
}

export function mapGroupBase(index: number, mapHeight: number) {
  return mapNodeAt(index - index % TICKET_POSITIONS.length, mapHeight).y;
}

export function screenVerticalBounds(designHeight: number, frameHeight: number, scale: number) {
  const screenTop = frameHeight > 0 && scale > 0 ? (designHeight - frameHeight / scale) / 2 : 0;
  return { screenTop, screenBottom: designHeight - screenTop };
}

export function createMapLayout(
  designHeight: number, mapHeight: number,
  screenTop = 0, screenBottom = designHeight,
  safeTop = screenTop, safeBottom = screenBottom, capsuleBottom = screenTop,
) {
  const topOffset = Math.max(screenTop, safeTop, capsuleBottom - 16);
  const bottomOffset = Math.min(screenBottom, safeBottom) - designHeight;
  const viewTop = 127 + topOffset;
  const footerTop = 515 + bottomOffset;
  const minScroll = -topOffset;
  return {
    screenTop, screenBottom, topOffset, bottomOffset, viewTop, footerTop,
    minScroll, maxScroll: Math.max(minScroll, mapHeight - designHeight - bottomOffset),
    centerY: (viewTop + footerTop) / 2,
    focusY: footerTop - 53,
  };
}
