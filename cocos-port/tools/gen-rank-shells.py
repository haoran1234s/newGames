"""Generate compact text-free ranking panels."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def main():
    def stripes(w, h, offset, height):
        im = ui.Image.new('RGBA', ui.px(w,height), '#AE9C90')
        d = ui.ImageDraw.Draw(im)
        slope = 1.9
        for i in range(-int(h/slope)-140, w+140, 14):
            d.line(ui.px(0,h-offset+i*slope,w,h-offset+(i-w)*slope), '#A7968B', 6*ui.S)
        return im

    def backdrop(b, x, y, w, h):
        b.im.paste(stripes(w,h,0,h),ui.px(x,y))
        b.rounded(x+10,y+10,w-20,h-20,23,None,'#9D8573')

    def bleed(b,x,y,w,h):
        pad = ui.PAGE_BLEED
        for offset in (-pad, h):
            b.im.paste(stripes(w,h,offset,pad), ui.px(x,y+offset))

    ui.save_page_shell('rank-backdrop', backdrop, bleed)
    for index, tab in enumerate(('friends', 'global', 'daily', 'weekly')):
        def panel(b, x, y, w, h):
            b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6)
            b.tape(x+w/2, y+2, '#FFB3C1', 120, 18)
            b.ellipse(x+308.5, y+29.5, 13.5, 13.5, '#C99773')
            b.ellipse(x+308.5, y+27.5, 13.5, 13.5, '#F3D9A8', ui.LINE)
            for i in range(4):
                b.panel(x+10+i*80, y+59, 75, 29, 14, '#FFFDF7', '#FF95A7' if i == index else '#F8E8C6', 1,
                        shadow_alpha=38, edge='#A67957')
            if tab == 'daily':
                b.panel(x+14, y+102, 311, 102, 13, '#F6FBF2', '#B7E1D8', 1, shadow_alpha=40)
            if tab == 'friends':
                b.panel(x+16, y+104, 187, 24, 12, '#FFFDF7', '#BFE6DF', 1)
        ui.save_shell('rank-card-'+tab, 339, 590, panel, compact=True)
    for h in (34, 44):
        for key, fill in [('plain', '#F5EADB'), ('self', '#BFE5DE')]:
            def row(b,x,y,w,h):
                b.gradient(x,y,w,h,12,'#FFFDF7',fill)
                b.rounded(x,y,w,h,12,None,'#C5A182',.85)
            ui.save_shell(f'rank-row-{h}-{key}', 309, h, row, compact=True)
    for suffix, color in [('gold','#FFEDC4'), ('promo','#D3EBE0')]:
        def medal(b,x,y,w,h):
            b.ellipse(x+11,y+11,9,9,color,'#BA8C61',1)
            b.ellipse(x+11,y+11,7.5,7.5,None,'#FFF9EB',.75)
        ui.save_shell('rank-medal-'+suffix, 22, 22, medal, compact=True)
    for name in list(ui.sprites):
        if name.startswith('dolls/') and name.endswith(('-normal', '-happy', '-blink')):
            ui.save_shell_icon('rank-face-'+name.split('/')[1], name, 0.62)
    for suffix, fill in [('tab', '#F3D9A8'), ('tab-active', '#FF7A8A')]:
        ui.save_shell('rank-' + suffix, 75, 29, lambda b, x, y, w, h:
                      b.panel(x, y, w, h, 14, '#FFFDF7', fill, 1), slice_x=31, compact=True)
    ui.save_shell('rank-status', 307, 247, lambda b, x, y, w, h:
                  b.gradient(x, y, w, h, 16, '#FFF8EA', '#F6E5CC'), slice_x=35)
    ui.save_shell('rank-claim', 305, 35, lambda b, x, y, w, h:
                  b.panel(x, y, w, h, 13, '#FFFDF5', '#F6D994', 2), compact=True)
    ui.save_shell('rank-share', 143, 33, lambda b, x, y, w, h:
                  b.panel(x, y, w, h, 13, '#FFFDF8', '#F9E9CD', 2, seam='#FFF9EC', shadow_alpha=52), compact=True)
    for suffix in ('paper', 'daily', 'medal-silver', 'medal-bronze'):
        entry = ui.sprites.pop('ui/shell-rank-'+suffix, None)
        if entry:
            path = ui.ART / entry['file']
            path.unlink()
            path.with_suffix('.png.meta').unlink()
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
