# System Monitor

A GNOME Shell extension that monitors CPU, GPU, memory, swap, network usage, CPU package temperature, and AMD APU package power (PPT) from the top bar.

Based on the `system-monitor` extension from GNOME's official [gnome-shell-extensions](https://gitlab.gnome.org/GNOME/gnome-shell-extensions) repository, modified as an independent fork with an isolated UUID, GSettings schema, and CSS namespace so it can coexist with the upstream extension.

## Requirements

- GNOME Shell 45–51 (tested on 45.2, 46.0, 47.0, 48.7, 49.0, 50.1, and 51.1)
- `libgtop` (`GTop` typelib)
- `gnome-extensions` CLI (`gnome-shell`)

GPU utilization, CPU package temperature, and AMD APU package power are hardware- and driver-dependent. GPU utilization requires a readable `gpu_busy_percent` sensor in sysfs; power readings require a readable power sensor exposed by the `amdgpu` driver. CPU temperature uses the AMD `k10temp` (`Tctl`, which can include a model-specific offset) or Intel `coretemp` (`Package id N`) sensor in sysfs. If several supported packages report a temperature, the indicator shows the highest reading. If a reading is unavailable, its indicator shows `—`.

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

## Panel settings

Open the extension preferences and go to **Panel** to reorder the top-bar indicators and adjust their spacing. Changes take effect immediately.

- **Indicator order**: Use the up and down buttons to move indicators. **Reset order** restores CPU → GPU → Memory → CPU Temperature → Power → Swap → Upload → Download.
- **Panel spacing**: Adjust left padding, right padding, spacing between indicators, and spacing between each icon and its value independently. **Reset spacing** restores `6 px`, `6 px`, `12 px`, and `5 px`, respectively.

The panel indicator stays available even when no monitoring application is installed. The menu opens GNOME System Monitor when available, or Resources otherwise. If neither application is installed, only the launcher is hidden.

## Development

For testing changes on Wayland without logging out:

- Test JS/schema/CSS changes in a nested GNOME Shell window (requires `mutter-devkit`):

```bash
make dev
# Optional custom window size:
make dev DEVKIT_ARGS="-s 1280x720"
```

- Reload `stylesheet.css`-only changes in the current session:

```bash
make reload-css
```

## License

- Extension code and schemas: [GPL-2.0-or-later](LICENSE), originally copyrighted by Florian Müllner and modified by Azusa-mikan.
- Icons in `icons/`: `CC0-1.0` (Icon Development Kit and Azusa-mikan); see the accompanying `icons/*.svg.license` files.
