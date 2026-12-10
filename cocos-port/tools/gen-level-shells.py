"""Generate text-free atlas surfaces for mockup groups 02, 06, and 07."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def panel(b, x, y, w, h):
    b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6, seam='#E9C9A4')
    b.rounded(x+6, y+6, w-12, h-12, 19, None, '#FFF9EB')


def map_face(b, x, y, w, h, shade):
    b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6, seam='#E9C9A4')
    b.gradient(x+6, y+7, w-12, h-14, 18, '#F8F0DA', shade)
    b.rounded(x+5, y+6, w-10, h-12, 19, None, '#C99D75', 1.2)
    b.rounded(x+8, y+9, w-16, h-18, 16, None, '#FFF9EB', .8)


def row(b, x, y, w, h, shade):
    b.gradient(x, y, w, h, 12, ui.PAPER, shade)
    b.rounded(x, y, w, h, 12, None, '#BA987A', .85)


def button(b, x, y, w, h, primary, depth):
    if depth == 5 or not primary:
        b.button(x, y, w, h, primary)
    else:
        b.panel(x, y, w, h, 16, '#FFB5BE', ui.CORAL, depth, seam='#FFD6CE')


def main():
    save = ui.save_shell
    save('level-intro', 323, 388, panel, slice_x=44)
    save('level-prep', 323, 441, panel, slice_x=44)
    for key, shade in [('beach', '#F6DEAD'), ('creek', '#BFE6DF')]:
        save('level-map-'+key, 343, 402, lambda b,x,y,w,h: map_face(b,x,y,w,h,shade), slice_x=44)
    for key, shade in [('mint','#ACDDD2'), ('butter','#FFE7A8'), ('pink','#FFB3C1'),
                       ('lavender','#CDBCF2'), ('honey','#F7E2B4')]:
        save('level-row-'+key, 281, 48, lambda b,x,y,w,h: row(b,x,y,w,h,shade),
             slice_x=None if key in ('mint', 'honey') else 30, compact=True)
    for key, w, h, shade in [('current',108,32,ui.CORAL), ('passed',71,32,ui.HONEY),
                              ('locked',61,32,'#F1E6D6')]:
        save('level-ticket-'+key, w, h, lambda b,x,y,w,h: b.panel(x,y,w,h,12,ui.PAPER,shade,3))
    for key, w, h, primary, depth in [
        ('continue',212,39,True,4), ('daily',117,39,False,3), ('intro-start',261,49,True,5),
        ('prep-start',273,48,True,5), ('prep-back',137,34,False,3),
    ]:
        save('level-'+key, w, h, lambda b,x,y,w,h: button(b,x,y,w,h,primary,depth))
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2)+'\n')


if __name__ == '__main__':
    main()
