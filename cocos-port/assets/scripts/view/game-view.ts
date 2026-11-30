/**
 * 游戏主组件：加载素材 → 驱动玩法核心与表现层 → 处理点击
 * 主循环与原型一致：顿帧期间逻辑时间放慢到 8%，视觉层按真实时间推进
 */
import { _decorator, Component, input, Input, EventTouch, sys, game as ccGame, Game } from 'cc';
import { ClawGame, LEVELS, PROP_IDS, BOOST_IDS } from '../core/game-core';
import type { KVStorage } from '../core/game-core';
import { Art } from './art';
import { Ctx2D } from './ctx2d';
import {
  Renderer, BTN, PROP_BTN, MUTE_BTN, PAUSE_BTN, BACK_BTN, PAGE_BTN, HUB_TABS, HUB_TAB, SHOP_CARD,
  STASH_SLOT, PREP_BOOST, CHAPTER_SIZE, levelNode,
} from './renderer';
import type { Rect } from './renderer';
import { DESIGN_W, DESIGN_H, FONT_FAMILY } from './theme';

const { ccclass } = _decorator;

const hitRect = (x: number, y: number, r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** 启动页浮层控制器接口（由 web-mobile 模板注入，其他平台可省略） */
interface BootUI {
  progress?: (pct: number, text?: string) => void;
  done?: () => void;
  fail?: (detail?: string, title?: string) => void;
}

@ccclass('GameView')
export class GameView extends Component {
  private game: ClawGame | null = null;
  private renderer: Renderer | null = null;

  async start(): Promise<void> {
    const bootUI = (globalThis as { __bootUI?: BootUI }).__bootUI;
    try {
      bootUI?.progress?.(70, '正在加载游戏素材…');
      const art = new Art();
      await art.load(p => {
        bootUI?.progress?.(70 + p * 28, `正在加载游戏素材 ${Math.round(p * 100)}%`);
      });
      const ctx = new Ctx2D(this.node, art, DESIGN_W, DESIGN_H, FONT_FAMILY);
      // sys.localStorage 在 Web 与各小游戏平台均已适配
      const storage: KVStorage = sys.localStorage;
      let renderer: Renderer | null = null;
      const game = new ClawGame({ storage, emit: e => renderer?.onEvent(e) });
      renderer = new Renderer(ctx, game, storage);
      this.game = game;
      this.renderer = renderer;
      // 截图 / 调试用：挂到页面全局（window.__game / window.__view）
      Object.assign(globalThis, { __game: game, __view: this });
      input.on(Input.EventType.TOUCH_START, this.onTouch, this);
      ccGame.on(Game.EVENT_HIDE, this.onHide, this);
      // 先完成首帧绘制再淡出启动浮层，避免切换瞬间出现空白帧
      renderer.render();
      bootUI?.done?.();
    } catch (err) {
      console.error('游戏启动失败:', err);
      const detail = err instanceof Error ? err.message : String(err);
      bootUI?.fail?.(detail, '游戏素材加载失败，请点击重试');
    }
  }

  onDestroy(): void {
    input.off(Input.EventType.TOUCH_START, this.onTouch, this);
    ccGame.off(Game.EVENT_HIDE, this.onHide, this);
  }

  /** 切到后台（来电、切应用、小游戏被挂起）时自动暂停，回来先看到暂停卡片再继续 */
  private onHide(): void {
    this.game?.pause();
  }

  update(dt: number): void {
    const { game, renderer } = this;
    if (!game || !renderer) return;
    const raw = Math.min(dt, 0.05);
    const logicDt = game.hitStop > 0 ? raw * 0.08 : raw;
    game.hitStop = Math.max(0, game.hitStop - raw);
    game.update(logicDt);
    renderer.update(raw, logicDt);
    renderer.render();
  }

  /** 开新关（同时清空上一关残留特效） */
  startLevel(idx: number): void {
    this.renderer?.resetLevelFx();
    this.game?.startLevel(idx);
  }

  /** 从大厅类入口进关：先弹局前准备卡（第 1 关教学关直接开） */
  enterLevel(idx: number): void {
    const { game } = this;
    if (!game) return;
    if (game.needsPrep(idx)) game.openPrep(idx);
    else this.startLevel(idx);
  }

  /** 点击：UI 坐标（左下原点）→ 原型坐标（左上原点），优先拦截右上角静音章，再分发场景交互 */
  private onTouch(e: EventTouch): void {
    const { game, renderer } = this;
    if (!game || !renderer) return;
    const loc = e.getUILocation();
    const x = loc.x, y = DESIGN_H - loc.y;
    renderer.sfx.resume();
    const muteRect = MUTE_BTN(game.scene, game.paused);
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
    switch (game.scene) {
      case 'menu':
        if (hitBtn('start', BTN.start)) game.goLevels();
        break;
      case 'levels': {
        // 当前章节页上的 5 个关卡圆钮
        const first = renderer.page * CHAPTER_SIZE;
        const idx = LEVELS.slice(first, first + CHAPTER_SIZE).map((_, k) => first + k).find(i => {
          const n = levelNode(i);
          return i < game.unlock && (x - n.x) ** 2 + (y - n.y) ** 2 < (n.r + 4) ** 2;
        });
        if (idx !== undefined) {
          const n = levelNode(idx);
          renderer.pressBtn(`lv${idx}`, n.x, n.y);
          this.enterLevel(idx);
          break;
        }
        const dir = ([-1, 1] as const).find(d => hitRect(x, y, PAGE_BTN(d)));
        if (dir !== undefined) {
          // 已经在第一章 / 最后一章时翻页圆章不显示，点了也没有反应
          if (renderer.turnPage(dir)) hitBtn(dir < 0 ? 'pagePrev' : 'pageNext', PAGE_BTN(dir));
          break;
        }
        const tabIdx = HUB_TABS.findIndex((_, i) => hitRect(x, y, HUB_TAB(i)));
        if (tabIdx >= 0) {
          const { key } = HUB_TABS[tabIdx];
          hitBtn(`tab_${key}`, HUB_TAB(tabIdx));
          if (key === 'shop') game.openShop();
          else if (key === 'codex') game.goCodex();
          else game.goSign();
        } else if (hitBtn('hubPlay', BTN.hubPlay)) {
          this.enterLevel(Math.min(game.unlock, LEVELS.length) - 1);
        } else if (hitBtn('hubBack', BACK_BTN)) {
          game.goMenu();
        }
        break;
      }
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
          game.goLevels();
        }
        break;
      }
      case 'codex':
        if (hitBtn('codexBack', BACK_BTN)) game.goLevels();
        break;
      case 'sign':
        if (game.canSign && hitBtn('signClaim', BTN.signClaim, true)) game.claimSign();
        else if (hitBtn('signClose', BTN.signClose)) game.goLevels();
        break;
      case 'play': {
        // 暂停中：只响应暂停卡片上的三个按钮（静音章已在上面处理）
        if (game.paused) {
          if (hitBtn('pauseResume', BTN.pauseResume)) game.resume();
          else if (hitBtn('pauseRetry', BTN.pauseRetry)) this.startLevel(game.levelIdx);
          else if (hitBtn('pauseLevels', BTN.pauseLevels)) game.goLevels();
          break;
        }
        // 右上角暂停圆章（过关收尾时不显示，也不拦截点击）
        if (game.clearT <= 0 && hitRect(x, y, PAUSE_BTN)) {
          renderer.disarmProp();
          if (game.pause()) hitBtn('pause', PAUSE_BTN);
          break;
        }
        // 暂存区有团子时：点它放回槽里
        const stashIdx = game.stash.findIndex((it, i) => !!it && hitRect(x, y, STASH_SLOT(i)));
        if (stashIdx >= 0) {
          renderer.disarmProp();
          game.unstash(stashIdx);
          break;
        }
        const propIdx = PROP_IDS.findIndex((_, i) => hitRect(x, y, PROP_BTN(i)));
        if (propIdx < 0) {
          // 点在道具栏以外：取消待确认的道具，照常放钩
          renderer.disarmProp();
          game.tap();
          break;
        }
        const id = PROP_IDS[propIdx];
        const b = PROP_BTN(propIdx);
        const empty = (game.props[id] ?? 0) <= 0;
        // 防误触：道具栏正好在放钩时拇指常点的位置，所以第一下只选中，2.5 秒内再点同一个才真正使用 / 领取。
        // 两种情况不用确认：危机时刻（正催着用救场道具）；这个道具此刻用不了（useProp 只给提示，不消耗）
        const direct = game.crisisT > 0 || (!empty && !game.propReady(id));
        const arming = !direct && renderer.armedProp !== id;
        renderer.pressBtn(`prop_${id}`, b.x + b.w / 2, b.y + b.h / 2, !arming);
        if (arming) {
          renderer.armProp(id);
          break;
        }
        renderer.disarmProp();
        // 危机时刻只有魔法棒和挪一挪能救场：其它道具即使数量为 0 也不弹广告领取，交给 useProp 给出提示
        const crisisLocked = game.crisisT > 0 && !ClawGame.isRescueProp(id);
        if (empty && !crisisLocked) game.adReward(id);
        else game.useProp(id);
        break;
      }
      case 'win': {
        if (hitBtn('next', BTN.next)) game.goShop();
        else if (hitBtn('retry', BTN.retry)) this.startLevel(game.levelIdx);
        else if (hitBtn('winMenu', BTN.winMenu)) game.goLevels();
        break;
      }
      case 'shop': {
        const count = game.shopOffers.length;
        const offerIdx = game.shopOffers.findIndex((_, i) => hitRect(x, y, SHOP_CARD(i, count)));
        if (offerIdx >= 0) {
          const c = SHOP_CARD(offerIdx, count);
          renderer.pressBtn(`shop_${offerIdx}`, c.x + c.w / 2, c.y + c.h / 2, true);
          game.buyOffer(offerIdx);
        } else if (!game.shopAdUsed && hitBtn('shopAd', BTN.shopAd, true)) {
          game.adReward();
        } else if (hitBtn('shopStart', BTN.shopStart)) {
          // 常驻小卖部回选关页；关后小卖部直接开下一关
          if (game.shopFrom === 'hub') game.goLevels();
          else this.enterLevel(game.nextLevelIdx);
        }
        break;
      }
      case 'fail': {
        const rescue = game.rescueProp();
        if (rescue && hitBtn('rescueWand', BTN.rescueWand, true)) game.useProp(rescue);
        else if (!game.reviveUsed && hitBtn('revive', BTN.revive, true)) game.revive();
        else if (hitBtn('failRetry', BTN.failRetry)) this.enterLevel(game.levelIdx);
        else if (hitBtn('failMenu', BTN.failMenu)) game.goLevels();
        break;
      }
    }
  }
}
