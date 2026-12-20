"""Generate text-free surfaces for mockup groups 12–16."""
import argparse
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def shop_awning(b, x, y):
    # Work from the frame's top left; reserve the area from page y=84 for the HUD.
    awning = ui.Image.new('RGBA', ui.px(351, 84-12))
    d = ui.ImageDraw.Draw(awning)
    stripe = 23.4
    radius = stripe / 2
    bottom = 70 - 12
    for i in range(15):
        left, right = i*stripe, (i+1)*stripe
        fill = '#FFC9D1' if i % 2 == 0 else '#FFF9F0'
        d.rectangle(ui.px(left, 0, right, bottom), fill)
        box = ui.px(left, bottom-radius, right, bottom+radius)
        d.pieslice(box, 0, 180, fill)
        d.arc(box, 0, 180, '#E3A2AD', round(1.1*ui.S))

    shadow = ui.Image.new('L', awning.size)
    shadow.paste(awning.getchannel('A'), (0, 3*ui.S))
    shadow = shadow.filter(ui.ImageFilter.GaussianBlur(3*ui.S))
    # Fade the shadow before the subtitle area instead of cutting it off abruptly.
    fade = ui.Image.linear_gradient('L').resize((awning.width, 4*ui.S))
    shadow.paste(0, (0, awning.height-fade.height, awning.width, awning.height), fade)
    layer = ui.Image.new('RGBA', awning.size, (80, 43, 26))
    layer.putalpha(shadow.point(lambda a: round(a*40/255)))
    layer.alpha_composite(awning)
    mask = ui.Image.new('L', layer.size)
    ui.ImageDraw.Draw(mask).rounded_rectangle(ui.px(0, 0, 351, 641), 20*ui.S, 255)
    layer = ui.Image.composite(layer, ui.Image.new('RGBA', layer.size), mask)
    b.im.alpha_composite(layer, ui.px(x+12, y+12))
    b.panel(x+123.5, y+29, 128, 36, 14, '#FFFDF7', '#FFF1DC', 3,
            edge='#B88B69', seam='#FFFFFF', shadow_alpha=45, base='#E2C09B')


def shop_ad(b, x, y, w, h):
    b.panel(x, y, w, h, h*.4, '#F2FFFA', '#A8DDD2', 4,
            edge=ui.LINE, seam='#E3FAF3', base='#76B7AA')
    ui.ImageDraw.Draw(b.im).line(ui.px(x+w*.2, y+6, x+w*.8, y+6), '#FFFFFF', round(.9*ui.S))


def save_panels():
    for name, w, h in [('shop', 339, 441), ('sign', 323, 425), ('album', 343, 460),
                       ('piggy', 323, 386), ('page', 351, 641)]:
        if name == 'page' and 'ui/shell-collection-page' in ui.sprites:
            continue
        if name == 'page':
            def paint(b, x, y, w, h):
                b.gradient(x, y, w, h, 20, '#FFF6E9', '#F9E8CE')
                b.rounded(x, y, w, h, 20, None, '#E9C9A4')
                b.rounded(x + 5, y + 5, w - 10, h - 10, 16, None, '#FFF9EB')
        else:
            def paint(b, x, y, w, h):
                b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6, seam='#E9C9A4')
                b.rounded(x + 6, y + 6, w - 12, h - 12, 19, None, '#FFF9EB')
        ui.save_shell('collection-' + name, w, h, paint, slice_x=46)
    for name, w, h, r, bottom in [
        ('codex', 163, 70, 13, '#FFF6E9'), ('owned', 94, 111, 11, '#BFE6DF'),
        ('locked', 94, 111, 11, '#F1E6D6'),
        *((f'sign-{width}-{state}', width, 76, 12, fill)
          for width in (65, 139)
          for state, fill in [('done', '#BFE6DF'), ('today', '#FFE7A8'), ('future', '#FFF6E9')]),
    ]:
        def cell(b, x, y, w, h):
            b.panel(x, y, w, h, r, '#FFFDF7', bottom, 2,
                    shadow_alpha=37, base='#E7CCAA',
                    edge='#C8394F' if name.endswith('-today') else
                    '#BD916D' if name in ('owned', 'locked') else ui.LINE)
            if name == 'owned':
                b.tape(x+w/2,y+3,'#B4E0D8',34,11)
            elif name == 'locked':
                b.rounded(x+8,y+13,78,55,11,None,'#CBAA8D')
        ui.save_shell('collection-' + name, w, h, cell, compact=True)


