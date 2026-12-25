import { ITEMS } from '../core/game-core';
import type { DollId, KVStorage } from '../core/game-core';
import {
  GardenWheel, WHEEL_BOOK_KEY, readWheelBook, recordWheel, recordWheelDuel, recordWeeklyWheel, wheelDuelTally, wheelWeek,
} from '../core/garden-wheel';
import type { WheelBook } from '../core/garden-wheel';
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
const SHARE = { x: 237, y: 592, w: 126, h: 46, label: '分享最佳' };
// 第二行右侧留给微信高胶囊，两个常用入口都在安全区内。
const ALBUM = { x: 10, y: 67, w: 78, h: 31, label: '纪念册' };
const CLOSE_ALBUM = { ...ALBUM, label: '合上册子' };
const WEEK = { x: 96, y: 67, w: 94, h: 31, label: '每周挑战' };
const DAILY = { ...WEEK, label: '今日同游' };
const RETURN = { x: 56, y: 596, w: 263, h: 45, label: '返回同游' };
const INVITE_KEY = 'tt_wheel_invite_local';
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
  private dailyRound?: GardenWheel;
  private weeklyRound?: GardenWheel;
  private recap = false;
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
    private readonly today: () => string) {
    try {
      const invite = JSON.parse(storage.getItem(INVITE_KEY) || 'null');
      if (invite?.day === today() && Number.isInteger(invite.moves) && invite.moves >= 1 && invite.moves <= 999999) {
        this.rival = { day: invite.day, moves: invite.moves };
        this.refresh();
      }
    } catch { /* 本机旧邀约损坏仍可开始新题。 */ }
  }

  get active(): boolean { return !!this.round; }
  get result(): WheelInvite | null {
    const w = this.round;
    if (!w || w.week || this.practice || w.day !== this.today() || (!w.done && !this.recap)) return null;
    const moves = this.book.best[w.day] ?? w.moves;
    return moves > 0 ? { day: w.day, moves } : null;
  }

  private best(w: GardenWheel): number | undefined {
    return w.week ? this.book.weekly?.[w.week] : this.practice ? undefined : this.book.best[w.day];
  }

  get state() {
    const w = this.round;
    if (!w) return null;
    return { mode: this.album ? 'album' : w.done || this.recap ? 'result' : 'play', day: w.day, practice: this.practice,
      week: w.week ?? null, target: w.target && { ...w.target, met: w.targetMet }, assisted: w.assisted, recap: this.recap,
      seats: [...w.seats], moves: this.recap ? this.best(w) ?? w.moves : w.moves,
      selected: this.selected, hint: this.hint, wishes: w.wishes.map((wish, i) => ({ ...wish, met: w.satisfied(i) })),
      busy: !!this.animation, theme: this.theme, stamps: this.book.stamps.length,
      best: this.best(w) ?? null, rival: this.practice || w.week ? null : this.rival?.moves ?? null };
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
    const inviting = this.pending || (this.rival && this.rival.day === this.today() && !this.book.best[this.rival.day]);
    return inviting ? { ...ENTRY, label: '好友邀约' } : ENTRY;
  }

  /** 收到邀请时仅更新岛上入口，既不抢占当前场景，也不覆盖正在排的座位。 */
  invite(invite: WheelInvite): void {
    this.pending = invite;
    // 只记在当前设备，切出微信或误退后可继续对比，不写入云存档或排行榜。
    if (invite.day === this.today()) {
      try { this.storage.setItem(INVITE_KEY, JSON.stringify({ day: invite.day, moves: invite.moves })); }
      catch { /* 本地空间不足时保留本次会话的邀约。 */ }
    }
  }

  open(): void {
    this.refresh();
    this.rival = this.pending ?? this.rival;
    this.pending = null;
    this.start(0, true);
  }

  private start(mode: number | 'weekly', resume = false): void {
    const day = this.today();
    this.practice = mode === 'weekly' ? 0 : mode;
    const prior = mode === 'weekly' ? this.weeklyRound : this.dailyRound;
    const same = prior && (mode === 'weekly' ? prior.week === wheelWeek(day) : prior.day === day);
    const keep = resume && same && !prior.done;
    const w = this.round = keep ? prior : new GardenWheel(day, mode);
    if (mode === 'weekly') this.weeklyRound = w;
    else if (!this.practice) this.dailyRound = w;
    this.recap = resume && !!this.best(w) && !w.moves && !w.assisted;
    this.note = '';
    if (this.rival && this.rival.day !== day) {
      this.rival = null;
      this.note = '原来的邀约已过期，今天有新心愿';
    }
    // 当天已通关后才收到邀约，直接用当日最佳补记好友挑战。
    const best = this.book.best[day];
    if (this.recap && !w.week && best && this.rival?.day === day) this.saveBook(recordWheelDuel(this.book, day, best, this.rival.moves));
    this.selected = -1;
    this.hint = this.animation = null;
    this.album = false;
    this.elapsed = 0;
  }

  /** 写入手账，内容不变时跳过写存储；写入失败保留内存中的旧手账。 */
  private saveBook(next: WheelBook): void {
    const raw = JSON.stringify(next);
    if (this.raw === raw) return;
    try {
      this.storage.setItem(WHEEL_BOOK_KEY, raw);
      this.raw = raw;
      this.book = next;
    } catch { /* 本地空间不足时下次通关再补记。 */ }
  }

  close(): void {
    this.round = null;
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
    const scored = w.week ? recordWeeklyWheel(old, w.week, w.moves, !w.assisted) : recordWheel(old, w.day, w.moves, !w.assisted);
    // 带着当日好友邀约通关时，记一笔好友挑战；只用于纪念册对比。
    const next = !w.week && this.rival?.day === w.day ? recordWheelDuel(scored, w.day, w.moves, this.rival.moves) : scored;
    const earned = !old.stamps.includes(w.day);
    this.note = w.week ? (old.weekly?.[w.week] ? '本周已集票，每周一换新座次' : '本周挑战票已收入纪念册')
      : earned ? '今天的纪念章到手啦！' : '今天已盖章，明天再来吧';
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
    if (this.album || this.recap || this.round.done) this.refresh();
  }

  get controls(): Record<string, Button> {
    const w = this.round;
    if (!w) return { gardenWheel: this.entry };
    const buttons: Record<string, Button> = { gardenBack: this.album ? { ...BACK, label: '返回同游' } : BACK,
      wheelAlbum: this.album ? CLOSE_ALBUM : ALBUM };
    if (w.week || this.practice) buttons.wheelDaily = DAILY;
    else buttons.wheelWeekly = WEEK;
    if (this.album) {
      THEME_BUTTONS.forEach((b, i) => { buttons['wheelTheme' + i] = b; });
      buttons.wheelReturn = RETURN;
    } else if (w.done || this.recap) {
      buttons.wheelAgain = AGAIN;
      buttons.wheelPractice = PRACTICE;
      if (this.result) buttons.wheelShare = SHARE;
      else if (this.practice) buttons.wheelWeekly = { ...SHARE, label: WEEK.label };
      else if (w.week) buttons.wheelBook = { ...SHARE, label: '看纪念册' };
      else buttons.wheelDaily = { ...SHARE, label: DAILY.label };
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
    else if (key === 'wheelReturn' || key === 'wheelAlbum' || key === 'wheelBook') this.album = !this.album;
    else if (key === 'wheelReset' || key === 'wheelAgain') this.start(w.week ? 'weekly' : this.practice);
    else if (key === 'wheelPractice') this.start(this.practice + 1);
    else if (key === 'wheelDaily') this.start(0, !!w.week);
    else if (key === 'wheelWeekly') this.start('weekly', true);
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
      gardenPanel(this.ctx, {x: b.x, y: b.y + 36, w: b.w, h: 22}, b === ENTRY ? '#FFA3B1' : PAL.butter, 11);
    });
    this.text(b.label, cx, b.y + 47, 12);
  }

  private albumStrip(): void {
    const n = this.book.stamps.length;
    gardenNote(this.ctx, { x: 12, y: 113, w: 351, h: 282 });
    this.kit.washiTape(78, 115, 52, 12, -.12, PAL.mintSpark);
    this.text('独立完成 · 金星册', MID, 140, 17);
    this.text('当局不用提示完成每日题，收藏一颗金星', MID, 165, 12, PAL.ink2);
    this.tickets(this.book.solo ?? {}, false);
    this.text('每周挑战 · 同游票', MID, 275, 17);
    this.text('每周一换新座次，金星票记录无提示步数', MID, 299, 12, PAL.ink2);
    this.tickets(this.book.weekly ?? {}, true);
    const { win, tie, lose } = wheelDuelTally(this.book);
    this.text(win + tie + lose ? '近 7 天好友挑战  胜 ' + win + ' · 平 ' + tie + ' · 负 ' + lose
      : '收到好友邀约后通关，记下好友挑战', MID, 414, 12, PAL.ink2);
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

  private tickets(scores: Record<string, number>, weekly: boolean): void {
    const dates = Object.keys(scores).reverse();
    const y = weekly ? 346 : 212;
    for (let i = 0; i < 7; i++) {
      const x = MID + (i - 3) * 47, date = dates[i];
      gardenPanel(this.ctx, { x: x - 21, y: y - 30, w: 42, h: 62 }, !date ? '#F7EFDD' : weekly ? '#CDF4EE' : '#FFF0CA', 9, 1);
      if (!date) {
        if (weekly) {
          this.ctx.roundRect(x - 12, y - 8, 24, 16, 3);
          this.ctx.fillStyle = '#E6D7BD'; this.ctx.fill();
          this.ctx.fillStyle = '#F7EFDD';
          for (let d = -7; d <= 5; d += 4) this.ctx.fillRect(x + 4, y + d, 1.5, 2);
        } else {
          this.kit.starPath(x, y, 11, .56);
          this.ctx.fillStyle = '#E6D7BD'; this.ctx.fill();
        }
        continue;
      }
      this.text(date.slice(5).replace('-', '.'), x, y - 17, 11);
      const independent = weekly ? this.book.weeklySolo?.[date] : scores[date];
      if (independent) {
        this.kit.starPath(x, y, 10, .56);
        this.kit.fillStroke(PAL.gold, 1);
      } else this.face('rabbit', x, y, 20);
      this.text((independent ?? scores[date]) + ' 步', x, y + 19, 11, PAL.timeInk);
    }
  }

  private drawWishes(w: GardenWheel): void {
    const met = w.wishes.filter((_, i) => w.satisfied(i)).length + (w.target && w.targetMet ? 1 : 0);
    const hint = this.hint;
    const instruction = this.note || (this.selected >= 0
      ? '选中' + nameOf(w.seats[this.selected]) + '，再点一位交换'
      : hint ? '试着交换 ' + (hint[0] + 1) + ' 号和 ' + (hint[1] + 1) + ' 号'
        : '点两只团子换座，满足全部心愿');
    this.text(instruction, MID, 420, 14, hint ? PAL.timeInk : PAL.ink);
    gardenNote(this.ctx, { x: 12, y: 438, w: 351, h: 149 });
    this.kit.washiTape(41, 439, 38, 9, -.16, PAL.mintSpark);
    this.text(w.week ? '每周心愿' : '同游心愿', 74, 455, 14);
    const best = this.best(w);
    const rival = !w.week && !this.practice && this.rival;
    this.text(rival ? '好友用了 ' + rival.moves + ' 步' : best ? '最佳 ' + best + ' 步'
      : w.assisted ? '已用提示' : this.practice ? '不限步数' : '无提示得金星', MID, 455, 12, PAL.ink2);
    this.text('已满足 ' + met + (w.week ? '/4' : '/3'), 302, 455, 12, PAL.timeInk);
    w.wishes.forEach(({a, b, opposite}, i) => {
      const y = w.week ? 480 + i * 29 : 486 + i * 36, ok = w.satisfied(i);
      if (ok) {
        const h = w.week ? 27 : 32;
        this.ctx.roundRect(24, y - h / 2, 327, h, 13);
        this.ctx.fillStyle = '#DBF4DE'; this.ctx.fill();
      }
      this.face(a, 45, y, w.week ? 24 : 27); this.face(b, 205, y, w.week ? 24 : 27);
      this.text(nameOf(a), 87, y, 14);
      this.text(opposite ? '面对面' : '挨着坐', 147, y, 13, opposite ? '#8E57A4' : '#AF553C');
      this.text(nameOf(b), 248, y, 14);
      this.text(ok ? '完成' : '待安排', 315, y, 12, ok ? PAL.timeInk : PAL.ink2);
    });
    if (w.target) {
      const { doll, seat } = w.target;
      this.ctx.roundRect(24, 554, 327, 27, 13);
      this.ctx.fillStyle = w.targetMet ? '#DBF4DE' : '#FFEDBB'; this.ctx.fill();
      this.face(doll, 45, 567, 24);
      this.text(nameOf(doll), 87, 567, 14);
      this.text('想坐在', 147, 567, 13, '#AF553C');
      this.text((seat + 1) + ' 号星星座', 227, 567, 14);
      this.text(w.targetMet ? '完成' : '待安排', 315, 567, 12, w.targetMet ? PAL.timeInk : PAL.ink2);
    }
    this.button(UNDO, w.canUndo ? PAL.butter : PAL.track);
    this.button(RESET, PAL.paper); this.button(HINT, PAL.mint);
  }

  draw(top: number, compact: boolean): void {
    const w = this.round;
    if (!w) return;
    const { ctx, kit } = this;
    const rival = this.practice || w.week ? null : this.rival;
    const date = (w.week ?? w.day).slice(5).replace('-', '.');
    gardenAwning(ctx, top, 110, compact ? 31 : 22);
    kit.drawRoundBtn(BACK, 'back', 'gardenBack');
    kit.label('摩天轮同游', MID, compact ? 31 : 22, { size: 22, weight: 900, outline: PAL.paper });
    this.text(this.album ? '同游纪念册' : this.practice ? '练习 ' + this.practice : date + (w.week ? ' 起 · 周挑战' : ' · 同题'),
      MID, compact ? 54 : 50, 12);
    if (!this.album) drawWheelStage(ctx, kit, w, this.theme, this.elapsed, this.selected, this.hint, this.animation);
    if (this.book.stamps.length === 7) {
      ctx.save(); ctx.translate(261, 48); ctx.rotate(.18);
      ctx.beginPath(); ctx.moveTo(-10, -5); ctx.lineTo(-4, -1); ctx.lineTo(0, -9);
      ctx.lineTo(4, -1); ctx.lineTo(10, -5); ctx.lineTo(8, 5); ctx.closePath();
      kit.fillStroke(PAL.gold, 1.2); ctx.restore();
    }
    const best = this.best(w);
    const moves = this.recap ? best ?? w.moves : w.moves;
    this.button(this.album ? CLOSE_ALBUM : ALBUM, PAL.butter, 13);
    this.button(w.week || this.practice ? DAILY : WEEK, PAL.mint, 13);
    this.text(this.album ? '纪念章 ' + this.book.stamps.length + '/7' : (this.recap ? '最佳 ' : '已换 ') + moves + ' 步',
      234, 83, 12, PAL.timeInk);
    if (this.album) {
      this.albumStrip();
      THEME_BUTTONS.forEach((b, i) => {
        const { cost, color } = THEMES[i], locked = this.book.stamps.length < cost;
        gardenPanel(ctx, b, this.theme === i ? color : PAL.paper, 14);
        this.text(b.label, b.x + b.w / 2, b.y + 17, 13);
        this.text(locked ? cost + ' 枚章解锁' : this.theme === i ? '使用中' : '换上', b.x + b.w / 2, b.y + 37, 11,
          locked ? PAL.ink2 : '#32635C');
      });
      this.button(RETURN, PAL.mint);
    } else if (w.done || this.recap) {
      const verdict = rival ? (moves === rival.moves ? '和好友打成平手！' :
        moves < rival.moves ? '比好友少用了 ' + (rival.moves - moves) + ' 步！' : '好友少用了 ' + (moves - rival.moves) + ' 步')
        : this.recap ? (w.week ? '本周最佳成绩' : '今日最佳成绩') : w.week ? '星星座挑战成功！' : '六位团子都坐好啦！';
      gardenNote(ctx, { x: 14, y: 417, w: 347, h: 157 });
      this.kit.washiTape(56, 418, 46, 10, -.15, PAL.mintSpark);
      this.text(verdict, MID, 447, 18);
      this.text(moves + ' 步', MID, 489, 32, PAL.scoreInk);
      const expired = w.week ? w.week !== wheelWeek(this.today()) : w.day !== this.today();
      const solo = w.week ? this.book.weeklySolo?.[w.week] : this.book.solo?.[w.day];
      this.text(!this.practice && expired ? '成绩按开局日期记录，下一局换新题' : this.recap
        ? w.week ? '挑战票已收好，每周一换题' : '今天已盖章，明天再来吧' : this.note, MID, 525, 14, PAL.timeInk);
      this.text((this.practice ? '练习 ' + this.practice : '最佳 ' + (best ?? moves) + ' 步') +
        (!this.practice && solo ? '  ·  无提示金星 ' + solo + ' 步' : '  ·  纪念章 ' + this.book.stamps.length + '/7'), MID, 551, 12, PAL.ink2);
      this.button(AGAIN, PAL.paper, 14); this.button(PRACTICE, PAL.mint, 14);
      const buttons = this.controls;
      this.button(buttons.wheelShare ?? buttons.wheelBook ?? (this.practice ? buttons.wheelWeekly : buttons.wheelDaily), PAL.blush, 14);
    } else this.drawWishes(w);
  }
}
