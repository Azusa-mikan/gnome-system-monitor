/*
 * SPDX-FileCopyrightText: 2023 Florian Müllner <fmuellner@gnome.org>
 * SPDX-FileCopyrightText: 2026 Azusa-mikan
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GTop from 'gi://GTop';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {getIndicatorOrder, ORDER_KEY} from './indicatorOrder.js';

const THRESHOLD_HIGH = 0.80;
const SYSFS_DECODER = new TextDecoder();
// These SVGs have 3 transparent units on each side of their 16-unit viewBox.
const INSET_ICONS = new Set([
    'upload-symbolic', 'download-symbolic', 'power-symbolic', 'temperature-symbolic',
]);

/**
 * @param {string} path
 * @returns {string | null}
 */
function readSysfsText(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return null;
        return SYSFS_DECODER.decode(bytes).trim();
    } catch {
        return null;
    }
}

function* listSysfsEntries(path) {
    // GLib.Dir.open() is not exposed by the GJS shipped with GNOME 45.
    let entries;
    try {
        entries = Gio.File.new_for_path(path).enumerate_children(
            'standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        let info;
        while ((info = entries.next_file(null)) !== null)
            yield info.get_name();
    } catch {
        // A driver can remove a sysfs directory or device during enumeration.
    } finally {
        entries?.close(null);
    }
}

// adapted from load-graph.cpp in gnome-system-monitor
/**
 * @param {string} str
 * @returns {number}
 */
function strHash(str) {
    let hash = 0xcbf29ce484222325n;

    for (const c of str)
        hash = (hash * 0x00000100000001B3n) ^ BigInt(c.codePointAt(0));
    return hash;
}

class StatSection extends St.BoxLayout {
    static {
        GObject.registerClass(this);
    }

    constructor(iconDir, iconName, accessibleName) {
        super({
            style_class: 'azusa-system-monitor-stat-section',
            accessibleName,
        });

        const file = iconDir.get_child(`${iconName}.svg`);

        this._icon = new St.Icon({
            style_class: 'azusa-system-monitor-stat-section-icon',
            gicon: new Gio.FileIcon({file}),
        });
        if (INSET_ICONS.has(iconName)) {
            // Crop the layout slot without resizing the rendered icon.
            const slot = new Clutter.Actor({
                layout_manager: new Clutter.FixedLayout(),
                y_align: Clutter.ActorAlign.CENTER,
                clip_to_allocation: true,
            });
            slot.add_child(this._icon);
            this._icon.connect_after('style-changed', () => {
                const [, size] = this._icon.get_preferred_width(-1);
                const inset = Math.floor(size * 3 / 16);
                this._icon.set_position(-inset, 0);
                slot.set_size(size - 2 * inset, size);
            });
            this.add_child(slot);
        } else {
            this.add_child(this._icon);
        }

        this.label = new St.Label({
            style_class: 'azusa-system-monitor-stat-section-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.label.clutter_text.set({
            ellipsize: Pango.EllipsizeMode.NONE,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this.label);

        this.connect('destroy', () => this._clearTimeout());
        this.connect('notify::visible', () => this._sync());
        this._sync();
    }

    _ensureTimeout() {
        if (this._updateId)
            return;

        this._updateId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1,
            () => {
                this._update();
                return GLib.SOURCE_CONTINUE;
            });
    }

    _clearTimeout() {
        if (this._updateId)
            GLib.source_remove(this._updateId);
        delete this._updateId;
    }

    _sync() {
        if (this.visible)
            this._ensureTimeout();
        else
            this._clearTimeout();

        if (this.visible)
            this._update();
    }

    _update() {
    }
}

class LoadStatSection extends StatSection {
    static {
        GObject.registerClass(this);
    }

    #formatter = new Intl.NumberFormat(undefined, {
        style: 'percent',
    });

    _getLoadValue() {
    }

    _update() {
        const load = this._getLoadValue();
        if (load === null) {
            this.label.text = '—';
            this.remove_style_class_name('high-usage');
            return;
        }

        this.label.text = this.#formatter.format(load);

        if (load >= THRESHOLD_HIGH)
            this.add_style_class_name('high-usage');
        else
            this.remove_style_class_name('high-usage');
    }
}

