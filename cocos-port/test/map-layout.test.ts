import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAPTER_SIZE, MAP_H, calcMapHeight, createMapLayout, mapNodeAt, screenVerticalBounds, visibleChaptersForUnlock } from '../assets/scripts/view/map-layout.ts';

const H = 667;

test('tall iPhone bounds extend beyond the centered design at any backing scale', () => {
  const { screenTop, screenBottom } = screenVerticalBounds(H, 852, 393 / 375);
  assert.ok(screenTop < -72 && screenBottom > 739);
  assert.equal((screenTop + screenBottom) / 2, H / 2);
  assert.deepEqual(screenVerticalBounds(H, H, 1), { screenTop: 0, screenBottom: H });
  assert.deepEqual(screenVerticalBounds(H, 0, 0), { screenTop: 0, screenBottom: H });
});

test('CHAPTER_SIZE equals 10 and dynamic mapHeight grows with unlock', () => {
  assert.equal(CHAPTER_SIZE, 10);
  const h1 = calcMapHeight(1);
  const h100 = calcMapHeight(100);
  const h350 = calcMapHeight(350);
  assert.equal(h1, MAP_H);
  assert.ok(h1 < h100 && h100 < h350, `地图高度应随进度递增 (${h1} < ${h100} < ${h350})`);

  const layout350 = createMapLayout(H, h350);
  assert.ok(layout350.maxScroll > layout350.minScroll);
  const last = visibleChaptersForUnlock(350) * CHAPTER_SIZE - 1;
  const finishTop = mapNodeAt(last, h350).y - 16 - layout350.minScroll;
  const firstLevelBottom = mapNodeAt(0, h350).y + 16 - layout350.maxScroll;
  assert.ok(finishTop > layout350.viewTop);
  assert.ok(firstLevelBottom < layout350.footerTop);
});

test('the map uses the extra height on tall screens without stretching its controls', () => {
  const standard = createMapLayout(H, MAP_H);
  const tall = createMapLayout(H, MAP_H, -73, H + 73);
  assert.equal(standard.viewTop, 127);
  assert.equal(tall.viewTop, standard.viewTop - 73);
  assert.equal(tall.footerTop, standard.footerTop + 73);
  assert.equal(tall.footerTop - tall.viewTop, standard.footerTop - standard.viewTop + 146);
  assert.equal(tall.screenBottom - (645 + tall.bottomOffset), 22);
});

test('the top controls clear the WeChat capsule and the bottom controls clear the home indicator', () => {
  const safeTop = -30, safeBottom = 705, capsuleBottom = 12;
  const layout = createMapLayout(H, MAP_H, -73, 740, safeTop, safeBottom, capsuleBottom);
  assert.equal(28 + layout.topOffset, capsuleBottom + 12);
  assert.equal(645 + layout.bottomOffset, safeBottom - 22);
  assert.ok(layout.viewTop < layout.centerY && layout.focusY < layout.footerTop);
});

test('the start and finish stay fully within the viewport at the scroll limits', () => {
  for (const layout of [
    createMapLayout(H, MAP_H),
    createMapLayout(H, MAP_H, -73, 740, -30, 705, 12),
  ]) {
    const finishTop = mapNodeAt(99, MAP_H).y - 16 - layout.minScroll;
    const firstLevelBottom = mapNodeAt(0, MAP_H).y + 16 - layout.maxScroll;
    assert.ok(finishTop > layout.viewTop);
    assert.ok(firstLevelBottom < layout.footerTop);
  }
});
