import { hashStr, seededRandom } from './game-core.ts';

export const WHEEL_BOOK_KEY = 'tt_garden_wheel';
const DOLLS = ['cat', 'rabbit', 'bear', 'strawberry', 'sheep', 'pig'] as const;
const UNDO_LIMIT = 32;
export type WheelDoll = typeof DOLLS[number];
export interface WheelWish { a: WheelDoll; b: WheelDoll; opposite: boolean }
type Swap = readonly [number, number];

/** 按本地日期的星期一分组，使用日历日期运算，避免时区和跨年造成错题。 */
export function wheelWeek(day: string): string {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function fulfilled(seats: readonly WheelDoll[], wish: WheelWish): boolean {
  const gap = Math.abs(seats.indexOf(wish.a) - seats.indexOf(wish.b));
  return wish.opposite ? gap === 3 : gap === 1 || gap === 5;
}

function exchange(seats: WheelDoll[], a: number, b: number): void {
  [seats[a], seats[b]] = [seats[b], seats[a]];
}

/** 六人共 720 种座次，只在开局枚举。包括同一排法的旋转和镜像。 */
function layouts(seats: WheelDoll[], visit: (order: WheelDoll[]) => void, start = 0): void {
  if (start === seats.length) { visit(seats); return; }
  for (let i = start; i < seats.length; i++) {
    exchange(seats, start, i);
    layouts(seats, visit, start + 1);
    exchange(seats, start, i);
  }
}

/** 每人唯一，依次把人换回目标座位，每次都能拆掉一个错位，得到该目标的最少交换次数。 */
function nearest(seats: readonly WheelDoll[], solutions: WheelDoll[][]) {
  let distance = Infinity, hint: Swap = [-1, -1];
  for (const solution of solutions) {
    const copy = [...seats];
    let count = 0, first: Swap = [-1, -1];
    for (let i = 0; i < copy.length && count < distance; i++) {
      if (copy[i] === solution[i]) continue;
      const j = copy.indexOf(solution[i]);
      if (count === 0) first = [i, j];
      exchange(copy, i, j);
      count++;
    }
    if (count < distance) { distance = count; hint = first; }
  }
  return { distance, hint };
}

/** 同日同题，沿摩天轮依次排列六位伙伴，交换任意两座满足全部心愿。 */
export class GardenWheel {
  readonly day: string;
  readonly week?: string;
  readonly target?: { doll: WheelDoll; seat: number };
  readonly wishes: readonly WheelWish[];
  private readonly order: WheelDoll[];
  private readonly solutions: WheelDoll[][] = [];
  private readonly history: Swap[] = [];
  private count = 0;
  private asked = false;

  constructor(day: string, practice: number | 'weekly' = 0) {
    this.day = day;
    if (practice === 'weekly') this.week = wheelWeek(day);
    const seed = this.week ? 'garden-week-v1-' + this.week
      : 'garden-seats-v1-' + day + (practice ? '-practice-' + practice : '');
    const random = seededRandom(hashStr(seed));
    const solved: WheelDoll[] = [...DOLLS];
    for (let i = solved.length - 1; i > 0; i--) exchange(solved, i, Math.floor(random() * (i + 1)));
    // 从已知解取两条邻座和一条对座关系，避免两个邻座对因第三条约束而互相推导。
    const [a, b, c, d, e, f] = solved;
    const other = [[b, c], [a, f], [e, f]][Math.floor(random() * 3)];
    this.wishes = [
      { a, b, opposite: false },
      { a, b: d, opposite: true },
      { a: other[0], b: other[1], opposite: false },
    ];
    // 周挑战额外指定一位团子的座号，打破旋转对称。和三个普通心愿共用一个可行解。
    if (this.week) {
      const seat = Math.floor(random() * solved.length);
      this.target = { seat, doll: solved[seat] };
    }
    const starts: WheelDoll[][] = [];
    layouts(solved, seats => {
      if ((!this.target || seats[this.target.seat] === this.target.doll) && this.wishes.every(w => fulfilled(seats, w))) {
        this.solutions.push([...seats]);
      } else if ((!this.target || seats[this.target.seat] !== this.target.doll) && this.wishes.every(w => !fulfilled(seats, w))) {
        starts.push([...seats]);
      }
    });
    // 从三个心愿均未完成的局面抽取，跳过一换即解的简单排法。
    const offset = Math.floor(random() * starts.length);
    for (let i = 0; i < starts.length; i++) {
      const seats = starts[(offset + i) % starts.length];
      const { distance } = nearest(seats, this.solutions);
      if (this.week ? distance >= 3 : distance >= 2 && distance <= 3) { this.order = seats; return; }
    }
    throw new Error('摩天轮心愿缺少可用的开局座次');
  }

  get seats(): readonly WheelDoll[] { return this.order; }
  get targetMet(): boolean { return !this.target || this.order[this.target.seat] === this.target.doll; }
  get done(): boolean { return this.targetMet && this.wishes.every(w => fulfilled(this.order, w)); }
  get assisted(): boolean { return this.asked; }
  get moves(): number { return this.count; }
  get canUndo(): boolean { return !this.done && this.history.length > 0; }

  satisfied(i: number): boolean {
    return Number.isInteger(i) && !!this.wishes[i] && fulfilled(this.order, this.wishes[i]);
  }

  swap(a: number, b: number): boolean {
    if (this.done || a === b || !Number.isInteger(a) || !Number.isInteger(b) || !this.order[a] || !this.order[b]) return false;
    exchange(this.order, a, b);
    this.count++;
    this.history.push([a, b]);
    if (this.history.length > UNDO_LIMIT) this.history.shift();
    return true;
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    const [a, b] = this.history.pop()!;
    exchange(this.order, a, b);
    this.count--;
    return true;
  }

  /** 返回离任一合法解更近的一步。完成后返回 [-1, -1]。 */
  hint(): Swap {
    if (!this.done) this.asked = true;
    return nearest(this.order, this.solutions).hint;
  }
}

/** 某天与好友的对比：me 为自己当日最佳，friend 为收到的好友最少步数。 */
export interface WheelDuel { me: number; friend: number }

/** 同游手账。best/stamps 为每日题，solo 为无提示成绩，weekly 按周一记录，duels 为好友挑战记录。 */
export interface WheelBook {
  best: Record<string, number>;
  stamps: string[];
  solo?: Record<string, number>;
  weekly?: Record<string, number>;
  weeklySolo?: Record<string, number>;
  duels?: Record<string, WheelDuel>;
}

/** 好友挑战胜负统计。同步数算平局，只统计双方成绩都有效的日期。 */
export function wheelDuelTally(book: WheelBook): { win: number; tie: number; lose: number } {
  return Object.values(book.duels ?? {}).reduce((t, { me, friend }) => {
    if (me < friend) t.win++;
    else if (me === friend) t.tie++;
    else t.lose++;
    return t;
  }, { win: 0, tie: 0, lose: 0 });
}

const validMoves = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= 999999;

export function isWheelDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/** 每个通关日盖一枚章，重复挑战只更新最少步数。 */
export function mergeWheelBooks(...books: WheelBook[]): WheelBook {
  const best: Record<string, number> = {};
  const solo: Record<string, number> = {}, weekly: Record<string, number> = {}, weeklySolo: Record<string, number> = {};
  const duels: Record<string, WheelDuel> = {};
  const stamps = new Set<string>();
  const add = (to: Record<string, number>, day: string, moves: number) => {
    to[day] = Math.min(to[day] ?? moves, moves);
  };
  for (const book of books) {
    // 双端各取较少步数，合并结果与顺序无关。
    for (const [day, duel] of Object.entries(book?.duels ?? {})) {
      if (!isWheelDay(day) || !validMoves(duel?.me) || !validMoves(duel?.friend)) continue;
      const old = duels[day];
      duels[day] = old ? { me: Math.min(old.me, duel.me), friend: Math.min(old.friend, duel.friend) }
        : { me: duel.me, friend: duel.friend };
    }
    if (Array.isArray(book?.stamps)) {
      for (const day of book.stamps) if (isWheelDay(day)) stamps.add(day);
    }
    for (const key of ['best', 'solo', 'weekly', 'weeklySolo'] as const) {
      for (const [day, n] of Object.entries(book?.[key] ?? {})) {
        if (!isWheelDay(day) || !Number.isSafeInteger(n) || n < 1) continue;
        if (key === 'weekly' || key === 'weeklySolo') {
          if (wheelWeek(day) !== day) continue;
          add(weekly, day, n);
          if (key === 'weeklySolo') add(weeklySolo, day, n);
        } else {
          add(best, day, n);
          if (key === 'solo') add(solo, day, n);
          stamps.add(day);
        }
      }
    }
  }
  const recent = (scores: Record<string, number>, count: number) =>
    Object.fromEntries(Object.keys(scores).sort().slice(-count).map(day => [day, scores[day]]));
  const result: WheelBook = { best: recent(best, 8), stamps: Array.from(stamps).sort().slice(-7) };
  // 旧版没有提示标记，不追授独立完成的金星。周票和金星各自按日期去重。
  if (Object.keys(solo).length) result.solo = recent(solo, 7);
  if (Object.keys(weekly).length) result.weekly = recent(weekly, 7);
  if (Object.keys(weeklySolo).length) result.weeklySolo = recent(weeklySolo, 7);
  // 好友挑战只留最近 7 天，避免手账无限增长。
  const duelDays = Object.keys(duels).sort().slice(-7);
  if (duelDays.length) result.duels = Object.fromEntries(duelDays.map(day => [day, duels[day]]));
  return result;
}

export function readWheelBook(raw: string | null): WheelBook {
  if (raw) {
    try { return mergeWheelBooks(JSON.parse(raw)); } catch { /* 无效存档按空手账处理。 */ }
  }
  return { best: {}, stamps: [] };
}

export function recordWheel(book: WheelBook, day: string, moves: number, solo = false): WheelBook {
  const score = { [day]: moves };
  return mergeWheelBooks(book, { best: score, stamps: [], solo: solo ? score : undefined });
}

/** 记录当日好友挑战。好友步数仅为自报对比，不影响盖章和最佳成绩。 */
export function recordWheelDuel(book: WheelBook, day: string, me: number, friend: number): WheelBook {
  return mergeWheelBooks(book, { best: {}, stamps: [], duels: { [day]: { me, friend } } });
}

export function recordWeeklyWheel(book: WheelBook, monday: string, moves: number, solo: boolean): WheelBook {
  const score = { [monday]: moves };
  return mergeWheelBooks(book, { best: {}, stamps: [], weekly: score, weeklySolo: solo ? score : undefined });
}
