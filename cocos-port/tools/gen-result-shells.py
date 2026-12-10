"""Generate text-free surfaces for mockup groups 09–11 and 21."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def surface(kind, w, h, radius, depth, top, bottom, seam):
    ui.save_shell(kind, w, h, lambda b, x, y, w, h:
                  b.panel(x, y, w, h, radius, top, bottom, depth, seam=seam))


def result_panel(name, kind, w, h, radius, depth, art_top, art_height, top, bottom, divider, buttons):
    def paint(b, x, y, w, h):
        b.panel(x, y, w, h, radius, '#FFFDF5', '#F9E8CE', depth, seam='#E9C9A4')
        b.rounded(x + 6, y + 6, w - 12, h - 12, radius - 5, None, '#FFF9EB')
        inset = 34 if kind == 'win' else 54 if kind == 'pause' else 55
        b.gradient(x + inset, y + art_top, w - inset * 2, art_height, 18, top, bottom)
        if kind == 'win':
            for rx, ry, color in [(47, 42, '#FAE4AE'), (39, 35, '#F6DE9F')]:
                b.ellipse(x + w / 2, y + 128, rx, ry, None, color)
            if name == 'win-settled':
                cx, cy = x+w/2, y+59
                points = [ui.px(cx+dx,cy+dy) for dx,dy in [(-118,-16),(118,-16),(108,0),(118,16),(-118,16),(-108,0)]]
                draw = ui.ImageDraw.Draw(b.im)
                draw.polygon(points, '#FF9BA9')
                draw.line(points+[points[0]],ui.LINE,round(1.7*ui.S),joint='curve')
                draw.line(ui.px(cx-99,cy-13,cx+101,cy-13),'#FFD9D8',ui.S)
                for sx,sy,r in [(92,245,3),(280,247,3),(153,224,3),(221,225,2.5),(82,278,2.5),(291,280,2.5)]:
                    ui.sparkle(b,x+sx-27,y+sy-139,r)
        if divider:
            b.rounded(x + 28, y + divider, w - 56, 1, 0, '#E6C9A8')
        tape = {'pause': (2, 98, 22, '#FFE7A8'), 'win': (3, 90, 22, '#F3D9A8'),
                'fail': (1, 94, 20, '#BFE6DF')}[kind]
        ty, tw, th, color = tape
        b.tape(x + w / 2, y + ty, color, tw, th)
        for bx, by, bw, bh, primary in buttons:
            b.button(x + bx, y + by, bw, bh, primary)
    if name == 'win-settled':
        b = ui.Surface(375, 667)
        b.im.paste((56, 35, 31, 125), (0, 0, *b.im.size))
        b.gradient(0, 0, 375, 114, 0, '#9D8574', '#9A8270')
        b.gradient(0, 581, 375, 86, 0, '#907865', '#8D7562')
        for sx, sy, r in [(47,140,4),(322,147,4),(20,236,4),(353,241,4),
                          (17,440,4),(354,449,4),(49,564,3),(330,560,3)]:
            ui.sparkle(b, sx, sy, r)
        card = ui.Surface(w + 28, h + 28)
        paint(card, 14, 14, w, h)
        b.im.alpha_composite(card.im, ui.px(13, 125))
        ui.save_shell('result-win-settled', 375, 667, lambda surface, x, y, w, h:
                      surface.im.alpha_composite(b.im, ui.px(x,y)), compact=True)
    else:
        ui.save_shell('result-' + name, w, h, paint)


def main():
    legacy_rescue = ui.ART / 'shells/result-fail/shell-result-fail-rescue.png'
    for ext in ('.png', '.png.meta'):
        legacy_rescue.with_suffix(ext).unlink(missing_ok=True)
    result_panel('pause', 'pause', 321, 355, 26, 7, 87, 81, '#FFF4D4', '#F4E5C9', 307,
                 [(34,183,253,48,True), (34,250,122,37,False), (165,250,122,37,False)])
    result_panel('win-settled', 'win', 321, 411, 26, 7, 84, 101, '#FFF4D4', '#FEF7E9', 194,
                 [(31,264,259,47,True), (31,327,125,35,False), (165,327,125,35,False)])
    result_panel('win-enter', 'win', 321, 411, 26, 7, 84, 101, '#FFF4D4', '#FEF7E9', 194, [])
    for name, rescue, revive in [('fail', False, True), ('fail-rescue', True, True),
                                 ('fail-used', False, False), ('fail-used-rescue', True, False)]:
        buttons = [(36,332,251,40,not rescue and not revive), (36,394,95,34,False), (145,394,142,34,False)]
        if rescue:
            buttons.append((37,216,249,37,False))
        if revive:
            buttons.append((27,268,269,44,True))
        result_panel(name, 'fail', 323, 487, 24, 6, 109, 97, '#FFFAE9', '#F5E4CC', None, buttons)
    for kind in ('pause-main', 'pause-side', 'win', 'win-main', 'win-side', 'fail-revive',
                 'fail-retry', 'fail-retry-main', 'fail-menu', 'fail-share'):
        entry = ui.sprites.pop('ui/shell-result-' + kind, None)
        if entry:
            path = ui.ART / entry['file']
            path.unlink(missing_ok=True)
            path.with_suffix('.png.meta').unlink(missing_ok=True)
            if kind == 'win' and not any(path.parent.glob('*.png')):
                ui.shell_atlas(entry['file'], pack=False)
                path.parent.rmdir()
                path.parent.with_suffix('.meta').unlink(missing_ok=True)
    surface('result-toast', 305, 38, 15, 3, '#FFF3D8', '#F2D7AF', '#F3DFC3')
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
