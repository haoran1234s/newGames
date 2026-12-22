import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../assets/scripts/core/game-core.ts';
import { CloudSave, mergeSaves, type SaveSnapshot } from '../assets/scripts/core/cloud-save.ts';
import {
  GardenWheel, WHEEL_BOOK_KEY, isWheelDay, readWheelBook, recordWheel, type WheelDoll, type WheelWish,
} from '../assets/scripts/core/garden-wheel.ts';

const day = '2026-12-21';
const days = Array.from({ length: 20 }, (_, i) => '2026-12-' + String(i + 1).padStart(2, '0'));

function meets(seats: WheelDoll[], { a, b, opposite }: WheelWish) {
  const gap = (seats.indexOf(a) - seats.indexOf(b) + 6) % 6;
  return opposite ? gap === 3 : gap === 1 || gap === 5;
}

/** 穷举可达状态，独立核对最短路、是否多解，以及删去任一心愿是否会增加可行解。 */
function inspect(wheel: GardenWheel) {
  const queue = [{ seats: [...wheel.seats], moves: 0 }];
  const seen = new Set([wheel.seats.join()]);
  let distance = Infinity, solutions = 0;
  const essential = new Set<number>();
  for (const { seats, moves } of queue) {
    const failures = wheel.wishes.map((w, i) => meets(seats, w) ? -1 : i).filter(i => i >= 0);
    if (!failures.length) {
      solutions++;
      distance = Math.min(distance, moves);
    } else if (failures.length === 1) essential.add(failures[0]);
    for (let i = 0; i < seats.length; i++) {
      for (let j = 0; j < i; j++) {
        const next = [...seats];
        [next[i], next[j]] = [next[j], next[i]];
        const key = next.join();
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ seats: next, moves: moves + 1 });
      }
    }
  }
  return { distance, solutions, essential: essential.size };
}

test('同一天同座次同心愿，六位居民唯一，含邻座与对座且没有冗余条件', () => {
  const layouts = new Set<string>();
  for (const date of days) {
    const a = new GardenWheel(date), b = new GardenWheel(date);
    assert.equal(a.day, date);
    assert.deepEqual(a.seats, b.seats);
    assert.deepEqual(a.wishes, b.wishes);
    assert.deepEqual([...a.seats].sort(), ['bear', 'cat', 'pig', 'rabbit', 'sheep', 'strawberry']);
    assert.equal(a.wishes.length, 3);
    assert.equal(a.wishes.filter(w => w.opposite).length, 1);
    assert.ok(new Set(a.wishes.flatMap(w => [w.a, w.b])).size >= 4);
    assert.ok(a.wishes.every((_, i) => !a.satisfied(i)));
    const { solutions, essential, distance } = inspect(a);
    assert.equal(essential, 3);
    assert.ok(solutions > 12, '除旋转和镜像外还存在不同解');
    assert.ok(distance >= 2 && distance <= 3);
    layouts.add(a.seats.join());
  }
  assert.ok(layouts.size > 1);
});

test('逐步提示始终走向最近的解，完成后无法继续交换或撤销', () => {
  for (const date of days) {
    const wheel = new GardenWheel(date);
    const { distance } = inspect(wheel);
    const before = [...wheel.seats];
    const first = wheel.hint();
    assert.deepEqual(wheel.seats, before);
    assert.deepEqual(wheel.hint(), first);
    for (let i = 0; i < distance; i++) {
      assert.ok(!wheel.done);
      assert.ok(wheel.swap(...wheel.hint()));
      assert.equal(wheel.moves, i + 1);
      wheel.wishes.forEach((w, k) => assert.equal(wheel.satisfied(k), meets([...wheel.seats], w)));
    }
    assert.ok(wheel.done);
    assert.equal(wheel.swap(0, 2), false);
    assert.equal(wheel.undo(), false);
    assert.equal(wheel.canUndo, false);
    assert.deepEqual(wheel.hint(), [-1, -1]);
    assert.equal(wheel.moves, distance);
  }
});

test('选择同一座、非法座号及空撤销不计步；交换可撤回，撤销后仍可重选', () => {
  const wheel = new GardenWheel(day);
  const start = [...wheel.seats];
  assert.equal(wheel.swap(1, 1), false);
  assert.equal(wheel.undo(), false);
  for (const i of [-1, 6, NaN, 1.5]) {
    assert.equal(wheel.swap(i, 2), false);
    assert.equal(wheel.swap(3, i), false);
    assert.equal(wheel.satisfied(i), false);
  }
  assert.equal(wheel.moves, 0);
  assert.ok(wheel.swap(0, 5));
  assert.equal(wheel.seats[5], start[0]);
  assert.equal(wheel.seats[0], start[5]);
  assert.ok(wheel.undo());
  assert.deepEqual(wheel.seats, start);
  assert.equal(wheel.moves, 0);
  assert.ok(wheel.swap(1, 3));
  assert.equal(wheel.moves, 1);
  assert.ok(wheel.canUndo);
});

