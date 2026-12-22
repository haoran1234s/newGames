import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { WeChatCloudService, type IslandSnapshot } from '../assets/scripts/core/wechat-cloud.ts';

const source = readFileSync(new URL('../cloudfunctions/gameAccount/index.js', import.meta.url), 'utf8');
const scene: IslandSnapshot = {
  theme: 2, decor: [4, 1, 0], zones: ['strawberry', 'spring'], dolls: ['rabbit', 'cat', 'rabbit'],
};
const now = 1782000000000;
const lifetime = 72 * 60 * 60 * 1000;
type Doc = Record<string, unknown>;

/** 两台客户端共用一个内存数据库，读取时复制数据，以便模拟两次留言读到同一个版本。 */
function mockCloud() {
  const profiles = new Map<string, Doc>();
  let time = now;
  let user = '';
  const db = {
    serverDate: () => time,
    command: { set: (value: unknown) => value, gt: (value: number) => ({ gt: value }) },
    collection(name: string) {
      if (name === 'game_accounts') return {}; // 串门逻辑不得访问玩家存档。
      assert.equal(name, 'users');
      return {
        add({ data }: { data: Doc }) {
          const key = String(data._id);
          if (profiles.has(key)) throw new Error('duplicate id');
          profiles.set(key, { ...data });
        },
        where(filter: Doc) {
          const matches = () => [...profiles.values()].filter(row => Object.entries(filter).every(([k, v]) =>
            typeof v === 'object' && v ? Number(row[k]) > (v as { gt: number }).gt : row[k] === v));
          let fields: string[] | undefined;
          return {
            limit(n: number) { assert.equal(n, 1); return this; },
            field(keys: Doc) { fields = Object.keys(keys); return this; },
            get() {
              const data = matches().slice(0, 1).map(doc => fields
                ? Object.fromEntries(fields.map(k => [k, doc[k]])) : doc);
              return { data: JSON.parse(JSON.stringify(data)) };
            },
            update({ data }: { data: Doc }) {
              const rows = matches();
              rows.forEach(row => Object.assign(row, data));
              return { stats: { updated: rows.length } };
            },
          };
        },
      };
    },
  };
  const sdk = { init() {}, database: () => db, getWXContext: () => ({ OPENID: user }) };
  const api = {} as { main(input: Doc): Promise<Doc> };
  runInNewContext(source, {
    exports: api, Buffer, Date: { now: () => time },
    require: (name: string) => name === 'node:crypto' ? { createHash, randomBytes, randomInt } : sdk,
  });
  async function call(id: string, data: Doc) {
    user = id;
    return JSON.parse(JSON.stringify(await api.main(data))) as Doc;
  }
  return {
    call, profiles,
    as: (id: string) => client(data => call(id, data)),
    advance(ms: number) { time += ms; },
  };
}

function client(handle: (data: Doc) => Promise<Doc>) {
  const root = globalThis as typeof globalThis & { wx?: object };
  const before = root.wx;
  root.wx = {
    cloud: {
      init() {},
      async callFunction({ name, data }: { name: string; data: Doc }) {
        assert.equal(name, 'gameAccount');
        return { result: await handle(data) };
      },
    },
  };
  try {
    const service = WeChatCloudService.create();
    assert.ok(service);
    return service;
  } finally {
    if (before === undefined) delete root.wx;
    else root.wx = before;
  }
}

test('新玩家可邀约，凭卡只读指定快照，回传的合影不暴露身份和私有字段', async () => {
  const cloud = mockCloud();
  const host = cloud.as('host'), guest = cloud.as('guest');
  assert.deepEqual(await host.myVisits(), { notes: [], expires: 0 });
  const { token, expires } = await host.createVisit({ ...scene, ...{ nickname: '私人姓名', uid: '私有编号' } });
  assert.match(token, /^[0-9a-f]{32}$/);
  assert.equal(expires, now + lifetime);
  assert.ok(!JSON.stringify([...cloud.profiles.values()]).includes(token));
  const polluted = await cloud.call('guest', { action: 'readVisit', token, openid: 'host', snapshot: 'test' });
  assert.deepEqual(polluted, { scene });
  assert.deepEqual(await guest.readVisit(token), scene);
  await assert.rejects(host.leaveVisit(token, 1, 'bear'), /自己/);
  const note = { host: 'rabbit', guest: 'bear', sticker: 3, at: now };
  assert.deepEqual(await cloud.call('guest', {
    action: 'leaveVisit', token, sticker: 3, host: 'pig', guest: 'bear', at: 0, text: '未授权', openid: 'host',
  }), { note });
  assert.deepEqual(await guest.leaveVisit(token, 2, 'pig'), note);
  assert.deepEqual(await host.myVisits(), { notes: [note], expires });
  assert.deepEqual(await cloud.call('guest', { action: 'myVisits', token, openid: 'host' }), { notes: [], expires: 0 });
  await guest.closeVisit();
  assert.deepEqual(await guest.readVisit(token), scene);
});

