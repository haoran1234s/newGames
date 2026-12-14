"""Draw the four transparent garden costume layers. Run with Python 3 + Pillow."""
import json
import math
import uuid
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFilter

ART = Path(__file__).resolve().parents[1] / 'assets/game-art/art'
FOLDER = ART / 'shells/garden-tiers'
SIZE, SCALE = 192, 4
# The doll's centre is the origin, its reference radius is 52.
INK = '#803c30'
GOLD = ('#fffaad', '#ffe463', '#ffac29', '#e47221')
PEARL = ('#ffffff', '#fff9e2', '#efd4e2')
PURPLE = ('#dcbaff', '#9453d9', '#5833a4')
manifest = json.loads((ART / 'manifest.json').read_text())


def sheet():
    return Image.new('RGBA', (SIZE * SCALE,) * 2)


def coord(x):
    return round((SIZE / 2 + x) * SCALE)


def curve(start, *commands):
    """A pair makes a line. Four coordinates make a quadratic segment."""
    points = [start]
    for cmd in commands:
        if len(cmd) == 2:
            points.append(cmd)
            continue
        x, y = points[-1]
        a, b, c, d = cmd
        for i in range(1, 17):
            t = i / 16
            u = 1 - t
            points.append((x*u*u + 2*a*t*u + c*t*t, y*u*u + 2*b*t*u + d*t*t))
    return points


def shape(points, paint, edge=INK, width=2.5):
    xy = [(coord(x), coord(y)) for x, y in points]
    pen = ImageDraw.Draw(canvas)
    if isinstance(paint, str):
        pen.polygon(xy, fill=paint)
    else:
        mask = Image.new('L', canvas.size)
        ImageDraw.Draw(mask).polygon(xy, fill=255)
        left, top, right, bottom = mask.getbbox()
        strip = Image.new('RGB', (1, len(paint)))
        strip.putdata([ImageColor.getrgb(c) for c in paint])
        canvas.paste(strip.resize((right-left, bottom-top), Image.Resampling.BILINEAR),
                     (left, top), mask.crop((left, top, right, bottom)))
    if edge:
        pen.line(xy + [xy[0]], fill=edge, width=round(width*SCALE), joint='curve')


def bead(x, y, r, paint=GOLD, edge=INK):
    shape([(x + r*math.cos(i*math.pi/20), y + r*math.sin(i*math.pi/20))
           for i in range(40)], paint, edge, min(2, r*.35))
    ImageDraw.Draw(canvas).circle((coord(x-r*.23), coord(y-r*.29)), r*SCALE*.28, 'white')


def star(x, y, r, paint=GOLD, edge=INK, n=5):
    angles = [i*math.pi/n - math.pi/2 for i in range(n*2)]
    shape([(x+math.cos(a)*r*k, y+math.sin(a)*r*k)
           for a, k in zip(angles, [1, .50 if n == 5 else .36]*n)], paint, edge, r*.16)


def mirror(points, *args):
    for sign in (-1, 1):
        shape([(sign*x, y) for x, y in points], *args)


def sailor():
    navy = '#234a77'
    shape(curve((-46, 23), (-45, 53, 0, 62), (45, 53, 46, 23),
                (24, 40, 0, 40), (-24, 40, -46, 23)),
          ('#84fff0', '#30cdd6', '#147db1'), navy, 3)
    mirror(curve((39, 34), (27, 46, 8, 48), (9, 52), (30, 48, 39, 34)),
           '#fffef0', None)
    bead(0, 52, 16, ('#367eb2', '#1a427e'), navy)
    star(0, 52, 15, GOLD, '#99501c')
    star(0, 51, 10, ('#fffcbe', '#ffd13d'), None)
    bead(-2, 48, 2, PEARL, None)


def crown():
    shape(curve((-26, -33), (-31, -62), (-10, -48), (0, -71),
                (10, -48), (31, -62), (26, -33), (0, -26, -26, -33)), GOLD)
    mirror([(-24, -51), (-11, -43), (-21, -39)], '#f79522', None)
    shape(curve((-26, -42), (0, -36, 26, -42), (30, -40, 27, -33),
                (0, -26, -27, -33), (-30, -40, -26, -42)), GOLD)
    for x in (-30, 0, 30):
        bead(x, -61 if x else -70, 5)
    for x in (-19, 19):
        bead(x, -37, 3.3, PEARL, '#d78628')
    shape([(0,-57), (11,-43), (0,-31), (-11,-43)], '#ffef92', '#b4571b', 2)
    shape([(0,-54), (8,-43), (0,-35), (-8,-43)], ('#76ffec', '#00a99b', '#076b81'), '#00757d', 1.3)
    star(-2, -46, 3, 'white', None, 4)
    for side in (-1, 1):
        star(55*side, -34, 7, GOLD, '#bf6926', 4)
        bead(side*46, -43, 2.5)


