import type { Ctx2D } from './ctx2d';
import type { GardenKit } from './garden-view';
import type { DollId, GardenZoneId } from '../core/game-core';
import { PAL } from './theme';
import { gardenAwning, gardenNote, gardenPanel } from './garden-skin';
import { REDUCED } from './ease';

export interface Box { x: number; y: number; w: number; h: number }
export interface JournalButton extends Box { label: string }
export const MID = 187.5;
export const card = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

/** 一份布局同时生成触控与画面。只查询按钮时不执行绘制、不写存档。 */
export class JournalUI {
  readonly controls: Record<string, JournalButton> = {};
  private readonly actions: Record<string, () => void> = {};
  constructor(readonly ctx: Ctx2D, readonly kit: GardenKit, readonly paint: boolean, readonly time: number) {}

  region(key: string, b: Box, label: string, action: () => void): void {
    this.controls[key] = { ...b, label };
    this.actions[key] = action;
  }

  tap(x: number, y: number): void {
    const key = Object.keys(this.controls).find(k => {
      const b = this.controls[k];
      return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    });
    if (!key) return;
    const b = this.controls[key];
    this.kit.pressBtn(key, b.x + b.w / 2, b.y + b.h / 2);
    this.actions[key]();
  }

  title(text: string, tag: string, top: number, compact: boolean, back: () => void): void {
    const box = card(10, compact ? 22 : 13, 34, 34);
    this.region('gardenBack', box, '返回', back);
    if (!this.paint) return;
    const y = compact ? 31 : 22, size = Math.min(24, Math.floor(114 / text.length));
    gardenAwning(this.ctx, top, size * text.length, y);
    this.kit.drawRoundBtn(box, 'back', 'gardenBack');
    this.kit.label(text, MID, y, { size, weight: 900, outline: PAL.paper });
    this.text(tag, MID, compact ? 54 : 50, 11);
  }

  text(label: string, x: number, y: number, size = 14, color: string = PAL.ink, align: 'left'|'center'|'right' = 'center'): void {
    if (this.paint) this.kit.label(label, x, y, { size, weight: 800, color, align });
  }

  note(b: Box, tape = true): void {
    if (!this.paint) return;
    gardenNote(this.ctx, b);
    if (tape) this.kit.washiTape(b.x + 38, b.y + 1, 41, 10, -.16, PAL.mintSpark);
  }

  button(key: string, b: Box, label: string, action: () => void, color: string = PAL.paper, size = 14): void {
    this.region(key, b, label, action);
    if (!this.paint) return;
    gardenPanel(this.ctx, b, color, Math.min(20, b.h / 2));
    this.text(label, b.x + b.w / 2, b.y + b.h / 2, size);
  }

  face(id: DollId, x: number, y: number, size: number, happy = false): void {
    if (!this.paint) return;
    this.ctx.save(); this.ctx.translate(x, y);
    this.kit.drawDoll({ typeId: id, r: 20, fit: size, blink: this.time + x * .08 }, happy ? 'happy' : 'normal', 'dolls');
    this.ctx.restore();
  }

  sprite(name: string, x: number, y: number, size: number): void {
    if (!this.paint) return;
    this.ctx.save(); this.ctx.translate(x, y); this.ctx.spriteFit(name, size); this.ctx.restore();
  }

  scene(zone: GardenZoneId, box: Box, facilities: readonly number[] = []): void {
    if (!this.paint) return;
    const { ctx } = this;
    ctx.save(); ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
    ctx.spriteSized('park/' + zone, box.w, box.h);
    for (const i of facilities) ctx.spriteSized('park/' + zone + '-' + i, box.w, box.h);
    ctx.restore();
  }

  cheer(x = MID, y = 260): void {
    this.kit.sfx.play('sticker');
    if (!REDUCED) this.kit.burst(x, y, [PAL.gold, PAL.blush, PAL.mintSpark], 18, 'star', 150);
  }
}
