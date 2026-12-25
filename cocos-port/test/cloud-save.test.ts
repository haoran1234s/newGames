import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CachedKVStorage, CloudSave, mergeSaves, type RemoteSave, type SaveSnapshot } from '../assets/scripts/core/cloud-save.ts';
import { ClawGame, MemoryStorage } from '../assets/scripts/core/game-core.ts';

function gardenSave(modified: number, garden: object): SaveSnapshot {
  return { modified, values: { tt_garden: JSON.stringify(garden) } };
}

function loadGarden(snapshot: SaveSnapshot) {
  const storage = new MemoryStorage();
  storage.setItem('tt_garden', snapshot.values.tt_garden!);
  const game = new ClawGame({ storage });
  return { game, save: (modified: number) => ({ modified, values: { tt_garden: storage.getItem('tt_garden')! } }) };
}

test('旧房号在各自的设备上迁移，合档换房后保留两台设备的派职和同款团子', () => {
  const a = gardenSave(1, {
    visited: true, landmarks: [2], staff: { 2: ['strawberry/1/cat'] },
    zones: { strawberry: { residents: [{ id: 'cat', tier: 1 }, { id: 'cat', tier: 1 }] } },
  });
  const b = gardenSave(2, {
    visited: true, landmarks: [9], staff: { 9: ['strawberry/0/rabbit', 'missing'] },
    zones: { strawberry: { residents: [{ id: 'rabbit', tier: 1 }] } },
  });
  const cats = loadGarden(a).game.gardenResidents.map(r => r.key);
  assert.equal(new Set(cats).size, 2);
  const merged = mergeSaves(a, b);
  const { game, save } = loadGarden(merged);
  game.goGarden();
  assert.deepEqual(game.gardenResidents.map(r => r.doll.id), ['rabbit', 'cat', 'cat']);
  assert.deepEqual(game.landmarkStaff(2), [cats[1]]);
  assert.deepEqual(game.landmarkStaff(9), [game.gardenResidents[0].key]);
  assert.equal(game.gardenRate, 3);
  assert.ok(game.assignResident(2, cats[1]));
  assert.deepEqual(game.landmarkStaff(2), []);
  const reloaded = loadGarden(mergeSaves(save(3), a)).game;
  assert.deepEqual(reloaded.landmarkStaff(2), []);
  assert.deepEqual(reloaded.gardenResidents.map(r => r.key), game.gardenResidents.map(r => r.key));
});

test('无编号旧档跨篮子、工坊和园区移动，按同款同级逐只匹配并迁移派职', () => {
  const cat = { id: 'cat', tier: 1 };
  const basket = gardenSave(1, { visited: true, basket: [cat, cat, { ...cat, tier: 2 }] });
  const board = gardenSave(2, { visited: true, slots: [cat], basket: [cat] });
  const merged = mergeSaves(board, basket);
  const first = loadGarden(merged).game;
  assert.equal(first.gardenSlots.filter(Boolean).length, 1);
  assert.deepEqual(first.gardenBasket.map(d => d.tier), [1, 2]);
  const home = gardenSave(3, {
    visited: true, landmarks: [2], staff: { 2: ['strawberry/0/cat'] },
    zones: { strawberry: { residents: [cat] } }, basket: [cat],
  });
  for (const modified of [1, 4]) {
    const result = mergeSaves({ ...merged, modified }, home);
    const { game } = loadGarden(mergeSaves(result, basket));
    assert.equal(game.gardenResidents.length, 1);
    assert.equal(game.gardenSlots.filter(Boolean).length, 0);
    assert.deepEqual(game.landmarkStaff(2), [game.gardenResidents[0].key]);
    assert.deepEqual(game.gardenBasket.map(d => d.tier), [1, 2]);
    assert.equal(game.gardenRate, 1);
  }
});

test('从同一工坊分开入住同款团子，旧位置和重复同步均不增加金币产量', () => {
  const base = gardenSave(1, {
    visited: true, landmarks: [2, 9], basket: [{ id: 'cat', tier: 1 }, { id: 'cat', tier: 1 }],
  });
  const a = loadGarden(base), b = loadGarden(base);
  a.game.goGarden();
  b.game.goGarden();
  const [first, second] = a.game.gardenBasket.map(d => d.uid);
  assert.notEqual(first, second);
  assert.equal(a.game.gardenPlace(), 0);
  assert.ok(a.game.gardenMove(0, 1));
  assert.equal(a.game.gardenHouseDoll(1), 'strawberry');
  assert.ok(a.game.assignResident(2, first));
  b.game.gardenPlace();
  b.game.gardenPlace();
  assert.equal(b.game.gardenHouseDoll(1), 'strawberry');
  assert.ok(b.game.assignResident(9, second));
  const merged = mergeSaves(a.save(2), b.save(3));
  const { game } = loadGarden(mergeSaves(merged, a.save(2)));
  assert.deepEqual(game.gardenResidents.map(r => r.key), [second, first]);
  assert.deepEqual(game.landmarkStaff(2), [first]);
  assert.deepEqual(game.landmarkStaff(9), [second]);
  assert.equal(game.gardenSlots.filter(Boolean).length, 0);
  assert.equal(game.gardenBasket.length, 0);
  assert.equal(game.gardenRate, 2);
});

