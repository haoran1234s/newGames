import test from 'node:test';
import assert from 'node:assert/strict';
import { ClawGame, MemoryStorage, seededRandom, GUESTS, CONFIG } from '../assets/scripts/core/game-core.ts';
import type { PondItem } from '../assets/scripts/core/game-core.ts';

const start = (idx: number) => {
  const g = new ClawGame({ random: seededRandom(7), storage: new MemoryStorage() });
  g.startLevel(idx);
  return g;
};
/** 把三只指定款式的团子直接放进槽位并消除 */
const serve = (g: ClawGame, id: string) => {
  const picks = g.items.filter(it => it.state === 'pond' && it.typeId === id).slice(0, 3);
  picks.forEach((it, i) => { g.tray[i] = it; it.state = 'tray'; });
  g.eliminate([0, 1, 2], 100);
};

test('订单客人只在原型关出现，两位要不同的团子', () => {
  assert.equal(start(0).guests.length, 0);
  const g = start(GUESTS.levels[0]);
  assert.equal(g.guests.length, 2);
  assert.notEqual(g.guests[0].id, g.guests[1].id);
});

test('凑齐客人要的团子拿到对应奖励，隔一会换下一批', () => {
  const g = start(GUESTS.levels[0]);
  const guest = g.guests.find(x => x.reward === 'time')!;
  const before = g.timeLeft;
  serve(g, guest.id);
  assert.equal(g.timeLeft, before + GUESTS.time);
  assert.equal(g.guests.length, 0);
  for (let i = 0; i < (GUESTS.gap + 1) * 60; i++) g.step(1 / 60);
  assert.equal(g.guests.length, 2);
});

test('彩虹奖励往池塘里多放一只万能团子', () => {
  const g = start(GUESTS.levels[0]);
  const guest = g.guests.find(x => x.reward === 'wild')!;
  const wilds = () => g.items.filter(it => it.typeId === 'wild').length;
  const before = wilds();
  serve(g, guest.id);
  assert.equal(wilds(), before + 1);
});

test('退回奖励把单张团子放回池塘，不丢团子', () => {
  const g = start(GUESTS.levels[0]);
  g.guests = [{ id: g.guests[0].id, reward: 'back' }];
  const others = g.items.filter(it => it.type.kind === 'doll' && it.typeId !== g.guests[0].id);
  const single = others[0] as PondItem;
  g.tray[CONFIG.traySlots - 1] = single; single.state = 'tray';
  const total = g.items.length;
  serve(g, g.guests[0].id);
  assert.equal(g.tray[CONFIG.traySlots - 1], null);
  assert.equal(single.state, 'falling');
  assert.equal(g.items.length, total - 3);
});

test('客人等太久会离开', () => {
  const g = start(GUESTS.levels[0]);
  for (let i = 0; i < (GUESTS.patience + 1) * 60; i++) g.step(1 / 60);
  assert.equal(g.guests.length, 0);
});
