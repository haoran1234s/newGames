"""Generate the text-free UI surfaces for approved mockups 01 and 19."""
from functools import lru_cache
from importlib import import_module
import json
from math import cos, degrees, floor, pi, sin
from pathlib import Path
import random
import sys
from uuid import NAMESPACE_URL, uuid5

from PIL import Image, ImageColor, ImageDraw, ImageFilter, ImageFont

build_meta = import_module('gen-home-pond').build_meta
ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'assets/game-art/art'
S = 3
PAGE_BLEED = 128
PAPER, LINE, CREAM = '#FFFDF7', '#6B4A3A', '#FFF6E9'
CORAL, HONEY = '#FF7A8A', '#F3D9A8'
R = Image.Resampling


def px(*values):
    return tuple(round(v * S) for v in values)


class Surface:
    def __init__(self, w, h):
        self.im = Image.new('RGBA', px(w, h))

    def rounded(self, x, y, w, h, r, fill=None, edge=None, width=1):
        ImageDraw.Draw(self.im).rounded_rectangle(px(x, y, x+w, y+h), round(r*S),
                                                  fill, edge, max(1, round(width*S)))

    def ellipse(self, x, y, rx, ry, fill, edge=None, width=1):
        ImageDraw.Draw(self.im).ellipse(px(x-rx, y-ry, x+rx, y+ry), fill, edge, round(width*S))

    def gradient(self, x, y, w, h, r, top, bottom):
        a, b = ImageColor.getrgb(top), ImageColor.getrgb(bottom)
        width, height = px(w, h)
        pattern = ((.125, .625), (.875, .375)) if r > 0 else ((.5,),)
        stride = len(pattern[0])
        strip = Image.new('RGB', (stride, height))
        strip.putdata([
            tuple(floor(c + (d-c)*i/max(1, height-1) + threshold) for c, d in zip(a, b))
            for i in range(height) for threshold in pattern[i % len(pattern)]
        ])
        face = Image.new('RGB', (width, height))
        for i in range(0, width, stride):
            face.paste(strip, (i, 0))
        mask = Image.new('L', face.size)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, width-1, height-1), round(r*S), 255)
        face.putalpha(mask)
        self.im.alpha_composite(face, px(x, y))

    def panel(self, x, y, w, h, r, top, bottom, depth, edge=LINE, seam='#F3DFC3',
              shadow_alpha=83, base='#C99773', base_edge=None):
        shadow = Image.new('RGBA', self.im.size)
        ImageDraw.Draw(shadow).rounded_rectangle(px(x+1, y+4, x+w-1, y+h+depth+3),
                                                  round(r*S), (80,43,26,shadow_alpha))
        self.im.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(4*S)))
        if depth:
            self.rounded(x, y+depth, w, h, r, base, base_edge or edge, 1.5)
        self.gradient(x, y, w, h, r, top, bottom)
        self.rounded(x, y, w, h, r, None, edge, 1.5)
        self.rounded(x+3, y+3, w-6, h-6, max(r-3, 1), None, seam, .8)

    def button(self, x, y, w, h, primary):
        self.panel(x, y, w, h, h*.4, '#FFB5BE' if primary else '#FFFDF8',
                   CORAL if primary else '#F9E5C6', 5 if primary else 3,
                   seam='#FFD6CE' if primary else '#FFF9EC')
        ImageDraw.Draw(self.im).line(px(x+w*.2, y+6, x+w*.8, y+6),
                                    '#FFE1DA' if primary else '#FFFFFF', round(.9*S))

    def tape(self, x, y, fill='#FFB3C1', w=94, h=20):
        a = Image.new('RGBA', px(w+16, h+16))
        d = ImageDraw.Draw(a)
        d.rounded_rectangle(px(8, 8, w+8, h+8), 4*S, fill, '#B78D6E', S)
        for i in range(-h+5, w, 7):
            xa, xb = max(2, i), min(w-2, i+h-4)
            if xa < xb:
                d.line(px(8+xa, 10+xa-i, 8+xb, 10+xb-i), '#FFF8E9', S)
        a = a.rotate(5, R.BICUBIC, expand=True)
        self.im.alpha_composite(a, (round(x*S-a.width/2), round(y*S-a.height/2)))

    def sprite(self, name, x, y, scale=1, angle=0, alpha=1, size=None):
        m = sprites[name]
        im = read_art(name).resize(px(*(size or (m['w']*scale/3, m['h']*scale/3))), R.LANCZOS)
        if alpha < 1:
            im.putalpha(im.getchannel('A').point(lambda a: int(a*alpha)))
        dx, dy = im.width*m['anchorX'], im.height*(1-m['anchorY'])
        if angle:
            side = round(max(dx, dy, im.width-dx, im.height-dy)*3)+8
            canvas = Image.new('RGBA', (side, side))
            cx = cy = side//2
            canvas.alpha_composite(im, (round(cx-dx), round(cy-dy)))
            im = canvas.rotate(-degrees(angle), R.BICUBIC, center=(cx,cy))
            dx = dy = cx
        self.im.alpha_composite(im, (round(x*S-dx), round(y*S-dy)))


