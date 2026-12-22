import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudSave, mergeSaves, type SaveSnapshot } from '../assets/scripts/core/cloud-save.ts';
import { MemoryStorage } from '../assets/scripts/core/game-core.ts';
import { IslandPlay, PLAY_KEY, type Activity } from '../assets/scripts/core/island-play.ts';

const A = 'catch-1a:1', B = 'gift:3', C = 'old-slot-0-cat-1';
const activities: Activity[] = ['picnic', 'dessert', 'forest'];
const days = ['2026-12-21', '2026-12-22', '2026-12-23'];
function player() {
  const storage = new MemoryStorage();
  let index = 0;
  const play = new IslandPlay(storage, () => days[index]);
  const save = (modified: number): SaveSnapshot => ({ modified, values: { [PLAY_KEY]: storage.getItem(PLAY_KEY)! } });
  return { storage, play, day: (n: number) => { index = n; }, save };
}

test('甜品三层组合和六个宝物永久收藏，每项仅首次返回成功', () => {
  const { storage, play } = player();
  assert.deepEqual(play.recipes, []);
  assert.deepEqual(play.treasures, []);
  for (const k of ['tt_coins', 'tt_garden', 'tt_daily', 'tt_props2', 'tt_garden_life']) storage.setItem(k, '保留');
  assert.equal(storage.getItem(PLAY_KEY), null);
  for (let i = 26; i >= 0; i--) {
    assert.ok(play.bake(i));
    if (i < 6) assert.ok(play.find(i));
  }
  const raw = storage.getItem(PLAY_KEY);
  const reload = new IslandPlay(storage, () => days[2]);
  assert.deepEqual(reload.recipes, Array.from({ length: 27 }, (_, i) => i));
  assert.deepEqual(reload.treasures, [0, 1, 2, 3, 4, 5]);
  for (const n of [0, 1.2, 5, 6, -1, 26, 27, Infinity, NaN]) {
    assert.equal(reload.bake(n), false);
    assert.equal(reload.find(n), false);
  }
  assert.equal(raw, storage.getItem(PLAY_KEY));
  for (const k of ['tt_coins', 'tt_garden', 'tt_daily', 'tt_props2', 'tt_garden_life']) assert.equal(storage.getItem(k), '保留');
});

test('居民顺序可反转，活动每日一次，不因跨日、重复操作或改房号退回亲密度', () => {
  const { play, day, storage } = player();
  assert.deepEqual(play.pairs, []);
  assert.equal(play.bond(A, B), 0);
  for (let d = 0; d < 2; d++) {
    day(d);
    activities.forEach((kind, i) => {
      assert.equal(play.meet(A, B, kind), true);
      assert.equal(play.meet(B, A, kind), false);
      assert.equal(play.bond(B, A), d * 3 + i + 1);
    });
  }
  day(2);
  assert.equal(play.meet(B, A, 'forest'), false);
  assert.equal(play.bond(A, B), 6);
  assert.ok(play.meet(C, A, 'picnic'));
  assert.equal(play.bond(A, C), 1);
  assert.equal(play.bond(C, B), 0);
  assert.deepEqual(new IslandPlay(storage, () => days[2]).pairs, [{ a: A, b: C, points: 1 }, { a: A, b: B, points: 6 }]);
});

test('非法居民、日期、活动和异常存档不会增加进度', () => {
  const { play, storage, day } = player();
  for (const id of [A, '', ' ', '../abc', 'x'.repeat(65)]) {
    assert.equal(play.meet(A, id, 'picnic'), false);
    assert.equal(play.bond(A, id), 0);
  }
  assert.equal(play.meet(A, B, 'salad' as Activity), false);
  day(4);
  assert.equal(play.meet(A, B, 'forest'), false);
  assert.equal(storage.getItem(PLAY_KEY), null);
  for (const raw of ['null', '{"pairs":true}', '坏存档']) {
    storage.setItem(PLAY_KEY, raw);
    assert.deepEqual(play.pairs, []);
    assert.deepEqual(play.treasures, []);
    assert.deepEqual(play.recipes, []);
  }
  storage.setItem(PLAY_KEY, JSON.stringify({
    recipes: [-1, 0, 0, 2, 27, 1.2, '3'], treasures: [9, 1.2, null, '2', 0, 5, 5],
    pairs: [null, { a: A, b: B, points: 10 }, { a: A, b: B, events: ['2026-12-211', null, '2026-12-213', '2025-02-290'] },
      { a: B, b: A, events: ['2026-12-211'] }, { a: A, b: A, events: ['2026-12-211'] }],
  }));
  assert.deepEqual(play.recipes, [0, 2]);
  assert.deepEqual(play.treasures, [0, 5]);
  assert.deepEqual(play.pairs, [{ a: A, b: B, points: 1 }]);
});

test('云同步保留两端配方和宝物，各端同日活动去重，异日合并并保留 6 分上限', async () => {
  const a = player(), b = player();
  a.play.bake(12); b.play.bake(21); a.play.find(5); b.play.find(0);
  a.play.meet(A, B, 'forest'); b.play.meet(B, A, 'forest');
  a.play.meet(A, B, 'picnic'); b.play.meet(B, A, 'dessert');
  a.day(1); a.play.meet(A, B, 'dessert');
  b.play.meet(A, C, 'picnic');
  const merged = mergeSaves(a.save(1), b.save(2));
  assert.deepEqual(merged, mergeSaves(a.save(2), b.save(1)));
  assert.deepEqual(merged, mergeSaves(merged, a.save(1)));
  assert.deepEqual(merged.values, mergeSaves(merged, { modified: 3, values: {} }).values);
  a.storage.setItem(PLAY_KEY, merged.values[PLAY_KEY]!);
  assert.equal(a.play.bond(A, B), 4);
  assert.equal(a.play.bond(C, A), 1);
  assert.deepEqual(a.play.recipes, [12, 21]);
  assert.deepEqual(a.play.treasures, [0, 5]);
  b.day(2);
  for (const kind of activities) b.play.meet(A, B, kind);
  let remote = b.save(3);
  const cloud = new CloudSave(a.storage, {
    async read() { return { revision: 4, snapshot: remote }; },
    async write(_, snapshot) { remote = snapshot; return true; },
  }, () => true, () => {});
  await cloud.sync();
  cloud.dispose();
  assert.equal(a.play.bond(A, B), 6);
  assert.equal(a.storage.getItem(PLAY_KEY), remote.values[PLAY_KEY]);
});
