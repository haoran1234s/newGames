import { hashStr, seededRandom } from './game-core.ts';

export const WHEEL_BOOK_KEY = 'tt_garden_wheel';
const DOLLS = ['cat', 'rabbit', 'bear', 'strawberry', 'sheep', 'pig'] as const;
const UNDO_LIMIT = 32;
export type WheelDoll = typeof DOLLS[number];
export interface WheelWish { a: WheelDoll; b: WheelDoll; opposite: boolean }
type Swap = readonly [number, number];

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
  readonly wishes: readonly WheelWish[];
  private readonly order: WheelDoll[];
  private readonly solutions: WheelDoll[][] = [];
  private readonly history: Swap[] = [];
  private count = 0;

  constructor(day: string, practice = 0) {
    this.day = day;
    const random = seededRandom(hashStr('garden-seats-v1-' + day + (practice ? '-practice-' + practice : '')));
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
    const starts: WheelDoll[][] = [];
    layouts(solved, seats => {
      if (this.wishes.every(w => fulfilled(seats, w))) this.solutions.push([...seats]);
      else if (this.wishes.every(w => !fulfilled(seats, w))) starts.push([...seats]);
    });
    // 从三个心愿均未完成的局面抽取，跳过一换即解的简单排法。
    const offset = Math.floor(random() * starts.length);
    for (let i = 0; i < starts.length; i++) {
      const seats = starts[(offset + i) % starts.length];
      const { distance } = nearest(seats, this.solutions);
      if (distance >= 2 && distance <= 3) { this.order = seats; return; }
    }
    throw new Error('摩天轮心愿缺少可用的开局座次');
  }

  get seats(): readonly WheelDoll[] { return this.order; }
  get done(): boolean { return this.wishes.every(w => fulfilled(this.order, w)); }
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
  hint(): Swap { return nearest(this.order, this.solutions).hint; }
}

export interface WheelBook {
  best: Record<string, number>;
  stamps: string[];
}

export function isWheelDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/** 每个通关日盖一枚章，重复挑战只更新最少步数。 */
export function mergeWheelBooks(...books: WheelBook[]): WheelBook {
  const best: Record<string, number> = {};
  const stamps = new Set<string>();
  for (const book of books) {
    if (Array.isArray(book?.stamps)) {
      for (const day of book.stamps) if (isWheelDay(day)) stamps.add(day);
    }
    for (const [day, n] of Object.entries(book?.best ?? {})) {
      if (!isWheelDay(day) || !Number.isSafeInteger(n) || n < 1) continue;
      best[day] = Math.min(best[day] ?? n, n);
      stamps.add(day);
    }
  }
  const recent = Object.keys(best).sort().slice(-8);
  return {
    best: Object.fromEntries(recent.map(day => [day, best[day]])),
    stamps: [...stamps].sort().slice(-7),
  };
}

export function readWheelBook(raw: string | null): WheelBook {
  if (raw) {
    try { return mergeWheelBooks(JSON.parse(raw)); } catch { /* 无效存档按空手账处理。 */ }
  }
  return { best: {}, stamps: [] };
}

export function recordWheel(book: WheelBook, day: string, moves: number): WheelBook {
  return mergeWheelBooks(book, { best: { [day]: moves }, stamps: [] });
}
