"""Generate compact paper surfaces for mockup group 18."""
import json
from importlib import import_module
from math import cos, sin, tau
from random import Random

ui = import_module('gen-ui-shells')


def coastline(b, cx, cy, rx, ry, night=False):
    """Stack the foam, sand, and grass below the interactive layer."""
    foam, sand, clay, grass, rim = (
        ('#C2E5F6', '#F8C69D', '#A97586', '#B3A1DC', '#E8D9FF') if night else
        ('#F7FFF4', '#FFE3A8', '#D79A6A', '#BBDFA2', '#E0F2B5'))
    b.ellipse(cx, cy+14, rx+6, ry+4, '#5E91AE' if night else '#70BDBF')
    b.ellipse(cx, cy+10, rx+6, ry+4, foam)
    b.ellipse(cx, cy+10, rx, ry, clay, '#99654F')
    b.ellipse(cx, cy+7, rx, ry, sand, '#E5B17F')
    for i in range(22):
        a = (i+.5)*tau/44
        b.ellipse(cx+(rx-2)*cos(a), cy+4+ry*sin(a), 2, 2.8, '#F4C288')
    b.ellipse(cx, cy, rx-1, ry, rim, '#91AB76')
    b.ellipse(cx, cy+1, rx-5, ry-4, grass)
    rng = Random(38)
    for _ in range(84):
        angle = rng.random()*tau
        radius = rng.random()**.5
        x = cx + radius*(rx-10)*cos(angle)
        y = cy + radius*(ry-9)*sin(angle)
        b.ellipse(x, y, 1.6, 1, rng.choice([rim, '#FFF1BA', '#FFE2DB']))


def tree(b, x, y, color):
    b.ellipse(x+1, y+1, 9, 3, '#92BC89')
    b.rounded(x-2, y-11, 4, 12, 2, '#CB8C63', '#99654F')
    b.ellipse(x, y-13, 9, 10, '#669E79', '#5A8A72')
    b.ellipse(x, y-15, 8, 8, color)
    b.ellipse(x-3, y-19, 2.5, 1.6, '#FFF4CE')


def sea(b, x, y, w, h, night=False):
    b.gradient(x, y, w, h, 14, *(
        ('#504875', '#7C99D7') if night else ('#D6F6ED', '#82D4DB')))
    rng = Random(29)
    for _ in range(70):
        xb = x + rng.uniform(14, w-14)
        yb = y + rng.uniform(9, h-9)
        b.ellipse(xb, yb, rng.uniform(2, 9), .8, '#A9B6E6' if night else '#F0FFFA')


def garden_map(b, x, y, w, h):
    b.panel(x, y, w, h, 18, '#FFFDF7', '#BFE6DF', 4)
    sea(b, x+10, y+11, w-20, h-23)
    cx, cy = x+168, y+121
    coastline(b, cx, cy, 141, 90)
    # The parade follows this same 89 x 57 ellipse in GardenView.
    for rx, ry, color in [(100, 67, '#E2BC81'), (99, 66, '#FFF0C7'),
                           (79, 47, '#D9B47E'), (78, 46, '#BBDFA2')]:
        b.ellipse(cx, cy, rx, ry, color)
    for i in range(55):
        a = tau*i/55
        b.ellipse(cx+89*cos(a), cy+57*sin(a), 4, 3, '#F6DBA3', '#F0CA8B', .6)
    for dx, dy in [(-113, -13), (-104, 3), (-42, 36), (111, -16), (117, 5),
                   (1, -68), (-16, -63), (7, 28), (-11, 0), (104, 33)]:
        tree(b, cx+dx, cy+dy, '#FFD99C' if dx % 3 == 0 else '#A5D889')


