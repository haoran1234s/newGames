/**
 * 纯 Node 零依赖精灵素材质检与棋盘格接触表工具（内置 zlib PNG 像素解码）
 *
 * 功能：
 *  1. 清单模式（默认）：逐张校验 assets/game-art/art/manifest.json 全部精灵及 .meta：
 *     - 真实 PNG / 场景 JPEG 尺寸与 manifest 一致
 *     - 具备真透明通道且含透明像素（防止 AI 输出不透明假棋盘格，screen/ 大图除外）
 *     - 非空白图（存在不透明像素）、图集单图尺寸 <= 2048px
 *     - 统计非 4 倍数尺寸比例（供微信小游戏 ETC2/ASTC 纹理压缩评估，可用 --strict-pot4 设为报错）
 *  2. 任意目录模式（--dir <路径>）：递归扫描外部素材目录（如 ../store-assets、../团子IP）
 *  3. 接触表导出（--sheet <输出.html>）：在灰白棋盘格底上按分组生成自包含 HTML 接触表，方便核对光晕/比例
 *  4. 导出 decodePngRgba / analyzeScreenshotPng / diffPngBuffers 供 tools/shots.js 复用做白屏与像素差分门禁
 *
 * 用法：
 *   node tools/check-sprites.mjs                                 # 校验 manifest.json 全量精灵
 *   node tools/check-sprites.mjs --dir ../团子IP --require-alpha # 校验外部素材目录
 *   node tools/check-sprites.mjs --sheet tools/sprites-sheet.html
 *   node tools/check-sprites.mjs --json
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ART_ROOT = join(ROOT, 'assets/game-art/art');
const MANIFEST_PATH = join(ART_ROOT, 'manifest.json');
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** 全屏/背景大图本身可以不透明（bg/paper 与 bg/home-island 铺满底色） */
const OPAQUE_ALLOWED = new Set(['bg/paper', 'bg/home-island']);
const ATLAS_MAX_DIM = 2048;

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 解码标准非隔行 8-bit PNG Buffer 为 RGBA 像素数组与元数据 */
export function decodePngRgba(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('不是合法的 PNG 文件');
  }
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = -1, interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];

  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) throw new Error(`PNG 数据块 ${type} 截断`);
    const chunk = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'tRNS') {
      trns = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!(width > 0 && height > 0)) throw new Error('PNG 缺少有效 IHDR 尺寸');
  if (interlace !== 0) throw new Error('暂不支持 Adam7 隔行 PNG');
  if (bitDepth !== 8) throw new Error(`暂不支持 ${bitDepth}-bit PNG（仅支持 8-bit）`);

  const bppMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = bppMap[colorType];
  if (!bpp) throw new Error(`不支持的 PNG colorType=${colorType}`);

  const raw = inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) throw new Error('PNG IDAT 解压长度不足');

  const scan = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x];
      const a = x >= bpp ? scan[rowOut + x - bpp] : 0;
      const b = y > 0 ? scan[prevOut + x] : 0;
      const c = x >= bpp && y > 0 ? scan[prevOut + x - bpp] : 0;
      let out = val;
      if (f === 1) out = (val + a) & 0xff;
      else if (f === 2) out = (val + b) & 0xff;
      else if (f === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (f === 4) out = (val + paeth(a, b, c)) & 0xff;
      else if (f !== 0) throw new Error(`未知 PNG 过滤类型 ${f}`);
      scan[rowOut + x] = out;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  const trnsGray = colorType === 0 && trns && trns.length >= 2 ? trns.readUInt16BE(0) : -1;
  const trnsRgb = colorType === 2 && trns && trns.length >= 6
    ? [trns.readUInt16BE(0), trns.readUInt16BE(2), trns.readUInt16BE(4)]
    : null;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      const src = y * stride + x * bpp;
      if (colorType === 6) {
        rgba[dst] = scan[src];
        rgba[dst + 1] = scan[src + 1];
        rgba[dst + 2] = scan[src + 2];
        rgba[dst + 3] = scan[src + 3];
      } else if (colorType === 2) {
        const r = scan[src], g = scan[src + 1], b = scan[src + 2];
        rgba[dst] = r; rgba[dst + 1] = g; rgba[dst + 2] = b;
        rgba[dst + 3] = trnsRgb && r === trnsRgb[0] && g === trnsRgb[1] && b === trnsRgb[2] ? 0 : 255;
      } else if (colorType === 4) {
        const g = scan[src];
        rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = scan[src + 1];
      } else if (colorType === 0) {
        const g = scan[src];
        rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g;
        rgba[dst + 3] = g === trnsGray ? 0 : 255;
      } else if (colorType === 3) {
        const idx = scan[src];
        rgba[dst] = palette ? palette[idx * 3] : 0;
        rgba[dst + 1] = palette ? palette[idx * 3 + 1] : 0;
        rgba[dst + 2] = palette ? palette[idx * 3 + 2] : 0;
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
  }

  return {
    width,
    height,
    bitDepth,
    colorType,
    hasAlphaChannel: colorType === 4 || colorType === 6 || trns !== null,
    rgba,
  };
}

