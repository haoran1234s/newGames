# -*- coding: utf-8 -*-
"""
团子IP 素材接入脚本：
把 团子IP/ 下的 3x3 表情图切成单个表情，去白底、按圆体半径归一化缩放，
覆盖 assets/resources/art/atlas 下对应 png，并同步更新 manifest.json 的尺寸与锚点。
用法：在 cocos-port 目录执行 python tools/ip-dolls.py [--preview]
"""
import glob, json, sys
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = '../团子IP'
ART = 'assets/resources/art'
SCALE = 3          # 素材导出倍率
WORK = 1536        # 检测用的工作分辨率
EDGE = 1.075       # 圆体外沿半径 / refR（含描边）

# 游戏团子 id → IP 名称
DOLLS = {
    'cat': '小猫', 'rabbit': '小兔', 'bear': '小熊', 'strawberry': '草莓',
    'shiba': '小虎', 'unicorn': '火龙果', 'wild': '棉花糖',
    'puffer': '小魔鬼', 'bubble': '小幽灵',
}
# 按章节登场的新团子：游戏 id → IP 名称（小鸡素材切格效果差，不接入）
NEW_DOLLS = {
    'pig': '小猪', 'sheep': '小羊', 'mouse': '老鼠', 'octopus': '小章鱼', 'blueberry': '蓝莓', 'cheese': '奶酪',
    'potato': '土豆', 'avocado': '牛油果', 'onion': '洋葱', 'octopus2': '小章鱼2', 'eggplant': '茄子', 'corn': '玉米',
    'watermelon': '西瓜',
    'persimmon': '柿子', 'kiwi': '猕猴桃', 'tangyuan': '汤圆', 'chocolate': '巧克力', 'pomegranate': '石榴',
    'donut': '甜甜圈', 'durian': '榴莲',
    'carrot': '胡萝卜', 'cucumber': '黄瓜', 'broccoli': '西蓝花', 'chestnut': '板栗', 'tomato': '西红柿',
    'mushroom': '香菇', 'pineapple': '菠萝',
    'pumpkin': '南瓜', 'lotus': '莲藕', 'cookie': '曲奇', 'coconut': '椰子', 'matcha': '抹茶', 'melon': '哈密瓜',
}
# 新团子贴图的实际导出倍率（manifest 里的 w/h 仍按 SCALE 记，渲染尺寸不变，只是贴图更省）
NEW_SCALE = 2
# 新团子的表情：池塘与托盘共用同一组贴图
NEW_FACES = ('normal', 'blink', 'happy', 'shock', 'worried')
TRAY_FACES = ('normal', 'blink', 'worried', 'worried-blink', 'happy')
# 表情键 → 3x3 格序号（0 开心 1 眯眼笑 2 惊讶 3 哭 4 委屈 5 难过 6 无语 7 害羞 8 爱心眼）
FACE = {'normal': 0, 'blink': 1, 'shock': 2, 'worried': 5, 'worried-blink': 6, 'happy': 8}

_cache = {}