test('两台设备从同一存档带回同款同级团子，工坊位置冲突也保留独立编号', () => {
  const base = gardenSave(1, { visited: true });
  const a = loadGarden(base), b = loadGarden(base);
  for (const { game } of [a, b]) {
    game.goGarden();
    game['addToGarden']([{ id: 'cat', tier: 1 }]);
    assert.equal(game.gardenPlace(), 0);
  }
  const left = a.game.gardenSlots[0]!.uid;
  const right = b.game.gardenSlots[0]!.uid;
  assert.notEqual(left, right);
  const merged = mergeSaves(a.save(2), b.save(3));
  const { game } = loadGarden(mergeSaves(merged, a.save(2)));
  assert.deepEqual(game.gardenSlots.slice(0, 2).map(d => d?.uid), [right, left]);
  assert.equal(game.gardenRate, 2);
});

test('合档先合并设施、公寓楼层和工坊解锁格，再按新容量安排住户', () => {
  const save = (device: number) => {
    const four = (zone: string) => Array.from({ length: 4 }, (_, i) => ({ id: 'cat', tier: 1, uid: zone + device + i }));
    return gardenSave(device, {
      open: Array.from({ length: 28 }, (_, i) => i === device + 3),
      zones: {
        strawberry: { facilities: device === 1 ? [0] : [], residents: four('garden') },
        apartment: { open: true, floors: 3 - device, residents: four('apartment') },
      },
    });
  };
  const { game } = loadGarden(mergeSaves(save(1), save(2)));
  assert.equal(game.gardenZone('strawberry').residents.length, 8);
  assert.equal(game.gardenZone('apartment').residents.length, 8);
  assert.equal(game.gardenSlots.filter(Boolean).length, 0);
  assert.deepEqual(game.gardenBoard.open.slice(4, 7), [true, true, false]);
});

test('工坊反复换位不会覆盖另一端的入住和派职', () => {
  const base = gardenSave(1, { visited: true, landmarks: [2], slots: [{ id: 'cat', tier: 1 }] });
  const a = loadGarden(base), b = loadGarden(base);
  a.game.goGarden();
  b.game.goGarden();
  const uid = a.game.gardenSlots[0]!.uid;
  assert.equal(a.game.gardenHouseDoll(0), 'strawberry');
  assert.ok(a.game.assignResident(2, uid));
  assert.ok(b.game.gardenMove(0, 1));
  assert.ok(b.game.gardenMove(1, 2));
  for (const time of [1, 3]) {
    const { game } = loadGarden(mergeSaves(a.save(time), b.save(2)));
    assert.deepEqual(game.gardenResidents.map(r => r.key), [uid]);
    assert.deepEqual(game.landmarkStaff(2), [uid]);
    assert.equal(game.gardenSlots.filter(Boolean).length, 0);
    assert.equal(game.gardenRate, 1);
  }
});

test('同一编号跨区冲突只保留最新入住，工坊重复记录和错误记录不产金', () => {
  const cat = { uid: 'cat-a', id: 'cat', tier: 1 };
  const a = gardenSave(1, { zones: { strawberry: { residents: [cat] } }, staff: { 2: [cat.uid] }, landmarks: [2] });
  const b = gardenSave(2, {
    zones: { dessert: { open: true, residents: [cat, { id: 'cat', tier: 5 }] } },
    slots: [cat], basket: [cat, null, { id: 'unknown', tier: 1 }],
  });
  const { game } = loadGarden(mergeSaves(b, a));
  assert.deepEqual(game.gardenResidents.map(r => r.zone), ['dessert']);
  assert.deepEqual(game.landmarkStaff(2), [cat.uid]);
  assert.equal(game.gardenBasket.length, 0);
  assert.equal(game.gardenRate, 1);
});

test('两端分别合成并入住最后一张床，保留较新一端的居民和派职', () => {
  const residents = [0, 1, 2].map(i => ({ uid: 'bear' + i, id: 'bear', tier: 1 }));
  const slots = ['cat', 'cat', 'cat', 'rabbit', 'rabbit', 'rabbit'].map((id, i) => ({ uid: id + i, id, tier: 1 }));
  const base = gardenSave(1, { visited: true, landmarks: [2], zones: { strawberry: { residents } },
    slots, open: Array(28).fill(true) });
  const devices = [0, 3].map(i => {
    const device = loadGarden(base);
    const { game } = device;
    game.goGarden();
    assert.ok(game.gardenMerge(i, i + 1));
    assert.equal(game.gardenHouseDoll(i + 1, 'strawberry'), 'strawberry');
    assert.ok(game.assignResident(2, slots[i].uid));
    return { ...device, uid: slots[i].uid };
  });
  for (const [a, b] of [devices, [...devices].reverse()]) {
    const merged = mergeSaves(a.save(2), b.save(3));
    for (const snapshot of [merged, mergeSaves(merged, a.save(2))]) {
      const { game } = loadGarden(snapshot);
      assert.deepEqual(game.gardenResidents.map(r => r.key), [...residents.map(d => d.uid), b.uid]);
      assert.deepEqual(game.landmarkStaff(2), [b.uid]);
      assert.deepEqual(game.gardenSlots.filter(Boolean).map(d => [d!.uid, d!.tier]), [[a.uid, 2]]);
    }
  }
});