/** 检测单张 PNG 精灵的尺寸、透明通道、有效内容包围盒与纹理规范 */
export function inspectPngBuffer(buf) {
  const img = decodePngRgba(buf);
  const { width, height, rgba, hasAlphaChannel } = img;
  let alphaMin = 255, alphaMax = 0;
  let transparentPixels = 0, visiblePixels = 0;
  let minX = width, minY = height, maxX = -1, maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a < alphaMin) alphaMin = a;
      if (a > alphaMax) alphaMax = a;
      if (a === 0) transparentPixels++;
      if (a > 2) {
        visiblePixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  return {
    width,
    height,
    bytes: buf.length,
    colorType: img.colorType,
    hasAlphaChannel,
    alphaMin,
    alphaMax,
    transparentPixels,
    visiblePixels,
    pot4: width % 4 === 0 && height % 4 === 0,
    contentBounds: maxX >= 0 ? [minX, minY, maxX + 1, maxY + 1] : [0, 0, 0, 0],
  };
}

/** 供截图脚本（tools/shots.js）检测画布是否白屏/纯色，返回亮度极差与非空白判定 */
export function analyzeScreenshotPng(buf) {
  const { width, height, rgba } = decodePngRgba(buf);
  // 步进采样兼顾全屏覆盖与极速（~5ms/张）
  const stepX = Math.max(1, Math.floor(width / 120));
  const stepY = Math.max(1, Math.floor(height / 180));
  let minL = 255, maxL = 0, sumL = 0, count = 0;
  const buckets = new Set();
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const i = (y * width + x) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
      sumL += l;
      count++;
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
  }
  const lumaRange = Number((maxL - minL).toFixed(1));
  const meanLuma = count ? Number((sumL / count).toFixed(1)) : 0;
  return {
    width,
    height,
    meanLuma,
    lumaRange,
    colorBuckets: buckets.size,
    nonBlank: lumaRange >= 12 && buckets.size >= 4,
  };
}

/** 对比两张同尺寸截图 PNG 的像素差异比例（单通道容差 tol 默认 8，兼容字体/抗锯齿微漂） */
export function diffPngBuffers(actualBuf, baselineBuf, tol = 8) {
  const a = decodePngRgba(actualBuf);
  const b = decodePngRgba(baselineBuf);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      sizeMismatch: true,
      actualSize: `${a.width}x${a.height}`,
      baselineSize: `${b.width}x${b.height}`,
      diffPixels: a.width * a.height,
      totalPixels: a.width * a.height,
      diffRatio: 1,
    };
  }
  const totalPixels = a.width * a.height;
  let diffPixels = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    if (
      Math.abs(a.rgba[i] - b.rgba[i]) > tol
      || Math.abs(a.rgba[i + 1] - b.rgba[i + 1]) > tol
      || Math.abs(a.rgba[i + 2] - b.rgba[i + 2]) > tol
      || Math.abs(a.rgba[i + 3] - b.rgba[i + 3]) > tol
    ) {
      diffPixels++;
    }
  }
  return {
    sizeMismatch: false,
    diffPixels,
    totalPixels,
    diffRatio: totalPixels ? diffPixels / totalPixels : 0,
  };
}

