import { GARDEN, GARDEN_ZONE_IDS, ITEMS, type ClawGame } from '../core/game-core';
import type { IslandSnapshot, IslandNote, WeChatCloudService } from '../core/wechat-cloud';
import type { GardenLife } from '../core/garden-life';
import { card, MID, type JournalUI } from './journal-ui';
import { decorateIsland } from './island-style';
import { gardenPanel } from './garden-skin';
import { PAL } from './theme';

type Service = Pick<WeChatCloudService, 'createVisit' | 'readVisit' | 'myVisits' | 'leaveVisit' | 'closeVisit'>;
const STICKERS = [
  ['送你一朵花', 'bloom'], ['一起吃蛋糕', 'cake'], ['给你小星星', 'star'], ['下次再来玩', 'plane'],
];
type Mode = 'home' | 'create' | 'guest' | 'board' | 'photo';

export class IslandVisits {
  service: Service | null = null;
  onShare?: (token: string) => void;
  private mode: Mode = 'home';
  private status = '';
  private busy = false;
  private generation = 0;
  private incoming = '';
  private viewing = '';
  private own = '';
  private expires = 0;
  private scene?: IslandSnapshot;
  private guestIndex = 0;
  private sticker = 0;
  private notes: IslandNote[] = [];
  private cursor = 0;
  private photo?: IslandNote;

  constructor(private readonly game: ClawGame, private readonly life: GardenLife) {}

  receive(token: string): void {
    if (/^[0-9a-f]{32}$/.test(token)) this.incoming = token;
  }
  get pending(): boolean { return !!this.incoming; }
  get state() { return { mode: this.mode, busy: this.busy, pending: this.pending, notes: this.notes.length }; }
  reset(): void {
    this.generation++;
    this.mode = 'home'; this.status = ''; this.busy = false;
    this.scene = undefined; this.photo = undefined;
  }
  back(): boolean {
    if (this.mode === 'home' && !this.busy) return false;
    this.reset();
    return true;
  }

  private sceneOfMine(): IslandSnapshot {
    const dolls = this.game.gardenResidents.slice(0, 5).map(r => r.doll.id);
    return { ...this.life.style, zones: GARDEN_ZONE_IDS.filter(id => this.game.gardenZone(id).open),
      dolls: dolls.length ? dolls : ['cat'] };
  }

  // 回调只更新发起操作时的页面。生成邀请与调起转发分两步，避免用户退出后弹出分享面板。
  private async request<T>(load: (service: Service) => Promise<T>, done: (result: T) => void): Promise<void> {
    if (this.busy || !this.service) return;
    const serial = ++this.generation;
    this.busy = true; this.status = '正在连接小岛…';
    try {
      const value = await load(this.service);
      if (serial === this.generation) { this.status = ''; done(value); }
    } catch (e) {
      if (serial === this.generation) this.status = e instanceof Error ? e.message : '暂时连不上小岛，请重试';
    } finally { if (serial === this.generation) this.busy = false; }
  }

  private landscape(ui: JournalUI, scene: IslandSnapshot): void {
    const box = card(55, 87, 265, 281);
    ui.note(card(45, 77, 285, 300));
    if (ui.paint) {
      ui.ctx.save(); ui.ctx.translate(MID, 227.5); ui.ctx.spriteSized('park/map', box.w, box.h); ui.ctx.restore();
      const [west, east, south] = scene.decor;
      decorateIsland(ui.ctx, box, { theme: scene.theme === 1 || scene.theme === 2 ? scene.theme : 0,
        decor: [west, east, south] });
      const places = [[93, 235], [263, 125], [106, 155], [251, 220], [223, 322]];
      scene.dolls.forEach((id, i) => ui.face(id, places[i][0], places[i][1], 35, true));
    }
    ui.text('开放园区  ·  ' + scene.zones.map(z => GARDEN.zones[z].name).join(' / '), MID, 396, scene.zones.length > 3 ? 10 : 12);
  }

  private guest(ui: JournalUI): void {
    const scene = this.scene!;
    this.landscape(ui, scene);
    const friends = this.sceneOfMine().dolls;
    const doll = friends[this.guestIndex] ?? friends[0];
    ui.text('带一位伙伴，选一句贴纸留言', MID, 425, 15);
    friends.forEach((id, i) => {
      const x = MID + (i - (friends.length - 1) / 2) * 55;
      const b = card(x - 23, 445, 46, 46);
      ui.region('guest_' + i, b, ITEMS[id].name, () => this.guestIndex = i);
      if (ui.paint) gardenPanel(ui.ctx, b, id === doll && i === this.guestIndex ? PAL.butter : PAL.paper, 18);
      ui.face(id, x, 468, 35);
    });
    STICKERS.forEach(([label], i) => ui.button('sticker_' + i, card(13 + i * 88, 503, 82, 39), label,
      () => this.sticker = i, i === this.sticker ? PAL.mint : PAL.paper, 12));
    ui.text('每张卡每人一条，留言后双方可看合影', MID, 563, 12, PAL.ink2);
    ui.button('visitLeave', card(60, 581, 255, 42), '留言并合影', () => {
      const token = this.viewing;
      void this.request(api => api.leaveVisit(token, this.sticker, doll), note => {
        this.mode = 'photo'; this.photo = note;
        if (this.incoming === token) this.incoming = '';
        ui.cheer();
      });
    }, PAL.blush);
  }

