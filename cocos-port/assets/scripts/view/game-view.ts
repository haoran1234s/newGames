/**
 * 游戏主组件：加载素材 → 驱动玩法核心与表现层 → 处理点击
 * 主循环与原型一致：顿帧期间逻辑时间放慢到 8%，视觉层按真实时间推进
 */
import { _decorator, assetManager, Component, input, Input, EventTouch, sys, game as ccGame, Game, ImageAsset, Node, SpriteFrame, Texture2D, view } from 'cc';
import { ClawGame, CONFIG, DAILY_UNLOCK_LEVEL, PROP_IDS, BOOST_IDS, ECONOMY, STICKERS_PER_PAGE, DOLL_IDS } from '../core/game-core';
import type { KVStorage, SceneName } from '../core/game-core';
import { RewardedVideo } from '../core/rewarded-video';
import { createTracker } from '../core/analytics';
import { LocalFriendBoardHost, LocalSimRankingProvider, isoWeekId, randomProfileName } from '../core/ranking';
import type { FriendBoardHost } from '../core/ranking';
import { CachedKVStorage, CloudSave } from '../core/cloud-save';
import { normalizeProfileName, parsePlayerProfile, PROFILE_NAME_LIMIT, WeChatCloudService } from '../core/wechat-cloud';
import type { PlayerProfile, ProfileUpdate } from '../core/wechat-cloud';
import { WeChatFriendBoard } from './wechat-friend-board';
import { GameClubEntry, type ClubHost } from './game-club';
import { Art, StartupArt } from './art';
import { WeChatPlayback, VOICE_DIR } from './audio-playback';
import { Ctx2D } from './ctx2d';
import {
  Renderer, BTN, PROP_BTN, PROP_POPUP, PROP_POPUP_REWARD, PROP_POPUP_USE, HUB_TABS, SHOP_CARD,
  SHOP_AD, COLLECTION_BACK, CODEX_PAGE_BTN, CODEX_PAGES, ALBUM_PAGE_BTN,
  STASH_SLOT, STASH_BOX, PREP_BOOST, STICKER_CELL, PROFILE_BTN, PROFILE_PANEL, AVATAR_PAGES, profileAvatarCell,
} from './renderer';
import type { Rect } from './renderer';
import { createMapLayout, screenVerticalBounds, wechatCapsuleBottom, wechatVerticalSafeArea } from './map-layout';
import type { WeChatWindowInfo } from './map-layout';
import { PLAY_TAP, TOOL_FRAME } from './play-layout';
import { DESIGN_W, DESIGN_H, FONT_FAMILY, PAL } from './theme';
import { HomeLoadingState, HomeView, HOME_RETRY, HOME_SHORTCUTS, homeMuteTop } from './home-view';
import { listenWheelInvites, ShareCards, wheelCard } from './share-card';
import type { ShareCard } from './share-card';

const { ccclass } = _decorator;

const LOCAL_PROFILE_KEY = 'tt_local_profile';
type KeyboardListener = (event: { value: string }) => void;
interface WeChatProfileButton {
  onTap(listener: (result: { userInfo?: { nickName?: string; avatarUrl?: string } }) => void): void;
  show(): void;
  destroy(): void;
}
interface WeChatProfileInput {
  showKeyboard(options: { defaultValue: string; maxLength: number; multiple: boolean; confirmHold: boolean; confirmType: string; fail(): void }): void;
  hideKeyboard(): void;
  onKeyboardConfirm(listener: KeyboardListener): void;
  offKeyboardConfirm(listener: KeyboardListener): void;
  onKeyboardComplete(listener: KeyboardListener): void;
  offKeyboardComplete(listener: KeyboardListener): void;
  createUserInfoButton?(options: { type: 'text'; text: string; withCredentials: boolean; style: Record<string, number | string> }): WeChatProfileButton;
}
const wxProfileInput = () => (globalThis as { wx?: Partial<WeChatProfileInput> }).wx;

