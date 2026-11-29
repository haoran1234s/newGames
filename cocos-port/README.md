# cocos-port · 团子捞捞乐 Cocos Creator 版

用 Cocos Creator 3.8.8 重做的版本，在保留 `claw-machine-demo/index.html` 基础手感与奶油手账风美术的基础上，新增 P0 道具、金币、关后小卖部与 30 关进度体系。
Web 版在线试玩：**https://portfolio.horizondream.me/newGames/cocos/**

## 目录

| 路径 | 说明 |
|---|---|
| `assets/main.scene` | 手写的空场景；相机、画布、所有节点由 `scripts/boot.ts` 在运行时创建，不依赖编辑器拖拽 |
| `assets/scripts/core/game-core.ts` | 玩法核心（与渲染无关，不依赖 `cc`）：钩子状态机、7 格三消、连击时间窗与狂热模式、4 种局内道具、金币/背包、小卖部、30 关配置与生成器、连败保护，Node 可直接跑测试 |
| `assets/scripts/view/ctx2d.ts` | Canvas 2D 兼容层：在 Graphics / Sprite / Label 上实现原型用到的绘制 API，保证 1:1 |
| `assets/scripts/view/renderer.ts` | 表现层：绘制池塘、四件套道具栏、关后小卖部、30 关选关页及特效 |
| `assets/scripts/view/game-view.ts` | 主循环（顿帧）+ 点击分发 |
| `assets/scripts/view/audio.ts` | 音效表 + WebAudio 合成（与原型同一套音符） |
| `assets/resources/art/` | 由原型绘制函数导出的素材：`atlas/`（自动图集，构建后合成 1 张）+ `screen/`（背景、池框两张大图） |
| `test/core.test.ts` | 玩法核心单元测试（34 项） |
| `tools/` | 构建、部署、截图对比、点击测试、关卡平衡模拟脚本 |
| `tasks/` | 优化计划（`plan.md`）与任务清单（`todo.md`） |

## 常用命令

```bash
node --test "test/*.test.ts"          # 玩法核心单元测试（Node 24 直接运行 TS）
node tools/balance-sim.ts             # 关卡平衡模拟：两种机器人跑全部 30 关，输出胜率 / 失败原因 / 星级 / 连击占比
node tools/build.js                   # 构建调试包 → build/web-mobile/
node tools/build.js --release         # 构建发布包（压缩）
node tools/deploy.js                  # 发布包复制到仓库根目录 cocos/，提交推送后 GitHub Pages 生效

# 截图对比与点击测试（先起服务：python -m http.server 8323 --directory build/web-mobile）
node tools/shots.js                   # 12 个场景截图 → tools/shots/，并打印每个场景的 draw call
node tools/tap-check.js               # 模拟手指点击：菜单 → 选关 → 道具 → 放钩 → 入槽
```

编辑器默认路径 `D:\Cocos\Creator\3.8.8\CocosCreator.exe`，可用环境变量 `COCOS_CREATOR` 覆盖。
构建脚本会自动清除 `ELECTRON_RUN_AS_NODE`（在 IDE 终端里运行时会继承这个变量，导致编辑器报 `bad option: --project`）。

## 修改画面

素材 PNG 不要手改：改 `claw-machine-demo/index.html` 里的绘制函数，然后重新导出：

```bash
cd claw-machine-demo
python -m http.server 8321            # 另开终端
node tools/export-sprites.js          # 输出到 ../cocos-port/assets/resources/art/
```

`manifest.json` 字段：`w`/`h` 像素尺寸（3 倍图）；`anchorX`/`anchorY` Cocos 锚点；`left`/`top` 大图在 375×667 中的左上角；`refR` 基准半径（节点缩放 = 实际半径 / refR）。

## 与原型的已知差异

- **P0 玩法与布局扩展**（HTML 原型保持原样作为对照）：
  - 池塘底边由 `542` 收高至 `512`（`trayY` 由 `618` 调整至 `626`），同步压缩生成高度区间，中间留出 4 个局内道具按钮位置
  - 新增 4 种局内道具（强力抓 / 洗牌 / 魔法棒 / 清障锤）与满槽失败魔法棒救场
  - 新增金币、背包持久化、过关金币奖励及关后小卖部（随机挑 3 个道具打折 + 广告免费领）
  - 关卡从 8 关扩充至 30 关，每关过关后至少富余 2 组完整团子；第 9 关起每 5 关一个循环：喘息关（逢 1）→ 3 个普通关 → Boss 关（逢 0）
- **爽感与难度优化**（规则与数值都在 `game-core.ts`，改数值后用 `tools/balance-sim.ts` 复核）：
  - 连击改为时间窗：上一次消除后 7 秒内再消除算连击，计分倍率封顶 x5；连击 x3 进入 7 秒狂热（钩子加速、得分翻倍）
  - 槽满不再直接判负：先给 3 秒危机时刻，可用魔法棒自救；时间到时进行中的最后一钩照常结算
  - 每款团子总数恒为 3 的倍数：万能补对顺带吸走池中一只同款，复活时槽内团子跳回池塘
  - 槽内达到 4 只后，池中同款与万能团子偏向浅水区；同一关连败 2 次加 8 秒并少一款，连败 3 次开局送 1 个魔法棒
  - 达成目标后有 1.6 秒庆祝收尾（剩余时间折算成分数），再弹结算面板；星级改为时间 / 稳槽 / 连击三项各一颗
  - 新增持续音效层：收线棘轮音、槽位心跳、狂热节奏、最后 10 秒滴答逐秒升调
- 池塘团子按半径 20 导出后缩放显示，描边在 1.6–2.5px 间变化（原型固定 2px），肉眼基本看不出
- 水面波纹的裁剪用矩形遮罩（原型是圆角矩形），波纹不经过圆角区域，看不出区别
- 字体粗细只有常规/粗体两档（与浏览器在 Windows 上的表现一致）

## 性能

- 发布包 2.76 MB（引擎 1.64 MB，已裁掉 Spine、龙骨、物理、瓦片地图、视频等 9 个用不到的模块）
- 最复杂的第 8 关画面 33 次 draw call（未用图集时 122 次）

## 后续：上架小游戏

- 构建平台改为 `wechatgame` / `bytedance-mini-game` 即可产出小游戏包
- 待接入：激励视频（复活、滑落挽回）、`wx.vibrateShort` 震动、分享、抖音侧边栏复访；小游戏平台没有 WebAudio 时需把 `audio.ts` 的音效表离线渲染为 WAV
