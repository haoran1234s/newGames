/**
 * 微信小游戏低内存一键构建与无头上传脚本
 *
 * 解决本机剩余虚拟内存较低（< 5.5 GB）时：
 *   1. Cocos CLI debug=false 并发 15 个 jest-worker 卡死或 OOM（errno -4094）
 *   2. miniprogram-ci 重复压缩/转译触发 V8 Zone Allocation OOM 且静默退出码 0
 *
 * 完整流水线：
 *   低内存构建（debug=true, sourceMaps=false）→ 还原误触图集 .meta → 注入云配置与开放数据域
 *   → 关闭 engine.debug + 单进程 Terser 压缩 → 主包 < 4 MB 红线校验
 *   → 产物跳过重复压缩/转译配置 → miniprogram-ci 单线程上传并强校验 upload done
 *
 * 用法（在 cocos-port/ 目录或仓库根目录均可运行）：
 *   node tools/wechat-release.js --uv 1.1.3 --ud "本次更新说明"
 *   node tools/wechat-release.js --build-only
 *   node tools/wechat-release.js --upload-only --uv 1.1.3
 *   node tools/wechat-release.js --dry-run
 *
 * 环境变量：
 *   COCOS_CREATOR            编辑器路径，默认 D:\Cocos\Creator\3.8.8\CocosCreator.exe
 *   WECHAT_MINIGAME_KEY_PATH 上传私钥文件路径（仅传给 --pkp，本脚本绝不读取或输出密钥内容）
 */
'use strict';

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(ROOT, '..');
const OUT_DIR = path.join(ROOT, 'build', 'wechatgame');
const BASE_CONFIG_PATH = path.join(ROOT, 'wechatgame-build.json');
const PREPARE_SCRIPT = path.join(__dirname, 'prepare-wechat-cloud.js');
const BUILD_LOG_PATH = path.join(ROOT, 'build-cli.log');
const DEFAULT_CREATOR = 'D:\\Cocos\\Creator\\3.8.8\\CocosCreator.exe';
const ATLAS_REL_PATHS = ['cocos-port/assets/game-art/art/atlas', 'cocos-port/assets/game-art/art/home-atlas'];
const COCOS_SUCCESS_CODE = 36;
const MAIN_LIMIT_BYTES = 4 * 1024 * 1024;
// 微信还会计算上传元数据，给 30 MB 总包上限预留 512 KiB。
const UPLOAD_BUDGET = 30 * 1024 * 1024 - 512 * 1024;

/**
 * 解析命令行参数
 * @param {string[]} argv 原始参数数组（不含 node 与脚本路径）
 */
function parseArgs(argv) {
  const opts = {
    version: '',
    desc: '',
    robot: 1,
    buildOnly: false,
    uploadOnly: false,
    skipMinify: false,
    keepMeta: false,
    dryRun: false,
    help: false,
    internalMinifyDir: '',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--build-only') {
      opts.buildOnly = true;
    } else if (arg === '--upload-only') {
      opts.uploadOnly = true;
    } else if (arg === '--skip-minify') {
      opts.skipMinify = true;
    } else if (arg === '--keep-meta') {
      opts.keepMeta = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--uv' || arg === '--version') {
      opts.version = readNextValue(argv, ++i, arg);
    } else if (arg.startsWith('--uv=') || arg.startsWith('--version=')) {
      opts.version = arg.slice(arg.indexOf('=') + 1);
    } else if (arg === '--ud' || arg === '--desc') {
      opts.desc = readNextValue(argv, ++i, arg);
    } else if (arg.startsWith('--ud=') || arg.startsWith('--desc=')) {
      opts.desc = arg.slice(arg.indexOf('=') + 1);
    } else if (arg === '-r' || arg === '--robot') {
      opts.robot = parseRobot(readNextValue(argv, ++i, arg));
    } else if (arg.startsWith('--robot=')) {
      opts.robot = parseRobot(arg.slice(arg.indexOf('=') + 1));
    } else if (arg === '--__internal-minify') {
      opts.internalMinifyDir = readNextValue(argv, ++i, arg);
    } else {
      throw new Error(`未知参数：${arg}（可用 --help 查看用法）`);
    }
  }

  if (opts.buildOnly && opts.uploadOnly) {
    throw new Error('--build-only 与 --upload-only 不能同时使用');
  }
  return opts;
}

function readNextValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val.startsWith('-')) {
    throw new Error(`参数 ${flag} 缺少取值`);
  }
  return val;
}

function parseRobot(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 30) {
    throw new Error(`机器人编号必须为 1~30 的整数，收到：${raw}`);
  }
  return n;
}

function printHelp() {
  console.log([
    '微信小游戏低内存一键构建与上传脚本（团子抓抓乐）',
    '',
    '用法：',
    '  node tools/wechat-release.js --uv <版本号> [--ud "版本说明"] [-r 1]',
    '  node tools/wechat-release.js --build-only',
    '  node tools/wechat-release.js --upload-only --uv <版本号> [--ud "版本说明"]',
    '  node tools/wechat-release.js --dry-run',
    '',
    '参数：',
    '  --uv, --version <ver>  上传版本号（如 1.1.3，上传时必填）',
    '  --ud, --desc <text>    版本说明（默认读取当前 Git 最新提交摘要与短哈希）',
    '  -r, --robot <1-30>     CI 上传机器人编号（默认 1）',
    '  --build-only           仅执行低内存构建、云配置注入、单进程压缩与体积校验',
    '  --upload-only          跳过构建，直接校验并上传现有 build/wechatgame',
    '  --skip-minify          跳过单进程 Terser 压缩（仅调试排查用）',
    '  --keep-meta            不自动还原 Cocos CLI 误触的未改动图集 .meta',
    '  --dry-run              仅检查本机路径、密钥路径存在性与现有产物状态',
    '  -h, --help             显示此帮助信息',
  ].join('\n'));
}

/**
 * 读取基础 wechatgame 构建配置（作为 appid / startScene 单一真相源）
 */
function readBaseBuildConfig(configPath = BASE_CONFIG_PATH) {
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const appid = cfg?.packages?.wechatgame?.appid;
  if (!appid) {
    throw new Error(`构建配置缺少 packages.wechatgame.appid：${configPath}`);
  }
  return { config: cfg, appid };
}

/**
 * 解析微信上传私钥路径（严格只检查路径存在性，绝不读取或打印密钥文件内容）
 */
function resolveKeyPath(appid) {
  const fromProcess = (process.env.WECHAT_MINIGAME_KEY_PATH ?? '').trim();
  if (fromProcess) {
    return { keyPath: fromProcess, exists: fs.existsSync(fromProcess), source: '进程环境变量 WECHAT_MINIGAME_KEY_PATH' };
  }

  if (process.platform === 'win32') {
    const r = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('WECHAT_MINIGAME_KEY_PATH', 'User')"],
      { encoding: 'utf8', windowsHide: true },
    );
    const fromUser = (r.stdout ?? '').trim();
    if (fromUser) {
      return { keyPath: fromUser, exists: fs.existsSync(fromUser), source: '用户级环境变量 WECHAT_MINIGAME_KEY_PATH' };
    }
  }

  const fallback = path.join(os.homedir(), '.wechat', `private.${appid}.key`);
  return { keyPath: fallback, exists: fs.existsSync(fallback), source: '默认路径 ~/.wechat/' };
}

/**
 * 获取默认版本说明（最近一条 Git 提交主题 + 短哈希）
 */
