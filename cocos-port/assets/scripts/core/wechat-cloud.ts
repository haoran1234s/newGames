import type { RemoteSave, SaveSnapshot, SaveTransport } from './cloud-save';
import type { GlobalBoard } from './ranking';
import type { DollId } from './game-core';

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
