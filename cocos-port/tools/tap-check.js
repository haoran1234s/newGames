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

    await tap(187.5, 457);
    check(await ev('__game.scene') === 'levels', '点「开始游戏」进入选关');
    await tap(236, 240);
    check(await ev('__game.scene') === 'levels', '点未解锁关卡没有反应');
    await tap(96, 204);
    check(await ev('__game.scene') === 'play', '点第 1 关进入游戏');
    await sleep(300);
    // 道具防误触：第一下只选中，再点一下才使用；选中后点别处会取消并照常放钩
    const wandBefore = await ev('__game.props.wand');
    await tap(259, 552);
    check(await ev('__game.props.wand') === wandBefore && await ev('__view.renderer.armedProp') === 'wand',
      '点一下魔法棒只是选中，不消耗');
    check(await ev('__game.claw.state') === 'SWING', '点在道具按钮上不会放钩');
    await tap(187, 400);
    check(await ev('__game.props.wand') === wandBefore && await ev('__view.renderer.armedProp') === null,
      '选中后点别处：取消选中，魔法棒没被用掉');
    check(['DROP', 'CLOSE', 'RISE'].includes(await ev('__game.claw.state')), '点屏幕放钩');
    for (let g = 0; g < 40 && (await ev('__game.claw.state')) !== 'SWING'; g++) await sleep(100);
    await tap(43, 552);
    check(await ev('__game.powerLeft') === 0, '点一下强力抓只是选中，不生效');
    await sleep(2400);
    check(await ev('__view.renderer.armedProp') === null, '2.5 秒没确认，选中自动取消');
    await tap(43, 552);
    await tap(43, 552);
    check(await ev('__game.powerLeft') === 3, '连点两下强力抓才生效（powerLeft === 3）');
    await tap(259, 552);
    await tap(259, 552);
    check(await ev('__game.props.wand') === wandBefore - 1, '连点两下魔法棒才使用');
    // 多放几钩，确认会有团子入槽
    for (let i = 0; i < 6 && (await ev('__game.tray.filter(Boolean).length + __game.groupsDone')) === 0; i++) {
      for (let g = 0; g < 40 && (await ev('__game.claw.state')) !== 'SWING'; g++) await sleep(100);
      await sleep(300 + i * 170);
      await tap(187, 400);
    }
    await sleep(1500);
    const progress = await ev('__game.tray.filter(Boolean).length + __game.groupsDone');
    check(progress > 0, `团子成功入槽（槽位 + 已消除组数 = ${progress}）`);

    // 挪一挪：槽里放 2 只，点两下挪到暂存区，再点暂存区放回
    await ev(`(() => {
      const g = __game; g.items.filter(it => it.state === 'tray').forEach(it => { it.state = 'gone'; });
      g.tray = g.tray.map(() => null);
      const pick = g.items.filter(it => it.state === 'pond' && it.type.kind === 'doll').slice(0, 2);
      pick.forEach((it, i) => { it.state = 'tray'; g.tray[i] = it; });
      return pick.length;
    })()`);
    for (let g = 0; g < 40 && (await ev('__game.claw.state')) !== 'SWING'; g++) await sleep(100);
    await tap(187, 552);
    await tap(187, 552);
    check(await ev('__game.stash.filter(Boolean).length') === 2 && await ev('__game.tray.filter(Boolean).length') === 0,
      '连点两下挪一挪：槽里的 2 只挪到暂存区');
    await tap(141, 488);
    check(await ev('__game.stash.filter(Boolean).length') === 1 && await ev('__game.tray.filter(Boolean).length') === 1,
      '点暂存区的团子放回槽里');

    // 暂停菜单：重开一局，保证下面的检查从对局中开始
    await ev('__view.startLevel(0)');
    await sleep(300);
    await tap(346, 220);
    check(await ev('__game.paused') === true, '点右上角暂停圆章进入暂停');
    const frozen = await ev('__game.timeLeft');
    await sleep(600);
    check(await ev('__game.timeLeft') === frozen, '暂停时倒计时不走');
    await tap(187, 280);
    check(await ev('__game.claw.state') === 'SWING' && await ev('__game.paused') === true, '暂停时点屏幕不会放钩');
    await tap(187, 343);
    check(await ev('__game.paused') === false && await ev('__game.scene') === 'play', '点「继续游戏」恢复对局');
    await sleep(800);
    await tap(346, 220);
    await tap(187, 402);
    check(await ev('__game.scene') === 'play' && await ev('__game.paused') === false && await ev('__game.timeLeft') > 44,
      '暂停后点「重新开始」重开本关');
    await tap(346, 220);
    await tap(187, 456);
    check(await ev('__game.scene') === 'levels' && await ev('__game.paused') === false, '暂停后点「返回选关」回到选关页');

    // 选关页：翻页、常驻小卖部、图鉴、签到、继续闯关
    await tap(343, 98);
    check(await ev('__view.renderer.page') === 1, '点右箭头翻到第 2 章');
    await tap(32, 98);
    check(await ev('__view.renderer.page') === 0, '点左箭头翻回第 1 章');
    await tap(72, 614);
    check(await ev('__game.scene') === 'shop' && await ev('__game.shopFrom') === 'hub' && await ev('__game.shopOffers.length') === 5,
      '底栏「小卖部」进入常驻货架（5 种道具）');
    const powerBefore = await ev('__game.props.power');
    const coinsBefore = await ev('__game.coins');
    await tap(187, 159);
    check(await ev('__game.props.power') === powerBefore + 1 && await ev('__game.coins') === coinsBefore - 60, '常驻货架原价买到 1 个强力抓');
    await tap(187, 559);
    check(await ev('__game.scene') === 'levels', '常驻小卖部点「返回选关」回到选关页');
    await tap(187, 614);
    check(await ev('__game.scene') === 'codex', '底栏「图鉴」进入团子图鉴');
    await tap(31, 42);
    check(await ev('__game.scene') === 'levels', '图鉴左上角圆章回到选关页');
    await tap(302, 614);
    check(await ev('__game.scene') === 'sign' && await ev('__game.canSign') === true, '底栏「签到」打开签到卡片');
    const coinsBeforeSign = await ev('__game.coins');
    await tap(187, 417);
    check(await ev('__game.coins') === coinsBeforeSign + 50 && await ev('__game.canSign') === false, '点「签到领取」领到第 1 天的 50 金币');
    await tap(187, 474);
    check(await ev('__game.scene') === 'levels', '签到卡片点「关闭」回到选关页');
    await tap(187, 554);
    check(await ev('__game.scene') === 'play' && await ev('__game.levelIdx') === 0, '点「继续闯关」第 1 关直接开打（教学关不弹准备卡）');

    // 局前准备卡：解锁第 2 关，从选关页进关先弹准备卡，勾「加时」扣金币并加时
    await ev(`localStorage.setItem('tt_unlock', '2'); localStorage.setItem('tt_coins', '200'); __game.goLevels()`);
    await sleep(300);
    await tap(236, 240);
    check(await ev('__game.scene') === 'prep' && await ev('__game.prepIdx') === 1, '点第 2 关先弹局前准备卡');
    await tap(187, 305);
    check(await ev('__game.prepPicks.time') === true, '勾选「加时 +10 秒」');
    // 本局基础限时（连败保护 / 连胜奖励之外，不含准备卡加成）
    const baseTime = await ev("__game['buildLevel'](1).time");
    await tap(187, 443);
    check(await ev('__game.scene') === 'play' && await ev('__game.levelIdx') === 1 && await ev('__game.coins') === 160,
      '点「开始」扣 40 金币开局');
    check(await ev('__game.level.time') === 10 + baseTime, '这局限时多了 10 秒');
    await tap(346, 220);
    await tap(187, 456);
    await tap(236, 240);
    await tap(187, 497);
    check(await ev('__game.scene') === 'levels', '准备卡点「返回」回到选关页');
  } finally {
    p.close();
  }
  console.log(fails ? `\n❌ 失败 ${fails} 项` : '\n✅ 点击流程全部通过');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
