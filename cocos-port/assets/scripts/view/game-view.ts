/**
 * 游戏主组件：加载素材 → 驱动玩法核心与表现层 → 处理点击
 * 主循环与原型一致：顿帧期间逻辑时间放慢到 8%，视觉层按真实时间推进
 */
import { _decorator, Component, input, Input, EventTouch, sys } from 'cc';
import { ClawGame, LEVELS, PROP_IDS } from '../core/game-core';
import type { KVStorage } from '../core/game-core';
import { Art } from './art';
import { Ctx2D } from './ctx2d';
import { Renderer, BTN, PROP_BTN, MUTE_BTN, SHOP_CARD, levelButtonCenter } from './renderer';
import type { Rect } from './renderer';
import { DESIGN_W, DESIGN_H, FONT_FAMILY } from './theme';

const { ccclass } = _decorator;

const hitRect = (x: number, y: number, r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

@ccclass('GameView')
export class GameView extends Component {
  private game: ClawGame | null = null;
  private renderer: Renderer | null = null;

  async start(): Promise<void> {
    const art = new Art();
    await art.load();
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
  }

  onDestroy(): void {
    input.off(Input.EventType.TOUCH_START, this.onTouch, this);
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

  /** 点击：UI 坐标（左下原点）→ 原型坐标（左上原点），优先拦截右上角静音章，再分发场景交互 */
  private onTouch(e: EventTouch): void {
    const { game, renderer } = this;
    if (!game || !renderer) return;
    const loc = e.getUILocation();
    const x = loc.x, y = DESIGN_H - loc.y;
    renderer.sfx.resume();
    const muteRect = MUTE_BTN(game.scene);
    if (hitRect(x, y, muteRect)) {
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
        const idx = LEVELS.findIndex((_, i) => {
          const [lx, ly] = levelButtonCenter(i);
          return (x - lx) ** 2 + (y - ly) ** 2 < 26 ** 2 && i < game.unlock;
        });
        if (idx >= 0) {
          const [lx, ly] = levelButtonCenter(idx);
          renderer.pressBtn(`lv${idx}`, lx, ly);
          this.startLevel(idx);
        } else if (hitBtn('levelsBack', BTN.levelsBack)) {
          game.goMenu();
        }
        break;
      }
      case 'play': {
        const propIdx = PROP_IDS.findIndex((_, i) => hitRect(x, y, PROP_BTN(i)));
        if (propIdx >= 0) {
          const id = PROP_IDS[propIdx];
          const b = PROP_BTN(propIdx);
          renderer.pressBtn(`prop_${id}`, b.x + b.w / 2, b.y + b.h / 2, true);
          // 危机时刻只有魔法棒能救场：其它道具即使数量为 0 也不弹广告领取，交给 useProp 给出提示
          const crisisLocked = game.crisisT > 0 && id !== 'wand';
          if ((game.props[id] ?? 0) <= 0 && !crisisLocked) game.adReward(id);
          else game.useProp(id);
          break;
        }
        game.tap();
        break;
      }
      case 'win': {
        if (hitBtn('next', BTN.next)) game.goShop();
        else if (hitBtn('retry', BTN.retry)) this.startLevel(game.levelIdx);
        else if (hitBtn('winMenu', BTN.winMenu)) game.goLevels();
        break;
      }
      case 'shop': {
        const offerIdx = game.shopOffers.findIndex((_, i) => hitRect(x, y, SHOP_CARD(i)));
        if (offerIdx >= 0) {
          const c = SHOP_CARD(offerIdx);
          renderer.pressBtn(`shop_${offerIdx}`, c.x + c.w / 2, c.y + c.h / 2, true);
          game.buyOffer(offerIdx);
        } else if (!game.shopAdUsed && hitBtn('shopAd', BTN.shopAd, true)) {
          game.adReward();
        } else if (hitBtn('shopStart', BTN.shopStart)) {
          this.startLevel(game.nextLevelIdx);
        }
        break;
      }
      case 'fail': {
        const inv = game.props;
        const canRescue = game.failReason === 'full' && (inv.wand ?? 0) > 0 && game.canWand();
        if (canRescue && hitBtn('rescueWand', BTN.rescueWand, true)) game.useProp('wand');
        else if (!game.reviveUsed && hitBtn('revive', BTN.revive, true)) game.revive();
        else if (hitBtn('failRetry', BTN.failRetry)) this.startLevel(game.levelIdx);
        else if (hitBtn('failMenu', BTN.failMenu)) game.goLevels();
        break;
      }
    }
  }
}
