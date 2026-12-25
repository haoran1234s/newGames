import { ITEMS, type DollId, type KVStorage } from './game-core.ts';

/** 本地存档键。接入云同步时需加入 cloud-save.ts 的 SAVE_KEYS，并用 mergeKeepsakes 合并。 */
export const KEEPSAKE_KEY = 'tt_garden_keepsake';

/** 乐园纪念品：首次与居民互动时赠送的初见明信片。只作收藏，不发金币、团子或道具。 */
export interface Keepsake {
  /** 获得日期 YYYY-MM-DD */
  day: string;
  /** 明信片上的团子款式 */
  doll: DollId;
  /** 互动居民的编号，仅用于展示，不回写乐园库存 */
  uid: string;
}

const validDay = (day: unknown): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day);

/** 解析存档，格式不符时视为尚未获得。 */
export function readKeepsake(raw: string | null | undefined): Keepsake | null {
  try {
    const v = raw ? JSON.parse(raw) as Partial<Keepsake> : null;
    if (!v || !validDay(v.day) || typeof v.uid !== 'string' || typeof v.doll !== 'string' || !(v.doll in ITEMS)) return null;
    return { day: v.day, doll: v.doll as DollId, uid: v.uid };
  } catch { return null; }
}

/** 两台设备各自领过时保留较早的一张，同日按字典序决出，保证合并结果与顺序无关。 */
export function mergeKeepsakes(a: string | null | undefined, b: string | null | undefined): string | null {
  const [x, y] = [readKeepsake(a), readKeepsake(b)];
  if (!x || !y) return x ? a! : y ? b! : null;
  const key = (k: Keepsake) => k.day + '|' + k.uid + '|' + k.doll;
  return key(x) <= key(y) ? a! : b!;
}

/** 初见纪念品的读写。只在首次互动时写入一次，之后的互动不再改动存档。 */
export class GardenKeepsake {
  /** 本地键值存储 */
  private readonly storage: KVStorage;
  constructor(storage: KVStorage) { this.storage = storage; }

  /** 已获得的纪念品，未获得为 null */
  get value(): Keepsake | null { return readKeepsake(this.storage.getItem(KEEPSAKE_KEY)); }

  /** 首次互动时赠送并返回纪念品；已领过或参数无效时返回 null。 */
  grant(uid: string, doll: DollId, day: string): Keepsake | null {
    if (this.value || !validDay(day) || !(doll in ITEMS)) return null;
    const gift: Keepsake = { day, doll, uid };
    try { this.storage.setItem(KEEPSAKE_KEY, JSON.stringify(gift)); } catch { return null; }
    return gift;
  }
}
