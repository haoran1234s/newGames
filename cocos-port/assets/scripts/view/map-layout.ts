/** 每章关卡数（与 game-core 的 CHAPTER_LEVELS 同步） */
export const CHAPTER_SIZE = 10;
/** 主线全览；通关后继续展开远航。 */
export const BASE_CHAPTERS = 50;
export const MAP_TOP_PAD = 155;
export const MAP_BOTTOM_PAD = 247;
/** 点线、票面与命中共用锚点，右侧给乐园和排行留空。 */
const TICKET_X = [211, 137, 111, 216, 153, 96, 172, 208, 142, 100] as const;
export const MAP_STEP = 63;
export const CHAPTER_H = CHAPTER_SIZE * MAP_STEP;
export const MAP_H = MAP_TOP_PAD + BASE_CHAPTERS * CHAPTER_H + MAP_BOTTOM_PAD;

export function visibleChaptersForUnlock(unlock: number): number {
  const safeUnlock = Number.isFinite(unlock) ? Math.max(1, Math.floor(unlock)) : 1;
  return safeUnlock <= BASE_CHAPTERS * CHAPTER_SIZE ? BASE_CHAPTERS : Math.ceil(safeUnlock / CHAPTER_SIZE) + 1;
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
  return { x: TICKET_X[index % CHAPTER_SIZE], y: mapHeight - MAP_BOTTOM_PAD - index * MAP_STEP };
}

export function mapGroupBase(index: number, mapHeight: number) {
  return mapNodeAt(index - index % 5, mapHeight).y;
}

export interface WeChatWindowInfo {
  windowWidth: number;
  windowHeight: number;
  safeArea?: {
    top: number;
    bottom: number;
    left?: number;
    right?: number;
  };
}

export function screenVerticalBounds(designHeight: number, frameHeight: number, scale: number) {
  const screenTop = frameHeight > 0 && scale > 0 ? (designHeight - frameHeight / scale) / 2 : 0;
  return { screenTop, screenBottom: designHeight - screenTop };
}

/** 将微信窗口的胶囊底边像素坐标换算至设计坐标系 Y（与 SHOW_ALL 居中缩放保持一致） */
export function wechatCapsuleBottom(
  win: Pick<WeChatWindowInfo, 'windowWidth' | 'windowHeight'> | null | undefined,
  menuBottom: number,
  designWidth: number,
  designHeight: number,
): number | null {
  if (!win || !(win.windowWidth > 0 && win.windowHeight > 0)) return null;
  if (!(menuBottom > 0 && menuBottom < win.windowHeight)) return null;
  const scale = Math.min(win.windowWidth / designWidth, win.windowHeight / designHeight);
  return scale > 0 ? designHeight / 2 + (menuBottom - win.windowHeight / 2) / scale : null;
}

/** 将微信窗口真实安全区（避开刘海/灵动岛与底部 Home 指示条）换算至设计坐标系纵向边界 */
export function wechatVerticalSafeArea(
  win: WeChatWindowInfo | null | undefined,
  designWidth: number,
  designHeight: number,
  screenTop: number,
  screenBottom: number,
): { safeTop: number; safeBottom: number } | null {
  if (!win || !(win.windowWidth > 0 && win.windowHeight > 0) || !win.safeArea) return null;
  const { top, bottom } = win.safeArea;
  if (!(Number.isFinite(top) && Number.isFinite(bottom) && bottom > top)) return null;
  const scale = Math.min(win.windowWidth / designWidth, win.windowHeight / designHeight);
  if (!(scale > 0)) return null;
  const rawTop = designHeight / 2 + (top - win.windowHeight / 2) / scale;
  const rawBottom = designHeight / 2 + (bottom - win.windowHeight / 2) / scale;
  return {
    safeTop: Math.max(screenTop, Math.min(designHeight / 2, rawTop)),
    safeBottom: Math.min(screenBottom, Math.max(designHeight / 2, rawBottom)),
  };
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
    screenTop, screenBottom, safeTop, safeBottom, topOffset, bottomOffset, viewTop, footerTop,
    minScroll, maxScroll: Math.max(minScroll, mapHeight - designHeight - bottomOffset),
    centerY: (viewTop + footerTop) / 2,
    focusY: footerTop - MAP_STEP - 32,
  };
}
