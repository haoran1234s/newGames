import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { WeChatCloudService } from '../assets/scripts/core/wechat-cloud.ts';

const functions = new URL('../cloudfunctions/gameAccount/index.js', import.meta.url);
const functionPackage = new URL('../cloudfunctions/gameAccount/package.json', import.meta.url);
const openData = new URL('../wechat/open-data-context/index.js', import.meta.url);
const prepare = new URL('../tools/prepare-wechat-cloud.js', import.meta.url);

test('微信云客户端初始化已配置的小游戏云环境', () => {
  const root = globalThis as typeof globalThis & { wx?: object };
  const previous = root.wx;
  let env: string | undefined;
  root.wx = { cloud: { init: (options: { env: string }) => { env = options.env; }, callFunction() {} } };
  try {
    assert.ok(WeChatCloudService.create());
    assert.equal(env, 'cloud1-d4gxtkl4l255705fc');
  } finally {
    if (previous === undefined) delete root.wx;
    else root.wx = previous;
  }
});

test('云函数按可信微信账号隔离存档，阻止旧版本覆写，榜单匿名并返回并列及榜外名次', async () => {
  const docs = new Map<string, Record<string, any>>();
  let openid = 'a';
  const db = {
    command: { gt: (n: number) => ({ gt: n }), set: (v: object) => v },
    collection(name: string) {
      assert.equal(name, 'game_accounts');
      return {
        where(filters: Record<string, any>) {
          let limit = Infinity;
          let sorted = false;
          let fields: string[] | undefined;
          const matching = () => [...docs.values()].filter(doc => Object.entries(filters).every(([key, value]) =>
            typeof value === 'object' ? doc[key] > value.gt : doc[key] === value,
          ));
          return {
            limit(n: number) { limit = n; return this; },
            orderBy(key: string, order: string) { assert.equal(key + order, 'scoredesc'); sorted = true; return this; },
            field(value: object) { fields = Object.keys(value); return this; },
            get() {
              const result = matching();
              if (sorted) result.sort((a, b) => b.score - a.score);
              return { data: result.slice(0, limit).map(doc => fields ? Object.fromEntries(fields.map(k => [k, doc[k]])) : doc) };
            },
            count() { return { total: matching().length }; },
            update({ data }: { data: object }) {
              const list = matching();
              list.forEach(doc => Object.assign(doc, data));
              return { stats: { updated: list.length } };
            },
          };
        },
        add({ data }: { data: { _id: string } }) {
          if (docs.has(data._id)) throw new Error('duplicate id');
          docs.set(data._id, data);
        },
      };
    },
  };
  const sdk = { init() {}, database: () => db, getWXContext: () => ({ OPENID: openid }) };
  const exports: { main?: (event: any) => Promise<any> } = {};
  runInNewContext(readFileSync(functions, 'utf8'), {
    exports, Buffer, require: (name: string) => name === 'node:crypto' ? { createHash } : sdk,
  });
  const call = exports.main!;
  const write = (revision: number, score: string) => call({
    action: 'writeSave', revision, snapshot: { modified: 1, values: { tt_cloud_best_score: score, tt_coins: '123' } },
  });
  assert.equal((await call({ action: 'readSave' })).snapshot, null);
  assert.equal((await write(0, '8')).written, true);
  assert.equal((await write(0, '20')).written, false);
  assert.equal((await write(1, '9')).written, true);
  assert.equal((await write(1, '20')).written, false);
  await assert.rejects(write(2, '1e99'), /Invalid score/);
  openid = 'b';
  assert.equal((await call({ action: 'readSave', openid: 'a' })).snapshot, null);
  for (let i = 0; i < 21; i++) {
    openid = String(i);
    await write(0, '200');
  }
  openid = 'a';
  const board = await call({ action: 'getGlobalRank' });
  assert.equal(board.rows.length, 20);
  assert.ok(board.rows.every((row: any) => row.rank === 1 && !row.isSelf && !('_id' in row) && !('snapshot' in row)));
  assert.equal(board.self.rank, 22);
  assert.equal(board.self.score, 9);
  assert.equal((await call({ action: 'readSave' })).snapshot.values.tt_coins, '123');
});

