/*
    kvm-term.js

    Terminal Mode overlay. The engine in kvm-term-engine.js turns each HDMI
    frame into a character grid; this file lays that grid over the video as
    real, selectable DOM text and keeps the HID input path untouched: keys are
    still forwarded to the remote machine by local-kvm.js, and each key stroke
    asks the overlay to refresh a little sooner.

    Terminal mode and image sharpening are mutually exclusive. Whether the
    mode is active, the scale-to-fit preference and the calibration object are
    persisted with the other preferences in localStorage (usb_kvm_settings).
*/


let kvmTermEnabled = false;

(function () {
    'use strict';

    const REFRESH_MS = 250;        
    const AFTER_KEY_MS = 60;       
    const CAL_KEY_HOLD_MS = 20;    
    const CAL_KEY_GAP_MS = 20;     
    const MONO_FONT = '"DejaVu Sans Mono", "Cascadia Mono", Consolas, "Liberation Mono", Menlo, monospace';

    const state = {
        calibration: null,
        renderer: null,
        worker: null,              
        timer: null,
        reading: false,
        pendingKick: false,
        frameSeq: 0,
        calibrating: false,
        abortCalibration: false,
        hidLease: null,
        lastGrid: null,
        renderedRows: [],
        layoutSig: '',
        view: null,
        fitToWindow: false,
        charAspect: 0,
        grabCanvas: null,
        grabCtx: null
    };

    

    const overlay = document.createElement('div');
    overlay.id = 'uk-kvm-term-overlay';
    overlay.innerHTML =
        '<div id="uk-kvm-term-screen" class="kvm-term-screen"></div>' +
        '<div id="uk-kvm-term-message" class="kvm-term-message"></div>' +
        '<div id="uk-kvm-term-toolbar" class="kvm-term-toolbar">' +
            '<span id="uk-kvm-term-status"></span>' +
            '<button id="uk-kvm-term-select-btn" class="ui mini inverted basic icon button" title="Select text (mouse goes to the terminal text instead of the remote machine)" onclick="toggleKvmTermSelectMode()"><i class="i cursor icon"></i></button>' +
            '<button id="uk-kvm-term-fit-btn" class="ui mini inverted basic icon button" title="Scale to fit" onclick="toggleTerminalScaleToFit()"><i class="expand arrows alternate icon"></i></button>' +
            '<button class="ui mini inverted basic icon button" title="Calibrate terminal" onclick="kvmTermCalibrate()"><i class="crosshairs icon"></i></button>' +
            '<button class="ui mini inverted basic icon button" title="Copy screen text" onclick="kvmTermCopyScreen()"><i class="copy icon"></i></button>' +
            '<button class="ui mini inverted basic icon button" title="Exit terminal mode" onclick="kvmTermExit()"><i class="times icon"></i></button>' +
        '</div>';
    document.body.appendChild(overlay);

    const screenEl = document.getElementById('uk-kvm-term-screen');
    screenEl.style.fontFamily = MONO_FONT;

    
    const ESCAPED_CHARS = Array.from({ length: 256 }, (_, code) => {
        if (code < 32 || code > 126) return '?';
        if (code === 38) return '&amp;';
        if (code === 60) return '&lt;';
        if (code === 62) return '&gt;';
        return String.fromCharCode(code);
    });

    
    const PALETTE = (() => {
        const levels = [0, 85, 170, 255];
        return Array.from({ length: 64 }, (_, i) =>
            'rgb(' + levels[(i >> 4) & 3] + ',' + levels[(i >> 2) & 3] + ',' + levels[i & 3] + ')');
    })();

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    function toast(html, extra) {
        if (typeof window.$ !== 'function') return;
        window.$('body').toast(Object.assign({ message: html }, extra || {}));
    }

    function saveSettings() {
        if (typeof window.saveSettingsToLocalStorage === 'function') {
            window.saveSettingsToLocalStorage();
        }
    }

    

    function syncSettingsCheckbox(id, checked) {
        const input = document.getElementById(id);
        if (!input) return;
        
        input.checked = checked;
        const wrapper = input.closest('.ui.checkbox');
        if (wrapper && typeof window.$ === 'function' && window.$.fn && window.$.fn.checkbox) {
            window.$(wrapper).checkbox(checked ? 'set checked' : 'set unchecked');
        }
    }

    

    function setEnabled(enabled, silent) {
        enabled = !!enabled;
        syncSettingsCheckbox('uk-chk-settings-terminal-mode', enabled);
        if (enabled === kvmTermEnabled) return;
        kvmTermEnabled = enabled;

        if (enabled) {
            if (typeof imageSharpeningEnabled !== 'undefined' && imageSharpeningEnabled) {
                imageSharpeningEnabled = false;
                if (typeof window.stopSharpeningPipeline === 'function') window.stopSharpeningPipeline();
                syncSettingsCheckbox('uk-chk-settings-image-sharpening', false);
                if (!silent) toast('<i class="magic icon"></i> Image sharpening disabled (not compatible with terminal mode)');
            }
            state.layoutSig = '';
            overlay.style.display = 'block';
            schedule(0);
        } else {
            clearTimeout(state.timer);
            state.timer = null;
            state.abortCalibration = true;
            overlay.style.display = 'none';
        }

        if (!silent) {
            toast('<i class="terminal icon"></i> Terminal mode ' + (enabled ? 'enabled' : 'disabled'));
        }
    }

    function toggleTerminalMode() {
        const box = document.getElementById('uk-chk-settings-terminal-mode');
        setEnabled(box ? box.checked : false);
    }

    function exitTerminalMode() {
        setEnabled(false);
        saveSettings();
    }

    

    function selectionActive() {
        const sel = window.getSelection();
        return !!(sel && !sel.isCollapsed && sel.rangeCount &&
            screenEl.contains(sel.getRangeAt(0).commonAncestorContainer));
    }

    function setSelectMode(enabled) {
        enabled = !!enabled;
        overlay.classList.toggle('kt-select', enabled);
        const btn = document.getElementById('uk-kvm-term-select-btn');
        btn.classList.toggle('active', enabled);
        btn.title = enabled
            ? 'Back to mouse control (mouse goes to the remote machine)'
            : 'Select text (mouse goes to the terminal text instead of the remote machine)';
        if (!enabled && selectionActive()) window.getSelection().removeAllRanges();
    }

    function toggleSelectMode() {
        setSelectMode(!overlay.classList.contains('kt-select'));
    }

    

    function setScaleToFit(enabled) {
        state.fitToWindow = !!enabled;
        syncSettingsCheckbox('uk-chk-settings-terminal-scale-to-fit', state.fitToWindow);
        const btn = document.getElementById('uk-kvm-term-fit-btn');
        btn.title = state.fitToWindow ? 'Show at video size' : 'Scale to fit';
        const icon = btn.querySelector('i');
        if (icon) {
            icon.className = state.fitToWindow ? 'compress arrows alternate icon' : 'expand arrows alternate icon';
        }
        state.layoutSig = '';
        if (kvmTermEnabled) layout();
    }

    function getScaleToFit() {
        return state.fitToWindow;
    }

    function toggleScaleToFit() {
        setScaleToFit(!state.fitToWindow);
        saveSettings();
    }

    

    function getCalibration() {
        return state.calibration;
    }

    function setCalibration(cal) {
        state.calibration = (cal && cal.glyphs && cal.cellW && cal.cellH) ? cal : null;
        state.renderer = state.calibration ? new KvmTermEngine.Renderer(state.calibration) : null;
        state.lastGrid = null;
        state.renderedRows = [];
        state.layoutSig = '';
        screenEl.innerHTML = '';
        overlay.classList.toggle('kt-light', !!(state.calibration && !state.calibration.dark));
        if (state.worker) state.worker.postMessage({ type: 'calibration', calibration: state.calibration });
        updateCalibrationStatus();
        if (kvmTermEnabled) schedule(0);
    }

    function clearCalibration() {
        setCalibration(null);
        saveSettings();
        toast('<i class="trash icon"></i> Terminal calibration cleared');
    }

    function calibrationArea(cal) {
        return cal.area || { col0: 0, row0: 0, cols: cal.cols, rows: cal.rows };
    }

    function updateCalibrationStatus() {
        const el = document.getElementById('uk-terminal-calibration-status');
        if (!el) return;
        const cal = state.calibration;
        if (!cal) {
            el.textContent = 'Not calibrated';
            return;
        }
        const area = calibrationArea(cal);
        el.textContent = 'Calibrated: ' + area.cols + '×' + area.rows + ' character terminal (' +
            cal.cellW + '×' + cal.cellH + ' px cells) at ' + cal.imgW + '×' + cal.imgH;
    }

    

    function getWorker() {
        if (state.worker !== null) return state.worker || null;
        try {
            const worker = new Worker('kvm-term-engine.js');
            worker.onmessage = onWorkerMessage;
            worker.onerror = function (e) {
                console.warn('[KvmTerm] Worker failed, rendering on the main thread:', e.message);
                worker.terminate();
                state.worker = false;
                state.reading = false;
                schedule(0);
            };
            worker.postMessage({ type: 'calibration', calibration: state.calibration });
            state.worker = worker;
        } catch (e) {
            console.warn('[KvmTerm] Web Worker unavailable, rendering on the main thread:', e);
            state.worker = false;
        }
        return state.worker || null;
    }

    function onWorkerMessage(event) {
        const msg = event.data;
        if (msg.type === 'text') {
            onGrid(msg.text);
        } else if (msg.type === 'error') {
            state.reading = false;
            showMessage(msg.message, true);
            schedule(1000);
        }
    }

    function schedule(delay) {
        if (!kvmTermEnabled || state.calibrating) return;
        clearTimeout(state.timer);
        state.timer = setTimeout(requestFrame, delay);
    }

    
    function kick() {
        if (!kvmTermEnabled || state.calibrating) return;
        if (state.reading) {
            state.pendingKick = true;
        } else {
            schedule(AFTER_KEY_MS);
        }
    }

    function readiness() {
        const video = document.getElementById('uk-video');
        if (!video || !video.videoWidth || !video.videoHeight) {
            return { text: 'Waiting for the HDMI video stream…', calibrate: false };
        }
        const cal = state.calibration;
        if (!cal) {
            return {
                text: '<b>Terminal mode is not calibrated.</b><br>Bring the remote machine to a Linux shell prompt, ' +
                    'connect the keyboard serial port, then click Calibrate. Calibration types two short commands ' +
                    'into the remote terminal to learn its grid and font.',
                calibrate: true
            };
        }
        if (video.videoWidth !== cal.imgW || video.videoHeight !== cal.imgH) {
            return {
                text: '<b>Resolution changed.</b><br>Terminal mode was calibrated at ' + cal.imgW + '×' + cal.imgH +
                    ' but the video is now ' + video.videoWidth + '×' + video.videoHeight + '. Please recalibrate.',
                calibrate: true
            };
        }
        return null;
    }

    async function requestFrame() {
        state.timer = null;
        if (!kvmTermEnabled || state.calibrating) return;
        if (state.reading) {
            state.pendingKick = true;
            return;
        }
        layout();

        const blocker = readiness();
        if (blocker) {
            showMessage(blocker.text, blocker.calibrate);
            schedule(800);
            return;
        }
        hideMessage();

        
        if (selectionActive()) {
            setStatus('paused (selection)');
            schedule(300);
            return;
        }

        state.reading = true;
        state.pendingKick = false;
        const seq = ++state.frameSeq;
        try {
            const video = document.getElementById('uk-video');
            const worker = getWorker();
            if (worker && typeof createImageBitmap === 'function') {
                const bitmap = await createImageBitmap(video);
                worker.postMessage({ type: 'frame', id: seq, bitmap }, [bitmap]);
            } else {
                const shot = grabPixels();
                const t0 = performance.now();
                const grid = state.renderer.render(shot.data, shot.width, shot.height);
                grid.ms = performance.now() - t0;
                onGrid(grid);
            }
        } catch (err) {
            state.reading = false;
            showMessage(err.message, true);
            schedule(1000);
        }
    }

    function onGrid(grid) {
        state.reading = false;
        if (!kvmTermEnabled || state.calibrating) return;
        draw(grid);
        schedule(state.pendingKick ? 0 : REFRESH_MS);
    }

    

    function layout() {
        const video = document.getElementById('uk-video');
        if (!video || typeof window._getSharpenCanvasRect !== 'function') return;
        const cal = state.calibration;
        const fit = state.fitToWindow && !!cal;
        const menu = document.getElementById('uk-menu');
        const menuBottom = (fit && menu && menu.style.display !== 'none')
            ? menu.getBoundingClientRect().bottom
            : 0;
        const box = fit
            ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
            : window._getSharpenCanvasRect(video);

        const sig = [fit, box.left, box.top, box.width, box.height, menuBottom].join(',');
        if (sig === state.layoutSig) return;
        state.layoutSig = sig;

        overlay.style.left = box.left + 'px';
        overlay.style.top = box.top + 'px';
        overlay.style.width = box.width + 'px';
        overlay.style.height = box.height + 'px';

        if (!cal) {
            state.view = null;
            return;
        }

        let scale;
        let left;
        let top;
        if (fit) {
            const pad = 8;
            const area = calibrationArea(cal);
            const areaW = area.cols * cal.cellW;
            const areaH = area.rows * cal.cellH;
            const availTop = Math.max(pad, menuBottom + pad);
            const availH = box.height - availTop - pad;
            scale = Math.min((box.width - 2 * pad) / areaW, availH / areaH);
            left = (box.width - areaW * scale) / 2 - area.col0 * cal.cellW * scale;
            top = availTop + (availH - areaH * scale) / 2 - area.row0 * cal.cellH * scale;
        } else {
            scale = box.width / cal.imgW;
            left = cal.originX * scale;
            top = cal.originY * scale;
        }
        state.view = { left: box.left + left, top: box.top + top, scale };

        const cellW = cal.cellW * scale;
        const cellH = cal.cellH * scale;
        const ratio = charAspect();
        const fontSize = Math.min(cellW / ratio, cellH * 0.92);
        screenEl.style.left = left + 'px';
        screenEl.style.top = top + 'px';
        screenEl.style.width = (cal.cols * cellW) + 'px';
        screenEl.style.fontSize = fontSize + 'px';
        screenEl.style.letterSpacing = (cellW - fontSize * ratio) + 'px';
        screenEl.style.setProperty('--kt-row-h', cellH + 'px');
    }

    function charAspect() {
        if (!state.charAspect) {
            const ctx = document.createElement('canvas').getContext('2d');
            ctx.font = '100px ' + MONO_FONT;
            state.charAspect = ctx.measureText('MMMMMMMMMM').width / 1000 || 0.6;
        }
        return state.charAspect;
    }

    function span(run, color, inverse) {
        if (!run) return '';
        const css = color === KvmTermEngine.DEFAULT_COLOR ? '' : PALETTE[color];
        if (inverse) {
            return '<span class="kt-inv"' + (css ? ' style="background:' + css + '"' : '') + '>' + run + '</span>';
        }
        return css ? '<span style="color:' + css + '">' + run + '</span>' : run;
    }

    function rowHtml(grid, row) {
        const base = row * grid.cols;
        let end = grid.cols;
        while (end > 0 && grid.chars[base + end - 1] === 32 && !grid.flags[base + end - 1]) end--;

        let html = '';
        let run = '';
        let runColor = KvmTermEngine.DEFAULT_COLOR;
        let runInverse = 0;
        for (let c = 0; c < end; c++) {
            const i = base + c;
            const code = grid.chars[i];
            const inverse = grid.flags[i];
            
            const color = (code === 32 && !inverse) ? runColor : grid.colors[i];
            if (color !== runColor || inverse !== runInverse) {
                html += span(run, runColor, runInverse);
                run = '';
                runColor = color;
                runInverse = inverse;
            }
            run += ESCAPED_CHARS[code];
        }
        return html + span(run, runColor, runInverse);
    }

    function draw(grid) {
        state.lastGrid = grid;
        layout();
        if (selectionActive()) {
            setStatus('paused (selection)');
            return;
        }
        while (screenEl.childElementCount < grid.rows) {
            const rowEl = document.createElement('div');
            rowEl.className = 'kvm-term-row';
            screenEl.appendChild(rowEl);
        }
        while (screenEl.childElementCount > grid.rows) {
            screenEl.lastChild.remove();
        }
        if (state.renderedRows.length > grid.rows) state.renderedRows.length = grid.rows;

        const rowEls = screenEl.children;
        for (let r = 0; r < grid.rows; r++) {
            const html = rowHtml(grid, r);
            if (state.renderedRows[r] !== html) {
                rowEls[r].innerHTML = html;
                state.renderedRows[r] = html;
            }
        }
        const area = state.calibration
            ? calibrationArea(state.calibration)
            : { cols: grid.cols, rows: grid.rows };
        setStatus(area.cols + '×' + area.rows + ' · ' + Math.round(grid.ms || 0) + ' ms');
    }

    function setStatus(text) {
        document.getElementById('uk-kvm-term-status').textContent = text;
    }

    function showMessage(html, showCalibrate) {
        const box = document.getElementById('uk-kvm-term-message');
        box.innerHTML = '<div>' + html + '</div>' + (showCalibrate
            ? '<div class="kvm-term-message-actions">' +
                '<button class="ui small primary button" onclick="kvmTermCalibrate()"><i class="crosshairs icon"></i> Calibrate</button>' +
                '<button class="ui small basic inverted button" onclick="kvmTermExit()">Exit terminal mode</button>' +
              '</div>'
            : '');
        box.style.display = 'block';
        overlay.classList.add('kt-idle');
        setStatus('');
    }

    function hideMessage() {
        document.getElementById('uk-kvm-term-message').style.display = 'none';
        overlay.classList.remove('kt-idle');
    }

    

    function copyText(text) {
        if (!text) {
            toast('<i class="blue info circle icon"></i> Nothing to copy');
            return;
        }
        navigator.clipboard.writeText(text).then(function () {
            toast('<i class="green check icon"></i> Copied to clipboard');
        }).catch(function (err) {
            toast('<i class="red exclamation icon"></i> Copy failed: ' + err.message, { class: 'error' });
        });
    }

    function copyScreen() {
        const grid = state.lastGrid;
        copyText(grid ? KvmTermEngine.textOf(grid, 0, 0, grid.cols, grid.rows) : '');
    }

    

    function grabPixels() {
        const video = document.getElementById('uk-video');
        const w = video ? video.videoWidth : 0;
        const h = video ? video.videoHeight : 0;
        if (!w || !h) throw new Error('No video stream');
        if (!state.grabCanvas) {
            state.grabCanvas = document.createElement('canvas');
            state.grabCtx = state.grabCanvas.getContext('2d', { willReadFrequently: true });
        }
        if (state.grabCanvas.width !== w || state.grabCanvas.height !== h) {
            state.grabCanvas.width = w;
            state.grabCanvas.height = h;
        }
        state.grabCtx.drawImage(video, 0, 0, w, h);
        return {
            data: state.grabCtx.getImageData(0, 0, w, h).data,
            width: w,
            height: h
        };
    }

    
    
    function recognizeRect(sx, sy, sw, sh) {
        const cal = state.calibration;
        if (!cal) throw new Error('Terminal mode is not calibrated');
        const shot = grabPixels();
        const grid = state.renderer.render(shot.data, shot.width, shot.height);
        const clampCol = (v) => Math.max(0, Math.min(cal.cols, v));
        const clampRow = (v) => Math.max(0, Math.min(cal.rows, v));
        const c0 = clampCol(Math.round((sx - cal.originX) / cal.cellW));
        const c1 = clampCol(Math.round((sx + sw - cal.originX) / cal.cellW));
        const r0 = clampRow(Math.round((sy - cal.originY) / cal.cellH));
        const r1 = clampRow(Math.round((sy + sh - cal.originY) / cal.cellH));
        return KvmTermEngine.textOf(grid, c0, r0, c1, r1);
    }

    
    function clientToVideoRect(x, y, w, h) {
        if (!kvmTermEnabled || !state.calibration || !state.view ||
            overlay.classList.contains('kt-idle')) return null;
        const v = state.view;
        const cal = state.calibration;
        return {
            x: cal.originX + (x - v.left) / v.scale,
            y: cal.originY + (y - v.top) / v.scale,
            w: w / v.scale,
            h: h / v.scale
        };
    }

    function hasUsableCalibration() {
        const video = document.getElementById('uk-video');
        const cal = state.calibration;
        return !!(cal && video && video.videoWidth === cal.imgW && video.videoHeight === cal.imgH);
    }

    

    
    
    const TYPE_TABLE = (() => {
        const map = Object.create(null);
        const letters = 'abcdefghijklmnopqrstuvwxyz';
        for (let i = 0; i < letters.length; i++) {
            map[letters[i]] = [0x04 + i, false];
            map[letters[i].toUpperCase()] = [0x04 + i, true];
        }
        const digits = '1234567890';
        for (let i = 0; i < digits.length; i++) map[digits[i]] = [0x1E + i, false];

        const plain = {
            ' ': 0x2C, '-': 0x2D, '=': 0x2E, '[': 0x2F, ']': 0x30, '\\': 0x31, ';': 0x33,
            '\'': 0x34, '`': 0x35, ',': 0x36, '.': 0x37, '/': 0x38, '\t': 0x2B, '\n': 0x28
        };
        const shifted = {
            '!': 0x1E, '@': 0x1F, '#': 0x20, '$': 0x21, '%': 0x22, '^': 0x23, '&': 0x24,
            '*': 0x25, '(': 0x26, ')': 0x27, '_': 0x2D, '+': 0x2E, '{': 0x2F, '}': 0x30,
            '|': 0x31, ':': 0x33, '"': 0x34, '~': 0x35, '<': 0x36, '>': 0x37, '?': 0x38
        };
        for (const ch in plain) map[ch] = [plain[ch], false];
        for (const ch in shifted) map[ch] = [shifted[ch], true];
        return map;
    })();

    async function sendReport(mod, usage) {
        const packet = [0x57, 0xAB, 0x00, 0x02, 0x08, mod, 0x00, usage, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
        packet[13] = controller.calcChecksum(packet.slice(0, 13));
        await controller.sendPacketAndWait(packet, 0x02, state.hidLease);
    }

    async function tapKey(mod, usage) {
        if (state.abortCalibration) throw new Error('Calibration cancelled');
        await sendReport(mod, usage);
        await wait(CAL_KEY_HOLD_MS);
        await sendReport(0x00, 0x00);
        await wait(CAL_KEY_GAP_MS);
    }

    async function typeText(text) {
        for (const ch of text) {
            const key = TYPE_TABLE[ch];
            if (!key) throw new Error('Unsupported character ' + JSON.stringify(ch));
            await tapKey(key[1] ? 0x02 : 0x00, key[0]);
        }
    }

    function clearConsole() {
        return tapKey(0x01, 0x0F); 
    }

    function showCalibrationStep(text) {
        const box = document.getElementById('uk-kvm-term-message');
        box.innerHTML = '<div class="kvm-term-progress"><div class="ui active inline inverted small loader"></div><span>' +
            text + '</span></div>' +
            '<div class="kvm-term-hint">Do not touch the keyboard. Press Esc to cancel.</div>';
        box.style.display = 'block';
    }

    async function calibrate() {
        if (state.calibrating) return;
        if (typeof serialPort === 'undefined' || !serialPort) {
            toast('<i class="red keyboard icon"></i> ' + I18N.t('term.noSerial'), { class: 'error' });
            return;
        }
        const video = document.getElementById('uk-video');
        if (!video || !video.videoWidth) {
            toast('<i class="warning icon"></i> ' + I18N.t('term.noVideo'), { class: 'warning' });
            return;
        }
        if (typeof window.closeSettingsOverlay === 'function') window.closeSettingsOverlay();
        if (!confirm(I18N.t('term.calibrateConfirm'))) return;

        if (!kvmTermEnabled) setEnabled(true, true);
        state.calibrating = true;
        state.abortCalibration = false;
        clearTimeout(state.timer);
        state.timer = null;
        overlay.classList.add('kt-idle');
        setStatus('calibrating');

        
        controller.hidState.Modkey = 0x00;
        controller.hidState.KeyboardButtons = [0, 0, 0, 0, 0, 0];

        try {
            
            
            const outcome = await controller.runExclusive(async function (lease) {
                state.hidLease = lease;
                try {
                    showCalibrationStep('Step 1/3 – Measuring the character grid…');
                    await clearConsole();
                    await wait(300);
                    await typeText(KvmTermEngine.LATTICE_CMD + '\n');
                    await wait(1200);
                    let frame = grabPixels();
                    const geom = KvmTermEngine.measureGrid(frame.data, frame.width, frame.height);

                    showCalibrationStep('Step 2/3 – Learning the font (' + geom.cols + '×' + geom.rows +
                        ' grid, ' + geom.cellW + '×' + geom.cellH + ' px cells)…');
                    await clearConsole();
                    await wait(300);
                    await typeText(KvmTermEngine.REFERENCE_CMD + '\n');
                    await wait(1200);
                    frame = grabPixels();
                    const result = KvmTermEngine.learnGlyphs(frame.data, frame.width, frame.height, geom);

                    showCalibrationStep('Step 3/3 – Cleaning up…');
                    await clearConsole();
                    await wait(300);
                    return { geom, result };
                } finally {
                    
                    await sendReport(0x00, 0x00).catch(function () {});
                    state.hidLease = null;
                }
            });

            setCalibration(outcome.result.calibration);
            saveSettings();
            const pct = Math.round(outcome.result.accuracy * 100);
            toast('<i class="green check circle icon"></i> Terminal calibrated: ' + outcome.geom.cols + '×' +
                outcome.geom.rows + ' characters (self-check ' + pct + '%)');
            if (outcome.result.accuracy < 0.9) {
                toast('<i class="yellow exclamation triangle icon"></i> Low self-check score; the video may be noisy. Try recalibrating.',
                    { class: 'warning' });
            }
        } catch (err) {
            console.error('[KvmTerm] Calibration failed:', err);
            toast('<i class="red exclamation icon"></i> Calibration failed: ' + err.message, { class: 'error' });
        } finally {
            state.calibrating = false;
            state.abortCalibration = false;
            hideMessage();
            schedule(0);
        }
    }

    

    window.addEventListener('keydown', function (e) {
        if (!kvmTermEnabled) return;
        if (state.calibrating) {
            if (e.key === 'Escape') state.abortCalibration = true;
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        if (typeof window.isTypingInInput === 'function' && window.isTypingInInput(e)) return;
        
        
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey &&
            e.key.toLowerCase() === 'c' && selectionActive()) {
            e.preventDefault();
            e.stopImmediatePropagation();
            copyText(window.getSelection().toString().replace(/[ \t]+$/gm, ''));
            return;
        }
        kick();
    }, true);

    window.addEventListener('keyup', function (e) {
        if (kvmTermEnabled && state.calibrating) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }, true);

    window.addEventListener('resize', function () {
        state.layoutSig = '';
        if (kvmTermEnabled) layout();
    });

    

    Object.assign(window, {
        setKvmTermEnabled: setEnabled,
        toggleTerminalMode: toggleTerminalMode,
        kvmTermExit: exitTerminalMode,
        setKvmTermSelectMode: setSelectMode,
        toggleKvmTermSelectMode: toggleSelectMode,
        setKvmTermScaleToFit: setScaleToFit,
        getKvmTermScaleToFit: getScaleToFit,
        toggleTerminalScaleToFit: toggleScaleToFit,
        getKvmTermCalibration: getCalibration,
        setKvmTermCalibration: setCalibration,
        kvmTermClearCalibration: clearCalibration,
        updateKvmTermCalibrationStatus: updateCalibrationStatus,
        kvmTermCopyScreen: copyScreen,
        kvmTermRecognizeRect: recognizeRect,
        kvmTermClientToVideoRect: clientToVideoRect,
        kvmTermHasUsableCalibration: hasUsableCalibration,
        kvmTermCalibrate: calibrate
    });
})();