@lru_cache(None)
def read_art(name):
    return Image.open(ART / sprites[name]['file']).convert('RGBA')


def sparkle(b, x, y, r, pink=False):
    b.sprite('fx/sparkle-coral' if pink else 'fx/sparkle-gold', x, y, r/8.66)


def home_base():
    b = Surface(375, 667)
    b.gradient(0, 0, 375, 667, 0, '#FFF9EF', '#F4DFC4')
    paper = read_art('bg/paper').resize(b.im.size, R.LANCZOS)
    paper.putalpha(paper.getchannel('A').point(lambda a: int(a*.56)))
    b.im.alpha_composite(paper)
    layer = Image.new('RGBA', b.im.size)
    d = ImageDraw.Draw(layer)
    d.rectangle(px(0, 0, 375, 125), (255,122,138,23))
    for x in range(-80, 440, 13):
        d.line(px(x, 0, x-64, 125), (255,255,255,51), 6*S)
    b.im.alpha_composite(layer)
    b.rounded(9, 10, 357, 646, 30, None, '#DFC2A4', .9)
    b.rounded(13, 14, 349, 638, 27, None, '#FFF9EE', .8)
    rng = random.Random(19)
    dots = Image.new('RGBA', b.im.size)
    d = ImageDraw.Draw(dots)
    for _ in range(4900):
        d.point((rng.randrange(b.im.width), rng.randrange(b.im.height)), (131,84,48,rng.randrange(6,23)))
    b.im.alpha_composite(dots)
    b.panel(17, 174, 341, 279, 26, '#FFFDF4', '#EEDFBC', 4, edge='#AC8564')
    b.gradient(23, 209, 329, 221, 22, '#FFF9E8', '#DDF1DC')
    for i, (x, y, r) in enumerate([(47,241,8),(319,248,12),(84,266,5),(291,284,7),(45,286,4),(314,319,5)]):
        sparkle(b, x, y, r, i % 4 == 3)
    b.ellipse(187, 415, 164, 17, '#D9BB94')
    b.ellipse(187, 411, 161, 14, '#E7C69D')
    for i, x in enumerate((55, 320)):
        v = [(x+cos(-pi/2+(.1 if i == 0 else -.1)+j*pi/5)*5.5*(1 if j%2 == 0 else .51),
              140+sin(-pi/2+(.1 if i == 0 else -.1)+j*pi/5)*5.5*(1 if j%2 == 0 else .51)) for j in range(10)]
        points = [px(*p) for p in v]
        ImageDraw.Draw(b.im).polygon(points, '#FFE7A8')
        ImageDraw.Draw(b.im).line(points+[points[0]], '#9A6940', round(1.35*S), joint='curve')
        b.ellipse(x-1.045, 138.735, .935, .495, '#FFF6DF')
    b.rounded(65, 124, 245, 32, 16, CREAM, '#DDC1A2')
    return b


