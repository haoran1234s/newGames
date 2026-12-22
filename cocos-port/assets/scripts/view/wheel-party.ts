import { ITEMS } from '../core/game-core';
import type { DollId, KVStorage } from '../core/game-core';
import { GardenWheel, WHEEL_BOOK_KEY, readWheelBook, recordWheel } from '../core/garden-wheel';
import type { Ctx2D } from './ctx2d';
import type { GardenKit } from './garden-view';
import type { WheelInvite } from './share-card';
import { gardenAwning, gardenNote, gardenPanel } from './garden-skin';
import { drawWheelStage, wheelSeat } from './wheel-stage';
import { facilityIcon } from './garden-postcards';
import { PAL } from './theme';
import { REDUCED } from './ease';

interface Button { x: number; y: number; w: number; h: number; label: string }
const ENTRY = { x: 151, y: 147, w: 78, h: 59, label: '摩天轮同游' };
const BACK = { x: 10, y: 22, w: 34, h: 34, label: '返回小岛' };
const UNDO = { x: 12, y: 599, w: 99, h: 45, label: '撤回' };
const RESET = { x: 119, y: 599, w: 107, h: 45, label: '重新排座' };
const HINT = { x: 234, y: 599, w: 129, h: 45, label: '给我提示' };
const AGAIN = { x: 12, y: 592, w: 105, h: 46, label: '再排一次' };
const PRACTICE = { x: 124, y: 592, w: 106, h: 46, label: '换题练习' };
const SHARE = { x: 237, y: 592, w: 126, h: 46, label: '邀好友来排' };
const ALBUM = { x: 265, y: 73, w: 94, h: 23, label: '纪念册' };
const THEMES = [
  { name: '草莓晴空', cost: 0, color: '#BEECE5' },
  { name: '蜜糖黄昏', cost: 1, color: '#FFDC9A' },
  { name: '星光夜场', cost: 3, color: '#D3C4FC' },
];
const STAMPS: DollId[] = ['cat', 'rabbit', 'bear', 'strawberry', 'sheep', 'pig', 'unicorn'];
const THEME_BUTTONS = THEMES.map(({ name }, i) => ({ x: 12 + 118 * i, y: 524, w: 115, h: 54, label: name }));
const MID = 187.5;
const nameOf = (id: DollId) => ITEMS[id].name.replace(/团子$/, '');

/** 交换座位只作用于同游画面。好友的自报步数只用来对比，不参与解题或发章。 */
export class WheelParty {
  private round: GardenWheel | null = null;
  private practice = 0;
  private album = false;
  private selected = -1;
  private hint: readonly number[] | null = null;
  private animation: { a: number; b: number; progress: number } | null = null;
  private elapsed = 0;
  private theme = -1;
  private rival: WheelInvite | null = null;
  private note = '';
  private raw?: string | null;
  private book = readWheelBook(null);
  private pending: WheelInvite | null = null;
  onShare?: (result: WheelInvite) => void;

  constructor(private readonly ctx: Ctx2D, private readonly kit: GardenKit, private readonly storage: KVStorage,
    private readonly today: () => string) {}

  get active(): boolean { return !!this.round; }
  get result(): WheelInvite | null {
    const w = this.round;
    return w?.done && !this.practice && w.day === this.today() ? { day: w.day, moves: w.moves } : null;
  }

  get state() {
    const w = this.round;
    if (!w) return null;
    return { mode: this.album ? 'album' : w.done ? 'result' : 'play', day: w.day, practice: this.practice,
      seats: [...w.seats], moves: w.moves,
      selected: this.selected, hint: this.hint, wishes: w.wishes.map((wish, i) => ({ ...wish, met: w.satisfied(i) })),
      busy: !!this.animation, theme: this.theme, stamps: this.book.stamps.length,
      best: this.book.best[w.day] ?? null, rival: this.practice ? null : this.rival?.moves ?? null };
  }

  private refresh(): void {
    const raw = this.storage.getItem(WHEEL_BOOK_KEY);
    if (raw === this.raw) return;
    this.raw = raw;
    this.book = readWheelBook(raw);
    if (this.theme < 0 || THEMES[this.theme].cost > this.book.stamps.length) {
      this.theme = this.book.stamps.length >= 3 ? 2 : this.book.stamps.length ? 1 : 0;
    }
  }

  get entry(): Button {
    return this.pending ? { ...ENTRY, label: '好友邀约' } : ENTRY;
  }

  /** 收到邀请时仅更新岛上入口，既不抢占当前场景，也不覆盖正在排的座位。 */
  invite(invite: WheelInvite): void { this.pending = invite; }

