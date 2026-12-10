# 第 2 批：macOS 对照清单

## Follow-up: macOS perf regression and retest

The original `af61665` macOS trace recorded main → Batch 2 draw modes of
50 → 55 (map), 46 → 58 (scroll), 46–50 → 54 (intro), and 71 → 83
(prep). The sampled map CDP isolate heap was +26.51/+28.67 MB. Atlas
output grew from two pages to three; their dimensions imply +21,786,344
RGBA8 bytes if all pages are decoded. This is a plausible contributor,
not an attribution of CDP JS heap. The scroll comparison actually had
lower CDP heap in both pairs, so the evidence doesn't establish a
persistent 27 MB texture allocation. It contains no heap snapshot or
per-texture lifetime data.

The follow-up isolates shell atlas groups from the core atlas, loads groups
on first draw and releases frames after the last visible frame. Batch 2
source surfaces shrink from 13,563,344 to 4,187,104 RGBA8 texel bytes before
packing. Ticket, intro row, prep row and prep button shells are emitted
in runs before their content. Source-based estimates for the sampled
surfaces (not a device pass):

| Surface | Added resident shell pages vs main | Expected shell-only runs (old trace where available) |
|---|---:|---|
| Map / drag | 1 | 4 (map panel, contiguous tickets, two footer buttons; old stationary trace 7 with fallback panel) |
| Intro | 3 (play, intro, rows) | 3 intro plus up to 4 gameplay shell runs (old intro trace 3) |
| Prep | 3 (map, prep, rows) | 7 including map (old prep trace 13) |

The numbers exclude core atlas pages, label/Graphics/mask flushes and
non-shell sprites. No final total against main can be inferred without a
new Cocos trace. Verify generated core and shell atlas dimensions,
texture creation/release (including rapid enter/exit and back-stack
overlays), first-open frames and settled frames. Sample CDP heap at the
same lifecycle points, inspect a separate heap snapshot before/after
forced GC, and capture Cocos texture allocations independently. Repeat
the original same-seed alternating comparison on macOS against main,
including scroll and selected prep. Verify stripes, frame, unbanded color
and header clearance both with and without a native capsule.

## Approved states

原图见 [批准稿原图包与索引](ui-mockups/README.md)。用同一 375×667 逻辑区域截图，归一至 750×1334 叠图；另在全面屏和微信胶囊下检查安全区和点按。沿用 [实施计划](ui-implementation-plan.md) 的 Creator 3.8.8 / DevTools RC 2.02.2611301 / 基础库 3.18.1，以同机的 main 构建为对照。

| 比对原图 | 到达方式 |
|---|---|
| `02-01_map_first.png` | 游客清档，首页点「开始游戏」进选关；第 1 关当前，其他关锁定。金币和星数用真实存档，不照抄图里的示例数。 |
| `02-02_map_current.png` | 第 3 关已解锁；用前两关的 3、2 星成绩；从首页进入选关。 |
| `02-03_map_three_stars.png` | 同上，两关均用三星。 |
| `02-04_map_scrolled.png` | 上述存档在地图向下拖动手指，直到「流水小湾」和第 11–15 关显现；验证「回到当前关」回到第 3 关附近。要稳定定位可在本地验证产物调用 `renderer.focusLevel(10)`。 |
| `06-01_intro_first.png` | 新档进入选关，再点第 1 关；停在「怎么玩」，再点「开始」检查此时才计时。 |
| `06-02_intro_friends.png` | 首次进入第 11 关，先在准备卡点「开始」；没有已看传送带教程标志。 |
| `06-03_intro_tip.png` | 第 3 关准备后开局；新档第一次会保留真实的强力抓道具教学。若只验证「开局礼物」一行，在测试存档预置连胜再进入。 |
| `06-04_intro_hook.png` | 第 7 关准备后开局；观察限钩小签及本关提示。 |
| `06-05_intro_daily.png` | 第 5 关及以后，从选关点「每日挑战」，榜单点「立即挑战」。题目随日期变化，实际限时/限钩和词条可与样稿不同。 |
| `06-06_intro_boss.png` | 已在第 11 关见过传送带，再进第 20 关；保留 Boss 规则。新档直接跳第 20 关会显示「新规则」。 |
| `06-07_intro_dual.png` | 第 81 关准备后开局；检查首次联动提示，并检查同时出现另一条真实规则时弹窗不压住按钮。 |
| `06-08_intro_modifier.png` | 第 9 关准备后开局；若随机词条不是涨潮，可在本地验证产物启动本关前暂设 `game.forceMod = 'tide'`，验证后还原。 |
| `07-01_prep_off.png` | 在地图点第 5 关；停在准备卡，三项都未选。 |
| `07-02_prep_on.png` | 存档至少 60 金币，点「万能团子 +1」，看到「开始（花 60 币）」。另检查取消、返回不扣款和开始仅扣一次。 |
| `07-03_prep_streak.png` | 连续赢两局后从选关打开第 5 关，不通过失败页重试进入。 |

验证用本地存档（不要改云数据）：`tt_unlock` 是最高已解锁关数；`tt_stars` 用从 0 开始的关号，如 `{"0":3,"1":2}`；`tt_coins` 设置 `380`，`tt_winstreak` 设置 `2`。没有新增 URL 参数或微信调试全局。非微信 Web 的既有 `__game` / `__view` / `advanceTime` / `render_game_to_text` 可辅助定位；插桩或断点不用于性能采样。

静态稿只画了每组五张票和少量教程行；游戏保留纵向浏览每章十关、无限章节、规则与礼物可同时出现、每日锁定与实际金币／星数。场景的游戏池、钩爪、HUD、道具栏维持原样，以后续批次为准。安全区需要更高/更矮的地图框时走矢量底纹，长教程也会扩容，不能拿标准稿当作这两种溢出版式的像素验收线。

性能重点：选关静止、地图连续拖动及惯性停止、教程和准备卡的打开与停稳、勾选加成。检查 Creator 自动图集有没有新增页面或使驻留内存超过 18.2 MB；与 main 对照 FPS、draw calls 不退步；跑 `node tools/prepare-wechat-cloud.js` 后确认实际微信主包严格 < 4 MB。无 BGM 与双臂爪变化。

## 新增源图（全部在 `game-art/art/atlas/ui/`）

下列文件名均加 `shell-level-` 前缀和 `.png` 后缀：

| 文件 | 字节 |
|---|---:|
| `continue` / `daily` | 3,100 / 2,632 |
| `intro` / `intro-start` | 5,832 / 3,484 |
| `map-beach` / `map-creek` | 6,042 / 6,116 |
| `prep` / `prep-start` / `prep-back` | 6,057 / 3,466 / 2,504 |
| `row-butter` / `row-honey` / `row-lavender` / `row-mint` / `row-pink` | 2,027 / 2,040 / 2,030 / 2,037 / 2,017 |
| `ticket-current` / `ticket-locked` / `ticket-passed` | 2,599 / 2,375 / 2,433 |

17 张共 56,791 字节，不含编辑器 `.meta` 和清单。没有新增主包源图；这不代表实际主包代码大小不变。可在 `cocos-port/` 用 `python tools/gen-level-shells.py`（Pillow）重新生成；不会重新生成第 1 批的图。