test('不限步数，保留最近 32 步撤销，撤销栈不决定总步数', () => {
  const wheel = new GardenWheel(day);
  for (let i = 0; i < 80; i++) assert.ok(wheel.swap(0, 5));
  assert.equal(wheel.moves, 80);
  for (let i = 0; i < 32; i++) assert.ok(wheel.undo());
  assert.equal(wheel.undo(), false);
  assert.equal(wheel.moves, 48);
  const { distance } = inspect(wheel);
  for (let i = 0; i < distance; i++) assert.ok(wheel.swap(...wheel.hint()));
  assert.ok(wheel.done);
  assert.equal(wheel.moves, 48 + distance);
});

test('每日通关只盖一枚章，重复挑战留最少步，满 7 枚后仍标记今天', () => {
  let book = readWheelBook(null);
  const next = recordWheel(book, day, 43);
  assert.deepEqual(book, { best: {}, stamps: [] });
  assert.deepEqual(next, { best: { [day]: 43 }, stamps: [day] });
  assert.deepEqual(recordWheel(next, day, 99), next);
  assert.deepEqual(recordWheel(next, day, 0), next);
  assert.deepEqual(recordWheel(next, day, 2), { best: { [day]: 2 }, stamps: [day] });
  for (const date of days) book = recordWheel(book, date, 6);
  assert.deepEqual(Object.keys(book.best), days.slice(-8));
  assert.deepEqual(book.stamps, days.slice(-7));
  assert.deepEqual(readWheelBook(JSON.stringify(book)), book);
  const today = recordWheel(book, day, 3);
  assert.equal(today.stamps.length, 7);
  assert.ok(today.stamps.includes(day));
  assert.equal(today.best[day], 3);
});

test('读取手账过滤非法日期和步数，遇到损坏数据安全降级', () => {
  assert.ok(isWheelDay('2024-02-29'));
  for (const invalid of [null, 20261221, '2026-02-29', '2026-12-00', '2026-1-1', '2026-01-01#']) {
    assert.equal(isWheelDay(invalid), false);
  }
  const empty = { best: {}, stamps: [] };
  for (const raw of [null, '{}', 'null', 'not-json', '[1]', '{"best":null,"stamps":42}']) {
    assert.deepEqual(readWheelBook(raw), empty);
  }
  const raw = JSON.stringify({
    best: { ['2026-02-29']: 8, [days[0]]: -1, [days[1]]: 0, [days[2]]: '8', [days[3]]: 4.5, [day]: 4 },
    stamps: [null, '2026-11-31', day, day],
  });
  assert.deepEqual(readWheelBook(raw), { best: { [day]: 4 }, stamps: [day] });
});

test('两端同日取较少步数，盖章按天合并，旧设备没有该键也不丢进度', async () => {
  const make = (modified: number, best: Record<string, number>): SaveSnapshot =>
    ({ modified, values: { [WHEEL_BOOK_KEY]: JSON.stringify({ best, stamps: [] }) } });
  const a = make(10, { [day]: 3, [days[0]]: 5 });
  const b = make(20, { [day]: 4, [days[1]]: 2 });
  const merged = mergeSaves(a, b);
  assert.deepEqual(mergeSaves(b, a), merged);
  assert.deepEqual(mergeSaves(merged, a), merged);
  assert.deepEqual(mergeSaves(merged, { modified: 30, values: {} }).values, merged.values);
  assert.deepEqual(JSON.parse(merged.values[WHEEL_BOOK_KEY]!), {
    best: { [days[0]]: 5, [days[1]]: 2, [day]: 3 }, stamps: [days[0], days[1], day],
  });
  const storage = new MemoryStorage();
  storage.setItem(WHEEL_BOOK_KEY, a.values[WHEEL_BOOK_KEY]!);
  let remote = b;
  const cloud = new CloudSave(storage, {
    async read() { return { revision: 1, snapshot: remote }; },
    async write(_, snapshot) { remote = snapshot; return true; },
  }, () => true, () => {});
  await cloud.sync();
  cloud.dispose();
  assert.equal(storage.getItem(WHEEL_BOOK_KEY), merged.values[WHEEL_BOOK_KEY]);
  assert.equal(remote.values[WHEEL_BOOK_KEY], merged.values[WHEEL_BOOK_KEY]);
});