function resolveDefaultDesc(version) {
  const r = spawnSync('git', ['log', '-1', '--format=%s (%h)'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  const line = (r.stdout ?? '').trim();
  if (r.status === 0 && line) {
    return line;
  }
  return `微信小游戏构建上传 v${version}`;
}

/**
 * 读取图集目录当前已有改动的相对路径集合，用于构建后仅还原本次误触的 .png.meta
 */
function snapshotDirtyAtlasMetas() {
  const r = spawnSync('git', ['status', '--porcelain', '--', ...ATLAS_REL_PATHS], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0) {
    return null;
  }
  const dirty = new Set();
  for (const rawLine of (r.stdout ?? '').split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const rel = rawLine.slice(3).trim().replace(/^"|"$/g, '');
    if (rel.endsWith('.png.meta')) {
      dirty.add(rel);
    }
  }
  return dirty;
}

/**
 * 仅还原本次 Cocos 构建新增触碰的未改动图集 .meta 文件
 */
function restoreUntouchedAtlasMetas(beforeSet) {
  if (!beforeSet) return 0;
  const afterSet = snapshotDirtyAtlasMetas();
  if (!afterSet) return 0;
  const toRestore = [...afterSet].filter(p => !beforeSet.has(p));
  if (toRestore.length === 0) return 0;

  const r = spawnSync('git', ['checkout', '--', ...toRestore], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.status !== 0) {
    console.warn(`⚠ 还原误触图集 .meta 失败，请手动检查 git status：${(r.stderr ?? '').trim()}`);
    return 0;
  }
  return toRestore.length;
}

/**
 * 构造调用 npx 的命令与参数（Windows 优先直调 node + npx-cli.js，避免 cmd.exe 破坏中文与括号参数）
 */
function buildNpxInvocation(npxArgs) {
  const npxCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  if (fs.existsSync(npxCli)) {
    return { command: process.execPath, args: [npxCli, ...npxArgs], shell: false };
  }
  return { command: 'npx', args: npxArgs, shell: process.platform === 'win32' };
}

/**
 * 流式执行子进程：实时输出到当前终端，同时收集完整文本供结果核验，并确保句柄显式清理
 */
function runStreamingCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? ROOT,
      env: options.env ?? process.env,
      shell: Boolean(options.shell),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const onData = (stream) => (chunk) => {
      const text = chunk.toString('utf8');
      output += text;
      stream.write(text);
    };
    const onStdout = onData(process.stdout);
    const onStderr = onData(process.stderr);
    const onSigInt = () => {
      if (!child.killed) {
        try { child.kill(); } catch { /* 忽略已退出子进程 */ }
      }
    };

    child.stdout.on('data', onStdout);
    child.stderr.on('data', onStderr);
    process.once('SIGINT', onSigInt);

    const cleanup = () => {
      process.removeListener('SIGINT', onSigInt);
      child.stdout.removeListener('data', onStdout);
      child.stderr.removeListener('data', onStderr);
    };

    child.once('error', (err) => {
      cleanup();
      reject(err);
    });
    child.once('close', (code) => {
      cleanup();
      resolve({ code: code ?? 1, output });
    });
  });
}

/**
 * 阶段 1：执行 Cocos Creator 低内存构建（debug=true, sourceMaps=false）
 */
