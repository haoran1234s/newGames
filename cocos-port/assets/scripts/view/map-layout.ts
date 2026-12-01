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