test('同区超员回工坊，工坊和篮子全满也保留团子，离岗保留合影', () => {
  const cat = (uid: string) => ({ uid, id: 'cat', tier: 1 });
  const a = gardenSave(1, {
    visited: true, landmarks: [2], staff: { 2: ['post'] }, photos: { 2: ['cat'] },
    zones: { strawberry: { residents: [cat('post')] } },
  });
  const residents = Array.from({ length: 4 }, (_, i) => cat('new' + i));
  for (const full of [false, true]) {
    const b = gardenSave(2, {
      slots: Array.from({ length: full ? 16 : 1 }, (_, i) => cat('slot' + i)),
      basket: Array.from({ length: 40 }, (_, i) => cat('basket' + i)),
      zones: { strawberry: { residents } },
    });
    const merged = mergeSaves(a, b);
    const { game, save } = loadGarden(merged);
    game.goGarden();
    const restored = loadGarden(mergeSaves(save(3), a)).game;
    assert.deepEqual(restored.gardenResidents.map(r => r.key), residents.map(d => d.uid));
    assert.deepEqual(restored.landmarkStaff(2), []);
    assert.deepEqual(restored.landmarkPhoto(2), ['cat']);
    assert.equal(restored.gardenBasket.length, full ? 41 : 40);
    assert.equal(full ? restored.gardenBasket[40].uid : restored.gardenSlots[1]?.uid, 'post');
    assert.equal(restored.gardenRate, full ? 20 : 6);
  }
});

test('两端合成同一组只升星一次，交付后旧快照不会复活材料或成品', () => {
  const a = loadGarden(gardenSave(1, {}));
  a.game.goGarden();
  const before = a.save(1);
  const b = loadGarden(before);
  b.game.goGarden();
  for (const device of [a, b]) assert.equal(device.game.gardenMergeAll().length, 1);
  const result = loadGarden(mergeSaves(a.save(2), b.save(3)));
  result.game.goGarden();
  assert.equal(result.game.gardenRate, 4);
  assert.equal(result.game.gardenSlots.filter(Boolean).length, 1);
  assert.ok(result.game.gardenDeliverOrder(0));
  const after = mergeSaves(result.save(4), before);
  const { game } = loadGarden(mergeSaves(after, b.save(5)));
  assert.equal(game.gardenRate, 0);
  assert.equal(game.gardenBasket.length, 0);
});

test('旧客户端保存的二级团子缺少材料记录，合档保留新客户端的三级连锁合成', () => {
  const slots = [1, 1, 1, 2, 2].map((tier, i) => ({ id: 'cat', uid: 'cat' + i, tier }));
  const device = loadGarden(gardenSave(1, { visited: true, slots, open: Array(28).fill(true) }));
  device.game.goGarden();
  assert.ok(device.game.gardenMerge(0, 1));
  const legacy = JSON.parse(device.save(2).values.tt_garden!);
  delete legacy.slots[1].inputs;
  assert.ok(device.game.gardenMerge(1, 3));
  const latest = device.save(3);
  const expected = loadGarden(latest).game.gardenSlots.filter(Boolean);
  for (const time of [2, 4]) {
    const old = gardenSave(time, legacy);
    const merged = mergeSaves(old, latest);
    for (const snapshot of [merged, mergeSaves(merged, old), mergeSaves(merged, latest)]) {
      const { game } = loadGarden(snapshot);
      assert.deepEqual(game.gardenSlots.filter(Boolean), expected);
      assert.equal(game.gardenBasket.length, 0);
    }
  }
});

test('补旧档合成记录时，不能借用另一只团子材料链里的编号', () => {
  const slots = ['a', 'b', 'c', 'd', 'e', 'f'].map(uid => ({ id: 'cat', uid, tier: 1 }));
  const base = gardenSave(1, { visited: true, slots, open: Array(28).fill(true) });
  const regular = loadGarden(base);
  regular.game.goGarden();
  assert.ok(regular.game.gardenMerge(2, 3)); // a+c+d
  const other = loadGarden(base);
  other.game.goGarden();
  assert.ok(other.game.gardenMerge(4, 5)); // a+e+f，由旧客户端保存
  const legacy = JSON.parse(other.save(2).values.tt_garden!);
  delete legacy.slots[5].inputs;
  const mixed = loadGarden(gardenSave(2, legacy));
  mixed.game.goGarden();
  assert.ok(mixed.game.gardenMerge(2, 3)); // b+c+d，c 和 d 已有明确归属
  for (const time of [2, 4]) {
    const first = regular.save(time), second = mixed.save(3);
    const merged = mergeSaves(first, second);
    for (const snapshot of [merged, mergeSaves(merged, first), mergeSaves(merged, second)]) {
      const { game } = loadGarden(snapshot);
      const cats = game.gardenSlots.filter(d => d !== null);
      assert.deepEqual(cats.map(d => [d.uid, d.tier]).sort(), [['a', 2], ['b', 2]]);
      assert.equal(cats.find(d => d.uid === 'a')?.inputs, undefined);
      assert.deepEqual(cats.find(d => d.uid === 'b')?.inputs?.map(d => d.uid), ['b', 'c', 'd']);
      assert.equal(game.gardenBasket.length, 0);
    }
  }
});

