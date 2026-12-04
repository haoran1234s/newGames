# -*- coding: utf-8 -*-
"""
从 store-assets/home-redesign/plan-b-sprite-kit.png 与现有 3x 主角团子图集提取、精修并生成
「方案 B · 治愈手账浅滩池塘」所需的全套分层精灵：
  1) 写入 assets/game-art/art/atlas/ui/home-*.png + .meta，并同步更新 manifest.json
  2) 写入轻量量化版启动精灵至 assets/resources/home-loading/*.png + .meta（清理旧残余文件，严控主包体积 < 220 KB）
  3) 生成 750x1334（精确 375x667 二倍同构图）的 build-templates/wechatgame/tuanzi-first-screen.jpg
"""
import glob
import json
import math
import os
import uuid
from collections import deque
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_ROOT = os.path.dirname(ROOT)
KIT_PATH = os.path.join(REPO_ROOT, 'store-assets', 'home-redesign', 'plan-b-sprite-kit.png')
IP_CAT_PATH = os.path.join(REPO_ROOT, '团子IP', '动物类', '小猫.png')
ART_DIR = os.path.join(ROOT, 'assets', 'game-art', 'art')
ATLAS_UI_DIR = os.path.join(ART_DIR, 'atlas', 'ui')
MANIFEST_PATH = os.path.join(ART_DIR, 'manifest.json')
RES_LOAD_DIR = os.path.join(ROOT, 'assets', 'resources', 'home-loading')
FIRST_SCREEN_JPG = os.path.join(ROOT, 'build-templates', 'wechatgame', 'tuanzi-first-screen.jpg')

SCALE = 3
LINE = (107, 74, 58, 255)   # #6B4A3A


def build_meta(rel_key, w, h, display_name):
    """生成与 Cocos Creator 3.8.8 完全一致的 .png.meta"""
    u = str(uuid.uuid5(uuid.NAMESPACE_URL, f'tuanzi-zhuazhuale/{rel_key}'))
    hw, hh = w / 2.0, h / 2.0
    return {
        "ver": "1.0.27",
        "importer": "image",
        "imported": True,
        "files": [".json", ".png"],
        "uuid": u,
        "subMetas": {
            "6c48a": {
                "importer": "texture",
                "uuid": f"{u}@6c48a",
                "displayName": display_name,
                "id": "6c48a",
                "name": "texture",
                "userData": {
                    "wrapModeS": "clamp-to-edge",
                    "wrapModeT": "clamp-to-edge",
                    "imageUuidOrDatabaseUri": u,
                    "isUuid": True,
                    "visible": False,
                    "minfilter": "linear",
                    "magfilter": "linear",
                    "mipfilter": "none",
                    "anisotropy": 0,
                },
                "ver": "1.0.22",
                "imported": True,
                "files": [".json"],
                "subMetas": {},
            },
            "f9941": {
                "importer": "sprite-frame",
                "uuid": f"{u}@f9941",
                "displayName": display_name,
                "id": "f9941",
                "name": "spriteFrame",
                "userData": {
                    "trimThreshold": 1,
                    "rotated": False,
                    "offsetX": 0,
                    "offsetY": 0,
                    "trimX": 0,
                    "trimY": 0,
                    "width": w,
                    "height": h,
                    "rawWidth": w,
                    "rawHeight": h,
                    "borderTop": 0,
                    "borderBottom": 0,
                    "borderLeft": 0,
                    "borderRight": 0,
                    "packable": True,
                    "pixelsToUnit": 100,
                    "pivotX": 0.5,
                    "pivotY": 0.5,
                    "meshType": 0,
                    "vertices": {
                        "rawPosition": [-hw, -hh, 0, hw, -hh, 0, -hw, hh, 0, hw, hh, 0],
                        "indexes": [0, 1, 2, 2, 1, 3],
                        "uv": [0, h, w, h, 0, 0, w, 0],
                        "nuv": [0, 0, 1, 0, 0, 1, 1, 1],
                        "minPos": [-hw, -hh, 0],
                        "maxPos": [hw, hh, 0],
                    },
                    "isUuid": True,
                    "imageUuidOrDatabaseUri": f"{u}@6c48a",
                    "atlasUuid": "",
                    "trimType": "auto",
                },
                "ver": "1.0.12",
                "imported": True,
                "files": [".json"],
                "subMetas": {},
            },
        },
        "userData": {
            "type": "sprite-frame",
            "fixAlphaTransparencyArtifacts": False,
            "hasAlpha": True,
            "redirect": f"{u}@6c48a",
        },
    }