function runLowMemCocosBuild(baseConfig, keepMeta) {
  const creator = process.env.COCOS_CREATOR ?? DEFAULT_CREATOR;
  if (!fs.existsSync(creator)) {
    throw new Error(`未找到 Cocos Creator 可执行文件：${creator}（可通过 COCOS_CREATOR 环境变量指定）`);
  }

  const beforeMetaSet = keepMeta ? null : snapshotDirtyAtlasMetas();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuanzi-wx-build-'));
  const tmpConfigPath = path.join(tmpDir, 'wechatgame-build-lowmem.json');

  try {
    const lowMemConfig = { ...baseConfig, debug: true, sourceMaps: false };
    fs.writeFileSync(tmpConfigPath, JSON.stringify(lowMemConfig, null, 2) + '\n', 'utf8');

    fs.rmSync(OUT_DIR, { recursive: true, force: true });

    // IDE/Electron 宿主会注入 ELECTRON_RUN_AS_NODE=1，必须清除否则 Cocos CLI 参数解析失败
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    console.log('[1/5] 开始 Cocos 低内存无头构建（debug=true, sourceMaps=false）…');
    const t0 = Date.now();
    const res = spawnSync(creator, ['--project', ROOT, '--build', `configPath=${tmpConfigPath}`], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
    const fullLog = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    fs.writeFileSync(BUILD_LOG_PATH, fullLog, 'utf8');

    const gameJsonPath = path.join(OUT_DIR, 'game.json');
    const ok = res.status === COCOS_SUCCESS_CODE && fs.existsSync(gameJsonPath) && fs.statSync(gameJsonPath).mtimeMs >= t0;
    if (!ok) {
      const tail = fullLog.split(/\r?\n/).slice(-25).join('\n');
      throw new Error(
        `Cocos 构建失败（退出码 ${res.status}，预期 ${COCOS_SUCCESS_CODE}，用时 ${elapsedSec}s，详见 ${path.relative(REPO_ROOT, BUILD_LOG_PATH)}）\n${tail}`,
      );
    }

    const restored = restoreUntouchedAtlasMetas(beforeMetaSet);
    const metaHint = restored > 0 ? `，已还原 ${restored} 个无关图集 .meta` : '';
    console.log(`✓ [1/5] Cocos 构建完成（退出码 36，用时 ${elapsedSec}s${metaHint}）`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * 阶段 2：注入云开发配置与开放数据域，并校验关键字段
 */
function runPrepareCloudAndVerify(outDir = OUT_DIR) {
  console.log('[2/5] 注入微信云开发配置与开放数据域…');
  const res = spawnSync(process.execPath, [PREPARE_SCRIPT, outDir], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`prepare-wechat-cloud.js 执行失败（退出码 ${res.status}）`);
  }
  verifyWechatBundleConfig(outDir);
  console.log('✓ [2/5] 云开发与开放数据域配置校验通过');
}

/**
 * 校验 game.json 与 project.config.json 必需配置项
 */
function verifyWechatBundleConfig(outDir) {
  const gameFile = path.join(outDir, 'game.json');
  const cfgFile = path.join(outDir, 'project.config.json');
  if (!fs.existsSync(gameFile) || !fs.existsSync(cfgFile)) {
    throw new Error(`构建产物不完整，缺少 game.json 或 project.config.json：${outDir}`);
  }

  const game = JSON.parse(fs.readFileSync(gameFile, 'utf8'));
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));

  if (game.openDataContext !== 'open-data-context') {
    throw new Error(`game.json 缺少 openDataContext="open-data-context"`);
  }
  const subpackages = Array.isArray(game.subpackages) ? game.subpackages : [];
  if (!subpackages.some(item => item && item.name === 'game-art')) {
    throw new Error('game.json 缺少 game-art 分包配置，主包可能会超出 4 MB 上限');
  }
  if (cfg.cloudfunctionRoot !== 'cloudfunctions/') {
    throw new Error('project.config.json 缺少 cloudfunctionRoot="cloudfunctions/"');
  }
  const ignores = cfg?.packOptions?.ignore;
  if (!Array.isArray(ignores) || !ignores.some(item => item && item.type === 'folder' && item.value === 'cloudfunctions')) {
    throw new Error('project.config.json 的 packOptions.ignore 未忽略 cloudfunctions');
  }
}

/**
 * 将产物中的 engine.debug 置为 false（补偿低内存构建开启 debug=true）
 */
function patchSettingsDebugFalse(outDir) {
  const settingsPath = path.join(outDir, 'src', 'settings.json');
  if (!fs.existsSync(settingsPath)) {
    throw new Error(`未找到构建产物 settings.json：${settingsPath}`);
  }
  const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  if (settings.engine && typeof settings.engine === 'object') {
    settings.engine.debug = false;
  }
  fs.writeFileSync(settingsPath, JSON.stringify(settings), 'utf8');
}

/**
 * 修正低内存构建（debug=true）生成的 application.js：
 *  - 关闭 this.showFPS（避免正式/体验版弹出 Cocos 性能面板）
 *  - 将 DebugMode.INFO 降级为 DebugMode.ERROR（减少生产环境引擎日志开销）
 */
function patchApplicationRelease(outDir) {
  const appPath = path.join(outDir, 'application.js');
  if (!fs.existsSync(appPath)) {
    throw new Error(`未找到构建产物 application.js：${appPath}`);
  }
  let src = fs.readFileSync(appPath, 'utf8');
  src = src.replace(/(\bthis\.showFPS\s*=\s*)(?:true|!0)\b/g, '$1false');
  src = src.replace(/(\bDebugMode\.)INFO\b/g, '$1ERROR');
  if (/\bthis\.showFPS\s*=\s*(?:true|!0)\b/.test(src) || /\bDebugMode\.INFO\b/.test(src)) {
    throw new Error(`application.js 生产发布参数修正未生效：${appPath}`);
  }
  fs.writeFileSync(appPath, src, 'utf8');
}

/**
 * 收集构建产物下除 cloudfunctions 外的全部 .js 文件
 */
function collectJsFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'cloudfunctions') continue;
      collectJsFiles(full, out);
    } else if (ent.isFile() && ent.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * 从当前运行环境（含 npx -p terser 注入的 PATH）加载 terser
 */
function tryLoadTerser() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.resolve(dir, '..', 'terser');
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return require(candidate);
    }
  }
  try {
    return require('terser');
  } catch {
    return null;
  }
}

