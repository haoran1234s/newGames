import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cases, critical, simulate } from '../tools/audio-playtest-timeline.mjs';
import { analyze } from '../tools/audio-playtest-metrics.mjs';

test('固定种子走真实放钩和结算流程，定时器与冷却可重现', () => {
  const game = simulate(1, 1);
  assert.deepEqual(game, simulate(1, 1));
  assert.equal(game.scene, 'win');
  for (const name of ['drop', 'reel', 'eliminate', 'clear', 'bonusTick', 'win', 'starPop']) {
    assert.ok(game.events.some(e => e.name === name && e.played), name);
  }
  assert.ok(game.voices.length > 0);
  assert.ok(game.frames.at(-1).levels.every(n => n === 0));
});

test('50ms 窗口按真正重叠的层数计数，不能把先后播放当作同时发声', () => {
  const events = [0, .025, .026].map(t => ({ name: 'tap', played: true, t, level: 1,
    notes: [{ f0: 440, vol: .2, dur: .02 }] }));
  const stats = analyze({ events, duration: .05, frames: [], musicStart: 1 });
  assert.equal(stats.max, 2);
  assert.deepEqual(stats.hist, { 2: 1 });
  assert.equal(stats.collisions.length, 1);
});

for (const params of cases) {
  const [level] = params;
  test(`L${level}：含完整尾音最多四层，关键音全部送出，不撞同音`, () => {
    const game = simulate(...params);
    assert.equal(game.scene, 'win');
    assert.ok(game.duration - game.settled >= 3);
    for (const name of critical) {
      const events = game.events.filter(e => e.name === name);
      if (name === 'starPop') assert.equal(events.length, game.stars);
      else if (name !== 'feverOn' || game.frames.some(f => f.state === 'fever')) assert.ok(events.length, name);
      for (const e of events) assert.ok(e.played && e.clip?.cut == null && e.notes.length, `${name} @${e.t}`);
    }
    assert.ok(game.events.filter(e => e.name === 'progressHit').every(e => e.played));
    const layers = analyze(game, true);
    assert.ok(layers.max <= 4, JSON.stringify(layers.peaks[0]));
    assert.deepEqual(analyze(game).collisions, []);
  });
}

test('狂热、倒计时七响与压哨胜利；关键让位覆盖短音与人声，不吞过关星星', () => {
  const game = simulate(...cases.at(-1));
  for (const state of ['fever', 'urgent', 'end']) assert.ok(game.frames.some(f => f.state === state));
  assert.deepEqual(game.events.filter(e => e.name === 'tick' && e.played && e.arg <= 7).map(e => e.arg), [7, 6, 5, 4, 3, 2, 1]);
  for (const name of critical) assert.ok(game.events.some(e => e.name === name && e.played), name);
  assert.equal(game.events.filter(e => e.played && e.name === 'starPop').length, game.stars);
  for (const e of game.events.filter(e => e.name === 'eliminate' || e.name === 'feverOn')) {
    // Renderer.update 可在推子更新之后才发出消除，不能让拍头漏过一整帧。
    const onset = game.frames.find(f => Math.abs(f.t - e.t) < 1e-6);
    assert.ok(onset && onset.levels.every(x => x <= .1), `起音让位 @${e.t}`);
    const frames = game.frames.filter(f => f.t >= e.t + .10 && f.t < e.t + .32);
    assert.ok(frames.length > 10);
    assert.ok(frames.every(f => f.levels[0] < f.mix[0] * .25), `${e.name} @${e.t}`);
  }
});
