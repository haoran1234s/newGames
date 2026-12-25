import { GARDEN, GARDEN_ZONE_IDS } from '../core/game-core';
import type { ClawGame, GardenZoneId, KVStorage } from '../core/game-core';
import { GardenLife, GUEST_TRUST, LIFE_GUESTS } from '../core/garden-life';
import type { Visit } from '../core/garden-life';
import type { Ctx2D } from './ctx2d';
import type { GardenKit } from './garden-view';
import { JournalUI, MID, card } from './journal-ui';
import { gardenPanel } from './garden-skin';
import { PAL } from './theme';
import { REDUCED } from './ease';
import { ResidentBook } from './resident-book';
import { IslandStyle } from './island-style';
import { IslandVisits } from './island-visits';
import { IslandPlay } from '../core/island-play';
import { DessertStudio, TOP } from './dessert-studio';
import { ForestSearch, FINDS } from './forest-search';
import { IslandFriends } from './island-friends';

type Page = 'home' | 'visit' | 'album' | 'residents' | 'style' | 'social' | 'dessert' | 'forest' | 'friends' | 'wish';
const TITLES: Record<Page, string> = {
  home: '小岛日记', visit: '神秘访客', album: '访客相册', residents: '居民手册', style: '小岛装修',
  social: '好友串门', dessert: '甜品工坊', forest: '森林寻宝', friends: '团子伙伴', wish: '心愿邮局',
};

export class IslandJournal {
  readonly life: GardenLife;
  private readonly residents: ResidentBook;
  private readonly style: IslandStyle;
  readonly social: IslandVisits;
  readonly play: IslandPlay;
  private readonly dessert: DessertStudio;
  private readonly forest: ForestSearch;
  private readonly friends: IslandFriends;
  private returnPage?: 'friends' | 'wish';
  private page: Page | null = null;
  private event?: Visit;
  private photoIndex = 0;
  private time = 0;
  private hint = '';
  private top = 0;
  private compact = false;

  constructor(private readonly ctx: Ctx2D, readonly kit: GardenKit, readonly game: ClawGame, storage: KVStorage,
    private readonly goWorkshop: () => void) {
    this.life = new GardenLife(storage, () => game.dailyRec.day);
    this.residents = new ResidentBook(game);
    this.style = new IslandStyle(this.life, () => this.open());
    this.social = new IslandVisits(game, this.life);
    this.play = new IslandPlay(storage, () => game.dailyRec.day);
    this.dessert = new DessertStudio(this.play, game, topping => this.life.fulfill(this.event!.day, 'dessert', topping));
    this.forest = new ForestSearch(this.play, game, index => this.life.fulfill(this.event!.day, 'forest', index));
    this.friends = new IslandFriends(game, this.play);
  }

  get active(): boolean { return this.page !== null; }
  get pending(): boolean { return this.life.pending || this.social.pending; }
  get controls() { return this.layout(false).controls; }
  get state() {
    const v = this.event;
    return { page: this.page, event: v && { zone: v.zone, day: v.day, solved: v.solved, photographed: v.photographed },
      guests: this.life.guests, photos: this.life.photos.length, social: this.social.state, wish: this.life.wish,
      recipes: this.play.recipes.length, treasures: this.play.treasures.length, pairs: this.play.pairs.length };
  }

  private readVisit(): Visit {
    return this.life.visit(GARDEN_ZONE_IDS.filter(id => this.game.gardenZone(id).open));
  }

  open(page: 'home' | 'dessert' | 'forest' | 'residents' | 'social' | 'visit' | 'wish' = 'home'): void {
    this.returnPage = undefined;
    this.social.reset();
    this.event = this.readVisit();
    this.residents.reset();
    this.hint = '';
    this.page = page;
    if (page === 'dessert') this.dessert.open();
    if (page === 'forest') this.forest.open(this.game.gardenResidents.slice(0, 2).map(r => r.key));
  }