const hitRect = (x: number, y: number, r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
/** 手指移动超过这个距离（设计像素）就算拖动地图，抬手时不再当作点关卡 */
const DRAG_SLOP = 8;

/** 选关地图上一次按下的拖动状态 */
interface MapDrag {
  /** 触摸 ID（防多指串扰） */
  touchId: number;
  /** 按下位置（原型坐标） */
  x: number;
  y: number;
  /** 上一次移动的 y 与时间（毫秒），用来估算抬手速度 */
  lastY: number;
  lastT: number;
  /** 手指竖向速度（px/秒，向下为正，指数平滑） */
  vy: number;
  /** 是否已经超过拖动阈值 */
  moved: boolean;
  /** 按下时地图正在惯性滑动：这一下只是按停，不点关卡 */
  caught: boolean;
}

/** 供自动化测试与 AI 调试器定位点击的语义按钮矩形（设计坐标系 375×667，左上角为原点） */
export interface SemanticButton {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  label?: string;
}

const semBtn = (r: Rect, label?: string): SemanticButton => ({
  x: Number(r.x.toFixed(1)),
  y: Number(r.y.toFixed(1)),
  w: Number(r.w.toFixed(1)),
  h: Number(r.h.toFixed(1)),
  cx: Number((r.x + r.w / 2).toFixed(1)),
  cy: Number((r.y + r.h / 2).toFixed(1)),
  ...(label ? { label } : {}),
});

/** 启动页浮层控制器接口（由 web-mobile 模板注入，其他平台可省略） */
interface BootUI {
  progress?: (pct: number, text?: string) => void;
  done?: () => void;
  fail?: (detail?: string, title?: string) => void;
}

function wxWindowInfo(): WeChatWindowInfo | null {
  const wx = (globalThis as { wx?: { getWindowInfo?: () => WeChatWindowInfo } }).wx;
  return wx?.getWindowInfo?.() ?? null;
}

function homeCapsuleBottom(): number | null {
  const wx = (globalThis as { wx?: {
    getMenuButtonBoundingClientRect?: () => { bottom: number };
    getWindowInfo?: () => WeChatWindowInfo;
  } }).wx;
  if (!wx) return null;
  const menuBottom = wx.getMenuButtonBoundingClientRect?.()?.bottom ?? 0;
  return wechatCapsuleBottom(wx.getWindowInfo?.(), menuBottom, DESIGN_W, DESIGN_H) ?? 0;
}

function gameScreenBounds() {
  return screenVerticalBounds(DESIGN_H, view.getFrameSize().height, view.getScaleY() / view.getDevicePixelRatio());
}

/** 优先读取微信窗口真实 safeArea（突破 SHOW_ALL 的 0..667 钳制，完整利用全面屏上下安全区），其余平台回退 Cocos 安全区 */
function gameSafeBounds(screenTop: number, screenBottom: number): { safeTop: number; safeBottom: number } {
  const wxSafe = wechatVerticalSafeArea(wxWindowInfo(), DESIGN_W, DESIGN_H, screenTop, screenBottom);
  if (wxSafe) return wxSafe;
  const safe = sys.getSafeAreaRect(false);
  return { safeTop: DESIGN_H - safe.y - safe.height, safeBottom: DESIGN_H - safe.y };
}

class LoadingScreen {
  readonly state: HomeLoadingState;
  private readonly art = new StartupArt();
  private readonly ctx: Ctx2D;
  private readonly artwork: HomeView;
  private readonly muteTop: number;

  constructor(private readonly node: Node, initialProgress = 0) {
    const bounds = gameScreenBounds();
    const safe = gameSafeBounds(bounds.screenTop, bounds.screenBottom);
    this.muteTop = homeMuteTop(homeCapsuleBottom(), safe.safeTop);
    this.state = new HomeLoadingState(initialProgress);
    this.ctx = new Ctx2D(node, this.art, DESIGN_W, DESIGN_H, FONT_FAMILY);
    this.artwork = new HomeView(this.ctx);
    this.art.load(() => {
      if (this.node.isValid) this.draw(null);
    });
    this.draw(null);
  }

  draw(renderer: Renderer | null): void {
    this.artwork.setScreenBounds(gameScreenBounds());
    this.ctx.begin();
    if (renderer) renderer.drawHomeHandoff(this.state, this.artwork);
    else this.artwork.drawLoading(this.state, 1, 0, undefined, this.muteTop);
    this.ctx.end();
  }

  destroy(): void {
    this.node.active = false;
    this.node.destroy();
    this.art.release();
  }
}

@ccclass('GameView')
export class GameView extends Component {
  private rewardedVideo?: RewardedVideo;
  private readonly gameClub = new GameClubEntry(
    () => (globalThis as { wx?: ClubHost }).wx,
    { fill: PAL.cream, border: PAL.line, text: PAL.ink },
  );
  private watchingReward = false;
  private readonly track = createTracker();
  private game: ClawGame | null = null;
  private renderer: Renderer | null = null;
  private ranking: LocalSimRankingProvider | null = null;
  private friendHost: FriendBoardHost | null = null;
  private cloudSave: CloudSave | null = null;
  private profileCloud: WeChatCloudService | null = null;
  private profileSynced = false;
  private simFriends: LocalFriendBoardHost | null = null;
  private profileButton?: WeChatProfileButton;
  private closeProfileKeyboard?: () => void;
  private avatarTexture?: Texture2D;
  private audio?: WeChatPlayback;
  private readonly shareCards = new ShareCards();
  private stopWheelInvites?: () => void;
  private inviteNotice = false;
  private art?: Art;
  /** 选关地图正在进行的拖动（没按在地图上时为 null） */
  private mapDrag: MapDrag | null = null;
  /** 排行榜列表纵向轻滑状态 */
  private rankDrag: { touchId: number; startX: number; startY: number; lastY: number; moved: boolean } | null = null;
  private lastSyncedWinDelta: ClawGame['lastWinDelta'] = null;
  private lastSceneForLayout: SceneName = 'menu';
  private lastUnlockForLayout = 1;
  private loading: LoadingScreen | null = null;
  private listenersBound = false;
  private booting = false;
  private hidden = false;
  /** 自动化截图/步进测试期间冻结实时 RAF，由 advanceTime 确定性推进 */
  private testFrozen = false;

  async start(): Promise<void> {
    this.bindInputListeners();
    await this.bootGame();
  }

  private bindInputListeners(): void {
    if (this.listenersBound) return;
    this.listenersBound = true;
    input.on(Input.EventType.TOUCH_START, this.onTouch, this);
    input.on(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
    input.on(Input.EventType.TOUCH_END, this.onTouchEnd, this);
    input.on(Input.EventType.TOUCH_CANCEL, this.onTouchCancel, this);
    ccGame.on(Game.EVENT_HIDE, this.onHide, this);
    ccGame.on(Game.EVENT_SHOW, this.onShow, this);
  }

  private async bootGame(): Promise<void> {
    if (this.booting) return;
    this.booting = true;
    const bootUI = (globalThis as { __bootUI?: BootUI }).__bootUI;
    const isWeChat = sys.platform === sys.Platform.WECHAT_GAME;
    try {
      // 微信小游戏首屏 first-screen.js 推进至 30%，LoadingScreen 从 30% 无缝接力
      if (!bootUI && isWeChat) {
        if (this.loading) this.loading.state.reset(0.3);
        else this.showLoading(0.3);
      }
      const startBase = this.loading ? 0.3 : 0;
      const artSpan = isWeChat ? 0.56 : 0.68;
      bootUI?.progress?.(68, '正在布置团子温泉岛…');
      const art = new Art();
      await art.load(p => {
        bootUI?.progress?.(68 + p * 24, `正在装填软糯团子 ${Math.round(p * 100)}%`);
        this.loading?.state.progress(startBase + p * artSpan);
      });
      if (!this.isValid) return;
      const bundle = assetManager.getBundle('game-art');
      if (bundle) {
        this.audio?.destroy();
        this.audio = new WeChatPlayback(this.node, bundle);
        if (this.hidden) this.audio.suspend();
        if (isWeChat) {
          bootUI?.progress?.(94, '正在准备音效…');
          this.loading?.state.progress(0.92);
          await this.audio.prepareForBoot().catch(error => console.warn('首屏音频准备失败:', error));
          this.loading?.state.progress(0.98);
        }
      }
      if (!this.isValid) return;
      const ctx = new Ctx2D(this.node, art, DESIGN_W, DESIGN_H, FONT_FAMILY);
      // sys.localStorage 在 Web 与各小游戏平台均已适配
      const cloud = isWeChat ? WeChatCloudService.create() : null;
      let friendHost: FriendBoardHost;
      let renderer: Renderer | null = null;
      if (cloud) {
        this.cloudSave = new CloudSave(sys.localStorage, cloud, () => this.canApplyCloudSave(), () => {
          this.resizeMap();
          renderer?.invalidate();
          void this.submitFriendProgress(game, friendHost);
          void renderer?.rank.refresh();
        });
      }
      const storage: KVStorage = this.cloudSave ?? new CachedKVStorage(sys.localStorage);
      const game = new ClawGame({
        storage, emit: e => renderer?.onEvent(e), intro: true, track: this.track,
        share: title => this.shareCards.share(this.currentShareCard(title)),
      });
      const ranking = new LocalSimRankingProvider(storage, () => game.dailyRec.day);
      const simFriends = new LocalFriendBoardHost(storage);
      friendHost = (cloud ? WeChatFriendBoard.create(this.node, simFriends) : null) ?? simFriends;
      renderer = new Renderer(ctx, game, storage, this.audio, isWeChat, ranking, friendHost);
      if (!isWeChat) {
        void this.audio?.prepare(renderer.sfx.hasSynth ? [VOICE_DIR] : undefined)
          .catch(error => console.warn('后台音频准备失败:', error));
      }
      if (this.hidden) renderer.sfx.suspend();
      if (cloud) renderer.rank.loadGlobal = async () => {
        await this.cloudSave?.sync();
        return cloud.getGlobalRank();
      };
      renderer.garden.onPlay = () => this.enterLevel(Math.max(0, game.unlock - 1));
      this.game = game;
      this.renderer = renderer;
      this.art = art;
      art.onShellReady = () => renderer.invalidate();
      const shareImage = (name: string) => {
        const frame = art.frame(name);
        if (!frame || !(frame.texture instanceof Texture2D)) return null;
        const image = frame.texture.image?.data;
        if (!image || ArrayBuffer.isView(image)) return null;
        const { x, y, width, height } = frame.rect;
        return { image, x, y, width, height };
      };
      this.shareCards.onTrack = channel => this.track('share', { channel, scene: game.scene });
      const logo = shareImage('ui/home-logo');
      const cat = shareImage('dolls/cat-happy');
      this.shareCards.setArtwork(name => name === 'ui/home-logo' ? logo : cat);
      if (isWeChat) {
        const names = ['ui/home-logo', 'dolls/cat-happy'] as const;
        const sources = { 'ui/home-logo': logo, 'dolls/cat-happy': cat };
        for (const name of names) {
          void art.loadShareImage(name)?.then(asset => {
            if (!this.isValid) return;
            const image = asset.data;
            if (!image || ArrayBuffer.isView(image)) return;
            sources[name] = { image, x: 0, y: 0, width: asset.width, height: asset.height };
            this.shareCards.setArtwork(key => sources[key]);
          }).catch(() => {});
        }
      }
      renderer.rank.onShare = card => this.shareCards.share(card, text => renderer?.showToast(text));
      renderer.garden.party.onShare = result => this.shareCards.share(wheelCard(result), text => renderer?.showToast(text));
      const social = renderer.garden.journal.social;
      social.service = cloud;
      social.onShare = token => this.shareCards.share({
        title: '我的团子小岛开放啦！带只团子来合影吧', tag: '小岛日记 · 串门邀请',
        value: '来串门呀', caption: '带上团子，留一张合影',
        detail: '乐园 → 小岛日记 → 好友串门  ·  邀请有效期 72 小时', accent: 'mint', visitToken: token,
      }, text => renderer?.showToast(text));
      // 后台核验发现邀请过期时刷新红点
      social.onChange = () => renderer?.invalidate();
      if (isWeChat) {
        this.shareCards.attachMenu(() => this.currentShareCard());
        this.stopWheelInvites?.();
        this.stopWheelInvites = listenWheelInvites(invite => {
          renderer?.garden.party.invite(invite);
          this.inviteNotice = true;
          renderer?.invalidate();
        }, token => {
          social.receive(token);
          this.inviteNotice = true;
          renderer?.invalidate();
        });
      }
      this.ranking = ranking;
      this.friendHost = friendHost;
      this.simFriends = simFriends;
      this.profileCloud = cloud;
      renderer.profileWeChat = isWeChat;
      const starterAvatarId = DOLL_IDS[Math.floor(Math.random() * DOLL_IDS.length)];
      let profile: PlayerProfile = { nickname: randomProfileName(), avatar: null, nameSource: 'random',
        avatarId: starterAvatarId, starterAvatarId };
      if (!isWeChat) {
        try { profile = parsePlayerProfile(JSON.parse(sys.localStorage.getItem(LOCAL_PROFILE_KEY) ?? 'null')); }
        catch { this.storeLocalProfile(profile); }
      }
      this.applyProfile(profile);
      this.lastUnlockForLayout = game.unlock;
      this.lastSceneForLayout = game.scene;
      this.resizeMap();
      void this.submitFriendProgress(game, simFriends).then(() => renderer?.rank.refresh());
      view.off('canvas-resize', this.resizeMap, this);
      view.on('canvas-resize', this.resizeMap, this);
      // 仅在非微信小游戏平台挂载自动化测试与调试句柄，避免生产小游戏包暴露全局态入口
      if (!isWeChat) {
        Object.assign(globalThis, {
          __game: game,
          __view: this,
          advanceTime: (ms: number) => this.advanceTime(ms),
          render_game_to_text: () => this.renderGameToText(),
          setTestFrozen: (frozen: boolean) => this.setTestFrozen(frozen),
        });
      }
      // 先完成首帧绘制再淡出启动浮层，避免切换瞬间出现空白帧
      renderer.render();
      this.loading?.state.finish();
      bootUI?.done?.();
      void this.loginProfile();
      if (this.cloudSave) {
        this.cloudSave.start();
        void this.cloudSave.sync().then(() => {
          if (this.isValid && friendHost.mode !== 'local-sim') return this.submitFriendProgress(game, friendHost);
        });
      }
    } catch (err) {
      console.error('游戏启动失败:', err);
      const detail = err instanceof Error ? err.message : String(err);
      bootUI?.fail?.(detail, '游戏素材加载失败，请点击重试');
      if (this.loading) {
        this.loading.state.fail();
        this.loading.draw(null);
      }
    } finally {
      this.booting = false;
    }
  }

  private showLoading(initialProgress = 0): void {
    const node = new Node('Loading');
    node.layer = this.node.layer;
    this.node.addChild(node);
    this.loading = new LoadingScreen(node, initialProgress);
  }

  onDestroy(): void {
    this.rewardedVideo?.dispose();
    this.rewardedVideo = undefined;
    this.gameClub.hide();
    this.art?.releaseShells();
    this.loading?.destroy();
    this.loading = null;
    this.cloudSave?.dispose();
    this.closeProfile();
    this.releaseProfileAvatar();
    this.renderer?.rank.clearFriendHost();
    this.renderer?.releaseTextBatch();
    this.stopWheelInvites?.();
    this.shareCards.dispose();
    this.renderer?.stopRecurringSfx();
    this.renderer?.sfx.destroy();
    this.audio?.destroy();
    view.off('canvas-resize', this.resizeMap, this);
    input.off(Input.EventType.TOUCH_START, this.onTouch, this);
    input.off(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
    input.off(Input.EventType.TOUCH_END, this.onTouchEnd, this);
    input.off(Input.EventType.TOUCH_CANCEL, this.onTouchCancel, this);
    ccGame.off(Game.EVENT_HIDE, this.onHide, this);
    ccGame.off(Game.EVENT_SHOW, this.onShow, this);
    if (ccGame.frameRate === 30) ccGame.frameRate = 60;
  }

  private currentShareCard(title?: string): ShareCard {
    const { game, renderer } = this;
    if (game?.scene === 'garden') {
      const solved = renderer?.garden.party.result;
      if (solved) return wheelCard(solved);
    }
    if (game?.scene === 'rank' && renderer) return renderer.rank.shareCard();
    if (game?.scene === 'win') {
      return {
        title: `我在团子抓抓乐的${game.levelLabel}拿下 ${game.winScore} 分！`,
        tag: game.daily ? '每日挑战' : '过关手账', value: String(game.winScore), caption: '本局得分',
        detail: `${game.daily ? '每日挑战' : game.levelLabel} · ${game.winStars} 星过关 · 连击 ×${game.maxCombo}`, accent: 'coral',
      };
    }
    if (game?.scene === 'fail') {
      return {
        title: title ?? `我在${game.levelLabel}卡住了，快来帮我捞团子！`,
        tag: '团子求助', value: String(game.score), caption: '本局得分',
        detail: `${game.levelLabel} · ${game.failGap().text}`, accent: 'mint',
      };
    }
    return {
      title: '团子抓抓乐 · 来一起捞团子！', tag: '我的闯关手账',
      value: String(game?.unlock ?? 1), caption: '当前解锁关卡', detail: '瞄准放钩，凑齐三只团子', accent: 'mint',
    };
  }

  private resizeMap(): void {
    if (!this.renderer) return;
    const { screenTop, screenBottom } = gameScreenBounds();
    const { safeTop, safeBottom } = gameSafeBounds(screenTop, screenBottom);
    const capsuleBottom = homeCapsuleBottom();
    this.renderer.setHomeMuteTop(capsuleBottom);
    if (this.mapDrag) {
      this.mapDrag = null;
      this.renderer.endMapDrag();
    }
    this.rankDrag = null;
    this.lastUnlockForLayout = this.game?.unlock ?? this.lastUnlockForLayout;
    this.renderer.setMapLayout(createMapLayout(
      DESIGN_H, this.renderer.mapHeight(), screenTop, screenBottom, safeTop, safeBottom, capsuleBottom ?? screenTop,
    ));
    if (this.renderer.profileOpen) this.syncProfileButton();
  }

  /** 切到后台（来电、切应用、小游戏被挂起）时自动暂停并取消进行中的拖拽，回来先看到暂停卡片再继续 */
  private onHide(): void {
    this.hidden = true;
    this.gameClub.hide();
    this.closeProfileKeyboard?.();
    this.destroyProfileButton();
    if (this.mapDrag) {
      this.mapDrag = null;
      this.renderer?.endMapDrag();
    }
    this.rankDrag = null;
    this.renderer?.rank.clearFriendHost();
    this.renderer?.garden.touchCancel();
    this.renderer?.closePropPopup();
    this.renderer?.stopRecurringSfx();
    if (!this.watchingReward) this.game?.pause();
    if (this.renderer) this.renderer.sfx.suspend();
    else this.audio?.suspend();
    void this.cloudSave?.syncOnHide();
  }

  private onShow(): void {
    this.hidden = false;
    if (this.renderer) this.renderer.sfx.show();
    else this.audio?.show();
    this.renderer?.resumeRecurringSfx();
    this.renderer?.invalidate();
    if (this.renderer?.profileOpen) this.syncProfileButton();
    void this.cloudSave?.sync();
  }

  private canApplyCloudSave(): boolean {
    const scene = this.game?.scene;
    return !this.watchingReward && scene !== undefined && scene !== 'play';
  }

  private storeLocalProfile(profile: PlayerProfile): void {
    try { sys.localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(profile)); } catch { /* 本地储存不可用 */ }
  }

  private applyProfile(profile: PlayerProfile): void {
    const renderer = this.renderer;
    if (!renderer) return;
    if (!DOLL_IDS.includes(profile.avatarId)) profile = { ...profile, avatarId: 'cat' };
    if (!DOLL_IDS.includes(profile.starterAvatarId)) profile = { ...profile, starterAvatarId: profile.avatarId };
    const avatarChanged = renderer.profile?.avatar !== profile.avatar;
    renderer.profile = profile;
    this.ranking?.setSelfProfile(profile.nickname, profile.avatarId);
    this.simFriends?.setSelfProfile(profile.nickname, profile.avatarId);
    if (this.friendHost instanceof WeChatFriendBoard) this.friendHost.refreshSimulation();
    renderer.rank.setSelfProfile(profile.nickname, profile.avatarId);
    renderer.invalidate();
    if (avatarChanged) this.loadProfileAvatar();
  }

  private releaseProfileAvatar(): void {
    this.renderer?.profileAvatar?.destroy();
    if (this.renderer) this.renderer.profileAvatar = null;
    this.renderer?.rank.setSelfAvatarFrame(null);
    this.avatarTexture?.destroy();
    this.avatarTexture = undefined;
  }

  private loadProfileAvatar(): void {
    const renderer = this.renderer;
    this.releaseProfileAvatar();
    const url = renderer?.profile?.avatar;
    if (!renderer || !url) return;
    assetManager.loadRemote<ImageAsset>(url, { ext: '.jpg' }, (error, image) => {
      if (error || !image || !this.isValid || renderer.profile?.avatar !== url || renderer.profileAvatar) return;
      const texture = new Texture2D();
      texture.image = image;
      const frame = new SpriteFrame();
      frame.texture = texture;
      this.avatarTexture = texture;
      renderer.profileAvatar = frame;
      renderer.rank.setSelfAvatarFrame(frame);
      renderer.invalidate();
    });
  }

  private async loginProfile(): Promise<void> {
    const { profileCloud, renderer } = this;
    if (!profileCloud || !renderer || this.profileSynced || renderer.profileBusy) return;
    renderer.profileBusy = true;
    this.destroyProfileButton();
    try {
      const profile = await profileCloud.login();
      if (this.isValid && renderer === this.renderer) {
        this.profileSynced = true;
        this.applyProfile(profile);
      }
    } catch {
      if (this.isValid && renderer.profileOpen) renderer.showToast('微信登录暂不可用，请稍后再试');
    } finally {
      renderer.profileBusy = false;
      renderer.invalidate();
      if (renderer.profileOpen) this.syncProfileButton();
    }
  }

  private async saveProfile(update: ProfileUpdate): Promise<void> {
    const renderer = this.renderer;
    const current = renderer?.profile;
    if (!renderer || !current || renderer.profileBusy || !renderer.profileOpen) return;
    renderer.profileBusy = true;
    this.destroyProfileButton();
    renderer.invalidate();
    try {
      let profile: PlayerProfile;
      const choosingAvatar = 'avatarId' in update;
      if (renderer.profileWeChat) {
        if (!this.profileCloud) throw new Error('CLOUD_UNAVAILABLE');
        if (choosingAvatar) await this.cloudSave?.sync();
        profile = await this.profileCloud.updateProfile(update);
        this.profileSynced = true;
      } else {
        profile = choosingAvatar ? { ...current, avatarId: update.avatarId, avatar: null } : update.nameSource === 'random'
          ? { ...current, nickname: randomProfileName(current.nickname), nameSource: 'random' }
          : { ...current, nickname: update.nickname, nameSource: 'custom' };
        this.storeLocalProfile(profile);
      }
      if (this.isValid && renderer === this.renderer) {
        this.applyProfile(profile);
        if (choosingAvatar) renderer.profileAvatarPicker = false;
        renderer.showToast(choosingAvatar ? '头像已更新' : '昵称已更新');
      }
    } catch (error) {
      if (!this.isValid) return;
      const code = error instanceof Error ? error.message : '';
      renderer.showToast(code === 'INVALID_NAME' ? '请输入 1–12 字的昵称，不含换行或控制字符'
        : code === 'NAME_REJECTED' ? '昵称未通过审核，请换一个'
          : code === 'WECHAT_PLACEHOLDER' ? '微信未提供真实昵称，请手动输入'
            : code === 'MODERATION_UNAVAILABLE' ? '昵称审核暂不可用，原昵称未修改'
              : code === 'AVATAR_LOCKED' ? '头像尚未解锁或乐园进度未同步，请稍后再试'
              : '资料保存失败，请稍后再试');
    } finally {
      renderer.profileBusy = false;
      renderer.invalidate();
      if (renderer.profileOpen) this.syncProfileButton();
    }
  }

  private editProfileName(): void {
    const renderer = this.renderer;
    const profile = renderer?.profile;
    if (!renderer || !profile || renderer.profileBusy || this.closeProfileKeyboard) return;
    const save = (value: string) => {
      const nickname = normalizeProfileName(value);
      if (!nickname) renderer.showToast('请输入 1–12 字的昵称，不含换行或控制字符');
      else if (nickname !== profile.nickname) void this.saveProfile({ nameSource: 'custom', nickname });
    };
    if (!renderer.profileWeChat) {
      const entered = globalThis.prompt?.('输入昵称（最多 12 字）', profile.nickname);
      if (entered != null) save(entered);
      return;
    }
    const wx = wxProfileInput();
    if (!wx?.showKeyboard || !wx.hideKeyboard || !wx.onKeyboardConfirm || !wx.offKeyboardConfirm
      || !wx.onKeyboardComplete || !wx.offKeyboardComplete) {
      renderer.showToast('当前微信版本不支持改名，请更新后再试');
      return;
    }
    this.destroyProfileButton();
    const cleanup = () => {
      if (this.closeProfileKeyboard === close) this.closeProfileKeyboard = undefined;
      wx.offKeyboardConfirm?.(confirm);
      wx.offKeyboardComplete?.(complete);
    };
    const close = () => { cleanup(); wx.hideKeyboard?.(); };
    const complete = () => { cleanup(); this.syncProfileButton(); };
    const confirm: KeyboardListener = ({ value }) => { complete(); save(value); };
    const fail = () => { complete(); renderer.showToast('无法打开键盘，请稍后再试'); };
    this.closeProfileKeyboard = close;
    try {
      wx.onKeyboardConfirm(confirm);
      wx.onKeyboardComplete(complete);
      wx.showKeyboard({ defaultValue: profile.nickname, maxLength: PROFILE_NAME_LIMIT, multiple: false,
        confirmHold: false, confirmType: 'done', fail });
    } catch { fail(); }
  }

  private destroyProfileButton(): void {
    const button = this.profileButton;
    this.profileButton = undefined;
    button?.destroy();
  }

  private syncProfileButton(): void {
    this.destroyProfileButton();
    if (this.hidden || this.closeProfileKeyboard || !this.renderer?.profileOpen
        || this.renderer.profileAvatarPicker || this.renderer.profileBusy || !this.renderer.profileWeChat) return;
    const wx = wxProfileInput();
    if (!wx?.createUserInfoButton) return;
    const scale = view.getScaleY() / view.getDevicePixelRatio();
    const { width, height } = view.getFrameSize();
    if (!(scale > 0 && width > 0 && height > 0)) return;
    const r = PROFILE_BTN.wechat;
    try {
      const button = wx.createUserInfoButton({
        type: 'text', text: r.label, withCredentials: false, style: {
          left: (width - DESIGN_W * scale) / 2 + r.x * scale, top: (height - DESIGN_H * scale) / 2 + r.y * scale,
          width: r.w * scale, height: r.h * scale, color: '#00000000', backgroundColor: '#00000000',
        },
      });
      this.profileButton = button;
      button.onTap(({ userInfo }) => {
        if (this.profileButton !== button || !this.renderer?.profileOpen || this.renderer.profileBusy) return;
        const nickname = userInfo?.nickName;
        if (!nickname) this.renderer.showToast('未获取微信资料，可继续使用游戏昵称');
        else void this.saveProfile({ nameSource: 'wechat', nickname, avatar: userInfo?.avatarUrl });
      });
      button.show();
    } catch { this.destroyProfileButton(); }
  }

  /** 只在首页静止时显示，和左下角「我的信息」左右对称；弹层打开或开场动画中收起。 */
  private syncGameClub(): void {
    const { game, renderer } = this;
    if (!game || !renderer || this.hidden || game.scene !== 'menu'
        || renderer.profileOpen || renderer.homeAudioOpen || renderer.homeStarting) {
      this.gameClub.hide();
      return;
    }
    const mine = renderer.profileHomeButton;
    this.gameClub.sync(
      { x: DESIGN_W - mine.x - mine.w, y: mine.y, w: mine.w, h: mine.h },
      { width: view.getFrameSize().width, height: view.getFrameSize().height, scale: view.getScaleY() / view.getDevicePixelRatio(), designW: DESIGN_W, designH: DESIGN_H },
    );
  }

  private closeProfile(): void {
    if (this.renderer) {
      this.renderer.profileOpen = false;
      this.renderer.profileAvatarPicker = false;
      this.renderer.invalidate();
    }
    this.closeProfileKeyboard?.();
    this.destroyProfileButton();
  }

  private submitFriendProgress(game: ClawGame, host: FriendBoardHost): Promise<void> {
    const totalStars = Object.values(game.stars).reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0);
    return host.submitFriendProgress(game.unlock, totalStars).catch(() => {});
  }

  private syncWinRanking(delta: NonNullable<ClawGame['lastWinDelta']>): void {
    const { game, renderer, ranking, friendHost } = this;
    if (!game || !renderer) return;
    const tasks: Promise<void>[] = [];
    if (friendHost) {
      tasks.push(this.submitFriendProgress(game, friendHost));
    }
    if (ranking) {
      if (delta.daily) {
        tasks.push(ranking.submitDailyScore(delta.day, delta.score, delta.subScore, delta.subScoreType, delta.noProp));
      }
      if (delta.weeklyDelta > 0 && game.unlock >= 11) {
        tasks.push(ranking.addWeeklyPoints(isoWeekId(delta.day), delta.weeklyDelta, delta.daily ? 'daily' : delta.firstClear ? 'level' : 'star'));
      }
    }
    void Promise.all(tasks).then(() => renderer.rank.refresh()).catch(() => {});
  }

  update(dt: number): void {
    if (this.testFrozen) return;
    this.stepFrame(Math.min(dt, 0.05), true);
  }

  /** 仅在原场景结算一次。广告自身切后台时不弹暂停卡，也不让新的云存档替换本局。 */
  private async watchReward(placement: string, apply: (demo: boolean) => boolean): Promise<void> {
    const { game, renderer } = this;
    if (!game || !renderer || this.watchingReward) return;
    const scene = game.scene;
    const level = game.level;
    const levelIdx = game.levelIdx;
    const video = this.rewardedVideo ?? (this.rewardedVideo = new RewardedVideo());
    this.watchingReward = true;
    try {
      renderer.stopRecurringSfx();
      // 有的平台播放广告不会触发切后台，主动停掉循环，广告结束后由正常帧推进恢复。
      this.audio?.stop();
      this.track('ad_show', { placement, level: levelIdx + 1 });
      const result = await video.show().catch(() => 'failed' as const);
      this.track('ad_done', { placement, level: levelIdx + 1, result });
      if (this.rewardedVideo !== video || this.game !== game || game.scene !== scene || level !== game.level) return;
      if (result === 'cancelled') renderer.showToast('未看完，未消耗本次机会');
      else if (result !== 'completed' && result !== 'demo') renderer.showToast('视频暂不可用，未消耗本次机会');
      else if (!apply(result === 'demo')) renderer.showToast('当前无法使用，未消耗本次机会');
    } finally {
      this.watchingReward = false;
      if (this.rewardedVideo === video) renderer.invalidate();
    }
  }

  /** 单帧推进主循环（供实时 update 与确定性 advanceTime 共用） */
  private stepFrame(raw: number, renderNow: boolean): void {
    if (this.loading) {
      if (this.loading.state.tick(raw)) {
        this.loading.destroy();
        this.loading = null;
        if (renderNow) this.renderer?.render();
      } else if (!this.loading.state.failed && renderNow) {
        this.loading.draw(this.renderer);
      }
      return;
    }
    const { game, renderer } = this;
    if (!game || !renderer) return;
    if (this.watchingReward || this.hidden) return;
    // 好友来信只在大厅提醒，绝不跳出正在玩的关卡或覆盖结算。
    if (this.inviteNotice && (game.scene === 'menu' || game.scene === 'levels') &&
        !renderer.profileOpen && !renderer.homeAudioOpen) {
      this.inviteNotice = false;
      const island = renderer.garden.journal.social.pending;
      renderer.showToast(!game.gardenOpen ? '通过第 1 关后，去乐园查看好友邀约' :
        island ? '小岛日记里有一张串门邀请' : '乐园有好友邀约，去小岛一起排座吧');
    }
    if (game.scene === 'garden' && !renderer.garden.party.active && !renderer.garden.inWorkshop) this.inviteNotice = false;
    const frozen = !!renderer.propPopup;
    const logicDt = frozen ? 0 : game.hitStop > 0 ? raw * 0.08 : raw;
    if (!frozen) {
      game.hitStop = Math.max(0, game.hitStop - raw);
      game.update(logicDt, raw);
    }
    renderer.advanceHome(raw);
    if (game.scene === 'win' && game.lastWinDelta && game.lastWinDelta !== this.lastSyncedWinDelta) {
      this.lastSyncedWinDelta = game.lastWinDelta;
      this.syncWinRanking(game.lastWinDelta);
      this.resizeMap();
    }
    if (game.scene === 'levels' && (this.lastSceneForLayout !== 'levels' || game.unlock !== this.lastUnlockForLayout)) {
      this.resizeMap();
    }
    if (this.lastSceneForLayout !== game.scene && this.canApplyCloudSave()) {
      this.cloudSave?.flushIfDirty();
      this.cloudSave?.schedule();
    }
    this.lastSceneForLayout = game.scene;
    this.audio?.setGameplayBusy(game.scene === 'play' && !game.paused && !game.intro);
    renderer.sfx.updatePlayback();
    renderer.update(raw, logicDt);
    this.syncGameClub();
    if (renderNow) {
      renderer.renderIfNeeded();
      const frameRate = renderer.isIdle || game.scene === 'menu' ? 30 : 60;
      if (ccGame.frameRate !== frameRate) ccGame.frameRate = frameRate;
    }
  }

  /** 冻结/恢复实时帧循环（供自动化截图在确定性步进间隙防止时钟漂移） */
  setTestFrozen(frozen: boolean): void {
    this.testFrozen = frozen;
  }

  /** 按固定 1/60s 步长确定性推进 ms 毫秒并立即重绘，返回最新语义态 JSON */
  advanceTime(ms: number): string {
    const clamped = Math.max(0, Number.isFinite(ms) ? ms : 0);
    const step = 1 / 60;
    const steps = clamped > 0 ? Math.max(1, Math.round(clamped / (1000 / 60))) : 0;
    for (let i = 0; i < steps; i++) this.stepFrame(step, false);
    if (this.loading) {
      if (!this.loading.state.failed) this.loading.draw(this.renderer);
    } else if (this.renderer) {
      this.renderer.invalidate();
      this.renderer.render();
    }
    return this.renderGameToText();
  }

  /** 输出当前对局与当前场景全部可点按钮的紧凑 JSON（供试玩/回归脚本按语义定位） */
  renderGameToText(): string {
    const { game, renderer } = this;
    if (!game || !renderer) {
      return JSON.stringify({
        coordSystem: '375x667 top-left origin',
        scene: this.loading ? 'loading' : 'boot',
        buttons: this.loading?.state.failed ? { retry: semBtn(HOME_RETRY, '重新加载') } : {},
      });
    }
    const buttons: Record<string, SemanticButton> = {};
    if (renderer.muteRect) buttons.mute = semBtn(renderer.muteRect, '静音');
    for (const b of renderer.volumeButtons) {
      buttons[b.key] = semBtn(b, b.label + b.step + (b.selected ? '（当前）' : ''));
    }

    switch (game.scene) {
      case 'menu':
        if (renderer.homeAudioButton) {
          buttons.audio = semBtn(renderer.homeAudioButton, renderer.homeAudioOpen ? '关闭音量设置' : '音量设置');
          if (renderer.homeAudioOpen) break;
        }
        if (renderer.profileOpen) {
          delete buttons.mute;
          if (renderer.profileAvatarPicker) {
            buttons.profileAvatarBack = semBtn(PROFILE_BTN.pickerBack, PROFILE_BTN.pickerBack.label);
            buttons.profileAvatarClose = semBtn(PROFILE_BTN.pickerClose, '关闭');
            if (renderer.profileAvatarPage > 0) buttons.profileAvatarPrev = semBtn(PROFILE_BTN.pickerPrev, '上一页');
            if (renderer.profileAvatarPage + 1 < AVATAR_PAGES) buttons.profileAvatarNext = semBtn(PROFILE_BTN.pickerNext, '下一页');
            if (!renderer.profileBusy) renderer.profileAvatarChoices.forEach((id, i) => {
              if (renderer.isProfileAvatarUnlocked(id)) buttons[`avatar_${id}`] = semBtn(profileAvatarCell(i));
            });
            break;
          }
          buttons.profileClose = semBtn(PROFILE_BTN.close, '关闭');
          if (!renderer.profileBusy) {
            buttons.profileEdit = semBtn(PROFILE_BTN.edit, PROFILE_BTN.edit.label);
            buttons.profileRandom = semBtn(PROFILE_BTN.random, PROFILE_BTN.random.label);
            buttons.profileAvatar = semBtn(PROFILE_BTN.avatar, PROFILE_BTN.avatar.label);
            if (renderer.profileWeChat) buttons.profileWx = semBtn(PROFILE_BTN.wechat, PROFILE_BTN.wechat.label);
          }
          break;
        }
        if (renderer.profile) buttons.profileHome = semBtn(renderer.profileHomeButton, PROFILE_BTN.home.label);
        buttons.start = semBtn(BTN.start, BTN.start.label);
        for (const item of HOME_SHORTCUTS) buttons[`home_${item.key}`] = semBtn(item.rect, item.key);
        break;
      case 'levels': {
        const mc = renderer.mapControls;
        buttons.hubPlay = semBtn(mc.play, BTN.hubPlay.label);
        buttons.hubDaily = semBtn(mc.daily, BTN.hubDaily.label);
        buttons.hubBack = semBtn(mc.back, '返回');
        buttons.rankBtn = semBtn(mc.rank, '排行榜');
        buttons.gardenHouse = semBtn(renderer.garden.house, '团子乐园');
        if (renderer.showMapCurBtn) buttons.mapCur = semBtn(mc.current, '回到当前关');
        HUB_TABS.forEach((tab, i) => {
          if (mc.tabs[i]) buttons[`tab_${tab.key}`] = semBtn(mc.tabs[i], tab.label);
        });
        break;
      }
      case 'prep':
        BOOST_IDS.forEach((id, i) => { buttons[`boost_${id}`] = semBtn(PREP_BOOST(i), id); });
        buttons.prepStart = semBtn(BTN.prepStart, BTN.prepStart.label);
        buttons.prepClose = semBtn(BTN.prepClose, BTN.prepClose.label);
        break;
      case 'play':
        if (game.paused) {
          buttons.pauseResume = semBtn(BTN.pauseResume, BTN.pauseResume.label);
          buttons.pauseRetry = semBtn(BTN.pauseRetry, BTN.pauseRetry.label);
          buttons.pauseLevels = semBtn(BTN.pauseLevels, BTN.pauseLevels.label);
        } else if (game.intro) {
          buttons.introStart = semBtn(renderer.introLayout().btn, '开始');
        } else if (renderer.propPopup) {
          buttons.propPopupClose = semBtn(PROP_POPUP.close, '关闭');
          buttons.propPopupCancel = semBtn(PROP_POPUP.cancel, '取消');
          buttons.propPopupConfirm = semBtn(PROP_POPUP.confirm, renderer.propPopup.empty ? PROP_POPUP_REWARD : PROP_POPUP_USE);
        } else {
          if (game.clearT <= 0) buttons.pause = semBtn(renderer.playPauseHit, '暂停');
          buttons.pondTap = semBtn(PLAY_TAP, '放钩区域');
          PROP_IDS.forEach((id, i) => { buttons[`prop_${id}`] = semBtn(PROP_BTN(i), id); });
          if (game.stash.some(Boolean)) {
            game.stash.forEach((it, i) => {
              if (it) buttons[`stash_${i}`] = semBtn(STASH_SLOT(i), it.typeId);
            });
          }
        }
        break;
      case 'win':
        buttons.next = semBtn(BTN.next, game.daily ? BTN.winMenu.label : BTN.next.label);
        buttons.retry = semBtn(BTN.retry, BTN.retry.label);
        buttons.winShare = semBtn(BTN.winShare, BTN.winShare.label);
        if (renderer.winGardenButton) buttons.winGarden = semBtn(renderer.winGardenButton, game.resultGardenText);
        if (!game.daily) buttons.winMenu = semBtn(BTN.winMenu, BTN.winMenu.label);
        break;
      case 'fail':
        if (renderer.failRescueLabel) buttons.rescueWand = semBtn(BTN.rescueWand, renderer.failRescueLabel);
        if (!game.reviveUsed) buttons.revive = semBtn(BTN.revive, `${BTN.revive.label} · ${game.revivePreview()}`);
        buttons.failRetry = semBtn(BTN.failRetry, BTN.failRetry.label);
        buttons.failMenu = semBtn(BTN.failMenu, BTN.failMenu.label);
        buttons.failShare = semBtn(BTN.failShare, renderer.failShareLabel);
        break;
      case 'shop': {
        const count = game.shopOffers.length;
        game.shopOffers.forEach((_, i) => { buttons[`shop_${i}`] = semBtn(SHOP_CARD(i, count), `商品${i + 1}`); });
        buttons.shopBack = semBtn(COLLECTION_BACK, '返回');
        if (!game.shopAdUsed) buttons.shopAd = semBtn(SHOP_AD(game.shopFrom === 'hub'), BTN.shopAd.label);
        buttons.shopStart = semBtn(BTN.shopStart, renderer.shopStartLabel);
        break;
      }
      case 'rank':
        for (const [key, rect] of Object.entries(renderer.rank.controls)) buttons[key] = semBtn(rect, rect.label);
        break;
      case 'garden':
        for (const [key, rect] of Object.entries(renderer.garden.controls)) buttons[key] = semBtn(rect, rect.label);
        break;
      case 'codex':
        buttons.codexBack = semBtn(COLLECTION_BACK, '返回');
        if (renderer.codexPg > 0) buttons.codexPrev = semBtn(CODEX_PAGE_BTN(-1), '上一页');
        if (renderer.codexPg < CODEX_PAGES - 1) buttons.codexNext = semBtn(CODEX_PAGE_BTN(1), '下一页');
        break;
      case 'sign':
        if (game.canSign) buttons.signClaim = semBtn(BTN.signClaim, BTN.signClaim.label);
        buttons.signClose = semBtn(BTN.signClose, BTN.signClose.label);
        break;
      case 'piggy':
        buttons.piggyOpen = semBtn(BTN.piggyOpen, renderer.piggyActionLabel);
        buttons.piggyClose = semBtn(BTN.piggyClose, BTN.piggyClose.label);
        break;
      case 'stickers':
        for (let i = 0; i < STICKERS_PER_PAGE; i++) buttons[`sticker_${i}`] = semBtn(STICKER_CELL(i), `贴纸${i + 1}`);
        if (renderer.stickerPg > 0) buttons.stickerPrev = semBtn(ALBUM_PAGE_BTN(-1), '上一页');
        if (renderer.stickerPg < game.visibleStickerPages - 1) buttons.stickerNext = semBtn(ALBUM_PAGE_BTN(1), '下一页');
        buttons.stickerClaim = semBtn(BTN.stickerClaim, renderer.stickerClaimLabel);
        buttons.stickerTopBack = semBtn(COLLECTION_BACK, '返回');
        break;
    }

    return JSON.stringify({
      coordSystem: '375x667 top-left origin',
      scene: game.scene,
      wheelParty: game.scene === 'garden' ? renderer.garden.party.state ?? undefined : undefined,
      islandJournal: game.scene === 'garden' && renderer.garden.journal.active ? renderer.garden.journal.state : undefined,
      level: game.levelIdx + 1,
      levelLabel: game.levelLabel,
      daily: game.daily,
      paused: game.paused,
      intro: game.intro,
      panelReady: renderer.panelReady,
      timeLeft: Number(game.timeLeft.toFixed(2)),
      hooksLeft: game.isHookLimited ? game.hooksLeft : null,
      score: game.score,
      groupsDone: game.groupsDone,
      combo: game.combo,
      maxCombo: game.maxCombo,
      feverT: Number(game.feverT.toFixed(2)),
      crisisT: Number(game.crisisT.toFixed(2)),
      reviveReadyT: Number(game.reviveReadyT.toFixed(2)),
      reviveUsed: game.reviveUsed,
      propAdsLeft: game.propAdsLeft,
      watchingReward: this.watchingReward,
      clearT: Number(game.clearT.toFixed(2)),
      hitStop: Number(game.hitStop.toFixed(3)),
      shake: Number(game.shake.toFixed(2)),
      coins: game.coins,
      unlock: game.unlock,
      winStars: game.winStars,
      failReason: game.failReason,
      claws: game.claws.map(c => ({
        state: c.state,
        x: Math.round(c.x),
        y: Math.round(c.y),
        grabbed: c.grabbed?.typeId ?? null,
      })),
      tray: game.tray.map(it => it?.typeId ?? null),
      stash: game.stash.map(it => it?.typeId ?? null),
      pondCount: game.items.filter(it => it.state === 'pond').length,
      buttons,
    });
  }

  /** 开新关（同时清空上一关残留特效） */
  startLevel(idx: number): void {
    this.renderer?.resetLevelFx();
    this.game?.startLevel(idx);
  }

  /** 重开这一局（每日挑战重开还是今天的挑战） */
  restart(): void {
    this.renderer?.resetLevelFx();
    this.game?.restart();
  }

  /** 开始今天的每日挑战 */
  startDaily(): void {
    this.renderer?.resetLevelFx();
    this.game?.startDaily();
  }

  /** 从大厅类入口进关：先弹局前准备卡（第 1 关教学关直接开） */
  enterLevel(idx: number): void {
    const { game } = this;
    if (!game) return;
    if (game.needsPrep(idx)) game.openPrep(idx);
    else this.startLevel(idx);
  }

  /** 手指拖动：乐园里拖团子；排行榜滚动列表；选关地图跟手滚动并记录速度（按 touchId 过滤防多指串扰） */
  private onTouchMove(e: EventTouch): void {
    const { mapDrag: d, rankDrag: rd, renderer, game } = this;
    const tid = e.getID() ?? 0;
    if (game?.scene === 'garden' && renderer) {
      const loc = e.getUILocation();
      renderer.garden.touchMove(loc.x, DESIGN_H - loc.y, tid);
      return;
    }
    if (game?.scene === 'rank' && renderer && rd && rd.touchId === tid) {
      const loc = e.getUILocation();
      const x = loc.x, y = DESIGN_H - loc.y;
      if (!rd.moved && Math.hypot(x - rd.startX, y - rd.startY) > DRAG_SLOP) rd.moved = true;
      if (rd.moved) renderer.rank.onDrag(y - rd.lastY);
      rd.lastY = y;
      return;
    }
    if (!d || d.touchId !== tid || !renderer || game?.scene !== 'levels') return;
    const loc = e.getUILocation();
    const y = DESIGN_H - loc.y;
    const now = performance.now();
    if (!d.moved && Math.hypot(loc.x - d.x, y - d.y) > DRAG_SLOP) d.moved = true;
    if (!d.moved) return;
    const dt = Math.max(8, now - d.lastT) / 1000;
    // 速度做指数平滑，避免最后一帧抖动导致甩出去的速度忽大忽小
    d.vy = d.vy * 0.4 + ((y - d.lastY) / dt) * 0.6;
    renderer.dragMap(y - d.lastY);
    d.lastY = y;
    d.lastT = now;
  }

  /** 触摸被系统打断（来电/手势返回）：只取消拖拽，不触发点击或合成 */
  private onTouchCancel(e: EventTouch): void {
    const tid = e.getID() ?? 0;
    if (this.game?.scene === 'garden' && this.renderer) {
      this.renderer.garden.touchCancel(tid);
      return;
    }
    if (this.rankDrag && this.rankDrag.touchId === tid) {
      this.rankDrag = null;
      return;
    }
    if (this.mapDrag && this.mapDrag.touchId === tid) {
      this.mapDrag = null;
      this.renderer?.endMapDrag(0);
    }
  }

  /** 手指抬起：拖过就交给惯性滑动；没拖动（且不是按停）就当作点了一下地图上的关卡 */
  private onTouchEnd(e: EventTouch): void {
    const { mapDrag: d, rankDrag: rd, renderer, game } = this;
    const tid = e.getID() ?? 0;
    if (game?.scene === 'garden' && renderer) {
      renderer.garden.touchEnd(tid);
      return;
    }
    if (game?.scene === 'rank' && renderer && rd && rd.touchId === tid) {
      const moved = rd.moved;
      this.rankDrag = null;
      if (!moved) {
        const loc = e.getUILocation();
        renderer.rank.onTap(loc.x, DESIGN_H - loc.y);
      }
      return;
    }
    if (!d || d.touchId !== tid || !renderer || !game) return;
    // 抬手前停顿超过 80ms 视为停住，不再甩出惯性
    const still = performance.now() - d.lastT > 80;
    const loc = e.getUILocation();
    // 部分触屏将最后一次位移合并到抬手事件。
    if (DESIGN_H - loc.y !== d.lastY || (!d.moved && loc.x !== d.x)) this.onTouchMove(e);
    this.mapDrag = null;
    renderer.endMapDrag(d.moved && !still ? d.vy : 0);
    if (d.moved || d.caught || game.scene !== 'levels') return;
    this.tapMapLevel(loc.x, DESIGN_H - loc.y);
  }

  /** 点地图上的关卡圆钮：已解锁的进关，未解锁的轻轻提示 */
  private tapMapLevel(x: number, y: number): void {
    const { game, renderer } = this;
    if (!game || !renderer || !renderer.isMapPoint(x, y)) return;
    const idx = renderer.hitLevelAt(x, y);
    if (idx < 0) return;
    if (idx >= game.unlock) {
      renderer.sfx.play('gardenNo');
      renderer.onEvent({ type: 'toast', text: `通关第 ${idx} 关后解锁` });
      return;
    }
    const n = renderer.nodeOnScreen(idx);
    renderer.pressBtn(`lv${idx}`, n.x, n.y);
    this.enterLevel(idx);
  }

  /** 点击：UI 坐标（左下原点）→ 原型坐标（左上原点），优先拦截右上角静音章，再分发场景交互 */
  private onTouch(e: EventTouch): void {
    if (this.watchingReward || this.hidden) return;
    const loc = e.getUILocation();
    const x = loc.x, y = DESIGN_H - loc.y;
    // 启动加载失败态：响应「重新加载」按钮原地重新拉取资源
    if (this.loading) {
      if (this.loading.state.failed && hitRect(x, y, HOME_RETRY)) {
        void this.bootGame();
      }
      return;
    }
    const { game, renderer } = this;
    if (!game || !renderer) return;
    if (game.scene === 'levels' && this.mapDrag) return;
    renderer.invalidate();
    void renderer.sfx.resume();
    const muteRect = renderer.muteRect;
    const winSecondaryReady = game.scene === 'win' ? renderer.winButtonsReady : true;
    if (game.scene === 'win') renderer.skipWinAnimation();
    if (game.scene === 'menu' && renderer.profileOpen) {
      if (renderer.profileAvatarPicker) {
        if (hitRect(x, y, PROFILE_BTN.pickerBack) || hitRect(x, y, PROFILE_BTN.pickerClose)) {
          renderer.profileAvatarPicker = false;
          this.syncProfileButton();
        } else if (renderer.profileAvatarPage > 0 && hitRect(x, y, PROFILE_BTN.pickerPrev)) {
          renderer.profileAvatarPage--;
        } else if (renderer.profileAvatarPage + 1 < AVATAR_PAGES && hitRect(x, y, PROFILE_BTN.pickerNext)) {
          renderer.profileAvatarPage++;
        } else if (!renderer.profileBusy) {
          const id = renderer.profileAvatarChoices.find((_, i) => hitRect(x, y, profileAvatarCell(i)));
          if (id && renderer.isProfileAvatarUnlocked(id)) void this.saveProfile({ avatarId: id });
          else if (id) renderer.showToast('在乐园把这款团子合成到 3 级后解锁');
        }
      } else if (hitRect(x, y, PROFILE_BTN.close) || !hitRect(x, y, PROFILE_PANEL)) {
        this.closeProfile();
      } else if (!renderer.profileBusy) {
        if (hitRect(x, y, PROFILE_BTN.edit)) this.editProfileName();
        else if (hitRect(x, y, PROFILE_BTN.random)) void this.saveProfile({ nameSource: 'random' });
        else if (hitRect(x, y, PROFILE_BTN.avatar)) {
          renderer.profileAvatarPicker = true;
          renderer.profileAvatarPage = 0;
          this.destroyProfileButton();
        } else if (renderer.profileWeChat && !this.profileButton && hitRect(x, y, PROFILE_BTN.wechat)) {
          renderer.showToast('当前无法获取微信头像昵称，可手动改名');
        }
      }
      return;
    }
    if (muteRect && hitRect(x, y, muteRect)) {
      renderer.sfx.toggleMute();
      renderer.pressBtn('mute', muteRect.x + muteRect.w / 2, muteRect.y + muteRect.h / 2, true);
      return;
    }
    const hitBtn = (key: string, b: Rect, silent = false) => {
      if (!hitRect(x, y, b)) return false;
      renderer.pressBtn(key, b.x + b.w / 2, b.y + b.h / 2, silent);
      return true;
    };
    const audioButton = renderer.homeAudioButton;
    if (audioButton && hitBtn('audio', audioButton)) {
      renderer.homeAudioOpen = !renderer.homeAudioOpen;
      return;
    }
    if ((audioButton && renderer.homeAudioOpen) || (game.paused && renderer.panelReady)) {
      const b = renderer.volumeButtons.find(rect => hitRect(x, y, rect));
      if (b) {
        if (b.channel === 'music') renderer.sfx.setMusicVolume(b.value);
        else renderer.sfx.setEffectsVolume(b.value);
        renderer.sfx.play('tap');
        return;
      }
      // 浮层外的第一下只收起设置，防止误进关卡。
      if (audioButton) {
        if (!hitRect(x, y, renderer.homeAudioPanel)) renderer.homeAudioOpen = false;
        return;
      }
    }
    switch (game.scene) {
      case 'menu': {
        if (renderer.profile && hitBtn('profileHome', renderer.profileHomeButton)) {
          renderer.profileOpen = true;
          this.syncProfileButton();
          void this.loginProfile();
          break;
        }
        if (hitBtn('start', BTN.start)) {
          if (!renderer.beginHomeStart()) game.goLevels();
          break;
        }
        const shortcut = HOME_SHORTCUTS.find(item => hitRect(x, y, item.rect));
        if (shortcut) {
          if (shortcut.key === 'garden') {
            if (game.gardenOpen) {
              hitBtn('home_garden', shortcut.rect);
              game.goGarden();
            } else {
              const r = shortcut.rect;
              renderer.pressBtn('home_garden', r.x + r.w / 2, r.y + r.h / 2, true);
              renderer.sfx.play('gardenNo');
              renderer.onEvent({ type: 'toast', text: '通过第 1 关后开放团子乐园' });
            }
          } else if (shortcut.key === 'sign') {
            hitBtn('home_sign', shortcut.rect);
            game.goSign();
          } else if (shortcut.key === 'rank') {
            hitBtn('home_rank', shortcut.rect);
            game.goRank('friends');
          }
        }
        break;
      }
      case 'levels': {
        const { mapControls } = renderer;
        // 右上角乐园小屋（盖在地图上方，优先于拖动地图）
        if (renderer.garden.hitHouse(x, y)) {
          const b = renderer.garden.house;
          renderer.pressBtn('gardenHouse', b.x + b.w / 2, b.y + b.h / 2);
          game.goGarden();
          break;
        }
        // 右上角常驻奖杯排行圆章（优先于拖动地图；进榜刷新由 Renderer.update 统一触发）
        if (hitBtn('rankBtn', mapControls.rank)) {
          game.goRank('friends');
          break;
        }
        // 浮在地图上的「回到当前关」按钮优先
        if (renderer.showMapCurBtn && hitBtn('mapCur', mapControls.current)) {
          renderer.focusCurrent();
          break;
        }
        // 地图区域（顶栏以下、底部按钮以上）：先记下按下位置，抬手时再判断是拖动还是点关卡
        if (renderer.isMapPoint(x, y)) {
          const caught = renderer.beginMapDrag();
          this.mapDrag = { touchId: e.getID() ?? 0, x, y, lastY: y, lastT: performance.now(), vy: 0, moved: false, caught };
          break;
        }
        const tabIdx = mapControls.tabs.findIndex(b => hitRect(x, y, b));
        if (tabIdx >= 0) {
          const { key } = HUB_TABS[tabIdx];
          hitBtn(`tab_${key}`, mapControls.tabs[tabIdx]);
          if (key === 'shop') game.openShop();
          else if (key === 'codex') game.goCodex();
          else if (key === 'stickers') game.goStickers();
          else if (key === 'piggy') game.goPiggy();
          else game.goSign();
        } else if (hitBtn('hubPlay', mapControls.play)) {
          this.enterLevel(Math.max(0, game.unlock - 1));
        } else if (hitRect(x, y, mapControls.daily)) {
          if (game.dailyUnlocked) {
            hitBtn('hubDaily', mapControls.daily);
            game.goRank('daily');
          } else {
            const b = mapControls.daily;
            renderer.pressBtn('hubDaily', b.x + b.w / 2, b.y + b.h / 2, true);
            renderer.sfx.play('gardenNo');
            renderer.onEvent({ type: 'toast', text: `打到第 ${DAILY_UNLOCK_LEVEL} 关就能参加每日挑战` });
          }
        } else if (hitBtn('hubBack', mapControls.back)) {
          game.goMenu();
        }
        break;
      }
      case 'rank':
        if (renderer.rank.isListPoint(x, y)) {
          this.rankDrag = { touchId: e.getID() ?? 0, startX: x, startY: y, lastY: y, moved: false };
        } else {
          renderer.rank.onTap(x, y);
        }
        break;
      case 'prep': {
        const boostIdx = BOOST_IDS.findIndex((_, i) => hitRect(x, y, PREP_BOOST(i)));
        if (boostIdx >= 0) {
          const id = BOOST_IDS[boostIdx];
          const r = PREP_BOOST(boostIdx);
          renderer.pressBtn(`boost_${id}`, r.x + r.w / 2, r.y + r.h / 2, true);
          game.togglePrepBoost(id);
        } else if (hitBtn('prepStart', BTN.prepStart)) {
          renderer.resetLevelFx();
          game.confirmPrep();
        } else if (hitBtn('prepClose', BTN.prepClose)) {
          game.closePrep();
        }
        break;
      }
      case 'codex':
        if (hitBtn('codexBack', COLLECTION_BACK)) game.leaveCodex();
        else {
          // 图鉴左右翻页
          const dir = ([-1, 1] as const).find(d => hitRect(x, y, CODEX_PAGE_BTN(d)));
          if (dir !== undefined && renderer.turnCodexPage(dir)) hitBtn(dir < 0 ? 'codexPrev' : 'codexNext', CODEX_PAGE_BTN(dir));
        }
        break;
      case 'garden':
        renderer.garden.touchStart(x, y, e.getID() ?? 0);
        break;
      case 'sign':
        if (game.canSign && hitBtn('signClaim', BTN.signClaim, true)) game.claimSign();
        else if (hitBtn('signClose', BTN.signClose)) game.leaveHubSubscene();
        break;
      case 'piggy':
        if (hitBtn('piggyOpen', BTN.piggyOpen, true)) {
          if (game.piggy >= CONFIG.piggyOpenMin) void this.watchReward('piggy', demo => game.openPiggy(demo));
          else game.openPiggy();
        }
        else if (hitBtn('piggyClose', BTN.piggyClose)) game.goLevels();
        break;
      case 'stickers': {
        const page = renderer.stickerPg;
        const k = Array.from({ length: STICKERS_PER_PAGE }, (_, i) => i).find(i => hitRect(x, y, STICKER_CELL(i)));
        if (k !== undefined) {
          const c = STICKER_CELL(k);
          const id = page * STICKERS_PER_PAGE + k;
          renderer.pressBtn(`sticker_${k}`, c.x + c.w / 2, c.y + c.h / 2, true);
          if (!game.stickerOwned(id)) {
            if (game.coins < ECONOMY.stickerPrice) {
              renderer.disarmSticker();
              renderer.sfx.play('gardenNo');
              renderer.onEvent({ type: 'toast', text: '金币不够啦，去攒点星星吧' });
            } else if (renderer.armedSticker === id) {
              renderer.disarmSticker();
              game.buySticker(id);
            } else {
              renderer.armSticker(id);
              renderer.sfx.play('tap');
              renderer.onEvent({ type: 'toast', text: `再点一次花费 ${ECONOMY.stickerPrice} 金币解锁` });
            }
          }
          break;
        }
        renderer.disarmSticker();
        const dir = ([-1, 1] as const).find(d => hitRect(x, y, ALBUM_PAGE_BTN(d)));
        if (dir !== undefined) {
          if (renderer.turnStickerPage(dir)) hitBtn(dir < 0 ? 'stickerPrev' : 'stickerNext', ALBUM_PAGE_BTN(dir));
        } else if (hitBtn('stickerClaim', BTN.stickerClaim, true)) {
          game.claimPage(page);
        } else if (hitBtn('stickerBack', COLLECTION_BACK)) {
          game.goLevels();
        }
        break;
      }
      case 'play': {
        // 暂停卡的静音与音量已在上面处理，弹出瞬间防误触。
        if (game.paused) {
          if (!renderer.panelReady) break;
          if (hitBtn('pauseResume', BTN.pauseResume)) game.resume();
          else if (hitBtn('pauseRetry', BTN.pauseRetry)) this.restart();
          else if (hitBtn('pauseLevels', BTN.pauseLevels)) game.goLevels();
          break;
        }
        // 开局说明弹框：只响应「开始」，点别处不放钩，免得没看完就开打
        if (game.intro) {
          if (!renderer.panelReady) break;
          if (hitBtn('introStart', renderer.introLayout().btn)) game.beginPlay();
          break;
        }
        const popup = renderer.propPopup;
        if (popup) {
          if (hitBtn('propPopupConfirm', PROP_POPUP.confirm, true)) {
            renderer.closePropPopup();
            if (!popup.empty) game.useProp(popup.id);
            else if (game.props[popup.id] <= 0 && game.canOfferProp(popup.id)) {
              void this.watchReward(`prop_${popup.id}`, () => game.useAdProp(popup.id));
            }
          } else if (hitBtn('propPopupCancel', PROP_POPUP.cancel) || hitBtn('propPopupClose', PROP_POPUP.close)
            || !hitRect(x, y, PROP_POPUP.panel)) {
            renderer.closePropPopup();
          }
          break;
        }
        // HUD 里的暂停圆章（过关收尾时不显示，也不拦截点击）
        if (game.clearT <= 0 && hitRect(x, y, renderer.playPauseHit)) {
          if (game.pause()) hitBtn('pause', renderer.playPauseButton);
          break;
        }
        if (game.stash.some(Boolean) && hitRect(x, y, STASH_BOX)) {
          const stashIdx = game.stash.findIndex((it, i) => it && hitRect(x, y, STASH_SLOT(i)));
          if (stashIdx >= 0) game.unstash(stashIdx);
          break;
        }
        const propIdx = PROP_IDS.findIndex((_, i) => hitRect(x, y, PROP_BTN(i)));
        if (propIdx < 0) {
          if (y < TOOL_FRAME.y && hitRect(x, y, PLAY_TAP)) {
            // 双钩关：点左半屏放左钩、右半屏放右钩；真正放出钩子才播半屏闪光
            if (game.tap(x)) renderer.ruleView.onTwinTap(x);
          }
          break;
        }
        if (game.clearT > 0) break;
        const id = PROP_IDS[propIdx];
        const b = PROP_BTN(propIdx);
        const count = game.props[id] ?? 0;
        const crisis = game.crisisT > 0;
        const available = game.canOfferProp(id);
        renderer.pressBtn(`prop_${id}`, b.x + b.w / 2, b.y + b.h / 2, available && crisis && count > 0);
        if (!available) {
          if (!count && game.propAdsLeft <= 0) renderer.showToast('本局广告道具已用完');
          else if (!crisis) renderer.showToast('现在用不上这个道具');
        } else if (crisis && count > 0) game.useProp(id);
        else renderer.openPropPopup(id, count);
        break;
      }
      case 'win': {
        // 每日挑战过关后回选关页（不进关后小卖部）；次级按钮在 1.8s 动画揭晓前不响应防误触
        if (hitBtn('next', BTN.next)) { if (game.daily) game.goLevels(); else game.goShop(); }
        else if (winSecondaryReady && renderer.winGardenButton && hitBtn('winGarden', renderer.winGardenButton)) game.goGarden();
        else if (winSecondaryReady && hitBtn('retry', BTN.retry)) this.restart();
        else if (winSecondaryReady && hitBtn('winShare', BTN.winShare, true)) {
          this.shareCards.share(this.currentShareCard(), text => renderer.showToast(text));
        } else if (winSecondaryReady && !game.daily && hitBtn('winMenu', BTN.winMenu)) game.goLevels();
        break;
      }
      case 'shop': {
        if (hitBtn('shopBack', COLLECTION_BACK)) { game.goLevels(); break; }
        const count = game.shopOffers.length;
        const offerIdx = game.shopOffers.findIndex((_, i) => hitRect(x, y, SHOP_CARD(i, count)));
        if (offerIdx >= 0) {
          const c = SHOP_CARD(offerIdx, count);
          renderer.pressBtn(`shop_${offerIdx}`, c.x + c.w / 2, c.y + c.h / 2, true);
          game.buyOffer(offerIdx);
        } else if (!game.shopAdUsed && hitBtn('shopAd', SHOP_AD(game.shopFrom === 'hub'), true)) {
          void this.watchReward('shop', demo => game.adReward(undefined, demo) !== null);
        } else if (hitBtn('shopStart', BTN.shopStart)) {
          // 常驻小卖部回选关页；关后小卖部直接开下一关
          if (game.shopFrom === 'hub') game.goLevels();
          else this.enterLevel(game.nextLevelIdx);
        }
        break;
      }
      case 'fail': {
        if (!renderer.panelReady) break;
        const rescue = game.rescueProp();
        if (rescue && hitBtn('rescueWand', BTN.rescueWand, true)) game.useProp(rescue);
        else if (!game.reviveUsed && hitBtn('revive', BTN.revive, true)) void this.watchReward('revive', () => game.revive());
        else if (hitBtn('failRetry', BTN.failRetry)) { if (game.daily) this.restart(); else this.enterLevel(game.levelIdx); }
        else if (hitBtn('failMenu', BTN.failMenu)) game.goLevels();
        else if (hitBtn('failShare', BTN.failShare, true)) game.shareHelp();
        break;
      }
    }
  }
}