test('两端用四只同款合成不同三只，保留一次升星和一只余料', () => {
  const slots = Array.from({ length: 4 }, (_, i) => ({ id: 'cat', tier: 1, uid: 'c' + i }));
  const devices = slots.map((_, spare) => {
    const device = loadGarden(gardenSave(1, { visited: true, slots }));
    device.game.goGarden();
    if (spare !== 3) assert.ok(device.game.gardenMove(spare, 3));
    assert.ok(device.game.gardenMerge(0, 1));
    return device;
  });
  for (const a of devices) for (const b of devices) {
    const merged = mergeSaves(a.save(2), b.save(3));
    const { game } = loadGarden(mergeSaves(merged, a.save(2)));
    const expected = b.game.gardenSlots.filter(Boolean).map(d => [d!.uid, d!.tier]).sort();
    assert.deepEqual(game.gardenSlots.filter(Boolean).map(d => [d!.uid, d!.tier]).sort(), expected);
    assert.equal(game.gardenRate, 5);
    assert.equal(game.gardenBasket.length, 0);
  }
});

test('两端共用两只材料，只保留新档升星，另一端的新团子原级回到工坊', () => {
  for (const shared of [['s1', 's2'], ['a1', 'a2']]) {
    const slots = shared.map(uid => ({ id: 'cat', tier: 1, uid }));
    const base = gardenSave(1, { visited: true, slots });
    const branches = [loadGarden(base), loadGarden(base)].map(device => {
      device.game.goGarden();
      device.game['addToGarden']([{ id: 'cat', tier: 1 }, { id: 'cat', tier: 2 }]);
      const [material, shiny] = device.game.gardenBasket;
      assert.ok(device.game.gardenMerge(0, 1));
      return { ...device, material, shiny };
    });
    for (const [a, b] of [branches, [...branches].reverse()]) {
      const older = a.save(2), newer = b.save(3);
      const merged = mergeSaves(older, newer);
      const restored = loadGarden(merged);
      restored.game.goGarden();
      const again = mergeSaves(restored.save(4), older);
      for (const snapshot of [merged, again, mergeSaves(again, newer)]) {
        const { game } = loadGarden(snapshot);
        assert.deepEqual(game.gardenSlots.filter(Boolean).map(d => [d!.uid, d!.tier]).sort(),
          [[a.material.uid, 1], [b.game.gardenSlots[1]!.uid, 2]].sort());
        assert.deepEqual(game.gardenBasket.map(d => d.uid).sort(), [a.shiny.uid, b.shiny.uid].sort());
      }
    }
  }
});

test('撤销依赖冲突材料的连锁升星，独立合成的两只二级团子原级退回', () => {
  const slots = ['shared1', 'shared2'].map(uid => ({ id: 'cat', tier: 1, uid }));
  const base = gardenSave(1, { visited: true, slots, order: { id: 'cat', tier: 2 } });
  const a = loadGarden(base), b = loadGarden(base);
  a.game.goGarden();
  b.game.goGarden();
  a.game['addToGarden'](Array.from({ length: 7 }, () => ({ id: 'cat', tier: 1 })));
  const [refund] = a.game.gardenBasket;
  b.game['addToGarden']([{ id: 'cat', tier: 1 }]);
  assert.equal(a.game.gardenMergeAll().length, 4);
  assert.ok(b.game.gardenMerge(0, 1));
  const merged = mergeSaves(a.save(2), b.save(3));
  const c = loadGarden(mergeSaves(merged, a.save(2)));
  c.game.goGarden();
  assert.deepEqual(c.game.gardenSlots.filter(Boolean).map(d => d!.tier).sort(), [1, 2, 2, 2]);
  assert.equal(c.game.gardenSlots.find(d => d?.tier === 1)?.uid, refund.uid);
  assert.ok(c.game.gardenDeliverOrder(c.game.gardenSlots.findIndex(d => d?.uid === b.game.gardenSlots[1]!.uid)));
  const replay = loadGarden(mergeSaves(c.save(4), a.save(2))).game;
  assert.deepEqual(replay.gardenSlots.filter(Boolean).map(d => d!.tier).sort(), [1, 2, 2]);
  assert.equal(replay.gardenBasket.length, 0);
});

test('两端分别用不同三只同款合成，两次升星都保留', () => {
  const slots = Array.from({ length: 6 }, (_, i) => ({ id: 'cat', tier: 1, uid: 'cat' + i }));
  const base = gardenSave(1, { visited: true, slots, open: Array(28).fill(true) });
  const a = loadGarden(base), b = loadGarden(base);
  a.game.goGarden();
  b.game.goGarden();
  assert.ok(a.game.gardenMerge(0, 1));
  for (let i = 0; i < 3; i++) assert.ok(b.game.gardenMove(i, 3 + i));
  assert.ok(b.game.gardenMerge(0, 1));
  const merged = mergeSaves(a.save(1), b.save(2));
  const { game } = loadGarden(mergeSaves(merged, a.save(1)));
  assert.deepEqual(game.gardenSlots.filter(Boolean).map(d => [d!.uid, d!.tier]).sort(), [['cat0', 2], ['cat3', 2]]);
  assert.equal(game.gardenBasket.length, 0);
});