test('好友数据只在开放数据域读取；滑动只绘制可见行，关闭后忽略迟到回调', () => {
  let receive: (message: object) => void;
  let deliver: (data: object) => void;
  let painted = 0;
  const ctx = { fillRect() { painted++; }, clearRect() {}, fillText() {} };
  const wx = {
    getSharedCanvas: () => ({ width: 319, height: 514, getContext: () => ctx }),
    onMessage: (cb: typeof receive) => { receive = cb; },
    getFriendCloudStorage: ({ keyList, success }: { keyList: string[]; success: typeof deliver }) => {
      assert.equal(keyList[0], 'tuanzi_progress_v1');
      deliver = success;
    },
  };
  runInNewContext(readFileSync(openData, 'utf8'), { wx });
  receive!({ type: 'show' });
  assert.equal(painted, 1);
  const data = Array.from({ length: 100 }, (_, i) => ({
    nickname: '好友', KVDataList: [{ key: 'tuanzi_progress_v1', value: JSON.stringify({ level: i + 1, stars: i }) }],
  }));
  deliver!({ data });
  assert.equal(painted, 11, '1 张背景 + 9 行，避免绘制屏幕之外好友');
  receive!({ type: 'scroll', pixels: -120 });
  assert.ok(painted <= 22, '滑动只重绘当前页');
  const before = painted;
  receive!({ type: 'refresh' });
  receive!({ type: 'hide' });
  deliver!({ data });
  assert.equal(painted, before);
});

test('微信构建后配置保留 Cocos 分包和原有忽略规则，重复准备不会堆叠配置', () => {
  const project = mkdtempSync(join(tmpdir(), 'tuanzi-wechat-'));
  try {
    const game = join(project, 'game.json');
    const config = join(project, 'project.config.json');
    const subpackages = [{ name: 'game-art', root: 'subpackages/game-art/' }];
    writeFileSync(game, JSON.stringify({ deviceOrientation: 'portrait', subpackages }));
    writeFileSync(config, JSON.stringify({ appid: 'fixture', miniprogramRoot: './', packOptions: { ignore: [{ type: 'file', value: 'original' }] } }));
    const script = decodeURIComponent(prepare.pathname);
    execFileSync(process.execPath, [script, project]);
    execFileSync(process.execPath, [script, project]);
    assert.deepEqual(JSON.parse(readFileSync(game, 'utf8')), { deviceOrientation: 'portrait', subpackages, openDataContext: 'open-data-context' });
    assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), {
      appid: 'fixture', miniprogramRoot: './', cloudfunctionRoot: 'cloudfunctions/',
      packOptions: { ignore: [{ type: 'file', value: 'original' }, { type: 'folder', value: 'cloudfunctions' }] },
    });
    assert.ok(readFileSync(join(project, 'open-data-context/index.js')).equals(readFileSync(openData)));
    assert.ok(readFileSync(join(project, 'cloudfunctions/gameAccount/index.js')).equals(readFileSync(functions)));
    assert.ok(readFileSync(join(project, 'cloudfunctions/gameAccount/package.json')).equals(readFileSync(functionPackage)));
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

test('微信好友榜先显示含本人的模拟榜，查询为空或失败时保留或恢复模拟榜', () => {
  let receive: (message: object) => void;
  let handlers: { success(data: object): void; fail(): void };
  const labels: string[] = [];
  const ctx = {
    fillRect(_x: number, _y: number, _w: number, h: number) { if (h === 514) labels.length = 0; },
    fillText(text: string) { labels.push(text); },
  };
  const wx = {
    getSharedCanvas: () => ({ width: 319, height: 514, getContext: () => ctx }),
    onMessage: (cb: typeof receive) => { receive = cb; },
    getFriendCloudStorage: (cb: typeof handlers) => { handlers = cb; },
  };
  runInNewContext(readFileSync(openData, 'utf8'), { wx });
  const local = { nickname: '我', level: 12, stars: 30 };
  const data = [{ nickname: '真实好友', KVDataList: [{ key: 'tuanzi_progress_v1', value: '{"level":15,"stars":42}' }] }];
  receive!({ type: 'show', rows: [local] });
  assert.ok(labels.includes('本地模拟榜'));
  assert.ok(labels.includes('我'));
  assert.ok(labels.includes('第 12 关 · ★ 30'));
  handlers!.success({ data });
  assert.ok(labels.includes('真实好友'));
  assert.ok(!labels.includes('本地模拟榜'));
  receive!({ type: 'simulation', rows: [{ ...local, level: 13 }] });
  assert.ok(labels.includes('真实好友'));
  receive!({ type: 'refresh' });
  handlers!.success({ data: [] });
  assert.ok(labels.includes('第 13 关 · ★ 30'));
  assert.ok(labels.includes('本地模拟榜'));
  receive!({ type: 'refresh' });
  handlers!.success({ data });
  receive!({ type: 'refresh' });
  handlers!.fail();
  assert.ok(labels.includes('本地模拟榜'));
  assert.ok(!labels.includes('真实好友'));
});
