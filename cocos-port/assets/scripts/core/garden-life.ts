import { GARDEN_ZONE_IDS, hashStr, seededRandom, type DollId, type GardenZoneId, type KVStorage } from './game-core.ts';
import { isWheelDay as validDay } from './garden-wheel.ts';

export const LIFE_KEY = 'tt_garden_life';
export const GUEST_TRUST = 2;
const PHOTOS_PER_GUEST = 6;

/** 嘉宾只复用团子形象，既不进库存也不占园区床位。 */
export const LIFE_GUESTS: Record<GardenZoneId, { id: DollId; name: string }> = {
  strawberry: { id: 'rabbit', name: '蝴蝶小兔' },
  dessert: { id: 'bear', name: '曲奇小熊' },
  apartment: { id: 'sheep', name: '月光小羊' },
  mushroom: { id: 'mushroom', name: '萤火菇菇' },
  spring: { id: 'octopus', name: '泡泡章鱼' },
};

interface Scene {
  title: string;
  clue: string;
  choices: readonly [string, string];
  hint: string;
  story: string;
}

// 每条第一项是正确选择，显示顺序由当天的独立种子决定。已有条目只追加，照片引用序号。
const SCENES: Record<GardenZoneId, Scene[]> = {
  strawberry: [
    { title: '花丛里的长耳朵', clue: '小小的脚印绕着一朵花打转。', choices: ['蹲下闻花香', '吹响小喇叭'],
      hint: '别吓跑了花瓣上的蝴蝶。', story: '小兔把一只蝴蝶轻轻送到你鼻尖。' },
    { title: '风筝卡住了', clue: '树梢上飘着一段粉色的线。', choices: ['松一松线轴', '用力往回拉'],
      hint: '线绷得太紧，树枝都弯了。', story: '风筝又飞起来了，小兔追了好远。' },
    { title: '叶子下的雨声', clue: '下雨了，长耳朵只遮住了半边脸。', choices: ['撑开大叶子', '送一枚花环'],
      hint: '找能挡住雨滴的东西。', story: '你们躲在一把绿伞下听了整场雨。' },
  ],
  dessert: [
    { title: '消失的饼干', clue: '地上有碎屑，还有小小的脚印。', choices: ['沿着碎屑走', '打开空烤箱'],
      hint: '脚印一直通向窗边。', story: '小熊分给你最后一块星星曲奇。' },
    { title: '融化的雪顶', clue: '太阳好晒，奶油快流到桌上了。', choices: ['移到遮阳伞下', '再烤一分钟'],
      hint: '小熊正在找凉快的地方。', story: '你们在伞下一起吃完了小蛋糕。' },
    { title: '缺一双筷子', clue: '小熊想把两颗糖珠夹上蛋糕。', choices: ['递一把小夹子', '递一根吸管'],
      hint: '糖珠太大，钻不进吸管。', story: '两颗糖珠刚好拼成一双小眼睛。' },
  ],
  apartment: [
    { title: '门口的摇篮曲', clue: '门缝里传来一串轻轻的哈欠。', choices: ['轻声哼首歌', '敲响架子鼓'],
      hint: '新朋友已经困得睁不开眼了。', story: '小羊在歌声里做了一个软软的梦。' },
    { title: '窗边的月亮', clue: '厚窗帘后面藏着一束银光。', choices: ['拉开窗帘', '关上窗板'],
      hint: '小羊想看今晚的月亮。', story: '月光把小羊的绒毛镀成了银色。' },
    { title: '空白的信封', clue: '信封少了一角，风一吹就会散开。', choices: ['贴上纸胶带', '朝窗外挥手'],
      hint: '先把破口粘好。', story: '小羊在信封上补了一颗月亮邮戳。' },
  ],
  mushroom: [
    { title: '萤火晚会', clue: '路边有一点绿光，正跟灯笼比亮。', choices: ['暂时熄灭灯笼', '再点一盏灯'],
      hint: '周围暗一点，微光才看得清。', story: '菇菇点亮了整条林间小路。' },
    { title: '蘑菇伞下', clue: '小蘑菇的伞盖上堆满了枯叶。', choices: ['轻轻扫掉落叶', '再铺一层叶子'],
      hint: '小蘑菇需要透透气。', story: '菇菇一抬头，露珠滚成一串星光。' },
    { title: '小溪挡路', clue: '对岸的菇菇抱着书，怕水打湿书页。', choices: ['搭一座木板桥', '邀请它游过来'],
      hint: '要让书本也干爽过河。', story: '你们并排坐在桥上读完了一本书。' },
  ],
  spring: [
    { title: '水面的小泡泡', clue: '一圈圈涟漪里藏着害羞的小触手。', choices: ['轻轻吹个泡泡', '用力拍打池水'],
      hint: '让水面安静些。', story: '小章鱼回赠了一串彩虹泡泡。' },
    { title: '湿漉漉的客人', clue: '木台上留下八个水印，小客人在发抖。', choices: ['递一条干毛巾', '送一杯冰水'],
      hint: '先擦干水再吹风。', story: '小章鱼把毛巾顶成一顶小帽子。' },
    { title: '漂走的木盆', clue: '木盆飘远了，池边有一根长竹竿。', choices: ['用竹竿勾回来', '向外推一把'],
      hint: '木盆离岸边太远了。', story: '小章鱼划着木盆，绕湖游了一圈。' },
  ],
};