test('同款的独立合成和交单都保留，不受设备时间和旧快照重放影响', () => {
  for (const tier of [1, 2]) {
    const slots = [tier, tier, tier, 2].map((level, i) => ({ id: 'cat', tier: level, uid: 'cat' + i }));
    const base = gardenSave(1, { visited: true, slots, order: { id: 'cat', tier: 2 } });
    const a = loadGarden(base), b = loadGarden(base);
    a.game.goGarden();
    b.game.goGarden();
    assert.ok(a.game.gardenMerge(0, 1));
    assert.ok(b.game.gardenDeliverOrder(3));
    for (const timestamp of [1, 3]) {
      const fusion = a.save(timestamp), delivery = b.save(2);
      const merged = mergeSaves(fusion, delivery);
      for (const snapshot of [merged, mergeSaves(merged, fusion), mergeSaves(merged, delivery)]) {
        const { game } = loadGarden(snapshot);
        assert.equal(JSON.parse(snapshot.values.tt_garden!).ordersDone, 1);
        assert.deepEqual(game.gardenSlots.filter(Boolean).map(d => [d!.uid, d!.tier]), [['cat0', tier + 1]]);
        assert.equal(game.gardenBasket.length, 0);
      }
    }
  }
});

test('旧设备已交单，新设备稍后保存旧订单，合档跟随更高的订单进度', () => {
  const delivered = gardenSave(1, { ordersDone: 1, order: { id: 'rabbit', tier: 2 } });
  const stale = gardenSave(2, { ordersDone: 0, order: { id: 'cat', tier: 2 } });
  const merged = mergeSaves(delivered, stale);
  for (const snapshot of [merged, mergeSaves(merged, stale)]) {
    const garden = JSON.parse(snapshot.values.tt_garden!);
    assert.equal(garden.ordersDone, 1);
    assert.deepEqual(garden.order, { id: 'rabbit', tier: 2 });
  }
});

test('同一笔订单两端各交不同团子，合档只扣一只，保留另一只和各端新带回的团子', () => {
  const slots = ['first', 'second'].map(uid => ({ id: 'cat', tier: 2, uid }));
  const base = gardenSave(1, { visited: true, slots, order: { id: 'cat', tier: 2 } });
  const a = loadGarden(base), b = loadGarden(base);
  for (const [i, device] of [a, b].entries()) {
    device.game.goGarden();
    assert.ok(device.game.gardenDeliverOrder(i));
    device.game['addToGarden']([{ id: 'cat', tier: 2 }]);
  }
  const merged = mergeSaves(a.save(2), b.save(3));
  const repeated = mergeSaves(merged, a.save(2));
  const { game } = loadGarden(repeated);
  assert.equal(JSON.parse(repeated.values.tt_garden!).ordersDone, 1);
  assert.deepEqual(game.gardenSlots.filter(Boolean).map(d => d!.uid), ['first']);
  assert.equal(game.gardenBasket.length, 2);
  assert.equal(game.gardenRate, 4);
  assert.deepEqual(game.gardenZone('strawberry').facilities, [0]);
});

function server(initial: SaveSnapshot | null = null) {
  let remote: RemoteSave = { snapshot: initial, revision: initial ? 1 : 0 };
  let reads = 0;
  let writes = 0;
  return {
    get remote() { return remote; },
    set remote(value) { remote = value; },
    get reads() { return reads; },
    get writes() { return writes; },
    async read() { reads++; return remote; },
    async write(revision: number, snapshot: SaveSnapshot) {
      writes++;
      if (revision !== remote.revision) return false;
      remote = { revision: revision + 1, snapshot };
      return true;
    },
  };
}

test('首次连接迁移已存金币、关卡、乐园及个人历史得分；无变化不重复写云端', async () => {
  const storage = new MemoryStorage();
  storage.setItem('tt_coins', '207');
  storage.setItem('tt_unlock', '19');
  storage.setItem('tt_stars', '{"0":3}');
  storage.setItem('tt_garden', '{"ordersDone":7}');
  storage.setItem('tt_rank_v1', '{"daily":{"2026-12-01":{"score":4000}}}');
  storage.setItem('tt_mute', '1');
  const transport = server();
  const cloud = new CloudSave(storage, transport, () => true, () => {});
  new ClawGame({ storage: cloud });
  cloud.start();
  await cloud.sync();
  const saved = transport.remote.snapshot!.values;
  assert.equal(saved.tt_coins, '207');
  assert.equal(saved.tt_unlock, '19');
  assert.equal(saved.tt_garden, '{"ordersDone":7}');
  assert.equal(saved.tt_cloud_best_score, '4000');
  assert.equal(Object.hasOwn(saved, 'tt_mute'), false);
  await cloud.sync();
  assert.equal(transport.writes, 1);
  cloud.dispose();
});

test('同一微信账号新设备采用云端背包、金币和进度，不会被本地首启默认值覆盖', async () => {
  const storage = new MemoryStorage();
  const transport = server({ modified: 1500, values: {
    tt_coins: '9', tt_props2: '{"wand":0}', tt_unlock: '20', tt_stars: '{"3":2}',
    tt_schema_v: '2', tt_init2: '1',
  } });
  let applies = 0;
  const cloud = new CloudSave(storage, transport, () => true, () => { applies++; });
  const game = new ClawGame({ storage: cloud });
  cloud.start();
  await cloud.sync();
  assert.equal(game.unlock, 20);
  assert.equal(game.coins, 9);
  assert.equal(game.props.wand, 0);
  assert.deepEqual(game.stars, { 3: 2 });
  assert.equal(applies, 1);
  assert.equal(transport.writes, 0);
  cloud.dispose();
});