  close(): void { this.social.reset(); this.page = null; }

  update(dt: number): void {
    this.time += dt;
    if (this.event && this.event.day !== this.game.dailyRec.day) {
      this.event = this.readVisit();
      this.hint = '';
      this.friends.newDay();
      this.dessert.newDay();
      this.forest.newDay();
    }
  }

  touch(x: number, y: number): void {
    if (this.event && this.event.day !== this.game.dailyRec.day) { this.update(0); return; }
    this.layout(false).tap(x, y);
  }
  draw(top: number, compact: boolean): void {
    this.top = top; this.compact = compact;
    this.layout(true);
  }

  private layout(paint: boolean): JournalUI {
    const ui = new JournalUI(this.ctx, this.kit, paint, this.time);
    const page = this.page;
    if (!page) return ui;
    ui.title(TITLES[page], this.game.dailyRec.day.slice(5).replace('-', ' 月 ') + ' 日', this.top, this.compact, () => {
      if (page === 'residents' && this.residents.back()) return;
      if (page === 'social' && this.social.back()) return;
      if (page === 'dessert' && this.dessert.back()) return;
      if (page === 'friends' && this.friends.back()) return;
      if (this.returnPage) {
        this.page = this.returnPage; this.returnPage = undefined;
        if (this.page === 'friends') this.friends.open(page === 'dessert' ? this.dessert.tastingTeam : undefined);
        return;
      }
      if (page === 'home') this.close();
      else this.open();
    });
    if (page === 'home') this.home(ui);
    if (page === 'visit') this.visit(ui);
    if (page === 'wish') this.wishes(ui);
    if (page === 'album') this.album(ui);
    if (page === 'residents') {
      this.residents.draw(ui);
      if (!this.game.gardenResidents.length) this.welcome(ui);
    }
    if (page === 'style') this.style.draw(ui);
    if (page === 'social') this.social.draw(ui);
    if (page === 'dessert') this.dessert.draw(ui);
    if (page === 'forest') this.forest.draw(ui);
    if (page === 'friends') {
      this.friends.draw(ui, where => {
        this.page = where; this.returnPage = 'friends';
        const keys = this.friends.team().map(r => r.key);
        if (where === 'forest') this.forest.open(keys);
        else this.dessert.open(keys);
      });
      if (this.game.gardenResidents.length < 2) this.welcome(ui);
    }
    if (page === 'dessert' || page === 'forest') {
      const wish = this.life.wish;
      if (wish.activity === page) ui.text(wish.done ? '今日心愿已完成  ·  邮票已收好' : this.wishText(),
        MID, page === 'dessert' ? 648 : 73, 11, PAL.timeInk);
    }
    return ui;
  }

  private welcome(ui: JournalUI): void {
    const { slots, basket } = this.game.gardenBoard;
    const ready = slots.some(Boolean);
    const available = ready || basket.length > 0;
    ui.text(ready ? '点棋盘上的团子，选择园区入住' : available ? '先点篮子，再点棋盘上的团子' :
      '工坊暂时没有团子，吉祥物在等你', MID, 489, 14);
    const dessert = () => this.open('dessert');
    ui.button('welcomeStart', card(43, 519, 289, 48), available ? '去工坊安排入住' : '和吉祥物做甜品',
      available ? this.goWorkshop : dessert, PAL.blush, 16);
    ui.button('welcomePlay', card(66, 583, 243, 43), available ? '先和吉祥物做甜品' : '和吉祥物去寻宝',
      available ? dessert : () => this.open('forest'), PAL.mint);
  }