def extract_clean_kit(kit_path):
    """从纯白底母版泛洪抠图并消除边缘 2px 白边光晕，保留所有内部白色高光与云朵白"""
    im = Image.open(kit_path).convert('RGBA')
    w, h = im.size
    arr = np.asarray(im, dtype=np.float32)
    rgb = arr[..., :3]
    white_dist = np.sqrt(np.sum((255.0 - rgb) ** 2, axis=-1))
    seed_mask = white_dist < 26.0

    bg = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if seed_mask[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if seed_mask[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((y, x))
    while q:
        cy, cx = q.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h and 0 <= nx < w and not bg[ny, nx] and seed_mask[ny, nx]:
                bg[ny, nx] = True
                q.append((ny, nx))

    bg_img = Image.fromarray((bg.astype(np.uint8) * 255))
    near_bg = np.asarray(bg_img.filter(ImageFilter.MaxFilter(5))) > 0

    alpha = np.where(bg, 0.0, 255.0)
    edge_zone = (~bg) & near_bg
    edge_alpha = np.clip((white_dist - 8.0) / 52.0, 0.0, 1.0) * 255.0
    alpha = np.where(edge_zone, np.minimum(alpha, edge_alpha), alpha)

    out_rgba = arr.copy()
    a01 = np.clip(alpha / 255.0, 1e-4, 1.0)[..., None]
    unmixed = (rgb - (1.0 - a01) * 255.0) / a01
    out_rgba[..., :3] = np.where(edge_zone[..., None] & (alpha[..., None] > 4), np.clip(unmixed, 0, 255), rgb)
    out_rgba[..., 3] = alpha
    return Image.fromarray(np.clip(out_rgba, 0, 255).astype(np.uint8))


def trim_rgba(img, pad=2):
    arr = np.asarray(img)
    ys, xs = np.nonzero(arr[..., 3] > 8)
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(img.width, int(xs.max()) + 1 + pad)
    y1 = min(img.height, int(ys.max()) + 1 + pad)
    return img.crop((x0, y0, x1, y1)), x0, y0


def extract_pond_front(pond_img):
    """
    从完整木盆池塘图中分离出前景遮挡层（前侧木框 + 左下粉睡莲荷叶 + 右下珍珠贝壳），
    通过从池心泛洪识别薄荷水体区域并将其透明化，保证荷叶、花瓣、贝壳和前框完整保留。
    """
    w, h = pond_img.size
    arr = np.asarray(pond_img, dtype=np.float32)
    r, g, b, a = arr[..., 0], arr[..., 1], arr[..., 2], arr[..., 3]

    # 水面像素特征：薄荷青绿 (g >= r + 8 且 b >= r - 6) 或水面内部柔白高光 (r>215, g>232, b>222)
    is_water_like = (a > 40) & (
        ((g - r >= 8.0) & (b - r >= -4.0) & (b >= 165.0)) |
        ((r >= 212.0) & (g >= 232.0) & (b >= 220.0))
    )

    water = np.zeros((h, w), dtype=bool)
    cx, cy = w // 2, int(h * 0.46)
    q = deque([(cy, cx)])
    water[cy, cx] = True
    while q:
        py, px = q.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = py + dy, px + dx
            if 0 <= ny < h and 0 <= nx < w and not water[ny, nx] and is_water_like[ny, nx]:
                water[ny, nx] = True
                q.append((ny, nx))

    # 轻微膨胀 1px 并做 1px 羽化，消除水体交界锯齿，同时保留荷叶/贝壳深可可描边
    w_img = Image.fromarray((water.astype(np.uint8) * 255))
    w_soft = np.asarray(w_img.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(0.8)), dtype=np.float32) / 255.0

    out = arr.copy()
    # 上半圈后沿木框 (y < h * 0.47) 不属于前景遮挡层，全部置透明
    yy = np.arange(h, dtype=np.float32)[:, None]
    top_fade = np.clip((yy - h * 0.45) / (h * 0.05), 0.0, 1.0)
    out[..., 3] = out[..., 3] * (1.0 - w_soft) * top_fade

    # 清除水体剔除后可能残留的孤立微小噪点（面积 < 200 像素的孤岛清零）
    fg_mask = out[..., 3] > 18
    vis = np.zeros((h, w), dtype=bool)
    for y0 in range(h):
        for x0 in range(w):
            if fg_mask[y0, x0] and not vis[y0, x0]:
                comp = []
                cq = deque([(y0, x0)])
                vis[y0, x0] = True
                while cq:
                    py, px = cq.popleft()
                    comp.append((py, px))
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = py + dy, px + dx
                        if 0 <= ny < h and 0 <= nx < w and fg_mask[ny, nx] and not vis[ny, nx]:
                            vis[ny, nx] = True
                            cq.append((ny, nx))
                if len(comp) < 200:
                    for py, px in comp:
                        out[py, px, 3] = 0.0

    front_trimmed, fx0, fy0 = trim_rgba(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)), pad=2)
    # 保持与 pond_img 相同的中心锚点参考系，方便在相同 (x, y) 直接叠画！
    anchor_cx = w / 2.0 - fx0
    anchor_cy = h / 2.0 - fy0
    return front_trimmed, anchor_cx, anchor_cy


def clean_rail_sprite(rail_img):
    """清除木轨底边正中原画残留的 6px 吊杆缺口，使木纹与底侧深可可描边连续完整"""
    arr = np.asarray(rail_img, dtype=np.float32).copy()
    h, w, _ = arr.shape
    x0, x1 = 308, 366
    src = arr[h - 14:h, 230:230 + (x1 - x0)].copy()
    xs = np.linspace(0.0, 1.0, x1 - x0)[None, :, None]
    ys = np.linspace(0.0, 1.0, 14)[:, None, None]
    w_mask = (np.sin(xs * math.pi) ** 0.65) * np.clip((ys - 0.1) / 0.35, 0.0, 1.0)
    arr[h - 14:h, x0:x1] = arr[h - 14:h, x0:x1] * (1.0 - w_mask) + src * w_mask
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def clean_cloud_sprite(cloud_img):
    """清除云朵头顶残留的 14px 吊杆断茬，并沿原云顶弧度闭合手绘双色调深可可描边"""
    arr = np.asarray(cloud_img, dtype=np.float32).copy()
    h, _, _ = arr.shape
    pts_out = []
    for x in list(range(106, 125)) + list(range(169, 188)):
        ys_a = np.nonzero(arr[:36, x, 3] > 128)[0]
        if len(ys_a):
            pts_out.append((float(x), float(ys_a.min())))
    xs = np.array([p[0] for p in pts_out])
    ys = np.array([p[1] for p in pts_out])
    mat_a = np.column_stack([2 * xs, 2 * ys, np.ones_like(xs)])
    vec_b = xs ** 2 + ys ** 2
    c, _, _, _ = np.linalg.lstsq(mat_a, vec_b, rcond=None)
    cxo, cyo = float(c[0]), float(c[1])
    ro = math.sqrt(max(1.0, c[2] + cxo ** 2 + cyo ** 2))
    stroke_w = 6.8
    ri = ro - stroke_w

    dark_rim = np.array([76.0, 44.0, 29.0])
    mid_brown = np.array([124.0, 79.0, 52.0])
    fill_rgb = np.array([255.0, 252.0, 246.0])

    for y in range(0, 24):
        for x in range(116, 178):
            dist = math.hypot(x - cxo, y - cyo)
            a_out = np.clip(0.5 - (dist - ro) / 1.2, 0.0, 1.0) * 255.0
            pos = np.clip((dist - ri) / stroke_w, 0.0, 1.0)
            edge_k = (abs(pos - 0.5) * 2.0) ** 1.4
            stroke_rgb = mid_brown * (1.0 - edge_k) + dark_rim * edge_k
            t_fill = np.clip(0.5 - (dist - ri) / 1.2, 0.0, 1.0)
            rgb = stroke_rgb * (1.0 - t_fill) + fill_rgb * t_fill
            bx = min(max(0.0, (x - 116) / 7.0), max(0.0, (177 - x) / 7.0), 1.0)
            by = np.clip((21 - y) / 4.5, 0.0, 1.0)
            blend = bx * by
            arr[y, x, :3] = arr[y, x, :3] * (1.0 - blend) + rgb * blend
            arr[y, x, 3] = arr[y, x, 3] * (1.0 - blend) + a_out * blend

    fixed, _, _ = trim_rgba(Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)), pad=2)
    return fixed


