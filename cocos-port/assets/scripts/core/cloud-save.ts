import { gardenInventory, GARDEN_ZONE_IDS, type KVStorage } from './game-core.ts';
import { WHEEL_BOOK_KEY, mergeWheelBooks, readWheelBook } from './garden-wheel.ts';
import { LIFE_KEY, mergeLifeSaves } from './garden-life.ts';
import { PLAY_KEY, mergeIslandPlay } from './island-play.ts';
import { KEEPSAKE_KEY, mergeKeepsakes } from './garden-keepsake.ts';

// 只记录可增减字段的写入时间。岛上盖章、记日记等操作不能使旧余额和背包变成最新版本。
const FIELD_TIMES = 'tt_cloud_field_times_v1';
const MUTABLE_KEYS = [
  'tt_coins', 'tt_props2', 'tt_streak', 'tt_winstreak', 'tt_sign', 'tt_piggy',
  'tt_daily', 'tt_garden', 'tt_hint_props', 'tt_rank_v1',
] as const;
type MutableKey = typeof MUTABLE_KEYS[number];

const SAVE_KEYS = [
  'tt_init2', 'tt_schema_v', 'tt_unlock', 'tt_stars', 'tt_coins', 'tt_props2',
  'tt_propSeen', 'tt_rules_seen', 'tt_streak', 'tt_winstreak', 'tt_sign', 'tt_piggy',
  'tt_cosmetics', 'tt_boss_claimed', 'tt_stickers', 'tt_daily', 'tt_garden', WHEEL_BOOK_KEY, LIFE_KEY, PLAY_KEY, KEEPSAKE_KEY,
  'tt_shop_ad_day', 'tt_share', 'tt_hint_props', 'tt_rank_v1', 'tt_cloud_best_score', FIELD_TIMES,
] as const;
type SaveKey = typeof SAVE_KEYS[number];
const KEYS = new Set<string>(SAVE_KEYS);
const MODIFIED = 'tt_cloud_modified_v1';
const BEST_SCORE: SaveKey = 'tt_cloud_best_score';

export interface SaveSnapshot {
  modified: number;
  values: Partial<Record<SaveKey, string>>;
}

export interface RemoteSave {
  revision: number;
  snapshot: SaveSnapshot | null;
}

export interface SaveTransport {
  read(): Promise<RemoteSave>;
  write(revision: number, snapshot: SaveSnapshot): Promise<boolean>;
}

