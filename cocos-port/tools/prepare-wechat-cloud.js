'use strict';

const { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { deflateSync, inflateSync } = require('node:zlib');

const source = resolve(__dirname, '..');
const project = resolve(process.argv[2] || join(source, 'build/wechatgame'));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const configFile = join(project, 'project.config.json');
const config = read(configFile);
const minigame = resolve(project, config.miniprogramRoot || '.');
const gameFile = join(minigame, 'game.json');
const game = read(gameFile);

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const AVATAR_MAX_DIM = 56;
const NON_AVATAR_DOLLS = new Set(['bubble', 'puffer', 'wild']);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** 解码 8-bit 非隔行 PNG 为 RGBA */
function decodePngRgba(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  let offset = 8, width = 0, height = 0, bitDepth = 0, colorType = -1, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const start = offset + 8;
    const end = start + len;
    if (end + 4 > buf.length) return null;
    const chunk = buf.subarray(start, end);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') palette = chunk;
    else if (type === 'tRNS') trns = chunk;
    else if (type === 'IDAT') idat.push(chunk);
    else if (type === 'IEND') break;
    offset = end + 4;
  }
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!width || !height || bitDepth !== 8 || interlace !== 0 || !bpp) return null;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) return null;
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
      else if (f !== 0) return null;
      scan[rowOut + x] = out;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      const src = y * stride + x * bpp;
      if (colorType === 6) {
        rgba[dst] = scan[src]; rgba[dst + 1] = scan[src + 1]; rgba[dst + 2] = scan[src + 2]; rgba[dst + 3] = scan[src + 3];
      } else if (colorType === 2) {
        rgba[dst] = scan[src]; rgba[dst + 1] = scan[src + 1]; rgba[dst + 2] = scan[src + 2]; rgba[dst + 3] = 255;
      } else if (colorType === 4) {
        rgba[dst] = rgba[dst + 1] = rgba[dst + 2] = scan[src]; rgba[dst + 3] = scan[src + 1];
      } else if (colorType === 0) {
        rgba[dst] = rgba[dst + 1] = rgba[dst + 2] = scan[src]; rgba[dst + 3] = 255;
      } else if (colorType === 3) {
        const idx = scan[src];
        rgba[dst] = palette ? palette[idx * 3] : 0;
        rgba[dst + 1] = palette ? palette[idx * 3 + 1] : 0;
        rgba[dst + 2] = palette ? palette[idx * 3 + 2] : 0;
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
  }
  return { width, height, rgba };
}

/** 预乘 Alpha 面积盒式缩放 + Paeth 过滤 PNG 编码，缩小开放域主包头像体积同时避免透明黑边 */
function encodeDownscaledAvatar(buf, maxDim = AVATAR_MAX_DIM) {
  const img = decodePngRgba(buf);
  if (!img) return buf;
  const { width, height, rgba } = img;
  if (width <= maxDim && height <= maxDim) return buf;
  const scale = maxDim / Math.max(width, height);
  const dstW = Math.max(1, Math.round(width * scale));
  const dstH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  const sxStep = width / dstW;
  const syStep = height / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = dy * syStep;
    const sy1 = (dy + 1) * syStep;
    const yStart = Math.floor(sy0);
    const yEnd = Math.min(height, Math.ceil(sy1));
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = dx * sxStep;
      const sx1 = (dx + 1) * sxStep;
      const xStart = Math.floor(sx0);
      const xEnd = Math.min(width, Math.ceil(sx1));
      let rSum = 0, gSum = 0, bSum = 0, aSum = 0, wSum = 0;
      for (let sy = yStart; sy < yEnd; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = xStart; sx < xEnd; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const w = wx * wy;
          const i = (sy * width + sx) * 4;
          const a = rgba[i + 3] / 255;
          rSum += rgba[i] * a * w;
          gSum += rgba[i + 1] * a * w;
          bSum += rgba[i + 2] * a * w;
          aSum += a * w;
          wSum += w;
        }
      }
      const di = (dy * dstW + dx) * 4;
      const avgA = wSum > 0 ? aSum / wSum : 0;
      if (aSum > 1e-6) {
        out[di] = Math.min(255, Math.round(rSum / aSum));
        out[di + 1] = Math.min(255, Math.round(gSum / aSum));
        out[di + 2] = Math.min(255, Math.round(bSum / aSum));
        out[di + 3] = Math.min(255, Math.round(avgA * 255));
      }
    }
  }

  const stride = dstW * 4;
  const raw = Buffer.alloc(dstH * (stride + 1));
  for (let y = 0; y < dstH; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 4; // Paeth 过滤压缩率最高
    const srcRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = out[srcRow + x];
      const a = x >= 4 ? out[srcRow + x - 4] : 0;
      const b = y > 0 ? out[prevRow + x] : 0;
      const c = x >= 4 && y > 0 ? out[prevRow + x - 4] : 0;
      raw[rowOff + 1 + x] = (val - paeth(a, b, c)) & 0xff;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(dstW, 0);
  ihdr.writeUInt32BE(dstH, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const compressed = deflateSync(raw, { level: 9 });
  const encoded = Buffer.concat([PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', Buffer.alloc(0))]);
  return encoded.length < buf.length ? encoded : buf;
}

/** 读取云函数中的可选团子头像列表（仅打包可作好友榜头像的 39 只团子，剔除 bubble/puffer/wild） */
function loadAvatarIds() {
  try {
    const src = readFileSync(join(source, 'cloudfunctions/gameAccount/index.js'), 'utf8');
    const m = src.match(/const DOLL_IDS\s*=\s*\[([\s\S]*?)\];/);
    if (m) {
      const ids = [...m[1].matchAll(/'([a-z0-9]+)'/g)].map(item => item[1]);
      if (ids.length > 0) return new Set(ids);
    }
  } catch { /* 回退排除表 */ }
  return null;
}

cpSync(join(source, 'wechat/open-data-context'), join(minigame, 'open-data-context'), { recursive: true });
const dolls = join(source, 'assets/game-art/art/atlas/dolls');
const avatars = join(minigame, 'open-data-context/avatars');
rmSync(avatars, { recursive: true, force: true });
mkdirSync(avatars, { recursive: true });
const allowedIds = loadAvatarIds();
for (const file of readdirSync(dolls)) {
  if (!file.endsWith('-normal.png')) continue;
  const id = file.slice(0, -'-normal.png'.length);
  if (allowedIds ? !allowedIds.has(id) : NON_AVATAR_DOLLS.has(id)) continue;
  const srcBuf = readFileSync(join(dolls, file));
  writeFileSync(join(avatars, file), encodeDownscaledAvatar(srcBuf));
}
cpSync(join(source, 'cloudfunctions'), join(project, 'cloudfunctions'), { recursive: true });
game.openDataContext = 'open-data-context';
config.cloudfunctionRoot = 'cloudfunctions/';
if (project === minigame) {
  const packOptions = config.packOptions ||= {};
  const ignore = packOptions.ignore ||= [];
  if (!ignore.some(item => item.type === 'folder' && item.value === 'cloudfunctions')) {
    ignore.push({ type: 'folder', value: 'cloudfunctions' });
  }
}
write(gameFile, game);
write(configFile, config);
console.log(`Prepared WeChat cloud and open data context: ${project}`);
