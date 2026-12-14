import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { normalizeProfileName, parsePlayerProfile, WeChatCloudService } from '../assets/scripts/core/wechat-cloud.ts';
import { DOLL_IDS } from '../assets/scripts/core/game-core.ts';
import { randomProfileName } from '../assets/scripts/core/ranking.ts';

const functions = new URL('../cloudfunctions/gameAccount/index.js', import.meta.url);
const functionPackage = new URL('../cloudfunctions/gameAccount/package.json', import.meta.url);
const functionConfig = new URL('../cloudfunctions/gameAccount/config.json', import.meta.url);
const openData = new URL('../wechat/open-data-context/index.js', import.meta.url);
const prepare = new URL('../tools/prepare-wechat-cloud.js', import.meta.url);

test('WeChat first screen requests a stencil buffer on the shared canvas', async () => {
  const source = readFileSync(new URL('../build-templates/wechatgame/first-screen.js', import.meta.url), 'utf8');
  for (const [useWebgl2, expected] of [['false', ['webgl']], ['true', ['webgl2', 'webgl']]] as const) {
    const module = { exports: { start: async (_alpha: string, _aa: string, _webgl2: string) => {} } };
    const calls: string[] = [];
    runInNewContext(source, {
      module,
      window: { canvas: { getContext(type: string, options: WebGLContextAttributes) {
        calls.push(type);
        assert.equal(options.stencil, true);
        return null;
      } } },
    });
    await module.exports.start('default', 'default', useWebgl2);
    assert.deepEqual(calls, expected);
  }
});

test('WeChat first screen fills the tall native canvas while keeping the cover aspect ratio', async () => {
  const source = readFileSync(new URL('../build-templates/wechatgame/first-screen.js', import.meta.url), 'utf8');
  const module = { exports: { start: async (_alpha: string, _aa: string, _webgl2: string) => {} } };
  const viewports: number[][] = [];
  const scales: number[][] = [];
  const canvas = { width: 393, height: 852, getContext: () => gl };
  const gl = new Proxy({
    get drawingBufferWidth() { return canvas.width; },
    get drawingBufferHeight() { return canvas.height; },
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    viewport: (...args: number[]) => viewports.push(args),
    uniform2f: (_location: unknown, x: number, y: number) => scales.push([x, y]),
  }, { get: (target, key) => Reflect.get(target, key) ?? (() => ({})) });
  runInNewContext(source, {
    module, window: { canvas }, setTimeout, clearTimeout,
    wx: {
      getWindowInfo: () => ({ windowWidth: 393, windowHeight: 852, pixelRatio: 3 }),
      createImage: () => ({ onload() {}, set src(_path: string) { this.onload(); } }),
    },
  });
  await module.exports.start('false', 'false', 'false');
  assert.deepEqual([canvas.width, canvas.height], [1179, 2556]);
  assert.ok(viewports.length && viewports.every(([x, y, w, h]) => x === 0 && y === 0 && w === 1179 && h === 2556));
  assert.equal(scales.length, 1);
  assert.equal(scales[0][0], 1);
  assert.ok(Math.abs(scales[0][1] - (852 / (393 * 1334 / 750))) < 1e-9);
});

test('微信首屏不依赖进度回调驱动动画，移交 Cocos 后停止绘制', async () => {
  const source = readFileSync(new URL('../build-templates/wechatgame/first-screen.js', import.meta.url), 'utf8');
  const module = { exports: { start: async (..._args: string[]) => {}, end: async () => {} } };
  const motion: number[][] = [];
  let now = 0;
  let tick = () => {};
  let cancelled = false;
  const gl = new Proxy({
    drawingBufferWidth: 750, drawingBufferHeight: 1334,
    uniform4f: (_location: unknown, ...values: number[]) => motion.push(values),
  }, { get: (target, key) => Reflect.get(target, key) ?? (() => ({})) });
  runInNewContext(source, {
    module, window: { canvas: { getContext: () => gl } }, setTimeout, clearTimeout,
    Date: { now: () => now },
    requestAnimationFrame: (fn: () => void) => { tick = fn; return 42; },
    cancelAnimationFrame: (id: number) => { cancelled = id === 42; },
    wx: { createImage: () => ({ onload() {}, set src(_path: string) { this.onload(); } }) },
  });
  await module.exports.start('false', 'false', 'false');
  now = 500;
  tick();
  assert.equal(motion.length, 2);
  assert.ok(motion[1].every(v => Math.abs(v) > 1));
  await module.exports.end();
  assert.ok(cancelled);
  now = 1000;
  tick();
  assert.equal(motion.length, 2);
});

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

