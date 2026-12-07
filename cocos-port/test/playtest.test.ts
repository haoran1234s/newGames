import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPlay, summarize, resolveButtonPoint } from '../tools/playtest.js';

const doll = (typeId: string, y: number, x = 150) => ({
  state: 'pond', typeId, type: { kind: 'doll' }, x, y, r: 18,
});

function game() {
  return {
    scene: 'play', levelIdx: 0, timeLeft: 30, clearT: 0, crisisT: 0, paused: false,
    claw: { state: 'SWING', x: 150, y: 142, swingAge: 0 },
    aimAssist: () => null as number | null,
    isLit: () => true, inFog: () => false,
    items: [doll('cat', 270)], tray: [] as ReturnType<typeof doll>[],
  };
}

test('browser bot follows aim assist and rejects a nearer obstruction', () => {
  const g = game();
  const rock = { ...doll('rock', 240, 190), type: { kind: 'rock' } };
  g.items.push(rock, doll('cat', 300, 190));
  assert.equal(readPlay(g, {}).drop, true);
  g.aimAssist = () => 190;
  assert.equal(readPlay(g, {}).drop, undefined);
});

test('browser bot avoids new sets in a crowded tray but completes existing sets', () => {
  const g = game();
  g.tray = [doll('pig', 0), doll('pig', 0), doll('shiba', 0), doll('shiba', 0)];
  assert.equal(readPlay(g, {}).drop, undefined);
  g.items = [doll('pig', 270)];
  assert.equal(readPlay(g, {}).drop, true);
  g.claw.state = 'RISE';
  assert.equal(readPlay(g, {}).drop, undefined);
  g.claw.state = 'SWING';
  g.paused = true;
  assert.equal(readPlay(g, {}).drop, undefined);
});

test('pass rates cover all eight levels and exclude browser errors from played rounds', () => {
  const levels = summarize([
    { level: 1, outcome: 'win' }, { level: 1, outcome: 'fail' }, { level: 1, outcome: 'error' },
    { level: 8, outcome: 'win' },
  ]);
  assert.equal(levels.length, 8);
  assert.deepEqual(levels[0], { level: 1, wins: 1, losses: 1, errors: 1, played: 2, passRate: 0.5 });
  assert.equal(levels[1].passRate, null);
  assert.equal(levels[7].passRate, 1);
});

test('resolveButtonPoint 优先读取语义按钮中心，缺失时回退给定设计坐标', () => {
  const snap = {
    scene: 'menu',
    buttons: {
      start: { x: 80, y: 420, w: 215, h: 64, cx: 187.5, cy: 452 },
    },
  };
  assert.deepEqual(resolveButtonPoint(snap, 'start', { x: 1, y: 2 }), { x: 187.5, y: 452 });
  assert.deepEqual(resolveButtonPoint(snap, 'missing', { x: 123, y: 554 }), { x: 123, y: 554 });
  assert.deepEqual(resolveButtonPoint(null, 'start', { x: 187.5, y: 457 }), { x: 187.5, y: 457 });
});
