# 《团子抓抓乐》UI 精修状态套图

先看 [索引总览](00_index.png)。4 张通过的方向稿已纳入同一版式；竖屏图均为 750 × 1334，演示数字不是玩家存档。

仓库收录 21 张分组总览与总索引。下列文件名对应 [已批准的高清原图包](https://app.devin.ai/attachments/1575b3f2-fa60-4015-81ca-2d0ae980dc80/tuanzi_ui_full.zip)（约 65 MiB，解压后按文件名定位）；分组总览里的左上角编号与原图文件名一致。

原图包 SHA-256：`93631420501de1f67c64fbf03c29a8b54131cc863d15a74517e13959249acf61`。

保留现有团子、原始奶油双臂爪 PNG（首页云朵爪和局内机械爪各自原样）、配色与功能。不使用外部生图。

## 01 首页与启动
保留官网式木盆主视觉、云朵双臂爪和快捷卡，区分首次、回访、静音与加载。
[逐状态总览](01_home_sheet.png)

- `01-01_home_first.png` — 首次 · 开始游戏
- `01-02_home_returning.png` — 回访 · 继续闯关 / 签到红点
- `01-03_home_muted.png` — 静音 · 无签到红点
- `01-04_home_boot.png` — 微信首屏 · 进度 20%
- `01-05_home_loading.png` — 资源加载 · 进度 78%
- `01-06_home_error.png` — 资源失败 · 重新加载

## 02 选关地图
把当前关票、已过关星章及锁定节点分出不同层级，保留原有五个底栏入口。
[逐状态总览](02_map_sheet.png)

- `02-01_map_first.png` — 第 1 关 · 锁定关
- `02-02_map_current.png` — 当前 3 关 · 含已通关节点
- `02-03_map_three_stars.png` — 三颗星通关节点
- `02-04_map_scrolled.png` — 滚离当前关 · 下一章

## 03 局内抓取与槽位
同一套 HUD、池塘、暂存区、七格收集槽和道具栏；爪子沿用原 PNG、锚点和开合形式。
[逐状态总览](03_gameplay_sheet.png)

- `03-01_gameplay_idle.png` — 摆动瞄准
- `03-02_gameplay_aim_guide.png` — 精准虚线生效
- `03-03_gameplay_drop.png` — 下钩
- `03-04_gameplay_grab.png` — 夹住后拉起
- `03-05_gameplay_stun.png` — 炸弹命中 · 眩晕
- `03-06_gameplay_slip.png` — 火龙果滑脱
- `03-07_gameplay_near_full.png` — 6 格 · 快满
- `03-08_gameplay_full_crisis.png` — 7 格 · 救场倒计时
- `03-09_gameplay_merge.png` — 凑三后夸奖印章
- `03-10_gameplay_combo.png` — 连击 ×2
- `03-11_gameplay_fever.png` — 狂热时刻
- `03-12_gameplay_urgent.png` — 限时告急
- `03-13_gameplay_last_hook.png` — 最后一钩
- `03-14_gameplay_power.png` — 强力抓生效
- `03-15_gameplay_shuffle.png` — 洗牌动效
- `03-16_gameplay_stash.png` — 挪一挪 · 暂存
- `03-17_gameplay_wand.png` — 魔法棒瞄准组
- `03-18_gameplay_hammer.png` — 清障锤命中
- `03-19_gameplay_zero_stock.png` — 道具库存为 0
- `03-20_gameplay_goal_clear.png` — 达标庆祝演出
- `03-21_gameplay_tray_fill.png` — 团子飞入收集槽

## 04 局内目标类别
目标变化只改 HUD、对应提示和目标物，不把不同玩法误画成新页面。
[逐状态总览](04_goal_sheet.png)

- `04-01_goal_score.png` — 分数目标
- `04-02_goal_combo.png` — 连击目标
- `04-03_goal_order.png` — 指定团子订单
- `04-04_goal_rescue.png` — 打捞礼盒

## 05 章节与局内词条
延续现有池塘主题贴纸，逐帧展示主要规则及词条条件；双钩仍是两只原版双臂爪。
[逐状态总览](05_theme_sheet.png)

- `05-01_theme_belt.png` — 传送带 · 教学箭头
- `05-02_theme_lotus.png` — 荷叶遮掩
- `05-03_theme_lotus_boss.png` — 荷叶 Boss · 补叶
- `05-04_theme_ice.png` — 冰面 · 冻住
- `05-05_theme_vortex.png` — 漩涡
- `05-06_theme_vortex_boss.png` — 漩涡 Boss · 反转
- `05-07_theme_night.png` — 夜晚 · 探照
- `05-08_theme_night_lit.png` — 夜晚 · 萤火虫照亮
- `05-09_theme_twin.png` — 双钩
- `05-10_theme_twin_swap.png` — 双钩 Boss · 交换
- `05-11_theme_tide.png` — 潮汐游园 · 涨潮
- `05-12_theme_dual.png` — 星河秘境 · 冰面与夜晚
- `05-13_theme_carnival.png` — 团子嘉年华 · 传送带
- `05-14_theme_current.png` — 词条 · 暗流
- `05-15_theme_school.png` — 词条 · 结伴
- `05-16_theme_gold.png` — 词条 · 金色时刻
- `05-17_theme_fog.png` — 词条 · 迷雾

## 06 开局提示与教学
用同一张手账说明卡组合玩法、限时、限钩、新朋友、新规则及本局提示。
[逐状态总览](06_intro_sheet.png)

- `06-01_intro_first.png` — 新手 · 怎么玩
- `06-02_intro_friends.png` — 新章节 · 新规则 / 新朋友
- `06-03_intro_tip.png` — 小提示 / 开局礼物
- `06-04_intro_hook.png` — 限钩说明
- `06-05_intro_daily.png` — 每日挑战说明
- `06-06_intro_boss.png` — Boss 规则
- `06-07_intro_dual.png` — 双规则首次联动
- `06-08_intro_modifier.png` — 局内词条预告

## 07 局前准备
沿用真实价格和单局加成，用薄荷色区别已勾选，标明连胜奖励。
[逐状态总览](07_prep_sheet.png)

- `07-01_prep_off.png` — 未选加成
- `07-02_prep_on.png` — 已选 · 显示总价
- `07-03_prep_streak.png` — 连胜开局

## 08 道具确认
区分使用与库存不足的看广告入口，五种道具共用同一结构。
[逐状态总览](08_prop_sheet.png)

- `08-01_prop_power.png` — 强力抓
- `08-02_prop_shuffle.png` — 洗牌
- `08-03_prop_undo.png` — 挪一挪
- `08-04_prop_wand.png` — 魔法棒
- `08-05_prop_hammer.png` — 清障锤
- `08-06_prop_ad.png` — 库存为 0 · 看广告

## 09 暂停与声音
继续游戏是唯一主操作；静音圆章就是现有设置，不画独立设置页。
[逐状态总览](09_pause_sheet.png)

- `09-01_pause_normal.png` — 声音开启
- `09-02_pause_muted.png` — 声音关闭

## 10 成功结算
围绕星级、分数与道具/金币奖励布局，区分每日和首通奖励。
[逐状态总览](10_win_sheet.png)

- `10-01_win_one.png` — 1 星
- `10-02_win_two.png` — 2 星
- `10-03_win_three.png` — 3 星
- `10-04_win_first.png` — 首次通关
- `10-05_win_boss.png` — Boss 首通
- `10-06_win_stamp.png` — 百关纪念邮戳
- `10-07_win_daily.png` — 每日首胜

## 11 失败与救场
明确失败原因、还差多少、可用救场及已复活后的去向。
[逐状态总览](11_fail_sheet.png)

- `11-01_fail_full_wand.png` — 槽满 · 魔法棒
- `11-02_fail_full_undo.png` — 槽满 · 挪一挪
- `11-03_fail_full_ad.png` — 槽满 · 广告续时
- `11-04_fail_time.png` — 时间到 · 广告复活
- `11-05_fail_hooks.png` — 钩数用完 · 续 5 钩
- `11-06_fail_used.png` — 已复活 · 重新开始
- `11-07_fail_streak.png` — 连胜可能中断
- `11-08_fail_daily.png` — 每日挑战 · 分享求助

## 12 小卖部
常驻货架、关后折扣、已购、金币不足及广告领道具各有清楚反馈。
[逐状态总览](12_shop_sheet.png)

- `12-01_shop_hub.png` — 选关入口 · 常驻货架
- `12-02_shop_win.png` — 过关入口 · 折扣货架
- `12-03_shop_sold.png` — 折扣已购
- `12-04_shop_bought.png` — 购买成功提示
- `12-05_shop_poor.png` — 金币不足
- `12-06_shop_ad_used.png` — 广告奖励到账

## 13 每日签到
固定四加三奖励格，七日双奖励加宽，已签、可签及领取反馈有明显状态差异。
[逐状态总览](13_sign_sheet.png)

- `13-01_sign_available.png` — 今天可领取
- `13-02_sign_claimed.png` — 今天已签到
- `13-03_sign_toast.png` — 签到成功反馈
- `13-04_sign_day7.png` — 第 7 天 · 双奖励
- `13-05_sign_cycle_complete.png` — 本轮完成

## 14 团子图鉴
保留角色、稀有度和属性卡，另展示闪光章及后页的帮手、障碍与特性。
[逐状态总览](14_codex_sheet.png)

- `14-01_codex_first.png` — 第 1 页 · 含未解锁剪影
- `14-02_codex_shiny.png` — 乐园 3 级 · 闪光角标
- `14-03_codex_second.png` — 第 2 页 · 章节团子
- `14-04_codex_third.png` — 第 3 页 · 章节团子
- `14-05_codex_helpers.png` — 第 4 页 · 帮手 / 障碍 / 特性

## 15 贴纸册
按章展示未贴、已贴、金币兑换确认及集齐领取。
[逐状态总览](15_stickers_sheet.png)

- `15-01_stickers_partial.png` — 已贴与未贴
- `15-02_stickers_confirm.png` — 金币兑换二次确认
- `15-03_stickers_ready.png` — 集齐 · 可领奖
- `15-04_stickers_claimed.png` — 本页奖励已领
- `15-05_stickers_next_page.png` — 下一章 · 未收集

## 16 存钱罐
门槛和容量刻度可见，区分未满、可砸、装满及到账。
[逐状态总览](16_piggy_sheet.png)

- `16-01_piggy_saving.png` — 不足 200
- `16-02_piggy_ready.png` — 达到门槛
- `16-03_piggy_full.png` — 已满 600
- `16-04_piggy_received.png` — 广告奖励到账

## 17 手账排行榜
四个 Tab 和各自榜单状态；保留本地预览与线上榜单的区别。
[逐状态总览](17_rank_sheet.png)

- `17-01_rank_friends.png` — 微信好友榜
- `17-02_rank_friends_local.png` — 好友本地预览
- `17-03_rank_world.png` — 全服榜
- `17-04_rank_world_retry.png` — 全服加载失败
- `17-05_rank_daily.png` — 每日挑战榜
- `17-06_rank_daily_loading.png` — 每日榜加载
- `17-07_rank_daily_empty.png` — 每日榜空态
- `17-08_rank_daily_claim.png` — 昨日奖励可领
- `17-09_rank_weekly_locked.png` — 周赛未解锁
- `17-10_rank_weekly_loading.png` — 周赛加载中
- `17-11_rank_weekly_live.png` — 周赛进行中
- `17-12_rank_weekly_claim.png` — 周赛结算奖励
- `17-13_rank_daily_locked.png` — 每日挑战未解锁

## 18 团子乐园
地图、工坊、订单、入住、设施、公寓、金币和指南保持统一的岛屿手账布局。
[逐状态总览](18_garden_sheet.png)

- `18-01_garden_map.png` — 团子小岛 · 地图
- `18-02_garden_coins.png` — 金币可领取
- `18-03_garden_workshop.png` — 明星表演台
- `18-04_garden_empty.png` — 表演台空态
- `18-05_garden_basket.png` — 篮子已满 · 反馈
- `18-06_garden_merge.png` — 同款同级 · 可合成开格
- `18-07_garden_order.png` — 订单可交付
- `18-08_garden_residence.png` — 入住弹窗 · 住满 / 未开放
- `18-09_garden_facilities.png` — 园区摆设施
- `18-10_garden_facility_set.png` — 设施已摆放
- `18-11_garden_locked.png` — 甜点广场 · 未开放
- `18-12_garden_apartment_locked.png` — 团子公寓 · 未开放
- `18-13_garden_apartment.png` — 公寓 · 楼层和住客
- `18-14_garden_build.png` — 公寓盖下一层
- `18-15_garden_mushroom.png` — 蘑菇林 · 未开放
- `18-16_garden_spring.png` — 温泉湖 · 未开放
- `18-17_garden_guide.png` — 玩法循环指南
- `18-18_garden_shiny.png` — 解锁闪光团子 · 提示

## 19 我的信息
保留头像、昵称、微信资料入口及头像解锁/保存状态；输入法为系统界面。
[逐状态总览](19_profile_sheet.png)

- `19-01_profile_normal.png` — 我的信息
- `19-02_profile_connecting.png` — 微信资料 · 连接中
- `19-03_profile_avatar.png` — 换头像 · 已用 / 可用 / 锁定
- `19-04_profile_saving.png` — 头像正在保存

## 20 分享卡视觉
只做游戏生成的卡片内容；真实分享菜单由微信提供，不绘制自定义菜单。
[逐状态总览](20_share_sheet.png)

- `20-01_share_home.png` — 闯关进度分享
- `20-02_share_win.png` — 过关战绩分享
- `20-03_share_fail.png` — 团子求助
- `20-04_share_friends.png` — 微信好友榜分享
- `20-05_share_world.png` — 全服榜分享
- `20-06_share_local.png` — 全服本地模拟榜分享
- `20-07_share_daily.png` — 每日榜分享
- `20-08_share_weekly.png` — 周赛未解锁分享

## 21 短提示与反馈
短提示共用一张非阻塞纸卡；同样结构、仅文案变化不重复绘制。
[逐状态总览](21_toast_sheet.png)

- `21-01_toast_no_coins.png` — 金币不足
- `21-02_toast_no_stock.png` — 道具不够
- `21-03_toast_no_block.png` — 无障碍物
- `21-04_toast_no_merge.png` — 乐园无可合成
- `21-05_toast_share_saved.png` — 分享卡已保存
- `21-06_toast_share_error.png` — 分享失败
- `21-07_toast_profile_error.png` — 微信资料暂不可用

## 边界与未逐图展开

- 微信原生好友榜、分享面板、广告播放器、昵称输入法、网络结果按平台实际渲染；不伪造微信或广告 UI。分享页是代码生成卡的竖屏展示稿，实际导出卡为 500 × 400。
- “设置”仅有当前版本的静音章；“新团子”是开局提示的新朋友行、乐园闪光提示和图鉴角标，不新增解锁弹窗。
- 加载仅画场景关键帧、关卡/地图无限滚动以同类节点表示；每一个随机关卡编号、每一种头像/团子皮肤、全部转场/动效插值帧和仅替换文案的同版 toast 没有逐一展开。
- 图片为设计稿，不是运行 Cocos、云榜单或微信小程序的截图。预览图里各例的分数、进度、昵称和物品库存用于说明状态。