test('合并不同设备保留最高关卡、星星和收藏；金币及道具使用较新值', () => {
  const merged = mergeSaves({ modified: 1, values: {
    tt_unlock: '28', tt_stars: '{"0":3,"1":1}', tt_coins: '500', tt_props2: '{"wand":3}',
    tt_stickers: '{"bought":[1],"claimed":[]}', tt_cloud_best_score: '2600',
  } }, { modified: 2, values: {
    tt_unlock: '15', tt_stars: '{"0":2,"1":3,"6":2}', tt_coins: '50', tt_props2: '{"wand":0}',
    tt_stickers: '{"bought":[2],"claimed":[1]}', tt_cloud_best_score: '1000',
  } });
  assert.deepEqual(merged, { modified: 2, values: {
    tt_unlock: '28', tt_stars: '{"0":3,"1":3,"6":2}', tt_coins: '50', tt_props2: '{"wand":0}',
    tt_stickers: '{"bought":[1,2],"claimed":[1]}', tt_cloud_best_score: '2600',
  } });
});

test('旧设备离线进园、记日记并重启，不回退另一台设备获得或消费后的金币和背包', async t => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  for (const [coins, power] of [[700, 5], [300, 1]]) {
    const transport = server({ modified: 50, values: {
      tt_coins: '500', tt_props2: '{"power":3}', tt_unlock: '2', tt_winstreak: '2',
    } });
    const local = new MemoryStorage();
    const connect = (storage: MemoryStorage) => {
      const cloud = new CloudSave(storage, transport, () => true, () => {});
      t.after(() => cloud.dispose());
      const game = new ClawGame({ storage: cloud });
      cloud.start();
      return { game, cloud };
    };
    const a = connect(local);
    await a.cloud.sync();
    const b = connect(new MemoryStorage());
    await b.cloud.sync();
    b.game.coins = coins;
    b.game.props = { ...b.game.props, power };
    b.cloud.setItem('tt_winstreak', '3');
    await b.cloud.sync();
    now += 100;
    a.game.goGarden();
    assert.equal(a.game.gardenBasket.length, 3);
    a.cloud.setItem('tt_garden_life', '{"photos":[]}');
    a.cloud.setItem('tt_garden_wheel', '{"best":{"2026-12-25":2},"stamps":["2026-12-25"]}');
    a.cloud.setItem('tt_island_play', '{"recipes":[0]}');
    a.cloud.dispose();
    const reboot = connect(local);
    await reboot.cloud.sync();
    assert.equal(reboot.game.coins, coins);
    assert.equal(reboot.game.props.power, power);
    assert.equal(transport.remote.snapshot!.values.tt_coins, String(coins));
    assert.equal(JSON.parse(transport.remote.snapshot!.values.tt_props2!).power, power);
    assert.equal(transport.remote.snapshot!.values.tt_winstreak, '3');
    assert.equal(JSON.parse(transport.remote.snapshot!.values.tt_garden!).basket.length, 3);
    assert.deepEqual(JSON.parse(transport.remote.snapshot!.values.tt_island_play!).recipes, [0]);
    const writes = transport.writes;
    await reboot.cloud.sync();
    assert.equal(transport.writes, writes);
  }
});

// 复测报告 P0-1：A 断网期间 B 改余额，A 只进乐园或写日记、同游后联网，不能把云端 700/5 或 300/1 覆盖回 500/3。
test('旧设备断网只进乐园后联网，云端较新的金币和道具不被旧值覆盖', async t => {
  for (const action of ['enter', 'journal', 'wheel'] as const) {
    for (const [coins, power] of [[700, 5], [300, 1]]) {
      let now = 1798200000000;
      t.mock.method(Date, 'now', () => now);
      const transport = server();
      const read = transport.read;
      let offline = false;
      const connect = (isolated: boolean) => {
        const cloud = new CloudSave(new MemoryStorage(), {
          read: async () => { if (offline && isolated) throw new Error('offline'); return read(); },
          write: (revision, snapshot) => transport.write(revision, snapshot),
        }, () => true, () => {});
        t.after(() => cloud.dispose());
        return { cloud, game: new ClawGame({ storage: cloud }) };
      };
      const b = connect(false);
      b.game.coins = 500;
      b.game.props = { ...b.game.props, power: 3 };
      b.cloud.setItem('tt_unlock', '2');
      b.game.goGarden();
      b.cloud.start();
      await b.cloud.sync();
      const a = connect(true);
      a.cloud.start();
      await a.cloud.sync();
      assert.equal(a.game.coins, 500);
      offline = true;
      now += 20000;
      b.game.coins = coins;
      b.game.props = { ...b.game.props, power };
      await b.cloud.sync();
      now += 60000;
      a.game.goGarden();
      if (action === 'journal') a.cloud.setItem('tt_garden_life', '{"photos":[]}');
      if (action === 'wheel') a.cloud.setItem('tt_garden_wheel', '{"best":{"2026-12-25":2},"stamps":["2026-12-25"]}');
      await a.cloud.sync();
      offline = false;
      await a.cloud.sync();
      const values = transport.remote.snapshot!.values;
      assert.equal(values.tt_coins, String(coins), `${action} 云端金币`);
      assert.equal(JSON.parse(values.tt_props2!).power, power, `${action} 云端道具`);
      assert.equal(a.game.coins, coins, `${action} 本地金币`);
      assert.equal(a.game.props.power, power, `${action} 本地道具`);
      if (action === 'wheel') assert.deepEqual(JSON.parse(values.tt_garden_wheel!).stamps, ['2026-12-25']);
      a.cloud.dispose();
      b.cloud.dispose();
      t.mock.restoreAll();
    }
  }
});

