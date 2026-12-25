import test from 'node:test';
import assert from 'node:assert/strict';
import { Sfx, effectLevel, grabPitch, type SoundName } from '../assets/scripts/view/audio.ts';

// 在 WebAudio 节点边界记录乐谱，保留真实的事件分派、音阶、包络与声部编排。
type Note = { f0: number; f1?: number; when: number; dur: number; vol: number; attack?: number };
function score(name: SoundName, arg = 0) {
  const tones: Note[] = [], noises: Note[] = [];
  const sfx = new Sfx(undefined, undefined, true);
  Object.assign(sfx, {
    ac: { state: 'running' }, master: {},
    tone: (note: Note) => tones.push({ ...note, when: note.when ?? 0 }),
    noise: (note: Note) => noises.push({ ...note, when: note.when ?? 0 }),
  });
  sfx.play(name, arg);
  return { tones, noises };
}

const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760];
test('连抓主音与回退播速同走 C D E G A；精准三连和五连另有奖励尾音', () => {
  for (let i = 0; i < 5; ++i) {
    assert.ok(Math.abs(grabPitch(i + 1) * scale[0] - scale[i]) < .1);
    const { tones } = score('grab', i + 1);
    assert.ok(tones.some(n => n.f0 === scale[i] && n.when < .06));
  }
  assert.equal(grabPitch(9), grabPitch(5));
  for (const [special, base] of [[6, 3], [7, 5]]) {
    const notes = score('grab', special).tones;
    assert.ok(notes.some(n => n.f0 === scale[base - 1] && n.when < .06));
    assert.ok(notes.some(n => n.when > .15 && n.f0 > scale[base - 1]));
  }
});

test('闭爪先有短促咬合，精准再添高铃；棘轮越重越沉，落槽先沉后弹', () => {
  const pinch = score('clamp'), precise = score('clamp', 1);
  assert.ok(pinch.noises.some(n => n.when === 0 && n.dur < .04));
  assert.ok(precise.tones.some(n => n.when > .04 && n.f0 > Math.max(...pinch.tones.map(t => t.f0))));
  const light = score('reel', .5), heavy = score('reel', 3);
  assert.ok(light.tones[0].f0 > heavy.tones[0].f0 && heavy.tones[0].dur > light.tones[0].dur);
  const land = score('deposit').tones;
  assert.ok(land.some(n => n.when === 0 && n.f1! < 260));
  assert.ok(land.some(n => n.when > .03 && n.f0 > 500));
  assert.ok(effectLevel('deposit', 1) < effectLevel('deposit', 0));
});

test('十阶消除：每阶有点击与带二次谐波的冲击，主音升阶不挤成同音，高连击有回落尾音', () => {
  const layers = scale.map((root, i) => {
    const { tones, noises } = score('eliminate', i + 1);
    assert.ok(noises.some(n => n.when === 0 && n.attack! <= .003));
    const bass = tones.find(n => n.when < .01 && n.f0 < 250 && n.f1! < 120);
    assert.ok(bass && tones.some(n => n.when === bass.when && n.f0 === bass.f0 * 2 && n.f1 === bass.f1! * 2));
    assert.ok(tones.some(n => n.when < .04 && n.f0 === root));
    if (i >= 4) assert.ok(tones.some(n => n.when >= .25 && n.f0 < root * 2));
    return tones.length + noises.length;
  });
  for (let i = 1; i < 6; ++i) assert.ok(layers[i] > layers[i - 1]);
  assert.deepEqual(score('eliminate', 100), score('eliminate', 10));
});

test('狂热先上扫再冲击；三星主音阶梯上扬，第三颗有额外闪光', () => {
  const fever = score('feverOn');
  const riser = fever.noises.find(n => n.f1! > n.f0 && n.attack! >= .12);
  assert.ok(riser && fever.tones.some(n => n.f0 < 200 && n.when >= riser.attack!));
  const stars = [0, 1, 2].map(i => score('starPop', i));
  assert.ok(stars[2].tones.length > stars[1].tones.length);
  const shimmer = stars.map(({ tones }) => tones.find(n => n.f0 === tones[0].f0 * 2)!.vol);
  assert.ok(shimmer[0] < shimmer[1] && shimmer[1] < shimmer[2]);
  assert.ok(stars[2].tones[0].f0 > stars[1].tones[0].f0 && stars[1].tones[0].f0 > stars[0].tones[0].f0);
});

test('最后十秒沿五声音阶升调，末三秒双响；计分铃不倒退、不盖住星星', () => {
  for (let i = 0; i < 10; i++) {
    const { tones } = score('tick', 10 - i);
    assert.equal(tones[0].f0, scale[i]);
    assert.equal(tones.some(t => t.when >= .09), i >= 7);
  }
  const bonus = Array.from({ length: 25 }, (_, i) => score('bonusTick', i).tones[0].f0);
  assert.ok(bonus.every((f, i) => scale.includes(f) && (!i || f >= bonus[i - 1])));
  assert.ok(bonus[24] > bonus[0]);
  assert.ok(effectLevel('bonusTick', 0) < effectLevel('starPop', 0));
});

