"""Build the text-free home, profile, tutorial and check-in composites."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')
level = import_module('gen-level-shells')


def home(b,x,y,w,h):
    paper = ui.Image.open(ui.ROOT / 'assets/resources/home-paper.jpg').convert('RGBA')
    b.im.alpha_composite(paper.resize(ui.px(w,h), ui.R.LANCZOS), ui.px(x,y))
    b.sprite('ui/home-logo',x+166,y+84,1.12)
    b.sprite('ui/home-pond',x+w/2,y+355,1.24)


def home_bleed(b,x,y,w,h):
    pad = ui.PAGE_BLEED
    top = ui.Image.new('RGBA', ui.px(w,pad), '#FFECE3')
    d = ui.ImageDraw.Draw(top)
    shift = 64 * pad / 125
    for line in range(-80, 440, 13):
        d.line(ui.px(line+shift,0,line,pad), '#FFF8EF', 6*ui.S)
    b.im.paste(top, ui.px(x,y-pad))
    bottom = ui.Image.new('RGBA', ui.px(w,pad), '#FBECD9')
    d = ui.ImageDraw.Draw(bottom)
    for row in range(6, pad, 17):
        for col in range(10 + (row//17 % 2)*8, w, 17):
            d.ellipse(ui.px(col-.65,row-.65,col+.65,row+.65), '#EBD3B9')
    b.im.paste(bottom, ui.px(x,y+h))


def profile(wechat):
    def paint(b,x,y,w,h):
        level.panel(b,x,y,w,h)
        b.tape(x+w/2,y+1)
        ui.profile_close(b,x+293.5,y+29.5)
        b.gradient(x+208,y+106,84,24,12,'#FFFDF7','#F1D6A1')
        b.rounded(x+208,y+108,84,24,12,None,'#AB805F')
        b.rounded(x+208,y+106,84,24,12,None,'#B58865')
        b.rounded(x+210,y+108,80,20,10,None,'#FFF9EE',.75)
        b.button(x+40,y+205,116,38,False)
        b.button(x+167,y+205,116,38,False)
        if wechat:
            b.button(x+40,y+255,243,33,False)
    return paint


def intro(n, stride, height):
    def paint(b,x,y,w,h):
        level.panel(b,x,y,w,h)
        b.tape(x+w/2,y+1,'#BFE6DF')
        b.gradient(x+100,y+88,123,24,12,'#EAF7ED','#BDE3D8')
        b.rounded(x+100,y+88,123,24,12,None,'#BBA082',.8)
        for i in range(n):
            row_y = y+135+i*stride
            row_h = stride-5
            level.row(b,x+21,row_y,281,row_h,('#BFE6DF','#FFE7A8','#FFB3C1','#CDBCF2')[i%4])
            b.rounded(x+30,row_y+row_h/2-11,30,22,11,'#FFF0C5','#C3A383',.8)
        b.button(x+31,y+height-106,261,49,True)
    return paint


def sign(days, can):
    def paint(b,x,y,w,h):
        level.panel(b,x,y,w,h)
        b.tape(x+w/2,y+1,'#FFC6CD')
        for i in range(7):
            color = '#BFE6DF' if i < days else '#FFE7A8' if can and i == days else '#FFF6E9'
            b.panel(x+16+(i%4)*74,y+94+(i//4)*90,139 if i==6 else 65,76,12,'#FFFDF7',color,2,
                    shadow_alpha=37, base='#E5CBAD',
                    edge='#C8394F' if can and i==days else ui.LINE)
        if can:
            b.button(x+31,y+294,261,48,True)
        b.button(x+93,y+362,137,36,False)
    return paint


def main():
    save = ui.save_shell
    cat = ui.read_art('dolls/cat-happy').resize((119, 114), ui.R.LANCZOS)
    path = ui.ART / 'screen/share-cat.png'
    cat.save(path, optimize=True)
    path.with_suffix('.png.meta').write_text(json.dumps(
        ui.build_meta('screen/share-cat.png', *cat.size, path.stem), indent=2) + '\n')
    ui.save_page_shell('home-stage',home,home_bleed)
    for name, color in [('garden','#DFF0DC'),('sign','#FCE0DE'),('rank','#FFEDC9')]:
        def shortcut(b,x,y,w,h):
            b.panel(x,y,w,h,15,'#FFFEF8',color,3,seam='#FFFDF4',shadow_alpha=62 if name == 'garden' else 83)
            b.sprite('ui/home-icon-'+name,x+w/2,y+26,.70)
        save('home-shortcut-'+name,101,74,shortcut,compact=True)
    for show in (False,True):
        save('profile-card-'+('wechat' if show else 'local'),323,313,profile(show),compact=True)
    for n in range(10):
        stride = 44 if n > 5 else 53
        h = 388+max(0,n*stride-147)
        save(f'level-intro-card-{n}',323,h,intro(n,stride,h),compact=True)
    for days in range(8):
        for can in (False,True) if days < 7 else (False,):
            save(f'collection-sign-card-{days}-{int(can)}',323,425,sign(days,can),compact=True)
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2)+'\n')


if __name__ == '__main__':
    main()
