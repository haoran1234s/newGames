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
const now = Date.now();
const lifetime = 72 * 60 * 60 * 1000;
type Doc = Record<string, unknown>;

/** 多个客户端共享数据库。按提交顺序执行事务，写入任一份合影失败时丢弃所有暂存变更。 */
function mockCloud() {
  const profiles = new Map<string, Doc>();
  let time = now;
  let user = '';
  let rejectSent = false;
  let transactions = Promise.resolve();
  function transactionFor(changes: Map<string, Doc>) {
    return {
      collection(name: string) {
        assert.equal(name, 'users');
        return { doc(key: string) {
          return {
            get() { return { data: structuredClone(profiles.get(key)) }; },
            update({ data }: { data: Doc }) {
              if (rejectSent && data.visitSent) throw new Error('合影写入失败');
              changes.set(key, data);
            },
          };
        } };
      },
    };
  }
  const db = {
    serverDate: () => time,
    runTransaction(handler: (tx: ReturnType<typeof transactionFor>) => Promise<Doc>) {
      const task = transactions.then(async () => {
        const changes = new Map<string, Doc>();
        const result = await handler(transactionFor(changes));
        for (const [key, data] of changes) Object.assign(profiles.get(key)!, data);
        return { result };
      });
      transactions = task.then(() => {}, () => {});
      return task;
    },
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
    failGuestWrite(fail: boolean) { rejectSent = fail; },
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
  assert.deepEqual(await guest.myVisits(), { notes: [{ ...note, sent: true }], expires: 0 });
  assert.deepEqual(await guest.readVisit(token), { ...scene, photo: note });
  assert.deepEqual(await cloud.as('another').readVisit(token), scene);
  assert.deepEqual(await cloud.as('another').myVisits(), { notes: [], expires: 0 });
  // 旧接口仍只返回本人收到的留言。
  assert.deepEqual(await cloud.call('guest', { action: 'myVisits', token, openid: 'host' }), { notes: [], expires: 0 });
  await guest.closeVisit();
  assert.deepEqual(await guest.readVisit(token), { ...scene, photo: note });
  assert.ok(!JSON.stringify([...cloud.profiles.values()]).includes(token));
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
  assert.deepEqual(await visitor.readVisit(second.token), { ...scene, photo: also });
  cloud.advance(1);
  await assert.rejects(visitor.readVisit(second.token), /过期/);
  await assert.rejects(visitor.leaveVisit(second.token, 0, 'pig'), /过期/);
  const third = await host.createVisit(scene);
  await host.closeVisit();
  await assert.rejects(visitor.readVisit(third.token), /过期/);
  await assert.rejects(visitor.leaveVisit(third.token, 0, 'pig'), /过期/);
  assert.deepEqual(await host.myVisits(), { notes: [also, note], expires: 0 });
  assert.deepEqual(await cloud.as('b').myVisits(), {
    notes: [{ ...also, sent: true }, { ...note, sent: true }], expires: 0,
  });
});

test('访客合影保存失败时岛主也不扣名额，重试后双方各保留一张，再次提交明确回看', async () => {
  const cloud = mockCloud(), host = cloud.as('owner'), guest = cloud.as('visitor');
  const { token } = await host.createVisit(scene);
  cloud.failGuestWrite(true);
  await assert.rejects(guest.leaveVisit(token, 1, 'cat', true), /串门服务暂不可用/);
  assert.deepEqual((await host.myVisits()).notes, []);
  assert.deepEqual((await guest.myVisits()).notes, []);
  cloud.failGuestWrite(false);
  const note = { host: 'rabbit', guest: 'cat', sticker: 1, at: now };
  assert.deepEqual(await guest.leaveVisit(token, 1, 'cat', true), { ...note, repeated: false });
  assert.deepEqual(await guest.leaveVisit(token, 2, 'pig', true), { ...note, repeated: true });
  assert.deepEqual((await host.myVisits()).notes, [note]);
  assert.deepEqual((await guest.myVisits()).notes, [{ ...note, sent: true }]);
});

