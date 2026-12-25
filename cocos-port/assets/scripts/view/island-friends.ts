import { ITEMS, type ClawGame } from '../core/game-core';
import type { IslandPlay } from '../core/island-play';
import { address } from './resident-book';
import { JournalUI, MID, card } from './journal-ui';
import { gardenPanel } from './garden-skin';
import { PAL } from './theme';
import { REDUCED } from './ease';

type Resident = ClawGame['gardenResidents'][number];
const rank = (points: number) => points >= 6 ? '最佳拍档' : points >= 3 ? '好朋友' : points ? '玩伴' : '初识';

export class IslandFriends {
  private picked: string[] = [];
  private selecting = -1;
  private page = 0;
  private records = false;
  private message = '';
  private picnicAt = -10;

  constructor(private readonly game: ClawGame, private readonly play: IslandPlay) {}

  newDay(): void { this.message = ''; this.picnicAt = -10; }

  open(keys?: string[]): void {
    this.newDay();
    this.selecting = -1; this.records = false; this.page = 0;
    if (keys) this.picked = keys;
    this.picked = this.team().map(p => p.key);
  }

  team(): Resident[] {
    const people = this.game.gardenResidents;
    const chosen = this.picked.map(id => people.find(p => p.key === id)).filter((p): p is Resident => !!p);
    return chosen.concat(people.filter(p => !this.picked.includes(p.key))).slice(0, 2);
  }

  back(): boolean {
    if (!this.records && this.selecting < 0) return false;
    this.open(); return true;
  }

  private picker(ui: JournalUI, pair: Resident[]): void {
    const people = this.game.gardenResidents;
    const ids = new Map(people.map(p => [p.key, p]));
    const rows = this.records
      ? this.play.pairs.filter(p => ids.has(p.a) && ids.has(p.b)).map(p => [ids.get(p.a)!, ids.get(p.b)!])
      : people.filter(p => p.key !== pair[1 - this.selecting]?.key).map(p => [p]);
    ui.text(this.records ? '共同回忆' : '选择一位伙伴', MID, 95, 18);
    if (!rows.length) ui.text('一起野餐、试吃或寻宝，就会留下回忆', MID, 298, 14);
    const last = Math.max(0, Math.ceil(rows.length / 6) - 1), page = Math.min(this.page, last);
    rows.slice(page * 6, page * 6 + 6).forEach(([a,b], i) => {
      const box = card(14, 121 + i * 76, 347, 65), y = box.y + 32;
      const name = b ? ITEMS[a.doll.id].name + ' × ' + ITEMS[b.doll.id].name : ITEMS[a.doll.id].name;
      ui.region('friendPick' + i, box, name, () => {
        this.picked = b ? [a.key, b.key] : pair.map((p, j) => j === this.selecting ? a.key : p.key);
        this.open();
      });
      ui.note(box, false);
      ui.face(a.doll.id, 49, y, 42);
      if (b) ui.face(b.doll.id, 96, y, 42);
      ui.text(name, b ? 129 : 85, y - 10, 14, PAL.ink, 'left');
      ui.text(b ? rank(this.play.bond(a.key,b.key)) + ' · ' + this.play.bond(a.key,b.key) + ' / 6' :
        address(a, this.game), b ? 129 : 85, y + 12, 12, PAL.ink2, 'left');
    });
    if (page > 0) ui.button('friendPrev', card(14, 597, 99, 43), '上一页', () => this.page--);
    ui.button('friendPair', card(121, 597, 133, 43), '回到伙伴页', () => this.open(), PAL.mint);
    if (page < last) ui.button('friendNext', card(262, 597, 99, 43), '下一页', () => this.page++);
  }

  draw(ui: JournalUI, go: (where: 'forest' | 'dessert') => void): void {
    const team = this.team();
    if (this.records || this.selecting >= 0) { this.picker(ui, team); return; }
    const [a, b] = team;
    const points = b ? this.play.bond(a.key, b.key) : 0;
    ui.note(card(15, 83, 345, 263));
    ui.scene('strawberry', card(25, 93, 325, 208), [2]);
    if (points >= 3) ui.sprite('voyage/' + (points >= 6 ? 'wreath' : 'bloom'), MID, 136, 63);
    const wave = REDUCED ? 0 : Math.sin(ui.time * 3.2) * 4;
    const closer = !REDUCED && ui.time - this.picnicAt < 2 ? 19 : 0;
    team.forEach((r, i) => {
      const x = i ? 257 - closer : 117 + closer;
      ui.face(r.doll.id, x, 221 + (i ? wave : -wave), 91, !!closer || points === 6);
      const box = card(19 + i * 174, 359, 163, 59);
      ui.region('friendChange' + i, box, '更换' + ITEMS[r.doll.id].name, () => { this.selecting = i; this.page = 0; });
      if (ui.paint) gardenPanel(ui.ctx, box, PAL.paper, 13);
      ui.text(ITEMS[r.doll.id].name + '  ·  换 ›', box.x + 81, 378, 13);
      ui.text(address(r, this.game), box.x + 81, 401, 11, PAL.ink2);
    });
    if (!b) {
      if (!a) ui.face('cat', 118, 221 + wave, 75, true);
      ui.face(a?.doll.id === 'rabbit' ? 'cat' : 'rabbit', 257, 221 - wave, 75, true);
      ui.text('吉祥物陪你玩', 274, 389, 13, PAL.ink2);
      ui.text('还差 ' + (2 - team.length) + ' 位居民', MID, 324, 15);
      ui.text('两位居民就能结伴，住在不同园区也可以', MID, 453, 13, PAL.ink2);
      return;
    }
    if (points) ui.sprite('fx/heart', MID, 181 - Math.abs(wave), 23 + points * 2);
    ui.text(rank(points) + '   ·   好感 ' + points + ' / 6', MID, 323, 16);
    ui.text(this.message || '每对伙伴每天每种活动可增加一次好感', MID, 449, 13, PAL.timeInk);
    ui.button('friendPicnic', card(13, 475, 111, 47), '一起野餐', () => {
      this.picnicAt = ui.time;
      const added = this.play.meet(a.key, b.key, 'picnic');
      this.message = added ? '一起分享野餐，伙伴好感 +1' : points === 6 ? '最佳拍档，再来一块蛋糕吧！' : '今天已经一起野餐，试试其他活动吧';
      ui.cheer();
    }, PAL.blush);
    ui.button('friendDessert', card(132, 475, 111, 47), '一起试吃', () => go('dessert'), PAL.butter);
    ui.button('friendForest', card(251, 475, 111, 47), '一起寻宝', () => go('forest'), PAL.mint);
    const done = this.play.todayActivities(a.key, b.key);
    (['picnic','dessert','forest'] as const).forEach((activity, i) => {
      const earned = done.includes(activity);
      ui.text(earned ? '今日已完成' : points === 6 ? '好感已满' : '好感 +1', 68 + 119 * i, 539, 11, earned ? PAL.timeInk : PAL.ink2);
    });
    ui.text('好感 1 成为玩伴，3 成为好朋友，6 解锁花环', MID, 568, 12, PAL.ink2);
    ui.button('friendRecords', card(54, 586, 267, 46), '共同回忆  ·  ' + this.play.pairs.length + ' 对', () => {
      this.records = true; this.page = 0;
    }, '#E1D7FC');
  }
}