def harbor(b, x, y, w, h, night):
    b.panel(x, y, w, h, 22, '#FFFDF7', '#DACCF1' if night else '#BFE6DF', 4)
    sea(b, x+7, y+7, w-14, h-14, night)
    for dx, dy in [(46, 34), (248, 52), (285, 29), (100, 66)]:
        if night:
            ui.sparkle(b, x+dx, y+dy, 5)
        else:
            for offset, r in [(-10, 6), (0, 10), (10, 7)]:
                b.ellipse(x+dx+offset, y+dy-r, r+2, r, '#FFFCED')
    coastline(b, x+163, y+130, 141, 45, night)
    for dx in [55, 69, 258, 273]:
        tree(b, x+dx, y+114+dx % 8, '#FCAFB6' if night else '#A5D889')
    b.rounded(x+18, y+190, w-36, 25, 12, '#514972' if night else '#FFF8E7')


def main():
    def paper(b, x, y, w, h):
        b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6, seam='#E9C9A4')
        b.rounded(x + 6, y + 6, w - 12, h - 12, 19, None, '#FFF9EB')

    ui.save_shell('garden-paper', 339, 468, paper, slice_x=46)

    def residence(b, x, y, w, h):
        paper(b, x, y, w, h)
        b.tape(x + w / 2, y + 1, '#BFE6DF')

    ui.save_shell('garden-residence', 323, 321, residence)

    def stage(b, x, y, w, h):
        b.panel(x, y, w, h, 18, '#FFFDF7', '#BFE6DF', 4)
        b.gradient(x + 15, y + 14, 305, 211, 14, '#FDFAEE', '#EDE1D0')

    ui.save_shell('garden-stage', 335, 248, stage, slice_x=47)
    ui.save_shell('garden-map', 335, 248, garden_map)
    for name in ('harbor', 'night'):
        ui.save_shell('garden-' + name, 325, 226,
                      lambda *args: harbor(*args, night=name == 'night'), compact=True)

    for name, w, h, r, top, bottom in [
        ('locked', 287, 207, 18, '#FAFBF4', '#BEE3D9'),
        ('locked-lavender', 287, 207, 18, '#FCFAF6', '#D5C5EF'),
        ('lawn', 287, 172, 17, '#FCFAEF', '#D7EAD6'),
        ('apartment', 291, 302, 18, '#FCFAF6', '#EDE4F5'),
        *((f'facility-{i}', 305, 43, 12, '#FFFDF7', fill)
          for i, fill in enumerate(('#B9E1D9', '#FAE5B1', '#F7BFCB'))),
        *((f'guide-{i}', 305, 51, 12, '#FFFDF7', fill)
          for i, fill in enumerate(('#C1E6DD', '#FAE8BC', '#F8C9D6', '#E0D3F4'))),
        ('tab', 75, 24, 12, '#FFFDF7', '#F3D9A8'),
        ('tab-active', 75, 24, 12, '#FFFDF7', '#FF7A8A'),
    ]:
        def tint(b, x, y, w, h):
            b.gradient(x, y, w, h, r, top, bottom)
            if name.startswith(('guide', 'facility', 'tab')):
                b.rounded(x, y, w, h, r, None, '#BB997A', .85)
        fitted = name.startswith(('guide', 'facility', 'tab'))
        ui.save_shell('garden-' + name, w, h, tint, slice_x=None if fitted else r + 17, compact=fitted)

    for name, w, h, r, bottom, dep in [
        ('board', 335, 159, 16, '#F3DFC1', 3),
        ('resident', 59, 94, 12, '#FFB3C1', 2),
    ]:
        ui.save_shell('garden-' + name, w, h,
                      lambda b, x, y, w, h: b.panel(x, y, w, h, r, '#FFFDF7', bottom, dep),
                      slice_x=35 if name == 'board' else None)

    for name, w, h, primary in [('play', 299, 38, False), ('unlock', 265, 43, True), ('floor', 265, 43, False)]:
        ui.save_shell('garden-' + name, w, h, lambda b, x, y, w, h: b.button(x, y, w, h, primary))
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