def save_boards(shop_only):
    for kind, w, h in [('codex',0,0), ('shop',339,441), ('album',343,460)]:
        if shop_only and kind != 'shop':
            continue
        def screen(b,x,y,sw,sh):
            image = ui.read_art('bg/paper').resize(ui.px(sw,sh), ui.R.LANCZOS)
            b.im.alpha_composite(image, ui.px(x,y))
            b.gradient(x+12,y+12,351,641,20,'#FFF7EB','#F9E7CF')
            if kind == 'shop':
                shop_awning(b,x,y)
            else:
                d = ui.ImageDraw.Draw(b.im)
                for offset in range(-86, 345, 12):
                    lo, hi = max(0, -offset), min(86, 345-offset)
                    if lo < hi:
                        d.line(ui.px(x+15+offset+lo,y+114-lo,x+15+offset+hi,y+114-hi),'#F8E3DA',2*ui.S)
            b.rounded(x+12,y+12,351,641,20,None,'#E9C9A4')
            b.rounded(x+17,y+17,341,631,16,None,'#FFF9EB')
            if w:
                top = 124 if kind == 'shop' else 116
                b.panel(x+(375-w)/2,y+top,w,h,24,'#FFFDF7','#F9E8CE',5,
                        seam='#E9C9A4',shadow_alpha=57)
                b.rounded(x+(375-w)/2+6,y+top+6,w-12,h-12,19,None,'#FFF9EB')
        def bleed(b,x,y,sw,sh):
            edge = ui.px(ui.PAGE_BLEED)[0]
            image = ui.read_art('bg/paper').resize(ui.px(sw,sh), ui.R.LANCZOS)
            for src, dest in [(0, y-ui.PAGE_BLEED), (image.height-edge, y+sh)]:
                strip = image.crop((0, src, image.width, src+edge))
                b.im.paste(strip.transpose(ui.Image.Transpose.FLIP_TOP_BOTTOM), ui.px(x,dest))
        ui.save_page_shell(f'collection-{kind}-board',screen,bleed)


def cleanup(shop_only):
    obsolete = {'ui/shell-collection-shop-offers-board'}
    if not shop_only:
        obsolete.update('ui/shell-collection-'+name for name in ('codex','shop','album'))
    for name in list(ui.sprites):
        if name in obsolete or name.startswith(('ui/shell-collection-row-57-', 'ui/shell-collection-row-93-')):
            path = ui.ART / ui.sprites.pop(name)['file']
            path.unlink(missing_ok=True)
            path.with_suffix('.png.meta').unlink(missing_ok=True)


def save_tiles_and_buttons():
    for i, fill in enumerate(('#BFE6DF','#FFE7A8','#FFB3C1','#CDBCF2','#FFD873','#F1E6D6','#FF7A8A')):
        def codex(b,x,y,w,h):
            b.panel(x,y,w,h,13,'#FFFDF7','#FAF2E5',2,edge='#805D47',
                    shadow_alpha=38, base='#E5C9AD')
            b.gradient(x+9,y+12,45,48,12,'#FFFDF7',fill)
            b.gradient(x+110,y-5,46,20,10,'#FFF9EF',fill)
            b.rounded(x+110,y-5,46,20,10,None,'#C7A081',.75)
        ui.save_shell(f'collection-codex-tile-{i}',163,70,codex,compact=True)
    for name in list(ui.sprites):
        if name.startswith('dolls/') and name.endswith(('-normal','-blink')):
            ui.save_shell_icon('collection-codex-face-'+name.split('/')[1],name,.85)
    for name, w, h, primary in [
        ('shop-start', 281, 47, True),
        ('sign-claim', 261, 48, True), ('sign-close', 137, 36, False),
        ('album-claim', 181, 37, True), ('album-idle', 181, 37, False),
        ('piggy-open', 261, 46, True), ('piggy-wait', 261, 46, False),
        ('piggy-close', 141, 35, False),
    ]:
        ui.save_shell('collection-' + name, w, h, lambda b, x, y, w, h: b.button(x, y, w, h, primary))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--shop-only', action='store_true', help='Only update the shop board, ad and back buttons')
    shop_only = parser.parse_args().shop_only
    if not shop_only:
        save_panels()
    save_boards(shop_only)
    ui.save_shell('collection-shop-ad', 237, 35, shop_ad)
    ui.save_shell('collection-shop-back', 281, 47, lambda b, x, y, w, h: b.button(x, y, w, h, False))
    cleanup(shop_only)
    if not shop_only:
        save_tiles_and_buttons()
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