def load_cells(name):
    """读取一款 IP 图，返回按阅读顺序排列的表情格列表（RGBA 数组，已去白底）"""
    if name in _cache:
        return _cache[name]
    path = glob.glob(f'{ROOT}/*/{name}.png')[0]
    im = Image.open(path).convert('RGBA').resize((WORK, WORK), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    rgb, alpha = a[..., :3], a[..., 3]
    # 近白或透明像素，且与图片边缘连通 → 背景
    light = (rgb.min(axis=2) > 232) | (alpha < 10)
    lab, _ = ndimage.label(light)
    border = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    bg = np.isin(lab, border[border > 0])
    fg = ~bg
    # 背景边缘的抗锯齿像素：按亮度渐隐，去掉白边
    ring = ndimage.binary_dilation(bg, iterations=2) & fg
    soft = np.clip((255 - rgb.min(axis=2)) / 60, 0, 1)
    out = a.copy()
    out[..., 3] = np.where(bg, 0, np.where(ring, alpha * soft, alpha))
    # 膨胀后分组，取面积最大的 9 块作为表情格
    glab, n = ndimage.label(ndimage.binary_dilation(fg, iterations=12))
    sizes = ndimage.sum(np.ones_like(glab), glab, range(1, n + 1))
    keep = [i + 1 for i in np.argsort(sizes)[::-1][:9] if sizes[i] > (WORK / 12) ** 2]
    boxes = ndimage.find_objects(glab)
    cells = []
    for k in keep:
        sl = boxes[k - 1]
        m = (glab[sl] == k) & fg[sl]
        cy, cx = (sl[0].start + sl[0].stop) / 2, (sl[1].start + sl[1].stop) / 2
        cells.append((cy, cx, sl, m))
    rowh = WORK / 3
    cells.sort(key=lambda c: (int(c[0] // rowh), c[1]))
    res = []
    for _, _, sl, m in cells:
        px = out[sl].copy()
        px[..., 3] *= m
        res.append(px)
    _cache[name] = res
    return res

def make_sprite(px, ref_r):
    """按圆体内切圆归一化：返回 (PIL 图, 圆心 x, 圆心 y)，坐标为导出像素"""
    mask = ndimage.binary_fill_holes(px[..., 3] > 128)
    dist = ndimage.distance_transform_edt(mask)
    cy, cx = np.unravel_index(np.argmax(dist), dist.shape)
    s = ref_r * SCALE * EDGE / dist[cy, cx]
    ys, xs = np.nonzero(px[..., 3] > 8)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    img = Image.fromarray(px[y0:y1, x0:x1].clip(0, 255).astype(np.uint8))
    w, h = max(1, round((x1 - x0) * s)), max(1, round((y1 - y0) * s))
    img = img.resize((w, h), Image.LANCZOS)
    return img, (cx - x0) * s, (cy - y0) * s

def face_cell(name, key):
    cells = load_cells(name)
    idx = FACE[key]
    if idx >= len(cells):      # 小魔鬼缺爱心眼，退回开心
        idx = 0
    return cells[idx]

def entry(file, img, cx, cy, ref_r, old):
    """生成 manifest 条目；anchorY 以底边为 0"""
    w, h = img.size
    e = dict(old or {})
    e.update(file=file, w=w, h=h, anchorX=round(cx / w, 4), anchorY=round(1 - cy / h, 4),
             left=round(-cx / SCALE, 3), top=round(-cy / SCALE, 3), refR=ref_r)
    return e

def main():
    preview = '--preview' in sys.argv
    mpath = f'{ART}/manifest.json'
    raw = open(mpath, 'rb').read()
    enc = 'utf-8'
    try:
        raw.decode('utf-8')
    except UnicodeDecodeError:
        enc = 'gbk'
    man = json.loads(raw.decode(enc))
    sp = man['sprites']
    jobs = []   # (manifest 名, IP 名, 表情, refR)
    for gid, ip in DOLLS.items():
        for key in ('normal', 'blink', 'happy', 'shock'):
            jobs.append((f'dolls/{gid}-{key}', ip, key, 20))
        if gid not in ('puffer', 'bubble'):
            for key in ('normal', 'blink', 'worried', 'worried-blink', 'happy'):
                jobs.append((f'dolls-tray/{gid}-{key}', ip, key, 20))
    ui = {
        'ui/menu-cat-happy': ('小猫', 'happy'), 'ui/menu-rabbit-normal': ('小兔', 'normal'),
        'ui/menu-rabbit-blink': ('小兔', 'blink'), 'ui/menu-bear-normal': ('小熊', 'normal'),
        'ui/menu-bear-blink': ('小熊', 'blink'), 'ui/levels-bear-normal': ('小熊', 'normal'),
        'ui/levels-bear-blink': ('小熊', 'blink'), 'ui/levels-cat-happy': ('小猫', 'happy'),
        'ui/fail-rabbit-worried': ('小兔', 'worried'), 'ui/fail-rabbit-shock': ('小兔', 'shock'),
    }
    for nm, (ip, key) in ui.items():
        jobs.append((nm, ip, key, sp[nm].get('refR', 20)))
    shots = []
    for nm, ip, key, ref_r in jobs:
        img, cx, cy = make_sprite(face_cell(ip, key), ref_r)
        file = f'atlas/{nm}.png'
        sp[nm] = entry(file, img, cx, cy, ref_r, sp.get(nm))
        if preview:
            shots.append(img)
        else:
            img.save(f'{ART}/{file}')
        print(nm, img.size, sp[nm]['anchorX'], sp[nm]['anchorY'])
    # 新团子：按 SCALE 计算尺寸与锚点，贴图缩到 NEW_SCALE 保存；托盘条目指向同一张图
    colors = {}
    for gid, ip in NEW_DOLLS.items():
        for key in NEW_FACES:
            nm = f'dolls/{gid}-{key}'
            img, cx, cy = make_sprite(face_cell(ip, key), 20)
            file = f'atlas/{nm}.png'
            sp[nm] = entry(file, img, cx, cy, 20, sp.get(nm))
            small = img.resize((max(1, round(img.size[0] * NEW_SCALE / SCALE)),
                                max(1, round(img.size[1] * NEW_SCALE / SCALE))), Image.LANCZOS)
            if preview:
                shots.append(small)
            else:
                small.save(f'{ART}/{file}')
            if key == 'normal':
                a = np.asarray(img).astype(np.float32)
                m = a[..., 3] > 200
                r, g, b = (a[..., :3][m].mean(axis=0)).astype(int)
                colors[gid] = f'#{r:02X}{g:02X}{b:02X}'
        # 托盘「委屈眨眼」直接复用「委屈」，省一张图
        for key in TRAY_FACES:
            src = 'worried' if key == 'worried-blink' else key
            sp[f'dolls-tray/{gid}-{key}'] = dict(sp[f'dolls/{gid}-{src}'])
    open('tools/.colors.json', 'w', encoding='utf-8').write(json.dumps(colors, ensure_ascii=False))
    if preview:
        W = 1600
        sheet = Image.new('RGBA', (W, 1400), (120, 170, 200, 255))
        x = y = rh = 0
        for im in shots:
            if x + im.size[0] > W:
                x, y, rh = 0, y + rh + 4, 0
            sheet.alpha_composite(im, (x, y))
            x += im.size[0] + 4; rh = max(rh, im.size[1])
        sheet.save('tools/.tz-sheet.png')
        return
    man['count'] = len(sp)
    open(mpath, 'wb').write(json.dumps(man, ensure_ascii=False, indent=2).encode(enc))

if __name__ == "__main__":
    main()
