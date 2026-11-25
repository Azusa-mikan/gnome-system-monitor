# System Monitor

A GNOME Shell extension that monitors CPU, GPU, memory, swap, network usage, and AMD APU package power (PPT) from the top bar.

Based on the `system-monitor` extension from GNOME's official [gnome-shell-extensions](https://gitlab.gnome.org/GNOME/gnome-shell-extensions) repository, modified as an independent fork with an isolated UUID, GSettings schema, and CSS namespace so it can coexist with the upstream extension.

## Requirements

- GNOME Shell 51
- `libgtop` (`GTop` typelib)
- `gnome-extensions` CLI (`gnome-shell`)

## Installation

```bash
make install
```

Then enable the extension (or restart GNOME Shell if needed):

```bash
gnome-extensions enable system-monitor@azusa-mikan.github.com
```

### Build package only

```bash
make pack
```

This creates `system-monitor@azusa-mikan.github.com.shell-extension.zip`.

### Uninstall

```bash
make uninstall
```

## License

- Extension code and schemas: [GPL-2.0-or-later](LICENSE), originally copyrighted by Florian Müllner and modified by Azusa-mikan.
- Icons in `icons/`: `CC0-1.0` (Icon Development Kit and Azusa-mikan); see the accompanying `icons/*.svg.license` files.
