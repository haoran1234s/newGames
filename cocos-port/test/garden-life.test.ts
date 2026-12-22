import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClawGame, GARDEN_ZONE_IDS, MemoryStorage, type GardenZoneId } from '../assets/scripts/core/game-core.ts';
import { GardenLife, GUEST_TRUST, LIFE_KEY, LIFE_GUESTS, type GardenStyle, type Visit } from '../assets/scripts/core/garden-life.ts';
import { mergeSaves } from '../assets/scripts/core/cloud-save.ts';

const date = (i: number) => new Date(Date.UTC(2026, 11, i + 1)).toISOString().slice(0, 10);
function player() {
  const storage = new MemoryStorage();
  let d = 0;
  const life = new GardenLife(storage, () => date(d));
  return {
    life, storage, day(i: number) { d = i; },
    snapshot(modified: number) { return { modified, values: { [LIFE_KEY]: storage.getItem(LIFE_KEY)! } }; },
  };
}

function capture(life: GardenLife, visit: Visit) {
  assert.ok(life.answer(visit, 0) || life.answer(visit, 1));
  assert.ok(life.photo(visit));
}

test('查看访客提示不写档，首次在草莓花园，选错可重试，刷新、重启与当天扩建不改变线索', () => {
  const { life, storage } = player();
  for (const k of ['tt_garden', 'tt_daily', 'tt_coins', 'tt_props2']) storage.setItem(k, '原样');
  assert.ok(life.pending);
  assert.deepEqual(life.photos, []);
  assert.deepEqual(life.guests, []);
  assert.equal(storage.getItem(LIFE_KEY), null);
  const v = life.visit(GARDEN_ZONE_IDS);
  assert.equal(v.zone, 'strawberry');
  const reload = new GardenLife(storage, () => date(0));
  assert.deepEqual(reload.visit(['strawberry']), v);
  assert.equal(life.photo(v), false);
  assert.equal(life.answer(v, -1), false);
  assert.ok(v.clue && v.hint && v.story && v.choices[0] !== v.choices[1]);
  const zero = life.answer(v, 0);
  assert.equal(life.answer(v, 1), !zero);
  assert.ok(reload.visit(GARDEN_ZONE_IDS).solved);
  assert.ok(life.pending);
  assert.ok(life.photo(v));
  assert.equal(life.photo(v), false);
  assert.equal(reload.visit(GARDEN_ZONE_IDS).photographed, true);
  assert.equal(reload.pending, false);
  assert.equal(life.trust(v.id), 1);
  assert.equal(life.invite(v.id), false);
  for (const k of ['tt_garden', 'tt_daily', 'tt_coins', 'tt_props2']) assert.equal(storage.getItem(k), '原样');
});

test('跨天拒绝旧访客回答，下一次回访照顾上次的伙伴，只访问已开放的园区', () => {
  const { life, day } = player();
  const first = life.visit(['strawberry']);
  capture(life, first);
  day(4);
  assert.ok(life.pending);
  assert.equal(life.answer(first, 1), false);
  assert.equal(life.photo(first), false);
  const next = life.visit(GARDEN_ZONE_IDS);
  assert.equal(next.id, first.id);
  assert.notEqual(next.title, first.title);
  capture(life, next);
  assert.equal(life.trust(first.id), GUEST_TRUST);
  assert.ok(life.invite(first.id));
  assert.equal(life.invite(first.id), false);
  assert.equal(life.invite('cat'), false);
  assert.ok(life.photos[1].invited);
  day(5);
  assert.equal(life.visit(['strawberry', 'spring']).zone, 'spring');
  day(6);
  assert.equal(life.visit(['strawberry']).zone, 'strawberry');
});

test('每位来客保留最近六张，百日后嘉宾与信任均保留；异常存档不生成凭空的常住嘉宾', () => {
  const { life, day, storage } = player();
  for (let i = 0; i < 100; i++) {
    day(i);
    const v = life.visit(GARDEN_ZONE_IDS);
    capture(life, v);
    if (life.trust(v.id) === GUEST_TRUST && !v.invited) assert.ok(life.invite(v.id));
  }
  const reload = new GardenLife(storage, () => date(99));
  assert.equal(reload.guests.length, GARDEN_ZONE_IDS.length);
  assert.ok(reload.photos.length <= GARDEN_ZONE_IDS.length * 6);
  assert.equal(reload.photos[0].day, date(99));
  for (const { id } of Object.values(LIFE_GUESTS)) {
    assert.equal(reload.trust(id), GUEST_TRUST);
    assert.ok(reload.photos.filter(p => p.id === id).length <= 6);
  }
  for (const raw of ['坏档', 'null', '{"current":null,"photos":[null,{"zone":"spring","day":"2026-02-30","scene":0}],"guests":["octopus"]}']) {
    storage.setItem(LIFE_KEY, raw);
    assert.ok(life.pending);
    assert.deepEqual(life.photos, []);
    assert.deepEqual(life.guests, []);
  }
});

