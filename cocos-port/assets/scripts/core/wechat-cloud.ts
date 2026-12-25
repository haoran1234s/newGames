import type { RemoteSave, SaveSnapshot, SaveTransport } from './cloud-save';
import type { GlobalBoard } from './ranking';
import { DOLL_IDS, GARDEN_ZONE_IDS, type DollId, type GardenZoneId } from './game-core.ts';

export type IslandSnapshot = { theme: number; decor: number[]; zones: GardenZoneId[]; dolls: DollId[] };
export type IslandNote = { sticker: number; host: DollId; guest: DollId; at: number; sent?: boolean };

export class VisitExpiredError extends Error {
  constructor() { super('邀请已过期或已收回'); }
}
const VISIT_UNAVAILABLE = '串门服务暂不可用，请稍后再试';
const VISIT_TOKEN = /^[0-9a-f]{32}$/;
const validDoll = (v: unknown): v is DollId => typeof v === 'string' && DOLL_IDS.includes(v as DollId);
const validTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** 发送与展示时均只挑选公开字段，避免把完整居民或账号数据带入分享。 */
function islandScene(input: unknown): IslandSnapshot {
  const scene = input as Partial<IslandSnapshot> | null;
  if (!scene || typeof scene.theme !== 'number' || ![0, 1, 2].includes(scene.theme)
    || !Array.isArray(scene.decor) || scene.decor.length !== 3
    || ![...scene.decor].every(i => Number.isInteger(i) && i >= 0 && i <= 4)
    || !Array.isArray(scene.zones) || scene.zones.length < 1 || scene.zones.length > GARDEN_ZONE_IDS.length
    || new Set(scene.zones).size !== scene.zones.length || ![...scene.zones].every(z => GARDEN_ZONE_IDS.includes(z))
    || !Array.isArray(scene.dolls) || scene.dolls.length > 5 || ![...scene.dolls].every(validDoll)) {
    throw new Error('乐园展示信息不完整，请刷新');
  }
  return { theme: scene.theme, decor: [...scene.decor], zones: [...scene.zones], dolls: scene.dolls.length ? [...scene.dolls] : ['cat'] };
}

function islandNote(input: unknown): IslandNote {
  const note = input as Partial<IslandNote> | null;
  if (!note || typeof note.sticker !== 'number' || ![0, 1, 2, 3].includes(note.sticker)
    || !validDoll(note.host) || !validDoll(note.guest) || !validTime(note.at)) throw new Error(VISIT_UNAVAILABLE);
  return { sticker: note.sticker, host: note.host, guest: note.guest, at: note.at };
}

const CLOUD_ENV_ID: string = 'cloud1-d4gxtkl4l255705fc';
export const PROFILE_NAME_LIMIT = 12;
export type ProfileNameSource = 'random' | 'custom' | 'wechat';
export interface PlayerProfile {
  nickname: string;
  avatar: string | null;
  avatarId: DollId;
  starterAvatarId: DollId;
  nameSource: ProfileNameSource;
}
export type ProfileUpdate =
  | { nameSource: 'random' }
  | { nameSource: 'custom' | 'wechat'; nickname: string; avatar?: string }
  | { avatarId: DollId };

export function normalizeProfileName(input: unknown): string | null {
  if (typeof input !== 'string' || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(input)) return null;
  const name = input.trim();
  return name && Array.from(name).length <= PROFILE_NAME_LIMIT ? name : null;
}

export function parsePlayerProfile(input: unknown): PlayerProfile {
  const profile = input as Partial<PlayerProfile> | null;
  const nickname = normalizeProfileName(profile?.nickname);
  if (!nickname || !profile || !['random', 'custom', 'wechat'].includes(profile.nameSource ?? '')) {
    throw new Error('INVALID_PROFILE');
  }
  const avatar = typeof profile.avatar === 'string' && profile.avatar.length <= 512
    && /^https:\/\/(?:thirdwx\.qlogo\.cn|wx\.qlogo\.cn)\/[^\s]+$/i.test(profile.avatar)
    ? profile.avatar : null;
  const avatarId = typeof profile.avatarId === 'string' ? profile.avatarId : 'cat';
  const starterAvatarId = typeof profile.starterAvatarId === 'string' ? profile.starterAvatarId : avatarId;
  return { nickname, avatar, avatarId, starterAvatarId, nameSource: profile.nameSource! };
}

interface WeChatCloud {
  init(options: { env: string }): void;
  callFunction(options: { name: string; data: object }): Promise<{ result: unknown }>;
}

export class WeChatCloudService implements SaveTransport {
  private readonly cloud: WeChatCloud;

