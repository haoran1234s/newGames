"""Generate text-free surfaces for mockup groups 12–16."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def main():
    for name, w, h in [('shop', 339, 441), ('sign', 323, 425), ('album', 343, 460),
                       ('piggy', 323, 386), ('page', 351, 641)]:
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
        ui.save_shell('collection-' + name, w, h, lambda b, x, y, w, h:
                      b.panel(x, y, w, h, r, '#FFFDF7', bottom, 3,
                              edge='#C8394F' if name.endswith('-today') else
                              '#BD916D' if name in ('owned', 'locked') else ui.LINE))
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