  private board(ui: JournalUI): void {
    const note = this.photo ?? this.notes[this.cursor];
    if (note) {
      ui.note(card(26, 96, 323, 326));
      ui.scene('strawberry', card(38, 108, 299, 230));
      ui.sprite('voyage/' + STICKERS[note.sticker][1], MID, 173, 66);
      ui.face(note.host, 125, 260, 103, true);
      ui.face(note.guest, 249, 260, 103, true);
      ui.text(STICKERS[note.sticker][0], MID, 364, 18);
      const d = new Date(note.at);
      ui.text((d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日  ·  ' + ITEMS[note.host].name + ' × ' + ITEMS[note.guest].name, MID, 396, 12, PAL.ink2);
    } else {
      ui.sprite('voyage/mail', MID, 248, 104);
      ui.text('还没有收到朋友的贴纸', MID, 361, 16);
    }
    if (this.mode === 'photo') {
      ui.text('你和岛主的合影已贴进留言板', MID, 464, 15, PAL.timeInk);
      ui.button('visitDone', card(74, 523, 227, 43), '返回串门页', () => this.reset(), PAL.mint);
      return;
    }
    ui.text('留言板  ' + (note ? this.cursor + 1 : 0) + ' / ' + this.notes.length, MID, 466);
    if (this.cursor > 0) ui.button('visitNewer', card(21, 445, 96, 40), '上一张', () => this.cursor--);
    if (this.cursor + 1 < this.notes.length) ui.button('visitOlder', card(258, 445, 96, 40), '下一张', () => this.cursor++);
    ui.text('保留最近 20 张合影', MID, 520, 12, PAL.ink2);
    if (this.expires) ui.button('visitRevoke', card(68, 547, 239, 42), '收回当前邀请卡', () => {
      void this.request(api => api.closeVisit(), () => {
        this.own = ''; this.expires = 0; this.status = '邀请已收回，合影仍保留';
      });
    }, PAL.butter);
  }

  draw(ui: JournalUI): void {
    if (this.mode === 'board' || this.mode === 'photo') this.board(ui);
    else if (this.mode === 'guest') this.guest(ui);
    else {
      const scene = this.scene ?? this.sceneOfMine();
      this.landscape(ui, scene);
      if (this.mode === 'create') {
        ui.text('持卡人均可查看上面的岛景和团子', MID, 432, 14);
        ui.text('有效 72 小时，生成新卡会让旧卡失效', MID, 460, 12, PAL.ink2);
        ui.text('可在留言板收回，最多接收 20 条贴纸', MID, 482, 12, PAL.ink2);
        if (!this.own) {
          ui.button('visitCreate', card(55, 514, 265, 46), '生成邀请卡', () => {
            void this.request(api => api.createVisit(scene), result => {
              this.own = result.token; this.expires = result.expires;
            });
          }, PAL.mint);
        } else ui.button('visitSend', card(55, 514, 265, 46), '选择微信好友', () => this.onShare?.(this.own), PAL.blush);
        ui.button('visitCancel', card(97, 578, 181, 40), '返回', () => this.reset());
      } else if (!this.service) {
        ui.text('我的小岛预览', MID, 450, 18);
        ui.text('微信小游戏内可邀请好友来访、互送贴纸', MID, 484, 13, PAL.ink2);
        ui.text('串门服务当前未连接', MID, 515, 12, PAL.ink2);
      } else {
        ui.text('我的岛景  ·  ' + scene.dolls.length + ' 位迎宾伙伴', MID, 433, 14);
        if (this.incoming) {
          ui.button('visitRead', card(27, 458, 221, 45), '打开好友的邀请卡', () => {
            const token = this.incoming;
            void this.request(api => api.readVisit(token), result => {
              this.viewing = token; this.scene = result; this.mode = 'guest'; this.guestIndex = this.sticker = 0;
            });
          }, PAL.butter);
          ui.button('visitIgnore', card(256, 458, 91, 45), '忽略', () => {
            this.incoming = ''; this.status = '';
          });
        }
        ui.button('visitMake', card(26, 523, 155, 44), '邀请来访', () => {
          this.mode = 'create'; this.scene = this.sceneOfMine(); this.own = ''; this.status = '';
        }, PAL.blush);
        ui.button('visitBoard', card(192, 523, 155, 44), '我的留言板', () => {
          void this.request(api => api.myVisits(), r => {
            this.notes = r.notes; this.cursor = 0; this.expires = r.expires; this.mode = 'board';
          });
        }, PAL.mint);
        ui.text('只在你主动生成邀请卡后展示岛景', MID, 598, 12, PAL.ink2);
      }
    }
    if (this.busy) {
      for (const key of Object.keys(ui.controls)) if (key !== 'gardenBack') delete ui.controls[key];
    }
    if (this.status) ui.text(this.status, MID, 644, 12, PAL.scoreInk);
  }
}
