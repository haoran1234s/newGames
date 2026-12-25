import type { DollId, GardenZoneId } from '../core/game-core';

/** 居民不足时陪玩的吉祥物，与见面礼同款，只借形象，不进库存也不占床位。 */
export const MASCOT: DollId = 'cat';

/** 地图时段：决定散步问候语，以及串门居民去哪个园区做什么。 */
export interface MapPeriod {
  id: 'morning' | 'afternoon' | 'evening' | 'night';
  /** 散步团子头顶的问候 */
  greeting: string;
  /** 串门目的地 */
  zone: GardenZoneId;
  /** 活动名，用于点击提示和测试 */
  activity: string;
  /** 活动道具贴纸，空串表示改画温泉毛巾 */
  icon: string;
}

export const PERIODS: Record<MapPeriod['id'], MapPeriod> = {
  morning: { id: 'morning', greeting: '早安呀', zone: 'strawberry', activity: '花园晨间散步', icon: 'bloom' },
  afternoon: { id: 'afternoon', greeting: '下午茶', zone: 'dessert', activity: '广场下午茶', icon: 'cake' },
  evening: { id: 'evening', greeting: '泡温泉', zone: 'spring', activity: '温泉湖泡汤', icon: '' },
  night: { id: 'night', greeting: '晚安啦', zone: 'mushroom', activity: '蘑菇林萤火夜游', icon: 'lantern' },
};

/** 按本机小时取时段：6–11 早晨，12–17 午后，18–21 傍晚，其余为夜里。 */
export function mapPeriod(hour: number): MapPeriod {
  if (hour >= 6 && hour < 12) return PERIODS.morning;
  if (hour >= 12 && hour < 18) return PERIODS.afternoon;
  if (hour >= 18 && hour < 22) return PERIODS.evening;
  return PERIODS.night;
}

/**
 * 新手引导的下一步，只看真实库存，不虚构居民：
 * - house：棋盘上已有团子，去工坊点它入住
 * - place：只有篮子里有团子，先放到棋盘
 * - mascot：工坊没有团子，先陪吉祥物做甜品
 */
export type WelcomeAction = 'house' | 'place' | 'mascot';

export function welcomeAction(board: { slots: ReadonlyArray<unknown>; basket: ReadonlyArray<unknown> }): WelcomeAction {
  if (board.slots.some(Boolean)) return 'house';
  return board.basket.length ? 'place' : 'mascot';
}