test('首次云读取失败，新设备先玩乐园，后台保底和冲突重试都不上传默认余额', async t => {
  const transport = server({ modified: 5, values: { tt_coins: '900', tt_props2: '{"wand":4}' } });
  const read = transport.read, write = transport.write;
  transport.read = async () => { throw new Error('offline'); };
  let safe = true;
  const cloud = new CloudSave(new MemoryStorage(), transport, () => safe, () => {});
  t.after(() => cloud.dispose());
  const game = new ClawGame({ storage: cloud });
  cloud.start();
  await cloud.sync();
  const initialCoins = game.coins;
  game.goGarden();
  cloud.setItem('tt_garden_wheel', '{"best":{"2026-12-25":2}}');
  transport.read = read;
  transport.write = async (revision, snapshot) => {
    if (revision === 1) {
      assert.equal(snapshot.values.tt_coins, '900');
      transport.remote = { revision: 2, snapshot: { modified: 6, values: { tt_coins: '650', tt_props2: '{"wand":1}' } } };
    }
    return write(revision, snapshot);
  };
  safe = false;
  await cloud.syncOnHide();
  assert.equal(transport.writes, 2);
  assert.equal(transport.remote.snapshot!.values.tt_coins, '650');
  assert.equal(game.coins, initialCoins);
  safe = true;
  await cloud.sync();
  assert.equal(game.coins, 650);
  assert.equal(game.props.wand, 1);
  assert.equal(transport.writes, 2);
});

test('离线购买园区后，另一端更晚只改背包，合档仍保留扣款、已建园区和新道具', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const transport = server({ modified: 20, values: { tt_coins: '1000', tt_props2: '{"power":2}' } });
  const devices = [0, 1].map(() => {
    const cloud = new CloudSave(new MemoryStorage(), transport, () => true, () => {});
    t.after(() => cloud.dispose());
    return { cloud, game: new ClawGame({ storage: cloud }) };
  });
  for (const { cloud } of devices) { cloud.start(); await cloud.sync(); }
  const [a, b] = devices;
  a.game.goGarden();
  assert.ok(a.game.gardenUnlockZone('mushroom'));
  now += 500;
  b.game.props = { ...b.game.props, power: 1 };
  await b.cloud.sync();
  await a.cloud.sync();
  await b.cloud.sync();
  for (const { game } of devices) {
    assert.equal(game.coins, 500);
    assert.equal(game.props.power, 1);
    assert.equal(game.gardenZone('mushroom').open, true);
  }
});

test('重访时不因刷新结算时间覆盖另一设备已领取的离线收益', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const transport = server();
  const devices = [0, 1].map(() => {
    const cloud = new CloudSave(new MemoryStorage(), transport, () => true, () => {});
    t.after(() => cloud.dispose());
    return { cloud, game: new ClawGame({ storage: cloud }) };
  });
  const [a, b] = devices;
  a.game.goGarden();
  assert.equal(a.game.gardenMergeAll().length, 1);
  for (const { cloud } of devices) { cloud.start(); await cloud.sync(); }
  const original = a.cloud.getItem('tt_garden');
  now += 3600000;
  b.game.goGarden();
  assert.equal(b.game.gardenCollect(), 4);
  await b.cloud.sync();
  now += 500;
  a.game.goGarden();
  assert.equal(a.cloud.getItem('tt_garden'), original);
  a.cloud.setItem('tt_island_play', '{"recipes":[1]}');
  await a.cloud.sync();
  assert.equal(a.game.coins, b.game.coins);
  assert.equal(a.game.gardenCollect(), 0);
});

test('离线仍写入本地；恢复后先读取远端；并发写入冲突时重新合并', async () => {
  const storage = new MemoryStorage();
  const transport = server();
  const read = transport.read;
  const write = transport.write;
  let offline = true;
  let conflict = true;
  transport.read = async () => {
    if (offline) throw new Error('offline');
    return read();
  };
  transport.write = async (revision, snapshot) => {
    if (conflict) {
      conflict = false;
      transport.remote = { revision: 1, snapshot: { modified: 1, values: { tt_unlock: '99', tt_stars: '{"2":3}' } } };
    }
    return write(revision, snapshot);
  };
  const cloud = new CloudSave(storage, transport, () => true, () => {});
  cloud.start();
  cloud.setItem('tt_unlock', '6');
  cloud.setItem('tt_stars', '{"0":3}');
  await cloud.sync();
  assert.equal(storage.getItem('tt_unlock'), '6');
  assert.equal(transport.writes, 0);
  offline = false;
  await cloud.sync();
  assert.equal(transport.writes, 2);
  assert.equal(transport.remote.revision, 2);
  assert.equal(storage.getItem('tt_unlock'), '99');
  assert.deepEqual(JSON.parse(storage.getItem('tt_stars')!), { 0: 3, 2: 3 });
  cloud.dispose();
});