def splash(base, font_dir, loading=True, mute_y=38):
    b = Surface(375, 667)
    b.im = base.im.copy()
    b.sprite('ui/home-logo', 182, 72, 1.35)
    b.panel(327, mute_y - 15, 30, 30, 15, PAPER, '#FAE7CC', 2)
    d = ImageDraw.Draw(b.im)
    points = [px(342+dx,mute_y+dy) for dx, dy in [(-7,-3),(-3,-3),(1,-7),(1,7),(-3,3),(-7,3)]]
    d.polygon(points, HONEY)
    d.line(points+[points[0]], LINE, round(1.35*S), joint='curve')
    d.arc(px(340,mute_y-6,351,mute_y+6), -53, 53, LINE, round(1.25*S))
    d.arc(px(341,mute_y-9,356,mute_y+9), -49, 49, LINE, round(1.25*S))
    b.sprite('ui/home-pond', 187.5, 355, 1.24)
    b.sprite('ui/home-rabbit-wade', 98, 349)
    b.sprite('ui/home-bear-wade', 278, 356, 1.10)
    b.sprite('ui/home-cat-lift', 187.5, 307, .78)
    b.sprite('ui/home-pond-front', 187.5, 355, 1.24)
    for i, (x, y, r) in enumerate([(142,334,5),(231,330,6),(127,302,4),(246,304,5),(61,403,4),(315,408,4)]):
        sparkle(b, x, y, r, i % 4 == 3)
    b.rounded(184.5, 193, 6, 25, 2, '#E6DDD0', LINE, 1.6)
    b.sprite('ui/home-rail', 187.5, 193, 1.46)
    b.rounded(182, 207, 11, 6, 2.5, '#E4BE7E', LINE, 1.6)
    b.rounded(177, 176, 21, 38, 5.5, '#F6D79A', LINE, 1.9)
    b.rounded(180, 179, 15, 5, 2.5, '#FFF7E2')
    b.rounded(180, 205, 15, 4, 2.5, '#DFB16D')
    b.ellipse(187.5, 193, 2.6, 2.6, PAPER, LINE, 1.3)
    b.sprite('ui/home-arm-left', 152.5, 257, .86, -.31)
    b.sprite('ui/home-arm-right', 222.5, 257, .86, .31)
    b.ellipse(187.5, 217.5, 5.2, 5.2, '#F6D79A', LINE, 1.7)
    b.ellipse(187.5, 217.5, 2, 2, CREAM, LINE, 1.1)
    b.sprite('ui/home-cloud', 187.5, 245, .86)
    labels = [(187.5,140,'放钩抓团子 · 凑齐三只就消除',13.3)]
    if loading:
        b.panel(45, 477, 285, 41, 18, PAPER, HONEY, 4)
        labels.append((187.5,574,'小提示：凑齐三只就能消除',13))
    for x, y, text, size in labels:
        font = ImageFont.truetype(str(font_dir / 'NotoSansCJK-Bold.ttc'), round(size*S), index=2)
        ImageDraw.Draw(b.im).text(px(x,y), text, '#5A3D31', font=font, anchor='mm')
    return b.im.convert('RGB').resize((750,1334), R.LANCZOS)


def shell_image(w, h, paint):
    margin = 14
    b = Surface(w+2*margin, h+2*margin)
    paint(b, margin, margin, w, h)
    return b.im.resize(((w+2*margin)*2, (h+2*margin)*2), R.LANCZOS)


def shell_group(name):
    if name.startswith(('rank-card-', 'level-intro-card-', 'collection-sign-card-', 'profile-card-')):
        return name
    if name.startswith('play-board-') or name in ('result-fail-rescue', 'result-fail-used', 'result-fail-used-rescue', 'result-win-enter', 'result-win-settled'):
        return name
    for group in ('level-map', 'level-ticket', 'level-intro', 'level-prep', 'level-row',
                  'result-win', 'result-fail', 'result-pause'):
        if name.startswith(group):
            return {'level-ticket': 'level-map'}.get(group, group)
    if name in ('level-continue', 'level-daily'):
        return 'level-map'
    if name.startswith(('profile', 'avatar', 'picker')):
        return 'profile'
    if name.startswith('collection-'):
        part = name.split('-')[1]
        if part in ('row', 'shop'):
            return 'collection-shop'
        if part in ('sign', 'album', 'locked', 'owned', 'codex', 'piggy'):
            return 'collection-' + ('album' if part in ('locked', 'owned') else part)
        return 'collection-common'
    return name.split('-')[0] if '-' in name else 'home'


def shell_path(name):
    return f'shells/{shell_group(name)}/shell-{name}.png'


def shell_atlas(rel, pack=True):
    folder = (ART / rel).parent
    folder.mkdir(parents=True, exist_ok=True)
    for directory in (folder.parent, folder):
        key = directory.relative_to(ART).as_posix()
        directory.with_suffix('.meta').write_text(json.dumps({
            'ver': '1.2.0', 'importer': 'directory', 'imported': True,
            'uuid': str(uuid5(NAMESPACE_URL, f'tuanzi-zhuazhuale/{key}')),
            'files': [], 'subMetas': {}, 'userData': {},
        }, indent=2) + '\n')
    atlas = folder / 'shells.pac'
    if not pack:
        atlas.unlink(missing_ok=True)
        atlas.with_suffix('.pac.meta').unlink(missing_ok=True)
        return
    atlas.write_text((ART / 'atlas/art.pac').read_text())
    meta = json.loads((ART / 'atlas/art.pac.meta').read_text())
    meta['uuid'] = str(uuid5(NAMESPACE_URL, f'tuanzi-zhuazhuale/{rel.rsplit("/", 1)[0]}/shells.pac'))
    atlas.with_suffix('.pac.meta').write_text(json.dumps(meta, indent=2) + '\n')


