import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cases, critical, previewWin, simulate } from '../tools/audio-playtest-timeline.mjs';
import { analyze } from '../tools/audio-playtest-metrics.mjs';

test('固定种子走真实放钩和结算流程，定时器与冷却可重现', () => {
  const game = simulate(1, 1);
  assert.deepEqual(game, simulate(1, 1));
  assert.equal(game.scene, 'win');
  for (const name of ['drop', 'reel', 'eliminate', 'clear', 'bonusTick', 'win', 'starPop']) {
    assert.ok(game.events.some(e => e.name === name && e.played), name);
  }
  assert.ok(game.voices.length > 0);
  assert.ok(game.events.filter(e => e.played).every(e => e.clip), '微信使用录音路径');
});

test('结算试听：20–120 帧均不超过三轨，礼炮与星星分开，四声飞币不丢', () => {
  for (const fps of [20, 30, 60, 120]) for (const stars of [1, 3]) {
    const log = previewWin(stars, fps);
    const names = log.events.map(e => e.name);
    assert.deepEqual(names, ['win', 'winDoll', 'winConfetti', ...Array(stars).fill('starPop'),
      ...Array(4).fill('winCoin'), ...(stars === 3 ? ['piggy', 'winBadge'] : ['winCash'])]);
    assert.ok(log.maxVoices <= 3, `${fps}fps / ${stars}星`);
    assert.ok(log.events.every(e => e.played && e.clip.cut == null));
    assert.deepEqual(analyze(log).collisions, []);
  }
});

test('50ms 窗口按真正重叠的层数计数，不能把先后播放当作同时发声', () => {
  const events = [0, .025, .026].map(t => ({ name: 'tap', played: true, t, level: 1,
    notes: [{ f0: 440, vol: .2, dur: .02 }] }));
  const stats = analyze({ events, duration: .05, frames: [] });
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
    const result = game.events.filter(e => e.t >= game.settled - .001);
    assert.equal(result.filter(e => e.name === 'win').length, 1);
    const fanfare = result.find(e => e.name === 'win').clip;
    assert.equal(fanfare.key, 'hits/victory');
    assert.ok(fanfare.end - fanfare.t >= .75 && fanfare.end - fanfare.t < .96);
    const cannon = result.find(e => e.name === 'winConfetti').clip;
    assert.ok(cannon.end - cannon.t > .1 && cannon.end - cannon.t < .2);
    assert.equal(result.filter(e => e.name === 'winCoin' && e.played).length, 4);
    assert.ok(result.every(e => e.played && e.clip.cut == null && e.clip.end <= game.duration));
    assert.ok(analyze({ events: result, duration: game.duration }, true).max <= 3);
    for (const name of critical) {
      const events = game.events.filter(e => e.name === name);
      if (name === 'starPop') assert.equal(events.length, game.stars);
      else if (name !== 'feverOn' || game.frames.some(f => f.state === 'fever')) assert.ok(events.length, name);
      for (const e of events) assert.ok(e.played && e.clip?.cut == null && e.notes.length, `${name} @${e.t}`);
    }
    assert.ok(game.events.filter(e => e.name === 'progressHit').every(e => e.played));
    assert.ok(game.maxVoices <= 6, '含人声在内不超过六轨');
    const layers = analyze(game, true);
    assert.ok(layers.max <= 4, JSON.stringify(layers.peaks[0]));
    assert.deepEqual(analyze(game).collisions, []);
  });
}

test('狂热、倒计时七响与压哨胜利；人声不被切断，不吞过关星星', () => {
  const game = simulate(...cases.at(-1));
  for (const state of ['fever', 'urgent', 'end']) assert.ok(game.frames.some(f => f.state === state));
  assert.deepEqual(game.events.filter(e => e.name === 'tick' && e.played && e.arg <= 7).map(e => e.arg), [7, 6, 5, 4, 3, 2, 1]);
  for (const name of critical) assert.ok(game.events.some(e => e.name === name && e.played), name);
  assert.equal(game.events.filter(e => e.played && e.name === 'starPop').length, game.stars);
  assert.ok(game.voices.every(rec => rec.cut == null));
});
