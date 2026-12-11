import type { Ctx2D } from './ctx2d';
import { PAL } from './theme';

interface Box { x: number; y: number; w: number; h: number }

export const PAGE_BLEED = 128;

export function paperBackdrop(ctx: Ctx2D, w: number, h: number, top: number, bottom: number): void {
  if (!ctx.hasSprite('bg/paper')) {
    ctx.fillStyle = PAL.cream;
    ctx.fillRect(0, top, w, bottom - top);
  } else if (top === 0 && bottom === h) {
    ctx.spriteAt('bg/paper');
  } else {
    ctx.save();
    ctx.translate(w / 2, (top + bottom) / 2);
    ctx.spriteSized('bg/paper', w, bottom - top);
    ctx.restore();
  }
}

export function uiShell(ctx: Ctx2D, name: string, { x, y, w, h }: Box,
  radius: number, fill: string = PAL.paper, depth = 3): void {
  const sprite = `ui/shell-${name}`;
  if (ctx.hasSprite(sprite)) {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    if (!ctx.slicedSprite(sprite, w + 28, h + 28)) ctx.spriteSized(sprite, w + 28, h + 28);
    ctx.restore();
    return;
  }
  rounded(ctx, x, y + depth, w, h, radius, '#C99773', PAL.line, 1.5);
  rounded(ctx, x, y, w, h, radius, fill, PAL.line, 1.5);
}

export function rounded(ctx: Ctx2D, x: number, y: number, w: number, h: number,
  r: number, fill: string, edge?: string, width = 1): void {
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}