test('启动时云读取未结束就进关并切后台，仍上传最新进度且不覆盖对局', async t => {
  const storage = new MemoryStorage();
  const transport = server({ modified: 5, values: { tt_unlock: '8' } });
  let safe = true;
  const cloud = new CloudSave(storage, transport, () => safe, () => {});
  t.after(() => cloud.dispose());
  cloud.start();
  safe = false;
  cloud.setItem('tt_coins', '150');
  await cloud.syncOnHide();
  assert.equal(transport.remote.snapshot?.values.tt_coins, '150');
  assert.equal(storage.getItem('tt_unlock'), null);
  safe = true;
  await cloud.sync();
  assert.equal(storage.getItem('tt_unlock'), '8');
});

test('同步进行中玩家进入关卡则不覆盖现有存档，安全场景再恢复', async () => {
  const storage = new MemoryStorage();
  const transport = server({ modified: 9, values: { tt_unlock: '13' } });
  let safe = true;
  const cloud = new CloudSave(storage, transport, () => safe, () => {});
  cloud.start();
  safe = false;
  await cloud.sync();
  assert.equal(transport.reads, 1);
  assert.equal(storage.getItem('tt_unlock'), null);
  safe = true;
  await cloud.sync();
  assert.equal(storage.getItem('tt_unlock'), '13');
  cloud.dispose();
});

test('本地同步批处理，连续存入相同得分不会增加云写入', async () => {
  const transport = server();
  const cloud = new CloudSave(new MemoryStorage(), transport, () => true, () => {});
  cloud.start();
  await cloud.sync();
  for (let i = 1; i <= 10; i++) {
    cloud.recordScore(i * 200);
    cloud.setItem('tt_coins', String(i));
  }
  assert.equal(transport.writes, 1, '游戏写入立即落盘，不直接触发云请求');
  await cloud.sync();
  assert.equal(transport.writes, 2);
  cloud.recordScore(1000);
  await cloud.sync();
  assert.equal(transport.writes, 2);
  assert.equal(transport.remote.snapshot?.values.tt_cloud_best_score, '2000');
  cloud.dispose();
});

test('CachedKVStorage 写穿缓存避免重复读取底层存储，mergeSaves 深度合并 tt_garden', () => {
  const backing = new Map<string, string>([['tt_coins', '50']]);
  let reads = 0;
  let writes = 0;
  const cached = new CachedKVStorage({
    getItem(key) { reads++; return backing.get(key) ?? null; },
    setItem(key, val) { writes++; backing.set(key, val); },
  });
  assert.equal(cached.getItem('tt_coins'), '50');
  assert.equal(cached.getItem('tt_coins'), '50');
  assert.equal(reads, 1, '同一键二次读取必须命中内存缓存');
  cached.setItem('tt_coins', '50');
  assert.equal(writes, 0, '写入相同值应跳过冗余底层落盘');
  cached.setItem('tt_coins', '88');
  assert.equal(writes, 1);
  assert.equal(cached.getItem('tt_coins'), '88');
  assert.equal(reads, 1);

  const merged = mergeSaves(
    {
      modified: 10,
      values: {
        tt_garden: JSON.stringify({
          best: { cat: 3, bear: 2 },
          ordersDone: 4,
          open: ['meadow'],
          zones: { meadow: { open: true, facilities: ['bench'], floors: 2, residents: ['cat', 'bear'] } },
        }),
      },
    },
    {
      modified: 20,
      values: {
        tt_garden: JSON.stringify({
          best: { cat: 2, rabbit: 3 },
          ordersDone: 7,
          open: ['beach'],
          zones: {
            beach: { open: true, facilities: ['umbrella'], floors: 1, residents: ['rabbit'] },
            meadow: { open: false, facilities: ['fountain'], floors: 1, residents: ['cat'] },
          },
        }),
      },
    },
  );
  const garden = JSON.parse(merged.values.tt_garden!);
  assert.deepEqual(garden.best, { cat: 3, bear: 2, rabbit: 3 });
  assert.equal(garden.ordersDone, 7);
  assert.deepEqual(garden.open.sort(), ['beach', 'meadow']);
  assert.equal(garden.zones.meadow.open, true);
  assert.equal(garden.zones.meadow.floors, 2);
  assert.deepEqual(garden.zones.meadow.facilities.sort(), ['bench', 'fountain']);
  assert.equal(garden.zones.meadow.residents.length, 2);
  assert.equal(garden.zones.beach.floors, 1);
});

test('切后台 syncOnHide 在非安全对局期仍可上传本地脏数据且不覆盖局内进度，回安全页后 flushIfDirty 补刷', async () => {
  const storage = new MemoryStorage();
  const transport = server({ modified: 5, values: { tt_unlock: '8', tt_coins: '100' } });
  let safe = true;
  const cloud = new CloudSave(storage, transport, () => safe, () => {});
  cloud.start();
  await cloud.sync();
  assert.equal(storage.getItem('tt_coins'), '100');

  // 进入对局（非安全态）：修改金币后切后台，应直接上传本地变更而不丢进度
  safe = false;
  cloud.setItem('tt_coins', '160');
  await cloud.syncOnHide();
  assert.equal(transport.remote.snapshot?.values.tt_coins, '160');
  assert.equal(storage.getItem('tt_coins'), '160');

  // 非安全态再次产生脏数据，离开对局回安全页后 flushIfDirty 自动补刷
  cloud.setItem('tt_coins', '210');
  safe = true;
  cloud.flushIfDirty();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(transport.remote.snapshot?.values.tt_coins, '210');
  cloud.dispose();
});