  open(): void {
    this.refresh();
    this.rival = this.pending;
    this.pending = null;
    this.start(0);
  }

  private start(practice: number): void {
    const day = this.today();
    this.practice = practice;
    this.round = new GardenWheel(day, practice);
    this.note = '';
    if (this.rival && this.rival.day !== day) {
      this.rival = null;
      this.note = '原来的邀约已过期，今天有新心愿';
    }
    this.selected = -1;
    this.hint = this.animation = null;
    this.album = false;
    this.elapsed = 0;
  }

  close(): void {
    this.round = null;
    this.rival = null;
    this.album = false;
  }

  private finish(w: GardenWheel): void {
    if (this.practice) {
      this.note = '练习完成，不计入每日成绩';
      this.kit.sfx.play('gardenPlace');
      return;
    }
    this.refresh();
    const old = this.book;
    const next = recordWheel(old, w.day, w.moves);
    const earned = !old.stamps.includes(w.day);
    this.note = earned ? '今天的纪念章到手啦！' : '今天已盖章，明天再来吧';
    try {
      const raw = JSON.stringify(next);
      if (this.raw !== raw) this.storage.setItem(WHEEL_BOOK_KEY, raw);
      this.raw = raw;
      this.book = next;
      if (next.stamps.length > old.stamps.length) {
        const unlock = THEMES.findIndex(t => t.cost === next.stamps.length);
        if (unlock >= 0) {
          this.theme = unlock;
          this.note = '盖章成功！解锁「' + THEMES[unlock].name + '」';
        } else if (next.stamps.length === STAMPS.length) this.note = '集齐七枚，获得同游皇冠！';
      }
    } catch { this.note = '本次成绩暂未保存'; }
    this.kit.sfx.play('sticker');
    if (!REDUCED) this.kit.burst(MID, 266, [PAL.coral, PAL.gold, PAL.mintSpark], 24, 'star', 145);
  }

  update(dt: number): void {
    if (!this.round) return;
    this.elapsed += dt;
    if (this.animation) {
      this.animation.progress += dt / .32;
      if (this.animation.progress >= 1) this.animation = null;
    }
    if (this.album || this.round.done) this.refresh();
  }

  get controls(): Record<string, Button> {
    const w = this.round;
    if (!w) return { gardenWheel: this.entry };
    const buttons: Record<string, Button> = { gardenBack: this.album ? { ...BACK, label: '返回同游' } : BACK,
      wheelAlbum: this.album ? { ...ALBUM, label: '返回同游' } : ALBUM };
    if (this.album) {
      THEME_BUTTONS.forEach((b, i) => { buttons['wheelTheme' + i] = b; });
      buttons.wheelReturn = { x: 56, y: 596, w: 263, h: 45, label: '返回同游' };
    } else if (w.done) {
      buttons.wheelAgain = AGAIN;
      buttons.wheelPractice = PRACTICE;
      if (this.result) buttons.wheelShare = SHARE;
      else buttons.wheelDaily = { ...SHARE, label: '今日同游' };
    } else {
      w.seats.forEach((id, i) => {
        const { x, y } = wheelSeat(i);
        buttons['wheelSeat' + i] = { x: x - 36, y: y - 31, w: 72, h: 71, label: (i + 1) + '号 · ' + nameOf(id) };
      });
      if (w.canUndo) buttons.wheelUndo = UNDO;
      buttons.wheelReset = RESET;
      buttons.wheelHint = HINT;
    }
    return buttons;
  }

