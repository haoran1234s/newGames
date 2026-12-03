import type { RemoteSave, SaveSnapshot, SaveTransport } from './cloud-save';

const CLOUD_ENV_ID: string = '';

interface WeChatCloud {
  init(options: { env: string }): void;
  callFunction(options: { name: string; data: object }): Promise<{ result: unknown }>;
}

export interface GlobalBoard {
  rows: Array<{ name: string; score: number; rank: number; isSelf: boolean }>;
  self: { score: number; rank: number } | null;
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
}
