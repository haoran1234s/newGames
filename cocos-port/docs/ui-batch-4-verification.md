# 第 4 批：macOS 对照清单

按[批准稿原图](ui-mockups/README.md)的 375×667 逻辑区域截图，归一为 750×1334 后对照。下表用显示关卡号（Web 的 `startLevel` 接收从 0 开始的编号）。面板停稳后截图；计分、库存和实际通关奖励以本局为准。

## 09 · 暂停

| 原图 | 操作 |
|---|---|
| `09-01_pause_normal.png` | 第 3 关，关闭教学后开打，在 2/4 组、约 38 秒时点 HUD 暂停。核对继续、重开、返回选关。 |
| `09-02_pause_muted.png` | 在同一暂停卡右上角关声音；验证暂停和计时不受影响。此设置只切换现有声音，没有背景音乐。 |

## 10 · 通关

| 原图 | 操作 |
|---|---|
| `10-01_win_one.png` | 重玩第 3 关，剩余时间低于二星阈值时达标；等结算停稳。 |
| `10-02_win_two.png` | 重玩第 3 关，剩余时间介于二星与三星阈值之间时达标。 |
| `10-03_win_three.png` | 重玩第 3 关，在剩余时间高于三星阈值时达标。另测开场盖章、星星依次落下、点空白跳过。 |
| `10-04_win_first.png` | 用已解锁第 3 关但尚无该关星星的存档，首次过关。 |
| `10-05_win_boss.png` | 首次过第 10 关，检查首通文案和额外奖励。 |
| `10-06_win_stamp.png` | 首次过第 100 关，检查百关邮戳和实际奖励。 |
| `10-07_win_daily.png` | 选关进入每日挑战并当日首次过关，验证主按钮直接返回选关。 |

星级阈值见 `ClawGame.endWin` 和 `threeStarTimeRatio`。关卡模式的「下一关」仍通过既有的关后小卖部；有好友榜内容时，额外好友超越条保留在 y=608，不覆盖主卡、返回选关或分享提示。

## 11 · 失败与救场

| 原图 | 操作 |
|---|---|
| `11-01_fail_full_wand.png` | 第 5 关无三消地填满槽，等满槽危机超时；保留魔法棒且有可消除组合，核对救场回对局。 |
| `11-02_fail_full_undo.png` | 同上，但没有可用魔法棒并持有挪一挪、暂存区有空格；核对显示实际空格数。 |
| `11-03_fail_full_ad.png` | 满槽失败时两种道具都不可用，尚未复活；核对清槽与续时文案。 |
| `11-04_fail_time.png` | 第 3 关未过关，等时间到。 |
| `11-05_fail_hooks.png` | 第 7 关用完最后一钩且未达标；验证续 5 钩。 |
| `11-06_fail_used.png` | 已点过一次复活后再次满槽失败，且无可用救场道具；主操作变为重新开始。 |
| `11-07_fail_streak.png` | 连胜两局后进入限时关，等时间到，不提前放弃。 |
| `11-08_fail_daily.png` | 每日挑战的限时模板超时，检查分享求助和选关入口。每日模板随日期变化。 |

「看广告复活」仍调用既有 `game.revive()`，该入口当前直接复活，没有调用微信广告 API；本批仅改 UI，不接入广告或改变复活规则。

## 21 · 短提示

| 原图 | 操作 |
|---|---|
| `21-01_toast_no_coins.png` | 常驻小卖部，金币低于商品价格时点购买。 |
| `21-02_toast_no_stock.png` | 库存为 0 的常规点击会打开广告领取确认，不自然触发该提示；本地用既有 `__game.useProp('wand')`（在非暂停/教学/危机的对局里）截取真正的库存不足事件。 |
| `21-03_toast_no_block.png` | 无障碍物的池中，持有并点击清障锤。 |
| `21-04_toast_no_merge.png` | 乐园合成工坊没有三只同款同级团子时点合成。 |
| `21-05_toast_share_saved.png` | Web 预览中过关并点分享战绩，生成并下载 PNG；微信原生分享成功不显示此提示。 |
| `21-06_toast_share_error.png` | 本地微信对照构建模拟 `wx.shareAppMessage` 同步抛错（含不传图的回退调用），再点分享战绩。 |
| `21-07_toast_profile_error.png` | 本地微信对照构建模拟打开「我的信息」时资料请求拒绝，在资料卡未关闭时截帧。 |

无新增 URL 参数、调试入口或微信全局变量。非微信预览可用既有 `__game`、`__view`、`setTestFrozen`、`advanceTime` 和 `render_game_to_text`；本地可用断点复现难捕捉的状态。不要使用插桩构建做性能对比。

## 资源与验收

以下为 `assets/game-art/art/atlas/ui/` 的 `shell-result-*.png` 源字节数（不是构建测量），全在 **game-art 分包**。无主包图像、Web/WeChat 模板、爪素材或音频变动。

| 后缀 | 字节 |
|---|---:|
| `pause.png` | 6041 |
| `pause-main.png` | 3469 |
| `pause-side.png` | 2555 |
| `win.png` | 7971 |
| `win-main.png` | 3452 |
| `win-side.png` | 2492 |
| `fail.png` | 6442 |
| `fail-menu.png` | 2463 |
| `fail-rescue.png` | 2679 |
| `fail-retry.png` | 2851 |
| `fail-retry-main.png` | 3230 |
| `fail-revive.png` | 3344 |
| `fail-share.png` | 2518 |
| `toast.png` | 2840 |
| **合计** | **52347** |

各 PNG 有同名 `.meta` 和 manifest 条目；用 `python3 tools/gen-result-shells.py` 重新生成。用 Cocos Creator 3.8.8 构建后运行 `node tools/prepare-wechat-cloud.js`；WeChat DevTools RC 2.02.2611301 / 基础库 3.18.1 同机对比 main。覆盖暂停前后、结算高峰动画及静止帧、好友超越条、满槽失败、复活后的恢复与短提示。确认 **heap ≤ 18.2 MB、FPS 不降、draw calls 不增、实际主包严格 < 4 MB**；检查没有无关场景、导入器/图集元数据或音乐改动。Linux 不出具像素或性能验收结果。
