import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameClubEntry, type ClubHost } from '../assets/scripts/view/game-club.ts';

const colors = { fill: '#FFFFFF', border: '#000000', text: '#111111' };
const rect = { x: 283, y: 633, w: 73, h: 22 };
const screen = { width: 390, height: 844, scale: 1.04, designW: 375, designH: 667 };

test('游戏圈按钮：位置不变只建一次，离开首页销毁，回来重建', () => {
  const styles: Record<string, string | number>[] = [];
  let destroyed = 0;
  const host: ClubHost = {
    createGameClubButton: options => { styles.push(options.style); return { destroy: () => { destroyed++; } }; },
  };
  const entry = new GameClubEntry(() => host, colors);

  entry.sync(rect, screen);
  entry.sync(rect, screen);
  assert.equal(styles.length, 1);
  assert.equal(styles[0].left, 283 * 1.04);
  assert.equal(styles[0].top, (844 - 667 * 1.04) / 2 + 633 * 1.04);

  entry.sync(null, screen);
  assert.equal(destroyed, 1);
  entry.sync(rect, screen);
  assert.equal(styles.length, 2);
});

test('游戏圈按钮：非微信环境忽略，创建抛错不逐帧重试', () => {
  new GameClubEntry(() => undefined, colors).sync(rect, screen);
  let calls = 0;
  const entry = new GameClubEntry(() => ({ createGameClubButton: () => { calls++; throw new Error('unsupported'); } }), colors);
  entry.sync(rect, screen);
  entry.sync(rect, screen);
  assert.equal(calls, 1);
});