function parse(raw: string | null | undefined): unknown {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function nonnegative(value: unknown): number {
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : 0;
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

function fieldTimes(raw: string | null | undefined, modified: number): Record<MutableKey, number> {
  const source = object(parse(raw));
  const times = {} as Record<MutableKey, number>;
  for (const key of MUTABLE_KEYS) {
    const t = source[key];
    // 旧版快照只保存整档时间。首次写入要保留其原始时间，不能用本次操作时间补齐。
    times[key] = typeof t === 'number' && Number.isSafeInteger(t) && t >= 0 && t <= modified ? t : modified;
  }
  return times;
}

function union(a: unknown, b: unknown): Array<string | number> {
  const items = (v: unknown) => Array.isArray(v) ? v.filter(x => typeof x === 'string' || Number.isSafeInteger(x)) : [];
  return Array.from(new Set<string | number>([...items(a), ...items(b)]));
}

export function mergeSaves(local: SaveSnapshot, remote: SaveSnapshot | null): SaveSnapshot {
  if (!remote) return local;
  const newest = local.modified > remote.modified ? local : remote;
  const oldest = newest === local ? remote : local;
  const values = { ...oldest.values, ...newest.values };
  const a = oldest.values;
  const b = newest.values;
  if (a[FIELD_TIMES] || b[FIELD_TIMES]) {
    const times = fieldTimes(local.values[FIELD_TIMES], local.modified);
    const remoteTimes = fieldTimes(remote.values[FIELD_TIMES], remote.modified);
    for (const key of MUTABLE_KEYS) {
      // 同一字段时间相同优先已提交的远端值，尤其是新设备首次同步时的默认金币和道具。
      if (remote.values[key] !== undefined && (local.values[key] === undefined || remoteTimes[key] >= times[key])) {
        values[key] = remote.values[key];
        times[key] = remoteTimes[key];
      } else if (local.values[key] !== undefined) {
        values[key] = local.values[key];
      } else times[key] = 0;
    }
    values[FIELD_TIMES] = JSON.stringify(times);
  }
  for (const key of ['tt_unlock', BEST_SCORE] as const) {
    if (a[key] || b[key]) values[key] = String(Math.max(nonnegative(a[key]), nonnegative(b[key])));
  }
  if (a.tt_stars && b.tt_stars && a.tt_stars !== b.tt_stars) {
    const stars: Record<string, number> = {};
    for (const source of [a.tt_stars, b.tt_stars]) {
      for (const [level, count] of Object.entries(object(parse(source)))) {
        if (/^\d+$/.test(level)) stars[level] = Math.max(stars[level] ?? 0, Math.min(3, nonnegative(count)));
      }
    }
    values.tt_stars = JSON.stringify(stars);
  }
  for (const key of ['tt_propSeen', 'tt_rules_seen', 'tt_boss_claimed'] as const) {
    if (a[key] && b[key] && a[key] !== b[key]) values[key] = JSON.stringify(union(parse(a[key]), parse(b[key])));
  }
  if (a.tt_stickers && b.tt_stickers && a.tt_stickers !== b.tt_stickers) {
    const aa = object(parse(a.tt_stickers));
    const bb = object(parse(b.tt_stickers));
    values.tt_stickers = JSON.stringify({ bought: union(aa.bought, bb.bought), claimed: union(aa.claimed, bb.claimed) });
  }
  if (a.tt_cosmetics && b.tt_cosmetics && a.tt_cosmetics !== b.tt_cosmetics) {
    const aa = object(parse(a.tt_cosmetics));
    const bb = object(parse(b.tt_cosmetics));
    values.tt_cosmetics = JSON.stringify({
      badges: union(aa.badges, bb.badges), titles: union(aa.titles, bb.titles),
      stampCount: Math.max(nonnegative(aa.stampCount), nonnegative(bb.stampCount)),
    });
  }
  if (a[WHEEL_BOOK_KEY] && b[WHEEL_BOOK_KEY] && a[WHEEL_BOOK_KEY] !== b[WHEEL_BOOK_KEY]) {
    values[WHEEL_BOOK_KEY] = JSON.stringify(mergeWheelBooks(readWheelBook(a[WHEEL_BOOK_KEY]), readWheelBook(b[WHEEL_BOOK_KEY])));
  }
  if (a[LIFE_KEY] && b[LIFE_KEY] && a[LIFE_KEY] !== b[LIFE_KEY]) {
    values[LIFE_KEY] = mergeLifeSaves(a[LIFE_KEY], b[LIFE_KEY]);
  }
  if (a[PLAY_KEY] && b[PLAY_KEY] && a[PLAY_KEY] !== b[PLAY_KEY]) {
    values[PLAY_KEY] = mergeIslandPlay(a[PLAY_KEY], b[PLAY_KEY]);
  }
  if (a[KEEPSAKE_KEY] && b[KEEPSAKE_KEY] && a[KEEPSAKE_KEY] !== b[KEEPSAKE_KEY]) {
    const kept = mergeKeepsakes(a[KEEPSAKE_KEY], b[KEEPSAKE_KEY]);
    if (kept) values[KEEPSAKE_KEY] = kept;
  }
  if (a.tt_garden && b.tt_garden && a.tt_garden !== b.tt_garden) {
    // 库存和材料树仍做双向合并，仅由乐园自身时间决定位置冲突时的先后顺序。
    const aa = object(parse(values.tt_garden === b.tt_garden ? a.tt_garden : b.tt_garden));
    const bb = object(parse(values.tt_garden));
    const mergedBest: Record<string, number> = {};
    for (const src of [object(aa.best), object(bb.best)]) {
      for (const [k, v] of Object.entries(src)) {
        const n = nonnegative(v);
        if (n > 0) mergedBest[k] = Math.max(mergedBest[k] ?? 0, n);
      }
    }
    const aaZones = object(aa.zones);
    const bbZones = object(bb.zones);
    const inventory = gardenInventory(bb, aa);
    const ordersA = nonnegative(aa.ordersDone), ordersB = nonnegative(bb.ordersDone);
    const mergedZones: Record<string, unknown> = { ...inventory.zones };
    // 兼容旧版使用字符串园区和设施的存档。
    for (const zoneId of new Set([...Object.keys(aaZones), ...Object.keys(bbZones)])) {
      if (GARDEN_ZONE_IDS.some(id => id === zoneId)) continue;
      const za = object(aaZones[zoneId]);
      const zb = object(bbZones[zoneId]);
      const resA = Array.isArray(za.residents) ? za.residents : [];
      const resB = Array.isArray(zb.residents) ? zb.residents : [];
      mergedZones[zoneId] = {
        ...za,
        ...zb,
        open: Boolean(za.open || zb.open),
        facilities: union(za.facilities, zb.facilities),
        floors: Math.max(nonnegative(za.floors), nonnegative(zb.floors)),
        residents: resB.length >= resA.length ? resB : resA,
      };
    }
    values.tt_garden = JSON.stringify({
      ...aa,
      ...bb,
      best: mergedBest,
      landmarks: union(aa.landmarks, bb.landmarks),
      ...inventory,
      decor: { ...object(aa.decor), ...object(bb.decor) },
      photos: { ...object(aa.photos), ...object(bb.photos) },
      ordersDone: Math.max(ordersA, ordersB),
      order: ordersA > ordersB ? aa.order : bb.order,
      visited: Boolean(aa.visited || bb.visited),
      open: [aa.open, bb.open].every(cells => Array.isArray(cells) && cells.length && cells.every(v => typeof v === 'string'))
        ? union(aa.open, bb.open) : inventory.open,
      zones: mergedZones,
    });
  }
  for (const key of ['tt_shop_ad_day', 'tt_share'] as const) {
    if (a[key] && b[key]) values[key] = a[key] > b[key] ? a[key] : b[key];
  }
  return { modified: newest.modified, values };
}

function sameSave(a: SaveSnapshot, b: SaveSnapshot): boolean {
  return a.modified === b.modified && SAVE_KEYS.every(key => a.values[key] === b.values[key]);
}

/** 带内存写穿缓存的 KV 存储包装器：消除微信小游戏热路径高频 wx.getStorageSync 同步 IPC */
export class CachedKVStorage implements KVStorage {
  private readonly backing: KVStorage;
  private readonly cache = new Map<string, string | null>();
  constructor(backing: KVStorage) {
    this.backing = backing;
  }
  getItem(key: string): string | null {
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    const val = this.backing.getItem(key) || null;
    this.cache.set(key, val);
    return val;
  }
  setItem(key: string, value: string): void {
    const normalized = value || null;
    if (this.cache.has(key) && this.cache.get(key) === normalized) return;
    this.cache.set(key, normalized);
    this.backing.setItem(key, value);
  }
  invalidate(): void { this.cache.clear(); }
}

const MAX_RETRY_BACKOFF = 3;

export class CloudSave implements KVStorage {
  private readonly local: KVStorage;
  private readonly cache = new Map<string, string | null>();
  private readonly transport: SaveTransport;
  private readonly canApply: () => boolean;
  private readonly onApply: () => void;
  private modified: number;
  private active = false;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryCount = 0;
  private dirtyWhileUnsafe = false;
  private pending: Promise<void> | undefined;

  constructor(local: KVStorage, transport: SaveTransport, canApply: () => boolean, onApply: () => void) {
    this.local = local;
    this.transport = transport;
    this.canApply = canApply;
    this.onApply = onApply;
    this.modified = nonnegative(this.getItem(MODIFIED));
  }

  getItem(key: string): string | null {
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    const value = this.local.getItem(key) || null;
    this.cache.set(key, value);
    return value;
  }

  setItem(key: string, value: string): void {
    if (value === this.getItem(key)) return;
    this.cache.set(key, value || null);
    this.local.setItem(key, value);
    if (this.active && KEYS.has(key)) {
      const next = Math.max(Date.now(), this.modified + 1);
      const field = MUTABLE_KEYS.find(k => k === key);
      const raw = this.getItem(FIELD_TIMES);
      const times = fieldTimes(raw, this.modified);
      if (field) times[field] = next;
      const encoded = JSON.stringify(times);
      if (encoded !== raw) {
        this.cache.set(FIELD_TIMES, encoded);
        this.local.setItem(FIELD_TIMES, encoded);
      }
      this.modified = next;
      const modStr = String(this.modified);
      this.cache.set(MODIFIED, modStr);
      this.local.setItem(MODIFIED, modStr);
      if (!this.canApply()) this.dirtyWhileUnsafe = true;
      this.schedule();
    }
  }

  recordScore(score: number): void {
    if (!Number.isSafeInteger(score) || score <= nonnegative(this.getItem(BEST_SCORE))) return;
    this.setItem(BEST_SCORE, String(Math.min(score, 1_000_000_000)));
  }

  start(): void {
    const daily = object(parse(this.getItem('tt_daily')));
    const history = object(object(parse(this.getItem('tt_rank_v1'))).daily);
    let best = nonnegative(daily.best);
    for (const run of Object.values(history)) best = Math.max(best, nonnegative(object(run).score));
    this.recordScore(best);
    this.active = true;
    void this.sync();
  }

  schedule(): void {
    if (this.disposed || this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.canApply()) {
        this.dirtyWhileUnsafe = true;
        return;
      }
      void this.sync();
    }, 2000);
  }

  sync(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.canApply()) {
      this.dirtyWhileUnsafe = true;
      return this.pending ?? Promise.resolve();
    }
    this.dirtyWhileUnsafe = false;
    this.clearTimers();
    if (!this.pending) {
      this.pending = this.runReconcile(false).finally(() => { this.pending = undefined; });
    }
    return this.pending;
  }

  /** 切后台保底同步：即便当前位于对局中（canApply=false），仍把本地变更合并上传云端而不覆写局内态 */
  async syncOnHide(): Promise<void> {
    // 前台同步可能在进关后中止，或已经提交了切后台之前的旧快照。
    if (this.pending) await this.pending;
    if (this.disposed) return;
    if (this.canApply()) return this.sync();
    this.clearTimers();
    if (!this.pending) {
      this.pending = this.runReconcile(true).finally(() => { this.pending = undefined; });
    }
    return this.pending;
  }

  flushIfDirty(): void {
    if (this.dirtyWhileUnsafe && this.canApply()) void this.sync();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  private clearTimers(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.retryTimer !== undefined) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }

  private scheduleRetry(): void {
    if (this.disposed || this.retryTimer !== undefined || this.retryCount >= MAX_RETRY_BACKOFF) return;
    const delay = 5000 * Math.pow(2, this.retryCount);
    this.retryCount++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.canApply()) void this.sync();
      else this.dirtyWhileUnsafe = true;
    }, delay);
  }

  private async runReconcile(uploadOnly: boolean): Promise<void> {
    try {
      await this.reconcile(uploadOnly);
      this.retryCount = 0;
    } catch {
      this.scheduleRetry();
    }
  }

  private snapshot(): SaveSnapshot {
    const values: SaveSnapshot['values'] = {};
    for (const key of SAVE_KEYS) {
      const value = this.getItem(key);
      if (value !== null) values[key] = value;
    }
    return { modified: this.modified, values };
  }

  private async reconcile(uploadOnly: boolean): Promise<void> {
    for (let retry = 0; retry < 3; retry++) {
      const remote = await this.transport.read();
      if (this.disposed) return;
      if (!uploadOnly && !this.canApply()) {
        this.dirtyWhileUnsafe = true;
        return;
      }
      const local = this.snapshot();
      const merged = mergeSaves(local, remote.snapshot);
      if (!uploadOnly && !sameSave(local, merged)) {
        let changed = false;
        for (const key of SAVE_KEYS) {
          if (merged.values[key] !== local.values[key]) {
            const nextVal = merged.values[key] ?? '';
            this.cache.set(key, nextVal || null);
            this.local.setItem(key, nextVal);
            if (key !== FIELD_TIMES) changed = true;
          }
        }
        this.modified = merged.modified;
        const modStr = String(this.modified);
        this.cache.set(MODIFIED, modStr);
        this.local.setItem(MODIFIED, modStr);
        if (changed) this.onApply();
      }
      if (remote.snapshot && sameSave(merged, remote.snapshot)) return;
      const written = await this.transport.write(remote.revision, merged);
      if (written) {
        if (!sameSave(merged, this.snapshot())) this.schedule();
        return;
      }
      if (this.disposed || (!uploadOnly && !this.canApply())) return;
    }
    this.schedule();
  }
}