  touch(x: number, y: number): void {
    const w = this.round;
    if (!w) return;
    const buttons = this.controls;
    const key = Object.keys(buttons).find(k => {
      const b = buttons[k];
      return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    });
    if (!key) return;
    const b = buttons[key];
    this.kit.pressBtn(key, b.x + b.w / 2, b.y + b.h / 2, key.startsWith('wheelSeat'));
    if (key === 'gardenBack') { if (this.album) this.album = false; else this.close(); }
    else if (key === 'wheelReturn' || key === 'wheelAlbum') this.album = !this.album;
    else if (key === 'wheelReset' || key === 'wheelAgain') this.start(this.practice);
    else if (key === 'wheelPractice') this.start(this.practice + 1);
    else if (key === 'wheelDaily') this.start(0);
    else if (key === 'wheelShare') {
      const result = this.result;
      if (!result) this.start(0);
      else if (this.onShare) this.onShare(result);
      else this.kit.showToast('暂时无法分享');
    } else if (key.startsWith('wheelTheme')) {
      const i = Number(key.slice(-1));
      const need = THEMES[i].cost - this.book.stamps.length;
      if (need > 0) this.kit.showToast('再集 ' + need + ' 枚纪念章解锁' + THEMES[i].name);
      else this.theme = i;
    } else if (key === 'wheelUndo') {
      w.undo(); this.selected = -1; this.hint = this.animation = null; this.note = '';
    } else if (key === 'wheelHint') {
      this.hint = w.hint(); this.selected = -1; this.note = '';
    } else if (key.startsWith('wheelSeat')) {
      const i = Number(key.slice(-1)), from = this.selected;
      this.animation = null;
      this.note = '';
      if (from < 0 || from === i) {
        this.selected = from === i ? -1 : i;
        if (!this.hint?.includes(i)) this.hint = null;
        this.kit.sfx.play('gardenPlace');
      } else if (w.swap(from, i)) {
        this.selected = -1; this.hint = null;
        if (!REDUCED) this.animation = { a: from, b: i, progress: 0 };
        if (w.done) this.finish(w);
        else this.kit.sfx.play('boing');
      }
    }
  }

  private text(s: string, x: number, y: number, size: number, color: string = PAL.ink): void {
    this.kit.label(s, x, y, { size, weight: 900, color });
  }

  private button(b: Button, color: string, size = 15): void {
    gardenPanel(this.ctx, b, color, b.h / 2);
    this.text(b.label, b.x + b.w / 2, b.y + b.h / 2, size);
  }

  private face(id: DollId, x: number, y: number, size: number): void {
    this.ctx.save(); this.ctx.translate(x, y);
    this.kit.drawDoll({ typeId: id, r: 20, blink: this.elapsed, fit: size }, 'normal', 'dolls');
    this.ctx.restore();
  }

  drawEntry(): void {
    const b = this.entry;
    const cx = b.x + b.w / 2;
    this.ctx.drawStaticGraphics('wheel-entry-' + b.label, () => {
      gardenPanel(this.ctx, {x: cx - 22, y: b.y, w: 44, h: 45}, '#FFFBED', 22);
      facilityIcon(this.ctx, 'strawberry', 1, cx, b.y + 20, 34);
      gardenPanel(this.ctx, {x: b.x, y: b.y + 36, w: b.w, h: 22}, this.pending ? PAL.butter : '#FFA3B1', 11);
    });
    this.text(b.label, cx, b.y + 47, 12);
  }

  private albumStrip(): void {
    const n = this.book.stamps.length;
    gardenNote(this.ctx, { x: 12, y: 432, w: 351, h: 78 });
    this.kit.washiTape(41, 433, 38, 9, -.16, PAL.mintSpark);
    this.text('纪念章  ' + n + '/7', 77, 451, 13);
    const hint = n === 7 ? '同游皇冠已获得' : n < 1 ? '首枚解锁蜜糖黄昏' : n < 3 ? '集 3 枚开星光夜场' : '集 7 枚获同游皇冠';
    this.text(hint, 263, 451, 12, PAL.timeInk);
    STAMPS.forEach((id, i) => {
      const x = MID + (i - 3) * 46;
      gardenPanel(this.ctx, { x: x - 16, y: 464, w: 32, h: 32 }, i < n ? '#FFDEC4' : '#F5E7D3', 16, 1);
      if (i < n) this.face(id, x, 480, 27);
      else this.text(String(i + 1), x, 480, 12, PAL.ink2);
    });
  }

  private drawWishes(w: GardenWheel): void {
    const met = w.wishes.filter((_, i) => w.satisfied(i)).length;
    const hint = this.hint;
    const instruction = this.note || (this.selected >= 0
      ? '选中' + nameOf(w.seats[this.selected]) + '，再点一位交换'
      : hint ? '试着交换 ' + (hint[0] + 1) + ' 号和 ' + (hint[1] + 1) + ' 号'
        : '点两只团子换座，满足全部心愿');
    this.text(instruction, MID, 420, 14, hint ? PAL.timeInk : PAL.ink);
    gardenNote(this.ctx, { x: 12, y: 438, w: 351, h: 149 });
    this.kit.washiTape(41, 439, 38, 9, -.16, PAL.mintSpark);
    this.text('同游心愿', 74, 458, 14);
    this.text('已满足 ' + met + '/3', 302, 458, 12, PAL.timeInk);
    w.wishes.forEach(({a, b, opposite}, i) => {
      const y = 486 + i * 36, ok = w.satisfied(i);
      if (ok) {
        this.ctx.roundRect(24, y - 16, 327, 32, 14);
        this.ctx.fillStyle = '#DBF4DE'; this.ctx.fill();
      }
      this.face(a, 45, y, 27); this.face(b, 205, y, 27);
      this.text(nameOf(a), 87, y, 14);
      this.text(opposite ? '面对面' : '挨着坐', 147, y, 13, opposite ? '#8E57A4' : '#AF553C');
      this.text(nameOf(b), 248, y, 14);
      this.text(ok ? '完成' : '待安排', 315, y, 12, ok ? PAL.timeInk : PAL.ink2);
    });
    this.button(UNDO, w.canUndo ? PAL.butter : PAL.track);
    this.button(RESET, PAL.paper); this.button(HINT, PAL.mint);
  }