  private home(ui: JournalUI): void {
    const v = this.event!;
    const hero = card(13, 83, 349, 170);
    ui.note(hero);
    ui.region('lifeVisit', hero, '今日访客', () => { this.page = 'visit'; });
    ui.scene(v.zone, card(23, 94, 132, 148), this.game.gardenZone(v.zone).facilities);
    if (v.solved) ui.face(v.id, 88, 183, 69, true);
    else if (ui.paint) {
      gardenPanel(ui.ctx, card(59, 146, 58, 58), '#F7E8FF', 29);
      ui.text('?', 88, 175, 34, '#855594');
    }
    ui.text(GARDEN.zones[v.zone].name + '  ·  今日访客', 254, 115, 12, PAL.timeInk);
    ui.text(v.title, 254, 148, 17);
    ui.text(v.photographed ? v.name + '  ·  已留影' : '有位朋友等你来看看', 254, 176, 12, PAL.ink2);
    if (ui.paint) gardenPanel(ui.ctx, card(178, 194, 151, 36), PAL.blush, 18);
    ui.text(v.photographed ? '回看故事  ›' : '去看看  ›', 254, 212, 15);
    this.tile(ui, 0, 'lifeAlbum', '访客相册', this.life.photos.length + ' 张回忆', 'mail', 'album');
    this.tile(ui, 1, 'lifeResidents', '居民手册', this.game.gardenResidents.length + ' 位居民', 'flag', 'residents');
    this.tile(ui, 2, 'lifeStyle', '小岛装修', '主题与小摆件', 'bloom', 'style');
    this.tile(ui, 3, 'lifeSocial', '好友串门', this.social.pending ? '收到邀请卡' : '贴纸与合影', 'plane', 'social');
    this.tile(ui, 4, 'lifeDessert', '甜品工坊', '食谱 ' + this.play.recipes.length + ' / 27', 'cake', 'dessert');
    this.tile(ui, 5, 'lifeForest', '森林寻宝', '宝物 ' + this.play.treasures.length + ' / 6', 'key', 'forest');
    const row = card(14, 534, 347, 68);
    ui.region('lifeFriends', row, '团子伙伴', () => { this.friends.open(); this.page = 'friends'; });
    if (ui.paint) gardenPanel(ui.ctx, row, '#FFEBE3', 16);
    const team = this.friends.team();
    ui.face(team[0]?.doll.id ?? 'cat', 52, 569, 44);
    ui.face(team[1]?.doll.id ?? 'rabbit', 88, 569, 44);
    ui.sprite('fx/heart', 69, 551, 17);
    ui.text('团子伙伴', 129, 556, 16, PAL.ink, 'left');
    ui.text('野餐、试吃、寻宝  ·  ' + this.play.pairs.length + ' 对伙伴', 129, 580, 12, PAL.ink2, 'left');
    ui.text('›', 339, 567, 24);
    ui.button('lifeWish', card(14, 614, 347, 41), this.life.wish.done ?
      '今日邮票已收好  ·  翻开心愿册  ›' : this.wishText() + '  ›', () => this.page = 'wish', PAL.butter, 13);
  }

  private wishText(): string {
    const { activity, target } = this.life.wish;
    return '今日心愿  ·  ' + (activity === 'dessert' ? '做一份' + TOP[target] + '甜品' : '在森林找到' + FINDS[target][1]);
  }

