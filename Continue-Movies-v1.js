/* Continue Movies 1.4.1 — experimental add-on for original Lampa.
 * Read-only history/progress, native ContentRows, no player overrides or own network calls.
 * The only write: empty name/author/description of its own entry in the Lampa plugin list.
 * Existing row ID retained so an in-place update preserves its settings.
 */
(function () {
    'use strict';
    var NAME = 'agent01_continue_movies_v1';
    var TITLE = 'Продолжить просмотр (Фильмы)';
    var FINISH = 95;
    var LIMIT = 20;
    // Shown in Settings > Extensions. Lampa stores plugins added by URL without these fields.
    var PLUGIN_URL = 'oleksii1984.github.io/lampa-plugins/continue-movies-v1.js';
    var INFO = {
        name: 'Продолжить просмотр (Фильмы)',
        author: '@oleksii1984',
        descr: 'Ряд на главной с фильмами, которые вы начали смотреть'
    };
    // Values written automatically by earlier versions; they are replaced, a name set by hand is not.
    var OLD_INFO = {name: ['Продолжить просмотр — фильмы']};
    var lastSignature = null;
    var warnings = 0;

    function warn(error) {
        if (warnings >= 5 || typeof console === 'undefined' || !console.warn) return;
        warnings++;
        console.warn('[Continue Movies 1.4.1] ' + (error && error.message || error));
    }
    function isMovie(card) {
        if (!card || card.id === undefined || card.id === null || card.id === '') return false;
        var type = card.media_type || card.type || card.method;
        if (type === 'tv' || type === 'person' || type === 'anime' || card.original_name || card.first_air_date || card.number_of_seasons) return false;
        return type === 'movie' || !!(card.original_title || card.title);
    }
    function key(card) {
        var source = card.source || 'tmdb';
        return (source === 'cub' ? 'tmdb' : source) + ':' + String(card.id);
    }
    function getList(api, type) {
        var result = api.Favorite.get({type: type});
        if (!Array.isArray(result)) throw new Error('Favorite.get returned unexpected data');
        return result;
    }
    function blockedKeys(api) {
        var blocked = Object.create(null);
        ['viewed', 'thrown'].forEach(function (type) {
            getList(api, type).forEach(function (card) {
                if (isMovie(card)) blocked[key(card)] = true;
            });
        });
        return blocked;
    }
    function number(value) {
        if (typeof value !== 'number' && typeof value !== 'string') return null;
        if (typeof value === 'string' && !value.trim()) return null;
        var n = Number(value);
        return isFinite(n) ? n : null;
    }
    function percentage(value) {
        var n = number(value);
        return n !== null && n >= 0 && n <= 100 ? n : null;
    }
    function updated(value) {
        // Lampa Timeline.updated is epoch milliseconds. Do not treat playback time as a date.
        var n = number(value);
        return n !== null && n >= 1000000000000 && n <= Date.now() + 86400000 ? n : 0;
    }
    function readProgress(value) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            var p = percentage(value.percent);
            if (p === null) {
                var time = number(value.time), duration = number(value.duration);
                if (time !== null && duration !== null && time >= 0 && duration > 0) {
                    p = Math.min(100, time / duration * 100);
                }
            }
            if (p !== null) return {percent: p, updated: updated(value.updated)};
        } else {
            var scalar = percentage(value);
            if (scalar !== null) return {percent: scalar, updated: 0};
        }
        return null;
    }
    function progress(api, card) {
        // Current Lampa returns the whole record {percent, time, duration, updated};
        // old versions return only a percent. readProgress handles both.
        return readProgress(api.Timeline.watched(card, true));
    }
    function timecodes(api) {
        // Raw Lampa timecodes; read once and only when original titles collide.
        try {
            if (api.Storage && typeof api.Storage.get === 'function' && typeof api.Timeline.filename === 'function') {
                var all = api.Storage.get(api.Timeline.filename(), {});
                if (all && typeof all === 'object') return all;
            }
        } catch (error) { warn(error); }
        return null;
    }
    function owner(api, records, card) {
        // Remakes share one timecode (hash of original_title). Since late 2026 Lampa also stores
        // which card wrote it. Returns true/false when known, null for older records.
        if (!records || typeof api.Timeline.link !== 'function' || !api.Utils || typeof api.Utils.hash !== 'function') return null;
        var record = records[api.Utils.hash(card.original_title)];
        var meta = api.Timeline.link(card);
        if (!record || typeof record !== 'object' || !record.card || !meta || !meta.card) return null;
        return String(record.card) === String(meta.card);
    }
    function select(api) {
        var blocked = blockedKeys(api);
        var history = getList(api, 'history');
        var titles = Object.create(null);
        history.forEach(function (card) {
            if (isMovie(card) && card.original_title) titles[card.original_title] = (titles[card.original_title] || 0) + 1;
        });
        var records;
        var seen = Object.create(null);
        var claimed = Object.create(null);
        var list = [];
        history.forEach(function (card, index) {
            // Lampa stores movie progress under hash(original_title); without it there is no own record.
            if (!isMovie(card) || !card.original_title) return;
            var id = key(card);
            var title = card.original_title;
            if (blocked[id] || seen[id] || claimed[title]) return;
            seen[id] = true;
            try {
                if (titles[title] > 1) {
                    if (records === undefined) records = timecodes(api);
                    if (owner(api, records, card) === false) return;
                }
                var p = progress(api, card);
                if (!p || p.percent <= 0) return;
                // The shared record now belongs to this card; other cards with the same title are skipped.
                claimed[title] = true;
                if (p.percent < FINISH) list.push({card: card, index: index, updated: p.updated});
            } catch (error) { warn(error); }
        });
        return list.sort(function (a, b) {
            // Dated entries newest first; undated entries keep native history order.
            return b.updated - a.updated || a.index - b.index;
        }).slice(0, LIMIT).map(function (item) { return item.card; });
    }
    function signature(cards) {
        return JSON.stringify(cards.map(key));
    }
    function rowCall(params, screen) {
        if (screen !== 'main') return;
        try {
            var cards = select(window.Lampa);
            lastSignature = signature(cards);
            if (!cards.length) return;
            // Clone only the visible cards so rendering cannot change stored history objects.
            var results = JSON.parse(JSON.stringify(cards));
            return function (done) { done({title: TITLE, results: results}); };
        } catch (error) { warn(error); }
    }
    function enabled(api) {
        // Mirrors Lampa core/content_rows.js (enabled() and profile()). Lampa still calls
        // row.call for rows hidden in the editor, so this only avoids useless reloads.
        if (!api.Storage || typeof api.Storage.get !== 'function') return true;
        var flag = api.Storage.get('content_rows_' + NAME, true);
        if (flag === false || flag === 'false' || flag === 0 || flag === '0') return false;
        var permit = api.Account && api.Account.Permit;
        var id = permit && permit.access && permit.profile && permit.profile.id;
        var store = api.Storage.get('content_rows_main_order', {});
        var settings = store && store[id ? 'profile_' + id : 'default'];
        return !(settings && Array.isArray(settings.hidden) && settings.hidden.indexOf(NAME) !== -1);
    }
    function onActivity(event) {
        if (lastSignature === null || !event || event.component !== 'main' || event.type !== 'archive') return;
        try {
            var api = window.Lampa;
            var active = api.Activity.active();
            if (!active || active !== event.object || !active.activity || typeof active.activity.refresh !== 'function' || !enabled(api)) return;
            var current = signature(select(api));
            if (current === lastSignature) return;
            lastSignature = current;
            // Lampa defers the reload (about 400 ms) and ignores repeated calls until it runs.
            active.activity.refresh();
        } catch (error) { warn(error); }
    }
    function describe(api) {
        // Fill only empty or previously auto-filled fields of this plugin's own entry.
        try {
            if (!api.Plugins || typeof api.Plugins.get !== 'function' || typeof api.Plugins.save !== 'function') return;
            var list = api.Plugins.get();
            if (!Array.isArray(list)) return;
            var changed = false;
            list.forEach(function (plugin) {
                if (!plugin || typeof plugin !== 'object' || String(plugin.url || '').toLowerCase().indexOf(PLUGIN_URL) === -1) return;
                ['name', 'author', 'descr'].forEach(function (field) {
                    if (!plugin[field] || (OLD_INFO[field] || []).indexOf(plugin[field]) !== -1) {
                        plugin[field] = INFO[field];
                        changed = true;
                    }
                });
            });
            if (changed) api.Plugins.save();
        } catch (error) { warn(error); }
    }
    function start() {
        if (window[NAME]) return;
        var api = window.Lampa;
        if (!api || !api.ContentRows || typeof api.ContentRows.add !== 'function' ||
            !api.Favorite || typeof api.Favorite.get !== 'function' ||
            !api.Timeline || typeof api.Timeline.watched !== 'function') {
            warn('Required Lampa API is unavailable. Plugin not activated.');
            return;
        }
        try {
            api.ContentRows.add({name: NAME, title: TITLE, index: 2, screen: ['main'], call: rowCall});
            window[NAME] = true;
            describe(api);
            if (api.Listener && typeof api.Listener.follow === 'function' && api.Activity && typeof api.Activity.active === 'function') {
                api.Listener.follow('activity', onActivity);
            }
        } catch (error) { warn(error); }
    }
    if (typeof window === 'undefined' || !window.Lampa) return;
    if (window.appready) start();
    else if (window.Lampa.Listener && typeof window.Lampa.Listener.follow === 'function') {
        window.Lampa.Listener.follow('app', function (event) {
            if (event && event.type === 'ready') start();
        });
    }
})();