function inspectSceneJpeg(buf) {
  if (buf.readUInt16BE(0) !== 0xffd8 || buf.readUInt16BE(buf.length - 2) !== 0xffd9) {
    throw new Error('JPEG 文件不完整');
  }
  for (let p = 2; p + 9 < buf.length && buf[p] === 0xff;) {
    const marker = buf[p + 1], length = buf.readUInt16BE(p + 2);
    if (length < 2 || p + 2 + length > buf.length || marker === 0xda) break;
    if (marker === 0xc0 || marker === 0xc2) {
      const height = buf.readUInt16BE(p + 5), width = buf.readUInt16BE(p + 7);
      return { width, height, bytes: buf.length, visiblePixels: width * height, pot4: !(width % 4 || height % 4) };
    }
    p += length + 2;
  }
  throw new Error('JPEG 缺少有效尺寸');
}

/** 校验 assets/game-art/art/manifest.json 全部精灵及 .meta */
export function auditManifest(opts = {}) {
  const artRoot = opts.artRoot ?? ART_ROOT;
  const manifestPath = join(artRoot, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const entries = Object.entries(manifest.sprites);
  const results = [];
  let nonPot4 = 0;
  let downscaled2x = 0;
  let totalBytes = 0;

  for (const [name, meta] of entries) {
    const filePath = join(artRoot, meta.file);
    const problems = [];
    const warnings = [];
    if (!existsSync(filePath)) {
      results.push({ name, file: meta.file, filePath, problems: ['缺少精灵文件'], warnings, stats: null });
      continue;
    }
    if (!existsSync(`${filePath}.meta`)) {
      problems.push('缺少 Cocos .meta 文件');
    }
    let stats = null;
    try {
      const scene = /^shells\/(?:map-scenes\/scene-\d+|awakening\/sky[0-2])\.jpg$/.test(meta.file);
      const buf = readFileSync(filePath);
      stats = scene ? inspectSceneJpeg(buf) : inspectPngBuffer(buf);
      totalBytes += stats.bytes;
      const match3x = stats.width === meta.w && stats.height === meta.h;
      const match2x = !opts.strictSize
        && Math.abs(stats.width - Math.round((meta.w * 2) / 3)) <= 1
        && Math.abs(stats.height - Math.round((meta.h * 2) / 3)) <= 1;
      if (match2x) {
        downscaled2x++;
      } else if (!match3x) {
        problems.push(`尺寸与 manifest 不一致（实测 ${stats.width}x${stats.height} vs 清单 ${meta.w}x${meta.h}）`);
      }
      if (stats.visiblePixels === 0) {
        problems.push('全透明空白精灵');
      }
      const isAtlas = meta.file.startsWith('atlas/') || meta.file.startsWith('home-atlas/') || meta.file.startsWith('shells/');
      if (isAtlas && (stats.width > ATLAS_MAX_DIM || stats.height > ATLAS_MAX_DIM)) {
        problems.push(`图集精灵超 ${ATLAS_MAX_DIM}px 上限（${stats.width}x${stats.height}）`);
      }
      const requireAlpha = !scene && !OPAQUE_ALLOWED.has(name) && !name.startsWith('ui/shell-play-board-');
      if (requireAlpha) {
        if (!stats.hasAlphaChannel) {
          problems.push('缺少透明通道');
        } else if (stats.alphaMin === 255) {
          problems.push('Alpha 通道全不透明（疑似假透明/未抠底）');
        }
      }
      if (!stats.pot4) {
        nonPot4++;
        const msg = `非 4 倍数尺寸（${stats.width}x${stats.height}）`;
        if (opts.strictPot4) problems.push(msg);
        else warnings.push(msg);
      }
    } catch (err) {
      problems.push(`图片解码失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    results.push({ name, file: meta.file, filePath, problems, warnings, stats });
  }

  return {
    mode: 'manifest',
    artRoot,
    total: results.length,
    downscaled2x,
    totalBytes,
    nonPot4,
    failed: results.filter(r => r.problems.length > 0),
    results,
  };
}

/** 递归扫描任意目录的 PNG 素材（如 store-assets / 团子IP） */
export function auditDirectory(targetDir, opts = {}) {
  const absDir = resolve(targetDir);
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) files.push(full);
    }
  };
  walk(absDir);
  files.sort();

  const results = [];
  let nonPot4 = 0;
  let totalBytes = 0;
  for (const filePath of files) {
    const rel = relative(absDir, filePath).replace(/\\/g, '/');
    const problems = [];
    const warnings = [];
    let stats = null;
    try {
      stats = inspectPngBuffer(readFileSync(filePath));
      totalBytes += stats.bytes;
      if (stats.visiblePixels === 0) problems.push('全透明空白图片');
      if (opts.requireAlpha) {
        if (!stats.hasAlphaChannel) problems.push('缺少透明通道');
        else if (stats.alphaMin === 255) problems.push('Alpha 全不透明（疑似未抠底/假棋盘格）');
      }
      if (opts.maxDim && (stats.width > opts.maxDim || stats.height > opts.maxDim)) {
        problems.push(`超出最大边长 ${opts.maxDim}px（实测 ${stats.width}x${stats.height}）`);
      }
      if (!stats.pot4) {
        nonPot4++;
        const msg = `非 4 倍数尺寸（${stats.width}x${stats.height}）`;
        if (opts.strictPot4) problems.push(msg);
        else warnings.push(msg);
      }
    } catch (err) {
      problems.push(`PNG 解码失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    results.push({ name: rel, file: rel, filePath, problems, warnings, stats });
  }

  return {
    mode: 'directory',
    targetDir: absDir,
    total: results.length,
    totalBytes,
    nonPot4,
    failed: results.filter(r => r.problems.length > 0),
    results,
  };
}

/** 在棋盘格背景上生成分组 HTML 接触表，便于肉眼排查抠边光晕与比例 */
export function writeContactSheet(report, outHtmlPath) {
  const outPath = resolve(outHtmlPath);
  mkdirSync(dirname(outPath), { recursive: true });
  const groups = new Map();
  for (const item of report.results) {
    const group = item.name.includes('/') ? item.name.split('/')[0] : 'root';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const sections = [];
  for (const [group, items] of groups) {
    const cards = items.map(it => {
      const relSrc = relative(dirname(outPath), it.filePath).replace(/\\/g, '/');
      const dim = it.stats ? `${it.stats.width}×${it.stats.height}` : 'ERR';
      const kb = it.stats ? `${(it.stats.bytes / 1024).toFixed(1)}KB` : '-';
      const badge = it.problems.length
        ? `<span class="badge fail">FAIL: ${esc(it.problems.join('; '))}</span>`
        : it.stats?.alphaMin < 255
          ? '<span class="badge ok">ALPHA</span>'
          : '<span class="badge warn">OPAQUE</span>';
      return `<figure class="card${it.problems.length ? ' is-fail' : ''}">
        <div class="checker"><img src="${esc(relSrc)}" alt="${esc(it.name)}" loading="lazy"></div>
        <figcaption><div class="name" title="${esc(it.name)}">${esc(it.name)}</div><div class="meta">${dim} · ${kb} ${badge}</div></figcaption>
      </figure>`;
    }).join('\n');
    sections.push(`<section><h2>${esc(group)} (${items.length})</h2><div class="grid">${cards}</div></section>`);
  }

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>精灵接触表 · ${report.total} 张</title>
<style>
  body { font-family: system-ui, "Microsoft YaHei", sans-serif; background: #FFF6E9; color: #5A3D31; margin: 24px; }
  h1 { margin: 0 0 8px; font-size: 20px; }
  .summary { margin: 0 0 20px; font-size: 13px; color: #8A6A5A; }
  h2 { font-size: 15px; margin: 22px 0 10px; border-bottom: 2px solid #E8D7C3; padding-bottom: 4px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(156px, 1fr)); gap: 10px; }
  .card { margin: 0; background: #FFFDF7; border: 1.5px solid #D9C3AE; border-radius: 10px; overflow: hidden; }
  .card.is-fail { border-color: #C8394F; }
  .checker { height: 112px; display: flex; align-items: center; justify-content: center; padding: 8px;
    background-image: linear-gradient(45deg, #E2E6EC 25%, transparent 25%), linear-gradient(-45deg, #E2E6EC 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #E2E6EC 75%), linear-gradient(-45deg, transparent 75%, #E2E6EC 75%);
    background-size: 16px 16px; background-position: 0 0, 0 8px, 8px -8px, -8px 0; background-color: #FFFFFF; }
  .checker img { max-width: 100%; max-height: 100%; object-fit: contain; }
  figcaption { padding: 6px 8px; font-size: 11px; border-top: 1px solid #EFE3D4; }
  .name { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta { margin-top: 3px; color: #8A6A5A; display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
  .badge { padding: 1px 5px; border-radius: 4px; font-weight: 700; font-size: 10px; }
  .ok { background: #D7F3EC; color: #266B5E; }
  .warn { background: #FFE7A8; color: #6B4A3A; }
  .fail { background: #FAD7DC; color: #C8394F; }
</style>
</head>
<body>
  <h1>团子抓抓乐 · 精灵素材接触表</h1>
  <p class="summary">共 ${report.total} 张 · 总计 ${(report.totalBytes / 1024).toFixed(1)} KB · 失败 ${report.failed.length} 张 · 非 4 倍数尺寸 ${report.nonPot4} 张</p>
  ${sections.join('\n')}
</body>
</html>`;
  writeFileSync(outPath, html, 'utf8');
  return outPath;
}

function runCli() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const strictPot4 = args.includes('--strict-pot4');
  const strictSize = args.includes('--strict-size');
  const requireAlpha = args.includes('--require-alpha');
  const readOpt = (flag) => {
    const idx = args.indexOf(flag);
    if (idx >= 0 && args[idx + 1]) return args[idx + 1];
    const eq = args.find(a => a.startsWith(`${flag}=`));
    return eq ? eq.slice(flag.length + 1) : null;
  };
  const dirOpt = readOpt('--dir');
  const sheetOpt = readOpt('--sheet');
  const maxDimOpt = readOpt('--max-dim');
  const maxDim = maxDimOpt ? Number(maxDimOpt) : undefined;

  const report = dirOpt
    ? auditDirectory(dirOpt, { strictPot4, requireAlpha, maxDim })
    : auditManifest({ strictPot4, strictSize });

  let sheetPath = null;
  if (sheetOpt) sheetPath = writeContactSheet(report, sheetOpt);

  if (asJson) {
    console.log(JSON.stringify({ ...report, sheetPath }, null, 2));
  } else {
    const target = report.mode === 'manifest' ? 'manifest.json 精灵清单' : report.targetDir;
    const densityNote = report.mode === 'manifest'
      ? `（3× 原图 ${report.total - report.downscaled2x} 张 + 2× 省图集 ${report.downscaled2x} 张，共 ${(report.totalBytes / 1024).toFixed(1)} KB）`
      : `（${(report.totalBytes / 1024).toFixed(1)} KB）`;
    console.log(`=== 素材质检（${target}）===`);
    console.log(
      `总计：${report.total} 张${densityNote} | 失败：${report.failed.length} 张 | 非 4 倍数尺寸：${report.nonPot4} 张`,
    );
    if (report.failed.length) {
      console.log('失败明细：');
      for (const f of report.failed) {
        console.log(`  - ${f.name}: ${f.problems.join('；')}`);
      }
    } else {
      console.log('✓ 全部素材通过尺寸、真透明通道与图集上限检查');
    }
    if (sheetPath) console.log(`接触表已生成：${sheetPath}`);
  }
  if (report.failed.length > 0) process.exit(1);
}

const isEntry = Boolean(
  process.argv[1]
  && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase(),
);
if (isEntry) runCli();