interface Shot { day: string; zone: GardenZoneId; scene: number }
interface Today extends Shot { solved: boolean }
export interface GardenStyle { theme: 0 | 1 | 2; decor: [number, number, number] }
interface SavedStyle extends GardenStyle { changedAt: number }
interface LifeSave { current: Today | null; photos: Shot[]; guests: DollId[]; style?: SavedStyle }
export interface Visit extends Scene, Shot {
  id: DollId;
  name: string;
  solved: boolean;
  photographed: boolean;
  trust: number;
  invited: boolean;
}

function shot(input: unknown): Shot | null {
  if (!input || typeof input !== 'object') return null;
  const { day, zone, scene } = input as Shot;
  if (!validDay(day) || !GARDEN_ZONE_IDS.includes(zone) || !Number.isInteger(scene)
    || scene < 0 || scene >= SCENES[zone].length) return null;
  return { day, zone, scene };
}

function same(a: Shot, b: Shot): boolean {
  return a.day === b.day && a.zone === b.zone && a.scene === b.scene;
}

function order(a: Shot, b: Shot): number {
  if (a.day !== b.day) return a.day > b.day ? -1 : 1;
  return GARDEN_ZONE_IDS.indexOf(a.zone) - GARDEN_ZONE_IDS.indexOf(b.zone) || a.scene - b.scene;
}

/** 只复制可展示的字段，分享预览不携带本机设置时间。 */
function checkedStyle(value?: GardenStyle): GardenStyle | null {
  if (!value || ![0, 1, 2].includes(value.theme) || !Array.isArray(value.decor) || value.decor.length !== 3) return null;
  const [a, b, c] = value.decor;
  if (![a, b, c].every(i => Number.isInteger(i) && i >= 0 && i <= 4)) return null;
  return { theme: value.theme, decor: [a, b, c] };
}

/** 同一天两端触发不同事件时只收录一张，已拍照优先于答对和待解。 */
function combine(...saves: Partial<LifeSave>[]): LifeSave {
  const days = new Set<string>(), photos: Shot[] = [];
  const count = new Map<GardenZoneId, number>();
  const candidates = saves.flatMap(s => Array.isArray(s?.photos) ? s.photos : [])
    .map(shot).filter((p): p is Shot => !!p).sort(order);
  for (const p of candidates) {
    if (days.has(p.day)) continue;
    days.add(p.day);
    const n = count.get(p.zone) ?? 0;
    if (n < PHOTOS_PER_GUEST) { photos.push(p); count.set(p.zone, n + 1); }
  }
  const visits: Today[] = [];
  for (const save of saves) {
    const item = shot(save?.current);
    if (item) visits.push({ ...item, solved: save.current?.solved === true });
  }
  visits.sort((a, b) => a.day === b.day && a.solved !== b.solved ? a.solved ? -1 : 1 : order(a, b));
  const newest = visits[0];
  const current = photos.length && (!newest || photos[0].day >= newest.day)
    ? { ...photos[0], solved: true } : newest ?? null;
  const invited = new Set(saves.flatMap(s => Array.isArray(s?.guests) ? s.guests : []));
  const guests = GARDEN_ZONE_IDS.filter(zone => (count.get(zone) ?? 0) >= GUEST_TRUST)
    .map(zone => LIFE_GUESTS[zone].id).filter(id => invited.has(id));
  // 装修时间独立于游戏存档时间。另一设备后来拍照不会让之前的装饰倒退。
  let style: SavedStyle | undefined;
  for (const save of saves) {
    const look = checkedStyle(save?.style);
    const changedAt = save?.style?.changedAt;
    if (!look || typeof changedAt !== 'number' || !Number.isSafeInteger(changedAt) || changedAt <= 0) continue;
    const candidate = { ...look, changedAt };
    if (!style || changedAt > style.changedAt ||
      (changedAt === style.changedAt && JSON.stringify(candidate) > JSON.stringify(style))) style = candidate;
  }
  return { current, photos, guests, style };
}

function read(raw: string | null): LifeSave {
  try { return combine(raw ? JSON.parse(raw) : {}); } catch { return combine(); }
}

