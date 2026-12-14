# -*- coding: utf-8 -*-
from __future__ import annotations
"""
将晴空热气球浮岛与原版 UI 切片打包进 Cocos Creator 3.8.8 工程：
  1) 同步 game-art 背景、首页图集、.meta 与 manifest.json
  2) 写入高清 JPEG 和透明启动精灵至 assets/resources/home-loading/（总大小 < 220 KB）
  3) 生成 750x1334（与 375x667 严格 2x 同比例）的微信与 Web 首屏底图 tuanzi-first-screen.jpg
"""
import json
import os
import uuid
from PIL import Image, ImageDraw

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
COCOS_ROOT = os.path.dirname(TOOLS_DIR)
REPO_ROOT = os.path.dirname(COCOS_ROOT)
SLICE_DIR = os.path.join(REPO_ROOT, 'store-assets', 'home-redesign-v2', 'slices-c1-aaa')
ART_DIR = os.path.join(COCOS_ROOT, 'assets', 'game-art', 'art')
SCREEN_BG_DIR = os.path.join(ART_DIR, 'screen', 'bg')
SUNNY_DIR = os.path.join(REPO_ROOT, 'store-assets', 'home-redesign-v2', 'sunny-balloon')
MANIFEST_PATH = os.path.join(ART_DIR, 'manifest.json')
RES_LOAD_DIR = os.path.join(COCOS_ROOT, 'assets', 'resources', 'home-loading')
WX_FIRST_JPG = os.path.join(COCOS_ROOT, 'build-templates', 'wechatgame', 'tuanzi-first-screen.jpg')
WEB_FIRST_JPG = os.path.join(COCOS_ROOT, 'build-templates', 'web-mobile', 'tuanzi-first-screen.jpg')