class CpuSection extends LoadStatSection {
    static {
        GObject.registerClass(this);
    }

    #prevCpu = new GTop.glibtop_cpu();

    constructor(iconDir) {
        super(iconDir, 'processor-symbolic', _('CPU stats'));
        this.add_style_class_name('azusa-system-monitor-cpu-section');
    }

    _getLoadValue() {
        const cpu = new GTop.glibtop_cpu();
        GTop.glibtop_get_cpu(cpu);

        const total = cpu.total - this.#prevCpu.total;
        const user = cpu.user - this.#prevCpu.user;
        const sys = cpu.sys - this.#prevCpu.sys;
        const nice = cpu.nice - this.#prevCpu.nice;

        this.#prevCpu = cpu;

        return (user + sys + nice) / Math.max(total, 1.0);
    }
}

class GpuSection extends LoadStatSection {
    static {
        GObject.registerClass(this);
    }

    static #drmRoot = '/sys/class/drm';

    constructor(iconDir) {
        super(iconDir, 'gpu-symbolic', _('GPU stats'));
        this.add_style_class_name('azusa-system-monitor-gpu-section');
    }

    _readPercent(path) {
        const text = readSysfsText(path);
        if (text === null)
            return null;

        const value = Number.parseInt(text, 10);
        if (!Number.isFinite(value) || value < 0 || value > 100)
            return null;

        return value / 100;
    }

    _isAmdgpuDriver(deviceDir) {
        try {
            const link = GLib.file_read_link(
                GLib.build_filenamev([deviceDir, 'driver']));
            return GLib.path_get_basename(link) === 'amdgpu';
        } catch {
            return false;
        }
    }

    _findGpuSensor() {
        let bestPath = null;
        let bestScore = -1;

        for (const entry of listSysfsEntries(GpuSection.#drmRoot)) {
            if (!/^card\d+$/.test(entry))
                continue;

            const deviceDir = GLib.build_filenamev([
                GpuSection.#drmRoot,
                entry,
                'device',
            ]);
            const busyPath = GLib.build_filenamev([
                deviceDir,
                'gpu_busy_percent',
            ]);
            if (this._readPercent(busyPath) === null)
                continue;

            const isAmdgpu = this._isAmdgpuDriver(deviceDir);
            const isBootVga = readSysfsText(
                GLib.build_filenamev([deviceDir, 'boot_vga'])) === '1';
            const score = (isAmdgpu ? 2 : 0) + (isBootVga ? 1 : 0);

            if (score > bestScore) {
                bestScore = score;
                bestPath = busyPath;
            }
        }

        return bestPath;
    }

    _sync() {
        if (this.visible && this._sensorPath === null)
            this._sensorPath = undefined;
        super._sync();
    }

    _getLoadValue() {
        if (this._sensorPath === undefined)
            this._sensorPath = this._findGpuSensor();

        let load = this._sensorPath
            ? this._readPercent(this._sensorPath)
            : null;

        if (load === null && this._sensorPath) {
            this._sensorPath = this._findGpuSensor();
            load = this._sensorPath
                ? this._readPercent(this._sensorPath)
                : null;
        }

        return load;
    }
}

class MemSection extends LoadStatSection {
    static {
        GObject.registerClass(this);
    }

    constructor(iconDir) {
        super(iconDir, 'memory-symbolic', _('Memory stats'));
        this.add_style_class_name('azusa-system-monitor-memory-section');
    }

    _getLoadValue() {
        const mem = new GTop.glibtop_mem();
        GTop.glibtop_get_mem(mem);

        const {user, total} = mem;
        return user / Math.max(total, 1.0);
    }
}

class TemperatureSection extends StatSection {
    static {
        GObject.registerClass(this);
    }

    static #hwmonRoot = '/sys/class/hwmon';
    static #formatter = new Intl.NumberFormat(undefined, {maximumFractionDigits: 0});

    constructor(iconDir) {
        super(iconDir, 'temperature-symbolic', _('CPU package temperature'));
        this.add_style_class_name('azusa-system-monitor-temperature-section');
    }

