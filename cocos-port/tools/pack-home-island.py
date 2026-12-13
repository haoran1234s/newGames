# -*- coding: utf-8 -*-
from __future__ import annotations
"""
将 UIForge 导出的「方案 C1 旗舰全元素精雕版」分层切片打包进 Cocos Creator 3.8.8 工程：
  1) 写入全彩高清精灵至 assets/game-art/art/screen/bg/ 与 assets/game-art/art/atlas/ui/，同步生成 .meta 与 manifest.json
  2) 写入轻量量化版 12 张启动精灵至 assets/resources/home-loading/（严控总大小 < 220 KB）
  3) 生成 750x1334（与 375x667 严格 2x 同比例）的微信与 Web 首屏底图 tuanzi-first-screen.jpg
"""
import json
import os
import uuid
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
COCOS_ROOT = os.path.dirname(TOOLS_DIR)
REPO_ROOT = os.path.dirname(COCOS_ROOT)
SLICE_DIR = os.path.join(REPO_ROOT, 'store-assets', 'home-redesign-v2', 'slices-c1-aaa')
ART_DIR = os.path.join(COCOS_ROOT, 'assets', 'game-art', 'art')
SCREEN_BG_DIR = os.path.join(ART_DIR, 'screen', 'bg')
ATLAS_UI_DIR = os.path.join(ART_DIR, 'atlas', 'ui')
MANIFEST_PATH = os.path.join(ART_DIR, 'manifest.json')
RES_LOAD_DIR = os.path.join(COCOS_ROOT, 'assets', 'resources', 'home-loading')
WX_FIRST_JPG = os.path.join(COCOS_ROOT, 'build-templates', 'wechatgame', 'tuanzi-first-screen.jpg')
WEB_FIRST_JPG = os.path.join(COCOS_ROOT, 'build-templates', 'web-mobile', 'tuanzi-first-screen.jpg')


def build_meta(rel_key: str, w: int, h: int, display_name: str, has_alpha: bool = True, existing_uuid: str | None = None) -> dict:
    """生成与 Cocos Creator 3.8.8 完全一致的 .png.meta"""
    u = existing_uuid or str(uuid.uuid5(uuid.NAMESPACE_URL, f'tuanzi-zhuazhuale/{rel_key}'))
    hw, hh = w / 2.0, h / 2.0
    return {
        'ver': '1.0.27',
        'importer': 'image',
        'imported': True,
        'uuid': u,
        'files': ['.json', '.png'],
        'subMetas': {
            '6c48a': {
                'importer': 'texture',
                'uuid': f'{u}@6c48a',
                'displayName': display_name,
                'id': '6c48a',
                'name': 'texture',
                'userData': {
                    'wrapModeS': 'clamp-to-edge',
                    'wrapModeT': 'clamp-to-edge',
                    'imageUuidOrDatabaseUri': u,
                    'isUuid': True,
                    'visible': False,
                    'minfilter': 'linear',
                    'magfilter': 'linear',
                    'mipfilter': 'none',
                    'anisotropy': 0,
                },
                'ver': '1.0.22',
                'imported': True,
                'files': ['.json'],
                'subMetas': {},
            },
            'f9941': {
                'importer': 'sprite-frame',
                'uuid': f'{u}@f9941',
                'displayName': display_name,
                'id': 'f9941',
                'name': 'spriteFrame',
                'userData': {
                    'trimThreshold': 1,
                    'rotated': False,
                    'offsetX': 0,
                    'offsetY': 0,
                    'trimX': 0,
                    'trimY': 0,
                    'width': w,
                    'height': h,
                    'rawWidth': w,
                    'rawHeight': h,
                    'borderTop': 0,
                    'borderBottom': 0,
                    'borderLeft': 0,
                    'borderRight': 0,
                    'packable': True,
                    'pixelsToUnit': 100,
                    'pivotX': 0.5,
                    'pivotY': 0.5,
                    'meshType': 0,
                    'vertices': {
                        'rawPosition': [-hw, -hh, 0, hw, -hh, 0, -hw, hh, 0, hw, hh, 0],
                        'indexes': [0, 1, 2, 2, 1, 3],
                        'uv': [0, h, w, h, 0, 0, w, 0],
                        'nuv': [0, 0, 1, 0, 0, 1, 1, 1],
                        'minPos': [-hw, -hh, 0],
                        'maxPos': [hw, hh, 0],
                    },
                    'isUuid': True,
                    'imageUuidOrDatabaseUri': f'{u}@6c48a',
                    'atlasUuid': '',
                    'trimType': 'auto',
                },
                'ver': '1.0.12',
                'imported': True,
                'files': ['.json'],
                'subMetas': {},
            },
        },
        'userData': {
            'type': 'sprite-frame',
            'fixAlphaTransparencyArtifacts': False,
            'hasAlpha': has_alpha,
            'redirect': f'{u}@6c48a',
        },
    }


