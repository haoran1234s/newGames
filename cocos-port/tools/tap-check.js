/**
 * 真实点击冒烟测试：用 CDP 模拟手指点击，走一遍 菜单 → 选关 → 放钩 → 入槽 → 挪一挪 → 暂停菜单 → 选关页翻页与底栏入口 → 局前准备卡
 * 用法：python -m http.server 8323 --directory build/web-mobile，然后 node tools/tap-check.js
 */
'use strict';
const { openPage, sleep } = require('../../claw-machine-demo/test/cdp');

const URL = process.env.SHOT_URL ?? 'http://127.0.0.1:8323/';
const VW = 390, VH = 844;

(async () => {
  const p = await openPage(URL, { width: VW, height: VH, dpr: 2 });
  let fails = 0;
  const check = (ok, msg) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); if (!ok) fails++; };
  try {
    // 线上首次加载可能较慢（国内访问 GitHub Pages），最多等 60 秒
    for (let i = 0; i < 240 && !(await p.evaluate('!!globalThis.__game')); i++) await sleep(250);
    await p.evaluate(`
      localStorage.clear();
      localStorage.setItem('tt_coins', '200');
      localStorage.setItem('tt_props2', JSON.stringify({ power: 2, shuffle: 2, undo: 2, wand: 1, hammer: 1 }));
      localStorage.setItem('tt_init2', '1');
      __game.goMenu();
    `);
    // SHOW_ALL：375×667 等比缩放到视口宽度，垂直居中
    const k = VW / 375, top = (VH - 667 * k) / 2;
    const tap = async (x, y) => {
      const point = { x: x * k, y: top + y * k };
      await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(400);
    };
    const ev = expr => p.evaluate(expr);
    const readSnap = () => ev('typeof globalThis.render_game_to_text === "function" ? JSON.parse(globalThis.render_game_to_text()) : null');
    /** 优先按语义按钮名从 render_game_to_text() 定位点击，旧版本构建缺失时回退给定设计坐标 */
    const tapButton = async (key, fallback) => {
      const snap = await readSnap();
      const btn = snap && snap.buttons && snap.buttons[key];
      const x = btn ? btn.cx : fallback[0];
      const y = btn ? btn.cy : fallback[1];
      await tap(x, y);
    };
    const tapMapControl = async key => {
      const alias = { play: 'hubPlay', daily: 'hubDaily', 'tabs[0]': 'tab_shop', 'tabs[1]': 'tab_stickers',
        'tabs[2]': 'tab_piggy', 'tabs[3]': 'tab_codex', 'tabs[4]': 'tab_sign' }[key];
      const snap = alias ? await readSnap() : null;
      const btn = alias && snap && snap.buttons && snap.buttons[alias];
      if (btn) { await tap(btn.cx, btn.cy); return; }
      const b = await ev(`__view.renderer.mapControls.${key}`);
      await tap(b.x + b.w / 2, b.y + b.h / 2);
    };
    /** 选关地图会滚动：按第 i 关圆钮此刻的屏幕位置去点 */
    const tapLevel = async (i) => {
      const n = await ev(`__view.renderer.nodeOnScreen(${i})`);
      await tap(n.x, n.y);
    };
    /** 开局说明弹框：按「开始」按钮此刻的位置去点 */
    const tapStart = async () => {
      const snap = await readSnap();
      const btn = snap && snap.buttons && snap.buttons.introStart;
      if (btn) { await tap(btn.cx, btn.cy); return; }
      const b = await ev('__view.renderer.introLayout().btn');
      await tap(b.x + b.w / 2, b.y + b.h / 2);
    };
    /** HUD 里的暂停圆章 */
    const tapPause = () => tapButton('pause', [340, 52]);
    /** 在地图上竖直拖动（dy > 0 往下拖，看到上方的关卡）；CDP 合成的触摸拖动到不了 Cocos，这里用鼠标拖动模拟 */
    const drag = async (x, y, dy) => {
      const m = (type, yy) => p.send('Input.dispatchMouseEvent', {
        type, x: x * k, y: top + yy * k, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
      });
      await m('mousePressed', y);
      for (let s = 1; s <= 8; s++) { await m('mouseMoved', y + (dy * s) / 8); await sleep(30); }
      await sleep(200);
      await m('mouseReleased', y + dy);
      await sleep(400);
    };

    await tapButton('start', [187.5, 457]);
    check(await ev('__game.scene') === 'levels', '点「开始游戏」进入选关');
    await sleep(400);
    await tapLevel(1);
    check(await ev('__game.scene') === 'levels', '点未解锁关卡没有反应');
    await tapLevel(0);
    check(await ev('__game.scene') === 'play', '点第 1 关进入游戏');
    await sleep(300);
    // 开局说明弹框：开着时倒计时不走，点池塘不放钩，点「开始」才开打
    check(await ev('__game.intro') === true, '进关先弹开局说明弹框');
    const introTime = await ev('__game.timeLeft');
    await tap(187, 300);
    await sleep(500);
    check(await ev('__game.timeLeft') === introTime && await ev('__game.claw.state') === 'SWING', '弹框开着时倒计时不走、点屏幕不放钩');
    await tapStart();
    check(await ev('__game.intro') === false, '点「开始」关掉弹框开打');
    await sleep(200);
    check(await ev('__game.timeLeft') < introTime, '点「开始」后才开始计时');
    // 道具弹框：仅「使用」才扣库存，点遮罩不穿透放钩
    const wandBefore = await ev('__game.props.wand');
    await tapButton('prop_wand', [259, 628]);
    check(await ev('__game.props.wand') === wandBefore && await ev('__view.renderer.propPopup?.id') === 'wand',
      '点一下魔法棒打开弹框，不消耗');
    check(await ev('__game.claw.state') === 'SWING', '点在道具按钮上不会放钩');
    await tapButton('propPopupCancel', [98.5, 541.5]);
    await tap(187, 566);
    check(await ev('__game.claw.state') === 'SWING', '点在池塘下方的槽位一带不会放钩');
    await tapButton('prop_wand', [259, 628]);
    await tap(187, 300);
    check(await ev('__game.props.wand') === wandBefore && await ev('__view.renderer.propPopup') === null,
      '点遮罩关闭弹框，魔法棒没被用掉');
    check(await ev('__game.claw.state') === 'SWING', '点遮罩不会放钩');
    await tapButton('pondTap', [187, 400]);
    check(['DROP', 'CLOSE', 'RISE'].includes(await ev('__game.claw.state')), '点屏幕放钩');
    for (let g = 0; g < 40 && (await ev('__game.claw.state')) !== 'SWING'; g++) await sleep(100);
    await tapButton('prop_power', [43, 628]);
    check(await ev('__game.powerLeft') === 0, '点一下强力抓打开弹框，不生效');
    const timeWithPopup = await ev('__game.timeLeft');
    await sleep(2800);
    check(await ev('__view.renderer.propPopup?.id') === 'power' && await ev('__game.timeLeft') < timeWithPopup,
      '弹框不会自动关闭，对局继续计时');
    await tapButton('propPopupConfirm', [237, 541.5]);
    check(await ev('__game.powerLeft') === 3, '点「使用」才生效（powerLeft === 3）');
    await tapButton('prop_wand', [259, 628]);
    await tapButton('propPopupConfirm', [237, 541.5]);
    check(await ev('__game.props.wand') === wandBefore - 1, '点「使用」才消耗魔法棒');
    // 多放几钩，确认会有团子入槽
    for (let i = 0; i < 6 && (await ev('__game.tray.filter(Boolean).length + __game.groupsDone')) === 0; i++) {
      for (let g = 0; g < 40 && (await ev('__game.claw.state')) !== 'SWING'; g++) await sleep(100);
      await sleep(300 + i * 170);
      await tapButton('pondTap', [187, 400]);
    }
    await sleep(1500);
    const progress = await ev('__game.tray.filter(Boolean).length + __game.groupsDone');
    check(progress > 0, `团子成功入槽（槽位 + 已消除组数 = ${progress}）`);

    // 挪一挪：槽里放 2 只，确认使用后挪到暂存区，再点暂存区放回
    await ev(`(() => {
      const g = __game; g.items.filter(it => it.state === 'tray').forEach(it => { it.state = 'gone'; });
      g.tray = g.tray.map(() => null);
      const pick = g.items.filter(it => it.state === 'pond' && it.type.kind === 'doll').slice(0, 2);
      pick.forEach((it, i) => { it.state = 'tray'; g.tray[i] = it; });
      return pick.length;
    })()`);
    for (let g = 0; g < 40 && (await ev('__game.claw.state')) !== 'SWING'; g++) await sleep(100);
    await tapButton('prop_undo', [187, 628]);
    await tapButton('propPopupConfirm', [237, 541.5]);
    check(await ev('__game.stash.filter(Boolean).length') === 2 && await ev('__game.tray.filter(Boolean).length') === 0,
      '确认使用挪一挪：槽里的 2 只挪到暂存区');
    await tapButton('stash_0', [141, 488]);
    check(await ev('__game.stash.filter(Boolean).length') === 1 && await ev('__game.tray.filter(Boolean).length') === 1,
      '点暂存区的团子放回槽里');

    // 暂停菜单：重开一局，保证下面的检查从对局中开始
    await ev('__view.startLevel(0); __game.beginPlay()');
    await sleep(300);
    await tapPause();
    check(await ev('__game.paused') === true, '点 HUD 里的暂停圆章进入暂停');
    const frozen = await ev('__game.timeLeft');
    await sleep(600);
    check(await ev('__game.timeLeft') === frozen, '暂停时倒计时不走');
    await tap(187, 280);
    check(await ev('__game.claw.state') === 'SWING' && await ev('__game.paused') === true, '暂停时点屏幕不会放钩');
    await tapButton('pauseResume', [187, 343]);
    check(await ev('__game.paused') === false && await ev('__game.scene') === 'play', '点「继续游戏」恢复对局');
    await sleep(800);
    await tapPause();
    await tapButton('pauseRetry', [187, 402]);
    check(await ev('__game.scene') === 'play' && await ev('__game.paused') === false && await ev('__game.timeLeft') > 44,
      '暂停后点「重新开始」重开本关');
    check(await ev('__game.intro') === true, '重开本关也先弹开局说明弹框');
    await tapStart();
    await tapPause();
    await tapButton('pauseLevels', [187, 456]);
    check(await ev('__game.scene') === 'levels' && await ev('__game.paused') === false, '暂停后点「返回选关」回到选关页');

    // 选关页：拖动地图、常驻小卖部、图鉴、签到、继续闯关
    const scroll0 = await ev('__view.renderer.scroll');
    await drag(187, 150, 300);
    check(await ev('__view.renderer.scroll') < scroll0 - 100 && await ev('__game.scene') === 'levels', '往下拖地图看到上方章节（拖动不误触关卡）');
    await ev('__view.renderer.focusLevel(0)');
    await sleep(200);
    check(await ev('__view.renderer.page') === 0, '地图定位回第 1 章');
    // 底栏 5 个入口：小卖部 / 贴纸册 / 存钱罐 / 图鉴 / 签到
    await tapMapControl('tabs[0]');
    check(await ev('__game.scene') === 'shop' && await ev('__game.shopFrom') === 'hub' && await ev('__game.shopOffers.length') === 5,
      '底栏「小卖部」进入常驻货架（5 种道具）');
    const powerBefore = await ev('__game.props.power');
    const coinsBefore = await ev('__game.coins');
    await tapButton('shop_0', [187, 159]);
    check(await ev('__game.props.power') === powerBefore + 1 && await ev('__game.coins') === coinsBefore - 60, '常驻货架原价买到 1 个强力抓');
    await tapButton('shopStart', [187, 559]);
    check(await ev('__game.scene') === 'levels', '常驻小卖部点「返回选关」回到选关页');
    await tapMapControl('tabs[3]');
    check(await ev('__game.scene') === 'codex', '底栏「图鉴」进入团子图鉴');
    await tapButton('codexBack', [31, 42]);
    check(await ev('__game.scene') === 'levels', '图鉴左上角圆章回到选关页');
    await tapMapControl('tabs[4]');
    check(await ev('__game.scene') === 'sign' && await ev('__game.canSign') === true, '底栏「签到」打开签到卡片');
    const coinsBeforeSign = await ev('__game.coins');
    await tapButton('signClaim', [187, 417]);
    check(await ev('__game.coins') === coinsBeforeSign + 50 && await ev('__game.canSign') === false, '点「签到领取」领到第 1 天的 50 金币');
    await tapButton('signClose', [187, 474]);
    check(await ev('__game.scene') === 'levels', '签到卡片点「关闭」回到选关页');
    await tapMapControl('play');
    check(await ev('__game.scene') === 'play' && await ev('__game.levelIdx') === 0, '点「继续闯关」第 1 关直接开打（教学关不弹准备卡）');

    // 局前准备卡：解锁第 2 关，从选关页进关先弹准备卡，勾「加时」扣金币并加时
    await ev(`localStorage.setItem('tt_unlock', '2'); localStorage.setItem('tt_coins', '200'); __game.goLevels()`);
    await sleep(500);
    await tapLevel(1);
    check(await ev('__game.scene') === 'prep' && await ev('__game.prepIdx') === 1, '点第 2 关先弹局前准备卡');
    await tapButton('boost_time', [187, 305]);
    check(await ev('__game.prepPicks.time') === true, '勾选「加时 +10 秒」');
    // 本局基础限时（连败保护 / 连胜奖励之外，不含准备卡加成）
    const baseTime = await ev("__game['buildLevel'](1).time");
    await tapButton('prepStart', [187, 443]);
    check(await ev('__game.scene') === 'play' && await ev('__game.levelIdx') === 1 && await ev('__game.coins') === 160,
      '点「开始」扣 40 金币开局');
    check(await ev('__game.level.time') === 10 + baseTime, '这局限时多了 10 秒');
    await tapStart();
    await tapPause();
    await tapButton('pauseLevels', [187, 456]);
    await sleep(500);
    await tapLevel(1);
    await tapButton('prepClose', [187, 497]);
    check(await ev('__game.scene') === 'levels', '准备卡点「返回」回到选关页');

    // 第三期：贴纸册（金币换贴纸、翻页、返回）
    await ev(`localStorage.setItem('tt_coins', '200'); localStorage.setItem('tt_stars', '{}'); __game.goLevels()`);
    await sleep(300);
    await tapMapControl('tabs[1]');
    check(await ev('__game.scene') === 'stickers', '底栏「贴纸册」打开贴纸册');
    await tapButton('sticker_0', [88, 228]);
    check(await ev('__game.stickerOwned(0)') === true && await ev('__game.coins') === 120, '点没拥有的贴纸：花 80 金币换到');
    await tapButton('stickerNext', [343, 98]);
    check(await ev('__view.renderer.stickerPg') === 1, '贴纸册翻到第 2 页');
    await tapButton('stickerBack', [187, 552]);
    check(await ev('__game.scene') === 'levels', '贴纸册点「返回选关」');
    // 存钱罐
    await ev(`localStorage.setItem('tt_piggy', '300'); localStorage.setItem('tt_coins', '0'); __game.goLevels()`);
    await sleep(300);
    await tapMapControl('tabs[2]');
    check(await ev('__game.scene') === 'piggy', '底栏「存钱罐」打开存钱罐');
    await tapButton('piggyOpen', [187, 427]);
    check(await ev('__game.coins') === 300 && await ev('__game.piggy') === 0, '攒够后砸开存钱罐，金币全部到账');
    await tapButton('piggyClose', [187, 484]);
    check(await ev('__game.scene') === 'levels', '存钱罐点「关闭」');
    // 每日挑战：没到第 9 关时不开放；解锁后进挑战
    await tapMapControl('daily');
    check(await ev('__game.scene') === 'levels', '没到第 9 关时每日挑战不开放');
    await ev(`localStorage.setItem('tt_unlock', '9'); __game.goLevels()`);
    await sleep(300);
    await tapMapControl('daily');
    check(await ev('__game.scene') === 'play' && await ev('__game.daily') === true, '点「每日挑战」进入当天挑战');
    // 失败面板：分享求助送挪一挪
    await ev(`__game.endFail('full')`);
    await sleep(300);
    const undoBefore = await ev('__game.props.undo');
    await tapButton('failShare', [187, 571]);
    check(await ev('__game.props.undo') === undoBefore + 1, '失败面板点「分享求助」，当天首次送 1 个挪一挪');
    await tapButton('failMenu', [187, 522]);
    check(await ev('__game.scene') === 'levels', '每日挑战失败后点「选关」回选关页');
  } finally {
    p.close();
  }
  console.log(fails ? `\n❌ 失败 ${fails} 项` : '\n✅ 点击流程全部通过');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
