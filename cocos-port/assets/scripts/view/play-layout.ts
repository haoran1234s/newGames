import { CONFIG, slotX } from '../core/game-core';

export const POND_SHIFT_Y = -29;
export const PLAY_TAP = { x: 0, y: 112, w: CONFIG.W, h: CONFIG.pond.y1 + POND_SHIFT_Y - 112 };
export const TRAY_FRAME = { x: 16, y: 511, w: 343, h: 62 };
export const TOOL_FRAME = { x: 16, y: 585, w: 343, h: 61 };
export const HUD_FRAME = { x: 16, y: 24, w: 343, h: 85 };
export const TRAY_CENTER_Y = 542;
export const trayCenterX = (i: number): number => 45.5 + 47 * i;
export const trayOffsetX = (i: number): number => trayCenterX(i) - slotX(i);
export const trayOffsetY = TRAY_CENTER_Y - CONFIG.trayY;
export const TOOL_COLORS = ['#FFE7A8', '#BFE6DF', '#FFF2C6', '#E5D9F6', '#FFD6DB'];

const RAIL_RISE = 149 - CONFIG.railY - POND_SHIFT_Y;
export const clawLayoutLift = (y: number): number =>
  RAIL_RISE * Math.max(0, Math.min(1, (CONFIG.pond.y0 - CONFIG.hookLen - y) /
    (CONFIG.pond.y0 - CONFIG.hookLen - CONFIG.clawHomeY)));
export const PLAY_RAIL_Y = CONFIG.railY + RAIL_RISE;
export function deliveryOffset(slot: number, t: number): [number, number] {
  const k = t * (2 - t);
  return [trayOffsetX(slot) * k, (POND_SHIFT_Y + clawLayoutLift(CONFIG.clawHomeY)) * (1 - k) + trayOffsetY * k];
}
