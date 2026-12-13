# 项目规范 · newGames（团子抓抓乐）

## 基本工程约定

- 工作区主工程位于 `cocos-port/`（Cocos Creator 3.8.8，TypeScript），HTML 原型位于 `claw-machine-demo/`。
- Node 单测命令：`node --test test/core.test.ts test/garden.test.ts test/rules.test.ts test/renderer.test.ts test/art.test.ts test/ctx2d.test.ts`（Windows 下 `test/wechat-cloud.test.ts` 受 `URL.pathname` 盘符影响可单独留意）。
- 调用 `CocosCreator.exe`（默认 `D:\Cocos\Creator\3.8.8\CocosCreator.exe`）前务必清除 `ELECTRON_RUN_AS_NODE` 且通过 Node `spawnSync` 等待退出；退出码 **`36`** 表示成功；构建后检查并还原无关图集 `.meta` 改动。

## 微信小游戏构建与无头上传规范（必读）

- **AppID**：`wxf13e2c075af69d2e`
- **云开发环境 ID**：`cloud1-d4gxtkl4l255705fc`（`cocos-port/assets/scripts/core/wechat-cloud.ts`）
- **上传私钥固定约定**：
  - 仓库外路径：`%USERPROFILE%\.wechat\private.wxf13e2c075af69d2e.key`（本机用户级环境变量 `WECHAT_MINIGAME_KEY_PATH` 已指向该路径）。
  - **严禁读取、打印或提交 `.key` 私钥文件内容**；仅允许在执行上传时将该环境变量或路径作为 CLI `--pkp` 参数传递。
  - 核查上传条件时，必须先检测 `$env:WECHAT_MINIGAME_KEY_PATH`、`[Environment]::GetEnvironmentVariable('WECHAT_MINIGAME_KEY_PATH', 'User')` 与 `%USERPROFILE%\.wechat\private.wxf13e2c075af69d2e.key` 是否存在，**禁止未查环境变量就断言缺少密钥**。
- **构建与发布强约束**：
  - **打包上传前必须拉取最新代码**：每次执行打包、构建或上传（包括微信小游戏与 Web 在线版）前，必须先执行 `git status --short`、`git fetch` 与 `git pull --ff-only`（确保本地同步到远端最新提交），核对最新 `git log -1 --oneline` 后再开始打包；若存在未提交改动、分支分叉或冲突导致无法顺利同步，必须先暂停并向用户确认，严禁基于旧版本代码直接打包上传。
  - 仅在用户明确要求构建/上传/发布时执行；详尽命令、参数校验与验收步骤见工作区技能 `deploy-newgames`（或 `cocos-port/README.md`）。
  - `wechatgame` 构建后须跑 `node tools/prepare-wechat-cloud.js` 并确认主包 `< 4 MB`；`miniprogram-ci upload` 必须带 `--project-type miniGame` 与 `--use-project-config true`。
