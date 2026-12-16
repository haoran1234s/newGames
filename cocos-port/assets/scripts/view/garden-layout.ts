import type { GardenZoneId } from '../core/game-core';

/** 位置沿用手账原稿坐标。室外 343 × 369，室内 480 × 280。 */
export type Seat = readonly [x: number, y: number, name: string];
export const ROOMS: { name: string; seats: Seat[] }[] = [
  { name: '卧室', seats: [[171,112,'左床'], [283,112,'右床'], [401,104,'沙发'], [113,205,'阅读垫']] },
  { name: '甜品店', seats: [[111,112,'展示柜'], [285,127,'窗边左座'], [405,127,'窗边右座'], [244,214,'茶座']] },
  { name: '游戏房', seats: [[64,177,'左街机'], [210,178,'右街机'], [399,183,'抓抓机'], [151,227,'积木垫']] },
  { name: '音乐室', seats: [[96,166,'钢琴'], [364,111,'架子鼓'], [218,196,'木琴'], [397,234,'听众席']] },
  { name: '屋顶花园', seats: [[76,217,'左花箱'], [209,135,'花径'], [330,111,'秋千'], [402,207,'右花箱']] },
  { name: '蘑菇小屋', seats: [[183,133,'共读左座'], [297,132,'共读右座'], [88,205,'左软垫'], [388,205,'右软垫']] },
  { name: '饼干屋', seats: [[91,175,'烤箱旁'], [273,139,'左操作台'], [381,140,'右操作台'], [161,221,'试吃桌']] },
  { name: '冰淇淋车', seats: [[113,101,'出餐口'], [290,162,'车前'], [365,181,'树旁'], [325,230,'路边']] },
];

export interface Building {
  facility: number;
  room: number;
  x: number; y: number; w: number; h: number;
}

export const BUILDINGS: Partial<Record<GardenZoneId, Building[]>> = {
  dessert: [
    { facility: 0, room: 7, x: 7, y: 48, w: 122, h: 160 },
    { facility: 1, room: 6, x: 131, y: 18, w: 194, h: 157 },
  ],
  mushroom: [{ facility: 0, room: 5, x: 77, y: 22, w: 181, h: 164 }],
};

const meadow: Seat[] = [[147,218,'花径'], [238,230,'园路'], [37,272,'树下'], [120,320,'草坪']];
const rides: Seat[][] = [
  [[80,176,'秋千座'], [41,218,'秋千左侧'], [112,242,'秋千右侧'], [78,283,'花丛旁']],
  [[155,114,'左座舱'], [226,43,'上座舱'], [297,114,'右座舱'], [226,185,'下座舱']],
  [[183,296,'野餐左侧'], [280,291,'野餐右侧'], [216,264,'野餐垫前'], [235,331,'野餐垫后']],
];
const bank: Seat[] = [[51,289,'岸边'], [122,329,'木台左侧'], [218,330,'木台右侧'], [293,284,'石滩']];
const bath: Seat[] = [[103,187,'竹筒边'], [182,166,'后池'], [241,208,'右池'], [154,236,'前池']];
const plaza: Seat[] = [[137,207,'广场'], [187,271,'伞下左座'], [294,274,'伞下右座'], [146,322,'花坛边']];
const woods: Seat[] = [[166,209,'林间'], [94,251,'左侧树荫'], [225,244,'右侧树荫'], [179,305,'小径']];

export interface Place {
  /** -1 代表室外。公寓另按每层四位切片。 */
  room: number;
  seat: Seat;
}

/** 仅从已拥有设施派生位置。依次给每栋建筑和外场安排一只，再填第二轮，空位不写入存档。 */
export function gardenPlaces(zone: GardenZoneId, facilities: readonly number[]): Place[] {
  if (zone === 'apartment') return [];
  const owns = (index: number) => facilities.includes(index);
  let outside: Seat[];
  if (zone === 'strawberry') {
    // 优先呈现秋千、园路和野餐角，再补齐候场位置。
    const [swing, wheel, picnic] = rides.map((seats, i) => owns(i) ? seats : []);
    outside = [
      ...swing.slice(0, 1), ...meadow.slice(0, 2), ...picnic.slice(0, 2), ...wheel,
      ...meadow.slice(2), ...swing.slice(1), ...picnic.slice(2),
    ];
  } else if (zone === 'spring') outside = owns(0) ? [...bath, ...bank] : bank;
  else outside = zone === 'dessert' ? plaza : woods;

  const buildings = (BUILDINGS[zone] ?? []).filter(b => owns(b.facility));
  const places: Place[] = [];
  outside.forEach((seat, index) => {
    for (const { room } of buildings) places.push({ room, seat: ROOMS[room].seats[index] });
    places.push({ room: -1, seat });
  });
  return places;
}
