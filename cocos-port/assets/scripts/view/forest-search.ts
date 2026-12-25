import { hashStr, seededRandom, ITEMS, type ClawGame } from '../core/game-core';
import type { IslandPlay } from '../core/island-play';
import { gardenPanel } from './garden-skin';
import { card, MID, type JournalUI } from './journal-ui';
import { PAL } from './theme';

export const FINDS = [
  ['key', '金钥匙', '我有齿却不咬人，可以打开一扇门。'],
  ['shell', '珍珠贝', '我张开紫色的壳，捧着一颗白珍珠。'],
  ['lantern', '小灯笼', '夜路黑漆漆，提着我就看得清。'],
  ['honey', '蜂蜜罐', '蜜蜂酿的甜蜜，装进了我的肚子。'],
  ['plane', '小飞机', '我有翅膀和螺旋桨，能飞上蓝天。'],
  ['notes', '小音符', '我在五条线上跳舞，唱成一首歌。'],
];
const SPOTS = [
  [47, 167, '左边树梢'], [173, 145, '屋顶上方'], [318, 183, '右边树冠'],
  [86, 222, '小屋左侧'], [251, 236, '小屋右边'], [323, 275, '右边的小路'],
  [36, 323, '左边草丛'], [142, 306, '门口的草地'], [268, 345, '弯道旁边'],
  [84, 392, '左下角'], [179, 405, '小径尽头'], [326, 405, '右下角'],
] as const;
const EXTRAS = ['bloom', 'sprout', 'bud', 'star', 'pearl', 'gear'];

/** 解读谜语，在林间找物。谜底与位置分别洗牌，重玩不消耗主线资源。 */
export class ForestSearch {
  private locations: number[] = [];
  private route: number[] = [];
  private step = 0;
  private round = 0;
  private message = '';
  private trail: string[] = [];

  constructor(private readonly play: IslandPlay, private readonly game: ClawGame,
    private readonly onFind: (index: number) => boolean) {}

  /** 跨天时清掉旧提示；已找完的一轮换新位置，寻宝中途不打断进度。 */
  newDay(): void {
    if (this.step >= FINDS.length) this.open(this.trail);
    else this.message = '';
  }

  open(trail: string[]): void {
    this.trail = trail.slice(0, 2);
    this.message = ''; this.step = 0;
    const random = seededRandom(hashStr('forest-' + this.game.dailyRec.day + '-' + this.round++));
    const shuffle = (length: number) => {
      const items = Array.from({ length }, (_, i) => i);
      for (let i = length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      return items;
    };
    this.locations = shuffle(SPOTS.length);
    this.route = shuffle(FINDS.length);
  }

  private find(ui: JournalUI, i: number): void {
    if (this.step >= FINDS.length) return;
    const wanted = this.route[this.step];
    if (this.locations[i] !== wanted) {
      this.message = '再想想，或点下方的线索';
      ui.kit.sfx.play('gardenNo'); return;
    }
    this.step++;
    this.message = FINDS[wanted][1] + (this.play.find(wanted) ? '已收入收藏！' : '找到了！');
    ui.cheer(SPOTS[i][0], SPOTS[i][1]);
    if (this.step === FINDS.length) {
      const [a, b] = this.companions();
      this.message = a && b && this.play.meet(a.key, b.key, 'forest') ? '两位伙伴一起探险，好感 +1' : '六件宝物都找到了！';
    }
    if (this.onFind(wanted)) ui.kit.showToast('心愿达成，收到了今日邮票！');
  }

  private companions() {
    const all = this.game.gardenResidents;
    return all.filter(r => this.trail.includes(r.key));
  }

  draw(ui: JournalUI): void {
    const wanted = this.route[this.step], done = this.step === FINDS.length;
    const guests = this.companions();
    ui.note(card(12, 83, 351, 372));
    ui.scene('mushroom', card(21, 93, 333, 352), [0]);
    this.locations.forEach((n, i) => {
      const [x, y, hint] = SPOTS[i];
      if (n < FINDS.length && this.route.indexOf(n) < this.step) return;
      if (!done) ui.region('forestSpot' + i, card(x - 22, y - 22, 44, 44), hint, () => this.find(ui, i));
      if (!ui.paint) return;
      ui.sprite('voyage/' + (FINDS[n]?.[0] ?? EXTRAS[n - FINDS.length]), x, y, 24);
    });
    ui.face(guests[0]?.doll.id ?? 'cat', 138, 364, 42, done);
    ui.face(guests[1]?.doll.id ?? 'rabbit', 202, 332, 42, done);
    ui.text(guests.length === 2 ? guests.map(r => ITEMS[r.doll.id].name).join(' 和 ') + '一起找' : '林间寻宝队',
      110, 475, 12, PAL.timeInk);
    ui.text('找到 ' + this.step + ' / 6', 304, 475, 13);
    ui.text(done ? '寻宝完成' : FINDS[wanted][2], MID, 507, 14);
    ui.text(this.message || '读一读谜语，再点图里的宝物', MID, 534, 12, PAL.timeInk);
    FINDS.forEach(([key], i) => {
      const x = 55 + i * 53, collected = this.play.treasures.includes(i);
      if (ui.paint) gardenPanel(ui.ctx, card(x - 18, 553, 36, 36), collected ? '#FFE8B5' : '#F3E3D0', 12);
      if (collected) ui.sprite('voyage/' + key, x, 571, 29);
      else ui.text('?', x, 571, 16, PAL.ink2);
    });
    if (done) ui.button('forestAgain', card(55, 605, 265, 43), '换个位置再找一次', () => this.open(this.trail), PAL.blush);
    else ui.button('forestHint', card(55, 605, 265, 43), '看看线索', () => {
      this.message = '去' + SPOTS[this.locations.indexOf(wanted)][2] + '找找' + FINDS[wanted][1];
    }, PAL.mint);
  }
}
