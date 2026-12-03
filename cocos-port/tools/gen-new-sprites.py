# -*- coding: utf-8 -*-
"""
生成手账糖果屋风格的精绘贴图素材（新元素 + 10 章池塘角标贴纸），
自动写入 assets/game-art/art/atlas/{items,pond}/*.png、对应 .png.meta 及 manifest.json。
用法：python3 tools/gen-new-sprites.py
"""
import json
import math
import os
import uuid
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART_DIR = os.path.join(ROOT, 'assets', 'game-art', 'art')
MANIFEST_PATH = os.path.join(ART_DIR, 'manifest.json')

SCALE = 3          # 游戏逻辑分辨率到导出图分辨率倍率
SS = 4             # 超采样倍率（最终在 SCALE * SS = 12x 下绘制再 LANCZOS 缩回 3x）
S = SCALE * SS     # 1 logical px = 12 render px

# 统一手账色板
LINE = (107, 74, 58, 255)        # #6B4A3A 深可可描边
INK = (90, 61, 49, 255)          # #5A3D31
PAPER = (255, 253, 247, 255)     # #FFFDF7 奶油纸白
CREAM = (255, 246, 233, 255)     # #FFF6E9
BUTTER = (255, 231, 168, 255)    # #FFE7A8
GOLD = (255, 216, 115, 255)      # #FFD873
GOLD_DEEP = (229, 168, 43, 255)  # #E5A82B
CORAL = (255, 122, 138, 255)     # #FF7A8A
BERRY = (255, 143, 163, 255)     # #FF8FA3
BLUSH = (255, 179, 193, 255)     # #FFB3C1
LAVENDER = (205, 188, 242, 255)  # #CDBCF2
MINT = (191, 230, 223, 255)      # #BFE6DF
MINT_DEEP = (159, 214, 204, 255) # #9FD6CC
MINT_SPARK = (127, 216, 199, 255)# #7FD8C7
WHITE = (255, 255, 255, 255)


def hex_rgba(h, a=255):
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def lerp_c(c0, c1, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(c0[i] + (c1[i] - c0[i]) * t)) for i in range(4))


def new_canvas(w_log, h_log):
    """创建超采样 RGBA 画布，返回 (img, draw, cx, cy)"""
    w, h = int(round(w_log * S)), int(round(h_log * S))
    img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img), w / 2.0, h / 2.0


def apply_radial_gradient(mask_img, c_inner, c_outer, center_xy, radius):
    """在二值/灰度蒙版内应用平滑径向渐变，返回 RGBA Image"""
    w, h = mask_img.size
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.hypot(xx - center_xy[0], yy - center_xy[1]) / max(1.0, radius)
    t = np.clip(dist, 0.0, 1.0)[..., None]
    c0 = np.array(c_inner, dtype=np.float32)
    c1 = np.array(c_outer, dtype=np.float32)
    rgba = c0 * (1.0 - t) + c1 * t
    m = np.asarray(mask_img, dtype=np.float32) / 255.0
    rgba[..., 3] = rgba[..., 3] * m
    return Image.fromarray(np.clip(rgba, 0, 255).astype(np.uint8), 'RGBA')


def apply_linear_gradient(mask_img, c_top, c_bot, y0, y1):
    """在蒙版内应用竖向线性渐变"""
    w, h = mask_img.size
    yy = np.arange(h, dtype=np.float32)[:, None]
    t = np.clip((yy - y0) / max(1.0, y1 - y0), 0.0, 1.0)[:, :, None]
    c0 = np.array(c_top, dtype=np.float32)
    c1 = np.array(c_bot, dtype=np.float32)
    rgba = np.broadcast_to(c0 * (1.0 - t) + c1 * t, (h, w, 4)).copy()
    m = np.asarray(mask_img, dtype=np.float32) / 255.0
    rgba[..., 3] = rgba[..., 3] * m
    return Image.fromarray(np.clip(rgba, 0, 255).astype(np.uint8), 'RGBA')


def star_points(cx, cy, r_out, r_in, n=5, start_angle=-math.pi / 2):
    pts = []
    for i in range(n * 2):
        a = start_angle + i * math.pi / n
        rr = r_out if i % 2 == 0 else r_in
        pts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr))
    return pts


def draw_rounded_star(draw, cx, cy, r_out, r_in, fill, outline=None, lw=0, n=5):
    pts = star_points(cx, cy, r_out, r_in, n=n)
    draw.polygon(pts, fill=fill)
    if outline and lw > 0:
        draw.line(pts + [pts[0]], fill=outline, width=int(round(lw)), joint='curve')


def add_sticker_backing(fg_img, border_log=2.2, shadow_dy_log=1.5):
    """为手账角标贴纸加上奶油白模切白边 + 柔和暖棕阴影"""
    w, h = fg_img.size
    alpha = fg_img.split()[3]
    # 扩张 alpha 形成奶油纸白边
    pad_px = max(3, int(round(border_log * S)))
    if pad_px % 2 == 0:
        pad_px += 1
    dilated = alpha.filter(ImageFilter.MaxFilter(pad_px))
    # 轻微平滑让模切边圆润
    dilated = dilated.filter(ImageFilter.GaussianBlur(radius=0.35 * S))
    d_arr = np.asarray(dilated, dtype=np.float32)
    d_arr = np.clip((d_arr - 90.0) * 3.0, 0, 255).astype(np.uint8)
    border_mask = Image.fromarray(d_arr, 'L')

    out = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    # 阴影
    sh = Image.new('RGBA', (w, h), (107, 74, 58, 62))
    sh.putalpha(border_mask.point(lambda v: int(v * 0.28)))
    out.alpha_composite(sh, (0, int(round(shadow_dy_log * S))))
    # 奶油纸底
    paper_layer = Image.new('RGBA', (w, h), PAPER)
    paper_layer.putalpha(border_mask)
    out.alpha_composite(paper_layer)
    # 微妙外轮廓线，让贴纸在浅色框上也清晰
    outer_px = pad_px + 2
    if outer_px % 2 == 0:
        outer_px += 1
    out.alpha_composite(fg_img)
    return out