/**
 * 单进程串行压缩构建产物 JS（峰值内存远低于并发 worker）
 */
async function minifyDirInProcess(outDir, terser) {
  const jsFiles = collectJsFiles(outDir);
  let beforeBytes = 0;
  let afterBytes = 0;
  let okCount = 0;

  for (const file of jsFiles) {
    const src = fs.readFileSync(file, 'utf8');
    beforeBytes += Buffer.byteLength(src, 'utf8');
    const res = await terser.minify(src, { compress: true, mangle: true });
    if (res && typeof res.code === 'string') {
      fs.writeFileSync(file, res.code, 'utf8');
      afterBytes += Buffer.byteLength(res.code, 'utf8');
      okCount++;
    } else {
      afterBytes += Buffer.byteLength(src, 'utf8');
    }
  }
  return { count: jsFiles.length, okCount, beforeBytes, afterBytes };
}

/**
 * 阶段 3：关闭 engine.debug 并单进程 Terser 压缩所有产物 JS
 */
async function runSingleProcessMinify(outDir = OUT_DIR) {
  console.log('[3/5] 关闭 engine.debug / showFPS / DebugMode.INFO 并单进程 Terser 压缩产物 JS…');
  const t0 = Date.now();
  patchSettingsDebugFalse(outDir);
  patchApplicationRelease(outDir);

  const localTerser = tryLoadTerser();
  if (localTerser) {
    const stats = await minifyDirInProcess(outDir, localTerser);
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(
      `✓ [3/5] 已压缩 ${stats.okCount}/${stats.count} 个 JS：${formatMb(stats.beforeBytes)} -> ${formatMb(stats.afterBytes)}（${sec}s）`,
    );
    return;
  }

  // 未安装本地依赖时，复用 npx 缓存拉起自身内部单进程压缩，不修改 package.json
  const inv = buildNpxInvocation(['--yes', '-p', 'terser', 'node', __filename, '--__internal-minify', outDir]);
  const res = spawnSync(inv.command, inv.args, {
    cwd: ROOT,
    shell: inv.shell,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`单进程 Terser 压缩失败（退出码 ${res.status}）`);
  }
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`✓ [3/5] 单进程 Terser 压缩完成（用时 ${sec}s）`);
}

/**
 * 递归统计目录字节大小
 */
function dirSizeBytes(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      total += dirSizeBytes(full);
    } else if (ent.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

/**
 * 计算主包 / 分包 / 云函数体积（字节）
 */
function measurePackageSizes(outDir) {
  const totalBytes = dirSizeBytes(outDir);
  const subBytes = dirSizeBytes(path.join(outDir, 'subpackages'));
  const cfBytes = dirSizeBytes(path.join(outDir, 'cloudfunctions'));
  const mainBytes = totalBytes - subBytes - cfBytes;
  return { totalBytes, mainBytes, subBytes, cfBytes };
}

function formatMb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** 仅处理分包内超过 1 MB 的大图集，不改原图。检查回读像素再替换。 */
function shrinkAtlas(file) {
  const src = fs.readFileSync(file);
  const w = src.readUInt32BE(16), h = src.readUInt32BE(20);
  const run = (args, input) => {
    const result = spawnSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 128 * 1024 * 1024 });
    if (result.error || result.status !== 0) throw result.error || new Error(result.stderr.toString());
    return result.stdout;
  };
  const decode = input => run(['-i', 'pipe:0', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], input);
  const pixels = decode(src);
  if (pixels.length !== w * h * 4) throw new Error('图集尺寸异常 ' + file);
  for (let i = 0; i < pixels.length; i++) {
    if (i % 4 !== 3) pixels[i] = Math.round(Math.round(pixels[i] * 31 / 255) * 255 / 31);
  }
  const out = run(['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', w + 'x' + h,
    '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'png', '-pred', 'mixed', '-compression_level', '9',
    '-f', 'image2pipe', 'pipe:1'], pixels);
  if (out.length >= src.length) return 0;
  if (out.readUInt32BE(16) !== w || out.readUInt32BE(20) !== h || !decode(out).equals(pixels)) {
    throw new Error('图集像素校验失败 ' + file);
  }
  fs.writeFileSync(file, out);
  return src.length - out.length;
}