test('专用录音和同参数合成录音同源；精准、连抓奖励不是基础音的副本', async () => {
  const { readFileSync } = await import('node:fs');
  const clip = (name: string) => readFileSync(new URL(`../assets/game-art/audio/${name}.mp3`, import.meta.url));
  for (const [hit, source] of [['pinch', 'clamp'], ['lift-1', 'grab'], ['land', 'deposit'], ['victory', 'win']]) {
    assert.ok(clip('hits/' + hit).equals(clip('sfx/' + source)), hit);
  }
  const hits = ['pinch', 'precise', ...Array.from({ length: 7 }, (_, i) => 'lift-' + (i + 1))];
  assert.equal(new Set(hits.map(name => clip('hits/' + name).toString('base64'))).size, hits.length);
});

test('号角落在开放 C 和弦，点缀比号角轻，四枚金币连升，庆祝不过长', () => {
  const { tones } = score('win');
  const end = Math.max(...tones.map(n => n.when + n.dur));
  assert.ok(end >= .75 && end < .96);
  assert.ok(tones.some(n => n.f0 < 180 && n.f1! < 90 && n.when > .2));
  for (const f of [scale[0] / 4, scale[3] / 4, scale[2] / 2, scale[0]]) {
    assert.ok(tones.some(n => n.f0 === f && n.when > .3 && n.when < .4));
  }
  const coins = [0, 1, 2, 3].map(i => score('winCoin', i).tones[0].f0);
  assert.ok(coins.every((f, i) => scale.indexOf(f) >= 0 && (!i || f > coins[i - 1])));
  for (const i of [0, 1, 2]) assert.ok(Math.max(...score('winBadge', i).tones.map(n => n.when + n.dur)) <= .8);
  for (const [name, arg, db] of [['winDoll', 0, -9], ['winConfetti', 0, -6], ['winBadge', 0, -3],
    ['winCoin', 3, -11], ['winCash', 0, -8], ['piggy', 1, -8]] as const) {
    assert.ok(Math.abs(20 * Math.log10(effectLevel(name, arg) / effectLevel('win', 0)) - db) < 1, name);
  }
});

test('连消、领取、星星和结算都有完整尾音，奖励比普通操作高约 3–4 dB', () => {
  for (const [name, arg] of [['eliminate', 1], ['eliminate', 10], ['star', 0], ['starPop', 0], ['starPop', 2],
    ['piggy', 0], ['coin', 0], ['clear', 0], ['win', 0], ['grab', 6], ['grab', 7]] as const) {
    const end = Math.max(...score(name, arg).tones.map(n => n.when + n.dur));
    assert.ok(end >= .5 && end <= 1.2, `${name}: ${end}s`);
    const gain = 20 * Math.log10(effectLevel(name, arg) / effectLevel('grab', 1));
    assert.ok(gain >= 3 && gain <= 4, `${name}: ${gain}dB`);
    assert.ok(effectLevel(name, arg) <= 1);
  }
});

test('体检能报出偏轻的操作短音，衬音放宽且 --apply 不代为加增益', async () => {
  const { evaluateAudio } = await import('../tools/normalize-audio.mjs');
  const at = (peak: number, file: string) => evaluateAudio(
    { durationSec: .15, integratedLufs: -70, truePeakDbtp: peak, meanDb: peak - 10, maxDb: peak }, 'sfx', file);
  const quiet = at(-24, 'iceClink.mp3');
  assert.ok(quiet.issues.some((s: string) => s.includes('短音偏轻')));
  assert.equal(quiet.gainDb, 0);
  assert.equal(quiet.needsApply, false);
  assert.ok(at(-19, 'tick-1.mp3').issues.length);
  assert.deepEqual(at(-10, 'miss.mp3').issues, []);
  for (const file of ['reel-0_75.mp3', 'tap.mp3', 'progressHit-2.mp3', 'bonusTick-24.mp3']) {
    assert.deepEqual(at(-26, file).issues, [], file);
  }
  // splash、poke 只放宽各自下限，明显偏轻仍要报出。
  assert.deepEqual(at(-16.2, 'splash.mp3').issues, []);
  assert.deepEqual(at(-14.9, 'poke-1.mp3').issues, []);
  assert.ok(at(-19, 'splash.mp3').issues.length);
  assert.ok(at(-17, 'poke-1.mp3').issues.length);
  assert.ok(at(-18.9, 'pairHint-0.mp3').issues.length);
});
