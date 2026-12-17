import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RewardedVideo } from '../assets/scripts/core/rewarded-video.ts';

type CloseListener = (result?: { isEnded?: boolean }) => void;

function setup() {
  const closes = new Set<CloseListener>();
  const errors = new Set<() => void>();
  const calls: string[] = [];
  const ad = {
    onClose(fn: CloseListener) { closes.add(fn); },
    offClose(fn: CloseListener) { closes.delete(fn); },
    onError(fn: () => void) { errors.add(fn); },
    offError(fn: () => void) { errors.delete(fn); },
    async show() { calls.push('show'); },
    async load() { calls.push('load'); },
    destroy() { calls.push('destroy'); },
  };
  const video = new RewardedVideo('test', {
    createRewardedVideoAd({ adUnitId, disableFallbackSharePage }) {
      calls.push('create');
      assert.equal(adUnitId, 'test');
      assert.equal(disableFallbackSharePage, true);
      return ad;
    },
  });
  return { ad, video, closes, errors, calls };
}

test('仅留空广告位为演示，配置后缺少平台能力或创建异常都失败', async () => {
  const demo = new RewardedVideo('  ', {});
  assert.equal(demo.demo, true);
  assert.equal(await demo.show(), 'demo');
  assert.equal(await new RewardedVideo('test', {}).show(), 'failed');
  const video = new RewardedVideo('test', { createRewardedVideoAd() { throw new Error('创建失败'); } });
  assert.equal(video.demo, false);
  assert.equal(await video.show(), 'failed');
});

test('演示模式也过滤同一次操作的重复请求，退出时不结算', async () => {
  const demo = new RewardedVideo('', {});
  const first = demo.show();
  assert.equal(await demo.show(), 'failed');
  assert.equal(await first, 'demo');
  const next = demo.show();
  demo.dispose();
  assert.equal(await next, 'cancelled');
});

test('只有明确完整观看才成功，重复点击、历史回调、提前关闭均不能重复发奖', async () => {
  const { video, closes, errors, calls } = setup();
  const first = video.show();
  assert.equal(await video.show(), 'failed');
  const [oldClose] = closes;
  oldClose({ isEnded: true });
  assert.equal(await first, 'completed');
  assert.equal(closes.size + errors.size, 0);
  const second = video.show();
  oldClose({ isEnded: true });
  closes.forEach(close => close({ isEnded: false }));
  assert.equal(await second, 'cancelled');
  const third = video.show();
  closes.forEach(close => close());
  assert.equal(await third, 'cancelled');
  assert.equal(closes.size + errors.size, 0);
  video.dispose();
  video.dispose();
  assert.deepEqual(calls, ['create', 'show', 'show', 'show', 'destroy']);
});

test('首次展示失败，重新拉取一次再展示，等关闭回调才发奖', async () => {
  const { ad, video, closes, calls } = setup();
  ad.show = async () => {
    calls.push('show');
    if (!calls.includes('load')) throw new Error('未拉取');
    closes.forEach(close => close({ isEnded: true }));
  };
  assert.equal(await video.show(), 'completed');
  assert.deepEqual(calls, ['create', 'show', 'load', 'show']);
  video.dispose();
});

test('重试拉取失败或视频报错不发奖，移除原监听并允许下次尝试', async () => {
  const { ad, video, closes, errors } = setup();
  const show = ad.show;
  ad.show = async () => { throw new Error('展示失败'); };
  ad.load = async () => { throw new Error('拉取失败'); };
  assert.equal(await video.show(), 'failed');
  assert.equal(closes.size + errors.size, 0);
  ad.show = show;
  const next = video.show();
  const [stale] = closes;
  errors.forEach(fail => fail());
  stale({ isEnded: true });
  assert.equal(await next, 'failed');
  assert.equal(closes.size + errors.size, 0);
  video.dispose();
});

test('退出场景时立刻取消，迟到的加载结果不能重新展示', async () => {
  const { ad, video, closes, errors, calls } = setup();
  ad.show = async () => { calls.push('show'); throw new Error('未拉取'); };
  let loaded!: () => void;
  ad.load = () => new Promise<void>(resolve => { loaded = resolve; });
  const result = video.show();
  await Promise.resolve();
  video.dispose();
  loaded();
  assert.equal(await result, 'cancelled');
  assert.equal(await video.show(), 'failed');
  assert.equal(closes.size + errors.size, 0);
  assert.deepEqual(calls, ['create', 'show', 'destroy']);
});
