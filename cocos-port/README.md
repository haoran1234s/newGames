# cocos-port · 团子抓抓乐 Cocos Creator 版

用 Cocos Creator 3.8.8 重做的版本，在保留 `claw-machine-demo/index.html` 基础手感与奶油手账风美术的基础上，新增 P0 道具、金币、关后小卖部与 30 关进度体系。
Web 版在线试玩：**https://portfolio.horizondream.me/newGames/cocos/**

UI 精修：[视觉规范](docs/ui-design-spec.md) · [批准稿与逐状态索引](docs/ui-mockups/README.md) · [实施与验收计划](docs/ui-implementation-plan.md)。

## 目录

| 路径 | 说明 |
|---|---|
| `assets/main.scene` | 手写的空场景；相机、画布、所有节点由 `scripts/boot.ts` 在运行时创建，不依赖编辑器拖拽 |
| `assets/scripts/core/game-core.ts` | 玩法核心（与渲染无关，不依赖 `cc`）：钩子状态机、7 格三消、连击时间窗与狂热模式、5 种局内道具（含挪一挪暂存区）、金币/背包、开局连胜奖励、局前准备卡、小卖部（关后折扣 / 常驻原价）、每日签到、暂停、蜂蜜 / 磁铁 / 泡泡团子与订单干扰、贴纸册、存钱罐、卡关分享、每日挑战（同日同种子）、章节专属规则（传送带 / 冰面 / 夜晚 / 双钩，多钩子）、30 关配置与生成器、连败保护、团子乐园（带回团子、合成、离线金币、闪光组），Node 可直接跑测试 |
| `assets/scripts/view/ctx2d.ts` | Canvas 2D 兼容层：在 Graphics / Sprite / Label 上实现原型用到的绘制 API，保证 1:1 |
| `assets/scripts/view/renderer.ts` | 表现层：绘制池塘、五件套道具栏、暂存区、暂停卡片、局前准备卡、小卖部、章节翻页选关页（带规则胶囊）、团子图鉴、签到卡片及特效 |
| `assets/scripts/view/rule-view.ts` | 章节规则的表现：水道与流向、冰面擦边与碎冰、夜晚遮罩与光柱、双钩滑轨与交换预警、规则卡与 HUD 规则标签 |
| `assets/scripts/view/garden-view.ts` | 团子小岛：主题园区、设施、公寓、7×4 合成工坊与订单、选关页小木屋徽章 |
| `assets/scripts/view/ease.ts` | 缓动与随机小工具（renderer 与 garden-view 共用） |
| `assets/scripts/view/game-view.ts` | 主循环（顿帧）+ 点击分发 + 切后台自动暂停 |
| `assets/scripts/view/audio.ts` | 音效表 + WebAudio 合成（与原型同一套音符）；微信小游戏播离线录音 |
| `assets/scripts/view/audio-playback.ts` | 首屏限时准备常用音效，其余后台加载；Web 优先合成音效，不支持合成时回退录音 |
| `assets/game-art/art/` | 由原型绘制函数导出的素材：`atlas/`（自动图集，构建后合成 1 张）+ `screen/`（背景、池框两张大图）；微信小游戏中为分包 |
| `assets/game-art/audio/` | `sfx/`：`tools/render-audio.mjs` 渲染的全部合成音效；`voice/`：`tools/export-sfx.js` 生成的英文鼓励人声（Good ~ Unbelievable） |
| `test/core.test.ts` | 玩法核心单元测试（88 项） |
| `test/garden.test.ts` | 团子乐园单元测试（23 项，含旧档迁移） |
| `test/rules.test.ts` | 章节规则单元测试（26 项） |
| `tools/` | 构建、部署、截图对比、点击测试、关卡平衡模拟脚本 |
| `tasks/` | 优化计划（`plan.md`）与任务清单（`todo.md`） |

## 常用命令

