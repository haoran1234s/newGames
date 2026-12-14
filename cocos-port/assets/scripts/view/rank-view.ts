/**
 * 排行榜表现层：
 *  - Tab 1（好友榜）：1A 固定槽位，通过 FriendBoardHost.showBoard('tab', rect) 挂载，一期主域绘制 6 邻居+本人，二期自动留空
 *  - Tab 2（每日挑战）：今日词条/目标/限钩预览 + 珊瑚主按钮「立即挑战」 + 昨日奖励领取 + 21 人日榜（纯手打金星 + hooks/time 单位区分）
 *  - Tab 3（手账周赛）：<=10 关锁定提示；>=11 关显示段位徽章/称号/荣耀连冠、跨周领奖（grantRankReward + rankUp 音效）、30 人列表与第 8 名晋级虚线
 *  - 全服榜：按最高通关得分排序，显示前 20 名和自己的排名
 *  - 结算页超越条：drawWinSurpass(y) 通过 FriendBoardHost.showBoard('win-surpass', rect) 绘制「已超过 @XX！」或「再过 N 关超越 @XX」
 */
import type { Ctx2D, TextOpts } from './ctx2d';
import type { SpriteFrame } from 'cc';
import { CONFIG, DAILY_UNLOCK_LEVEL, DOLL_IDS, MODS, PROPS } from '../core/game-core';
import type { ClawGame, DollId, LevelGoal, ModId } from '../core/game-core';
import { WEEKLY_TIER_NAMES, isoWeekId, simulateGlobalBoard } from '../core/ranking';
import type {
  DailyRewardClaim, FriendBoardHost, GlobalBoard, RankBoardType, RankEntry,
  RankingProvider, WeeklyLeagueState, WeeklyTier,
} from '../core/ranking';
import type { Sfx } from './audio';
import { PAL, REF_R } from './theme';
import { clamp, clamp01, easeOutBack, REDUCED } from './ease';
import type { ShareCard } from './share-card';
import { PAGE_BLEED, rounded, uiShell } from './ui-shell';

export interface RankRect { x: number; y: number; w: number; h: number }
export interface RankButton extends RankRect { label: string; icon?: 'tv' }

export interface RankKit {
  readonly sfx: Sfx;
  card(x: number, y: number, w: number, h: number, r: number, fill?: string, shadowY?: number): void;
  label(text: string, x: number, y: number, o?: TextOpts): void;
  fillStroke(fill: string, lw?: number): void;
  washiTape(cx: number, cy: number, w: number, h: number, rot: number, color: string): void;
  drawRoundBtn(r: RankRect, icon: 'home' | 'back' | 'prev' | 'next' | 'pause', key: string): void;
  drawDoll(d: { typeId: DollId; r: number; blink: number }, face: 'normal' | 'happy' | 'worried' | 'shock', set: 'dolls' | 'dolls-tray'): void;
  redDot(x: number, y: number): void;
  iconCoin(cx: number, cy: number, r: number): void;
  starPath(cx: number, cy: number, r: number, inner?: number): void;
  burst(x: number, y: number, color: string | string[], n: number, shape?: 'rect' | 'heart' | 'star' | 'dot' | 'shard', gravity?: number): void;
  addRing(x: number, y: number, maxR: number, color: string, width?: number): void;
  btnScale(key: string): number;
  pressBtn(key: string, cx: number, cy: number, silent?: boolean): void;
  showToast(text: string): void;
  invalidate(): void;
  startDaily(): void;
  leaveRank(): void;
}

const W = CONFIG.W;
const BACK_BTN_RECT: RankRect = { x: 13, y: 24, w: 36, h: 36 };
const CARD_RECT: RankRect = { x: 18, y: 54, w: 339, h: 590 };
const LIST_BOTTOM = 582;
export const RANK_CLOSE_BTN: RankRect = { x: 313, y: 68, w: 27, h: 27 };
export const RANK_SHARE_BTN: RankButton = { x: 116, y: 592, w: 143, h: 33, label: '分享卡' };
export const RANK_TABS: readonly { tab: RankBoardType; label: string; rect: RankRect }[] = [
  { tab: 'friends', label: '好友榜', rect: { x: 28, y: 113, w: 75, h: 29 } },
  { tab: 'global', label: '全服榜', rect: { x: 108, y: 113, w: 75, h: 29 } },
  { tab: 'daily', label: '每日挑战', rect: { x: 188, y: 113, w: 75, h: 29 } },
  { tab: 'weekly', label: '手账周赛', rect: { x: 268, y: 113, w: 75, h: 29 } },
];
export const FRIEND_TAB_RECT: RankRect = { x: 31, y: 201, w: 313, h: LIST_BOTTOM - 201 };
const GLOBAL_LIST_RECT = FRIEND_TAB_RECT;
export const DAILY_PLAY_BTN: RankButton = { x: 241, y: 177, w: 91, h: 32, label: '立即挑战' };
export const DAILY_CLAIM_BTN: RankRect = { x: 35, y: 278, w: 305, h: 35 };
export const WEEKLY_CLAIM_BTN: RankRect = { x: 35, y: 200, w: 305, h: 35 };
export const RANK_RETRY_BTN: RankRect = { x: 88, y: 428, w: 199, h: 40 };
const DAILY_LIST_Y = 274, WEEKLY_LIST_Y = 201, CLAIM_GAP = 45;

const WEEKLY_REQUIRED_CLEAR = 10;
const WEEKLY_LOCK_MESSAGE = `通过第 ${WEEKLY_REQUIRED_CLEAR} 关解锁手账周赛`;
const TIER_COLORS: readonly string[] = [PAL.mint, PAL.blush, PAL.lavender, PAL.gold, PAL.coral];
interface RankRowStyle {
  height: number; step: number;
  avatarRadius: number; blinkStep: number;
  daily?: boolean; promoGap?: number;
}
const FRIEND_ROWS: RankRowStyle = { height: 44, step: 53, avatarRadius: 12, blinkStep: 0.6 };
const DAILY_ROWS: RankRowStyle = { height: 44, step: 53, avatarRadius: 12, blinkStep: 0.4, daily: true };
const WEEKLY_ROWS: RankRowStyle = { height: 34, step: 38, avatarRadius: 10, blinkStep: 0.35, promoGap: 20 };
const ROW_BADGE_X = 12;
const ROW_AVATAR_X = 25;
const ROW_NAME_X = 49;
const hit = (x: number, y: number, r: RankRect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

const textW = (s: string, size: number): number => {
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) { w += size * 1.05; i++; }
    else w += code > 255 ? size * 1.05 : size * 0.6;
  }
  return w;
};

function fitText(text: string, maxW: number, maxSize: number, minSize = 8): { text: string; size: number } {
  for (let size = maxSize; size >= minSize - 1e-6; size -= 0.5) {
    if (textW(text, size) <= maxW) return { text, size };
  }
  const chars = Array.from(text);
  while (chars.length > 0 && textW(`${chars.join('')}…`, minSize) > maxW) chars.pop();
  return { text: chars.length > 0 ? `${chars.join('')}…` : '…', size: minSize };
}

function goalSummary(goal: LevelGoal): string {
  switch (goal.type) {
    case 'groups': return `消 ${goal.n} 组`;
    case 'score': return `拿 ${goal.n} 分`;
    case 'order': return `订单 ${goal.n} 组`;
    case 'combo': return `连击 x${goal.n}`;
    case 'rescue': return `寻宝 ${goal.n} 盒`;
  }
}

