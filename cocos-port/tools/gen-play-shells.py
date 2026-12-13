"""Generate text-free gameplay surfaces for mockup groups 03–05 and 08."""
import json
import random
from importlib import import_module

from PIL import Image, ImageDraw

ui = import_module('gen-ui-shells')

THEMES = ('beach', 'creek', 'lotus', 'ice', 'vortex', 'night', 'pier', 'tide', 'star', 'carnival')
RASTER_SCALE = 2


def pond(b, x, y, w, h):
    b.panel(x, y, w, h, 22, '#FAE9CB', '#F4DDB7', 4, edge='#9C7558')
    b.gradient(x + 6, y + 23, w - 12, h - 30, 17, '#FFF8E8', '#F2DAB4')


def place(b, name, x, y, w, h, opacity=1):
    source = (Image.open(ui.ART / 'screen/pond/frame.png').convert('RGBA')
              if name == 'pond/frame' else ui.read_art(name))
    art = source.resize(ui.px(w, h), ui.R.LANCZOS)
    if opacity < 1:
        art.putalpha(art.getchannel('A').point(lambda a: round(a * opacity)))
    b.im.alpha_composite(art, ui.px(x, y))


def board(theme):
    b = ui.Surface(375, 667)
    b.gradient(0, 0, 375, 667, 0, '#FFF6E9', '#F4E2C8')
    for y in range(7, 667, 13):
        for x in range(7, 375, 13):
            b.ellipse(x, y, .8, .8, '#EAD0AD')
    b.rounded(5, 5, 365, 657, 16, None, '#D9BC94', .8)
    pond(b, 16, 142, 343, 356)
    place(b, 'pond/frame', 23, 195, 329, 294)
    if theme != 'beach':
        place(b, 'pond/tint-' + theme, 32, 204, 311, 272, .72)
    for j, y in enumerate((229, 274, 316, 358, 398, 436)):
        for k in range(4):
            b.sprite('pond/wave', 58 + 80*k + (11 if j % 2 else 0), y, 1.12, alpha=.38)
    rng = random.Random(31)
    for _ in range(24):
        x, y, r = rng.uniform(43, 330), rng.uniform(212, 455), rng.uniform(1, 3.5)
        b.ellipse(x, y, r, r, None, '#D9F5EB', .65)
    for x, y in ((92, 245), (293, 229), (128, 411), (311, 391), (170, 222), (69, 343)):
        b.ellipse(x, y, 13, 3, None, '#D9F5EB', .75)
        b.ellipse(x, y, 8, 1.5, None, '#EEFDF5', .65)
    b.sprite('pond/sticker-' + theme, 34, 197, .88, -.16)
    b.sprite('pond/sticker-' + theme, 336, 472, .9, .19)
    for i in range(3):
        x = 187.5 + (i - 1) * 46
        b.rounded(x-17, 445, 34, 28, 8, '#C3E7DE')
        d = ImageDraw.Draw(b.im)
        for y in (445, 473):
            for k in range(4):
                d.line(ui.px(x-11+k*6, y, x-8+k*6, y), '#81B9AE', ui.S)
        for a in (x-17, x+17):
            for y in (452, 462):
                d.line(ui.px(a, y, a, y+4), '#81B9AE', ui.S)
    place(b, 'claw/rail', 12.333, 140.333, 1051/3, 46/3)
    b.panel(16, 511, 343, 62, 16, '#F7E2BA', '#EDD1A0', 3, edge='#916449')
    b.panel(16, 585, 343, 61, 14, '#FFFDF6', '#FAECD4', 3, edge='#B48C69')
    return b.im.resize((375 * RASTER_SCALE, 667 * RASTER_SCALE), ui.R.LANCZOS)


def main():
    ui.sprites.pop('pond/frame', None)
    for theme in THEMES:
        name = 'play-board-' + theme
        rel = ui.shell_path(name)
        ui.shell_atlas(rel, pack=False)
        path = ui.ART / rel
        im = board(theme)
        im.save(path, optimize=True)
        meta = ui.build_meta(rel, *im.size, path.stem)
        for sub in meta['subMetas'].values():
            if sub['importer'] == 'sprite-frame':
                sub['userData']['packable'] = False
        path.with_suffix('.png.meta').write_text(json.dumps(meta, indent=2)+'\n')
        ui.sprites['ui/shell-' + name] = dict(file=rel, w=im.width, h=im.height, anchorX=0, anchorY=1, left=0, top=0, rasterScale=RASTER_SCALE)
    for key in ('play-pond', 'play-hud', 'play-tray', 'play-tools'):
        entry = ui.sprites.pop('ui/shell-' + key, None)
        if entry:
            src = ui.ART / entry['file']
            src.unlink(missing_ok=True)
            src.with_suffix('.png.meta').unlink(missing_ok=True)
    for old in ('shells/play/shells.pac', 'shells/play/shells.pac.meta', 'shells/play.meta'):
        (ui.ART / old).unlink(missing_ok=True)
    if (ui.ART / 'shells/play').exists():
        (ui.ART / 'shells/play').rmdir()
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
