/*
    copy-box.js

    Area-select screenshot tool: draw a rectangle over the remote video,
    capture that region, run OCR (Tesseract.js) or terminal glyph matching,
    and let the user edit/copy the recognized text.
*/

let cb_debug = true;
let copyBoxRawText = '';

(function () {
    'use strict';

    function cbLog(...args) {
        if (cb_debug) console.log('[CopyBox]', ...args);
    }

    function byId(id) {
        return document.getElementById(id);
    }

    function toast(options) {
        const $ = window.jQuery || window.$;
        if ($) $('body').toast(options);
    }

    const OCR_OFFLINE_LANGS = ['eng', 'chi_sim'];

    const STATUS_I18N_KEYS = {
        'loading tesseract core': 'copy.status.core',
        'initializing tesseract': 'copy.status.init',
        'loading language traineddata': 'copy.status.lang',
        'initializing api': 'copy.status.api',
        'recognizing text': 'copy.status.ocr'
    };

    function translateOcrStatus(status) {
        const key = STATUS_I18N_KEYS[String(status).toLowerCase()];
        return key ? I18N.t(key) : status;
    }

    function isDesktopOcrShell() {
        return !!(window.AssetPack && window.AssetPack.isDesktop) ||
            !!(window.UsbKvmDesktop || window.runtime ||
                (window.go && window.go.main && window.go.main.App));
    }

    function resolveAssetUrl(relPath) {
        try {
            return new URL(relPath, window.location.href).href;
        } catch (_) {
            return relPath;
        }
    }

    
    
    function getOcrEngineConfig(lang) {
        const selected = lang || 'eng';

        if (isDesktopOcrShell()) {
            const localLang = OCR_OFFLINE_LANGS.includes(selected);
            const options = {
                workerPath: resolveAssetUrl('scripts/vendor/tesseract/worker.min.js'),
                corePath: resolveAssetUrl('scripts/vendor/tesseract/core/')
            };
            if (localLang) {
                options.langPath = resolveAssetUrl('scripts/vendor/tesseract/lang/');
            }
            return {
                offlineLang: localLang,
                scriptSrc: resolveAssetUrl('scripts/vendor/tesseract/tesseract.min.js'),
                lang: selected,
                options
            };
        }

        return {
            offlineLang: false,
            scriptSrc: 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
            lang: selected,
            options: {}
        };
    }

    let selecting = false;
    let startX = 0;
    let startY = 0;
    let endX = 0;
    let endY = 0;
    let selectionRect = null; 

    function startCopyBoxSelection() {
        cbLog('startCopyBoxSelection called');
        const overlay = byId('uk-copy-box-overlay');
        const canvas = byId('uk-copy-box-canvas');
        if (!overlay || !canvas) {
            console.error('[CopyBox] Overlay or canvas element not found - HTML not loaded yet?');
            return;
        }

        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        overlay.style.display = 'flex';
        selecting = false;
        selectionRect = null;
        clearCopyBoxCanvas();
        cbLog('Overlay shown, canvas sized to', canvas.width, 'x', canvas.height);
    }

    function clearCopyBoxCanvas() {
        const canvas = byId('uk-copy-box-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    function drawCopyBoxSelection(x, y, w, h) {
        const canvas = byId('uk-copy-box-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');

        clearCopyBoxCanvas();
        
        ctx.clearRect(x, y, w, h);
        ctx.strokeStyle = '#2185d0';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
    }

    function showCopyBoxLangPopup(left, top) {
        cbLog('showCopyBoxLangPopup at', left, top);
        const popup = byId('uk-copy-box-lang-popup');
        if (!popup) {
            cbLog('Language popup element not found');
            return;
        }

        const popupWidth = 260;
        const popupHeight = 120;
        const rectHeight = selectionRect ? selectionRect.h : 0;

        if (left + popupWidth > window.innerWidth) left = window.innerWidth - popupWidth - 10;
        if (top + popupHeight > window.innerHeight) top = top - rectHeight - popupHeight - 10;
        if (left < 0) left = 10;
        if (top < 0) top = 10;

        popup.style.left = left + 'px';
        popup.style.top = top + 'px';
        popup.style.display = 'block';

        
        const langSelect = byId('uk-copy-box-lang-select');
        if (langSelect && typeof kvmTermEnabled !== 'undefined' && kvmTermEnabled &&
            typeof kvmTermHasUsableCalibration === 'function' && kvmTermHasUsableCalibration()) {
            langSelect.value = 'terminal';
        }
        cbLog('Language popup displayed at', left, top);
    }

    function closeCopyBoxLangPopup() {
        const popup = byId('uk-copy-box-lang-popup');
        if (popup) popup.style.display = 'none';
    }

    function closeCopyBoxOverlay() {
        const overlay = byId('uk-copy-box-overlay');
        if (overlay) overlay.style.display = 'none';
    }

    function closeCopyBoxResult() {
        const result = byId('uk-copy-box-result');
        if (result) result.style.display = 'none';
    }

    function getSelectedVideoArea() {
        const video = byId('uk-video');
        if (!video || !video.srcObject) {
            cbLog('No video or srcObject');
            return null;
        }
        if (!selectionRect) return null;

        const videoRect = video.getBoundingClientRect();
        const resolution = (typeof getResolutionFromCurrentStream === 'function')
            ? getResolutionFromCurrentStream() : null;
        const vidW = resolution ? resolution.width : video.videoWidth;
        const vidH = resolution ? resolution.height : video.videoHeight;

        
        const aspectRatio = vidW / vidH;
        let displayW = videoRect.width;
        let displayH = videoRect.height;
        let offsetX = 0;
        let offsetY = 0;

        if (videoRect.width / videoRect.height > aspectRatio) {
            displayW = videoRect.height * aspectRatio;
            offsetX = (videoRect.width - displayW) / 2;
        } else {
            displayH = videoRect.width / aspectRatio;
            offsetY = (videoRect.height - displayH) / 2;
        }

        
        const termRect = (typeof kvmTermClientToVideoRect === 'function')
            ? kvmTermClientToVideoRect(selectionRect.x, selectionRect.y, selectionRect.w, selectionRect.h)
            : null;

        const selX = termRect ? termRect.x : (selectionRect.x - videoRect.left - offsetX) / displayW * vidW;
        const selY = termRect ? termRect.y : (selectionRect.y - videoRect.top - offsetY) / displayH * vidH;
        const selW = termRect ? termRect.w : selectionRect.w / displayW * vidW;
        const selH = termRect ? termRect.h : selectionRect.h / displayH * vidH;

        const sx = Math.max(0, Math.round(selX));
        const sy = Math.max(0, Math.round(selY));
        const sw = Math.min(vidW - sx, Math.round(selW));
        const sh = Math.min(vidH - sy, Math.round(selH));

        cbLog('Capture area - video coords:', { sx, sy, sw, sh }, '  video size:', vidW, 'x', vidH);
        if (sw <= 0 || sh <= 0) {
            cbLog('Capture area is empty after clamping');
            return null;
        }
        return { sx, sy, sw, sh };
    }

    function captureSelectedArea() {
        cbLog('captureSelectedArea - selectionRect:', selectionRect);
        const area = getSelectedVideoArea();
        if (!area) return null;

        const video = byId('uk-video');
        const { sx, sy, sw, sh } = area;

        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
        return canvas;
    }

    async function performOCR() {
        cbLog('performOCR called');

        const langSelect = byId('uk-copy-box-lang-select');
        if (langSelect && langSelect.value === 'terminal') {
            performTerminalCopy();
            return;
        }

        const croppedCanvas = captureSelectedArea();
        if (!croppedCanvas) {
            toast({
                message: '<i class="warning icon"></i> ' + I18N.t('copy.toast.captureFailed'),
                class: 'warning'
            });
            return;
        }

        const requestedLang = (langSelect && langSelect.value) || 'eng';
        const engine = getOcrEngineConfig(requestedLang);
        cbLog('OCR language:', requestedLang, 'localLang=', engine.offlineLang);

        const resultContainer = byId('uk-copy-box-result');
        const textarea = byId('uk-copy-box-textarea');
        const statusDiv = byId('uk-copy-box-status');
        const statusText = byId('uk-copy-box-status-text');

        if (textarea) textarea.value = '';
        if (statusDiv) statusDiv.style.display = 'flex';
        if (resultContainer) resultContainer.style.display = 'flex';

        try {
            
            if (isDesktopOcrShell() && window.AssetPack && typeof window.AssetPack.ensure === 'function') {
                if (statusText) statusText.textContent = I18N.t('assets.waitingOcr');
                await window.AssetPack.ensure('ocr', function (pack) {
                    if (!pack || pack.ready) return;
                    if (statusText) {
                        if (pack.status === 'downloading') {
                            statusText.textContent = I18N.t('assets.downloading', {
                                name: I18N.t('assets.name.ocr'),
                                percent: Math.round((pack.progress || 0) * 100)
                            });
                        } else if (pack.status === 'extracting') {
                            statusText.textContent = I18N.t('assets.extracting', {
                                name: I18N.t('assets.name.ocr')
                            });
                        }
                    }
                });
                if (statusText) statusText.textContent = I18N.t('copy.status.loadingEngine');
            }

            if (typeof Tesseract === 'undefined') {
                if (statusText) statusText.textContent = I18N.t('copy.status.loadingEngine');
                await loadScript(engine.scriptSrc);
            }

            if (statusText) statusText.textContent = I18N.t('copy.status.recognizing');

            const result = await Tesseract.recognize(croppedCanvas, engine.lang, {
                ...engine.options,
                logger: function (m) {
                    if (m.status && statusText) {
                        const progressText = m.progress != null
                            ? I18N.t('copy.status.progress', { percent: Math.round(m.progress * 100) })
                            : '';
                        statusText.textContent = translateOcrStatus(m.status) + progressText;
                    }
                }
            });

            copyBoxRawText = result.data.text;
            const trimCheckbox = byId('uk-copy-box-trim-spaces');
            if (textarea) {
                textarea.value = (trimCheckbox && trimCheckbox.checked)
                    ? copyBoxRawText.replace(/ /g, '')
                    : copyBoxRawText;
            }
            if (statusDiv) statusDiv.style.display = 'none';
            cbLog('OCR complete - extracted', copyBoxRawText.length, 'characters');

            if (!result.data.text.trim()) {
                toast({
                    message: '<i class="blue info circle icon"></i> ' + I18N.t('copy.toast.noText')
                });
            }
        } catch (err) {
            console.error('OCR error:', err);
            if (statusDiv) statusDiv.style.display = 'none';
            if (textarea) textarea.value = '';
            toast({
                message: '<i class="red exclamation icon"></i> ' + I18N.t('copy.toast.failed', { error: err.message }),
                class: 'error'
            });
        }
    }

    function performTerminalCopy() {
        const area = getSelectedVideoArea();
        if (!area) {
            toast({
                message: '<i class="warning icon"></i> Could not capture the selected area',
                class: 'warning'
            });
            return;
        }

        try {
            if (typeof kvmTermRecognizeRect !== 'function') {
                throw new Error('Terminal mode is not available');
            }
            copyBoxRawText = kvmTermRecognizeRect(area.sx, area.sy, area.sw, area.sh);
        } catch (err) {
            toast({
                message: '<i class="red exclamation icon"></i> ' + err.message,
                class: 'error'
            });
            return;
        }

        const textarea = byId('uk-copy-box-textarea');
        const trimCheckbox = byId('uk-copy-box-trim-spaces');
        if (textarea) {
            textarea.value = (trimCheckbox && trimCheckbox.checked)
                ? copyBoxRawText.replace(/ /g, '')
                : copyBoxRawText;
        }
        const statusDiv = byId('uk-copy-box-status');
        if (statusDiv) statusDiv.style.display = 'none';
        const resultContainer = byId('uk-copy-box-result');
        if (resultContainer) resultContainer.style.display = 'flex';

        if (!copyBoxRawText.trim()) {
            toast({
                message: '<i class="blue info circle icon"></i> No text detected in the selected area'
            });
        }
    }

    function copyBoxCopyText() {
        cbLog('copyBoxCopyText called');
        const textarea = byId('uk-copy-box-textarea');
        if (!textarea || !textarea.value) {
            toast({
                message: '<i class="blue info circle icon"></i> ' + I18N.t('copy.toast.nothingToCopy')
            });
            return;
        }

        const reportCopied = function () {
            toast({
                message: '<i class="green check icon"></i> ' + I18N.t('copy.toast.copied')
            });
        };

        const legacyCopy = function () {
            textarea.select();
            document.execCommand('copy');
            reportCopied();
        };

        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(textarea.value).then(reportCopied).catch(legacyCopy);
        } else {
            legacyCopy();
        }
    }

    function loadScript(src) {
        return new Promise(function (resolve, reject) {
            const script = document.createElement('script');
            script.src = src;
            script.onload = resolve;
            script.onerror = function () {
                reject(new Error('Failed to load ' + src));
            };
            document.head.appendChild(script);
        });
    }

    
    
    document.addEventListener('mousedown', function (e) {
        const overlay = byId('uk-copy-box-overlay');
        if (!overlay || overlay.style.display === 'none') return;
        if (e.target.id !== 'uk-copy-box-canvas') return;

        selecting = true;
        startX = e.clientX;
        startY = e.clientY;
        endX = e.clientX;
        endY = e.clientY;
        cbLog('mousedown - selection started at', startX, startY);
    });

    document.addEventListener('mousemove', function (e) {
        if (!selecting) return;

        endX = e.clientX;
        endY = e.clientY;
        const x = Math.min(startX, endX);
        const y = Math.min(startY, endY);
        const w = Math.abs(endX - startX);
        const h = Math.abs(endY - startY);
        drawCopyBoxSelection(x, y, w, h);
    });

    document.addEventListener('mouseup', function (e) {
        if (!selecting) return;

        selecting = false;
        endX = e.clientX;
        endY = e.clientY;
        const x = Math.min(startX, endX);
        const y = Math.min(startY, endY);
        const w = Math.abs(endX - startX);
        const h = Math.abs(endY - startY);

        cbLog('mouseup - selection rect:', { x, y, w, h });
        if (w < 10 || h < 10) {
            cbLog('Selection too small (< 10px), ignoring');
            return;
        }

        selectionRect = { x, y, w, h };
        cbLog('Selection confirmed, showing language popup');
        showCopyBoxLangPopup(x, y + h);
    });

    document.addEventListener('click', function (e) {
        if (!e.target || typeof e.target.closest !== 'function') return;

        if (e.target.closest('#uk-copy-box-cancel')) {
            cbLog('Cancel button clicked');
            closeCopyBoxLangPopup();
            closeCopyBoxOverlay();
        }
        if (e.target.closest('#uk-copy-box-ok')) {
            cbLog('OK button clicked - starting OCR');
            closeCopyBoxLangPopup();
            closeCopyBoxOverlay();
            performOCR();
        }
        if (e.target.closest('#uk-copy-box-copy-btn')) {
            cbLog('Copy button clicked');
            copyBoxCopyText();
        }
        if (e.target.closest('#uk-copy-box-close-btn')) {
            cbLog('Close result button clicked');
            closeCopyBoxResult();
        }
    });

    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;

        const overlay = byId('uk-copy-box-overlay');
        const popup = byId('uk-copy-box-lang-popup');
        if (popup && popup.style.display !== 'none') {
            cbLog('Escape pressed - closing language popup');
            closeCopyBoxLangPopup();
            closeCopyBoxOverlay();
        } else if (overlay && overlay.style.display !== 'none') {
            cbLog('Escape pressed - closing overlay');
            closeCopyBoxOverlay();
        }
    });

    document.addEventListener('change', function (e) {
        if (e.target.id !== 'uk-copy-box-trim-spaces') return;

        const textarea = byId('uk-copy-box-textarea');
        if (!textarea || !copyBoxRawText) return;

        if (e.target.checked) {
            cbLog('Trim spaces enabled');
            textarea.value = copyBoxRawText.replace(/ /g, '');
        } else {
            cbLog('Trim spaces disabled - restoring original');
            textarea.value = copyBoxRawText;
        }
    });

    cbLog('All event listeners registered successfully');

    Object.assign(window, {
        cbLog,
        translateOcrStatus,
        isDesktopOcrShell,
        resolveAssetUrl,
        getOcrEngineConfig,
        startCopyBoxSelection,
        clearCopyBoxCanvas,
        drawCopyBoxSelection,
        showCopyBoxLangPopup,
        closeCopyBoxLangPopup,
        closeCopyBoxOverlay,
        closeCopyBoxResult,
        getSelectedVideoArea,
        captureSelectedArea,
        performOCR,
        performTerminalCopy,
        copyBoxCopyText,
        loadScript
    });
})();
