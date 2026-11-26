/*
 * SPDX-FileCopyrightText: 2026 Azusa-mikan
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {getIndicatorOrder, ORDER_KEY} from './indicatorOrder.js';

export default class SystemMonitorPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const labels = new Map([
            ['cpu', _('CPU')],
            ['gpu', _('GPU')],
            ['memory', _('Memory')],
            ['temperature', _('CPU Temperature')],
            ['swap', _('Swap')],
            ['upload', _('Upload')],
            ['download', _('Download')],
            ['power', _('Power')],
        ]);

        const page = new Adw.PreferencesPage({title: _('Panel')});
        const reset = new Gtk.Button({label: _('Reset order'), valign: Gtk.Align.CENTER});
        const group = new Adw.PreferencesGroup({
            title: _('Indicator order'),
            description: _('Move indicators up or down to change their order in the top bar.'),
            header_suffix: reset,
        });
        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE});
        list.add_css_class('boxed-list');
        group.add(list);
        page.add(group);
        this._addSpacingGroup(page, settings);
        window.add(page);

        let order = getIndicatorOrder(settings);
        const rows = new Map();
        list.set_sort_func((a, b) => order.indexOf(a.indicatorId) - order.indexOf(b.indicatorId));

        function move(id, delta) {
            const from = order.indexOf(id);
            const to = from + delta;
            if (to < 0 || to >= order.length)
                return;

            const next = [...order];
            [next[from], next[to]] = [next[to], next[from]];
            const {up, down} = rows.get(id);
            const button = delta < 0 ? up : down;
            const hadFocus = button.has_focus;
            if (settings.set_strv(ORDER_KEY, next) && hadFocus)
                (button.sensitive ? button : delta < 0 ? down : up).grab_focus();
        }

        for (const [id, title] of labels) {
            const row = new Adw.ActionRow({title});
            row.indicatorId = id;
            const up = new Gtk.Button({
                icon_name: 'go-up-symbolic',
                tooltip_text: _('Move up'),
                valign: Gtk.Align.CENTER,
            });
            const down = new Gtk.Button({
                icon_name: 'go-down-symbolic',
                tooltip_text: _('Move down'),
                valign: Gtk.Align.CENTER,
            });
            up.connect('clicked', () => move(id, -1));
            down.connect('clicked', () => move(id, 1));
            row.add_suffix(up);
            row.add_suffix(down);
            rows.set(id, {up, down});
            list.append(row);
        }

        function sync() {
            order = getIndicatorOrder(settings);
            const writable = settings.is_writable(ORDER_KEY);
            for (const [index, id] of order.entries()) {
                const {up, down} = rows.get(id);
                up.sensitive = writable && index > 0;
                down.sensitive = writable && index < order.length - 1;
            }
            reset.sensitive = writable && settings.get_user_value(ORDER_KEY) !== null;
            list.invalidate_sort();
        }

        reset.connect('clicked', () => settings.reset(ORDER_KEY));
        const changedId = settings.connect(`changed::${ORDER_KEY}`, sync);
        const writableId = settings.connect(`writable-changed::${ORDER_KEY}`, sync);
        window.connect('destroy', () => {
            settings.disconnect(changedId);
            settings.disconnect(writableId);
        });
        sync();
    }

    _addSpacingGroup(page, settings) {
        const reset = new Gtk.Button({label: _('Reset spacing'), valign: Gtk.Align.CENTER});
        const group = new Adw.PreferencesGroup({
            title: _('Panel spacing'),
            description: _('Changes appear in the top bar immediately. All values are in pixels.'),
            header_suffix: reset,
        });
        const rows = [
            ['left-padding', _('Left padding')],
            ['right-padding', _('Right padding')],
            ['indicator-spacing', _('Between indicators')],
            ['icon-label-spacing', _('Between icon and value')],
        ];
        const schema = settings.settings_schema;
        for (const [key, title] of rows) {
            const [, [min, max]] = schema.get_key(key).get_range().recursiveUnpack();
            const row = Adw.SpinRow.new_with_range(min, max, 1);
            row.title = title;
            row.numeric = true;
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        }
        reset.connect('clicked', () => {
            for (const [key] of rows) {
                if (settings.is_writable(key))
                    settings.reset(key);
            }
        });
        page.add(group);
    }
}
