import { ImageAsset, Layers, Node, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import type { FriendBoardHost, LocalFriendBoardHost } from '../core/ranking';
import type { RankRect } from './rank-view';
import { DESIGN_H, DESIGN_W } from './theme';

const STORAGE_KEY = 'tuanzi_progress_v1';
const DEFAULT_WIDTH = 313;
const DEFAULT_HEIGHT = 381;
const POLL_INTERVAL_MS = 500;
const PULSE_DELAY_MS = 60;

interface OpenData {
  canvas: HTMLCanvasElement;
  postMessage(data: object): void;
}

interface WeChatFriends {
  getOpenDataContext(): OpenData;
  setUserCloudStorage(options: {
    KVDataList: Array<{ key: string; value: string }>;
    success(): void;
    fail(): void;
  }): void;
}

export class WeChatFriendBoard implements FriendBoardHost {
  readonly mode = 'wx-open-data' as const;
  private readonly root: Node;
  private readonly wx: WeChatFriends;
  private readonly openData: OpenData;
  private readonly sim: LocalFriendBoardHost;
  private board?: {
    node: Node;
    image: ImageAsset;
    texture: Texture2D;
    frame: SpriteFrame;
    width: number;
    height: number;
    canvasW: number;
    canvasH: number;
  };
  private timer?: ReturnType<typeof setInterval>;
  private pulseTimer?: ReturnType<typeof setTimeout>;
  private submitted = -1;
  private submitting?: Promise<void>;

  static create(root: Node, sim: LocalFriendBoardHost): WeChatFriendBoard | null {
    const wx = (globalThis as { wx?: WeChatFriends }).wx;
    if (!wx?.getOpenDataContext || !wx?.setUserCloudStorage) return null;
    try {
      const openData = wx.getOpenDataContext();
      return openData?.canvas && typeof openData.postMessage === 'function' ? new WeChatFriendBoard(root, wx, openData, sim) : null;
    } catch {
      return null;
    }
  }

  private constructor(root: Node, wx: WeChatFriends, openData: OpenData, sim: LocalFriendBoardHost) {
    this.root = root;
    this.wx = wx;
    this.openData = openData;
    this.sim = sim;
  }

  async submitFriendProgress(levelReached: number, totalStars: number): Promise<void> {
    await this.sim.submitFriendProgress(levelReached, totalStars);
    this.refreshSimulation();
    const level = Math.min(1_000_000, Math.max(1, Math.floor(levelReached)));
    const stars = Math.min(3_000_000, Math.max(0, Math.floor(totalStars)));
    const score = level * 3_000_001 + stars;
    if ((level === 1 && stars === 0) || !Number.isSafeInteger(score) || score <= this.submitted) return;
    while (this.submitting) {
      await this.submitting;
      if (score <= this.submitted) return;
    }
    const value = JSON.stringify({ level, stars, wxgame: { score, update_time: Math.floor(Date.now() / 1000) } });
    this.submitting = new Promise<boolean>(resolve => this.wx.setUserCloudStorage({
      KVDataList: [{ key: STORAGE_KEY, value }],
      success: () => resolve(true),
      fail: () => resolve(false),
    })).then(ok => {
      if (!ok) return;
      this.submitted = score;
      if (this.board && this.send({ type: 'refresh' })) this.pulseUpload();
    }).catch(() => {}).finally(() => { this.submitting = undefined; });
    await this.submitting;
  }

  refreshSimulation(): void {
    if (this.board && this.send({ type: 'simulation', rows: this.simulationRows(), selfName: this.selfName() })) {
      this.pulseUpload();
    }
  }

  showBoard(slot: 'tab' | 'win-surpass', rect: RankRect): void {
    if (slot !== 'tab') {
      this.hideBoard();
      return;
    }
    if (!this.board) {
      const canvas = this.openData.canvas;
      const canvasW = Math.max(1, Math.round(rect.w) || DEFAULT_WIDTH);
      const canvasH = Math.max(1, Math.round(rect.h) || DEFAULT_HEIGHT);
      const node = new Node('WeChatFriends');
      node.layer = Layers.Enum.UI_2D;
      const transform = node.addComponent(UITransform);
      const image = new ImageAsset();
      const texture = new Texture2D();
      const frame = new SpriteFrame();
      this.board = { node, image, texture, frame, width: rect.w, height: rect.h, canvasW, canvasH };
      try {
        // 共享画布与显示槽位保持 1:1 比例，避免纵向压扁与非等比缩放糊字
        canvas.width = canvasW;
        canvas.height = canvasH;
        image.reset(canvas);
        texture.image = image;
        texture.create(canvasW, canvasH);
        frame.texture = texture;
        frame.packable = false;
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = frame;
        transform.setContentSize(rect.w, rect.h);
        node.setPosition(rect.x + rect.w / 2 - DESIGN_W / 2, DESIGN_H / 2 - rect.y - rect.h / 2);
        this.root.addChild(node);
        if (!this.send({ type: 'show', rows: this.simulationRows(), selfName: this.selfName() })) {
          this.hideBoard();
          return;
        }
        this.pulseUpload();
        // 低频兜底轮询用于承接异步好友云数据和远程头像加载完成后的重绘
        this.timer = setInterval(() => this.uploadCanvas(), POLL_INTERVAL_MS);
      } catch {
        this.hideBoard();
      }
    }
  }

  getSimEntries() {
    return this.board ? null : this.sim.getSimEntries();
  }

  private selfName(): string {
    return this.sim.getSimEntries().find(entry => entry.isSelf)?.name ?? '';
  }

  private simulationRows() {
    return this.sim.getSimEntries().map(entry => ({
      nickname: entry.isSelf && entry.name !== '我' ? `${entry.name}（我）` : entry.name,
      level: entry.score, stars: entry.subScore ?? 0, avatarId: entry.avatarDoll, isSelf: entry.isSelf,
    }));
  }

  scrollBoard(dy: number): boolean {
    if (!this.board) return false;
    const sent = this.send({ type: 'scroll', pixels: dy * this.board.canvasH / this.board.height });
    if (sent) this.pulseUpload();
    return sent;
  }

  hideBoard(): void {
    if (!this.board) return;
    this.send({ type: 'hide' });
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (this.pulseTimer !== undefined) clearTimeout(this.pulseTimer);
    this.pulseTimer = undefined;
    const { node, image, texture, frame } = this.board;
    node.active = false;
    node.destroy();
    frame.destroy();
    texture.destroy();
    image.destroy();
    this.board = undefined;
  }

  private uploadCanvas(): void {
    if (!this.board) return;
    try {
      this.board.texture.uploadData(this.openData.canvas);
    } catch {
      this.hideBoard();
    }
  }

  /** 交互触发后立即同步上传纹理，并补一次短延迟回刷覆盖开放域下一帧绘制 */
  private pulseUpload(): void {
    this.uploadCanvas();
    if (this.pulseTimer !== undefined) clearTimeout(this.pulseTimer);
    this.pulseTimer = setTimeout(() => {
      this.pulseTimer = undefined;
      this.uploadCanvas();
    }, PULSE_DELAY_MS);
  }

  private send(message: object): boolean {
    try {
      this.openData.postMessage(message);
      return true;
    } catch {
      return false;
    }
  }
}
