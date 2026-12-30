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
 * 地图任务卡的下一步，只看真实库存，从上到下取第一条成立的：
 * - house：还没有居民、或棋盘摆满合不动时，让一只团子入住
 * - deliver：订单团子已在棋盘上
 * - merge：能合成、或篮子里的团子还放得下
 * - catch：工坊没事可做，去池塘捞团子
 */
export type TaskKind = 'house' | 'deliver' | 'merge' | 'catch';

export interface TaskState {
  residents: number;
  dolls: number;
  emptySlots: number;
  basket: number;
  canMerge: boolean;
  orderReady: boolean;
}

export function gardenTaskKind(s: TaskState): TaskKind {
  if (!s.residents && s.dolls) return 'house';
  if (s.orderReady) return 'deliver';
  if (s.canMerge || (s.basket && s.emptySlots)) return 'merge';
  return s.dolls && !s.emptySlots ? 'house' : 'catch';
}
