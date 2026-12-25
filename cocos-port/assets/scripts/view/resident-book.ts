import { GARDEN, GARDEN_ZONE_IDS, ITEMS } from '../core/game-core';
import type { ClawGame, GardenZoneId } from '../core/game-core';
import { gardenPanel } from './garden-skin';
import { ROOMS, gardenPlaces } from './garden-layout';
import { JournalUI, MID, card } from './journal-ui';
import { PAL } from './theme';

type Resident = ClawGame['gardenResidents'][number];
const PAGE = 6;

export function address(r: Resident, game: ClawGame): string {
  if (r.zone === 'apartment') return '公寓 ' + (1 + Math.floor(r.slot / 4)) + ' 层 · ' + ROOMS[Math.floor(r.slot / 4) % 5].seats[r.slot % 4][2];
  const spot = gardenPlaces(r.zone, game.gardenZone(r.zone).facilities)[r.slot];
  return (spot?.room >= 0 ? ROOMS[spot.room].name : GARDEN.zones[r.zone].name) + ' · ' + (spot?.seat[2] ?? r.slot + 1);
}

export class ResidentBook {
  private source = '';
  private page = 0;
  private dest: GardenZoneId | null = null;
  private cursor = 0;
  constructor(private game: ClawGame) {}

  reset(): void { this.source = ''; this.dest = null; this.page = this.cursor = 0; }
  back(): boolean {
    if (this.dest) { this.dest = null; return true; }
    if (this.source) { this.source = ''; return true; }
    return false;
  }

  draw(ui: JournalUI): void {
    const people = this.game.gardenResidents;
    const source = people.find(r => r.key === this.source);
    if (!source) {
      this.list(ui, people, this.page, '点居民安排搬家或交换房间', i => this.page = i, r => {
        this.source = r.key; this.dest = null;
      });
      return;
    }
    if (this.dest) {
      const dest = this.dest;
      this.list(ui, people.filter(r => r.zone === dest && r.key !== source.key), this.cursor,
        '和' + ITEMS[source.doll.id].name + '交换住处', i => this.cursor = i, r => this.move(ui, source, dest, r.key));
      return;
    }
    ui.note(card(16, 88, 343, 107));
    ui.face(source.doll.id, 74, 143, 75);
    ui.text(ITEMS[source.doll.id].name + '  Lv.' + source.doll.tier, 225, 127, 17);
    ui.text(address(source, this.game), 225, 159, 13, PAL.ink2);
    ui.text('搬家保留等级和航海岗位', MID, 223, 13, PAL.timeInk);
    GARDEN_ZONE_IDS.forEach((zone, i) => {
      const z = this.game.gardenZone(zone), y = 246 + i * 72;
      const canMove = z.residents.length < z.capacity && zone !== source.zone;
      const canSwap = z.residents.length > (zone === source.zone ? 1 : 0);
      ui.note(card(14, y, 347, 61), false);
      ui.text(GARDEN.zones[zone].name, 78, y + 20, 14);
      ui.text(z.open ? z.residents.length + ' / ' + z.capacity + ' 位' : '未开放', 78, y + 41, 11, PAL.ink2);
      if (canMove) ui.button('move_' + zone, card(147, y + 10, 99, 40), '搬到空位', () => this.move(ui, source, zone), PAL.mint, 13);
      if (canSwap) ui.button('swap_' + zone, card(254, y + 10, 96, 40), '选人交换', () => {
        this.dest = zone; this.cursor = 0;
      }, PAL.butter, 13);
      if (z.open && !canMove && !canSwap) ui.text('当前住处', 283, y + 30, 13, PAL.ink2);
    });
    ui.button('residentCancel', card(90, 615, 195, 35), '返回名单', () => this.back());
  }

  private move(ui: JournalUI, r: Resident, zone: GardenZoneId, partner?: string): void {
    if (this.game.gardenRelocate(r.key, zone, partner)) {
      ui.cheer();
      ui.kit.showToast(partner ? '两位居民已交换住处' : '搬到' + GARDEN.zones[zone].name + '啦');
    } else ui.kit.showToast('住户或空位已变化，请重新选择');
    this.reset();
  }

  private list(ui: JournalUI, items: Resident[], page: number, tip: string, turn: (p: number) => void, select: (r: Resident) => void): void {
    const last = Math.max(0, Math.ceil(items.length / PAGE) - 1), current = Math.min(last, page);
    if (items.length) ui.text(tip, MID, 94, 15, PAL.timeInk);
    if (!items.length) {
      ui.note(card(39, 99, 297, 358));
      ui.scene('apartment', card(51, 111, 273, 290));
      ui.text('还没有居民入住', MID, 428, 18);
      return;
    }
    items.slice(current * PAGE, (current + 1) * PAGE).forEach((r, i) => {
      const b = card(16, 122 + 76 * i, 343, 64), y = b.y + 32;
      ui.region('resident_' + i, b, ITEMS[r.doll.id].name + ' · ' + address(r, this.game), () => select(r));
      if (ui.paint) gardenPanel(ui.ctx, b, i % 2 ? '#FFF1DB' : '#FFFDF6', 14);
      ui.face(r.doll.id, 51, y, 46);
      ui.text(ITEMS[r.doll.id].name + '  Lv.' + r.doll.tier, 89, y - 10, 15, PAL.ink, 'left');
      ui.text(address(r, this.game), 89, y + 12, 12, PAL.ink2, 'left');
      ui.text(this.dest ? '交换' : '搬家', 313, y, 14, PAL.timeInk);
    });
    if (current) ui.button('residentPrev', card(17, 599, 99, 43), '上一页', () => turn(current - 1));
    ui.text(current + 1 + ' / ' + (last + 1), MID, 620, 14);
    if (current < last) ui.button('residentNext', card(259, 599, 99, 43), '下一页', () => turn(current + 1));
  }
}