def migrate_shells():
    for key, entry in sprites.items():
        if not key.startswith('ui/shell-'):
            continue
        rel = shell_path(key.removeprefix('ui/shell-'))
        if rel == entry['file']:
            continue
        shell_atlas(rel)
        source, target = ART / entry['file'], ART / rel
        source.rename(target)
        source.with_suffix('.png.meta').rename(target.with_suffix('.png.meta'))
        entry['file'] = rel
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')


def save_shell(name, w, h, paint, slice_x=None, compact=False):
    im = shell_image(w, h, paint)
    if slice_x:
        border = slice_x * 2
        strip = Image.new('RGBA', (border * 2 + 2, im.height))
        strip.paste(im.crop((0, 0, border + 2, im.height)))
        strip.paste(im.crop((im.width - border, 0, im.width, im.height)), (border + 2, 0))
        im = strip
    if compact:
        im = im.resize((im.width // 2, im.height // 2), R.LANCZOS)
    rel = shell_path(name)
    shell_atlas(rel)
    path = ART / rel
    im.save(path, optimize=True)
    meta = build_meta(rel, *im.size, path.stem)
    if slice_x:
        inset = border // 2 if compact else border
        meta['subMetas']['f9941']['userData'].update(borderLeft=inset, borderRight=inset)
    path.with_suffix('.png.meta').write_text(json.dumps(meta, indent=2)+'\n')
    sprites[f'ui/shell-{name}'] = dict(file=rel, w=im.width, h=im.height,
                                       anchorX=.5, anchorY=.5, left=0, top=0)
    if slice_x:
        sprites[f'ui/shell-{name}']['sliceX'] = inset
    if compact:
        sprites[f'ui/shell-{name}']['rasterScale'] = 1


def save_page_shell(name, paint, bleed):
    def page(b, x, y, w, h):
        top = y + PAGE_BLEED
        paint(b, x, top, w, 667)
        bleed(b, x, top, w, 667)
    save_shell(name, 375, 667 + 2 * PAGE_BLEED, page, compact=True)


def save_shell_icon(name, source, size):
    meta = sprites[source]
    im = read_art(source).resize(tuple(round(meta[k] * size / 3) for k in ('w', 'h')), R.LANCZOS)
    rel = shell_path(name)
    shell_atlas(rel)
    path = ART / rel
    im.save(path, optimize=True)
    path.with_suffix('.png.meta').write_text(json.dumps(build_meta(rel, *im.size, path.stem), indent=2)+'\n')
    sprites[f'ui/shell-{name}'] = dict(file=rel, w=im.width, h=im.height, rasterScale=1,
                                       anchorX=meta['anchorX'], anchorY=meta['anchorY'], left=0, top=0)


def save_startup(name, im):
    rel = f'resources/home-loading/{name}.png'
    path = ROOT / 'assets' / rel
    im.save(path, optimize=True)
    path.with_suffix('.png.meta').write_text(json.dumps(build_meta(rel, *im.size, name), indent=2)+'\n')


def profile_close(b, cx, cy):
    b.gradient(cx-14.5,cy-14.5,29,29,14.5,'#FFFDF7','#F3D9A8')
    b.ellipse(cx,cy,14.5,14.5,None,'#AD805D',1)
    b.ellipse(cx,cy,12.8,12.8,None,'#FFF9EE',.65)
    draw = ImageDraw.Draw(b.im)
    for direction in (-1, 1):
        draw.line(px(cx-5,cy-5*direction,cx+5,cy+5*direction),'#593C2D',round(1.8*S))


def profile_picker(b,x,y,w,h):
    b.panel(x,y,w,h,24,'#FFFDF5','#F9E8CE',6,edge='#805C46',seam='#FFF8E9')
    b.rounded(x+6,y+6,w-12,h-12,19,None,'#FFF9EB')
    b.tape(x+w/2,y+1)
    profile_close(b,x+293.5,y+29.5)


def profile_avatar_tile(shade):
    def paint(b,x,y,w,h):
        b.panel(x,y,w,h,12,PAPER,shade,2,edge='#89664E',seam='#FFF8E7',
                shadow_alpha=30, base='#E8D0B3', base_edge='#BC9D7D')
    return paint


def save_home_shells():
    retry = lambda b,x,y,w,h: b.button(x,y,w,h,True)
    track = lambda b,x,y,w,h: b.panel(x,y,w,h,18,PAPER,'#F7E6C5',4,seam='#FFFCF2',shadow_alpha=65)
    save_startup('shell-retry', shell_image(261, 54, retry))
    save_startup('shell-load', shell_image(285, 41, track))
    bar = Surface(237, 28)
    bar.gradient(0, 0, 237, 28, 14, '#D6F3E8', '#8DCBC0')
    bar.rounded(1, 1, 235, 26, 13, None, '#A9D9CB', .8)
    bar.rounded(2, 2, 233, 24, 12, None, '#E2F5EC', .65)
    save_startup('load-fill', bar.im.resize((474, 56), R.LANCZOS))
    for name, w, h, primary in [('start',285,59,True),('retry',261,54,True),
                                ('profile-action',116,38,False),('profile-wechat',243,33,False),
                                ('picker-back',133,35,False),('profile-entry',73,22,False)]:
        save_shell(name, w, h, lambda b,x,y,w,h: b.button(x,y,w,h,primary))
    for name, color in [('garden','#DFF0DC'),('sign','#FCE0DE'),('rank','#FFEDC9')]:
        save_shell(name, 101, 74, lambda b,x,y,w,h: b.panel(x,y,w,h,15,'#FFFEF8',color,3,seam='#FFFDF4'))
    save_shell('load', 285, 41, track)
    save_shell('profile-avatar', 84, 24, lambda b,x,y,w,h:
               b.panel(x,y,w,h,12,PAPER,'#FFF2DB',0,edge='#B88B69',seam='#FFFDF7'))
    for name, shade in [('active','#BFE6DF'),('locked','#F3EBDC')]:
        save_shell('avatar-'+name, 64, 72, profile_avatar_tile(shade))
    def modal(b,x,y,w,h):
        b.panel(x,y,w,h,24,'#FFFDF5','#F9E8CE',6,seam='#E9C9A4')
        b.rounded(x+6,y+6,w-12,h-12,19,None,'#FFF9EB')
        b.tape(x+w/2,y+1)
    save_shell('profile',323,313,modal)
    save_shell('picker',323,493,profile_picker)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n')


def save_wechat_cover(base, font_dir):
    cover = ROOT / 'build-templates/wechatgame/tuanzi-first-screen.jpg'
    splash(base, font_dir, mute_y=139).save(cover, quality=84, optimize=True)


def main():
    if sys.argv[1:] == ['--shells-only']:
        save_home_shells()
        return
    base = home_base()
    if len(sys.argv) == 3 and sys.argv[1] == '--wechat-cover-only':
        save_wechat_cover(base, Path(sys.argv[2]))
        return
    path = ROOT / 'assets/resources/home-paper.jpg'
    im = base.im.convert('RGB').resize((375,667), R.LANCZOS)
    im.save(path, quality=89, optimize=True, subsampling=0)
    meta = build_meta('resources/home-paper.jpg', *im.size, 'home-paper')
    meta['files'] = ['.json', '.jpg']
    meta['userData']['hasAlpha'] = False
    meta['subMetas']['f9941']['userData']['packable'] = False
    path.with_suffix('.jpg.meta').write_text(json.dumps(meta, indent=2)+'\n')
    native = ROOT / 'build-templates/wechatgame'
    web = ROOT / 'build-templates/web-mobile'
    save_wechat_cover(base, Path(sys.argv[1]))
    splash(base, Path(sys.argv[1])).save(web / 'tuanzi-first-screen.jpg', quality=84, optimize=True)
    splash(base, Path(sys.argv[1]), loading=False).save(web / 'tuanzi-first-error.jpg', quality=84, optimize=True)
    font = ImageFont.truetype(str(Path(sys.argv[1]) / 'NotoSansCJK-Bold.ttc'), 26, index=2)
    glyphs = Image.new('RGBA', (11*26, 32))
    for i, glyph in enumerate('0123456789%'):
        ImageDraw.Draw(glyphs).text((i*26+13, 16), glyph, '#5A3D31', font=font, anchor='mm')
    paw = read_art('ui/home-drop-paw').resize((42,49), R.LANCZOS)
    strip = Image.new('RGBA', (286, 81))
    strip.alpha_composite(glyphs)
    strip.alpha_composite(paw, (0,32))
    strip.save(native / 'tuanzi-first-progress.png', optimize=True)
    paw.save(web / 'tuanzi-first-paw.png', optimize=True)
    save_home_shells()


manifest_path = ART / 'manifest.json'
manifest = json.loads(manifest_path.read_text())
sprites = manifest['sprites']
if __name__ == '__main__':
    if sys.argv[1:] == ['--migrate-shells']:
        migrate_shells()
    else:
        main()
