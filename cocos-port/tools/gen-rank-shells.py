"""Generate compact text-free ranking panels."""
import json
from importlib import import_module

ui = import_module('gen-ui-shells')


def main():
    ui.save_shell('rank-paper', 339, 590, lambda b, x, y, w, h:
                  b.panel(x, y, w, h, 24, '#FFFDF5', '#F9E8CE', 6), slice_x=44)
    for suffix, fill in [('tab', '#F3D9A8'), ('tab-active', '#FF7A8A')]:
        ui.save_shell('rank-' + suffix, 75, 29, lambda b, x, y, w, h:
                      b.panel(x, y, w, h, 14, '#FFFDF7', fill, 1), slice_x=31)
    ui.save_shell('rank-status', 307, 247, lambda b, x, y, w, h:
                  b.gradient(x, y, w, h, 16, '#FFF8EA', '#F6E5CC'), slice_x=35)
    ui.save_shell('rank-daily', 311, 102, lambda b, x, y, w, h:
                  b.panel(x, y, w, h, 13, '#FFFDF7', '#BFE6DF', 2), slice_x=35)
    ui.manifest_path.write_text(json.dumps(ui.manifest, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
