"""Generate text-free gameplay surfaces for mockup groups 03–05 and 08."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def pond(b, x, y, w, h):
    b.panel(x, y, w, h, 22, '#FAE9CB', '#F4DDB7', 4, edge='#9C7558')
    b.gradient(x + 6, y + 23, w - 12, h - 30, 17, '#FFF8E8', '#F2DAB4')


def main():
    ui.save_shell('play-pond', 343, 356, pond, slice_x=45)
    for key, h, r, top, bottom, depth, edge in [
        ('hud', 85, 20, '#FFFDF7', '#FAE9CB', 4, ui.LINE),
        ('tray', 62, 16, '#F7E2BA', '#EDD1A0', 3, '#916449'),
        ('tools', 61, 14, '#FFFDF6', '#FAECD4', 3, '#B48C69'),
    ]:
        ui.save_shell('play-' + key, 343, h,
                      lambda b, x, y, w, h: b.panel(x, y, w, h, r, top, bottom, depth, edge=edge), slice_x=44)
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
