"""Generate compact paper surfaces for mockup group 18."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def main():
    def paper(b, x, y, w, h):
        b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6, seam='#E9C9A4')
        b.rounded(x + 6, y + 6, w - 12, h - 12, 19, None, '#FFF9EB')

    ui.save_shell('garden-paper', 339, 468, paper, slice_x=46)

    def residence(b, x, y, w, h):
        paper(b, x, y, w, h)
        b.tape(x + w / 2, y + 1, '#BFE6DF')

    ui.save_shell('garden-residence', 323, 321, residence)

    for name, top, bottom in [('map', '#DDF0E2', '#A4D2C7'), ('stage', '#FDFAE6', '#E6D6C1')]:
        def scene(b, x, y, w, h):
            b.panel(x, y, w, h, 18, '#FFFDF7', '#BFE6DF', 4)
            b.gradient(x + 15, y + 14, 305, 211, 14, top, bottom)
        ui.save_shell('garden-' + name, 335, 248, scene, slice_x=47)

    for name, w, h, r, top, bottom in [
        ('locked', 287, 207, 18, '#FFFDF7', '#BFE6DF'),
        ('locked-lavender', 287, 207, 18, '#FFFDF7', '#CDBCF2'),
        ('lawn', 287, 172, 17, '#FFFDF7', '#C5DDB1'),
        ('apartment', 291, 302, 18, '#FFFDF7', '#E9DEF5'),
        *((f'facility-{i}', 305, 43, 12, '#FFFDF7', fill)
          for i, fill in enumerate(('#BFE6DF', '#FFE7A8', '#FFB3C1'))),
        *((f'guide-{i}', 305, 51, 12, '#FFFDF7', fill)
          for i, fill in enumerate(('#BFE6DF', '#FFE7A8', '#FFB3C1', '#CDBCF2'))),
        ('tab', 75, 24, 12, '#FFFDF7', '#F3D9A8'),
        ('tab-active', 75, 24, 12, '#FFFDF7', '#FF7A8A'),
    ]:
        def tint(b, x, y, w, h):
            b.gradient(x, y, w, h, r, top, bottom)
            if name.startswith(('guide', 'facility', 'tab')):
                b.rounded(x, y, w, h, r, None, '#B88B69')
        fitted = name.startswith(('guide', 'facility', 'tab'))
        ui.save_shell('garden-' + name, w, h, tint, slice_x=None if fitted else r + 17, compact=fitted)

    for name, w, h, r, bottom, dep in [
        ('board', 335, 159, 16, '#F3DFC1', 3),
        ('resident', 59, 94, 12, '#FFB3C1', 2),
    ]:
        ui.save_shell('garden-' + name, w, h,
                      lambda b, x, y, w, h: b.panel(x, y, w, h, r, '#FFFDF7', bottom, dep),
                      slice_x=35 if name == 'board' else None)

    for name, w, h, primary in [('play', 299, 38, False), ('unlock', 265, 43, True), ('floor', 265, 43, False)]:
        ui.save_shell('garden-' + name, w, h, lambda b, x, y, w, h: b.button(x, y, w, h, primary))
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