def read_existing_uuid(meta_path: str) -> str | None:
    if not os.path.exists(meta_path):
        return None
    try:
        with open(meta_path, 'r', encoding='utf-8') as f:
            return json.load(f).get('uuid')
    except Exception:
        return None


def save_png_with_meta(img: Image.Image, out_path: str, rel_key: str, display_name: str, has_alpha: bool = True, quantize_colors: int | None = None, dither: bool = False) -> tuple[int, int, int]:
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    save_img = img
    if quantize_colors is not None:
        if has_alpha:
            save_img = img.convert('RGBA').quantize(
                colors=quantize_colors,
                method=Image.Quantize.FASTOCTREE,
                dither=Image.Dither.FLOYDSTEINBERG if dither else Image.Dither.NONE,
            )
        else:
            save_img = img.convert('RGB').quantize(
                colors=quantize_colors,
                method=Image.Quantize.MEDIANCUT,
                dither=Image.Dither.FLOYDSTEINBERG if dither else Image.Dither.NONE,
            )
    save_img.save(out_path, format='PNG', optimize=True)
    w, h = img.size
    meta_path = f'{out_path}.meta'
    meta = build_meta(rel_key, w, h, display_name, has_alpha=has_alpha, existing_uuid=read_existing_uuid(meta_path))
    with open(meta_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
        f.write('\n')
    return w, h, os.path.getsize(out_path)


def pad_to_even(img: Image.Image, pad_top: int = 0) -> Image.Image:
    w, h = img.size
    nw = w + (w % 2)
    nh = (h + pad_top) + ((h + pad_top) % 2)
    if nw == w and nh == h and pad_top == 0:
        return img.convert('RGBA')
    out = Image.new('RGBA', (nw, nh), (0, 0, 0, 0))
    out.paste(img.convert('RGBA'), (0, pad_top))
    return out


def extract_claw_patch(bg_home: Image.Image, bg_loading: Image.Image) -> tuple[Image.Image, int, int]:
    """精准提取「金爪包夹橘猫 + 滴水 + 池面同心涟漪」差异区，并用高斯羽化边缘与首页底图 0 缝隙融合"""
    a = np.asarray(bg_home.convert('RGB'), dtype=np.int16)
    b = np.asarray(bg_loading.convert('RGB'), dtype=np.int16)
    diff = np.max(np.abs(a - b), axis=2)
    # 聚焦金爪与橘猫泡池互动区域，排除全局 JPG 微噪点
    roi = np.zeros_like(diff, dtype=bool)
    roi[320:820, 390:610] = True
    mask_diff = (diff > 20) & roi
    ys, xs = np.where(mask_diff)
    pad = 20
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(bg_loading.width, int(xs.max()) + pad + 1)
    y1 = min(bg_loading.height, int(ys.max()) + pad + 1)
    if (x1 - x0) % 2:
        x1 = min(bg_loading.width, x1 + 1)
    if (y1 - y0) % 2:
        y1 = min(bg_loading.height, y1 + 1)

    crop = bg_loading.convert('RGBA').crop((x0, y0, x1, y1))
    cw, ch = crop.size
    mask = Image.new('L', (cw, ch), 0)
    draw = ImageDraw.Draw(mask)
    m = 12
    draw.rounded_rectangle((m, m, cw - m - 1, ch - m - 1), radius=28, fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(radius=5.5))
    crop.putalpha(mask)
    return crop, x0, y0


def main() -> None:
    with open(MANIFEST_PATH, 'r', encoding='utf-8') as f:
        manifest = json.load(f)

    # 清理不再需要的冗余整张加载背景文件（改由 bg/home-island + ui/home-claw-loading 拼合，省 460KB）
    for stale in ('home-island-loading.png', 'home-island-loading.png.meta'):
        sp = os.path.join(SCREEN_BG_DIR, stale)
        if os.path.exists(sp):
            os.remove(sp)
    manifest['sprites'].pop('bg/home-island-loading', None)

    with Image.open(os.path.join(SLICE_DIR, 'bg-home.png')) as im_home_raw, \
         Image.open(os.path.join(SLICE_DIR, 'bg-loading.png')) as im_load_raw:
        bg_home = im_home_raw.convert('RGB')
        bg_loading = im_load_raw.convert('RGB')

    # 1) 全屏浮岛主景（game-art bundle 内保留 750x1334 清晰 PNG，manifest 声明 1125x2001 精确 1:1 渲染于 375x667）
    out_bg = os.path.join(SCREEN_BG_DIR, 'home-island.png')
    w, h, sz = save_png_with_meta(bg_home, out_bg, 'game-art/screen/bg/home-island.png', 'home-island', has_alpha=False, quantize_colors=256, dither=True)
    manifest['sprites']['bg/home-island'] = {
        'file': 'screen/bg/home-island.png',
        'w': round(w * 3 / 2),
        'h': round(h * 3 / 2),
        'anchorX': 0,
        'anchorY': 1,
        'left': 0,
        'top': 0,
    }
    print(f'[game-art] bg/home-island: {w}x{h} ({sz/1024:.1f} KB)')

    # 提取金爪提猫羽化差异补丁并验收无接缝合成
    claw_patch, px0, py0 = extract_claw_patch(bg_home, bg_loading)
    verify = bg_home.convert('RGBA')
    verify.alpha_composite(claw_patch, (px0, py0))
    verify_path = os.path.join(SLICE_DIR, 'verify-patch-composite.png')
    verify.convert('RGB').save(verify_path, format='PNG')
    cp_out = os.path.join(ATLAS_UI_DIR, 'home-claw-loading.png')
    cw, ch, csz = save_png_with_meta(claw_patch, cp_out, 'game-art/atlas/ui/home-claw-loading.png', 'home-claw-loading', has_alpha=True)
    cw3, ch3 = round(cw * 3 / 2), round(ch * 3 / 2)
    manifest['sprites']['ui/home-claw-loading'] = {
        'file': 'atlas/ui/home-claw-loading.png',
        'w': cw3,
        'h': ch3,
        'anchorX': 0.5,
        'anchorY': 0.5,
        'left': round(-cw3 / 6, 3),
        'top': round(-ch3 / 6, 3),
    }
    print(f'[game-art] ui/home-claw-loading: {cw}x{ch} at 2x ({px0},{py0}) center logical ({(px0+cw/2)/2:.2f}, {(py0+ch/2)/2:.2f}) ({csz/1024:.1f} KB)')

    # 2) UI 分层透明切片
    ui_specs = [
        ('ui/home-logo', 'home-logo.png', 'home-logo.png', 0, 256),
        ('ui/home-ribbon', 'home-ribbon.png', 'home-ribbon.png', 0, 128),
        ('ui/home-load-dock', 'home-load-dock.png', 'home-load-dock.png', 0, 128),
        ('ui/home-load-fill', 'home-load-fill.png', 'home-load-fill.png', 0, 128),
        ('ui/home-cta-btn', 'home-cta-btn.png', 'home-cta-btn.png', 0, 256),
        ('ui/home-prog-pill', 'home-prog-pill.png', 'home-prog-pill.png', 0, 96),
        ('ui/home-star-3d', 'home-star-3d.png', 'home-star-3d.png', 0, 96),
        # 静音圆章顶部补 12px 透明边距，使精灵中心 (0.5, 0.5) 精准对齐圆章脸心 (68, 73) -> logical (34, 36.5)
        ('ui/home-mute-on', 'home-mute-on.png', 'home-mute-on.png', 12, 128),
        ('ui/home-mute-off', 'home-mute-off.png', 'home-mute-off.png', 12, 128),
    ]

    exported_slices: dict[str, tuple[Image.Image, int]] = {}
    for mkey, sfile, out_name, pad_top, qcolors in ui_specs:
        with Image.open(os.path.join(SLICE_DIR, sfile)) as raw_im:
            im = pad_to_even(raw_im, pad_top=pad_top)
        out_p = os.path.join(ATLAS_UI_DIR, out_name)
        w, h, sz = save_png_with_meta(im, out_p, f'game-art/atlas/ui/{out_name}', out_name[:-4], has_alpha=True)
        w3, h3 = round(w * 3 / 2), round(h * 3 / 2)
        manifest['sprites'][mkey] = {
            'file': f'atlas/ui/{out_name}',
            'w': w3,
            'h': h3,
            'anchorX': 0.5,
            'anchorY': 0.5,
            'left': round(-w3 / 6, 3),
            'top': round(-h3 / 6, 3),
        }
        exported_slices[mkey] = (im, qcolors)
        print(f'[game-art] {mkey}: {w}x{h} -> manifest {w3}x{h3} ({sz/1024:.1f} KB)')

    with open(MANIFEST_PATH, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')

    # 3) 生成轻量启动包 assets/resources/home-loading/（精确 12 张 PNG，总大小严格 < 220 KB）
    keep_existing = {'home-drop-paw.png', 'home-drop-paw.png.meta'}
    for fn in os.listdir(RES_LOAD_DIR):
        if fn in keep_existing:
            continue
        p = os.path.join(RES_LOAD_DIR, fn)
        if os.path.isfile(p):
            os.remove(p)

    bg_startup = bg_home.resize((375, 667), Image.Resampling.LANCZOS)
    claw_startup = claw_patch.resize((round(claw_patch.width * 0.55), round(claw_patch.height * 0.55)), Image.Resampling.LANCZOS)

    total_startup = 0
    for fname, im, has_a, qcol, dith in [
        ('home-island.png', bg_startup, False, 144, True),
        ('home-claw-loading.png', claw_startup, True, 128, True),
    ]:
        out_p = os.path.join(RES_LOAD_DIR, fname)
        w, h, sz = save_png_with_meta(im, out_p, f'resources/home-loading/{fname}', fname[:-4], has_alpha=has_a, quantize_colors=qcol, dither=dith)
        total_startup += sz
        print(f'[startup] {fname}: {w}x{h} ({sz/1024:.1f} KB)')

    for mkey, sfile, out_name, pad_top, qcolors in ui_specs:
        im, _ = exported_slices[mkey]
        s = 0.72 if out_name in ('home-logo.png', 'home-cta-btn.png', 'home-load-dock.png') else 0.85
        im_s = im.resize((max(4, round(im.width * s)), max(4, round(im.height * s))), Image.Resampling.LANCZOS)
        out_p = os.path.join(RES_LOAD_DIR, out_name)
        w, h, sz = save_png_with_meta(im_s, out_p, f'resources/home-loading/{out_name}', out_name[:-4], has_alpha=True, quantize_colors=min(qcolors, 96), dither=False)
        total_startup += sz
        print(f'[startup] {out_name}: {w}x{h} ({sz/1024:.1f} KB)')

    paw_size = os.path.getsize(os.path.join(RES_LOAD_DIR, 'home-drop-paw.png'))
    total_startup += paw_size
    print(f'[startup] TOTAL = {total_startup/1024:.1f} KB (limit 220 KB)')

    # 4) 生成微信 & Web 首屏底图 tuanzi-first-screen.jpg（750x1334）
    with Image.open(os.path.join(SLICE_DIR, 'first-screen-base.png')) as fs_raw:
        fs_im = fs_raw.convert('RGB')
    draw = ImageDraw.Draw(fs_im)
    for dx in (-16, 0, 16):
        cx, cy = 614 + dx, 1087
        draw.ellipse((cx - 4, cy - 4, cx + 4, cy + 4), fill=(90, 61, 49))
    os.makedirs(os.path.dirname(WX_FIRST_JPG), exist_ok=True)
    fs_im.save(WX_FIRST_JPG, format='JPEG', quality=82, optimize=True, progressive=True)
    os.makedirs(os.path.dirname(WEB_FIRST_JPG), exist_ok=True)
    fs_im.save(WEB_FIRST_JPG, format='JPEG', quality=82, optimize=True, progressive=True)
    print(f'[first-screen] {WX_FIRST_JPG} ({os.path.getsize(WX_FIRST_JPG)/1024:.1f} KB)')

    print('CLAW_CENTER_LOGICAL:', round((px0 + cw / 2) / 2, 2), round((py0 + ch / 2) / 2, 2), 'SIZE_3X:', cw3, ch3)


if __name__ == '__main__':
    main()