def build_clean_cat_faces():
    """
    构建方案 A「清澈双高光圆萌眼 + 阳光开心笑口」橘猫表情（睁眼 + 眨眼）：
    优先从 团子IP/动物类/小猫.png 高清原图切取，若缺失则回退至 atlas/dolls/cat-*.png。
    """
    target_size = (362, 348)
    if os.path.exists(IP_CAT_PATH):
        raw = Image.open(IP_CAT_PATH).convert('RGBA')
        work = 2400
        im = raw.resize((work, work), Image.LANCZOS)
        a = np.asarray(im, dtype=np.float32)
        rgb, alpha = a[..., :3], a[..., 3]
        light = (rgb.min(axis=2) > 232) | (alpha < 10)
        lab, _ = ndimage.label(light)
        border = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
        bg = np.isin(lab, border[border > 0])
        fg = ~bg
        ring = ndimage.binary_dilation(bg, iterations=2) & fg
        soft = np.clip((255 - rgb.min(axis=2)) / 60, 0, 1)
        out = a.copy()
        out[..., 3] = np.where(bg, 0, np.where(ring, alpha * soft, alpha))
        glab, n = ndimage.label(ndimage.binary_dilation(fg, iterations=18))
        sizes = ndimage.sum(np.ones_like(glab), glab, range(1, n + 1))
        keep = [i + 1 for i in np.argsort(sizes)[::-1][:9] if sizes[i] > (work / 12) ** 2]
        boxes = ndimage.find_objects(glab)
        cells = []
        for k in keep:
            sl = boxes[k - 1]
            m = (glab[sl] == k) & fg[sl]
            cy, cx = (sl[0].start + sl[0].stop) / 2, (sl[1].start + sl[1].stop) / 2
            cells.append((cy, cx, sl, m))
        rowh = work / 3
        cells.sort(key=lambda c: (int(c[0] // rowh), c[1]))

        def get_cell(idx):
            _, _, sl, m = cells[idx]
            px = out[sl].copy()
            px[..., 3] *= m
            ys, xs = np.nonzero(px[..., 3] > 8)
            crop = Image.fromarray(px[ys.min():ys.max() + 1, xs.min():xs.max() + 1].clip(0, 255).astype(np.uint8))
            return crop.resize(target_size, Image.LANCZOS)

        c_laugh = get_cell(0)
        c_blink = get_cell(1)
        c_round = get_cell(2)
    else:
        dolls_dir = os.path.join(ART_DIR, 'atlas', 'dolls')
        c_laugh = Image.open(os.path.join(dolls_dir, 'cat-normal.png')).convert('RGBA').resize(target_size, Image.LANCZOS)
        c_blink = Image.open(os.path.join(dolls_dir, 'cat-blink.png')).convert('RGBA').resize(target_size, Image.LANCZOS)
        c_round = Image.open(os.path.join(dolls_dir, 'cat-shock.png')).convert('RGBA').resize(target_size, Image.LANCZOS)

    laugh_arr = np.asarray(c_laugh, dtype=np.float32)
    round_arr = np.asarray(c_round, dtype=np.float32)
    blink_arr = np.asarray(c_blink, dtype=np.float32)

    # 仅在嘴部奶白椭圆区 (cx=181, cy=236, rx=48, ry=45) 平滑融合开心笑口，彻底覆盖原嘴型且零脸颊接缝
    yy, xx = np.mgrid[0:target_size[1], 0:target_size[0]].astype(np.float32)
    mouth_d = np.sqrt(((xx - 181.0) / 48.0) ** 2 + ((yy - 236.0) / 45.0) ** 2)
    t_mouth = np.clip((1.12 - mouth_d) / 0.26, 0.0, 1.0)[..., None]

    merged_open = round_arr * (1.0 - t_mouth) + laugh_arr * t_mouth
    cat_open = Image.fromarray(np.clip(merged_open, 0, 255).astype(np.uint8))

    # 定位内脸区域原生圆眼圆心，超采样 4x 绘制琥珀透光双高光清澈大圆眼
    eye_l = (round_arr[145:205, 85:158, 0] < 115) & (round_arr[145:205, 85:158, 3] > 200)
    eye_r = (round_arr[145:205, 204:277, 0] < 115) & (round_arr[145:205, 204:277, 3] > 200)
    ly, lx = np.nonzero(eye_l)
    ry, rx = np.nonzero(eye_r)
    lcx, lcy = float(lx.mean() + 85), float(ly.mean() + 145)
    rcx, rcy = float(rx.mean() + 204), float(ry.mean() + 145)
    lr_est = (lx.max() - lx.min()) / 2.0

    ss = 4
    ov = Image.new('RGBA', (target_size[0] * ss, target_size[1] * ss), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    erx, ery = (lr_est + 2.2) * ss, (lr_est + 3.0) * ss
    for ecx, ecy in ((lcx, lcy + 1.0), (rcx, rcy + 1.0)):
        sx, sy = ecx * ss, ecy * ss
        od.ellipse((sx - erx, sy - ery, sx + erx, sy + ery), fill=(76, 46, 34, 255))
        od.ellipse((sx - erx * 0.72, sy - ery * 0.15, sx + erx * 0.72, sy + ery * 0.80), fill=(122, 74, 50, 255))
        od.ellipse((sx - erx * 0.68, sy - ery * 0.72, sx + erx * 0.68, sy + ery * 0.25), fill=(76, 46, 34, 255))
        hx1, hy1, hr1 = sx - erx * 0.28, sy - ery * 0.30, erx * 0.35
        od.ellipse((hx1 - hr1, hy1 - hr1, hx1 + hr1, hy1 + hr1), fill=(255, 253, 248, 255))
        hx2, hy2, hr2 = sx + erx * 0.32, sy + ery * 0.28, erx * 0.17
        od.ellipse((hx2 - hr2, hy2 - hr2, hx2 + hr2, hy2 + hr2), fill=(255, 253, 248, 248))

    cat_open.alpha_composite(ov.resize(target_size, Image.LANCZOS))

    merged_blink = blink_arr * (1.0 - t_mouth) + laugh_arr * t_mouth
    cat_blink = Image.fromarray(np.clip(merged_blink, 0, 255).astype(np.uint8))
    return cat_open, cat_blink


def make_wading_doll(src_input, body_fill, paw_dx_ratio=0.36, submerge_ratio=0.78):
    """
    将主角团子精灵加工为「泡在清澈薄荷水里」版本：
      - 腰线以下沿柔和弧形水波渐隐（保留淡淡水下透影）
      - 腰线处绘制柔白水波纹圈
      - 两侧添上软萌举起的小爪手（2px 深可可描边），还原方案 B 原画神态
    """
    base = src_input.convert('RGBA') if isinstance(src_input, Image.Image) else Image.open(src_input).convert('RGBA')
    bw, bh = base.size
    pad_x, pad_y = int(bw * 0.16), int(bh * 0.10)
    cw, ch = bw + pad_x * 2, bh + pad_y * 2
    canvas = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
    canvas.alpha_composite(base, (pad_x, pad_y))

    arr = np.asarray(canvas, dtype=np.float32)
    yy, xx = np.mgrid[0:ch, 0:cw].astype(np.float32)
    cx = cw / 2.0
    water_y = pad_y + bh * submerge_ratio + np.cos((xx - cx) / (bw * 0.34) * math.pi * 0.5) * (bh * 0.035)

    # 水面以下先降为 22% 水下浅影，再向下快速收干为 0，使团子自然融入薄荷池水
    under = yy - water_y
    keep = np.where(
        under <= 0,
        1.0,
        np.where(under < bh * 0.11, 0.24 * (1.0 - under / (bh * 0.11)), 0.0),
    )
    # 水下部分叠一点点薄荷水色滤镜
    under_mask = (under > 0) & (arr[..., 3] > 5)
    arr[..., 0] = np.where(under_mask, arr[..., 0] * 0.72 + 175 * 0.28, arr[..., 0])
    arr[..., 1] = np.where(under_mask, arr[..., 1] * 0.78 + 232 * 0.22, arr[..., 1])
    arr[..., 2] = np.where(under_mask, arr[..., 2] * 0.78 + 220 * 0.22, arr[..., 2])
    arr[..., 3] = arr[..., 3] * keep
    out = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))

    # 超采样绘制水面涟漪白圈 + 两侧小举手爪爪
    ss = 3
    ov = Image.new('RGBA', (cw * ss, ch * ss), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    scx = cx * ss
    swy = (pad_y + bh * submerge_ratio) * ss
    rx = bw * 0.53 * ss
    ry = bh * 0.13 * ss

    # 外圈与内圈柔白涟漪弧
    od.arc((scx - rx * 1.10, swy - ry * 1.15, scx + rx * 1.10, swy + ry * 1.25),
           start=8, end=172, fill=(255, 255, 255, 195), width=int(round(3.2 * ss)))
    od.arc((scx - rx * 0.94, swy - ry * 0.75, scx + rx * 0.94, swy + ry * 0.95),
           start=16, end=164, fill=(255, 255, 255, 235), width=int(round(4.0 * ss)))

    # 左右软萌小短手（微微上举欢呼）
    paw_rx, paw_ry = bw * 0.088 * ss, bw * 0.115 * ss
    lw = max(3, int(round(bw * 0.026 * ss)))
    for side in (-1, 1):
        p_img = Image.new('RGBA', (cw * ss, ch * ss), (0, 0, 0, 0))
        pd = ImageDraw.Draw(p_img)
        px = scx + side * bw * paw_dx_ratio * ss
        py = swy - bh * 0.045 * ss
        pd.ellipse((px - paw_rx, py - paw_ry, px + paw_rx, py + paw_ry),
                   fill=body_fill, outline=LINE, width=lw)
        # 爪尖小高光
        pd.ellipse((px - paw_rx * 0.42, py - paw_ry * 0.55, px + paw_rx * 0.18, py - paw_ry * 0.12),
                   fill=(255, 255, 255, 175))
        p_rot = p_img.rotate(-side * 28, resample=Image.BICUBIC, center=(px, py))
        ov.alpha_composite(p_rot)

    ov_small = ov.resize((cw, ch), Image.LANCZOS)
    out.alpha_composite(ov_small)
    trimmed, tx0, ty0 = trim_rgba(out, pad=2)
    # 锚点对齐原团子中心
    acx = (pad_x + bw * 0.5) - tx0
    acy = (pad_y + bh * 0.5) - ty0
    return trimmed, acx, acy


def make_lifted_cat(src_input):
    """被云朵钩爪提起时的开心橘猫：保留完整圆滚滚身体，并在下方两侧添上蜷起的小橘爪"""
    base = src_input.convert('RGBA') if isinstance(src_input, Image.Image) else Image.open(src_input).convert('RGBA')
    bw, bh = base.size
    pad = int(bw * 0.08)
    cw, ch = bw + pad * 2, bh + pad * 2
    out = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
    out.alpha_composite(base, (pad, pad))

    ss = 3
    ov = Image.new('RGBA', (cw * ss, ch * ss), (0, 0, 0, 0))
    scx = (cw / 2.0) * ss
    scy = (pad + bh * 0.84) * ss
    prx, pry = bw * 0.082 * ss, bw * 0.068 * ss
    lw = max(3, int(round(bw * 0.024 * ss)))
    for side in (-1, 1):
        p_img = Image.new('RGBA', (cw * ss, ch * ss), (0, 0, 0, 0))
        pd = ImageDraw.Draw(p_img)
        px = scx + side * bw * 0.28 * ss
        pd.ellipse((px - prx, scy - pry, px + prx, scy + pry),
                   fill=(252, 180, 96, 255), outline=LINE, width=lw)
        pd.ellipse((px - prx * 0.4, scy - pry * 0.5, px + prx * 0.15, scy - pry * 0.05),
                   fill=(255, 236, 198, 190))
        ov.alpha_composite(p_img.rotate(side * 18, resample=Image.BICUBIC, center=(px, scy)))

    out.alpha_composite(ov.resize((cw, ch), Image.LANCZOS))
    trimmed, tx0, ty0 = trim_rgba(out, pad=2)
    acx = (pad + bw * 0.5) - tx0
    acy = (pad + bh * 0.535) - ty0
    return trimmed, acx, acy


def save_quantized_png(img, out_path, colors=256):
    """使用 FASTOCTREE 256 色带透明通道量化压缩，体积缩小 65%~75% 且边缘清晰无损"""
    q = img.quantize(colors=colors, method=Image.FASTOCTREE, dither=Image.Dither.NONE)
    q.save(out_path, 'PNG', optimize=True)


def paste_centered(canvas, sprite, cx, cy, scale_xy, anchor_xy=(0.5, 0.5), rot_deg=0.0):
    """按逻辑坐标（画布倍率 k）合成精灵，用于生成与运行时 1:1 对齐的微信首屏图"""
    sw = max(1, int(round(sprite.width * scale_xy)))
    sh = max(1, int(round(sprite.height * scale_xy)))
    s_img = sprite.resize((sw, sh), Image.LANCZOS)
    ax, ay_cocos = anchor_xy
    px = cx - sw * ax
    py = cy - sh * (1.0 - ay_cocos)
    if abs(rot_deg) > 0.05:
        # 绕锚点旋转
        pad = max(sw, sh)
        tmp = Image.new('RGBA', (sw + pad * 2, sh + pad * 2), (0, 0, 0, 0))
        tmp.alpha_composite(s_img, (pad, pad))
        pivot = (pad + sw * ax, pad + sh * (1.0 - ay_cocos))
        tmp = tmp.rotate(-rot_deg, resample=Image.BICUBIC, center=pivot)
        canvas.alpha_composite(tmp, (int(round(cx - pivot[0])), int(round(cy - pivot[1]))))
    else:
        canvas.alpha_composite(s_img, (int(round(px)), int(round(py))))


def build_first_screen_jpg(sprites_map, out_jpg):
    """
    生成 750x1334（严格 375x667 二倍比例）的微信首屏底图 tuanzi-first-screen.jpg，
    所有元素坐标与 HomeView.drawLoading 初始态 1:1 严格重合，实现零跳变接力！
    """
    K = 2.0  # 375x667 -> 750x1334
    W2, H2 = int(375 * K), int(667 * K)
    bg = Image.new('RGBA', (W2, H2), (255, 246, 233, 255))
    d = ImageDraw.Draw(bg)

    # 1) 奶油手账点阵纸底纹（与 HomeView.paper 一致：17px 间距错行圆点）
    dot_r = 0.9 * K
    for y_log in range(12, 667, 17):
        x_start = 10 + (8 if (y_log - 12) % 34 else 0)
        for x_log in range(x_start, 375, 17):
            cx, cy = x_log * K, y_log * K
            d.ellipse((cx - dot_r, cy - dot_r, cx + dot_r, cy + dot_r), fill=(239, 220, 193, 255))

    # 四角轻盈手账小星与水滴点缀
    for sx, sy, sr in ((34, 88, 6.5), (342, 92, 5.5), (30, 248, 5.0), (344, 242, 5.5)):
        pts = []
        for i in range(10):
            a = -math.pi / 2 + i * math.pi / 5
            rr = (sr * 0.52 if i % 2 else sr) * K
            pts.append((sx * K + math.cos(a) * rr, sy * K + math.sin(a) * rr))
        d.polygon(pts, fill=(255, 231, 168, 230), outline=(196, 152, 92, 180))

    def draw_sp(key, x_log, y_log, sc=1.0, rot_rad=0.0):
        sp_img, ax, ay = sprites_map[key]
        paste_centered(bg, sp_img, x_log * K, y_log * K, (sc / SCALE) * K, (ax, ay), rot_rad * 180.0 / math.pi)

    # 2) 顶部和纸胶带标题牌（CX=187.5, y=82, scale=1.22）
    draw_sp('ui/home-logo', 187.5, 82, 1.22)

    # 3) 木轨 + 抱轨暖金滑套扣 + 吊杆 + 云顶圆挂环（与 HomeView.railAndStem 严格对齐）
    rail_y = 169
    cloud_y = 226
    # 先画后层连接吊杆（从滑套下沿穿至云顶挂环）
    d.rounded_rectangle(((187.5 - 3.0) * K, (rail_y + 16) * K, (187.5 + 3.0) * K, (cloud_y - 20) * K),
                        radius=2 * K, fill=(230, 221, 208, 255), outline=LINE, width=int(round(1.6 * K)))
    draw_sp('ui/home-rail', 187.5, rail_y, 1.53)
    # 抱轨暖金滑套扣（套合木横梁上下边缘 + 高光条 + 中心小铆钉）
    d.rounded_rectangle(((187.5 - 5.5) * K, (rail_y + 18.5) * K, (187.5 + 5.5) * K, (rail_y + 24.5) * K),
                        radius=2.5 * K, fill=(228, 190, 126, 255), outline=LINE, width=int(round(1.6 * K)))
    d.rounded_rectangle(((187.5 - 10.5) * K, (rail_y - 20.5) * K, (187.5 + 10.5) * K, (rail_y + 20.5) * K),
                        radius=5.5 * K, fill=(246, 215, 154, 255), outline=LINE, width=int(round(1.9 * K)))
    d.rounded_rectangle(((187.5 - 7.2) * K, (rail_y - 17.2) * K, (187.5 + 7.2) * K, (rail_y - 11.8) * K),
                        radius=2.5 * K, fill=(255, 247, 226, 255))
    d.rounded_rectangle(((187.5 - 7.2) * K, (rail_y + 13.0) * K, (187.5 + 7.2) * K, (rail_y + 17.5) * K),
                        radius=2.0 * K, fill=(223, 177, 109, 255))
    d.ellipse(((187.5 - 2.6) * K, (rail_y - 2.6) * K, (187.5 + 2.6) * K, (rail_y + 2.6) * K),
              fill=(255, 253, 247, 255), outline=LINE, width=int(round(1.3 * K)))

    # 4) 木盆薄荷浅滩后层 + 池心水面深色凹影
    draw_sp('ui/home-pond', 187.5, 362, 1.34)
    d.ellipse(((187.5 - 32) * K, (358 - 9) * K, (187.5 + 32) * K, (358 + 9) * K), fill=(122, 198, 184, 115))

    # 5) 左右泡水欢呼小兔与小熊 + 中央被提起的清澈圆眼橘猫 + 水花飞沫
    draw_sp('ui/home-rabbit-wade', 96, 354, 1.08)
    draw_sp('ui/home-bear-wade', 279, 360, 1.12)

    # 飞溅水滴（橘猫两侧向上跃起的水珠）
    for side in (-1, 1):
        for dx, dy, rx, ry, ang in ((46, -16, 8.5, 3.6, 32), (56, 5, 7.0, 3.0, 16)):
            sp = Image.new('RGBA', (int(40 * K), int(40 * K)), (0, 0, 0, 0))
            sd = ImageDraw.Draw(sp)
            c0 = 20 * K
            sd.ellipse((c0 - rx * K, c0 - ry * K, c0 + rx * K, c0 + ry * K),
                       fill=(220, 250, 244, 235), outline=(126, 196, 184, 210), width=max(1, int(K)))
            sp = sp.rotate(-side * ang, resample=Image.BICUBIC)
            bg.alpha_composite(sp, (int((187.5 + side * dx - 20) * K), int((312 + dy - 20) * K)))

    draw_sp('ui/home-cat-lift', 187.5, 306, 0.78)

    # 6) 前层爪臂 + 云顶小圆挂环 + 微笑云朵爪头（从两颊外侧轻托，不挡额头高光与五官）
    draw_sp('ui/home-arm-left', 187.5 - 35, cloud_y + 12, 0.86, -0.31)
    draw_sp('ui/home-arm-right', 187.5 + 35, cloud_y + 12, 0.86, 0.31)
    ring_y = cloud_y - 27.5
    d.ellipse(((187.5 - 5.2) * K, (ring_y - 5.2) * K, (187.5 + 5.2) * K, (ring_y + 5.2) * K),
              fill=(246, 215, 154, 255), outline=LINE, width=int(round(1.7 * K)))
    d.ellipse(((187.5 - 2.0) * K, (ring_y - 2.0) * K, (187.5 + 2.0) * K, (ring_y + 2.0) * K),
              fill=(255, 246, 233, 255), outline=LINE, width=int(round(1.1 * K)))
    draw_sp('ui/home-cloud', 187.5, cloud_y, 0.86)

    # 7) 木盆浅滩前景框（睡莲荷叶 + 珍珠贝壳 + 前沿木边）
    draw_sp('ui/home-pond-front', 187.5, 362, 1.34)

    # 8) 底部手账进度胶囊底槽（与 first-screen.js 着色器坐标及 HomeView.LOAD_BAR 严格一致！）
    # 外层奶油托盘：x=38..337 (w=299), y=486..530 (h=44)
    d.rounded_rectangle((38 * K, 486 * K, 337 * K, 530 * K), radius=22 * K,
                        fill=(246, 234, 217, 255), outline=(224, 204, 179, 255), width=int(round(1.5 * K)))
    # 内层白底进度槽：x=46..286 (w=240), y=494..522 (h=28) -> first-screen.js 在此槽内绘制珊瑚色填充！
    d.rounded_rectangle((46 * K, 494 * K, 286 * K, 522 * K), radius=14 * K,
                        fill=(255, 253, 247, 255), outline=LINE, width=int(round(2.0 * K)))

    # 提示文案与底部健康游戏忠告
    font_path = r'C:\Windows\Fonts\msyhbd.ttc'
    font_reg = r'C:\Windows\Fonts\msyh.ttc'
    f_pct = ImageFont.truetype(font_path, int(round(15 * K)))
    f_tip = ImageFont.truetype(font_path, int(round(13.5 * K)))
    f_legal = ImageFont.truetype(font_reg, int(round(10 * K)))

    d.text((311 * K, 508 * K), '加载', font=f_pct, fill=(90, 61, 49, 255), anchor='mm')
    d.text((187.5 * K, 558 * K), '小提示：凑齐三只就能消除', font=f_tip, fill=(90, 61, 49, 255), anchor='mm')
    d.text((187.5 * K, 634 * K), '健康游戏忠告：抵制不良游戏，拒绝盗版游戏', font=f_legal, fill=(138, 106, 90, 255), anchor='mm')

    os.makedirs(os.path.dirname(out_jpg), exist_ok=True)
    bg.convert('RGB').save(out_jpg, 'JPEG', quality=85, optimize=True, progressive=True)
    return bg


def main():
    clean_kit = extract_clean_kit(KIT_PATH)

    raw_crops = {
        'pond': (33, 66, 811, 502),
        'logo': (858, 110, 1511, 366),
        'rail': (73, 544, 745, 621),
        'cloud': (252, 621, 568, 823),
        'arm_l': (90, 714, 235, 934),
        'arm_r': (584, 714, 729, 933),
        'drop_paw': (838, 684, 963, 831),
        'icon_garden': (987, 667, 1158, 829),
        'icon_sign': (1187, 690, 1323, 832),
        'icon_rank': (1349, 691, 1503, 831),
    }

    trimmed_parts = {}
    for k, box in raw_crops.items():
        img_t, _, _ = trim_rgba(clean_kit.crop(box), pad=2)
        trimmed_parts[k] = img_t

    pond_img = trimmed_parts['pond']
    pond_front_img, pf_cx, pf_cy = extract_pond_front(pond_img)
    trimmed_parts['rail'] = clean_rail_sprite(trimmed_parts['rail'])
    trimmed_parts['cloud'] = clean_cloud_sprite(trimmed_parts['cloud'])

    # 计算左右爪臂顶部转轴锚点
    arm_l_img = trimmed_parts['arm_l']
    al_arr = np.asarray(arm_l_img)
    al_ys, al_xs = np.nonzero(al_arr[:24, :, 3] > 40)
    al_cx, al_cy = float(al_xs.mean()), float(al_ys.mean())

    arm_r_img = trimmed_parts['arm_r']
    ar_arr = np.asarray(arm_r_img)
    ar_ys, ar_xs = np.nonzero(ar_arr[:24, :, 3] > 40)
    ar_cx, ar_cy = float(ar_xs.mean()), float(ar_ys.mean())

    # 生成泡水团子与提起橘猫精灵（橘猫采用方案 A 清澈双高光圆萌眼 + 开心笑口）
    cat_face_open, cat_face_blink = build_clean_cat_faces()
    rabbit_wade, rw_cx, rw_cy = make_wading_doll(
        os.path.join(ATLAS_UI_DIR, 'menu-rabbit-normal.png'), (255, 253, 249, 255), 0.37, 0.79
    )
    rabbit_wade_blink, rwb_cx, rwb_cy = make_wading_doll(
        os.path.join(ATLAS_UI_DIR, 'menu-rabbit-blink.png'), (255, 253, 249, 255), 0.37, 0.79
    )
    bear_wade, bw_cx, bw_cy = make_wading_doll(
        os.path.join(ATLAS_UI_DIR, 'menu-bear-normal.png'), (252, 186, 198, 255), 0.39, 0.77
    )
    bear_wade_blink, bwb_cx, bwb_cy = make_wading_doll(
        os.path.join(ATLAS_UI_DIR, 'menu-bear-blink.png'), (252, 186, 198, 255), 0.39, 0.77
    )
    cat_wade, cw_cx, cw_cy = make_wading_doll(cat_face_open, (252, 180, 96, 255), 0.38, 0.78)
    cat_wade_blink, cwb_cx, cwb_cy = make_wading_doll(cat_face_blink, (252, 180, 96, 255), 0.38, 0.78)
    cat_lift, cl_cx, cl_cy = make_lifted_cat(cat_face_open)

    def center_spec(img):
        return img, img.width / 2.0, img.height / 2.0

    # 需要注册进 game-art/art/manifest.json 的全量 3x 精灵
    atlas_specs = [
        ('ui/home-logo', 'atlas/ui/home-logo.png', *center_spec(trimmed_parts['logo'])),
        ('ui/home-rail', 'atlas/ui/home-rail.png', *center_spec(trimmed_parts['rail'])),
        ('ui/home-cloud', 'atlas/ui/home-cloud.png', *center_spec(trimmed_parts['cloud'])),
        ('ui/home-arm-left', 'atlas/ui/home-arm-left.png', arm_l_img, al_cx, al_cy),
        ('ui/home-arm-right', 'atlas/ui/home-arm-right.png', arm_r_img, ar_cx, ar_cy),
        ('ui/home-pond', 'atlas/ui/home-pond.png', *center_spec(pond_img)),
        ('ui/home-pond-front', 'atlas/ui/home-pond-front.png', pond_front_img, pf_cx, pf_cy),
        ('ui/home-drop-paw', 'atlas/ui/home-drop-paw.png', *center_spec(trimmed_parts['drop_paw'])),
        ('ui/home-icon-garden', 'atlas/ui/home-icon-garden.png', *center_spec(trimmed_parts['icon_garden'])),
        ('ui/home-icon-sign', 'atlas/ui/home-icon-sign.png', *center_spec(trimmed_parts['icon_sign'])),
        ('ui/home-icon-rank', 'atlas/ui/home-icon-rank.png', *center_spec(trimmed_parts['icon_rank'])),
        ('ui/home-rabbit-wade', 'atlas/ui/home-rabbit-wade.png', rabbit_wade, rw_cx, rw_cy),
        ('ui/home-rabbit-wade-blink', 'atlas/ui/home-rabbit-wade-blink.png', rabbit_wade_blink, rwb_cx, rwb_cy),
        ('ui/home-bear-wade', 'atlas/ui/home-bear-wade.png', bear_wade, bw_cx, bw_cy),
        ('ui/home-bear-wade-blink', 'atlas/ui/home-bear-wade-blink.png', bear_wade_blink, bwb_cx, bwb_cy),
        ('ui/home-cat-wade', 'atlas/ui/home-cat-wade.png', cat_wade, cw_cx, cw_cy),
        ('ui/home-cat-wade-blink', 'atlas/ui/home-cat-wade-blink.png', cat_wade_blink, cwb_cx, cwb_cy),
        ('ui/home-cat-lift', 'atlas/ui/home-cat-lift.png', cat_lift, cl_cx, cl_cy),
    ]

    with open(MANIFEST_PATH, 'r', encoding='utf-8') as f:
        manifest = json.load(f)

    sprites_for_preview = {}
    os.makedirs(ATLAS_UI_DIR, exist_ok=True)
    for key, rel_file, img, acx, acy in atlas_specs:
        out_path = os.path.join(ART_DIR, rel_file)
        save_quantized_png(img, out_path, colors=256)
        w, h = img.size
        ax = round(acx / w, 4)
        ay = round(1.0 - acy / h, 4)
        sprites_for_preview[key] = (img, ax, ay)

        display_name = os.path.splitext(os.path.basename(rel_file))[0]
        meta = build_meta(rel_file, w, h, display_name)
        with open(out_path + '.meta', 'w', encoding='utf-8') as mf:
            json.dump(meta, mf, ensure_ascii=False, indent=2)
            mf.write('\n')

        manifest['sprites'][key] = {
            'file': rel_file,
            'w': w,
            'h': h,
            'anchorX': ax,
            'anchorY': ay,
            'left': round(-acx / SCALE, 3),
            'top': round(-acy / SCALE, 3),
        }
        print(f'[atlas] {key:26s} -> {w:3d}x{h:3d}  anchor=({ax:.4f}, {ay:.4f})  size={os.path.getsize(out_path)//1024:3d}KB')

    manifest['count'] = len(manifest['sprites'])
    with open(MANIFEST_PATH, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')

    # 生成轻量启动包 assets/resources/home-loading/（使用 0.72x 适度下采样 + 192 色量化，高清无锯齿且总大小 ~130KB）
    os.makedirs(RES_LOAD_DIR, exist_ok=True)
    for old_f in glob.glob(os.path.join(RES_LOAD_DIR, '*')):
        os.remove(old_f)

    startup_keys = [
        'ui/home-logo',
        'ui/home-rail',
        'ui/home-cloud',
        'ui/home-arm-left',
        'ui/home-arm-right',
        'ui/home-pond',
        'ui/home-pond-front',
        'ui/home-drop-paw',
        'ui/home-rabbit-wade',
        'ui/home-bear-wade',
        'ui/home-cat-wade',
        'ui/home-cat-lift',
    ]
    startup_meta_summary = {}
    total_res_bytes = 0
    RES_SCALE = 0.68  # 仍约 2.04x 逻辑密度，兼顾 Retina 锐度与极小主包体积
    for key in startup_keys:
        full_img, ax, ay = sprites_for_preview[key]
        fname = key.split('/')[-1]
        rw = max(1, int(round(full_img.width * RES_SCALE)))
        rh = max(1, int(round(full_img.height * RES_SCALE)))
        r_img = full_img.resize((rw, rh), Image.LANCZOS)
        r_path = os.path.join(RES_LOAD_DIR, f'{fname}.png')
        save_quantized_png(r_img, r_path, colors=192)
        sz = os.path.getsize(r_path)
        total_res_bytes += sz
        meta = build_meta(f'resources/home-loading/{fname}.png', rw, rh, fname)
        with open(r_path + '.meta', 'w', encoding='utf-8') as mf:
            json.dump(meta, mf, ensure_ascii=False, indent=2)
            mf.write('\n')
        # StartupArt 的 meta 保持与 game-art 完全一致的 w/h (3x)，这样 Ctx2D 缩放尺寸在交接前后 100% 无缝一致！
        startup_meta_summary[key] = {
            'file': fname,
            'w': full_img.width,
            'h': full_img.height,
            'anchorX': ax,
            'anchorY': ay,
            'left': 0,
            'top': 0,
        }
        print(f'[startup] {fname:22s} -> tex={rw:3d}x{rh:3d} (meta={full_img.width}x{full_img.height})  {sz/1024:5.1f}KB')

    print(f'Total resources/home-loading PNG bytes: {total_res_bytes / 1024:.1f} KB')

    # 生成微信首屏 750x1334 同构图底图
    build_first_screen_jpg(sprites_for_preview, FIRST_SCREEN_JPG)
    print(f'First-screen JPG saved: {FIRST_SCREEN_JPG} ({os.path.getsize(FIRST_SCREEN_JPG)/1024:.1f} KB)')

    # 打印可直接贴入 art.ts 的 STARTUP_SPRITES 字典
    print('\n--- STARTUP_SPRITES for art.ts ---')
    for k, v in startup_meta_summary.items():
        print(f"  '{k}': {{ file: '{v['file']}', w: {v['w']}, h: {v['h']}, anchorX: {v['anchorX']}, anchorY: {v['anchorY']}, left: 0, top: 0 }},")


if __name__ == '__main__':
    main()