test('收发合并倒序显示最近二十张，送出照片不影响收到的卡片去重', async () => {
  const cloud = mockCloud(), host = cloud.as('owner'), guest = cloud.as('visitor');
  const first = await host.createVisit(scene);
  const note = await guest.leaveVisit(first.token, 0, 'bear');
  for (let i = 0; i < 21; i++) {
    cloud.advance(1000);
    const next = await guest.createVisit(scene);
    await host.leaveVisit(next.token, i % 4, 'cat');
  }
  assert.deepEqual(await guest.leaveVisit(first.token, 3, 'pig'), note);
  assert.deepEqual((await host.myVisits()).notes.map(n => [n.at, n.sent]),
    Array.from({ length: 20 }, (_, i) => [now + 1000 * (21 - i), true]));
  assert.deepEqual((await guest.myVisits()).notes.map(n => n.sent), Array(20).fill(undefined));
});

test('旧云函数未回传双向状态时，新客户端仍可预览、留言和查看旧留言板', async () => {
  const token = '0'.repeat(32), note = { host: 'rabbit', guest: 'cat', sticker: 2, at: now };
  const legacy = client(async data => data.action === 'readVisit' ? { scene } :
    data.action === 'leaveVisit' ? { note } : { notes: [note], expires: 0 });
  assert.deepEqual(await legacy.readVisit(token), scene);
  assert.deepEqual(await legacy.leaveVisit(token, 2, 'cat', true), note);
  assert.deepEqual(await legacy.myVisits(), { notes: [note], expires: 0 });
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

/** 加载视图层的串门页：补全无扩展名的相对路径，并用空壳替代 cc 模块。 */
async function loadVisits() {
  const { registerHooks, stripTypeScriptTypes } = await import('node:module');
  const cc = 'data:text/javascript,' + encodeURIComponent(
    'export class Color { static fromHEX() {} clone() { return this; } } export class Vec3 {}');
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'cc') return { url: cc, shortCircuit: true };
      if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return next(specifier + '.ts', context);
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('file:') && url.includes('/assets/scripts/view/')) {
        const raw = readFileSync(new URL(url), 'utf8');
        return { format: 'module', source: stripTypeScriptTypes(raw, { mode: 'transform' }), shortCircuit: true };
      }
      return next(url, context);
    },
  });
  try { return (await import('../assets/scripts/view/island-visits.ts')).IslandVisits; } finally { hook.deregister(); }
}

test('收到的邀请卡在后台核验，服务端确认过期才清除提醒，断网保留且同卡一分钟内只查一次', async () => {
  const IslandVisits = await loadVisits();
  const { VisitExpiredError } = await import('../assets/scripts/core/wechat-cloud.ts');
  const token = 'f'.repeat(32);
  let reads = 0, outcome: 'ok' | 'offline' | 'expired' = 'ok', changes = 0;
  const visits = new IslandVisits({} as never, {} as never);
  visits.service = {
    async readVisit() {
      reads++;
      if (outcome === 'offline') throw new Error('暂时连不上小岛，请重试');
      if (outcome === 'expired') throw new VisitExpiredError();
      return scene;
    },
  } as unknown as NonNullable<typeof visits.service>;
  visits.onChange = () => changes++;
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  try {
    visits.receive(token);
    assert.equal(visits.pending, true);
    await flush();
    assert.equal(reads, 0, '刚收到的卡不立即核验');
    clock += 60000;
    assert.equal(visits.pending, true);
    assert.equal(visits.pending, true);
    await flush();
    assert.equal(reads, 1, '同卡一分钟内只核验一次');
    outcome = 'offline';
    clock += 60000;
    assert.equal(visits.pending, true);
    await flush();
    assert.equal(reads, 2);
    assert.equal(visits.pending, true, '断网不清除邀请，玩家仍可重试');
    outcome = 'expired';
    clock += 60000;
    void visits.pending;
    await flush();
    assert.equal(visits.pending, false, '过期或收回的卡自动清除红点');
    assert.equal(changes, 1);
    // 核验途中收到新卡，旧卡的过期答复不能清掉新卡。
    const fresh = 'e'.repeat(32);
    visits.receive(token);
    clock += 60000;
    void visits.pending;
    visits.receive(fresh);
    await flush();
    assert.equal(visits.pending, true);
    assert.equal(changes, 1);
  } finally { Date.now = realNow; }
});
