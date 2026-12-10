# 第 1 批：macOS 对照清单

原图见 [批准稿原图包与索引](ui-mockups/README.md)。按同一视口截取 375×667 逻辑画布对应的内容，归一到 750×1334 后做叠图，另留一张原始屏幕图检查微信胶囊和安全区。使用 [实施计划](ui-implementation-plan.md) 的 main 对照门槛（Creator 3.8.8、DevTools RC 2.02.2611301 / 基础库 3.18.1）。

| 比对原图 | 到达方式 |
|---|---|
| `01-01_home_first.png` | 游客模式清存储，等启动完成；第 1 关，0 星，「开始游戏」。干净存档可签到，会有红点；若只对照画稿无红点外观，单独先领当天签到奖励，再关签到窗。 |
| `01-02_home_returning.png` | 用通关前两关各三星的存档回到首页，今天不签到。也可仅在 DevTools 本地测试存档设置 `tt_unlock` 为字符串 `3`、`tt_stars` 为字符串 `{"1":3,"2":3}`，保存后重启；确保该存档未签到且未静音。 |
| `01-03_home_muted.png` | 同上存档，领当天签到并关闭面板，点右上角静音。重启后仍静音；除短音效外不要有 BGM。 |
| `01-04_home_boot.png` | 清缓存后编译启动，录制引擎前的首帧；如需恰好 20%，在本地构建产物 `first-screen.js` 的 `setProgress` 暂作断点/限速（该阶段按传入比例映射到 0–30%，输入 2/3 约为 20%）。不要把插桩计入性能采样。 |
| `01-05_home_loading.png` | 冷启动，录 Cocos 接棒后的资源加载阶段。若太快，只在本地验证产物将 `LoadingScreen.state.displayed` 和 `target` 暂钉到 `0.78` 并保持未完成；另录实际 30%→100%→首页。 |
| `01-06_home_error.png` | 在仅供验证的构建中暂停或让 `game-art` 资源加载失败（如临时令 `Art.load` reject）；错误页截图后解除拦截，再点「重新加载」验证恢复，不用改生产资源。 |
| `19-01_profile_normal.png` | 首页左下「我的信息」。用小猫头像和昵称「团子玩家」比对；昵称、头像取真实存档，不硬编码样例。微信才显示「使用微信头像昵称」。 |
| `19-02_profile_connecting.png` | 微信打开「我的信息」，在云登录、改名或随机名单请求未返回时截图；可在仅供验证的构建本地延迟该 Promise。游客无法保证有真实云请求，可只在本地验证产物将 `Renderer.profileBusy` 置为 true。 |
| `19-03_profile_avatar.png` | 「我的信息」→「换头像」。把猫设成当前头像，在乐园把兔、熊合成到 3 级，再比较使用中/可使用/未解锁；左右翻页检查所有既有头像仍能访问。 |
| `19-04_profile_saving.png` | 上一步点一个可用头像，在微信保存未返回时截图；需要实际云权限或本地延迟 Promise；游客可在换头像页用同一 `profileBusy` 验证显示。 |

没有新增微信 URL 参数或全局调试入口。已有 Web（非微信）入口：`__game`、`__view`、`setTestFrozen`、`advanceTime`、`render_game_to_text`；WeChat 只在本地验证产物中临时用断点或插桩。系统键盘、微信资料授权不拿游客模式结果代替真机通过。

画稿没有「我的信息」的入口或头像后续页的翻页按钮；为保留已有功能，首页继续显示该入口，12 格之后分页面，不隐藏后面的头像。首页实际签到红点、乐园/排行榜角标、关数/星数随真实数据；截图按表准备数据。微信胶囊与游戏内静音章在小安全区下须避让；平台字体、静态图压缩与动画帧会有像素差异，需在构建中量测，不将未验收画面称为 100% 还原。

发布验收：冷启和返回首页时重点测启动贴图、三张入口卡和资料弹窗（尤其头像页的文本和切页），以 main/PR/main/PR 比较 heap、FPS、draw calls、主包字节。确认 Cocos 复制了微信模板中的 `tuanzi-first-progress.png`，Web 模板中的同名封面为独立 Web 资源、不进微信包。按项目说明跑 `node tools/prepare-wechat-cloud.js` 并检查实际主包。

