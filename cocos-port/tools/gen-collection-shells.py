"""Generate text-free surfaces for mockup groups 12–16."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def main():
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
    for kind, w, h in [('codex',0,0), ('shop',339,441), ('shop-offers',339,441), ('album',343,460)]:
        def screen(b,x,y,sw,sh):
            image = ui.read_art('bg/paper').resize(ui.px(sw,sh), ui.R.LANCZOS)
            b.im.alpha_composite(image, ui.px(x,y))
            b.gradient(x+12,y+12,351,641,20,'#FFF7EB','#F9E7CF')
            d = ui.ImageDraw.Draw(b.im)
            for offset in range(-86, 345, 12):
                lo, hi = max(0, -offset), min(86, 345-offset)
                if lo < hi:
                    d.line(ui.px(x+15+offset+lo,y+114-lo,x+15+offset+hi,y+114-hi),'#F8E3DA',2*ui.S)
            b.rounded(x+12,y+12,351,641,20,None,'#E9C9A4')
            b.rounded(x+17,y+17,341,631,16,None,'#FFF9EB')
            if w:
                top = 124 if kind.startswith('shop') else 116
                b.panel(x+(375-w)/2,y+top,w,h,24,'#FFFDF7','#F9E8CE',5,
                        seam='#E9C9A4',shadow_alpha=57)
                b.rounded(x+(375-w)/2+6,y+top+6,w-12,h-12,19,None,'#FFF9EB')
            if kind.startswith('shop'):
                count, stride, height = (5,70,57) if kind=='shop' else (3,117,93)
                fills = ('#BFE6DF','#FFE7A8','#FFB3C1','#CDBCF2')
                for i in range(count):
                    ry = y+145+i*stride
                    b.gradient(x+36,ry,303,height,12,'#FFFDF7',fills[i%4])
                    b.rounded(x+36,ry,303,height,12,None,'#BA997B',.85)
        def bleed(b,x,y,sw,sh):
            edge = ui.px(ui.PAGE_BLEED)[0]
            image = ui.read_art('bg/paper').resize(ui.px(sw,sh), ui.R.LANCZOS)
            for src, dest in [(0, y-ui.PAGE_BLEED), (image.height-edge, y+sh)]:
                strip = image.crop((0, src, image.width, src+edge))
                b.im.paste(strip.transpose(ui.Image.Transpose.FLIP_TOP_BOTTOM), ui.px(x,dest))
        ui.save_page_shell(f'collection-{kind}-board',screen,bleed)
    for name in ('codex','shop','album'):
        entry = ui.sprites.pop('ui/shell-collection-'+name, None)
        if entry:
            path = ui.ART / entry['file']
            path.unlink()
            path.with_suffix('.png.meta').unlink()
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
    for h in (57, 93):
        for i, fill in enumerate(('#BFE6DF', '#FFE7A8', '#FFB3C1', '#CDBCF2')[:4 if h == 57 else 3]):
            def paint_row(b, x, y, w, h):
                b.gradient(x, y, w, h, 12, '#FFFDF7', fill)
                b.rounded(x, y, w, h, 12, None, '#C9A98A')
            ui.save_shell(f'collection-row-{h}-{i}', 303, h, paint_row, slice_x=29)
    for name, w, h, primary in [
        ('shop-ad', 237, 35, False), ('shop-start', 281, 47, True),
        ('sign-claim', 261, 48, True), ('sign-close', 137, 36, False),
        ('album-claim', 181, 37, True), ('album-idle', 181, 37, False),
        ('piggy-open', 261, 46, True), ('piggy-wait', 261, 46, False),
        ('piggy-close', 141, 35, False),
    ]:
        ui.save_shell('collection-' + name, w, h, lambda b, x, y, w, h: b.button(x, y, w, h, primary))
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
