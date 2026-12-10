"""Generate text-free surfaces for mockup groups 09–11 and 21."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def surface(kind, w, h, radius, depth, top, bottom, seam):
    ui.save_shell(kind, w, h, lambda b, x, y, w, h:
                  b.panel(x, y, w, h, radius, top, bottom, depth, seam=seam))


def result_panel(kind, w, h, radius, depth, art_top, art_height, top, bottom, divider):
    def paint(b, x, y, w, h):
        b.panel(x, y, w, h, radius, '#FFFDF5', '#F9E8CE', depth, seam='#E9C9A4')
        b.rounded(x + 6, y + 6, w - 12, h - 12, radius - 5, None, '#FFF9EB')
        inset = 34 if kind == 'win' else 54 if kind == 'pause' else 55
        b.gradient(x + inset, y + art_top, w - inset * 2, art_height, 18, top, bottom)
        if kind == 'win':
            for rx, ry, color in [(47, 42, '#FAE4AE'), (39, 35, '#F6DE9F')]:
                b.ellipse(x + w / 2, y + 128, rx, ry, None, color)
        if divider:
            b.rounded(x + 28, y + divider, w - 56, 1, 0, '#E6C9A8')
    ui.save_shell('result-' + kind, w, h, paint)


def main():
    result_panel('pause', 321, 355, 26, 7, 87, 81, '#FFF4D4', '#F4E5C9', 307)
    result_panel('win', 321, 411, 26, 7, 84, 101, '#FFF4D4', '#FEF7E9', 194)
    result_panel('fail', 323, 487, 24, 6, 109, 97, '#FFFAE9', '#F5E4CC', None)
    for kind, w, h, primary in [
        ('pause-main', 253, 48, True), ('pause-side', 122, 37, False),
        ('win-main', 259, 47, True), ('win-side', 125, 35, False),
        ('fail-revive', 269, 44, True), ('fail-retry', 251, 40, False),
        ('fail-retry-main', 251, 40, True), ('fail-rescue', 249, 37, False),
        ('fail-menu', 95, 34, False), ('fail-share', 142, 34, False),
    ]:
        ui.save_shell('result-' + kind, w, h, lambda b, x, y, w, h: b.button(x, y, w, h, primary))
    surface('result-toast', 305, 38, 15, 3, '#FFF3D8', '#F2D7AF', '#F3DFC3')
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