def wings():
    # Velvet mantle behind the face, gold piping and three layered feathers.
    shape(curve((-40, 12), (-58, 49, -70, 55), (0, 83, 70, 55), (58, 49, 40, 12)),
          PURPLE, '#623778', 3)
    mirror(curve((45, 23), (55, 51, 67, 54), (45, 63), (25, 62), (49, 47, 45, 23)),
           ('#fc96de', '#ad48c8', '#54259e'), '#ffca55', 2.7)
    mirror(curve((34, -9), (62, -11, 88, -47), (95, -5, 66, -2),
                 (84, -10), (85, 19, 57, 15), (74, 12), (65, 39, 38, 25)),
           ('#fffccc', '#ffd758', '#ff9d25'), '#963f4b', 3)
    for x, y, dy in [(68, 17, 20), (78, 0, 11), (84, -35, 0)]:
        mirror(curve((39, dy-4), (x-10, y+11, x, y), (x-2, dy+14, 39, dy+6)),
               ('#fffef9', '#fff9eb', '#d8bdff'), '#cc802a', 1.6)
    for side in (-1, 1):
        star(63*side, -48, 10, GOLD, '#b76534', 4)
        star(76*side, 34, 7, GOLD, '#b76534', 4)
        bead(52*side, -63, 3.5, PEARL, '#d89044')


def regalia():
    # A five-point diadem with a large rose cut stone.
    shape(curve((-28, -34), (-39, -61), (-22, -52), (-21, -72), (0, -56),
                (21, -72), (22, -52), (39, -61), (28, -34), (0, -23, -28, -34)), GOLD)
    shape(curve((-26, -37), (-31, -51), (-17, -45), (-17, -60), (0, -47),
                (17, -60), (17, -45), (31, -51), (26, -37), (0, -29, -26, -37)), PURPLE, '#af542c', 1.5)
    for side in (-1, 1):
        bead(side*38, -60, 5, PEARL)
        bead(side*21, -70, 5)
        for i in range(3):
            bead(side*(15 + 6*i), -34 - 1.5*i, 3.8, PEARL, '#b76838')
    star(0, -63, 26, GOLD)
    star(0, -63, 17, ('#fffecf', '#ffe57f'), '#ffaf30')
    bead(0, -42, 13)
    bead(0, -42, 9.5, ('#ff9fbf', '#ed226c', '#981960'), '#ab1b55')
    mirror(curve((0, 46), (17, 46, 39, 31), (41, 49, 10, 56), (0, 55)), PEARL, '#934964', 2)
    for side in (-1, 1):
        for i in range(4):
            bead(side*(13 + i*7), 50 - 3*i - .6*i*i, 5.2, PEARL, '#cf8994')
    bead(0, 51, 11)
    star(0, 51, 8, '#a5419e', '#ab4d56')


def export(name, draw):
    global canvas
    canvas = sheet()
    draw()
    shadow = sheet()
    shadow.paste('#682849', (0, 0, *canvas.size),
                 canvas.getchannel('A').filter(ImageFilter.GaussianBlur(1.6*SCALE)).point(lambda v: v*.27))
    out = sheet()
    out.alpha_composite(shadow, (0, 2*SCALE))
    out.alpha_composite(canvas)
    path = FOLDER / (name + '.png')
    out.resize((SIZE, SIZE), Image.Resampling.LANCZOS).save(path, optimize=True)
    # Reuse the untrimmed 192px island frame so all layers have the same pivot.
    template = (ART / 'shells/voyage-islands/island-0.png.meta').read_text()
    uid = str(uuid.uuid5(uuid.NAMESPACE_URL, 'newGames/' + path.relative_to(ART).as_posix()))
    meta = template.replace(json.loads(template)['uuid'], uid).replace('island-0', name)
    path.with_suffix('.png.meta').write_text(meta)
    manifest['sprites']['garden-tier/' + name] = dict(file=path.relative_to(ART).as_posix(),
        w=SIZE, h=SIZE, anchorX=.5, anchorY=.5, left=-SIZE/6, top=-SIZE/6)


if __name__ == '__main__':
    FOLDER.mkdir(exist_ok=True)
    folder_meta = json.loads((ART / 'shells/garden.meta').read_text())
    folder_meta['uuid'] = str(uuid.uuid5(uuid.NAMESPACE_URL, 'newGames/garden-tiers'))
    FOLDER.with_suffix('.meta').write_text(json.dumps(folder_meta, indent=2) + '\n')
    for painter in (sailor, crown, wings, regalia):
        export(painter.__name__, painter)
    manifest['count'] = len(manifest['sprites'])
    (ART / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