  static create(): WeChatCloudService | null {
    if (!CLOUD_ENV_ID) return null;
    const cloud = (globalThis as { wx?: { cloud?: WeChatCloud } }).wx?.cloud;
    if (!cloud?.init || !cloud?.callFunction) return null;
    try {
      cloud.init({ env: CLOUD_ENV_ID });
      return new WeChatCloudService(cloud);
    } catch {
      return null;
    }
  }

  private constructor(cloud: WeChatCloud) { this.cloud = cloud; }

  private async call<T>(data: object): Promise<T> {
    const { result } = await this.cloud.callFunction({ name: 'gameAccount', data });
    if (!result || typeof result !== 'object') throw new Error('云开发响应无效');
    return result as T;
  }

  private async visit(data: object): Promise<Record<string, unknown>> {
    let result: Record<string, unknown>;
    try { result = await this.call<Record<string, unknown>>(data); }
    catch { throw new Error(VISIT_UNAVAILABLE); }
    switch (result.error) {
      case undefined: return result;
      case 'VISIT_SELF': throw new Error('不能给自己的邀请卡留言哦');
      case 'VISIT_EXPIRED': throw new VisitExpiredError();
      case 'VISIT_FULL': throw new Error('这张邀请卡已收满留言');
      case 'VISIT_BUSY': throw new Error('留言板有更新，请再试一次');
      case 'INVALID_NOTE': throw new Error('请重新选择贴纸和团子');
      default: throw new Error(VISIT_UNAVAILABLE);
    }
  }

  async createVisit(scene: IslandSnapshot): Promise<{ token: string; expires: number }> {
    const { token, expires } = await this.visit({ action: 'createVisit', scene: islandScene(scene) });
    if (typeof token !== 'string' || !VISIT_TOKEN.test(token) || !validTime(expires) || !expires) {
      throw new Error(VISIT_UNAVAILABLE);
    }
    return { token, expires };
  }

  async readVisit(token: string): Promise<IslandSnapshot & { photo?: IslandNote }> {
    if (typeof token !== 'string' || !VISIT_TOKEN.test(token)) throw new VisitExpiredError();
    const { scene, photo } = await this.visit({ action: 'readVisit', token, details: true });
    return photo ? { ...islandScene(scene), photo: islandNote(photo) } : islandScene(scene);
  }

  async leaveVisit(token: string, sticker: number, guest: DollId, details = false): Promise<IslandNote & { repeated?: boolean }> {
    if (typeof token !== 'string' || !VISIT_TOKEN.test(token)) throw new VisitExpiredError();
    if (![0, 1, 2, 3].includes(sticker) || !validDoll(guest)) throw new Error('请重新选择贴纸和团子');
    const { note, repeated } = await this.visit({ action: 'leaveVisit', token, sticker, guest, details });
    return details && typeof repeated === 'boolean' ? { ...islandNote(note), repeated } : islandNote(note);
  }

  async myVisits(): Promise<{ notes: IslandNote[]; expires: number }> {
    const { notes, expires } = await this.visit({ action: 'myVisits', details: true });
    if (!validTime(expires) || !Array.isArray(notes) || notes.length > 20) throw new Error(VISIT_UNAVAILABLE);
    return { notes: notes.map(n => n?.sent === true ? { ...islandNote(n), sent: true } : islandNote(n)), expires };
  }

  async closeVisit(): Promise<void> {
    const { closed } = await this.visit({ action: 'closeVisit' });
    if (closed !== true) throw new Error(VISIT_UNAVAILABLE);
  }

  async read(): Promise<RemoteSave> {
    const result = await this.call<RemoteSave>({ action: 'readSave' });
    if (!Number.isSafeInteger(result.revision) || result.revision < 0
      || (result.snapshot === null ? result.revision !== 0
        : !result.snapshot || !Number.isSafeInteger(result.snapshot.modified)
          || !result.snapshot.values || typeof result.snapshot.values !== 'object')) {
      throw new Error('云存档格式无效');
    }
    return result;
  }

  async write(revision: number, snapshot: SaveSnapshot): Promise<boolean> {
    const { written } = await this.call<{ written: boolean }>({ action: 'writeSave', revision, snapshot });
    return written === true;
  }

  async getGlobalRank(): Promise<GlobalBoard> {
    const board = await this.call<GlobalBoard>({ action: 'getGlobalRank' });
    if (!Array.isArray(board.rows)) throw new Error('全服榜响应无效');
    return board;
  }

  async login(): Promise<PlayerProfile> {
    const { profile } = await this.call<{ profile: unknown }>({ action: 'login' });
    return parsePlayerProfile(profile);
  }

  async updateProfile(update: ProfileUpdate): Promise<PlayerProfile> {
    const { error, profile } = await this.call<{ error?: string; profile?: unknown }>({ ...update, action: 'updateProfile' });
    if (error) throw new Error(error);
    return parsePlayerProfile(profile);
  }
}
