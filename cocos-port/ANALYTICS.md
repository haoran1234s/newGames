# 埋点事件

代码通过 `wx.reportEvent(eventId, data)` 上报。[官方文档](https://developers.weixin.qq.com/minigame/dev/api/data-analysis/wx.reportEvent.html)要求事件名先在 mp 后台的实验系统里建好，事件名和字段名要和下表完全一致。

| 事件 | 字段 | 说明 |
|---|---|---|
| `level_start` | `level`(数字) `daily`(数字) `kind`(字符串) | 开始一局。`level` 从 1 起，`daily`=1 表示每日挑战 |
| `level_end` | `level` `daily`(数字) `result` `reason` `goal`(字符串) `sec` `left` `revived` `aided`(数字) | `result`=win/fail/quit；`reason`=full/time/hooks，只有 fail 有值；`sec` 不含暂停和说明弹框；`left` 为离目标还差多少 |
| `prop_use` | `level` `daily`(数字) `prop` `source`(字符串) | `source`=bag/ad |
| `revive` | `level` `daily`(数字) `reason`(字符串) | 复活成功 |
| `ad_show` | `placement`(字符串) `level`(数字) | 玩家点了看广告。`placement`=revive/shop/piggy/prop_道具名 |
| `ad_done` | `placement` `result`(字符串) `level`(数字) | `result`=completed/demo/cancelled/failed |
| `share` | `channel` `scene`(字符串) | `channel`=button/menu。只表示发起分享，微信不返回是否发出 |
| `garden_action` | `action`(字符串) | open/place/merge/merge_all/collect/deliver_order/house/unlock_zone/buy_facility/build_floor |

常用算法：

- 通关率 = `level_end`(result=win) ÷ `level_start`，按 `level` 分组。
- 平均尝试次数 = `level_start` 次数 ÷ 人数。
- 流失关 = 玩家最后一条 `level_end` 的 `level`。

切到后台被系统直接杀掉的对局没有 `level_end`，所以 `level_start` 会略多于 `level_end`。