function checkMainPackageLimit(outDir = OUT_DIR) {
  let sizes = measurePackageSizes(outDir);
  let total = sizes.mainBytes + sizes.subBytes;
  if (total > UPLOAD_BUDGET && sizes.mainBytes < MAIN_LIMIT_BYTES) {
    const root = path.join(outDir, 'subpackages');
    const files = fs.readdirSync(root, { recursive: true }).filter(f => f.endsWith('.png'))
      .map(f => path.join(root, f)).map(file => ({ file, size: fs.statSync(file).size }))
      .filter(f => f.size > 1024 * 1024).sort((a, b) => b.size - a.size);
    for (const { file } of files) {
      const saved = shrinkAtlas(file);
      console.log('图集压缩', path.basename(file), '节省', formatMb(saved));
      total -= saved;
      if (total <= UPLOAD_BUDGET) break;
    }
    sizes = measurePackageSizes(outDir);
  }
  console.log(
    `[4/5] 体积校验：主包 ${formatMb(sizes.mainBytes)}（上限 4.00 MB），分包 ${formatMb(sizes.subBytes)}，云函数(上传忽略) ${formatMb(sizes.cfBytes)}`,
  );
  if (sizes.mainBytes >= MAIN_LIMIT_BYTES) {
    throw new Error(`主包体积 ${formatMb(sizes.mainBytes)} 超出微信小游戏 4.00 MB 红线，已中止上传`);
  }
  const uploadBytes = sizes.mainBytes + sizes.subBytes;
  if (uploadBytes > UPLOAD_BUDGET) throw new Error('微信总包 ' + formatMb(uploadBytes) + ' 超过安全预算，已中止上传');
  console.log('✓ [4/5] 微信总包', formatMb(uploadBytes), '符合预算');
  return sizes;
}

/**
 * 仅在构建产物 project.config.json 中关闭重复压缩与冗余 ES6 转译，避免 miniprogram-ci 多线程 V8 OOM
 */
