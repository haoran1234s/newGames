import type { KVStorage } from './game-core.ts';
import { isWheelDay as validDay } from './garden-wheel.ts';

export const PLAY_KEY = 'tt_island_play';
export type Activity = 'picnic' | 'dessert' | 'forest';
export interface BondPair { readonly a: string; readonly b: string; readonly points: number }
interface History { a: string; b: string; events: string[] }
interface PlaySave { recipes: number[]; treasures: number[]; pairs: History[] }
const ACTIVITIES: Activity[] = ['picnic', 'dessert', 'forest'];
const MAX_POINTS = 6;
// 每对只收六条活动凭证，给同一份云存档中的团子库存及材料树预留空间。
const MAX_PAIRS = 1024;

function range(value: number, limit: number): boolean {
  return Number.isInteger(value) && value >= 0 && value < limit;
}

function ordered(a: string, b: string): [string, string] | null {
  if (a === b || ![a, b].every(id => typeof id === 'string' && /^[a-zA-Z0-9:_-]{1,64}$/.test(id))) return null;
  return a < b ? [a, b] : [b, a];
}

function unique(values: number[], limit: number): number[] {
  return Array.from(new Set(values.filter(n => range(n, limit)))).sort((a, b) => a - b);
}

function parse(raw: string | null): Partial<PlaySave> {
  try { return raw ? JSON.parse(raw) ?? {} : {}; } catch { return {}; }
}

/** 只合并可核对的活动凭证，不直接相加两台设备上的好感值。 */
function normalize(...saves: Partial<PlaySave>[]): PlaySave {
  const history = new Map<string, History>();
  for (const save of saves) {
    if (!Array.isArray(save.pairs)) continue;
    for (const row of save.pairs) {
      if (!Array.isArray(row?.events)) continue;
      const ids = ordered(row.a, row.b);
      if (!ids) continue;
      const [a, b] = ids, key = a + '/' + b;
      const pair = history.get(key) ?? { a, b, events: [] };
      const events = new Set(pair.events);
      for (const event of row.events) {
        if (typeof event !== 'string' || !/^\d{4}-\d\d-\d\d[012]$/.test(event) || !validDay(event.slice(0, 10))) continue;
        events.add(event);
      }
      if (events.size) {
        pair.events = Array.from(events).sort().reverse().slice(0, MAX_POINTS);
        history.set(key, pair);
      }
    }
  }
  // 旧快照重复合档也保持相同顺序。极端情况下先保留近期有互动的搭档。
  const pairs = Array.from(history.entries()).sort(([keyA, a], [keyB, b]) =>
    a.events[0] === b.events[0] ? keyA < keyB ? -1 : 1 : a.events[0] > b.events[0] ? -1 : 1);
  return {
    recipes: unique(saves.flatMap(s => Array.isArray(s.recipes) ? s.recipes : []), 27),
    treasures: unique(saves.flatMap(s => Array.isArray(s.treasures) ? s.treasures : []), 6),
    pairs: pairs.slice(0, MAX_PAIRS).map(([, pair]) => pair),
  };
}

export function mergeIslandPlay(a: string, b: string): string {
  return JSON.stringify(normalize(parse(a), parse(b)));
}

/** 收藏与伙伴关系使用独立存档，不参与库存、货币或主线计分。 */
export class IslandPlay {
  private readonly storage: KVStorage;
  private readonly today: () => string;
  private raw?: string | null;
  private cache: PlaySave = normalize();
  private bonds: BondPair[] = [];

  constructor(storage: KVStorage, today: () => string) {
    this.storage = storage;
    this.today = today;
  }

  private load(raw: string | null, save: PlaySave): void {
    this.raw = raw;
    this.cache = save;
    this.bonds = save.pairs.map(({ a, b, events }) => ({ a, b, points: events.length }));
  }

  private refresh(): PlaySave {
    const raw = this.storage.getItem(PLAY_KEY);
    if (raw !== this.raw) this.load(raw, normalize(parse(raw)));
    return this.cache;
  }

  private commit(save: PlaySave): boolean {
    const raw = JSON.stringify(save);
    this.storage.setItem(PLAY_KEY, raw);
    this.load(raw, save);
    return true;
  }

  get recipes(): readonly number[] { return this.refresh().recipes; }
  get treasures(): readonly number[] { return this.refresh().treasures; }

  /** 配方编号为饼底 × 9 + 奶油 × 3 + 配料。 */
  bake(recipe: number): boolean {
    const save = this.refresh();
    if (!range(recipe, 27) || save.recipes.includes(recipe)) return false;
    return this.commit({ ...save, recipes: unique([...save.recipes, recipe], 27) });
  }

  find(index: number): boolean {
    const save = this.refresh();
    if (!range(index, 6) || save.treasures.includes(index)) return false;
    return this.commit({ ...save, treasures: unique([...save.treasures, index], 6) });
  }

  get pairs(): readonly BondPair[] {
    this.refresh();
    return this.bonds;
  }

  bond(uidA: string, uidB: string): number {
    const ids = ordered(uidA, uidB);
    if (!ids) return 0;
    return this.pairs.find(p => p.a === ids[0] && p.b === ids[1])?.points ?? 0;
  }

  todayActivities(uidA: string, uidB: string): Activity[] {
    const ids = ordered(uidA, uidB);
    if (!ids) return [];
    const day = this.today();
    const pair = this.refresh().pairs.find(p => p.a === ids[0] && p.b === ids[1]);
    return ACTIVITIES.filter((_, index) => pair?.events.includes(day + index));
  }

  /** 调用方从当前在住团子中选两位。交换先后、换房或切换设备不会重复计入。 */
  meet(uidA: string, uidB: string, activity: Activity): boolean {
    const ids = ordered(uidA, uidB), day = this.today(), index = ACTIVITIES.indexOf(activity);
    if (!ids || index < 0 || !validDay(day)) return false;
    const [a, b] = ids, save = this.refresh();
    const pair = save.pairs.find(p => p.a === a && p.b === b);
    const event = day + index;
    if (pair ? pair.events.length >= MAX_POINTS || pair.events.includes(event) : save.pairs.length >= MAX_PAIRS) return false;
    return this.commit(normalize(save, { pairs: [{ a, b, events: [event] }] }));
  }
}
