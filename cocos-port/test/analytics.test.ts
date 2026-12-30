import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTracker } from '../assets/scripts/core/analytics.ts';
import type { TrackData, TrackEvent } from '../assets/scripts/core/analytics.ts';
import { ClawGame } from '../assets/scripts/core/game-core.ts';

function setup() {
  const log: [TrackEvent, TrackData][] = [];
  const game = new ClawGame({ random: () => 0.5, track: (e, d) => log.push([e, d]) });
  return { game, log };
}

test('没有 reportEvent 或上报抛错都不影响游戏', () => {
  createTracker({})('share', {});
  createTracker({ reportEvent() { throw new Error('x'); } })('share', {});
  const sent: unknown[] = [];
  createTracker({ reportEvent: (id, data) => sent.push([id, data]) })('share', { a: 1 });
  assert.deepEqual(sent, [['share', { a: 1 }]]);
});

test('开局和超时失败各上报一次，用时不含暂停', () => {
  const { game, log } = setup();
  game.startLevel(1);
  assert.equal(log[0][0], 'level_start');
  assert.equal(log[0][1].level, 2);
  game.update(1);
  game.pause();
  game.update(30);
  game.resume();
  game.timeLeft = 0.5;
  game.update(1);
  game.update(1);
  const ends = log.filter(([e]) => e === 'level_end');
  assert.equal(ends.length, 1);
  assert.deepEqual([ends[0][1].result, ends[0][1].reason, ends[0][1].sec], ['fail', 'time', 2]);
  assert.equal(game.revive(), true);
  assert.equal(log.at(-1)?.[0], 'revive');
  assert.equal(log.at(-1)?.[1].reason, 'time');
});

test('中途重开记为 quit，并带上被放弃的关卡号', () => {
  const { game, log } = setup();
  game.startLevel(2);
  game.startLevel(3);
  assert.deepEqual(log.map(([e, d]) => [e, d.level, d.result]), [
    ['level_start', 3, undefined], ['level_end', 3, 'quit'], ['level_start', 4, undefined],
  ]);
});
