import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import type { WheelInvite } from '../assets/scripts/view/share-card.ts';

const hook = registerHooks({
  resolve(id, context, next) {
    if (id === 'cc') return {
      url: 'data:text/javascript,export class Color { static fromHEX() {} clone() { return this; } } export class Vec3 {}',
      shortCircuit: true,
    };
    return next(id.startsWith('.') && !id.endsWith('.ts') ? id + '.ts' : id, context);
  },
  load(url, context, next) {
    if (url.endsWith('/view/share-card.ts')) return {
      format: 'module', shortCircuit: true,
      source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }),
    };
    return next(url, context);
  },
});
const { ShareCards, wheelCard, listenWheelInvites } = await import('../assets/scripts/view/share-card.ts')
  .finally(() => hook.deregister());
const challenge = { day: '2028-02-29', moves: 3 };
const card = wheelCard(challenge);
const query = 'wheelDay=2028-02-29&wheelMoves=3';
type Message = { title: string; imageUrl?: string; query?: string };

function fakeCanvas(labels: string[]) {
  const ctx = new Proxy({
    fillText: (text: string) => labels.push(text),
    measureText: (text: string) => ({ width: text.length * 14 }),
    createLinearGradient: () => ({ addColorStop() {} }),
  }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  return { width: 0, height: 0, getContext: () => ctx };
}

test('摩天轮同游只分享题目日期和通关步数，菜单、主动分享、图片失效回退均保留邀请', () => {
  const sent: Message[] = [], labels: string[] = [];
  const canvas = { ...fakeCanvas(labels), toTempFilePathSync: () => 'wxfile://result.png' };
  let menu: (() => Message) | undefined;
  const shares = new ShareCards({ wx: {
    onShareAppMessage: callback => { menu = callback; },
    shareAppMessage: message => {
      if (message.imageUrl && sent.length) throw new Error('expired');
      sent.push(message);
    },
    createOffscreenCanvas: () => canvas,
  } });
  shares.attachMenu(() => card);
  assert.equal(sent.length, 0);
  assert.deepEqual(menu?.(), { title: card.title, imageUrl: 'wxfile://result.png', query });
  assert.equal(sent.length, 0);
  assert.match(card.title, /摩天轮同游.*3 步排好了座位/);
  assert.equal(shares.share(card), true);
  assert.deepEqual(sent[0], menu?.());
  assert.deepEqual([canvas.width, canvas.height], [500, 400]);
  assert.ok(labels.includes('3 步') && labels.some(t => t.includes(challenge.day) && t.includes('团子乐园')));
  assert.ok(!labels.some(t => /抓中|分数|钩爪/.test(t)));
  shares.share(card);
  assert.deepEqual(sent[1], { title: card.title, query });
  shares.share({ ...card, wheel: undefined });
  assert.deepEqual(sent[2], { title: card.title });
});

test('异步导图失败和纯文字分享保留邀请，其他平台不传微信参数', () => {
  const sent: Message[] = [];
  const shares = new ShareCards({ wx: {
    createCanvas: () => ({ ...fakeCanvas([]), toTempFilePath: options => options.fail() }),
    shareAppMessage: message => sent.push(message),
  } });
  shares.share(card);
  const plain = new ShareCards({ wx: { shareAppMessage: message => sent.push(message) } });
  plain.share(card);
  new ShareCards({ tt: { shareAppMessage: message => sent.push(message) } }).share(card);
  assert.deepEqual(sent, [{ title: card.title, query }, { title: card.title, query }, { title: card.title }]);
});

test('冷启动和前台事件收到合法邀请，拒绝越界步数、非法日期和多值，退出后不再回调', () => {
  type Listener = (options: { query?: Record<string, unknown> }) => void;
  const host = globalThis as { wx?: unknown }, previous = host.wx;
  const received: WheelInvite[] = [];
  let show!: Listener, removed = 0;
  host.wx = {
    getLaunchOptionsSync: () => ({ query: Object.fromEntries(query.split('&').map(p => p.split('='))) }),
    onShow: (listener: Listener) => { show = listener; },
    offShow: (listener: Listener) => { assert.equal(listener, show); removed++; },
  };
  try {
    const dispose = listenWheelInvites(invite => received.push(invite));
    show({});
    for (const wheelDay of ['2027-02-29', '2028-2-29', '2028-09-31', '2028-01-01&x=1', [], null]) {
      show({ query: { wheelDay, wheelMoves: '1' } });
    }
    for (const wheelMoves of ['0', '1000000', '-1', '01', '2.4', '1e0', ' 2', ['1'], null, undefined]) {
      show({ query: { wheelDay: challenge.day, wheelMoves } });
    }
    for (const wheelMoves of ['1', '999999']) show({ query: { wheelDay: challenge.day, wheelMoves, name: '不透传' } });
    dispose(); dispose();
    show({ query: { wheelDay: challenge.day, wheelMoves: '4' } });
    assert.equal(removed, 1);
    assert.deepEqual(received, [challenge, { ...challenge, moves: 1 }, { ...challenge, moves: 999999 }]);
  } finally {
    if (previous === undefined) delete host.wx;
    else host.wx = previous;
  }
});

test('串门邀请只从合法卡片读取，分享不携带账号、快照或摩天轮成绩', () => {
  const token = 'abc123456789abcdef0123456789abcd';
  const host = globalThis as { wx?: unknown }, prior = host.wx;
  const received: string[] = [], sent: Message[] = [];
  let show!: (options: { query?: Record<string, unknown> }) => void;
  host.wx = {
    getLaunchOptionsSync: () => ({ query: { islandVisit: token } }),
    onShow: (callback: typeof show) => { show = callback; },
  };
  try {
    const stop = listenWheelInvites(() => assert.fail('串门不应触发同游'), id => received.push(id));
    for (const id of [null, [], 123, 'x'.repeat(32), token + '&extra=1', token.slice(1)]) show({ query: { islandVisit: id } });
    show({ query: { islandVisit: token, wheelDay: challenge.day, wheelMoves: '2' } });
    stop(); show({ query: { islandVisit: token } });
    assert.deepEqual(received, [token, token]);
    const invitation = { ...card, visitToken: token, title: '来串门' };
    const shares = new ShareCards({ wx: { shareAppMessage: message => sent.push(message) } });
    shares.share(invitation);
    assert.deepEqual(sent, [{ title: '来串门', query: 'islandVisit=' + token }]);
  } finally {
    if (prior === undefined) delete host.wx;
    else host.wx = prior;
  }
});

test('网页导出带玩法入口、日期和战绩的图片', () => {
  const labels: string[] = [];
  let clicked = false;
  const link = { click() { clicked = true; }, download: '', href: '' };
  const canvas = { ...fakeCanvas(labels), toDataURL: () => 'data:image/png;base64,' };
  const document = { createElement: (tag: string) => tag === 'canvas' ? canvas : link } as unknown as Document;
  assert.equal(new ShareCards({ document }).share(card), 'saved');
  assert.ok(clicked && link.download.endsWith('.png'));
  assert.ok(labels.includes(card.value) && labels.includes(card.detail));
});
