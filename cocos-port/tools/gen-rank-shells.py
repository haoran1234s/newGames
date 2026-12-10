"""Generate compact text-free ranking panels."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def main():
    def backdrop(b, x, y, w, h):
        b.rounded(x, y, w, h, 0, '#AE9C90')
        d = ui.ImageDraw.Draw(b.im)
        slope = 1.9
        for i in range(-int(h/slope), w, 14):
            a, z = max(0, i), min(w, i+h/slope)
            d.line(ui.px(x+a, y+h-(a-i)*slope, x+z, y+h-(z-i)*slope), '#A7968B', 6*ui.S)
        b.rounded(x+10,y+10,w-20,h-20,23,None,'#9D8573')
    ui.save_shell('rank-backdrop', 375, 667, backdrop, compact=True)
    for index, tab in enumerate(('friends', 'global', 'daily', 'weekly')):
        def panel(b, x, y, w, h):
            b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6)
            b.tape(x+w/2, y+2, '#FFB3C1', 120, 18)
            b.ellipse(x+308.5, y+29.5, 13.5, 13.5, '#C99773')
            b.ellipse(x+308.5, y+27.5, 13.5, 13.5, '#F3D9A8', ui.LINE)
            for i in range(4):
                b.panel(x+10+i*80, y+59, 75, 29, 14, '#FFFDF7', '#FF7A8A' if i == index else '#F3D9A8', 1)
            if tab == 'daily':
                b.panel(x+14, y+102, 311, 102, 13, '#FFFDF7', '#BFE6DF', 2)
            if tab == 'friends':
                b.panel(x+16, y+104, 187, 24, 12, '#FFFDF7', '#BFE6DF', 1)
        ui.save_shell('rank-card-'+tab, 339, 590, panel, compact=True)
    for h in (34, 44):
        for key, fill in [('plain', '#F5EADB'), ('self', '#BFE5DE')]:
            def row(b,x,y,w,h):
                b.gradient(x,y-1,w,h+2,11,'#FFFDF7',fill)
                b.rounded(x,y-1,w,h+2,11,None,'#BD9B7D',.9)
            ui.save_shell(f'rank-row-{h}-{key}', 309, h, row, slice_x=26, compact=True)
    for suffix, color in [('gold','#FFC963'), ('silver','#E4E8EE'), ('bronze','#F3D9A8'), ('promo','#BFE6DF')]:
        ui.save_shell('rank-medal-'+suffix, 22, 22, lambda b,x,y,w,h:
                      b.ellipse(x+11,y+11,10 if suffix=='promo' else 11,10 if suffix=='promo' else 11,color,ui.LINE,1.4),
                      compact=True)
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
    for suffix in ('paper', 'daily'):
        entry = ui.sprites.pop('ui/shell-rank-'+suffix, None)
        if entry:
            path = ui.ART / entry['file']
            path.unlink()
            path.with_suffix('.png.meta').unlink()
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