function mockGameAccount(pick: (max: number) => number = randomInt) {
  const accounts = new Map<string, Record<string, any>>();
  const profiles = new Map<string, Record<string, any>>();
  let openid = 'a';
  let moderation = 'pass';
  const checks: any[] = [];
  const db = {
    command: { gt: (n: number) => ({ gt: n }), in: (values: string[]) => ({ in: values }), set: (v: object) => v },
    serverDate: () => new Date(),
    collection(name: string) {
      assert.ok(name === 'game_accounts' || name === 'users');
      const docs = name === 'game_accounts' ? accounts : profiles;
      return {
        where(filters: Record<string, any>) {
          let limit = Infinity;
          let sorted = false;
          let fields: string[] | undefined;
          const matching = () => [...docs.values()].filter(doc => Object.entries(filters).every(([key, value]) =>
            typeof value === 'object' ? (value.in?.includes(doc[key]) ?? doc[key] > value.gt) : doc[key] === value,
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
  const sdk = {
    init() {}, database: () => db, getWXContext: () => ({ OPENID: openid }),
    openapi: { wxa: { game: { contentSpam: { msgSecCheck(input: any) {
      checks.push(input);
      if (moderation === 'unavailable') throw new Error('offline');
      return moderation === 'error' ? { errCode: 40001 } : { errCode: 0, result: { suggest: moderation } };
    } } } } },
  };
  const exports: { main?: (event: any) => Promise<any> } = {};
  runInNewContext(readFileSync(functions, 'utf8'), {
    exports, Buffer, require: (name: string) => name === 'node:crypto' ? { createHash, randomInt: pick } : sdk,
  });
  return {
    call: exports.main!, checks, profiles,
    setUser(id: string) { openid = id; },
    setModeration(value: string) { moderation = value; },
  };
}

test('云函数按可信微信账号隔离存档，阻止旧版本覆写，榜单匿名并返回并列及榜外名次', async () => {
  const { call, setUser } = mockGameAccount();
  const write = (revision: number, score: string) => call({
    action: 'writeSave', revision, snapshot: { modified: 1, values: { tt_cloud_best_score: score, tt_coins: '123' } },
  });
  assert.equal((await call({ action: 'readSave' })).snapshot, null);
  assert.equal((await write(0, '8')).written, true);
  assert.equal((await write(0, '20')).written, false);
  assert.equal((await write(1, '9')).written, true);
  assert.equal((await write(1, '20')).written, false);
  await assert.rejects(write(2, '1e99'), /Invalid score/);
  setUser('b');
  assert.equal((await call({ action: 'readSave', openid: 'a' })).snapshot, null);
  for (let i = 0; i < 21; i++) {
    setUser(String(i));
    await write(0, '200');
  }
  setUser('a');
  const board = await call({ action: 'getGlobalRank' });
  assert.equal(board.rows.length, 20);
  assert.ok(board.rows.every((row: any) => row.rank === 1 && !row.isSelf && !('_id' in row) && !('snapshot' in row)));
  assert.equal(board.self.rank, 22);
  assert.equal(board.self.score, 9);
  assert.equal((await call({ action: 'readSave' })).snapshot.values.tt_coins, '123');
});

test('微信云资料首次并发登录只创建一次，不向客户端公开账号标识', async () => {
  const { call, profiles, setUser } = mockGameAccount();
  const login = () => call({ action: 'login', openid: 'forged' });
  const [first, concurrent] = await Promise.all([login(), login()]);
  assert.equal(first.profile.nickname, concurrent.profile.nickname);
  assert.equal(first.profile.avatarId, concurrent.profile.avatarId);
  assert.equal(first.profile.starterAvatarId, first.profile.avatarId);
  assert.equal(concurrent.profile.starterAvatarId, first.profile.starterAvatarId);
  assert.ok(DOLL_IDS.includes(first.profile.avatarId));
  assert.ok(Array.from(first.profile.nickname).length <= 12);
  assert.deepEqual(Object.keys(first.profile).sort(), ['avatar', 'avatarId', 'nameSource', 'nickname', 'starterAvatarId']);
  assert.equal(profiles.size, 1);
  const [id, dbProfile] = [...profiles.entries()][0];
  assert.equal(id, createHash('sha256').update('a').digest('hex').slice(0, 32));
  assert.ok(dbProfile.createdAt && dbProfile.updatedAt);
  assert.equal(dbProfile.starterAvatarId, first.profile.avatarId);
  setUser('b');
  await login();
  assert.equal(profiles.size, 2);
});

test('云端与本地随机昵称、头像图鉴使用同一套候选顺序', async () => {
  let index = 0;
  const { call, setUser } = mockGameAccount((max: number) => index % max);
  const names = [];
  for (; index < 100; index++) {
    setUser(String(index));
    const { profile } = await call({ action: 'login' });
    assert.equal(profile.nickname, randomProfileName(undefined, () => (index + 0.5) / 100));
    assert.equal(profile.avatarId, DOLL_IDS[index % DOLL_IDS.length]);
    assert.ok(Array.from(profile.nickname).length <= 12);
    names.push(profile.nickname);
  }
  assert.equal(new Set(names).size, 100);
  assert.ok(names.includes('今晚追月亮的海盐芝士'));
});

test('云头像只接受有效团子，有云端乐园图鉴时须解锁 3 级', async () => {
  const { call, checks } = mockGameAccount(() => 0);
  const select = (avatarId: string) => call({ action: 'updateProfile', avatarId });
  const original = (await call({ action: 'login' })).profile;
  assert.equal((await select('unknown')).error, 'INVALID_AVATAR');
  assert.equal((await select('sheep')).profile.avatarId, 'sheep', '无云存档时容许已知团子');
  await call({ action: 'writeSave', revision: 0, snapshot: { modified: 1, values: {
    tt_cloud_best_score: '500', tt_garden: JSON.stringify({ best: { shiba: 2, strawberry: 3 } }),
  } } });
  assert.equal((await select('shiba')).error, 'AVATAR_LOCKED');
  assert.equal((await call({ action: 'login' })).profile.avatarId, 'sheep');
  const avatar = 'https://thirdwx.qlogo.cn/avatar/132';
  await call({ action: 'updateProfile', nameSource: 'wechat', nickname: original.nickname, avatar });
  const { profile } = await select('strawberry');
  assert.equal(profile.avatarId, 'strawberry');
  assert.equal(profile.avatar, null);
  assert.equal(profile.nickname, original.nickname);
  assert.equal(checks.length, 1, '单独修改头像无需重新审核昵称');
  assert.equal((await call({ action: 'getGlobalRank' })).rows[0].avatarId, 'strawberry');
  assert.equal(profile.starterAvatarId, original.avatarId);
  assert.equal((await select(original.avatarId)).profile.avatarId, original.avatarId, '初始头像不受乐园等级限制');
  assert.equal((await select('shiba')).error, 'AVATAR_LOCKED');
});

test('旧资料没有初始头像字段时保留现有头像作为初始头像', async () => {
  const { call, profiles } = mockGameAccount(() => 0);
  await call({ action: 'login' });
  const [legacy] = profiles.values();
  delete legacy.starterAvatarId;
  legacy.avatarId = 'rabbit';
  assert.equal(parsePlayerProfile(legacy).starterAvatarId, 'rabbit');
  assert.equal((await call({ action: 'login' })).profile.starterAvatarId, 'rabbit');
  assert.equal((await call({ action: 'updateProfile', avatarId: 'sheep', starterAvatarId: 'cat' })).profile.starterAvatarId, 'rabbit');
  assert.equal(legacy.starterAvatarId, 'rabbit');
});

test('改名验证、内容审核与微信资料降级；成功更新显示在真实全服榜', async () => {
  const { call, setModeration, checks } = mockGameAccount();
  const current = async () => (await call({ action: 'login' })).profile;
  const update = (nickname: unknown, nameSource = 'custom', avatar?: string) => call({
    action: 'updateProfile', nameSource, nickname, avatar, openid: 'forged',
  });
  for (const invalid of ['', ' \n ', '大\u202E团', '团'.repeat(13), 12]) {
    assert.equal(normalizeProfileName(invalid), null);
    assert.equal((await update(invalid)).error, 'INVALID_NAME');
  }
  assert.equal((await update('微信用户', 'wechat')).error, 'WECHAT_PLACEHOLDER');
  assert.equal(checks.length, 0);
  const original = await current();
  for (const [moderation, error] of [['risky', 'NAME_REJECTED'], ['review', 'NAME_REJECTED'],
    ['unavailable', 'MODERATION_UNAVAILABLE'], ['error', 'MODERATION_UNAVAILABLE']]) {
    setModeration(moderation);
    assert.equal((await update('蓝莓松饼')).error, error);
    assert.equal((await current()).nickname, original.nickname);
  }
  setModeration('pass');
  const custom = '今晚追月亮的海盐芝士团子';
  assert.equal(normalizeProfileName(`  ${custom}  `), custom);
  assert.equal((await update(`  ${custom}  `)).profile.nickname, custom);
  assert.equal(checks.at(-1).openid, 'a');
  assert.equal(checks.at(-1).version, 2);
  assert.equal(checks.at(-1).scene, 1);
  assert.equal(checks.at(-1).content, custom);
  assert.equal((await current()).nickname, custom);
  await call({ action: 'writeSave', revision: 0, snapshot: { modified: 1, values: { tt_cloud_best_score: '500' } } });
  const board = await call({ action: 'getGlobalRank' });
  assert.equal(board.rows[0].name, custom);
  assert.equal(board.self.name, custom);
  assert.equal((await update('微信团子', 'wechat', 'https://thirdwx.qlogo.cn.evil/avatar')).profile.avatar, null);
  const avatar = 'https://thirdwx.qlogo.cn/avatar/132';
  assert.equal((await update('微信团子', 'wechat', avatar)).profile.avatar, avatar);
  const random = (await update(undefined, 'random')).profile;
  assert.notEqual(random.nickname, '微信团子');
  assert.equal(random.avatar, avatar);
  assert.notEqual((await update(undefined, 'random')).profile.nickname, random.nickname);
});

test('好友数据只在开放数据域读取；滑动只绘制可见行，关闭后忽略迟到回调', () => {
  let receive: (message: object) => void;
  let deliver: (data: object) => void;
  let painted = 0;
  let clipTop = 0;
  let clipBottom = 0;
  const ranks: number[] = [];
  const ctx = {
    rect(_x: number, y: number, _w: number, h: number) { painted++; clipTop = y; clipBottom = y + h; },
    arcTo(_x1: number, y1: number, _x2: number, y2: number) {
      for (const y of [y1, y2]) assert.ok(y - 0.575 >= clipTop && y + 0.575 <= clipBottom);
    },
    arc() {},
    clearRect() { ranks.length = 0; },
    fillText(text: string) { if (/^\d+$/.test(text)) ranks.push(Number(text)); },
    save() {}, restore() {}, beginPath() {}, moveTo() {}, clip() {}, closePath() {},
    fill() { painted++; }, stroke() {},
    createLinearGradient() { return { addColorStop() {} }; },
  };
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
  receive!({ type: 'simulation', rows: Array.from({ length: 8 }, () => ({ nickname: '模拟好友', level: 1, stars: 0 })) });
  assert.deepEqual(ranks, [1, 2, 3, 4, 5, 6], '模拟榜标题下方只画完整的行');
  painted = 1;
  deliver!({ data });
  assert.equal(painted, 16, '每次渲染一个裁剪区，且仅为 7 个完整行绘制卡片和名次徽章');
  receive!({ type: 'scroll', pixels: -20 });
  assert.equal(painted, 16, '小幅滑动不重绘');
  receive!({ type: 'scroll', pixels: -20 });
  assert.equal(painted, 31, '滑动只重绘当前页');
  assert.deepEqual(ranks, [2, 3, 4, 5, 6, 7, 8]);
  receive!({ type: 'scroll', pixels: -10000 });
  assert.deepEqual(ranks, [94, 95, 96, 97, 98, 99, 100]);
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
    const script = fileURLToPath(prepare);
    execFileSync(process.execPath, [script, project]);
    execFileSync(process.execPath, [script, project]);
    assert.deepEqual(JSON.parse(readFileSync(game, 'utf8')), { deviceOrientation: 'portrait', subpackages, openDataContext: 'open-data-context' });
    assert.deepEqual(JSON.parse(readFileSync(config, 'utf8')), {
      appid: 'fixture', miniprogramRoot: './', cloudfunctionRoot: 'cloudfunctions/',
      packOptions: { ignore: [{ type: 'file', value: 'original' }, { type: 'folder', value: 'cloudfunctions' }] },
    });
    assert.ok(readFileSync(join(project, 'open-data-context/index.js')).equals(readFileSync(openData)));
    for (const id of DOLL_IDS) {
      const png = readFileSync(join(project, `open-data-context/avatars/${id}-normal.png`));
      assert.ok(png.length > 0);
      assert.ok(png.readUInt32BE(16) <= 56 && png.readUInt32BE(20) <= 56, `开放域头像 ${id} 应缩放到 56px 以内`);
    }
    assert.throws(() => readFileSync(join(project, 'open-data-context/avatars/wild-normal.png')), '不应打包非图鉴特殊团子到主包开放域');
    assert.ok(readFileSync(join(project, 'cloudfunctions/gameAccount/index.js')).equals(readFileSync(functions)));
    assert.ok(readFileSync(join(project, 'cloudfunctions/gameAccount/package.json')).equals(readFileSync(functionPackage)));
    assert.ok(readFileSync(join(project, 'cloudfunctions/gameAccount/config.json')).equals(readFileSync(functionConfig)));
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

test('微信好友榜先显示含本人的模拟榜，查询为空或失败时保留或恢复模拟榜', () => {
  let receive: (message: object) => void;
  let handlers: { success(data: object): void; fail(): void };
  const labels: string[] = [];
  const image = { src: '', onload: () => {} };
  const avatars: string[] = [];
  const shapes: string[] = [];
  const ctx = {
    clearRect() { labels.length = shapes.length = 0; },
    save() {}, restore() {}, beginPath() {}, moveTo() {}, rect() {}, clip() {}, closePath() {},
    arcTo() { shapes.push('corner'); },
    arc() { shapes.push('badge'); },
    fill() {}, stroke() {},
    createLinearGradient() { return { addColorStop() {} }; },
    fillText(text: string) { labels.push(text); },
    drawImage(img: typeof image) { avatars.push(img.src); },
  };
  const wx = {
    getSharedCanvas: () => ({ width: 319, height: 514, getContext: () => ctx }),
    onMessage: (cb: typeof receive) => { receive = cb; },
    createImage: () => image,
    getFriendCloudStorage: (cb: typeof handlers) => { handlers = cb; },
  };
  runInNewContext(readFileSync(openData, 'utf8'), { wx });
  const local = { nickname: '我', level: 12, stars: 30, avatarId: 'strawberry' };
  const data = [{ nickname: '真实好友', KVDataList: [{ key: 'tuanzi_progress_v1', value: '{"level":15,"stars":42}' }] }];
  receive!({ type: 'show', rows: [local] });
  assert.ok(labels.includes('本地模拟榜'));
  assert.ok(labels.includes('我'));
  assert.ok(labels.includes('第 12 关 · ★ 30'));
  assert.deepEqual(shapes, ['corner', 'corner', 'corner', 'corner', 'badge']);
  image.onload();
  assert.equal(avatars.at(-1), 'open-data-context/avatars/strawberry-normal.png');
  handlers!.success({ data });
  assert.ok(labels.includes('真实好友'));
  assert.deepEqual(shapes, ['corner', 'corner', 'corner', 'corner', 'badge']);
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

test('云存档已建立但尚无乐园图鉴时，云函数拒绝切换到非初始团子头像', async () => {
  const { call } = mockGameAccount(() => 0);
  const original = (await call({ action: 'login' })).profile;
  await call({ action: 'writeSave', revision: 0, snapshot: { modified: 1, values: { tt_cloud_best_score: '120' } } });
  const locked = await call({ action: 'updateProfile', avatarId: 'strawberry' });
  assert.equal(locked.error, 'AVATAR_LOCKED');
  const starter = await call({ action: 'updateProfile', avatarId: original.starterAvatarId });
  assert.equal(starter.profile.avatarId, original.starterAvatarId);
});

test('开放域真实好友榜支持圆形微信头像与本人行高亮，发布脚本强制关闭 showFPS 与 INFO 日志', async () => {
  let receive!: (message: object) => void;
  let deliver!: (data: object) => void;
  const stops: string[] = [];
  const drawnAvatars: string[] = [];
  let clipArcs = 0;
  const images: Array<{ src: string; onload?: () => void }> = [];
  const ctx = {
    clearRect() { stops.length = 0; drawnAvatars.length = 0; clipArcs = 0; },
    save() {}, restore() {}, beginPath() {}, moveTo() {}, rect() {}, clip() {}, closePath() {},
    arcTo() {},
    arc(_x: number, _y: number, r: number) { if (r === 17) clipArcs++; },
    fill() {}, stroke() {}, fillText() {},
    createLinearGradient() { return { addColorStop(_t: number, c: string) { stops.push(c); } }; },
    drawImage(img: { src: string }) { drawnAvatars.push(img.src); },
  };
  const wx = {
    getSharedCanvas: () => ({ width: 313, height: 381, getContext: () => ctx }),
    onMessage: (cb: typeof receive) => { receive = cb; },
    createImage: () => { const img = { src: '', onload: undefined as (() => void) | undefined }; images.push(img); return img; },
    getUserInfo: ({ success }: { success: (res: object) => void }) => {
      success({ data: [{ openId: 'oid-me', nickName: '微信本人' }] });
    },
    getFriendCloudStorage: ({ success }: { success: typeof deliver }) => { deliver = success; },
  };
  runInNewContext(readFileSync(openData, 'utf8'), { wx });
  receive({ type: 'show', selfName: '我', rows: [] });
  deliver({
    data: [
      { openid: 'oid-other', nickname: '好友A', avatarUrl: 'https://thirdwx.qlogo.cn/a.png', KVDataList: [{ key: 'tuanzi_progress_v1', value: '{"level":18,"stars":50}' }] },
      { openid: 'oid-me', nickname: '微信本人', avatarUrl: 'https://thirdwx.qlogo.cn/me.png', KVDataList: [{ key: 'tuanzi_progress_v1', value: '{"level":12,"stars":30}' }] },
    ],
  });
  assert.ok(stops.includes('#BFE5DE'), '真实好友榜应通过 openId 高亮本人卡片');
  for (const img of images) img.onload?.();
  assert.equal(clipArcs, 2, '真实好友微信头像应走 17px 圆形裁剪绘制');
  assert.deepEqual(drawnAvatars, ['https://thirdwx.qlogo.cn/a.png', 'https://thirdwx.qlogo.cn/me.png']);

  // 验证 wechat-release.js patchApplicationRelease 兼容未压缩和 Terser 压缩后的 application.js
  const { patchApplicationRelease } = await import('../tools/wechat-release.js');
  const tmp = mkdtempSync(join(tmpdir(), 'tuanzi-appjs-'));
  try {
    const appPath = join(tmp, 'application.js');
    writeFileSync(appPath, 'this.showFPS = true; cc.game.init({ debugMode: cc.DebugMode.INFO });', 'utf8');
    patchApplicationRelease(tmp);
    const patched1 = readFileSync(appPath, 'utf8');
    assert.ok(patched1.includes('this.showFPS = false') && patched1.includes('cc.DebugMode.ERROR'));

    writeFileSync(appPath, 'this.showFPS=!0,n.game.init({debugMode:n.DebugMode.INFO});', 'utf8');
    patchApplicationRelease(tmp);
    const patched2 = readFileSync(appPath, 'utf8');
    assert.ok(patched2.includes('this.showFPS=false') && patched2.includes('n.DebugMode.ERROR'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
