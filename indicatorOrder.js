/*
 * SPDX-FileCopyrightText: 2026 Azusa-mikan
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export const ORDER_KEY = 'indicator-order';

export function getIndicatorOrder(settings) {
    const defaults = settings.get_default_value(ORDER_KEY).deepUnpack();
    const saved = [...new Set(settings.get_strv(ORDER_KEY))].filter(id => defaults.includes(id));
    // Add temperature to pre-existing layouts without moving their other indicators.
    const memoryIndex = saved.indexOf('memory');
    if (memoryIndex >= 0 && !saved.includes('temperature'))
        saved.splice(memoryIndex + 1, 0, 'temperature');

    return [...new Set([...saved, ...defaults])];
}