  draw(top: number, compact: boolean): void {
    const w = this.round;
    if (!w) return;
    const { ctx, kit } = this;
    const rival = this.practice ? null : this.rival;
    const date = w.day.slice(5).replace('-', '.');
    gardenAwning(ctx, top, 110, compact ? 31 : 22);
    kit.drawRoundBtn(BACK, 'back', 'gardenBack');
    kit.label('摩天轮同游', MID, compact ? 31 : 22, { size: 22, weight: 900, outline: PAL.paper });
    this.text(this.practice ? '练习 ' + this.practice : date + ' · 同题', MID, compact ? 54 : 50, 12);
    drawWheelStage(ctx, kit, w, this.theme, this.elapsed, this.album ? -1 : this.selected,
      this.album ? null : this.hint, this.animation);
    if (this.book.stamps.length === 7) {
      ctx.save(); ctx.translate(261, 48); ctx.rotate(.18);
      ctx.beginPath(); ctx.moveTo(-10, -5); ctx.lineTo(-4, -1); ctx.lineTo(0, -9);
      ctx.lineTo(4, -1); ctx.lineTo(10, -5); ctx.lineTo(8, 5); ctx.closePath();
      kit.fillStroke(PAL.gold, 1.2); ctx.restore();
    }
    const best = this.practice ? undefined : this.book.best[w.day];
    this.text('已换座 ' + w.moves + ' 步', 64, 84, 14);
    this.text(rival ? '好友用了 ' + rival.moves + ' 步' : best ? '最佳 ' + best + ' 步' : '不限时', 193, 84, 13, PAL.timeInk);
    this.button(this.album ? { ...ALBUM, label: '返回同游' } : ALBUM, PAL.butter, 12);
    if (this.album) {
      this.text('每天解开同游心愿，盖一枚章，错过不清零', MID, 418, 12);
      this.albumStrip();
      THEME_BUTTONS.forEach((b, i) => {
        const { cost, color } = THEMES[i], locked = this.book.stamps.length < cost;
        gardenPanel(ctx, b, this.theme === i ? color : PAL.paper, 14);
        this.text(b.label, b.x + b.w / 2, b.y + 17, 13);
        this.text(locked ? cost + ' 枚章解锁' : this.theme === i ? '使用中' : '换上', b.x + b.w / 2, b.y + 37, 11,
          locked ? PAL.ink2 : '#32635C');
      });
      this.button(this.controls.wheelReturn, PAL.mint);
    } else if (w.done) {
      const verdict = rival ? (w.moves === rival.moves ? '和好友打成平手！' :
        w.moves < rival.moves ? '比好友少用了 ' + (rival.moves - w.moves) + ' 步！' : '好友少用了 ' + (w.moves - rival.moves) + ' 步')
        : '六位团子都坐好啦！';
      gardenNote(ctx, { x: 14, y: 417, w: 347, h: 157 });
      this.kit.washiTape(56, 418, 46, 10, -.15, PAL.mintSpark);
      this.text(verdict, MID, 447, 18);
      this.text(w.moves + ' 步', MID, 489, 32, PAL.scoreInk);
      this.text(!this.practice && w.day !== this.today() ? '按开局日期盖章，下一局换新题' : this.note, MID, 525, 14, PAL.timeInk);
      this.text((this.practice ? '练习 ' + this.practice : '最佳 ' + (best ?? w.moves) + ' 步') +
        '  ·  纪念章 ' + this.book.stamps.length + '/7', MID, 551, 12, PAL.ink2);
      this.button(AGAIN, PAL.paper, 14); this.button(PRACTICE, PAL.mint, 14);
      const buttons = this.controls;
      this.button(buttons.wheelShare ?? buttons.wheelDaily, PAL.blush, 14);
    } else this.drawWishes(w);
  }
}