function patchProjectConfigForLowMemUpload(outDir) {
  const cfgFile = path.join(outDir, 'project.config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const setting = cfg.setting && typeof cfg.setting === 'object' ? cfg.setting : (cfg.setting = {});
  setting.minified = false;
  setting.enhance = false;
  setting.es6 = false;
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

/**
 * 强校验 miniprogram-ci 上传是否真正完成（防 OOM 后静默返回退出码 0）
 */
function isUploadLogSuccessful(exitCode, output) {
  if (exitCode !== 0) return false;
  if (/FATAL ERROR:\s*(?:Zone Allocation failed|.*out of memory)/i.test(output)) return false;
  return /"message"\s*:\s*"upload"\s*,\s*"status"\s*:\s*"done"/.test(output);
}

/**
 * 阶段 5：写入产物低内存上传配置并执行 miniprogram-ci upload
 */
async function runMiniprogramUpload({ appid, keyPath, version, desc, robot, outDir = OUT_DIR }) {
  patchProjectConfigForLowMemUpload(outDir);
  console.log(`[5/5] 开始 miniprogram-ci 无头上传（AppID=${appid}, v${version}, robot=${robot}）…`);
  console.log(`      版本说明：${desc}`);

  const t0 = Date.now();
  const inv = buildNpxInvocation([
    '--yes',
    'miniprogram-ci',
    'upload',
    '--appid', appid,
    '--pp', outDir,
    '--pkp', keyPath,
    '--project-type', 'miniGame',
    '--uv', version,
    '--ud', desc,
    '-r', String(robot),
    '--threads', '1',
    '--use-project-config', 'true',
  ]);

  const { code, output } = await runStreamingCommand(inv.command, inv.args, {
    cwd: REPO_ROOT,
    shell: inv.shell,
  });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);

  if (!isUploadLogSuccessful(code, output)) {
    const oomHint = /Zone Allocation failed|out of memory/i.test(output)
      ? '（检测到 V8 内存不足，建议释放约 1~2 GB 本机内存后重试）'
      : '（未在日志中检测到 "message":"upload","status":"done"）';
    throw new Error(`miniprogram-ci 上传未成功完成（退出码 ${code}，用时 ${sec}s）${oomHint}`);
  }

  console.log(`✓ [5/5] 微信小游戏 v${version} 上传成功（用时 ${sec}s）`);
}

/**
 * --dry-run：仅检查本机配置、密钥路径存在性与现有产物状态，不构建也不上传
 */
function runDryRun(appid) {
  const creator = process.env.COCOS_CREATOR ?? DEFAULT_CREATOR;
  const keyInfo = resolveKeyPath(appid);
  console.log('=== 微信小游戏低内存发布自检（dry-run）===');
  console.log(`- AppID：${appid}`);
  console.log(`- Cocos Creator：${fs.existsSync(creator) ? '✓ 已就绪' : '✗ 未找到'}（${creator}）`);
  console.log(`- 上传私钥路径：${keyInfo.exists ? '✓ 文件存在' : '✗ 文件不存在'}（来源：${keyInfo.source}）`);
  if (fs.existsSync(path.join(OUT_DIR, 'game.json'))) {
    verifyWechatBundleConfig(OUT_DIR);
    const sizes = measurePackageSizes(OUT_DIR);
    console.log(
      `- 现有产物：✓ build/wechatgame（主包 ${formatMb(sizes.mainBytes)} / 分包 ${formatMb(sizes.subBytes)}）`,
    );
  } else {
    console.log('- 现有产物：暂无 build/wechatgame（执行正式命令时将重新构建）');
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  // 内部子进程模式：由 npx -p terser 拉起，单进程压缩目标目录后即退出
  if (opts.internalMinifyDir) {
    const terser = tryLoadTerser();
    if (!terser) {
      throw new Error('未能从运行环境加载 terser');
    }
    const stats = await minifyDirInProcess(path.resolve(opts.internalMinifyDir), terser);
    console.log(
      `  已压缩 ${stats.okCount}/${stats.count} 个 JS：${formatMb(stats.beforeBytes)} -> ${formatMb(stats.afterBytes)}`,
    );
    return;
  }

  const { config: baseConfig, appid } = readBaseBuildConfig();
  if (opts.dryRun) {
    runDryRun(appid);
    return;
  }

  const needUpload = !opts.buildOnly;
  let keyPath = '';
  if (needUpload) {
    if (!opts.version) {
      throw new Error('上传模式必须通过 --uv <版本号> 指定版本号（例如 --uv 1.1.3），仅构建请加 --build-only');
    }
    const keyInfo = resolveKeyPath(appid);
    if (!keyInfo.exists) {
      throw new Error(
        `未找到微信小游戏上传私钥文件（已检查 ${keyInfo.source}），请配置 WECHAT_MINIGAME_KEY_PATH 环境变量后重试`,
      );
    }
    keyPath = keyInfo.keyPath;
  }

  const totalT0 = Date.now();

  if (!opts.uploadOnly) {
    runLowMemCocosBuild(baseConfig, opts.keepMeta);
    runPrepareCloudAndVerify(OUT_DIR);
    if (!opts.skipMinify) {
      await runSingleProcessMinify(OUT_DIR);
    } else {
      patchSettingsDebugFalse(OUT_DIR);
      patchApplicationRelease(OUT_DIR);
      console.log('⚠ [3/5] 已按 --skip-minify 跳过 Terser 压缩（仍已关闭 engine.debug / showFPS）');
    }
  } else {
    verifyWechatBundleConfig(OUT_DIR);
    console.log('↷ 已按 --upload-only 跳过构建，复用现有 build/wechatgame');
  }

  checkMainPackageLimit(OUT_DIR);

  if (needUpload) {
    const desc = opts.desc || resolveDefaultDesc(opts.version);
    await runMiniprogramUpload({
      appid,
      keyPath,
      version: opts.version,
      desc,
      robot: opts.robot,
      outDir: OUT_DIR,
    });
  }

  const totalSec = ((Date.now() - totalT0) / 1000).toFixed(1);
  console.log(`=== 全部完成，总耗时 ${totalSec}s ===`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  verifyWechatBundleConfig,
  patchSettingsDebugFalse,
  patchApplicationRelease,
  patchProjectConfigForLowMemUpload,
  measurePackageSizes,
  checkMainPackageLimit,
  isUploadLogSuccessful,
  collectJsFiles,
};