interface DailyPreviewCache {
  key: string;
  data: {
    day: string;
    levelIdx: number;
    goal: LevelGoal;
    hookLimit?: number;
    mod: ModId | null;
    best: number;
    noPropBest: number;
    wins: number;
  };
}

export class RankView {
  onShare?: (card: ShareCard) => void;
  loadGlobal?: () => Promise<GlobalBoard>;
  private readonly ctx: Ctx2D;
  private readonly game: ClawGame;
  private readonly kit: RankKit;
  private ranking: RankingProvider;
  private friendHost: FriendBoardHost;

  private dailyEntries: RankEntry[] = [];
  private unclaimedDaily: DailyRewardClaim | null = null;
  private weeklyState: WeeklyLeagueState | null = null;
  private previewCache: DailyPreviewCache | null = null;
  private scroll = 0;
  private maxScroll = 0;
  private t = 0;
  private openT = 0;
  private refreshSeq = 0;
  private autoLoadTriggered = false;
  private loading = false;
  private loadError = false;
  private claiming = false;
  private hostSlotKey: string | null = null;
  private globalBoard: GlobalBoard | null = null;
  private simGlobal: GlobalBoard;
  private globalLoading = false;
  private globalError = false;
  private selfName = '我';
  private selfDoll: DollId = 'cat';
  private selfAvatarFrame: SpriteFrame | null = null;

  constructor(
    ctx: Ctx2D,
    game: ClawGame,
    kit: RankKit,
    ranking: RankingProvider,
    friendHost: FriendBoardHost,
  ) {
    this.ctx = ctx;
    this.game = game;
    this.kit = kit;
    this.ranking = ranking;
    this.friendHost = friendHost;
    this.simGlobal = simulateGlobalBoard(game.bestClearScore);
  }

  /** 替换排行服务与好友榜宿主（测试或二期平台注入用） */
  setServices(ranking: RankingProvider, friendHost: FriendBoardHost): void {
    this.ranking = ranking;
    this.friendHost = friendHost;
    this.hostSlotKey = null;
  }

  /** 去重同步好友榜宿主槽位（避免 60fps 渲染中重复调用 showBoard） */
  syncFriendHost(slot: 'tab' | 'win-surpass', rect: RankRect): void {
    const key = `${slot}:${rect.x},${rect.y},${rect.w},${rect.h}`;
    if (this.hostSlotKey === key) return;
    this.hostSlotKey = key;
    this.friendHost.showBoard(slot, rect);
  }

  /** 仅当当前挂载着好友榜槽位时才调用 hideBoard，并清空缓存键 */
  clearFriendHost(): void {
    if (this.hostSlotKey === null) return;
    this.hostSlotKey = null;
    this.friendHost.hideBoard();
  }

  get hasUnclaimedDaily(): boolean {
    return this.unclaimedDaily !== null;
  }

  private get weeklyUnlocked(): boolean {
    return this.game.unlock > WEEKLY_REQUIRED_CLEAR;
  }

  get hasPendingWeekly(): boolean {
    return this.weeklyUnlocked && Boolean(this.weeklyState?.pendingSettle);
  }

  /** 有未领昨日日榜奖或未领上周周赛结算奖时返回 true */
  get hasRedDot(): boolean {
    return this.hasUnclaimedDaily || this.hasPendingWeekly;
  }

  resetEnter(): void {
    this.openT = 0;
    this.scroll = 0;
  }

  setSelfProfile(name: string, doll: DollId): void {
    if (name === this.selfName && doll === this.selfDoll) return;
    this.selfName = name;
    this.selfDoll = doll;
    this.simGlobal = simulateGlobalBoard(this.simGlobal.self?.score ?? 0, name, doll);
    void this.refresh();
  }

  setSelfAvatarFrame(frame: SpriteFrame | null): void { this.selfAvatarFrame = frame; }

  update(raw: number): void {
    this.t += raw;
    this.openT += raw;
  }