test('多设备同一天访客分歧按完成度合并且不重复记账，云同步后内存缓存同步失效', () => {
  const a = player(), b = player();
  for (const p of [a, b]) {
    capture(p.life, p.life.visit(GARDEN_ZONE_IDS));
    p.day(1);
    capture(p.life, p.life.visit(GARDEN_ZONE_IDS));
    p.day(2);
  }
  a.life.invite('rabbit');
  const aVisit = a.life.visit(['strawberry', 'mushroom']);
  const bVisit = b.life.visit(['strawberry', 'dessert']);
  assert.notEqual(aVisit.zone, bVisit.zone);
  capture(a.life, aVisit);
  const one = mergeSaves(a.snapshot(1), b.snapshot(2));
  const changed = new MemoryStorage();
  changed.setItem(LIFE_KEY, one.values[LIFE_KEY]!);
  assert.ok(new GardenLife(changed, () => date(2)).visit(GARDEN_ZONE_IDS).photographed);
  capture(b.life, bVisit);
  const merged = mergeSaves(b.snapshot(1), a.snapshot(2));
  assert.deepEqual(merged, mergeSaves(a.snapshot(1), b.snapshot(2)));
  assert.deepEqual(mergeSaves(merged, a.snapshot(1)), merged);
  b.storage.setItem(LIFE_KEY, merged.values[LIFE_KEY]!);
  assert.deepEqual(b.life.guests, ['rabbit']);
  assert.equal(b.life.photos.length, 3);
  assert.ok(b.life.visit(GARDEN_ZONE_IDS).photographed);
});

test('装修草稿和分享副本不泄露存档引用，新装修不会被较晚的访客进度覆盖', t => {
  const a = player(), b = player();
  let now = 10;
  t.mock.method(Date, 'now', () => now);
  const initial = a.life.style;
  assert.deepEqual(initial, { theme: 0, decor: [0, 0, 0] });
  initial.decor[0] = 4;
  assert.equal(a.life.style.decor[0], 0);
  assert.equal(a.storage.getItem(LIFE_KEY), null);
  const style: GardenStyle = { theme: 1, decor: [1, 2, 3] };
  a.life.saveStyle(style);
  const old = a.snapshot(1);
  style.theme = 0;
  style.decor[2] = 4;
  a.life.style.decor[2] = 0;
  assert.deepEqual(a.life.style, { theme: 1, decor: [1, 2, 3] });
  capture(b.life, b.life.visit(['strawberry']));
  const result = mergeSaves(old, b.snapshot(2));
  b.storage.setItem(LIFE_KEY, result.values[LIFE_KEY]!);
  assert.deepEqual(b.life.style, a.life.style);
  now = 20;
  a.life.saveStyle({ theme: 2, decor: [4, 0, 1] });
  b.day(1); capture(b.life, b.life.visit(['strawberry']));
  const combined = mergeSaves(a.snapshot(2), b.snapshot(3));
  assert.deepEqual(mergeSaves(b.snapshot(2), a.snapshot(3)), combined);
  b.storage.setItem(LIFE_KEY, combined.values[LIFE_KEY]!);
  assert.deepEqual(b.life.style, { theme: 2, decor: [4, 0, 1] });
  assert.equal(b.life.photos.length, 2);
  assert.equal(b.life.invite('rabbit'), true);
  assert.deepEqual(b.life.style, a.life.style);
});

test('装修拒绝非法主题和越界景位；破损设置不影响访客相册', () => {
  const { life, storage } = player();
  capture(life, life.visit(['strawberry']));
  const raw = storage.getItem(LIFE_KEY)!;
  for (const style of [{ theme: 3, decor: [1, 2, 3] }, { theme: 2, decor: [5, 0, 1] }, { theme: 0, decor: [1, 2] }]) {
    life.saveStyle(style as GardenStyle);
    assert.equal(storage.getItem(LIFE_KEY), raw);
    storage.setItem(LIFE_KEY, JSON.stringify({ ...JSON.parse(raw), style: { ...style, changedAt: 1 } }));
    assert.deepEqual(life.style, { theme: 0, decor: [0, 0, 0] });
    assert.equal(life.photos.length, 1);
    storage.setItem(LIFE_KEY, raw);
  }
});