```bash
node --test "test/*.test.ts"          # 玩法核心单元测试（Node 24 直接运行 TS）
node tools/balance-sim.ts             # 关卡平衡模拟，默认不复活，不使用道具
node tools/balance-sim.ts --bot careful --levels 1-100 --runs 20 --revive  # 首败复活一次，按失败原因分别统计
node tools/balance-sim.ts --bot careful --levels 1-100 --runs 10 --props   # 相同开局分别使用五种道具，与无道具对照
node tools/balance-sim.ts --mod fog   # 每局固定某条词条再跑（tide / current / school / golden / fog / none），看单条词条对胜率的影响
node tools/balance-sim.ts --rule belt --lv 2 --boss  # 每局固定某条章节规则（belt / ice / night / twin / none）及强度 1~3，--boss 开 Boss 变化；叠加写 --rule belt:3+night:2
node tools/balance-sim.ts --rule ice:3 --rset ice.kick=200/240/280      # 临时覆盖 RULE_CFG 调参（分级参数按 1/2/3 级用 / 分隔）
node tools/export-sfx.js              # 夸奖盖章音离线渲染成 mp3 + edge-tts 生成鼓励人声 → assets/game-art/audio/（--no-voice 只导出音效；本机无 ffmpeg 时代替 render-audio.mjs）
node tools/build.js                   # 构建调试包 → build/web-mobile/
node tools/build.js --release         # 构建发布包（压缩）
node tools/deploy.js                  # 发布包复制到仓库根目录 cocos/，提交推送后 GitHub Pages 生效

# 截图对比与点击测试（先起服务：python -m http.server 8323 --directory build/web-mobile）
node tools/shots.js                   # 48 个场景截图 → tools/shots/，并打印每个场景的 draw call
node tools/tap-check.js               # 模拟手指点击：菜单 → 选关 → 道具 → 放钩 → 入槽 → 挪一挪 → 暂停菜单 → 选关页翻页 / 小卖部 / 图鉴 / 签到 → 局前准备卡
```

### 道具和激励视频

局内优先用背包库存。库存为空时，每局最多看广告直接使用 3 次道具，复活另计 1 次。确认框和广告播放期间冻结局面，取消、播放失败和无效操作不扣次数。商店广告仍按原规则发放到背包。

广告位在 `assets/scripts/core/rewarded-video.ts` 的 `REWARDED_VIDEO_AD_UNIT_ID` 配置。留空走演示模式，填写微信广告单元 ID 后，只有完整观看才发奖。正式接入前用真机分别验证完整播放、提前退出、播放失败、重复触摸和切后台返回。

用上面的 `--revive` 命令复测时，机器人在首次失败后复活一次，不叠加背包道具。分母只含进入复活的对局，「差一点」按首败时的 `failGap()` 判定，达到模拟步数上限的对局另报。单道具对照采用前 100 关每关相同的 10 个种子，每局最多使用一次，不复活。清障在开局使用，暂存在槽内有 6 只时使用，其他三件在首次有对子或槽内至少 4 只时使用。未触发的局也计入该组，模拟数据只用于相对调优。

### Web 自动试玩（第 1–8 关）

需要 Node 24 和 Chrome / Edge（Linux 默认用 `google-chrome`，Windows 默认用 Edge；可用 `EDGE_PATH` 指定浏览器）。在 `cocos-port/` 下运行：

```bash
# 测本次改动：先用 Cocos Creator 3.8.8 构建，再启动上面的静态服务
node tools/playtest.js
# 测线上已部署版本，每关 3 局（可用 --attempts 1 快测）
node tools/playtest.js --url https://portfolio.horizondream.me/newGames/cocos/ --attempts 3
```

每局用独立的干净存档，仅预设目标关已解锁；机器人读取浏览器中当前钩位、池塘和槽位，通过真实触摸点击完成开局与放钩，不加成、不用道具、不复活，也不修改对局状态。关卡实时运行，全量试玩需要数分钟；随机池塘的少量样本只能用于回归观察，不代表真人胜率。

默认输出到 `tools/playtest-results/<时间>/`（可用 `--out` 指定目录）：每关首局的开局说明、每局的结算截图和 `report.json`，其中记录逐局分数、剩余时间、失败原因和逐关过关率（过关局数 ÷ 已结算局数）。启动/操作异常会使进程非零退出，不计为游戏失败；也可加 `--min-pass-rate 0.25` 要求每关至少达到 25%。

编辑器默认路径 `D:\Cocos\Creator\3.8.8\CocosCreator.exe`，可用环境变量 `COCOS_CREATOR` 覆盖。
构建脚本会自动清除 `ELECTRON_RUN_AS_NODE`（在 IDE 终端里运行时会继承这个变量，导致编辑器报 `bad option: --project`）。

## 修改画面

素材 PNG 不要手改：改 `claw-machine-demo/index.html` 里的绘制函数，然后重新导出：

