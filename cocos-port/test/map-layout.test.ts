import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAPTER_SIZE, MAP_H, calcMapHeight, createMapLayout, mapNodeAt,
  screenVerticalBounds, visibleChaptersForUnlock, wechatCapsuleBottom, wechatVerticalSafeArea,
} from '../assets/scripts/view/map-layout.ts';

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

test('WeChat safeArea and capsule coordinates map accurately on tall and standard viewports', () => {
  const iphone15 = { windowWidth: 393, windowHeight: 852, safeArea: { top: 59, bottom: 818 } };
  const iphoneBounds = screenVerticalBounds(H, iphone15.windowHeight, iphone15.windowWidth / 375);
  const iphoneSafe = wechatVerticalSafeArea(iphone15, 375, H, iphoneBounds.screenTop, iphoneBounds.screenBottom);
  assert.ok(iphoneSafe && iphoneSafe.safeTop < -16 && iphoneSafe.safeBottom > 707);
  const iphoneCap = wechatCapsuleBottom(iphone15, 86, 375, H);
  assert.ok(iphoneCap !== null && iphoneCap > 8 && iphoneCap < 10);
  const iphoneLayout = createMapLayout(H, MAP_H, iphoneBounds.screenTop, iphoneBounds.screenBottom, iphoneSafe.safeTop, iphoneSafe.safeBottom, iphoneCap);
  assert.ok(iphoneLayout.bottomOffset > 40, 'tall iPhone uses bottom space above home indicator');
  assert.ok(28 + iphoneLayout.topOffset >= iphoneCap + 11.5);

  const android20 = { windowWidth: 360, windowHeight: 800, safeArea: { top: 32, bottom: 784 } };
  const androidBounds = screenVerticalBounds(H, android20.windowHeight, android20.windowWidth / 375);
  const androidSafe = wechatVerticalSafeArea(android20, 375, H, androidBounds.screenTop, androidBounds.screenBottom);
  const androidCap = wechatCapsuleBottom(android20, 70, 375, H);
  assert.ok(androidSafe && androidSafe.safeTop < -49 && androidSafe.safeBottom > 733);
  assert.ok(androidCap !== null && androidCap < 0);

  const se = { windowWidth: 375, windowHeight: 667, safeArea: { top: 20, bottom: 667 } };
  assert.deepEqual(wechatVerticalSafeArea(se, 375, H, 0, H), { safeTop: 20, safeBottom: H });
  assert.equal(wechatCapsuleBottom(se, 58, 375, H), 58);
  assert.equal(wechatVerticalSafeArea(null, 375, H, 0, H), null);
});
