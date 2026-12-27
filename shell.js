(function (global) {
    'use strict';

    var App = global.go && global.go.main && global.go.main.App;
    var isDesktop = !!(App && typeof App.GetClientState === 'function');

    if (!isDesktop) {
        global.AssetPack = {
            isDesktop: false,
            ensure: function () { return Promise.resolve({ ready: true }); }
        };
        return;
    }

    var current = null;
    var panel = null;
    var lastSig = '';
    var pendingReload = {};
    var pollTimer = null;
    var polling = false;
    var OCR_DONE_NOTICE_MS = 10000;
    var ocrDownloadPending = false;
    var ocrNoticeUntil = 0;
    var ocrNoticeTimer = null;

    global.DezKVMDesktop = {
        shell: 'wails',
        product: 'USB-KVM',
        version: ''
    };

    global.AssetPack = {
        isDesktop: true,
        ensure: ensurePack,
        get state() { return current; }
    };

    function call(method) {
        var args = Array.prototype.slice.call(arguments, 1);
        if (!App || typeof App[method] !== 'function') {
            return Promise.reject(new Error('missing backend method: ' + method));
        }
        return App[method].apply(App, args);
    }

    function t(key, vars) {
        if (global.I18N && typeof global.I18N.t === 'function') {
            return global.I18N.t(key, vars);
        }
        return key;
    }

    function findPack(state, id) {
        if (!state || !state.packs) return null;
        for (var i = 0; i < state.packs.length; i++) {
            if (state.packs[i].id === id) return state.packs[i];
        }
        return null;
    }

    function packName(id) {
        return t('assets.name.' + id);
    }

    function formatMB(bytes) {
        if (!bytes && bytes !== 0) return '';
        var mb = bytes / 1048576;
        return mb >= 1 ? mb.toFixed(1) + ' MB' : Math.max(0, Math.round(bytes / 1024)) + ' KB';
    }

    /*
     * 确保指定资源包可用；若缺失则请求后端开始下载，并在轮询中回报进度。
     * 解析为已就绪的 pack 状态；失败时 reject。
     */
    function ensurePack(id, onProgress) {
        return new Promise(function (resolve, reject) {
            var settled = false;

            function fail(err) {
                if (settled) return;
                settled = true;
                reject(err instanceof Error ? err : new Error(String(err)));
            }

            function check() {
                call('GetClientState').then(function (state) {
                    current = state;
                    var p = findPack(state, id);
                    if (!p) return fail(new Error('unknown resource pack: ' + id));
                    if (typeof onProgress === 'function') {
                        try { onProgress(p); } catch (_) {}
                    }
                    trackOcrState(p);
                    var busy = p.status === 'downloading' || p.status === 'extracting';
                    if (p.ready && !busy) {
                        if (settled) return;
                        settled = true;
                        resolve(p);
                        return;
                    }
                    if (p.error) return fail(new Error(p.error));
                    setTimeout(function () {
                        if (!settled) check();
                    }, 400);
                }).catch(fail);
            }

            call('GetClientState').then(function (state) {
                var p = findPack(state, id);
                if (id === 'ocr' && p && !p.ready) {
                    ocrDownloadPending = true;
                }
                return call('EnsurePack', id);
            }).then(function () {
                check();
            }).catch(fail);
        });
    }

    function ocrBusy(p) {
        return p.status === 'downloading' || p.status === 'extracting' || p.status === 'switching';
    }

    function trackOcrState(p) {
        if (!p || p.id !== 'ocr') return;
        if (ocrBusy(p)) {
            ocrDownloadPending = true;
            return;
        }
        if (ocrDownloadPending && p.ready && !p.error) {
            ocrDownloadPending = false;
            showOcrNotice();
        }
    }

    function showOcrNotice() {
        ocrNoticeUntil = Date.now() + OCR_DONE_NOTICE_MS;
        if (ocrNoticeTimer) clearTimeout(ocrNoticeTimer);
        ocrNoticeTimer = setTimeout(function () {
            ocrNoticeTimer = null;
            ocrNoticeUntil = 0;
            render(current);
        }, OCR_DONE_NOTICE_MS);
        render(current);
    }

    function hideOcrNotice() {
        if (ocrNoticeTimer) {
            clearTimeout(ocrNoticeTimer);
            ocrNoticeTimer = null;
        }
        ocrNoticeUntil = 0;
    }

    function ocrNoticeActive() {
        return ocrNoticeUntil > Date.now();
    }

    function ensurePanel() {
        if (panel) return panel;
        if (!document.body) return null;
        panel = document.createElement('div');
        panel.id = 'asset-pack-ui';
        panel.className = 'asset-pack-ui';
        panel.style.display = 'none';
        panel.addEventListener('click', onPanelClick);
        document.body.appendChild(panel);
        return panel;
    }

    function onPanelClick(ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-asset-action]') : null;
        if (!btn) {
            // Clicking the panel background/padding also dismisses a lone OCR success notice.
            if (ocrNoticeActive() && panel && panel.querySelector('.asset-success') &&
                panel.querySelectorAll('.asset-row').length === 1) {
                hideOcrNotice();
                render(current);
            }
            return;
        }
        var action = btn.getAttribute('data-asset-action');
        var id = btn.getAttribute('data-pack') || '';
        if (action === 'update') {
            pendingReload[id] = true;
            btn.disabled = true;
            call('UpdatePack', id).catch(function () { refresh(); });
        } else if (action === 'retry-pack') {
            if (id === 'app' || id === 'fomantic') pendingReload[id] = true;
            btn.disabled = true;
            call('UpdatePack', id).catch(function () { refresh(); });
        } else if (action === 'ignore') {
            call('IgnorePackUpdate', id).catch(function () {});
        } else if (action === 'close-ocr-done') {
            hideOcrNotice();
            render(current);
            return;
        } else if (action === 'shell-download') {
            if (current && current.shellUpdate) {
                call('OpenExternalURL', current.shellUpdate.url).catch(function () {});
            }
        } else if (action === 'shell-ignore') {
            if (current && current.shellUpdate) {
                call('IgnoreShellUpdate', current.shellUpdate.version).catch(function () {});
            }
        }
        refresh();
    }

    function escapeHTML(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function progressRow(name, p) {
        var pct = Math.max(0, Math.min(100, Math.round((p.progress || 0) * 100)));
        var label = p.status === 'extracting'
            ? t('assets.extracting', { name: name })
            : t('assets.downloading', { name: name, percent: pct });
        var bytes = '';
        if (p.total > 0 && p.status === 'downloading') {
            bytes = '<span class="asset-bytes">' + escapeHTML(formatMB(p.received) + ' / ' + formatMB(p.total)) + '</span>';
        } else if (p.status === 'downloading' && p.received > 0) {
            bytes = '<span class="asset-bytes">' + escapeHTML(formatMB(p.received)) + '</span>';
        }
        return '<div class="asset-row">' +
            '<div class="asset-head"><span class="asset-title">' + escapeHTML(label) + '</span>' + bytes + '</div>' +
            '<div class="asset-bar"><span style="width:' + pct + '%"></span></div>' +
            '</div>';
    }

    function buildPanelHTML(state) {
        var html = '';
        if (!state) return html;
        var packs = state.packs || [];
        for (var i = 0; i < packs.length; i++) {
            var p = packs[i];
            if (!p) continue;
            var name = packName(p.id);

            if (p.status === 'downloading' || p.status === 'extracting') {
                html += progressRow(name, p);
                continue;
            }

            if (p.error && (p.status === 'error' || !p.ready)) {
                html += '<div class="asset-row asset-error">' +
                    '<div class="asset-head"><span class="asset-title">' +
                    escapeHTML(t('assets.failed', { name: name, error: p.error })) +
                    '</span></div>' +
                    '<div class="asset-actions"><button class="asset-btn" data-asset-action="retry-pack" data-pack="' + escapeHTML(p.id) + '">' +
                    escapeHTML(t('assets.retry')) + '</button></div>' +
                    '</div>';
                continue;
            }

            if (p.updateAvailable && !p.ignored && p.updateMode === 'prompt') {
                html += '<div class="asset-row asset-update">' +
                    '<div class="asset-head"><span class="asset-title">' +
                    escapeHTML(t('assets.updateAvailable', { name: name, version: p.remoteVersion || '' })) +
                    '</span></div>' +
                    '<div class="asset-actions">' +
                    '<button class="asset-btn primary" data-asset-action="update" data-pack="' + escapeHTML(p.id) + '">' +
                    escapeHTML(t('assets.update')) + '</button>' +
                    '<button class="asset-btn" data-asset-action="ignore" data-pack="' + escapeHTML(p.id) + '">' +
                    escapeHTML(t('assets.ignore')) + '</button>' +
                    '</div></div>';
            }
        }

        var su = state.shellUpdate;
        if (su && su.available && !su.ignored) {
            html += '<div class="asset-row asset-shell-update">' +
                '<div class="asset-head"><span class="asset-title">' +
                escapeHTML(t('assets.shellUpdate', { version: su.version || '' })) +
                '</span></div>' +
                '<div class="asset-actions">' +
                '<button class="asset-btn primary" data-asset-action="shell-download">' +
                escapeHTML(t('assets.download')) + '</button>' +
                '<button class="asset-btn" data-asset-action="shell-ignore">' +
                escapeHTML(t('assets.ignore')) + '</button>' +
                '</div></div>';
        }

        if (ocrNoticeActive()) {
            html += '<div class="asset-row asset-success" data-asset-action="close-ocr-done">' +
                '<div class="asset-head"><span class="asset-title">' +
                escapeHTML(t('assets.ocrDownloaded')) +
                '</span></div></div>';
        }
        return html;
    }

    function render(state) {
        var html = buildPanelHTML(state);
        if (!html) {
            if (panel) {
                panel.style.display = 'none';
                panel.innerHTML = '';
            }
            lastSig = '';
            return;
        }
        var p = ensurePanel();
        if (!p) return;
        if (html !== lastSig) {
            p.innerHTML = html;
            lastSig = html;
        }
        p.style.display = 'block';
    }

    function refresh() {
        if (polling) return;
        polling = true;
        call('GetClientState').then(function (state) {
            current = state;
            trackOcrState(findPack(state, 'ocr'));
            if (state && state.shellVersion) {
                if (global.DezKVMDesktop.version !== state.shellVersion) {
                    global.DezKVMDesktop.version = state.shellVersion;
                    if (global.I18N && typeof global.I18N.apply === 'function') {
                        try { global.I18N.apply(document); } catch (_) {}
                    }
                }
            }

            var packs = (state && state.packs) || [];
            for (var i = 0; i < packs.length; i++) {
                var pk = packs[i];
                if (pk && pendingReload[pk.id] && pk.ready && !pk.updateAvailable && !pk.error && pk.status !== 'downloading' && pk.status !== 'extracting') {
                    delete pendingReload[pk.id];
                    global.location.reload();
                    return;
                }
            }

            render(state);
        }).catch(function () {
            /* 后端尚未就绪时忽略，下个周期重试 */
        }).then(function () {
            polling = false;
        });
    }

    function startPolling() {
        if (pollTimer) return;
        refresh();
        pollTimer = setInterval(function () {
            if (document.visibilityState === 'hidden') return;
            refresh();
        }, 700);
    }

    function onReady() {
        ensurePanel();
        startPolling();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', onReady);
    } else {
        onReady();
    }

    document.addEventListener('i18n:change', function () {
        lastSig = '';
        refresh();
    });
})(window);