    _findSensors() {
        const paths = [];
        for (const entry of listSysfsEntries(TemperatureSection.#hwmonRoot)) {
            if (!/^hwmon\d+$/.test(entry))
                continue;

            const hwmonDir = GLib.build_filenamev([TemperatureSection.#hwmonRoot, entry]);
            const name = readSysfsText(GLib.build_filenamev([hwmonDir, 'name']));
            if (name !== 'k10temp' && name !== 'coretemp')
                continue;

            for (const filename of listSysfsEntries(hwmonDir)) {
                const match = /^(temp\d+)_label$/.exec(filename);
                if (!match)
                    continue;

                const label = readSysfsText(GLib.build_filenamev([hwmonDir, filename]));
                const isPackage = name === 'k10temp'
                    ? label === 'Tctl'
                    : label !== null && /^Package id \d+$/.test(label);
                if (isPackage)
                    paths.push(GLib.build_filenamev([hwmonDir, `${match[1]}_input`]));
            }
        }

        return paths;
    }

    _sync() {
        if (this.visible)
            this._sensorPaths = this._findSensors();
        super._sync();
    }

    _update() {
        let hottest = null;
        for (const path of this._sensorPaths) {
            const text = readSysfsText(path);
            if (text === null || !/^-?\d+$/.test(text))
                continue;

            const millidegrees = Number(text);
            if (Number.isSafeInteger(millidegrees) && (hottest === null || millidegrees > hottest))
                hottest = millidegrees;
        }

        this.label.text = hottest === null
            ? '—'
            : `${TemperatureSection.#formatter.format(hottest / 1000)}°C`;
    }
}

class SwapSection extends LoadStatSection {
    static {
        GObject.registerClass(this);
    }

    constructor(iconDir) {
        super(iconDir, 'swap-symbolic', _('Swap stats'));
        this.add_style_class_name('azusa-system-monitor-swap-section');
    }

    _getLoadValue() {
        const swap = new GTop.glibtop_swap();
        GTop.glibtop_get_swap(swap);

        const {used, total} = swap;
        return used / Math.max(total, 1.0);
    }
}

class NetStatSection extends StatSection {
    static {
        GObject.registerClass(this);
    }

    #formats = [{
        factor: 1000,
        unitFactor: 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'kilobyte',
            maximumFractionDigits: 1,
            minimumFractionDigits: 1,
        }),
    }, {
        factor: 1000 * 10,
        unitFactor: 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'kilobyte',
            maximumFractionDigits: 0,
        }),
    }, {
        factor: 1000 * 1000,
        unitFactor: 1000 * 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'megabyte',
            maximumFractionDigits: 1,
            minimumFractionDigits: 1,
        }),
    }, {
        factor: 1000 * 1000 * 10,
        unitFactor: 1000 * 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'megabyte',
            maximumFractionDigits: 0,
        }),
    }, {
        factor: 1000 * 1000 * 1000,
        unitFactor: 1000 * 1000 * 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'gigabyte',
            maximumFractionDigits: 1,
            minimumFractionDigits: 1,
        }),
    }, {
        factor: 1000 * 1000 * 1000 * 10,
        unitFactor: 1000 * 1000 * 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'gigabyte',
            maximumFractionDigits: 0,
        }),
    }, {
        factor: 1000 * 1000 * 1000 * 1000,
        unitFactor: 1000 * 1000 * 1000 * 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'terabyte',
            maximumFractionDigits: 1,
            minimumFractionDigits: 1,
        }),
    }, {
        factor: 1000 * 1000 * 1000 * 1000 * 10,
        unitFactor: 1000 * 1000 * 1000 * 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'terabyte',
            maximumFractionDigits: 0,
        }),
    }, {
        factor: 1000 * 1000 * 1000 * 1000 * 1000,
        unitFactor: 1000 * 1000 * 1000 * 1000 * 1000,
        formatter: new Intl.NumberFormat(undefined, {
            style: 'unit',
            unit: 'petabyte',
            maximumFractionDigits: 1,
            minimumFractionDigits: 1,
        }),
    }];

    #lastBytes = 0;
    #lastHash = 0;
    #lastTime = 0;

    _getBytes(_netload) {
    }

    _getFormat(bytes) {
        for (let i = 1; i < this.#formats.length; i++) {
            const previous = this.#formats[i - 1];
            const next = this.#formats[i];
            // Switch units before rounding would display 1,000 of the smaller unit.
            const threshold = next.unitFactor === previous.unitFactor
                ? next.factor
                : next.factor - previous.unitFactor / 2;
            if (bytes < threshold)
                return previous;
        }
        return this.#formats.at(-1);
    }

    _update() {
        const FLAG_LOOPBACK = 1 << 4; // GTop sucks

        const netlist = new GTop.glibtop_netlist();
        const ifnames = GTop.glibtop_get_netlist(netlist);

        let bytes = 0;
        let hash = 1n;

        for (const ifname of ifnames) {
            const netload = new GTop.glibtop_netload();
            GTop.glibtop_get_netload(netload, ifname);

            if (netload.if_flags & FLAG_LOOPBACK)
                continue;

            bytes += this._getBytes(netload);
            hash += strHash(ifname);
        }

        const time = GLib.get_monotonic_time();

        let dbytes = 0;

        // Skip calculation if new data is less than old (interface
        // removed, counters reset, ...) or if it is the first time
        if (bytes >= this.#lastBytes &&
            hash === this.#lastHash &&
            this.#lastTime !== 0) {
            const dtime = (time - this.#lastTime) / GLib.USEC_PER_SEC;
            dbytes = (bytes - this.#lastBytes) / dtime;
        }

        this.#lastBytes = bytes;
        this.#lastTime = time;
        this.#lastHash = hash;

        const {unitFactor, formatter} = this._getFormat(dbytes);
        this.label.text = formatter.format(dbytes / unitFactor);
    }
}

class UploadSection extends NetStatSection {
    static {
        GObject.registerClass(this);
    }

    constructor(iconDir) {
        super(iconDir, 'upload-symbolic', _('Upload stats'));
        this.add_style_class_name('azusa-system-monitor-upload-section');
    }

    _getBytes(netload) {
        return netload.bytes_out;
    }
}

class DownloadSection extends NetStatSection {
    static {
        GObject.registerClass(this);
    }

    constructor(iconDir) {
        super(iconDir, 'download-symbolic', _('Download stats'));
        this.add_style_class_name('azusa-system-monitor-download-section');
    }

    _getBytes(netload) {
        return netload.bytes_in;
    }
}

class PowerSection extends StatSection {
    static {
        GObject.registerClass(this);
    }

    static #hwmonRoot = '/sys/class/hwmon';
    static #decimalFormatter = new Intl.NumberFormat(undefined, {
        maximumFractionDigits: 1,
        minimumFractionDigits: 1,
    });

    static #intFormatter = new Intl.NumberFormat(undefined, {
        maximumFractionDigits: 0,
    });

    constructor(iconDir) {
        super(iconDir, 'power-symbolic', _('Power stats'));
        this.add_style_class_name('azusa-system-monitor-power-section');
    }

    _readMicrowatts(path) {
        const text = readSysfsText(path);
        if (text === null)
            return null;

        const value = Number.parseInt(text, 10);
        if (!Number.isFinite(value) || value < 0)
            return null;

        return value;
    }

    _findPowerSensor() {
        let bestPath = null;
        let bestScore = -1;

        for (const entry of listSysfsEntries(PowerSection.#hwmonRoot)) {
            if (!entry.startsWith('hwmon'))
                continue;

            const hwmonDir = GLib.build_filenamev([PowerSection.#hwmonRoot, entry]);
            if (readSysfsText(GLib.build_filenamev([hwmonDir, 'name'])) !== 'amdgpu')
                continue;

            const isBootVga = readSysfsText(
                GLib.build_filenamev([hwmonDir, 'device', 'boot_vga'])) === '1';

            const channels = new Map();
            for (const filename of listSysfsEntries(hwmonDir)) {
                const match = /^power(\d+)_(average|input)$/.exec(filename);
                if (!match)
                    continue;

                const [, index, kind] = match;
                let channel = channels.get(index);
                if (!channel) {
                    channel = {average: null, input: null};
                    channels.set(index, channel);
                }
                channel[kind] = GLib.build_filenamev([hwmonDir, filename]);
            }

            for (const [index, channel] of channels) {
                const label = readSysfsText(
                    GLib.build_filenamev([hwmonDir, `power${index}_label`]));
                const isPpt = label === 'PPT';

                const candidates = [
                    {path: channel.average, hasAverage: true},
                    {path: channel.input, hasAverage: false},
                ];

                for (const {path, hasAverage} of candidates) {
                    if (!path || this._readMicrowatts(path) === null)
                        continue;

                    const score = (isPpt ? 4 : 0) + (isBootVga ? 2 : 0) + (hasAverage ? 1 : 0);
                    if (score > bestScore) {
                        bestScore = score;
                        bestPath = path;
                    }
                    break;
                }
            }
        }

        return bestPath;
    }

    _sync() {
        if (this.visible && this._sensorPath === null)
            this._sensorPath = undefined;
        super._sync();
    }

    _update() {
        if (this._sensorPath === undefined)
            this._sensorPath = this._findPowerSensor();

        let microwatts = this._sensorPath
            ? this._readMicrowatts(this._sensorPath)
            : null;

        if (microwatts === null && this._sensorPath) {
            this._sensorPath = this._findPowerSensor();
            microwatts = this._sensorPath
                ? this._readMicrowatts(this._sensorPath)
                : null;
        }

        if (microwatts === null) {
            this.label.text = '—';
            return;
        }

        const watts = microwatts / 1_000_000;
        const formatter = watts >= 99.95
            ? PowerSection.#intFormatter
            : PowerSection.#decimalFormatter;
        this.label.text = `${formatter.format(watts)}W`;
    }
}

class Indicator extends PanelMenu.Button {
    static {
        GObject.registerClass(this);
    }

    constructor(extension) {
        // GTop initializes on the first read; older typelibs misbind glibtop_init().
        super(0.5, _('System stats'));

        this._settings = extension.getSettings();
        this.connect('destroy',
            () => (this._settings = null));

        const box = new St.BoxLayout({
            styleClass: 'azusa-system-monitor-stat-sections',
        });

        this.add_child(box);

        this._placeholder = new St.Icon({
            styleClass: 'system-status-icon azusa-system-monitor-placeholder',
        });
        box.add_child(this._placeholder);

        const iconDir = extension.dir.resolve_relative_path('icons');

        this._cpuSection = new CpuSection(iconDir);
        this._settings.bind('show-cpu',
            this._cpuSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._cpuSection);

        this._gpuSection = new GpuSection(iconDir);
        this._settings.bind('show-gpu',
            this._gpuSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._gpuSection);

        this._memSection = new MemSection(iconDir);
        this._settings.bind('show-memory',
            this._memSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._memSection);

        this._temperatureSection = new TemperatureSection(iconDir);
        this._settings.bind('show-temperature',
            this._temperatureSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._temperatureSection);

        this._swapSection = new SwapSection(iconDir);
        this._settings.bind('show-swap',
            this._swapSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._swapSection);

        this._ulSection = new UploadSection(iconDir);
        this._settings.bind('show-upload',
            this._ulSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._ulSection);

        this._dlSection = new DownloadSection(iconDir);
        this._settings.bind('show-download',
            this._dlSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._dlSection);

        this._powerSection = new PowerSection(iconDir);
        this._settings.bind('show-power',
            this._powerSection, 'visible',
            Gio.SettingsBindFlags.GET);
        box.add_child(this._powerSection);

        const sections = new Map([
            ['cpu', this._cpuSection],
            ['gpu', this._gpuSection],
            ['memory', this._memSection],
            ['temperature', this._temperatureSection],
            ['swap', this._swapSection],
            ['upload', this._ulSection],
            ['download', this._dlSection],
            ['power', this._powerSection],
        ]);
        const syncOrder = () => {
            let index = 1; // Leave the placeholder at index 0.
            for (const id of getIndicatorOrder(this._settings)) {
                const section = sections.get(id);
                if (section)
                    box.set_child_at_index(section, index++);
            }
        };
        this._settings.connectObject(`changed::${ORDER_KEY}`, syncOrder, this);
        syncOrder();

        const syncBoxSpacing = () => {
            const left = this._settings.get_int('left-padding');
            const right = this._settings.get_int('right-padding');
            const spacing = this._settings.get_int('indicator-spacing');
            box.set_style(`padding: 0 ${right}px 0 ${left}px; spacing: ${spacing}px;`);
        };
        const syncIconSpacing = () => {
            const spacing = this._settings.get_int('icon-label-spacing');
            for (const section of sections.values())
                section.set_style(`spacing: ${spacing}px;`);
        };
        this._settings.connectObject(
            'changed::left-padding', syncBoxSpacing,
            'changed::right-padding', syncBoxSpacing,
            'changed::indicator-spacing', syncBoxSpacing,
            'changed::icon-label-spacing', syncIconSpacing,
            this);
        syncBoxSpacing();
        syncIconSpacing();

        this.menu.addMenuItem(
            new PopupMenu.PopupSeparatorMenuItem(_('Show')));

        this._cpuItem = this.menu.addAction(_('CPU'),
            () => this._toggleSettings('show-cpu'));
        this._gpuItem = this.menu.addAction(_('GPU'),
            () => this._toggleSettings('show-gpu'));
        this._memItem = this.menu.addAction(_('Memory'),
            () => this._toggleSettings('show-memory'));
        this._temperatureItem = this.menu.addAction(_('CPU Temperature'),
            () => this._toggleSettings('show-temperature'));
        this._swapItem = this.menu.addAction(_('Swap'),
            () => this._toggleSettings('show-swap'));
        this._ulItem = this.menu.addAction(_('Upload'),
            () => this._toggleSettings('show-upload'));
        this._dlItem = this.menu.addAction(_('Download'),
            () => this._toggleSettings('show-download'));
        this._powerItem = this.menu.addAction(_('Power'),
            () => this._toggleSettings('show-power'));

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._appMenuItem = this.menu.addAction(_('Open System Monitor'),
            () => this._openSystemMonitor());

        const appSystem = Shell.AppSystem.get_default();
        appSystem.connectObject('installed-changed',
            () => this._updateSystemMonitorApp(), this);
        this._updateSystemMonitorApp();

        this._settings.connectObject('changed', (_settings, key) => {
            if (key.startsWith('show-'))
                this._sync();
        }, this);
        this._sync();
    }

    _updateSystemMonitorApp() {
        const appSystem = Shell.AppSystem.get_default();
        this._systemMonitorApp =
            appSystem.lookup_app('org.gnome.SystemMonitor.desktop') ??
            appSystem.lookup_app('gnome-system-monitor.desktop') ??
            appSystem.lookup_app('net.nokyan.Resources.desktop');
        this._placeholder.gicon = this._systemMonitorApp?.icon ??
            new Gio.ThemedIcon({name: 'utilities-system-monitor-symbolic'});
        this._appMenuItem.visible = this._systemMonitorApp != null;
        if (this._systemMonitorApp)
            this._appMenuItem.label.text = _('Open %s').format(this._systemMonitorApp.get_name());
    }

    _openSystemMonitor() {
        this._systemMonitorApp.activate();
        Main.overview.hide();
    }

    _toggleSettings(key) {
        this._settings.set_boolean(key, !this._settings.get_boolean(key));
    }

    _sync() {
        this._cpuItem.setOrnament(this._settings.get_boolean('show-cpu')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);
        this._gpuItem.setOrnament(this._settings.get_boolean('show-gpu')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);
        this._memItem.setOrnament(this._settings.get_boolean('show-memory')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);
        this._temperatureItem.setOrnament(this._settings.get_boolean('show-temperature')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);
        this._swapItem.setOrnament(this._settings.get_boolean('show-swap')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);
        this._ulItem.setOrnament(this._settings.get_boolean('show-upload')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);
        this._dlItem.setOrnament(this._settings.get_boolean('show-download')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);
        this._powerItem.setOrnament(this._settings.get_boolean('show-power')
            ? PopupMenu.Ornament.CHECK
            : PopupMenu.Ornament.NONE);

        this._placeholder.visible =
            this._settings.list_keys().filter(key => key.startsWith('show-'))
                .every(key => !this._settings.get_boolean(key));
    }
}

export default class SystemMonitorExtension extends Extension {
    enable() {
        this._indicator = new Indicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator.destroy();
        this._indicator = null;
    }
}