test('每次邀约生成新卡，过期或撤销后旧卡失效且留存历史合影', async () => {
  const cloud = mockCloud(), host = cloud.as('a'), visitor = cloud.as('b');
  const first = await host.createVisit({ ...scene, dolls: [] });
  assert.deepEqual((await visitor.readVisit(first.token)).dolls, ['cat']);
  const note = await visitor.leaveVisit(first.token, 0, 'strawberry');
  const second = await host.createVisit(scene);
  assert.notEqual(first.token, second.token);
  await assert.rejects(visitor.readVisit(first.token), /过期/);
  const also = await visitor.leaveVisit(second.token, 1, 'cat');
  cloud.advance(lifetime - 1);
  assert.deepEqual(await visitor.readVisit(second.token), scene);
  cloud.advance(1);
  await assert.rejects(visitor.readVisit(second.token), /过期/);
  await assert.rejects(visitor.leaveVisit(second.token, 0, 'pig'), /过期/);
  const third = await host.createVisit(scene);
  await host.closeVisit();
  await assert.rejects(visitor.readVisit(third.token), /过期/);
  await assert.rejects(visitor.leaveVisit(third.token, 0, 'pig'), /过期/);
  assert.deepEqual(await host.myVisits(), { notes: [also, note], expires: 0 });
});

test('并发留言不丢失，重复发送只留一次，满卡仍可重取已有合影', async () => {
  const cloud = mockCloud(), host = cloud.as('a');
  const { token } = await host.createVisit(scene);
  const [first, repeated, second] = await Promise.all([
    cloud.as('b').leaveVisit(token, 2, 'bear'), cloud.as('b').leaveVisit(token, 1, 'pig'),
    cloud.as('c').leaveVisit(token, 0, 'sheep'),
  ]);
  assert.deepEqual(repeated, first);
  const { notes } = await host.myVisits();
  assert.equal(notes.length, 2);
  assert.ok(notes.some(n => n.guest === second.guest));
  for (let i = 0; i < 18; i++) await cloud.as('new-' + i).leaveVisit(token, 1, 'cat');
  await assert.rejects(cloud.as('overflow').leaveVisit(token, 1, 'cat'), /收满/);
  assert.deepEqual(await cloud.as('b').leaveVisit(token, 0, 'cat'), first);
  assert.equal((await host.myVisits()).notes.length, 20);
});

test('新旧云函数和客户端都不信任外来参数，拒绝非法主题、团子、贴纸和令牌', async () => {
  const cloud = mockCloud(), host = cloud.as('a');
  const { token } = await host.createVisit(scene);
  for (const invalid of [
    { theme: 3 }, { decor: [5, 0, 1] }, { decor: [1] }, { decor: [0, .5, 1] },
    { zones: ['other'] }, { zones: ['spring', 'spring'] }, { dolls: ['rock'] }, { dolls: Array(6).fill('cat') },
  ]) {
    assert.deepEqual(await cloud.call('a', { action: 'createVisit', scene: { ...scene, ...invalid } }), { error: 'INVALID_ISLAND' });
  }
  for (const value of ['', null, {}, { gt: 0 }, [token], token + '1', token.toUpperCase() + '!']) {
    assert.deepEqual(await cloud.call('b', { action: 'readVisit', token: value }), { error: 'VISIT_EXPIRED' });
  }
  for (const invalid of [{ sticker: -1 }, { sticker: '2' }, { sticker: 4 }, { guest: '未审核文字' }]) {
    const data = { action: 'leaveVisit', token, guest: 'cat', sticker: 1, ...invalid };
    assert.deepEqual(await cloud.call('b', data), { error: 'INVALID_NOTE' });
  }
  assert.deepEqual((await host.myVisits()).notes, []);
  const old = client(async () => { throw new Error('Unknown action: secret'); });
  await assert.rejects(old.readVisit(token), { message: '串门服务暂不可用，请稍后再试' });
  const invalid = client(async () => ({ scene: { ...scene, theme: -1 } }));
  await assert.rejects(invalid.readVisit(token), /展示信息/);
  const dirty = client(async () => ({ scene: { ...scene, nickname: '私人姓名', uid: '42' }, id: '42' }));
  assert.deepEqual(await dirty.readVisit(token), scene);
});