  async refresh(): Promise<void> {
    if (this.game.scene === 'rank' && this.game.rankTab === 'global') void this.refreshGlobal();
    const seq = ++this.refreshSeq;
    const day = this.game.dailyRec.day;
    const weekId = isoWeekId(day);
    const totalStars = Object.values(this.game.stars).reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0);
    this.loading = true;
    this.autoLoadTriggered = true;
    this.loadError = false;
    this.kit.invalidate();
    try {
      const simSelf = this.friendHost.getSimEntries?.()?.find(e => e.isSelf);
      const needFriendSync = this.friendHost.mode === 'local-sim'
        && (!simSelf || this.game.unlock > simSelf.score || totalStars > (simSelf.subScore ?? 0));
      const [dailyEntries, unclaimedDaily, weeklyState] = await Promise.all([
        this.ranking.getDailyBoard(day),
        this.ranking.getUnclaimedDailyReward(day),
        this.ranking.getWeeklyLeague(weekId),
        needFriendSync
          ? this.friendHost.submitFriendProgress(this.game.unlock, totalStars).catch(() => {})
          : Promise.resolve(),
      ]);
      if (seq !== this.refreshSeq) return;
      this.dailyEntries = dailyEntries;
      this.unclaimedDaily = unclaimedDaily;
      this.weeklyState = weeklyState;
      this.loadError = false;
    } catch {
      if (seq !== this.refreshSeq) return;
      this.loadError = true;
      this.autoLoadTriggered = false;
      if (this.game.scene === 'rank') {
        this.kit.showToast('排行榜加载失败，请点击重试');
      }
    } finally {
      if (seq === this.refreshSeq) {
        this.loading = false;
        this.kit.invalidate();
      }
    }
  }

  private async refreshGlobal(): Promise<void> {
    const score = Math.max(this.game.bestClearScore, this.game.dailyRec.best || 0);
    if (score !== this.simGlobal.self?.score) this.simGlobal = simulateGlobalBoard(score, this.selfName, this.selfDoll);
    this.kit.invalidate();
    if (!this.loadGlobal || this.globalLoading) return;
    this.globalLoading = true;
    this.globalError = false;
    this.kit.invalidate();
    try {
      const board = await this.loadGlobal();
      this.globalBoard = board.rows.length ? board : null;
    } catch {
      this.globalBoard = null;
      this.globalError = true;
    } finally {
      this.globalLoading = false;
      this.kit.invalidate();
    }
  }

  private retryBannerRect(): RankRect | null {
    const tab = this.game.rankTab;
    if (tab === 'global') return this.globalError ? RANK_RETRY_BTN : null;
    if (!this.loadError) return null;
    if (tab === 'daily') {
      if (this.dailyEntries.length === 0) return RANK_RETRY_BTN;
      const top = DAILY_LIST_Y + (this.unclaimedDaily ? CLAIM_GAP : 0);
      return { x: 28, y: top, w: 319, h: 32 };
    }
    if (tab === 'weekly' && this.weeklyUnlocked) {
      if (!this.weeklyState) return RANK_RETRY_BTN;
      const top = WEEKLY_LIST_Y + (this.weeklyState.pendingSettle ? CLAIM_GAP : 0);
      return { x: 28, y: top, w: 319, h: 32 };
    }
    return null;
  }

  private drawRetryControl(r: RankRect, compact: boolean): void {
    const { ctx, kit } = this;
    const sc = kit.btnScale('rankRetry');
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sc, sc);
    ctx.translate(-cx, -cy);
    kit.card(r.x, r.y, r.w, r.h, compact ? 10 : 14, '#FFF3DC', compact ? 1.5 : 2);
    kit.label('加载失败，点击重试', cx, cy + 0.5, {
      size: compact ? 11.5 : 13,
      weight: 800,
      color: PAL.btnInk,
    });
    ctx.restore();
  }

  private shellButton(b: RankButton, key: string, primary: boolean): void {
    const { ctx, kit } = this;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const scale = kit.btnScale(key);
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(scale, scale); ctx.translate(-cx, -cy);
    const share = key === 'rankShare';
    const shell = share ? 'rank-share' : primary ? 'rank-tab-active' : 'rank-tab';
    uiShell(ctx, shell, b, share ? 13 : b.h / 2, share ? PAL.cream : primary ? PAL.coral : PAL.honey, share ? 3 : 1);
    kit.label(b.label, cx, cy, { size: share ? 15 : 11, weight: 800 });
    ctx.restore();
  }

  private statusPanel(text: string, y: number, retry = false): void {
    const { ctx, kit } = this;
    uiShell(ctx, 'rank-status', { x: 34, y, w: 307, h: 247 }, 16, PAL.cream, 0);
    this.rankIcon(326, 1.09);
    kit.label(text, W / 2, 390, { size: 13, weight: 800 });
    if (retry) this.drawRetryControl(RANK_RETRY_BTN, false);
  }

  private rankIcon(y: number, scale: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(W / 2, y);
    ctx.sprite('ui/home-icon-rank', { scale });
    ctx.restore();
  }

  private getDailyPreview() {
    const rec = this.game.dailyRec;
    const key = `${rec.day}:${rec.wins}:${rec.best}:${rec.noPropBest ?? 0}:${String(this.game.forceMod)}`;
    if (!this.previewCache || this.previewCache.key !== key) {
      this.previewCache = { key, data: this.game.dailyPreview() };
    }
    return this.previewCache.data;
  }

  private listRect(): RankRect | null {
    const tab = this.game.rankTab;
    if (tab === 'friends') return FRIEND_TAB_RECT;
    if (tab === 'global') return GLOBAL_LIST_RECT;
    if (tab === 'daily') {
      const baseTop = DAILY_LIST_Y + (this.unclaimedDaily ? CLAIM_GAP : 0);
      const top = this.loadError && this.dailyEntries.length > 0 ? baseTop + 38 : baseTop;
      return { x: 31, y: top, w: 313, h: LIST_BOTTOM - top };
    }
    if (tab === 'weekly' && this.weeklyUnlocked) {
      const baseTop = WEEKLY_LIST_Y + (this.weeklyState?.pendingSettle ? CLAIM_GAP : 0);
      const top = this.loadError && this.weeklyState ? baseTop + 38 : baseTop;
      return { x: 31, y: top, w: 313, h: LIST_BOTTOM - top };
    }
    return null;
  }

  isListPoint(x: number, y: number): boolean {
    const retry = this.retryBannerRect();
    if (retry && hit(x, y, retry)) return false;
    if (this.game.rankTab === 'daily' && this.dailyEntries.length === 0) return false;
    if (this.game.rankTab === 'weekly' && !this.weeklyState) return false;
    if (this.game.rankTab === 'global' && (this.globalError || this.globalLoading && !this.globalBoard)) return false;
    const r = this.listRect();
    return r !== null && hit(x, y, r);
  }

  private capsuleBottom: number | null = null;

  setCapsuleBottom(bottom: number | null): void {
    this.capsuleBottom = bottom;
  }

  /** 微信 16:9 挖孔屏等高胶囊机型下，将关闭按钮下移避开系统胶囊底边，同时保留与顶栏页签（y=113）间距 */
  private get closeBtnRect(): RankRect {
    if (this.capsuleBottom !== null && this.capsuleBottom + 4 > RANK_CLOSE_BTN.y) {
      return { ...RANK_CLOSE_BTN, y: Math.min(82, Math.round(this.capsuleBottom + 4)) };
    }
    return RANK_CLOSE_BTN;
  }

  get controls(): Record<string, RankButton> {
    const controls: Record<string, RankButton> = {
      rankBack: { ...BACK_BTN_RECT, label: '返回' },
      rankClose: { ...this.closeBtnRect, label: '关闭' },
    };
    for (const { tab, rect, label } of RANK_TABS) controls['rankTab_' + tab] = { ...rect, label };
    if (this.onShare) controls.rankShare = RANK_SHARE_BTN;
    const retry = this.retryBannerRect();
    if (retry) controls.rankRetry = { ...retry, label: '加载失败，点击重试' };
    if (this.game.rankTab === 'daily') {
      controls.dailyPlay = this.dailyPlayButton;
      if (this.unclaimedDaily) controls.dailyClaim = { ...DAILY_CLAIM_BTN, label: '领取昨日奖励' };
    }
    if (this.game.rankTab === 'weekly' && this.weeklyUnlocked && this.weeklyState?.pendingSettle)
      controls.weeklyClaim = { ...WEEKLY_CLAIM_BTN, label: '领取周赛奖励' };
    return controls;
  }

  private get dailyPlayButton(): RankButton {
    return this.game.dailyUnlocked ? DAILY_PLAY_BTN : { ...DAILY_PLAY_BTN, label: `第 ${DAILY_UNLOCK_LEVEL} 关解锁` };
  }

  onDrag(dy: number): void {
    if (this.game.rankTab === 'friends' && this.friendHost.scrollBoard?.(dy)) return;
    const next = clamp(this.scroll - dy, 0, this.maxScroll);
    if (next !== this.scroll) {
      this.scroll = next;
      this.kit.invalidate();
    }
  }

  shareCard(): ShareCard {
    const { rankTab: tab, unlock } = this.game;
    const board = RANK_TABS.find(item => item.tab === tab)?.label ?? '排行榜';
    if (tab === 'global') {
      if (!this.globalBoard) {
        const sim = this.simGlobal.self!;
        return {
          title: `我的团子抓抓乐全服模拟榜排名：第 ${sim.rank} 名`,
          tag: '全服榜 · 模拟榜',
          value: `#${sim.rank}`,
          caption: '我的模拟排名',
          detail: `最高通关得分 ${sim.score} · 不计入全服榜`,
          accent: 'lavender',
        };
      }
      const self = this.globalBoard.self;
      return {
        title: self ? `我在团子抓抓乐全服榜排第 ${self.rank} 名！` : '来看看团子抓抓乐的全服排行榜！',
        tag: '全服榜',
        value: self ? `#${self.rank}` : String(unlock),
        caption: self ? '我的全服排名' : '当前解锁关卡',
        detail: self ? `最高通关得分 ${self.score}` : '通关后可参加全服排行',
        accent: 'lavender',
      };
    }
    if (tab === 'friends' && this.friendHost.mode !== 'local-sim') {
      return {
        title: '来和我一起玩团子抓抓乐，看看微信好友榜！',
        tag: '微信好友榜',
        value: String(unlock),
        caption: '当前解锁关卡',
        detail: '与微信好友比拼闯关进度',
        accent: 'mint',
      };
    }
    if (tab === 'weekly' && !this.weeklyUnlocked) {
      return {
        title: `一起解锁团子抓抓乐的${board}！`,
        tag: `${board} · 未解锁`,
        value: String(unlock),
        caption: '当前解锁关卡',
        detail: WEEKLY_LOCK_MESSAGE,
        accent: 'coral',
      };
    }
    const entries = tab === 'friends' ? this.friendHost.getSimEntries?.()
      : tab === 'daily' ? this.dailyEntries : this.weeklyState?.entries;
    const i = entries?.findIndex(entry => entry.isSelf) ?? -1;
    const score = entries?.[i]?.score ?? null;
    const unit = tab === 'friends' ? '已解锁关卡' : tab === 'daily' ? '挑战得分' : '周赛积分';
    return {
      title: i >= 0 ? `我的团子抓抓乐${board}手账 · 模拟榜第 ${i + 1} 名` : `一起看看团子抓抓乐的${board}！`,
      tag: `${board} · 模拟榜`,
      value: i >= 0 ? `#${i + 1}` : String(this.game.unlock),
      caption: i >= 0 ? '我的模拟排名' : '当前解锁关卡',
      detail: score === null ? '来捞团子，记录你的闯关进度' : `${unit} ${score} · 本地模拟排名`,
      accent: tab === 'friends' ? 'mint' : tab === 'daily' ? 'butter' : 'coral',
    };
  }

  onTap(x: number, y: number): boolean {
    const { game, kit } = this;
    if (this.onShare && hit(x, y, RANK_SHARE_BTN)) {
      kit.pressBtn('rankShare', RANK_SHARE_BTN.x + RANK_SHARE_BTN.w / 2, RANK_SHARE_BTN.y + RANK_SHARE_BTN.h / 2);
      this.onShare(this.shareCard());
      return true;
    }
    const closeBtn = this.closeBtnRect;
    if (hit(x, y, BACK_BTN_RECT) || hit(x, y, closeBtn)) {
      const btn = hit(x, y, BACK_BTN_RECT) ? BACK_BTN_RECT : closeBtn;
      kit.pressBtn(btn === BACK_BTN_RECT ? 'rankBack' : 'rankClose', btn.x + btn.w / 2, btn.y + btn.h / 2);
      kit.leaveRank();
      return true;
    }

    for (const item of RANK_TABS) {
      if (hit(x, y, item.rect)) {
        kit.pressBtn(`rankTab_${item.tab}`, item.rect.x + item.rect.w / 2, item.rect.y + item.rect.h / 2);
        if (game.rankTab !== item.tab) {
          if (item.tab !== 'friends') this.clearFriendHost();
          game.rankTab = item.tab;
          this.scroll = 0;
          this.maxScroll = 0;
          void this.refresh();
        } else if (item.tab === 'global') {
          void this.refreshGlobal();
        } else if (this.loadError) {
          void this.refresh();
        }
        return true;
      }
    }

    const retryRect = this.retryBannerRect();
    if (retryRect && hit(x, y, retryRect)) {
      kit.pressBtn('rankRetry', retryRect.x + retryRect.w / 2, retryRect.y + retryRect.h / 2);
      if (game.rankTab === 'global') void this.refreshGlobal();
      else void this.refresh();
      return true;
    }

    if (game.rankTab === 'daily') {
      if (hit(x, y, DAILY_PLAY_BTN)) {
        if (!game.dailyUnlocked) {
          kit.pressBtn('dailyPlay', DAILY_PLAY_BTN.x + DAILY_PLAY_BTN.w / 2, DAILY_PLAY_BTN.y + DAILY_PLAY_BTN.h / 2, true);
          kit.sfx.play('gardenNo');
          kit.showToast(`打到第 ${DAILY_UNLOCK_LEVEL} 关就能参加每日挑战`);
          return true;
        }
        kit.pressBtn('dailyPlay', DAILY_PLAY_BTN.x + DAILY_PLAY_BTN.w / 2, DAILY_PLAY_BTN.y + DAILY_PLAY_BTN.h / 2);
        this.clearFriendHost();
        kit.startDaily();
        return true;
      }
      if (this.unclaimedDaily && hit(x, y, DAILY_CLAIM_BTN)) {
        kit.pressBtn('dailyClaim', DAILY_CLAIM_BTN.x + DAILY_CLAIM_BTN.w / 2, DAILY_CLAIM_BTN.y + DAILY_CLAIM_BTN.h / 2, true);
        void this.claimDaily();
        return true;
      }
    }

    if (game.rankTab === 'weekly' && this.weeklyUnlocked && this.weeklyState?.pendingSettle && hit(x, y, WEEKLY_CLAIM_BTN)) {
      kit.pressBtn('weeklyClaim', WEEKLY_CLAIM_BTN.x + WEEKLY_CLAIM_BTN.w / 2, WEEKLY_CLAIM_BTN.y + WEEKLY_CLAIM_BTN.h / 2, true);
      void this.claimWeekly();
      return true;
    }

    if (!hit(x, y, CARD_RECT)) {
      kit.leaveRank();
      return true;
    }
    return true;
  }

  private async claimDaily(): Promise<void> {
    if (this.claiming || !this.unclaimedDaily) return;
    const claim = this.unclaimedDaily;
    this.claiming = true;
    try {
      const reward = await this.ranking.claimDailyReward(claim.day);
      if (!reward) return;
      this.game.grantRankReward({
        ...reward,
        isDailyStamp: Boolean(reward.badgeId),
      });
      this.kit.burst(
        DAILY_CLAIM_BTN.x + DAILY_CLAIM_BTN.w / 2,
        DAILY_CLAIM_BTN.y + DAILY_CLAIM_BTN.h / 2,
        [PAL.gold, PAL.coral, PAL.mintSpark],
        16,
        'star',
      );
      this.kit.showToast(`${reward.title}：金币 +${reward.coins}`);
      await this.refresh();
    } catch {
      this.kit.showToast('领取失败，请稍后重试');
    } finally {
      this.claiming = false;
      this.kit.invalidate();
    }
  }

  private async claimWeekly(): Promise<void> {
    const settle = this.weeklyState?.pendingSettle;
    if (this.claiming || !settle) return;
    this.claiming = true;
    try {
      const reward = await this.ranking.claimWeeklyReward(settle.prevWeekId);
      if (!reward) return;
      const playRankUp = settle.promoted || reward.badgeId === 'weekly_crown';
      this.game.grantRankReward(reward, playRankUp);
      if (playRankUp) this.kit.sfx.play('rankUp');
      const cx = WEEKLY_CLAIM_BTN.x + WEEKLY_CLAIM_BTN.w / 2;
      const cy = WEEKLY_CLAIM_BTN.y + WEEKLY_CLAIM_BTN.h / 2;
      this.kit.burst(cx, cy, [PAL.gold, PAL.coral, '#FFFFFF'], 22, 'star');
      this.kit.addRing(cx, cy, 62, PAL.gold, 4);
      this.kit.showToast(`${settle.promoted ? '晋级 ' : ''}${reward.title}：+${reward.coins} 币`);
      await this.refresh();
    } catch {
      this.kit.showToast('领取失败，请稍后重试');
    } finally {
      this.claiming = false;
      this.kit.invalidate();
    }
  }

  render(screenTop = 0, screenBottom = CONFIG.H): void {
    const { ctx, game, kit } = this;
    const pop = REDUCED ? 1 : easeOutBack(clamp01(this.openT / 0.26));
    const backdrop = 'ui/shell-rank-backdrop';
    const hasBackdrop = ctx.hasSprite(backdrop);
    if (!hasBackdrop || screenTop < -PAGE_BLEED || screenBottom > CONFIG.H + PAGE_BLEED) {
      ctx.fillStyle = '#AE9C90';
      ctx.fillRect(0, screenTop, W, screenBottom - screenTop);
      ctx.beginPath();
      const slope = 1.9;
      for (let x = -Math.floor(CONFIG.H / slope) + 14 * Math.floor(screenTop / (14 * slope));
        x < W + (screenBottom - CONFIG.H) / slope; x += 14) {
        ctx.moveTo(0, CONFIG.H + x * slope);
        ctx.lineTo(W, CONFIG.H + (x - W) * slope);
      }
      ctx.strokeStyle = '#A7968B'; ctx.lineWidth = 6; ctx.stroke();
    }
    if (hasBackdrop) {
      ctx.save();
      ctx.translate(W / 2, CONFIG.H / 2);
      ctx.sprite(backdrop);
      ctx.restore();
    }

    kit.drawRoundBtn(BACK_BTN_RECT, 'back', 'rankBack');
    if (game.rankTab === 'daily' || game.rankTab === 'weekly'
      || (game.rankTab === 'friends' && this.friendHost.mode === 'local-sim') || (game.rankTab === 'global' && !this.globalBoard)) {
      kit.label('本地模拟榜', 56, 46, { size: 10, weight: 700, align: 'left', color: '#FFF9EF' });
    }

    ctx.save();
    ctx.translate(W / 2, CARD_RECT.y + CARD_RECT.h / 2);
    ctx.scale(pop, pop);
    ctx.translate(-W / 2, -(CARD_RECT.y + CARD_RECT.h / 2));

    // 主卡片与纸胶带
    const shell = `rank-card-${game.rankTab}`;
    const baked = ctx.hasSprite(`ui/shell-${shell}`);
    uiShell(ctx, shell, CARD_RECT, 24, PAL.paper, 4);
    if (!baked) {
      kit.washiTape(W / 2, CARD_RECT.y + 2, 120, 18, -0.03, PAL.blush);
      for (const { tab, rect } of RANK_TABS)
        rounded(ctx, rect.x, rect.y, rect.w, rect.h, 14, game.rankTab === tab ? PAL.coral : PAL.honey, PAL.line);
    }
    this.drawCloseBtn(baked);
    kit.label('手账排行榜', W / 2, 84, { size: 22, weight: 800 });
    if (this.onShare) this.shellButton(RANK_SHARE_BTN, 'rankShare', false);

    // 顶部 Tab 胶囊
    RANK_TABS.forEach(item => {
      const active = game.rankTab === item.tab;
      const sc = kit.btnScale(`rankTab_${item.tab}`);
      const cx = item.rect.x + item.rect.w / 2;
      const cy = item.rect.y + item.rect.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      ctx.translate(-cx, -cy);
      kit.label(item.label, cx, cy, {
        size: 11,
        weight: 800,
        color: active ? PAL.btnInk : PAL.ink2,
      });
      if (item.tab === 'daily' && this.hasUnclaimedDaily) {
        kit.redDot(item.rect.x + item.rect.w - 8, item.rect.y + 6);
      } else if (item.tab === 'weekly' && this.hasPendingWeekly) {
        kit.redDot(item.rect.x + item.rect.w - 8, item.rect.y + 6);
      }
      ctx.restore();
    });

    if (game.rankTab === 'friends') {
      this.drawFriendsTab(baked);
    } else if (game.rankTab === 'global') {
      this.clearFriendHost();
      this.drawGlobalTab();
    } else if (game.rankTab === 'daily') {
      this.clearFriendHost();
      this.drawDailyTab(baked);
    } else {
      this.clearFriendHost();
      this.drawWeeklyTab();
    }

    ctx.restore();
  }

  private drawCloseBtn(baked: boolean): void {
    const { ctx, kit } = this;
    const r = this.closeBtnRect;
    const shifted = r.y !== RANK_CLOSE_BTN.y;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const s = kit.btnScale('rankClose');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    if (!baked || shifted) {
      ctx.beginPath();
      ctx.arc(0, 2, r.w / 2, 0, 7);
      ctx.fillStyle = PAL.shadow;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, r.w / 2, 0, 7);
      kit.fillStroke(PAL.honey, 1.8);
    }
    ctx.beginPath();
    ctx.moveTo(-4.5, -4.5);
    ctx.lineTo(4.5, 4.5);
    ctx.moveTo(4.5, -4.5);
    ctx.lineTo(-4.5, 4.5);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = PAL.ink;
    ctx.stroke();
    ctx.restore();
  }

  /** Tab 1：好友进度榜（1A 固定槽位） */
  private drawFriendsTab(baked: boolean): void {
    const { ctx, game, kit } = this;
    const totalStars = Object.values(game.stars).reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0);
    const cos = game.cosmetics;

    // 个人进度 + 2A 荣誉摘要条
    if (!baked) kit.card(34, 158, 187, 24, 12, PAL.mint, 1);
    kit.label(`我的进度：第 ${game.unlock} 关 · ★ ${totalStars}`, 40, 172, {
      size: 12,
      weight: 800,
      align: 'left',
      color: PAL.ink,
    });
    if (cos.badges.includes('stamp_100')) {
      kit.card(254, 160, 82, 24, 12, PAL.butter, 1);
      kit.label('百关邮戳', 295, 172.5, { size: 10.5, weight: 800, color: PAL.scoreInk });
    } else if (cos.stampCount > 0) {
      kit.card(266, 160, 70, 24, 12, PAL.butter, 1);
      kit.label(`邮戳 ×${cos.stampCount}`, 301, 172.5, { size: 10.5, weight: 800, color: PAL.scoreInk });
    } else if (cos.titles.length > 0) {
      const latest = cos.titles[cos.titles.length - 1];
      const fit = fitText(latest, 82, 10, 8);
      kit.card(244, 160, 92, 24, 12, PAL.butter, 1);
      kit.label(fit.text, 290, 172.5, { size: fit.size, weight: 800, color: PAL.btnInk });
    }

    // 1A：通知宿主当前槽位矩形；一期有 sim 数据则在槽位内渲染，二期返回 null 时留空给开放数据域/原生画布
    if (this.friendHost.mode === 'local-sim' || REDUCED || this.openT >= 0.26) this.syncFriendHost('tab', FRIEND_TAB_RECT);
    const entries = this.friendHost.getSimEntries?.() ?? null;
    if (entries === null) {
      this.maxScroll = 0;
      return;
    }
    if (!entries.length) {
      this.maxScroll = 0;
      this.statusPanel('好友还没有上榜，通关后再来看看吧', 215, false);
      return;
    }

    ctx.pushClip(FRIEND_TAB_RECT.x, FRIEND_TAB_RECT.y, FRIEND_TAB_RECT.w, FRIEND_TAB_RECT.h);
    this.drawListRows(entries, FRIEND_TAB_RECT, FRIEND_ROWS, (entry, rx, ry, rw) => {
      const label = entry.isSelf && entry.name !== '我' ? `${entry.name}（我）` : entry.name;
      const progress = `第 ${entry.score} 关 · ★ ${entry.subScore ?? 0}`;
      const singleLineW = rw - ROW_NAME_X - 26 - textW(progress, 12);
      const stacked = textW(label, 13.5) > singleLineW;
      const name = fitText(label, stacked ? rw - ROW_NAME_X - 14 : singleLineW, 13.5);
      const cy = ry + FRIEND_ROWS.height / 2;
      kit.label(name.text, rx + ROW_NAME_X, cy - (stacked ? 9 : 0), {
        size: name.size,
        weight: 800,
        align: 'left',
        color: PAL.ink,
      });
      kit.label(progress, rx + rw - 14, cy + (stacked ? 10 : 0), {
        size: 12,
        weight: 800,
        align: 'right',
        color: entry.isSelf ? PAL.scoreInk : PAL.ink2,
      });
    });
    this.drawListFade(FRIEND_TAB_RECT);
    ctx.popClip();
  }

  private drawGlobalTab(): void {
    const { ctx, kit } = this;
    const board = this.globalBoard ?? this.simGlobal;
    const self = board.self;
    const summary = fitText(self
      ? `${self.name ? `${self.name} · ` : '我的排名：'}第 ${self.rank} 名 · 最高得分 ${self.score}`
      : '按最高通关得分排名', 295, 12);
    kit.card(34, 158, clamp(textW(summary.text, summary.size) + 17, 166, 307), 24, 12, PAL.butter, 1);
    kit.label(summary.text, 40, 172, {
      size: summary.size, weight: 800, align: 'left', color: PAL.ink,
    });
    if (this.globalError || this.globalLoading && !this.globalBoard) {
      this.maxScroll = 0;
      this.statusPanel(this.globalError ? '排行榜加载失败，请点击重试' : '全服榜加载中…', 215, this.globalError);
      return;
    }
    const rect = GLOBAL_LIST_RECT;
    const step = 53;
    this.maxScroll = Math.max(0, board.rows.length * step - rect.h);
    this.scroll = clamp(this.scroll, 0, this.maxScroll);
    ctx.pushClip(rect.x, rect.y, rect.w, rect.h);
    const start = Math.floor(this.scroll / step);
    const end = Math.min(board.rows.length, Math.ceil((this.scroll + rect.h) / step));
    for (let i = start; i < end; i++) {
      const y = rect.y + i * step - this.scroll;
      this.drawRowSurface(rect.x, y + 4, rect.w, 44, board.rows[i].isSelf);
    }
    for (let i = start; i < end; i++) {
      const row = board.rows[i];
      const id = row.isSelf ? this.selfDoll : row.avatarId;
      ctx.save();
      ctx.translate(rect.x + ROW_AVATAR_X, rect.y + i * step - this.scroll + 26);
      this.drawRowAvatar(id && DOLL_IDS.includes(id) ? id : 'cat', row.isSelf, 12, i * 0.4);
      ctx.restore();
    }
    for (let i = start; i < end; i++) {
      const y = rect.y + i * step - this.scroll + 4;
      this.drawRankBadge(rect.x + ROW_BADGE_X, y + 12, false);
    }
    for (let i = start; i < end; i++) {
      const row = board.rows[i];
      const y = rect.y + i * step - this.scroll;
      this.drawRankNumber(row.rank, rect.x + ROW_BADGE_X, y + 16);
      const name = fitText(row.isSelf && row.name !== '我' ? `${row.name}（我）` : row.name, rect.w - 165, 13, 11);
      kit.label(name.text, rect.x + ROW_NAME_X, y + 26, { size: name.size, weight: 800, align: 'left' });
      kit.label(String(row.score), rect.x + rect.w - 15, y + 26, { size: 13, weight: 800, align: 'right' });
    }
    this.drawListFade(rect);
    ctx.popClip();
  }

  private drawRowAvatar(id: DollId, isSelf: boolean, radius: number, blinkOffset: number): void {
    if (isSelf && this.selfAvatarFrame) this.ctx.spriteFrame(this.selfAvatarFrame, radius * 2, radius * 2, 0.5, 0.5);
    else {
      const blink = this.t + blinkOffset;
      const face = isSelf ? 'happy' : blink % 3 < 0.12 ? 'blink' : 'normal';
      const icon = `ui/shell-rank-face-${id}-${face}`;
      if (this.ctx.hasSprite(icon)) this.ctx.sprite(icon, { scale: radius / (REF_R * 0.62) });
      else this.kit.drawDoll({ typeId: id, r: radius, blink }, isSelf ? 'happy' : 'normal', 'dolls');
    }
  }

  private drawRowSurface(x: number, y: number, w: number, h: number, self: boolean): void {
    const name = `rank-row-${h}-${self ? 'self' : 'plain'}`;
    const radius = h === 34 ? 11 : 12;
    if (this.ctx.hasSprite(`ui/shell-${name}`)) {
      uiShell(this.ctx, name, { x, y, w, h }, radius);
    } else {
      this.kit.card(x, y, w, h, radius, self ? PAL.mint : '#F6E7CE', 1);
      if (self) {
        this.ctx.roundRect(x, y, w, h, radius);
        this.ctx.lineWidth = h === 34 ? 2 : 1;
        this.ctx.strokeStyle = PAL.coral;
        this.ctx.stroke();
      }
    }
  }

  private drawListRows(
    entries: readonly RankEntry[], rect: RankRect, style: RankRowStyle,
    drawText: (entry: RankEntry, x: number, y: number, w: number) => void,
  ): void {
    const { ctx, kit } = this;
    const { height, step, avatarRadius, blinkStep, daily, promoGap } = style;
    const badgeY = height === 34 ? 10 : 12;
    const gap = entries.length > 8 ? promoGap ?? 0 : 0;
    const x = rect.x + 2, w = rect.w - 4;
    this.maxScroll = Math.max(0, entries.length * step + gap + 4 - rect.h);
    this.scroll = clamp(this.scroll, 0, this.maxScroll);

    const rowY = (i: number) => rect.y + 4 + i * step + (i >= 8 ? gap : 0) - this.scroll;
    const forEachVisible = (draw: (entry: RankEntry, i: number, y: number, cy: number) => void) => {
      entries.forEach((entry, i) => {
        const y = rowY(i);
        if (y + height >= rect.y && y <= rect.y + rect.h) draw(entry, i, y, y + height / 2);
      });
    };

    forEachVisible((entry, _i, y) => this.drawRowSurface(x, y, w, height, !!entry.isSelf));
    forEachVisible((entry, i, _y, cy) => {
      ctx.save();
      ctx.translate(x + ROW_AVATAR_X, cy);
      this.drawRowAvatar(entry.avatarDoll, !!entry.isSelf, avatarRadius, i * blinkStep);
      ctx.restore();
    });
    forEachVisible((_entry, i, y) => {
      this.drawRankBadge(x + ROW_BADGE_X, y + badgeY, promoGap !== undefined && i < 8);
    });
    forEachVisible((entry, _i, y) => {
      if (daily && entry.noProp) {
        kit.starPath(x + ROW_NAME_X + 6, y + 31, 5.2);
        kit.fillStroke(PAL.gold, 1.2);
      }
    });
    forEachVisible((entry, i, y) => {
      this.drawRankNumber(i + 1, x + ROW_BADGE_X, y + badgeY);
      drawText(entry, x, y, w);
    });
  }

  /** 列表底部柔和纸面渐隐，避免最后一行在裁剪边缘生硬截断 */
  private drawListFade(rect: RankRect): void {
    if (this.maxScroll <= 0 || this.scroll >= this.maxScroll - 2) return;
    const { ctx } = this;
    const fadeH = 18;
    const steps = 4;
    const stepH = fadeH / steps;
    const baseY = rect.y + rect.h - fadeH;
    ctx.save();
    ctx.fillStyle = PAL.paper;
    for (let k = 0; k < steps; k++) {
      ctx.globalAlpha = ((k + 1) / steps) * 0.82;
      ctx.fillRect(rect.x, baseY + k * stepH, rect.w, stepH + 0.5);
    }
    ctx.restore();
  }

  /** Tab 2：每日挑战预览 + 昨日领奖条 + 21 人日榜 */
  private drawDailyTab(baked: boolean): void {
    const { ctx, kit } = this;
    const preview = this.getDailyPreview();
    const claim = this.unclaimedDaily;

    // 今日挑战预览小卡
    if (!baked) kit.card(32, 156, 311, 102, 13, PAL.mint, 2);
    const modTag = preview.mod ? ` · ${MODS[preview.mod].name}` : '';
    const hookTag = preview.hookLimit ? ` · 限${preview.hookLimit}钩` : '';
    kit.label(`今日挑战 · ${preview.day}`, 48, 178, { size: 13, weight: 800, align: 'left' });
    const goal = fitText(`${goalSummary(preview.goal)}${hookTag}${modTag}`, DAILY_PLAY_BTN.x - 55, 10.5);
    kit.label(goal.text, 48, 199, { size: goal.size, weight: 700, align: 'left' });
    kit.label(`今日最佳 ${preview.best > 0 ? preview.best : '未挑战'} · 纯手打最佳 ${preview.noPropBest > 0 ? preview.noPropBest : '暂无'}`, 48, 218,
      { size: 10.5, weight: 800, align: 'left' });
    kit.label('全员同配置 · 不用道具拿金星', 48, 242, { size: 9, weight: 600, align: 'left', color: PAL.ink2 });
    this.shellButton(this.dailyPlayButton, 'dailyPlay', this.game.dailyUnlocked);

    // 昨日未领奖励条
    if (claim) {
      const sc = kit.btnScale('dailyClaim');
      const cx = DAILY_CLAIM_BTN.x + DAILY_CLAIM_BTN.w / 2;
      const cy = DAILY_CLAIM_BTN.y + DAILY_CLAIM_BTN.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      ctx.translate(-cx, -cy);
      uiShell(ctx, 'rank-claim', DAILY_CLAIM_BTN, 13, PAL.butter, 2);
      const stampText = claim.reward.badgeId ? ' + 邮戳' : '';
      kit.label(`领取昨日第 ${claim.rank} 名奖励（+${claim.reward.coins}币${stampText}）`, 40, cy + 0.5, {
        size: 11.5,
        weight: 800,
        align: 'left',
        color: PAL.btnInk,
      });
      kit.card(284, DAILY_CLAIM_BTN.y + 8, 52, 26, 13, PAL.butter, 1);
      kit.label('领取', 310, cy + 0.5, { size: 11.5, weight: 800, color: PAL.btnInk });
      ctx.restore();
    }

    const listRect = this.listRect()!;
    const entries = this.dailyEntries;
    if (entries.length === 0) {
      this.maxScroll = 0;
      if (this.loadError) {
        this.statusPanel('排行榜加载失败，请点击重试', 274, true);
        return;
      }
      if (!this.autoLoadTriggered && !this.loading) {
        this.autoLoadTriggered = true;
        void this.refresh();
      }
      if (this.loading || !this.autoLoadTriggered) {
        this.statusPanel('今日全服榜加载中…', 274);
      } else {
        this.statusPanel('今日暂无上榜记录，快来抢占首榜！', 274);
      }
      return;
    }

    const retryRect = this.retryBannerRect();
    if (retryRect) this.drawRetryControl(retryRect, true);

    ctx.pushClip(listRect.x, listRect.y, listRect.w, listRect.h);
    this.drawListRows(entries, listRect, DAILY_ROWS, (entry, rx, ry, rw) => {
      const name = fitText(entry.isSelf && entry.name !== '我' ? `${entry.name}（我）` : entry.name, rw - 159, 12.5);
      kit.label(name.text, rx + ROW_NAME_X, ry + (entry.noProp ? 14 : 21), {
        size: name.size,
        weight: 800,
        align: 'left',
        color: PAL.ink,
      });
      if (entry.noProp) {
        kit.label('纯手打', rx + ROW_NAME_X + 15, ry + 31.5, { size: 9.5, weight: 800, align: 'left', color: PAL.scoreInk });
      }
      kit.label(`${entry.score} 分`, rx + rw - 12, ry + 14, {
        size: 12.5,
        weight: 800,
        align: 'right',
        color: PAL.ink,
      });
      if (entry.subScore !== undefined) {
        const hookLimit = preview.hookLimit ?? 0;
        let subText: string;
        if (hookLimit > 0 && entry.isBot && entry.subScoreType !== 'hooks') {
          const maxHooks = Math.max(1, Math.floor(hookLimit * 0.45));
          const mappedHooks = Math.max(1, Math.min(maxHooks, 1 + Math.round(clamp01(entry.subScore / 30) * (maxHooks - 1))));
          subText = `余${mappedHooks}钩`;
        } else {
          subText = entry.subScoreType === 'hooks' ? `余${entry.subScore}钩` : `余${entry.subScore}秒`;
        }
        kit.label(subText, rx + rw - 12, ry + 31, {
          size: 10.5,
          weight: 700,
          align: 'right',
          color: PAL.timeInk,
        });
      }
    });
    this.drawListFade(listRect);
    ctx.popClip();
  }

  /** Tab 3：手账周赛（<=10 关锁定；>=11 关段位徽章 + 跨周领奖 + 30 人列表） */
  private drawWeeklyTab(): void {
    const { ctx, game, kit } = this;
    if (!this.weeklyUnlocked) {
      this.maxScroll = 0;
      this.rankIcon(276, 1.38);
      kit.label(WEEKLY_LOCK_MESSAGE, W / 2, 343, { size: 17, weight: 800 });
      kit.label(`当前进度：第 ${game.unlock} / ${WEEKLY_REQUIRED_CLEAR} 关`, W / 2, 372, { size: 13, weight: 800, color: PAL.scoreInk });
      kit.label('每周 30 人温和小组 · 前 8 名晋级 · 永不掉段', W / 2, 408, { size: 11.5, weight: 700, color: PAL.ink2 });
      kit.label('主线过关与每日挑战均可累计周赛积分', W / 2, 432, { size: 11, weight: 600, color: PAL.ink2 });
      return;
    }

    const state = this.weeklyState;
    if (!state) {
      this.maxScroll = 0;
      if (this.loadError) {
        this.statusPanel('排行榜加载失败，请点击重试', 215, true);
        return;
      }
      if (!this.autoLoadTriggered && !this.loading) {
        this.autoLoadTriggered = true;
        void this.refresh();
      }
      rounded(ctx, 34, 215, 307, 247, 16, '#FCF0DE');
      kit.card(35, 157, 142, 33, 16, PAL.blush, 1);
      kit.label('段位加载中…', 106, 173, { size: 12, weight: 800 });
      kit.label('前 8 名晋级 · 永不掉段', 190, 173, { size: 11, weight: 700, align: 'left', color: PAL.ink2 });
      this.rankIcon(326, 1.09);
      kit.label('周赛小组数据加载中…', W / 2, 390, { size: 13, weight: 800 });
      return;
    }

    const tier = state.tier;
    const tierName = WEEKLY_TIER_NAMES[tier] ?? WEEKLY_TIER_NAMES[0];
    const cos = game.cosmetics;
    const activeTitle = cos.titles.length > 0 ? cos.titles[cos.titles.length - 1] : tierName;
    const selfEntry = state.entries.find(e => e.isSelf);

    // 周赛顶部段位卡（展示段位徽章图标、称号、荣耀连冠数、永不掉段说明）
    kit.card(35, 157, 142, 33, 16, '#F9CED9', 1);
    this.drawTierBadge(52, 173, tier);
    kit.label(tierName, 115, 173, { size: 12, weight: 800 });
    kit.label(`第 ${state.selfRank} 名 · ${selfEntry?.score ?? 0} 分`, 335, 190, {
      size: 12,
      weight: 800,
      align: 'right',
      color: PAL.scoreInk,
    });
    kit.label('前 8 名晋级 · 永不掉段', 190, 173, { size: 11, weight: 700, align: 'left', color: PAL.ink2 });
    const crownTag = state.crowns > 0 ? ` · 连冠×${state.crowns}` : '';
    const stampTag = cos.badges.includes('stamp_100') ? ' · 百关邮戳' : '';
    const titleFit = fitText(`称号：${activeTitle}${crownTag}${stampTag}`, 170, 9, 8);
    kit.label(titleFit.text, 40, 196, {
      size: titleFit.size,
      weight: 800,
      align: 'left',
      color: PAL.timeInk,
    });

    // 跨周待领奖励条
    const settle = state.pendingSettle;
    if (settle) {
      const sc = kit.btnScale('weeklyClaim');
      const cx = WEEKLY_CLAIM_BTN.x + WEEKLY_CLAIM_BTN.w / 2;
      const cy = WEEKLY_CLAIM_BTN.y + WEEKLY_CLAIM_BTN.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      ctx.translate(-cx, -cy);
      uiShell(ctx, 'rank-claim', WEEKLY_CLAIM_BTN, 13, PAL.butter, 2);
      const propPart = settle.reward.prop ? ` + ${PROPS[settle.reward.prop].name}×${settle.reward.propCount ?? 1}` : '';
      kit.label(`上周第 ${settle.prevRank} 名${settle.promoted ? '晋级！' : '结算'} +${settle.reward.coins}币${propPart}`, 40, cy + 0.5, {
        size: 11.5,
        weight: 800,
        align: 'left',
        color: PAL.ink,
      });
      kit.card(284, cy - 12.5, 52, 25, 13, PAL.butter, 1);
      kit.label('领奖', 310, cy + 0.5, { size: 11.5, weight: 800, color: PAL.btnInk });
      ctx.restore();
    }

    const retryRect = this.retryBannerRect();
    if (retryRect) this.drawRetryControl(retryRect, true);

    // 30 人小组列表（第 8 名下方画晋级虚线，默认首屏即可完整看到前 8 名与晋级线）
    const listRect = this.listRect()!;
    ctx.pushClip(listRect.x, listRect.y, listRect.w, listRect.h);
    this.drawListRows(state.entries, listRect, WEEKLY_ROWS, (entry, rx, ry, rw) => {
      const name = fitText(entry.isSelf && entry.name !== '我' ? `${entry.name}（我）` : entry.name, rw - 147, 12);
      kit.label(name.text, rx + ROW_NAME_X, ry + WEEKLY_ROWS.height / 2, {
        size: name.size,
        weight: 800,
        align: 'left',
        color: PAL.ink,
      });
      kit.label(`${entry.score} 分`, rx + rw - 14, ry + WEEKLY_ROWS.height / 2, {
        size: 12,
        weight: 800,
        align: 'right',
        color: entry.isSelf ? PAL.scoreInk : PAL.ink2,
      });
    });

    if (state.entries.length > 8) {
      const promoY = listRect.y + 4 + 8 * WEEKLY_ROWS.step + 8 - this.scroll;
      if (promoY >= listRect.y - 12 && promoY <= listRect.y + listRect.h + 12) {
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([3, 5]);
        ctx.moveTo(listRect.x + 8, promoY);
        ctx.lineTo(listRect.x + listRect.w - 8, promoY);
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#CF9D91';
        ctx.stroke();
        ctx.setLineDash([]);
        rounded(ctx, W / 2 - 58, promoY - 8, 116, 16, 8, '#F9EAD2');
        kit.label('▲ 前 8 名晋级线 ▲', W / 2, promoY + 0.5, { size: 9.5, weight: 800, color: PAL.danger });
        ctx.restore();
      }
    }
    this.drawListFade(listRect);
    ctx.popClip();
  }

  /** 结算页底部「即将超越 / 已超过」固定槽位 */
  drawWinSurpass(y: number): void {
    const { ctx, game, kit } = this;
    const rect: RankRect = { x: 48, y, w: W - 96, h: 34 };
    this.syncFriendHost('win-surpass', rect);
    if (this.friendHost.mode !== 'local-sim') return;
    const entries = this.friendHost.getSimEntries?.() ?? null;
    if (!entries || entries.length === 0) return;

    const selfIdx = entries.findIndex(e => e.isSelf);
    if (selfIdx < 0) return;
    const self = entries[selfIdx];
    const above = selfIdx > 0 ? entries[selfIdx - 1] : null;
    const below = selfIdx < entries.length - 1 ? entries[selfIdx + 1] : null;

    let msg = '好友榜第 1 名！继续领跑';
    let targetDoll: DollId = self.avatarDoll;
    const justPassed = Boolean(game.lastWinDelta?.firstClear) && below !== null && below.score >= self.score - 1;

    if (selfIdx === 0) {
      if (below) {
        msg = `已超过 @${below.name}！暂居好友第 1`;
        targetDoll = below.avatarDoll;
      }
    } else if (justPassed && below) {
      msg = `已超过 @${below.name}！`;
      targetDoll = below.avatarDoll;
    } else if (above) {
      const diff = above.score - self.score;
      msg = diff > 0 ? `再过 ${diff} 关超越 @${above.name}` : `再攒星星超越 @${above.name}`;
      targetDoll = above.avatarDoll;
    }

    kit.card(rect.x, rect.y, rect.w, rect.h, 12, PAL.butter, 2);
    ctx.save();
    ctx.translate(rect.x + 22, rect.y + rect.h / 2);
    kit.drawDoll({ typeId: targetDoll, r: 10, blink: this.t }, 'happy', 'dolls');
    ctx.restore();
    kit.label(msg, rect.x + 40, rect.y + rect.h / 2 + 0.5, {
      size: 11.5,
      weight: 800,
      align: 'left',
      color: PAL.btnInk,
    });
  }

  private drawRankBadge(cx: number, cy: number, promoteZone: boolean): void {
    const { ctx } = this;
    const shell = promoteZone ? 'ui/shell-rank-medal-promo' : 'ui/shell-rank-medal-gold';
    if (ctx.hasSprite(shell)) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.sprite(shell);
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fillStyle = promoteZone ? PAL.mint : '#FFF2CB'; ctx.fill();
    ctx.strokeStyle = '#BA8C61'; ctx.lineWidth = 1; ctx.stroke();
  }

  private drawRankNumber(rank: number, cx: number, cy: number): void {
    this.kit.label(String(rank), cx, cy + 0.5, { size: rank < 10 ? 9.5 : 8, weight: 800, color: PAL.btnInk });
  }

  private drawTierBadge(cx: number, cy: number, tier: WeeklyTier): void {
    const { ctx, kit } = this;
    const fill = TIER_COLORS[tier] ?? PAL.mint;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(.44, .44);
    // 手账盾形/圆章段位徽章
    ctx.beginPath();
    ctx.arc(0, 2, 22, 0, 7);
    ctx.fillStyle = PAL.shadow;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, 7);
    kit.fillStroke(fill, 2);
    kit.starPath(0, 1, 10.5, 0.5);
    kit.fillStroke(PAL.paper, 1.5);
    if (tier >= 3) {
      // 高段位小皇冠角标
      ctx.beginPath();
      ctx.moveTo(-9, -16);
      ctx.lineTo(-10, -24);
      ctx.lineTo(-4, -19);
      ctx.lineTo(0, -26);
      ctx.lineTo(4, -19);
      ctx.lineTo(10, -24);
      ctx.lineTo(9, -16);
      ctx.closePath();
      kit.fillStroke(PAL.gold, 1.5);
    }
    ctx.restore();
  }
}
