import type { KVStorage } from './game-core';

const SAVE_KEYS = [
  'tt_init2', 'tt_schema_v', 'tt_unlock', 'tt_stars', 'tt_coins', 'tt_props2',
  'tt_propSeen', 'tt_rules_seen', 'tt_streak', 'tt_winstreak', 'tt_sign', 'tt_piggy',
  'tt_cosmetics', 'tt_boss_claimed', 'tt_stickers', 'tt_daily', 'tt_garden',
  'tt_shop_ad_day', 'tt_share', 'tt_hint_props', 'tt_rank_v1', 'tt_cloud_best_score',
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

function parse(raw: string | undefined): unknown {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function nonnegative(value: unknown): number {
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : 0;
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

function union(a: unknown, b: unknown): Array<string | number> {
  const items = (v: unknown) => Array.isArray(v) ? v.filter(x => typeof x === 'string' || Number.isSafeInteger(x)) : [];
  return [...new Set<string | number>([...items(a), ...items(b)])];
}

export function mergeSaves(local: SaveSnapshot, remote: SaveSnapshot | null): SaveSnapshot {
  if (!remote) return local;
  const newest = local.modified > remote.modified ? local : remote;
  const oldest = newest === local ? remote : local;
  const values = { ...oldest.values, ...newest.values };
  const a = oldest.values;
  const b = newest.values;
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
  for (const key of ['tt_shop_ad_day', 'tt_share'] as const) {
    if (a[key] && b[key]) values[key] = a[key] > b[key] ? a[key] : b[key];
  }
  return { modified: newest.modified, values };
}

function sameSave(a: SaveSnapshot, b: SaveSnapshot): boolean {
  return a.modified === b.modified && SAVE_KEYS.every(key => a.values[key] === b.values[key]);
}

export class CloudSave implements KVStorage {
  private readonly local: KVStorage;
  private readonly transport: SaveTransport;
  private readonly canApply: () => boolean;
  private readonly onApply: () => void;
  private modified: number;
  private active = false;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: Promise<void> | undefined;

  constructor(local: KVStorage, transport: SaveTransport, canApply: () => boolean, onApply: () => void) {
    this.local = local;
    this.transport = transport;
    this.canApply = canApply;
    this.onApply = onApply;
    this.modified = nonnegative(local.getItem(MODIFIED));
  }

  getItem(key: string): string | null {
    return this.local.getItem(key) || null;
  }

  setItem(key: string, value: string): void {
    if (value === this.getItem(key)) return;
    this.local.setItem(key, value);
    if (this.active && KEYS.has(key)) {
      this.modified = Math.max(Date.now(), this.modified + 1);
      this.local.setItem(MODIFIED, String(this.modified));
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
      void this.sync();
    }, 2000);
  }

  sync(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.canApply()) return this.pending ?? Promise.resolve();
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (!this.pending) {
      this.pending = this.reconcile().catch(() => {}).finally(() => { this.pending = undefined; });
    }
    return this.pending;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
  }

  private snapshot(): SaveSnapshot {
    const values: SaveSnapshot['values'] = {};
    for (const key of SAVE_KEYS) {
      const value = this.getItem(key);
      if (value !== null) values[key] = value;
    }
    return { modified: this.modified, values };
  }

  private async reconcile(): Promise<void> {
    for (let retry = 0; retry < 3; retry++) {
      const remote = await this.transport.read();
      if (this.disposed || !this.canApply()) return;
      const local = this.snapshot();
      const merged = mergeSaves(local, remote.snapshot);
      if (!sameSave(local, merged)) {
        let changed = false;
        for (const key of SAVE_KEYS) {
          if (merged.values[key] !== local.values[key]) {
            this.local.setItem(key, merged.values[key] ?? '');
            changed = true;
          }
        }
        this.modified = merged.modified;
        this.local.setItem(MODIFIED, String(this.modified));
        if (changed) this.onApply();
      }
      if (remote.snapshot && sameSave(merged, remote.snapshot)) return;
      const written = await this.transport.write(remote.revision, merged);
      if (written) {
        if (!sameSave(merged, this.snapshot())) this.schedule();
        return;
      }
      if (this.disposed || !this.canApply()) return;
    }
    this.schedule();
  }
}