  private wishes(ui: JournalUI): void {
    const v = this.event!, { activity, target, done } = this.life.wish;
    const baking = activity === 'dessert';
    ui.note(card(15, 85, 345, 221));
    ui.face(v.id, 137, 166, 96, done);
    ui.sprite('voyage/' + (baking ? 'cake' : FINDS[target][0]), 246, 162, 75);
    ui.text(this.wishText(), MID, 241, 16);
    ui.text(done ? v.name + '寄来了今天的纪念邮票' : '完成就有纪念邮票，不消耗金币', MID, 274, 13, PAL.timeInk);
    ui.button('wishGo', card(39, 323, 297, 47), done ? '去看今天的访客故事' : baking ? '去甜品工坊' : '去森林寻宝', () => {
      if (done) { this.page = 'visit'; return; }
      this.open(activity); this.returnPage = 'wish';
    }, PAL.blush, 16);
    ui.note(card(15, 390, 345, 250));
    ui.text('心愿邮票  ·  最近 14 天的收藏', MID, 421, 15);
    const days = this.life.wishDays;
    for (let i = 0; i < 14; i++) {
      const x = 49 + i % 7 * 46, y = 468 + Math.floor(i / 7) * 66;
      if (ui.paint) gardenPanel(ui.ctx, card(x - 19, y - 23, 38, 55), days[i] ? '#FFEDC5' : '#F7EAD7', 7);
      if (days[i]) {
        ui.sprite('voyage/' + (Math.floor(Date.parse(days[i]) / 86400000) % 2 ? 'cake' : 'key'), x, y - 4, 29);
        ui.text(days[i].slice(5).replace('-', '.'), x, y + 20, 10);
      } else ui.text('·', x, y + 3, 19, PAL.ink2);
    }
    const mementos = [this.game.gardenResidents.length, this.play.recipes.length, this.play.treasures.length];
    ['入住纪念', '初次烘焙', '林间发现'].forEach((title, i) => {
      const x = 78 + i * 110;
      if (mementos[i]) ui.sprite('voyage/' + ['flag', 'cake', 'key'][i], x, 589, 30);
      else ui.text('?', x, 589, 17, PAL.ink2);
      ui.text(title, x, 617, 12, mementos[i] ? PAL.timeInk : PAL.ink2);
    });
  }

  private tile(ui: JournalUI, i: number, key: string, name: string, sub: string, icon: string, page: Page): void {
    const b = card(14 + i % 2 * 178, 268 + Math.floor(i / 2) * 88, 169, 76);
    ui.region(key, b, name, () => {
      this.photoIndex = 0;
      if (page === 'dessert' || page === 'forest' || page === 'residents') { this.open(page); return; }
      this.page = page;
      if (page === 'style') this.style.open();
    });
    if (!ui.paint) return;
    gardenPanel(ui.ctx, b, ['#FFF5D9','#E1F5EC','#FFEBE5','#F0EAFB'][i % 4], 15);
    ui.sprite('voyage/' + icon, b.x + 31, b.y + 37, 43);
    ui.text(name, b.x + 61, b.y + 26, 15, PAL.ink, 'left');
    ui.text(sub, b.x + 61, b.y + 51, 11, PAL.ink2, 'left');
  }

  private portrait(ui: JournalUI, v: Visit, album: boolean): void {
    ui.note(card(28, 88, 319, 337));
    ui.scene(v.zone, card(38, 98, 299, 259), v.zone === 'apartment' ? [] : [v.zone === 'strawberry' ? v.scene % 3 : 0]);
    const symbol = {
      strawberry: ['bloom', 'flag', 'sprout'], dessert: ['cake', 'snow', 'jelly'], apartment: ['notes', 'star', 'mail'],
      mushroom: ['lantern', 'bud', 'plane'], spring: ['pearl', 'shell', 'honey'],
    }[v.zone][v.scene % 3];
    ui.sprite('voyage/' + symbol, 100, 173, 56);
    const y = 278 + (album || REDUCED ? 0 : Math.sin(this.time * 2.4) * 4);
    ui.face(v.id, MID, y, 115, v.solved);
    ui.sprite('voyage/' + ({ strawberry: 'bloom', dessert: 'cake', spring: 'pearl', apartment: 'star', mushroom: 'sprout' })[v.zone],
      MID + 36, y - 45, 39);
    ui.text(v.title, MID, 377, 17);
    ui.text(v.day + '   ·   ' + GARDEN.zones[v.zone].name + (v.scene >= 3 ? '   ·   连载 ' + (v.scene - 2) + '/3' : ''), MID, 403, 12, PAL.ink2);
  }