def build_meta(rel_key: str, w: int, h: int, display_name: str, has_alpha: bool = True, existing_uuid: str | None = None) -> dict:
    """生成 Cocos Creator 3.8.8 图片导入信息"""
    u = existing_uuid or str(uuid.uuid5(uuid.NAMESPACE_URL, f'tuanzi-zhuazhuale/{rel_key}'))
    hw, hh = w / 2.0, h / 2.0
    return {
        'ver': '1.0.27',
        'importer': 'image',
        'imported': True,
        'uuid': u,
        'files': ['.json', os.path.splitext(rel_key)[1]],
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
            rgb = img.convert('RGB')
            save_img = rgb.quantize(colors=quantize_colors, method=Image.Quantize.MEDIANCUT, kmeans=3)
            if dither:
                save_img = rgb.quantize(palette=save_img, dither=Image.Dither.FLOYDSTEINBERG)
    w, h = img.size
    meta_path = f'{out_path}.meta'
    # 保留未变化切片的 Cocos 导入裁剪信息。
    moving = os.path.exists(os.path.join(SUNNY_DIR, display_name + '.png'))
    if not moving and os.path.exists(meta_path) and os.path.exists(out_path):
        with Image.open(out_path) as old:
            if old.size == img.size and old.convert('RGBA').tobytes() == save_img.convert('RGBA').tobytes():
                return w, h, os.path.getsize(out_path)
    save_img.save(out_path, format='PNG', optimize=True)
    meta = build_meta(rel_key, w, h, display_name, has_alpha=has_alpha, existing_uuid=read_existing_uuid(meta_path))
    if moving:
        meta['subMetas']['f9941']['userData']['trimType'] = 'none'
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


def startup_background(img: Image.Image) -> int:
    path = os.path.join(RES_LOAD_DIR, 'home-island.jpg')
    img.save(path, quality=78, optimize=True)
    meta = build_meta('resources/home-loading/home-island.jpg', *img.size, 'home-island',
                      has_alpha=False, existing_uuid=read_existing_uuid(path + '.meta'))
    meta['subMetas']['f9941']['userData']['packable'] = False
    with open(path + '.meta', 'w', encoding='utf-8', newline='\n') as f:
        json.dump(meta, f, indent=2)
        f.write('\n')
    return os.path.getsize(path)


def first_screen(bg: Image.Image, layers: dict[str, Image.Image], *, web=False) -> Image.Image:
    cover = bg.convert('RGBA')
    def place(name, x, y, scale=1):
        im = layers['ui/home-' + name]
        if scale != 1:
            im = im.resize((round(im.width * scale), round(im.height * scale)), Image.Resampling.LANCZOS)
        cover.alpha_composite(im, (x - im.width // 2, y - im.height // 2))

    if not web:
        place('balloon', 154, 390)
        place('balloon', 692, 377, .34)
        place('claw-loading', 487, 442)
        place('kitten', 487, 545)
    place('logo', 374, 190)
    place('ribbon', 376, 288)
    place('load-dock', 375, 1120)
    # 沿用原稿已排好的中文，不引入系统字体依赖。
    with Image.open(os.path.join(SLICE_DIR, 'first-screen-base.png')) as source:
        tip = (207, 1128, 544, 1160)
        cover.paste(source.crop(tip), tip)
        legal = source.crop((200, 1234, 550, 1261)).convert('L')
        ink = legal.point(lambda v: max(0, min(255, (192 - v) * 2.2)))
        cover.paste('#664334', (200, 1234, 550, 1261), ink)
    return cover.convert('RGB')


def main() -> None:
    with open(MANIFEST_PATH, 'r', encoding='utf-8') as f:
        manifest = json.load(f)

    with Image.open(os.path.join(SUNNY_DIR, 'island.png')) as source:
        bg_home = source.convert('RGB')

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

    moving = [f'home-{n}.png' for n in ('balloon', 'claw-loading', 'kitten', 'bunny', 'tiger', 'berry', 'donut')]
    ui_specs.extend((f'ui/{file[:-4]}', file, file, 0, 96) for file in moving)
    exported_slices: dict[str, Image.Image] = {}
    for mkey, sfile, out_name, pad_top, qcolors in ui_specs:
        source_dir = SUNNY_DIR if sfile in moving else SLICE_DIR
        with Image.open(os.path.join(source_dir, sfile)) as raw_im:
            im = pad_to_even(raw_im, pad_top=pad_top)
        rel = manifest['sprites'].get(mkey, {}).get('file', f'home-atlas/{out_name}')
        out_p = os.path.join(ART_DIR, rel)
        w, h, sz = save_png_with_meta(im, out_p, f'game-art/{rel}', out_name[:-4], has_alpha=True)
        w3, h3 = round(w * 3 / 2), round(h * 3 / 2)
        manifest['sprites'][mkey] = {
            'file': rel,
            'w': w3,
            'h': h3,
            'anchorX': 0.5,
            'anchorY': 0.5,
            'left': -w3 // 6 if w3 % 6 == 0 else round(-w3 / 6, 3),
            'top': -h3 // 6 if h3 % 6 == 0 else round(-h3 / 6, 3),
        }
        exported_slices[mkey] = im
        print(f'[game-art] {mkey}: {w}x{h} -> manifest {w3}x{h3} ({sz/1024:.1f} KB)')

    manifest['count'] = len(manifest['sprites'])
    with open(MANIFEST_PATH, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')

    total_startup = startup_background(bg_home)
    for mkey, sfile, out_name, pad_top, qcolors in ui_specs:
        im = exported_slices[mkey]
        s = 0.72 if out_name in ('home-cta-btn.png', 'home-load-dock.png') else 0.85
        if out_name in ('home-logo.png', 'home-claw-loading.png', 'home-kitten.png', 'home-balloon.png'):
            s = 1
        im_s = im.resize((max(4, round(im.width * s)), max(4, round(im.height * s))), Image.Resampling.LANCZOS)
        out_p = os.path.join(RES_LOAD_DIR, out_name)
        w, h, sz = save_png_with_meta(im_s, out_p, f'resources/home-loading/{out_name}', out_name[:-4], has_alpha=True, quantize_colors=min(qcolors, 96), dither=False)
        total_startup += sz
        print(f'[startup] {out_name}: {w}x{h} ({sz/1024:.1f} KB)')

    paw_size = os.path.getsize(os.path.join(RES_LOAD_DIR, 'home-drop-paw.png'))
    total_startup += paw_size
    print(f'[startup] TOTAL = {total_startup/1024:.1f} KB (limit 220 KB)')
    if total_startup >= 220 * 1024:
        raise ValueError('启动精灵超过 220 KB 限制')

    # 4) 生成微信 & Web 首屏底图 tuanzi-first-screen.jpg（750x1334）
    fs_im = first_screen(bg_home, exported_slices)
    draw = ImageDraw.Draw(fs_im)
    for dx in (-16, 0, 16):
        cx, cy = 614 + dx, 1087
        draw.ellipse((cx - 4, cy - 4, cx + 4, cy + 4), fill=(90, 61, 49))
    os.makedirs(os.path.dirname(WX_FIRST_JPG), exist_ok=True)
    fs_im.save(WX_FIRST_JPG, format='JPEG', quality=82, optimize=True, progressive=True)
    web_dir = os.path.dirname(WEB_FIRST_JPG)
    os.makedirs(web_dir, exist_ok=True)
    first_screen(bg_home, exported_slices, web=True).save(WEB_FIRST_JPG, quality=82, optimize=True, progressive=True)
    exported_slices['ui/home-balloon'].save(os.path.join(web_dir, 'home-balloon.png'), optimize=True)
    claw = Image.new('RGBA', (152, 266))
    claw.alpha_composite(exported_slices['ui/home-claw-loading'])
    claw.alpha_composite(exported_slices['ui/home-kitten'], (31, 181))
    claw.save(os.path.join(web_dir, 'home-claw.png'), optimize=True)
    print(f'[first-screen] {WX_FIRST_JPG} ({os.path.getsize(WX_FIRST_JPG)/1024:.1f} KB)')


if __name__ == '__main__':
    main()
