# 第 3 批：macOS 对照清单

以[批准稿原图包](ui-mockups/README.md)为准，使用相同的 375×667 逻辑区域，归一到 750×1334 后叠图。先关闭开局教学，等转场淡出；表中为显示关卡号，`startLevel` 用从零起算的下标。对比时记录存档、种子、钩状态及关键帧，数量、等级、分数以及不同种子的团子位置不写死。

## 03 · 局内

| 原图 | 操作 |
|---|---|
| `03-01_gameplay_idle.png` | 第 3 关，等钩进入摆动。 |
| `03-02_gameplay_aim_guide.png` | 选关的局前准备勾选「精准虚线」，确认后抓取前截帧；本地可用 `startLevel(4, { aim: true })`。 |
| `03-03_gameplay_drop.png` | 点池面放钩，抓到团子前截帧。 |
| `03-04_gameplay_grab.png` | 对准浅层团子，夹住并上升时截帧。 |
| `03-05_gameplay_stun.png` | 第 4 关抓炸弹，截爪晕与爆炸动效。 |
| `03-06_gameplay_slip.png` | 正式玩法的 `CONFIG.slipBase` 为 0，不能自然复现；仅在本地对照设 `game.slipBanner = 1.6` 或在拉升时改 `claw.slipAtY`。未打开滑落机制或增加广告入口。 |
| `03-07_gameplay_near_full.png` | 抓六只且不消除，查看末两格红色警示；「槽快满了」为首次达到至少五格的提示（本地删除 `tt_hint_props` 后复测）。 |
| `03-08_gameplay_full_crisis.png` | 无三消地填满七格，在救场计时内截帧。分别测有/无魔法棒及暂存可用状态。 |
| `03-09_gameplay_merge.png` | 凑齐同款三只；非首次普通消除可出「不错哦！」等印章。 |
| `03-10_gameplay_combo.png` | 第一组三消后在窗口内再三消，捕捉 HUD 连击计时及印章。 |
| `03-11_gameplay_fever.png` | 连击到三组，截金边和狂热印章。 |
| `03-12_gameplay_urgent.png` | 在限时关剩余 8 秒时截帧。 |
| `03-13_gameplay_last_hook.png` | 第 7 关放完最后一钩，在其返回前截帧。 |
| `03-14_gameplay_power.png` | 使用强力抓，截剩余次数与金色准星。 |
| `03-15_gameplay_shuffle.png` | 在可用时使用洗牌，截水流与团子换位过程。 |
| `03-16_gameplay_stash.png` | 有团子在收集槽时使用挪一挪，再点暂存团子放回；空格和外框不能误放钩。 |
| `03-17_gameplay_wand.png` | 有可凑三组合时使用魔法棒，截目标环与光弧。 |
| `03-18_gameplay_hammer.png` | 有可清障碍时使用清障锤，截砸落帧。 |
| `03-19_gameplay_zero_stock.png` | 用掉最后一个魔法棒，或将本地 `tt_props2` 对应数量设为 0；不开确认框。 |
| `03-20_gameplay_goal_clear.png` | 达标后、正式结算面板出现前截帧。压哨过关用真实特殊文案。 |
| `03-21_gameplay_tray_fill.png` | 成功拉起一只，截脱钩至到槽之间；检查落点与实际槽中心重合。 |

## 04 · 目标

| 原图 | 操作 |
|---|---|
| `04-01_goal_score.png` | 第 4 关，得分后捕获数值与进度条。 |
| `04-02_goal_combo.png` | 实际连击目标在第 17 关；做完一组再截帧。 |
| `04-03_goal_order.png` | 第 15 关，完成其中一项订单；检查图标、数量及完成勾。 |
| `04-04_goal_rescue.png` | 第 74 关；池中打捞礼盒。第 79 关是分数目标。 |

## 05 · 章节和词条