def finalize_sprite(img_hi, cx_hi, cy_hi, pad=2):
    """将超采样画布下采样回 3x 并紧密裁切，返回 (pil_3x, cx_3x, cy_3x)"""
    w3 = max(1, int(round(img_hi.width / SS)))
    h3 = max(1, int(round(img_hi.height / SS)))
    img = img_hi.resize((w3, h3), Image.LANCZOS)
    cx3 = cx_hi / SS
    cy3 = cy_hi / SS

    arr = np.asarray(img)
    ys, xs = np.nonzero(arr[..., 3] > 6)
    if len(xs) == 0:
        return img, cx3, cy3
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(w3, int(xs.max()) + 1 + pad)
    y1 = min(h3, int(ys.max()) + 1 + pad)
    cropped = img.crop((x0, y0, x1, y1))
    return cropped, cx3 - x0, cy3 - y0


# ==============================================================================
# 1. 新元素精绘贴图（8 个）
# ==============================================================================

def make_lotus_leaf():
    """荷叶（refR=34）：带缺口手绘嫩绿圆叶 + 柔和径向渐变 + 叶脉 + 晶莹露珠 + 2px 描边"""
    R = 34.0
    img, d, cx, cy = new_canvas(80, 80)
    r = R * S
    notch = 0.33

    # 构造轻微波浪边缘的荷叶轮廓点
    pts = [(cx, cy)]
    steps = 160
    for i in range(steps + 1):
        t = i / steps
        a = notch + t * (2 * math.pi - 2 * notch)
        # 边缘轻微自然起伏，靠近缺口处平滑收束
        edge_taper = math.sin(t * math.pi)
        wobble = (1.0 + 0.022 * math.sin(a * 7 + 0.5) * edge_taper)
        rr = r * wobble
        pts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr))
    pts.append((cx, cy))

    # 叶片蒙版 + 径向渐变（左上暖亮嫩绿 → 外沿饱满青绿）
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).polygon(pts, fill=255)
    body = apply_radial_gradient(
        mask,
        hex_rgba('#D8F6D0'),
        hex_rgba('#7CC47E'),
        (cx - r * 0.25, cy - r * 0.25),
        r * 1.25,
    )
    img.alpha_composite(body)

    # 内圈亮面月牙高光
    hl = Image.new('RGBA', img.size, (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hr = r * 0.66
    hd.ellipse((cx - r * 0.16 - hr, cy - r * 0.16 - hr, cx - r * 0.16 + hr, cy - r * 0.16 + hr),
               fill=(235, 255, 232, 95))
    # 裁切在叶片内
    hl_arr = np.asarray(hl).copy()
    hl_arr[..., 3] = (hl_arr[..., 3].astype(np.float32) * (np.asarray(mask, dtype=np.float32) / 255.0)).astype(np.uint8)
    img.alpha_composite(Image.fromarray(hl_arr, 'RGBA'))

    # 柔和叶脉（主脉 + 末端分叉）
    veins = Image.new('RGBA', img.size, (0, 0, 0, 0))
    vd = ImageDraw.Draw(veins)
    vein_col = hex_rgba('#5C9E5E', 175)
    vein_hi = hex_rgba('#E6FCE2', 110)
    for va in (-2.42, -1.68, -0.92, 0.92, 1.68, 2.42, math.pi):
        x0, y0 = cx + math.cos(va) * (4.0 * S), cy + math.sin(va) * (4.0 * S)
        x1, y1 = cx + math.cos(va) * (r * 0.76), cy + math.sin(va) * (r * 0.76)
        vd.line([(x0, y0), (x1, y1)], fill=vein_col, width=int(round(1.5 * S)))
        vd.line([(x0, y0 - 0.7 * S), (x1, y1 - 0.7 * S)], fill=vein_hi, width=int(round(0.8 * S)))
        # 小分叉
        mx, my = cx + math.cos(va) * (r * 0.52), cy + math.sin(va) * (r * 0.52)
        for da in (-0.32, 0.32):
            bx = mx + math.cos(va + da) * (r * 0.22)
            by = my + math.sin(va + da) * (r * 0.22)
            vd.line([(mx, my), (bx, by)], fill=vein_col, width=int(round(1.0 * S)))
    # 叶心小亮圆点
    vd.ellipse((cx - 3.2 * S, cy - 3.2 * S, cx + 3.2 * S, cy + 3.2 * S), fill=hex_rgba('#E5F9DC', 220))
    img.alpha_composite(veins)

    # 晶莹露珠（左上叶片，带淡影 + 渐变 + 高光点）
    dew_x, dew_y, dew_r = cx - r * 0.34, cy - r * 0.28, 4.4 * S
    d = ImageDraw.Draw(img)
    d.ellipse((dew_x - dew_r, dew_y - dew_r + 1.4 * S, dew_x + dew_r, dew_y + dew_r + 1.4 * S),
              fill=(72, 130, 82, 85))
    d.ellipse((dew_x - dew_r, dew_y - dew_r, dew_x + dew_r, dew_y + dew_r),
              fill=(238, 255, 250, 215), outline=hex_rgba('#69AD7A', 180), width=int(round(0.9 * S)))
    d.ellipse((dew_x - dew_r * 0.48, dew_y - dew_r * 0.52, dew_x - dew_r * 0.02, dew_y - dew_r * 0.08),
              fill=WHITE)
    # 第二颗小露珠
    d2x, d2y, d2r = cx - r * 0.18, cy - r * 0.44, 2.2 * S
    d.ellipse((d2x - d2r, d2y - d2r, d2x + d2r, d2y + d2r), fill=(255, 255, 255, 210))

    # 2px 深可可外描边
    d.line(pts, fill=LINE, width=int(round(2.1 * S)), joint='curve')
    return finalize_sprite(img, cx, cy)


def make_gift_box():
    """寻宝大礼盒（refR=20）：奶油黄立体盒身 + 珊瑚丝带 + 奶白盒盖 + 饱满蝴蝶结 + 2px 描边"""
    img, d, cx, cy = new_canvas(54, 58)
    s = 20.0 * 0.76 * S  # 15.2 * S
    lw = int(round(2.0 * S))

    # 1) 礼盒箱体（圆角矩形 + 奶油黄渐变）
    bx0, by0 = cx - s, cy - s * 0.65
    bx1, by1 = cx + s, cy + s * 0.85
    box_mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(box_mask).rounded_rectangle((bx0, by0, bx1, by1), radius=5.5 * S, fill=255)
    box_grad = apply_linear_gradient(box_mask, hex_rgba('#FFF2C2'), hex_rgba('#F6CD72'), by0, by1)
    img.alpha_composite(box_grad)

    # 盒盖下方投在箱体上的暖色阴影
    sh_layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh_layer).rectangle((bx0, by0, bx1, by0 + 4.2 * S), fill=(195, 130, 68, 70))
    sh_arr = np.asarray(sh_layer).copy()
    sh_arr[..., 3] = (sh_arr[..., 3].astype(np.float32) * (np.asarray(box_mask, dtype=np.float32) / 255.0)).astype(np.uint8)
    img.alpha_composite(Image.fromarray(sh_arr, 'RGBA'))

    # 珊瑚十字丝带（箱体）带柔和亮边
    rib_layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    rd = ImageDraw.Draw(rib_layer)
    # 横带
    rd.rectangle((bx0, cy - s * 0.08, bx1, cy + s * 0.28), fill=CORAL)
    rd.rectangle((bx0, cy - s * 0.08, bx1, cy + s * 0.02), fill=hex_rgba('#FF9AA7', 160))
    # 竖带
    rd.rectangle((cx - s * 0.24, by0, cx + s * 0.24, by1), fill=CORAL)
    rd.rectangle((cx - s * 0.16, by0, cx - s * 0.03, by1), fill=hex_rgba('#FFAAB5', 160))
    rib_arr = np.asarray(rib_layer).copy()
    rib_arr[..., 3] = (rib_arr[..., 3].astype(np.float32) * (np.asarray(box_mask, dtype=np.float32) / 255.0)).astype(np.uint8)
    img.alpha_composite(Image.fromarray(rib_arr, 'RGBA'))

    d = ImageDraw.Draw(img)
    d.rounded_rectangle((bx0, by0, bx1, by1), radius=5.5 * S, outline=LINE, width=lw)

    # 2) 奶油白盒盖
    lx0, ly0 = cx - s * 1.10, cy - s * 0.90
    lx1, ly1 = cx + s * 1.10, cy - s * 0.48
    lid_mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(lid_mask).rounded_rectangle((lx0, ly0, lx1, ly1), radius=4.0 * S, fill=255)
    lid_grad = apply_linear_gradient(lid_mask, hex_rgba('#FFFDF7'), hex_rgba('#F6E8D2'), ly0, ly1)
    img.alpha_composite(lid_grad)

    lrib = Image.new('RGBA', img.size, (0, 0, 0, 0))
    lrd = ImageDraw.Draw(lrib)
    lrd.rectangle((cx - s * 0.26, ly0, cx + s * 0.26, ly1), fill=CORAL)
    lrd.rectangle((cx - s * 0.17, ly0, cx - s * 0.04, ly1), fill=hex_rgba('#FFB0BA', 170))
    lrib_arr = np.asarray(lrib).copy()
    lrib_arr[..., 3] = (lrib_arr[..., 3].astype(np.float32) * (np.asarray(lid_mask, dtype=np.float32) / 255.0)).astype(np.uint8)
    img.alpha_composite(Image.fromarray(lrib_arr, 'RGBA'))

    d = ImageDraw.Draw(img)
    d.rounded_rectangle((lx0, ly0, lx1, ly1), radius=4.0 * S, outline=LINE, width=lw)

    # 3) 顶部饱满蝴蝶结
    bow_y = ly0 - 0.5 * S
    for side in (-1, 1):
        loop = Image.new('RGBA', img.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(loop)
        ex, ey = cx + side * s * 0.42, bow_y - s * 0.22
        rx, ry = s * 0.44, s * 0.28
        ld.ellipse((ex - rx, ey - ry, ex + rx, ey + ry), fill=CORAL)
        # 内侧高光
        ld.ellipse((ex - rx * 0.55, ey - ry * 0.65, ex + rx * 0.45, ey + ry * 0.05), fill=hex_rgba('#FFACB7', 165))
        ld.ellipse((ex - rx, ey - ry, ex + rx, ey + ry), outline=LINE, width=int(round(1.8 * S)))
        # 轻微旋转
        rot_loop = loop.rotate(-side * 22, resample=Image.BICUBIC, center=(cx, bow_y))
        img.alpha_composite(rot_loop)

    # 蝴蝶结中心圆结
    d = ImageDraw.Draw(img)
    kr = s * 0.22
    d.ellipse((cx - kr, bow_y - s * 0.14 - kr, cx + kr, bow_y - s * 0.14 + kr),
              fill=BERRY, outline=LINE, width=int(round(1.7 * S)))
    d.ellipse((cx - kr * 0.45, bow_y - s * 0.14 - kr * 0.55, cx + kr * 0.15, bow_y - s * 0.14 - kr * 0.05),
              fill=hex_rgba('#FFD2DA', 210))

    return finalize_sprite(img, cx, cy)


def make_twin_bow():
    """丝带双胞胎顶部蝴蝶结（refR=20）：饱满珊瑚粉蝴蝶结 + 双燕尾丝带 + 高光 + 可可描边"""
    img, d, cx, cy = new_canvas(36, 28)
    lw = int(round(1.6 * S))

    # 两条燕尾丝带（先画在后面）
    for side in (-1, 1):
        tail = [
            (cx + side * 1.2 * S, cy + 0.5 * S),
            (cx + side * 4.2 * S, cy + 1.0 * S),
            (cx + side * 8.2 * S, cy + 8.0 * S),
            (cx + side * 5.8 * S, cy + 6.8 * S),
            (cx + side * 4.4 * S, cy + 8.8 * S),
            (cx + side * 1.0 * S, cy + 2.5 * S),
        ]
        d.polygon(tail, fill=CORAL)
        d.line(tail + [tail[0]], fill=LINE, width=int(round(1.4 * S)), joint='curve')

    # 左右饱满蝴蝶结耳
    for side in (-1, 1):
        loop = Image.new('RGBA', img.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(loop)
        ex, ey = cx + side * 6.4 * S, cy - 1.4 * S
        rx, ry = 6.2 * S, 4.1 * S
        ld.ellipse((ex - rx, ey - ry, ex + rx, ey + ry), fill=CORAL)
        # 柔和上高光 + 下折痕
        ld.ellipse((ex - rx * 0.52, ey - ry * 0.62, ex + rx * 0.48, ey - ry * 0.02), fill=hex_rgba('#FFB4BF', 180))
        ld.line([(cx + side * 2.2 * S, cy - 1.0 * S), (ex + side * 0.5 * S, ey + 0.5 * S)],
                fill=hex_rgba('#D85468', 170), width=int(round(1.1 * S)))
        ld.ellipse((ex - rx, ey - ry, ex + rx, ey + ry), outline=LINE, width=lw)
        rot_loop = loop.rotate(-side * 20, resample=Image.BICUBIC, center=(cx, cy - 1.0 * S))
        img.alpha_composite(rot_loop)

    # 中心圆结
    d = ImageDraw.Draw(img)
    kr = 3.2 * S
    d.ellipse((cx - kr, cy - 1.2 * S - kr, cx + kr, cy - 1.2 * S + kr), fill=BERRY, outline=LINE, width=lw)
    d.ellipse((cx - kr * 0.45, cy - 1.2 * S - kr * 0.55, cx + kr * 0.15, cy - 1.2 * S - kr * 0.05),
              fill=hex_rgba('#FFD8DF', 220))
    return finalize_sprite(img, cx, cy)


def make_star_badge(c_top, c_bot, radius_log=7.8, star_r_log=4.6):
    """珐琅圆星标贴图（变脸徽章 / 变脸预警 / 订单目标星标）"""
    sz = int(math.ceil(radius_log * 2 + 8))
    img, d, cx, cy = new_canvas(sz, sz)
    r = radius_log * S

    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    disc = apply_linear_gradient(mask, c_top, c_bot, cy - r, cy + r)
    img.alpha_composite(disc)

    # 上方玻璃糖果高光月牙
    hl = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(hl).ellipse(
        (cx - r * 0.65, cy - r * 0.85, cx + r * 0.65, cy - r * 0.05),
        fill=(255, 255, 255, 115),
    )
    hl_arr = np.asarray(hl).copy()
    hl_arr[..., 3] = (hl_arr[..., 3].astype(np.float32) * (np.asarray(mask, dtype=np.float32) / 255.0)).astype(np.uint8)
    img.alpha_composite(Image.fromarray(hl_arr, 'RGBA'))

    d = ImageDraw.Draw(img)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=LINE, width=int(round(1.5 * S)))

    # 居中五角星（微立体感）
    draw_rounded_star(
        d, cx, cy + 0.3 * S, star_r_log * S, star_r_log * 0.48 * S,
        fill=PAPER, outline=LINE, lw=1.0 * S,
    )
    return finalize_sprite(img, cx, cy)


def make_hook_card():
    """限钩关「+2 钩」金钩牌底图（refR=20）：立体蜂蜜金圆角牌 + 顶光泽 + 可可小钩徽 + 2px 描边"""
    img, d, cx, cy = new_canvas(40, 36)
    w, h = 15.5 * S, 13.5 * S
    x0, y0, x1, y1 = cx - w, cy - h, cx + w, cy + h

    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((x0, y0, x1, y1), radius=8.0 * S, fill=255)
    body = apply_linear_gradient(mask, hex_rgba('#FFF1A8'), hex_rgba('#F4BC3F'), y0, y1)
    img.alpha_composite(body)

    # 顶部高光条
    hl = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(hl).rounded_rectangle(
        (x0 + 3.0 * S, y0 + 2.4 * S, x1 - 3.0 * S, y0 + 8.4 * S),
        radius=3.0 * S, fill=(255, 255, 255, 130),
    )
    img.alpha_composite(hl)

    # 顶部小钩子图标
    d = ImageDraw.Draw(img)
    d.line([(cx, cy - 10.2 * S), (cx, cy - 5.2 * S)], fill=INK, width=int(round(1.8 * S)))
    d.arc((cx - 5.2 * S, cy - 7.8 * S, cx, cy - 2.6 * S), start=0, end=180, fill=INK, width=int(round(1.8 * S)))
    # 钩尖小圆点
    d.ellipse((cx - 5.9 * S, cy - 6.0 * S, cx - 4.3 * S, cy - 4.4 * S), fill=INK)

    # 2px 深可可描边
    d.rounded_rectangle((x0, y0, x1, y1), radius=8.0 * S, outline=LINE, width=int(round(2.0 * S)))
    return finalize_sprite(img, cx, cy)


def make_firefly():
    """萤火虫精绘贴图（refR=20）：软糯 Q 版萤火虫（半透奶白翅 + 发光暖金灯笼尾 + 薰衣草紫脑袋 + 腮红亮眼 + 小触角）"""
    img, d, cx, cy = new_canvas(58, 56)
    r = 20.0 * S
    lw = int(round(1.8 * S))

    # 1) 轻盈半透翅膀（左右两片，微仰）
    for side in (-1, 1):
        wing = Image.new('RGBA', img.size, (0, 0, 0, 0))
        wd = ImageDraw.Draw(wing)
        wx, wy = cx + side * r * 0.56, cy - r * 0.42
        wrx, wry = r * 0.58, r * 0.34
        wd.ellipse((wx - wrx, wy - wry, wx + wrx, wy + wry), fill=(246, 252, 255, 215))
        # 翅膀淡薄荷高光
        wd.ellipse((wx - wrx * 0.55, wy - wry * 0.55, wx + wrx * 0.45, wy + wry * 0.15), fill=(255, 255, 255, 190))
        wd.ellipse((wx - wrx, wy - wry, wx + wrx, wy + wry), outline=LINE, width=int(round(1.5 * S)))
        rot_w = wing.rotate(-side * 28, resample=Image.BICUBIC, center=(cx, cy - r * 0.25))
        img.alpha_composite(rot_w)

    # 2) 发光暖金圆润灯笼尾巴（渐变发光质感）
    tx, ty, tr = cx, cy + r * 0.34, r * 0.64
    tail_mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(tail_mask).ellipse((tx - tr, ty - tr, tx + tr, ty + tr), fill=255)
    tail_grad = apply_radial_gradient(
        tail_mask,
        hex_rgba('#FFFCE0'),
        hex_rgba('#FFC93C'),
        (tx, ty + tr * 0.15),
        tr * 1.05,
    )
    img.alpha_composite(tail_grad)
    d = ImageDraw.Draw(img)
    # 尾巴暖金纹理环
    d.arc((tx - tr * 0.72, ty - tr * 0.2, tx + tr * 0.72, ty + tr * 0.55), start=15, end=165,
          fill=hex_rgba('#E5A82B', 140), width=int(round(1.2 * S)))
    d.ellipse((tx - tr, ty - tr, tx + tr, ty + tr), outline=GOLD_DEEP, width=int(round(1.8 * S)))
    # 外层极细可可边让轮廓和团子统一
    d.ellipse((tx - tr - 0.5 * S, ty - tr - 0.5 * S, tx + tr + 0.5 * S, ty + tr + 0.5 * S),
              outline=LINE, width=int(round(1.1 * S)))

    # 3) 小触角
    for side in (-1, 1):
        ax0, ay0 = cx + side * r * 0.22, cy - r * 0.72
        ax1, ay1 = cx + side * r * 0.42, cy - r * 1.02
        d.line([(ax0, ay0), (ax1, ay1)], fill=LINE, width=int(round(1.5 * S)))
        d.ellipse((ax1 - 2.0 * S, ay1 - 2.0 * S, ax1 + 2.0 * S, ay1 + 2.0 * S),
                  fill=GOLD, outline=LINE, width=int(round(1.1 * S)))

    # 4) 圆滚滚薰衣草紫小脑袋
    hx, hy, hr = cx, cy - r * 0.34, r * 0.52
    head_mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(head_mask).ellipse((hx - hr, hy - hr, hx + hr, hy + hr), fill=255)
    head_grad = apply_radial_gradient(
        head_mask,
        hex_rgba('#8D7BB8'),
        hex_rgba('#5E4E82'),
        (hx - hr * 0.25, hy - hr * 0.3),
        hr * 1.25,
    )
    img.alpha_composite(head_grad)
    d = ImageDraw.Draw(img)
    d.ellipse((hx - hr, hy - hr, hx + hr, hy + hr), outline=LINE, width=lw)

    # 5) 软萌大眼 + 腮红 + 微笑小嘴
    for side in (-1, 1):
        ex, ey = hx + side * r * 0.20, hy - r * 0.04
        er = r * 0.13
        d.ellipse((ex - er, ey - er, ex + er, ey + er), fill=WHITE)
        d.ellipse((ex - er * 0.42, ey - er * 0.48, ex + er * 0.18, ey + er * 0.12), fill=(255, 255, 255, 255))
        # 粉嫩小腮红
        bx, by = hx + side * r * 0.32, hy + r * 0.14
        d.ellipse((bx - 2.6 * S, by - 1.6 * S, bx + 2.6 * S, by + 1.6 * S), fill=(255, 179, 193, 185))
    # 小微笑
    d.arc((hx - 2.4 * S, hy + 0.5 * S, hx + 2.4 * S, hy + 4.2 * S), start=15, end=165,
          fill=PAPER, width=int(round(1.2 * S)))

    return finalize_sprite(img, cx, cy)


# ==============================================================================
# 2. 10 章池塘手账角标贴纸（10 个，带模切奶油白边）
# ==============================================================================

def make_sticker_beach():
    """Ch.1 新手浅滩：蜜桃贝壳手账贴纸"""
    img, d, cx, cy = new_canvas(34, 34)
    lw = int(round(1.6 * S))
    # 扇形贝壳
    pts = [(cx, cy + 7 * S)]
    for i in range(41):
        a = math.pi + 0.28 + (i / 40.0) * (math.pi - 0.56)
        rr = (12.0 + 1.1 * math.sin(i * math.pi / 4.0)) * S
        pts.append((cx + math.cos(a) * rr, cy + 5 * S + math.sin(a) * rr))
    pts.append((cx, cy + 7 * S))
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).polygon(pts, fill=255)
    body = apply_linear_gradient(mask, hex_rgba('#FFE6D6'), hex_rgba('#FFB8A6'), cy - 8 * S, cy + 8 * S)
    img.alpha_composite(body)
    d = ImageDraw.Draw(img)
    for dx in (-6.5, -2.5, 2.5, 6.5):
        d.line([(cx, cy + 6.5 * S), (cx + dx * S, cy - 4.5 * S)], fill=hex_rgba('#D88474', 180), width=int(round(1.1 * S)))
    d.line(pts, fill=LINE, width=lw, joint='curve')
    # 小珍珠点缀
    d.ellipse((cx - 2.3 * S, cy + 4.0 * S, cx + 2.3 * S, cy + 8.6 * S), fill=PAPER, outline=LINE, width=int(round(1.1 * S)))
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_creek():
    """Ch.2 流水小湾：粉彩彩虹 + 奶油云贴纸"""
    img, d, cx, cy = new_canvas(36, 32)
    cols = [hex_rgba('#FF8FA3'), hex_rgba('#FFD873'), hex_rgba('#8FD8C8')]
    for k, col in enumerate(cols):
        rr = (12.5 - k * 3.1) * S
        d.arc((cx - rr, cy + 3 * S - rr, cx + rr, cy + 3 * S + rr), start=180, end=360,
              fill=col, width=int(round(3.1 * S)))
    # 外圈可可描边
    ro = 13.8 * S
    d.arc((cx - ro, cy + 3 * S - ro, cx + ro, cy + 3 * S + ro), start=180, end=360,
          fill=LINE, width=int(round(1.3 * S)))
    # 左右两朵奶油小云
    for sx in (-9.5, 9.5):
        for ox, oy, cr in ((-2.5, 0.8, 3.4), (0, -0.8, 4.0), (2.6, 0.8, 3.2)):
            x, y = cx + (sx + ox) * S, cy + (3.2 + oy) * S
            d.ellipse((x - cr * S, y - cr * S, x + cr * S, y + cr * S), fill=PAPER, outline=LINE, width=int(round(1.2 * S)))
        for ox, oy, cr in ((-2.5, 0.8, 2.7), (0, -0.8, 3.3), (2.6, 0.8, 2.5)):
            x, y = cx + (sx + ox) * S, cy + (3.2 + oy) * S
            d.ellipse((x - cr * S, y - cr * S, x + cr * S, y + cr * S), fill=PAPER)
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_lotus():
    """Ch.3 荷叶莲池：粉嫩睡莲花苞 + 小荷叶贴纸"""
    img, d, cx, cy = new_canvas(36, 34)
    lw = int(round(1.5 * S))
    # 底层小圆荷叶
    d.pieslice((cx - 11.5 * S, cy - 4 * S, cx + 11.5 * S, cy + 11 * S), start=25, end=340,
               fill=hex_rgba('#A9DCA8'), outline=LINE, width=lw)
    # 三片粉嫩花瓣
    for ang, dx, col in ((-28, -4.5, '#FFB3C1'), (28, 4.5, '#FFB3C1'), (0, 0, '#FF8FA3')):
        pet = Image.new('RGBA', img.size, (0, 0, 0, 0))
        pd = ImageDraw.Draw(pet)
        px, py = cx + dx * S, cy - 2.2 * S
        pd.ellipse((px - 4.2 * S, py - 7.5 * S, px + 4.2 * S, py + 5.5 * S), fill=hex_rgba(col), outline=LINE, width=lw)
        pd.ellipse((px - 2.0 * S, py - 5.2 * S, px + 1.2 * S, py - 1.2 * S), fill=(255, 240, 244, 175))
        img.alpha_composite(pet.rotate(ang, resample=Image.BICUBIC, center=(cx, cy + 2 * S)))
    d = ImageDraw.Draw(img)
    d.ellipse((cx - 2.5 * S, cy - 0.5 * S, cx + 2.5 * S, cy + 4.5 * S), fill=GOLD, outline=LINE, width=int(round(1.1 * S)))
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_ice():
    """Ch.4 冰糖湖：冰糖水晶雪花贴纸"""
    img, d, cx, cy = new_canvas(34, 34)
    r = 11.5 * S
    # 淡冰蓝六角糖晶底
    pts = [(cx + math.cos(i * math.pi / 3 - math.pi / 6) * (r * 0.72),
            cy + math.sin(i * math.pi / 3 - math.pi / 6) * (r * 0.72)) for i in range(6)]
    d.polygon(pts, fill=hex_rgba('#D8F2FD'), outline=LINE, width=int(round(1.3 * S)))
    # 雪花六枝
    for i in range(6):
        a = i * math.pi / 3
        x1, y1 = cx + math.cos(a) * r, cy + math.sin(a) * r
        d.line([(cx, cy), (x1, y1)], fill=hex_rgba('#7CC4E8'), width=int(round(2.4 * S)))
        d.line([(cx, cy), (x1, y1)], fill=WHITE, width=int(round(1.0 * S)))
        # 小枝杈
        mx, my = cx + math.cos(a) * (r * 0.62), cy + math.sin(a) * (r * 0.62)
        for da in (-0.55, 0.55):
            bx, by = mx + math.cos(a + da) * (3.6 * S), my + math.sin(a + da) * (3.6 * S)
            d.line([(mx, my), (bx, by)], fill=hex_rgba('#7CC4E8'), width=int(round(1.5 * S)))
    d.ellipse((cx - 3.6 * S, cy - 3.6 * S, cx + 3.6 * S, cy + 3.6 * S),
              fill=WHITE, outline=LINE, width=int(round(1.4 * S)))
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_vortex():
    """Ch.5 甜心漩涡：草莓奶油波板糖贴纸"""
    img, d, cx, cy = new_canvas(34, 36)
    lw = int(round(1.6 * S))
    # 糖棍
    d.line([(cx, cy + 4 * S), (cx, cy + 12.5 * S)], fill=PAPER, width=int(round(3.4 * S)))
    d.line([(cx, cy + 4 * S), (cx, cy + 12.5 * S)], fill=LINE, width=int(round(1.4 * S)))
    # 圆糖盘
    cy0 = cy - 2.0 * S
    r = 9.8 * S
    d.ellipse((cx - r, cy0 - r, cx + r, cy0 + r), fill=hex_rgba('#FFF2F5'), outline=LINE, width=lw)
    # 草莓旋涡纹
    pts = []
    for i in range(90):
        t = i / 89.0
        a = t * 3.1 * math.pi
        rr = t * (r * 0.78)
        pts.append((cx + math.cos(a) * rr, cy0 + math.sin(a) * rr))
    d.line(pts, fill=CORAL, width=int(round(2.4 * S)), joint='curve')
    d.ellipse((cx - r, cy0 - r, cx + r, cy0 + r), outline=LINE, width=lw)
    # 糖面高光
    d.ellipse((cx - r * 0.55, cy0 - r * 0.62, cx - r * 0.12, cy0 - r * 0.22), fill=(255, 255, 255, 195))
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_night():
    """Ch.6 萤火夜潭：暖金月牙 + 小萤火星光贴纸"""
    img, d, cx, cy = new_canvas(36, 36)
    lw = int(round(1.5 * S))
    # 用蒙版相减绘制饱满弯月牙
    r_out = 10.5 * S
    m_moon = Image.new('L', img.size, 0)
    md = ImageDraw.Draw(m_moon)
    md.ellipse((cx - 2 * S - r_out, cy - r_out, cx - 2 * S + r_out, cy + r_out), fill=255)
    md.ellipse((cx + 3.8 * S - r_out * 0.85, cy - 2.8 * S - r_out * 0.85,
                cx + 3.8 * S + r_out * 0.85, cy - 2.8 * S + r_out * 0.85), fill=0)

    moon_grad = apply_linear_gradient(m_moon, hex_rgba('#FFF7BD'), hex_rgba('#FFD45E'), cy - r_out, cy + r_out)
    # 给月牙描可可外边
    dil = m_moon.filter(ImageFilter.MaxFilter(max(3, int(round(1.6 * S)) * 2 + 1)))
    outline_layer = Image.new('RGBA', img.size, LINE)
    outline_layer.putalpha(dil)
    img.alpha_composite(outline_layer)
    img.alpha_composite(moon_grad)

    # 右上角发光小萤火光点 + 四角星
    d = ImageDraw.Draw(img)
    fx, fy = cx + 6.5 * S, cy - 5.0 * S
    d.ellipse((fx - 5.2 * S, fy - 5.2 * S, fx + 5.2 * S, fy + 5.2 * S), fill=(255, 244, 168, 130))
    draw_rounded_star(d, fx, fy, 4.4 * S, 1.6 * S, fill=hex_rgba('#FFF7BD'), outline=LINE, lw=1.1 * S, n=4)
    # 底部小萤火点
    d.ellipse((cx + 5.0 * S, cy + 4.0 * S, cx + 8.6 * S, cy + 7.6 * S), fill=GOLD, outline=LINE, width=int(round(1.0 * S)))
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_pier():
    """Ch.7 双子码头：珊瑚甜心小锚贴纸"""
    img, d, cx, cy = new_canvas(34, 34)
    # 顶环
    d.ellipse((cx - 3.6 * S, cy - 11.2 * S, cx + 3.6 * S, cy - 4.0 * S),
              fill=GOLD, outline=LINE, width=int(round(1.6 * S)))
    d.ellipse((cx - 1.5 * S, cy - 9.1 * S, cx + 1.5 * S, cy - 6.1 * S), fill=PAPER)
    # 中杆与横杠（先可可外边再珊瑚内芯）
    for col, w in ((LINE, 4.8), (CORAL, 2.4)):
        d.line([(cx, cy - 4.2 * S), (cx, cy + 9.2 * S)], fill=col, width=int(round(w * S)))
        d.line([(cx - 6.2 * S, cy - 1.2 * S), (cx + 6.2 * S, cy - 1.2 * S)], fill=col, width=int(round(w * S)))
        d.arc((cx - 9.2 * S, cy - 3.5 * S, cx + 9.2 * S, cy + 9.5 * S), start=12, end=168,
              fill=col, width=int(round(w * S)))
    # 左右小爱心箭头尖
    for side in (-1, 1):
        ax, ay = cx + side * 8.6 * S, cy + 2.6 * S
        d.ellipse((ax - 2.4 * S, ay - 2.4 * S, ax + 2.4 * S, ay + 2.4 * S),
                  fill=GOLD, outline=LINE, width=int(round(1.2 * S)))
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_tide():
    """Ch.8 潮汐游园：海风芦苇 + 珍珠水泡贴纸"""
    img, d, cx, cy = new_canvas(34, 34)
    lw = int(round(1.5 * S))
    # 两株柔和弯芦苇
    for dx, h_top, col in ((-5.0, -7.5, '#76C9B8'), (1.5, -9.5, '#9FD6CC')):
        d.line([(cx + dx * S, cy + 10.5 * S), (cx + (dx + 1.2) * S, cy + h_top * S)],
               fill=LINE, width=int(round(2.0 * S)))
        d.ellipse((cx + (dx - 1.4) * S, cy + (h_top - 3.2) * S, cx + (dx + 3.8) * S, cy + (h_top + 4.8) * S),
                  fill=hex_rgba(col), outline=LINE, width=lw)
    # 右下两颗晶莹珍珠泡
    for bx, by, br in ((7.2, 3.0, 4.4), (3.5, 8.2, 2.8)):
        d.ellipse((cx + (bx - br) * S, cy + (by - br) * S, cx + (bx + br) * S, cy + (by + br) * S),
                  fill=hex_rgba('#DFF8F4'), outline=LINE, width=int(round(1.3 * S)))
        d.ellipse((cx + (bx - br * 0.45) * S, cy + (by - br * 0.5) * S,
                   cx + (bx - br * 0.05) * S, cy + (by - br * 0.1) * S), fill=WHITE)
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_star():
    """Ch.9 星河秘境：梦幻星河双星贴纸"""
    img, d, cx, cy = new_canvas(36, 36)
    # 大四角星（薰衣草+蜂蜜金）
    draw_rounded_star(d, cx - 1.5 * S, cy, 11.2 * S, 4.2 * S, fill=GOLD, outline=LINE, lw=1.6 * S, n=4)
    draw_rounded_star(d, cx - 1.5 * S, cy, 6.2 * S, 2.4 * S, fill=hex_rgba('#FFF6C8'), n=4)
    # 右上小薰衣草星
    draw_rounded_star(d, cx + 7.5 * S, cy - 6.8 * S, 4.5 * S, 1.8 * S, fill=LAVENDER, outline=LINE, lw=1.2 * S, n=4)
    # 左下小星屑
    d.ellipse((cx - 10.5 * S, cy + 5.5 * S, cx - 6.8 * S, cy + 9.2 * S),
              fill=BLUSH, outline=LINE, width=int(round(1.0 * S)))
    return finalize_sprite(add_sticker_backing(img), cx, cy)


def make_sticker_carnival():
    """Ch.10 团子嘉年华：庆典三角彩旗贴纸"""
    img, d, cx, cy = new_canvas(36, 32)
    lw = int(round(1.4 * S))
    # 绳弧
    d.arc((cx - 13 * S, cy - 12 * S, cx + 13 * S, cy + 4 * S), start=18, end=162, fill=LINE, width=int(round(1.8 * S)))
    flags = [(-7.5, -4.5, CORAL), (0.0, -3.2, GOLD), (7.5, -4.5, MINT_SPARK)]
    for fx, fy, col in flags:
        pts = [
            (cx + (fx - 4.0) * S, cy + fy * S),
            (cx + (fx + 4.0) * S, cy + fy * S),
            (cx + fx * S, cy + (fy + 9.8) * S),
        ]
        d.polygon(pts, fill=col)
        d.line(pts + [pts[0]], fill=LINE, width=lw, joint='curve')
    # 顶部小彩星
    draw_rounded_star(d, cx, cy - 8.5 * S, 3.8 * S, 1.5 * S, fill=BERRY, outline=LINE, lw=1.0 * S, n=4)
    return finalize_sprite(add_sticker_backing(img), cx, cy)


# ==============================================================================
# Meta 文件与 Manifest 同步
# ==============================================================================

def make_pond_tint(water_hex, water_a, depth_hex, depth_a, sheen_hex):
    """生成 12x96 垂直渐变池水叠色精灵（预合成水面微光 + 水体基色 + 池底深水渐变，合批零额外 Draw Call）"""
    w, h = 12, 96
    wr, wg, wb, _ = hex_rgba(water_hex)
    dr, dg, db, _ = hex_rgba(depth_hex)
    sr, sg, sb, _ = hex_rgba(sheen_hex)
    arr = np.zeros((h, w, 4), dtype=np.uint8)

    def over(br, bg, bb, ba, fr, fg, fb, fa):
        oa = fa + ba * (1.0 - fa)
        if oa <= 1e-6:
            return 0.0, 0.0, 0.0, 0.0
        return (
            (fr * fa + br * ba * (1.0 - fa)) / oa,
            (fg * fa + bg * ba * (1.0 - fa)) / oa,
            (fb * fa + bb * ba * (1.0 - fa)) / oa,
            oa,
        )

    for y in range(h):
        t = y / (h - 1.0)
        r, g, b, a = wr, wg, wb, water_a
        if t > 0.28:
            dk = ((t - 0.28) / 0.72) ** 1.35 * depth_a
            r, g, b, a = over(r, g, b, a, dr, dg, db, dk)
        if t < 0.14:
            sk = (1.0 - t / 0.14) ** 1.6 * 0.18
            r, g, b, a = over(r, g, b, a, sr, sg, sb, sk)
        arr[y, :, 0] = int(round(max(0, min(255, r))))
        arr[y, :, 1] = int(round(max(0, min(255, g))))
        arr[y, :, 2] = int(round(max(0, min(255, b))))
        arr[y, :, 3] = int(round(max(0, min(255, a * 255))))
    return Image.fromarray(arr, 'RGBA'), w / 2.0, h / 2.0


def build_meta(rel_file, w, h, display_name):
    """生成与 Cocos Creator 3.8.8 clock.png.meta 完全一致的 .png.meta"""
    u = str(uuid.uuid5(uuid.NAMESPACE_URL, f'tuanzi-zhuazhuale/{rel_file}'))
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


def main():
    specs = [
        # 新元素精绘贴图
        ('items/lotus-leaf', 'atlas/items/lotus-leaf.png', 34, make_lotus_leaf),
        ('items/gift-box', 'atlas/items/gift-box.png', 20, make_gift_box),
        ('items/twin-bow', 'atlas/items/twin-bow.png', 20, make_twin_bow),
        ('items/morph-star', 'atlas/items/morph-star.png', 10,
         lambda: make_star_badge(hex_rgba('#E1D4FC'), hex_rgba('#BFA8EC'), 7.8, 4.6)),
        ('items/morph-star-warn', 'atlas/items/morph-star-warn.png', 10,
         lambda: make_star_badge(hex_rgba('#FFF2A6'), hex_rgba('#F7C844'), 7.8, 4.6)),
        ('items/order-star', 'atlas/items/order-star.png', 8,
         lambda: make_star_badge(hex_rgba('#B5EBE0'), hex_rgba('#7CCBB9'), 6.4, 3.8)),
        ('items/hook-card', 'atlas/items/hook-card.png', 20, make_hook_card),
        ('items/firefly', 'atlas/items/firefly.png', 20, make_firefly),
        # 10 章池塘角标手账贴纸
        ('pond/sticker-beach', 'atlas/pond/sticker-beach.png', 16, make_sticker_beach),
        ('pond/sticker-creek', 'atlas/pond/sticker-creek.png', 16, make_sticker_creek),
        ('pond/sticker-lotus', 'atlas/pond/sticker-lotus.png', 16, make_sticker_lotus),
        ('pond/sticker-ice', 'atlas/pond/sticker-ice.png', 16, make_sticker_ice),
        ('pond/sticker-vortex', 'atlas/pond/sticker-vortex.png', 16, make_sticker_vortex),
        ('pond/sticker-night', 'atlas/pond/sticker-night.png', 16, make_sticker_night),
        ('pond/sticker-pier', 'atlas/pond/sticker-pier.png', 16, make_sticker_pier),
        ('pond/sticker-tide', 'atlas/pond/sticker-tide.png', 16, make_sticker_tide),
        ('pond/sticker-star', 'atlas/pond/sticker-star.png', 16, make_sticker_star),
        ('pond/sticker-carnival', 'atlas/pond/sticker-carnival.png', 16, make_sticker_carnival),
        # Ch.2~Ch.10 池塘水体渐变叠色精灵（12x96 极小纹理自动打入动态图集，Ch.1 复用原生 pond/frame 零额外开销）
        ('pond/tint-creek', 'atlas/pond/tint-creek.png', 16,
         lambda: make_pond_tint('#BCEFF0', 0.26, '#5CBAC4', 0.24, '#F4FFFD')),
        ('pond/tint-lotus', 'atlas/pond/tint-lotus.png', 16,
         lambda: make_pond_tint('#B2E8B6', 0.38, '#55A86A', 0.28, '#ECFBEC')),
        ('pond/tint-ice', 'atlas/pond/tint-ice.png', 16,
         lambda: make_pond_tint('#C2E4FF', 0.44, '#72B4E4', 0.30, '#F5FBFF')),
        ('pond/tint-vortex', 'atlas/pond/tint-vortex.png', 16,
         lambda: make_pond_tint('#FFCADF', 0.62, '#F09BB7', 0.28, '#FFF5F8')),
        ('pond/tint-night', 'atlas/pond/tint-night.png', 16,
         lambda: make_pond_tint('#484384', 0.46, '#262154', 0.40, '#C8C2F4')),
        ('pond/tint-pier', 'atlas/pond/tint-pier.png', 16,
         lambda: make_pond_tint('#FFDAB5', 0.60, '#DE9D7E', 0.26, '#FFF8EF')),
        ('pond/tint-tide', 'atlas/pond/tint-tide.png', 16,
         lambda: make_pond_tint('#AEEBE3', 0.30, '#52ACA6', 0.28, '#EEFCF9')),
        ('pond/tint-star', 'atlas/pond/tint-star.png', 16,
         lambda: make_pond_tint('#5E51A4', 0.46, '#34296E', 0.38, '#E0D6FF')),
        ('pond/tint-carnival', 'atlas/pond/tint-carnival.png', 16,
         lambda: make_pond_tint('#FFE4A0', 0.58, '#E6A86E', 0.24, '#FFFBF0')),
    ]

    with open(MANIFEST_PATH, 'r', encoding='utf-8') as f:
        manifest = json.load(f)

    for key, rel_file, ref_r, fn in specs:
        img, cx, cy = fn()
        out_path = os.path.join(ART_DIR, rel_file)
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        img.save(out_path, 'PNG', optimize=True)

        w, h = img.size
        display_name = os.path.splitext(os.path.basename(rel_file))[0]
        meta = build_meta(rel_file, w, h, display_name)
        with open(out_path + '.meta', 'w', encoding='utf-8') as mf:
            json.dump(meta, mf, ensure_ascii=False, indent=2)
            mf.write('\n')

        manifest['sprites'][key] = {
            'file': rel_file,
            'w': w,
            'h': h,
            'anchorX': round(cx / w, 4),
            'anchorY': round(1.0 - cy / h, 4),
            'left': round(-cx / SCALE, 3),
            'top': round(-cy / SCALE, 3),
            'refR': ref_r,
        }
        print(f'  {key:24s} -> {rel_file:34s} {w:3d}x{h:3d}  anchor=({cx/w:.3f}, {1-cy/h:.3f})')

    manifest['count'] = len(manifest['sprites'])
    with open(MANIFEST_PATH, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(f'Done! Total sprites in manifest: {manifest["count"]}')


if __name__ == '__main__':
    main()
