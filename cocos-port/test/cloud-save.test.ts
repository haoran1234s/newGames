import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudSave, mergeSaves, type RemoteSave, type SaveSnapshot } from '../assets/scripts/core/cloud-save.ts';
import { ClawGame, MemoryStorage } from '../assets/scripts/core/game-core.ts';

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
