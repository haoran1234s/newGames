import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { ClawGame, GARDEN_ZONE_IDS, ITEMS, MemoryStorage, seededRandom, type DollId, type GardenZoneId } from '../assets/scripts/core/game-core.ts';
import { GardenLife, LIFE_KEY, mergeLifeSaves, type Visit } from '../assets/scripts/core/garden-life.ts';

// 视图层依赖 cc 与无扩展名导入，这里只补最小桩，供直接构造小岛日记。
const mockCocos = 'data:text/javascript,' + encodeURIComponent(`
  export class Color { static fromHEX() {} clone() { return this; } set() { return this; } }
  export class Vec3 { set() { return this; } }
`);
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cc') return { url: mockCocos, shortCircuit: true };
    if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return nextResolve(specifier + '.ts', context);
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    // 视图类使用构造参数属性，需要转换而非仅剥离类型。
    if (url.startsWith('file:') && url.includes('/assets/scripts/view/') && url.endsWith('.ts')) {
      const raw = readFileSync(new URL(url), 'utf8');
      return { format: 'module', source: stripTypeScriptTypes(raw, { mode: 'transform' }), shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const { IslandJournal } = await import('../assets/scripts/view/island-journal.ts').finally(() => hook.deregister());

const date = (i: number) => new Date(Date.UTC(2027, 0, i + 1)).toISOString().slice(0, 10);

/** 答对并拍照，返回当天访客。 */
function capture(life: GardenLife, open: readonly GardenZoneId[]): Visit {
  const v = life.visit(open);
  assert.ok(life.answer(v, 0) || life.answer(v, 1));
  assert.ok(life.photo(v));
  return v;
}

/** 构造只含小岛日记的测试场景，记录绘制出的文字。 */
function journalScreen(residents: Partial<Record<GardenZoneId, DollId[]>>, start = 0) {
  const storage = new MemoryStorage();
  const zones = Object.fromEntries(Object.entries(residents).map(([zone, ids]) => [zone, {
    open: true, floors: 2, residents: ids!.map((id, i) => ({ id, tier: 1, uid: zone + i })),
  }]));
  storage.setItem('tt_garden', JSON.stringify({ visited: true, zones }));
  let day = start;
  const game = new ClawGame({ storage, today: () => date(day), random: seededRandom(1) });
  game.goGarden();
  const labels: string[] = [];
  const noop = new Proxy({}, { get: () => () => {} });
  const ctx = new Proxy({ drawStaticGraphics: (_: string, draw?: () => void) => draw?.() },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
  const kit = new Proxy({ sfx: noop, label: (text: string) => labels.push(text) },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
  const journal = new IslandJournal(ctx as never, kit as never, game, storage, () => {});
  journal.open();
  const tap = (...keys: string[]) => {
    for (const key of keys) {
      const r = journal.controls[key];
      assert.ok(r, key);
      journal.touch(r.x + r.w / 2, r.y + r.h / 2);
    }
    labels.length = 0;
    journal.draw(0, false);
  };
  return { game, journal, labels, tap, storage, nextDay() { day++; journal.update(0); } };
}

test('神秘访客：五组新连载各三话，拍完上一话次日接着讲，漏一天也不换人', () => {
  const life = new GardenLife(new MemoryStorage(), () => date(d));
  let d = 0;
  const seen: string[] = [];
  for (; d < 30; d++) {
    const v = capture(life, GARDEN_ZONE_IDS);
    if (v.trust >= 2) life.invite(v.id);
    seen.push(v.zone + v.scene);
  }
  // 30 天内五位嘉宾的 6 个故事全部看完，没有重复。
  assert.equal(new Set(seen).size, 30);
  for (const zone of GARDEN_ZONE_IDS) {
    const at = seen.indexOf(zone + 3);
    assert.ok(at >= 0, zone);
    assert.deepEqual(seen.slice(at, at + 3), [zone + 3, zone + 4, zone + 5], zone + ' 连载三话连续');
  }

  // 只开草莓花园：6 天看完全部故事。拍完第一话后隔一天再来，仍接第二话。
  const solo = new GardenLife(new MemoryStorage(), () => date(d));
  const order: number[] = [];
  for (d = 0; order.length < 6; d++) {
    if (order.at(-1) === 3 && !order.includes(-1)) { order.push(-1); continue; }
    order.push(capture(solo, ['strawberry']).scene);
  }
  const story = order.filter(n => n >= 0);
  assert.deepEqual([...story].sort(), [0, 1, 2, 3, 4]);
  assert.deepEqual(order.slice(order.indexOf(3), order.indexOf(3) + 3), [3, -1, 4]);
});

test('每日心愿：只认当天指定活动和目标，完成一次即收好邮票，跨端合并保留', () => {
  let d = 0;
  const a = new MemoryStorage(), b = new MemoryStorage();
  const life = new GardenLife(a, () => date(d)), other = new GardenLife(b, () => date(d));
  const wish = life.wish;
  assert.equal(wish.done, false);
  const wrong = wish.activity === 'dessert' ? 'forest' : 'dessert';
  assert.equal(life.fulfill(wish.day, wrong, wish.target), false);
  assert.equal(life.fulfill(wish.day, wish.activity, (wish.target + 1) % 3), false);
  assert.equal(life.fulfill(date(1), wish.activity, wish.target), false, '不能提前完成明天的心愿');
  assert.equal(life.fulfill(wish.day, wish.activity, wish.target), true);
  assert.equal(life.fulfill(wish.day, wish.activity, wish.target), false, '同一天只发一张邮票');
  assert.ok(life.wish.done);
  d = 1;
  assert.equal(life.wish.done, false, '跨天换新心愿');
  assert.notEqual(life.wish.activity, wish.activity);
  const next = other.wish;
  assert.ok(other.fulfill(next.day, next.activity, next.target));
  const merged = new MemoryStorage();
  merged.setItem(LIFE_KEY, mergeLifeSaves(a.getItem(LIFE_KEY)!, b.getItem(LIFE_KEY)!));
  assert.deepEqual(new GardenLife(merged, () => date(1)).wishDays, [date(1), date(0)]);
});

test('一起试吃时更换伙伴，返回伙伴页显示实际试吃的搭档；未试吃换人也同步', () => {
  // 找一天心愿为甜品，顺带核对试吃能完成心愿。
  let start = 0;
  while (new GardenLife(new MemoryStorage(), () => date(start)).wish.activity !== 'dessert') start++;
  const { game, journal, labels, tap } = journalScreen({ strawberry: ['cat', 'bear', 'rabbit'] }, start);
  const [cat, bear, rabbit] = game.gardenResidents.map(r => r.key);
  tap('lifeFriends', 'friendDessert');
  const { target } = journal.state.wish;
  tap('dessertTop' + target, 'dessertGuest1', 'dessertResident2', 'dessertBake');
  assert.ok(journal.state.wish.done, '做出心愿配料的甜品即完成心愿');
  assert.ok(labels.some(s => s.startsWith('心愿达成')));
  tap('gardenBack');
  assert.equal(journal.state.page, 'friends');
  // 伙伴页两张名片应为猫猫与兔兔，而非进入前的猫猫与熊熊。
  assert.ok(labels.includes(ITEMS.rabbit.name + '  ·  换 ›'), labels.join('|'));
  assert.ok(!labels.includes(ITEMS.bear.name + '  ·  换 ›'));
  assert.equal(journal.play.bond(cat, rabbit), 1);
  assert.equal(journal.play.bond(cat, bear), 0);
  // 在伙伴页继续野餐，记在实际搭档上。
  tap('friendPicnic');
  assert.equal(journal.play.bond(cat, rabbit), 2);

  // 只换人不试吃，返回后也是新搭档。
  tap('friendDessert', 'dessertGuest0', 'dessertResident1', 'gardenBack');
  tap('friendPicnic');
  assert.equal(journal.play.bond(bear, rabbit), 1);
});

test('跨天后伙伴页不再显示“今天已野餐”，可再次野餐，今日活动标记同步清空', () => {
  const { game, journal, labels, tap, nextDay } = journalScreen({ strawberry: ['cat', 'bear'] });
  const [a, b] = game.gardenResidents.map(r => r.key);
  tap('lifeFriends', 'friendPicnic', 'friendPicnic');
  assert.ok(labels.includes('今天已经一起野餐，试试其他活动吧'));
  assert.equal(labels.filter(s => s === '今日已完成').length, 1);
  nextDay();
  tap();
  assert.equal(journal.state.page, 'friends');
  assert.ok(!labels.some(s => s.includes('今天已经一起野餐')), '跨天清掉旧回执');
  assert.equal(labels.filter(s => s === '今日已完成').length, 0);
  tap('friendPicnic');
  assert.equal(journal.play.bond(a, b), 2);
  assert.ok(labels.includes('一起分享野餐，伙伴好感 +1'));
});

test('跨天时寻宝中途的进度保留，已完成一轮才换新位置', () => {
  const { journal, tap, nextDay } = journalScreen({ strawberry: ['cat', 'bear'] });
  tap('lifeForest', 'forestHint');
  const forest = (journal as unknown as { forest: { step: number; locations: number[] } }).forest;
  const before = [...forest.locations];
  const spot = forest.locations.indexOf((forest as unknown as { route: number[] }).route[0]);
  tap('forestSpot' + spot);
  assert.equal(forest.step, 1);
  nextDay();
  assert.equal(forest.step, 1);
  assert.deepEqual(forest.locations, before);
});

test('公寓住满八位，迁出一楼第一位，其余七位床位不变，迁回补到空床', () => {
  const ids: DollId[] = ['cat', 'bear', 'rabbit', 'sheep', 'mushroom', 'octopus', 'cat', 'bear'];
  const { game, storage } = journalScreen({ apartment: ids, strawberry: [] });
  const beds = () => Object.fromEntries(game.gardenResidents.map(r => [r.key, r.zone + r.slot]));
  const before = beds();
  assert.equal(Object.keys(before).length, 8);
  assert.ok(game.gardenRelocate('apartment0', 'strawberry'));
  const after = beds();
  for (const key of Object.keys(before).filter(k => k !== 'apartment0')) assert.equal(after[key], before[key], key);
  assert.equal(after.apartment0, 'strawberry0');
  // 重启后床位一致，空床仍留在一楼第一位。
  const reload = new ClawGame({ storage, today: () => date(0) });
  assert.deepEqual(Object.fromEntries(reload.gardenResidents.map(r => [r.key, r.zone + r.slot])), after);
  assert.ok(game.gardenRelocate('apartment0', 'apartment'));
  assert.deepEqual(beds(), before);
});