## 源图大小（字节，非打包大小）

| 包/目录 | 文件 | 字节 |
|---|---|---:|
| 微信主包 / `assets/resources/` | `home-paper.jpg`（375×667） | 32,195 |
| 微信主包 / `build-templates/wechatgame/` | `tuanzi-first-screen.jpg`（750×1334，替换原 134,617 字节图） | 150,773 |
| 微信主包 / `build-templates/wechatgame/` | `tuanzi-first-progress.png`（数字和水滴） | 8,885 |
| 仅 Web / `build-templates/web-mobile/` | `tuanzi-first-screen.jpg` | 150,773 |
| 仅 Web / `build-templates/web-mobile/` | `tuanzi-first-error.jpg` | 140,411 |
| 仅 Web / `build-templates/web-mobile/` | `tuanzi-first-paw.png` | 4,918 |
| `game-art/art/atlas/ui/` | `shell-avatar-active.png` / `shell-avatar-locked.png` | 2,532 / 2,419 |
| `game-art/art/atlas/ui/` | `shell-garden.png` / `shell-sign.png` / `shell-rank.png` | 2,808 / 2,743 / 2,713 |
| `game-art/art/atlas/ui/` | `shell-load.png` / `shell-start.png` / `shell-retry.png` | 3,156 / 3,950 / 3,778 |
| `game-art/art/atlas/ui/` | `shell-picker.png` / `shell-picker-back.png` | 8,557 / 2,494 |
| `game-art/art/atlas/ui/` | `shell-profile.png` / `shell-profile-action.png` / `shell-profile-entry.png` / `shell-profile-wechat.png` | 7,763 / 2,652 / 2,388 / 2,561 |

微信主包源图净增 57,236 字节；`game-art` 外壳源图共 50,514 字节，不含清单或编辑器导入元数据。以上不是实际包体或内存测量。

## macOS 对照后调整

- 入口移到首页底部进度条左侧。微信 Cocos 层静音圆章放在副标题右侧（若胶囊更低，放在胶囊下 8 逻辑像素）；微信引擎前封面的静态圆章也移到副标题右侧。Web 保留批准稿角标坐标。重验 `01-01`–`01-06` 与四个资料场景，并保留实际签到红点和头像分页。
- 主包新增 `assets/resources/home-loading/` 的 `shell-load.png`（13,743 B）、`load-fill.png`（4,984 B）、`shell-retry.png`（16,292 B），合计 35,019 B。这三张不依赖 game-art 下载，因此资源加载失败也能画出新版重试按钮。微信模板 `tuanzi-first-screen.jpg` 为 151,265 B（+492 B），修订主包源图净增 35,511 B。
- `game-art` 重新导出第 1–5 批的 79 张外壳为 8-bit RGBA，避免 256 色调色板量化；渐变有序抖动、加深软阴影，保留描边内亮边。尺寸和纹理数量不变（新增 7,280 B 的 `shell-profile-avatar.png`、缩小 `shell-profile-entry.png` 两项除外）。全部 80 张外壳为 1,403,825 B（此前 269,489 B）。压缩 PNG 增大，不能用源字节推断运行内存。
- 上次证据的绝对 heap 门槛未通过：采样的是整个模拟器 isolate 的 CDP heap，main 和第 1 批都超过 18.2 MB；资料页 draw calls 一次 +1、一次持平。实际主包 3,464,458 B 只属于上次第 1 批构建。此次修订仍需完整复测，不能沿用上次包体或性能结论。
- 只更新外壳：`python3 -B tools/gen-ui-shells.py --shells-only`，随后按顺序运行 `tools/gen-{level,play,result,collection}-shells.py`。只更新微信封面：`python3 -B tools/gen-ui-shells.py --wechat-cover-only /path/to/noto-opentype-dir`。子批文档中的源字节数为各自首次提交时的快照。

重新生成外壳：`python tools/gen-ui-shells.py /path/to/noto-opentype-dir`（Pillow、NumPy、SciPy，字体目录提供 `NotoSansCJK-Bold.ttc`）。重新导出原始美术清单或运行旧的首页素材生成器后，要再运行本命令，重新加入本批外壳及封面。