export function mergeLifeSaves(a: string, b: string): string {
  return JSON.stringify(combine(read(a), read(b)));
}

export class GardenLife {
  private readonly storage: KVStorage;
  private readonly today: () => string;
  private raw?: string | null;
  private cache = combine();
  private album?: Visit[];
  constructor(storage: KVStorage, today: () => string) {
    this.storage = storage;
    this.today = today;
  }

  private get save(): LifeSave {
    const raw = this.storage.getItem(LIFE_KEY);
    if (raw !== this.raw) {
      this.raw = raw;
      this.cache = read(raw);
      this.album = undefined;
    }
    return this.cache;
  }

  private commit(data: LifeSave): void {
    const raw = JSON.stringify(data);
    if (raw === this.raw) return;
    this.storage.setItem(LIFE_KEY, raw);
    this.raw = raw;
    this.cache = data;
    this.album = undefined;
  }

  get style(): GardenStyle {
    return checkedStyle(this.save.style) ?? { theme: 0, decor: [0, 0, 0] };
  }

  saveStyle(style: GardenStyle): void {
    const checked = checkedStyle(style);
    if (!checked) return;
    const save = this.save;
    const changedAt = Math.max(Date.now(), (save.style?.changedAt ?? 0) + 1);
    this.commit({ ...save, style: { ...checked, changedAt } });
  }

  /** 地图只检查提示，不预先生成事件或写入存档。 */
  get pending(): boolean {
    const day = this.today();
    return !this.save.photos.some(p => p.day === day);
  }
  get guests(): readonly DollId[] { return this.save.guests; }
  get photos(): readonly Visit[] {
    const save = this.save;
    return this.album ??= save.photos.map(p => this.describe(p, true, true, save));
  }

  trust(id: DollId): number {
    return Math.min(GUEST_TRUST, this.save.photos.filter(p => LIFE_GUESTS[p.zone].id === id).length);
  }

  private describe(p: Shot, solved: boolean, photographed: boolean, save: LifeSave): Visit {
    const scene = SCENES[p.zone][p.scene], guest = LIFE_GUESTS[p.zone];
    const [yes, no] = scene.choices;
    const choices: [string, string] = this.correct(p) === 0 ? [yes, no] : [no, yes];
    return { ...p, ...scene, ...guest, choices, solved, photographed, trust: this.trust(guest.id),
      invited: save.guests.includes(guest.id) };
  }

  private correct(p: Shot): number { return hashStr('life-choice-' + p.day + p.zone + p.scene) % 2; }

  visit(open: readonly GardenZoneId[]): Visit {
    const day = this.today(), save = this.save;
    const zones = GARDEN_ZONE_IDS.filter(z => open.includes(z));
    // 草莓花园为初始常开区。按已开放区域生成，晚些时候扩建也不会更换当天线索。
    if (!zones.length) zones.push('strawberry');
    const photo = save.photos.find(p => p.day === day);
    if (photo && zones.includes(photo.zone)) return this.describe(photo, true, true, save);
    let current = save.current;
    if (!current || current.day !== day || !zones.includes(current.zone)) {
      const random = seededRandom(hashStr('garden-life-' + day));
      const last = save.photos[0];
      const pending = zones.filter(z => this.trust(LIFE_GUESTS[z].id) < GUEST_TRUST);
      const pool = pending.length ? pending : zones;
      const zone = !current && !last && zones.includes('strawberry') ? 'strawberry'
        : last && pending.includes(last.zone) ? last.zone : pool[Math.floor(random() * pool.length)];
      const previous = save.photos.find(p => p.zone === zone)?.scene;
      const available = SCENES[zone].map((_, i) => i).filter(i => i !== previous);
      current = { day, zone, scene: available[Math.floor(random() * available.length)], solved: false };
      this.commit({ ...save, current });
    }
    return this.describe(current, current.solved, false, save);
  }

  answer(v: Visit, index: number): boolean {
    const save = this.save, p = save.current;
    if (!p || p.day !== this.today() || !same(p, v) || this.correct(p) !== index) return false;
    if (!p.solved) this.commit({ ...save, current: { ...p, solved: true } });
    return true;
  }

  photo(v: Visit): boolean {
    const save = this.save, p = save.current;
    if (!p?.solved || p.day !== this.today() || !same(p, v) || save.photos.some(photo => photo.day === p.day)) return false;
    this.commit(combine({ ...save, photos: [...save.photos, p] }));
    return true;
  }

  invite(id: DollId): boolean {
    const save = this.save;
    if (this.trust(id) < GUEST_TRUST || save.guests.includes(id)) return false;
    this.commit({ ...save, guests: [...save.guests, id] });
    return true;
  }
}