test('搬家与满员交换按编号处理，公寓跨层换位后重进和跨端合档均保留派职及床位', () => {
  const storage = new MemoryStorage();
  const residents = (zone: string, n: number) => Array.from({ length: n }, (_, i) =>
    ({ id: 'cat', tier: 1, uid: zone + i }));
  storage.setItem('tt_garden', JSON.stringify({
    visited: true, landmarks: [2], staff: { 2: ['A0'] }, last: 900, pending: 41,
    zones: { strawberry: { residents: residents('S', 4) }, apartment: { open: true, floors: 2, residents: residents('A', 6) },
      dessert: { open: true, residents: residents('D', 2) } },
  }));
  const game = new ClawGame({ storage, now: () => 900 });
  const keys = (zone: GardenZoneId, g = game) => g.gardenZone(zone).residents.map(d => d.uid);
  assert.equal(game.gardenRelocate('A0', 'dessert'), false);
  game.goGarden();
  const saved = storage.getItem('tt_garden')!;
  assert.equal(game.gardenRelocate('S3', 'spring'), false);
  assert.equal(game.gardenRelocate('D0', 'strawberry'), false);
  assert.equal(game.gardenRelocate('S0', 'strawberry'), false);
  assert.equal(game.gardenRelocate('A0', 'apartment', 'A0'), false);
  assert.equal(game.gardenRelocate('S0', 'apartment', 'D1'), false);
  assert.equal(game.gardenRelocate('离岛', 'apartment'), false);
  assert.equal(storage.getItem('tt_garden'), saved);
  assert.ok(game.gardenRelocate('A0', 'apartment', 'A4'));
  assert.deepEqual(keys('apartment'), ['A4', 'A1', 'A2', 'A3', 'A0', 'A5']);
  assert.ok(game.gardenRelocate('D1', 'strawberry', 'S1'));
  assert.deepEqual(keys('strawberry'), ['S0', 'D1', 'S2', 'S3']);
  assert.ok(game.gardenRelocate('S0', 'dessert'));
  assert.deepEqual(keys('dessert'), ['D0', 'S1', 'S0']);
  assert.equal(game.gardenRate, 12);
  assert.equal(game.gardenCoins, 41);
  assert.deepEqual(game.landmarkStaff(2), ['A0']);
  const moved = storage.getItem('tt_garden')!;
  for (const t of [1, 3]) {
    const merged = mergeSaves({ modified: 2, values: { tt_garden: saved } }, { modified: t, values: { tt_garden: moved } });
    const other = new MemoryStorage();
    other.setItem('tt_garden', merged.values.tt_garden!);
    const fresh = new ClawGame({ storage: other, now: () => 900 });
    assert.deepEqual(fresh.landmarkStaff(2), ['A0']);
    assert.equal(fresh.gardenRate, 12);
    for (const id of GARDEN_ZONE_IDS) assert.deepEqual(keys(id, fresh), keys(id));
  }
});

test('迁居保留合成树和派职，不向篮子或工坊复制团子', () => {
  const storage = new MemoryStorage(), game = new ClawGame({ storage });
  game.goGarden();
  game.coins = 1000;
  assert.ok(game.gardenUnlockZone('apartment'));
  game.gardenMergeAll();
  assert.equal(game.gardenHouseDoll(0, 'strawberry'), 'strawberry');
  const uid = game.gardenResidents[0].key;
  const before = storage.getItem('tt_garden')!;
  assert.ok(game.gardenRelocate(uid, 'apartment'));
  const merged = mergeSaves({ modified: 2, values: { tt_garden: before } },
    { modified: 1, values: { tt_garden: storage.getItem('tt_garden')! } });
  storage.setItem('tt_garden', merged.values.tt_garden!);
  const resident = game.gardenResidents[0];
  assert.equal(resident.key, uid);
  assert.equal(resident.zone, 'apartment');
  assert.equal(resident.doll.inputs?.length, 3);
  assert.equal(game.gardenResidents.length, 1);
  assert.ok(game.gardenSlots.every(d => !d));
  assert.equal(game.gardenBasket.length, 0);
});
