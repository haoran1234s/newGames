# 第 5 批：macOS 对照清单

使用[批准稿原图](ui-mockups/README.md)，在 375×667 逻辑画面截图后归一为 750×1334。金币、库存、商品和奖励以本局为准。临时存档只用于本地对照。

| 原图 | 到达方式 |
|---|---|
| `12-01_shop_hub.png` | 选关点小卖部，查看五件常驻商品。 |
| `12-02_shop_win.png` | 普通关获胜后点下一关，查看三条随机折扣报价。 |
| `12-03_shop_sold.png` | 在关后货架买第一条，检查已购状态和不可重复购买。 |
| `12-04_shop_bought.png` | 常驻货架买强力抓，截图提示；常驻商品可再买。 |
| `12-05_shop_poor.png` | 本地 `tt_coins=40`，购买价格较高的商品。 |
| `12-06_shop_ad_used.png` | 当天尚未在常驻店领取时点「看广告免费领 1 个」。 |
| `13-01_sign_available.png` | 首页点签到；先累计两天、当天未签。 |
| `13-02_sign_claimed.png` | 签第三天，等到账提示消失。 |
| `13-03_sign_toast.png` | 同上，领奖后立即截图。 |
| `13-04_sign_day7.png` | 累计六天后次日打开；核对双奖励。 |
| `13-05_sign_cycle_complete.png` | 当天签满七天。次日回到第 1 天。 |
| `14-01_codex_first.png` | 第一章存档从选关打开图鉴，检查剪影。 |
| `14-02_codex_shiny.png` | 在乐园把猫合成到 3 级，再开图鉴。 |
| `14-03_codex_second.png` | 已解锁相应章节的存档，右翻一页。 |
| `14-04_codex_third.png` | 同上，右翻两页。 |
| `14-05_codex_helpers.png` | 翻至最后一页，核对帮手、障碍及特性。 |
| `15-01_stickers_partial.png` | 第一章累计 12 星，打开贴纸册。 |
| `15-02_stickers_confirm.png` | 至少 80 金币，点未拥有的卡一次，再决定是否确认；点别处取消。 |
| `15-03_stickers_ready.png` | 集齐本页五张（30 星，或兑换未解锁卡）且尚未领奖。 |
| `15-04_stickers_claimed.png` | 在上一个状态领本页奖励。 |
| `15-05_stickers_next_page.png` | 解锁第 11 关但第二章未获星，翻下一页。 |
| `16-01_piggy_saving.png` | 反复过关累计存款，但未到 200。 |
| `16-02_piggy_ready.png` | 存款达到 200、低于 600。 |
| `16-03_piggy_full.png` | 存款达到上限 600。 |
| `16-04_piggy_received.png` | 从上一个状态点砸开，核对金币、余额和到账提示。 |

本地可设 `tt_sign={"n":6,"day":"<昨天>"}` 或 `tt_piggy=132/284/600`（选一个存款数字）。货架和存钱罐沿用现有演示领取逻辑，不调用微信广告 API。常驻货架每天可领一次，关后货架每次通关独立。没有新 URL 参数或调试入口；非微信沿用 `__game`、`__view`、`advanceTime` 和 `render_game_to_text`。不使用本地插桩版测性能。

## 资源与验收

下列源字节数对应 `assets/game-art/art/atlas/ui/shell-collection-<后缀>.png`，均在 **game-art 分包**，另有对应 `.meta` 和 manifest 条目。无主包图片、Web/WeChat 模板、爪或音频改动。

| 后缀 | 源字节数（按顺序） |
|---|---|
| `album`, `album-claim`, `album-idle`, `codex`, `locked`, `owned`, `page` | 6185, 2930, 2615, 2727, 2569, 2628, 5286 |
| `piggy`, `piggy-close`, `piggy-open`, `piggy-wait` | 5823, 2508, 3414, 3015 |
| `row-57-0` 至 `row-57-3` | 2074, 2054, 2062, 2064 |
| `row-93-0` 至 `row-93-2` | 2330, 2203, 2211 |
| `shop`, `shop-ad`, `shop-start` | 6098, 2611, 3467 |
| `sign-139-done`, `sign-139-future`, `sign-139-today` | 2713, 2658, 2690 |
| `sign-65-done`, `sign-65-future`, `sign-65-today` | 2593, 2534, 2562 |
| `sign`, `sign-claim`, `sign-close` | 5990, 3467, 2559 |

合计 30 张，94,640 源字节。运行 `python3 -B tools/gen-collection-shells.py` 生成。

用 Creator 3.8.8 构建，运行 `node tools/prepare-wechat-cloud.js`，再在 macOS 的 WeChat DevTools RC 2.02.2611301 / 基础库 3.18.1 与同机 main 对照。重点采集 12 张卡片的图鉴、翻页、五条商品、双奖励签到及到账帧；验收 **heap ≤ 18.2 MB、FPS 不降、draw calls 不增、实际主包严格 < 4 MB**。Linux 未做 Cocos 图像、性能和包体测量。