| 原图 | 操作 |
|---|---|
| `05-01_theme_belt.png` | 首次进第 11 关，关闭教学，在第一组三消前等上层出现空隙。 |
| `05-02_theme_lotus.png` | 第 21 关，截未掀开的荷叶。 |
| `05-03_theme_lotus_boss.png` | 第 30 关，掀叶后等 Boss 补叶。 |
| `05-04_theme_ice.png` | 第 31 关，截冻住的团子。 |
| `05-05_theme_vortex.png` | 第 41 关，截内外环流。 |
| `05-06_theme_vortex_boss.png` | 第 50 关，等反转倒数与触发。 |
| `05-07_theme_night.png` | 第 51 关，等初始照亮结束，截夜幕与探照范围。 |
| `05-08_theme_night_lit.png` | 夜关抓萤火虫，在照亮倒计时内截帧。 |
| `05-09_theme_twin.png` | 第 61 关，分别点左右半屏确认两只原版爪各自放钩。 |
| `05-10_theme_twin_swap.png` | 第 70 关，等 Boss 交换，截轨道下箭头。 |
| `05-11_theme_tide.png` | 第 74 关可用本地 `game.forceMod = 'tide'` 后重进，等实际涨潮；这关本身也有传送带。普通随机对照可在第 9 关抽到涨潮后等触发。 |
| `05-12_theme_dual.png` | 第 81 关，关闭规则教学，在冰块仍存在且探照灯生效时截帧。 |
| `05-13_theme_carnival.png` | 第 91 关，截传送水道和嘉年华主题贴纸。首次传送带教学箭头请用第 11 关。 |
| `05-14_theme_current.png` | 第 9 关抽到暗流（可用 `forceMod = 'current'`），等水流变向。 |
| `05-15_theme_school.png` | 同上，`forceMod = 'school'`，截同款聚拢。 |
| `05-16_theme_gold.png` | 同上，`forceMod = 'golden'`，截金色团子与词条。 |
| `05-17_theme_fog.png` | 同上，`forceMod = 'fog'`，对比雾下隐藏和抓出水后的表现。 |

## 08 · 道具

以现有库存和可用条件为准；使用、取消、关闭及点遮罩应与点击范围一致，弹窗打开期间对局继续。满槽危机会直接用可救场道具或发起已有广告流程，不打开确认框。真机广告领取必须另测，游客/模拟状态不足以证明成功。

| 原图 | 操作 |
|---|---|
| `08-01_prop_power.png` | 有库存时点「强力抓」。 |
| `08-02_prop_shuffle.png` | 有库存时点「洗牌」。 |
| `08-03_prop_undo.png` | 槽内有团子且暂存区有容量，点「挪一挪」。 |
| `08-04_prop_wand.png` | 有库存和可凑三组合时点「魔法棒」。 |
| `08-05_prop_hammer.png` | 有库存和障碍时点「清障锤」。 |
| `08-06_prop_ad.png` | 非危机状态点库存为 0 的魔法棒。 |

## 资源和验收

四个新 PNG 都在 `assets/game-art/art/atlas/ui/`，属于 **game-art 分包**；其他图像、爪、音频及构建模板不变。源 PNG 大小（非打包测量）：`shell-play-hud.png` 3,762 B，`shell-play-pond.png` 5,200 B，`shell-play-tools.png` 3,028 B，`shell-play-tray.png` 3,207 B，共 15,197 B。四个同名 `.png.meta` 和分包 manifest 同步新增条目。生成命令：`python3 tools/gen-play-shells.py`。

未增加调试参数或全局变量。Web 预览沿用 `__game`、`__view`、`setTestFrozen`、`advanceTime` 和 `render_game_to_text`；微信没有这些调试全局，可对临时本地构建在 `ClawGame.startLevel` / `GameView.stepFrame` 下断点（或在构建副本中临时布置状态），不用修改发行存档和规则。还原 `forceMod = undefined` 后再做自然状态测试。性能只用未注入状态的构建。

按[实施计划](ui-implementation-plan.md)使用 Creator 3.8.8、WeChat DevTools RC 2.02.2611301 / 基础库 3.18.1，对照同机 main；构建后运行 `node tools/prepare-wechat-cloud.js`。比较待机、双钩夜晚/冰面、满槽救场、凑三飞珠与道具弹窗等画面，确认安全区与触点，且 **heap ≤ 18.2 MB、FPS 不降、draw calls 不增、实际主包严格 < 4 MB**。Linux 未做构建截图、真机广告、像素或性能验收。
