/* Continue Movies 1.0.0 — experimental add-on for original Lampa.
 * Read-only history/progress; native ContentRows; no player overrides or network calls.
 * A movie is eligible when 0 < recorded percent < 95 and not viewed/thrown.
 */
(function () {
    'use strict';
    var NAME = 'agent01_continue_movies_v1';
    var TITLE = 'Продолжить просмотр — фильмы';
    var FINISH = 95;
    var registered = false;
    var lastSignature = null;
    var warned = false;

    function warn(error) {
        if (!warned && typeof console !== 'undefined' && console.warn) {
            warned = true;
            console.warn('[Continue Movies] ' + (error && error.message || error));
        }
    }
    function isMovie(card) {
        if (!card || card.id === undefined || card.id === null || card.id === '') return false;
        var type = card.media_type || card.type || card.method;
        if (type === 'tv' || type === 'person' || type === 'anime' || card.original_name || card.first_air_date || card.number_of_seasons) return false;
        return type === 'movie' || !!(card.original_title || card.title);
    }
    function key(card) {
        var source = card.source || 'tmdb';
        if (source === 'cub') source = 'tmdb';
        return source + ':' + String(card.id);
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
    function movies(api) {
        var blocked = blockedKeys(api);
        var seen = Object.create(null);
        var results = [];
        getList(api, 'history').forEach(function (card) {
            if (!isMovie(card)) return;
            var id = key(card);
            if (seen[id] || blocked[id]) return;
            seen[id] = true;
            try {
                // The native API resolves the normal movie hash and, on newer Lampa,
                // the profile-specific card link. Unrecorded progress is not guessed.
                if (!card.original_title && typeof api.Timeline.link !== 'function') return;
                var progress = api.Timeline.watched(card);
                if (typeof progress !== 'number' && typeof progress !== 'string') return;
                if (typeof progress === 'string' && !progress.trim()) return;
                var percent = Number(progress);
                if (!isFinite(percent) || percent <= 0 || percent >= FINISH) return;
                // Clone before passing to the card renderer; never modify history objects.
                results.push(JSON.parse(JSON.stringify(card)));
            } catch (error) { warn(error); }
        });
        return results;
    }
    function signature(results) {
        return JSON.stringify(results.map(key));
    }
    function rowCall(params, screen) {
        if (screen !== 'main') return;
        try {
            var results = movies(window.Lampa);
            lastSignature = signature(results);
            if (!results.length) return;
            return function (done) {
                done({title: TITLE, results: results});
            };
        } catch (error) { warn(error); }
    }
    function onActivity(event) {
        // Refresh only an already-built home screen when returning from another screen.
        // Never refresh during playback, never replace Player or any core function.
        if (!event || event.component !== 'main' || event.type !== 'archive') return;
        try {
            var api = window.Lampa;
            var active = api.Activity.active();
            if (!active || active !== event.object || !active.activity || typeof active.activity.refresh !== 'function') return;
            if (api.Storage && typeof api.Storage.get === 'function') {
                var enabled = api.Storage.get('content_rows_' + NAME, true);
                if (enabled === false || enabled === 'false') return;
            }
            var current = signature(movies(api));
            if (lastSignature !== null && current !== lastSignature) {
                // A native activity refresh recomputes all channels and their saved order.
                active.activity.refresh();
            }
        } catch (error) { warn(error); }
    }
    function start() {
        if (registered || window[NAME]) return;
        var api = window.Lampa;
        if (!api || !api.ContentRows || typeof api.ContentRows.add !== 'function' ||
            !api.Favorite || typeof api.Favorite.get !== 'function' ||
            !api.Timeline || typeof api.Timeline.watched !== 'function') {
            warn('Required Lampa API is unavailable. Plugin not activated.');
            return;
        }
        try {
            api.ContentRows.add({name: NAME, title: TITLE, index: 2, screen: ['main'], call: rowCall});
            registered = true;
            window[NAME] = true;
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