```bash
cd claw-machine-demo
python -m http.server 8321            # 另开终端
node tools/export-sprites.js          # 输出到 ../cocos-port/assets/game-art/art/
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
  - 超时复活保留团子并加 15 秒，满槽免费消一组或腾 3 格并加 10 秒。限钩关复活至少保留 5 钩，连击关恢复最高连击。复活后有 3 秒准备时间，出钩提前结束
  - 槽内达到 4 只后，池中同款与万能团子偏向浅水区；同一关连败 2 次加 8 秒并少一款，连败 3 次开局送 1 个魔法棒
  - 达成目标后有 1.6 秒庆祝收尾（剩余时间折算成分数），再弹结算面板；过关保底 1 星，剩余时间达到本局开局限时的 10% 得 2 星、50% 得 3 星。前 3 关的 3 星门槛是 40%，单钩 Boss 为 25%，双钩关为 80%、双钩 Boss 为 60%
  - 操作音包括收线棘轮、槽位心跳、最后 10 秒逐秒升调的滴答提示。
- **道具防误触**　使用前预览本次收益，点遮罩取消。满槽危机时有库存的魔法棒或智能暂存可一键救场。时间或钩数耗尽时，只能使用能直接通关的魔法棒
- **新鲜感：每局不一样**（同样在 `game-core.ts`，`game.forceMod` 可在调试时固定词条）：
  - 配比随机化：关卡里的 `dolls` 只是模板，每局随机出具体哪几款、每款几组；各稀有度的款数与总组数不变，所以总分和富余组数不变
  - 新增两种目标：订单关（第 12 / 17 / 22 / 27 关，HUD 上 2~3 张小票，只有订单上的款才算进度）和连击关（第 14 / 24 关，7 秒内连着消除 3 次）
  - 局内词条：第 9 关起每局随机一条且不连续重复 —— 涨潮（周期性集体上浮）、暗流（物品被水流带着左右漂）、结伴（同款凑在一起游）、金色时刻（某一款双倍分并加 2 秒）、迷雾（深水区看不清）；喘息关和连败保护局只出结伴 / 金色时刻
- **章节专属规则**（方案见 `CHAPTER-RULES-PLAN.md`，开发计划见 `tasks/chapter-rules-dev-plan.md`；数值在 `RULE_CFG`，每关用哪条在 `LEVEL_RULES`）：
  - 第 2~5 章各一条规则：流水小湾·传送带（团子沿 3 条水道流动，上层有空隙才抓得到下层）、冰糖湖·冰面（钩子擦边会把东西推开滑走）、萤火夜潭·夜晚（只看得见钩下光柱，团子定时闪光，抓萤火虫照亮全池）、双子码头·双钩（点左 / 右半屏放对应的钩，两钩可同时下水）
  - 章内强度 1 / 1 / 2 / 3，第 5 关 Boss 关再加 Boss 变化：水道定时反向、一组团子被冻住、炸弹团子不闪光、两钩每 20 秒交换位置
  - 第 6 章星光秘境回顾：第 26~29 关各用一条 3 级规则（传送带放在喘息关），第 30 关冰面 + 夜晚两条叠加
  - 第一次见到某条规则时开局弹规则卡（存档键 `tt_rules_seen`）；选关页圆钮下有规则胶囊，局内池塘左上角常驻规则标签
  - 连败保护时规则降一级；有规则的关不再抽随机词条；每日挑战没有章节规则，仍是随机词条
- **暂停菜单与选关大厅**（规则在 `game-core.ts`，布局常量在 `renderer.ts` 顶部）：
  - 局内暂停：池塘右上方的圆章（原静音章的位置）打开暂停卡片 —— 继续游戏 / 重新开始 / 返回选关，静音章收进卡片右上角；暂停时倒计时、钩子、连击窗、危机倒计时和持续音效全部冻结，卡片盖住池塘（不能暂停着慢慢看牌）；过关收尾期间不能暂停；切到后台自动暂停；中途重开 / 退出不计入连败保护
  - 选关页改为章节翻页手账：6 章 × 5 关，每章一页（章节名 + 吉祥物团子 + 弯弯小路串起 5 个圆钮），普通关珊瑚色、喘息关薄荷色、Boss 关薰衣草色带皇冠，圆钮下是星星和目标短语，分数 / 订单 / 连击关带角标；从首页进来翻到最新解锁的一章，打完一关回来翻到刚玩的那一章
  - 选关页顶栏：回首页、总星数、金币、静音；底部「继续闯关」直接开最新解锁的一关；底栏入口：小卖部 / 图鉴 / 签到（`HUB_TABS` 加一项即可扩展）
  - 常驻小卖部：四种道具原价、可重复购买；关后小卖部仍是 3 条随机折扣、每条限购 1 个
  - 团子图鉴：6 款团子 + 万能团子 + 时钟星 + 两种障碍，分值与重量取自 `ITEMS`
  - 每日签到：7 天一轮（`SIGN_REWARDS`），每天一次，漏签不清零，签满后重新开始；今天没签时底栏有红点；存档键 `tt_sign`
- **竞品对标第一期：救场、情绪卡点、连胜**（详见 `tasks/plan.md`）：
  - 智能暂存（90 币，新存档送 1 个）优先挪走落单团子，最多暂存 3 只，可手动放回，能与槽中团子凑三时自动消除。复活保留暂存区
  - 失败面板写出「进度 cur / n · 只差 X 组 / 分 / 连」，离目标很近时标红；有连胜时提示「放弃就会中断」
  - 开局连胜奖励（存档键 `tt_winstreak`）：连胜 1 / 2 / 3 局送强力抓 1 / 2 / 3 钩，连胜 2 起 +5 秒，连胜 3 起池里多 1 只万能团子；失败后放弃、中途退出或重开清零，复活后过关不算中断
  - 局前准备卡：第 2 关起从选关页、小卖部、失败面板「重新开始」进关前先弹出，可花金币勾选「加时 +10 秒」（40 币）「万能团子 +1」（60 币），并显示当前连胜奖励
- 池塘团子按半径 20 导出后缩放显示，描边在 1.6–2.5px 间变化（原型固定 2px），肉眼基本看不出
- 水面波纹的裁剪用矩形遮罩（原型是圆角矩形），波纹不经过圆角区域，看不出区别
- 字体粗细只有常规/粗体两档（与浏览器在 Windows 上的表现一致）

## 性能

每次改动合并前都要做性能回归：在相同设备、分辨率和场景下对比改动前后，记录 FPS、帧耗时、draw call 和内存，并确认没有超出项目预算。用 `node tools/shots.js` 检查 Web 的 draw call；微信小游戏还需在目标手机上实测，不能用 Web 结果替代。

- 发布包 2.76 MB（引擎 1.64 MB，已裁掉 Spine、龙骨、物理、瓦片地图、视频等 9 个用不到的模块）
- 最复杂的第 8 关画面 33 次 draw call（未用图集时 122 次）

## 微信云存档与排行榜

- 同一个微信账号在不同设备使用同一份云存档，不需要额外注册，也不与其他微信账号或 Web 存档合并。游戏先使用本地存档开场；首次同步时若云端无记录，会迁移本机存档。开启云功能前的主线历史最高分没有独立记录，分数榜仅能迁移仍保存在本机的个人每日挑战最高分。
- 双端存档冲突时保留最高解锁关卡、各关最高星级、最高通关得分，并合并贴纸和荣誉。金币、背包、乐园布局等会增减的状态按较新的存档，不累加（设备时间应为自动设置）。同步请求失败不影响本地玩法；局内不切换云存档，回到安全页面再同步。
- 首页「我的信息」使用当前微信账号读取云资料；首次登录分配排行榜风格的随机昵称与随机游戏头像，可换随机昵称、手动输入 1–12 字或主动授权使用微信头像昵称。头像昵称授权不是登录或游玩的前置条件。「换头像」可选择已在乐园合成至 3 级的团子；云端有乐园图鉴时也会检查解锁进度。游戏昵称和游戏头像会显示在全服榜与模拟榜；Web 资料仅保存在本机，不参与云存档。
- 好友榜由微信开放数据域读取，仅显示微信好友，按解锁关卡、总星数排序，仍使用微信好友资料。全服榜按最高单局通关得分显示前 20 名及个人名次，同分并列；有资料时显示游戏昵称，旧账号无资料时显示匿名编号。全服分数来自客户端结算，不作为有价值的奖励或反作弊凭据；每日挑战和手账周赛仍是本地模拟榜。
- 若未配置云开发、平台不支持榜单或榜单加载失败/无记录，好友榜和全服榜显示带本人记录的本地模拟榜，不将模拟名次计入真实排行。成功获取真实记录后改用真实榜单。

### 在微信开发者工具中配置

1. 打开小游戏 `wxf13e2c075af69d2e` 的「云开发」，选择已配置的环境 `cloud1-d4gxtkl4l255705fc`。如需切换环境，修改 `assets/scripts/core/wechat-cloud.ts` 中的 `CLOUD_ENV_ID`；留空时只使用本地存档和模拟排行榜。
2. 在云数据库创建 `game_accounts` 和 `users`，均设为**仅管理员可读写**。`game_accounts` 创建 `score` 降序索引；`users` 用内置 `_id` 索引，不需额外索引。由云函数通过微信上下文取当前玩家身份，不向客户端开放数据库权限。
3. 用 Cocos Creator 3.8.8 构建 `wechatgame`，然后在 `cocos-port/` 执行 `node tools/prepare-wechat-cloud.js`（非默认目录可作为第一个参数传入）。该工具保留生成的 Cocos 分包配置并加入开放数据域、云函数根目录和云函数打包忽略规则。每次重新构建后都需要执行。
4. 在微信开发者工具导入处理后的构建目录，选择同一云环境，在 `cloudfunctions/gameAccount` 上执行「上传并部署：云端安装依赖」。检查 `config.json` 中小游戏文本审核权限 `wxa.game.contentSpam.msgSecCheck` 生效，并在隐私保护指引配置玩家主动授权使用的昵称和头像；如需展示微信头像，按小程序平台规则配置实际使用的微信头像下载域名。仅在获准后部署云函数或上传小游戏；准备脚本不会发送任何内容。
5. 用两部手机的同一微信账号验证本机旧存档迁移、另一部手机恢复及断网重连；用两个好友账号和一个非好友账号验证好友榜与全服榜。对照同设备改动前后记录复杂关卡和打开好友榜时的 FPS、帧耗时、Draw Call、堆内存，以及开发者工具里的主包体积。主包须小于 4 MB，堆内存预算 18.2 MB；Node 测试不能替代真机测试。

### 无头命令行构建与 `miniprogram-ci` 上传

- **上传私钥环境变量**：`WECHAT_MINIGAME_KEY_PATH`（指向仓库外固定路径 `C:\Users\WHR\.wechat\private.wxf13e2c075af69d2e.key`；严禁将 `.key` 放入仓库，也严禁读取/输出密钥内容，仅以文件路径传参）。
- **完整构建流程**：清除 `ELECTRON_RUN_AS_NODE` 后使用 `CocosCreator.exe --project <repo>/cocos-port --build "configPath=<repo>/cocos-port/wechatgame-build.json"` 构建（退出码 `36` 为成功），再执行 `node tools/prepare-wechat-cloud.js` 并校验主包 `< 4 MB`。
- **命令行上传（须先获用户明确指令）**：
  ```powershell
  npx --yes miniprogram-ci upload --appid wxf13e2c075af69d2e --pp cocos-port/build/wechatgame --pkp "$env:WECHAT_MINIGAME_KEY_PATH" --project-type miniGame --uv 1.1.1 --ud "版本说明" -r 1 --use-project-config true
  ```

## 后续：上架小游戏

- 构建平台改为 `wechatgame` / `bytedance-mini-game` 即可产出小游戏包
- 微信端首批常用音效和配音最多额外等待 500 ms。首屏后单路分批预解码其他局内音效，乐园等低频资源等空闲再加载。播放时只读缓存，未就绪不补播。单条解码失败或无增益节点时复用六个 Cocos AudioSource。
- 微信端含人声共用六个播放名额。奖励和人声保留完整尾音，满载时高优先级只替换普通音。消除、金币、星星和结算等的回放增益相对普通抓取高约 3.5 dB。用 `node tools/audio-playtest.mjs` 做四关离线回放。
- 不加载背景音乐、狂热节拍或长进化配乐，保留进化闪光与合成提示。旧音乐设置仅兼容存档。
- 重新生成音效：使用 Node 24、Chromium（通过 `EDGE_PATH` 指定可执行文件）和 FFmpeg，运行 `node tools/render-audio.mjs`。可加 `--only=twinPair,praiseClutch` 只渲染指定录音。运行 `node tools/normalize-audio.mjs --check` 审计响度；关键音效峰值低于下限会返回非零退出码。
- 待接入或验证的功能包括正式广告位与真机验收、滑落挽回、`wx.vibrateShort` 震动、分享、抖音侧边栏复访