  private visit(ui: JournalUI): void {
    const v = this.event!;
    this.portrait(ui, v, false);
    ui.text(v.solved ? v.name : '你会怎么做？', MID, 458, 18);
    ui.text(v.solved ? v.story : v.clue, MID, 489, 14);
    if (!v.solved) {
      ui.text(this.hint, MID, 521, 12, PAL.timeInk);
      v.choices.forEach((choice, i) => ui.button('lifeChoice' + i, card(16 + i * 175, 550, 167, 48), choice, () => {
        const ok = this.life.answer(v, i);
        this.event = this.readVisit();
        this.hint = ok ? '' : v.hint;
        if (ok) ui.cheer();
      }, i ? PAL.butter : PAL.mint));
    } else {
      const preview = v.photographed && v.trust === 1 ? '明天' + v.name + '还会来，再拍一张就能邀请常住' :
        v.photographed && (v.scene === 3 || v.scene === 4) ? '明天继续  ·  ' + v.title.split(' · ')[0] + ' 第 ' + (v.scene - 1) + ' 话' : '';
      ui.text(preview || this.trustText(v), MID, 521, 13, PAL.timeInk);
      if (!v.photographed) ui.button('lifePhoto', card(44, 549, 287, 49), '拍照留念', () => {
        if (this.life.photo(v)) ui.cheer();
        this.event = this.readVisit();
      }, PAL.blush, 17);
      else if (!v.invited && v.trust >= GUEST_TRUST) this.inviteButton(ui, v, 549);
      else ui.button('lifePhotos', card(44, 549, 287, 49), '翻开访客相册', () => {
        this.page = 'album'; this.photoIndex = 0;
      }, PAL.mint);
    }
    ui.button('lifeHome', card(100, 611, 175, 36), '返回小岛日记', () => this.open(), PAL.paper, 13);
  }

  private trustText(v: Visit): string {
    return v.invited ? '已成为常住嘉宾' : '信任 ' + v.trust + '/' + GUEST_TRUST + '  ·  拍两次照片可邀请常住';
  }

  private inviteButton(ui: JournalUI, v: Visit, y: number): void {
    ui.button('lifeInvite', card(44, y, 287, 45), '邀请' + v.name + '常住', () => {
      if (this.life.invite(v.id)) ui.cheer();
      this.event = this.readVisit();
    }, PAL.blush, 16);
  }

  private album(ui: JournalUI): void {
    const photos = this.life.photos;
    const v = photos[this.photoIndex];
    if (!v) {
      ui.scene('strawberry', card(40, 110, 295, 255));
      ui.face('rabbit', MID, 279, 90);
      ui.text('相册等着第一张照片', MID, 411, 19);
      ui.button('lifeVisit', card(59, 478, 257, 47), '去见今日访客', () => { this.page = 'visit'; }, PAL.blush);
      return;
    }
    this.portrait(ui, v, true);
    ui.text(v.name + '   ·   ' + (this.photoIndex + 1) + ' / ' + photos.length, MID, 449, 16);
    ui.text(v.story, MID, 479, 13);
    ui.text(this.trustText(v), MID, 510, 12, PAL.timeInk);
    if (!v.invited && v.trust >= GUEST_TRUST) this.inviteButton(ui, v, 533);
    if (this.photoIndex) ui.button('lifeNewer', card(24, 598, 133, 43), '上一张', () => this.photoIndex--);
    if (this.photoIndex + 1 < photos.length) ui.button('lifeOlder', card(218, 598, 133, 43), '下一张', () => this.photoIndex++);
  }

  guest(zone: GardenZoneId): void {
    const guest = LIFE_GUESTS[zone];
    if (!this.life.guests.includes(guest.id)) return;
    const ui = new JournalUI(this.ctx, this.kit, true, 0);
    const x = zone === 'dessert' ? 188 : zone === 'apartment' ? 44 : 43;
    ui.face(guest.id, x, 134, 38, true);
    ui.text('嘉宾', x, 155, 10, PAL.ink);
  }
}
